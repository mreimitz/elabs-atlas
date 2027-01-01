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
import { VERSIONS_MAX } from "../../server/managed/table-in-public.mjs";
import { convertColumnCells } from "../../server/managed/table-rows.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const PERSON = "type: person";
const TEXT = "type: text";
/** A version whose bytes are no UTF-8 text. */
const BROKEN = "\u00ff\u00fe";
const visits = (who, label = "Who") => `table: 1
title: Visits
one: visit
columns:
  - { key: no, label: No, type: text }
${who ? `  - { key: who, label: ${label}, ${who} }\n` : ""}views:
  - { id: all, name: All, kind: grid }
`;

/**
 * One table in the team folder; `earlier` are the texts of its older revisions, newest first.
 * `inPublic`: its rows are those of a document in Public with this text,
 * `inTrash` while that one is in the Trash, `inPublicBefore` its older texts,
 * newest first. `filled`: whether rows have a value under a key no version
 * that was looked at has. `linked`: another table, its text as `published` and
 * as it is `now`, `cells` the stored cells of its rows. `who` applies it.
 * `fixed`: it has no rows of its own and shows a fixed copy, which was sent
 * with the text `taken` and `published` with that one (the same by default).
 * `publications`: `{ of, at }`, the older text by its index, and when: an older
 * text with index `i` was saved at `-i`. `elsewhere`: a fixed copy of its rows is
 * shown by another table.
 */
function world({
  after,
  names = 1,
  earlier = [],
  inPublic = null,
  inTrash = false,
  inPublicBefore = [],
  filled = false,
  linked = null,
  fixed = null,
  publications = [],
  elsewhere = false,
  who = "dana",
}) {
  const f = fixture();
  const id = randomUUID();
  const revision = randomUUID();
  const dana = {
    ...f.actors[who],
    id: randomUUID(),
    sessionId: randomUUID(),
    sessionVersion: "1",
  };
  // The fixture names people; a write's guard takes only an id.
  f.facts.subjects[dana.id] = { ...f.facts.subjects[who], id: dana.id };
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
  const shown = randomUUID();
  const shownRevision = randomUUID();
  if (inPublic !== null) {
    f.facts.documents[id].publishedAs = shown;
    f.facts.documents[shown] = {
      ...structuredClone(f.facts.documents[id]),
      id: shown,
      publishedAs: null,
      headRevisionId: shownRevision,
    };
    f.facts.revisions[shownRevision] = {
      ...structuredClone(f.facts.revisions.draft),
      id: shownRevision,
      documentId: shown,
    };
    f.facts.history[shown] = [shownRevision];
  }
  const other = linked && {
    now: randomUUID(),
    shown: randomUUID(),
    publication: randomUUID(),
    store: randomUUID(),
  };
  if (linked) {
    f.facts.documents[linked.id] = {
      ...structuredClone(f.facts.documents[id]),
      id: linked.id,
      headRevisionId: other.now,
      publicationId: other.publication,
    };
    for (const revisionId of [other.now, other.shown])
      f.facts.revisions[revisionId] = {
        ...structuredClone(f.facts.revisions.draft),
        id: revisionId,
        documentId: linked.id,
        reviewBasePublicationId: null,
      };
    f.facts.proposals[other.publication] = {
      ...structuredClone(f.facts.proposals.q7),
      id: other.publication,
      targetDocumentId: linked.id,
      submittedDocumentId: linked.id,
      submittedRevisionId: other.shown,
    };
    f.facts.publications[other.publication] = {
      ...structuredClone(f.facts.publications.p7),
      id: other.publication,
      documentId: linked.id,
      revisionDocumentId: linked.id,
      revisionId: other.shown,
      proposalId: other.publication,
    };
    f.facts.history[linked.id] = [other.now, other.shown];
  }
  /** What the database answers about the linked table, or null. */
  const aboutLinked = (text, values) => {
    if (text.startsWith("SELECT answers FROM table_publication_answers"))
      return [{ answers: { rows: "move" } }];
    if (text.startsWith("SELECT a.answers FROM publications")) return [];
    if (text.startsWith("SELECT source_bytes") && values[1] === linked.id)
      return [
        {
          source_bytes: Buffer.from(
            values[0] === other.now ? linked.now : linked.published,
          ),
        },
      ];
    if (text.startsWith("SELECT id FROM table_stores WHERE document_id"))
      return values[0] === linked.id ? [{ id: other.store }] : null;
    if (text.startsWith("SELECT s.id FROM table_stores s WHERE s.document_id"))
      return [{ id: other.store }];
    if (/^SELECT r\.id,\s+\(SELECT jsonb_object_agg/.test(text))
      return linked.cells.map((cells) => ({ id: randomUUID(), cells }));
    if (!text.startsWith("WITH") && text.includes("r.via_form IS NOT NULL"))
      return [];
    return null;
  };
  const older = inPublicBefore.map((yaml) => ({
    id: randomUUID(),
    source_bytes: Buffer.from(yaml),
  }));
  const texts = earlier.map((yaml) => ({
    id: randomUUID(),
    bytes: Buffer.from(yaml, yaml === BROKEN ? "latin1" : "utf8"),
  }));
  if (fixed) {
    // Only a published table is asked for a copy.
    const publication = randomUUID();
    f.facts.documents[id].publicationId = publication;
    f.facts.proposals[publication] = {
      ...structuredClone(f.facts.proposals.q7),
      id: publication,
      targetDocumentId: id,
      submittedDocumentId: id,
      submittedRevisionId: revision,
    };
    f.facts.publications[publication] = {
      ...structuredClone(f.facts.publications.p7),
      id: publication,
      documentId: id,
      revisionDocumentId: id,
      revisionId: revision,
      proposalId: publication,
    };
    f.facts.revisions[revision].reviewBasePublicationId = null;
  }
  const copy = fixed && {
    [randomUUID()]: fixed.taken,
    [randomUUID()]: fixed.published ?? fixed.taken,
  };
  const [takenBy, publishedBy] = Object.keys(copy ?? {});
  /** What the database answers about the fixed copy, or null. */
  const aboutCopy = (text, values) => {
    if (text.includes("FROM table_stores WHERE")) return [];
    if (text.includes("UNION ALL"))
      return [
        {
          id: randomUUID(),
          kind: "copy",
          document_id: id,
          created_at: 0,
          source_store_id: randomUUID(),
        },
      ];
    if (text.startsWith("SELECT r.id AS taken_id"))
      return [
        {
          taken_id: takenBy,
          taken_of: shown,
          revision_id: publishedBy,
          revision_document_id: id,
        },
      ];
    if (text.startsWith("SELECT source_bytes") && copy[values[0]])
      return [{ source_bytes: Buffer.from(copy[values[0]]) }];
    return null;
  };
  const conversions = [];
  const sent = [];
  const tx = {
    policyEpoch: 1,
    comments: { peopleNames: async () => linked?.people ?? [] },
    async query(text, values = []) {
      sent.push(text);
      const rows = linked
        ? aboutLinked(text, values)
        : fixed && aboutCopy(text, values);
      if (rows) return { rows };
      if (text.startsWith("SELECT st.id, st.document_id FROM table_stores st"))
        return {
          rows: fixed
            ? []
            : [{ id: randomUUID(), document_id: inPublic ? shown : id }],
        };
      if (text.includes("INSERT INTO table_row_changes")) {
        conversions.push({ text, values });
        return {
          rows: [{ admitted: 1, applied: 1, seq: "3", rows: 2, names }],
        };
      }
      if (text.startsWith("SELECT source_bytes FROM revisions"))
        return {
          rows: [
            {
              source_bytes: Buffer.from(
                values[0] === shownRevision ? inPublic : after,
              ),
            },
          ],
        };
      if (text.startsWith("SELECT r.id FROM revisions r JOIN documents d"))
        return { rows: texts.map(({ id }) => ({ id })) };
      if (text.startsWith("SELECT r.id, r.source_bytes AS bytes"))
        return { rows: texts.filter((one) => values[0].includes(one.id)) };
      if (text.startsWith("SELECT k FROM unnest"))
        return { rows: filled ? values[1].map((k) => ({ k })) : [] };
      // Whether the column was a link before: the versions that name both, then their texts.
      if (text.startsWith("WITH RECURSIVE o(id)"))
        return {
          rows: texts
            .filter(({ bytes }) =>
              ["link", ...values[1]].every((word) => bytes.includes(word)),
            )
            .map(({ id }) => ({ id })),
        };
      if (text.startsWith("SELECT r.source_bytes AS bytes"))
        return { rows: texts.filter((one) => values[0].includes(one.id)) };
      // Whether the text before a link was open to everyone who reads the table.
      if (text.startsWith("SELECT d.id FROM documents d WHERE d.id=$1::uuid"))
        return {
          rows: inPublic === null && !elsewhere ? [{ id: values[0] }] : [],
        };
      if (text.startsWith("SELECT v.id FROM revisions v"))
        return {
          rows: texts
            .slice(0, Number(text.match(/LIMIT (\d+)$/)[1]))
            .map(({ id }) => ({ id })),
        };
      if (text.startsWith("SELECT EXISTS (SELECT 1 FROM publications p")) {
        const made = -texts.findIndex(({ id }) => id === values[1]);
        const last = publications
          .filter(({ at }) => at < made)
          .sort((a, b) => b.at - a.at)[0];
        return {
          rows: [
            {
              ever: publications.length > 0,
              id: last ? texts[last.of].id : null,
            },
          ],
        };
      }
      if (text.startsWith("SELECT EXISTS"))
        return {
          rows: [{ yes: earlier.some((yaml) => yaml.includes("person")) }],
        };
      if (text.includes("FROM table_stores WHERE"))
        return { rows: inPublic === null ? [{ id: randomUUID() }] : [] };
      if (inPublic !== null && text.includes("UNION ALL"))
        return {
          rows: [
            {
              id: randomUUID(),
              kind: "table",
              document_id: shown,
              in_trash: inTrash,
            },
          ],
        };
      if (inPublic !== null && text.includes("AS revision_id"))
        return { rows: [{ id: shown, revision_id: shownRevision }] };
      if (text.startsWith("SELECT head_revision_id AS id FROM documents"))
        return { rows: [{ id: shownRevision }] };
      if (text.startsWith("SELECT r.id FROM revisions r"))
        return { rows: [{ id: shownRevision }, ...older] };
      if (text.startsWith("SELECT r.id, r.source_bytes FROM revisions r"))
        return { rows: older };
      if (text.includes("published_as")) return { rows: [] };
      throw new Error(`unexpected statement: ${text.slice(0, 90)}`);
    },
  };
  const services = createTableRowServices({
    context: {
      settings: { tenantId: TENANT, limits: { maxFolderDepth: 8 } },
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
    /** The text is published over a table in a team folder, sent with `answers`. */
    published: (answers) =>
      services.publishing.published(
        {
          ...tx,
          query: async (text, values) =>
            text.startsWith("SELECT answers FROM table_publication_answers")
              ? { rows: answers ? [{ answers }] : [] }
              : /^(UPDATE table_stores SET shown_in|SELECT s\.id FROM)/.test(
                    text,
                  )
                ? { rows: [] }
                : tx.query(text, values),
          readModels: {
            withMetadataBudget: () => ({
              folders: { areaSlots: async () => [] },
              metadataConsumption: () => ({ total: "0" }),
            }),
          },
        },
        dana,
        { readBudget: { metadataBytes: "1000" } },
        {
          proposalId: randomUUID(),
          submitted: { id: shown, kind: "table", publishedAs: null },
          target: {
            id,
            kind: "table",
            title: "Visits",
            folderId: randomUUID(),
          },
          revision: { id: revision, documentId: id },
          previousPublicationId: randomUUID(),
        },
      ),
    apply: (before, more = {}) =>
      services.applyDefinition(tx, {
        ...more,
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
/** The statement reads people and marks what was there as people: the way back. */
const fromPeople = ({ text }) =>
  text.includes("LEFT JOIN public.subjects u") &&
  /'@person', jsonb_build_object\('who', true\)/.test(text);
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

test("the older versions are read a few at a time, and no more than it needs", async () => {
  const reads = ({ sent }) =>
    sent.filter((text) => text.startsWith("SELECT r.id, r.source_bytes AS"))
      .length;
  const soon = world({
    after: visits(TEXT),
    earlier: [visits(PERSON), ...Array(400).fill(visits(null))],
  });
  assert.deepEqual(await soon.apply(visits(null)), { namesWritten: true });
  assert.equal(reads(soon), 1);
  // As many as are looked at, the last of them with the column.
  const last = world({
    after: visits(TEXT),
    earlier: [...Array(VERSIONS_MAX - 1).fill(visits(null)), visits(PERSON)],
  });
  assert.deepEqual(await last.apply(visits(null)), { namesWritten: true });
});

test("a column nobody can tell the values of is not brought back, and a new one is no such column", async () => {
  const earlier = [...Array(VERSIONS_MAX).fill(visits(null)), visits(PERSON)];
  const old = world({ after: visits(TEXT), earlier, filled: true });
  await assert.rejects(old.apply(visits(null)), (error) => {
    assert.equal(error.code, "invalid-content");
    assert.match(
      JSON.stringify(error.storyProblems),
      /columns\[1\]\.key: The table had the column Who too many versions ago .*"column-too-old"/,
    );
    return true;
  });
  assert.deepEqual(old.conversions, []);
  const fresh = world({ after: visits(TEXT), earlier });
  assert.equal(await fresh.apply(visits(null)), undefined);
});

test("a save that changes a column's type holds the store before anything else, also when no cell changes", async () => {
  const lock =
    /^SELECT st\.id, st\.document_id FROM table_stores st WHERE .*FOR NO KEY UPDATE/;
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
  // What was there were people, what is there now is none; of links neither side.
  const sides = (statement) => {
    const log = statement.slice(
      statement.indexOf("INSERT INTO table_row_changes"),
    );
    return log.slice(0, log.indexOf("RETURNING")).split("nw.now");
  };
  const people = /'@person', jsonb_build_object\('who', true\)/;
  const nobody = "'@person', '{}'::jsonb";
  const [before, now] = sides(text);
  assert.match(before, people);
  assert.ok(now.includes(nobody));
  const links = await statementOf({
    from: { closed: true, names: null },
  });
  for (const side of sides(links.text)) assert.ok(side.includes(nobody));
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

test("a text that looks like an id stays a text in a Person column", async () => {
  const { text } = await statementOf({ to: { people: true, back: true } });
  const made = text.slice(text.indexOf("mk AS"), text.indexOf("fl AS"));
  // The person its last change took away first, then any text as one that fits nobody.
  assert.match(
    made,
    /CASE WHEN bk\.id IS NOT NULL THEN bk\.cell WHEN jsonb_typeof\(l\.cells->'who'\)='string' THEN jsonb_build_object\('v', l\.cells->'who', 'bad', true\) ELSE l\.cells->'who' END/,
  );
});

/** The words of a text are looked for in the log: a name Atlas took is marked again. */
const tracesWords = ({ text }) => text.includes("ty AS MATERIALIZED");

test("a text that becomes a link again is traced in the log, and only when it can have been one", async () => {
  // No table of the double is open to dana; an approval goes on without it.
  const again = visits(`type: link, table: ws/${randomUUID()}`);
  const before = visits(`type: link, table: ws/${randomUUID()}`);
  const other = visits(TEXT).replace(
    "label: No, type: text",
    "label: link, type: text",
  );
  const traced = async (from, earlier) => {
    const w = world({ after: again, earlier });
    await w.apply(from, { approval: true });
    assert.equal(w.conversions.length, 1);
    return tracesWords(w.conversions[0]);
  };
  assert.equal(await traced(visits(TEXT), [visits(TEXT), before]), true);
  // A person's name takes no mark, and a text beside it in the column does.
  assert.equal(await traced(visits(PERSON), [visits(PERSON), before]), true);
  // It never was a link; the word stands elsewhere in the text.
  assert.equal(await traced(visits(TEXT), [visits(TEXT), other]), false);
  // A version nobody can read, or more than are looked at: the log decides.
  assert.equal(await traced(visits(TEXT), ["who: link"]), true);
  assert.equal(
    await traced(visits(TEXT), Array(VERSIONS_MAX + 1).fill(other)),
    true,
  );
  // A link's own entries say what was typed.
  assert.equal(await traced(before, [before]), false);
});

test("whether a column was a link is asked of every table it was copied from", async () => {
  const w = world({
    after: visits(`type: link, table: ws/${randomUUID()}`),
    earlier: [visits(TEXT)],
  });
  await w.apply(visits(TEXT), { approval: true });
  const asked = w.sent.find((text) => text.startsWith("WITH RECURSIVE o(id)"));
  assert.match(asked, /copy_origins c WHERE c\.document_id=o\.id/);
  assert.match(asked, /d\.published_as=o\.id/);
});

test("a name Atlas took stays marked in the link the words become", async () => {
  const names = { ids: [randomUUID()], texts: ["North"], people: [false] };
  const to = { storeId: randomUUID(), many: false, names };
  const made = ({ text }) =>
    text.slice(text.indexOf("mk AS"), text.indexOf("fl AS"));
  const marks =
    "CASE WHEN y.taken THEN jsonb_build_object('p', true) ELSE '{}'::jsonb END";
  // Text again: what the log does not show somebody type.
  const back = await statementOf({ to: { ...to, traced: true } });
  assert.ok(made(back).includes(marks));
  assert.ok(made(back).includes("(pc.taken OR un.id IS NOT NULL) AS atlas"));
  assert.ok(
    made(back).includes("LEFT JOIN un ON un.id=pc.id AND un.o=pc.o"),
    "by the piece of text",
  );
  // A link to another table: the row's name, unless somebody typed these words.
  const from = { closed: false, names };
  const over = await statementOf({ from, to: { ...to, traced: true } });
  assert.equal(tracesWords(over), false);
  assert.ok(made(over).includes(marks));
  assert.match(
    over.text,
    /\(btrim\(o\.name\) <> '' AND \(\(\(e\.v->'p'\) = 'true'::jsonb\) IS TRUE OR lower\(btrim\(o\.name\)\) IS DISTINCT FROM lower\(btrim\(e\.v->>'t'\)\)\)\) IS TRUE AS taken/,
  );
  // Never traced: the log is not read.
  assert.equal(tracesWords(await statementOf({ to })), false);
});

/** Whether a change of the link `who` (`earlier`: its older texts) keeps the words that name no row. */
async function keepsWords({ to = TEXT, earlier, writtenBy, ...more }) {
  const w = world({ after: visits(to), earlier, ...more });
  await w.apply(earlier[0], {
    approval: true,
    ...(writtenBy ? { writtenBy } : {}),
  });
  assert.equal(w.conversions.length, 1);
  return w.conversions[0].text.includes("kp AS MATERIALIZED");
}

test("a word that names no row stays only where everyone who reads the column read its text", async () => {
  const FIRMS = `type: link, table: ws/${randomUUID()}`;
  const DESKS = `type: link, table: ws/${randomUUID()}`;
  const [L, D, T] = [visits(FIRMS), visits(DESKS), visits(TEXT)];
  for (const [says, kept, given] of [
    ["never published", true, { earlier: [L, T] }],
    [
      "to another table",
      true,
      { to: `type: link, table: ws/${randomUUID()}`, earlier: [L, T] },
    ],
    ["two links in a row", true, { earlier: [D, L, L, T] }],
    [
      "the text was published",
      true,
      { earlier: [L, T, L], publications: [{ of: 1, at: -0.5 }] },
    ],
    [
      "an older version of the same text was published",
      true,
      { earlier: [L, T, T, L], publications: [{ of: 2, at: -1.5 }] },
    ],
    [
      "only the link before the text was published",
      false,
      { earlier: [L, T, L], publications: [{ of: 2, at: -1.5 }] },
    ],
    [
      "a text was published, but not the last one",
      false,
      {
        earlier: [L, T, L, T],
        publications: [
          { of: 3, at: -2.5 },
          { of: 2, at: -1.5 },
        ],
      },
    ],
    [
      "an older text was published, and nothing since",
      false,
      { earlier: [L, T, L, T], publications: [{ of: 3, at: -2.5 }] },
    ],
    [
      "the text was published only once it was a link",
      false,
      { earlier: [L, T], publications: [{ of: 1, at: 0.5 }] },
    ],
    [
      "the published version had it as a number",
      false,
      {
        earlier: [L, T, visits("type: number")],
        publications: [{ of: 2, at: -1.5 }],
      },
    ],
    [
      "the published version lacked it",
      false,
      { earlier: [L, T, visits(null)], publications: [{ of: 2, at: -1.5 }] },
    ],
    [
      "it was a formula before",
      false,
      { earlier: [L, visits('type: formula, formula: "{no}"'), T] },
    ],
    ["it was new as a link", false, { earlier: [L, visits(null), T] }],
    ["it always was a link", false, { earlier: [L, L] }],
    ["a version is unreadable", false, { earlier: [L, "no: table", T] }],
    ["its bytes are no text", false, { earlier: [L, BROKEN, T] }],
    ["a fixed copy is elsewhere", false, { earlier: [L, T], elsewhere: true }],
    [
      "more versions than are looked at",
      false,
      { earlier: [...Array(VERSIONS_MAX).fill(L), T] },
    ],
    [
      "one version fewer",
      true,
      { earlier: [...Array(VERSIONS_MAX - 1).fill(L), T] },
    ],
    [
      "its rows came with this publication",
      false,
      { earlier: [L, T], writtenBy: randomUUID() },
    ],
  ])
    assert.equal(await keepsWords(given), kept, says);
});

test("only a column that leaves a link is asked whether its text was open", async () => {
  const LINK = `type: link, table: ws/${randomUUID()}`;
  const asked = async (after, before) => {
    const w = world({ after: visits(after), earlier: [visits(before)] });
    await w.apply(visits(before), { approval: true });
    return w.sent.filter((text) =>
      text.startsWith("SELECT d.id FROM documents d WHERE d.id="),
    ).length;
  };
  assert.equal(await asked(TEXT, LINK), 1);
  assert.equal(await asked(LINK, TEXT), 0);
  assert.equal(await asked(TEXT, PERSON), 0);
});

test("a word of the text a link was made from stays, marked as Atlas's", async () => {
  const names = { ids: [randomUUID()], texts: ["North"], people: [false] };
  const to = { storeId: randomUUID(), many: false, names };
  const from = { closed: false, names, open: true };
  const taken = "((e.v->'p') = 'true'::jsonb) IS TRUE";
  for (const change of [{ from }, { from, to }]) {
    const { text } = await statementOf(change);
    const kept = text.slice(text.indexOf("kp AS"), text.indexOf("pa AS"));
    // The cell's last change, and only when it made a text a link.
    assert.ok(
      kept.includes(
        "(c.before ? 'who' OR c.after ? 'who') ORDER BY c.seq DESC LIMIT 1",
      ),
      text,
    );
    assert.ok(
      kept.includes(
        "WHERE jsonb_typeof(x.now)='array' AND jsonb_typeof(x.was) <> 'array'",
      ),
    );
    const pieces = text.slice(text.indexOf("pa AS"), text.indexOf("pc AS"));
    assert.ok(pieces.includes("CASE WHEN kp.id IS NOT NULL OR NOT COALESCE("));
    assert.ok(pieces.includes("IS TRUE OR kp.id IS NOT NULL AS taken"));
    // An entry that names a row goes by the row, as before.
    assert.ok(
      pieces.includes(
        `LEFT JOIN kp ON kp.id=l.id AND ${taken} AND NOT e.v ? 'id' AND kp.word=lower(btrim(e.v->>'t', '`,
      ),
    );
  }
  // Never for a text its readers may not have read, nor for people.
  for (const change of [
    { from: { ...from, open: false } },
    { from: { closed: false, names } },
    { from: { people: true, open: true } },
    { to },
  ])
    assert.ok(!(await statementOf(change)).text.includes("kp"));
});

/** What one save writes for the rows of `linked`, whose link `who` it turns into text. */
async function namesWritten(linked) {
  const id = randomUUID();
  const w = world({
    // A reader opens it as it was published; the rows follow its newest text.
    who: "alice",
    after: visits(TEXT),
    linked: { id, ...linked },
  });
  await w.apply(visits(`type: link, table: ws/${id}`), { approval: true });
  assert.equal(w.conversions.length, 1);
  const { values } = w.conversions[0];
  return { said: JSON.stringify(values), lists: values.filter(Array.isArray) };
}
const firms = (...columns) =>
  `table: 1\ntitle: Firms\none: firm\ncolumns:\n${columns
    .map(([key, rest]) => `  - { key: ${key}, label: ${key}, ${rest} }\n`)
    .join("")}views:\n  - { id: all, name: All, kind: grid }\n`;
const hasList = ({ lists, said }, names) =>
  assert.ok(
    lists.some((list) => JSON.stringify(list) === JSON.stringify(names)),
    said,
  );

test("the rows of a linked table that is named by people only since its publication give names, never ids", async () => {
  const [known, unknown, typed] = [randomUUID(), randomUUID(), randomUUID()];
  const written = await namesWritten({
    published: firms(["lead", TEXT]),
    now: firms(["lead", PERSON]),
    cells: [
      { lead: known },
      { lead: unknown },
      // Words someone typed, also when they look like an id.
      { lead: { v: "Typed", bad: true } },
      { lead: { v: typed, bad: true } },
    ],
    people: [{ id: known, displayName: "Ada" }],
  });
  // Somebody unknown gives no name, so that row is not in the list at all.
  hasList(written, ["Ada", "Typed", typed]);
  assert.ok(!written.said.includes(known) && !written.said.includes(unknown));
});

test("a Person column added since the publication empties no name that does not read it", async () => {
  const known = randomUUID();
  const ok = ["ok", "type: check"];
  const name = ["name", `type: formula, formula: 'IF({ok}, "Yes", "No")'`];
  const cells = [
    { ok: true, lead: known },
    { ok: false, lead: known },
  ];
  // The published version has no such column at all.
  const lacking = await namesWritten({
    published: firms(ok, name),
    now: firms(ok, name, ["lead", PERSON]),
    cells,
  });
  hasList(lacking, ["Yes", "No"]);
  // It has it, as a check, and its name does not read it.
  const unread = await namesWritten({
    published: firms(ok, name, ["lead", "type: check"]),
    now: firms(ok, name, ["lead", PERSON]),
    cells,
  });
  hasList(unread, ["Yes", "No"]);
  // It reads it, through another formula: the person's name, never an id.
  const through = (type) =>
    firms(
      ["lead", type],
      ["name", "type: formula, formula: '{said} & \"!\"'"],
      ["said", "type: formula, formula: '{lead} & \"\"'"],
    );
  const read = await namesWritten({
    published: through("type: check"),
    now: through(PERSON),
    cells,
    people: [{ id: known, displayName: "Ada" }],
  });
  assert.ok(!read.said.includes(known), read.said);
  assert.match(read.said, /"Ada!?"/);
});

test("an approval rewrites the rows of an approver who may not write them", async () => {
  // Bob is a contributor: he reads the table itself, and its `rows` let only owners change them.
  // The same change as a save of his own is refused for that, not as a table he cannot find.
  const onlyOwners = (who) => `${visits(who)}rows: { change: owners }\n`;
  const save = world({ after: onlyOwners(TEXT), who: "bob" });
  await assert.rejects(save.apply(onlyOwners(PERSON)), { code: "forbidden" });
  assert.deepEqual(save.conversions, []);
  const w = world({ after: onlyOwners(TEXT), who: "bob" });
  assert.deepEqual(await w.apply(onlyOwners(PERSON), { approval: true }), {
    namesWritten: true,
  });
  assert.equal(w.conversions.length, 1);
  assert.ok(fromPeople(w.conversions[0]));
  assert.match(w.sent[0], /FOR NO KEY UPDATE/);
});

test("an approval is not stopped by a link to a table the approver cannot open", async () => {
  const link = visits(`type: link, table: ws/${randomUUID()}`);
  const save = world({ after: link });
  await assert.rejects(save.apply(visits(PERSON)));
  const w = world({ after: link });
  assert.deepEqual(await w.apply(visits(PERSON), { approval: true }), {
    namesWritten: true,
  });
  // The names become texts of links; no row is linked.
  assert.ok(w.conversions[0].text.includes("jsonb_build_object('t', y.t)"));
  assert.ok(!w.conversions[0].text.includes("INSERT INTO table_links"));
});

test("an approval for a table whose rows are not its own rewrites nothing", async () => {
  const w = world({ after: visits(TEXT), inPublic: visits(PERSON) });
  assert.equal(await w.apply(visits(PERSON), { approval: true }), undefined);
  assert.deepEqual(w.conversions, []);
});

test("an approval for such a table is not stopped by a column nobody can tell the values of", async () => {
  // Brought back after more versions than are looked at: its rows are elsewhere and stay.
  const w = world({
    after: visits(TEXT),
    earlier: [...Array(VERSIONS_MAX).fill(visits(null)), visits(PERSON)],
    filled: true,
    inPublic: visits(PERSON),
  });
  assert.equal(await w.apply(visits(null), { approval: true }), undefined);
  assert.deepEqual(w.conversions, []);
});

test("a draft may give a column the type it has in Public, and no other", async () => {
  for (const [before, after, inPublic] of [
    [PERSON, TEXT, TEXT],
    [TEXT, PERSON, PERSON],
  ]) {
    const w = world({ after: visits(after), inPublic: visits(inPublic) });
    assert.equal(await w.apply(visits(before)), undefined);
    assert.deepEqual(w.conversions, [], "no cell is rewritten a second time");
  }
  for (const [before, after, inPublic] of [
    [PERSON, TEXT, PERSON],
    [TEXT, PERSON, TEXT],
  ]) {
    const w = world({ after: visits(after), inPublic: visits(inPublic) });
    await assert.rejects(w.apply(visits(before)), (error) =>
      JSON.stringify([
        error,
        error.details,
        error.problems,
        error.cause,
      ]).includes("column-in-public"),
    );
    assert.deepEqual(w.conversions, []);
  }
});

test("a draft's text becomes a number only where Public has no person or link either", async () => {
  const LINKED = `type: link, table: ws/${randomUUID()}`;
  const change = (before, after, inPublic, more = {}) => {
    const w = world({ after: visits(after), inPublic, ...more });
    return w.apply(visits(before)).then(() => w.sent);
  };
  for (const inTrash of [false, true])
    for (const [before, after, there] of [
      [TEXT, "type: number", PERSON],
      [TEXT, "type: number", LINKED],
      ["type: number", TEXT, PERSON],
      // Public has text: a person may become text, and nothing else.
      [PERSON, "type: number", TEXT],
      [PERSON, TEXT, "type: number"],
    ]) {
      const problem = await refusalOf(
        change(before, after, visits(there), { inTrash }),
      );
      assert.equal(problem.code, "column-in-public", `${before} > ${after}`);
      assert.match(
        problem.message,
        inTrash
          ? /^columns\[1\]\.type: The rows belong to the table in Public, which is in the Trash\./
          : /^columns\[1\]\.type: The column Who is shown in Public\./,
      );
    }
  // Removed in Public as a Person column: it counts as what it was there.
  const removed = await refusalOf(
    change(TEXT, "type: number", visits(null), {
      inPublicBefore: [visits(PERSON)],
    }),
  );
  assert.match(
    removed.message,
    /which does not have the column Who\. Add a new column/,
  );
  for (const [there, more] of [
    [visits(TEXT)],
    [visits("type: number")],
    [visits("type: date")],
    [visits(TEXT), { inTrash: true }],
    // The draft's alone.
    [visits(null), {}],
    [visits(null), { inPublicBefore: [visits(TEXT)] }],
  ])
    await change(TEXT, "type: number", there, more);
  // Without rows in Public nothing more is read than before: the lock, and
  // whether the table shows a fixed copy.
  const sent = await change(TEXT, "type: number", null);
  assert.equal(sent.length, 2, sent.join("\n"));
  assert.match(sent[0], /FOR NO KEY UPDATE/);
});

test("the same counts while the document in Public is in the Trash: it can come back", async () => {
  const same = world({
    after: visits(TEXT),
    inPublic: visits(TEXT),
    inTrash: true,
  });
  assert.equal(await same.apply(visits(PERSON)), undefined);
  assert.deepEqual(same.conversions, []);
  const w = world({
    after: visits(TEXT),
    inPublic: visits(PERSON),
    inTrash: true,
  });
  await assert.rejects(w.apply(visits(PERSON)), (error) =>
    JSON.stringify([
      error,
      error.details,
      error.problems,
      error.cause,
    ]).includes("column-in-public"),
  );
  assert.deepEqual(w.conversions, []);
});

test("a draft's change of a column Public does not have is refused: nothing would convert its cells", async () => {
  for (const [before, after, inPublicBefore] of [
    // Removed in Public as a Person column.
    [PERSON, TEXT, [visits(PERSON)]],
    // Also back to the type it last had there: the draft was changed before.
    [TEXT, PERSON, [visits(PERSON)]],
    // Only ever the draft's.
    [PERSON, TEXT, []],
  ]) {
    const w = world({
      after: visits(after),
      inPublic: visits(null),
      inPublicBefore,
    });
    await assert.rejects(w.apply(visits(before)), (error) => {
      const said = JSON.stringify([error, error.details, error.problems]);
      assert.match(said, /column-in-public/);
      assert.match(
        said,
        /The rows belong to the table in Public, which does not have the column Who\. Add a new column instead of changing its type\./,
      );
      return true;
    });
    assert.deepEqual(w.conversions, []);
  }
});

/** The one problem `change` is refused with. */
async function refusalOf(change) {
  const error = await change.then(
    () => assert.fail("it was not refused"),
    (thrown) => thrown,
  );
  assert.equal(error.code, "invalid-content", String(error.stack));
  assert.equal(error.storyProblems.length, 1);
  return error.storyProblems[0];
}
const LINK = `type: link, table: ws/${randomUUID()}`;
const IN_COPY =
  "Visits shows a fixed copy of its rows, which never changes. It was taken when the column Who had another type. Add a new column with another name and key instead; it is empty in the copy.";

test("a table that shows a fixed copy keeps the types its rows were taken with", async () => {
  for (const [taken, after] of [
    [PERSON, TEXT],
    [TEXT, PERSON],
    [PERSON, LINK],
    [LINK, TEXT],
  ])
    // In one save, and removed in one and added again in the next. The older
    // versions of the table say nothing of it: only the copy's own text does.
    for (const before of [taken, null, "type: number"])
      for (const more of [{}, { approval: true }]) {
        const w = world({
          after: visits(after),
          fixed: { taken: visits(taken) },
        });
        const problem = await refusalOf(w.apply(visits(before), more));
        assert.deepEqual(
          [problem.code, problem.message],
          ["column-in-fixed-copy", `columns[1].type: ${IN_COPY}`],
          `${taken} > ${before} > ${after}`,
        );
        assert.deepEqual(w.conversions, []);
      }
  const other = world({
    after: visits(`type: link, table: ws/${randomUUID()}`),
    fixed: { taken: visits(LINK) },
  });
  assert.match(
    (await refusalOf(other.apply(visits(LINK)))).message,
    /It was taken when the column Who linked to another table\./,
  );
});

test("such a table may change what its fixed copy does not hold, and be set right again", async () => {
  for (const [taken, before, after] of [
    // A new column has no cells in the copy.
    [null, null, PERSON],
    [null, TEXT, PERSON],
    // A change from before this rule is undone: no row of the copy is written.
    [PERSON, TEXT, PERSON],
    [PERSON, PERSON, null],
  ]) {
    const w = world({
      after: visits(after),
      fixed: { taken: visits(taken) },
    });
    assert.equal(await w.apply(visits(before)), undefined);
    assert.deepEqual(w.conversions, []);
  }
});

test("a fixed copy is measured by the text it was sent with", async () => {
  // An approval merged a change of the column into what was sent.
  const fixed = { taken: visits(PERSON), published: visits(TEXT) };
  const w = world({ after: visits(TEXT), fixed });
  assert.equal(
    (await refusalOf(w.apply(visits(null)))).code,
    "column-in-fixed-copy",
  );
});

test("a fixed copy whose texts nobody can read takes no change of its columns", async () => {
  // A save answers it as it answers any text it cannot read.
  const w = world({ after: visits(TEXT), fixed: { taken: "table: 1" } });
  await assert.rejects(w.apply(visits(PERSON)), (error) => {
    assert.equal(error.code, "invalid-input");
    assert.equal(error.cause.code, "table-unreadable");
    return true;
  });
  assert.deepEqual(w.conversions, []);
  await assert.rejects(
    w.published(null),
    ({ code }) => code === "table-unreadable",
  );
  // One that can be read is enough to tell.
  const half = world({
    after: visits(PERSON),
    fixed: { taken: "table: 1", published: visits(PERSON) },
  });
  assert.equal(await half.apply(visits(TEXT)), undefined);
});

test("an approval that publishes the text leaves the question to its publication", async () => {
  const fixed = { taken: visits(PERSON) };
  const w = world({ after: visits(TEXT), fixed });
  const approval = { approval: true, publishes: true };
  assert.equal(await w.apply(visits(PERSON), approval), undefined);
  assert.deepEqual(w.conversions, []);
  // There a copy taken by the new text fits it, and the older one does not.
  const published = (taken, answers) =>
    world({
      after: visits(TEXT),
      fixed: { taken: visits(taken) },
    }).published(answers);
  await published(TEXT, { rows: "copy" });
  assert.equal(
    (await refusalOf(published(PERSON, null))).code,
    "column-in-fixed-copy",
  );
  assert.equal(
    (await refusalOf(published(PERSON, { rows: "copy" }))).message,
    "The column Who changed type after the fixed copy was taken. The table has to be sent again.",
  );
  // A merge that made the link point elsewhere: the new copy was not taken for it.
  const elsewhere = `type: link, table: ws/${randomUUID()}`;
  const merged = world({
    after: visits(elsewhere),
    fixed: { taken: visits(LINK), published: visits(elsewhere) },
  });
  assert.equal(
    (await refusalOf(merged.published({ rows: "copy" }))).code,
    "column-in-fixed-copy",
  );
});
