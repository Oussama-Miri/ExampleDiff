import { stripVTControlCharacters } from "node:util";
import type { Report } from "./types.js";

type Format = "text" | "json" | "markdown" | "github";
type Severity = "warning" | "error";

// Every human-facing field stays on one line, including multiline TS diagnostics.
// The legacy GitHub runner also recognizes commands embedded mid-line as ##[...].
function inline(value: string, limit = 160): string {
  const cleaned = stripVTControlCharacters(value)
    .replace(/[\s\p{Cc}\p{Cf}]+/gu, " ")
    .replaceAll("##[", "## [")
    .replace(/:{2,}/g, ": :")
    .trim();
  if (cleaned.length <= limit) return cleaned;
  return cleaned.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

// Code spans keep GitHub from linking mentions after entity decoding. Inline
// HTML still requires escaping Markdown markup and GFM table delimiters.
function markdownCode(value: string): string {
  const safe = value.replace(
    /[&<>|\\`[\]*_@#~$!]|:(?=\/\/)/g,
    (char) => `&#${char.charCodeAt(0)};`,
  );
  return `<code>${safe}</code>`;
}

function annotationPath(report: Report): string | undefined {
  const path = report.docs.replaceAll("\\", "/").replace(/^\.\//, "");
  // Line numbers from a published package may point to unrelated code in the checkout.
  if (path.startsWith(`${report.packageName}@${report.baseline}/`)) return;
  if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) || path.split("/").includes(".."))
    return;
  if (path !== inline(path, 512)) return;
  return path.replaceAll("%", "%25").replaceAll(":", "%3A").replaceAll(",", "%2C");
}

export function formatReport(report: Report, format: Format, severity: Severity = "error"): string {
  if (format === "json") {
    // Keep decoded JSON lossless even when stdout is a workflow log.
    return JSON.stringify(report, null, 2)
      .replaceAll("##[", "\\u0023#[")
      .replace(/[\u007f-\u009f\u2028\u2029\p{Cf}]/gu, (char) =>
        char
          .split("")
          .map((part) => "\\u" + part.charCodeAt(0).toString(16).padStart(4, "0"))
          .join(""),
      );
  }

  const { total, passed, broken, skipped } = report.summary;
  const title = `${inline(report.packageName)} ${inline(report.baseline)} → ${inline(report.candidate)}`;
  const source = inline(report.docs, 512);
  const summary = `${total} ${total === 1 ? "example" : "examples"} · ${passed} passed · ${broken} broken · ${skipped} skipped`;
  const md = format === "markdown";
  const lines = md
    ? [`## ExampleDiff · ${markdownCode(title)}`, "", `${markdownCode(source)} · ${summary}`]
    : [`ExampleDiff  ${title}`, `Source  ${source} · ${summary}`];

  const noBaseline = passed + broken === 0;
  if (total === 0) {
    lines.push("", "No TypeScript examples found. Add a fenced ts or tsx example.");
  } else if (noBaseline) {
    lines.push("", "No examples compiled against the baseline. Check imports and shared setup.");
  }

  const examples = report.examples.filter(
    (example) => example.status === (noBaseline ? "skipped" : "broken"),
  );
  const visible = examples.slice(0, noBaseline ? 3 : 50);
  if (md && visible.length) {
    const label = noBaseline ? "First baseline error" : "First new error";
    lines.push("", `| Location | Section | ${label} |`, "| --- | --- | --- |");
  }

  const file = annotationPath(report);
  for (const example of visible) {
    const diagnostics = noBaseline ? example.baseline : example.candidate;
    const diagnostic = diagnostics[0];
    if (!diagnostic) continue;
    const { line, column, code, inSetup } = diagnostic;
    const heading = inline(example.heading) || `Example at line ${example.line}`;
    const location = inSetup
      ? `setup:${line}:${column} (example at line ${example.line})`
      : `${source}:${line}:${column}`;
    const more = diagnostics.length > 1 ? ` (+${diagnostics.length - 1} more)` : "";
    const description = `TS${code}  ${inline(diagnostic.message, 320)}${more}`;
    if (md) {
      lines.push(
        `| ${markdownCode(location)} | ${markdownCode(heading)} | ${markdownCode(description)} |`,
      );
    } else if (format === "github") {
      const position = file && !inSetup ? `file=${file},line=${line},col=${column},` : "";
      const message = `${location} · ${heading} · ${description}`.replaceAll("%", "%25");
      lines.push(`::${noBaseline ? "warning" : severity} ${position}title=ExampleDiff::${message}`);
    } else {
      lines.push("", `  ${location}  ${heading}`, `    ${description}`);
    }
  }

  if (examples.length > visible.length) {
    lines.push(
      "",
      `Showing ${visible.length} of ${examples.length} affected examples. Use --format json for the full report.`,
    );
  } else if (!noBaseline && skipped > 0) {
    lines.push(
      "",
      "Skipped examples already failed on the baseline. Use --format json for details.",
    );
  }
  return lines.join("\n");
}
