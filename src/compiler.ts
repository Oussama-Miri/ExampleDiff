import { lstatSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import ts from "typescript";
import type { Diagnostic, Snippet } from "./types.js";

const options = {
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  types: [],
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  moduleDetection: ts.ModuleDetectionKind.Force,
  jsx: ts.JsxEmit.Preserve,
  noUncheckedSideEffectImports: true,
} satisfies ts.CompilerOptions;

const consumer = "/consumer";
const modules = "/consumer/node_modules";
const library = "/typescript";

/**
 * TypeScript sees stable virtual paths only. No access to the working tree,
 * ancestors' node_modules or arbitrary paths supplied by the examples.
 * Check each path component before descending, including node_modules itself.
 */
function consumerHost(root: string): ts.CompilerHost {
  const libDir = dirname(ts.getDefaultLibFilePath(options));
  const entries = new Map<string, "file" | "directory" | undefined>();
  const sources = new Map<string, ts.SourceFile>();
  const contents = new Map<string, string | undefined>();

  function diskPath(name: string) {
    if (name.startsWith(library + "/")) return join(libDir, posix.basename(name));
    return join(root, name.slice(consumer.length + 1));
  }

  function kind(name: string): "file" | "directory" | undefined {
    if (name === consumer || name === library) return "directory";
    if (entries.has(name)) return entries.get(name);
    const dependency = name === modules || name.startsWith(modules + "/");
    const standardLib = /^\/typescript\/lib[.\w-]*\.d\.ts$/.test(name);
    if (
      (!dependency && !standardLib) ||
      name.length > 4096 ||
      /[\\:\0]|[. ](?:\/|$)/.test(name) ||
      name !== posix.normalize(name) ||
      kind(posix.dirname(name)) !== "directory"
    ) {
      return undefined;
    }
    const stat = lstatSync(diskPath(name), { throwIfNoEntry: false });
    const result = stat?.isFile() ? "file" : stat?.isDirectory() ? "directory" : undefined;
    entries.set(name, result);
    return result;
  }

  function readFile(name: string) {
    if (kind(name) !== "file") return undefined;
    if (!contents.has(name)) contents.set(name, ts.sys.readFile(diskPath(name)));
    return contents.get(name);
  }

  return {
    getCurrentDirectory: () => consumer,
    getDefaultLibFileName: (opts) => library + "/" + ts.getDefaultLibFileName(opts),
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    writeFile: () => {
      throw new Error("ExampleDiff cannot emit code");
    },
    directoryExists: (name) => kind(name) === "directory",
    fileExists: (name) => kind(name) === "file",
    readFile,
    getSourceFile(name, target) {
      if (!sources.has(name)) {
        const text = readFile(name);
        if (text === undefined) return undefined;
        sources.set(name, ts.createSourceFile(name, text, target));
      }
      return sources.get(name);
    },
  };
}

// Compare import clauses structurally. Similar looking text in comments,
// strings and dynamic imports must not change what gets type-checked.
const printer = ts.createPrinter({ removeComments: true });

function imports(name: string, text: string) {
  const source = ts.createSourceFile(name, text, options.target);
  return source.statements.flatMap((node) => {
    if (
      !ts.isImportDeclaration(node) ||
      node.attributes ||
      !node.importClause ||
      !ts.isStringLiteral(node.moduleSpecifier)
    ) {
      return [];
    }
    const clause = printer.printNode(ts.EmitHint.Unspecified, node.importClause, source);
    return [
      {
        key: JSON.stringify([node.moduleSpecifier.text, clause]),
        start: node.getStart(source),
        end: node.end,
      },
    ];
  });
}

function prepareSetup(prefix: string) {
  const declarations = imports("setup.ts", prefix);
  return (name: string, code: string) => {
    if (!declarations.length || !code.includes("import")) return prefix;
    const existing = new Set(imports(name, code).map(({ key }) => key));
    let text = prefix;
    for (const { key, start, end } of declarations) {
      if (!existing.has(key)) continue;
      // Preserve setup line and column offsets, even for multiline imports.
      text = text.slice(0, start) + text.slice(start, end).replace(/./g, " ") + text.slice(end);
    }
    return text;
  };
}

export function checkExamples(
  root: string,
  snippets: readonly Snippet[],
  setup: string,
): Diagnostic[][] {
  const shared = consumerHost(root);
  // Terminate the last setup statement so a snippet beginning with an array
  // or a parenthesis cannot accidentally continue it.
  const prefix = setup ? setup.replace(/\r\n?/g, "\n") + "\n;\n" : "";
  const prefixFor = prepareSetup(prefix);
  const offset = prefix.split(/[\n\u2028\u2029]/).length - 1;
  let previous: ts.Program | undefined;

  return snippets.map(({ line, language, code }) => {
    const name = consumer + "/example." + language;
    const text = prefixFor(name, code) + code;
    // A separate program prevents global augmentations and triple-slash
    // references leaking between snippets. Dependency parses are reusable.
    const host: ts.CompilerHost = {
      ...shared,
      getSourceFile(file, target) {
        return file === name
          ? ts.createSourceFile(name, text, target)
          : shared.getSourceFile(file, target);
      },
    };
    const program = ts.createProgram([name], options, host, previous);
    previous = program;
    const source = program.getSourceFile(name);
    if (!source) throw new Error("TypeScript failed to load the example");
    return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
      const file = diagnostic.file;
      const position = file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
      if (file !== source || !position) {
        const origin = file && position ? `${file.fileName}:${position.line + 1}: ` : "";
        return { line, column: 1, code: diagnostic.code, message: origin + message };
      }
      const inSetup = position.line < offset;
      return {
        line: inSetup ? position.line + 1 : line + position.line - offset,
        column: position.character + 1,
        code: diagnostic.code,
        message,
        ...(inSetup && { inSetup: true }),
      };
    });
  });
}
