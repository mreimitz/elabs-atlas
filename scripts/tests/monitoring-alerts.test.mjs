import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { logRequestFailed } from "../../server/managed/http.mjs";
import { recordRestoreTestStatus } from "../../server/managed/restore-test-status.mjs";
import { restoreTestLine } from "../restore-test.mjs";

/**
 * DG-81 acceptance, "injected failures generate actionable alerts": the log
 * alerts of infra/azure/modules/monitoring.bicep run here against synthetic
 * Log Analytics rows. A small evaluator covers exactly the query language the
 * rules use (table, `where` with `==`, `contains`, `> ago()`, `and`, `or` and
 * parentheses, `project`) and throws on anything else, so a rule that grows a
 * new operator has to grow it here too. Each injected failure must fire its
 * own alert and no other; a healthy baseline and near misses fire nothing;
 * every alert's text names its runbook section. Not proven here: Azure's own
 * evaluation and the email delivery (DG-456, pilot acceptance).
 */
const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const monitoring = read("infra/azure/modules/monitoring.bicep");
const main = read("infra/azure/main.bicep");
const runbooks = read("docs/managed-runbooks.md");

const APP = "ca-atlas-test";
const NOW = Date.parse("2026-12-01T12:00:00Z");
const MINUTE = 60_000;

// ---- the rules, read from the module -------------------------------------

/** Bicep string arrays declared with `var name = [ ... ]`. */
function stringArray(name) {
  const block = monitoring.match(
    new RegExp(`^var ${name} = \\[\\n([\\s\\S]*?)\\n\\]$`, "m"),
  );
  assert.ok(block, `var ${name}`);
  return [...block[1].matchAll(/^ {2}'(.*)'/gm)].map((m) => m[1]);
}

/** The deployed default of a module parameter: main.bicep's wiring and default. */
function moduleParameter(name) {
  const wiring = main.match(new RegExp(`^ {4}${name}: (\\w+)$`, "m"));
  assert.ok(wiring, `main.bicep passes ${name}`);
  const value = main.match(
    new RegExp(`^param ${wiring[1]} int = (\\d+)$`, "m"),
  );
  assert.ok(value, `main.bicep default of ${wiring[1]}`);
  return Number(value[1]);
}

/** A Bicep single-quoted literal with its interpolations resolved. */
function bicepString(literal) {
  assert.match(literal, /^'.*'$/);
  return literal
    .slice(1, -1)
    .replace(/\$\{kqlAny\((\w+)\)\}/g, (_, list) =>
      stringArray(list)
        .map((line) => `Log_s contains '${line}'`)
        .join(" or "),
    )
    .replace(/\$\{appName\}/g, APP)
    .replace(/\$\{(\w+)\}/g, (_, name) => String(moduleParameter(name)))
    .replace(/\\'/g, "'");
}

function logAlerts() {
  const block = monitoring.match(/^var logAlerts = \[\n([\s\S]*?)\n\]$/m);
  assert.ok(block, "var logAlerts");
  return block[1]
    .split(/^ {2}\}$/m)
    .filter((chunk) => chunk.includes("key:"))
    .map((chunk) => {
      const field = (name) => {
        const match = chunk.match(new RegExp(`^ {4}${name}: (.+)$`, "m"));
        assert.ok(match, `${name} in ${chunk}`);
        return match[1];
      };
      const threshold = field("threshold");
      return {
        key: bicepString(field("key")),
        description: bicepString(field("description")),
        query: bicepString(field("query")),
        window: bicepString(field("window")),
        operator: bicepString(field("operator")),
        threshold: /^\d+$/.test(threshold)
          ? Number(threshold)
          : moduleParameter(threshold),
      };
    });
}

const ALERTS = logAlerts();

// ---- the query evaluator --------------------------------------------------

const DURATION = { s: 1_000, m: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE };

function isoDuration(text) {
  const match = text.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/);
  assert.ok(match, `ISO duration ${text}`);
  const [, days = 0, hours = 0, minutes = 0] = match;
  return (
    Number(days) * DURATION.d +
    Number(hours) * DURATION.h +
    Number(minutes) * DURATION.m
  );
}

/** Splits on `|` outside single-quoted strings. */
function stages(query) {
  const parts = [];
  let current = "";
  let quoted = false;
  for (const char of query) {
    if (char === "'") quoted = !quoted;
    if (char === "|" && !quoted) {
      parts.push(current.trim());
      current = "";
    } else current += char;
  }
  parts.push(current.trim());
  return parts;
}

function tokens(text) {
  const pattern =
    /\s*(?:'([^']*)'|(==|>|\(|\))|(\d+)([smhd])\b|([A-Za-z_]\w*))/y;
  const out = [];
  pattern.lastIndex = 0;
  while (pattern.lastIndex < text.trimEnd().length) {
    const match = pattern.exec(text);
    if (!match)
      throw new Error(`unsupported KQL near: ${text.slice(pattern.lastIndex)}`);
    if (match[1] !== undefined) out.push({ string: match[1] });
    else if (match[2]) out.push({ op: match[2] });
    else if (match[3])
      out.push({ duration: Number(match[3]) * DURATION[match[4]] });
    else out.push({ word: match[5] });
  }
  return out;
}

/** `where` predicate: or of ands of comparisons, with parentheses. */
function predicate(text) {
  const list = tokens(text);
  let at = 0;
  const peek = () => list[at];
  const take = () => list[at++];
  const expect = (check, what) => {
    const token = take();
    if (!token || !check(token))
      throw new Error(`expected ${what} in: ${text}`);
    return token;
  };
  const column = (row, name) => {
    if (!(name in row)) throw new Error(`unknown column ${name}`);
    return row[name];
  };
  function atom() {
    if (peek()?.op === "(") {
      take();
      const inner = or();
      expect((t) => t.op === ")", ")");
      return inner;
    }
    const name = expect((t) => t.word, "a column").word;
    const op = take();
    if (op?.op === "==") {
      const value = expect((t) => t.string !== undefined, "a string").string;
      return (row) => column(row, name) === value;
    }
    if (op?.word === "contains") {
      const value = expect((t) => t.string !== undefined, "a string").string;
      return (row) =>
        String(column(row, name)).toLowerCase().includes(value.toLowerCase());
    }
    if (op?.op === ">") {
      expect((t) => t.word === "ago", "ago");
      expect((t) => t.op === "(", "(");
      const span = expect((t) => t.duration, "a duration").duration;
      expect((t) => t.op === ")", ")");
      return (row, now) => column(row, name) > now - span;
    }
    throw new Error(`unsupported operator in: ${text}`);
  }
  function and() {
    const parts = [atom()];
    while (peek()?.word === "and") {
      take();
      parts.push(atom());
    }
    return (row, now) => parts.every((part) => part(row, now));
  }
  function or() {
    const parts = [and()];
    while (peek()?.word === "or") {
      take();
      parts.push(and());
    }
    return (row, now) => parts.some((part) => part(row, now));
  }
  const result = or();
  if (at !== list.length) throw new Error(`trailing KQL in: ${text}`);
  return result;
}

/** The rows a query returns at `now` over the rows of its window. */
function runQuery(query, rows, now) {
  const [table, ...rest] = stages(query);
  let out = rows.filter((row) => row.table === table);
  for (const stage of rest) {
    const where = stage.match(/^where (.+)$/);
    if (where) {
      const keep = predicate(where[1]);
      out = out.filter((row) => keep(row, now));
    } else if (/^project [\w, ]+$/.test(stage)) {
      const columns = stage.slice("project ".length).split(/,\s*/);
      out = out.map((row) =>
        Object.fromEntries(columns.map((name) => [name, row[name]])),
      );
    } else throw new Error(`unsupported KQL stage: ${stage}`);
  }
  return out;
}

const COMPARE = {
  GreaterThan: (count, threshold) => count > threshold,
  GreaterThanOrEqual: (count, threshold) => count >= threshold,
  LessThan: (count, threshold) => count < threshold,
};

/** The Count an alert's rule sees at NOW over the rows of its window. */
function countAt(alert, rows) {
  const window = isoDuration(alert.window);
  const inWindow = rows.filter(
    (row) => row.TimeGenerated > NOW - window && row.TimeGenerated <= NOW,
  );
  return runQuery(alert.query, inWindow, NOW).length;
}

/** Keys of the alerts that fire at NOW: Count of the window's rows against the threshold. */
function firing(rows) {
  return ALERTS.filter((alert) => {
    const compare = COMPARE[alert.operator];
    assert.ok(compare, `operator ${alert.operator}`);
    return compare(countAt(alert, rows), alert.threshold);
  })
    .map((alert) => alert.key)
    .sort();
}

// ---- synthetic rows -------------------------------------------------------

/** A console line of the app (or, with `job`, of a job) `minutesAgo` before NOW. */
const consoleRow = (minutesAgo, entry, { app = APP, job = "" } = {}) => ({
  table: "ContainerAppConsoleLogs_CL",
  TimeGenerated: NOW - minutesAgo * MINUTE,
  ContainerAppName_s: app,
  ContainerJobName_s: job,
  Log_s: typeof entry === "string" ? entry : JSON.stringify(entry),
});
const systemRow = (minutesAgo, text, app = APP) => ({
  table: "ContainerAppSystemLogs_CL",
  TimeGenerated: NOW - minutesAgo * MINUTE,
  ContainerAppName_s: app,
  Log_s: text,
});
const times = (count, make) => Array.from({ length: count }, (_, i) => make(i));

/** The lines http.mjs writes for a failed request, through its own logger. */
function requestFailedRows(
  count,
  { status = 503, app = APP, minutesAgo = 1 } = {},
) {
  const rows = [];
  for (let i = 0; i < count; i += 1)
    logRequestFailed(
      (entry) => rows.push(consoleRow(minutesAgo, entry, { app })),
      {
        requestId: `req-${i}`,
        route: "PUT /api/v1/documents/:id",
        status,
        code: status >= 500 ? "store-unavailable" : "conflict",
        error: Object.assign(new Error("connection terminated"), {
          code: "57P01",
        }),
      },
    );
  return rows;
}

const directoryRows = (count, outcome, minutesAgo = 2) =>
  times(count, (i) =>
    consoleRow(minutesAgo, {
      event: "directory-check",
      mode: i % 2 ? "background" : "blocking",
      outcome,
      durationMs: 120,
    }),
  );
const loginRefusedRows = (count, minutesAgo = 3) =>
  times(count, (i) =>
    consoleRow(minutesAgo, {
      event: "login-refused",
      requestId: `login-${i}`,
      code: "not-eligible",
    }),
  );

/** The app's daily line on the restore tests, as the job itself writes it. */
async function restoreStatusRow(
  minutesAgo,
  { documents = {}, database = {}, limitDays = 90 },
) {
  const DAY = 24 * 60 * MINUTE;
  const at = NOW - minutesAgo * MINUTE;
  const kind = ({ failing = false, passedDaysAgo = null }) => ({
    failing,
    lastPassAt:
      passedDaysAgo === null ? null : new Date(at - passedDaysAgo * DAY),
  });
  let row = null;
  await recordRestoreTestStatus({
    store: {
      read: (work) =>
        work({
          scheduledJobs: {
            restoreTests: async () => ({
              documents: kind(documents),
              database: kind(database),
              installedAt: new Date(at - 400 * DAY),
            }),
          },
        }),
    },
    tenantId: "a7a50000-0000-4000-8000-000000000001",
    log: (entry) => (row = consoleRow(minutesAgo, entry)),
    limitDays,
    clock: () => at,
  });
  return row;
}
/** The line a restore test of the job leaves. */
const restoreTestRow = (minutesAgo, test) =>
  consoleRow(
    minutesAgo,
    restoreTestLine({ kind: "documents", recorded: true, ...test }),
    { app: "", job: "atlas-restore" },
  );

/** A healthy day: a backup 3 hours ago, answered checks, ordinary requests, a ready probe. */
const BASELINE = [
  consoleRow(
    180,
    { backup: "pushed", commit: "abc1234", head: "abc1234" },
    { app: "", job: "atlas-backup" },
  ),
  consoleRow(
    60 * 27,
    { backup: "unchanged" },
    { app: "", job: "atlas-backup" },
  ),
  consoleRow(
    240,
    { migration: "applied", count: 0 },
    { app: "", job: "atlas-migrate" },
  ),
  ...directoryRows(40, "eligible"),
  ...directoryRows(3, "lost"),
  ...directoryRows(4, "unavailable", 30),
  ...loginRefusedRows(2),
  ...requestFailedRows(20, { status: 409 }),
  ...requestFailedRows(1),
  consoleRow(5, { event: "server-started", version: "1.0.0" }),
  await restoreStatusRow(60 * 11, {
    documents: { passedDaysAgo: 12 },
    database: { passedDaysAgo: 90 },
  }),
  restoreTestRow(60 * 12, {
    outcome: "passed",
    counts: { restorable: 40, heldBack: 2, unusable: 0 },
  }),
  systemRow(10, "Probe of StartUp succeeded"),
  systemRow(
    10,
    "Replica 'ca-atlas-test--r1-abc' has been scheduled to run on a node.",
  ),
];

// ---- tests ----------------------------------------------------------------

test("the rules read from the module are the seven log alerts with resolved text", () => {
  assert.deepEqual(ALERTS.map((alert) => alert.key).sort(), [
    "backup-stale",
    "directory-unavailable",
    "job-failed",
    "login-refused",
    "probe-failed",
    "restore-test",
    "server-errors",
  ]);
  for (const alert of ALERTS) {
    assert.doesNotMatch(alert.query + alert.description, /\$\{/, alert.key);
    assert.ok(alert.threshold >= 0, alert.key);
  }
});

test("a healthy day fires no alert", () => {
  assert.deepEqual(firing(BASELINE), []);
  // The counts the threshold injections build on.
  for (const [key, count] of Object.entries(IN_BASELINE))
    assert.equal(
      countAt(
        ALERTS.find((alert) => alert.key === key),
        BASELINE,
      ),
      count,
      key,
    );
});

/** The deployed threshold of an alert, and what the baseline already holds in its window. */
const threshold = (key) => ALERTS.find((alert) => alert.key === key).threshold;
const IN_BASELINE = {
  "server-errors": 1,
  "login-refused": 2,
  "directory-unavailable": 0,
};
/** Rows that bring an alert's count exactly to its threshold (`short` below it). */
const toThreshold = (key, make, short = 0) =>
  make(threshold(key) - IN_BASELINE[key] - short);

const INJECTIONS = [
  [
    "a nightly backup fails",
    [
      consoleRow(
        2,
        { backup: "failed", code: "push-rejected", message: "remote refused" },
        { app: "", job: "atlas-backup" },
      ),
    ],
    ["job-failed"],
  ],
  [
    "a migration fails",
    [
      consoleRow(
        2,
        { migration: "failed", code: "store-unavailable" },
        { app: "", job: "atlas-migrate" },
      ),
    ],
    ["job-failed"],
  ],
  [
    "the database-role job fails",
    [
      consoleRow(
        2,
        { dbRoles: "failed", phase: "grants", code: "permission-denied" },
        { app: "", job: "atlas-db-roles" },
      ),
    ],
    ["job-failed"],
  ],
  [
    "the database drops connections: five 5xx answers in 15 minutes",
    toThreshold("server-errors", requestFailedRows),
    ["server-errors"],
  ],
  [
    "sign-in breaks: twenty refusals in 15 minutes",
    toThreshold("login-refused", loginRefusedRows),
    ["login-refused"],
  ],
  [
    "the directory stops answering: five checks without an answer",
    toThreshold("directory-unavailable", (n) =>
      directoryRows(n, "unavailable"),
    ),
    ["directory-unavailable"],
  ],
  [
    "a replica fails its readiness probe",
    [
      systemRow(
        3,
        "Readiness probe failed: HTTP probe failed with statuscode: 503",
      ),
    ],
    ["probe-failed"],
  ],
  [
    "a restore test fails",
    [restoreTestRow(2, { outcome: "failed", code: "backup-integrity-failed" })],
    ["restore-test"],
  ],
  [
    "a restore test fails and cannot be recorded",
    [
      restoreTestRow(2, {
        outcome: "failed",
        code: "git-fetch-failed",
        recorded: false,
      }),
    ],
    ["restore-test"],
  ],
  [
    "the last restore test of a kind is still a failed one",
    [
      await restoreStatusRow(60 * 11, {
        documents: { passedDaysAgo: 1 },
        database: { failing: true, passedDaysAgo: 1 },
      }),
    ],
    ["restore-test"],
  ],
  [
    "a restore test was missed: the last one of the database passed 91 days ago",
    [
      await restoreStatusRow(60 * 11, {
        documents: { passedDaysAgo: 12 },
        database: { passedDaysAgo: 91 },
      }),
    ],
    ["restore-test"],
  ],
  [
    "a restore test was missed: the documents pass, the database was never tested",
    [
      await restoreStatusRow(60 * 11, {
        documents: { passedDaysAgo: 12 },
      }),
    ],
    ["restore-test"],
  ],
  [
    "a restore test was missed: none ever passed",
    [await restoreStatusRow(60 * 11, {})],
    ["restore-test"],
  ],
];

for (const [name, rows, expected] of INJECTIONS)
  test(`injected failure fires its alert and no other: ${name}`, () => {
    assert.deepEqual(firing([...BASELINE, ...rows]), expected);
  });

test("injected failure: no backup succeeded for 26 hours fires backup-stale", () => {
  const withoutRecentBackup = BASELINE.filter(
    (row) => !row.Log_s.includes('"backup":"pushed"'),
  );
  assert.deepEqual(firing(withoutRecentBackup), ["backup-stale"]);
  // The failed run itself is the job alert as well.
  assert.deepEqual(
    firing([
      ...withoutRecentBackup,
      consoleRow(
        2,
        { backup: "failed", code: "push-rejected", message: "x" },
        { app: "", job: "atlas-backup" },
      ),
    ]),
    ["backup-stale", "job-failed"],
  );
});

test("near misses fire nothing", async () => {
  for (const [name, rows] of [
    [
      "one 5xx short of the threshold",
      toThreshold("server-errors", requestFailedRows, 1),
    ],
    ["5xx answers of another app", requestFailedRows(5, { app: "ca-other" })],
    [
      "5xx answers older than the window",
      requestFailedRows(5, { minutesAgo: 16 }),
    ],
    ["4xx answers, which log nothing", requestFailedRows(50, { status: 404 })],
    [
      "one refused sign-in short of the threshold",
      toThreshold("login-refused", loginRefusedRows, 1),
    ],
    ["revocations, not outages", directoryRows(20, "lost")],
    [
      "one directory check short of the threshold",
      toThreshold(
        "directory-unavailable",
        (n) => directoryRows(n, "unavailable"),
        1,
      ),
    ],
    [
      "no restore test ever, and no limit set",
      [await restoreStatusRow(60 * 11, { limitDays: null })],
    ],
    [
      "a restore test that failed two days ago and passed since",
      [
        restoreTestRow(60 * 27, {
          outcome: "failed",
          code: "backup-integrity-failed",
        }),
      ],
    ],
    ["a successful probe", [systemRow(1, "Probe of Readiness succeeded")]],
  ])
    assert.deepEqual(firing([...BASELINE, ...rows]), [], name);
});

test("every log alert has an injection that fires it", () => {
  const fired = new Set(INJECTIONS.flatMap(([, , expected]) => expected));
  fired.add("backup-stale");
  assert.deepEqual([...fired].sort(), ALERTS.map((alert) => alert.key).sort());
});

test("every alert is actionable: its text names the runbook section for it and its threshold", () => {
  const headings = new Map(
    [...runbooks.matchAll(/^### (9[a-z])\. (.+)$/gm)].map((m) => [m[1], m[2]]),
  );
  for (const alert of ALERTS) {
    const section = alert.description.match(
      /Runbook: docs\/managed-runbooks\.md, (9[a-z])\.$/,
    );
    assert.ok(section, `${alert.key} names its runbook section`);
    const heading = headings.get(section[1]);
    assert.ok(heading, `${alert.key}: runbook ${section[1]} exists`);
    assert.equal(
      heading.toLowerCase().replaceAll(" ", "-"),
      alert.key,
      `${alert.key} points at its own section`,
    );
    if (alert.operator === "GreaterThanOrEqual")
      assert.ok(
        alert.description.startsWith(`${alert.threshold} `) ||
          alert.description.includes(` ${alert.threshold} or more`),
        `${alert.key} states its threshold`,
      );
  }
  // The storage alert is a metric alert, not a log query.
  const storage = monitoring.match(
    /resource postgresStorageAlert [\s\S]*?description: '(.+)'/,
  );
  assert.match(storage[1], /Runbook: docs\/managed-runbooks\.md, 9f\.'?$/);
  assert.equal(headings.get("9f"), "PostgreSQL storage");
});

test("the evaluator refuses KQL it does not understand", () => {
  assert.throws(
    () => runQuery("ContainerAppConsoleLogs_CL | summarize count()", [], NOW),
    /unsupported KQL stage/,
  );
  assert.throws(
    () => runQuery("ContainerAppConsoleLogs_CL | where Log_s has 'x'", [], NOW),
    /unsupported operator/,
  );
  assert.throws(
    () =>
      runQuery(
        "ContainerAppConsoleLogs_CL | where Missing_s == 'x'",
        [consoleRow(1, "x")],
        NOW,
      ),
    /unknown column/,
  );
});
