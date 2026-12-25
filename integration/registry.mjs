// Opt in with npm run test:registry. These are real npm releases.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, exitCode } from "../dist/index.js";

for (const [version, broken] of [
  ["3.24.3", 0],
  ["4.0.0", 20],
]) {
  test(`Zod 3.24.2 README against Zod ${version}`, async () => {
    const report = await compare({
      baseline: "zod@3.24.2",
      candidate: "zod@" + version,
      setup: "examples/zod-setup.ts",
    });
    assert.deepEqual(report.summary, { total: 163, passed: 119 - broken, broken, skipped: 44 });
    assert.equal(exitCode(report), broken ? 1 : 0);
    if (broken) {
      const ip = report.examples.find((example) => example.line === 960);
      assert.equal(ip.status, "broken");
      assert.equal(ip.candidate[0].code, 2339);
    }
  });
}
