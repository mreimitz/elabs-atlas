/**
 * The row services (server/managed/table-row-services.mjs) over the policy fixture's real
 * decisions and a database double that answers the erase statements by their text, so a test
 * reads the audit events an erase appends (DG-590). One table in the team folder, with a store
 * and three rows: Bob is a contributor there, Dana its folder owner, Erin an administrator.
 * What the statements do is proven by the database suites.
 */
import assert from "node:assert/strict";
import { fixture, NOW } from "../managed-policy-fixtures.mjs";
import { evaluatePolicy } from "../../../server/managed/policy.mjs";
import {
  StoreError,
  storeError,
} from "../../../server/managed/store-errors.mjs";
import { createTableRowServices } from "../../../server/managed/table-row-services.mjs";

const id = (tail) => `00000000-0000-4000-8000-0000000000${tail}`;
export const IDS = Object.freeze({
  tenant: id("01"),
  table: id("e1"),
  store: id("a1"),
  rows: Object.freeze([id("b1"), id("b2"), id("b3")]),
});
// Parsed definitions are kept by revision id, so each definition has its own.
const REVISIONS = { all: id("e2"), own: id("e3") };
const PEOPLE = { bob: id("c1"), dana: id("c2"), erin: id("c3") };

const yaml = (own) => `table: 1
title: Orders
one: order
rows: { change: contributors${own ? ", own: true" : ""} }
columns:
  - { key: no, label: Order, type: text }
views:
  - { id: all, name: All orders, kind: grid }
`;

/** The fixture with this world's uuids for its people, their directory ids and its tenant. */
function facts() {
  let text = JSON.stringify(fixture());
  const names = {
    ...PEOPLE,
    T: IDS.tenant,
    "entra-bob": id("f1"),
    "entra-dana": id("f2"),
    "entra-erin": id("f3"),
  };
  for (const [name, uuid] of Object.entries(names))
    text = text.replaceAll(`"${name}"`, `"${uuid}"`);
  return JSON.parse(text);
}

/**
 * `own` limits contributors to their own rows (`rows.own`). `config` goes to the services.
 * `home` is the document that holds the store once it is locked, null for the table itself, and
 * `stored: false` a table without a store that cannot get one (it went to Public meanwhile).
 * Answers `{ services, people, events, sent }`:
 * `events` the audit events in order, `sent` every statement's text.
 */
export function eraseWorld({
  own = false,
  config = { tableErasure: true },
  home = null,
  stored = true,
} = {}) {
  const f = facts();
  const revision = own ? REVISIONS.own : REVISIONS.all;
  f.facts.documents[IDS.table] = {
    ...structuredClone(f.facts.documents.shared),
    id: IDS.table,
    kind: "table",
    headRevisionId: revision,
    publicationId: null,
    folderId: "team",
  };
  // The services keep a table's store by its version, from one world to the next.
  if (!stored) f.facts.documents[IDS.table].version += 1;
  f.facts.revisions[revision] = {
    ...structuredClone(f.facts.revisions.draft),
    id: revision,
    documentId: IDS.table,
    reviewBasePublicationId: null,
  };
  f.facts.history[IDS.table] = [revision];
  const people = Object.fromEntries(
    Object.entries(PEOPLE).map(([name, uuid], at) => [
      name,
      { ...f.actors[uuid], sessionId: id(`d${at + 1}`) },
    ]),
  );
  const events = [];
  const sent = [];
  const held = { answers: 2, deleted: 1 };
  const passed = { admitted: 1, chk: { id: IDS.store, foreign_rows: 0 } };
  const statements = [
    [
      /public\.erase_table_rows\(/,
      (values) => {
        const list = values.find((value) => Array.isArray(value));
        return [{ ...passed, erased: list.length }];
      },
    ],
    [
      /AS foreign_rows/,
      (values) => {
        const list = values.find((value) => Array.isArray(value));
        return [
          {
            ...passed,
            rows: list.length,
            changes: 2,
            links: 0,
            threads: 0,
            pictures: 0,
          },
        ];
      },
    ],
    [
      /a\.answers, a\.deleted/,
      () => [
        {
          store_id: IDS.store,
          document_id: IDS.table,
          title: "Orders",
          ...held,
        },
      ],
    ],
    [
      /^SELECT r\.store_id, r\.id FROM/,
      () => IDS.rows.map((row) => ({ store_id: IDS.store, id: row })),
    ],
    [/to_char\(r\.created_at/, () => []],
    [/FROM revisions/, () => [{ source_bytes: Buffer.from(yaml(own)) }]],
    [
      /^SELECT id FROM table_stores WHERE document_id/,
      () => (stored ? [{ id: IDS.store }] : []),
    ],
    [/^SELECT id FROM table_stores WHERE id=/, () => [{ id: IDS.store }]],
    [
      /^SELECT d\.head_revision_id AS id/,
      () => [{ id: revision, shown: null, home }],
    ],
    [/^INSERT INTO table_stores/, () => []],
    [/^SELECT ts\.id FROM table_stores/, () => []],
  ];
  const subject = (uuid) => ({
    ...f.actors[uuid],
    displayName: "Someone",
    suspendedAt: null,
    atlasAdministrator: uuid === PEOPLE.erin,
  });
  const tx = {
    policyEpoch: 1,
    async query(text, values = []) {
      sent.push(text);
      const found = statements.find(([at]) => at.test(text));
      assert.ok(found, `unexpected statement: ${text.slice(0, 90)}`);
      return { rows: found[1](values) };
    },
    audit: { append: async (event) => void events.push(event) },
    subjects: { get: async (uuid) => subject(uuid) },
    readModels: {
      withMetadataBudget: () => ({
        subjects: { get: async ({ id: uuid }) => subject(uuid) },
      }),
    },
    administration: {
      user: async ({ id: uuid }) => ({
        id: uuid,
        tenantId: IDS.tenant,
        suspendedAt: null,
        eligibility: "eligible",
        groupMember: false,
        atlasAdministrator: false,
        invitation: null,
      }),
    },
  };
  // As the real store does: what a transaction throws comes out mapped.
  const run = async (fn) => {
    try {
      return await fn(tx);
    } catch (error) {
      throw storeError(error);
    }
  };
  const context = {
    settings: { tenantId: IDS.tenant },
    store: { read: run, transaction: run },
    async authenticate(_tx, actor) {
      const readBudget = { metadataBytes: 1000000 };
      return { actor, now: NOW, readBudget };
    },
    load: async () => f.facts,
    decide(given, actor, now, action, resource, operation = {}) {
      const decision = evaluatePolicy({
        actor,
        facts: given,
        now,
        action,
        resource,
        operation,
      });
      if (!decision.allowed) throw new StoreError("not-found");
    },
  };
  const cursorCodec = {
    encode: (value) => Buffer.from(JSON.stringify(value)).toString("base64url"),
    decode: (text) => JSON.parse(Buffer.from(text, "base64url").toString()),
  };
  return {
    services: createTableRowServices({ context, cursorCodec, ...config }),
    people,
    events,
    sent,
  };
}

/** Fails when `event` names the table, its store or one of its rows anywhere. */
export function namesNoTable(event) {
  const text = JSON.stringify(event);
  for (const named of [IDS.table, IDS.store, ...IDS.rows])
    assert.ok(!text.includes(named), `${event.action} names ${named}: ${text}`);
}
