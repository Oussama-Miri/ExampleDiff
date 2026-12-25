# ExampleDiff

[![CI](https://github.com/Oussama-Miri/ExampleDiff/actions/workflows/ci.yml/badge.svg)](https://github.com/Oussama-Miri/ExampleDiff/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Oussama-Miri/ExampleDiff)](https://github.com/Oussama-Miri/ExampleDiff/releases)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**Will the code your users copied last month still compile after this release?**

ExampleDiff takes the TypeScript examples from your last published README and checks them against both versions of your npm package. It reports the exact lines that newly fail, even when the pull request updates the documentation and the implementation together.

```text
ExampleDiff  @examplediff/calendar 1.0.0 → 2.0.0
Source  @examplediff/calendar@1.0.0/README.md · 2 examples · 1 passed · 1 broken · 0 skipped

  @examplediff/calendar@1.0.0/README.md:7:31  Schedule an event
    TS2554  Expected 1 arguments, but got 2.
```

In the [demo](examples/v1/README.md), the old `schedule(title, date)` call now requires [a single object](examples/v2/README.md). The cancellation example still works. Both versions of the README are correct for their respective releases.

## Try it locally

Use **Node.js 22 or newer** with npm. The included demo uses two local packages and needs no API key or external service after installation.

```sh
git clone https://github.com/Oussama-Miri/ExampleDiff.git
cd ExampleDiff
npm ci --ignore-scripts
npm run demo
```

The demo uses `--no-fail` so you can inspect the intentional incompatibility. Run `node dist/cli.js ./examples/v1 ./examples/v2` to see the normal failing exit code.

## Check your library

Install the prebuilt [GitHub release](https://github.com/Oussama-Miri/ExampleDiff/releases/tag/v0.1.0) in the project you maintain.

```sh
npm install --save-dev --allow-remote=root https://github.com/Oussama-Miri/ExampleDiff/releases/download/v0.1.0/examplediff-0.1.0.tgz
```

The flag allows direct URL dependencies for this command. With npm 12, use `npm ci --allow-remote=root` when reinstalling from that lockfile. If your project disallows remote dependencies, [download the archive](https://github.com/Oussama-Miri/ExampleDiff/releases/download/v0.1.0/examplediff-0.1.0.tgz), check its SHA-256 against the release notes, and run `npm install --save-dev ./examplediff-0.1.0.tgz`. Keep that file available at the same path for future installs.

Build your package first. Replace `my-lib@1.2.3` with your actual published name and exact version.

```sh
npx examplediff my-lib@1.2.3 .
npx examplediff my-lib@1.2.3 ./my-lib-1.3.0.tgz --format markdown
npx examplediff my-lib@1.2.3 . --docs docs/quickstart.md --format json --output report.json
```

Either input can be an exact public npm version, a local directory such as `./packages/core`, or a local `.tgz`. Both must declare the same package name. Directories are packed first, so missing files and export map mistakes surface as they would for a consumer.

## GitHub Action

Add this check to a job **after building your library** with Node.js 22+ and npm. The action requires only read access to the checkout. Pin the release to a reviewed commit SHA when your workflow requires immutable action references.

```yaml
- name: Check last release's examples
  uses: Oussama-Miri/ExampleDiff@v0.1.0
  with:
    baseline: my-lib@1.2.3
    candidate: .
```

The action writes a Markdown job summary. With `docs: docs/quickstart.md`, diagnostics can also annotate that file in the checkout. The default uses the published README, so its line numbers stay attached to the release instead of pointing at an unrelated line in the PR.

| Input              | Default         | Use                                              |
| ------------------ | --------------- | ------------------------------------------------ |
| `baseline`         | Required        | Older package or archive                         |
| `candidate`        | `.`             | Built version under review                       |
| `docs`             | Baseline README | One Markdown file from the checkout              |
| `setup`            | Empty           | Shared TypeScript file, e.g. `examples/setup.ts` |
| `fail-on-breaking` | `true`          | Set to `false` for an advisory check             |
| `fail-on-skip`     | `false`         | Set to `true` to require a clean baseline        |

## Reading a report

| Result      | What it means                                                                           |
| ----------- | --------------------------------------------------------------------------------------- |
| **Passed**  | The example type-checks on both releases.                                               |
| **Broken**  | It compiled on the baseline and now fails. Review the change or document the migration. |
| **Skipped** | It already failed on the baseline. Inspect both sets of diagnostics in JSON.            |

An empty document or a run with zero baseline passes always returns **exit code 2**. An incomplete check should never look like a successful release check.

- **Exit 0** means success. Use `--no-fail` for advisory reports on planned breaking releases.
- **Exit 1** means a new incompatibility, or any baseline failure with `--fail-on-skip`.
- **Exit 2** means invalid input, a failed install or an unusable baseline.

Use `--format text` (default), `json`, `markdown` or `github`. Use `--output <file>` to save a report. See the [versioned JSON schema](docs/report.schema.json) and [Node API](docs/usage.md#node-api).

## Use it from TypeScript

Build a migration checklist from a release comparison. Each result links a failing example back to the first line of its code block.

```ts
import { compare } from "examplediff";

const report = await compare({ baseline: "my-lib@1.2.3", candidate: "." });
for (const example of report.examples) {
  if (example.status === "broken") {
    console.log(report.docs, example.line, example.heading);
  }
}
```

The packaging check in this repository uses ExampleDiff to type-check this snippet against the actual release archive.

## Real release check

From the cloned repository, run `npm run test:registry` to reproduce these comparisons of the Zod 3.24.2 README with [shared setup](examples/zod-setup.ts).

| Candidate  | Passed | Broken | Skipped |
| ---------- | -----: | -----: | ------: |
| Zod 3.24.3 |    119 |      0 |      44 |
| Zod 4.0.0  |     99 |     20 |      44 |

One example uses `z.string().ip()`, an API [intentionally removed in Zod 4](https://zod.dev/v4/changelog). Multiple examples can cover the same change. Counts describe examples, not unique bugs.

## Scope and safety

ExampleDiff checks TypeScript types without running Markdown code. It uses clean npm installs with lifecycle scripts disabled. Use trusted packages or a disposable runner with limited permissions. npm still resolves dependencies over the network. See [security guidance](SECURITY.md).

The first release supports independent `ts`, `typescript` and `tsx` fenced blocks. Runtime changes, examples that need a browser, private registries, and local imports from adjacent files are outside this check. See [setup, exclusions and compiler options](docs/usage.md).

[Contributing](CONTRIBUTING.md) · [Report a bug](https://github.com/Oussama-Miri/ExampleDiff/issues/new/choose) · [MIT license](LICENSE)
