# Security

Use the [private vulnerability reporting form](https://github.com/Oussama-Miri/ExampleDiff/security/advisories/new) to report security issues in the latest release. Include the affected version, environment, impact and a minimal reproduction with synthetic data. Please keep sensitive reports out of public issues.

## Running checks

- Use trusted packages and prefer a fresh, unprivileged CI runner for contributions from outside your project. Give the job read-only repository access and no deployment credentials. Build untrusted changes in isolation.
- ExampleDiff uses the TypeScript compiler without emitting or running the examples. The compiler reads the isolated dependency tree and its own standard libraries. It does not load compiler plugins or project tsconfig files.
- npm still downloads, unpacks and resolves dependencies. The comparison uses temporary consumer directories, disables lifecycle scripts, keeps the caller's npm configuration separate and skips bin links. These measures do not provide a sandbox. Use a supported Node.js and npm release and limit network access where appropriate.
- The package inputs support the public npm registry and local build artifacts. Private registry credentials are not forwarded. Avoid exposing private paths or source information through reports and CI logs.
- The composite action builds its own pinned dependencies with npm. Pin external actions to reviewed commits and use the normal `pull_request` event for untrusted changes.
