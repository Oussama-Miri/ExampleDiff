import MarkdownIt from "markdown-it";
import type { Snippet } from "./types.js";

// Parse Markdown without rendering it. HTML block recognition is necessary so
// documentation hidden in HTML comments does not become a live example.
const parser = new MarkdownIt("commonmark", { html: true });

/** Extract fenced TypeScript examples in document order. Lines are one-based. */
export function extractExamples(markdown: string): Snippet[] {
  const tokens = parser.parse(markdown.replace(/^\uFEFF/, ""), {});
  const examples: Snippet[] = [];
  let heading = "";
  for (const [index, token] of tokens.entries()) {
    if (token.type === "heading_open") heading = tokens[index + 1]?.content.trim() ?? "";
    if (token.type !== "fence" || !token.map || !token.content.trim()) continue;
    const [language, ...flags] = token.info.trim().toLowerCase().split(/\s+/);
    if (language !== "ts" && language !== "typescript" && language !== "tsx") continue;
    if (flags.includes("examplediff-skip")) continue;
    examples.push({
      line: token.map[0] + 2,
      heading,
      language: language === "tsx" ? "tsx" : "ts",
      code: token.content,
    });
  }
  return examples;
}
