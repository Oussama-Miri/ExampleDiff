import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { PreparedPackage } from "./types.js";

const execute = promisify(execFile);
const namePattern = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const versionPattern =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-([\da-z-]+(?:\.[\da-z-]+)*))?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i;

function validName(name: string): boolean {
  return (
    name.length <= 214 && namePattern.test(name) && !/^(?:node_modules|favicon\.ico)$/i.test(name)
  );
}

function validVersion(version: string): boolean {
  if (version.length > 256) return false;
  const match = versionPattern.exec(version);
  return !!match && !match[1]?.split(".").some((part) => /^0\d+$/.test(part));
}

type Identity = Pick<PreparedPackage, "name" | "version">;

function registryIdentity(spec: string): Identity | undefined {
  const at = spec.lastIndexOf("@");
  if (at <= 0) return;
  const name = spec.slice(0, at);
  const version = spec.slice(at + 1);
  if (validName(name) && validVersion(version)) return { name, version };
}

async function manifest(directory: string): Promise<Record<string, unknown>> {
  const file = join(directory, "package.json");
  try {
    const json: unknown = JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
    if (json && typeof json === "object" && !Array.isArray(json))
      return json as Record<string, unknown>;
  } catch {
    // Avoid displaying arbitrary file contents from JSON parse errors in CI.
  }
  throw new Error("Expected a readable package.json in the package directory.");
}

function identity({ name, version }: Record<string, unknown>): Identity {
  if (
    typeof name !== "string" ||
    !validName(name) ||
    typeof version !== "string" ||
    !validVersion(version)
  ) {
    throw new Error("The package.json needs a valid npm name and exact version.");
  }
  return { name, version };
}

// Never pass package names or paths to a shell. On Windows npm.cmd would need
// cmd.exe, so run npm's JavaScript entry point directly with the current Node.
function npmCommand(): [string, ...string[]] {
  if (process.platform !== "win32") return ["npm"];
  const dirs = [dirname(process.execPath), ...(process.env.PATH ?? "").split(delimiter)];
  for (const dir of dirs) {
    if (!isAbsolute(dir)) continue;
    const cli = join(dir, "node_modules", "npm", "bin", "npm-cli.js");
    if (existsSync(cli)) return [process.execPath, cli];
  }
  throw new Error("Could not locate npm. Install Node.js with npm on PATH.");
}

async function npm(root: string, action: "pack" | "install", input: string): Promise<void> {
  const [command, ...prefix] = npmCommand();
  // Keep npm settings and credentials from the caller's project and home out
  // of the isolated consumer. Retain networking and platform settings.
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      /^(?:path|home|userprofile|appdata|localappdata|systemroot|windir|comspec|tmp|temp|tmpdir|https?_proxy|no_proxy|node_extra_ca_certs|ssl_cert_file|ssl_cert_dir)$/i.test(
        key,
      )
    ) {
      env[key] = value;
    }
  }
  env.npm_config_userconfig = join(root, "user.npmrc");
  env.npm_config_globalconfig = join(root, "global.npmrc");
  // Deny npm child processes as a second guard against lifecycle scripts.
  // npm itself needs its normal file and network access.
  const supported = process.allowedNodeEnvironmentFlags;
  const permission = ["--permission", "--experimental-permission"].find((flag) =>
    supported.has(flag),
  );
  if (permission) {
    env.NODE_OPTIONS = permission + " --allow-fs-read=* --allow-fs-write=*";
    if (supported.has("--allow-net")) env.NODE_OPTIONS += " --allow-net";
  }
  const options =
    action === "pack"
      ? []
      : [
          "--no-package-lock",
          "--no-bin-links",
          "--save-exact",
          "--install-links",
          "--allow-git=none",
          "--allow-remote=none",
          "--allow-directory=none",
          "--allow-file=root",
        ];
  try {
    await execute(
      command,
      [
        ...prefix,
        action,
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        "--no-update-notifier",
        "--loglevel=error",
        "--fetch-retries=1",
        "--fetch-retry-mintimeout=1000",
        "--fetch-timeout=30000",
        ...options,
        "--",
        input,
      ],
      { cwd: root, env, windowsHide: true, timeout: 120_000, maxBuffer: 512 * 1024 },
    );
  } catch (error) {
    const failure = error as { code?: string; killed?: boolean; stderr?: string };
    if (failure.code === "ENOENT")
      throw new Error("Could not locate npm. Install Node.js with npm on PATH.");
    if (failure.killed) throw new Error(`npm ${action} exceeded the time or output limit.`);
    const code = failure.stderr?.match(/^npm (?:ERR!|error) code ([A-Z0-9_]+)$/m)?.[1];
    const hint =
      code === "ETARGET" || code === "E404"
        ? "Check the public package name and version."
        : code === "ERESOLVE"
          ? "Check the package's peer dependencies."
          : "Check the package contents, dependencies and access to the public npm registry.";
    throw new Error(`npm ${action} failed${code ? " (" + code + ")" : ""}. ${hint}`);
  }
}

// Older npm versions still run "prepare" during npm pack --ignore-scripts.
// In that case remove the prepare hook in a copy, never edit the checkout.
async function packSource(
  source: string,
  root: string,
  data: Record<string, unknown>,
): Promise<string> {
  const { scripts } = data;
  if (!scripts || typeof scripts !== "object" || !("prepare" in scripts)) return source;
  const bundled = data.bundleDependencies ?? data.bundledDependencies;
  if (bundled === true || (Array.isArray(bundled) && bundled.length > 0)) {
    throw new Error(
      "For a package with both prepare and bundled dependencies, pass an already built .tgz.",
    );
  }
  const copy = join(root, "pack-source");
  await cp(await realpath(source), copy, {
    recursive: true,
    filter: async (file) => {
      if (["node_modules", ".git", ".npmrc"].includes(basename(file))) return false;
      const info = await lstat(file);
      return info.isFile() || info.isDirectory();
    },
  });
  await writeFile(
    join(copy, "package.json"),
    JSON.stringify({
      ...data,
      scripts: { ...scripts, prepare: undefined },
    }),
  );
  return copy;
}

/**
 * Set up a consumer in a fresh caller-owned temporary directory. Always install
 * an artifact, never link the source checkout or its development dependencies.
 */
export async function preparePackage(spec: string, root: string): Promise<PreparedPackage> {
  let expected = registryIdentity(spec);
  if (
    !expected &&
    !isAbsolute(spec) &&
    !/^\.{1,2}(?:[/\\]|$)/.test(spec) &&
    !/^[^:\0\r\n]+\.tgz$/i.test(spec)
  ) {
    throw new Error(
      "Expected an exact npm version (name@1.2.3), a local .tgz, or a directory such as ./dist.",
    );
  }
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "package.json"), '{"private":true,"type":"module"}', { flag: "wx" });
  let input = spec;
  if (!expected) {
    const source = resolve(spec);
    const info = await stat(source).catch(() => undefined);
    if (info?.isDirectory()) {
      const data = await manifest(source);
      expected = identity(data);
      // Windows runners can give TEMP a short (8.3) path. npm 10 and 11
      // misresolve file URLs containing the resulting tilde in a directory.
      const packDirectory = await realpath(await packSource(source, root, data));
      await npm(root, "pack", pathToFileURL(packDirectory).href);
      const files = (await readdir(root)).filter((name) => name.endsWith(".tgz"));
      if (files.length !== 1)
        throw new Error("npm pack did not produce exactly one package archive.");
      input = "./" + files[0];
    } else if (info?.isFile() && /\.tgz$/i.test(spec)) {
      await copyFile(source, join(root, "artifact.tgz"));
      input = "./artifact.tgz";
    } else {
      throw new Error("Expected an existing local package directory or .tgz archive.");
    }
  }
  await npm(root, "install", input);

  // npm records the direct dependency name even for a tarball. Inspect this
  // rather than guessing from its filename or from hoisted dependencies.
  const { dependencies } = await manifest(root);
  const names = dependencies && typeof dependencies === "object" ? Object.keys(dependencies) : [];
  const name = names[0];
  if (names.length !== 1 || !name || !validName(name))
    throw new Error("Could not identify the installed package.");
  const directory = join(await realpath(root), "node_modules", name);
  if ((await realpath(directory)) !== directory)
    throw new Error("Expected a package installed inside the isolated project.");
  const installed = identity(await manifest(directory));
  if (
    installed.name !== name ||
    (expected && (installed.name !== expected.name || installed.version !== expected.version))
  ) {
    throw new Error("The installed package does not match the requested name and version.");
  }
  return { ...installed, directory };
}
