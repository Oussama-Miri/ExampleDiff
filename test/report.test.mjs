import assert from "node:assert/strict";
import test from "node:test";
import MarkdownIt from "markdown-it";
import { formatReport } from "../dist/report.js";

const error = { line: 12, column: 9, code: 2339, message: "Property 'start' does not exist." };
const oldError = { line: 21, column: 3, code: 2304, message: "Cannot find name client." };
const passed = { line: 3, heading: "Setup", status: "passed", baseline: [], candidate: [] };
const broken = {
  line: 10,
  heading: "Quick start",
  status: "broken",
  baseline: [],
  candidate: [error],
};
const skipped = {
  line: 21,
  heading: "Incomplete",
  status: "skipped",
  baseline: [oldError],
  candidate: [],
};

function report(examples = [passed, broken, skipped], docs = "README.md") {
  const summary = { total: examples.length, passed: 0, skipped: 0, broken: 0 };
  for (const example of examples) summary[example.status]++;
  return {
    schemaVersion: 1,
    packageName: "@example/tools",
    baseline: "1.2.0",
    candidate: "1.3.0",
    docs,
    summary,
    examples,
  };
}

test("text highlights only regressions, using the diagnostic line in the original document", () => {
  const result = formatReport(report(), "text");
  assert.match(result, /ExampleDiff.*@example\/tools 1\.2\.0 → 1\.3\.0/);
  assert.match(result, /3 examples · 1 passed · 1 broken · 1 skipped/);
  assert.match(result, /README\.md:12:9\s+Quick start\n\s+TS2339\s+Property 'start'/);
  assert.doesNotMatch(result, /TS2304|Incomplete/);
  assert.match(result, /Skipped examples already failed/);
  assert.equal(formatReport(report([passed]), "text").split("\n").length, 2);
});

test("reports explain empty input and include a sample of baseline failures when none compile", () => {
  assert.match(formatReport(report([]), "markdown"), /No TypeScript examples/);
  const data = report([skipped, skipped, skipped, skipped]);
  const text = formatReport(data, "text");
  assert.match(text, /No examples compiled/);
  assert.match(text, /README\.md:21:3/);
  assert.equal(text.match(/TS2304/g)?.length, 3);
  assert.match(text, /Showing 3 of 4/);
  assert.match(formatReport(data, "github"), /^::warning /m);
  assert.match(formatReport(data, "markdown"), /First baseline error/);
});

test("workflow annotations use the requested severity and escape property delimiters", () => {
  const data = report([broken], "./docs/%10,my:docs.md");
  const text = formatReport(data, "github", "warning");
  assert.match(
    text,
    /^::warning file=docs\/%2510%2Cmy%3Adocs.md,line=12,col=9,title=ExampleDiff::/m,
  );
  assert.match(text, /Quick start · TS2339/);
  assert.doesNotMatch(text, /^::error/m);
});

test("published, absolute and out-of-tree docs have no misleading checkout location", () => {
  for (const docs of [
    "@example/tools@1.2.0/README.md",
    "../old.md",
    "/tmp/README.md",
    "C:\\docs.md",
  ]) {
    const text = formatReport(report([broken], docs), "github");
    assert.match(text, /^::error title=ExampleDiff::/m);
    assert.ok(text.includes(docs + ":12:9"));
    assert.doesNotMatch(text, /file=/);
  }
});

test("setup failures stay separate from README annotations", () => {
  const data = report([{ ...broken, candidate: [{ ...error, line: 1, inSetup: true }] }]);
  const text = formatReport(data, "github");
  assert.match(text, /setup:1:9 \(example at line 10\)/);
  assert.doesNotMatch(text, /file=/);
});

test("Markdown keeps untrusted markup, mentions, and tables inert", () => {
  const heading = "@dev | #1 | ![logo](https://example.com) <details> `code`";
  const data = report([
    { ...broken, heading, candidate: [{ ...error, message: "A | B\n</code> <script>" }] },
  ]);
  const result = formatReport(data, "markdown");
  assert.doesNotMatch(result, /@dev|#1\b|!\[|<details>|<script>|`code`/);
  assert.match(result, /A &#124; B/);
  const rendered = new MarkdownIt({ html: true, linkify: true }).render(result);
  assert.equal(rendered.match(/<td>/g)?.length, 3);
  assert.match(rendered, /<code>@dev \| #1/);
  assert.doesNotMatch(rendered, /<img|<a |<script>|<details>/);
});

test("control characters and commands cannot create extra log directives, JSON round-trips", () => {
  const input = "\u001b[31mOops\u001b[0m\r\n::error::boom ##[add-mask] %0A \u202e\u2028\u009b";
  const data = report(
    [{ ...broken, heading: input, candidate: [{ ...error, message: input }] }],
    input,
  );
  for (const format of ["github", "text", "markdown", "json"]) {
    const result = formatReport(data, format);
    assert.doesNotMatch(result, /\u001b|\r|##\[|\u202e|\u2028|\u009b/);
    assert.equal(result.match(/^\s*::/gm)?.length ?? 0, format === "github" ? 1 : 0);
    if (format === "json") assert.deepEqual(JSON.parse(result), data);
    if (format === "github") assert.match(result, /%250A/);
  }
});

test("text stays compact for large reports while JSON preserves all diagnostics", () => {
  const data = report(
    Array(55).fill({ ...broken, candidate: [{ ...error, message: "x".repeat(2000) }, error] }),
  );
  const text = formatReport(data, "text");
  assert.match(text, /Showing 50 of 55/);
  assert.match(text, /… \(\+1 more\)/);
  assert.deepEqual(JSON.parse(formatReport(data, "json")), data);
});
