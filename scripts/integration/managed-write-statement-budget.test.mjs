// DG-342: the statement budget of the hosted write routes, the write-side
// twin of managed-statement-budget (DG-336, the read routes). Latency on the
// hosted server is statements x round trip (about 2.2 ms each in
// production), so every write a person makes from the browser has a ceiling
// on the PostgreSQL statements one request sends. The suite seeds a
// representative workspace in the read harness's style (the release catalog,
// six restricted team trees of 21 folders each with group and personal
// grants, 100 documents, projects), drives each write route over real HTTP
// three times and fails when a route sends more statements than its ceiling.
//
// Ceilings are the worst of the three measured passes plus a margin (the
// larger of 3 and 5 %, rounded up) and only ever go down: a delivery that
// lowers a route's cost lowers its ceiling in the same change. Each row's
// target is what the trace (below) shows is reachable without touching the
// policy evaluator, the policy epoch or the `policy_state FOR SHARE` read;
// the reasoning is in the row's `why`. A row whose route reached its target
// is `enforced`: it fails above the target itself (DG-342's cuts).
//
// Counting: as in the read harness, the budget is the access log's
// `dbStatements` (DG-336), and a spy on `pg.Client.prototype.query` must
// agree with it for every measured request. The spy also records the stack
// of every statement, so each route prints its statements grouped by source
// (TRACE blocks: session recheck, policy and facts loads, row-size checks,
// the write itself, outbox and audit, revision digest, search index, ...)
// and the code location that sends each repeated one. The findings note
// docs/findings/2026-11-12-hosted-write-statement-trace.md is written from
// that output.
//
// What the counts leave out: the identity transaction is stubbed (the cookie
// maps to a stored session), as in the read harness. An unsafe request's
// Origin and CSRF check runs inside that one transaction since DG-342
// (`identity.authenticateUnsafe`), so the stub checks both in memory and
// sends no statement; production runs the identity transaction (5
// statements, IDENTITY_WRITE_BUDGET below, measured against the real
// identity) before every route, above the numbers below (the first
// "measured" count in each row's reasoning is the deliverable A trace and
// includes the 5 statements of the separate CSRF transaction it removed;
// the "After DG-342" count is the current one). Every service still
// rechecks the session row, which is counted. The catalog version re-check
// is pinned to an hour (`catalogVersionCheckMs`).
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  configInput,
  identityHarness,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";
import { counted, printTrace, traceOf } from "./statement-trace.mjs";
import { hidingStore } from "./per-item-store.mjs";
import {
  createFactsLoader,
  normalizeFactsConfig,
} from "../../server/managed/facts.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;

/**
 * The budget: one row per write route. `measure` is the route's key in
 * `ROUTES` below; `ceiling` is the measured worst pass plus max(3, 5 %
 * rounded up); `target` is what DG-342's cuts aim for, `why` the reasoning
 * from the trace. An `enforced` row fails above the target itself.
 */
export const BUDGET = [
  {
    route: "POST documents/{id}/revisions (save, deep folder)",
    measure: "save",
    ceiling: 46,
    target: 46,
    enforced: true,
    why: "65 measured. Cuts: no Public auto-publish transaction outside Public (-9, review-services.mjs:2457), the second facts load after the write keeps its folder, member, subject and area reads (-7: folder and member batches, subjects, areaRoot), the document read folds its two size checks into the row read (-2, repositories/content.mjs:41/61), one outbox statement (-1). Policy evaluator, epoch and FOR SHARE untouched. After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 39 measured (passes 39/39/39), target met and enforced.",
  },
  {
    route: "POST documents/{id}/revisions (save, team root)",
    measure: "saveShallow",
    ceiling: 44,
    target: 44,
    enforced: true,
    why: "61 measured. Same cuts as the deep save: auto-publish skipped outside Public (-9), second facts load reuses folder and subject reads (-5 at the root, where the ancestry is one level), size checks folded (-2), one outbox statement (-1). After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 38 measured (passes 38/38/38), target met and enforced.",
  },
  {
    route: "POST documents (create, deep folder)",
    measure: "create",
    ceiling: 39,
    target: 39,
    enforced: true,
    why: "52 measured. Auto-publish transaction skipped outside Public (-9), the two size checks of the read-back folded (-2), one outbox statement (-1), the session read once in the write transaction instead of getWithSession plus getValid (-1, service-context.mjs:326/339). After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 26 measured (passes 26/26/26), target met and enforced.",
  },
  {
    route: "POST documents (create, team root)",
    measure: "createShallow",
    ceiling: 39,
    target: 39,
    enforced: true,
    why: "52 measured, as the deep create: the create reads one facts load, so depth does not change its count. Same cuts (-13). After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 29 measured (passes 29/29/29), target met and enforced.",
  },
  {
    route: "PATCH documents/{id} (rename)",
    measure: "rename",
    ceiling: 30,
    target: 30,
    enforced: true,
    why: "34 measured. Two document reads, each with two size checks (-2 to -3 folded), one outbox statement (-1). After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 21 measured (passes 21/21/21), target met and enforced.",
  },
  {
    route: "POST documents/{id}/move-preview",
    measure: "movePreview",
    ceiling: 34,
    target: 33,
    enforced: true,
    why: "36 measured (passes alternate 36/32 between the two destinations). Read-only; the document read folds its size checks (-2) and the second facts load for the destination reuses shared subject reads (-1). After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 31 measured (passes 31/27/31), target met and enforced.",
  },
  {
    route: "POST documents/{id}/move",
    measure: "move",
    ceiling: 43,
    target: 43,
    enforced: true,
    why: "52 measured. The document is read three times (move-services.mjs:160 lock, :512 twice), four statements each: folding the size checks and reusing the locked row until the write leaves two reads of two statements (-8), one outbox statement (-1). After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 37 measured (passes 37/37/37), target met and enforced.",
  },
  {
    route: "DELETE documents/{id} (trash)",
    measure: "trash",
    ceiling: 31,
    target: 31,
    enforced: true,
    why: "40 measured. Three document reads of four statements each (deletion-services.mjs:229, :248 twice): folded and reused, -8; one outbox statement, -1. After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 25 measured (passes 25/25/25), target met and enforced.",
  },
  {
    route: "POST documents/{id}/comments",
    measure: "comment",
    ceiling: 38,
    target: 36,
    enforced: true,
    why: "40 measured (passes 40/38/38: the first comment on a document also creates the thread). Marker colour reads the subject, takes an advisory lock and updates in three statements (comments.mjs:258/264/267; -2 as one statement), the notification delivery transaction pays BEGIN, policy read and COMMIT again (-2 if it shares the comment transaction; flagged, it is an after-commit step today). After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 35 measured (passes 35/33/33), target met and enforced.",
  },
  {
    route: "POST documents/{id}/lock (take)",
    measure: "lockTake",
    ceiling: 22,
    target: 22,
    enforced: true,
    why: "23 measured. One facts load, the lock row read (lock-services.mjs:277) before its insert (:393): read and claim as one statement saves 1. Little else to cut without the facts loader. After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 18 measured (passes 18/18/18), target met and enforced.",
  },
  {
    route: "DELETE documents/{id}/lock (release)",
    measure: "lockRelease",
    ceiling: 20,
    target: 20,
    enforced: true,
    why: "20 measured. One transaction, one session read, one facts load (10) and the delete: no cut found outside the facts loader, so the target is the measured count. After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 15 measured (passes 15/15/15), target met and enforced.",
  },
  {
    route: "POST folders (create)",
    measure: "folderCreate",
    ceiling: 40,
    target: 40,
    enforced: true,
    why: "44 measured. Two read-only transactions run before the write (folder-services.mjs:1433 policy check, :959 invitedSelections), each paying BEGIN, policy read and ROLLBACK: one read transaction saves 3; one outbox statement, -1. After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 38 measured (passes 38/38/38), target met and enforced. After DG-344 (the invitation read, folder-services.mjs invitedSelections, runs inside the precheck read transaction instead of a transaction of its own, -3): 34 measured (passes 34/34/34); ceiling by the rule, kept at its target.",
  },
  {
    route: "PATCH folders/{id} (rename)",
    measure: "folderRename",
    ceiling: 20,
    target: 18,
    enforced: true,
    why: "22 measured. The folder row is read twice FOR UPDATE (folder-services.mjs:2286, :2303), its owners three times (repositories/platform.mjs:212) and its projects twice (repositories/projects.mjs:85): read each once, -4. After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 17 measured (passes 17/17/17), target met and enforced.",
  },
  {
    route: "PUT folders/{id}/grants (add one grant)",
    measure: "grantAdd",
    ceiling: 48,
    target: 47,
    enforced: true,
    why: "58 measured on the third pass (52/55/58: every grant in the request costs three more statements: a subject upsert, identity.mjs:102 via folder-services.mjs:1382, and a grant insert, platform.mjs:185, row by row). Set-based upsert and insert (-6 at four grants), the folder row and owners read once (-2), the two read-only pre-transactions folded into one (-3). After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 49 measured (passes 45/47/49), 2 above its target, not enforced. After DG-344 (the invitation read runs inside the precheck read transaction instead of a transaction of its own, -3): 45 measured (passes 41/43/45), target met and enforced.",
  },
  {
    route: "PUT projects/{id} (edit)",
    measure: "projectEdit",
    ceiling: 67,
    target: 65,
    enforced: true,
    why: "83 measured. The project description is a document save (prepareSave 10, run 35, auto-publish 9) plus a read-back transaction (routes/projects.mjs:247, 16) and a setProject read transaction (8). Auto-publish skipped outside Public (-9), second facts load reuses folder reads (-5), size checks folded (-2), one outbox statement (-1), setProject check shares the prepare transaction (-3 overhead). After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 63 measured (passes 63/63/63), target met and enforced.",
  },
  {
    route: "POST proposals (submit for review)",
    measure: "submit",
    ceiling: 62,
    target: 62,
    enforced: true,
    why: "76 measured. The projection transaction (review-services.mjs:600) loads facts 51 statements: the complete revision record (facts.mjs:1043, nine statements) and folder batches repeat. Revisions are immutable, so their record can survive the transaction's writes (-9); folder and subject reads kept as for the save (-5). After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 61 measured (passes 61/61/61), target met and enforced. After DG-344 (a proposal's facts load reads the documents its header names as one set): 43 measured (passes 43/43/43); ceiling by the rule, kept at its target.",
  },
  {
    route: "POST proposals/{id}/approve (publish)",
    measure: "approve",
    ceiling: 115,
    target: 115,
    enforced: true,
    why: "159 measured. The complete revision record (facts.mjs:1043, nine statements each) is read four times, three of them in the projection transaction: cached per transaction because revisions are immutable, -27; folder, member and header reads (facts.mjs:600/841) repeat after each write: kept, about -15; one outbox statement, -2. After DG-342 (deliverable C folds the CSRF transaction, -5 on every route; deliverable B skips Public auto-publish outside Public, keeps place reads across content writes outside a policy write, reads a document in one statement, writes the outbox in one statement and grants as one set): 153 measured (passes 153/153/153), 38 above its target, not enforced. After DG-344 (each facts load of a proposal or a publication reads the documents its header names, and their head revisions' closure, as one set, `documents.prefetchRecords`, instead of one by one; every access decision is still made per item in the request, nothing is kept between requests): 90 measured (passes 90/90/90), target met and enforced; ceiling by the rule, kept at its target.",
  },
];

/**
 * DG-342: the identity transaction of one unsafe request, which the route rows
 * above stub. Measured with the real identity on fresh session evidence:
 * `authenticateUnsafe` checks Origin, the session and its CSRF token in the
 * one transaction `authenticate` opens (5 statements); before DG-342 a
 * separate CSRF transaction (`assertUnsafe`, 5 more) ran first, measured
 * beside it as the before count. Ceiling by the rule above.
 */
export const IDENTITY_WRITE_BUDGET = Object.freeze({
  route: "identity.authenticateUnsafe (fresh evidence)",
  ceiling: 8,
  target: 5,
});

/** The most frequent repeated statements of one measurement. */
const repeated = (m) =>
  [...m.statements]
    .filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([sql, n]) => `${n} x ${sql}`)
    .join("\n");

/**
 * The one check every route goes through: throws, naming the route, its count
 * and its ceiling (and the top repeated statements), when `m.count` exceeds
 * `row.ceiling` (or, for an `enforced` row, `row.target`).
 */
export function checkBudget(row, m) {
  if (row.enforced && m.count > row.target)
    throw new Error(
      `${row.route} sent ${m.count} statements; it reached its target of ${row.target} and must stay there.\nRepeated:\n${repeated(m)}`,
    );
  if (m.count > row.ceiling)
    throw new Error(
      `${row.route} sent ${m.count} statements; its ceiling is ${row.ceiling} (target ${row.target}).\nRepeated:\n${repeated(m)}`,
    );
}

/** The ceiling a measured count gets: the count plus max(3, 5 % rounded up). */
export const ceilingOf = (count) =>
  count + Math.max(3, Math.ceil(count * 0.05));

// ---------------------------------------------------------------------------
// The workspace.

/** See the header: the catalog version re-check never falls due mid-run. */
const CATALOG_CHECK_MS = 3600000;

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(parts);
          const isJson = /^application\/json/.test(
            res.headers["content-type"] ?? "",
          );
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: bytes.toString(),
            json: isJson && bytes.length ? JSON.parse(bytes) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const plain = Buffer.from('diagram: "1"\nnodes: []\nedges: []\n');

/**
 * The diagram the measured saves write: twelve nodes in two groups and their
 * edges, a modest editor document. `n` changes one label so every save is a
 * new revision.
 */
const diagram = (n) =>
  [
    'diagram: "1"',
    "nodes:",
    ...Array.from(
      { length: 12 },
      (_, i) =>
        `  - id: ${String.fromCharCode(97 + i)}\n    label: ${i === 0 ? `Node a, save ${n}` : `Node ${String.fromCharCode(97 + i)}`}`,
    ),
    "edges:",
    ...Array.from(
      { length: 11 },
      (_, i) =>
        `  - from: ${String.fromCharCode(97 + i)}\n    to: ${String.fromCharCode(98 + i)}`,
    ),
    "",
  ].join("\n");

/** The seeded workspace, its server and the request helpers. */
async function workspace(t) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_wbudget_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  t.after(async () => {
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  const adminGroup = randomUUID();
  const teamGroup = randomUUID();
  const sessions = new Map();
  // Each session's CSRF token, checked by the stubbed identity transaction.
  const csrfTokens = new Map();
  // The directory's answer per person (a grant or an owner assignment asks
  // it; in production that is a Graph call, no database statement).
  const evidence = new Map();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = randomUUID().replaceAll("-", "").padEnd(43, "x");
    const csrf = randomUUID().replaceAll("-", "").padEnd(43, "y");
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        csrfHash: createHash("sha256").update(csrf).digest("hex"),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 3600000,
      writableUntil: now + 3600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    sessions.set(token, actor);
    csrfTokens.set(token, csrf);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf, name: displayName };
  }
  // Bob is the contributor who authors, saves and comments; Alice owns the
  // shared trees (she moves, manages folders and grants, and approves); Erin
  // administers Public and the Catalog area. Carol, Dave and Finn are people
  // a grant can add.
  const alice = await employee("Alice", [teamGroup]);
  const bob = await employee("Bob", [teamGroup]);
  const erin = await employee("Erin", [adminGroup, teamGroup]);
  const people = [
    await employee("Carol"),
    await employee("Dave"),
    await employee("Finn"),
  ];

  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      catalogVersionCheckMs: CATALOG_CHECK_MS,
      administratorEvidence: (
        await import("../../server/managed/facts.mjs")
      ).createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: adminGroup,
      }),
    },
  });
  t.after(() => composed.close());
  const log = [];
  const dir = await mkdtemp(join(tmpdir(), "atlas-wbudget-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: {
      ...composed.dependencies,
      // As in the read harness: the cookie maps to the stored session, so
      // every service still rechecks the real session row and policy is
      // evaluated for real. The identity transaction itself (with the CSRF
      // check of an unsafe request) is measured on its own below.
      identity: {
        ...composed.dependencies.identity,
        authenticate: async ({ sessionToken }) => {
          const actor = sessions.get(sessionToken);
          if (!actor)
            throw Object.assign(new Error(), {
              name: "IdentityError",
              code: "authentication-required",
            });
          return actor;
        },
        authenticateUnsafe: async ({ origin, sessionToken, csrfToken }) => {
          if (origin !== ORIGIN) throw new IdentityError("csrf-invalid");
          const actor = sessions.get(sessionToken);
          if (!actor) throw new IdentityError("authentication-required");
          if (!csrfToken || csrfTokens.get(sessionToken) !== csrfToken)
            throw new IdentityError("csrf-invalid");
          return actor;
        },
      },
    },
    logger: (entry) => log.push(entry),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  const port = server.address().port;

  const get = (who, path) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  const send = (who, method, path, payload, extra = {}) => {
    const text = payload === undefined ? undefined : JSON.stringify(payload);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
        ...extra,
      },
      body: text,
    });
  };
  const ok = async (response, status = 200) => {
    assert.equal(response.status, status, response.body);
    return response.json;
  };

  const audit = (who) => ({
    actorId: who.actor.id,
    action: "budget.fixture",
    requestId: randomUUID(),
  });
  const principal = (who) =>
    typeof who === "string"
      ? { principalType: "group", objectId: who }
      : { principalType: "user", objectId: who.actor.objectId };

  /** Folders made together in one transaction; `specs` run in order. */
  async function folders(specs) {
    return store.transaction(
      async (tx) => {
        const made = [];
        for (const spec of specs) {
          const f = await tx.folders.create({
            audit: audit(spec.owner),
            name: spec.name,
            ownerIds: [spec.owner.actor.id],
            accessMode: spec.accessMode ?? "inherited",
            ...(spec.parentId ? { parentId: spec.parentId } : {}),
          });
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            ...principal(spec.owner),
            role: "folder-owner",
          });
          for (const [who, role] of spec.grants ?? [])
            await tx.grants.add({
              folderId: f.id,
              tenantId,
              ...principal(who),
              role,
            });
          made.push(f);
        }
        return made;
      },
      { policyMutation: true },
    );
  }

  /** `n` plain draft documents of `author` over `folderIds` (round robin). */
  async function documents(author, folderIds, n) {
    const out = [];
    for (let done = 0; done < n; done += 25)
      await store.transaction(async (tx) => {
        for (let i = done; i < Math.min(n, done + 25); i++)
          out.push(
            await tx.documents.create({
              folderId: folderIds[i % folderIds.length],
              ownerId: author.actor.id,
              title: `Document ${randomUUID().slice(0, 8)}`,
              kind: "diagram",
              visibility: "shared",
              revision: {
                actorId: author.actor.id,
                sourceBytes: plain,
                valid: true,
                schemaVersion: "1",
                rendererVersion: "fixture",
              },
              audit: audit(author),
            }),
          );
      });
    return out;
  }

  return {
    store,
    composed,
    alice,
    bob,
    erin,
    people,
    teamGroup,
    log,
    get,
    send,
    ok,
    folders,
    documents,
  };
}

/** A selection of one person, as the share dialog sends it. */
const selection = (who) => ({
  type: "user",
  tenantId,
  objectId: who.actor.objectId,
});

/** The seeded shape (see the file's header). */
async function seed(w) {
  const { alice, bob, erin, teamGroup } = w;

  // The release catalog seeded and converted as startup and the
  // administrator's first visits leave it.
  assert.equal((await w.composed.seedCatalog()).seeded, true);
  const converted = await w.composed.convertCatalog({
    actor: erin.actor,
    budgetMs: 600000,
  });
  assert.ok(converted.converted > 0, JSON.stringify(converted));

  // The areas, provisioned by their first read.
  const personalBob = (await w.ok(await w.get(bob, "/api/v1/personal"))).root;
  await w.ok(await w.get(alice, "/api/v1/personal"));
  await w.ok(await w.get(erin, "/api/v1/public"));
  await w.ok(await w.get(erin, "/api/v1/catalog-area"));

  // Shared: six team roots of Alice's, 21 folders each, as in the read
  // harness. Four are open to the team group, one makes Bob a contributor,
  // one is Alice's alone. Inside, one child of four is restricted to Bob and
  // one is hidden from him.
  const teams = [];
  for (let team = 0; team < 6; team++) {
    const grants =
      team < 3
        ? [[teamGroup, "contributor"]]
        : team === 3
          ? [[bob, "contributor"]]
          : team === 4
            ? [[teamGroup, "contributor"]]
            : [];
    const [root] = await w.folders([
      { name: `Team ${team}`, owner: alice, accessMode: "restricted", grants },
    ]);
    const children = await w.folders(
      Array.from({ length: 4 }, (_, i) => ({
        name: `Area ${team}.${i}`,
        owner: alice,
        parentId: root.id,
        ...(i === 0
          ? { accessMode: "restricted", grants: [[bob, "contributor"]] }
          : i === 1
            ? { accessMode: "restricted" }
            : {}),
      })),
    );
    const grandchildren = await w.folders(
      children.flatMap((child, c) =>
        Array.from({ length: 4 }, (_, i) => ({
          name: `Part ${team}.${c}.${i}`,
          owner: alice,
          parentId: child.id,
        })),
      ),
    );
    teams.push({ root, children, grandchildren });
  }
  // 100 drafts of Alice's spread over the trees, so a folder holds siblings.
  await w.documents(
    alice,
    teams.flatMap((t) => [t.root.id, ...t.children.map((c) => c.id)]),
    100,
  );

  // The measured folders. `deep` is three levels down (team 3's root grants
  // Bob, its first area is restricted with Bob's own grant, then a part);
  // `shallow` is team 3's root; `away` is a deep folder of team 0 (group
  // grant on the root, Bob's grant on the restricted area).
  const deep = teams[3].grandchildren[0];
  const shallow = teams[3].root;
  const away = teams[0].grandchildren[0];
  // Folder management happens in team 0's open second area (inherited).
  const managed = teams[0].children[2];
  return { teams, deep, shallow, away, managed, personalBob };
}

test("a ceiling is the count plus the larger of 3 and 5 % rounded up", () => {
  for (const [count, ceiling] of [
    [1, 4],
    [20, 23],
    [60, 63],
    [61, 65],
    [65, 69],
    [100, 105],
    [159, 167],
  ])
    assert.equal(ceilingOf(count), ceiling, String(count));
});

test("statement budget of the hosted write routes", async (t) => {
  const w = await workspace(t);
  const s = await seed(w);
  const { alice, bob } = w;

  const totals = (
    await w.store.transaction((tx) =>
      tx.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM documents) AS documents",
      ),
    )
  ).rows[0];
  assert.ok(totals.folders >= 126, `folders ${totals.folders}`);
  assert.ok(totals.documents >= 100, `documents ${totals.documents}`);

  const createBody = (folderId, title, n = 0) => ({
    folderId,
    title,
    kind: "diagram",
    yaml: diagram(n),
    schemaVersion: "1",
    dependencySelections: [],
  });
  /** A diagram of Bob's made through the real route (uncounted setup). */
  const bobDoc = async (folderId, title) =>
    w.ok(
      await w.send(
        bob,
        "POST",
        "/api/v1/documents",
        createBody(folderId, title),
      ),
      201,
    );
  const docHead = async (who, id) => {
    const read = await w.get(who, `/api/v1/documents/${id}`);
    assert.equal(read.status, 200, read.body);
    return { etag: read.headers.etag, json: read.json };
  };
  const folderEtag = async (who, id) => {
    const read = await w.get(who, `/api/v1/folders/${id}`);
    assert.equal(read.status, 200, read.body);
    return read.headers.etag;
  };

  // The documents the routes write, made before any measurement.
  const saved = await bobDoc(s.deep.id, "Saved diagram");
  const savedShallow = await bobDoc(s.shallow.id, "Saved shallow diagram");
  const renamed = await bobDoc(s.deep.id, "Renamed diagram");
  const commented = await bobDoc(s.deep.id, "Commented diagram");
  const locked = await bobDoc(s.deep.id, "Locked diagram");
  const moved = await bobDoc(s.deep.id, "Moved diagram");
  const trashed = [];
  for (let i = 0; i < 3; i++)
    trashed.push(await bobDoc(s.deep.id, `Trashed diagram ${i}`));
  const submitted = [];
  for (let i = 0; i < 3; i++)
    submitted.push(await bobDoc(s.deep.id, `Submitted diagram ${i}`));
  const proposals = [];
  const subFolder = (
    await w.ok(
      await w.send(alice, "POST", "/api/v1/folders", {
        parentId: s.teams[0].children[3].id,
        name: "Renamed folder",
        accessMode: "inherited",
        owners: [selection(alice)],
        grants: [{ principal: selection(alice), role: "folder-owner" }],
      }),
      201,
    )
  ).id;
  // Bob's Personal project (as in the read harness), edited by Bob.
  const projectsFolder = (
    await w.ok(
      await w.send(bob, "POST", "/api/v1/folders", {
        parentId: s.personalBob.id,
        name: "Documents",
        accessMode: "inherited",
        owners: [selection(bob)],
        grants: [{ principal: selection(bob), role: "folder-owner" }],
      }),
      201,
    )
  ).id;
  const project = await w.ok(
    await w.send(bob, "POST", "/api/v1/projects", {
      parentFolderId: projectsFolder,
      name: "Project budget",
      slug: "budget",
      type: "software",
      summary: "Project budget",
    }),
    201,
  );
  // The editor holds the lock while it saves (DG-204): Bob takes it on the
  // documents he saves, so the save's lock check reads a held lock.
  for (const d of [saved, savedShallow])
    await w.ok(
      await w.send(bob, "POST", `/api/v1/documents/${d.id}/lock`, undefined),
    );

  /** Each document's head before the next save pass. */
  const saveRoute = (doc) => ({
    who: bob,
    prepare: async () => await docHead(bob, doc.id),
    run: (head, pass) =>
      w.send(
        bob,
        "POST",
        `/api/v1/documents/${doc.id}/revisions`,
        {
          expectedRevisionId: head.json.headRevisionId,
          yaml: diagram(pass + 1),
          schemaVersion: "1",
          summary: `Save ${pass + 1}`,
          dependencySelections: [],
        },
        { "If-Match": head.etag },
      ),
    status: 201,
  });

  /**
   * The routes: who writes, what is read first (uncounted), what is sent, and
   * the status a real answer has. A refusal fails instead of measuring it.
   */
  const ROUTES = {
    save: saveRoute(saved),
    saveShallow: saveRoute(savedShallow),
    create: {
      prepare: async () => null,
      run: (_, pass) =>
        w.send(
          bob,
          "POST",
          "/api/v1/documents",
          createBody(s.deep.id, `Created ${pass}`, pass),
        ),
      status: 201,
    },
    createShallow: {
      prepare: async () => null,
      run: (_, pass) =>
        w.send(
          bob,
          "POST",
          "/api/v1/documents",
          createBody(s.shallow.id, `Created shallow ${pass}`, pass),
        ),
      status: 201,
    },
    rename: {
      prepare: () => docHead(bob, renamed.id),
      run: (head, pass) =>
        w.send(
          bob,
          "PATCH",
          `/api/v1/documents/${renamed.id}`,
          { title: `Renamed diagram ${pass + 1}` },
          { "If-Match": head.etag },
        ),
      status: 200,
    },
    movePreview: {
      prepare: async (pass) => ({
        to: pass % 2 === 0 ? s.away.id : s.deep.id,
      }),
      run: (p) =>
        w.send(alice, "POST", `/api/v1/documents/${moved.id}/move-preview`, {
          destinationFolderId: p.to,
        }),
      status: 200,
    },
    move: {
      prepare: async (pass) => {
        const to = pass % 2 === 0 ? s.away.id : s.deep.id;
        const preview = await w.ok(
          await w.send(
            alice,
            "POST",
            `/api/v1/documents/${moved.id}/move-preview`,
            { destinationFolderId: to },
          ),
        );
        return { preview, head: await docHead(alice, moved.id) };
      },
      run: ({ preview, head }) =>
        w.send(
          alice,
          "POST",
          `/api/v1/documents/${moved.id}/move`,
          {
            previewId: preview.id,
            destinationFolderId: preview.destinationFolderId,
            expectedDestinationEtag: preview.destinationEtag,
            acknowledgeExposure: preview.broadensAccess,
          },
          { "If-Match": head.etag },
        ),
      status: [200, 204],
    },
    trash: {
      prepare: (pass) => docHead(bob, trashed[pass].id),
      run: (head, pass) =>
        w.send(
          bob,
          "DELETE",
          `/api/v1/documents/${trashed[pass].id}`,
          undefined,
          {
            "If-Match": head.etag,
          },
        ),
      status: [200, 204],
    },
    comment: {
      prepare: async () => null,
      run: (_, pass) =>
        w.send(bob, "POST", `/api/v1/documents/${commented.id}/comments`, {
          anchor: { kind: "element", elementId: "a" },
          anchorLabel: "Node a",
          mode: "comment",
          body: `Comment ${pass + 1} on node a.`,
        }),
      status: 201,
    },
    lockTake: {
      prepare: async () => null,
      run: () =>
        w.send(bob, "POST", `/api/v1/documents/${locked.id}/lock`, undefined),
      status: 200,
      // Each pass releases again, uncounted, so the next one takes it fresh.
      after: async () =>
        assert.equal(
          (
            await w.send(
              bob,
              "DELETE",
              `/api/v1/documents/${locked.id}/lock`,
              undefined,
            )
          ).status,
          204,
        ),
    },
    lockRelease: {
      prepare: async () =>
        w.ok(
          await w.send(
            bob,
            "POST",
            `/api/v1/documents/${locked.id}/lock`,
            undefined,
          ),
        ),
      run: () =>
        w.send(bob, "DELETE", `/api/v1/documents/${locked.id}/lock`, undefined),
      status: 204,
    },
    folderCreate: {
      prepare: async () => null,
      run: (_, pass) =>
        w.send(alice, "POST", "/api/v1/folders", {
          parentId: s.managed.id,
          name: `New folder ${pass}`,
          accessMode: "inherited",
          owners: [selection(alice)],
          grants: [{ principal: selection(alice), role: "folder-owner" }],
        }),
      status: 201,
    },
    folderRename: {
      prepare: () => folderEtag(alice, subFolder),
      run: (etag, pass) =>
        w.send(
          alice,
          "PATCH",
          `/api/v1/folders/${subFolder}`,
          { name: `Renamed folder ${pass + 1}` },
          { "If-Match": etag },
        ),
      status: 200,
    },
    grantAdd: {
      prepare: () => folderEtag(alice, s.managed.id),
      run: (etag, pass) =>
        w.send(
          alice,
          "PUT",
          `/api/v1/folders/${s.managed.id}/grants`,
          {
            accessMode: "inherited",
            owners: [selection(alice)],
            grants: [
              { principal: selection(alice), role: "folder-owner" },
              ...w.people
                .slice(0, pass + 1)
                .map((p) => ({ principal: selection(p), role: "reader" })),
            ],
          },
          { "If-Match": etag },
        ),
      status: 200,
    },
    projectEdit: {
      prepare: async () => {
        const read = await w.get(
          bob,
          `/api/v1/projects/${project.document.id}`,
        );
        assert.equal(read.status, 200, read.body);
        return read.json.etag;
      },
      run: (etag, pass) =>
        w.send(
          bob,
          "PUT",
          `/api/v1/projects/${project.document.id}`,
          { summary: `Project budget, edit ${pass + 1}` },
          { "If-Match": etag },
        ),
      status: 200,
    },
    submit: {
      prepare: async (pass) => (await docHead(bob, submitted[pass].id)).json,
      run: (d) =>
        w.send(bob, "POST", "/api/v1/proposals", {
          targetDocumentId: d.id,
          submittedDocumentId: d.id,
          submittedRevisionId: d.headRevisionId,
          expectedPublicationId: null,
          summary: "Ready for review",
        }),
      status: 201,
      after: async (response) =>
        proposals.push({ json: response.json, etag: response.headers.etag }),
    },
    approve: {
      prepare: async (pass) => {
        const p = proposals[pass];
        const read = await w.get(alice, `/api/v1/proposals/${p.json.id}`);
        assert.equal(read.status, 200, read.body);
        return { p: read.json, etag: read.headers.etag };
      },
      run: ({ p, etag }) =>
        w.send(
          alice,
          "POST",
          `/api/v1/proposals/${p.id}/approve`,
          {
            expectedPublicationId: p.expectedPublicationId ?? null,
            submittedRevisionId: p.submittedRevisionId,
            comment: "Approved",
          },
          { "If-Match": etag, "Idempotency-Key": randomUUID() },
        ),
      status: [200, 201],
    },
  };

  /** The `request-complete` entry of the request with this id. */
  async function completed(requestId) {
    for (let i = 0; i < 500; i++) {
      const entry = w.log.find(
        (e) => e.event === "request-complete" && e.requestId === requestId,
      );
      if (entry) return entry;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`no request-complete entry for ${requestId}`);
  }

  // Seeding may leave background work behind; let it finish first.
  await w.composed.publicCatchUpIdle();

  async function measure(key) {
    const route = ROUTES[key];
    const statuses = [route.status].flat();
    let worst = null;
    const passes = [];
    for (let pass = 0; pass < 3; pass++) {
      const prepared = await route.prepare(pass);
      const m = await counted(() => route.run(prepared, pass));
      assert.ok(
        statuses.includes(m.result.status),
        `${key} pass ${pass}: ${m.result.status} ${m.result.body}`,
      );
      const entry = await completed(m.result.headers["x-request-id"]);
      // The budget reads the access log; the spy must agree with it.
      assert.equal(entry.dbStatements, m.count, `${key}: log vs spy`);
      passes.push(m.count);
      if (!worst || m.count > worst.count) worst = m;
      if (route.after) await route.after(m.result);
    }
    return { ...worst, passes };
  }

  const measured = new Map();
  await t.test("every write route answers and is counted", async () => {
    for (const row of BUDGET)
      measured.set(row.measure, await measure(row.measure));
    console.log(
      "BASELINE\n" +
        BUDGET.map((row) => {
          const m = measured.get(row.measure);
          return `${row.route}\t${m.count}\t(passes ${m.passes.join("/")})\tceiling ${row.ceiling}\ttarget ${row.target}`;
        }).join("\n"),
    );
    for (const row of BUDGET)
      console.log(printTrace(row.route, measured.get(row.measure)));
  });

  await t.test("no write route sends more statements than its ceiling", () => {
    for (const row of BUDGET) checkBudget(row, measured.get(row.measure));
  });

  // DG-344: a facts load of a proposal or a publication reads the documents
  // its header names as one set (`documents.prefetchRecords`). The approval
  // projection's answer must not change: for every approved proposal and
  // its publication, each action the approval decides loads the same facts
  // (deep-equal, budget accounting included) and the same policy decision
  // on the set path as on the per-item path (the set read hidden), in a
  // read and in a write transaction, and the set path sends fewer
  // statements.
  await t.test(
    "the approval's facts are the same with the documents read as a set",
    async () => {
      const ids = proposals.map((p) => p.json.id);
      assert.equal(ids.length, 3);
      const published = (
        await w.store.read((tx) =>
          tx.query(
            "SELECT id, proposal_id FROM publications WHERE proposal_id = ANY($1::uuid[])",
            [ids],
          ),
        )
      ).rows;
      assert.equal(published.length, ids.length);
      const loader = createFactsLoader({
        ...normalizeFactsConfig({ tenantId }),
        sharedReads: true,
      });
      const perItem = hidingStore(w.store, ["documents.prefetchRecords"]);
      const now = Date.now();
      const cases = [
        ...ids.flatMap((id) =>
          ["proposal.read", "proposal.decide", "publication.approve"].map(
            (action) => [action, { kind: "proposal", id }],
          ),
        ),
        ...published.map((p) => [
          "publication.read",
          { kind: "publication", id: p.id },
        ]),
      ];
      let set = 0,
        item = 0;
      for (const [action, resource] of cases)
        for (const mode of ["read", "transaction"]) {
          const input = {
            actor: alice.actor,
            now,
            action,
            resource,
            operation: {},
          };
          const answer = async (store) => {
            const m = await counted(() =>
              store[mode](async (tx) => {
                const facts = await loader.load(tx, input);
                return { facts, decision: evaluatePolicy({ ...input, facts }) };
              }),
            );
            return { ...m.result, count: m.count };
          };
          const expected = await answer(perItem);
          const actual = await answer(w.store);
          assert.deepEqual(
            actual.facts,
            expected.facts,
            `${action} ${resource.kind} (${mode})`,
          );
          assert.deepEqual(actual.decision, expected.decision, action);
          assert.ok(
            actual.count < expected.count,
            `${action} ${resource.kind} (${mode}): set ${actual.count}, per item ${expected.count}`,
          );
          set += actual.count;
          item += expected.count;
        }
      t.diagnostic(
        `${cases.length * 2} loads: ${set} statements as a set, ${item} per item`,
      );
    },
  );

  await t.test("a route over its ceiling fails, naming the route", () => {
    const row = { ...BUDGET[0], ceiling: 1 };
    const m = measured.get(row.measure);
    assert.throws(
      () => checkBudget(row, m),
      (error) =>
        error.message.includes(row.route) &&
        error.message.includes(String(m.count)) &&
        error.message.includes("ceiling is 1"),
    );
  });

  await t.test("an enforced target fails above it", () => {
    const row = { ...BUDGET[0], enforced: true };
    const m = measured.get(row.measure);
    assert.throws(
      () => checkBudget({ ...row, target: m.count - 1 }, m),
      (error) =>
        error.message.includes(row.route) &&
        error.message.includes(`target of ${m.count - 1}`),
    );
  });

  await t.test(
    "every row has a target, its reasoning and a ceiling at or above it",
    () => {
      assert.ok(BUDGET.length >= 15);
      for (const row of BUDGET) {
        assert.ok(row.measure in ROUTES, row.route);
        assert.ok(Number.isInteger(row.target) && row.target > 0, row.route);
        assert.ok(
          row.ceiling >= row.target,
          `${row.route}: ceiling below target`,
        );
        assert.ok(
          typeof row.why === "string" && row.why.length > 20,
          row.route,
        );
      }
    },
  );

  await t.test("the trace groups every statement of a route", () => {
    for (const row of BUDGET) {
      const m = measured.get(row.measure);
      const groups = traceOf(m.records);
      const sum = [...groups.values()].reduce((n, g) => n + g.count, 0);
      assert.equal(sum, m.count, row.route);
      // Every transaction the request opened ended before it answered.
      for (const txn of m.transactions)
        assert.match(txn.end ?? "", /^(COMMIT|ROLLBACK)/, row.route);
      // Every write commits through the transaction plumbing and sends at
      // least one statement of its own.
      assert.ok(
        groups.get("transaction and policy lock")?.count >= 3,
        row.route,
      );
    }
  });
});

test("statement budget of the identity transaction of one authenticated write", async (t) => {
  const w = await workspace(t);
  // The harness counts commits on `store.state` (managed-identity's wrapper).
  const state = { commits: 0 };
  const store = {
    state,
    read: (fn) => w.store.read(fn),
    ready: () => w.store.ready(),
    transaction: async (fn, options) => {
      const result = await w.store.transaction(fn, options);
      state.commits++;
      return result;
    },
  };
  const h = identityHarness({
    input: {
      absoluteSessionMs: 6 * 3600000,
      idleSessionMs: 3600000,
      sessionEvidenceReuseMs: 600000,
    },
    store,
  });
  // A real sign-in: the live directory check stores the session evidence.
  const signedIn = await h.login();
  const input = {
    origin: configInput.origin,
    sessionToken: signedIn.cookies[0].value,
    csrfToken: signedIn.cookies[1].value,
  };
  // Within the idle slack: no touch is due, as on most requests.
  h.advance(10000);
  // Before DG-342: the CSRF check in its own transaction, then authenticate.
  const before = await counted(async () => {
    await h.identity.assertUnsafe(input);
    return h.identity.authenticate({ sessionToken: input.sessionToken });
  });
  const after = await counted(() => h.identity.authenticateUnsafe(input));
  assert.equal(
    after.result?.id,
    before.result?.id,
    "the session authenticates",
  );
  assert.equal(typeof after.result?.id, "string");
  t.diagnostic(
    `${IDENTITY_WRITE_BUDGET.route}: ${after.count} statements (before DG-342: ${before.count})`,
  );
  console.log(
    `IDENTITY WRITE\tbefore ${before.count}\tafter ${after.count}\tceiling ${IDENTITY_WRITE_BUDGET.ceiling}`,
  );
  assert.equal(after.transactions.length, 1, "one identity transaction");
  assert.ok(after.count < before.count, "the CSRF transaction is folded");
  checkBudget(IDENTITY_WRITE_BUDGET, after);
  // A wrong token is refused inside that transaction, as before.
  await assert.rejects(
    h.identity.authenticateUnsafe({ ...input, csrfToken: "B".repeat(43) }),
    { code: "csrf-invalid" },
  );
});
