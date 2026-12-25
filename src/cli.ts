#!/usr/bin/env node
import { appendFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { compare, exitCode, formatReport } from "./index.js";

const version: string = createRequire(import.meta.url)("../package.json").version;
const help = `ExampleDiff ${version} • Check TypeScript documentation across npm releases

Usage
  examplediff <baseline> <candidate> [options]

Packages
  Use exact versions (including @scope/name@1.2.3), ./directories or .tgz files.
  Build local packages first. Install and pack scripts are disabled.

Options
  --docs <file>     Compare this Markdown file instead of the baseline README
  --setup <file>    Prepend shared TypeScript imports or declarations
  --format <name>   text (default), json, markdown or github
  --output <file>   Write the report to a file instead of stdout
  --no-fail         Report new incompatibilities without failing the run
  --fail-on-skip    Fail if a snippet already fails on the baseline
  -h, --help        Print this help
  -v, --version     Print the version

Examples
  examplediff my-lib@1.0.0 . --docs docs/quickstart.md
  examplediff ./v1 ./v2 --format json --output comparison.json

Exit codes
  0  Passed or explicitly allowed
  1  New incompatibilities or disallowed skips
  2  Invalid input, setup failure or no usable baseline examples`;

async function main() {
  const { values, positionals, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      docs: { type: "string" },
      setup: { type: "string" },
      format: { type: "string" },
      output: { type: "string" },
      "no-fail": { type: "boolean" },
      "fail-on-skip": { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(help);
    return 0;
  }
  if (values.version) {
    console.log(version);
    return 0;
  }
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name)) throw new Error(`Duplicate option --${token.name}.`);
    if (token.value === "") throw new Error(`Expected a value for --${token.name}.`);
    seen.add(token.name);
  }
  const [baseline, candidate] = positionals;
  if (!baseline || !candidate || positionals.length !== 2) {
    throw new Error("Expected <baseline> <candidate>. Run examplediff --help for usage.");
  }
  const format = values.format ?? "text";
  if (!["text", "json", "markdown", "github"].includes(format)) {
    throw new Error("Expected --format text, json, markdown or github.");
  }
  const report = await compare({
    baseline,
    candidate,
    ...(values.docs && { docs: values.docs }),
    ...(values.setup && { setup: values.setup }),
  });
  const noFail = values["no-fail"] ?? false;
  const result = formatReport(
    report,
    format as Parameters<typeof formatReport>[1],
    noFail ? "warning" : "error",
  );
  if (values.output) await writeFile(values.output, result + "\n");
  else console.log(result);
  if (format === "github" && process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, formatReport(report, "markdown") + "\n");
  }
  return exitCode(report, { noFail, failOnSkip: values["fail-on-skip"] ?? false });
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unexpected failure.";
    const safe = stripVTControlCharacters(message)
      .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
      .replaceAll("##[", "## [");
    console.error("ExampleDiff: " + safe.slice(0, 700));
    process.exitCode = 2;
  });
