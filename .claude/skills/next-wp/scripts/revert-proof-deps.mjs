// Dependencies for the revert proof's scratch tree. A branch that adds a package needs a
// node_modules that has it; the main checkout's often does not. pnpm records the lockfile it
// installed from in node_modules/.pnpm/lock.yaml, so a node_modules is usable for a head when
// that record equals the head's pnpm-lock.yaml. Order: the reviewed worktree, the main
// checkout, an offline install from the lockfile, otherwise "none" (every verdict is then
// inconclusive; never fails-at-head, never the network).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";

const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, canonical(value[key])]),
        )
      : value;

const read = (file) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

// Byte equality first; otherwise the parsed documents, key order ignored.
export function lockfilesMatch(recordedText, headText) {
  if (recordedText == null || headText == null) return false;
  if (recordedText === headText) return true;
  try {
    return (
      JSON.stringify(canonical(parse(recordedText))) ===
      JSON.stringify(canonical(parse(headText)))
    );
  } catch {
    return false;
  }
}

// --offline keeps pnpm off the registry; --ignore-scripts keeps dependency lifecycle scripts
// (which could reach the network) from running. REVERT_PROOF_PNPM is a test-only stand-in for
// pnpm (.claude/hooks/tests/revert-proof.test.mjs); nothing else sets it.
export function offlineInstall(tree, env = process.env) {
  const res = spawnSync(
    env.REVERT_PROOF_PNPM || "pnpm",
    ["install", "--frozen-lockfile", "--offline", "--ignore-scripts"],
    { cwd: tree, encoding: "utf8", timeout: 300_000, maxBuffer: 1 << 28 },
  );
  return {
    ok: res.status === 0,
    detail: (res.error?.message ?? `${res.stderr ?? ""}`.trim()).slice(-300),
  };
}

// candidates: [{ source: "worktree" | "main", dir }] in preference order.
// Returns { source, dir?, reason? }; "dir" is the node_modules directory to link.
export function chooseDependencies({
  tree,
  candidates,
  install = offlineInstall,
}) {
  const headLock = read(path.join(tree, "pnpm-lock.yaml"));
  if (headLock == null) {
    const fallback = candidates.find((c) =>
      fs.existsSync(path.join(c.dir, "node_modules")),
    );
    return fallback
      ? {
          source: fallback.source,
          dir: path.join(fallback.dir, "node_modules"),
          reason: "no pnpm-lock.yaml at the head; shared node_modules",
        }
      : { source: "none", reason: "no pnpm-lock.yaml and no node_modules" };
  }
  for (const { source, dir } of candidates) {
    const recorded = read(path.join(dir, "node_modules/.pnpm/lock.yaml"));
    if (lockfilesMatch(recorded, headLock))
      return { source, dir: path.join(dir, "node_modules") };
  }
  const result = install(tree);
  if (result.ok) return { source: "installed" };
  return {
    source: "none",
    reason: `dependencies: no node_modules matches the head lockfile and the offline install failed${result.detail ? ` (${result.detail})` : ""}`,
  };
}
