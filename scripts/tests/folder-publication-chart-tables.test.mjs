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
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import {
  loadChart,
  loadChartDefinition,
} from "../../src/spec/chart-source.mjs";
import { brandWorld, bytes, idOf, outcome } from "./brand-public-fixtures.mjs";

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
    loadEngine: async () => ({}),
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
    create: () =>
      services.create({
        actor: run.actor,
        input: { sourceFolderId: SOURCE, ...input },
        requestId: randomUUID(),
      }),
  };
}
const blocked = (preview) =>
  preview.blockers.map((b) => [b.code, b.title ?? null]).sort();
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
  assert.equal(refused.blockers[0].documentId, gained.byTitle.Part.id);
  // What uses it goes, and names the part's present Public copy.
  assert.deepEqual(actions(refused), { Uses: "update" });
  assert.equal(partQuestions(gained), 1);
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
