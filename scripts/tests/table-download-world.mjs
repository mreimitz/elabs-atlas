/**
 * DG-591: the real download services (server/managed/table-downloads.mjs) over
 * a recording database double, on the policy fixture's real decisions, for
 * managed-mcp-table-downloads.test.mjs: what a plan and the download switch
 * ask, cut down from the double in table-downloads.test.mjs (no pages of rows,
 * no fixed copies). It answers each statement by its text; the SQL itself is
 * proven by scripts/integration/managed-table-downloads.test.mjs.
 */
import { randomUUID } from "node:crypto";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { storeError } from "../../server/managed/store-errors.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { ownedRefusal } from "../../server/managed/owned-charts.mjs";
import { createTableDownloadServices } from "../../server/managed/table-downloads.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
/** An internal rate; never in a customer's plan or rows. */
export const SECRET = 1450;
export const PRIVATE_NAME = "Private Pat";

export const tableText = (title, columns, { views = [], colours = [] } = {}) =>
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

export const suppliersText = tableText("Suppliers", [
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

/**
 * `tables(ids)` answers `{ [name]: { text, published?, folder?, parent?,
 * rows? } }`; `switches` is the download switch a document was given.
 */
export function world(tables, { switches = {} } = {}) {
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
    f.facts.documents[id] = {
      ...structuredClone(base),
      id,
      title: one.title ?? name,
      kind: one.kind ?? "table",
      headRevisionId: head,
      publicationId: null,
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
    ["AS names_private", () => [{ names_private: false }]],
    [
      "AS private_answers",
      ([store]) =>
        Object.entries(docs)
          .filter(([, one]) => one.store === store)
          .map(([id, one]) => ({
            kind: "table",
            documentId: id,
            moved: false,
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
    [
      "FROM revisions",
      ([revision]) =>
        texts.has(revision)
          ? [{ source_bytes: Buffer.from(texts.get(revision)) }]
          : [],
    ],
    [
      "FROM table_stores WHERE document_id",
      ([id]) => (docs[id]?.text ? [{ id: docs[id].store }] : []),
    ],
    [
      "FROM table_stores s WHERE s.document_id",
      ([id]) => (docs[id]?.text ? [{ id: docs[id].store }] : []),
    ],
    ["pg_collation", () => [{ icu: true }]],
    ["set_config('enable_nestloop'", () => [{}]],
    [
      "FROM table_publication_answers WHERE proposal_id",
      () => [{ answers: { sources: {} } }],
    ],
    ["JOIN table_publication_answers", () => [{ answers: { sources: {} } }]],
    ["s.shown_in=", () => []],
    ["published_as", () => []],
    [
      "count(*) FILTER (WHERE",
      ([store]) => [{ n: live(store).length, marked: 0, settings_on: true }],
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
  };
}

const row = (n, cells, more = {}) => ({
  id: randomUUID(),
  position: String(n),
  cells,
  ...more,
});

/** Work links to Suppliers, whose rate is internal; both in the team folder. */
export function supplied({ options, suppliersFolder, ...rest } = {}) {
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

/** A workbook with Work and Suppliers in it. */
export const inWorkbook = (options) =>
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
