/**
 * DG-593: behind an author's own table only the published table itself counts as open, never
 * somebody else's draft of it, nor one in a hidden folder of Public; a direct link is not asked
 * about. Which question the code asks the database is proven here; the database's own answers in
 * `scripts/integration/managed-table-publishing.test.mjs`.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { PUBLIC_ROOT_SLOT } from "../../server/managed/area-slots.mjs";
import { inPublicSql } from "../../server/managed/repositories/read-models.mjs";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import { createTablePublishing } from "../../server/managed/table-publishing.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";

const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [TOP, LINES, DRAFT, SHOWN, OWN, ME, OTHER] = [1, 2, 3, 4, 5, 6, 7].map(
  id,
);
/** The author's own table that is only a fixed copy. */
const COPY = id("0");
const ROW = id("a");
/** The publication of each table in Public, and a later one. */
const [PUBLISHED, AGAIN] = ["1", "2"].map(
  (n) => `${n}0000000-2222-4222-8222-222222222222`,
);
/** The revision id of Orders as a save would change it (`next`). */
const NEXT = id("c");
const column = (key, type, more = {}) => ({ key, label: key, type, ...more });
const link = (key, of) => column(key, "link", { table: `ws/${of}` });
const name = column("name", "text");
const rate = column("rate", "number");
const [ANNA, BEN] = [id("d"), id("e")];
const NAMES = { [ANNA]: "Anna", [BEN]: "Ben" };
const TITLES = {
  [TOP]: "Orders",
  [LINES]: "Lines",
  [DRAFT]: "Suppliers",
  [SHOWN]: "Suppliers in Public",
  [OWN]: "Own suppliers",
  [COPY]: "Copied",
};

/**
 * The author's Orders read their own Lines, which read `source`. `DRAFT` is
 * somebody else's and published as `SHOWN`, in Public while `open`, in a
 * `hidden` folder there, or with a `newer` saved version nobody published.
 * `named`: Orders show only the names of its rows. `now`: what Lines are
 * today, once Orders are in Public with a copy of their column `tag`.
 * `next(orders)`: Orders at the revision `NEXT`. `people`: the type `tag` has
 * in that copy (`stored`), the `own` columns of Own suppliers, and the rows
 * `of(table)`; what is written to the copy is kept in its `written`. `mine`:
 * the draft and the published table are the author's own. The fixed copy
 * `COPY` links to `source` and does not hold it. `asOf`: the older day kept
 * with the copy of Lines in Public. `publication`: the one `COPY` has in
 * Public now; its columns are read from `PUBLISHED`. `readAs` and `keepsCopy`
 * are what table-row-services.mjs gives; `read` keeps what the live graph is
 * asked to read. `newest`: the head of Orders. `heads`: the head of each
 * other table when it is opened, and when the database is asked again.
 */
function world({
  source,
  direct = false,
  open = true,
  hidden = false,
  newer = false,
  named = false,
  now = null,
  next = null,
  people = null,
  mine = false,
  asOf = null,
  publication = null,
  store = {},
  readAs = async (_tx, read) => read,
  keepsCopy = async () => false,
  newest = null,
  heads = null,
}) {
  const read = [];
  const asked = [];
  const lines = now ?? [
    name,
    link("sup", source),
    column("rate", "lookup", { via: "sup", column: "rate" }),
  ];
  const tables = {
    [LINES]: lines,
    [DRAFT]: [name, rate],
    [SHOWN]: [name, rate],
    [OWN]: people?.own ?? [name, rate],
    [COPY]: [
      name,
      link("sup", source),
      column("supplier", "lookup", { via: "sup", column: "name" }),
    ],
  };
  const top = {
    title: "Orders",
    columns: [
      name,
      link("line", direct ? source : LINES),
      column("rate", "lookup", {
        via: "line",
        column: named ? "sup" : now ? "title" : "rate",
      }),
    ],
  };
  const answer = (sql, values = []) => {
    const [first] = values;
    asked.push(sql);
    if (sql.startsWith("SELECT head_revision_id AS id"))
      return [{ id: newest }];
    if (sql.includes("d.head_revision_id AS head"))
      return first.map((one) => ({ id: one, head: heads[1], shown: null }));
    // Every store asked for is there, and no copy says what its cells were made from.
    if (sql.startsWith("SELECT count(*)::int AS n FROM table_stores"))
      return [{ n: first.length }];
    if (sql.startsWith("SELECT id, change_seq FROM table_stores"))
      return first.map((one) => ({ id: one, change_seq: "1" }));
    if (sql.startsWith("SELECT count(*)::int AS n FROM table_links"))
      return [{ n: 0 }];
    if (people) {
      if (sql.trim().startsWith("INSERT INTO table_rows")) {
        people.written = JSON.parse(values[1]);
        return [];
      }
      if (sql.includes("FROM subjects"))
        return values[1].map((one) => ({ id: one, display_name: NAMES[one] }));
      if (sql.includes("row_count::int AS n, tail"))
        return [{ n: 0, tail: 0, shown_columns: {} }];
      if (sql.includes("AS total")) return [{ total: 1 }];
      if (sql.includes("AS cells")) return people.of(first);
    }
    if (sql.includes("JOIN table_publication_answers") && sql.includes("ANY")) {
      if (
        !open ||
        (hidden && sql.includes("access_mode='restricted'")) ||
        (newer && sql.includes("p.revision_id=o.head_revision_id"))
      )
        return [];
      // Only a question that follows `published_as` finds the draft.
      return first
        .filter(
          (one) =>
            (one === SHOWN && /o\.id(=| IN \()d\.id/.test(sql)) ||
            (one === COPY && publication && sql.includes("o.id=d.id")) ||
            (one === DRAFT && sql.includes("d.published_as")),
        )
        .map((one) => ({
          id: one,
          publication_id: one === COPY ? publication : PUBLISHED,
        }));
    }
    if (sql.startsWith("SELECT publication_id FROM documents"))
      return [{ publication_id: id(9) }];
    if (sql.startsWith("SELECT a.answers"))
      return [{ answers: { rows: "move", sources: { [LINES]: "show" } } }];
    // The copies a publication shows, not the one store behind it (`BEHIND`).
    if (sql.includes("s.shown_columns") && !sql.includes("in_trash"))
      return [
        {
          id: id(8),
          kind: "source",
          source_store_id: LINES,
          created_at: 0,
          shown_columns: {
            documentId: LINES,
            title: "Lines",
            columns: [column("tag", people?.stored ?? "text")],
            ...(asOf ? { asOf } : {}),
          },
        },
      ];
    if (sql.includes("AS cells"))
      return first === LINES
        ? [{ id: ROW, cells: { title: "Plain", sup: [{ id: ROW }] } }]
        : [{ id: ROW, cells: { name: "Ben's" } }];
    if (sql.includes("AS private_answers"))
      return first.map((one) => ({
        id: one,
        title: TITLES[one],
        owner_id: !mine && [DRAFT, SHOWN].includes(one) ? OTHER : ME,
        private_answers: false,
        sendable: false,
        parent_document_id: null,
      }));
    return [];
  };
  const tx = {
    query: async (sql, values) => ({ rows: answer(sql, values) }),
    audit: { append: async () => {} },
    documents: {
      lockShared: async (one) => {
        asked.push(`HELD ${one}`);
      },
    },
    readModels: {
      withMetadataBudget: () => ({
        folders: { areaSlots: async () => [PUBLIC_ROOT_SLOT] },
        metadataConsumption: () => ({ total: "0" }),
      }),
    },
  };
  const publishing = createTablePublishing({
    c: { settings: { tenantId: id(8), limits: { maxFolderDepth: 8 } } },
    tenantId: id(8),
    limits: TABLE_LIMIT_DEFAULTS,
    definitionOf: async (_, revisionId) => ({
      table: revisionId === NEXT ? next(top) : top,
    }),
    storeOf: async () => ({ id: id(9), ...store }),
    readAs,
    keepsCopy,
    liveGraph: async (_tx, _actor, _state, given) => {
      read.push(given);
      const graph = createTableGraph({
        tx,
        today: 0,
        limits: TABLE_LIMIT_DEFAULTS,
        icuReady: async () => false,
        open: async (documentId) => ({
          documentId,
          storeId: now ? documentId : null,
          head: heads?.[0] ?? null,
          title: TITLES[documentId],
          table: { title: TITLES[documentId], columns: tables[documentId] },
          ...(documentId === COPY
            ? {
                copied: true,
                asOf: "2020-01-02T03:04:05.000Z",
                publicationId: PUBLISHED,
              }
            : {}),
        }),
      });
      return {
        graph,
        node: graph.top({ documentId: TOP, storeId: null, table: top }),
      };
    },
  });
  const d = {
    id: TOP,
    kind: "table",
    title: "Orders",
    folderId: id(9),
    publishedAs: null,
  };
  /** The refusal of sending Orders with `answers`, its one problem. */
  const refusal = async (answers) => {
    try {
      await publishing.submitted(
        tx,
        { id: ME },
        { readBudget: { metadataBytes: "1000" } },
        {
          d,
          target: { id: TOP, title: "Orders", publicationId: null },
          folderId: id(9),
          revisionId: id(9),
          proposalId: id(9),
          sourceAnswers: answers,
        },
        async () => {},
      );
    } catch (error) {
      assert.equal(error.storyProblems?.length, 1, String(error.stack));
      return error.storyProblems[0];
    }
    return null;
  };
  return { publishing, tx, refusal, asked, read, d };
}

test("somebody else's draft behind one's own table is not open, and the way out is named", async () => {
  const { refusal } = world({ source: DRAFT });
  for (const [answers, code] of [
    [undefined, "answer-missing"],
    [[{ source: LINES, answer: "show" }], "answer-not-offered"],
  ]) {
    const problem = await refusal(answers);
    assert.equal(problem.code, code);
    assert.ok(!problem.message.includes("show them as they are today"));
    assert.match(
      problem.message,
      / To show them, link to the published table Suppliers instead of its draft\.$/,
    );
  }
});

test("the published table itself, and one's own draft, can be shown", async () => {
  for (const source of [SHOWN, OWN]) {
    const problem = await world({ source }).refusal();
    assert.equal(problem.code, "answer-missing");
    assert.match(problem.message, /show them as they are today/);
    assert.ok(!problem.message.includes("instead of its draft"));
  }
});

test("a table that left Public is no way out, so none is named", async () => {
  for (const source of [DRAFT, SHOWN]) {
    const problem = await world({ source, open: false }).refusal();
    assert.ok(!problem.message.includes("show them as they are today"));
    assert.ok(!problem.message.includes("Suppliers"), problem.message);
  }
});

test("a direct link to the draft of a table in Public is not asked about", async () => {
  assert.equal(await world({ source: DRAFT, direct: true }).refusal(), null);
  const gone = await world({
    source: DRAFT,
    direct: true,
    open: false,
  }).refusal();
  assert.equal(gone.code, "answer-missing");
});

test("a table whose rows are only named is asked for like one that is read", async () => {
  const refused = await world({ source: DRAFT, named: true }).refusal();
  assert.equal(refused.code, "answer-missing");
  assert.ok(!refused.message.includes("show them as they are today"));
  assert.match(refused.message, /link to the published table Suppliers /);
  for (const source of [SHOWN, OWN])
    assert.match(
      (await world({ source, named: true }).refusal()).message,
      /show them as they are today/,
    );
});

test("in a hidden folder of Public neither can be shown, and no way out is named", async () => {
  for (const source of [DRAFT, SHOWN]) {
    const problem = await world({ source, hidden: true }).refusal();
    assert.ok(!problem.message.includes("show them as they are today"));
    assert.ok(!problem.message.includes("Suppliers"), problem.message);
    // Nothing is copied from a table linked directly.
    const direct = world({ source, hidden: true, direct: true });
    assert.equal(await direct.refusal(), null);
  }
});

test("a published table whose newest version was never published cannot be shown", async () => {
  for (const source of [DRAFT, SHOWN]) {
    const problem = await world({ source, newer: true }).refusal();
    assert.ok(!problem.message.includes("show them as they are today"));
    assert.ok(!problem.message.includes("Suppliers"), problem.message);
  }
});

test("a place in Public for everyone has no restricted folder below the Public root", () => {
  assert.match(
    inPublicSql("o.folder_id", "$2", { everyone: true }),
    /AND NOT EXISTS \(SELECT 1 FROM w h JOIN folders f ON f\.id=h\.id WHERE h\.parent_id IS NOT NULL AND f\.access_mode='restricted'\)\)$/,
  );
  assert.ok(!inPublicSql("o.folder_id", "$2").includes("access_mode"));
});

test("a further row is asked about only when every column of the copy may show it", async () => {
  const further = async (
    source,
    { hidden, confirm, mine, behind = false } = {},
  ) => {
    const { publishing, tx, asked } = world({
      source,
      hidden,
      mine,
      now: [
        column("title", "text"),
        link("sup", behind ? COPY : source),
        column("tag", "lookup", {
          via: "sup",
          column: behind ? "supplier" : "name",
        }),
      ],
    });
    let error = null;
    await publishing
      .exposed(
        tx,
        { id: ME },
        {},
        {
          d: { id: TOP, publishedAs: id("b") },
          storeId: id(9),
          rows: [{ id: ROW, cells: { line: [{ id: ROW }] } }],
          held: () => [],
          confirm,
          requestId: id(9),
        },
      )
      .catch((thrown) => {
        error = thrown;
      });
    return { error, asked };
  };
  for (const [source, hidden] of [
    [DRAFT, false],
    [SHOWN, true],
  ])
    for (const confirm of [undefined, true]) {
      const { error, asked } = await further(source, { hidden, confirm });
      assert.equal(error, null, String(error?.stack));
      assert.ok(asked.some((sql) => sql.includes("AS private_answers")));
      assert.deepEqual(
        asked.filter((sql) => /^(INSERT|UPDATE)/.test(sql.trim())),
        [],
      );
    }
  for (const source of [SHOWN, OWN]) {
    const { error } = await further(source);
    assert.equal(error?.code, "needs-confirmation", String(error?.stack));
    // The copy's own name for the row, not the column that names it today.
    assert.deepEqual(error.details.shows[0].rows, [{ id: ROW, text: "Ben's" }]);
  }
  // A fixed copy in between does not hold it: today's value goes to Public only from the published
  // table itself, whoever owns the others.
  for (const [source, code] of [
    [SHOWN, "needs-confirmation"],
    [DRAFT, undefined],
    [OWN, undefined],
  ]) {
    const { error } = await further(source, { mine: true, behind: true });
    assert.equal(error?.code, code, String(error?.stack));
  }
});

test("a further row joins a copy in Public only with values of that copy's day", async () => {
  const DAY = "2020-01-02T09:00:00.000Z";
  const LATER = "2021-01-02T09:00:00.000Z";
  for (const [source, asOf, code] of [
    [COPY, DAY, "needs-confirmation"],
    // The older copy it was taken from was replaced by one of another day.
    [COPY, LATER, undefined],
    [COPY, null, undefined],
    [OWN, null, "needs-confirmation"],
    [OWN, DAY, undefined],
  ])
    for (const confirm of code ? [undefined] : [undefined, true]) {
      const { publishing, tx, asked } = world({
        source: OWN,
        asOf,
        now: [
          column("title", "text"),
          link("sup", source),
          column("tag", "lookup", { via: "sup", column: "name" }),
        ],
      });
      let error;
      await publishing
        .exposed(
          tx,
          { id: ME },
          {},
          {
            d: { id: TOP, publishedAs: id("b") },
            storeId: id(9),
            rows: [{ id: ROW, cells: { line: [{ id: ROW }] } }],
            held: () => [],
            confirm,
            requestId: id(9),
          },
        )
        .catch((thrown) => {
          error = thrown;
        });
      assert.equal(error?.code, code, String(error?.stack));
      assert.deepEqual(
        asked.filter((sql) => sql.trim().startsWith("INSERT")),
        [],
      );
    }
});

test("a further row takes what a live table reads of the version published now", async () => {
  const further = async ({ publication, asOf = null, confirm }) => {
    const people = {
      own: [name],
      of: (table) => [
        {
          id: ROW,
          cells:
            table === LINES
              ? { title: "Plain", sup: [{ id: ROW }] }
              : { name: "As published" },
        },
      ],
    };
    const { publishing, tx, asked } = world({
      source: OWN,
      people,
      asOf,
      publication,
      now: [
        column("title", "text"),
        link("sup", COPY),
        column("tag", "lookup", { via: "sup", column: "name" }),
      ],
    });
    const error = await publishing
      .exposed(
        tx,
        { id: ME },
        {},
        {
          d: { id: TOP, publishedAs: id("b") },
          storeId: id(9),
          rows: [{ id: ROW, cells: { line: [{ id: ROW }] } }],
          held: () => [],
          confirm,
          requestId: id(9),
        },
      )
      .then(
        () => null,
        (thrown) => thrown,
      );
    return { error, asked, written: people.written };
  };
  const first = await further({ publication: PUBLISHED });
  assert.equal(first.error?.code, "needs-confirmation", first.error?.stack);
  const { error, asked, written } = await further({
    publication: PUBLISHED,
    confirm: true,
  });
  assert.equal(error, null, String(error?.stack));
  assert.match(JSON.stringify(written[0].cells.tag), /As published/);
  // Held before it is decided, so nobody publishes it again until the row is saved.
  const held = asked.indexOf(`HELD ${COPY}`);
  const decided = asked.findLastIndex((sql) => sql.includes("o.id=d.id"));
  assert.ok(held >= 0 && held < decided, `${held} ${decided}`);
  for (const not of [
    // Published again since its columns were read, with the same copy of the rows.
    { publication: AGAIN },
    // The copy in Public is of an older day than what is published now.
    { publication: PUBLISHED, asOf: "2020-01-02T09:00:00.000Z" },
  ]) {
    const out = await further({ ...not, confirm: true });
    assert.equal(out.error, null, String(out.error?.stack));
    assert.equal(out.written, undefined);
  }
});

test("a further row never puts a person's id into the copy as text", async () => {
  const second = id("f");
  const who = column("who", "person");
  const both = [{ id: ROW }, { id: second }];
  const further = async (stored, tag, confirm) => {
    const people = {
      stored,
      own: [who, column("called", "formula", { formula: "{who}" })],
      of: (table) =>
        table === LINES
          ? [{ id: ROW, cells: { who: ANNA, tag: both, sup: both } }]
          : [
              { id: ROW, cells: { who: ANNA } },
              { id: second, cells: { who: BEN } },
            ],
    };
    const { publishing, tx } = world({
      source: OWN,
      people,
      now: [
        column("title", "text"),
        { ...link("sup", OWN), many: true },
        who,
        tag,
      ],
    });
    const asked = publishing.exposed(
      tx,
      { id: ME },
      {},
      {
        d: { id: TOP, publishedAs: id("b") },
        storeId: id(9),
        rows: [{ id: ROW, cells: { line: [{ id: ROW }] } }],
        held: () => [],
        confirm,
        requestId: id(9),
      },
    );
    if (confirm) {
      await asked;
      return people.written[0].cells;
    }
    const error = await asked.then(
      () => null,
      (thrown) => thrown,
    );
    assert.equal(error?.code, "needs-confirmation", String(error?.stack));
    return error.details.shows[0].rows[0].text;
  };
  const many = { ...link("tag", OWN), many: true };
  const lookup = column("tag", "lookup", { via: "sup", column: "who" });
  const formula = (text) => column("tag", "formula", { formula: text });
  for (const [stored, tag, cells, text] of [
    // The column held one person when the copy was taken and gives two today.
    ["person", many, {}, ""],
    ["person", lookup, {}, ""],
    ["person", formula("{who}"), { tag: { v: ANNA } }, ""],
    ["text", lookup, { tag: { v: "Anna; Ben" } }, "Anna; Ben"],
    ["text", formula("{who}"), { tag: { v: "Anna" } }, "Anna"],
    // What names the row is made from the id by now.
    ["text", formula("RIGHT({who},12)"), {}, ""],
  ]) {
    const which = `${stored} from ${JSON.stringify(tag)}`;
    assert.equal(await further(stored, tag), text, which);
    const written = await further(stored, tag, true);
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(written).map(([key, cell]) => [
          key,
          cell?.v === undefined ? { v: cell } : cell,
        ]),
      ),
      cells,
      which,
    );
  }
});

test("an approval asks for the published table itself too", async () => {
  const approve = (whileOpen, open, hidden) => {
    const { publishing } = world({ source: SHOWN });
    const { tx } = world({ source: SHOWN, open, hidden });
    const query = async (sql, values) =>
      sql.startsWith("SELECT answers FROM table_publication_answers")
        ? { rows: [{ answers: { rows: "copy", whileOpen } }] }
        : tx.query(sql, values);
    return publishing.attach(
      { query },
      { proposalId: id(9), draft: { id: TOP, kind: "table" }, createdId: TOP },
    );
  };
  await approve([SHOWN], true);
  for (const [whileOpen, open, hidden] of [
    [[SHOWN], false],
    [[DRAFT], true],
    [[SHOWN], true, true],
  ])
    await assert.rejects(approve(whileOpen, open, hidden), (error) => {
      assert.equal(error.storyProblems[0].code, "source-left-public");
      return true;
    });
});

test("an approval asks for the very publication whose values were shown", async () => {
  const approve = (publicationId, open = true) => {
    const { publishing, tx } = world({
      source: OWN,
      open,
      publication: PUBLISHED,
    });
    const query = async (sql, values) =>
      sql.startsWith("SELECT answers FROM table_publication_answers")
        ? {
            rows: [
              {
                answers: {
                  rows: "copy",
                  whilePublished: { [COPY]: publicationId },
                },
              },
            ],
          }
        : tx.query(sql, values);
    return publishing.attach(
      { ...tx, query },
      { proposalId: id(9), draft: { id: TOP, kind: "table" }, createdId: TOP },
    );
  };
  await approve(PUBLISHED);
  for (const [publicationId, open] of [
    [AGAIN, true],
    [PUBLISHED, false],
  ])
    await assert.rejects(approve(publicationId, open), (error) => {
      assert.equal(error.storyProblems[0].code, "source-left-public");
      assert.match(error.storyProblems[0].message, /published again or left/);
      return true;
    });
});

test("published without new answers, a newly shown closed source is refused in words", async () => {
  /** Orders published again; Orders before it are in Public, with answers. */
  const publish = async (next) => {
    const { publishing, tx, asked } = world({
      source: SHOWN,
      direct: true,
      open: false,
      next,
    });
    const error = await publishing
      .published(
        tx,
        { id: ME },
        { readBudget: { metadataBytes: "1000" } },
        {
          proposalId: id("b"),
          target: {
            id: TOP,
            kind: "table",
            title: "Orders",
            folderId: id(9),
          },
          revision: { id: NEXT, documentId: TOP },
          previousPublicationId: id(9),
        },
      )
      .then(
        () => null,
        (thrown) => thrown,
      );
    const kept = asked.filter((sql) =>
      sql.startsWith("INSERT INTO table_publication_answers"),
    ).length;
    return { error, kept };
  };
  const renamed = (orders) => ({
    ...orders,
    columns: orders.columns.map((one) =>
      one.key === "rate" ? { ...one, label: "Hours" } : one,
    ),
  });
  assert.deepEqual(await publish(renamed), { error: null, kept: 1 });

  const { error, kept } = await publish((orders) => ({
    ...renamed(orders),
    columns: [
      ...renamed(orders).columns,
      column("again", "lookup", {
        label: "Again",
        via: "line",
        column: "phone",
      }),
    ],
  }));
  assert.equal(error?.code, "invalid-content", String(error?.stack));
  assert.equal(kept, 0);
  assert.equal(error.storyProblems.length, 1);
  const [{ code, message }] = error.storyProblems;
  assert.equal(code, "answer-missing");
  for (const part of [
    "Again would show a table",
    "for review and say what to show",
  ])
    assert.ok(message.includes(part), message);
});

/** Orders by the types Public has for their rows: `name` holds people there. */
const inPublicTypes = () => {
  const behind = { retyped: new Map([["name", {}]]) };
  const readAs = async (_tx, read) => ({
    ...read,
    table: {
      ...read.table,
      columns: read.table.columns.map((one) =>
        one.key === "name"
          ? { ...one, type: "person" }
          : one.type === "link"
            ? { ...one, type: "text" }
            : one,
      ),
    },
    behind,
  });
  /** What the live graph got: the people are named, and a link is still asked about. */
  const check = (read) => {
    assert.ok(read.length > 0);
    for (const { table, behind: given } of read) {
      assert.equal(given, behind);
      assert.deepEqual(
        table.columns.slice(0, 2).map(({ type }) => type),
        ["person", "link"],
      );
    }
  };
  return { readAs, check };
};

test("sending a draft whose rows are in Public reads them by the types Public has", async () => {
  const { readAs, check } = inPublicTypes();
  const w = world({ source: SHOWN, readAs });
  assert.equal((await w.refusal()).code, "answer-missing");
  check(w.read);
});

test("the plan of such a draft reads its rows by the types Public has", async () => {
  const { readAs, check } = inPublicTypes();
  const w = world({ source: SHOWN, readAs });
  await w.publishing.plan(
    {
      ...w.tx,
      query: (sql, values) =>
        sql.includes("AND private_answer")
          ? { rows: [{ n: 0 }] }
          : w.tx.query(sql, values),
    },
    { id: ME },
    { readBudget: { metadataBytes: "1000" } },
    { d: w.d, revisionId: id(9) },
  );
  check(w.read);
});

test("a further row of such a draft is read by the types Public has", async () => {
  const { readAs, check } = inPublicTypes();
  const w = world({
    source: SHOWN,
    readAs,
    now: [
      column("title", "text"),
      link("sup", SHOWN),
      column("tag", "lookup", { via: "sup", column: "name" }),
    ],
  });
  await assert.rejects(
    w.publishing.exposed(
      w.tx,
      { id: ME },
      {},
      {
        d: { id: TOP, publishedAs: id("b") },
        storeId: id(9),
        rows: [{ id: ROW, cells: { line: [{ id: ROW }] } }],
        held: () => [],
        requestId: id(9),
      },
    ),
    (error) => error.code === "needs-confirmation",
  );
  check(w.read);
});

test("an older text of a table is read by the types its rows have now", async () => {
  const sent = async (headRevisionId) => {
    const w = world({
      source: SHOWN,
      store: { kind: "table" },
      newest: NEXT,
      next: (orders) => ({
        ...orders,
        columns: orders.columns.map((one) =>
          one.key === "name" ? { ...one, type: "person" } : one,
        ),
      }),
    });
    w.d.headRevisionId = headRevisionId;
    assert.equal((await w.refusal()).code, "answer-missing");
    assert.equal(w.read.length, 1);
    return w.read[0];
  };
  const { table, behind } = await sent(NEXT);
  assert.deepEqual(
    table.columns.slice(0, 2).map(({ type }) => type),
    ["person", "link"],
  );
  assert.deepEqual([...behind.retyped.keys()], ["name"]);
  // The newest version itself is read as it is.
  const newest = await sent(id(9));
  assert.equal(newest.behind, undefined);
  assert.equal(newest.table.columns[0].type, "text");
});

test("a further row is not saved when its table got a new version meanwhile", async () => {
  const save = (heads, confirm) => {
    const w = world({
      source: SHOWN,
      heads,
      now: [
        column("title", "text"),
        link("sup", SHOWN),
        column("tag", "lookup", { via: "sup", column: "name" }),
      ],
      people: {
        stored: "text",
        of: () => [
          {
            id: ROW,
            cells: { title: "Plain", name: "Ben's", sup: [{ id: ROW }] },
          },
        ],
      },
    });
    return w.publishing.exposed(
      w.tx,
      { id: ME },
      {},
      {
        d: { id: TOP, publishedAs: id("b") },
        storeId: id(9),
        rows: [{ id: ROW, cells: { line: [{ id: ROW }] } }],
        held: () => [],
        confirm,
        requestId: id(9),
      },
    );
  };
  assert.equal(await save([NEXT, NEXT], true), undefined);
  await assert.rejects(
    save([NEXT, AGAIN], true),
    ({ code }) => code === "transaction-retry-required",
  );
  // The question names the rows, so it is not asked with names read before.
  await assert.rejects(
    save([NEXT, NEXT]),
    ({ code, details }) =>
      code === "needs-confirmation" &&
      details.shows[0].rows[0].text === "Ben's",
  );
  await assert.rejects(
    save([NEXT, AGAIN]),
    ({ code }) => code === "transaction-retry-required",
  );
});

test("a text that does not fit the fixed copy shown is refused when it is sent and when it is approved", async () => {
  const stop = new Error("does not fit");
  /** Every step asks for the table `target` that shows the copy, and passes the refusal on. */
  const asks = async (
    step,
    { open = true, target, sent, names, tx, store } = {},
  ) => {
    const asked = [];
    const w = world({
      source: SHOWN,
      direct: true,
      open,
      publication: PUBLISHED,
      store,
      keepsCopy: async (_tx, documentId, table, how) => {
        asked.push([documentId, table.title, how.sent ?? false]);
        assert.deepEqual([...how.names], names);
        throw stop;
      },
    });
    const given = tx ? tx(w.tx) : w.tx;
    await assert.rejects(step(w, given), (error) => error === stop);
    assert.deepEqual(asked, [[target, "Orders", sent ?? false]]);
    assert.ok(
      !w.asked.some((sql) => sql.startsWith("INSERT INTO table_publication")),
    );
  };
  const privateCopy = { lineage: { sourceDocumentId: SHOWN } };
  const submit = (folder) => (w, tx) =>
    w.publishing.submitted(
      tx,
      { id: ME },
      { readBudget: { metadataBytes: "1000" } },
      {
        d: { ...w.d, ...privateCopy },
        target: { id: SHOWN, title: "Orders", publicationId: PUBLISHED },
        folderId: folder,
        revisionId: id(9),
        proposalId: id(9),
      },
      async () => {},
    );
  // A table that shows a fixed copy itself, sent to Public for the first time:
  // the new copy is taken from that one.
  await asks(
    (w, tx) =>
      w.publishing.submitted(
        tx,
        { id: ME },
        { readBudget: { metadataBytes: "1000" } },
        {
          d: w.d,
          target: null,
          folderId: id(9),
          revisionId: id(9),
          proposalId: id(9),
        },
        async () => {},
      ),
    { target: TOP, names: [], store: { kind: "copy" } },
  );
  const outside = (tx) => ({
    ...tx,
    readModels: {
      withMetadataBudget: () => ({
        folders: { areaSlots: async () => [] },
        metadataConsumption: () => ({ total: "0" }),
      }),
    },
  });
  const names = [[TOP, SHOWN]];
  await asks(submit(id(9)), { target: SHOWN, names });
  // The table has moved to a team folder since.
  await asks(submit(id(9)), { target: SHOWN, names, tx: outside });
  const approve = (w, tx) =>
    w.publishing.published(
      tx,
      { id: ME },
      { readBudget: { metadataBytes: "1000" } },
      {
        proposalId: id("b"),
        submitted: { ...w.d, ...privateCopy },
        target: { id: SHOWN, kind: "table", title: "Orders", folderId: id(9) },
        revision: { id: id(9), documentId: SHOWN },
        previousPublicationId: PUBLISHED,
      },
    );
  await asks(approve, { target: SHOWN, names });
  await asks(approve, { target: SHOWN, names, tx: outside });
  // A request with a copy of its own is asked about that one, once it is shown.
  const order = [];
  const answered = (tx) => ({
    ...tx,
    query: async (sql, values) => {
      if (sql.startsWith("SELECT answers FROM table_publication_answers"))
        return { rows: [{ answers: { rows: "copy" } }] };
      if (sql.startsWith("UPDATE table_stores SET shown_in"))
        order.push("shown");
      return tx.query(sql, values);
    },
  });
  await asks(approve, { target: SHOWN, names, sent: true, tx: answered });
  assert.deepEqual(order, ["shown"]);
});

// Reverts: without the check for single values in `exposed` the row is asked about, and joins the
// copy with the yes.
test("a further row does not join a copy with single values out of a whole table", async () => {
  for (const [name, confirm, code] of [
    ["SUM", undefined, "needs-confirmation"],
    ["MAX", undefined, undefined],
    ["MAX", true, undefined],
  ]) {
    const { publishing, tx, asked } = world({
      source: OWN,
      now: [
        column("title", "text"),
        link("sup", OWN),
        column("n", "number"),
        column("tag", "formula", { formula: `${name}(ALLROWS({n}))` }),
      ],
    });
    let error = null;
    await publishing
      .exposed(
        tx,
        { id: ME },
        {},
        {
          d: { id: TOP, publishedAs: id("b") },
          storeId: id(9),
          rows: [{ id: ROW, cells: { line: [{ id: ROW }] } }],
          held: () => [],
          confirm,
          requestId: id(9),
        },
      )
      .catch((thrown) => {
        error = thrown;
      });
    assert.equal(error?.code, code, String(error?.stack));
    assert.deepEqual(
      asked.filter((sql) => /^(INSERT|UPDATE)/.test(sql.trim())),
      [],
    );
  }
});
