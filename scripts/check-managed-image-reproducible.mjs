import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstat,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * `pnpm check:managed-reproducible`: builds the managed runtime tree twice from
 * the same checkout and fails when the two trees differ in any way.
 *
 * Each round runs the real `scripts/build-managed.mjs` (a clean `dist/` and
 * private content engine, the frontend build included) and then
 * `--stage-runtime`, the same two steps the Dockerfile runs, into a fresh
 * temporary directory. The trees are compared by a content digest over the
 * sorted list of every entry: relative path, type, executable bit, size and
 * the SHA-256 of the content (a symbolic link: its target). Nothing is
 * excluded.
 *
 * Normalisation, and only this: file modification times are not part of the
 * digest (a copy sets them to the copy time, and a container layer carries
 * its own), and the process environment pins SOURCE_DATE_EPOCH (the commit
 * time of HEAD, or 0 outside git), TZ=UTC and LC_ALL=C for the two builds so
 * a tool that stamps a date or sorts by locale stamps the same value both
 * times. The build never reads the network. Optional `--image` additionally
 * builds the Docker runtime image twice with `--no-cache` and compares the
 * digest of `/app` exported from each. Local builds only: no image is
 * pushed, tagged for a registry or deployed, and the `--image` tags are
 * removed afterwards.
 *
 *   node scripts/check-managed-image-reproducible.mjs [--image] [--keep]
 */

const root = fileURLToPath(new URL("../", import.meta.url));

/** Digest lines (sorted) and their combined SHA-256 for every entry below `base`. */
export async function treeDigest(base) {
  const lines = [];
  const walk = async (dir) => {
    const entries = (await readdir(dir)).sort();
    for (const name of entries) {
      const full = join(dir, name);
      const path = relative(base, full).split(sep).join("/");
      const info = await lstat(full);
      if (info.isSymbolicLink())
        lines.push(`l ${path} -> ${await readlink(full)}`);
      else if (info.isDirectory()) {
        lines.push(`d ${path}`);
        await walk(full);
      } else if (info.isFile()) {
        const hash = createHash("sha256")
          .update(await readFile(full))
          .digest("hex");
        const executable = info.mode & 0o111 ? "x" : "-";
        lines.push(`f ${path} ${executable} ${info.size} ${hash}`);
      } else lines.push(`? ${path}`);
    }
  };
  await walk(base);
  lines.sort();
  const digest = createHash("sha256").update(lines.join("\n")).digest("hex");
  return { digest, lines };
}

/** Lines present in only one of two digests, for a readable failure. */
export function differences(a, b, limit = 20) {
  const left = new Set(a.lines);
  const right = new Set(b.lines);
  const only = (from, other, tag) =>
    from.lines
      .filter((line) => !other.has(line))
      .map((line) => `${tag} ${line}`);
  return [...only(a, right, "-"), ...only(b, left, "+")].slice(0, limit);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    ...options,
  });
  if (result.status !== 0)
    throw new Error(
      `${command} ${args.join(" ")} failed (exit ${result.status})\n${(result.stderr || result.stdout || "").slice(-3000)}`,
    );
  return result.stdout.trim();
}

function buildEnvironment() {
  let epoch = "0";
  try {
    epoch = run("git", ["log", "-1", "--format=%ct"]) || "0";
  } catch {
    // Not a git checkout: a fixed epoch is just as deterministic.
  }
  return {
    ...process.env,
    SOURCE_DATE_EPOCH: epoch,
    TZ: "UTC",
    LC_ALL: "C",
  };
}

async function treeRound(label, scratch, env) {
  const out = join(scratch, label);
  console.log(`[${label}] build:managed`);
  run(process.execPath, ["scripts/build-managed.mjs"], { env });
  console.log(`[${label}] stage-runtime`);
  run(process.execPath, ["scripts/build-managed.mjs", "--stage-runtime", out], {
    env,
  });
  return treeDigest(out);
}

async function imageRound(label, scratch) {
  const tag = `atlas-reproducible-check-${label}-${process.pid}`;
  const container = `${tag}-export`;
  const out = join(scratch, `image-${label}`);
  console.log(`[image ${label}] docker build --no-cache`);
  run("docker", ["build", "--no-cache", "--quiet", "--tag", tag, "."]);
  try {
    run("docker", ["create", "--name", container, tag]);
    run("docker", ["cp", `${container}:/app/.`, out]);
  } finally {
    spawnSync("docker", ["rm", "--force", container]);
    spawnSync("docker", ["rmi", "--force", tag]);
  }
  return treeDigest(out);
}

export async function checkReproducible({ image = false, keep = false } = {}) {
  const env = buildEnvironment();
  const scratch = await mkdtemp(join(tmpdir(), "atlas-reproducible-"));
  try {
    const first = await treeRound("tree-1", scratch, env);
    const second = await treeRound("tree-2", scratch, env);
    const result = {
      sourceDateEpoch: env.SOURCE_DATE_EPOCH,
      tree: {
        first: first.digest,
        second: second.digest,
        entries: first.lines.length,
        identical: first.digest === second.digest,
        differences: differences(first, second),
      },
    };
    if (image) {
      // The image copy of /app carries the layer's own modification times only.
      const a = await imageRound("1", scratch);
      const b = await imageRound("2", scratch);
      result.image = {
        first: a.digest,
        second: b.digest,
        entries: a.lines.length,
        identical: a.digest === b.digest,
        differences: differences(a, b),
      };
    }
    return result;
  } finally {
    if (!keep) await rm(scratch, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  try {
    const result = await checkReproducible({
      image: process.argv.includes("--image"),
      keep: process.argv.includes("--keep"),
    });
    console.log(JSON.stringify(result, null, 2));
    const ok = result.tree.identical && (result.image?.identical ?? true);
    if (!ok) {
      console.error("The managed runtime is not reproducible.");
      process.exitCode = 1;
    } else console.log("The managed runtime is reproducible.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
