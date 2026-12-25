# Using ExampleDiff

## Choose a baseline

Compare the **same examples** against both packages. By default, ExampleDiff reads the README shipped inside the older package. This also checks whether earlier consumers can still import the entry points they used.

- Pin the exact release, including the scope if present, such as `@acme/ui@2.1.0`. Tags, ranges, remote tarball URLs and Git references are unsupported as comparison inputs.
- Pass `.` or an explicit relative or absolute path for a built directory. For a monorepo, point directly at a publishable workspace. Resolve workspace dependencies before comparing.
- Prefer a prebuilt `.tgz` when your publish pipeline transforms files. Use the exact archive you intend to ship. If a directory defines both a `prepare` hook and bundled dependencies, a tarball is required.
- Pass `--docs path/to/examples.md` if the package omits a README or your public contract lives in a separate guide. Use a file from the older release to check backwards compatibility. A current guide may include APIs that the baseline has never supported.

The CLI checks one document per invocation. It accepts up to 500 examples and limits each input text file to 2 MiB. The package step can take up to two minutes per npm command. Each run creates isolated consumers under the system temporary directory and removes them on completion. The npm download cache can persist.

## Shared setup

Each example is a separate module. Declarations in one block do not leak into the next. If the docs assume an import or an ambient variable, put it in a setup file.

```ts
// setup.ts
import { z } from "zod";
```

From a built checkout, try a major release in advisory mode.

```sh
node dist/cli.js zod@3.24.2 zod@4.0.0 --setup examples/zod-setup.ts --no-fail
```

ExampleDiff prepends the setup to each block. It de-duplicates matching import clauses from the same module. Renamed or partially overlapping imports may need manual adjustment. A diagnostic marked `inSetup` points at the setup file. Other diagnostic lines point at the original Markdown. Columns are within the extracted code, excluding any Markdown indentation.

## Select examples

Use fenced code blocks labelled `ts`, `typescript` or `tsx`. Backticks and tildes work. Examples in HTML comments, empty blocks and other languages are ignored. Exclude an intentional non-example by adding the `examplediff-skip` flag to the opening fence.

````md
## Public usage

```ts
import { schedule } from "@examplediff/calendar";
schedule("Coffee", new Date());
```

```ts examplediff-skip
// Pseudocode
schedule(...);
```
````

Explicit exclusions are not included in the totals. **Skipped** means that an included example failed to type-check against the baseline. Use `--fail-on-skip` if you want every included example to be valid. It can still cause exit 1 when `--no-fail` is present.

## Node API

The package exports an ESM API and TypeScript declarations. A comparison returns a report even when examples break. Invalid inputs or installation failures reject the promise.

```js
import { compare, exitCode, formatReport } from "examplediff";

const report = await compare({
  baseline: "my-lib@1.2.3",
  candidate: ".",
  docs: "docs/quickstart.md", // optional
});

console.log(formatReport(report, "markdown"));
process.exitCode = exitCode(report, { failOnSkip: true });
```

`extractExamples(markdown)` returns the parsed examples without installing anything. `formatReport(report, "json")` emits the complete [v1 report](report.schema.json). Human-readable formats show the first error for up to 50 newly failing examples. When every example fails on the baseline, the first three baseline errors are shown.

## What the result proves

The checker uses the pinned TypeScript version with strict mode, ES2022, ESNext modules, bundler resolution, JSX preserve, `noEmit`, `noUncheckedSideEffectImports`, `skipLibCheck` and no automatically included ambient type packages. It does not load your tsconfig. The compiler sees standard TypeScript libraries and the isolated install. Your checkout's source aliases and development dependencies are unavailable.

The compiler can only check the code it sees. A standalone block with no package import may pass without exercising the library. Similarly, examples with `any` or error suppression provide limited evidence. Treat the report as coverage of your documented calls alongside your runtime tests and other compatibility checks.

npm resolves transitive dependencies separately for each package, so their versions may change between runs. A newly failing example can reflect a change in a dependency or a missing shipped declaration. Inspect the diagnostic before attributing it to a specific commit.
