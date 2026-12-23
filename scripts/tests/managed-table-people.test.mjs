// DG-585: the people search of a table's person cells, over the real route
// (routes/table-rows.mjs), the real row service (table-row-services.mjs
// `people`) and the real policy, with a stub transaction: the rights
// (`table.rows.write`: a reader 403, no access 404, `rows.own` counts), the
// query's bounds, the tenant the search is asked for, the cap of 20, the
// exact answer keys, the search limiter, and the same answers through the
// MCP `people` facade's `table` verb. Nothing here reaches a database: the
// stored predicate (active, eligible, tenant, sign-in address) is the DB
// suite scripts/integration/managed-table-rows-api.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  tableRowRoutes,
  tableRowsAdapter,
} from "../../server/managed/routes/table-rows.mjs";
import {
  createTableRowServices,
  TABLE_PEOPLE_LIMITS,
} from "../../server/managed/table-row-services.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { peopleFacade } from "../../server/managed/mcp/people-tools.mjs";
import { toolError } from "../../server/managed/mcp/errors.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const TABLE = "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const STORE = "6b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
const PEOPLE = "/api/v1/tables/" + TABLE + "/people";
// The row service keeps each head revision's parsed definition: every world
// gets a revision of its own.
let revisions = 0;
const nextRevision = () =>
  `00000000-0000-4000-8000-${String(++revisions).padStart(12, "0")}`;

const person = (n, displayName, email, tenantId = "T") => ({
  id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`,
  displayName,
  email,
  tenantId,
  // Stored facts a search must never pass on.
  objectId: `entra-${n}`,
  suspendedAt: null,
});
const DIRECTORY = [
  person(1, "Ana Lima", "ana.lima@example.test"),
  person(2, "Bruno Costa", null),
  person(3, "Joana Ruiz", undefined),
  person(4, "Ana Other", "ana@other.example.test", "U"),
  person(5, "Marta Silva", "sana.marta@example.test"),
];

/**
 * One table in the team folder (dana folder owner, bob contributor, alice
 * reader; restricted-owner holds no grant there) with `rows` as its row
 * rights, and its service as the route and the facade reach it.
 */
function world({
  rows = "{ change: contributors, own: false }",
  directory = DIRECTORY,
  limiter,
} = {}) {
  const f = fixture();
  const revision = nextRevision();
  f.facts.documents[TABLE] = {
    ...f.facts.documents.shared,
    id: TABLE,
    kind: "table",
    headRevisionId: revision,
    publicationId: null,
  };
  f.facts.revisions[revision] = {
    ...f.facts.revisions.k1,
    id: revision,
    documentId: TABLE,
  };
  const text = [
    "table: 1",
    "title: Suppliers",
    "one: supplier",
    "columns:",
    "  - { key: name, label: Name, type: text }",
    "  - { key: lead, label: Lead, type: person }",
    `rows: ${rows}`,
    "views:",
    "  - { id: all, name: All suppliers, kind: grid }",
    "",
  ].join("\n");
  const searches = [];
  const reads = [];
  const taken = [];
  const tx = {
    async query(sql, params) {
      reads.push(sql);
      // DG-588: whose row rights count follows from the store the table shows.
      if (/SELECT id FROM table_stores WHERE document_id/.test(sql)) {
        assert.deepEqual(params, [TABLE, "T"]);
        return { rows: [{ id: STORE }] };
      }
      assert.match(sql, /SELECT source_bytes FROM revisions/);
      return params[0] === revision && params[1] === TABLE
        ? { rows: [{ source_bytes: Buffer.from(text) }] }
        : { rows: [] };
    },
    comments: {
      // The repository's contract: the tenant's people whose name or stored
      // address holds q. It ignores `limit` on purpose, so the service's own
      // cap is what the tests see.
      async searchPeople(input) {
        searches.push(input);
        const q = input.q.toLowerCase();
        return directory
          .filter(
            (p) =>
              p.tenantId === input.tenantId &&
              (p.displayName.toLowerCase().includes(q) ||
                (typeof p.email === "string" &&
                  p.email.toLowerCase().includes(q))),
          )
          .sort(
            (a, b) =>
              a.displayName.localeCompare(b.displayName) ||
              a.id.localeCompare(b.id),
          );
      },
    },
  };
  const context = {
    settings: { tenantId: "T" },
    clock: () => NOW,
    store: {
      read: async (fn) => fn(tx),
      transaction: async () => assert.fail("a people search never writes"),
    },
    load: async () => f.facts,
    authenticate: async (_tx, actor) => ({ actor, now: NOW }),
    decide: (facts, actor, now, action, resource, operation) =>
      requireDecision(
        evaluatePolicy({ facts, actor, now, action, resource, operation }),
      ),
  };
  const tableRows = createTableRowServices({
    context,
    principalSearchLimiter: {
      take(key) {
        taken.push(key);
        return limiter ? limiter(key) : true;
      },
    },
  });
  const actor = (who, credential = "session") => ({
    ...f.actors[who],
    credential,
    sessionId: `${credential}-${who}`,
  });
  return { tableRows, actor, searches, reads, taken };
}

async function serve(t, w) {
  const match = compileRoutes([tableRowRoutes]);
  const dependencies = {
    tableRows: tableRowsAdapter({ tableRows: w.tableRows }),
    identity: {
      async authenticate({ sessionToken }) {
        if (
          !["alice", "bob", "dana", "restricted-owner"].includes(sessionToken)
        )
          throw new IdentityError("authentication-required");
        return w.actor(sessionToken);
      },
      async authenticateUnsafe() {
        throw new IdentityError("csrf-invalid");
      },
    },
  };
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    if (path === null) return fail(400, "invalid-request", "Invalid target.");
    const route = match(path, req.method);
    if (!route) return fail(404, "not-found", "No route.");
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
  const { port } = server.address();
  return (who, query, target) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          path:
            target ??
            (query === null
              ? PEOPLE
              : `${PEOPLE}?q=${encodeURIComponent(query)}`),
          method: "GET",
          headers: { cookie: `__Host-atlas_session=${who}` },
          agent: false,
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString();
            resolve({
              status: res.statusCode,
              headers: res.headers,
              json: text ? JSON.parse(text) : undefined,
            });
          });
        },
      );
      req.on("error", reject);
      req.end();
    });
}

const refused = (response, status, code) => {
  assert.equal(response.status, status, JSON.stringify(response.json));
  assert.equal(response.json.code, code);
  assert.equal(response.json.people, undefined, "a refusal names no one");
};
const exactPeople = (body) => {
  assert.deepEqual(Object.keys(body), ["people"]);
  for (const p of body.people)
    assert.deepEqual(Object.keys(p), ["id", "displayName", "email"]);
  return body.people;
};

// The MCP side: the facade's table verb over the same service, its answer
// and its refusal as an MCP client reads them.
const tool = (w) =>
  peopleFacade({
    comments: {},
    writes: {},
    reads: {},
    tableRows: w.tableRows,
    maxBodyBytes: 1 << 20,
  });
async function viaMcp(w, who, q, tableId = TABLE) {
  const facade = tool(w);
  try {
    return {
      ok: await facade.run({
        actor: w.actor(who, "api-key"),
        args: { verb: "table", tableId, q },
        requestId: "req-1",
        state: {},
      }),
    };
  } catch (error) {
    // The client reads the refusal from the result's JSON text.
    const result = toolError(error, {
      mapError: facade.mapErrorFor({ verb: "table" }),
      requestId: "req-1",
    });
    assert.equal(result.isError, true);
    return { error: JSON.parse(result.content[0].text) };
  }
}

test("a row writer gets the matching people of the tenant, exactly id, displayName and email", async (t) => {
  const w = world();
  const get = await serve(t, w);
  for (const who of ["bob", "dana"]) {
    const response = await get(who, "  ana ");
    assert.equal(response.status, 200, JSON.stringify(response.json));
    assert.equal(response.headers["cache-control"], "no-store");
    // Name or stored address holds q; the other tenant's Ana never
    // appears; a sign-in that keeps no address answers email null.
    assert.deepEqual(exactPeople(response.json), [
      {
        id: DIRECTORY[0].id,
        displayName: "Ana Lima",
        email: "ana.lima@example.test",
      },
      { id: DIRECTORY[2].id, displayName: "Joana Ruiz", email: null },
      {
        id: DIRECTORY[4].id,
        displayName: "Marta Silva",
        email: "sana.marta@example.test",
      },
    ]);
  }
  // The service asks for the caller's tenant, the trimmed query and 20.
  assert.deepEqual(w.searches[0], {
    tenantId: "T",
    q: "ana",
    limit: TABLE_PEOPLE_LIMITS.results,
  });
  const stored = exactPeople((await get("bob", "costa")).json);
  assert.deepEqual(stored, [
    { id: DIRECTORY[1].id, displayName: "Bruno Costa", email: null },
  ]);
  const mcp = await viaMcp(w, "bob", "ana");
  assert.deepEqual(Object.keys(mcp.ok), ["verb", "people"]);
  assert.equal(mcp.ok.verb, "table");
  assert.deepEqual(
    mcp.ok.people.map((p) => [Object.keys(p), p.displayName]),
    [
      [["id", "displayName", "email"], "Ana Lima"],
      [["id", "displayName", "email"], "Joana Ruiz"],
      [["id", "displayName", "email"], "Marta Silva"],
    ],
  );
  // The limiter counts each search on the caller's own credential.
  assert.deepEqual(w.taken, [
    "session-bob",
    "session-dana",
    "session-bob",
    "api-key-bob",
  ]);
});

test("a reader without row rights is 403, a caller who cannot see the table 404, before any search", async (t) => {
  // rows.change owners: bob reads the table's head but may not change rows.
  const w = world({ rows: "{ change: owners, own: false }" });
  const get = await serve(t, w);
  refused(await get("bob", "ana"), 403, "forbidden");
  assert.equal((await viaMcp(w, "bob", "ana")).error.code, "forbidden");
  // alice reads only the publication; restricted-owner has no grant here.
  for (const who of ["alice", "restricted-owner"]) {
    refused(await get(who, "ana"), 404, "not-found");
    assert.equal((await viaMcp(w, who, "ana")).error.code, "not-found");
  }
  // An unknown table is the same 404.
  assert.equal(
    (await viaMcp(w, "dana", "ana", "6b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e"))
      .error.code,
    "not-found",
  );
  assert.deepEqual(w.searches, [], "no refused caller reached the search");
  assert.deepEqual(w.taken, [], "no refused caller spent a search");
  // The folder owner may.
  assert.equal((await get("dana", "ana")).status, 200);
});

test("rows.own callers count as writers", async (t) => {
  const w = world({ rows: "{ change: contributors, own: true }" });
  const get = await serve(t, w);
  assert.equal((await get("bob", "ana")).status, 200);
  assert.ok((await viaMcp(w, "bob", "ana")).ok);
  refused(await get("alice", "ana"), 404, "not-found");
});

test("q is 2 to 100 characters after trimming, without control characters", async (t) => {
  const w = world();
  const get = await serve(t, w);
  for (const q of [
    "a",
    "  b  ",
    "",
    "an\u0007a",
    "x".repeat(101),
    "y".repeat(257),
  ]) {
    refused(await get("dana", q), 400, "invalid-request");
    assert.equal((await viaMcp(w, "dana", q)).error.code, "invalid-request");
  }
  refused(await get("dana", null), 400, "invalid-request");
  // Refused before the table or the directory is read.
  assert.deepEqual([w.reads, w.searches, w.taken], [[], [], []]);
  // Both ends of the bounds pass, counted in code points.
  assert.equal((await get("dana", "an")).status, 200);
  assert.equal((await get("dana", "\u{1F600}".repeat(100))).status, 200);
});

test("at most 20 people answer, in the repository's order", async (t) => {
  const many = Array.from({ length: 25 }, (_, i) =>
    person(10 + i, `Ana ${String(i).padStart(2, "0")}`, null),
  );
  const w = world({ directory: many });
  const get = await serve(t, w);
  const people = exactPeople((await get("bob", "ana")).json);
  assert.equal(people.length, TABLE_PEOPLE_LIMITS.results);
  assert.deepEqual(
    people.map((p) => p.displayName),
    many.slice(0, 20).map((p) => p.displayName),
  );
  assert.equal((await viaMcp(w, "bob", "ana")).ok.people.length, 20);
});

test("a spent search limit is 429 capacity-exceeded, limit-reached over MCP", async (t) => {
  const w = world({ limiter: () => false });
  const get = await serve(t, w);
  refused(await get("bob", "ana"), 429, "capacity-exceeded");
  assert.equal((await viaMcp(w, "bob", "ana")).error.code, "limit-reached");
  assert.deepEqual(w.searches, [], "a limited caller searches nothing");
});

test("the table verb fails closed without the row services", async () => {
  const facade = peopleFacade({
    comments: {},
    writes: {},
    reads: {},
    maxBodyBytes: 1,
  });
  await assert.rejects(
    facade.run({
      actor: { id: "bob", credential: "api-key", sessionId: "k" },
      args: { verb: "table", tableId: TABLE, q: "ana" },
      requestId: "r",
      state: {},
    }),
    { name: "StoreError", code: "store-unavailable" },
  );
});

test("the people route's own query leaves the page read's: GET rows still reaches the list with its parsed query", async (t) => {
  const w = world();
  const listed = [];
  const call = await serve(t, {
    ...w,
    tableRows: {
      ...w.tableRows,
      async list(input) {
        listed.push(input);
        return { rows: [] };
      },
    },
  });
  const response = await call(
    "bob",
    null,
    `/api/v1/tables/${TABLE}/rows?limit=5&view=all`,
  );
  assert.equal(response.status, 200, JSON.stringify(response.json));
  assert.deepEqual(response.json, { rows: [] });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].documentId, TABLE);
  assert.equal(listed[0].limit, 5);
  assert.equal(listed[0].view, "all");
  // A people-only key is not a page key.
  const odd = await call("bob", null, `/api/v1/tables/${TABLE}/rows?q=an`);
  refused(odd, 400, "invalid-request");
  assert.equal(listed.length, 1);
});
