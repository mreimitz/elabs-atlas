// The pure half of `pnpm gate` (scripts/gate.mjs): which checks and which tests a set of
// changed files needs, the exact-tree hash its green stamp is keyed on, and the machine-wide
// lock that keeps heavy runs (whole suites, DB suites, the browser walk) from overlapping.
//
// Test selection is a static reverse-dependency graph over every repository file. A file
// depends on what its relative and dynamic imports name, and on every string or template
// segment that resolves to a repository path: tests load source through Vite with
// `ssrLoadModule(`${root}src/${path}`)` and read fixtures by path, so imports alone would miss
// most of them. A literal that resolves to a folder (an `import.meta.glob` pattern, a fixture
// directory) depends on everything below it. The graph over-selects rather than under-selects;
// toolchain files and deletions fall back to the whole suite, and `pnpm gate --full` remains the
// pre-merge proof.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HISTORY_CHECK, PACK_CHECK, isPackCheck } from "./pack-checks.mjs";

const CODE = /\.(ts|tsx|mts|mjs|js|cjs|jsx)$/;
const TARGET =
  /\.(ts|tsx|mts|mjs|js|cjs|jsx|json|css|ya?ml|md|svg|png|html|txt|py|sh|patch)$/;
const RESOLVE = [
  "",
  ".ts",
  ".tsx",
  ".mjs",
  ".js",
  ".json",
  "/index.ts",
  "/index.tsx",
  "/index.mjs",
  "/index.js",
];
const TOP =
  /^(src|server|scripts|schema|catalog|workspace|docs|infra|patches)$/;
export const UNIT_TEST = /^scripts\/tests\/[^/]+\.test\.mjs$/;
export const DB_TEST = /^scripts\/integration\/[^/]+\.test\.mjs$/;
/** A schema migration, and the DB suites that check one migration each. */
export const MIGRATION = /^server\/managed\/migrations\/[^/]+\.sql$/;
export const MIGRATION_SUITE =
  /^scripts\/integration\/[^/]+-migration\.test\.mjs$/;
// Pack checks (scripts/pack-checks.mjs) are unit tests of the active pack only; a history
// folder's checks (`scripts/history-checks/<folder>/`) are unit tests wherever they are present.
const TEST_TREE =
  /^(?:scripts\/(?:tests|integration|history-checks)|pack\/[^/]+\/checks)\//;
const isTest = (file) =>
  UNIT_TEST.test(file) ||
  DB_TEST.test(file) ||
  PACK_CHECK.test(file) ||
  HISTORY_CHECK.test(file);
// Files that change how every test runs: dependencies, compiler and bundler settings, the CSS
// test loader and patched packages.
const TOOLCHAIN = [
  /^package\.json$/,
  /^pnpm-(lock|workspace)\.yaml$/,
  /^\.npmrc$/,
  /^\.nvmrc$/,
  /^tsconfig[^/]*\.json$/,
  /^vite\.config\./,
  /^scripts\/(register-)?css-test-loader\.mjs$/,
  /^patches\//,
  /^src\/compat\//,
];

// Comments name files and folders freely ("see `server/managed/`"); only code counts. The line
// rule skips `://` so URLs inside strings survive.
const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");

// Type-only imports are erased before anything runs (tsc checks them), so they are no runtime
// dependency: `import type`, `export type ... from` and the `import("./types").Name` type query.
// With `verbatimModuleSyntax`, `import { type A }` still loads the module and counts.
const stripTypeImports = (text) =>
  text
    .replace(/\b(import|export)\s+type\b[^;]*?\bfrom\s*(["'])[^"']+\2/g, "")
    .replace(
      /\bimport\(\s*(["'])[^"']+\1\s*\)(?=\s*\.(?!then\b|catch\b|finally\b))/g,
      "",
    );

// What code names but never loads (DG-597), cut before the scan:
// - a region between `gate-plan: names-start` and `gate-plan: names-end` comments: names a
//   loader compares against (the CSS test loader's test folders made every UI test depend on
//   everything under scripts/integration/ and scripts/tests/);
// - an error message, a first argument with a space (`throw Error("Run only via scripts/test-managed-db.mjs")`, in 167 DB
//   suites, made each of them depend on the DB runner and all it imports);
// - outside tests, a string with a space in it: prose ("see docs/x.md", "run `node a.mjs`"),
//   not a path. A test keeps them: its tables of import pairs ("a.ts > b.ts") name what it checks.
const NAMES_REGION = /gate-plan: names-start[\s\S]*?gate-plan: names-end/g;
const ERROR_MESSAGE = /\b(\w*Error)\(\s*(["'`])(?:(?!\2)[^\\\n]|\\.)*\2/g;
// Every literal, left to right, so `"a", "b"` is two literals and never the one `", "`.
const LITERAL = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
// Bare specifiers the test loader resolves to a repository file (scripts/css-test-loader.mjs).
const ALIASES = new Map([["@atlas/pack-test-kit", "test-kit/index.mjs"]]);
function referencesOf(code, test) {
  let text = stripTypeImports(
    stripComments(code.replace(NAMES_REGION, "")),
  ).replace(ERROR_MESSAGE, (call, name) =>
    // A message has words; `new UploadError("server", true)` passes a value.
    /\s/.test(call.slice(call.indexOf("(") + 1).trim()) ? `${name}(` : call,
  );
  if (!test)
    text = text.replace(LITERAL, (literal) =>
      literal[0] !== "`" && /\s/.test(literal) ? '""' : literal,
    );
  const out = new Set();
  // Consecutive literals in one call, `join(root, "src", "x.ts")`, name one path.
  const chain = /(["'])([\w@./-]+)\1(?:\s*,\s*(["'])[\w@./-]+\3)+/g;
  const heads = new Set();
  for (const match of text.matchAll(chain)) {
    const parts = [...match[0].matchAll(/(["'])([\w@./-]+)\1/g)].map(
      (part) => part[2],
    );
    out.add(parts.join("/"));
    heads.add(match.index);
  }
  // In a test, a bare top-level folder name ("src") is a dependency on the whole folder (it
  // reads or copies it), unless it only starts a joined path. In source it is usually not a
  // path at all (an image's `src`).
  if (test)
    for (const match of text.matchAll(/(["'`])([a-z]+)\1/g))
      if (TOP.test(match[2]) && !heads.has(match.index))
        out.add(`${match[2]}/`);
  for (const match of text.matchAll(/[\w@./-]+/g)) {
    const token = match[0].replace(/\.+$/, "");
    const end = match.index + match[0].length;
    if (text.startsWith("${", end)) continue; // `${root}src/${path}`: only a prefix
    // `~/.claude/skills/` is a folder in the reader's home, never one of this repository's.
    if (text[match.index - 1] === "~") continue;
    if (/^[./]*$/.test(token)) continue;
    if (!token.includes("/") && !TARGET.test(token)) continue;
    out.add(ALIASES.get(token) ?? token);
  }
  return out;
}

// Written as a path: relative ("./icons"), rooted ("/src/nodes") or two segments or more.
const namesPath = (token) =>
  /^\.{0,2}\//.test(token) || token.replace(/\/+$/, "").includes("/");

/**
 * @param {string[]} files repository-relative paths, `/`-separated
 * @param {(file: string) => string} read the text of a file
 */
export function buildGraph(files, read) {
  const fileSet = new Set(files);
  const dirSet = new Set();
  for (const file of files)
    for (let at = file.indexOf("/"); at > 0; at = file.indexOf("/", at + 1))
      dirSet.add(file.slice(0, at));
  const deps = new Map();
  for (const file of files) {
    if (!CODE.test(file) || /\.d\.m?ts$/.test(file)) continue;
    let text;
    try {
      text = read(file);
    } catch {
      continue;
    }
    const own = { files: new Set(), prefixes: new Set() };
    const dir = path.posix.dirname(file);
    const test = TEST_TREE.test(file);
    for (const token of referencesOf(text, test)) {
      const bases = /^\.\.?\//.test(token)
        ? [dir]
        : token.startsWith("/")
          ? [""]
          : ["", dir, "src"];
      for (const base of bases) {
        const target = path.posix.normalize(
          path.posix.join(base, token.replace(/^\//, "")),
        );
        if (target.startsWith("..") || target === ".") continue;
        const bare = target.replace(/\/$/, "");
        const hit = RESOLVE.map((suffix) => bare + suffix)
          .concat(
            bare.endsWith(".js") ? [bare.replace(/\.js$/, ".ts")] : [],
            bare.endsWith(".js") ? [bare.replace(/\.js$/, ".tsx")] : [],
          )
          .find((candidate) => fileSet.has(candidate));
        if (hit && hit !== file) own.files.add(hit);
        // A whole top-level folder only counts for tests; in source it is a loose mention, and
        // so is a lone folder word ("lives under components/") that is not written as a path.
        else if (
          !hit &&
          dirSet.has(bare) &&
          (test || (bare.includes("/") && namesPath(token)))
        )
          own.prefixes.add(`${bare}/`);
        if (hit || dirSet.has(bare)) break;
      }
    }
    deps.set(file, own);
  }
  return { files: fileSet, deps };
}

/** Every file that depends, directly or transitively, on one of `changed` (inclusive). */
export function dependentsOf(graph, changed) {
  const reverse = new Map();
  const prefixed = [];
  for (const [file, own] of graph.deps) {
    for (const target of own.files) {
      if (!reverse.has(target)) reverse.set(target, []);
      reverse.get(target).push(file);
    }
    for (const prefix of own.prefixes) prefixed.push([prefix, file]);
  }
  const seen = new Set(changed);
  const queue = [...changed];
  while (queue.length) {
    const next = queue.pop();
    // A test is a leaf: code that names a test (a comment, a list of suites) does not run it.
    if (isTest(next) && !changed.includes(next)) continue;
    const users = [...(reverse.get(next) ?? [])];
    for (const [prefix, file] of prefixed)
      if (next.startsWith(prefix)) users.push(file);
    for (const user of users)
      if (!seen.has(user)) {
        seen.add(user);
        queue.push(user);
      }
  }
  return seen;
}

/**
 * The checks a change needs.
 * @param {{ graph: ReturnType<typeof buildGraph>, changed: string[], deleted: string[],
 *   fullRatio?: number, dbRatio?: number }} input `changed` includes added files; `deleted`
 *   lists removed ones
 */
export function planGate({
  graph,
  changed,
  deleted,
  fullRatio = 0.9,
  dbRatio = 0.5,
  packId,
}) {
  const all = [...changed, ...deleted];
  // `packId`: the active organization pack, whose checks (`pack/<id>/checks/`) are unit tests too.
  const units = [...graph.files]
    .filter(
      (file) =>
        UNIT_TEST.test(file) ||
        HISTORY_CHECK.test(file) ||
        isPackCheck(file, packId),
    )
    .sort();
  const reached = dependentsOf(graph, all);
  const selected = units.filter((file) => reached.has(file));
  const toolchain = all.filter((file) => TOOLCHAIN.some((re) => re.test(file)));
  const deletedCode = deleted.filter((file) => CODE.test(file));
  let unit;
  if (toolchain.length || deletedCode.length)
    unit = {
      mode: "full",
      files: units,
      total: units.length,
      reason: [...toolchain, ...deletedCode][0],
    };
  else if (selected.length > units.length * fullRatio)
    unit = {
      mode: "full",
      files: units,
      total: units.length,
      reason: `${selected.length} of ${units.length} tests reached`,
    };
  else
    unit = {
      mode: selected.length ? "some" : "none",
      files: selected,
      total: units.length,
    };
  // A branch whose change reaches more than half the DB suites runs only those it touches
  // directly (a changed suite, or one that names a changed file): the full DB run on merged
  // main repeats the rest anyway (owner decision 2026-10-25, after a 110-file branch picked 79
  // suites, about 90 minutes).
  const dbTotal = [...graph.files].filter((file) => DB_TEST.test(file)).length;
  const dbReached = [...reached].filter((file) => DB_TEST.test(file)).sort();
  const touches = (test) => {
    const own = graph.deps.get(test);
    return all.some(
      (file) =>
        file === test ||
        own?.files.has(file) ||
        [...(own?.prefixes ?? [])].some((prefix) => file.startsWith(prefix)),
    );
  };
  const dbNarrowed = dbReached.length > dbTotal * dbRatio;
  // A changed or added migration runs every migration suite as well: each checks the schema
  // before and after its own migration, and none names the new file (DG-597; migration 144
  // reached three of them only by the folder, and the eight-suite cap dropped them).
  const migrationSuites = changed.some((file) => MIGRATION.test(file))
    ? [...graph.files].filter((file) => MIGRATION_SUITE.test(file))
    : [];
  const db = [
    ...new Set([
      ...(dbNarrowed ? dbReached.filter(touches) : dbReached),
      ...migrationSuites,
    ]),
  ].sort();
  const uncovered = changed.filter((file) => {
    if (!/^(src|server)\//.test(file) || !CODE.test(file)) return false;
    const users = dependentsOf(graph, [file]);
    return ![...users].some((user) => isTest(user));
  });
  const under = (prefix) => all.some((file) => file.startsWith(prefix));
  return {
    unit,
    db,
    dbReached: dbNarrowed ? dbReached.length : null,
    uncovered,
    format: changed,
    lint: changed.filter(
      (file) => CODE.test(file) && !file.startsWith("planning/"),
    ),
    typecheck:
      all.some((file) => /\.(ts|tsx|mts)$/.test(file)) || toolchain.length > 0,
    uiAudit: under("src/"),
    planning: under("planning/"),
    okfTests: under(".claude/okf/"),
    hooks: under(".claude/hooks/"),
    cleanupTests: under(".claude/skills/repo-cleanup/"),
    claudeLint: under(".claude/"),
  };
}

/**
 * What a whole-suite log says: its counts and the test files that failed, relative to `cwd`.
 * Null when the suite did not finish (no summary, cancelled tests) or a failure names no file
 * of that checkout: nobody can then say what has to run again.
 * @param {string} log
 * @param {string} cwd the checkout the suite ran in
 */
export function suiteResult(log, cwd) {
  const counts = {};
  for (const key of ["tests", "pass", "fail", "cancelled", "skipped"]) {
    const found = [...log.matchAll(new RegExp(`^# ${key} (\\d+)$`, "gm"))];
    if (found.length !== 1) return null;
    counts[key] = Number(found[0][1]);
  }
  if (!counts.tests || counts.cancelled) return null;
  const prefix = cwd.endsWith("/") ? cwd : `${cwd}/`;
  const lines = log.split("\n");
  const files = new Set();
  let failures = 0;
  for (const [at, line] of lines.entries()) {
    if (!/^\s*not ok \d+/.test(line) || /# (TODO|SKIP)\b/.test(line)) continue;
    const location = lines
      .slice(at + 1, at + 8)
      .map((next) => /^\s*location: '(.+?)(:\d+:\d+)?'$/.exec(next)?.[1])
      .find(Boolean);
    if (!location?.startsWith(prefix)) return null;
    files.add(location.slice(prefix.length));
    failures++;
  }
  if (failures < counts.fail) return null;
  return { ...counts, files: [...files].sort() };
}

/**
 * A tree id for the whole working tree as it is now: committed, staged, unstaged and
 * untracked (not ignored) files. Built in a throwaway index so the real one is untouched.
 */
export function treeHash(cwd) {
  const git = (args, env) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: { ...process.env, ...env },
    }).trim();
  const index = path.resolve(cwd, git(["rev-parse", "--git-path", "index"]));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-gate-index-"));
  const temp = path.join(dir, "index");
  try {
    if (fs.existsSync(index)) {
      fs.copyFileSync(index, temp);
      // Keep the index's mtime: git re-reads a file whose mtime is not older than the
      // index, and a fresh mtime would hide a same-size edit made in that second.
      const { atime, mtime } = fs.statSync(index);
      fs.utimesSync(temp, atime, mtime);
    }
    git(["add", "--all"], { GIT_INDEX_FILE: temp });
    return git(["write-tree"], { GIT_INDEX_FILE: temp });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/**
 * How many test files one unit-test run starts at once (`node --test --test-concurrency`).
 * Node's default is one per core but one, so two affected runs of a few hundred files each
 * started 30 test processes (each with its own esbuild) on 16 cores, next to the walk and
 * another session's dev server: load 60, timing tests failing, the machine unusable
 * (2026-11-19). All the slot runs together get at most half the cores. The whole suite gets a
 * quarter: it holds the machine-wide lock, but the owner's apps, Docker and other sessions run
 * next to it, and one test file can use 1.5 GB and four cores (2026-12-07).
 * `ATLAS_GATE_TEST_CONCURRENCY` overrides.
 * @param {{ cores: number, slots: number, heavy: boolean, override?: string }} input
 */
export function testConcurrency({ cores, slots, heavy, override }) {
  const forced = Math.floor(Number(override));
  if (forced >= 1) return forced;
  const share = heavy ? 4 : 2 * Math.max(1, slots);
  return Math.max(1, Math.floor(cores / share));
}

/**
 * The arguments of a `node --test` command with the limit put in after `--test`. A command
 * that starts no test runner, or names its own limit, is returned as it is.
 * @param {string[]} args
 * @param {number} limit
 */
export function limitTestArgs(args, limit) {
  const at = args.indexOf("--test");
  if (at < 0 || args.some((arg) => arg.startsWith("--test-concurrency")))
    return args;
  return [
    ...args.slice(0, at + 1),
    `--test-concurrency=${limit}`,
    ...args.slice(at + 1),
  ];
}

/**
 * Take the lock file, waiting while a live process holds it; a dead holder's lock is taken
 * over. Returns the release function, which is also run when this process exits.
 */
export function acquireLock(file, options) {
  return acquireSlot([file], options);
}

/**
 * Take the first free lock file of `files` (a pool of slots), waiting while live processes
 * hold all of them; a dead holder's slot is taken over. Returns the release function, which
 * is also run when this process exits.
 *
 * Waiters are served first come, first served. Each takes a numbered ticket in the queue
 * folder next to the first file (`<file>.queue/<number>.json`), and only the waiter with the
 * lowest ticket of a live process tries the files. Before this, every waiter polled and the
 * first to see a free lock won: with five to eight waiters one walk waited 2 h 11 min while
 * later arrivals went first (2026-11-30). A ticket whose process is gone is skipped and
 * removed. `onWait(holder, { position, ahead })` is called once, when this process first
 * waits; `holder` is the lock's holder or, while the lock is free, the waiter first in line.
 *
 * A `proof` waiter (a proof run, scripts/heavy-lock.mjs) is served after every focused waiter,
 * whenever they arrived (owner decision 2026-12-18, DG-597: focused fix reruns waited up to
 * 210 minutes behind proof runs). While `mayStart()` is false, a waiter first in line does not
 * take the lock; `onHold()` is called once when that first happens.
 *
 * With more than one file the pool is shared: a focused waiter takes a free file while other
 * files are held only if no holder is a proof run and `shareWhen()` is true (the machine has
 * room); a proof waiter takes a file only when no file is held, so a proof run has the machine
 * to itself (owner, 2026-12-18: six sessions queued behind one heavy run at a time).
 */
export async function acquireSlot(
  files,
  {
    label = "",
    pollMs = 2000,
    onWait = () => {},
    proof = false,
    mayStart = () => true,
    onHold = () => {},
    shareWhen = () => true,
  } = {},
) {
  for (const file of files)
    fs.mkdirSync(path.dirname(file), { recursive: true });
  const queue = queueDir(files[0]);
  fs.mkdirSync(queue, { recursive: true });
  const entry = {
    pid: process.pid,
    label,
    cwd: process.cwd(),
    started: Date.now(),
    proof: Boolean(proof),
  };
  let ticket = enqueue(queue, entry);
  const leave = () => fs.rmSync(ticket, { force: true });
  process.on("exit", leave);
  let told = false;
  let held = false;
  try {
    for (;;) {
      // Someone removed this ticket (it should not happen to a live process): queue again
      // rather than wait for a turn that never comes.
      if (!fs.existsSync(ticket)) ticket = enqueue(queue, entry);
      const line = lockQueue(files[0], { prune: true });
      const position = line.findIndex((waiter) => waiter.file === ticket);
      let holder = null;
      const may = position !== 0 || mayStart();
      if (!may && !held) {
        held = true;
        onHold();
      }
      if (position === 0 && may) {
        const busy = liveHolders(files);
        const room = proof
          ? busy.length === 0
          : busy.length === 0 ||
            (!busy.some((other) => other.proof === true) && shareWhen());
        if (room)
          for (const file of files) {
            const taken = take(file, label, proof);
            if (taken === true) return releaser(file);
            holder ??= taken;
          }
        else holder = busy[0];
      }
      holder ??= readHolder(files) ?? (position > 0 ? line[0] : null);
      if (holder && !told && position >= 0) {
        told = true;
        onWait(holder, {
          position: position + 1,
          ahead: Math.max(0, position),
        });
      }
      // The first in line looks more often: a gate started before this queue existed still
      // polls the lock every 2 s and would otherwise win most free moments (see lockQueue).
      await new Promise((resolve) =>
        setTimeout(resolve, position === 0 ? Math.min(pollMs, 250) : pollMs),
      );
    }
  } finally {
    leave();
    process.off("exit", leave);
  }
}

/** The queue folder of waiters for lock `file`. */
export function queueDir(file) {
  return `${file}.queue`;
}

/**
 * The live waiters for lock `file` in the order they are served: `{ file, ticket, pid, label,
 * cwd, started, proof }`, every focused waiter before every proof waiter, each group by ticket. A ticket of a process that is gone, or one that cannot be read, is left
 * out; with `prune` it is also removed.
 *
 * A process still running code from before this queue existed waits by polling the lock
 * directly and holds no ticket. It still takes the lock only through the same exclusive file
 * creation, so the lock stays exclusive; it may go before the queue until it is served, which
 * is why the first in line polls faster than it does.
 */
export function lockQueue(file, { prune = false } = {}) {
  const queue = queueDir(file);
  let names;
  try {
    names = fs.readdirSync(queue);
  } catch {
    return [];
  }
  const line = [];
  for (const name of names) {
    const match = /^(\d+)\.json$/.exec(name);
    if (!match) continue;
    const ticketFile = path.join(queue, name);
    let waiter = null;
    try {
      waiter = JSON.parse(fs.readFileSync(ticketFile, "utf8"));
    } catch {
      // Removed meanwhile, or not a ticket this code wrote.
    }
    if (!waiter || !Number.isInteger(waiter.pid) || !alive(waiter.pid)) {
      if (prune && waiter) fs.rmSync(ticketFile, { force: true });
      continue;
    }
    line.push({ ...waiter, file: ticketFile, ticket: Number(match[1]) });
  }
  return line.sort(
    (a, b) =>
      Number(a.proof === true) - Number(b.proof === true) ||
      a.ticket - b.ticket,
  );
}

/**
 * Takes the next ticket in `queue` and returns its path. The number is above every ticket
 * present and not below the clock in ms, so it never goes behind a waiter already queued,
 * even when the clock goes back. The ticket is written whole under a temporary name and then
 * hard-linked to its number, which fails if another waiter took that number first: two
 * waiters never share one, and no reader sees a half-written ticket.
 */
function enqueue(queue, entry) {
  const temp = path.join(
    queue,
    `.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`,
  );
  fs.writeFileSync(temp, JSON.stringify(entry));
  try {
    let next = Date.now();
    for (const name of fs.readdirSync(queue)) {
      const match = /^(\d+)\.json$/.exec(name);
      if (match) next = Math.max(next, Number(match[1]) + 1);
    }
    for (; ; next++) {
      const ticket = path.join(queue, `${next}.json`);
      try {
        fs.linkSync(temp, ticket);
        return ticket;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/** The first readable holder of any of `files`, or null. */
/** The holders of `files` whose process is alive, in file order. */
export function liveHolders(files) {
  const holders = [];
  for (const file of files) {
    try {
      const holder = JSON.parse(fs.readFileSync(file, "utf8"));
      if (alive(holder.pid)) holders.push({ ...holder, file });
    } catch {
      // Free, or half-written.
    }
  }
  return holders;
}

/**
 * The pool of heavy-lock files: `file` itself (so a process still running older code, which
 * knows only `file`, takes part) and `file.2` ... `file.<count>`.
 */
export function heavySlotFiles(file, count) {
  return Array.from({ length: Math.max(1, Math.floor(count) || 1) }, (_, at) =>
    at === 0 ? file : `${file}.${at + 1}`,
  );
}

function readHolder(files) {
  for (const file of files) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      // Free, or half-written.
    }
  }
  return null;
}

/** `true` when this process now holds `file`, else its live holder (or null if unreadable). */
function take(file, label, proof = false) {
  for (;;) {
    try {
      fs.writeFileSync(
        file,
        JSON.stringify({
          pid: process.pid,
          label,
          cwd: process.cwd(),
          started: Date.now(),
          proof: Boolean(proof),
        }),
        { flag: "wx" },
      );
      return true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    let holder = null;
    try {
      holder = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      // Gone or half-written; try again on the next round.
    }
    if (holder && !alive(holder.pid)) {
      fs.rmSync(file, { force: true });
      continue;
    }
    return holder;
  }
}

function releaser(file) {
  const release = () => {
    try {
      if (JSON.parse(fs.readFileSync(file, "utf8")).pid === process.pid)
        fs.rmSync(file, { force: true });
    } catch {
      // Already gone.
    }
    process.off("exit", release);
  };
  process.on("exit", release);
  return release;
}

/** The line a failed browser walk ends with: the names of its failed steps, comma separated. */
export const WALK_FAILED_STEPS = "WALK FAILED STEPS:";

/**
 * The walk's arguments for running `steps` alone: `args` without any `--only` or `--from`
 * (and their values), then `--only` with the steps. Other arguments (`--origin`) stay.
 */
export function rerunArgs(args, steps) {
  const kept = [];
  for (let i = 0; i < args.length; i++) {
    const [flag, inline] = args[i].split(/=(.*)/s, 2);
    // DG-597: a rerun takes the failed steps whichever slice (--shard) they ran in.
    if (flag === "--only" || flag === "--from" || flag === "--shard") {
      if (inline === undefined) i++;
    } else kept.push(args[i]);
  }
  return [...kept, "--only", steps.join(",")];
}

/**
 * DG-597: how many slices a walk with these arguments asks for (`--shards n`), 1 without. More
 * than one is a proof run: each slice starts its own server, database and browser, so it needs
 * the machine to itself, not one shared lock slot.
 */
export function walkShardsAsked(args) {
  let asked = 1;
  for (let i = 0; i < args.length; i++) {
    const [flag, inline] = args[i].split(/=(.*)/s, 2);
    if (flag === "--shards") asked = Number(inline ?? args[++i]) || 1;
  }
  return asked;
}

/**
 * The failed steps a walk's log names on its last `WALK FAILED STEPS:` line, and the gate
 * command that runs only them with the same other arguments; null when the log names none.
 */
export function walkRerun(log, passthrough) {
  const line = log
    .split("\n")
    .reverse()
    .find((text) => text.startsWith(WALK_FAILED_STEPS));
  const steps = line
    ?.slice(WALK_FAILED_STEPS.length)
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (!steps?.length) return null;
  return {
    steps,
    command: `pnpm gate --walk -- ${rerunArgs(passthrough, steps).join(" ")}`,
  };
}
