/**
 * DG-593: a table read as it was published while an unpublished save has turned a Person column
 * into text or back (server/managed/table-in-public.mjs `withOwnHead`): what its reader gets of
 * its rows, groups, filters and pages, and what another table linked to it takes from it. Over a
 * database double that answers what it is given and runs no SQL, on the policy fixture's real
 * decisions: that the cells and the statements agree is proven in
 * scripts/integration/managed-table-publishing.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-own-head.test.mjs
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  drawn,
  isClosed,
  proposedInPublic,
  withOwnHead,
} from "../../server/managed/table-in-public.mjs";
import {
  findLinkedFrom,
  tablesLinkingTo,
} from "../../server/managed/table-linked-from.mjs";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ALICE = randomUUID();
const ADA = randomUUID();
const NOBODY = randomUUID();
const column = (key, rest) => `{ key: ${key}, label: ${key}, ${rest} }`;
const tableText = (title, columns) => `table: 1
title: ${title}
one: row
columns:
${columns.map((one) => `  - ${one}\n`).join("")}views:
  - { id: all, name: All, kind: grid }
`;
/** Guests: who came, a formula that reads it, and how many came along. */
const guests = (who, { first = [], more = [] } = {}) =>
  tableText("Guests", [
    ...first,
    ...(who ? [column("who", `type: ${who}`)] : []),
    column("no", "type: text"),
    column("tag", "type: formula, formula: '{who} & \"!\"'"),
    ...more,
  ]);

/**
 * Guests in a folder Alice reads as published only, and her own Calls, whose `sup` links each
 * call to the guest of the same number. `published` and `now` are its two texts (the same
 * version without `now`), `cells` its rows, `hidden` the rows a form that hides names added,
 * `copy` whether the publication shows a fixed copy, `calls` more columns of Calls, `between` the
 * versions after the published one and before the newest, `answer` what more statements are
 * answered, before all others. A text or `calls` may be a function of the two tables' ids.
 * `titles` is Guests' title now and as published, where one was recorded. With `own`
 * Guests is in Alice's own folder, and she reads its newest version.
 */
function world({
  published,
  now = null,
  between = [],
  cells,
  hidden = [],
  copy = false,
  calls = [],
  groups = [],
  answer = () => [],
  titles = {},
  own = false,
}) {
  const f = fixture();
  const ids = { guests: randomUUID(), calls: randomUUID() };
  const stores = { guests: randomUUID(), calls: randomUUID() };
  const shown = randomUUID();
  const head = now === null ? shown : randomUUID();
  const publication = randomUUID();
  const callsHead = randomUUID();
  const textOf = (one) => (typeof one === "function" ? one(ids) : one);
  const later = between.map((text) => [randomUUID(), textOf(text)]);
  const texts = new Map([
    [shown, textOf(published)],
    ...later,
    [
      callsHead,
      tableText("Calls", [
        column("no", "type: text"),
        column("sup", `type: link, table: ws/${ids.guests}`),
        ...textOf(calls),
      ]),
    ],
  ]);
  if (now !== null) texts.set(head, textOf(now));
  const alice = {
    ...f.actors.alice,
    id: ALICE,
    sessionId: randomUUID(),
  };
  const made = (id, revision, more) => {
    f.facts.documents[id] = {
      ...structuredClone(f.facts.documents.shared),
      id,
      kind: "table",
      headRevisionId: revision,
      publicationId: null,
      ...more,
    };
  };
  made(ids.guests, head, {
    publicationId: publication,
    title: titles.now,
    ...(own
      ? { folderId: "alice-projects", ownerId: "alice", authorId: "alice" }
      : {}),
  });
  made(ids.calls, callsHead, {
    folderId: "alice-projects",
    ownerId: "alice",
    authorId: "alice",
  });
  for (const [revision, documentId] of [
    [shown, ids.guests],
    [head, ids.guests],
    [callsHead, ids.calls],
  ])
    f.facts.revisions[revision] = {
      ...structuredClone(f.facts.revisions.draft),
      id: revision,
      documentId,
      reviewBasePublicationId: null,
    };
  f.facts.history[ids.guests] = [...new Set([head, shown])];
  f.facts.history[ids.calls] = [callsHead];
  f.facts.proposals[publication] = {
    ...structuredClone(f.facts.proposals.q7),
    id: publication,
    targetDocumentId: ids.guests,
    submittedDocumentId: ids.guests,
    submittedRevisionId: shown,
  };
  f.facts.publications[publication] = {
    ...structuredClone(f.facts.publications.p7),
    id: publication,
    documentId: ids.guests,
    revisionDocumentId: ids.guests,
    revisionId: shown,
    proposalId: publication,
    displayMetadata: titles.published
      ? { status: "recorded", title: titles.published }
      : { status: "unavailable", title: null },
  };
  const rowsOf = (list) =>
    list.map((one, i) => ({
      id: randomUUID(),
      position: String(i + 1),
      cells: one,
    }));
  const rows = { guests: rowsOf(cells) };
  rows.calls = rowsOf(
    rows.guests.map((guest, i) => ({
      no: `C-${i + 1}`,
      sup: [{ id: guest.id, t: "typed" }],
    })),
  );
  const byStore = (id) =>
    rows[Object.keys(stores).find((name) => stores[name] === id)] ?? [];
  const picked = (row, keys) =>
    Object.fromEntries(
      keys
        .filter((key) => key in row.cells)
        .map((key) => [key, row.cells[key]]),
    );
  const sent = [];
  const answers = [
    ...answer({ ids, rows, callsHead, shown }),
    [
      "SELECT s.id FROM table_stores s WHERE s.document_id",
      () => (copy ? [] : [{ id: stores.guests }]),
    ],
    [
      "SELECT source_bytes FROM revisions",
      ([id]) => [{ source_bytes: Buffer.from(texts.get(id)) }],
    ],
    [
      "SELECT r.id FROM revisions r",
      () =>
        [head, ...later.map(([id]) => id).reverse(), shown].map((id) => ({
          id,
        })),
    ],
    [
      "SELECT r.id, r.source_bytes FROM revisions r",
      ([wanted]) =>
        wanted.map((id) => ({ id, source_bytes: Buffer.from(texts.get(id)) })),
    ],
    [
      "ORDER BY last.at DESC",
      () => [
        {
          store_id: stores.guests,
          document_id: ids.guests,
        },
      ],
    ],
    // A write, done unless it touches a row of somebody else where only her own count.
    [
      "AS written",
      (_values, text) => [
        {
          admitted: 1,
          unchanged: true,
          chk: {
            foreign_rows: text.includes("l.created_by IS DISTINCT FROM")
              ? 1
              : 0,
          },
          applied: 1,
          seq: "8",
          written: [{ id: randomUUID(), version: 1, position: "2" }],
        },
      ],
    ],
    ["set_config('statement_timeout'", () => [{}]],
    // What a search looks through: the rows with the words in one of `keys`.
    [
      "CROSS JOIN LATERAL",
      ([store, keys, pattern]) =>
        byStore(store).flatMap((row) =>
          keys.flatMap((key) => {
            const held = row.cells[key]?.v ?? row.cells[key];
            return JSON.stringify(held ?? "").includes(pattern.slice(1, -1))
              ? [{ row_id: row.id, key, txt: String(held) }]
              : [];
          }),
        ),
    ],
    ["FROM table_publication_answers", () => [{ answers: { rows: "move" } }]],
    ["JOIN table_publication_answers", () => [{ answers: { rows: "move" } }]],
    [
      "s.kind='copy'",
      ([id]) =>
        copy && id === ids.guests
          ? [
              {
                id: stores.guests,
                kind: "copy",
                document_id: ids.guests,
                in_trash: false,
                source_store_id: randomUUID(),
                created_at: NOW,
              },
            ]
          : [],
    ],
    [
      "FROM table_stores WHERE document_id",
      ([id]) =>
        id === ids.calls
          ? [{ id: stores.calls }]
          : copy
            ? []
            : [{ id: stores.guests }],
    ],
    ["s.shown_in=", () => []],
    [
      "r.via_form IS NOT NULL",
      ([store, wanted]) =>
        hidden
          .map((at) => byStore(store)[at]?.id)
          .filter((id) => wanted.includes(id))
          .map((id) => ({ id })),
    ],
    ["pg_collation", () => [{ icu: true }]],
    ["set_config('enable_nestloop'", () => [{}]],
    [
      "jsonb_object_agg(k, r.cells->k)",
      ([store, keys, third]) =>
        byStore(store)
          .filter((row) => !Array.isArray(third) || third.includes(row.id))
          .map((row) => ({ id: row.id, cells: picked(row, keys) })),
    ],
    [
      "x.change_seq",
      ([store]) =>
        byStore(store).map((row) => ({
          change_seq: "7",
          marked: 0,
          settings_on: true,
          version: 1,
          updated_by: null,
          updated_at: null,
          ...row,
        })),
    ],
    [
      "GROUP BY 1",
      () => groups.map(([value, kept]) => ({ value, kept, settings_on: true })),
    ],
    [
      "count(*) FILTER (WHERE",
      ([store]) => [{ n: byStore(store).length, marked: 0, settings_on: true }],
    ],
    [
      "SELECT CASE WHEN (SELECT st.row_count",
      ([store]) => [{ n: byStore(store).length }],
    ],
    ["FROM proposals", () => []],
    // Last: a read of rows asks it too, for whether they are in Public (`movedSql`).
    ["published_as", () => []],
  ];
  const tx = {
    policyEpoch: 1,
    comments: {
      peopleNames: async ({ ids: wanted }) =>
        wanted.includes(ADA) ? [{ id: ADA, displayName: "Ada" }] : [],
    },
    bounded: async (_ms, run) => ({ finished: true, value: await run() }),
    async query(text, values = []) {
      sent.push({ text, values });
      for (const [part, answer] of answers)
        if (text.includes(part)) return { rows: answer(values, text) };
      throw new Error(`unexpected statement: ${text.slice(0, 120)}`);
    },
  };
  // A write takes ids only, and the fixture calls her "alice".
  const facts = JSON.parse(
    JSON.stringify(f.facts).replaceAll('"alice"', `"${ALICE}"`),
  );
  const context = {
    settings: { tenantId: TENANT },
    store: { read: (fn) => fn(tx), transaction: (fn) => fn(tx) },
    authenticate: async (_tx, actor) => ({ actor, now: NOW }),
    load: async () => facts,
    decide(facts, actor, at, action, resource, operation = {}) {
      const decision = evaluatePolicy({
        actor,
        facts,
        now: at,
        action,
        resource,
        operation,
      });
      if (!decision.allowed) throw new StoreError("not-found");
    },
  };
  const bound = [];
  const services = createTableRowServices({
    context,
    cursorCodec: {
      encode: (value) => (bound.push(value), "next"),
      decode: (_text, binding) => (bound.push(binding), { position: null }),
    },
  });
  return {
    sent,
    bound,
    versions: { shown, head },
    headReads: () =>
      sent.filter(({ text }) =>
        text.startsWith("SELECT s.id FROM table_stores s WHERE s.document_id"),
      ).length,
    list: (name, input = {}) =>
      services.list({ actor: alice, documentId: ids[name], ...input }),
    query: (input) =>
      services.query({ actor: alice, documentId: ids.guests, ...input }),
    find: (text) => services.findRows({ actor: alice, text }),
    rights: () => services.rowsRight({ actor: alice, documentId: ids.guests }),
    add: () =>
      services.add({
        actor: alice,
        documentId: ids.guests,
        rows: [{ cells: { no: "2" } }],
      }),
    change: () =>
      services.change({
        actor: alice,
        documentId: ids.guests,
        rows: [{ rowId: rows.guests[0].id, version: 1, cells: { no: "2" } }],
      }),
    answers: () => services.myAnswers({ actor: alice }),
    exported: () => services.exportMyAnswers({ actor: alice }),
    /** What links to the first of her calls, and its delete. */
    linkedFrom: () =>
      services.linkedFrom({
        actor: alice,
        documentId: ids.calls,
        rowId: rows.calls[0].id,
      }),
    remove: () =>
      services.remove({
        actor: alice,
        documentId: ids.calls,
        rows: [{ rowId: rows.calls[0].id, version: 1 }],
      }),
    ids,
  };
}

const cellsOf = (answer) => answer.rows.map(({ cells }) => cells);
const noId = (answer) => {
  const said = JSON.stringify(answer);
  for (const id of [ADA, NOBODY]) assert.ok(!said.includes(id), said);
};
const PEOPLE = [
  { who: ADA, no: "1" },
  { who: NOBODY, no: "2" },
  { who: { v: "Typed", bad: true }, no: "3" },
  { who: ADA, no: "4" },
];
const late = (more = {}) =>
  world({
    published: guests("text"),
    now: guests("person"),
    cells: PEOPLE,
    hidden: [3],
    ...more,
  });

test("published as text, a Person column by now: the reader sees names, a hidden or unknown person is empty", async () => {
  const w = late();
  const answer = await w.list("guests");
  noId(answer);
  assert.deepEqual(
    cellsOf(answer).map(({ no, who }) => [no, who]),
    [
      ["1", "Ada"],
      ["2", undefined],
      ["3", "Typed"],
      ["4", undefined],
    ],
  );
  // A formula over it would spell out the id: it is not shown.
  assert.ok(cellsOf(answer).every((cells) => !("tag" in cells)));
  assert.deepEqual(answer.people, {});
});

test("a table read as published is named as published in the table that links to it", async () => {
  for (const [published, said] of [
    ["Guests", "Guests"],
    [undefined, "Published document"],
  ]) {
    const w = late({ titles: { now: "Guests, not out yet", published } });
    const { linkedColumns } = await w.list("calls");
    assert.deepEqual(linkedColumns.sup.table, {
      id: w.ids.guests,
      title: said,
    });
  }
});

test("a search names a table as published, or as it is now for who reads the draft", async () => {
  const titles = { now: "Guests, not out yet", published: "Guests" };
  const text = guests("text");
  const given = { published: text, now: text, cells: [{ no: "77" }], titles };
  const found = async (w) =>
    (await w.find("77")).rows.map(({ documentId, title }) => [
      documentId,
      title,
    ]);
  const reader = world(given);
  assert.deepEqual(await found(reader), [[reader.ids.guests, "Guests"]]);
  const author = world({ ...given, own: true });
  assert.deepEqual(await found(author), [
    [author.ids.guests, "Guests, not out yet"],
  ]);
  const { linkedColumns } = await author.list("calls");
  assert.equal(linkedColumns.sup.table.title, "Guests, not out yet");
});

// Expected red without `title: read.d.title` in `openAnswerStores`.
test("her own answers, listed and exported, name a table as published", async () => {
  const titles = { now: "Guests, not out yet", published: "Guests" };
  const text = guests("text");
  const given = {
    published: text,
    now: text,
    cells: [{ no: "77" }],
    titles,
    answer: ({ ids }) => {
      const store_id = randomUUID();
      return [
        [
          "a.answers, a.deleted",
          () => [
            {
              store_id,
              document_id: ids.guests,
              title: titles.now,
              answers: 1,
              deleted: 0,
            },
          ],
        ],
        [
          "r.private_answer,",
          () => [
            {
              store_id,
              id: randomUUID(),
              cells: { no: "77" },
              private_answer: false,
              at: "2026-01-01T00:00:00.000000Z",
            },
          ],
        ],
      ];
    },
  };
  for (const [own, said] of [
    [false, titles.published],
    [true, titles.now],
  ])
    for (const read of ["answers", "exported"]) {
      const { tables } = await world({ ...given, own })[read]();
      assert.deepEqual(
        tables.map(({ title, answers }) => [title, answers.length]),
        [[said, 1]],
        read,
      );
    }
});

/**
 * Guests as published with `rows`, its setting for who changes rows, and what a real write of
 * Alice's ends in. The double answers a write as done; a change of somebody else's row is
 * counted as foreign where the statement asks for that, as it does for who may change only
 * their own.
 */
const changing = (rows, more = {}) => {
  const text = tableText("Guests", [column("no", "type: text")]);
  return world({
    published: `${text}${rows}`,
    cells: [{ no: "1" }],
    ...more,
    answer: ({ shown }) => [
      [
        "SELECT d.head_revision_id AS id",
        () => [{ id: shown, shown: null, home: null }],
      ],
    ],
  });
};
const ends = (run) =>
  run().then(
    () => "done",
    (error) => error.code,
  );

// Each answer is held against a write of the same person. Expected red with "none" for every
// reader of a publication: the first two.
test("which rows a reader of the publication may change is what a write of hers finds", async () => {
  for (const [rows, more, right, add, change] of [
    ["rows: { change: readers }\n", {}, "all", "done", "done"],
    [
      "rows: { change: readers, own: true }\n",
      {},
      "own",
      "done",
      "not-own-row",
    ],
    ["", {}, "none", "forbidden", "forbidden"],
    ["rows: { change: owners }\n", {}, "none", "forbidden", "forbidden"],
    // A fixed copy takes no change, whatever its table says.
    [
      "rows: { change: readers }\n",
      { copy: true },
      "none",
      "forbidden",
      "forbidden",
    ],
  ]) {
    const w = changing(rows, more);
    const told = await w.rights();
    assert.deepEqual(told, { documentId: w.ids.guests, rowsRight: right });
    // It reads only.
    for (const { text } of w.sent)
      assert.doesNotMatch(text, /INSERT|UPDATE|DELETE|FOR (SHARE|KEY)/, rows);
    assert.deepEqual([await ends(w.add), await ends(w.change)], [add, change]);
  }
});

test("published as a Person column, text by now: the reader sees the text as it stands", async () => {
  const w = world({
    published: guests("person"),
    now: guests("text"),
    cells: [
      { who: "Ada", no: "1" },
      { who: NOBODY, no: "2" },
    ],
  });
  const answer = await w.list("guests");
  assert.deepEqual(
    cellsOf(answer).map(({ who }) => who),
    [
      { v: "Ada", bad: true },
      { v: NOBODY, bad: true },
    ],
  );
  assert.deepEqual(answer.people, {});
});

test("groups, filters and pages follow the newest version too", async () => {
  const w = late({
    groups: [
      [ADA, 2],
      [NOBODY, 1],
    ],
  });
  const answer = await w.query({ groupBy: "who" });
  noId(answer);
  assert.deepEqual(answer.groups, [
    { value: "Ada", count: 2 },
    { value: null, count: 1 },
  ]);
  // Words no Person cell can hold, and a formula nobody is shown: no row, and none is read.
  for (const key of ["who", "tag"]) {
    w.sent.length = 0;
    const none = await w.list("guests", {
      filter: [{ key, op: "contains", value: "a" }],
    });
    assert.deepEqual(none.rows, [], key);
    assert.ok(!w.sent.some(({ text }) => text.includes("x.change_seq")), key);
  }
  // A page of the version before is no page of this one.
  await w.list("guests", { after: "next" });
  const both = JSON.stringify(w.bound.at(-1));
  assert.ok(both.includes(w.versions.shown) && both.includes(w.versions.head));
});

test("a publication that is the newest version, and a fixed copy, are read as ever", async () => {
  const same = world({ published: guests("text"), cells: [{ who: "Ada" }] });
  assert.equal(cellsOf(await same.list("guests"))[0].who, "Ada");
  assert.equal(same.headReads(), 0, "no query more");
  // The copy was taken with the publication: what looks like an id was typed.
  const copy = late({ copy: true, cells: [{ who: "Ada" }, { who: ADA }] });
  assert.deepEqual(
    cellsOf(await copy.list("guests")).map(({ who }) => who),
    ["Ada", ADA],
  );
});

test("another table takes the names, never an id: link, lookup, formula and total", async () => {
  const w = late({
    calls: [
      column("far", "type: lookup, via: sup, column: who"),
      column("made", "type: lookup, via: sup, column: tag"),
      column("own", "type: formula, formula: '{far} & \"?\"'"),
    ],
  });
  const answer = await w.list("calls");
  noId(answer);
  const said = cellsOf(answer).map(({ far, made, own }) =>
    JSON.stringify([far, made, own]),
  );
  assert.match(said[0], /"Ada".*"Ada!".*"Ada\?"/);
  for (const at of [1, 3]) assert.doesNotMatch(said[at], /Ada/);
  assert.match(said[2], /"Typed"/);
});

test("a table named by a formula over such a column has names for names", async () => {
  // Without a text column of its own, what names a guest is the formula.
  const named = (who) =>
    tableText("Guests", [
      column("who", `type: ${who}`),
      column("name", "type: formula, formula: '{who} & \" (guest)\"'"),
    ]);
  const w = late({ published: named("check"), now: named("person") });
  const answer = await w.list("calls");
  noId(answer);
  const said = cellsOf(answer).map(({ sup }) => JSON.stringify(sup));
  assert.match(said[0], /Ada \(guest\)/);
  for (const at of [1, 3]) assert.doesNotMatch(said[at], /Ada/);
});

/** A table Alice cannot open, and its row's name as the change of type wrote it. */
const FIRMS = randomUUID();
const FIRM = "Northwind";
const toTable = (id) => `type: link, table: ws/${id}`;
/** What a link that was published is by now: the newest version's column, and a cell of it. */
const TURNED = {
  text: { now: () => "type: text", cell: FIRM },
  "a Person column": {
    now: () => "type: person",
    cell: { v: FIRM, bad: true },
  },
  "a link to another table": {
    now: (ids) => toTable(ids.guests),
    cell: [{ t: FIRM }],
  },
  "gone, and text before that": {
    between: [() => "type: text"],
    now: () => null,
    cell: FIRM,
  },
};
const orders = (sup) => (ids) =>
  tableText("Guests", [
    ...(sup(ids) ? [column("sup", sup(ids))] : []),
    column("no", "type: text"),
    ...(sup(ids)
      ? [column("tag", "type: formula, formula: '{sup} & \"!\"'")]
      : []),
  ]);
const refused = (run) =>
  assert.rejects(run, (error) => error.code === "hidden-source");

for (const [name, { now, between = [], cell }] of Object.entries(TURNED))
  for (const open of [false, true])
    test(`published as a link to a table the reader can${open ? "" : "not"} open, ${name} by now: no value anywhere`, async () => {
      const w = world({
        published: orders((ids) => toTable(open ? ids.calls : FIRMS)),
        between: between.map((one) => orders(one)),
        now: orders(now),
        cells: [
          { sup: cell, no: "1" },
          { sup: cell, no: "2" },
        ],
        groups: [[FIRM, 2]],
        calls: (ids) => [
          column("far", "type: lookup, via: sup, column: sup"),
          column("made", "type: lookup, via: sup, column: tag"),
          column(
            "many",
            `type: rollup, table: ws/${ids.guests}, link: sup, agg: count`,
          ),
        ],
      });
      const unsaid = (answer) => {
        const said = JSON.stringify(answer);
        assert.ok(!said.includes(FIRM), said);
      };
      const page = await w.list("guests");
      unsaid(page);
      assert.deepEqual(cellsOf(page), [{ no: "1" }, { no: "2" }]);
      // As a link that a publication leaves out: the page shows no such column.
      assert.deepEqual(page.closedLinks, ["sup"]);
      assert.ok(page.leftOut.includes("sup"));
      assert.equal(page.linkedColumns?.sup, undefined);

      for (const key of ["sup", "tag"]) {
        w.sent.length = 0;
        for (const rest of [{ op: "contains", value: "N" }, { op: "empty" }]) {
          const filter = [{ key, ...rest }];
          await refused(() => w.list("guests", { filter }));
          await refused(() => w.query({ filter }));
        }
        await refused(() => w.list("guests", { sort: { key, dir: "asc" } }));
        await refused(() => w.query({ groupBy: key }));
        await refused(() => w.query({ sum: key }));
        for (const { text } of w.sent)
          for (const part of ["x.change_seq", "GROUP BY"])
            assert.ok(!text.includes(part), "no row is read");
      }

      // A search says neither the words nor that a row has them.
      const found = await w.find(FIRM);
      assert.deepEqual(found, { rows: [], truncated: false });

      const calls = await w.list("calls");
      unsaid(calls);
      for (const cells of cellsOf(calls)) {
        for (const key of ["far", "made"])
          assert.equal(cells[key]?.error, "hidden-source", key);
        // Nor how many rows link here.
        if (open) assert.equal(cells.many?.error, "hidden-source");
        assert.match(JSON.stringify(cells.sup), /"text":"[12]"/);
      }
    });

test("a closed column has no value in a person's own answers, nor for a text not saved yet", async () => {
  const columnsTo = (id) => [
    { key: "sup", label: "sup", type: "link", table: `ws/${id}` },
  ];
  const head = randomUUID();
  const read = await withOwnHead(
    {
      query: async (text) => ({
        rows: text.includes("published_as") ? [] : [{ id: "store" }],
      }),
    },
    {
      d: { id: randomUUID(), headRevisionId: head },
      table: { columns: columnsTo(FIRMS) },
      columns: [],
      revisionId: randomUUID(),
    },
    async () => ({
      table: { columns: [{ key: "sup", label: "sup", type: "text" }] },
    }),
  );
  assert.deepEqual(
    await drawn(read.behind, null, [{ sup: FIRM }], async () => ({})),
    [{}],
  );
  const tried = await proposedInPublic(
    { query: async () => ({ rows: [] }) },
    read.behind,
    { columns: [{ key: "sup", label: "sup", type: "text" }] },
  );
  assert.equal(tried.table.columns[0].type, "link");
  assert.equal(isClosed(tried.behind, "sup"), true);
});

/**
 * Guests was published with two links to Calls, and `sup` is text by now: closed, beside `to`,
 * which is still open. `keys` are the columns whose entries still name the deleted call.
 */
const twoLinks = (keys = ["sup", "to"], more = () => []) => {
  const both = (sup) => (ids) =>
    tableText("Guests", [
      column("sup", sup(ids)),
      column("no", "type: text"),
      column("to", toTable(ids.calls)),
    ]);
  return world({
    published: both((ids) => toTable(ids.calls)),
    now: both(() => "type: text"),
    cells: [{ sup: FIRM, no: "1" }],
    answer: ({ ids, rows, callsHead }) => [
      ...more(ids),
      ["position(convert_to($2, 'UTF8')", () => [{ id: ids.guests }]],
      [
        "SELECT DISTINCT x.id, x.position, x.cells",
        () => [{ count: 1, id: rows.guests[0].id, cells: { no: "1" } }],
      ],
      [
        "array_agg(DISTINCT l.column_key) AS keys",
        () => [{ store: randomUUID(), document: ids.guests, keys, count: 1 }],
      ],
      [
        "AS deleted",
        () => [{ admitted: 1, chk: {}, applied: 1, seq: "8", deleted: 1 }],
      ],
      ["FOR NO KEY UPDATE", () => [{}]],
      [
        "SELECT d.head_revision_id AS id",
        () => [{ id: callsHead, shown: null, home: null }],
      ],
    ],
  });
};

test("a row's links from a table with a closed link beside an open one: only the open one", async () => {
  const w = twoLinks();
  const { links } = await w.linkedFrom();
  assert.deepEqual(
    links.map(({ table, key, count, rows }) => [
      table.id,
      key,
      count,
      rows.map(({ name }) => name),
    ]),
    [[w.ids.guests, "to", 1, ["1"]]],
  );
  const said = JSON.stringify(links);
  for (const word of ["sup", FIRM]) assert.ok(!said.includes(word), said);
});

// A draft in Public names the table in both its texts. Who cannot open the draft gets its place
// in Public for it (`opening` in table-row-services.mjs), so both are one table to them.
test("a table found as a draft and as its place in Public is listed once", async () => {
  const draft = randomUUID();
  const named = [];
  const w = twoLinks(undefined, (ids) => [
    [
      "position(convert_to($2, 'UTF8')",
      () => {
        named.push(draft, ids.guests);
        return [{ id: draft, place: ids.guests }, { id: ids.guests }];
      },
    ],
    [
      "published_as",
      ([id]) => (id === draft ? [{ id: ids.guests, place: ids.guests }] : []),
    ],
  ]);
  const { links } = await w.linkedFrom();
  assert.equal(named.length, 2);
  assert.deepEqual(
    links.map(({ table, key, count }) => [table.id, key, count]),
    [[w.ids.guests, "to", 1]],
  );
});

test("a row that such a table links to is deleted, and only the open link counts", async () => {
  const both = await twoLinks().remove();
  assert.deepEqual([both.deleted, both.linked], [1, 1]);
  // Entries the closed column kept for its undo say nothing.
  const closed = await twoLinks(["sup"]).remove();
  assert.deepEqual([closed.deleted, closed.linked], [1, undefined]);
});

test("what publishing names as linking here: a table by its open link, never by a closed one", async () => {
  const calls = randomUUID();
  const one = (key, rest) => ({ key, label: key, ...rest });
  const link = { type: "link", table: `ws/${calls}` };
  const naming = async (...more) => {
    const id = randomUUID();
    const read = await withOwnHead(
      {
        query: async (text) => ({
          rows: text.includes("published_as") ? [] : [{ id: "store" }],
        }),
      },
      {
        d: { id, headRevisionId: randomUUID() },
        table: { title: "Guests", columns: [one("sup", link), ...more] },
        columns: [],
        revisionId: randomUUID(),
      },
      async () => ({
        table: { columns: [one("sup", { type: "text" }), ...more] },
      }),
    );
    assert.equal(isClosed(read.behind, "sup"), true);
    const tx = {
      query: async () => ({ rows: [{ id }] }),
      bounded: async (_ms, run) => ({ finished: true, value: await run() }),
    };
    const graph = createTableGraph({
      tx,
      today: 1,
      icuReady: async () => false,
      open: async () => ({
        documentId: id,
        table: read.table,
        behind: read.behind,
        storeId: null,
      }),
      peopleNames: async () => ({}),
    });
    const found = await tablesLinkingTo(tx, {
      tenantId: TENANT,
      documentId: calls,
      graph,
    });
    return found.map(({ title }) => title);
  };
  assert.deepEqual(await naming(one("to", link)), ["Guests"]);
  assert.deepEqual(await naming(), []);
});

// Who may open the draft gets its title, whichever was changed last; who may open only the place
// in Public gets that one, and nothing of the draft is said.
test("what publishing names as linking here: a draft and its place in Public once, never the table left out", async () => {
  const [calls, draft, shown] = [randomUUID(), randomUUID(), randomUUID()];
  const to = { key: "to", type: "link", table: `ws/${calls}` };
  const place = {
    documentId: shown,
    title: "Guests",
    columns: [to],
    aliases: [],
  };
  const own = {
    documentId: draft,
    title: "Guests, not out yet",
    columns: [to],
    aliases: [shown],
  };
  const naming = (ids, nodes, except = []) =>
    tablesLinkingTo(
      {
        query: async () => ({
          rows: ids.map((id) => ({ id, place: id === draft ? shown : null })),
        }),
        bounded: async (_ms, run) => ({ finished: true, value: await run() }),
      },
      {
        tenantId: TENANT,
        documentId: calls,
        except,
        graph: { nodeAt: async (id) => nodes[id] },
      },
    );
  const said = ({ documentId, title }) => ({ documentId, title });
  const both = { [draft]: own, [shown]: place };
  assert.deepEqual(await naming([draft, shown], both), [said(own)]);
  assert.deepEqual(await naming([shown, draft], both), [said(own)]);
  // The place has no such link any more, the draft still has: the table is not lost.
  const unlinked = { ...both, [shown]: { ...place, columns: [] } };
  assert.deepEqual(await naming([shown, draft], unlinked), [said(own)]);
  // Nor when only the place has it, or when each has one of its own: one title.
  const gone = { ...both, [draft]: { ...own, columns: [] } };
  assert.deepEqual(await naming([draft, shown], gone), [said(place)]);
  const other = { ...to, key: "other" };
  const apart = { ...both, [shown]: { ...place, columns: [other] } };
  for (const ids of [
    [draft, shown],
    [shown, draft],
  ])
    assert.deepEqual(await naming(ids, apart), [said(own)]);

  const reader = { [draft]: place, [shown]: place };
  for (const ids of [
    [draft, shown],
    [shown, draft],
  ]) {
    const found = await naming(ids, reader);
    assert.deepEqual(found, [said(place)]);
    const text = JSON.stringify(found);
    for (const word of [draft, own.title])
      assert.ok(!text.includes(word), text);
    assert.deepEqual(await naming(ids, reader, [shown]), []);
    assert.deepEqual(await naming(ids, both, [shown]), []);
  }
});

/**
 * What a table "Calls" is told links to it. `tables` are the others, last changed first: `{ id,
 * title, keys, place, own, closed }`, `keys` their link columns to Calls, `place` the document in
 * Public of a draft, `closed` a draft this person cannot open, `unnamed` one whose newest text
 * names Calls no more, `shut` one nobody here can open at all. Answers `{ links, opened, raw }`.
 */
const linkingTo = async (tables) => {
  const calls = randomUUID();
  const opened = [];
  const open = async (id) => {
    opened.push(id);
    const one = tables.find((table) => table.id === id);
    if (!one || one.shut) return null;
    if (one.closed) return open(one.place);
    const drafts = tables.filter(({ place }) => place === id);
    return {
      documentId: id,
      table: {
        title: one.title,
        rows: { own: one.own === true },
        columns: one.keys.map((key) => ({
          key,
          label: key,
          type: "link",
          table: `ws/${calls}`,
        })),
      },
      storeId: null,
      aliases: one.place ? [one.place] : drafts.map((draft) => draft.id),
      shown: drafts.length ? { sources: new Map(), leftOut: new Set() } : null,
    };
  };
  const tx = {
    query: async () => ({
      rows: tables
        .filter(({ unnamed }) => !unnamed)
        .map(({ id, place = null }) => ({ id, place })),
    }),
    bounded: async (_ms, run) => ({ finished: true, value: await run() }),
  };
  const graph = createTableGraph({
    tx,
    today: 1,
    icuReady: async () => false,
    open,
    peopleNames: async () => ({}),
  });
  const node = graph.top({
    documentId: calls,
    table: { title: "Calls", columns: [] },
    storeId: null,
  });
  const links = await findLinkedFrom(tx, { tenantId: TENANT, node, graph });
  return {
    opened,
    raw: links,
    links: links.map(({ table, key }) => [table.id, table.title, key]),
  };
};
/** A draft and its place in Public, in both orders. */
const halves = (draft, place) => {
  const [id, shown] = [randomUUID(), randomUUID()];
  const own = { id, title: "Not out yet", keys: ["to"], place: shown };
  const there = { id: shown, title: "Guests", keys: ["to"] };
  const two = [
    { ...own, ...draft },
    { ...there, ...place },
  ];
  return { id, shown, orders: [two, [...two].reverse()] };
};

// A fixed copy in Public has rows of its own, so the author must come to her own table. Expected
// red with `itself` left out of `openNode` in `openTables`, and with the place listed first.
test("what links here: the draft for who may open it, whichever was saved last", async () => {
  const { id, orders } = halves();
  for (const order of orders) {
    const { links, opened } = await linkingTo(order);
    assert.deepEqual(links, [[id, "Not out yet", "to"]]);
    assert.equal(opened.length, 2);
  }
});

// An "Add up" column may hold the place's id. Only who opens both is told it, and nobody else that
// there is one. Expected red: without `entry.published = ...` (both open); with it set before the
// place is opened (the place shut); without `keys.has(link.key)` (the column only the draft has).
test("what links here: the draft names its place only when both are open and link here", async () => {
  const told = async (order) =>
    (await linkingTo(order)).raw.map(({ table, key, ...rest }) => [
      table.id,
      key,
      "publishedTableId" in rest ? rest.publishedTableId : "absent",
    ]);
  const both = halves({ keys: ["to", "fresh"] });
  for (const order of both.orders) {
    assert.deepEqual(await told(order), [
      [both.id, "to", both.shown],
      [both.id, "fresh", "absent"],
    ]);
    assert.equal((await linkingTo(order)).opened.length, 2);
  }
  const noPlace = halves({}, { shut: true });
  for (const order of noPlace.orders) {
    const { raw } = await linkingTo(order);
    const alone = order.filter(({ id }) => id === noPlace.id);
    assert.deepEqual(raw, (await linkingTo(alone)).raw);
    assert.equal(raw.length, 1);
    assert.ok(!JSON.stringify(raw).includes(noPlace.shown));
  }
  const noDraft = halves({ closed: true });
  for (const order of noDraft.orders)
    assert.deepEqual(await told(order), [[noDraft.shown, "to", "absent"]]);
  const ownRows = halves({}, { own: true });
  for (const order of ownRows.orders)
    assert.deepEqual(await told(order), [[ownRows.id, "to", "absent"]]);
  // A closed one between them answers as its own place: its id is not told. Expected red without
  // `source.documentId === id` there.
  const [[first, last]] = halves().orders;
  const between = { ...last, closed: true, place: randomUUID() };
  const beyond = { ...last, id: between.place, unnamed: true };
  assert.deepEqual(await told([first, between, beyond]), [
    [first.id, "to", "absent"],
  ]);
});

// Expected red with the whole place passed over once its draft is listed, or the draft's other
// columns once the place is.
test("what links here: each column from the draft, and from the place what only it has", async () => {
  const { id, shown, orders } = halves(
    { keys: ["to", "fresh"] },
    { keys: ["to", "old"] },
  );
  for (const order of orders)
    assert.deepEqual((await linkingTo(order)).links, [
      [id, "Not out yet", "to"],
      [id, "Not out yet", "fresh"],
      [shown, "Guests", "old"],
    ]);
});

// Expected red with `skips` asked after the document counted as listed.
test("what links here: a table of own rows does not hide its other half", async () => {
  const draft = halves({ own: true });
  const place = halves({}, { own: true });
  for (const order of draft.orders)
    assert.deepEqual((await linkingTo(order)).links, [
      [draft.shown, "Guests", "to"],
    ]);
  for (const order of place.orders)
    assert.deepEqual((await linkingTo(order)).links, [
      [place.id, "Not out yet", "to"],
    ]);
});

test("what links here: a reader of the place learns nothing of the draft", async () => {
  const { id, shown, orders } = halves(
    { closed: true, keys: ["to", "fresh"] },
    { keys: ["to", "old"] },
  );
  for (const order of orders) {
    const { links } = await linkingTo(order);
    assert.deepEqual(links, [
      [shown, "Guests", "to"],
      [shown, "Guests", "old"],
    ]);
    for (const word of [id, "Not out yet", "fresh"])
      assert.ok(!JSON.stringify(links).includes(word), word);
  }
});

test("what links here: in the order of the last change, two drafts of one place both", async () => {
  const { id, shown, orders } = halves();
  const [second, other] = [randomUUID(), randomUUID()];
  const [draft, place] = orders[0];
  const { links } = await linkingTo([
    place,
    { id: other, title: "Visits", keys: ["to"] },
    draft,
    { ...draft, id: second, title: "A second draft" },
  ]);
  assert.deepEqual(links, [
    [id, "Not out yet", "to"],
    [second, "A second draft", "to"],
    [other, "Visits", "to"],
  ]);
  assert.ok(!JSON.stringify(links).includes(shown));
});

// A closed draft is answered with its place. Expected red when that answer is listed in the
// draft's turn (the first), and when the place is not remembered as listed (the second).
test("what links here: a closed draft beside another one brings no double", async () => {
  const { id, shown, orders } = halves();
  const [draft, place] = orders[0];
  const closed = { ...draft, id: randomUUID(), closed: true };
  const open = await linkingTo([closed, draft, place]);
  assert.deepEqual(open.links, [[id, "Not out yet", "to"]]);
  const none = await linkingTo([
    closed,
    { ...draft, closed: true },
    { ...place, unnamed: true },
  ]);
  assert.deepEqual(none.links, [[shown, "Guests", "to"]]);
});

test("a published Person column names no row once it is text", async () => {
  const w = world({
    published: guests("person"),
    now: guests("text"),
    cells: [{ who: "Words", no: "1" }],
  });
  const [{ sup }] = cellsOf(await w.list("calls"));
  assert.match(JSON.stringify(sup), /"text":"1"/);
});

test("a table and how another table reads it count as one table of a chain", async () => {
  const one = (key, rest) => ({ key, label: key, ...rest });
  const documentId = randomUUID();
  const own = one("who", { type: "text" });
  const shown = one("who", { type: "person" });
  const graph = createTableGraph({
    tx: { query: async () => ({ rows: [] }) },
    today: 1,
    limits: { tablesPerChain: 1 },
    icuReady: async () => false,
    open: async () => null,
    peopleNames: async () => ({}),
  });
  const node = graph.top({
    documentId,
    behind: {
      documentId,
      revisionId: randomUUID(),
      columns: [shown],
      retyped: new Map([
        ["who", { own, shown, removed: false, unknown: false }],
      ]),
    },
    storeId: null,
    table: {
      title: "Guests",
      columns: [
        shown,
        one("with", { type: "link", table: `ws/${documentId}` }),
        one("far", { type: "lookup", via: "with", column: "further" }),
        one("further", { type: "lookup", via: "with", column: "last" }),
        one("last", { type: "lookup", via: "with", column: "who" }),
      ],
    },
  });
  // Far is read here, the other two in the table as its own link reads it.
  const { error, closed, type } = await graph.sourceOf(node, "far");
  assert.deepEqual(
    { error, closed, type },
    { error: null, closed: false, type: "text" },
  );
});
