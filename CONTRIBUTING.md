# Contributing to ExampleDiff

A small, reproducible pair of npm packages is especially useful. If a report seems wrong, include the exact versions, the Markdown block and any setup needed to reproduce it. Use public or synthetic examples and remove credentials and private paths. See [SECURITY.md](SECURITY.md) for sensitive issues.

## Development

Use Node.js 22 or later and npm, then run the following from the repository root.

```sh
npm ci --ignore-scripts
npm test
npm run demo
npm run format:check
```

`npm test` builds the CLI and runs the local Node test suite. The demo checks two fixture packages. To reproduce the public registry comparisons, run `npm run test:registry` with internet access.

## Before opening a pull request

1. Describe the behavior that should change and why it affects a library consumer.
2. Add a regression test under `test/`. Prefer a minimal local fixture over a live dependency. Keep network-dependent checks in `integration/`.
3. Run `npm run format` and `npm test`. Update the README or [usage guide](docs/usage.md) when behavior changes.
4. If you change report fields, update the schema, declarations and tests together. Preserve existing report consumers or introduce a new schema version.

The comparison flow starts in `src/index.ts`. Package preparation lives in `src/packages.ts`, parsing in `src/markdown.ts`, type-checking in `src/compiler.ts`, and output formatting in `src/report.ts`. Keep diagnostic line mapping accurate and avoid executing code supplied by examples.
