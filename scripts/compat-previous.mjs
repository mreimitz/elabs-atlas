// DG-61: can the previous release read what this version saves? A rollback switches the
// application back while the documents saved by the new version stay in the database, so
// the previous version's own adapter and engine must read every frozen corpus fixture
// safely. `pnpm compat:corpus --previous <git-ref>` builds that commit's engine from git
// in a throwaway directory and runs the current corpus through it. Read-only for this
// checkout: nothing is written here, and the throwaway directory is removed afterwards.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

/**
 * The rollback check for one fixture, from what the previous version answered. `current`
 * is the fixture's frozen expectation (what this version reads); `inspected` is the
 * previous version's `inspectContent` result, and `once`/`twice` its upgrade previews.
 * Returns `{ failures, unreadable }`: a failure is anything that would lose or change a
 * saved document after a rollback; `unreadable` (not a failure) means the previous version
 * would show the document as not readable while keeping its text.
 */
export function previousReadFindings({
  yamlText,
  current,
  inspected,
  once,
  twice,
}) {
  const failures = [];
  if (inspected.yamlText !== yamlText)
    failures.push("the previous version does not keep the exact source text");
  const unlocated = (inspected.issues ?? [])
    .filter((i) => i.severity === "error" && !i.range)
    .map((i) => i.code);
  if (unlocated.length)
    failures.push(
      `the previous version reports errors without a source location: ${unlocated.join(", ")}`,
    );
  if (!once || once.originalText !== yamlText || once.dryRun !== true)
    failures.push(
      "the previous version's upgrade preview is not a dry run of the exact text",
    );
  else if (!twice || twice.text !== once.text || twice.changed !== false)
    failures.push("the previous version's upgrade preview is not idempotent");
  const unreadable = inspected.status !== "valid";
  if (current.status === "valid" && !unreadable) {
    const nodes = inspected.spec?.nodes?.map((n) => n.id) ?? null;
    const edges =
      inspected.spec?.edges?.map((e) => [e.source, e.target]) ?? null;
    if (JSON.stringify(nodes) !== JSON.stringify(current.nodes))
      failures.push(
        `the previous version draws other nodes: ${JSON.stringify(nodes)}, this version ${JSON.stringify(current.nodes)}`,
      );
    if (JSON.stringify(edges) !== JSON.stringify(current.edges))
      failures.push(
        `the previous version draws other edges: ${JSON.stringify(edges)}, this version ${JSON.stringify(current.edges)}`,
      );
  }
  return {
    failures,
    unreadable: unreadable && current.status === "valid",
  };
}

/** Runs a command, resolving with its stdout; rejects with its stderr on a non-zero exit. */
function run(command, args, { cwd, input } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, {
      cwd,
      stdio: [input ? "pipe" : "ignore", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    if (input) input.pipe(child.stdin);
    child.on("error", fail);
    child.on("close", (code) =>
      code === 0
        ? done(Buffer.concat(out))
        : fail(
            new Error(
              `${command} ${args.join(" ")} exited ${code}: ${Buffer.concat(err).toString().trim().slice(-2000)}`,
            ),
          ),
    );
  });
}

/**
 * Builds the previous version at `ref` into a throwaway directory: the commit's files from
 * `git archive`, this checkout's `node_modules` when the commit has the same lockfile,
 * package manifest and patches (otherwise a frozen offline-preferring install), then that
 * commit's own engine build. Returns `{ sha, dir, cleanup }`.
 */
export async function buildPrevious(ref, { log = () => {} } = {}) {
  const sha = (
    await run("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
      cwd: root,
    })
  )
    .toString()
    .trim();
  const dir = await mkdtemp(join(tmpdir(), "atlas-compat-previous-"));
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    log(`Extracting ${sha.slice(0, 8)} into ${dir}`);
    const archive = spawn("git", ["archive", "--format=tar", sha], {
      cwd: root,
      stdio: ["ignore", "pipe", "inherit"],
    });
    await run("tar", ["-x", "-C", dir], { input: archive.stdout });
    const sameDependencies = await run(
      "git",
      [
        "diff",
        "--quiet",
        sha,
        "--",
        "pnpm-lock.yaml",
        "package.json",
        "patches",
      ],
      { cwd: root },
    ).then(
      () => true,
      () => false,
    );
    if (sameDependencies) {
      log("Same dependencies: reusing this checkout's node_modules");
      await symlink(join(root, "node_modules"), join(dir, "node_modules"));
    } else {
      log("Other dependencies: installing them (frozen lockfile)");
      await run(
        "pnpm",
        [
          "install",
          "--frozen-lockfile",
          "--prefer-offline",
          "--ignore-scripts",
        ],
        { cwd: dir },
      );
    }
    log("Building the previous version's content engine");
    await run("node", ["scripts/build-managed-engine.mjs"], { cwd: dir });
    return { sha, dir, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/**
 * Runs every current corpus fixture through the previous version's own adapter and engine
 * in `dir`. `corpus` is the current `corpus.json`, `read(name)` reads a current fixture,
 * `dependencies` are the current dependency snapshots.
 */
export async function runPrevious({ dir, corpus, read, dependencies }) {
  const href = (path) => pathToFileURL(resolve(dir, path)).href;
  const engine = await import(href(".managed/content-engine.mjs"));
  const { createContentCompatibility } = await import(
    href("server/managed/content-compatibility.mjs")
  );
  const adapter = createContentCompatibility({ loadEngine: () => engine });
  const results = [];
  for (const current of corpus.cases) {
    let findings;
    try {
      const yamlText = await read(current.file);
      const inspected = await adapter.inspectContent({
        yamlText,
        dependencies: current.dependencies ? dependencies : [],
      });
      const once = await adapter.previewUpgrade(yamlText);
      const twice = once ? await adapter.previewUpgrade(once.text) : null;
      findings = previousReadFindings({
        yamlText,
        current,
        inspected,
        once,
        twice,
      });
    } catch (error) {
      findings = {
        failures: [`the previous version threw: ${error?.message ?? error}`],
        unreadable: false,
      };
    }
    results.push({
      file: current.file,
      ok: findings.failures.length === 0,
      ...findings,
    });
  }
  return { ok: results.every((r) => r.ok), results };
}

/** Reads the current corpus file. */
export async function readCorpus(corpusDir) {
  return JSON.parse(await readFile(join(corpusDir, "corpus.json"), "utf8"));
}
