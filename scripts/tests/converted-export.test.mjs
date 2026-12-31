/**
 * DG-557: the Markdown export of converted texts, through the page's own wiring
 * (`liveExportDeps`) with the real `planFlatten` and `buildMarkdownExport`. A chart listed with
 * the document, or with a document it includes, is written from that one text's list: never from
 * another list, with no read of the chart, and against no embed budget. The server sends no
 * entry for a listed chart (`HOW_LISTED[0]`); one that is sent is overridden.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (file) => server.ssrLoadModule(`${root}${file}`);

const { liveExportDeps, publishExportView, exportContent } = await load(
  "src/managed/document-export/export-actions.ts",
);
const { convertedChartMap } = await load("src/managed/converted-charts.tsx");

const DOC = uuid(700);
const PART = uuid(701);
const PART_REV = uuid(702);
const INNER = uuid(703);
const INNER_REV = uuid(704);
const INNER_PUB = uuid(705);
const CHART = uuid(706);
const REF = `ws/${CHART}`;
const CHART_LINE = `::chart-asset{ref=${REF}}`;
const include = (id) => `::include{ref=ws/${id}}`;

const chartText = (title) =>
  JSON.stringify({
    chart: 1,
    title,
    form: "line",
    data: {
      columns: [
        { key: "month", label: "Month", type: "date" },
        { key: "share", label: "Share", type: "number" },
      ],
      rows: [["2026-01", 91]],
    },
    encoding: { x: "month", y: ["share"] },
  });
const listOf = (title) => [{ reference: REF, yaml: chartText(title) }];

/** What the server lists for a converted chart: no record that needs a real asset. */
const noAsset = {
  directive: 0,
  name: "chart-asset",
  reference: REF,
  status: "restricted",
  target: null,
};
/** The entries a listed chart may have in the references: none, or one nothing can read. */
const HOW_LISTED = [[], [noAsset]];
const included = (
  directive,
  documentId,
  revisionId,
  embeds,
  publicationId = null,
) => ({
  directive,
  name: "include",
  reference: `ws/${documentId}`,
  status: publicationId ? "published" : "draft",
  target: {
    documentId,
    kind: "doc",
    title: "Part",
    revisionId,
    publicationId,
  },
  embeds,
});
const referencesOf = (embeds) => ({
  view: "live",
  documentId: DOC,
  revisionId: uuid(707),
  publicationId: null,
  changedSinceApproval: 0,
  embeds,
});

/** The export of `text` as the page at `managed/report` shows it, and every read it made. */
async function exported({
  text,
  embeds,
  charts,
  parts = {},
  audience = "internal",
}) {
  const reads = [];
  const view = { revisionId: uuid(707), partsView: "live" };
  const references = referencesOf(embeds);
  const withdraw = publishExportView({
    path: "managed/report",
    view,
    references,
    text,
    ...(charts ? { convertedCharts: convertedChartMap(charts) } : {}),
  });
  try {
    const deps = liveExportDeps({
      client: {
        getRevision: async (documentId, revisionId) => {
          reads.push(`revision ${documentId} ${revisionId}`);
          return parts[documentId];
        },
        getPublicationSnapshot: async (publicationId) => {
          reads.push(`publication ${publicationId}`);
          const [documentId, root] = Object.entries(parts).find(
            ([, part]) => part.publicationId === publicationId,
          );
          return { publication: { documentId }, snapshot: { root } };
        },
      },
      saveBlob: () => {},
      catalogEntries: () => [],
      confirmRestricted: async () => true,
      path: "managed/report",
      documentId: DOC,
      name: "Report",
      view,
    });
    // As `runDocumentExport` chooses the content: a research bundle in reading order.
    const content = exportContent({ text, references }, audience);
    const built = await deps.buildMarkdown({ ...content, audience });
    return { markdown: built.markdown, reads };
  } finally {
    withdraw();
  }
}
const at = (markdown, words) => {
  const found = markdown.indexOf(words);
  assert.ok(found >= 0, `${words} is missing:\n${markdown}`);
  return found;
};

test("an ordinary document writes the converted chart of a document it includes", async () => {
  for (const embeds of HOW_LISTED)
    for (const audience of ["internal", "customer"]) {
      const { markdown, reads } = await exported({
        text: `# Report\n\n${include(PART)}\n`,
        embeds: [included(0, PART, PART_REV, embeds)],
        audience,
        parts: {
          [PART]: {
            yaml: `# Part\n\n${CHART_LINE}\n`,
            convertedCharts: listOf("Included headline"),
          },
        },
      });
      at(markdown, "Included headline");
      at(markdown, "| Month | Share |");
      // One read of the included text, none of the chart.
      assert.deepEqual(reads, [`revision ${PART} ${PART_REV}`]);
    }
});

test("one reference holds each text's own chart, never another's", async () => {
  for (const own of HOW_LISTED) {
    const { markdown, reads } = await exported({
      text: `# Report\n\n${CHART_LINE}\n\n${include(PART)}\n\n${include(INNER)}\n`,
      embeds: [
        ...own,
        included(1, PART, PART_REV, own),
        included(2, INNER, INNER_REV, [noAsset]),
      ],
      charts: listOf("Host headline"),
      parts: {
        [PART]: {
          yaml: `# Part\n\n${CHART_LINE}\n`,
          convertedCharts: listOf("Part headline"),
        },
        // No list of its own: the host's and the other part's are not its.
        [INNER]: { yaml: `# Plain\n\n${CHART_LINE}\n` },
      },
    });
    assert.ok(
      at(markdown, "Host headline") < at(markdown, "Part headline"),
      markdown,
    );
    assert.equal(markdown.split("Host headline").length, 2, markdown);
    assert.equal(markdown.split("Part headline").length, 2, markdown);
    assert.ok(
      at(markdown, "Part headline") < at(markdown, "[Part not available.]"),
      markdown,
    );
    assert.deepEqual(reads, [
      `revision ${PART} ${PART_REV}`,
      `revision ${INNER} ${INNER_REV}`,
    ]);
  }
});

test("an include inside an include keeps its own list", async () => {
  for (const own of HOW_LISTED) {
    const { markdown, reads } = await exported({
      text: `# Report\n\n${include(PART)}\n`,
      embeds: [
        included(0, PART, PART_REV, [
          ...own,
          included(1, INNER, INNER_REV, own, INNER_PUB),
        ]),
      ],
      parts: {
        [PART]: {
          yaml: `# Part\n\n${CHART_LINE}\n\n${include(INNER)}\n`,
          convertedCharts: listOf("Outer headline"),
        },
        [INNER]: {
          publicationId: INNER_PUB,
          yaml: `# Inner\n\n${CHART_LINE}\n`,
          convertedCharts: listOf("Inner headline"),
        },
      },
    });
    assert.ok(
      at(markdown, "Outer headline") < at(markdown, "Inner headline"),
      markdown,
    );
    assert.deepEqual(reads, [
      `revision ${PART} ${PART_REV}`,
      `publication ${INNER_PUB}`,
    ]);
  }
});

test("without any list the export reads what it read before", async () => {
  const { markdown, reads } = await exported({
    text: `# Report\n\n${include(PART)}\n`,
    embeds: [included(0, PART, PART_REV, [])],
    parts: { [PART]: { yaml: "# Part\n\nPlain words.\n" } },
  });
  at(markdown, "Plain words.");
  assert.deepEqual(reads, [`revision ${PART} ${PART_REV}`]);
});

test("a research bundle in reading order keeps the chart of its part", async () => {
  const text = `---\nkind: research\ntitle: Study\n---\n# Topic\n\nIntro.\n\n::part{path="notes/b"}\n---\ntitle: B\n---\nText of b.\n\n::part{path="outputs/report"}\n---\ntitle: Report\n---\n${CHART_LINE}\n`;
  for (const [audience, embeds] of ["internal", "customer"].flatMap(
    (audience) => HOW_LISTED.map((embeds) => [audience, embeds]),
  )) {
    const { markdown, reads } = await exported({
      text,
      // The bundle's export text is built anew; the list is found by the reference.
      embeds,
      charts: listOf("Bundle headline"),
      audience,
    });
    assert.ok(
      at(markdown, "# Report") < at(markdown, "Bundle headline"),
      markdown,
    );
    assert.deepEqual(reads, []);
  }
});

test("a listed text that is no chart is named by its placement", async () => {
  for (const embeds of HOW_LISTED) {
    const { markdown } = await exported({
      text: `# Report\n\n::chart-asset{ref=${REF} title="Placed title"}\n`,
      embeds,
      charts: [{ reference: REF, yaml: "[1]" }],
    });
    at(markdown, "## Placed title");
    at(markdown, "could not be read as a chart");
  }
});

test("listed charts count against no embed budget, over the document and its includes", async () => {
  // A converted text holds at most 60 parts, so the charts are spread over two texts.
  const ids = (from) =>
    Array.from({ length: 40 }, (_, index) => uuid(from + index));
  const charts = (chartIds, name) => ({
    lines: chartIds.map((id) => `::chart-asset{ref=ws/${id}}`).join("\n\n"),
    list: chartIds.map((id, index) => ({
      reference: `ws/${id}`,
      yaml: chartText(`${name} chart ${index}.`),
    })),
  });
  const own = charts(ids(800), "Host");
  const theirs = charts(ids(900), "Part");
  const { markdown, reads } = await exported({
    // A catalog card has no entry in the table: the export counts the embeds before it.
    text: `# Report\n\n${own.lines}\n\n${include(PART)}\n\n${CHART_LINE}\n\n::catalog{ref=catalog/aws/s3}\n`,
    // As the server answers: an entry for the include and for the saved chart alone.
    embeds: [
      included(40, PART, PART_REV, []),
      {
        directive: 41,
        name: "chart-asset",
        reference: REF,
        status: "draft",
        target: {
          documentId: CHART,
          kind: "chart",
          title: "Saved",
          revisionId: uuid(708),
          publicationId: null,
        },
      },
    ],
    charts: own.list,
    parts: {
      [PART]: {
        yaml: `# Part\n\n${theirs.lines}\n`,
        convertedCharts: theirs.list,
      },
      [CHART]: { yaml: chartText("Saved chart after them.") },
    },
  });
  at(markdown, "Host chart 39");
  at(markdown, "Part chart 39");
  at(markdown, "Saved chart after them");
  assert.ok(!markdown.includes("size budget"), markdown);
  assert.deepEqual(reads, [
    `revision ${PART} ${PART_REV}`,
    `revision ${CHART} ${uuid(708)}`,
  ]);
});
