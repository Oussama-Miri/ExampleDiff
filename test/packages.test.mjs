import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { preparePackage } from "../dist/packages.js";

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), "examplediff-packages-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}

test("rejects floating versions, options, git URLs, aliases and other protocols before invoking npm", async (t) => {
  const work = await workspace(t);
  for (const spec of [
    "",
    "foo",
    "a@latest",
    "a@1.2",
    "a@^1.0.0",
    "@org/lib@0.1.2-01",
    "a@1.0.0 --prefix=x",
    "--prefix=evil",
    "npm:foo@1.2.3",
    "https://example.org/pkg.tgz",
    "org/repo@1.0.0",
    "git+ssh://git@example.org/foo",
    "file:./foo.tgz",
  ]) {
    await assert.rejects(preparePackage(spec, join(work, "app")), /exact npm version/, spec);
  }
  assert.deepEqual(await readdir(work), []);
});

test("packs a scoped library in an isolated consumer and accepts the resulting archive", async (t) => {
  const work = await workspace(t);
  const source = join(work, "a package & more");
  await mkdir(source);
  const trap = 'node -e "process.exit(99)"';
  const data = {
    name: "@example/test-package",
    version: "1.0.0-rc.1",
    files: ["index.d.ts"],
    types: "index.d.ts",
    scripts: {
      prepare: trap,
      prepack: trap,
      postpack: trap,
      preinstall: trap,
      install: trap,
      postinstall: trap,
    },
  };
  await writeFile(join(source, "package.json"), JSON.stringify(data));
  await writeFile(join(source, "index.d.ts"), "export declare const ok: boolean;");
  await writeFile(join(source, "unpublished.ts"), "export {};");
  await writeFile(join(source, "README.md"), "# Example");
  await writeFile(join(source, ".npmrc"), "dry-run=true\n");

  const first = join(work, "first");
  const pkg = await preparePackage(source, first);
  assert.equal(pkg.name, data.name);
  assert.equal(pkg.version, data.version);
  assert.deepEqual(JSON.parse(await readFile(join(source, "package.json"), "utf8")), data);
  assert.equal(
    JSON.parse(await readFile(join(pkg.directory, "package.json"), "utf8")).scripts.postinstall,
    trap,
  );
  assert.equal(await readFile(join(pkg.directory, "README.md"), "utf8"), "# Example");
  await assert.rejects(access(join(pkg.directory, "unpublished.ts")), { code: "ENOENT" });
  await assert.rejects(access(join(source, "node_modules")), { code: "ENOENT" });
  const packed = (await readdir(first)).find((entry) => entry.endsWith(".tgz"));
  const other = await preparePackage(join(first, packed), join(work, "second"));
  assert.equal(other.name, data.name);
  assert.equal(other.version, data.version);
  assert.notEqual(other.directory, pkg.directory);
  assert.equal(
    await readFile(join(other.directory, "index.d.ts"), "utf8"),
    "export declare const ok: boolean;",
  );
});

test("rejects local directories without a valid package manifest and invalid archives", async (t) => {
  const work = await workspace(t);
  const empty = join(work, "empty");
  await mkdir(empty);
  await assert.rejects(preparePackage(empty, join(work, "a")), /package\.json/);
  await writeFile(
    join(empty, "package.json"),
    JSON.stringify({ name: "../../bad", version: "1.0.0" }),
  );
  await assert.rejects(preparePackage(empty, join(work, "b")), /valid npm name/);
  await writeFile(
    join(empty, "package.json"),
    JSON.stringify({
      name: "bundled",
      version: "1.0.0",
      scripts: { prepare: "exit 1" },
      bundleDependencies: ["dep"],
    }),
  );
  await assert.rejects(preparePackage(empty, join(work, "bundled")), /already built .tgz/);
  const bad = join(work, "broken.tgz");
  await writeFile(bad, "invalid");
  await assert.rejects(preparePackage(bad, join(work, "c")), /npm install failed/);
});
