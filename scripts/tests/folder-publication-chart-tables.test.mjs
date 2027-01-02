/**
 * DG-593: the preview of a folder publication leaves out a chart that has a table or reads one,
 * and the document, story or board that shows such a chart (blocker `holds-tables`,
 * docs/managed-platform-contract.md "Publishing with a document's own charts"). Real services over
 * a transaction double (brand-public-fixtures.mjs); the same on PostgreSQL is in
 * scripts/integration/managed-owned-tables-in-charts.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test <this file>
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { MAX_SNAPSHOT_ITEMS } from "../../server/managed/repositories/folder-publications.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import {
  loadChart,
  loadChartDefinition,
} from "../../src/spec/chart-source.mjs";
import {
  brandWorld,
  bytes,
  idOf,
  outcome,
  Unfaked,
} from "./brand-public-fixtures.mjs";

const SOURCE = idOf("alice-projects"),
  PUBLIC = idOf("public-team"),
  LIBRARY_TABLE = randomUUID();
/** A chart with its rows in its text. */
const INLINE = CHART_STARTERS["chart-only"];
/** The same chart, reading its rows from a table. */
const LINKED = INLINE.replace(
  /^data:\n( {2}columns:\n(?: {4}- .*\n)+) {2}rows:\n(?: {4}- .*\n)+/m,
  (_, columns) =>
    `data:\n  table:\n    ref: ws/${LIBRARY_TABLE}\n${columns.replace(/^/gm, "  ").trimEnd()}\n`,
);
/** Inline rows, and words that a search of the text would take for a table. */
const WORDS = INLINE.replace(
  "title: On-time delivery 2026",
  `title: "data: { table: { ref: ws/${LIBRARY_TABLE} } }"\n# table:\n#   ref: ws/${LIBRARY_TABLE}`,
);
const BOARD = await readFile(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

test("the chart texts of this file are what they say", () => {
  for (const text of [INLINE, WORDS]) {
    assert.deepEqual(loadChart(text).diagnostics, []);
    assert.equal(loadChart(text).chart.rowsFrom, undefined);
  }
  assert.deepEqual(loadChartDefinition(LINKED).diagnostics, []);
  assert.equal(
    loadChartDefinition(LINKED).chart.rowsFrom.ref,
    `ws/${LIBRARY_TABLE}`,
  );
});

/**
 * A folder of alice's Personal area holding `texts`, by title: `{ kind, text }`, and
 * - `of`: the title of the document this chart belongs to; `shownBy: false` leaves it out of that
 *   document's text;
 * - `table`: it has a live table of its own;
 * - `uses`: the titles it names; `outside`: it is not in the folder;
 * - `copy`: its Public copy, made from its present text, or `"older"` from an earlier one;
 * - `converted`: the chart conversion made it, the same as what is published.
 */
function world(texts, options = {}) {
  const docs = Object.entries(texts).map(([title, t]) => ({
    id: randomUUID(),
    headRevisionId: randomUUID(),
    title,
    kind: "doc",
    ownerId: "alice",
    visibility: "shared",
    deletedAt: null,
    lineage: null,
    copied: false,
    headValid: true,
    headErrors: 0,
    folderId: t.outside ? idOf("alice-personal") : SOURCE,
    ...t,
    publishedAs: t.copy ? randomUUID() : null,
  }));
  const byTitle = Object.fromEntries(docs.map((d) => [d.title, d])),
    byId = new Map(docs.map((d) => [d.id, d])),
    byRevision = new Map(docs.map((d) => [d.headRevisionId, d])),
    ownedBy = (d) => docs.filter((c) => c.of === d.title),
    shownBy = (d) => ownedBy(d).filter((c) => c.shownBy !== false),
    textOf = (d) =>
      d.text ??
      (d.kind === "chart"
        ? INLINE
        : d.kind === "whiteboard"
          ? BOARD.replace(
              "\nareas:\n",
              `\n${shownBy(d)
                .map(
                  (c, n) =>
                    `  - { id: p-chart-${n}, type: placement, asset: ${c.id}, resolution: live, box: { x: 0, y: 600, w: 300, h: 200 } }\n`,
                )
                .join("")}areas:\n`,
            )
          : `# ${d.title}\n`);
  const copyOf = (d) => ({
    sourceDocumentId: d.id,
    publicDocumentId: d.publishedAs,
    publishedSourceRevisionId:
      d.copy === "older" ? randomUUID() : d.headRevisionId,
    folderId: PUBLIC,
    parentDocumentId: d.of ? byTitle[d.of].publishedAs : null,
    visibility: "shared",
    kind: d.kind,
    title: d.title,
    publicationId: randomUUID(),
    deleted: false,
  });
  const copies = (ids) =>
    ids
      .map((id) => byId.get(id))
      .filter((d) => d.copy)
      .map(copyOf);
  const read = [],
    asked = [];
  const run = brandWorld({
    who: "alice",
    ...options,
    members: {
      folderPublications: {
        area: async () => ({
          parentId: idOf("alice-personal"),
          slot: null,
          personalOwnerId: "alice",
        }),
        openFor: async () => null,
        latestApproved: async () =>
          docs.some((d) => d.copy)
            ? {
                publicFolderId: PUBLIC,
                destinationFolderId: idOf("public-diagrams"),
              }
            : null,
        folderReaders: async () => ({ restricted: false, people: [] }),
        subtree: async () => ({
          folders: [{ id: SOURCE, parentId: null, name: "Set", depth: 0 }],
          documents: docs.filter((d) => !d.outside && !d.of),
        }),
        hiddenBoundary: async () => null,
        folderMap: async () => [],
        foldersPresent: async (ids) =>
          ids.map((id) => ({ id, parentId: idOf("public-diagrams") })),
        copiesOf: async (ids) => copies(ids),
        chartCopies: async (ids) => copies(ids),
        openProposals: async () => new Set(),
        ownedCharts: async (ids) =>
          new Map(
            ids
              .map((id) => [id, ownedBy(byId.get(id))])
              .filter(([, charts]) => charts.length),
          ),
        holdingTables: async (ids) => {
          // As the repository refuses a longer question.
          if (ids.length > 2 * MAX_SNAPSHOT_ITEMS)
            throw new StoreError("invalid-input");
          asked.push(ids);
          return new Set(ids.filter((id) => byId.get(id).table));
        },
        removedCopies: async () => [],
        pinStatus: async (pins) =>
          pins.map(() => ({ deleted: false, visibility: "personal" })),
        sourceBytes: async (ids) => {
          read.push(ids.map((id) => byRevision.get(id).title));
          return new Map(
            ids.map((id) => {
              const d = byRevision.get(id);
              return [id, { documentId: d.id, sourceBytes: bytes(textOf(d)) }];
            }),
          );
        },
      },
      chartConversions: {
        authored: async () => new Map(),
        list: async (parentId) =>
          ownedBy(byId.get(parentId))
            .filter((c) => c.converted)
            .map((c) => ({
              chartId: c.id,
              chartRevisionId: c.headRevisionId,
              changedFromPublication: false,
            })),
      },
      dependencies: {
        listMany: async (ids) =>
          new Map(
            ids.map((id) => {
              const d = byRevision.get(id),
                shown = d.kind === "whiteboard" ? [] : shownBy(d);
              return [
                id,
                [
                  ...(d.uses ?? []).map((title) => byTitle[title]),
                  ...shown,
                ].map((to) => ({
                  documentId: to.id,
                  revisionId: to.headRevisionId,
                  reference: `ws/${to.id}`,
                  authority: { type: "direct" },
                })),
              ];
            }),
          ),
      },
      catalogs: {
        manifests: async (ids) =>
          new Map(ids.map((id) => [id, { catalogSnapshots: [] }])),
      },
      documents: {
        get: async (id) => {
          if (byId.has(id)) return byId.get(id);
          // The Public copy of one of them.
          const { publicDocumentId, deleted, ...copy } = copyOf(
            docs.find((d) => d.publishedAs === id),
          );
          return {
            ...copy,
            id: publicDocumentId,
            deletedAt: deleted ? new Date() : null,
          };
        },
      },
      // This folder's own copies never received a proposal.
      proposals: { lastReceived: async () => null },
      revisions: {
        get: async (id) => ({
          id,
          documentId: byRevision.get(id).id,
          diagnostics: [],
          valid: true,
          sourceBytes: bytes(textOf(byRevision.get(id))),
        }),
      },
    },
  });
  const services = createFolderPublicationServices({
    ...run.config,
    // `create` rewrites the `ws/` references of each text it snapshots.
    loadEngine: async () => ({ rewriteWsRefs: (text) => ({ text }) }),
  });
  const input = docs.some((d) => d.copy) ? {} : { destinationFolderId: PUBLIC };
  return {
    byTitle,
    /** The titles of each read of stored texts, and the IDs of each question about own tables. */
    read,
    asked,
    preview: () =>
      services.preview({
        actor: run.actor,
        folderId: SOURCE,
        input,
        requestId: randomUUID(),
      }),
    create: (more = {}, args = {}) =>
      services.create({
        ...args,
        actor: run.actor,
        input: { sourceFolderId: SOURCE, ...input, ...more },
        requestId: randomUUID(),
      }),
  };
}
const blocked = (preview) =>
  preview.blockers.map((b) => [b.code, b.title ?? null]).sort();
/**
 * `reads` of each `holds-tables` blocker, by title: `true` where a chart that has or reads a table
 * keeps the file out, `null` where the field is not there at all.
 */
const reads = (preview) =>
  Object.fromEntries(
    preview.blockers
      .filter((b) => b.code === "holds-tables")
      .map((b) => [b.title, Object.hasOwn(b, "reads") ? b.reads : null]),
  );
const going = (preview) => preview.items.map((i) => i.title).sort();
const actions = (preview) =>
  Object.fromEntries(preview.items.map((i) => [i.title, i.action]));

test("a chart of the library that has a table or reads one stays out; one with its rows in its text goes", async () => {
  const w = world({
    "Has one": { kind: "chart", table: true },
    "Reads one": { kind: "chart", text: LINKED },
    "Own rows": { kind: "chart" },
    "Only words": { kind: "chart", text: WORDS },
  });
  const preview = await w.preview();
  assert.deepEqual(blocked(preview), [
    ["holds-tables", "Has one"],
    ["holds-tables", "Reads one"],
  ]);
  assert.deepEqual(reads(preview), { "Has one": true, "Reads one": true });
  assert.deepEqual(going(preview), ["Only words", "Own rows"]);
  // Neither the table nor its ID is in the answer.
  assert.ok(!JSON.stringify(preview).includes(LIBRARY_TABLE));
  // `create` meets the same plan and refuses before it writes anything.
  assert.equal((await outcome(w.create)).error?.code, "conflict");
});

for (const kind of ["doc", "story", "whiteboard"])
  test(`a ${kind} that shows a chart with a table, or one that reads a table, stays out and is the one named`, async () => {
    const w = world({
      "Shows a table's chart": { kind },
      "Chart one": { kind: "chart", of: "Shows a table's chart", table: true },
      "Shows a reading chart": { kind },
      "Chart two": { kind: "chart", of: "Shows a reading chart", text: LINKED },
      "Shows own rows": { kind },
      "Chart three": { kind: "chart", of: "Shows own rows", text: WORDS },
    });
    const preview = await w.preview();
    assert.deepEqual(blocked(preview), [
      ["holds-tables", "Shows a reading chart"],
      ["holds-tables", "Shows a table's chart"],
    ]);
    assert.deepEqual(
      preview.blockers.map((b) => b.documentId).sort(),
      [
        w.byTitle["Shows a reading chart"].id,
        w.byTitle["Shows a table's chart"].id,
      ].sort(),
    );
    assert.deepEqual(reads(preview), {
      "Shows a reading chart": true,
      "Shows a table's chart": true,
    });
    assert.deepEqual(going(preview), ["Chart three", "Shows own rows"]);
    assert.ok(!/Chart one|Chart two/.test(JSON.stringify(preview)));
  });

for (const kind of ["doc", "story", "whiteboard"])
  test(`a chart the ${kind} does not show keeps nothing back`, async () => {
    const preview = await world({
      Parent: { kind },
      Shown: { kind: "chart", of: "Parent" },
      "Spare with a table": {
        kind: "chart",
        of: "Parent",
        table: true,
        shownBy: false,
      },
      "Spare that reads one": {
        kind: "chart",
        of: "Parent",
        text: LINKED,
        shownBy: false,
      },
    }).preview();
    assert.deepEqual(blocked(preview), []);
    assert.deepEqual(going(preview), ["Parent", "Shown"]);
  });

test("what is already in Public and did not change stays as it is; a chart that did takes its document out", async () => {
  const same = await world({
    Library: { kind: "chart", text: LINKED, copy: "same" },
    Note: { copy: "same" },
    "Note's chart": { kind: "chart", of: "Note", table: true, copy: "same" },
    New: {},
  }).preview();
  assert.deepEqual(blocked(same), []);
  assert.deepEqual(actions(same), {
    Library: "unchanged",
    Note: "unchanged",
    "Note's chart": "unchanged",
    New: "create",
  });
  const changed = await world({
    Note: { copy: "same" },
    "Note's chart": { kind: "chart", of: "Note", text: LINKED, copy: "older" },
    New: {},
  }).preview();
  assert.deepEqual(blocked(changed), [["holds-tables", "Note"]]);
  assert.deepEqual(reads(changed), { Note: true });
  assert.equal(changed.blockers[0].kept, true);
  assert.deepEqual(actions(changed), { New: "create" });
});

for (const kind of ["doc", "story", "whiteboard"])
  test(`a published ${kind} that gained a table of its own stays out once only its chart changed`, async () => {
    const own = (table, copy) => ({
      Note: { kind, copy: "same", table },
      "Note's chart": { kind: "chart", of: "Note", copy },
      New: {},
    });
    const gained = await world(own(true, "older")).preview();
    assert.deepEqual(blocked(gained), [["holds-tables", "Note"]]);
    // Its chart has its rows in its text: the document can go by itself.
    assert.deepEqual(reads(gained), { Note: null });
    assert.equal(gained.blockers[0].kept, true);
    assert.deepEqual(actions(gained), { New: "create" });
    assert.deepEqual(gained.removed, []);

    // With the table and nothing changed, it stays as it is in Public.
    const same = await world(own(true, "same")).preview();
    assert.deepEqual(blocked(same), []);
    assert.deepEqual(actions(same), {
      Note: "unchanged",
      "Note's chart": "unchanged",
      New: "create",
    });

    // Without the table, the changed chart takes it to Public again.
    const changed = await world(own(false, "older")).preview();
    assert.deepEqual(blocked(changed), []);
    assert.deepEqual(actions(changed), {
      Note: "update",
      "Note's chart": "update",
      New: "create",
    });
  });

test("a table, or a document that holds one, is refused without `reads`: it can go by itself", async () => {
  const preview = await world({
    Vendors: { kind: "table", table: true },
    Holds: { table: true },
    "Holds and shows a plain chart": { table: true },
    "Plain chart": { kind: "chart", of: "Holds and shows a plain chart" },
    New: {},
  }).preview();
  assert.deepEqual(reads(preview), {
    Vendors: null,
    Holds: null,
    "Holds and shows a plain chart": null,
  });
  assert.equal(preview.blockers.length, 3);
  assert.deepEqual(going(preview), ["New"]);
});

for (const kind of ["doc", "story", "whiteboard"])
  test(`a ${kind} that holds a table and shows a chart with one, or one that reads one, says so`, async () => {
    for (const chart of [{ table: true }, { text: LINKED }]) {
      const own = (copy) => ({
        Note: { kind, table: true, ...(copy ? { copy: "same" } : {}) },
        "Note's chart": { kind: "chart", of: "Note", copy, ...chart },
        New: {},
      });
      // Never published; and published before, with only its chart changed.
      for (const copy of [undefined, "older"]) {
        const w = world(own(copy)),
          preview = await w.preview();
        assert.deepEqual(blocked(preview), [["holds-tables", "Note"]], copy);
        assert.deepEqual(reads(preview), { Note: true }, copy);
        assert.ok(!JSON.stringify(preview).includes(LIBRARY_TABLE));
      }
    }
  });

test("a chart a document that holds a table does not show says nothing of it", async () => {
  const preview = await world({
    Note: { table: true },
    Spare: { kind: "chart", of: "Note", table: true, shownBy: false },
    New: {},
  }).preview();
  assert.deepEqual(reads(preview), { Note: null });
});

test("a chart only the conversion changed is no change, so its document is not asked about", async () => {
  const preview = await world({
    Note: { copy: "same" },
    Converted: { kind: "chart", of: "Note", table: true, converted: true },
    New: {},
  }).preview();
  assert.deepEqual(blocked(preview), []);
  assert.deepEqual(actions(preview), { Note: "unchanged", New: "create" });
});

test("a part from outside the folder that shows such a chart does not go along", async () => {
  const w = world({
    "Uses part": { uses: ["Part"] },
    Part: { outside: true },
    "Part's chart": { kind: "chart", of: "Part", text: LINKED },
    "Uses fine part": { uses: ["Fine part"] },
    "Fine part": { outside: true },
    "Fine chart": { kind: "chart", of: "Fine part" },
  });
  const preview = await w.preview();
  assert.deepEqual(going(preview), [
    "Fine chart",
    "Fine part",
    "Uses fine part",
  ]);
  // What needs the part is left out for it, as for any part that cannot go.
  assert.deepEqual(blocked(preview), [["unpublished-reference", "Uses part"]]);
});

/** A part from outside the folder that this folder published before, and what uses it. */
const published = (table, part, chart) => ({
  Uses: { uses: ["Part"], copy: "older" },
  Part: { outside: true, copy: part, table },
  "Part's chart": { kind: "chart", of: "Part", copy: chart },
});
const partQuestions = (w) =>
  w.asked.filter((ids) => ids.includes(w.byTitle.Part.id)).length;

test("a part this folder published before that gained a table stays out once only its chart changed", async () => {
  const gained = world(published(true, "same", "older")),
    refused = await gained.preview();
  assert.deepEqual(blocked(refused), [["holds-tables", "Part"]]);
  assert.deepEqual(reads(refused), { Part: null });
  assert.equal(refused.blockers[0].documentId, gained.byTitle.Part.id);
  // What uses it goes, and names the part's present Public copy.
  assert.deepEqual(actions(refused), { Uses: "update" });
  assert.equal(partQuestions(gained), 1);
});

test("such a part whose changed chart has a table or reads one says so, with a table of its own or without", async () => {
  for (const table of [true, false])
    for (const [part, chart] of [
      ["same", { text: LINKED }],
      ["same", { table: true }],
      ["older", { text: LINKED }],
    ]) {
      const texts = published(table, part, "older");
      Object.assign(texts["Part's chart"], chart);
      const preview = await world(texts).preview(),
        at = JSON.stringify([table, part, chart]);
      assert.deepEqual(blocked(preview), [["holds-tables", "Part"]], at);
      assert.deepEqual(reads(preview), { Part: true }, at);
    }
});

test("such a part goes along without a table, and is asked about only once something of it changed", async () => {
  for (const [table, part, chart, action, asked] of [
    [false, "same", "older", "update", 1],
    [false, "older", "older", "update", 1],
    [true, "same", "same", "unchanged", 0],
  ]) {
    const w = world(published(table, part, chart)),
      preview = await w.preview(),
      at = JSON.stringify([table, part, chart]);
    assert.deepEqual(blocked(preview), [], at);
    assert.deepEqual(
      actions(preview),
      { Uses: "update", Part: action, "Part's chart": action },
      at,
    );
    assert.equal(partQuestions(w), asked, at);
  }
});

test("what uses a chart that stays out stays out too", async () => {
  const preview = await world({
    Uses: { uses: ["Reads one"] },
    "Reads one": { kind: "chart", text: LINKED },
    Free: {},
  }).preview();
  assert.deepEqual(blocked(preview), [
    ["holds-tables", "Reads one"],
    ["uses-left-out", "Uses"],
  ]);
  assert.deepEqual(going(preview), ["Free"]);
});

test("a document of someone else in the folder is refused as theirs, and nothing is said of its tables", async () => {
  const w = world({
    Theirs: { ownerId: "bob" },
    "Their chart": { kind: "chart", of: "Theirs", text: LINKED },
    "Their library chart": { kind: "chart", ownerId: "bob", text: LINKED },
    Mine: {},
  });
  const preview = await w.preview();
  assert.deepEqual(blocked(preview), [
    ["not-owner", "Their library chart"],
    ["not-owner", "Theirs"],
  ]);
  assert.deepEqual(w.read.flat(), ["Mine"]);
});

test("a chart whose text is past a YAML bound or cannot be read stops no preview", async () => {
  const deep = `chart: 1\ndata: { table: ${"[".repeat(200)}${"]".repeat(200)} }\n`;
  const preview = await world({
    Deep: { kind: "chart", text: deep },
    Broken: { kind: "chart", text: "chart: [\n" },
    Words: { kind: "chart", text: "only words\n" },
  }).preview();
  assert.deepEqual(blocked(preview), []);
});

test("the charts of a whole folder cost one more question and one more read for each 50 of them", async () => {
  const texts = {};
  for (let i = 0; i < 60; i += 1) {
    texts[`Note ${i}`] = {};
    texts[`Chart ${i}`] = {
      kind: "chart",
      of: `Note ${i}`,
      // One that has a table is known without its text.
      ...(i < 5 ? { table: true } : {}),
    };
  }
  const w = world(texts);
  assert.equal((await w.preview()).blockers.length, 5);
  assert.equal(w.asked.length, 2);
  const charts = w.read.filter((titles) => titles[0].startsWith("Chart"));
  assert.deepEqual(
    charts.map((titles) => titles.length),
    [50, 5],
  );
});

test("documents that hold tables and show more than 2,000 charts are all named, the charts asked about in parts", async () => {
  const texts = { New: {} };
  for (let i = 1; i <= 201; i += 1) {
    const title = `Note ${String(i).padStart(3, "0")}`;
    texts[title] = { table: true };
    for (let n = 1; n <= 10; n += 1)
      texts[`${title}, chart ${n}`] = {
        kind: "chart",
        of: title,
        // The first and the last chart of all: one in each part.
        table: (i === 1 && n === 1) || (i === 201 && n === 10),
      };
  }
  const w = world(texts),
    preview = await w.preview();
  assert.equal(preview.blockers.length, 201);
  assert.ok(preview.blockers.every((b) => b.code === "holds-tables"));
  assert.deepEqual(
    Object.entries(reads(preview)).filter(([, said]) => said !== null),
    [
      ["Note 001", true],
      ["Note 201", true],
    ],
  );
  assert.deepEqual(going(preview), ["New"]);
  // The documents, then the charts.
  assert.deepEqual(
    w.asked.map((ids) => ids.length),
    [202, 2000, 10],
  );
});

test("with too many documents no chart is asked about, and a document that holds a table is still named", async () => {
  const texts = {
    Holds: { table: true },
    "Chart with a table": { kind: "chart", of: "Holds", table: true },
  };
  for (let i = 0; i < 501; i += 1) {
    // One refers to itself and stays out with its chart: a preview answers at most 1,000 files.
    texts[`Note ${i}`] = i ? {} : { uses: ["Note 0"] };
    texts[`Chart ${i}`] = { kind: "chart", of: `Note ${i}` };
  }
  const w = world(texts),
    preview = await w.preview();
  assert.deepEqual(blocked(preview), [
    ["holds-tables", "Holds"],
    ["reference-cycle", "Note 0"],
    ["too-many-documents", null],
  ]);
  assert.deepEqual(reads(preview), { Holds: null });
  assert.deepEqual(
    w.asked.map((ids) => ids.length),
    [502],
  );
  assert.deepEqual(w.read, []);
});

/*
 * A preview past a limit of its answer names the limit; it is not refused as a whole
 * (`capacity-exceeded`). `preview` checks its answer against the contract's schema.
 */

/** `count` files of someone else: each stays out with one blocker. */
const theirs = (count) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `Theirs ${String(i).padStart(3, "0")}`,
      { ownerId: "bob" },
    ]),
  );
const codes = (preview) => {
  const found = {};
  for (const b of preview.blockers) found[b.code] = (found[b.code] ?? 0) + 1;
  return found;
};

test("more than 1,000 files, the documents' own charts counted, answers the blocker and no file", async () => {
  const texts = { Theirs: { ownerId: "bob" } };
  for (let i = 0; i < 501; i += 1) {
    texts[`Note ${i}`] = {};
    texts[`Chart ${i}`] = { kind: "chart", of: `Note ${i}` };
  }
  const w = world(texts),
    preview = await w.preview();
  assert.deepEqual(codes(preview), {
    "not-owner": 1,
    "too-many-documents": 1,
  });
  assert.deepEqual(preview.items, []);
  assert.equal(preview.folders.length, 1);
  for (const more of [{}, { leaveOut: true }])
    assert.equal(
      (await outcome(() => w.create(more))).error?.code,
      "conflict",
      JSON.stringify(more),
    );
});

/** 1,000 files of the folder; the first of them uses `Part`, from outside it. */
const fullWithPart = (part) => {
  const texts = {
    Part: { outside: true, ...part },
    "Note 0": { uses: ["Part"] },
  };
  for (let i = 1; i < 1000; i += 1) texts[`Note ${i}`] = {};
  return texts;
};

test("a new part from outside that has no room keeps the file that uses it out, and meets no limit", async () => {
  const preview = await world(fullWithPart()).preview();
  assert.deepEqual(codes(preview), { "unpublished-reference": 1 });
  assert.equal(preview.blockers[0].title, "Note 0");
  assert.equal(going(preview).length, 999);
});

test("a published part from outside that would be the 1,001st file answers the blocker and no file", async () => {
  const preview = await world(fullWithPart({ copy: "older" })).preview();
  assert.deepEqual(codes(preview), { "too-many-documents": 1 });
  assert.deepEqual(preview.items, []);
});

test("exactly 400 blockers are all listed, and the rest can go without those files", async () => {
  const w = world({ ...theirs(400), Mine: {} }),
    preview = await w.preview();
  assert.deepEqual(codes(preview), { "not-owner": 400 });
  assert.deepEqual(going(preview), ["Mine"]);
  // `leaveOut` passes the refusal: it comes as far as the double's missing insert.
  const { error } = await outcome(() => w.create({ leaveOut: true }));
  // `outcome` hands back the double's own error for a member it does not fake.
  assert.ok(error instanceof Unfaked, String(error));
  assert.match(error.message, /folderPublications\.insert/);
});

test("past 400 blockers the answer lists the first ones, says so, and nothing goes", async () => {
  const w = world({ ...theirs(401), Mine: {} }),
    preview = await w.preview();
  assert.equal(preview.blockers.length, 400);
  assert.deepEqual(codes(preview), {
    "not-owner": 399,
    "too-many-blockers": 1,
  });
  assert.deepEqual(preview.blockers.at(-1), { code: "too-many-blockers" });
  assert.deepEqual(
    preview.blockers.slice(0, -1).map((b) => b.title),
    Object.keys(theirs(399)),
  );
  assert.deepEqual(going(preview), ["Mine"]);
});

test("a blocker of the whole folder is kept past 400, however late it was found", async () => {
  // Nothing goes, so `nothing-to-publish` is found after every file's blocker.
  const preview = await world(theirs(401)).preview();
  assert.equal(preview.blockers.length, 400);
  assert.deepEqual(codes(preview), {
    "not-owner": 398,
    "nothing-to-publish": 1,
    "too-many-blockers": 1,
  });
});

test("publishing with `leaveOut: true` is refused once the answer holds `too-many-blockers`", async () => {
  const w = world({ ...theirs(401), Mine: {} });
  assert.equal(codes(await w.preview())["too-many-blockers"], 1);
  assert.equal(
    (await outcome(() => w.create({ leaveOut: true }))).error?.code,
    "conflict",
  );
});

test("`too-many-blockers` and its refusal name no file, and an unlisted file is named nowhere", async () => {
  // Private files of someone else: the caller may not open them.
  const texts = { Mine: {} };
  for (const title of Object.keys(theirs(401)))
    texts[title] = { ownerId: "bob", visibility: "private" };
  const w = world(texts),
    preview = await w.preview();
  // The new blocker is its code alone: no title, no ID, no folder.
  assert.deepEqual(preview.blockers.at(-1), { code: "too-many-blockers" });
  const { error } = await outcome(() => w.create({ leaveOut: true }));
  assert.equal(error?.code, "conflict");
  const said = `${JSON.stringify(preview)} ${error.message} ${JSON.stringify(error)}`;
  for (const title of ["Theirs 399", "Theirs 400"])
    assert.ok(!said.includes(title), title);
});

/** Three new story designs and one note, beside `count` files of someone else. */
const withDesigns = (count, mine = { Mine: {} }) => ({
  ...theirs(count),
  ...Object.fromEntries(
    [1, 2, 3].map((n) => [`Design ${n}`, { kind: "story-template" }]),
  ),
  ...mine,
});
/** As the /mcp tools publish a folder (DG-546), where publishing is at once. */
const byAssistant = async (texts) => {
  const w = world(texts, {
    // Alice co-owns the destination: the owner list and the grant go together.
    edit: (facts) => {
      facts.folders[PUBLIC].ownerIds.push(
        ...facts.folders[idOf("alice-personal")].ownerIds,
      );
      facts.grants[PUBLIC].push({
        ...facts.grants[idOf("alice-personal")][0],
      });
    },
  });
  const preview = await w.preview();
  assert.equal(preview.mode, "direct");
  const { error } = await outcome(() =>
    w.create({ leaveOut: true }, { designsByPerson: true }),
  );
  return { preview, error };
};

test("a held story design does not count towards the 400: `create` meets the limit where the preview does", async () => {
  const { preview, error } = await byAssistant(withDesigns(398));
  assert.deepEqual(codes(preview), { "not-owner": 398 });
  // The rest goes without the designs: create comes to the double's missing insert.
  assert.ok(error instanceof Unfaked, String(error));
  assert.match(error.message, /folderPublications\.insert/);
});

test("past 400 without the designs, `create` still refuses an assistant", async () => {
  const { preview, error } = await byAssistant(withDesigns(401));
  assert.equal(codes(preview)["too-many-blockers"], 1);
  assert.equal(error?.name, "StoreError", String(error));
  assert.equal(error.code, "conflict");
});

test("when only held designs would go, `create` still says a person publishes them, at exactly 400", async () => {
  const { preview, error } = await byAssistant(withDesigns(400, {}));
  assert.deepEqual(codes(preview), { "not-owner": 400 });
  assert.equal(error?.name, "DesignNeedsPersonError", String(error));
});
