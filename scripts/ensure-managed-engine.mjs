// DG-428: the hosted services validate with a private content engine bundle
// (.managed/content-engine.mjs) that nothing in the repository tracks. A fresh worktree has
// none, and one built before a source change is stale, so the unit tests and DB suites that
// reach the services fail for want of a build step (StoreError "unavailable", "content engine
// missing"). Before such a run, the gate, the DB runner and `pnpm test` call this: it rebuilds
// the bundle when it is missing or no longer matches its sources, and leaves a current one
// alone. A failed build ends the run with one line naming the build command.
//
// "Matches its sources" is decided by content, not timestamps: the build records the SHA-256
// of every repository module it bundled, plus the inputs the module list does not show (the
// build script, the pack plugin, the lock file for packages and patches, the pack files the
// plugin reads, ATLAS_PACK). A checkout, a rebase or a copied file never makes a current
// bundle look stale, and a changed dependency never makes a stale one look current. A bundle
// built some other way (`pnpm build:managed`, `pnpm dev:managed`) has no record and is rebuilt
// once, about a second.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));

export const ENGINE = ".managed/content-engine.mjs";
export const RECORD = "node_modules/.cache/atlas-engine/sources.json";
export const BUILD_COMMAND = "node scripts/build-managed-engine.mjs";
// What shapes the bundle without appearing among its modules.
export const BUILD_INPUTS = Object.freeze([
  "scripts/build-managed-engine.mjs",
  "scripts/managed-release-sources.mjs",
  "server/organization-pack-plugin.mjs",
  "server/organization-pack.mjs",
  "pnpm-lock.yaml",
]);
const VERSION = 1;

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const hashOf = (root, rel) => {
  try {
    return sha256(fs.readFileSync(path.resolve(root, rel)));
  } catch {
    return "absent";
  }
};

function packFiles(root) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (entry.isFile()) out.push(rel);
    }
  };
  walk("pack");
  return out;
}

/** The repository files a build output bundled: absolute ids under root, outside node_modules. */
export function bundledFiles(root, output) {
  const files = new Set();
  const outputs = Array.isArray(output) ? output : [output];
  for (const result of outputs)
    for (const chunk of result?.output ?? [])
      for (const id of chunk.moduleIds ?? Object.keys(chunk.modules ?? {})) {
        if (!id || id.startsWith("\0")) continue;
        const file = id.split("?")[0];
        if (!path.isAbsolute(file)) continue;
        const rel = path.relative(root, file);
        if (
          rel.startsWith("..") ||
          rel.split(path.sep).includes("node_modules")
        )
          continue;
        files.add(rel.split(path.sep).join("/"));
      }
  return [...files];
}

function inputs(root, modules, env) {
  const names = [
    ...new Set([...modules, ...BUILD_INPUTS, ...packFiles(root)]),
  ].sort();
  return {
    pack: (env.ATLAS_PACK ?? "").trim(),
    files: Object.fromEntries(names.map((name) => [name, hashOf(root, name)])),
  };
}

/**
 * Whether the bundle at `engine` matches its sources: `{ state, reason }`, state one of
 * "current", "missing", "unrecorded" (no record of this exact bundle) or "stale".
 */
export function engineState({
  root = repoRoot,
  engine = ENGINE,
  record = RECORD,
  env = process.env,
} = {}) {
  const bundle = hashOf(root, engine);
  if (bundle === "absent")
    return { state: "missing", reason: `${engine} is missing` };
  let saved = null;
  try {
    saved = JSON.parse(fs.readFileSync(path.resolve(root, record), "utf8"));
  } catch {
    // no record: built some other way
  }
  if (
    saved?.version !== VERSION ||
    saved.engine !== bundle ||
    !saved.files ||
    typeof saved.files !== "object"
  )
    return {
      state: "unrecorded",
      reason: `no record of which sources built ${engine}`,
    };
  const now = inputs(root, Object.keys(saved.files), env);
  if (now.pack !== saved.pack)
    return { state: "stale", reason: "ATLAS_PACK changed since the build" };
  for (const name of new Set([
    ...Object.keys(now.files),
    ...Object.keys(saved.files),
  ]))
    if (now.files[name] !== saved.files[name])
      return { state: "stale", reason: `${name} changed since the build` };
  return { state: "current", reason: `${engine} matches its sources` };
}

async function defaultBuild({ root, engine }) {
  const { buildManagedEngine } = await import("./build-managed-engine.mjs");
  return buildManagedEngine({
    outDir: path.dirname(path.resolve(root, engine)),
  });
}

/**
 * Builds the bundle unless it is current, then records its sources. Resolves to the state
 * found before any build; rejects with one line naming the build command when the build fails.
 */
export async function ensureEngine({
  root = repoRoot,
  engine = ENGINE,
  record = RECORD,
  env = process.env,
  build = defaultBuild,
  log = (line) => console.log(line),
} = {}) {
  const found = engineState({ root, engine, record, env });
  if (found.state === "current") {
    log(`content engine bundle: current`);
    return found;
  }
  log(`content engine bundle: ${found.reason}; building it`);
  let output;
  try {
    output = await build({ root, engine });
  } catch (error) {
    const first = String(error?.message ?? error).split("\n")[0];
    throw new Error(
      `content engine bundle: ${found.reason} and building it failed (${first}). Build it with \`${BUILD_COMMAND}\`, then run again.`,
      { cause: error },
    );
  }
  const bundle = hashOf(root, engine);
  if (bundle === "absent")
    throw new Error(
      `content engine bundle: the build wrote no ${engine}. Build it with \`${BUILD_COMMAND}\`, then run again.`,
    );
  const recordPath = path.resolve(root, record);
  fs.mkdirSync(path.dirname(recordPath), { recursive: true });
  fs.writeFileSync(
    recordPath,
    JSON.stringify({
      version: VERSION,
      engine: bundle,
      ...inputs(root, bundledFiles(root, output), env),
    }) + "\n",
  );
  return found;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  try {
    await ensureEngine();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
