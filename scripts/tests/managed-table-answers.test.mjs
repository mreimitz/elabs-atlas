// DG-615 (milestones 3 and 4): a person's own form answers (read, export,
// erase) and the administrator's counts and erase of one person's answers,
// all erases switched off unless ATLAS_TABLE_ERASURE=on. These are the pure
// parts: the not-own-answer statement and refusal, the refusals before any
// statement, the bodies, and the administrator gate on both admin answer
// routes. The database proof is
// scripts/integration/managed-table-answers.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { createServer, request } from "node:http";
import * as tableRows from "../../server/managed/table-rows.mjs";
import * as rowServices from "../../server/managed/table-row-services.mjs";
import {
  BODIES,
  answersQuery,
  tableRowsError,
} from "../../server/managed/routes/table-rows.mjs";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  adminAdapter,
  adminRoutes,
} from "../../server/managed/routes/admin.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { IDS, eraseWorld, namesNoTable } from "./helpers/table-erase-world.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const { ANSWER_LIMITS, createTableRowServices } = rowServices;
const STORE = "00000000-0000-4000-8000-0000000000a1";
const ROW = "00000000-0000-4000-8000-0000000000b1";
const PERSON = "00000000-0000-4000-8000-0000000000c2";
const TABLE = "00000000-0000-4000-8000-0000000000e1";
const guard = {
  actorId: "00000000-0000-4000-8000-0000000000c1",
  epoch: 1,
  credential: {
    kind: "session",
    id: "00000000-0000-4000-8000-0000000000d1",
    version: 1,
  },
};

/** A database answering every statement with `answer`; records the SQL. */
function dbAnswering(answer) {
  const sent = [];
  return {
    sent,
    db: {
      query: async (text, values) => {
        sent.push({ text, values });
        return { rows: [answer] };
      },
    },
  };
}
const counted = (foreign) => ({
  admitted: 1,
  chk: { id: STORE, foreign_rows: foreign },
  rows: 1,
  changes: 0,
  links: 0,
  threads: 0,
  pictures: 0,
  erased: foreign === 0 ? 1 : 0,
});

// Milestone 3: only the person's own answers. A named row that is not one of
// `answersOf`'s form answers (another person's answer, or a team-list row
// without via_form) refuses the whole call not-own-answer, decided in the
// same statement that would erase.
test("answersOf: the statement counts rows that are not that person's form answers, and erases only when none is", async () => {
  for (const run of [tableRows.countErasure, tableRows.eraseRows]) {
    const { db, sent } = dbAnswering(counted(0));
    await run(db, {
      storeId: STORE,
      guard,
      rows: [{ id: ROW }],
      answersOf: PERSON,
      enabled: true,
    });
    assert.equal(sent.length, 1, run.name);
    const [{ text, values }] = sent;
    // A team-list row (via_form null) and another person's answer
    // (created_by not the person) both count as foreign.
    assert.match(
      text,
      /NOT EXISTS \(SELECT 1 FROM table_rows r WHERE r\.store_id=[^)]*r\.via_form IS NOT NULL AND r\.created_by=\$\d+::uuid\)/,
      run.name,
    );
    const bound = /r\.created_by=\$(\d+)::uuid/.exec(text)[1];
    assert.equal(values[Number(bound) - 1], PERSON, run.name);
    if (run === tableRows.eraseRows)
      assert.match(text, /erase_table_rows\([^]*WHERE chk\.foreign_rows=0/);
  }
});

test("answersOf: one foreign or team-list row refuses not-own-answer and nothing is erased", async () => {
  for (const run of [tableRows.countErasure, tableRows.eraseRows]) {
    const { db, sent } = dbAnswering(counted(1));
    await assert.rejects(
      run(db, {
        storeId: STORE,
        guard,
        rows: [{ id: ROW }],
        answersOf: PERSON,
        enabled: true,
      }),
      (error) =>
        error instanceof tableRows.TableRowsError &&
        error.code === "not-own-answer",
      run.name,
    );
    // One statement only: the refusal is that statement's own outcome.
    assert.equal(sent.length, 1, run.name);
  }
  const refusal = tableRowsError(
    new tableRows.TableRowsError("not-own-answer"),
  );
  assert.equal(refusal.status, 403);
  assert.equal(refusal.code, "not-own-answer");
});

test("answersOf and ownOnly are exclusive; trashed only with answersOf; answersOf is a uuid", async () => {
  const { db, sent } = dbAnswering(counted(0));
  for (const options of [
    { answersOf: PERSON, ownOnly: true },
    { trashed: true },
    { answersOf: "not-a-person" },
  ])
    await assert.rejects(
      tableRows.countErasure(db, {
        storeId: STORE,
        guard,
        rows: [{ id: ROW }],
        ...options,
      }),
      (error) => error.code === "invalid-input",
      JSON.stringify(options),
    );
  assert.deepEqual(sent, []);
});

// DG-590: the count before an erase holds the deleted answers that are still
// kept, as one total; nothing says how many of it they are.
test("what an erase takes counts deleted answers that are still kept, as one total", async () => {
  const { db, sent } = dbAnswering({
    store_id: STORE,
    document_id: TABLE,
    title: "Wishes",
    answers: 2,
    deleted: 1,
  });
  const asked = { tenantId: guard.actorId, subjectId: PERSON };
  const held = await tableRows.answerStores(db, { ...asked, deleted: true });
  assert.equal(sent[0].values[3], true);
  assert.deepEqual([held[0].answers, held[0].deleted], [2, 1]);
  assert.equal(typeof rowServices.erasable, "function");
  assert.deepEqual(rowServices.erasable(held), { answers: 3, tables: 1 });
  assert.deepEqual(
    rowServices.erasable([
      { answers: 0, deleted: 2 },
      { answers: 0, deleted: 0 },
      { answers: 1, deleted: 0 },
    ]),
    { answers: 3, tables: 2 },
  );
  await assert.rejects(
    tableRows.answerStores(db, { ...asked, deleted: 1 }),
    (error) => error.code === "invalid-input",
  );
});

/** Row services over a store that refuses to run anything; counts asks. */
function servicesWith(extra = {}) {
  const asked = [];
  const context = {
    settings: { tenantId: "00000000-0000-4000-8000-0000000000f1" },
    store: {
      transaction: async () => {
        asked.push("transaction");
        throw new Error("no statement may run");
      },
      read: async () => {
        asked.push("read");
        throw new Error("no statement may run");
      },
    },
  };
  return { asked, services: createTableRowServices({ context, ...extra }) };
}

test("switched off, both answer erases answer erasure-off before any statement, dry runs included", async () => {
  for (const extra of [{}, { tableErasure: false }, { tableErasure: "on" }]) {
    const { asked, services } = servicesWith(extra);
    for (const dryRun of [undefined, true, false]) {
      for (const input of [
        { answers: [{ tableId: TABLE, rowId: ROW }] },
        { all: true },
      ])
        await assert.rejects(
          services.eraseMyAnswers({
            actor: { id: guard.actorId },
            ...input,
            dryRun,
          }),
          (error) => error.code === "erasure-off",
        );
      await assert.rejects(
        services.eraseUserAnswers({
          actor: { id: guard.actorId },
          subjectId: PERSON,
          dryRun,
        }),
        (error) => error.code === "erasure-off",
      );
    }
    assert.deepEqual(asked, []);
  }
});

test("switched on, a bad answers erase is refused before any statement", async () => {
  const { asked, services } = servicesWith({ tableErasure: true });
  const pairs = (n) =>
    Array.from({ length: n }, (_, i) => ({
      tableId: TABLE,
      rowId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    }));
  for (const bad of [
    {},
    { answers: [] },
    { answers: pairs(ANSWER_LIMITS.named + 1) },
    { answers: pairs(1), all: true },
    { all: false },
    { answers: [{ tableId: TABLE, rowId: "x" }] },
    { answers: [{ tableId: "x", rowId: ROW }] },
  ])
    await assert.rejects(
      services.eraseMyAnswers({ actor: {}, ...bad }),
      (error) => error.code === "invalid-input",
      JSON.stringify(bad).slice(0, 80),
    );
  await assert.rejects(
    services.eraseUserAnswers({ actor: {}, subjectId: "x" }),
    (error) => error.code === "invalid-input" || error.code === "not-found",
  );
  assert.deepEqual(asked, []);
});

test("the answers erase body: answers 1..500 each once, or all, and dryRun; the page query", () => {
  assert.deepEqual(BODIES.answersErase({ all: true, dryRun: true }), {
    all: true,
    dryRun: true,
  });
  for (const body of [
    {},
    { all: true, answers: [{ tableId: TABLE, rowId: ROW }] },
    { answers: [] },
    {
      answers: [
        { tableId: TABLE, rowId: ROW },
        { tableId: TABLE, rowId: ROW },
      ],
    },
    { answers: [{ tableId: TABLE, rowId: ROW, cells: {} }] },
    { all: true, extra: 1 },
  ])
    assert.throws(
      () => BODIES.answersErase(body),
      (error) =>
        (error.status === 400 && error.code === "invalid-request") ||
        error.code === "invalid-input",
      JSON.stringify(body),
    );
  // No limit leaves the page size to the service (`myAnswers`), which
  // applies its default of 100.
  assert.equal(answersQuery("/api/v1/me/answers").limit, undefined);
  assert.equal(ANSWER_LIMITS.pageDefault, 100);
  assert.equal(ANSWER_LIMITS.pageMax, 200);
  assert.equal(answersQuery("/api/v1/me/answers?limit=200").limit, 200);
  for (const bad of ["limit=0", "limit=201", "limit=x", "other=1"])
    assert.throws(() => answersQuery(`/api/v1/me/answers?${bad}`), bad);
  const many = tableRowsError(
    new tableRows.TableRowsError("too-many-answers", { max: 10000 }),
  );
  assert.equal(many.status, 422);
  assert.equal(many.code, "too-many-answers");
});

// Milestone 4: the administrator's answer routes answer anyone else 404,
// the same check every /api/v1/admin route makes, before any answer service.
const ORIGIN = "https://atlas.example.test";
const TENANT = "00000000-0000-4000-8000-000000000001";
const actors = {
  admin: { id: "00000000-0000-4000-8000-0000000000a1", tenantId: TENANT },
  employee: { id: "00000000-0000-4000-8000-0000000000a2", tenantId: TENANT },
};
const identity = {
  async authenticate({ sessionToken }) {
    const actor = actors[sessionToken];
    if (!actor) throw new StoreError("not-found");
    return actor;
  },
  authenticateUnsafe(input) {
    return unsafeThenAuthenticate(this, input);
  },
  async assertUnsafe({ origin, csrfToken }) {
    if (origin !== ORIGIN || csrfToken !== "csrf") throw new Error("csrf");
    return true;
  },
};

async function serveAdmin(t) {
  const calls = [];
  const record = (name, result) => async (input) => {
    calls.push(name);
    return typeof result === "function" ? result(input) : result;
  };
  const adminServices = {
    gate: record("gate", ({ actor }) => {
      if (actor.id !== actors.admin.id) throw new StoreError("not-found");
      return true;
    }),
  };
  for (const name of [
    "listUsers",
    "getUser",
    "suspend",
    "unsuspend",
    "signOut",
    "setAdministrator",
  ])
    adminServices[name] = record(name, null);
  const answerServices = {
    userAnswers: record("userAnswers", {
      erasure: "off",
      answers: 3,
      tables: 2,
    }),
    eraseUserAnswers: record("eraseUserAnswers", { erased: 3, remaining: 0 }),
  };
  const dependencies = {
    identity,
    admin: adminAdapter({
      adminServices,
      folderServices: {
        listOrphanedFolders: record("listOrphanedFolders", null),
        reassignOrphanOwner: record("reassignOrphanOwner", null),
      },
      pagination: createCursorPagination(
        createCursorCodec({ keys: [{ id: "t", key: Buffer.alloc(32, 3) }] }),
      ),
      tenantId: TENANT,
      answerServices,
    }),
  };
  const match = compileRoutes([adminRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const route = match(requestPath(req.url), req.method);
    if (!route) return fail(401, "authentication-required", "Auth.");
    try {
      await route.handler({ req, res, requestId, dependencies });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.address().port, calls };
}

function send(port, who, { method, path, body }) {
  const headers = { Cookie: `__Host-atlas_session=${who}` };
  if (method === "POST")
    Object.assign(headers, {
      Origin: ORIGIN,
      "X-CSRF-Token": "csrf",
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
    });
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            text: Buffer.concat(chunks).toString(),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("a non-administrator gets 404 on both admin answer routes, before any answer service; an administrator gets numbers", async (t) => {
  const { port, calls } = await serveAdmin(t);
  const routes = [
    { method: "GET", path: `/api/v1/admin/users/${PERSON}/answers` },
    {
      method: "POST",
      path: `/api/v1/admin/users/${PERSON}/answers/erase`,
      body: JSON.stringify({ dryRun: true }),
    },
  ];
  for (const route of routes) {
    const refused = await send(port, "employee", route);
    assert.equal(refused.status, 404, `${route.path}: ${refused.text}`);
    assert.equal(JSON.parse(refused.text).code, "not-found", route.path);
  }
  assert.deepEqual(calls, ["gate", "gate"], "only the gate ran");
  calls.length = 0;
  const counts = await send(port, "admin", routes[0]);
  assert.equal(counts.status, 200, counts.text);
  assert.deepEqual(JSON.parse(counts.text), {
    erasure: "off",
    answers: 3,
    tables: 2,
  });
  const erased = await send(port, "admin", routes[1]);
  assert.equal(erased.status, 200, erased.text);
  assert.deepEqual(calls, ["gate", "userAnswers", "gate", "eraseUserAnswers"]);
  // Anything but {dryRun?} is refused after the gate.
  const bad = await send(port, "admin", {
    ...routes[1],
    body: JSON.stringify({ dryRun: true, subjectId: PERSON }),
  });
  assert.equal(bad.status, 400, bad.text);
});

// DG-590: a deleted answer is hidden from its table's editors, so neither
// erase of a person's answers records where they were.
test("both erases of a person's answers record the person and the counts, never a table, a store or a row", async () => {
  const counted = {
    answers: 3,
    tables: 1,
    changes: 2,
    links: 0,
    threads: 0,
    pictures: 0,
  };
  const w = eraseWorld();
  const { bob, erin } = w.people;
  const requestId = "request-1";
  const done = { erased: 3, remaining: 0 };
  assert.deepEqual(
    await w.services.eraseMyAnswers({ actor: bob, all: true, requestId }),
    done,
  );
  assert.deepEqual(
    await w.services.eraseUserAnswers({
      actor: erin,
      subjectId: bob.id,
      requestId,
    }),
    done,
  );
  assert.deepEqual(
    await w.services.eraseMyAnswers({
      actor: bob,
      answers: [{ tableId: IDS.table, rowId: IDS.rows[0] }],
      requestId,
    }),
    { erased: 1, remaining: 0 },
  );
  assert.deepEqual(w.events, [
    {
      actorId: bob.id,
      action: "table.answers.erase",
      requestId,
      resourceId: bob.id,
      details: { ...done, counted },
    },
    {
      actorId: erin.id,
      action: "admin.answers.erase",
      requestId,
      resourceId: bob.id,
      details: { subjectId: bob.id, ...done, counted },
    },
    {
      actorId: bob.id,
      action: "table.answers.erase",
      requestId,
      resourceId: bob.id,
      details: { erased: 1, remaining: 0, counted: { ...counted, answers: 1 } },
    },
  ]);
  for (const event of w.events) namesNoTable(event);
});

test("My answers says how many days a deleted answer's changes are kept, as set, also while erasing is off", async () => {
  for (const [config, days] of [
    [{}, 90],
    [{ tableChangesDays: 120 }, 120],
    [{ tableChangesDays: 3650, tableErasure: true }, 3650],
  ]) {
    const w = eraseWorld({ config });
    const page = await w.services.myAnswers({ actor: w.people.bob });
    assert.equal(page.deletedKeptDays, days);
    assert.equal(page.erasure, config.tableErasure ? "on" : "off");
    // Only the setting: whether any deleted answer is held is not said.
    assert.deepEqual(Object.keys(page).sort(), [
      "deletedKeptDays",
      "erasure",
      "nextCursor",
      "tables",
    ]);
  }
});
