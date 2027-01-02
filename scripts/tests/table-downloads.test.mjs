/**
 * DG-591: what a file made of a table or a workbook may hold
 * (server/managed/table-downloads.mjs) over a recording database double, on
 * the policy fixture's real decisions: the plan and its rows take one
 * decision; a customer file leaves out internal columns, everything worked
 * out from them at any distance and across tables, their colours, and
 * private answers; the download switch of the topmost document counts on
 * every call, so on every page; a published table's reader gets the
 * published state; the switch is changed by an owner only, never on a table
 * inside another document; a download's record keeps the server's own plan.
 *
 * The double answers each statement by its text and keeps the rows it was
 * given; the SQL itself is proven by
 * scripts/integration/managed-table-downloads.test.mjs.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import test from "node:test";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { storeError } from "../../server/managed/store-errors.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { ownedRefusal } from "../../server/managed/owned-charts.mjs";
import {
  createTableDownloadServices,
  downloadInput,
  fileNameOf,
  formulaWords,
  topmostOf,
} from "../../server/managed/table-downloads.mjs";
import {
  createExportRecords,
  downloadRecordInput,
} from "../../server/managed/export-records.mjs";
import {
  tableDownloadError,
  tableDownloadRoutes,
  tableDownloadsAdapter,
} from "../../server/managed/routes/table-downloads.mjs";
import {
  exportRecordError,
  exportRecordRoutes,
  exportRecordsAdapter,
} from "../../server/managed/routes/export-records.mjs";
import { COOKIE_NAMES } from "../../server/managed/routes/transport.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
/** An internal rate; never in a customer's plan or rows. */
const SECRET = 1450;
const PRIVATE_NAME = "Private Pat";

const tableText = (title, columns, { views = [], colours = [] } = {}) =>
  `table: 1
title: ${title}
one: row
columns:
${columns.map((column) => `  - { ${column} }`).join("\n")}
views:
  - { id: all, name: All, kind: grid }
${views.map((view) => `  - { ${view} }\n`).join("")}${
    colours.length
      ? `colours:\n${colours.map((rule) => `  - { ${rule} }\n`).join("")}`
      : ""
  }`;

const suppliersText = tableText("Suppliers", [
  "key: name, label: Name, type: text",
  "key: rate, label: Purchase rate, type: number, internal: true",
  "key: city, label: City, type: text",
]);
const workColumns = (suppliers) => [
  "key: no, label: Job, type: text",
  "key: days, label: Days, type: number, total: sum",
  "key: cost, label: Cost, type: number, internal: true",
  `key: sup, label: Supplier, type: link, table: ws/${suppliers}`,
  "key: srate, label: Supplier rate, type: lookup, via: sup, column: rate",
  "key: city, label: Supplier city, type: lookup, via: sup, column: city",
  'key: price, label: Price, type: formula, formula: "{days} * 100"',
  'key: margin, label: Margin, type: formula, formula: "{price} - {cost}"',
  'key: share, label: Share, type: formula, formula: "{margin} / {price}"',
  'key: total, label: Total, type: formula, formula: "{srate} * {days}"',
  "key: lead, label: Lead, type: person",
];
const workText = (suppliers, options) =>
  tableText("Work", workColumns(suppliers), options);

const BODY = { format: "xlsx", columns: "all", audience: "customer" };
const internal = { ...BODY, audience: "internal" };

/**
 * `tables(ids)` answers `{ [name]: { text, published?, folder?, parent?,
 * rows?, copies? } }`; `switches` is the download switch a document was given,
 * `copies` what its publication shows of other tables, `{ of, columns }` each.
 * `inPublic` are the texts, newest first, of the document in Public that holds
 * the rows of that table, a draft. `moved` is that document in Public itself.
 */
function world(
  tables,
  { switches = {}, withheld = [], namesPrivate = [] } = {},
) {
  const f = fixture();
  const ids = new Proxy(
    {},
    { get: (all, name) => (all[name] ??= randomUUID()) },
  );
  const given = tables(ids);
  const texts = new Map();
  const docs = {};
  const base = f.facts.documents.shared;
  for (const [name, one] of Object.entries(given)) {
    const id = ids[name];
    const head = randomUUID();
    docs[id] = { ...one, name, store: randomUUID(), head };
    if (one.inPublic) {
      docs[id].home = randomUUID();
      docs[id].versions = one.inPublic.map((text) => {
        const version = { id: randomUUID(), text };
        texts.set(version.id, text);
        return version;
      });
    }
    f.facts.documents[id] = {
      ...structuredClone(base),
      id,
      title: one.title ?? name,
      kind: one.kind ?? "table",
      headRevisionId: head,
      publicationId: null,
      ...(one.inPublic ? { publishedAs: docs[id].home } : {}),
      folderId: one.folder ?? "team",
      ...(one.parent ? { parentDocumentId: ids[one.parent] } : {}),
      ...(one.folder === "restricted"
        ? { ownerId: "restricted-owner", authorId: "restricted-owner" }
        : {}),
    };
    f.facts.revisions[head] = {
      ...structuredClone(f.facts.revisions.draft),
      id: head,
      documentId: id,
      reviewBasePublicationId: null,
    };
    f.facts.history[id] = [head];
    if (one.text) texts.set(head, one.text);
    if (one.published) {
      const [rev, pub, proposal] = [randomUUID(), randomUUID(), randomUUID()];
      f.facts.revisions[rev] = {
        ...structuredClone(f.facts.revisions.r8),
        id: rev,
        documentId: id,
        dependencies: [],
        reviewBasePublicationId: null,
      };
      f.facts.publications[pub] = {
        ...structuredClone(f.facts.publications.p8),
        id: pub,
        documentId: id,
        revisionDocumentId: id,
        revisionId: rev,
        proposalId: proposal,
        displayMetadata: {
          status: "recorded",
          title: one.publishedTitle ?? one.title ?? name,
        },
      };
      f.facts.proposals[proposal] = {
        ...structuredClone(f.facts.proposals.q8),
        id: proposal,
        targetDocumentId: id,
        submittedDocumentId: id,
        submittedRevisionId: rev,
        expectedPublicationId: null,
      };
      f.facts.publicationHistory[id] = [pub];
      f.facts.history[id] = [rev, head];
      f.facts.documents[id].publicationId = pub;
      docs[id].publication = { pub, rev };
      texts.set(rev, one.published);
    }
  }
  const allowed = new Map(
    Object.entries(switches).map(([name, on]) => [ids[name], on]),
  );
  const versions = new Map();
  const sent = [];
  const writes = [];
  const audits = [];
  const events = [];
  const byStore = (store) => Object.values(docs).find((d) => d.store === store);
  const live = (store) =>
    (byStore(store)?.rows ?? []).filter((row) => !row.private);
  const answers = [
    [
      "WITH RECURSIVE up AS",
      ([start]) => {
        let id = start;
        let steps = 0;
        while (f.facts.documents[id]?.parentDocumentId) {
          id = f.facts.documents[id].parentDocumentId;
          steps += 1;
        }
        if (!f.facts.documents[id]) return [];
        return [
          {
            id,
            owned: steps > 0,
            allowed: allowed.get(id) ?? true,
            version: String(versions.get(id) ?? 1),
          },
        ];
      },
    ],
    [
      "WITH root AS",
      ([id]) => {
        const d = docs[id];
        if (!d) return [];
        return [d.head, ...(d.publication ? [d.publication.rev] : [])].map(
          (revision) => ({
            document_id: id,
            revision_id: revision,
            revision_document_id: id,
          }),
        );
      },
    ],
    [
      "AS names_private",
      ([documentIds, key]) => [
        {
          names_private: namesPrivate.some(
            ([name, column]) =>
              documentIds.includes(ids[name]) && column === key,
          ),
        },
      ],
    ],
    [
      "AS withheld_row_id",
      ([, rowIds]) =>
        withheld
          .filter(([row]) => rowIds.includes(row))
          .map(([row_id, column_key, withheld_row_id]) => ({
            row_id,
            column_key,
            withheld_row_id,
          })),
    ],
    [
      "AS private_answers",
      ([store]) =>
        Object.entries(docs)
          .filter(([, one]) => one.store === store)
          .map(([id, one]) => ({
            kind: "table",
            documentId: one.home ?? id,
            moved: Boolean(one.home || one.moved),
            private_answers: (one.rows ?? []).filter((row) => row.private)
              .length,
          })),
    ],
    [
      "SELECT id, published_as FROM documents",
      ([wanted]) => wanted.map((id) => ({ id, published_as: null })),
    ],
    [
      "INSERT INTO asset_access",
      ([id, , on]) => {
        allowed.set(id, on);
        versions.set(id, (versions.get(id) ?? 1) + 1);
        return [{ version: String(versions.get(id)) }];
      },
    ],
    ["INSERT INTO public.exports", () => []],
    [
      "SELECT o.id, o.head_revision_id AS revision_id",
      ([id]) => [{ id: docs[id].home, revision_id: docs[id].versions[0].id }],
    ],
    [
      "SELECT r.id FROM revisions r",
      ([home]) =>
        Object.values(docs)
          .find((one) => one.home === home)
          .versions.map(({ id }) => ({ id })),
    ],
    [
      "SELECT r.id, r.source_bytes FROM revisions r",
      ([wanted]) =>
        wanted.map((id) => ({ id, source_bytes: Buffer.from(texts.get(id)) })),
    ],
    [
      "FROM revisions",
      ([revision]) =>
        texts.has(revision)
          ? [{ source_bytes: Buffer.from(texts.get(revision)) }]
          : [],
    ],
    [
      "FROM table_stores s WHERE s.document_id",
      ([id]) => (docs[id]?.text ? [{ id: docs[id].store }] : []),
    ],
    [
      "FROM table_stores WHERE document_id",
      ([id]) => (docs[id]?.text ? [{ id: docs[id].store }] : []),
    ],
    ["pg_collation", () => [{ icu: true }]],
    ["set_config('enable_nestloop'", () => [{}]],
    [
      "FROM table_publication_answers WHERE proposal_id",
      () => [{ answers: { sources: {} } }],
    ],
    ["JOIN table_publication_answers", () => [{ answers: { sources: {} } }]],
    [
      "s.shown_in=",
      ([id]) =>
        (docs[id]?.copies ?? []).map(({ of, columns, asOf }) => ({
          id: randomUUID(),
          kind: "source",
          source_store_id: docs[of].store,
          shown_columns: {
            documentId: of,
            title: docs[of].title,
            columns,
            ...(asOf ? { asOf } : {}),
          },
          created_at: NOW,
        })),
    ],
    ["published_as", () => []],
    [
      "x.change_seq",
      (values, text) => {
        const rows = live(values[0]);
        const from = text.includes("(r.position, r.id) >")
          ? rows.findIndex((row) => values.includes(row.id)) + 1
          : 0;
        const head = { change_seq: "7", marked: 0, settings_on: true };
        const page = rows.slice(from, from + 201).map((row) => ({
          ...head,
          id: row.id,
          position: row.position,
          version: 1,
          cells: row.cells,
          updated_by: null,
          updated_at: null,
        }));
        return page.length ? page : [{ ...head, id: null }];
      },
    ],
    [
      "count(*) FILTER (WHERE",
      ([store]) => [{ n: live(store).length, marked: 0, settings_on: true }],
    ],
    [
      "r.id = ANY($3::uuid[])",
      ([store, keys, wanted]) =>
        live(store)
          .filter((row) => wanted.includes(row.id))
          .map((row) => ({
            id: row.id,
            cells: Object.fromEntries(
              keys
                .filter((key) => key in row.cells)
                .map((key) => [key, row.cells[key]]),
            ),
          })),
    ],
    ["table_rows", () => []],
  ];
  const tx = {
    policyEpoch: 1,
    policyWrite() {},
    async query(text, values = []) {
      sent.push(text);
      if (/^\s*(INSERT|UPDATE|DELETE)/.test(text))
        writes.push({ text, values });
      for (const [part, answer] of answers)
        if (text.includes(part)) return { rows: answer(values, text) };
      throw new Error(`unexpected statement: ${text.slice(0, 120)}`);
    },
    documents: {
      ownedTables: async (id) =>
        Object.keys(docs)
          .filter((one) => ids[docs[one].parent] === id)
          .map((one) => ({ id: one })),
    },
    comments: {
      peopleNames: async ({ ids: wanted }) =>
        wanted.map((id) => ({ id, displayName: "Eva Example" })),
    },
    audit: { append: async (row) => void audits.push(row) },
    outbox: { enqueue: (event) => void events.push(event) },
  };
  // As the store does: whatever is thrown inside comes out as its own error.
  const run = async (fn) => {
    try {
      return await fn(tx);
    } catch (error) {
      throw storeError(error, "callback");
    }
  };
  const context = {
    settings: { tenantId: TENANT },
    store: { read: run, transaction: run },
    async authenticate(_tx, actor) {
      return { actor, now: NOW };
    },
    async refresh() {},
    async load() {
      return f.facts;
    },
    decide(facts, actor, now, action, resource, operation = {}) {
      requireDecision(
        evaluatePolicy({ actor, facts, now, action, resource, operation }),
        { refusal: () => ownedRefusal(facts, action, resource.id) },
      );
    },
  };
  const codec = {
    encode: (value) => Buffer.from(JSON.stringify(value)).toString("base64url"),
    decode: (text) => JSON.parse(Buffer.from(text, "base64url").toString()),
  };
  const services = createTableDownloadServices({ context, cursorCodec: codec });
  const as = (name) => ({ ...f.actors[name], sessionId: `session-${name}` });
  return {
    services,
    ids,
    docs,
    texts,
    f,
    sent,
    writes,
    audits,
    events,
    as,
    context,
    allowed,
    plan: (who, name, body, kind = "table") =>
      services.plan({
        actor: as(who),
        kind,
        documentId: ids[name],
        input: body,
      }),
    rows: (who, name, body) =>
      services.rows({ actor: as(who), documentId: ids[name], input: body }),
  };
}

const row = (n, cells, more = {}) => ({
  id: randomUUID(),
  position: String(n),
  cells,
  ...more,
});

/** Work links to Suppliers, whose rate is internal; both in the team folder. */
function supplied({ options, suppliersFolder, ...rest } = {}) {
  const north = row(1, { name: "North", rate: SECRET, city: "Bonn" });
  const pat = row(2, { name: PRIVATE_NAME, rate: 1 }, { private: true });
  const jobs = [
    row(1, {
      no: "J-1",
      days: 2,
      cost: SECRET,
      sup: [{ id: north.id, t: "North" }],
      lead: "22222222-2222-4222-8222-222222222222",
    }),
    row(2, { no: "J-2", days: 3, cost: SECRET }),
    row(3, { no: "J-private", days: 9 }, { private: true }),
  ];
  const w = world(
    (ids) => ({
      suppliers: {
        title: "Suppliers",
        text: suppliersText,
        rows: [north, pat],
        folder: suppliersFolder,
      },
      work: {
        title: "Work",
        text: workText(ids.suppliers, options),
        rows: jobs,
      },
    }),
    rest,
  );
  return Object.assign(w, { north, pat, jobs });
}

const labels = (table) => table.columns.map((column) => column.label);
const omittedOf = (table) =>
  Object.fromEntries(
    table.omitted.map(({ label, reason, from }) => [
      label,
      from ? `${reason}: ${from.join(", ")}` : reason,
    ]),
  );
/** What the routes answer for a refused call: `[status, code]`. */
async function refusal(run) {
  try {
    await run();
  } catch (error) {
    const mapped = tableDownloadError(error);
    return [mapped.status, mapped.code];
  }
  assert.fail("not refused");
}

test("a customer plan leaves out internal columns and all that is worked out from them, across tables", async () => {
  const w = supplied();
  const plan = await w.plan("bob", "work", BODY);
  const [table] = plan.tables;
  assert.deepEqual(labels(table), [
    "Job",
    "Days",
    "Supplier",
    "Supplier city",
    "Price",
    "Lead",
  ]);
  assert.deepEqual(omittedOf(table), {
    Cost: "internal",
    "Supplier rate": "worked-out: Purchase rate (Suppliers)",
    Margin: "worked-out: Cost",
    Share: "worked-out: Cost",
    Total: "worked-out: Purchase rate (Suppliers)",
  });
  assert.equal(table.rowCount, 2);
  assert.equal(table.privateAnswers, 1);
  assert.deepEqual(table.namesOnly, ["Supplier"]);
  assert.equal(plan.kind, "table");
  assert.equal(plan.fileName, `Work ${plan.asOf.slice(0, 10)}.xlsx`);
  const price = table.columns.find((column) => column.key === "price");
  assert.equal(price.formula, "{Days} × 100");
  const city = table.columns.find((column) => column.key === "city");
  assert.equal(city.source, "City from Suppliers, through Supplier");
});

// Red for the keeper with `Number(n)` alone in place of `showsAnswers(…) ? … : 0` in
// `privateAnswers` (table-downloads.mjs).
test("how many private answers stay out is said only to who is shown them in the table", async () => {
  const text = tableText("List", ["key: name, label: Name, type: text"]);
  const rows = [
    row(1, { name: "A" }),
    row(2, { name: "Answer" }, { private: true }),
  ];
  const w = world(() => ({
    own: { text, rows },
    draft: { text, rows, inPublic: [text] },
    there: { text, rows, moved: true },
    shown: { text, rows, published: text },
  }));
  const said = async (who, name) => {
    const [table] = (await w.plan(who, name, internal)).tables;
    const page = await w.rows(who, name, internal);
    assert.equal(page.rows.length, 1, "no file has the answer");
    return [table.rowCount, table.privateAnswers];
  };
  // Who reads the draft, also once its rows are in Public.
  assert.deepEqual(await said("bob", "own"), [1, 1]);
  assert.deepEqual(await said("bob", "draft"), [1, 1]);
  // Who keeps the document in Public reads its newest text, and is shown no answer there.
  assert.deepEqual(await said("bob", "there"), [1, 0]);
  // Who reads only what is published.
  assert.deepEqual(await said("alice", "shown"), [1, 0]);
});

test("an internal plan holds every column the person reads", async () => {
  const w = supplied();
  const [table] = (await w.plan("bob", "work", internal)).tables;
  assert.equal(table.columns.length, 11);
  assert.deepEqual(table.omitted, []);
});

test("a draft's file follows a column that Public removed: a name, never an id", async () => {
  const visits = (who) =>
    tableText("Visits", [
      "key: no, label: No, type: text",
      ...(who ? [`key: who, label: Who, type: ${who}`] : []),
    ]);
  const person = randomUUID();
  const w = world(() => ({
    visits: {
      text: visits("text"),
      inPublic: [visits(null), visits("person")],
      rows: [row(1, { no: "V-1", who: person })],
    },
  }));
  const page = await w.rows("bob", "visits", internal);
  assert.deepEqual(
    page.rows.map(({ cells }) => cells),
    [{ no: "V-1", who: "Eva Example" }],
  );
  assert.ok(!JSON.stringify(page).includes(person));
});

test("a reader's file of a publication follows the newest version: a name, never an id", async () => {
  const visits = (who) =>
    tableText("Visits", [
      "key: no, label: No, type: text",
      `key: who, label: Who, type: ${who}`,
    ]);
  const person = randomUUID();
  const fileOf = async (published, text, who) => {
    const w = world(() => ({
      visits: { published, text, rows: [row(1, { no: "V-1", who })] },
    }));
    const plan = await w.plan("alice", "visits", internal);
    const page = await w.rows("alice", "visits", internal);
    return { said: JSON.stringify([plan, page]), cells: page.rows[0].cells };
  };
  const named = await fileOf(visits("text"), visits("person"), person);
  assert.deepEqual(named.cells, { no: "V-1", who: "Eva Example" });
  assert.ok(!named.said.includes(person));
  const typed = await fileOf(visits("person"), visits("text"), "Eva");
  assert.match(JSON.stringify(typed.cells.who), /Eva/);
});

test("a file of a publication has no column that was a link there and is something else by now", async () => {
  const firm = "Northwind";
  for (const [type, cell] of [
    ["text", firm],
    ["person", { v: firm, bad: true }],
    ["link, table: ws/22222222-2222-4222-8222-222222222222", [{ t: firm }]],
  ]) {
    const visits = (sup, views) =>
      tableText("Visits", [
        "key: no, label: No, type: text",
        `key: sup, label: Firm, type: ${sup}`,
        'key: made, label: Made, type: formula, formula: "{sup}"',
      ]).replace("kind: grid }", `kind: grid${views} }`);
    const link = "link, table: ws/33333333-3333-4333-8333-333333333333";
    const made = (views) =>
      world(() => ({
        visits: {
          published: visits(link, views),
          text: visits(type, views),
          rows: [row(1, { no: "V-1", sup: cell })],
        },
      }));
    const w = made("");
    for (const body of [BODY, internal]) {
      const plan = await w.plan("alice", "visits", body);
      const page = await w.rows("alice", "visits", body);
      assert.ok(!JSON.stringify([plan, page]).includes(firm), type);
      assert.deepEqual(page.rows[0].cells, { no: "V-1" }, type);
      assert.deepEqual(labels(plan.tables[0]), ["No"], type);
    }
    // A view that keeps rows by it gives no file: the rows would say what it holds.
    const filtered = made(", filters: [{ key: sup, op: has, value: N }]");
    assert.deepEqual(
      await refusal(() => filtered.plan("alice", "visits", internal)),
      [403, "hidden-source"],
      type,
    );
  }
});

test("download-rows gives a customer no internal cell, whatever is asked", async () => {
  const w = supplied();
  const page = await w.rows("bob", "work", BODY);
  const raw = JSON.stringify(page);
  assert.equal(page.rows.length, 2);
  assert.deepEqual(Object.keys(page.rows[0].cells), [
    "no",
    "days",
    "sup",
    "city",
    "price",
    "lead",
  ]);
  assert.ok(!raw.includes(String(SECRET)), raw);
  assert.equal(page.rows[0].cells.lead, "Eva Example");
  assert.deepEqual(page.rows[0].cells.sup, { text: "North" });
  assert.equal(page.rows[0].cells.price, 200);
  // The internal file of the same rows does hold it, so the check can fail.
  assert.ok(
    JSON.stringify(await w.rows("bob", "work", internal)).includes(
      String(SECRET),
    ),
  );
  for (const more of [
    { keys: ["cost"] },
    { columns: ["cost"] },
    { filter: [] },
  ])
    assert.deepEqual(
      await refusal(() => w.rows("bob", "work", { ...BODY, ...more })),
      [400, "invalid-request"],
    );
});

test("private answers are in no file, and a link to one carries no name", async () => {
  const w = supplied();
  w.docs[w.ids.work].rows[1].cells.sup = [{ id: w.pat.id, t: PRIVATE_NAME }];
  const held = supplied({ withheld: [[w.jobs[1].id, "sup", w.pat.id]] });
  held.docs[held.ids.work].rows = w.docs[w.ids.work].rows;
  for (const body of [BODY, internal]) {
    const page = await held.rows("bob", "work", body);
    const raw = JSON.stringify(page);
    assert.ok(!raw.includes("J-private"), raw);
    assert.ok(!raw.includes(PRIVATE_NAME), raw);
    assert.equal(page.rows[1].cells.sup, null);
  }
});

test("a deleted row without a name leaves no empty entry in a file; a name without a row stays", async () => {
  const gone = { id: randomUUID(), t: "", p: true };
  for (const many of [false, true]) {
    const w = supplied();
    const { rows, text, head } = w.docs[w.ids.work];
    w.texts.set(
      head,
      many ? text.replace("type: link,", "type: link, many: true,") : text,
    );
    rows[0].cells.sup = many
      ? [{ id: w.north.id, t: "North" }, gone, { t: "Typed" }]
      : [gone];
    const page = await w.rows("bob", "work", BODY);
    assert.deepEqual(
      page.rows[0].cells.sup,
      many ? [{ text: "North" }, { text: "Typed" }] : null,
    );
  }
});

test("a column that takes a private answer's name through a link stays out for a customer", async () => {
  const text = (ids) =>
    tableText("Work", [
      ...workColumns(ids.suppliers).slice(0, 4),
      'key: hello, label: Greeting, type: formula, formula: "{sup}"',
    ]);
  const make = (namesPrivate) =>
    world(
      (ids) => ({
        suppliers: { title: "Suppliers", text: suppliersText },
        work: { title: "Work", text: text(ids) },
      }),
      { namesPrivate },
    );
  const [open] = (await make([]).plan("bob", "work", BODY)).tables;
  assert.ok(labels(open).includes("Greeting"));
  const [closed] = (await make([["work", "sup"]]).plan("bob", "work", BODY))
    .tables;
  assert.ok(!labels(closed).includes("Greeting"));
  assert.ok(labels(closed).includes("Supplier"));
  assert.match(omittedOf(closed).Greeting, /^worked-out/);
});

test("an added-up value stays out when its condition, its column or its link is internal there", async () => {
  const orders = (ids, mark) =>
    tableText("Orders", [
      "key: no, label: Order, type: text",
      `key: sup, label: Supplier, type: link, table: ws/${ids.suppliers}${mark === "sup" ? ", internal: true" : ""}`,
      `key: days, label: Days, type: number${mark === "days" ? ", internal: true" : ""}`,
      `key: state, label: State, type: text${mark === "state" ? ", internal: true" : ""}`,
    ]);
  for (const mark of ["sup", "days", "state", null]) {
    const w = world((ids) => ({
      orders: { title: "Orders", text: orders(ids, mark) },
      suppliers: {
        title: "Suppliers",
        text: tableText("Suppliers", [
          "key: name, label: Name, type: text",
          `key: open, label: Open days, type: rollup, table: ws/${ids.orders}, link: sup, column: days, agg: sum, where: { key: state, value: Open }`,
        ]),
      },
    }));
    const [table] = (await w.plan("bob", "suppliers", BODY)).tables;
    assert.deepEqual(
      labels(table),
      mark ? ["Name"] : ["Name", "Open days"],
      String(mark),
    );
    if (mark)
      assert.match(omittedOf(table)["Open days"], /^worked-out: .*\(Orders\)$/);
  }
});

test("an internal column two tables away stays out, whatever the steps between are", async () => {
  for (const mark of [", internal: true", ""]) {
    const w = world((ids) => ({
      towns: {
        title: "Towns",
        text: tableText("Towns", [
          "key: name, label: Name, type: text",
          `key: tax, label: Tax, type: number${mark}`,
        ]),
      },
      suppliers: {
        title: "Suppliers",
        text: tableText("Suppliers", [
          "key: name, label: Name, type: text",
          `key: town, label: Town, type: link, table: ws/${ids.towns}`,
          "key: tax, label: Town tax, type: lookup, via: town, column: tax",
          'key: twice, label: Twice, type: formula, formula: "{tax} * 2"',
        ]),
      },
      work: {
        title: "Work",
        text: tableText("Work", [
          "key: no, label: Job, type: text",
          `key: sup, label: Supplier, type: link, table: ws/${ids.suppliers}`,
          "key: rate, label: Rate, type: lookup, via: sup, column: twice",
        ]),
      },
    }));
    const [table] = (await w.plan("bob", "work", BODY)).tables;
    assert.deepEqual(
      labels(table),
      mark ? ["Job", "Supplier"] : ["Job", "Supplier", "Rate"],
    );
    if (mark) assert.equal(omittedOf(table).Rate, "worked-out: Tax (Towns)");
  }
});

test("a column internal in the linked table's draft or in its publication stays out", async () => {
  const open = suppliersText.replace(", internal: true", "");
  for (const [text, published] of [
    [suppliersText, open],
    [open, suppliersText],
  ]) {
    const w = world((ids) => ({
      suppliers: { title: "Suppliers", text, published },
      work: { title: "Work", text: workText(ids.suppliers) },
    }));
    const [table] = (await w.plan("bob", "work", BODY)).tables;
    assert.ok(!labels(table).includes("Supplier rate"));
    assert.ok(!labels(table).includes("Total"));
  }
});

test("a link into a fixed copy stays out when the column its names came from is internal now", async () => {
  for (const mark of [", internal: true", ""]) {
    const w = world((ids) => {
      const text = tableText("Work", [
        "key: no, label: Job, type: text",
        `key: sup, label: Supplier, type: link, table: ws/${ids.suppliers}`,
        "key: names, label: Suppliers named, type: formula, formula: '{sup}'",
      ]);
      return {
        // The first column today is the code; the copy was named by the name.
        suppliers: {
          title: "Suppliers",
          text: tableText("Suppliers", [
            "key: code, label: Code, type: text",
            `key: name, label: Name, type: text${mark}`,
          ]),
        },
        work: {
          title: "Work",
          text,
          published: text,
          copies: [
            {
              of: ids.suppliers,
              columns: [
                { key: "name", label: "Name", type: "text" },
                { key: "code", label: "Code", type: "text" },
              ],
            },
          ],
        },
      };
    });
    const [table] = (await w.plan("alice", "work", BODY)).tables;
    assert.deepEqual(
      labels(table),
      mark ? ["Job"] : ["Job", "Supplier", "Suppliers named"],
    );
    if (mark) assert.match(omittedOf(table).Supplier, /^worked-out/);
  }
});

// DG-593. Revert: `valuesFrom` in server/managed/table-published.mjs answering `created_at` alone.
test("a column from a fixed copy names the day its values are from, else the day it was taken", async () => {
  const from = "2026-01-02T03:04:05.000Z";
  for (const asOf of [from, undefined]) {
    const w = world((ids) => {
      const text = tableText("Work", [
        "key: no, label: Job, type: text",
        `key: sup, label: Supplier, type: link, table: ws/${ids.suppliers}`,
      ]);
      return {
        suppliers: {
          title: "Suppliers",
          text: tableText("Suppliers", ["key: name, label: Name, type: text"]),
        },
        work: {
          title: "Work",
          text,
          published: text,
          copies: [
            {
              of: ids.suppliers,
              columns: [{ key: "name", label: "Name", type: "text" }],
              asOf,
            },
          ],
        },
      };
    });
    const [table] = (await w.plan("alice", "work", BODY)).tables;
    const column = table.columns.find(({ key }) => key === "sup");
    assert.equal(column.asOf, asOf ?? new Date(NOW).toISOString());
  }
});

test("a column of the downloaded table internal in its draft or in its publication stays out", async () => {
  const text = (mark) =>
    tableText("List", [
      "key: name, label: Name, type: text",
      `key: rate, label: Rate, type: number${mark}`,
      'key: twice, label: Twice, type: formula, formula: "{rate} * 2"',
    ]);
  const [marked, open] = [text(", internal: true"), text("")];
  for (const [draft, published] of [
    [marked, open],
    [open, marked],
  ])
    // Alice reads the publication, Bob the draft.
    for (const who of ["alice", "bob"]) {
      const w = world(() => ({
        list: {
          title: "List",
          text: draft,
          published,
          rows: [row(1, { name: "A", rate: SECRET })],
        },
      }));
      const [table] = (await w.plan(who, "list", BODY)).tables;
      assert.deepEqual(labels(table), ["Name"]);
      assert.deepEqual(omittedOf(table), {
        Rate: "internal",
        Twice: "worked-out: Rate",
      });
      const page = await w.rows(who, "list", BODY);
      assert.ok(!JSON.stringify(page).includes(String(SECRET)));
      const [own] = (await w.plan(who, "list", internal)).tables;
      assert.deepEqual(labels(own), ["Name", "Rate", "Twice"]);
    }
});

test("a definition that cannot be read keeps its columns out, with a reason of its own", async () => {
  const w = world((ids) => ({
    suppliers: {
      title: "Suppliers",
      text: suppliersText,
      published: "table: [",
    },
    work: { title: "Work", text: workText(ids.suppliers) },
    broken: {
      title: "Broken",
      text: tableText("Broken", ["key: name, label: Name, type: text"]),
      published: "table: [",
    },
  }));
  const [table] = (await w.plan("bob", "work", BODY)).tables;
  const omitted = omittedOf(table);
  assert.equal(omitted.Supplier, "unreadable");
  assert.equal(omitted.Cost, "internal");
  assert.match(omitted["Supplier city"], /^worked-out/);
  const [broken] = (await w.plan("bob", "broken", BODY)).tables;
  assert.deepEqual(broken.columns, []);
  assert.deepEqual(omittedOf(broken), { Name: "unreadable" });
});

// A guard: a file has no rule for values out of a whole table, and the reason stays what it was.
test("a formula over all rows changes no reason why a column stays out", async () => {
  const columns = [
    "key: no, label: Job, type: text",
    "key: days, label: Days, type: number",
    'key: best, label: Best, type: formula, formula: "MAX(ALLROWS({days}))", internal: true',
    'key: far, label: Far, type: formula, formula: "{best} + MAX(ALLROWS({days}))"',
    'key: free, label: Free, type: formula, formula: "MAX(ALLROWS({days}))"',
  ];
  const plan = async (more) => {
    const w = world(() => ({
      work: { title: "Work", text: tableText("Work", columns), ...more },
    }));
    return (await w.plan("bob", "work", BODY)).tables[0];
  };
  const read = await plan({});
  assert.deepEqual(labels(read), ["Job", "Days", "Free"]);
  assert.deepEqual(omittedOf(read), {
    Best: "internal",
    Far: "worked-out: Best",
  });
  const unread = await plan({ published: "table: [" });
  assert.deepEqual(unread.columns, []);
  assert.deepEqual(
    omittedOf(unread),
    Object.fromEntries(
      ["Job", "Days", "Best", "Far", "Free"].map((one) => [one, "unreadable"]),
    ),
  );
});

test("a colour rule on a column that stays out is left out and named", async () => {
  const w = supplied({
    options: {
      colours: [
        "key: margin, op: above, value: '10', tone: good, scope: cell",
        "key: days, op: above, value: '2', tone: attention, scope: cell",
      ],
    },
  });
  const [table] = (await w.plan("bob", "work", BODY)).tables;
  assert.deepEqual(
    table.colours.map((rule) => rule.key),
    ["days"],
  );
  assert.equal(omittedOf(table)["Colour by Margin"], "worked-out: Cost");
  const [all] = (await w.plan("bob", "work", internal)).tables;
  assert.equal(all.colours.length, 2);
});

test("an internal formula between two others keeps what is made from it out of a customer's file", async () => {
  for (const mark of [", internal: true", ""]) {
    const w = world(() => ({
      work: {
        title: "Work",
        text: tableText(
          "Work",
          [
            "key: no, label: Job, type: text",
            "key: days, label: Days, type: number",
            `key: cost, label: Cost, type: formula, formula: "{days} * 7"${mark}`,
            'key: price, label: Price, type: formula, formula: "{cost} + 1"',
          ],
          {
            views: [
              "id: dear, name: Dear, kind: grid, filters: [{ key: price, op: above, value: '1' }]",
              "id: order, name: By price, kind: grid, sort: { key: price, desc: true }",
            ],
          },
        ),
        rows: [row(1, { no: "J-1", days: 2 })],
      },
    }));
    const [table] = (await w.plan("bob", "work", BODY)).tables;
    const { rows } = await w.rows("bob", "work", BODY);
    const cells = Object.keys(rows[0].cells).sort();
    if (!mark) {
      assert.deepEqual(labels(table), ["Job", "Days", "Cost", "Price"]);
      assert.deepEqual(cells, ["cost", "days", "no", "price"]);
      continue;
    }
    assert.deepEqual(labels(table), ["Job", "Days"]);
    assert.deepEqual(omittedOf(table), {
      Cost: "internal",
      Price: "worked-out: Cost",
    });
    assert.deepEqual(cells, ["days", "no"]);
    for (const call of [w.plan, w.rows])
      assert.deepEqual(
        await refusal(() => call("bob", "work", { ...BODY, view: "dear" })),
        [422, "view-uses-internal"],
      );
    // A sort by it is dropped: the rows come in the table's order.
    for (const [body, sorted] of [
      [BODY, false],
      [internal, true],
    ]) {
      w.sent.length = 0;
      await w.rows("bob", "work", { ...body, view: "order" });
      const read = w.sent.find((text) => text.includes("x.change_seq"));
      assert.equal(read.includes("k0 ASC"), sorted);
    }
    const [own] = (await w.plan("bob", "work", internal)).tables;
    assert.deepEqual(labels(own), ["Job", "Days", "Cost", "Price"]);
  }
});

test("a customer view filtering by a column that stays out is refused, a sort by one is dropped", async () => {
  const w = supplied({
    options: {
      views: [
        "id: dear, name: Dear, kind: grid, filters: [{ key: cost, op: above, value: '1000' }]",
        "id: rates, name: Rates, kind: grid, filters: [{ key: total, op: above, value: '1' }]",
        "id: order, name: By margin, kind: grid, sort: { key: margin, desc: true }",
        "id: long, name: Long, kind: grid, sort: { key: days, desc: true }",
      ],
    },
  });
  for (const view of ["dear", "rates"]) {
    for (const call of [w.plan, w.rows])
      assert.deepEqual(
        await refusal(() => call("bob", "work", { ...BODY, view })),
        [422, "view-uses-internal"],
      );
  }
  assert.equal(
    (await w.plan("bob", "work", { ...internal, view: "dear" })).tables.length,
    1,
  );
  const ordered = async (body) => {
    w.sent.length = 0;
    await w.rows("bob", "work", body);
    return w.sent
      .find((text) => text.includes("x.change_seq"))
      .includes("k0 ASC");
  };
  assert.equal(await ordered({ ...BODY, view: "order" }), false);
  assert.equal(await ordered({ ...BODY, view: "long" }), true);
  assert.deepEqual(
    await refusal(() => w.plan("bob", "work", { ...BODY, view: "none" })),
    [400, "invalid-request"],
  );
});

test("a column hidden in the view is named, and in the file only with all columns", async () => {
  const w = supplied({
    options: {
      views: ["id: short, name: Short, kind: grid, hidden: [days, cost]"],
    },
  });
  const body = { ...BODY, view: "short" };
  const [short] = (await w.plan("bob", "work", { ...body, columns: "view" }))
    .tables;
  assert.deepEqual(short.hidden, ["Days", "Cost"]);
  assert.ok(!labels(short).includes("Days"));
  const [all] = (await w.plan("bob", "work", body)).tables;
  assert.deepEqual(all.hidden, []);
  assert.ok(labels(all).includes("Days"));
  assert.ok(!labels(all).includes("Cost"));
});

test("columns from a table the person cannot open are not in the file, and no title of it is", async () => {
  const w = supplied({ suppliersFolder: "restricted" });
  for (const body of [BODY, internal]) {
    const plan = await w.plan("bob", "work", body);
    const omitted = omittedOf(plan.tables[0]);
    assert.equal(omitted["Supplier rate"], "owner-only");
    assert.equal(omitted.Total, "owner-only");
    assert.ok(!JSON.stringify(plan).includes("Suppliers"));
  }
});

test("downloads switched off: a reader is refused in the plan and the rows, the owners are not", async () => {
  const w = supplied({ switches: { work: false } });
  for (const call of [w.plan, w.rows]) {
    assert.deepEqual(await refusal(() => call("bob", "work", BODY)), [
      403,
      "download-not-allowed",
    ]);
    await call("dana", "work", BODY);
  }
});

test("switched off, or access lost, between two pages ends the download", async () => {
  const many = Array.from({ length: 250 }, (_, i) =>
    row(i + 1, { no: `J-${i}`, days: 1 }),
  );
  const make = async () => {
    const w = supplied();
    w.docs[w.ids.work].rows = many;
    const first = await w.rows("bob", "work", BODY);
    assert.equal(first.rows.length, 200);
    return { w, next: { ...BODY, cursor: first.nextCursor } };
  };
  const whole = await make();
  const second = await whole.w.rows("bob", "work", whole.next);
  assert.equal(second.rows.length, 50);
  assert.equal(second.nextCursor, null);

  const off = await make();
  off.w.allowed.set(off.w.ids.work, false);
  assert.deepEqual(await refusal(() => off.w.rows("bob", "work", off.next)), [
    403,
    "download-not-allowed",
  ]);
  const lost = await make();
  lost.w.f.facts.documents[lost.w.ids.work].folderId = "restricted";
  assert.deepEqual(await refusal(() => lost.w.rows("bob", "work", lost.next)), [
    404,
    "not-found",
  ]);
});

/** A workbook with Work and Suppliers in it. */
const inWorkbook = (options) =>
  world(
    (ids) => ({
      book: { title: "Buying", kind: "workbook" },
      work: {
        title: "Work",
        parent: "book",
        text: workText(ids.suppliers),
      },
      suppliers: { title: "Suppliers", parent: "book", text: suppliersText },
    }),
    options,
  );

test("a workbook's plan holds its tables, their links into one another, and stays strict across them", async () => {
  const w = inWorkbook();
  const plan = await w.plan("bob", "book", BODY, "workbook");
  assert.deepEqual(
    plan.tables.map((table) => table.title),
    ["Work", "Suppliers"],
  );
  const [work, suppliers] = plan.tables;
  const link = work.columns.find((column) => column.key === "sup");
  assert.equal(link.shows.tableId, w.ids.suppliers);
  assert.deepEqual(work.namesOnly, []);
  assert.match(omittedOf(work).Total, /Purchase rate \(Suppliers\)/);
  assert.deepEqual(labels(suppliers), ["Name", "City"]);
  assert.deepEqual(
    await refusal(() =>
      w.plan("bob", "book", { ...BODY, format: "csv" }, "workbook"),
    ),
    [400, "invalid-request"],
  );
});

test("a table in a workbook follows the workbook's switch, never its own", async () => {
  const off = inWorkbook({ switches: { book: false } });
  for (const call of [off.plan, off.rows])
    assert.deepEqual(await refusal(() => call("bob", "work", BODY)), [
      403,
      "download-not-allowed",
    ]);
  assert.deepEqual(
    await refusal(() => off.plan("bob", "book", BODY, "workbook")),
    [403, "download-not-allowed"],
  );
  assert.deepEqual(
    await refusal(() =>
      off.rows("bob", "work", { ...BODY, workbook: off.ids.book }),
    ),
    [403, "download-not-allowed"],
  );
  // A switch left on the table itself says nothing.
  const own = inWorkbook({ switches: { work: false } });
  await own.plan("bob", "work", BODY);
  await own.rows("bob", "work", { ...BODY, workbook: own.ids.book });
});

test("a two-step chain reads the switch of its topmost document, never one in between", async () => {
  const chain = (switches) =>
    world(
      () => ({
        page: { title: "Page", kind: "doc" },
        chart: { title: "Chart", kind: "chart", parent: "page" },
        numbers: { title: "Numbers", parent: "chart", text: suppliersText },
      }),
      { switches },
    );
  const top = async (w) =>
    topmostOf(await w.context.store.read((tx) => tx), w.ids.numbers);
  const off = chain({ page: false, chart: true, numbers: true });
  assert.deepEqual(await top(off), {
    id: off.ids.page,
    owned: true,
    allowed: false,
    version: "1",
  });
  const on = chain({ chart: false, numbers: false });
  assert.equal((await top(on)).allowed, true);
});

test("a published table's reader gets the published state, never the draft", async () => {
  const w = world(() => ({
    list: {
      title: "List",
      published: tableText("List", ["key: name, label: Name, type: text"]),
      text: tableText("List", [
        "key: name, label: Name, type: text",
        "key: plan, label: Draft plan, type: text",
      ]),
      rows: [row(1, { name: "A", plan: "DRAFT-ONLY" })],
    },
  }));
  const plan = await w.plan("alice", "list", internal);
  assert.deepEqual(labels(plan.tables[0]), ["Name"]);
  assert.ok(!JSON.stringify(plan).includes("Draft plan"));
  const page = await w.rows("alice", "list", internal);
  assert.ok(!JSON.stringify(page).includes("DRAFT-ONLY"));
  const own = await w.plan("bob", "list", internal);
  assert.deepEqual(labels(own.tables[0]), ["Name", "Draft plan"]);
});

test("a file of a publication is named as published, a file of the draft as it is now", async () => {
  const text = (title, suppliers) =>
    tableText(title, [
      "key: name, label: Name, type: text",
      ...(suppliers
        ? [
            `key: sup, label: Supplier, type: link, table: ws/${suppliers}`,
            "key: city, label: City, type: lookup, via: sup, column: city",
          ]
        : ["key: city, label: City, type: text"]),
    ]);
  const w = world((ids) => ({
    book: {
      title: "Draft book",
      publishedTitle: "Book",
      kind: "workbook",
      published: "workbook: 1\n",
    },
    jobs: {
      title: "Draft jobs",
      publishedTitle: "Jobs",
      published: text("Jobs", ids.firms),
      text: text("Draft jobs", ids.firms),
    },
    firms: {
      title: "Draft firms",
      publishedTitle: "Firms",
      published: text("Firms"),
      text: text("Draft firms"),
    },
  }));
  const said = async (who) => {
    const jobs = await w.plan(who, "jobs", internal);
    const book = await w.plan(who, "book", internal, "workbook");
    const source = jobs.tables[0].columns.find(({ key }) => key === "city");
    return {
      titles: [jobs.title, jobs.tables[0].title, book.title],
      files: [jobs.fileName, book.fileName].map((name) =>
        name.replace(/ ?\d{4}-\d\d-\d\d.*/, ""),
      ),
      source: source.source,
      draft: /Draft/.test(JSON.stringify([jobs, book])),
    };
  };
  const reader = await said("alice");
  assert.deepEqual(reader.titles, ["Jobs", "Jobs", "Book"]);
  assert.deepEqual(reader.files, ["Jobs", "Book"]);
  assert.equal(reader.draft, false);
  // A linked table is named as its reader reads it.
  assert.match(reader.source, /City from Firms/);
  const author = await said("bob");
  assert.deepEqual(author.titles, ["Draft jobs", "Draft jobs", "Draft book"]);
  assert.match(author.source, /City from Draft firms/);
});

test("a table or workbook the person cannot read is not found", async () => {
  const w = supplied({ suppliersFolder: "restricted" });
  for (const call of [w.plan, w.rows])
    assert.deepEqual(await refusal(() => call("bob", "suppliers", BODY)), [
      404,
      "not-found",
    ]);
  const book = world(() => ({
    book: { title: "Secret", kind: "workbook", folder: "restricted" },
  }));
  assert.deepEqual(
    await refusal(() => book.plan("bob", "book", BODY, "workbook")),
    [404, "not-found"],
  );
  assert.deepEqual(
    await refusal(() =>
      w.rows("bob", "work", { ...BODY, workbook: book.ids.book }),
    ),
    [404, "not-found"],
  );
});

test("the owner switches downloads off, audited, under If-Match", async () => {
  const w = supplied();
  const read = await w.services.setting({
    actor: w.as("bob"),
    documentId: w.ids.work,
  });
  assert.deepEqual(read.value, {
    documentId: w.ids.work,
    downloadAllowed: true,
    mayDownload: true,
    mayChange: false,
  });
  const set = (who, name, ifMatch, input = { downloadAllowed: false }) =>
    w.services.setSetting({
      actor: w.as(who),
      documentId: w.ids[name],
      input,
      ifMatch,
      requestId: randomUUID(),
    });
  assert.deepEqual(await refusal(() => set("bob", "work", read.etag)), [
    403,
    "forbidden",
  ]);
  assert.deepEqual(await refusal(() => set("dana", "work", undefined)), [
    428,
    "precondition-required",
  ]);
  assert.deepEqual(w.writes, []);
  const done = await set("dana", "work", read.etag);
  assert.equal(done.value.downloadAllowed, false);
  assert.equal(w.audits.length, 1);
  assert.equal(w.audits[0].action, "document.download.set");
  assert.deepEqual(w.audits[0].details, {
    downloadAllowed: false,
    before: true,
  });
  assert.equal(w.events[0].type, "document.changed");
  assert.deepEqual(await refusal(() => set("dana", "work", read.etag)), [
    412,
    "precondition-failed",
  ]);
  assert.deepEqual(await refusal(() => w.plan("bob", "work", BODY)), [
    403,
    "download-not-allowed",
  ]);
  const after = await w.services.setting({
    actor: w.as("bob"),
    documentId: w.ids.work,
  });
  assert.equal(after.value.mayDownload, false);
});

test("a chart in a document and its table follow the document's switch", async () => {
  const w = world(
    () => ({
      report: { kind: "doc" },
      figure: { kind: "chart", parent: "report" },
      data: {
        parent: "figure",
        text: tableText("Data", ["key: name, label: Name, type: text"]),
      },
    }),
    // What the chart and the table say themselves counts for nothing.
    { switches: { report: false, figure: true, data: true } },
  );
  const setting = (who, name) =>
    w.services.setting({ actor: w.as(who), documentId: w.ids[name] });
  for (const name of ["figure", "data"]) {
    for (const [who, mayDownload] of [
      ["dana", true],
      ["bob", false],
    ]) {
      const { value, etag } = await setting(who, name);
      assert.deepEqual(
        [value.downloadAllowed, value.mayDownload, value.mayChange, etag],
        [false, mayDownload, false, null],
        `${name}: ${who}`,
      );
    }
    const set = (who) =>
      refusal(() =>
        w.services.setSetting({
          actor: w.as(who),
          documentId: w.ids[name],
          input: { downloadAllowed: true },
          ifMatch: undefined,
          requestId: randomUUID(),
        }),
      );
    assert.deepEqual(await set("dana"), [409, "conflict"]);
    assert.deepEqual(await set("bob"), [403, "forbidden"]);
  }
  assert.deepEqual(w.writes, []);
  assert.deepEqual(await refusal(() => w.plan("bob", "data", BODY)), [
    403,
    "download-not-allowed",
  ]);
  await w.plan("dana", "data", BODY);
});

test("the switch of a table inside a workbook cannot be set on the table", async () => {
  const w = inWorkbook({ switches: { book: false } });
  const read = await w.services.setting({
    actor: w.as("dana"),
    documentId: w.ids.work,
  });
  assert.equal(read.value.downloadAllowed, false);
  assert.equal(read.value.mayChange, false);
  assert.equal(read.etag, null);
  let error;
  await w.services
    .setSetting({
      actor: w.as("dana"),
      documentId: w.ids.work,
      input: { downloadAllowed: true },
      ifMatch: undefined,
      requestId: randomUUID(),
    })
    .catch((e) => (error = e));
  const mapped = tableDownloadError(error);
  assert.deepEqual([mapped.status, mapped.code], [409, "conflict"]);
  assert.match(mapped.message, /follow the document it belongs to/);
  assert.deepEqual(w.writes, []);
});

test("a download's record keeps the server's own plan and refuses what the plan refuses", async () => {
  const w = supplied();
  const records = createExportRecords({
    context: w.context,
    sources: {},
    resolution: {},
    tableDownloads: w.services,
  });
  const input = {
    acknowledgeUngoverned: true,
    format: "csv",
    audience: "customer",
    columns: "all",
  };
  const record = (who, more = {}) =>
    records.record({
      actor: w.as(who),
      documentId: w.ids.work,
      input: { ...input, ...more },
      requestId: randomUUID(),
    });
  const saved = await record("bob");
  assert.equal(saved.format, "csv");
  assert.equal(saved.audience, "customer");
  assert.equal(saved.view, "revision");
  assert.deepEqual(saved.parts, []);
  assert.equal(w.writes.length, 1);
  const evidence = JSON.parse(w.writes[0].values.at(-1));
  assert.equal(evidence.kind, "table");
  assert.deepEqual(
    evidence.tables[0].columns.map((column) => column.key),
    ["no", "days", "sup", "city", "price", "lead"],
  );
  assert.deepEqual(omittedOf(evidence.tables[0]).Cost, "internal");
  assert.equal(evidence.tables[0].rowCount, 2);
  assert.equal(w.audits[0].action, "export.record");
  w.allowed.set(w.ids.work, false);
  await assert.rejects(record("bob"), (error) => {
    const mapped = exportRecordError(error);
    assert.deepEqual(
      [mapped.status, mapped.code],
      [403, "download-not-allowed"],
    );
    return true;
  });
  await assert.rejects(record("bob", { evidence: {} }), {
    code: "invalid-input",
  });
  assert.equal(w.writes.length, 1);
});

/** What the record route answers for a refused call: `[status, code]`. */
async function recordRefusal(w, who, documentId, more = {}) {
  const records = createExportRecords({
    context: w.context,
    sources: {},
    resolution: {},
    tableDownloads: w.services,
  });
  try {
    await records.record({
      actor: w.as(who),
      documentId,
      input: {
        acknowledgeUngoverned: true,
        format: "xlsx",
        audience: "customer",
        columns: "all",
        ...more,
      },
      requestId: randomUUID(),
    });
  } catch (error) {
    const mapped = exportRecordError(error);
    return [mapped.status, mapped.code];
  }
  assert.fail("not refused");
}

test("a refused record answers as the plan does, and nothing is written", async () => {
  const w = supplied({
    options: {
      views: [
        "id: dear, name: Dear, kind: grid, filters: [{ key: cost, op: above, value: '1' }]",
      ],
    },
  });
  assert.deepEqual(
    await recordRefusal(w, "bob", w.ids.work, { view: "dear" }),
    [422, "view-uses-internal"],
  );
  assert.deepEqual(
    await recordRefusal(w, "bob", w.ids.work, { format: "docx" }),
    [400, "invalid-request"],
  );
  w.allowed.set(w.ids.work, false);
  assert.deepEqual(await recordRefusal(w, "bob", w.ids.work), [
    403,
    "download-not-allowed",
  ]);
  assert.deepEqual([w.writes, w.audits], [[], []]);
});

test("a record of what the person cannot open says not found, whatever it is", async () => {
  const w = world(() => ({
    table: { title: "Secret", text: suppliersText, folder: "restricted" },
    story: { title: "Secret", kind: "story", folder: "restricted" },
    open: { title: "Open", kind: "story" },
  }));
  // A missing one, a table, another kind: the same answer, for a wrong request too.
  for (const id of [randomUUID(), w.ids.table, w.ids.story])
    for (const more of [{}, { format: "docx" }])
      assert.deepEqual(await recordRefusal(w, "bob", id, more), [
        404,
        "not-found",
      ]);
  assert.deepEqual(await recordRefusal(w, "bob", w.ids.open), [
    400,
    "invalid-request",
  ]);
  assert.deepEqual([w.writes, w.audits], [[], []]);
});

test("only a body with columns is a table's record; a document's stays as it was", () => {
  assert.equal(
    downloadRecordInput({ acknowledgeUngoverned: true, format: "pdf" }),
    null,
  );
  assert.throws(() => downloadRecordInput({ columns: "all", format: "csv" }), {
    code: "invalid-input",
  });
});

test("a request's body is strict", () => {
  const plan = { kind: "table" };
  assert.equal(downloadInput(BODY, plan).view, null);
  for (const [body, options] of [
    [null, plan],
    [{ ...BODY, format: "docx" }, plan],
    [{ ...BODY, audience: "public" }, plan],
    [{ format: "csv", columns: "all" }, plan],
    [{ ...BODY, cursor: "x" }, plan],
    [{ ...BODY, view: "all" }, { kind: "workbook" }],
    [
      { ...BODY, workbook: "x" },
      { kind: "table", rows: true },
    ],
    [
      { ...BODY, format: "csv", workbook: randomUUID() },
      { kind: "table", rows: true },
    ],
  ])
    assert.throws(() => downloadInput(body, options), {
      code: "invalid-input",
    });
});

test("a formula in words, and a file name every system takes", () => {
  const label = (key) => ({ a: "Days", b: "Day rate" })[key];
  assert.equal(
    formulaWords('{a} * {b} & " * {a}"', label),
    '{Days} × {Day rate} & " * {a}"',
  );
  assert.equal(
    fileNameOf(' ../Rates: "A/B"\u202e? ', "2026-12-31T10:00:00.000Z", "csv"),
    "Rates A B 2026-12-31.csv",
  );
  assert.equal(
    fileNameOf("///", "2026-12-31T10:00:00.000Z", "pdf"),
    "Table 2026-12-31.pdf",
  );
});

test("the routes: session only, no key, no If-Match but on the switch", async () => {
  assert.throws(() => tableDownloadsAdapter({ tableDownloads: {} }));
  assert.deepEqual(
    tableDownloadRoutes.map((route) => `${route.method} ${route.path}`),
    [
      "POST /api/v1/tables/{tableId}/download-plan",
      "POST /api/v1/workbooks/{workbookId}/download-plan",
      "POST /api/v1/tables/{tableId}/download-rows",
      "GET /api/v1/documents/{documentId}/download-setting",
      "PUT /api/v1/documents/{documentId}/download-setting",
    ],
  );
  for (const route of tableDownloadRoutes)
    await assert.rejects(
      route.handler({ req: { headers: {}, headersDistinct: {} }, res: {} }),
      (error) => error.status === 401,
    );
});

/**
 * A request through a route's real handler over the real services: `{status,
 * headers, body}` for an answer it wrote, `{thrown}` for one it left to the app.
 */
async function send(w, name, param, documentId, body) {
  const records = createExportRecords({
    context: w.context,
    sources: {},
    resolution: {},
    tableDownloads: w.services,
  });
  const route = [...tableDownloadRoutes, ...exportRecordRoutes].find(
    (one) => one.name === name,
  );
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.method = "POST";
  req.url = route.path.replace(`{${param}}`, documentId);
  req.headers = { "content-type": "application/json" };
  req.headersDistinct = {
    "content-type": ["application/json"],
    cookie: [`${COOKIE_NAMES.session}=token`],
    origin: ["https://atlas.test"],
    "x-csrf-token": ["csrf"],
  };
  const answer = { headers: {} };
  const res = {
    setHeader: (header, value) => (answer.headers[header] = value),
    writeHead: (status) => (answer.status = status),
    end: (text) => (answer.body = JSON.parse(text)),
  };
  try {
    await route.handler({
      req,
      res,
      params: { [param]: documentId },
      requestId: "request-1",
      bodyLimit: 16 * 1024,
      dependencies: {
        identity: {
          authenticate: async () => w.as("bob"),
          authenticateUnsafe: async () => w.as("bob"),
        },
        tableDownloads: tableDownloadsAdapter({ tableDownloads: w.services }),
        exportRecords: exportRecordsAdapter({ records }),
      },
    });
  } catch (error) {
    assert.equal(answer.body, undefined);
    return { thrown: error };
  }
  return answer;
}

const REFUSING_ROUTES = [
  ["table-download-plan", "tableId", BODY],
  ["table-download-rows", "tableId", BODY],
  [
    "documents-export-records",
    "documentId",
    { acknowledgeUngoverned: true, ...BODY },
  ],
];

test("the routes name the column a customer view filters by: plan, rows and record", async () => {
  const w = supplied({
    options: {
      views: [
        "id: dear, name: Dear, kind: grid, filters: [{ key: cost, op: above, value: '1' }]",
      ],
    },
  });
  for (const [name, param, body] of REFUSING_ROUTES) {
    const answer = await send(w, name, param, w.ids.work, {
      ...body,
      view: "dear",
    });
    assert.equal(answer.thrown, undefined, name);
    assert.equal(answer.status, 422, name);
    assert.equal(answer.headers["Cache-Control"], "no-store", name);
    assert.deepEqual(
      answer.body,
      {
        error:
          "This view keeps its rows by a column that may not go to a customer. Choose another view.",
        code: "view-uses-internal",
        requestId: "request-1",
        key: "cost",
        table: "Work",
        column: "Cost",
      },
      name,
    );
  }
  assert.deepEqual([w.writes, w.audits], [[], []]);
});

test("a filter by a column of a table the person cannot open is never named", async () => {
  const w = supplied({
    suppliersFolder: "restricted",
    options: {
      views: [
        "id: far, name: Far, kind: grid, filters: [{ key: srate, op: above, value: '1' }]",
      ],
    },
  });
  for (const [name, param, body] of REFUSING_ROUTES) {
    const answer = await send(w, name, param, w.ids.work, {
      ...body,
      view: "far",
    });
    // Left to the app, whose body holds the code and the sentence alone.
    assert.equal(answer.body, undefined, name);
    assert.deepEqual(
      [answer.thrown.status, answer.thrown.code, answer.thrown.message],
      [403, "hidden-source", "This comes from a table you cannot open."],
      name,
    );
  }
});
