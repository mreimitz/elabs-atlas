/**
 * DG-593: a draft whose rows are in Public, when a Person or a link column is of another type
 * there (server/managed/table-in-public.mjs): which columns count, what the draft shows of them,
 * that a write names the column and stops, and that a copy and an approval bring the rows along.
 * Over recording database doubles, which run no SQL: which store a draft shows is proven in
 * scripts/integration/managed-table-publishing.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-in-public.test.mjs
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { loadTable } from "../../src/spec/table-source.mjs";
import { copyTableRows } from "../../server/managed/composition.mjs";
import { tableRowsError } from "../../server/managed/routes/table-rows.mjs";
import {
  asDraft,
  columnsOfCopy,
  drawn,
  drawnGroups,
  VERSIONS_MAX,
  filterInPublic,
  headsUnchanged,
  loggedInDraft,
  readOtherwise,
  refuseRetyped,
  retypedColumns,
  withOwnHead,
  withPublicTypes,
} from "../../server/managed/table-in-public.mjs";
import { createTableGraph, opener } from "../../server/managed/table-links.mjs";
import { asColumnsNow } from "../../server/managed/table-person-history.mjs";
import { createTablePublishing } from "../../server/managed/table-publishing.mjs";
import { asSent, typeCheck } from "../../server/managed/table-type-check.mjs";

const ANA = randomUUID();
const GONE = randomUUID();
const FIRMS = randomUUID();
const FIRMS_IN_PUBLIC = randomUUID();
const PERSON = "type: person";
const TEXT = "type: text";
const LINK = `type: link, table: ws/${FIRMS}`;
const yaml = (who, more = "") => `table: 1
title: Visits
one: visit
columns:
  - { key: no, label: No, type: text }
  - { key: who, label: Who, ${who} }
${more}views:
  - { id: all, name: All, kind: grid }
`;
const tableOf = (text) => loadTable(text).source;
const names = async (ids) => {
  assert.ok(ids.every((id) => [ANA, GONE].includes(id)));
  return ids.includes(ANA) ? { [ANA]: "Ana" } : {};
};
/** The one draft published as its Public twin. */
const pairs = {
  async query(text) {
    assert.match(text, /published_as/);
    return { rows: [{ id: FIRMS, place: FIRMS_IN_PUBLIC }] };
  },
};
const behindOf = async (own, shown) => {
  const inPublic = {
    documentId: randomUUID(),
    revisionId: randomUUID(),
    columns: tableOf(yaml(shown)).columns,
  };
  return {
    ...inPublic,
    retyped: await retypedColumns(pairs, tableOf(yaml(own)), inPublic),
  };
};
/** The same table after its column `who` was removed. */
const without = yaml(TEXT).replace(/.*key: who.*\n/, "");
/** The document in Public with these `texts`, its newest first; `asked` are the statements. */
function publicOf(...texts) {
  const documentId = randomUUID();
  const versions = texts.map((text) => ({ id: randomUUID(), text }));
  const asked = [];
  return {
    asked,
    versions,
    add: (text) => versions.unshift({ id: randomUUID(), text }),
    get head() {
      return {
        documentId,
        revisionId: versions[0].id,
        columns: tableOf(versions[0].text).columns,
      };
    },
    tx: {
      async query(text, values) {
        if (text.startsWith("SELECT r.id FROM revisions")) {
          assert.equal(values[0], documentId);
          asked.push("ids");
          return {
            rows: versions.slice(0, values[1]).map(({ id }) => ({ id })),
          };
        }
        if (text.startsWith("SELECT r.id, r.source_bytes FROM revisions")) {
          asked.push(values[0].length);
          return {
            rows: versions
              .filter(
                (one) =>
                  values[0].includes(one.id) &&
                  values[1].some((key) => one.text.includes(key)),
              )
              .map((one) => ({
                id: one.id,
                source_bytes: Buffer.from(one.text),
              })),
          };
        }
        return pairs.query(text, values);
      },
    },
  };
}

test("only a Person or a link on one side is another type in Public", async () => {
  const keys = async (own, shown) => [
    ...(await behindOf(own, shown)).retyped.keys(),
  ];
  for (const [own, shown] of [
    [PERSON, TEXT],
    [TEXT, PERSON],
    [PERSON, LINK],
    [LINK, "type: number"],
    [LINK, `type: link, table: ws/${randomUUID()}`],
    // Worked out in Public now: what lies under it is text.
    [PERSON, 'type: formula, formula: "{no}"'],
  ])
    assert.deepEqual(await keys(own, shown), ["who"], `${own} / ${shown}`);
  for (const [own, shown] of [
    [PERSON, PERSON],
    [TEXT, "type: number"],
    [LINK, `type: link, table: ws/${FIRMS_IN_PUBLIC}`],
  ])
    assert.deepEqual(await keys(own, shown), [], `${own} / ${shown}`);
});

test("a column Public removed counts with the type it last had there", async () => {
  const there = publicOf(without, without, yaml(PERSON), yaml(TEXT));
  const at = async (who) =>
    (await retypedColumns(there.tx, tableOf(yaml(who)), there.head)).get("who");
  const turned = await at(TEXT);
  assert.deepEqual(
    [turned?.own.type, turned?.shown.type, turned?.removed],
    ["text", "person", true],
  );
  assert.equal(await at(PERSON), undefined);
  // Worked out when it was removed: what lies under it is text.
  const worked = publicOf(without, yaml('type: formula, formula: "{no}"'));
  const kept = await retypedColumns(
    worked.tx,
    tableOf(yaml(PERSON)),
    worked.head,
  );
  assert.equal(kept.get("who").shown.type, "text");
});

test("a column nobody can tell the type of in Public is read as people and takes no write", async () => {
  const more = (n) => publicOf(...Array(n).fill(without), yaml(TEXT));
  // The head, then as many older versions as are looked at, the last of them with the column.
  const told = more(VERSIONS_MAX);
  const at = (there, who) =>
    retypedColumns(there.tx, tableOf(yaml(who)), there.head);
  assert.equal((await at(told, TEXT)).size, 0);
  const there = more(VERSIONS_MAX + 1);
  for (const who of [TEXT, PERSON]) {
    const retyped = await at(there, who);
    const { own, shown, removed } = retyped.get("who");
    assert.deepEqual(
      [own.type, shown.type, removed],
      [who === TEXT ? "text" : "person", "person", true],
    );
    assert.throws(() => refuseRetyped({ retyped }, ["who"]), {
      code: "column-changed-in-public",
    });
    const values = await drawn(
      { retyped },
      null,
      [{ who: ANA }, { who: GONE }, { who: "typed" }],
      names,
    );
    assert.doesNotMatch(JSON.stringify(values), new RegExp(`${ANA}|${GONE}`));
  }
  const asked = there.asked.length;
  await at(there, TEXT);
  assert.equal(there.asked.length, asked, "asked about once for a version");
});

test("a column only the draft ever had keeps its type, and is asked about once for each version in Public", async () => {
  const there = publicOf(...Array(60).fill(without));
  const read = {
    d: { id: randomUUID(), publishedAs: there.head.documentId },
    table: tableOf(yaml(PERSON)),
    columns: tableOf(yaml(PERSON)).columns,
  };
  const open = () =>
    withPublicTypes(
      {
        query: async (text, values) =>
          text.includes("AS revision_id")
            ? {
                rows: [
                  {
                    id: there.head.documentId,
                    revision_id: there.head.revisionId,
                  },
                ],
              }
            : there.tx.query(text, values),
      },
      read,
      async () => ({ table: tableOf(without) }),
    );
  const seen = await open();
  assert.equal(seen.behind.retyped.size, 0);
  assert.deepEqual(seen.table, read.table);
  const list = [{ who: ANA }];
  assert.equal(await drawn(seen.behind, null, list, names), list);
  refuseRetyped(seen.behind, ["who"]);
  assert.deepEqual(there.asked, ["ids", 50, 9]);
  await open();
  assert.equal(there.asked.length, 3, "the second read asks nothing");
  there.add(without);
  there.add(without);
  await open();
  assert.deepEqual(there.asked.slice(3), ["ids", 1], "only what came since");
  // Nothing at all when Public has every column of the draft.
  const all = publicOf(yaml(PERSON), yaml(TEXT));
  await retypedColumns(all.tx, tableOf(yaml(PERSON)), all.head);
  assert.deepEqual(all.asked, []);
});

test("the page and a write of the draft follow a column Public removed", async () => {
  const there = publicOf(without, yaml(PERSON));
  const behindAs = async (who) => ({
    ...there.head,
    retyped: await retypedColumns(there.tx, tableOf(yaml(who)), there.head),
  });
  const behind = await behindAs(TEXT);
  assert.deepEqual(
    await drawn(behind, null, [{ no: "1", who: ANA }, { who: GONE }], names),
    [{ no: "1", who: "Ana" }, {}],
  );
  assert.throws(
    () => refuseRetyped(behind, ["who"]),
    (error) => {
      const { status, message } = tableRowsError(error);
      assert.equal(status, 409);
      assert.equal(
        message,
        "The column Who was removed in Public. Nothing was saved. Add a new column here for these values.",
      );
      return true;
    },
  );
});

test("a condition only the draft's type knows finds no row in a column Public removed", async () => {
  const there = publicOf(without, yaml(PERSON));
  const retyped = await retypedColumns(
    there.tx,
    tableOf(yaml("type: number")),
    there.head,
  );
  const over = [{ key: "who", op: "gt", value: 3 }];
  assert.equal(filterInPublic(over, { ...there.head, retyped }), null);
});

test("a write stops when Public changes a column and removes it while it waits for the rows", async () => {
  const head = randomUUID();
  const same = await behindOf(PERSON, PERSON);
  const check = (there) =>
    typeCheck(
      {
        async query(sql, values) {
          if (sql.includes("head_revision_id AS id"))
            return {
              rows: [
                {
                  id: head,
                  shown: there.head.revisionId,
                  home: there.head.documentId,
                },
              ],
            };
          if (sql.startsWith("SELECT source_bytes"))
            return { rows: [{ source_bytes: Buffer.from(without) }] };
          return there.tx.query(sql, values);
        },
      },
      {
        d: { id: randomUUID() },
        table: tableOf(yaml(PERSON)),
        revisionId: head,
        behind: same,
      },
      there.head.documentId,
    )(["who"]);
  await check(publicOf(without, yaml(PERSON)));
  await assert.rejects(
    check(publicOf(without, yaml(TEXT), yaml(PERSON))),
    (error) => error.typesChanged === true,
  );
});

test("a draft is read by the types in Public only while its rows are there", async () => {
  const revision = randomUUID();
  const read = {
    d: { id: randomUUID(), publishedAs: randomUUID() },
    table: tableOf(yaml(TEXT)),
    columns: tableOf(yaml(TEXT)).columns,
  };
  const at = (rows) => ({ query: async () => ({ rows }) });
  const definition = async () => ({ table: tableOf(yaml(PERSON)) });
  const seen = await withPublicTypes(
    at([{ id: read.d.publishedAs, revision_id: revision }]),
    read,
    definition,
  );
  assert.deepEqual(
    seen.table.columns.map(({ type }) => type),
    ["text", "person"],
  );
  assert.equal(seen.own, read.table);
  assert.equal(seen.behind.revisionId, revision);
  assert.equal(await withPublicTypes(at([]), read, definition), read);
  const unpublished = { ...read, d: { ...read.d, publishedAs: null } };
  const silent = {
    query: async () => assert.fail("a table never published asks nothing"),
  };
  assert.equal(
    await withPublicTypes(silent, unpublished, definition),
    unpublished,
  );
});

test("the draft shows a person's name or nothing, and a text as typed", async () => {
  const list = [
    { no: "1", who: ANA, tag: `x${ANA}` },
    { no: "2", who: GONE },
    { no: "3", who: { v: "typed", bad: true } },
    { no: "4" },
    null,
  ];
  // The formula `tag` reads the person, `far` reads `tag`.
  const node = {
    plan: {
      reads: new Map([
        ["far", new Set(["tag"])],
        ["tag", new Set(["who"])],
        ["fine", new Set(["no"])],
      ]),
    },
  };
  const shown = await drawn(
    await behindOf(TEXT, PERSON),
    node,
    [{ ...list[0], far: "y", fine: "z" }, ...list.slice(1)],
    names,
  );
  assert.deepEqual(shown, [
    { no: "1", who: "Ana", fine: "z" },
    { no: "2" },
    { no: "3", who: "typed" },
    { no: "4" },
    null,
  ]);
  // A text in Public in a draft's Person column, also one that looks like an id.
  assert.deepEqual(
    await drawn(
      await behindOf(PERSON, TEXT),
      null,
      [{ who: "Ana" }, { who: ANA }],
      () => assert.fail("nobody is looked up for a text"),
    ),
    [{ who: { v: "Ana", bad: true } }, { who: { v: ANA, bad: true } }],
  );
  assert.deepEqual(
    await drawn(
      await behindOf(TEXT, LINK),
      null,
      [{ who: [{ id: randomUUID(), text: "North" }, { text: "South" }] }],
      names,
    ),
    [{ who: "North; South" }],
  );
  // Nothing differs: the very same list.
  assert.equal(
    await drawn(await behindOf(PERSON, PERSON), null, list, names),
    list,
  );
});

test("the log read through a draft names a person, whichever side says Person", async () => {
  const tx = {
    async query(given) {
      const text = typeof given === "string" ? given : given.text;
      return {
        rows: /display_name/.test(text) ? [{ id: ANA, name: "Ana" }] : [],
      };
    },
  };
  for (const [own, shown, expected] of [
    [PERSON, TEXT, { v: "Ana", bad: true }],
    [TEXT, PERSON, "Ana"],
  ]) {
    const table = tableOf(yaml(own));
    const behind = await behindOf(own, shown);
    const read = asDraft({ own: table, ownColumns: table.columns, behind });
    const [change] = await asColumnsNow(
      tx,
      {
        tenantId: randomUUID(),
        storeId: randomUUID(),
        table: read.table,
        keys: ["no", "who"],
      },
      [
        {
          row_id: randomUUID(),
          before: null,
          after: { no: "1", who: ANA, "@person": { who: true } },
        },
      ],
    );
    const [cells, none] = loggedInDraft(behind, [change.after, null]);
    assert.deepEqual(cells.who, expected, `${own} / ${shown}`);
    assert.equal(none, null);
  }
  const plain = { table: tableOf(yaml(PERSON)) };
  assert.equal(asDraft(plain), plain);
});

test("groups have the name, and those without one are a single group", async () => {
  assert.deepEqual(
    await drawnGroups(
      await behindOf(TEXT, PERSON),
      null,
      "who",
      [
        { value: ANA, count: 2 },
        { value: GONE, count: 1 },
        { value: null, count: 4 },
      ],
      names,
    ),
    [
      { value: "Ana", count: 2 },
      { value: null, count: 5 },
    ],
  );
});

test("a condition only the draft's type knows finds no row", async () => {
  const behind = await behindOf("type: number", PERSON);
  const over = [{ key: "who", op: "gt", value: 3 }];
  assert.equal(filterInPublic(over, behind), null);
  const other = [{ key: "no", op: "is", value: "1" }];
  assert.equal(filterInPublic(other, behind), other);
  assert.equal(filterInPublic(over, null), over);
});

test("a write into such a column is refused in words that name it and say how to go on", async () => {
  const behind = await behindOf(TEXT, PERSON);
  refuseRetyped(behind, ["no"]);
  refuseRetyped(undefined, ["who"]);
  assert.throws(
    () => refuseRetyped(behind, ["no", "who"]),
    (error) => {
      const { status, code, message } = tableRowsError(error);
      assert.deepEqual([status, code], [409, "conflict"]);
      assert.equal(
        message,
        "The column Who was changed in Public. Nothing was saved. Give it the same type here as in Public, then try again.",
      );
      return true;
    },
  );
});

test("a write stops when Public changes one of its columns while it waits for the rows", async () => {
  const own = tableOf(yaml(PERSON));
  const head = randomUUID();
  const now = randomUUID();
  const waiting = (shown, text, behind, home = behind?.documentId ?? null) => {
    const draft = randomUUID();
    const tx = {
      async query(sql) {
        if (sql.includes("head_revision_id AS id"))
          return { rows: [{ id: head, shown, home }] };
        if (sql.startsWith("SELECT source_bytes"))
          return { rows: [{ source_bytes: Buffer.from(text) }] };
        return pairs.query(sql);
      },
    };
    return typeCheck(
      tx,
      { d: { id: draft }, table: own, own, revisionId: head, behind },
      behind?.documentId ?? draft,
    );
  };
  const same = await behindOf(PERSON, PERSON);
  const stopped = (error) => error.typesChanged === true;
  await waiting(same.revisionId, yaml(TEXT), same)(["who"]);
  await waiting(now, yaml(PERSON), same)(["who"]);
  await waiting(now, yaml(TEXT), same)(["no"]);
  await assert.rejects(waiting(now, yaml(TEXT), same)(["who"]), stopped);
  // The rows went to Public meanwhile, or came back.
  const there = randomUUID();
  await assert.rejects(waiting(now, yaml(TEXT), null, there)(["who"]), stopped);
  const apart = await behindOf(PERSON, TEXT);
  await assert.rejects(waiting(null, "", apart, null)(["who"]), stopped);
  // Then no column has to be another one, or even be touched.
  await assert.rejects(
    waiting(now, yaml(PERSON), null, there)(["no"]),
    stopped,
  );
  await assert.rejects(waiting(null, "", same, null)([]), stopped);
});

/** The refusal of `run`, as a person reads it. */
async function words(run) {
  try {
    await run();
  } catch (error) {
    assert.notEqual(error.typesChanged, true, "never tried again");
    const { status, code, message } = tableRowsError(error);
    assert.deepEqual([status, code], [409, "conflict"]);
    return message;
  }
  return null;
}
const SINCE =
  "The column Who has changed since this version of the table was published. Nothing was saved. You can change it here again once the newest version is published.";

/** A table read as published with `shown`, while its newest version is `now`. */
async function published(shown, now, { ownRows = true } = {}) {
  const head = randomUUID();
  const asked = [];
  const read = {
    d: { id: randomUUID(), headRevisionId: head, publishedAs: null },
    table: tableOf(shown),
    columns: tableOf(shown).columns,
    revisionId: randomUUID(),
    publicationId: randomUUID(),
  };
  const tx = {
    async query(text, values) {
      asked.push(text);
      if (text.startsWith("SELECT s.id FROM table_stores s"))
        return { rows: ownRows ? [{ id: randomUUID() }] : [] };
      if (text.startsWith("SELECT r.id FROM revisions r"))
        return { rows: [{ id: head }, { id: read.revisionId }] };
      if (text.startsWith("SELECT r.id, r.source_bytes FROM revisions r"))
        return {
          rows: [{ id: read.revisionId, source_bytes: Buffer.from(shown) }],
        };
      return pairs.query(text, values);
    },
  };
  const opened = await withOwnHead(tx, read, async (id) => {
    assert.equal(id, head);
    return { table: tableOf(now) };
  });
  return { read, opened, asked, head };
}

test("a table read as published is read by the types of its newest version, if the rows are its own", async () => {
  const { read, opened, head } = await published(yaml(TEXT), yaml(PERSON));
  assert.deepEqual(
    opened.table.columns.map(({ type }) => type),
    ["text", "person"],
  );
  assert.equal(opened.own, read.table);
  assert.deepEqual(
    [opened.behind.documentId, opened.behind.revisionId],
    [read.d.id, head],
  );
  assert.equal(opened.behind.published, true);
  // Removed since: its cells are of the type it had last, text.
  const gone = await published(yaml(PERSON), without);
  assert.equal(gone.opened.behind.retyped.get("who"), undefined);
  assert.equal(gone.opened.behind.apart.get("who").removed, true);
  // A fixed copy has no rows of its own here, and its newest version is not read.
  const copy = await published(yaml(TEXT), yaml(PERSON), { ownRows: false });
  assert.equal(copy.opened, copy.read);
  // The publication is the newest version: nothing is asked.
  const same = { ...read, revisionId: head };
  const silent = { query: async () => assert.fail("nothing is asked") };
  assert.equal(
    await withOwnHead(silent, same, () => assert.fail("nothing is read")),
    same,
  );
});

test("a write through a publication is refused in words that are true for its reader", async () => {
  const { opened } = await published(yaml(TEXT), yaml(PERSON));
  const refused = (behind, keys = ["who"]) =>
    words(() => refuseRetyped(behind, keys));
  assert.equal(await refused(opened.behind), SINCE);
  assert.equal(await refused(opened.behind, ["no"]), null);
  // Any other change of a type too: the older definition would write it wrong.
  const other = await published(yaml(TEXT), yaml("type: number"));
  assert.equal(other.opened.behind.retyped.size, 0);
  assert.equal(await refused(other.opened.behind), SINCE);
  const gone = await published(yaml(TEXT), without);
  assert.equal(
    await refused(gone.opened.behind),
    "The column Who is no longer in the newest version of this table. Nothing was saved.",
  );
});

test("a column nobody can tell Public ever had is refused with a way that leads on", async () => {
  const own = { key: "who", label: "Who", type: "text" };
  const behind = {
    retyped: new Map([["who", { own, removed: true, unknown: true }]]),
  };
  assert.equal(
    await words(() => refuseRetyped(behind, ["who"])),
    "The table in Public has too many versions to tell whether it ever had the column Who. Nothing was saved. Publish this draft first, then enter the values.",
  );
});

test("a write through a publication is measured against the version it was prepared from", async () => {
  const check = ({ read, opened }, id, text, keys = ["who"]) =>
    typeCheck(
      {
        async query(sql) {
          if (sql.includes("head_revision_id AS id"))
            return { rows: [{ id, shown: null }] };
          assert.match(sql, /^SELECT source_bytes/);
          return { rows: [{ source_bytes: Buffer.from(text) }] };
        },
      },
      { ...opened, d: read.d },
      read.d.id,
    )(keys);
  const since = await published(yaml(TEXT), yaml(PERSON));
  // What was different before is `refuseRetyped`'s; here only what came later stops it.
  await check(since, since.head, yaml(PERSON));
  await check(since, randomUUID(), yaml(PERSON));
  await assert.rejects(
    check(since, randomUUID(), yaml(TEXT)),
    (error) => error.typesChanged === true,
  );
  // Its first row: there were no rows to ask the newest version for.
  const first = await published(yaml(TEXT), yaml(PERSON), { ownRows: false });
  assert.equal(
    await words(() => check(first, first.head, yaml(PERSON))),
    SINCE,
  );
  await check(first, first.head, yaml(PERSON), ["no"]);
});

test("a text that looks like an id is no person when its column becomes one meanwhile", async () => {
  const silent = { query: async () => assert.fail("nobody is looked up") };
  const sent = (texts) =>
    asSent(
      silent,
      {
        tenantId: randomUUID(),
        table: tableOf(yaml(PERSON)),
        people: new Set(),
        texts: new Set(texts),
      },
      [{ cells: { no: ANA, who: ANA } }, { cells: { who: "Ana" } }],
    );
  assert.deepEqual(await sent(["who", "no"]), [
    { cells: { no: ANA, who: { v: ANA, bad: true } } },
    { cells: { who: "Ana" } },
  ]);
  assert.deepEqual((await sent([]))[0].cells.who, ANA);
});

test("a copy of such a draft marks its people by Public and then follows its own columns", async () => {
  const [draft, shown, copy] = [randomUUID(), randomUUID(), randomUUID()];
  const store = randomUUID();
  const texts = { [draft]: TEXT, [shown]: PERSON, [copy]: TEXT };
  for (const [kind, marked, applied, in_trash] of [
    ["table", ["who"], 1, false],
    ["table", ["who"], 1, true],
    // The cells of a fixed copy are as the text it was taken by has them.
    ["copy", ["who"], 1, false],
  ]) {
    let copied;
    const calls = [];
    const tx = {
      async query(text, values) {
        if (text.includes("row_count > 0")) return { rows: [] };
        if (text.includes("UNION ALL"))
          return {
            rows: [
              {
                id: store,
                kind,
                document_id: shown,
                created_at: new Date(0),
                in_trash,
              },
            ],
          };
        if (text.startsWith("INSERT INTO table_stores"))
          return { rows: [{ id: randomUUID() }] };
        if (text.startsWith("SELECT r.id, r.source_bytes FROM documents"))
          return {
            rows: [
              {
                id: values[0],
                source_bytes: Buffer.from(yaml(texts[values[0]])),
              },
            ],
          };
        if (text.startsWith("WITH t AS")) {
          copied = values;
          return { rows: [{ empty_target: 1, applied: 1, rows: 1 }] };
        }
        if (text.startsWith("SELECT r.id AS taken_id")) {
          assert.deepEqual(values, [store]);
          return { rows: [{ taken_id: shown, taken_of: shown }] };
        }
        if (text.startsWith("SELECT source_bytes FROM revisions"))
          return {
            rows: [{ source_bytes: Buffer.from(yaml(texts[values[0]])) }],
          };
        throw new Error(`unexpected statement: ${text}`);
      },
    };
    await copyTableRows({
      tx,
      tenantId: randomUUID(),
      actor: { id: ANA, credential: "session" },
      fromDocumentId: draft,
      toDocumentId: copy,
      rows: "with",
      applyDefinition: async (_tx, change) => calls.push(change),
    });
    assert.deepEqual(copied.slice(5), [["no", "who"], marked]);
    assert.equal(calls.length, applied);
    if (applied) {
      const [{ documentId, writtenAs, yaml: after, approval }] = calls;
      assert.deepEqual(
        [documentId, writtenAs, after, approval],
        [copy, tableOf(yaml(PERSON)).columns, yaml(TEXT), true],
      );
    }
  }
});

test("a copy takes a column Public does not have as its cells are: as last there, or as the draft's own", async () => {
  const [draft, copy, store] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [texts, own, people] of [
    // Removed in Public as a Person column; the draft says text.
    [[without, yaml(PERSON)], yaml(TEXT), ["who"]],
    // Only ever the draft's.
    [[without], yaml(PERSON), ["who"]],
    [[without], yaml(TEXT), []],
    // Nobody can tell any more: nothing of it may be taken for a typed text.
    [Array(VERSIONS_MAX + 2).fill(without), yaml(TEXT), ["who"]],
  ]) {
    const there = publicOf(...texts);
    const { documentId, revisionId } = there.head;
    const heads = { [draft]: own, [copy]: own, [documentId]: texts[0] };
    let copied;
    let change;
    await copyTableRows({
      tx: {
        async query(text, values) {
          if (text.includes("row_count > 0")) return { rows: [] };
          if (text.includes("UNION ALL"))
            return {
              rows: [
                {
                  id: store,
                  kind: "table",
                  document_id: documentId,
                  created_at: new Date(0),
                },
              ],
            };
          if (text.startsWith("INSERT INTO table_stores"))
            return { rows: [{ id: randomUUID() }] };
          if (text.startsWith("SELECT r.id, r.source_bytes FROM documents"))
            return {
              rows: [
                {
                  id: values[0] === documentId ? revisionId : randomUUID(),
                  source_bytes: Buffer.from(heads[values[0]]),
                },
              ],
            };
          if (text.startsWith("WITH t AS")) {
            copied = values;
            return { rows: [{ empty_target: 1, applied: 1, rows: 1 }] };
          }
          return there.tx.query(text, values);
        },
      },
      tenantId: randomUUID(),
      actor: { id: ANA, credential: "session" },
      fromDocumentId: draft,
      toDocumentId: copy,
      rows: "with",
      applyDefinition: async (_tx, given) => {
        change = given;
      },
    });
    assert.deepEqual(copied.slice(5), [["no", "who"], people]);
    assert.equal(
      change.writtenAs.find(({ key }) => key === "who").type,
      people.length ? "person" : "text",
    );
  }
});

test("rows that move to Public follow the text that was approved, in the approver's name", async () => {
  const [draft, shown, actor] = [randomUUID(), randomUUID(), { id: ANA }];
  const order = [];
  const calls = [];
  const tx = {
    async query(text) {
      order.push(text);
      if (text.includes("FROM table_publication_answers"))
        return { rows: [{ answers: { rows: "move", sources: {} } }] };
      if (text.includes("FOR NO KEY UPDATE"))
        return { rows: [{ id: randomUUID() }] };
      if (text.includes("private_answer")) return { rows: [{ n: 0 }] };
      if (text.includes("source_bytes AS bytes"))
        return {
          rows: [
            { id: draft, bytes: Buffer.from(yaml(PERSON)) },
            { id: shown, bytes: Buffer.from(yaml(TEXT)) },
          ],
        };
      return { rows: [] };
    },
  };
  const publishing = createTablePublishing({
    c: {},
    tenantId: randomUUID(),
    limits: {},
    definitionOf: async () => ({ table: tableOf(yaml(PERSON)) }),
    applyDefinition: async (_tx, change) => {
      order.push("apply");
      calls.push(change);
    },
  });
  const attach = () =>
    publishing.attach(tx, {
      actor,
      proposalId: randomUUID(),
      draft: { id: draft, kind: "table", title: "Visits" },
      createdId: shown,
    });
  await attach();
  assert.deepEqual(calls, [
    {
      actor,
      documentId: shown,
      before: yaml(PERSON),
      yaml: yaml(TEXT),
      approval: true,
      writtenBy: draft,
    },
  ]);
  const at = (part) => order.findIndex((text) => text.includes(part));
  assert.ok(at("FOR NO KEY UPDATE") < at("SET document_id"));
  assert.ok(at("SET document_id") < at("apply"));
});

test("DG-593: every step that moves rows answers what converting them did", async () => {
  const [draft, shown, actor] = [randomUUID(), randomUUID(), { id: ANA }];
  const answer = { namesWritten: true };
  const answers = { rows: "move", sources: {} };
  const tx = {
    async query(text) {
      if (text.includes("SELECT answers FROM table_publication_answers"))
        return { rows: [{ answers }] };
      if (text.includes("FOR NO KEY UPDATE"))
        return { rows: [{ id: randomUUID() }] };
      if (text.includes("private_answer")) return { rows: [{ n: 0 }] };
      return { rows: [] };
    },
  };
  const publishing = createTablePublishing({
    c: {},
    tenantId: randomUUID(),
    limits: {},
    definitionOf: async () => null,
    keepsCopy: async () => false,
    applyDefinition: async () => answer,
  });
  const sent = {
    id: draft,
    kind: "table",
    title: "Visits",
    publishedAs: shown,
  };
  assert.equal(
    await publishing.attach(tx, {
      actor,
      proposalId: randomUUID(),
      draft: sent,
      createdId: shown,
    }),
    answer,
  );
  assert.equal(
    await publishing.handOver(tx, {
      actor,
      proposalId: randomUUID(),
      childId: randomUUID(),
      entry: answers,
      draft: sent,
      publicId: shown,
    }),
    answer,
  );
  assert.equal(
    await publishing.published(
      tx,
      actor,
      {},
      {
        proposalId: randomUUID(),
        submitted: sent,
        target: { id: shown, kind: "table" },
        revision: { id: randomUUID(), documentId: draft },
        previousPublicationId: randomUUID(),
      },
    ),
    answer,
  );
});

// DG-590. Red with the count, or with the draft's title, in `move` (table-publishing.mjs).
test("who approves is told of private answers by the title the request holds, and never how many", async () => {
  const [draft, shown, actor] = [randomUUID(), randomUUID(), { id: ANA }];
  const answers = { rows: "move", sources: {} };
  const tx = {
    async query(text) {
      if (text.includes("SELECT answers FROM table_publication_answers"))
        return { rows: [{ answers }] };
      if (text.includes("FOR NO KEY UPDATE"))
        return { rows: [{ id: randomUUID() }] };
      if (text.includes("private_answer")) return { rows: [{ n: 3 }] };
      assert.doesNotMatch(text, /SET document_id/);
      return { rows: [] };
    },
  };
  const publishing = createTablePublishing({
    c: {},
    tenantId: randomUUID(),
    limits: {},
    definitionOf: async () => null,
    keepsCopy: async () => false,
    applyDefinition: async () => assert.fail("nothing moves"),
    // Even one who reads the draft.
    readsAnswers: async () => true,
  });
  const sent = {
    id: draft,
    kind: "table",
    title: "Renamed since",
    publishedAs: shown,
  };
  const proposalId = randomUUID();
  const ways = (title) => [
    () =>
      publishing.attach(tx, {
        actor,
        proposalId,
        draft: sent,
        createdId: shown,
        title,
      }),
    () =>
      publishing.handOver(tx, {
        actor,
        proposalId,
        childId: randomUUID(),
        entry: { ...answers, title },
        draft: sent,
        publicId: shown,
      }),
    () =>
      publishing.published(
        tx,
        actor,
        {},
        {
          proposalId,
          submitted: sent,
          title,
          target: { id: shown, kind: "table" },
          revision: { id: randomUUID(), documentId: draft },
          previousPublicationId: randomUUID(),
        },
      ),
  ];
  for (const [title, named] of [
    ["As sent", "As sent"],
    [undefined, "This table"],
  ])
    for (const approve of ways(title))
      await assert.rejects(approve(), (error) => {
        assert.deepEqual(
          error.storyProblems.map(({ code, message }) => [code, message]),
          [
            [
              "holds-private-answers",
              `rows: ${named} holds private answers sent only to its owner. Delete them first, or publish a fixed copy, which leaves them out.`,
            ],
          ],
        );
        return true;
      });
});

// DG-590. Red without `if (!own.rows.length)` in `published`, or in `handOver`
// (table-publishing.mjs).
test("the approval of a next version touches no answer that is in Public already", async () => {
  const [draft, shown, actor] = [randomUUID(), randomUUID(), { id: ANA }];
  const answers = { rows: "move", sources: {} };
  const log = [];
  const tx = {
    async query(text) {
      log.push(text);
      if (text.includes("SELECT answers FROM table_publication_answers"))
        return { rows: [{ answers }] };
      // The rows are those of the document in Public.
      if (text.startsWith("SELECT 1 FROM table_stores")) return { rows: [{}] };
      if (text.includes("FOR NO KEY UPDATE"))
        return { rows: [{ id: randomUUID() }] };
      if (text.includes("private_answer")) return { rows: [{ n: 1 }] };
      return { rows: [] };
    },
  };
  const publishing = createTablePublishing({
    c: {},
    tenantId: randomUUID(),
    limits: {},
    definitionOf: async () => null,
    keepsCopy: async () => false,
    applyDefinition: async () => assert.fail("nothing moves"),
    readsAnswers: async () => true,
  });
  const sent = {
    id: draft,
    kind: "table",
    title: "Visits",
    publishedAs: shown,
  };
  await publishing.published(
    tx,
    actor,
    {},
    {
      proposalId: randomUUID(),
      submitted: sent,
      target: { id: shown, kind: "table" },
      revision: { id: randomUUID(), documentId: draft },
      previousPublicationId: randomUUID(),
    },
  );
  await publishing.handOver(tx, {
    actor,
    proposalId: randomUUID(),
    childId: randomUUID(),
    entry: answers,
    draft: sent,
    publicId: shown,
  });
  assert.ok(log.length > 0);
  for (const text of log)
    assert.doesNotMatch(text, /table_rows|SET document_id|history_from/);
});

test("a link that names the same table by another id reads a fixed copy as before", async () => {
  const [sent, shown] = [randomUUID(), randomUUID()];
  const to = (id) => yaml(`type: link, table: ws/${id}`);
  const apart = async (taken, text, names) =>
    (
      await readOtherwise(pairs, tableOf(taken).columns, tableOf(text), names)
    ).map(({ key }) => key);
  // A private copy links to itself; it is sent to change `shown`.
  const names = new Map([[sent, shown]]);
  assert.deepEqual(await apart(to(shown), to(sent), names), []);
  assert.deepEqual(await apart(to(shown), to(sent)), ["who"]);
  // A draft, and its place in Public.
  assert.deepEqual(await apart(to(FIRMS), to(FIRMS_IN_PUBLIC)), []);
  assert.deepEqual(await apart(to(FIRMS), to(shown), names), ["who"]);
  // A column the copy does not have has no cells in it.
  assert.deepEqual(await apart(without, yaml(PERSON)), []);
});

test("the links of a fixed copy are named as its publication names them", async () => {
  const [sent, there, store] = [randomUUID(), randomUUID(), randomUUID()];
  const to = (id) => tableOf(yaml(`type: link, table: ws/${id}`));
  const tx = {
    async query(_text, values) {
      assert.deepEqual(values, [store]);
      return {
        rows: [
          {
            taken_id: sent,
            taken_of: sent,
            revision_id: there,
            revision_document_id: there,
          },
        ],
      };
    },
  };
  const read = async (texts, more) =>
    (
      await columnsOfCopy(
        tx,
        store,
        async (id) => (texts[id] ? { table: texts[id] } : null),
        more,
      )
    ).find(({ key }) => key === "who");
  const links = { [sent]: to(sent), [there]: to(there) };
  assert.equal((await read(links)).table, `ws/${there}`);
  assert.equal((await read(links, { exact: true })).table, `ws/${sent}`);
  // What was sent is gone: the publication's own text.
  assert.equal((await read({ [there]: tableOf(yaml(PERSON)) })).type, "person");
});

test("a graph says which versions the rows it read follow, and a later one of any is noticed", async () => {
  const [own, draft, copied, place] = [1, 2, 3, 4].map(() => randomUUID());
  const [ownHead, draftHead, placeHead, later] = [1, 2, 3, 4].map(() =>
    randomUUID(),
  );
  const columns = tableOf(yaml(TEXT)).columns;
  const shownThere = {
    documentId: place,
    revisionId: placeHead,
    retyped: new Map(),
  };
  const graph = createTableGraph({
    tx: {},
    today: 0,
    limits: { tablesPerChain: 8 },
    icuReady: async () => true,
    open: opener(
      async (documentId) => ({
        d: {
          headRevisionId: {
            [own]: ownHead,
            [draft]: draftHead,
            [copied]: later,
          }[documentId],
          title: "One",
        },
        table: { title: "One", columns },
        behind: documentId === draft ? shownThere : null,
      }),
      async (documentId) => ({
        storeId: randomUUID(),
        ...(documentId === copied ? { copied: true } : {}),
      }),
    ),
  });
  const top = {
    title: "Top",
    columns: [own, draft, copied].flatMap((id, i) => [
      { key: `l${i}`, label: `L${i}`, type: "link", table: `ws/${id}` },
      {
        key: `s${i}`,
        label: `S${i}`,
        type: "lookup",
        via: `l${i}`,
        column: "no",
      },
    ]),
  };
  const node = graph.top({
    documentId: randomUUID(),
    table: top,
    storeId: randomUUID(),
  });
  for (const i of [0, 1, 2]) await graph.sourceOf(node, `s${i}`);
  const tables = graph.tablesRead();
  assert.deepEqual(tables, [
    { documentId: own, head: ownHead, shown: null },
    { documentId: draft, head: draftHead, shown: placeHead },
  ]);
  const unchanged = (head, shown) =>
    headsUnchanged(
      {
        async query(_text, [ids]) {
          assert.deepEqual(ids, [own, draft]);
          return {
            rows: [
              { id: own, head, shown: null },
              { id: draft, head: draftHead, shown },
            ],
          };
        },
      },
      tables,
    );
  assert.equal(await unchanged(ownHead, placeHead), true);
  assert.equal(await unchanged(later, placeHead), false);
  assert.equal(await unchanged(ownHead, later), false);
});
