import assert from "node:assert/strict";
import { test } from "node:test";
import { extractExamples } from "../dist/markdown.js";

test("parses CommonMark fences, preserves source lines, normalizes CRLF and skips HTML comments", () => {
  const input = [
    "\uFEFF# Configure",
    "",
    "<!--",
    "```ts",
    "ignored",
    "```",
    "-->",
    "",
    "~~~typescript title=hello",
    "const x = 1;",
    "~~~",
    "",
    "Component",
    "---------",
    "",
    "> ```TSX",
    "> <Hello />",
    "> ```",
  ].join("\r\n");
  assert.deepEqual(extractExamples(input), [
    { language: "ts", line: 10, heading: "Configure", code: "const x = 1;\n" },
    { language: "tsx", line: 17, heading: "Component", code: "<Hello />\n" },
  ]);
});

test("skips empty blocks, examples inside other code, other languages and intentional exclusions", () => {
  const input = [
    "````md",
    "```ts",
    "not real",
    "```",
    "````",
    "```ts",
    "   ",
    "```",
    "```javascript",
    "no",
    "```",
    "```ts examplediff-skip",
    "no",
    "```",
    "```ts",
    "yes",
    "```",
  ].join("\n");
  assert.deepEqual(extractExamples(input), [
    { language: "ts", line: 16, heading: "", code: "yes\n" },
  ]);
});
