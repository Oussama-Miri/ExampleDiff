import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkExamples } from "../dist/compiler.js";

function consumer(t) {
  const dir = mkdtempSync(join(tmpdir(), "examplediff-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "project");
  const pkg = join(root, "node_modules", "@demo", "parser");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(
    join(pkg, "package.json"),
    JSON.stringify({
      name: "@demo/parser",
      version: "1.0.0",
      exports: { ".": { types: "./types.d.ts", default: "./index.js" } },
    }),
  );
  writeFileSync(join(pkg, "types.d.ts"), "export declare function parse(input: string): number;");
  writeFileSync(join(pkg, "index.js"), "throw new Error('Must never run');");
  return root;
}

const snippet = (code, language = "ts") => ({ code, line: 20, language, heading: "Usage" });

test("type-checks independent modules without executing examples or packages", (t) => {
  const root = consumer(t);
  const [first, second, hidden, missing, syntax] = checkExamples(
    root,
    [
      snippet(`import { parse } from "@demo/parser";
      declare global { var injected: number }
      const value = await Promise.resolve(parse("hi"));
      throw new Error("never executed");`),
      snippet("const value = injected;"),
      snippet('import "@demo/parser/types";'),
      snippet("process.cwd();"),
      snippet("const value = ;"),
    ],
    "",
  );
  assert.deepEqual(first, []);
  assert.equal(second[0].code, 2304);
  assert.equal(hidden[0].code, 2307);
  assert.match(missing[0].message, /Cannot find name 'process'/);
  assert.equal(syntax[0].code, 1109);
});

test("maps TS and TSX diagnostics back to Markdown, preserving setup offsets", (t) => {
  const root = consumer(t);
  const setup = "import {\r\n  parse\r\n} from '@demo/parser';\r\n";
  const [ok, repeated, wrong, comment, jsx, badJsx] = checkExamples(
    root,
    [
      snippet('parse("text");'),
      snippet('import {parse} from "@demo/parser"\nparse("text");'),
      snippet('import {parse} from "@demo/parser";\r\nparse(12);'),
      snippet('// import {parse} from "@demo/parser";\nparse("text");'),
      snippet(
        'declare function Panel(props: { id: number }): any;\n<Panel id={parse("id")} />;',
        "tsx",
      ),
      snippet('declare function Panel(props: { id: number }): any;\n<Panel id="bad" />;', "tsx"),
    ],
    setup,
  );
  assert.deepEqual([ok, repeated, comment, jsx], [[], [], [], []]);
  assert.equal(wrong.length, 1);
  assert.equal(wrong[0].line, 21);
  assert.equal(wrong[0].column, 7);
  assert.equal(wrong[0].code, 2345);
  assert.equal(wrong[0].inSetup, undefined);
  assert.equal(badJsx[0].line, 21);
  assert.equal(badJsx[0].code, 2322);
});

test("keeps setup diagnostics separate from snippet errors", (t) => {
  const root = consumer(t);
  const [result] = checkExamples(
    root,
    [snippet('import {parse} from "@demo/parser";\nparse(false);')],
    'import { parse } from "@demo/parser";\nconst n: string = parse("text");',
  );
  assert.deepEqual(
    result.map(({ line, column, code, inSetup }) => [line, column, code, inSetup]),
    [
      [2, 7, 2322, true],
      [21, 7, 2345, undefined],
    ],
  );
});

test("a snippet cannot continue the last statement of a shared setup", (t) => {
  const root = consumer(t);
  const [ok, bad] = checkExamples(
    root,
    [snippet("[1, 2].map(String);"), snippet("(1).missing();")],
    "const value = 10 // no semicolon\r",
  );
  assert.deepEqual(ok, []);
  assert.equal(bad[0].line, 20);
  assert.equal(bad[0].code, 2339);
});

test("does not resolve host files, ancestor packages or symlinks outside the consumer", (t) => {
  const root = consumer(t);
  const other = join(root, "..", "node_modules", "unrelated");
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, "index.d.ts"), "export declare const secret: string;");
  writeFileSync(join(root, "secret.d.ts"), "declare const secret: string;");
  symlinkSync(other, join(root, "node_modules", "linked"), "junction");
  const results = checkExamples(
    root,
    [
      snippet('import "unrelated";'),
      snippet('import "linked";'),
      snippet('import "./secret";'),
      snippet('/// <reference path="./secret.d.ts" />\nsecret;'),
    ],
    "",
  );
  assert.deepEqual(
    results.map(([d]) => d.code),
    [2307, 2307, 2307, 6053],
  );
  assert.equal(results[3][1].code, 2304);
  assert.equal(JSON.stringify(results).includes(root.replaceAll("\\", "/")), false);
});
