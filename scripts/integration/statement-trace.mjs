// The statement trace of the hosted statement-budget suites (DG-342 wrote
// it for the write routes; DG-337 shares it with the read routes): a spy on
// `pg.Client.prototype.query` that counts every statement a request sends
// and records the stack that sent it, so each route can print its statements
// grouped by source (TRACE blocks) with the code location of each repeated
// one. Not a test file: imported by managed-statement-budget and
// managed-write-statement-budget.
import { readFileSync } from "node:fs";
import pg from "pg";

/** `server/managed/<file>:<line> <function>` frames of one stack, innermost first. */
const sources = new Map();
/** One line of a server/managed source file (cached). */
function sourceLine(file, line) {
  if (!sources.has(file))
    sources.set(
      file,
      readFileSync(
        new URL(`../../server/managed/${file}`, import.meta.url),
        "utf8",
      ).split("\n"),
    );
  return sources.get(file)[line - 1] ?? "";
}

export function managedFrames(stack) {
  const frames = [];
  for (const line of stack.split("\n").slice(1)) {
    const m =
      /^\s*at (?:async )?(?:(\S+) \()?.*?\/server\/managed\/([^:()]+):(\d+):\d+\)?\s*$/.exec(
        line,
      );
    if (!m) continue;
    const [, fn = "<anonymous>", file, lineNo] = m;
    // The transaction plumbing sends every statement; it is never the source.
    if (file === "postgres.mjs" || file === "request-cost.mjs") continue;
    // Nor is DG-337's write observer, which forwards every `tx.query`
    // (read-models.mjs `observeWrites`).
    if (sourceLine(file, Number(lineNo)).includes("query.call(this")) continue;
    frames.push({ file, line: Number(lineNo), fn });
  }
  return frames;
}

const at = (f) =>
  f ? `${f.file}:${f.line} ${f.fn}` : "(transaction plumbing)";

/**
 * The source group of one statement, by its text and the managed frames that
 * sent it. Order matters: the first rule that matches names the group.
 */
const GROUPS = [
  [
    "transaction and policy lock",
    (sql) =>
      /^(BEGIN|COMMIT|ROLLBACK|SET CONSTRAINTS)\b/.test(sql) ||
      /policy_state|set_config\('lock_timeout'/.test(sql),
  ],
  [
    "outbox and audit",
    (sql) => /event_clock|event_outbox|INSERT INTO audit\b/.test(sql),
  ],
  [
    "row-size checks",
    // A statement that only measures a row (DG-337 folded most into the
    // read itself; these still stand alone).
    (sql) => /^SELECT octet_length\(/.test(sql),
  ],
  [
    "session recheck",
    (sql, frames) =>
      frames.some(
        (f) =>
          f.file === "identity.mjs" ||
          (f.file === "service-context.mjs" &&
            /getValid|recheck/i.test(f.fn)) ||
          f.fn.includes("recheckServiceSession") ||
          f.fn.includes("csrfSession"),
      ),
  ],
  [
    "revision digest",
    (sql, frames) => frames.some((f) => f.file === "revision-digest.mjs"),
  ],
  [
    "search index",
    (sql, frames) => frames.some((f) => f.file.endsWith("search-text.mjs")),
  ],
  [
    "comment anchors",
    (sql, frames) => frames.some((f) => f.file.startsWith("comment-anchors")),
  ],
  ["row locks", (sql) => /\bFOR (NO KEY )?(UPDATE|SHARE)\b/i.test(sql)],
  [
    "policy and facts loads",
    (sql, frames) =>
      frames.some(
        (f) =>
          f.file === "facts.mjs" ||
          f.file === "role-map-cache.mjs" ||
          (f.file === "service-context.mjs" &&
            /load|tree|prefetch/i.test(f.fn)),
      ),
  ],
  [
    "the write itself",
    (sql) =>
      /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql) ||
      /^\s*WITH\b[\s\S]*\b(INSERT|UPDATE|DELETE)\b/i.test(sql),
  ],
  ["other reads", () => true],
];

function groupOf(sql, frames) {
  for (const [name, match] of GROUPS) if (match(sql, frames)) return name;
  return "other reads";
}

/**
 * Statements sent to PostgreSQL while `fn` runs: in total, by text, and one
 * record per statement (its group and the code location that sent it).
 */
export async function counted(fn) {
  const original = pg.Client.prototype.query;
  const limit = Error.stackTraceLimit;
  let count = 0;
  const statements = new Map();
  const records = [];
  // The transaction each statement belongs to: numbered by its BEGIN, per
  // pooled client (a request's transactions may overlap).
  const transactions = [];
  const open = new Map();
  pg.Client.prototype.query = function (...args) {
    count++;
    const full = String(args[0]?.text ?? args[0]);
    const text = full.slice(0, 90).replaceAll(/\s+/g, " ");
    if (/^BEGIN\b/.test(full)) {
      transactions.push({ opener: null, statements: 0, end: null });
      open.set(this, transactions.length);
    }
    const txn = open.get(this) ?? 0;
    statements.set(text, (statements.get(text) ?? 0) + 1);
    Error.stackTraceLimit = 80;
    const frames = managedFrames(new Error().stack ?? "");
    Error.stackTraceLimit = limit;
    // The sender: the innermost managed frame (usually a repository); the
    // caller: the innermost frame outside the repositories (the service).
    const sender = frames[0];
    const caller = frames.find((f) => !f.file.startsWith("repositories/"));
    records.push({
      sql: text,
      group: groupOf(full.trimStart(), frames),
      sender: at(sender),
      caller: at(caller),
      txn,
    });
    if (txn) {
      const t = transactions[txn - 1];
      t.statements++;
      t.opener ??= at(frames[0]);
      if (/^(COMMIT|ROLLBACK)\b/.test(full)) {
        t.end = full.trim();
        open.delete(this);
      }
    }
    return original.apply(this, args);
  };
  try {
    const result = await fn();
    return { result, count, statements, records, transactions };
  } finally {
    pg.Client.prototype.query = original;
    Error.stackTraceLimit = limit;
  }
}

/** One route's statements by group, and its repeated senders. */
export function traceOf(records) {
  const groups = new Map();
  for (const r of records) {
    const g = groups.get(r.group) ?? { count: 0, sites: new Map() };
    g.count++;
    const site = `${r.sender} <- ${r.caller} | ${r.sql}`;
    const seen = g.sites.get(site) ?? { count: 0, txns: [] };
    seen.count++;
    seen.txns.push(r.txn);
    g.sites.set(site, seen);
    groups.set(r.group, g);
  }
  return groups;
}

export function printTrace(route, m) {
  const groups = traceOf(m.records);
  const lines = [`TRACE ${route} (${m.count} statements)`];
  lines.push(
    `  transactions: ${m.transactions.map((t, i) => `#${i + 1} ${t.opener} (${t.statements}, ${t.end ?? "open"})`).join("; ")}`,
  );
  for (const [name, g] of [...groups].sort((a, b) => b[1].count - a[1].count)) {
    lines.push(`  ${name}: ${g.count}`);
    for (const [site, seen] of [...g.sites].sort(
      (a, b) => b[1].count - a[1].count,
    ))
      lines.push(`    ${seen.count} x [tx ${seen.txns.join(",")}] ${site}`);
  }
  return lines.join("\n");
}
