/**
 * DG-593: a Person column that changes type (server/managed/table-row-services.mjs
 * `applyDefinition`, server/managed/table-rows.mjs `convertColumnCells`) over a recording
 * database double, on the policy fixture's real decisions: which changes rewrite the cells, what
 * the statement is asked, and what the save answers. The double runs no SQL: the names, the way
 * back and the mark in the stored log are proven in
 * scripts/integration/managed-table-links.test.mjs and managed-table-publishing.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-person-column.test.mjs
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { convertColumnCells } from "../../server/managed/table-rows.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const PERSON = "type: person";
const TEXT = "type: text";
const visits = (who, label = "Who") => `table: 1
title: Visits
one: visit
columns:
  - { key: no, label: No, type: text }
${who ? `  - { key: who, label: ${label}, ${who} }\n` : ""}views:
  - { id: all, name: All, kind: grid }
`;

/** One table in the team folder; `earlier` are the texts of its older revisions, newest first. */
function world({ after, names = 1, earlier = [] }) {
  const f = fixture();
  const id = randomUUID();
  const revision = randomUUID();
  const dana = {
    ...f.actors.dana,
    id: randomUUID(),
    sessionId: randomUUID(),
    sessionVersion: "1",
  };
  // The fixture names people; a write's guard takes only an id.
  f.facts.subjects[dana.id] = { ...f.facts.subjects.dana, id: dana.id };
  f.facts.documents[id] = {
    ...structuredClone(f.facts.documents.shared),
    id,
    kind: "table",
    headRevisionId: revision,
    publicationId: null,
  };
  f.facts.revisions[revision] = {
    ...structuredClone(f.facts.revisions.draft),
    id: revision,
    documentId: id,
  };
  f.facts.history[id] = [revision];
  const conversions = [];
  const sent = [];
  const tx = {
    policyEpoch: 1,
    async query(text, values = []) {
      sent.push(text);
      if (text.startsWith("SELECT st.id FROM table_stores st WHERE"))
        return { rows: [{ id: randomUUID() }] };
      if (text.includes("INSERT INTO table_row_changes")) {
        conversions.push({ text, values });
        return {
          rows: [{ admitted: 1, applied: 1, seq: "3", rows: 2, names }],
        };
      }
      if (text.startsWith("SELECT source_bytes FROM revisions"))
        return { rows: [{ source_bytes: Buffer.from(after) }] };
      if (text.startsWith("SELECT r.source_bytes AS bytes"))
        return { rows: earlier.map((yaml) => ({ bytes: Buffer.from(yaml) })) };
      if (text.startsWith("SELECT EXISTS"))
        return {
          rows: [{ yes: earlier.some((yaml) => yaml.includes("person")) }],
        };
      if (text.includes("FROM table_stores WHERE"))
        return { rows: [{ id: randomUUID() }] };
      if (text.includes("published_as")) return { rows: [] };
      throw new Error(`unexpected statement: ${text.slice(0, 90)}`);
    },
  };
  const services = createTableRowServices({
    context: {
      settings: { tenantId: TENANT },
      store: { read: (fn) => fn(tx), transaction: (fn) => fn(tx) },
      authenticate: async (_tx, actor) => ({ actor, now: NOW }),
      load: async () => f.facts,
      decide(facts, actor, now, action, resource, operation = {}) {
        const decision = evaluatePolicy({
          actor,
          facts,
          now,
          action,
          resource,
          operation,
        });
        if (!decision.allowed) throw new StoreError("not-found");
      },
    },
  });
  return {
    conversions,
    sent,
    apply: (before) =>
      services.applyDefinition(tx, {
        actor: dana,
        documentId: id,
        before,
        yaml: after,
      }),
  };
}

const TYPES = [
  TEXT,
  "type: number",
  "type: date",
  "type: check",
  "type: choice, options: [Open]",
  'type: formula, formula: "{no}"',
];
/** The statement reads people and marks its change as the way back. */
const fromPeople = ({ text }) =>
  text.includes("LEFT JOIN public.subjects u") &&
  text.includes("jsonb_build_object('@person', true)");
const readsTheLog = ({ text }) => text.includes("FROM table_row_changes c");

test("a column that stops being a Person column is rewritten, whatever it becomes", async () => {
  for (const type of TYPES) {
    const w = world({ after: visits(type) });
    assert.deepEqual(
      await w.apply(visits(PERSON)),
      { namesWritten: true },
      type,
    );
    assert.equal(w.conversions.length, 1, type);
    assert.ok(fromPeople(w.conversions[0]), type);
  }
});

test("a change that wrote no name says so, and one that turns no column does nothing", async () => {
  const none = world({ after: visits(TEXT), names: 0 });
  assert.deepEqual(await none.apply(visits(PERSON)), { namesWritten: false });
  for (const [before, after] of [
    [visits(PERSON), visits(PERSON, "Visitor")],
    [visits(TEXT), visits("type: number")],
    [visits(null), visits(null)],
  ]) {
    const w = world({ after });
    assert.equal(await w.apply(before), undefined);
    assert.deepEqual(w.conversions, []);
  }
});

test("a column that becomes a Person column reads the log only when it can have been one", async () => {
  const first = world({ after: visits(PERSON), earlier: [visits(TEXT)] });
  await first.apply(visits(TEXT));
  assert.equal(first.conversions.length, 1);
  assert.equal(readsTheLog(first.conversions[0]), false);
  const again = world({
    after: visits(PERSON),
    earlier: [visits(TEXT), visits(PERSON)],
  });
  await again.apply(visits(TEXT));
  assert.equal(readsTheLog(again.conversions[0]), true);
  assert.equal(fromPeople(again.conversions[0]), false);
});

test("a removed column a restore brings back is measured against the type it had last", async () => {
  const w = world({
    after: visits(TEXT),
    earlier: [visits(null), visits(PERSON), visits(TEXT)],
  });
  assert.deepEqual(await w.apply(visits(null)), { namesWritten: true });
  assert.ok(fromPeople(w.conversions[0]));
  // Removed as text: its cells are text already.
  const text = world({
    after: visits(TEXT),
    earlier: [visits(null), visits(TEXT), visits(PERSON)],
  });
  assert.equal(await text.apply(visits(null)), undefined);
  assert.deepEqual(text.conversions, []);
});

test("a save that changes a column's type holds the store before anything else, also when no cell changes", async () => {
  const lock = /^SELECT st\.id FROM table_stores st WHERE .*FOR NO KEY UPDATE/;
  for (const [before, after, earlier] of [
    [visits(PERSON), visits(TEXT)],
    [visits(TEXT), visits("type: number")],
    [visits(TEXT), visits(null)],
    [visits(PERSON), visits(null)],
  ]) {
    const w = world({ after, earlier });
    await w.apply(before);
    assert.match(w.sent[0] ?? "", lock, after);
    assert.match(w.sent[0], /d\.published_as/);
  }
  // A new title, a new column and a new label change no type.
  for (const [before, after] of [
    [visits(TEXT), visits(TEXT).replace("Visits", "Trips")],
    [visits(null), visits(TEXT)],
    [visits(TEXT), visits(TEXT, "Visitor")],
  ]) {
    const w = world({ after });
    await w.apply(before);
    assert.ok(!w.sent.some((text) => text.includes("FOR NO KEY UPDATE")));
  }
});

/** The one statement `change` sends. */
async function statementOf(change) {
  const sent = [];
  const answer = await convertColumnCells(
    {
      async query(text, values) {
        sent.push({ text, values });
        return {
          rows: [{ admitted: 1, applied: 1, seq: "9", rows: 4, names: 3 }],
        };
      },
    },
    {
      storeId: randomUUID(),
      guard: {
        actorId: randomUUID(),
        epoch: 1,
        credential: { kind: "session", id: randomUUID(), version: "1" },
      },
      key: "who",
      via: "browser",
      ...change,
    },
  );
  assert.equal(sent.length, 1);
  return { ...sent[0], answer };
}

test("the conversion asks for people of the tenant only, hides a form's hidden names and marks only its own change", async () => {
  const { text, answer } = await statementOf({ from: { people: true } });
  assert.deepEqual(answer, { seq: 9, rows: 4, names: 3 });
  assert.match(text, /u\.tenant_id=\(SELECT tenant_id FROM s\)/);
  assert.match(text, /WHEN l\.hidden THEN NULL ELSE u\.display_name/);
  // On the side of what was, never on the side every reader is sent.
  const log = text.slice(text.indexOf("INSERT INTO table_row_changes"));
  const [before, now] = log.slice(0, log.indexOf("RETURNING")).split("nw.now");
  assert.ok(before.includes("@person"));
  assert.ok(!now.includes("@person"));
  const links = await statementOf({
    from: { closed: true, names: null },
  });
  assert.ok(!links.text.includes("@person"));
});

test("the names of a linked table are sent with whether each is a person's", async () => {
  const ids = [randomUUID(), randomUUID()];
  const people = [true, false];
  const { values, text } = await statementOf({
    from: { closed: false, names: { ids, texts: ["Ana Lima", "B-2"], people } },
  });
  assert.ok(values.some((value) => value === people));
  // A name Atlas took from the linked table is never written from the entry itself.
  assert.match(
    text,
    /CASE WHEN NOT COALESCE\(\(e\.v->>'p'\)::boolean, false\) THEN e\.v->>'t' END/,
  );
});
