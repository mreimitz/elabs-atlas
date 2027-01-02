/**
 * DG-584: the rows API of a table over HTTP (RS-45 contract, section 6.2), on its own
 * database. Every rights rule reads the raw server answer, status and body: a Reader
 * through a single-asset grant gets 403 on write, someone without access 404 on read, a
 * session revoked between the decision and the write is refused by the guarded statement,
 * a personal API key acts as its person, a person of another tenant is refused, a
 * contributor writes only when `rows.change` allows it, `rows.own` limits a write to the
 * rows its person added, and `chosen` admits exactly the people named.
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { defineTable } from "../../server/managed/table-define.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { createRoleMapCache } from "../../server/managed/role-map-cache.mjs";
import { MCP_PATH } from "../../server/managed/routes/mcp.mjs";
import { createAdminServices } from "../../server/managed/admin-services.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  REVOCATION_LIMITS,
  SESSION_EVIDENCE_REUSE,
} from "../../server/managed/identity-config.mjs";
import {
  requestCost,
  withRequestCost,
} from "../../server/managed/request-cost.mjs";

const tableText = (rows) => `table: 1
title: Orders
one: order
columns:
  - { key: no, label: Order, type: text }
  - { key: days, label: Days, type: number }
rows: ${JSON.stringify(rows)}
views:
  - { id: all, name: All orders, kind: grid }
  - id: late
    name: Late, newest first
    kind: grid
    filters: [{ key: days, op: above, value: "4" }]
    sort: { key: no, desc: true }
    hidden: [days]
`;

/** DG-584: a date column and a formula column, which the rows API never shows. */
const datedText = (rows) => `table: 1
title: Stock
one: item
columns:
  - { key: no, label: Item, type: text }
  - { key: days, label: Days, type: number }
  - { key: due, label: Due, type: date }
  - { key: calc, label: Calc, type: formula, formula: "{days} * 2" }
rows: ${JSON.stringify(rows)}
views:
  - { id: all, name: All items, kind: grid }
  - id: late
    name: Late
    kind: grid
    filters: [{ key: days, op: above, value: "4" }]
`;

const MAX_ROWS = 40;
/**
 * DG-584: what one repeated single-row edit may send, the HTTP session check
 * aside: BEGIN and the policy lock, the session recheck, the document.read
 * facts, the guarded statement and COMMIT (17 when every edit read the head
 * revision's closure and the store again; 10 while a write transaction walked
 * the folder tree itself instead of taking its epoch's cached tree).
 */
const REPEATED_EDIT_STATEMENTS = 9;
/**
 * DG-584: what one repeated single-row edit by a contributor (not the
 * table's owner) may send over HTTP, the session check included, once the
 * real identity has checked that session: the check runs once, in the
 * edit's own transaction (BEGIN, the policy lock, the session row by its
 * token, the session again with the person's rows in one statement, the
 * document.read facts, the guarded statement, COMMIT). 16 when the HTTP
 * layer checked the session in a transaction of its own (BEGIN, lock,
 * session, person, COMMIT) before the edit's transaction read it again;
 * 12 while a write transaction walked the folder tree itself.
 */
const HTTP_EDIT_STATEMENTS = 11;
/** DG-593: what one added row sends, with or without a Person column: 10 measured. */
const ADDED_ROW_STATEMENTS = 10;
const apiKeyPepper = Buffer.alloc(32, 7).toString("base64url");

test("DG-584 rows API: rights, writes, cursors and sums over HTTP", async (t) => {
  let hook = null;
  /** findRows's scan seam: runs before each table, under the scan's timeout. */
  let findHook = null;
  /** The policy decision seam of the row services: runs before each decide. */
  let decideHook = null;
  /** DG-584: the service the server composed, for findRows (MCP only, no route). */
  let rowServices = null;
  /** DG-585: a lower `rowsPerRestore` for one case (null: the operator's setting). */
  let rowsPerRestore = null;
  // The row limit is the operator's setting, read as the server reads it.
  const { tableLimits } = loadManagedConfig({
    ATLAS_TABLE_ROWS_PER_TABLE: String(MAX_ROWS),
  }).services;
  assert.equal(tableLimits.rowsPerTable, MAX_ROWS);
  /** DG-584: the server's `request-complete` entries, by request id. */
  const completed = new Map();
  const w = await templateWorld(t, {
    logger: (entry) => {
      if (entry?.event === "request-complete")
        completed.set(entry.requestId, entry);
    },
    services: {
      apiKeyPepper,
      mcpEnabled: true,
      tableLimits,
      // The decided evidence reuse (the harness turns it off): a session the
      // real identity checked is reused without asking the directory again.
      // Only people made with `realSession` reach the real session check.
      identity: {
        ...configInput,
        sessionEvidenceReuseMs: SESSION_EVIDENCE_REUSE.reuseMs,
      },
    },
    seams: {
      createTableRowServices: (config) => {
        // The composed context, its decisions first passed to `decideHook`.
        const base = config.context ?? createServiceContext(config);
        const context = new Proxy(base, {
          get(target, key, receiver) {
            if (key !== "decide") return Reflect.get(target, key, receiver);
            return (...args) => {
              decideHook?.(...args);
              return target.decide(...args);
            };
          },
        });
        // The operator's limits are frozen: the row services get a copy whose
        // `rowsPerRestore` one case may lower (`rowsPerRestore` above).
        const limits = config.tableLimits;
        const tableLimits = limits
          ? Object.defineProperty({ ...limits }, "rowsPerRestore", {
              enumerable: true,
              get: () => rowsPerRestore ?? limits.rowsPerRestore,
            })
          : limits;
        return (rowServices = createTableRowServices({
          ...config,
          tableLimits,
          context,
          beforeWrite: (tx, info) => hook?.(tx, info),
          beforeFind: (tx, info) => findHook?.(tx, info),
        }));
      },
    },
  });
  const { owner, author, stranger } = w;
  const reader = await w.employee("Reader");
  const chooser = await w.employee("Chooser");

  const table = async (title, rows, text = tableText(rows)) => {
    const made = await w.store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: w.brand.id,
        ownerId: owner.actor.id,
        title,
        kind: "table",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: owner.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: owner.actor.id,
          action: "table-rows-api.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    const id = made.document?.id ?? made.id;
    assert.match(id, /^[0-9a-f-]{36}$/);
    return id;
  };
  /** A Reader of `documentId` through its own grant (DG-301), with no folder grant. */
  const assetReader = (documentId, who) =>
    w.store.transaction(
      async (tx) => {
        await tx.query(
          "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'reader')",
          [randomUUID(), documentId, tenantId, who.actor.objectId],
        );
        await tx.query(
          "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
          [documentId, tenantId],
        );
      },
      { policyMutation: true },
    );

  const path = (id, rest = "") => `/api/v1/tables/${id}/rows${rest}`;
  // Content-Length frames every body: Node's client sends a DELETE body
  // without chunked framing, so the server would read it as the next request.
  const send = (who, method, target, body, extra = {}) => {
    const payload = JSON.stringify(body);
    return call(w.port, target, {
      method,
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(payload)),
        ...extra,
      }),
      body: payload,
    });
  };
  const add = (who, id, rows, extra = {}, more = {}) =>
    send(
      who,
      "POST",
      path(id),
      { rows: rows.map((cells) => ({ cells })), ...more },
      extra,
    );
  const list = (who, id, query = "") => w.get(who, path(id, query));
  const refused = (res, status, code) => {
    assert.equal(res.status, status, res.body);
    assert.equal(res.json.code, code, res.body);
    assert.equal(res.headers["cache-control"], "no-store");
  };
  const created = (res) => {
    assert.equal(res.status, 201, res.body);
    return res.json.rows.map((row) => row.id);
  };

  const plain = await table("Plain", { change: "contributors" });
  const ownersOnly = await table("Owners only", { change: "owners" });
  const ownRows = await table("Own rows", {
    change: "contributors",
    own: true,
  });
  const chosen = await table("Chosen", {
    change: "chosen",
    people: [chooser.actor.id],
  });
  await assetReader(plain, reader);
  await assetReader(chosen, reader);
  await assetReader(chosen, chooser);

  await t.test(
    "a contributor adds rows; a Reader by asset grant reads them and gets 403 on write",
    async () => {
      created(await add(author, plain, [{ no: "A-1", days: 3 }]));
      const page = await list(reader, plain);
      assert.equal(page.status, 200, page.body);
      assert.deepEqual(
        page.json.rows.map((row) => row.cells.no),
        ["A-1"],
      );
      assert.deepEqual(page.json.hiddenColumns, []);
      refused(await add(reader, plain, [{ no: "R-1" }]), 403, "forbidden");
    },
  );

  await t.test(
    "someone without access gets 404 on read and on write",
    async () => {
      refused(await list(stranger, plain), 404, "not-found");
      refused(await add(stranger, plain, [{ no: "S-1" }]), 404, "not-found");
    },
  );

  // DG-585: the people a person cell can name, over HTTP and the MCP people
  // tool's table verb, against the stored people: only active, eligible
  // people of this tenant, name or stored sign-in address, at most 20.
  await t.test(
    "table people: writers find the tenant's active people, readers 403, strangers 404",
    async () => {
      const people = (who, id, q) =>
        w.get(who, `/api/v1/tables/${id}/people?q=${encodeURIComponent(q)}`);
      const exact = (res) => {
        assert.equal(res.status, 200, res.body);
        assert.deepEqual(Object.keys(res.json), ["people"]);
        for (const p of res.json.people)
          assert.deepEqual(Object.keys(p), ["id", "displayName", "email"]);
        return res.json.people;
      };
      const signedIn = await w.employee("Zephyr Signed");
      const plainPerson = await w.employee("Zephyr Plain");
      // Signed in through the real identity, so the suspension below is
      // proved against the session check itself, not the harness's token map.
      const suspended = await w.employee("Zephyr Suspended", [], {
        realSession: true,
      });
      const ineligible = await w.employee("Zephyr Ineligible");
      const elsewhere = await w.employee("Zephyr Elsewhere");
      await w.db.query(
        `INSERT INTO auth."user" (id,name,email,"emailVerified") VALUES ($1,'Zephyr Signed','zephyr.signed@example.test',true)`,
        [signedIn.actor.objectId],
      );
      // Found by the stored address alone, not by name.
      const byAddress = await w.employee("Quill Address");
      await w.db.query(
        `INSERT INTO auth."user" (id,name,email,"emailVerified") VALUES ($1,'Quill Address','zephyr.quill@example.test',true)`,
        [byAddress.actor.objectId],
      );
      // Before the suspension the session is accepted: no access to the
      // table, so 404, not a refused session.
      refused(await people(suspended, plain, "zephyr"), 404, "not-found");
      // Suspended through the administration service, as an administrator
      // does it (version, audit and session revocation in one transaction).
      const administrator = await w.employee("People Admin", [w.adminGroup]);
      const administration = createAdminServices({
        store: w.store,
        tenantId,
        clock: Date.now,
        administratorEvidence: w.administratorEvidence,
      });
      const suspension = await administration.suspend({
        actor: administrator.actor,
        subjectId: suspended.actor.id,
        input: { reason: "Table people test" },
        ifMatch: (
          await administration.getUser({
            actor: administrator.actor,
            subjectId: suspended.actor.id,
          })
        ).etag,
        requestId: randomUUID(),
      });
      assert.equal(suspension.value.status, "suspended");
      // The suspended person's own session is refused by the people route:
      // the suspension revoked it, so the server answers 401 before any
      // table decision, and the answer carries no people.
      const ownSession = await people(suspended, plain, "zephyr");
      refused(ownSession, 401, "authentication-required");
      assert.equal(ownSession.json.people, undefined);
      await w.db.query(
        "UPDATE subjects SET eligibility_revoked_at=clock_timestamp() WHERE id=$1",
        [ineligible.actor.id],
      );
      await w.db.query("UPDATE subjects SET tenant_id=$1 WHERE id=$2", [
        randomUUID(),
        elsewhere.actor.id,
      ]);
      const found = exact(await people(author, plain, " zephyr "));
      assert.deepEqual(
        found.map((p) => [p.displayName, p.email]),
        [
          ["Quill Address", "zephyr.quill@example.test"],
          ["Zephyr Plain", null],
          ["Zephyr Signed", "zephyr.signed@example.test"],
        ],
      );
      assert.equal(
        found.find((p) => p.displayName === "Zephyr Signed").id,
        signedIn.actor.id,
      );
      assert.equal(
        found.find((p) => p.displayName === "Zephyr Plain").id,
        plainPerson.actor.id,
      );
      // The folder owner may too; a Reader by asset grant may not change
      // rows; someone without access learns nothing of the table.
      assert.equal(exact(await people(owner, plain, "zephyr")).length, 3);
      refused(await people(reader, plain, "zephyr"), 403, "forbidden");
      refused(await people(stranger, plain, "zephyr"), 404, "not-found");
      refused(await people(author, plain, "z"), 400, "invalid-request");
      // At most 20, by display name then id.
      const many = [];
      for (let i = 0; i < 25; i++) {
        const id = randomUUID();
        many.push(id);
        await w.db.query(
          "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,$4)",
          [id, tenantId, randomUUID(), `Many ${String(i).padStart(2, "0")}`],
        );
      }
      const capped = exact(await people(author, plain, "many "));
      assert.equal(capped.length, 20);
      assert.deepEqual(
        capped.map((p) => p.displayName),
        Array.from(
          { length: 20 },
          (_, i) => `Many ${String(i).padStart(2, "0")}`,
        ),
      );
      // "%" and "_" in q are plain characters, never patterns.
      for (const name of [
        "Rate 5% off",
        "Rate 50 off",
        "Snake_case",
        "Snakeycase",
      ])
        await w.db.query(
          "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,$4)",
          [randomUUID(), tenantId, randomUUID(), name],
        );
      assert.deepEqual(
        exact(await people(author, plain, "5%")).map((p) => p.displayName),
        ["Rate 5% off"],
      );
      assert.deepEqual(
        exact(await people(author, plain, "e_c")).map((p) => p.displayName),
        ["Snake_case"],
      );
      // A stored address outside the contract's 3 to 254 characters answers
      // as unknown.
      const longAddress = await w.employee("Overlong Address");
      await w.db.query(
        `INSERT INTO auth."user" (id,name,email,"emailVerified") VALUES ($1,'Overlong Address',$2,true)`,
        [longAddress.actor.objectId, `${"a".repeat(243)}@example.test`],
      );
      assert.deepEqual(
        exact(await people(author, plain, "overlong address")).map((p) => [
          p.displayName,
          p.email,
        ]),
        [["Overlong Address", null]],
      );

      // The same answers through MCP, on each person's own API key.
      let rpcId = 1;
      const viaMcp = async (who, args) => {
        const made = await w.post(who, "/api/v1/me/api-keys", {
          name: "table people",
          validity: "7d",
        });
        assert.equal(made.status, 201, made.body);
        const text = JSON.stringify({
          jsonrpc: "2.0",
          id: rpcId++,
          method: "tools/call",
          params: { name: "people", arguments: { verb: "table", ...args } },
        });
        const response = await call(w.port, MCP_PATH, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${made.json.secret}`,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            "Content-Length": String(Buffer.byteLength(text)),
            "Atlas-Tool-Groups": "documents",
          },
          body: text,
        });
        assert.equal(response.status, 200, response.body);
        const result = response.json.result;
        assert.ok(result, response.body);
        return {
          ok: result.isError !== true,
          value: JSON.parse(result.content[0].text),
        };
      };
      const mcp = await viaMcp(author, { tableId: plain, q: "zephyr" });
      assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
      assert.deepEqual(mcp.value.people, found);
      for (const [who, code] of [
        [reader, "forbidden"],
        [stranger, "not-found"],
      ]) {
        const answer = await viaMcp(who, { tableId: plain, q: "zephyr" });
        assert.equal(answer.ok, false, JSON.stringify(answer.value));
        assert.equal(answer.value.code, code, JSON.stringify(answer.value));
        assert.equal(answer.value.people, undefined);
      }
    },
  );

  // DG-585 (lead call 2026-12-20): a rows answer names the people in its
  // person cells, against the stored subjects: by id and tenant, suspended
  // people kept, an unknown or foreign id absent, never an address.
  await t.test(
    "names in person cells: a reader's page and a grouped query name the cells' people, by id",
    async () => {
      const named = await w.employee("Nadia Named");
      const away = await w.employee("Sid Suspended");
      const foreign = await w.employee("Elsa Elsewhere");
      const asText = await w.employee("Tomas Textonly");
      const unknown = randomUUID();
      await w.db.query(
        `INSERT INTO auth."user" (id,name,email,"emailVerified") VALUES ($1,'Nadia Named','nadia.named@example.test',true)`,
        [named.actor.objectId],
      );
      // Suspended through the administration service: a bare UPDATE fails
      // the deferred check (version, grant history and audit in one
      // transaction).
      const administrator = await w.employee("Names Admin", [w.adminGroup]);
      const administration = createAdminServices({
        store: w.store,
        tenantId,
        clock: Date.now,
        administratorEvidence: w.administratorEvidence,
      });
      const suspension = await administration.suspend({
        actor: administrator.actor,
        subjectId: away.actor.id,
        input: { reason: "Person names test" },
        ifMatch: (
          await administration.getUser({
            actor: administrator.actor,
            subjectId: away.actor.id,
          })
        ).etag,
        requestId: randomUUID(),
      });
      assert.equal(suspension.value.status, "suspended");
      await w.db.query("UPDATE subjects SET tenant_id=$1 WHERE id=$2", [
        randomUUID(),
        foreign.actor.id,
      ]);
      // The repository alone: one statement by id, the tenant's people
      // only, suspended kept, nothing but id and name.
      const looked = await w.store.read((tx) =>
        tx.comments.peopleNames({
          tenantId,
          ids: [named.actor.id, away.actor.id, foreign.actor.id, unknown],
        }),
      );
      assert.deepEqual(
        looked
          .map((p) => [Object.keys(p), p.id, p.displayName])
          .sort((a, b) => a[2].localeCompare(b[2])),
        [
          [["id", "displayName"], named.actor.id, "Nadia Named"],
          [["id", "displayName"], away.actor.id, "Sid Suspended"],
        ],
      );
      assert.deepEqual(
        await w.store.read((tx) =>
          tx.comments.peopleNames({ tenantId, ids: [] }),
        ),
        [],
      );

      const leads = await table(
        "Person names",
        null,
        `table: 1
title: Tasks
one: task
columns:
  - { key: no, label: Task, type: text }
  - { key: lead, label: Lead, type: person }
  - { key: hours, label: Hours, type: number }
rows: {"change":"contributors"}
views:
  - { id: all, name: All tasks, kind: grid }
`,
      );
      await assetReader(leads, reader);
      const noPeople = await list(reader, leads);
      assert.equal(noPeople.status, 200, noPeople.body);
      assert.deepEqual(noPeople.json.people, {}, "an empty table names no one");
      created(
        await add(author, leads, [
          { no: "P-1", lead: named.actor.id, hours: 2 },
          { no: "P-2", lead: away.actor.id, hours: 3 },
          { no: "P-3", lead: foreign.actor.id, hours: 1 },
          { no: "P-4", lead: unknown, hours: 4 },
          { no: asText.actor.id, lead: named.actor.id, hours: 5 },
        ]),
      );
      const expected = {
        [named.actor.id]: "Nadia Named",
        [away.actor.id]: "Sid Suspended",
      };
      const noAddress = (res) => {
        assert.ok(!res.body.includes("nadia.named@example.test"), res.body);
        assert.doesNotMatch(res.body, /"email"/);
      };
      // A Reader by asset grant, who may not change rows, gets the names.
      const page = await list(reader, leads);
      assert.equal(page.status, 200, page.body);
      assert.deepEqual(page.json.people, expected);
      noAddress(page);
      assert.ok(
        !page.body.includes("Tomas Textonly"),
        "a text cell names no one",
      );
      assert.ok(
        !page.body.includes("Elsa Elsewhere"),
        "another tenant's person",
      );
      // Grouped by the person column, the query names the groups' people.
      const grouped = await send(reader, "POST", path(leads, "/query"), {
        sum: "hours",
        groupBy: "lead",
      });
      assert.equal(grouped.status, 200, grouped.body);
      assert.deepEqual(grouped.json.people, expected);
      noAddress(grouped);
      const total = await send(reader, "POST", path(leads, "/query"), {
        sum: "hours",
      });
      assert.equal(total.status, 200, total.body);
      assert.deepEqual(total.json.people, {});
      const byText = await send(reader, "POST", path(leads, "/query"), {
        sum: "hours",
        groupBy: "no",
      });
      assert.equal(byText.status, 200, byText.body);
      assert.deepEqual(byText.json.people, {}, "a text group names no one");
      // Someone who may not read the table: the same 404, no names.
      for (const res of [
        await list(stranger, leads),
        await send(stranger, "POST", path(leads, "/query"), {
          sum: "hours",
          groupBy: "lead",
        }),
      ]) {
        refused(res, 404, "not-found");
        assert.equal(res.json.people, undefined);
        assert.ok(!res.body.includes("Nadia Named"), res.body);
      }
    },
  );

  await t.test(
    "rows.change decides for contributors: owners only refuses the contributor",
    async () => {
      refused(await add(author, ownersOnly, [{ no: "C-1" }]), 403, "forbidden");
      created(await add(owner, ownersOnly, [{ no: "O-1" }]));
    },
  );

  await t.test("chosen admits exactly the people named", async () => {
    created(await add(chooser, chosen, [{ no: "P-1" }]));
    refused(await add(reader, chosen, [{ no: "P-2" }]), 403, "forbidden");
  });

  await t.test(
    "rows.own: a contributor changes and deletes only the rows they added",
    async () => {
      const [theirs] = created(await add(owner, ownRows, [{ no: "O-9" }]));
      const [mine] = created(await add(author, ownRows, [{ no: "A-9" }]));
      const rows = (await list(author, ownRows)).json.rows;
      const version = (id) => rows.find((row) => row.id === id).version;
      refused(
        await send(author, "PATCH", path(ownRows), {
          rows: [
            { rowId: theirs, version: version(theirs), cells: { no: "X" } },
          ],
        }),
        403,
        "forbidden",
      );
      refused(
        await send(author, "DELETE", path(ownRows), {
          rows: [{ rowId: theirs }],
        }),
        403,
        "forbidden",
      );
      const changed = await send(author, "PATCH", path(ownRows), {
        rows: [{ rowId: mine, version: version(mine), cells: { no: "A-10" } }],
      });
      assert.equal(changed.status, 200, changed.body);
      const after = (await list(owner, ownRows)).json.rows;
      assert.deepEqual(after.map((row) => row.cells.no).sort(), [
        "A-10",
        "O-9",
      ]);
    },
  );

  // DG-585 (row move). Revert note: fails without movePositions
  // (server/managed/table-rows.mjs) and its call in the row services' change
  // (table-row-services.mjs): `after` would be refused by the body, or the
  // row would keep its place.
  await t.test(
    "a row moves after another row or to the top, as a cell change: order, version, @position, 409, 400, reader, own rows",
    async () => {
      const moving = await table("Moving", { change: "contributors" });
      await assetReader(moving, reader);
      const [one, two, three] = created(
        await add(owner, moving, [{ no: "M-1" }, { no: "M-2" }, { no: "M-3" }]),
      );
      const rowsOf = async (id = moving) => (await list(owner, id)).json.rows;
      const order = async () => (await rowsOf()).map((row) => row.cells.no);
      const versionOf = async (id, table = moving) =>
        (await rowsOf(table)).find((row) => row.id === id).version;
      const move = (who, rowId, version, after, table = moving) =>
        send(who, "PATCH", path(table), { rows: [{ rowId, version, after }] });
      const lastChange = async (rowId) =>
        (
          await w.db.query(
            "SELECT c.actor, c.before, c.after FROM table_row_changes c JOIN table_stores s ON s.id=c.store_id WHERE s.document_id=$1 AND c.row_id=$2 ORDER BY c.seq DESC LIMIT 1",
            [moving, rowId],
          )
        ).rows[0];
      assert.deepEqual(await order(), ["M-1", "M-2", "M-3"]);

      // The third to the top.
      const v3 = await versionOf(three);
      const top = await move(owner, three, v3, null);
      assert.equal(top.status, 200, top.body);
      assert.deepEqual(top.json.rows, [{ id: three, version: v3 + 1 }]);
      assert.deepEqual(await order(), ["M-3", "M-1", "M-2"]);
      const moved = await lastChange(three);
      assert.equal(moved.actor, owner.actor.id);
      assert.ok(moved.after["@position"] != null, JSON.stringify(moved));
      assert.notEqual(moved.before["@position"], moved.after["@position"]);
      assert.equal(moved.after.no, undefined, "no cell changed");

      // The first after the second, with a cell in the same write: one
      // version, both recorded.
      const v1 = await versionOf(one);
      const below = await send(owner, "PATCH", path(moving), {
        rows: [{ rowId: one, version: v1, cells: { days: 4 }, after: two }],
      });
      assert.equal(below.status, 200, below.body);
      assert.deepEqual(below.json.rows, [{ id: one, version: v1 + 1 }]);
      assert.deepEqual(await order(), ["M-3", "M-2", "M-1"]);
      const both = await lastChange(one);
      assert.equal(both.after.days, 4);
      assert.ok(both.after["@position"] != null, JSON.stringify(both));

      // Onto its own spot nothing is written: the second is already right
      // after the third, the third already first. Each answers its current
      // version, no change entry is added, and a stale version is still the
      // 409. Revert note: fails without the in-place check in movePositions
      // and the stay rows of setRows (server/managed/table-rows.mjs): the
      // version would rise and a change entry be written.
      const entries = async () =>
        Number(
          (
            await w.db.query(
              "SELECT count(*) AS n FROM table_row_changes c JOIN table_stores s ON s.id=c.store_id WHERE s.document_id=$1",
              [moving],
            )
          ).rows[0].n,
        );
      const entriesBefore = await entries();
      const v2here = await versionOf(two);
      const stays = await move(owner, two, v2here, three);
      assert.equal(stays.status, 200, stays.body);
      assert.deepEqual(stays.json.rows, [{ id: two, version: v2here }]);
      const v3here = await versionOf(three);
      const staysFirst = await move(owner, three, v3here, null);
      assert.equal(staysFirst.status, 200, staysFirst.body);
      assert.deepEqual(staysFirst.json.rows, [{ id: three, version: v3here }]);
      assert.equal(await versionOf(two), v2here);
      assert.equal(await versionOf(three), v3here);
      assert.equal(await entries(), entriesBefore);
      assert.deepEqual(await order(), ["M-3", "M-2", "M-1"]);
      refused(await move(owner, two, v2here + 1, three), 409, "cell-changed");

      // A stale version is the cell change's 409; nothing moves.
      const stale = (await versionOf(two)) + 1;
      refused(await move(owner, two, stale, null), 409, "cell-changed");
      assert.deepEqual(await order(), ["M-3", "M-2", "M-1"]);

      // An anchor from another table, or none at all, is 400; so is the
      // row itself.
      const [elsewhere] = created(await add(owner, plain, [{ no: "E-1" }]));
      const v2 = await versionOf(two);
      refused(await move(owner, two, v2, elsewhere), 400, "invalid-request");
      refused(await move(owner, two, v2, randomUUID()), 400, "invalid-request");
      refused(await move(owner, two, v2, two), 400, "invalid-request");
      // Neither cells nor after.
      refused(
        await send(owner, "PATCH", path(moving), {
          rows: [{ rowId: two, version: v2 }],
        }),
        400,
        "invalid-request",
      );

      // dryRun answers and moves nothing.
      const dry = await send(owner, "PATCH", path(moving), {
        rows: [{ rowId: two, version: v2, after: null }],
        dryRun: true,
      });
      assert.equal(dry.status, 200, dry.body);
      assert.deepEqual(await order(), ["M-3", "M-2", "M-1"]);
      assert.equal(await versionOf(two), v2);

      // A reader is refused as for a cell change.
      refused(await move(reader, two, v2, null), 403, "forbidden");
      assert.deepEqual(await order(), ["M-3", "M-2", "M-1"]);

      // rows.own: a contributor moves their own row, never another's.
      const [theirs] = created(await add(owner, ownRows, [{ no: "O-M" }]));
      const [mine] = created(await add(author, ownRows, [{ no: "A-M" }]));
      const ownMine = await move(
        author,
        mine,
        await versionOf(mine, ownRows),
        null,
        ownRows,
      );
      assert.equal(ownMine.status, 200, ownMine.body);
      assert.equal((await rowsOf(ownRows))[0].id, mine);
      // After another's row is fine: the anchor is only read.
      const afterTheirs = await move(
        author,
        mine,
        await versionOf(mine, ownRows),
        theirs,
        ownRows,
      );
      assert.equal(afterTheirs.status, 200, afterTheirs.body);
      const ids = (await rowsOf(ownRows)).map((row) => row.id);
      assert.equal(ids[ids.indexOf(theirs) + 1], mine);
      refused(
        await move(
          author,
          theirs,
          await versionOf(theirs, ownRows),
          null,
          ownRows,
        ),
        403,
        "forbidden",
      );
      assert.notEqual((await rowsOf(ownRows))[0].id, theirs);
    },
  );

  await t.test(
    "a session revoked between the decision and the write is refused by the guarded statement",
    async () => {
      const before = (await list(author, plain)).json.rows.length;
      const late = await w.employee("Late");
      await assetReader(plain, late);
      await w.grant(w.brand, late, "contributor");
      hook = async (tx, { actor }) => {
        if (actor.id === late.actor.id)
          await tx.query(
            "UPDATE sessions SET revoked_at=clock_timestamp() WHERE id=$1",
            [late.actor.sessionId],
          );
      };
      try {
        const res = await add(late, plain, [{ no: "L-1" }]);
        assert.equal(res.status, 401, res.body);
        assert.equal(res.json.code, "authentication-required", res.body);
      } finally {
        hook = null;
      }
      assert.equal((await list(author, plain)).json.rows.length, before);
    },
  );

  await t.test("a personal API key acts as its person", async () => {
    const made = async (who) => {
      const res = await w.post(who, "/api/v1/me/api-keys", {
        name: "rows",
        validity: "7d",
      });
      assert.equal(res.status, 201, res.body);
      return res.json;
    };
    const key = async (who) => (await made(who)).secret;
    const bearer = (secret, method, target, body) =>
      call(w.port, target, {
        method,
        headers: {
          Authorization: `Bearer ${secret}`,
          ...(body
            ? {
                "Content-Type": "application/json",
                "Content-Length": String(
                  Buffer.byteLength(JSON.stringify(body)),
                ),
              }
            : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    const authorKey = await key(author);
    const res = await bearer(authorKey, "POST", path(plain), {
      rows: [{ cells: { no: "K-1" } }],
    });
    assert.equal(res.status, 201, res.body);
    const { rows } = await w.db.query(
      "SELECT created_by FROM table_rows WHERE id=$1",
      [res.json.rows[0].id],
    );
    assert.equal(rows[0].created_by, author.actor.id);
    const readerKey = await key(reader);
    assert.equal((await bearer(readerKey, "GET", path(plain))).status, 200);
    refused(
      await bearer(readerKey, "POST", path(plain), {
        rows: [{ cells: { no: "K-2" } }],
      }),
      403,
      "forbidden",
    );
    refused(
      await bearer(await key(stranger), "GET", path(plain)),
      404,
      "not-found",
    );
    // A revoked key opens nothing, though its person still may write.
    const revoked = await made(author);
    const gone = await call(w.port, `/api/v1/me/api-keys/${revoked.key.id}`, {
      method: "DELETE",
      headers: w.headers(author),
    });
    assert.equal(gone.status, 204, gone.body);
    const after = await bearer(revoked.secret, "POST", path(plain), {
      rows: [{ cells: { no: "K-3" } }],
    });
    assert.equal(after.status, 401, after.body);
    assert.equal(after.json.code, "authentication-required", after.body);
    assert.equal(after.headers["www-authenticate"], 'Bearer realm="atlas"');
    // A key revoked between the decision and the write: the guarded
    // statement refuses it and applies nothing.
    const late = await made(author);
    const before = (await list(owner, plain, "?limit=200")).json.rows.length;
    hook = async (tx, { actor }) => {
      if (actor.credential === "api-key")
        await tx.query(
          "UPDATE api_keys SET revoked_at=GREATEST(clock_timestamp(), created_at), revoked_by=subject_id, revoke_reason='owner', version=version+1 WHERE id=$1",
          [late.key.id],
        );
    };
    try {
      const res = await bearer(late.secret, "POST", path(plain), {
        rows: [{ cells: { no: "K-4" } }],
      });
      assert.equal(res.status, 401, res.body);
      assert.equal(res.json.code, "authentication-required", res.body);
    } finally {
      hook = null;
    }
    assert.equal(
      (await list(owner, plain, "?limit=200")).json.rows.length,
      before,
    );
  });

  await t.test("a person of another tenant is refused", async () => {
    const other = randomUUID();
    const foreign = await w.employee("Foreign");
    const subject = await w.db.query(
      "UPDATE subjects SET tenant_id=$1 WHERE id=$2 RETURNING id",
      [other, foreign.actor.id],
    );
    assert.equal(subject.rowCount, 1);
    foreign.actor.tenantId = other;
    // Refused as a signed-out person: their session's person is not of this
    // workspace (the read's recheck, the command's session check).
    refused(await list(foreign, plain), 401, "authentication-required");
    refused(
      await add(foreign, plain, [{ no: "F-1" }]),
      401,
      "authentication-required",
    );
  });

  await t.test(
    "G-REVOCATION grace: reads continue, every row write is 503 session-read-only and applies nothing",
    async () => {
      const [mine] = created(await add(author, plain, [{ no: "G-0" }]));
      // The author's key, made while writes are open; /mcp authenticates it.
      const madeKey = await w.post(author, "/api/v1/me/api-keys", {
        name: "grace",
        validity: "7d",
      });
      assert.equal(madeKey.status, 201, madeKey.body);
      const keyActor = await w.dependencies.mcp.authenticate(
        madeKey.json.secret,
        { requestId: randomUUID() },
      );
      assert.equal(keyActor.credential, "api-key");
      assert.equal(keyActor.id, author.actor.id);
      const rowsOf = async () => (await list(owner, plain, "?limit=200")).json;
      const before = await rowsOf();
      const version = before.rows.find((row) => row.id === mine).version;
      const graceRefused = (res) => {
        refused(res, 503, "session-read-only");
        assert.deepEqual(Object.keys(res.json).sort(), [
          "code",
          "error",
          "requestId",
        ]);
        assert.equal(
          res.json.error,
          "The session is read-only until identity can be verified again.",
        );
        // A read-only session stays signed in: no cookie is cleared.
        assert.equal(res.headers["set-cookie"], undefined);
      };
      // The author's identity now carries outage-grace evidence: the last
      // successful check is past the re-check window but inside the grace.
      // The fixture's identity answers with this same actor object.
      const writable = author.actor.writableUntil;
      author.actor.writableUntil = Date.now() - 1;
      try {
        const read = await list(author, plain);
        assert.equal(read.status, 200, read.body);
        graceRefused(await add(author, plain, [{ no: "G-1" }]));
        graceRefused(
          await send(author, "PATCH", path(plain), {
            rows: [{ rowId: mine, version, cells: { no: "G-2" } }],
          }),
        );
        graceRefused(
          await send(author, "DELETE", path(plain), {
            rows: [{ rowId: mine }],
          }),
        );
        // A dry run is refused as the write itself would be.
        graceRefused(
          await add(author, plain, [{ no: "G-3" }], {}, { dryRun: true }),
        );
        // The MCP table tool calls the same service methods with its key's
        // actor: a key actor on outage-grace evidence is refused the same way.
        const graceKey = { ...keyActor, writableUntil: Date.now() - 1 };
        for (const write of [
          () =>
            rowServices.add({
              actor: graceKey,
              documentId: plain,
              rows: [{ cells: { no: "G-4" } }],
            }),
          () =>
            rowServices.change({
              actor: graceKey,
              documentId: plain,
              rows: [{ rowId: mine, version, cells: { no: "G-5" } }],
            }),
          () =>
            rowServices.remove({
              actor: graceKey,
              documentId: plain,
              rows: [{ rowId: mine }],
            }),
        ])
          await assert.rejects(
            write(),
            (error) => error.code === "session-read-only",
          );
      } finally {
        author.actor.writableUntil = writable;
      }
      assert.deepEqual(await rowsOf(), before);
    },
  );

  await t.test("dryRun, Idempotency-Key repeat and conflict", async () => {
    const count = async () =>
      (await list(owner, plain, "?limit=200")).json.rows.length;
    const start = await count();
    const dry = await add(owner, plain, [{ no: "D-1" }], {}, { dryRun: true });
    assert.equal(dry.status, 200, dry.body);
    assert.equal(dry.json.dryRun, true);
    assert.equal(await count(), start);
    const key = randomUUID();
    const first = created(
      await add(owner, plain, [{ no: "I-1" }], { "Idempotency-Key": key }),
    );
    const again = created(
      await add(owner, plain, [{ no: "I-1" }], { "Idempotency-Key": key }),
    );
    assert.deepEqual(again, first);
    assert.equal(await count(), start + 1);
    refused(
      await add(owner, plain, [{ no: "I-2" }], { "Idempotency-Key": key }),
      409,
      "idempotency-conflict",
    );
  });

  await t.test(
    "a column saved into the definition is the next write's: the parsed definition is the head revision's",
    async () => {
      const settings = { change: "contributors" };
      const grows = await table("Grows", settings);
      // A dry run on a table without a store makes none; the real add after it makes it.
      const dry = await add(
        owner,
        grows,
        [{ no: "G-0" }],
        {},
        { dryRun: true },
      );
      assert.equal(dry.status, 200, dry.body);
      created(await add(owner, grows, [{ no: "G-1" }]));
      refused(
        await add(owner, grows, [{ no: "G-2", size: "L" }]),
        422,
        "unknown-column",
      );
      const days = "  - { key: days, label: Days, type: number }\n";
      const grown = tableText(settings).replace(
        days,
        `${days}  - { key: size, label: Size, type: text }\n`,
      );
      assert.notEqual(grown, tableText(settings));
      await w.save(owner, grows, grown);
      created(await add(owner, grows, [{ no: "G-2", size: "L" }]));
      const page = await list(owner, grows);
      assert.equal(page.status, 200, page.body);
      assert.deepEqual(
        page.json.rows.map((row) => [row.cells.no, row.cells.size ?? null]),
        [
          ["G-1", null],
          ["G-2", "L"],
        ],
      );
    },
  );

  await t.test(
    "a repeated edit reads neither the head revision nor the store again (statement budget)",
    async () => {
      const lean = await table("Lean", { change: "contributors" });
      const [id] = created(await add(owner, lean, [{ no: "L-0" }]));
      let version = (await list(owner, lean)).json.rows[0].version;
      const edit = (no) =>
        withRequestCost(async () => {
          const out = await rowServices.change({
            actor: owner.actor,
            documentId: lean,
            rows: [{ rowId: id, version, cells: { no } }],
          });
          version = out.rows[0].version;
          return requestCost().dbStatements;
        });
      await edit("L-1");
      const repeated = await edit("L-2");
      // DG-584: the definition and the store come from memory. Reading the
      // head revision's closure again (7 statements) or the store (1) fails,
      // as does walking the folder tree in the write transaction (1 for
      // this table's root folder) instead of taking the tree its epoch cached.
      assert.ok(
        repeated <= REPEATED_EDIT_STATEMENTS,
        `a repeated edit sent ${repeated} statements`,
      );
    },
  );

  /** `tableText` with a Person column. */
  const withPerson = (settings) => {
    const days = "  - { key: days, label: Days, type: number }\n";
    const text = tableText(settings).replace(
      days,
      `${days}  - { key: who, label: Who, type: person }\n`,
    );
    assert.notEqual(text, tableText(settings));
    return text;
  };

  // DG-593. Expected red with the definition looked up in a statement of its
  // own (`unchangedSql` answering null in table-rows.mjs): an added row passes
  // ADDED_ROW_STATEMENTS and a repeated edit REPEATED_EDIT_STATEMENTS by one. The
  // table without the Person column then sends one more too, so the comparison
  // with it stays green: it only says that the Person column costs nothing.
  await t.test(
    "a Person column costs an added and a changed row no statement (statement budget)",
    async () => {
      const settings = { change: "contributors" };
      const id = await table("Lean people", settings, withPerson(settings));
      const counted = (call) =>
        withRequestCost(async () => {
          const out = await call();
          return { row: out.rows[0], sent: requestCost().dbStatements };
        });
      const adds = (no, documentId = id, who = { who: author.actor.id }) =>
        counted(() =>
          rowServices.add({
            actor: owner.actor,
            documentId,
            rows: [{ cells: { no, ...who } }],
          }),
        );
      const plain = await table("Lean plain", settings);
      await adds("N-0", plain, {});
      const without = await adds("N-1", plain, {});
      await adds("P-0");
      const added = await adds("P-1");
      assert.ok(
        added.sent <= ADDED_ROW_STATEMENTS,
        `an added row sent ${added.sent} statements`,
      );
      assert.ok(
        added.sent <= without.sent,
        `an added row sent ${added.sent} statements, ${without.sent} without a Person column`,
      );
      const edit = (version, who) =>
        counted(() =>
          rowServices.change({
            actor: owner.actor,
            documentId: id,
            rows: [{ rowId: added.row.id, version, cells: { who } }],
          }),
        );
      const first = await edit(added.row.version, reader.actor.id);
      const repeated = await edit(first.row.version, chooser.actor.id);
      assert.ok(
        repeated.sent <= REPEATED_EDIT_STATEMENTS,
        `a repeated edit sent ${repeated.sent} statements`,
      );
      assert.equal(
        (await list(owner, id)).json.rows[1].cells.who,
        chooser.actor.id,
      );
    },
  );

  /** DG-584: a Brand contributor whose session the real identity checks. */
  const signedIn = async (name) => {
    const who = await w.employee(name, [], { realSession: true });
    await w.grant(w.brand, who, "contributor");
    return who;
  };
  /** The statements the server counted for the request that answered `res`. */
  const statementsOf = async (res) => {
    const id = res.headers["x-request-id"];
    for (let i = 0; i < 200 && !completed.has(id); i++)
      await new Promise((resolve) => setTimeout(resolve, 5));
    const entry = completed.get(id);
    assert.ok(entry, `no request-complete entry for ${id}`);
    return entry.dbStatements;
  };
  const patchRow = (who, id, rowId, version, cells, extra = {}) =>
    send(who, "PATCH", path(id), { rows: [{ rowId, version, cells }] }, extra);
  /** A session cookie no sign-in ever issued: today's refusal of a session. */
  const stranger401 = async (method, target, body) => {
    const nobody = {
      token: randomBytes(32).toString("base64url"),
      csrf: randomBytes(32).toString("base64url"),
    };
    const res =
      method === "GET"
        ? await w.get(nobody, target)
        : await send(nobody, method, target, body);
    refused(res, 401, "authentication-required");
    return res;
  };
  /** `res` is exactly the answer `expected` is, its request id aside. */
  const sameRefusal = (res, expected) => {
    assert.equal(res.status, expected.status, res.body);
    const { requestId: _a, ...body } = res.json;
    const { requestId: _b, ...wanted } = expected.json;
    assert.deepEqual(body, wanted);
    assert.deepEqual(res.headers["set-cookie"], expected.headers["set-cookie"]);
    assert.equal(res.headers["cache-control"], "no-store");
  };

  await t.test(
    "a signed-in person's repeated edit checks the session once, in the edit's transaction (HTTP statement budget)",
    async () => {
      const editor = await signedIn("Editor");
      const settings = { change: "contributors" };
      const lean = await table(
        "Lean over HTTP",
        settings,
        withPerson(settings),
      );
      // The first request checks the session in full (the directory, the
      // evidence written to the session); later ones reuse that evidence.
      const [id] = created(await add(editor, lean, [{ no: "H-0" }]));
      let version = (await list(editor, lean)).json.rows[0].version;
      const edit = async (no) => {
        const res = await patchRow(editor, lean, id, version, {
          no,
          who: editor.actor.id,
        });
        assert.equal(res.status, 200, res.body);
        version = res.json.rows[0].version;
        return statementsOf(res);
      };
      await edit("H-1");
      const repeated = await edit("H-2");
      // A separate session transaction (BEGIN, lock, session, person,
      // COMMIT) before the edit's own fails this.
      assert.ok(
        repeated <= HTTP_EDIT_STATEMENTS,
        `a repeated edit over HTTP sent ${repeated} statements`,
      );
    },
  );

  await t.test(
    "a session revoked between two edits is refused on the second, before any decision",
    async () => {
      const leaver = await signedIn("Leaver");
      const doc = await table("Revoked between", { change: "contributors" });
      const [id] = created(await add(leaver, doc, [{ no: "R-0" }]));
      let version = (await list(leaver, doc)).json.rows[0].version;
      const first = await patchRow(leaver, doc, id, version, { no: "R-1" });
      assert.equal(first.status, 200, first.body);
      version = first.json.rows[0].version;
      await w.store.transaction(
        (tx) => tx.sessions.revokeAll({ subjectId: leaver.actor.id }),
        { policyMutation: true },
      );
      const decided = [];
      decideHook = (...args) => decided.push(args[3]);
      try {
        const second = await patchRow(leaver, doc, id, version, {
          no: "R-2",
        });
        sameRefusal(
          second,
          await stranger401("PATCH", path(doc), { rows: [] }),
        );
        sameRefusal(
          await list(leaver, doc),
          await stranger401("GET", path(doc)),
        );
        // Refused by the edit transaction's own session check: no policy
        // decision ran, so neither did the guarded statement.
        assert.deepEqual(decided, []);
      } finally {
        decideHook = null;
      }
      const rows = (await list(owner, doc)).json.rows;
      assert.deepEqual(
        rows.map((row) => [row.cells.no, row.version]),
        [["R-1", version]],
      );
    },
  );

  await t.test(
    "an expired session, a suspended person and a wrong CSRF token or Origin are refused as before on a checked session",
    async () => {
      const doc = await table("Checked sessions", { change: "contributors" });
      const ready = async (name) => {
        const who = await signedIn(name);
        const [id] = created(await add(who, doc, [{ no: name }]));
        const row = (await list(who, doc, "?limit=200")).json.rows.find(
          (r) => r.id === id,
        );
        const first = await patchRow(who, doc, id, row.version, {
          no: `${name}-1`,
        });
        assert.equal(first.status, 200, first.body);
        return { who, id, version: first.json.rows[0].version };
      };
      const decided = [];
      decideHook = (...args) => decided.push(args[3]);
      try {
        // Idle expiry passed since the last edit.
        const idle = await ready("Idle");
        await w.db.query(
          "UPDATE sessions SET idle_expires_at = clock_timestamp() - interval '1 second' WHERE id = $1",
          [idle.who.actor.sessionId],
        );
        decided.length = 0;
        sameRefusal(
          await patchRow(idle.who, doc, idle.id, idle.version, { no: "x" }),
          await stranger401("PATCH", path(doc), { rows: [] }),
        );
        assert.deepEqual(decided, []);

        // Suspended since the last edit (administration revokes the sessions too).
        const gone = await ready("Gone");
        await w.store.transaction(
          async (tx) => {
            // As administration writes it: the version, the revoked
            // sessions and the audit record.
            const version = (
              await tx.query(
                "UPDATE subjects SET suspended_at=clock_timestamp(),suspended_by=$2,suspension_reason='Left the team',admin_version=admin_version+1 WHERE id=$1 RETURNING admin_version",
                [gone.who.actor.id, owner.actor.id],
              )
            ).rows[0].admin_version;
            await tx.sessions.revokeAll({ subjectId: gone.who.actor.id });
            await tx.audit.append({
              actorId: owner.actor.id,
              action: "admin.user.suspend",
              requestId: randomUUID(),
              resourceId: gone.who.actor.id,
              resourceVersion: String(version),
            });
          },
          { policyMutation: true },
        );
        decided.length = 0;
        sameRefusal(
          await patchRow(gone.who, doc, gone.id, gone.version, { no: "x" }),
          await stranger401("PATCH", path(doc), { rows: [] }),
        );
        sameRefusal(
          await list(gone.who, doc),
          await stranger401("GET", path(doc)),
        );
        assert.deepEqual(decided, []);

        // A wrong, or missing, CSRF token or a wrong Origin on a session
        // checked a moment ago. Each answer is the one the same request gets
        // where no deferred check can run: the CSRF cases on a session this
        // process never checked (the full check's own refusal), the Origin
        // case with a cookie no sign-in issued (the Origin precedes the
        // session), so neither partner can be made valid by its session.
        const live = await ready("Live");
        const wrongCsrf = {
          "X-CSRF-Token": randomBytes(32).toString("base64url"),
        };
        const elsewhere = { Origin: "https://elsewhere.example.test" };
        const unchecked = await signedIn("Unchecked");
        /** A PATCH of `who` with `extra` headers and without `drop`. */
        const patchWithout = (who, drop, extra = {}) => {
          const payload = JSON.stringify({
            rows: [
              { rowId: live.id, version: live.version, cells: { no: "x" } },
            ],
          });
          const headers = w.headers(who, {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(payload)),
            ...extra,
          });
          for (const name of drop) delete headers[name];
          return call(w.port, path(doc), {
            method: "PATCH",
            headers,
            body: payload,
          });
        };
        const nobody = {
          token: randomBytes(32).toString("base64url"),
          csrf: randomBytes(32).toString("base64url"),
        };
        // A refusal forgets the session, so each case first has it checked
        // again (a read), then sends the refused write on that session.
        const onChecked = async (drop, extra = {}) => {
          const read = await list(live.who, doc);
          assert.equal(read.status, 200, read.body);
          decided.length = 0;
          const res = await patchWithout(live.who, drop, extra);
          refused(res, 403, "csrf-invalid");
          // Refused before any service ran: no policy decision.
          assert.deepEqual(decided, []);
          return res;
        };
        sameRefusal(
          await onChecked([], wrongCsrf),
          await patchWithout(unchecked, [], wrongCsrf),
        );
        sameRefusal(
          await onChecked(["X-CSRF-Token"]),
          await patchWithout(unchecked, ["X-CSRF-Token"]),
        );
        sameRefusal(
          await onChecked([], elsewhere),
          await patchWithout(nobody, [], elsewhere),
        );
        const still = await patchRow(live.who, doc, live.id, live.version, {
          no: "Live-2",
        });
        assert.equal(still.status, 200, still.body);
      } finally {
        decideHook = null;
      }
    },
  );

  /**
   * DG-584: counts the directory's session checks while `fn` runs; with
   * `down`, every check fails as a directory outage does (not a lost
   * eligibility, which would revoke the session); with `lost`, every check
   * reports that the person lost eligibility.
   */
  const withDirectory = async ({ down = false, lost = false } = {}, fn) => {
    const inspect = w.directory.inspect;
    const asked = [];
    w.directory.inspect = async (objectId, ...rest) => {
      asked.push(objectId);
      if (down) throw new Error("directory unavailable");
      if (lost) throw new IdentityError("authentication-required");
      return inspect.call(w.directory, objectId, ...rest);
    };
    try {
      return await fn(asked);
    } finally {
      w.directory.inspect = inspect;
    }
  };
  /** The stored version of row `rowId` of `doc` and its number of changes. */
  const stored = async (doc, rowId) => {
    const { rows } = await w.db.query(
      `SELECT r.version,
              (SELECT count(*)::int FROM table_row_changes c
                WHERE c.store_id = r.store_id AND c.row_id = r.id) AS changes
         FROM table_rows r JOIN table_stores s ON s.id = r.store_id
        WHERE s.document_id = $1 AND r.id = $2`,
      [doc, rowId],
    );
    assert.equal(rows.length, 1);
    return rows[0];
  };
  /** The `no` cell of row `rowId` of `doc`, as its owner reads it. */
  const cellOf = async (doc, rowId) =>
    (await list(owner, doc, "?limit=200")).json.rows.find((r) => r.id === rowId)
      .cells.no;
  /** A signed-in person's row, edited once over the deferred path. */
  const editedOnce = async (name, doc) => {
    const who = await signedIn(name);
    const [id] = created(await add(who, doc, [{ no: `${name}-0` }]));
    const row = (await list(who, doc, "?limit=200")).json.rows.find(
      (r) => r.id === id,
    );
    const first = await patchRow(who, doc, id, row.version, {
      no: `${name}-1`,
    });
    assert.equal(first.status, 200, first.body);
    return { who, id, version: first.json.rows[0].version };
  };

  await t.test(
    "stale session evidence on the deferred path: the full check asks the directory once and the edit applies once",
    async () => {
      const doc = await table("Stale evidence", { change: "contributors" });
      const stale = await editedOnce("Stale", doc);
      const before = await stored(doc, stale.id);
      // The last directory check is older than the evidence reuse allows
      // but inside the re-check window: the deferred check cannot answer
      // (`full-check`), the full check asks the directory, and the service
      // runs again for the person it checked. The idle expiry is past a full
      // idle period from now, so no idle extension is due: stale evidence is
      // the only reason the deferred check cannot answer.
      await w.db.query(
        "UPDATE sessions SET eligibility_checked_at = clock_timestamp() - make_interval(secs => $2), idle_expires_at = clock_timestamp() + interval '2 minutes' WHERE id = $1",
        [
          stale.who.actor.sessionId,
          (SESSION_EVIDENCE_REUSE.reuseMs + 60000) / 1000,
        ],
      );
      const res = await withDirectory({}, async (asked) => {
        const out = await patchRow(stale.who, doc, stale.id, stale.version, {
          no: "Stale-2",
        });
        assert.equal(out.status, 200, out.body);
        assert.deepEqual(asked, [stale.who.actor.objectId]);
        return out;
      });
      assert.equal(await cellOf(doc, stale.id), "Stale-2");
      const after = await stored(doc, stale.id);
      assert.equal(after.version, before.version + 1);
      assert.equal(after.changes, before.changes + 1);
      // The live check stored fresh evidence: the next edit is answered in
      // the edit's own transaction, without the directory.
      await withDirectory({}, async (asked) => {
        const next = await patchRow(
          stale.who,
          doc,
          stale.id,
          res.json.rows[0].version,
          { no: "Stale-3" },
        );
        assert.equal(next.status, 200, next.body);
        assert.deepEqual(asked, []);
      });
    },
  );

  await t.test(
    "stale session evidence and a lost eligibility on the deferred path: the edit is refused 401 before it applies",
    async () => {
      const doc = await table("Stale and lost", { change: "contributors" });
      const gone = await editedOnce("Gone", doc);
      const before = await stored(doc, gone.id);
      // Evidence older than its reuse but inside the re-check window, no
      // idle extension due: the person must be asked about before the edit
      // is answered. A deferred check that answered on that evidence would
      // apply the edit and learn of the loss only afterwards.
      await w.db.query(
        "UPDATE sessions SET eligibility_checked_at = clock_timestamp() - make_interval(secs => $2), idle_expires_at = clock_timestamp() + interval '2 minutes' WHERE id = $1",
        [
          gone.who.actor.sessionId,
          (SESSION_EVIDENCE_REUSE.reuseMs + 60000) / 1000,
        ],
      );
      await withDirectory({ lost: true }, async (asked) => {
        const out = await patchRow(gone.who, doc, gone.id, gone.version, {
          no: "Gone-2",
        });
        sameRefusal(out, await stranger401("PATCH", path(doc), { rows: [] }));
        assert.deepEqual(asked, [gone.who.actor.objectId]);
      });
      assert.deepEqual(await stored(doc, gone.id), before);
      assert.equal(await cellOf(doc, gone.id), "Gone-1");
      // The loss revoked the session: the next request is refused without
      // asking the directory again.
      await withDirectory({}, async (asked) => {
        sameRefusal(
          await list(gone.who, doc),
          await stranger401("GET", path(doc)),
        );
        assert.deepEqual(asked, []);
      });
    },
  );

  await t.test(
    "an idle extension due on the deferred path: the full check extends it and the edit applies once",
    async () => {
      const doc = await table("Idle due", { change: "contributors" });
      const idle = await editedOnce("Due", doc);
      const before = await stored(doc, idle.id);
      // Still valid, but well short of a full idle period: the extension is
      // a write, which the deferred check never makes (`full-check`).
      const idleOf = async () =>
        (
          await w.db.query(
            "SELECT idle_expires_at FROM sessions WHERE id = $1",
            [idle.who.actor.sessionId],
          )
        ).rows[0].idle_expires_at.getTime();
      await w.db.query(
        "UPDATE sessions SET idle_expires_at = clock_timestamp() + interval '20 seconds' WHERE id = $1",
        [idle.who.actor.sessionId],
      );
      const shortened = await idleOf();
      await withDirectory({}, async (asked) => {
        const res = await patchRow(idle.who, doc, idle.id, idle.version, {
          no: "Due-2",
        });
        assert.equal(res.status, 200, res.body);
        // Fresh evidence: the extension needs no directory check.
        assert.deepEqual(asked, []);
      });
      const extended = await idleOf();
      assert.ok(
        extended > shortened + 30000,
        `the idle expiry moved from ${shortened} to ${extended}`,
      );
      assert.equal(await cellOf(doc, idle.id), "Due-2");
      const after = await stored(doc, idle.id);
      assert.equal(after.version, before.version + 1);
      assert.equal(after.changes, before.changes + 1);
    },
  );

  await t.test(
    "G-REVOCATION grace on the deferred path: a checked session's reads continue, every row write is 503 session-read-only and applies nothing",
    async () => {
      const doc = await table("Grace deferred", { change: "contributors" });
      const graced = await editedOnce("Graced", doc);
      const rowsOf = async () => (await list(owner, doc, "?limit=200")).json;
      const before = await rowsOf();
      const graceRefused = (res) => {
        refused(res, 503, "session-read-only");
        assert.deepEqual(Object.keys(res.json).sort(), [
          "code",
          "error",
          "requestId",
        ]);
        assert.equal(
          res.json.error,
          "The session is read-only until identity can be verified again.",
        );
        // A read-only session stays signed in: no cookie is cleared.
        assert.equal(res.headers["set-cookie"], undefined);
      };
      // The last successful check is past the re-check window but inside
      // the outage grace, and the directory cannot be reached. No idle
      // extension is due (the idle expiry is past a full idle period), so
      // only the evidence decides that the deferred check cannot answer.
      const { recheckWindowMs, outageGraceMs } = REVOCATION_LIMITS;
      await w.db.query(
        "UPDATE sessions SET eligibility_checked_at = clock_timestamp() - make_interval(secs => $2), idle_expires_at = clock_timestamp() + interval '2 minutes' WHERE id = $1",
        [
          graced.who.actor.sessionId,
          (recheckWindowMs + Math.min(600000, outageGraceMs / 2)) / 1000,
        ],
      );
      const { version } = graced;
      await withDirectory({ down: true }, async (asked) => {
        const read = await list(graced.who, doc);
        assert.equal(read.status, 200, read.body);
        assert.equal(read.headers["cache-control"], "no-store");
        graceRefused(await add(graced.who, doc, [{ no: "Graced-2" }]));
        graceRefused(
          await patchRow(graced.who, doc, graced.id, version, {
            no: "Graced-3",
          }),
        );
        graceRefused(
          await send(graced.who, "DELETE", path(doc), {
            rows: [{ rowId: graced.id }],
          }),
        );
        // A dry run is refused as the write itself would be.
        graceRefused(
          await add(
            graced.who,
            doc,
            [{ no: "Graced-4" }],
            {},
            { dryRun: true },
          ),
        );
        // Every request asked the (unreachable) directory: none was
        // answered from the stale evidence alone.
        assert.equal(asked.length, 5);
        // The session is still the checked one: a read stays open.
        const again = await list(graced.who, doc);
        assert.equal(again.status, 200, again.body);
      });
      assert.deepEqual(await rowsOf(), before);
    },
  );

  await t.test(
    "a write transaction that has not written takes its own epoch's cached tree, never an older one",
    async () => {
      const cache = createRoleMapCache();
      const tree = (tx) =>
        tx.readModels.withMetadataBudget({ maxBytes: "0" }).folders.accessTree({
          tenantId,
          maxFolders: cache.maxFolders,
          cache,
        });
      const before = await w.store.read(tree);
      assert.ok(before?.nodes?.has(w.brand.id), "the read loads the tree");
      // DG-584: before its first write, a write transaction answers from the
      // tree its epoch cached (null when it may not use the cache).
      assert.equal(await w.store.transaction(tree), before);
      // After a write it walks the tree itself, as before.
      assert.equal(
        await w.store.transaction(async (tx) => {
          await tx.query(
            "UPDATE table_stores SET change_seq=change_seq WHERE false",
          );
          return tree(tx);
        }),
        null,
      );
      // A policy write (a new folder) advances the epoch: a write
      // transaction of the newer epoch never takes the older epoch's tree.
      const newer = await w.restricted("Newer tree", owner, []);
      const after = await w.store.transaction(tree);
      assert.ok(after?.nodes, "the write transaction loads its epoch's tree");
      assert.notEqual(after, before);
      assert.equal(before.nodes.has(newer.id), false);
      assert.ok(after.nodes.has(newer.id), "the newer epoch's tree is used");
      assert.equal(await w.store.read(tree), after);
    },
  );

  await t.test(
    "a stale row is 409 cell-changed with the current value and its author",
    async () => {
      const [id] = created(await add(owner, plain, [{ no: "V-1" }]));
      const version = (await list(owner, plain, "?limit=200")).json.rows.find(
        (row) => row.id === id,
      ).version;
      const first = await send(author, "PATCH", path(plain), {
        rows: [{ rowId: id, version, cells: { no: "V-2" } }],
      });
      assert.equal(first.status, 200, first.body);
      const stale = await send(owner, "PATCH", path(plain), {
        rows: [{ rowId: id, version, cells: { no: "V-3" } }],
      });
      refused(stale, 409, "cell-changed");
      const [clash] = stale.json.rows;
      assert.equal(clash.id, id);
      assert.equal(clash.cells.no, "V-2");
      assert.equal(clash.authors.no.actor, author.actor.id);
    },
  );

  await t.test(
    '"about 12" is kept and marked; the sum adds the rest and reports marked: 1',
    async () => {
      const sums = await table("Sums", { change: "contributors" });
      created(
        await add(owner, sums, [
          { no: "a", days: "about 12" },
          { no: "b", days: 5 },
          { no: "c", days: 7 },
        ]),
      );
      const kept = (await list(owner, sums)).json.rows.find(
        (row) => row.cells.no === "a",
      );
      // Kept as typed and marked in the cell itself (the row store's form).
      assert.deepEqual(kept.cells.days, { v: "about 12", bad: true });
      const q = await send(owner, "POST", path(sums, "/query"), {
        sum: "days",
      });
      assert.equal(q.status, 200, q.body);
      assert.equal(q.json.count, 3);
      assert.equal(q.json.sum.total, 12);
      assert.equal(q.json.sum.marked, 1);
    },
  );

  await t.test(
    "the cursor is bound to table, person and sort; tampered or foreign cursors are refused",
    async () => {
      const page = await list(owner, plain, "?limit=1&sort=no");
      assert.equal(page.status, 200, page.body);
      const cursor = page.json.nextCursor;
      assert.equal(typeof cursor, "string");
      const next = await list(
        owner,
        plain,
        `?limit=1&sort=no&after=${encodeURIComponent(cursor)}`,
      );
      assert.equal(next.status, 200, next.body);
      assert.notEqual(next.json.rows[0].id, page.json.rows[0].id);
      const flipped =
        cursor.slice(0, -2) +
        (cursor.at(-2) === "A" ? "B" : "A") +
        cursor.at(-1);
      refused(
        await list(
          owner,
          plain,
          `?limit=1&sort=no&after=${encodeURIComponent(flipped)}`,
        ),
        400,
        "invalid-cursor",
      );
      refused(
        await list(
          author,
          plain,
          `?limit=1&sort=no&after=${encodeURIComponent(cursor)}`,
        ),
        400,
        "invalid-cursor",
      );
      refused(
        await list(
          owner,
          plain,
          `?limit=1&sort=-no&after=${encodeURIComponent(cursor)}`,
        ),
        400,
        "invalid-cursor",
      );
      refused(
        await list(
          owner,
          ownRows,
          `?limit=1&sort=no&after=${encodeURIComponent(cursor)}`,
        ),
        400,
        "invalid-cursor",
      );
    },
  );

  await t.test(
    "a long text sort keeps every cursor small and pages without repeats",
    async () => {
      const long = await table("Long", { change: "contributors" });
      const stem = "\u00e9".repeat(3000);
      created(
        await add(
          owner,
          long,
          ["c", "a", "b"].map((end) => ({ no: `${stem}${end}` })),
        ),
      );
      const seen = [];
      let after = "";
      for (let n = 0; n < 4; n++) {
        const page = await list(owner, long, `?limit=1&sort=no${after}`);
        assert.equal(page.status, 200, page.body);
        seen.push(...page.json.rows.map((row) => row.id));
        const next = page.json.nextCursor;
        if (next === null) break;
        assert.ok(next.length <= 4096, String(next.length));
        after = `&after=${encodeURIComponent(next)}`;
      }
      assert.equal(seen.length, 3);
      assert.equal(new Set(seen).size, 3);
    },
  );

  await t.test(
    "a view's filter and sort apply; its hidden columns are display only",
    async () => {
      const viewed = await table("Viewed", { change: "contributors" });
      created(
        await add(owner, viewed, [
          { no: "a", days: 9 },
          { no: "b", days: 2 },
          { no: "c", days: 6 },
          { no: "d", days: "soon" },
        ]),
      );
      const page = await list(owner, viewed, "?view=late");
      assert.equal(page.status, 200, page.body);
      assert.deepEqual(
        page.json.rows.map((row) => [row.cells.no, row.cells.days]),
        [
          ["c", 6],
          ["a", 9],
        ],
      );
      assert.equal(page.json.marked, 1);
      assert.deepEqual(page.json.hiddenColumns, []);
      const q = await send(owner, "POST", path(viewed, "/query"), {
        view: "late",
        sum: "days",
      });
      assert.equal(q.status, 200, q.body);
      assert.equal(q.json.count, 2);
      assert.equal(q.json.sum.total, 15);
      refused(await list(owner, viewed, "?view=nope"), 400, "invalid-request");
    },
  );

  await t.test(
    "a cursor is bound to the table's head: a view sort changed between pages is 400 invalid-cursor, never a 500",
    async () => {
      const resorted = await table("Resorted", { change: "contributors" });
      created(
        await add(owner, resorted, [
          { no: "a", days: 9 },
          { no: "c", days: 6 },
          { no: "b", days: 7 },
        ]),
      );
      const first = await list(owner, resorted, "?view=late&limit=1");
      assert.equal(first.status, 200, first.body);
      assert.deepEqual(
        first.json.rows.map((row) => row.cells.no),
        ["c"],
      );
      const cursor = first.json.nextCursor;
      assert.equal(typeof cursor, "string");
      // The view now sorts by a number column: the cursor's text sort value
      // ("c") must never be compared against it.
      await w.store.transaction(async (tx) => {
        const doc = await tx.documents.get(resorted);
        await tx.documents.append({
          documentId: resorted,
          expectedHeadRevisionId: doc.headRevisionId,
          expectedVersion: doc.version,
          revision: {
            sourceBytes: Buffer.from(
              tableText({ change: "contributors" }).replace(
                "sort: { key: no, desc: true }",
                "sort: { key: days }",
              ),
            ),
            reviewBasePublicationId: doc.publicationId ?? null,
            actorId: owner.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: {
            actorId: owner.actor.id,
            action: "table-rows-api.fixture",
            requestId: randomUUID(),
          },
        });
      });
      refused(
        await list(
          owner,
          resorted,
          `?view=late&limit=1&after=${encodeURIComponent(cursor)}`,
        ),
        400,
        "invalid-cursor",
      );
    },
  );

  await t.test(
    "a cursor is bound to the policy: a policy change between pages is 400 invalid-cursor",
    async () => {
      const paged = await table("Paged", { change: "contributors" });
      created(
        await add(owner, paged, [
          { no: "a", days: 9 },
          { no: "c", days: 6 },
          { no: "b", days: 7 },
        ]),
      );
      const first = await list(owner, paged, "?view=late&limit=1");
      assert.equal(first.status, 200, first.body);
      const next = first.json.nextCursor;
      const ok = await list(
        owner,
        paged,
        `?view=late&limit=1&after=${encodeURIComponent(next)}`,
      );
      assert.equal(ok.status, 200, ok.body);
      assert.deepEqual(
        [...first.json.rows, ...ok.json.rows].map((row) => row.cells.no),
        ["c", "b"],
      );
      // A grant to someone else is a policy change (the epoch moves).
      await assetReader(paged, await w.employee("Bystander"));
      refused(
        await list(
          owner,
          paged,
          `?view=late&limit=1&after=${encodeURIComponent(next)}`,
        ),
        400,
        "invalid-cursor",
      );
    },
  );

  await t.test(
    "mixed-case column keys and a view id with capitals and an underscore, as the table format allows: written, changed, filtered, sorted, summed and grouped",
    async () => {
      const made = await w.store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: w.brand.id,
          ownerId: owner.actor.id,
          title: "Mixed case",
          kind: "table",
          visibility: "shared",
          revision: {
            sourceBytes: Buffer.from(`table: 1
title: Mixed case
one: task
columns:
  - { key: dueDate, label: Due, type: date }
  - { key: Hours, label: Hours, type: number }
  - { key: teamName, label: Team, type: text }
rows: { change: contributors }
views:
  - { id: all, name: All tasks, kind: grid }
  - id: Late_Tasks
    name: Long tasks, latest first
    kind: grid
    filters: [{ key: Hours, op: above, value: "3" }]
    sort: { key: dueDate, desc: true }
`),
            actorId: owner.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: {
            actorId: owner.actor.id,
            action: "table-rows-api.fixture",
            requestId: randomUUID(),
          },
        }),
      );
      const mixed = made.document?.id ?? made.id;
      const res = await add(owner, mixed, [
        { dueDate: "2027-01-05", Hours: 3, teamName: "Red" },
        { dueDate: "2027-02-01", Hours: 4, teamName: "Blue" },
        { dueDate: "2027-03-01", Hours: 5, teamName: "Blue" },
      ]);
      assert.equal(res.status, 201, res.body);
      const [january] = res.json.rows.map((row) => row.id);
      const filter = encodeURIComponent(
        JSON.stringify([{ key: "dueDate", op: "gt", value: "2027-01-10" }]),
      );
      const page = await list(owner, mixed, `?filter=${filter}&sort=-Hours`);
      assert.equal(page.status, 200, page.body);
      assert.deepEqual(
        page.json.rows.map((row) => row.cells.Hours),
        [5, 4],
      );
      const dates = async () => {
        const viewed = await list(owner, mixed, "?view=Late_Tasks");
        assert.equal(viewed.status, 200, viewed.body);
        return viewed.json.rows.map((row) => row.cells.dueDate);
      };
      const grouped = async () => {
        const q = await send(owner, "POST", path(mixed, "/query"), {
          view: "Late_Tasks",
          sum: "Hours",
          groupBy: "teamName",
        });
        assert.equal(q.status, 200, q.body);
        return [q.json.count, q.json.sum.groups];
      };
      // The view's filter (Hours above 3) and sort (dueDate, latest first).
      assert.deepEqual(await dates(), ["2027-03-01", "2027-02-01"]);
      assert.deepEqual(await grouped(), [
        2,
        [{ value: "Blue", total: 9, n: 2, marked: 0 }],
      ]);
      // A change of a mixed-case cell brings January into the view.
      const version = (await list(owner, mixed)).json.rows.find(
        (row) => row.id === january,
      ).version;
      const changed = await send(owner, "PATCH", path(mixed), {
        rows: [{ rowId: january, version, cells: { Hours: 6 } }],
      });
      assert.equal(changed.status, 200, changed.body);
      assert.deepEqual(await dates(), [
        "2027-03-01",
        "2027-02-01",
        "2027-01-05",
      ]);
      const [count, groups] = await grouped();
      assert.equal(count, 3);
      assert.deepEqual(
        groups.sort((a, b) => a.value.localeCompare(b.value)),
        [
          { value: "Blue", total: 9, n: 2, marked: 0 },
          { value: "Red", total: 6, n: 1, marked: 0 },
        ],
      );
    },
  );

  /**
   * The store as the move to Public leaves it: whoever opens the document there, its keepers
   * included, does not get the private answers in it (DG-590).
   */
  const keptBack = (documentId) =>
    w.db.query("UPDATE table_stores SET history_from=1 WHERE document_id=$1", [
      documentId,
    ]);

  await t.test(
    "a private form answer one does not see is absent to change and delete: answered as a row that does not exist, never its cells",
    async () => {
      const answers = await table("Answers", { change: "contributors" });
      created(await add(owner, answers, [{ no: "open" }]));
      const store = (
        await w.db.query("SELECT id FROM table_stores WHERE document_id=$1", [
          answers,
        ])
      ).rows[0].id;
      // No form writes yet (DG-584 has none): the private answer is put
      // in place as a form would leave it.
      const secret = randomUUID();
      await w.db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
         VALUES ($1, $2, 1000, '{"no":"SECRET-ANSWER"}'::jsonb, $3, $3, true)`,
        [store, secret, owner.actor.id],
      );
      await keptBack(answers);
      const missing = randomUUID();
      const patch = (rowId, version) =>
        send(owner, "PATCH", path(answers), {
          rows: [{ rowId, version, cells: { no: "X" } }],
        });
      const absent = (res, id) => {
        refused(res, 409, "cell-changed");
        assert.ok(!res.body.includes("SECRET-ANSWER"), res.body);
        assert.deepEqual(res.json.rows, [
          { id, found: false, version: null, cells: { no: null }, authors: {} },
        ]);
      };
      // A stale version and the current one: both as for a missing row.
      absent(await patch(secret, 2), secret);
      absent(await patch(secret, 1), secret);
      absent(await patch(missing, 1), missing);
      for (const version of [undefined, 1, 2]) {
        const res = await send(owner, "DELETE", path(answers), {
          rows: [{ rowId: secret, ...(version ? { version } : {}) }],
        });
        assert.equal(res.status, 200, res.body);
        assert.ok(!res.body.includes("SECRET-ANSWER"), res.body);
        assert.equal(res.json.deleted, 0, res.body);
      }
      const kept = await w.db.query(
        "SELECT cells, version FROM table_rows WHERE store_id=$1 AND id=$2",
        [store, secret],
      );
      assert.deepEqual(kept.rows, [
        { cells: { no: "SECRET-ANSWER" }, version: 1 },
      ]);
    },
  );

  await t.test(
    "a limit is an operator setting: going over it is 429 capacity-exceeded naming it",
    async () => {
      const full = await table("Full", { change: "contributors" });
      const rows = Array.from({ length: MAX_ROWS + 1 }, (_, i) => ({
        no: `N-${i}`,
      }));
      const res = await add(owner, full, rows);
      refused(res, 429, "capacity-exceeded");
      assert.equal(res.json.limit, "rowsPerTable");
      assert.equal(res.json.max, MAX_ROWS);
    },
  );

  await t.test("two first writes to a new table share one store", async () => {
    const fresh = await table("Race", { change: "contributors" });
    const both = await Promise.all([
      add(owner, fresh, [{ no: "R-a" }]),
      add(author, fresh, [{ no: "R-b" }]),
    ]);
    for (const res of both) assert.equal(res.status, 201, res.body);
    const stores = await w.db.query(
      "SELECT count(*)::int AS n FROM table_stores WHERE document_id=$1",
      [fresh],
    );
    assert.equal(stores.rows[0].n, 1);
    assert.equal((await list(owner, fresh)).json.rows.length, 2);
  });

  /** Puts a private form answer (no form writes yet) or a formula cell in place. */
  const storeOf = async (documentId) =>
    (
      await w.db.query("SELECT id FROM table_stores WHERE document_id=$1", [
        documentId,
      ])
    ).rows[0].id;
  const putRow = async (documentId, cells, privateAnswer) => {
    const id = randomUUID();
    await w.db.query(
      `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by, private_answer)
       VALUES ($1, $2, 5000, $3::jsonb, $4, $4, $5)`,
      [
        await storeOf(documentId),
        id,
        JSON.stringify(cells),
        owner.actor.id,
        privateAnswer,
      ],
    );
    return id;
  };
  const rangesOf = async (who, id, body = {}) => {
    const q = await send(who, "POST", path(id, "/query"), {
      ranges: true,
      ...body,
    });
    assert.equal(q.status, 200, q.body);
    return q.json;
  };

  await t.test(
    "query ranges: lowest and highest number and date, unmarked and non-empty, a private answer only for who sees it",
    async () => {
      const stock = await table(
        "Ranged",
        { change: "contributors" },
        datedText({ change: "contributors" }),
      );
      created(
        await add(owner, stock, [
          { no: "a", days: 5, due: "2026-03-01" },
          { no: "b", days: "about 12", due: "2026-01-15" },
          { no: "c", days: -2 },
          { no: "d", due: "sometime" },
          { no: "e" },
        ]),
      );
      await putRow(stock, { no: "p", days: 999, due: "2030-01-01" }, true);
      const withIt = await rangesOf(owner, stock);
      assert.equal(withIt.count, 6);
      assert.deepEqual(withIt.ranges, {
        days: { min: -2, max: 999 },
        due: { min: "2026-01-15", max: "2030-01-01" },
      });
      await keptBack(stock);
      const all = await rangesOf(owner, stock);
      assert.equal(all.count, 5);
      assert.deepEqual(all.ranges, {
        days: { min: -2, max: 5 },
        due: { min: "2026-01-15", max: "2026-03-01" },
      });
      // A view's filter applies as it does to a sum: only "a" is above 4.
      const late = await rangesOf(owner, stock, { view: "late" });
      assert.equal(late.count, 1);
      assert.deepEqual(late.ranges, {
        days: { min: 5, max: 5 },
        due: { min: "2026-03-01", max: "2026-03-01" },
      });
      // Nothing matches: a column with no value is left out.
      const none = await rangesOf(owner, stock, {
        filter: [{ key: "days", op: "gt", value: "100" }],
      });
      assert.equal(none.count, 0);
      assert.deepEqual(none.ranges, {});
      // An asset Reader reads them as rows are read.
      await assetReader(stock, reader);
      assert.deepEqual((await rangesOf(reader, stock)).ranges, all.ranges);
      for (const body of [
        { ranges: true, sum: "days" },
        { ranges: true, sum: "days", groupBy: "no" },
        { ranges: "yes" },
      ])
        refused(
          await send(owner, "POST", path(stock, "/query"), body),
          400,
          "invalid-request",
        );
      refused(
        await send(stranger, "POST", path(stock, "/query"), { ranges: true }),
        404,
        "not-found",
      );
      const empty = await table("Unranged", { change: "contributors" });
      assert.deepEqual((await rangesOf(owner, empty)).ranges, {});
    },
  );

  const find = (who, text, limit) =>
    rowServices.findRows({
      actor: who.actor,
      text,
      ...(limit === undefined ? {} : { limit }),
    });

  await t.test(
    "a folder Reader of a published table whose head is the publication reads no rows: 404 until DG-588",
    async () => {
      const settings = { change: "contributors" };
      const pub = await table("Rows of a publication", settings);
      created(await add(owner, pub, [{ no: "NUMBAT-pub" }]));
      const pubReader = await w.employee("Publication reader");
      await w.grant(w.brand, pubReader, "reader");
      await w.publish(pub, tableText(settings));
      const {
        rows: [heads],
      } = await w.db.query(
        "SELECT d.head_revision_id AS head, p.revision_id AS published FROM documents d JOIN publications p ON p.id = d.publication_id WHERE d.id = $1",
        [pub],
      );
      assert.equal(heads.head, heads.published, "the head is the publication");
      // Draft access reads them; the publication's Reader gets a missing table.
      assert.equal((await list(owner, pub)).status, 200);
      refused(await list(pubReader, pub), 404, "not-found");
      refused(
        await send(pubReader, "POST", path(pub, "/query"), { ranges: true }),
        404,
        "not-found",
      );
      refused(await add(pubReader, pub, [{ no: "x" }]), 404, "not-found");
      assert.deepEqual(await find(pubReader, "numbat"), {
        rows: [],
        truncated: false,
      });
    },
  );

  await t.test(
    "findRows: a scan out of time answers the rows found so far, truncated",
    async () => {
      const slow = await table("Find slow", { change: "contributors" });
      created(await add(owner, slow, [{ no: "WOMBAT-slow" }]));
      const fast = await table("Find fast", { change: "contributors" });
      created(await add(owner, fast, [{ no: "WOMBAT-fast" }]));
      // The fast table changed last, so it is scanned first; the slow one
      // outlasts the scan's statement timeout.
      findHook = async (tx, { documentId }) => {
        if (documentId === slow) await tx.query("SELECT pg_sleep(10)");
      };
      const began = Date.now();
      let answer;
      try {
        answer = await find(owner, "wombat");
      } finally {
        findHook = null;
      }
      assert.ok(Date.now() - began < 8000, "bounded by the scan's time");
      assert.deepEqual(
        answer.rows.map((row) => [row.documentId, row.snippet]),
        [[fast, "WOMBAT-fast"]],
      );
      assert.equal(answer.truncated, true);
      // Without the delay both are found and the answer is whole.
      const whole = await find(owner, "wombat");
      assert.equal(whole.rows.length, 2);
      assert.equal(whole.truncated, false);
    },
  );

  await t.test(
    "findRows: a table too heavy to decide is skipped, the others are still searched, truncated",
    async () => {
      // Scanned newest change first: newer, then heavy, then older.
      const older = await table("Find older", { change: "contributors" });
      created(await add(owner, older, [{ no: "WALLABY-older" }]));
      const heavy = await table("Find heavy", { change: "contributors" });
      created(await add(owner, heavy, [{ no: "WALLABY-heavy" }]));
      const newer = await table("Find newer", { change: "contributors" });
      created(await add(owner, newer, [{ no: "WALLABY-newer" }]));
      // The policy's own capacity-exceeded, as requireDecision answers it, for one table only.
      decideHook = (facts, actor, now, action, resource) => {
        if (resource?.id === heavy)
          throw new StoreError("unavailable", {
            cause: { name: "PolicyDecision", code: "capacity-exceeded" },
          });
      };
      let answer;
      try {
        answer = await find(owner, "wallaby");
      } finally {
        decideHook = null;
      }
      assert.deepEqual(
        answer.rows.map((row) => row.snippet).sort(),
        ["WALLABY-newer", "WALLABY-older"],
        "the tables scanned before and after the heavy one are both searched",
      );
      assert.equal(answer.truncated, true);
      // Decided as usual, all three are found and the answer is whole.
      const whole = await find(owner, "wallaby");
      assert.equal(whole.rows.length, 3);
      assert.equal(whole.truncated, false);
    },
  );

  await t.test(
    "findRows: never a table its person may not read now",
    async () => {
      assert.ok(rowServices, "the composed service");
      const settings = { change: "contributors" };
      const pub = await table("Find published", settings);
      created(await add(owner, pub, [{ no: "OKAPI-pub" }]));
      // A folder Reader sees only the publication (its rows reach them with
      // DG-588), someone without a grant nothing: no table matches for them.
      const folderReader = await w.employee("Folder reader");
      await w.grant(w.brand, folderReader, "reader");
      // The head is the author's own revision, as review requires.
      await w.publish(pub, tableText(settings));
      for (const who of [stranger, folderReader])
        assert.deepEqual(await find(who, "okapi"), {
          rows: [],
          truncated: false,
        });
      // A Reader through the table's own grant reads its rows, so finds them.
      const asset = await w.employee("Asset finder");
      await assetReader(pub, asset);
      for (const who of [asset, owner])
        assert.deepEqual(
          (await find(who, "okapi")).rows.map((row) => [
            row.documentId,
            row.snippet,
          ]),
          [[pub, "OKAPI-pub"]],
        );
    },
  );

  await t.test(
    "findRows: a private answer only for who sees it, never a hidden column",
    async () => {
      const shared = await table(
        "Find shared",
        { change: "contributors" },
        datedText({ change: "contributors" }),
      );
      created(await add(owner, shared, [{ no: "ORCA-open" }]));
      const secret = await putRow(shared, { no: "ORCA-secret" }, true);
      // A formula cell the rows API never shows (written as if stored).
      const formula = await putRow(
        shared,
        { no: "plain", calc: "ORCA-calc" },
        false,
      );
      assert.deepEqual(
        (await find(owner, "orca")).rows.map((row) => row.snippet).sort(),
        ["ORCA-open", "ORCA-secret"],
      );
      await keptBack(shared);
      const answer = await find(owner, "orca");
      assert.deepEqual(
        answer.rows.map((row) => [row.documentId, row.title, row.snippet]),
        [[shared, "Find shared", "ORCA-open"]],
      );
      assert.equal(answer.truncated, false);
      const raw = JSON.stringify(answer);
      assert.ok(!raw.includes(secret) && !raw.includes("ORCA-secret"), raw);
      assert.ok(!raw.includes(formula) && !raw.includes("ORCA-calc"), raw);
    },
  );

  await t.test(
    "findRows: case-insensitive, wildcards literal, a short snippet, a bounded answer",
    async () => {
      const many = await table("Find many", { change: "contributors" });
      const long = `${"x".repeat(200)} KIWI-long ${"y".repeat(200)}`;
      created(
        await add(owner, many, [
          ...Array.from({ length: 24 }, (_, i) => ({ no: `Kiwi-${i}` })),
          { no: "100% kiwi" },
          { no: long },
          { no: "m", days: "about kiwi" },
        ]),
      );
      const ten = await find(owner, "  KIWI ");
      assert.equal(ten.rows.length, 10, "ten by default");
      assert.equal(ten.truncated, true);
      const most = await find(owner, "kiwi", 20);
      assert.equal(most.rows.length, 20);
      assert.equal(most.truncated, true);
      const percent = await find(owner, "0% k");
      assert.deepEqual(
        percent.rows.map((row) => row.snippet),
        ["100% kiwi"],
      );
      assert.deepEqual((await find(owner, "%%")).rows, [], "% is literal");
      assert.deepEqual((await find(owner, "_i")).rows, [], "_ is literal");
      const snip = (await find(owner, "kiwi-long")).rows;
      assert.equal(snip.length, 1);
      assert.ok(snip[0].snippet.includes("KIWI-long"), snip[0].snippet);
      assert.ok([...snip[0].snippet].length <= 120, snip[0].snippet);
      // A marked value is kept as typed, so it is found.
      const marked = await find(owner, "about kiwi");
      assert.equal(marked.rows.length, 1);
      assert.equal(marked.truncated, false);
      for (const [text, limit, reason] of [
        ["k", undefined, "text"],
        [" k ", undefined, "text"],
        ["k".repeat(201), undefined, "text"],
        [7, undefined, "text"],
        ["kiwi", 0, "limit"],
        ["kiwi", 21, "limit"],
        ["kiwi", 2.5, "limit"],
      ])
        await assert.rejects(find(owner, text, limit), (error) => {
          assert.equal(error.code, "invalid-input");
          assert.equal(error.details?.reason, reason);
          return true;
        });
    },
  );

  await t.test(
    "findRows searches the 50 most recently changed tables and says so",
    async () => {
      const old = await table("Find old", { change: "contributors" });
      created(await add(owner, old, [{ no: "QUOKKA" }]));
      assert.equal((await find(owner, "quokka")).rows.length, 1);
      for (let i = 0; i < 50; i += 1) {
        const newer = await table(`Find newer ${i}`, {
          change: "contributors",
        });
        created(await add(owner, newer, [{ no: `n-${i}` }]));
      }
      assert.deepEqual(await find(owner, "quokka"), {
        rows: [],
        truncated: true,
      });
    },
  );

  // DG-585 (lead call 2026-12-20): a choice rename in a definition save
  // (`renameOptions`) rewrites the rows holding the old word in the save's
  // own transaction (content-services.mjs execute, then
  // table-row-services.mjs renameChoiceCells).
  // Revert note: drop the renameTableOptions call from content-services
  // execute and the first rename leaves A and C on "In progress" (the rows
  // and view assertions fail); drop the throw in the decide seam's branch
  // and the all-or-nothing case saves the definition alone.
  await t.test(
    "a choice rename carries the rows in the definition's save, all or nothing; a reader is refused",
    async () => {
      const stagesText = `table: 1
title: Stages
one: task
columns:
  - { key: no, label: No, type: text }
  - { key: stage, label: Stage, type: choice, options: [Open, In progress, Done] }
rows: {"change":"contributors"}
views:
  - { id: all, name: All, kind: grid }
  - { id: doing, name: Doing, kind: grid, filters: [{ key: stage, op: is, value: In progress }] }
`;
      const id = await table("Stages", null, stagesText);
      await assetReader(id, reader);
      created(
        await add(owner, id, [
          { no: "A", stage: "In progress" },
          { no: "B", stage: "Open" },
          { no: "C", stage: "In progress" },
        ]),
      );
      const head = async () => {
        const res = await w.get(owner, `/api/v1/documents/${id}`);
        assert.equal(res.status, 200, res.body);
        return { revision: res.json.headRevisionId, etag: res.headers.etag };
      };
      const stages = async (query = "") =>
        Object.fromEntries(
          (await list(owner, id, query)).json.rows.map((row) => [
            row.cells.no,
            row.cells.stage,
          ]),
        );
      const rename = async (who, yaml, from, to) => {
        const at = await head();
        return send(
          who,
          "POST",
          `/api/v1/documents/${id}/revisions`,
          {
            expectedRevisionId: at.revision,
            yaml,
            schemaVersion: "1",
            summary: "Rename",
            renameOptions: [{ key: "stage", from, to }],
          },
          { "If-Match": at.etag },
        );
      };
      const renamed = defineTable(stagesText, [
        { op: "renameOption", key: "stage", from: "In progress", to: "Doing" },
      ]).yaml;
      const before = await head();

      // A reader may not change the definition, so no row changes either.
      const byReader = await rename(reader, renamed, "In progress", "Doing");
      assert.ok([403, 404].includes(byReader.status), byReader.body);
      assert.equal((await head()).revision, before.revision);

      // A rename the head does not allow is refused before anything is written.
      refused(
        await rename(owner, renamed, "Started", "Doing"),
        400,
        "invalid-request",
      );

      // The row write refused inside the save: the definition is not saved either.
      decideHook = (...args) => {
        if (args[3] === "table.rows.write") throw new StoreError("forbidden");
      };
      try {
        const failed = await rename(owner, renamed, "In progress", "Doing");
        assert.equal(failed.status, 403, failed.body);
      } finally {
        decideHook = null;
      }
      assert.equal((await head()).revision, before.revision);
      assert.deepEqual(await stages(), {
        A: "In progress",
        B: "Open",
        C: "In progress",
      });

      // The rename: the definition and the rows together; the view follows.
      const saved = await rename(owner, renamed, "In progress", "Doing");
      assert.ok(saved.status < 300, saved.body);
      assert.notEqual((await head()).revision, before.revision);
      assert.deepEqual(await stages(), { A: "Doing", B: "Open", C: "Doing" });
      assert.deepEqual(Object.keys(await stages("?view=doing")).sort(), [
        "A",
        "C",
      ]);
      const rows = (await list(owner, id)).json.rows;
      for (const row of rows)
        assert.equal(row.version, row.cells.no === "B" ? 1 : 2, row.cells.no);

      // The card's Undo: the inverse rename on the new head brings the word back.
      const back = defineTable(renamed, [
        { op: "renameOption", key: "stage", from: "Doing", to: "In progress" },
      ]).yaml;
      const undone = await rename(owner, back, "Doing", "In progress");
      assert.ok(undone.status < 300, undone.body);
      assert.deepEqual(await stages(), {
        A: "In progress",
        B: "Open",
        C: "In progress",
      });

      // Two renames chained on one column in one save (MCP may send them): the rows get the
      // final word, never the passing one, which the saved text no longer lists.
      // Revert note: write `to` instead of the final word in renameChoiceCells and A and C are
      // left on "Doing", marked as no option of the column.
      const chained = defineTable(back, [
        { op: "renameOption", key: "stage", from: "In progress", to: "Doing" },
        { op: "renameOption", key: "stage", from: "Doing", to: "Busy" },
      ]).yaml;
      const at = await head();
      const chain = await send(
        owner,
        "POST",
        `/api/v1/documents/${id}/revisions`,
        {
          expectedRevisionId: at.revision,
          yaml: chained,
          schemaVersion: "1",
          summary: "Rename twice",
          renameOptions: [
            { key: "stage", from: "In progress", to: "Doing" },
            { key: "stage", from: "Doing", to: "Busy" },
          ],
        },
        { "If-Match": at.etag },
      );
      assert.ok(chain.status < 300, chain.body);
      assert.deepEqual(await stages(), { A: "Busy", B: "Open", C: "Busy" });
      const after = (await list(owner, id)).json;
      assert.equal(after.marked ?? 0, 0, JSON.stringify(after.marked));

      // Two options swapped in one save through a passing word (MCP may send it): each row
      // moves from the word it held before the save, so the two options never merge.
      // Revert note: read each rename's rows after the earlier renames are written (one SELECT
      // per rename on `from`) and "Busy" to "Open" also picks up B, already moved from "Open",
      // so every row ends on "Open": A, B and C all "Open".
      const swapped = defineTable(chained, [
        { op: "renameOption", key: "stage", from: "Open", to: "Swap" },
        { op: "renameOption", key: "stage", from: "Busy", to: "Open" },
        { op: "renameOption", key: "stage", from: "Swap", to: "Busy" },
      ]).yaml;
      const swapAt = await head();
      const swap = await send(
        owner,
        "POST",
        `/api/v1/documents/${id}/revisions`,
        {
          expectedRevisionId: swapAt.revision,
          yaml: swapped,
          schemaVersion: "1",
          summary: "Swap",
          renameOptions: [
            { key: "stage", from: "Open", to: "Swap" },
            { key: "stage", from: "Busy", to: "Open" },
            { key: "stage", from: "Swap", to: "Busy" },
          ],
        },
        { "If-Match": swapAt.etag },
      );
      assert.ok(swap.status < 300, swap.body);
      assert.deepEqual(await stages(), { A: "Open", B: "Busy", C: "Open" });
      const settled = (await list(owner, id)).json;
      assert.equal(settled.marked ?? 0, 0, JSON.stringify(settled.marked));

      // More rows than one save may rename (`rowsPerRestore`, as a table restore): 429
      // capacity-exceeded, and neither the definition nor a row changed.
      // Pins the refusal built at 5ab91ab07 (not fail-first): drop the limit check in
      // renameChoiceCells and the save renames A and C.
      const overAt = await head();
      rowsPerRestore = 1;
      let over;
      try {
        over = await send(
          owner,
          "POST",
          `/api/v1/documents/${id}/revisions`,
          {
            expectedRevisionId: overAt.revision,
            yaml: defineTable(swapped, [
              { op: "renameOption", key: "stage", from: "Open", to: "Opened" },
            ]).yaml,
            schemaVersion: "1",
            summary: "Rename too many",
            renameOptions: [{ key: "stage", from: "Open", to: "Opened" }],
          },
          { "If-Match": overAt.etag },
        );
      } finally {
        rowsPerRestore = null;
      }
      refused(over, 429, "capacity-exceeded");
      assert.equal((await head()).revision, overAt.revision);
      assert.deepEqual(await stages(), { A: "Open", B: "Busy", C: "Open" });
    },
  );

  // DG-585 (gap G1): `GET /rows?ids=` reads again the rows a write touched,
  // so a formula cell follows the edit. Revert note: without `ids` in the
  // route's pageQuery every read by id is 400 (an unknown query key), so the
  // first assertion fails; without `r.id = ANY(...)` in readPage the page
  // holds every row; without the row services' `ids` the list ignores it and
  // answers all rows and unsortableColumns.
  await t.test(
    "rows by id: exactly the rows named, their formula cells after a write; private answers one does not see and unknown ids left out; rows.own reads as a page reads; alone and at most 100",
    async () => {
      const doc = await table(
        "By id",
        { change: "contributors" },
        datedText({ change: "contributors" }),
      );
      await assetReader(doc, reader);
      const made = await add(author, doc, [
        { no: "I-1", days: 3 },
        { no: "I-2", days: 4 },
        { no: "I-3", days: 5 },
      ]);
      assert.equal(made.status, 201, made.body);
      const [one, two, three] = made.json.rows;
      const secret = await putRow(doc, { no: "I-secret", days: 1 }, true);
      const byIds = (who, id, ids, extra = "") =>
        list(who, id, `?ids=${ids.join(",")}${extra}`);
      const idsOf = (res) => res.json.rows.map((row) => row.id);

      // Exactly the rows named, in the table's order; a repeated id once.
      const page = await byIds(reader, doc, [three.id, one.id, three.id]);
      assert.equal(page.status, 200, page.body);
      assert.deepEqual(idsOf(page), [one.id, three.id]);
      assert.equal(page.json.nextCursor, null);
      assert.equal(page.json.unsortableColumns, undefined);
      assert.equal(page.json.rows[0].cells.calc, 6);

      // A write answers only the version; the read by id (any case) brings
      // the formula cell's new value and the new version.
      const patched = await send(author, "PATCH", path(doc), {
        rows: [{ rowId: one.id, version: one.version, cells: { days: 7 } }],
      });
      assert.equal(patched.status, 200, patched.body);
      const after = await byIds(reader, doc, [one.id.toUpperCase()]);
      assert.equal(after.status, 200, after.body);
      assert.deepEqual(
        after.json.rows.map((row) => [
          row.id,
          row.version,
          row.cells.days,
          row.cells.calc,
        ]),
        [[one.id, patched.json.rows[0].version, 7, 14]],
      );

      // Whoever reads the draft sees the answer, by its id too.
      assert.deepEqual(idsOf(await byIds(reader, doc, [secret])), [secret]);
      await keptBack(doc);
      // A private answer they do not see and an id the table does not hold are left out
      // without saying so, for a reader and for the owner, as a page does.
      for (const who of [reader, owner]) {
        const some = await byIds(who, doc, [secret, randomUUID(), two.id]);
        assert.equal(some.status, 200, some.body);
        assert.deepEqual(idsOf(some), [two.id]);
        assert.ok(!some.body.includes("I-secret"), some.body);
        assert.ok(!some.body.includes(secret), some.body);
      }
      // A row of another table is not this table's.
      const other = await table("By id other", { change: "contributors" });
      const [elsewhere] = created(await add(owner, other, [{ no: "I-x" }]));
      assert.deepEqual(idsOf(await byIds(owner, doc, [elsewhere])), []);
      // Someone who may not read the table: 404, as a page.
      refused(await byIds(stranger, doc, [one.id]), 404, "not-found");

      // rows.own limits writes, not reads: a contributor reads by id what a
      // page shows them, someone else's row included.
      const [theirs] = created(await add(owner, ownRows, [{ no: "I-own-o" }]));
      const [mine] = created(await add(author, ownRows, [{ no: "I-own-a" }]));
      const own = await byIds(author, ownRows, [theirs, mine]);
      assert.equal(own.status, 200, own.body);
      const shown = idsOf(await list(author, ownRows, "?limit=200"));
      assert.deepEqual(
        idsOf(own),
        shown.filter((id) => id === theirs || id === mine),
      );
      assert.equal(idsOf(own).length, 2);

      // Alone, and at most 100.
      refused(
        await byIds(
          reader,
          doc,
          Array.from({ length: 101 }, () => randomUUID()),
        ),
        400,
        "invalid-request",
      );
      const hundred = await byIds(reader, doc, [
        ...Array.from({ length: 99 }, () => randomUUID()),
        two.id,
      ]);
      assert.equal(hundred.status, 200, hundred.body);
      assert.deepEqual(idsOf(hundred), [two.id]);
      for (const extra of [
        "&view=all",
        "&sort=no",
        "&limit=5",
        "&after=abc",
        `&filter=${encodeURIComponent('[{"key":"no","op":"is","value":"I-1"}]')}`,
      ])
        refused(
          await byIds(reader, doc, [one.id], extra),
          400,
          "invalid-request",
        );
      refused(await list(reader, doc, "?ids="), 400, "invalid-request");
      refused(
        await list(reader, doc, `?ids=${one.id},nope`),
        400,
        "invalid-request",
      );
    },
  );
});
