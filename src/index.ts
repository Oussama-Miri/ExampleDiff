import { lstat, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkExamples } from "./compiler.js";
import { extractExamples } from "./markdown.js";
import { preparePackage } from "./packages.js";
import type { ExampleResult, PreparedPackage, Report } from "./types.js";

export { extractExamples } from "./markdown.js";
export { formatReport } from "./report.js";
export type { Diagnostic, ExampleResult, Report, Snippet } from "./types.js";

export interface CompareOptions {
  /** An exact name@version, package directory or npm tarball. */
  baseline: string;
  /** A release or local artifact with the same package name. */
  candidate: string;
  /** Path to a Markdown file. Defaults to the README shipped by the baseline. */
  docs?: string;
  /** Path to a TypeScript file prepended to each independent code block. */
  setup?: string;
}

async function readSource(path: string, label: string): Promise<string> {
  const info = await lstat(path).catch(() => undefined);
  if (!info?.isFile()) throw new Error(`${label} must be a readable regular file.`);
  if (info.size > 2 * 1024 * 1024) throw new Error(`${label} exceeds the 2 MiB input limit.`);
  return (await readFile(path, "utf8")).replace(/^\uFEFF/, "");
}

async function readme(pkg: PreparedPackage) {
  const files = await readdir(pkg.directory);
  const name =
    files.find((f) => /^readme\.md$/i.test(f)) ??
    files.find((f) => /^readme(?:\.markdown)?$/i.test(f));
  if (!name) throw new Error("The baseline package has no README. Pass --docs <file.md>.");
  return {
    label: `${pkg.name}@${pkg.version}/${name}`,
    text: await readSource(join(pkg.directory, name), "Baseline README"),
  };
}

async function install(spec: string, root: string, role: string) {
  try {
    return await preparePackage(spec, root);
  } catch (error) {
    throw new Error(
      `${role} package: ${error instanceof Error ? error.message : "installation failed"}`,
      { cause: error },
    );
  }
}

/** Compare the same examples against two freshly installed consumer packages. */
export async function compare(options: CompareOptions): Promise<Report> {
  const setup = options.setup === undefined ? "" : await readSource(options.setup, "Setup");
  const docs =
    options.docs === undefined
      ? undefined
      : { label: options.docs, text: await readSource(options.docs, "Documentation") };
  const work = await mkdtemp(join(tmpdir(), "examplediff-"));
  const beforeRoot = join(work, "baseline");
  const afterRoot = join(work, "candidate");
  try {
    const before = await install(options.baseline, beforeRoot, "Baseline");
    const source = docs ?? (await readme(before));
    const snippets = extractExamples(source.text);
    if (snippets.length > 500) {
      throw new Error("More than 500 examples. Split the document and check each file separately.");
    }
    const after = await install(options.candidate, afterRoot, "Candidate");
    if (before.name !== after.name) {
      throw new Error(`Package names must match. Got ${before.name} and ${after.name}.`);
    }

    const oldDiagnostics = checkExamples(beforeRoot, snippets, setup);
    const newDiagnostics = checkExamples(afterRoot, snippets, setup);
    const summary = { total: snippets.length, passed: 0, broken: 0, skipped: 0 };
    const examples = snippets.map(({ line, heading }, index): ExampleResult => {
      const baseline = oldDiagnostics[index]!;
      const candidate = newDiagnostics[index]!;
      const status = baseline.length ? "skipped" : candidate.length ? "broken" : "passed";
      summary[status]++;
      return { line, heading, status, baseline, candidate };
    });
    return {
      schemaVersion: 1,
      packageName: before.name,
      baseline: before.version,
      candidate: after.version,
      docs: source.label,
      summary,
      examples,
    };
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** 0 = success, 1 = incompatible examples, 2 = no usable baseline. */
export function exitCode(
  report: Report,
  options: { noFail?: boolean; failOnSkip?: boolean } = {},
): 0 | 1 | 2 {
  const { passed, broken, skipped } = report.summary;
  if (passed + broken === 0) return 2;
  if (options.failOnSkip && skipped > 0) return 1;
  return broken > 0 && !options.noFail ? 1 : 0;
}
