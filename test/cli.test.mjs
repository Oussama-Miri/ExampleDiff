import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { exitCode } from "../dist/index.js";

const before = "./examples/v1";
const after = "./examples/v2";
function run(args, env = {}) {
  const result = spawnSync(process.execPath, ["dist/cli.js", ...args], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_STEP_SUMMARY: "", ...env },
    timeout: 90000,
  });
  assert.ifError(result.error);
  return result;
}

async function workspace(t) {
  const path = await mkdtemp(join(tmpdir(), "examplediff-cli-"));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 3 }));
  return path;
}

test("CLI explains usage and rejects malformed requests before installing", () => {
  assert.match(run(["--help"]).stdout, /Usage/);
  assert.match(run(["-v"]).stdout, /^\d+\.\d+\.\d+/);
  for (const args of [
    [],
    [before],
    [before, after, "--format", "xml"],
    [before, after, "--docs="],
    [before, after, "--output", "a", "--output", "b"],
    ["--unknown"],
    ["a@latest", after],
  ]) {
    const result = run(args);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /^ExampleDiff:/);
    assert.equal(result.stdout, "");
  }
});

test("candidate documentation cannot hide a regression in published examples", async (t) => {
  const root = await workspace(t);
  const result = run([before, after, "--format", "json"], { TMPDIR: root, TEMP: root, TMP: root });
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.docs, "@examplediff/calendar@1.0.0/README.md");
  assert.deepEqual(report.summary, { total: 2, passed: 1, broken: 1, skipped: 0 });
  assert.equal(report.examples[0].status, "broken");
  assert.equal(report.examples[0].candidate[0].line, 7);
  assert.equal(report.examples[0].candidate[0].code, 2554);
  assert.equal(report.examples[1].status, "passed");
  assert.equal(
    (await readdir(root)).some((f) => f.startsWith("examplediff-")),
    false,
  );
});

test("custom docs and setup produce GitHub annotations, a summary and a warning-only exit", async (t) => {
  const root = await workspace(t);
  const summary = join(root, "summary.md");
  const setup = join(root, "setup.ts");
  const docs = join(root, "custom.md");
  await writeFile(setup, 'import { schedule } from "@examplediff/calendar";');
  await writeFile(
    docs,
    [
      "## Schedule",
      "```ts",
      'schedule("Coffee", new Date());',
      "```",
      "```ts",
      "missingVariable",
      "```",
    ].join("\n"),
  );
  const result = run(
    [before, after, "--docs", docs, "--setup", setup, "--format", "github", "--no-fail"],
    {
      GITHUB_STEP_SUMMARY: summary,
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /::warning .*TS2554/);
  assert.match(result.stdout, /custom.md:3:/);
  assert.match(await readFile(summary, "utf8"), /1 broken · 1 skipped/);
});

test("no usable baseline returns 2 even with --no-fail and writes useful JSON", async (t) => {
  const root = await workspace(t);
  const docs = join(root, "custom.md");
  const output = join(root, "result.json");
  await writeFile(docs, "```ts\nunknownIdentifier;\n```");
  const result = run([
    before,
    after,
    "--docs",
    docs,
    "--no-fail",
    "--format=json",
    "--output",
    output,
  ]);
  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stdout, "");
  const report = JSON.parse(await readFile(output, "utf8"));
  assert.equal(report.examples[0].baseline[0].code, 2304);
  assert.equal(report.summary.skipped, 1);
});

test("package names must match", async (t) => {
  const other = await workspace(t);
  await writeFile(join(other, "package.json"), '{"name":"other-lib","version":"1.0.0"}');
  const result = run([before, resolve(other)]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /names must match/);
});

test("exit policy distinguishes incomplete coverage, breaking changes and empty checks", () => {
  const status = (passed, broken, skipped, options) =>
    exitCode({ summary: { passed, broken, skipped, total: passed + broken + skipped } }, options);
  assert.equal(status(0, 0, 0, { noFail: true }), 2);
  assert.equal(status(0, 0, 2), 2);
  assert.equal(status(1, 0, 1), 0);
  assert.equal(status(1, 0, 1, { failOnSkip: true }), 1);
  assert.equal(status(1, 1, 0, { noFail: true }), 0);
  assert.equal(status(1, 1, 1, { noFail: true, failOnSkip: true }), 1);
});
