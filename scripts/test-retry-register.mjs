// The retry register (DG-597, lead decision 2026-12-19): the tests known to fail now and then
// for a reason outside the change under test. Each entry names one unit test file, DB suite or
// walk step, the active roadmap item that owns the fix, why it is listed, the evidence, the day
// it was listed and the day it expires, at most 14 days later.
//
// In `pnpm gate --full`, `--db` and `--walk`, a failed step whose failures are all listed and
// unexpired is run once more, with only those tests: a pass counts as a known flake on each
// entry (recorded in the shared gate folder, `known-flakes.jsonl`, and in the run's stamp), a
// second failure is red. A failure not listed is red as before, and so is every failure of a
// step that also has one. An expired entry is not retried, and its own unit test
// (scripts/tests/test-retry-register.test.mjs) fails, naming the entry and its owner, until the
// entry is renewed or removed. Nothing here makes a test pass that failed twice.
import fs from "node:fs";
import path from "node:path";
import { rerunArgs, suiteResult, WALK_FAILED_STEPS } from "./gate-plan.mjs";

export const REGISTER_FILE = "scripts/test-retry-register.json";
export const KINDS = ["unit", "db", "walk"];
export const MAX_DAYS = 14;
export const WARN_DAYS = 3;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const days = (from, to) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

/** Today as YYYY-MM-DD, local time (the night window is local time too). */
export function today(now = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The register's entries; an absent file is an empty register. */
export function readRegister(root) {
  const file = path.join(root, REGISTER_FILE);
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, "utf8")).entries ?? [];
}

export const entryName = (entry) => `${entry.kind} ${entry.id}`;

/**
 * Where an owner item stands: "active" when `planning/Roadmap/<tag>-…/item.md` exists, "retired"
 * when it is under `completed/`, "missing" otherwise; null in a checkout with no planning bundle.
 */
export function ownerStatus(root, tag) {
  const roadmap = path.join(root, "planning/Roadmap");
  if (!fs.existsSync(roadmap)) return null;
  const has = (dir) =>
    fs.existsSync(dir) &&
    fs
      .readdirSync(dir)
      .some(
        (name) =>
          name.startsWith(`${tag}-`) &&
          fs.existsSync(path.join(dir, name, "item.md")),
      );
  if (has(roadmap)) return "active";
  if (has(path.join(roadmap, "completed"))) return "retired";
  return "missing";
}

/**
 * Everything wrong with the register on `day`, one sentence each: a malformed entry, a test
 * that does not exist, an owner that is not an active roadmap item, a listing longer than
 * 14 days, a duplicate, or an expired entry.
 * @param {object[]} entries
 * @param {{ day: string, exists: (file: string) => boolean, owner: (tag: string) => string | null }} context
 */
export function registerProblems(entries, { day, exists, owner }) {
  const problems = [];
  const seen = new Set();
  for (const [at, entry] of entries.entries()) {
    const name = entry?.id ? entryName(entry) : `entry ${at + 1}`;
    const say = (text) => problems.push(`${name}: ${text}`);
    if (!KINDS.includes(entry?.kind))
      say(`kind must be one of ${KINDS.join(", ")}`);
    if (typeof entry?.id !== "string" || !entry.id) say("id is missing");
    for (const field of ["reason", "evidence"])
      if (typeof entry?.[field] !== "string" || !entry[field].trim())
        say(`${field} is missing`);
    if (!/^DG-\d+$/.test(entry?.owner ?? ""))
      say("owner must be a roadmap item (DG-NN)");
    for (const field of ["since", "expires"])
      if (!DAY.test(entry?.[field] ?? "")) say(`${field} must be YYYY-MM-DD`);
    if (problems.some((text) => text.startsWith(`${name}:`))) continue;
    if (seen.has(name)) say("listed twice");
    seen.add(name);
    const file =
      entry.kind === "unit"
        ? entry.id
        : entry.kind === "db"
          ? `scripts/integration/${entry.id}.test.mjs`
          : null;
    if (file && !exists(file)) say(`${file} does not exist`);
    if (entry.kind === "walk" && !/^[A-Za-z0-9_-]+$/.test(entry.id))
      say("a walk step is one step name");
    const status = owner(entry.owner);
    if (status && status !== "active")
      say(
        `owner ${entry.owner} is ${status === "retired" ? "retired" : "not a roadmap item"}; ` +
          "an entry's owner is the active item that fixes the test",
      );
    const span = days(entry.since, entry.expires);
    if (span < 0) say("expires before it was listed");
    else if (span > MAX_DAYS)
      say(`listed for ${span} days; at most ${MAX_DAYS}`);
    if (day > entry.expires)
      say(
        `expired on ${entry.expires}; ${entry.owner} fixes the test, or renews the entry ` +
          `with new evidence, or removes it`,
      );
  }
  return problems;
}

/** Entries that expire within WARN_DAYS of `day`, or already have. */
export function expiringSoon(entries, day) {
  return entries.filter((entry) => days(day, entry.expires) <= WARN_DAYS);
}

/**
 * What one failed gate step says failed, by the register's kinds: the unit test files of a
 * `pnpm check` whose suite ran to its end, the DB suites a `--keep-going` run lists, or the
 * walk steps a walk names. Null when the log names nothing a retry could cover (a typecheck,
 * lint or build failure, a suite that did not finish, a walk that never started).
 */
export function stepFailures({ key, log, cwd }) {
  if (key === "check") {
    const suite = suiteResult(log, cwd);
    if (!suite?.files.length) return null;
    return { kind: "unit", ids: suite.files };
  }
  if (key === "db") {
    const line = log
      .split("\n")
      .reverse()
      .find((text) => text.startsWith('{"failedSuites":'));
    const ids = line ? JSON.parse(line).failedSuites : [];
    return ids.length ? { kind: "db", ids } : null;
  }
  if (key === "walk") {
    const line = log
      .split("\n")
      .reverse()
      .find((text) => text.startsWith(WALK_FAILED_STEPS));
    const ids = (line?.slice(WALK_FAILED_STEPS.length) ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
    return ids.length ? { kind: "walk", ids } : null;
  }
  return null;
}

/**
 * Which of the failures the register lists, unexpired, on `day`, and which it does not.
 * @returns {{ listed: object[], unlisted: string[] }}
 */
export function classify({ kind, ids }, entries, day) {
  const listed = [];
  const unlisted = [];
  for (const id of ids) {
    const entry = entries.find(
      (item) => item.kind === kind && item.id === id && day <= item.expires,
    );
    if (entry) listed.push(entry);
    else unlisted.push(id);
  }
  return { listed, unlisted };
}

/**
 * The steps that run the listed failures once more, alone. A `pnpm check` stopped at its unit
 * tests never ran its build and UI audit, so those follow the retried files.
 */
export function retrySteps({ kind, ids }, { passthrough = [] } = {}) {
  const node = (args) => ({ cmd: process.execPath, args });
  if (kind === "unit")
    return [
      {
        key: "retry-unit",
        label: `retry alone: ${ids.join(", ")}`,
        ...node([
          "--import",
          "./scripts/register-css-test-loader.mjs",
          "--test",
          "--test-concurrency=1",
          ...ids,
        ]),
      },
      {
        key: "retry-build",
        label: "build (the rest of check)",
        cmd: "pnpm",
        args: ["run", "--silent", "build"],
      },
      {
        key: "retry-audit-ui",
        label: "audit:ui (the rest of check)",
        cmd: "pnpm",
        args: ["run", "--silent", "audit:ui"],
      },
    ];
  if (kind === "db")
    return [
      {
        key: "retry-db",
        label: `retry alone: DB suites ${ids.join(", ")}`,
        ...node([
          "scripts/test-managed-db.mjs",
          "--keep-going",
          "--suite",
          ids.join(","),
        ]),
      },
    ];
  return [
    {
      key: "retry-walk",
      label: `retry alone: walk steps ${ids.join(", ")}`,
      ...node([
        "scripts/tests/managed-e2e-browser.mjs",
        ...rerunArgs(passthrough, ids),
      ]),
    },
  ];
}

/** Appends one known flake per entry to `file` and returns each entry's count so far. */
export function recordFlakes(file, entries, context) {
  const at = new Date().toISOString();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const entry of entries)
    fs.appendFileSync(
      file,
      `${JSON.stringify({ kind: entry.kind, id: entry.id, owner: entry.owner, at, ...context })}\n`,
    );
  const lines = fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  return entries.map((entry) => ({
    ...entry,
    flakes: lines.filter(
      (line) => line.kind === entry.kind && line.id === entry.id,
    ).length,
  }));
}
