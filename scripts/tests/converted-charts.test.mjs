/**
 * DG-557: an earlier revision of a document arrives with its old charts converted, their texts
 * listed beside it (`convertedCharts`). A listed chart is drawn from that text with no read of
 * any part; an unlisted one is read as before. The list belongs to one text, so two sides with
 * the same reference draw their own chart. Also: the views that hand the list on, the slide
 * charts, the export files, and the paths that would copy a converted text.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { revision, uuid } from "./helpers/managed-ui-fixtures.mjs";
import { renderSnapshot } from "./helpers/managed-ui-collab-fixtures.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  ssr: { noExternal: [/components-charts/, /@visx/] },
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
  ],
});
after(() => server.close());
const load = (file) => server.ssrLoadModule(`${root}${file}`);

const guards = await load("src/managed/guards.ts");
const { ConvertedChartsProvider, convertedChartMap } = await load(
  "src/managed/converted-charts.tsx",
);
const { DocumentationMarkdown } = await load(
  "src/documentation/documentation-markdown.tsx",
);
const { bodyExtensionsOf } = await load(
  "src/managed/use-document-references.ts",
);
const { structureExtension } = await load(
  "src/managed/document-embeds-extension.tsx",
);
const { replacePartReader } = await load("src/managed/figures/part-content.ts");
const { partContentOf } = await load(
  "src/managed/figures/part-content-load.ts",
);
const { DocumentSectionBody, loadDocumentSection } = await load(
  "src/managed/document-section-link.tsx",
);
const { RevisionBody, REVISION_LABELS } = await load(
  "src/managed/revision-body.tsx",
);
const { drawSlideCharts } = await load("src/managed/figures/slide-charts.tsx");
const { pagedInputsOf, samePagedInputs } = await load(
  "src/managed/remembered-pages.ts",
);
const { liveExportDeps, publishExportView } = await load(
  "src/managed/document-export/export-actions.ts",
);
const { ManagedApiError } = await load("src/managed/client.ts");
const { latestPublicationYaml } = await load(
  "src/managed/source-update-model.ts",
);
const { loadDocumentTemplates } = await load(
  "src/managed/document-create-templates.ts",
);
const { TEMPLATE_REPUBLISH } = await load("src/managed/document-kinds.ts");
const { documentStartOptions, documentPreview, DOCUMENT_STEP_CHOICES } =
  await load("src/home/document-create-start.tsx");
const { storyStartSet, storyStartText, starterRefusal } = await load(
  "src/managed/story-starters.ts",
);
const { ChoiceCell } = await load("src/home/create/choice-cell.tsx");
const { createHostedSceneSources } = await load(
  "src/story-player/page/scene-sources.ts",
);
const { layoutPrintDocument } = await load(
  "src/managed/document-export/print-document.tsx",
);
const { DesignsDrawn } = await load("src/reviews/design-preview.tsx");
const { DesignPictureRoute } = await load(
  "src/reviews/design-picture-route.tsx",
);
const { SHIPPED_BASE, mergeThemeLayers } =
  await import("../../src/spec/theme-resolution.mjs");
const { ManagedPublicationPage } = await load(
  "src/managed/publication-view.tsx",
);
const { CompareReviewBody } = await load(
  "src/history/compare/compare-review-body.tsx",
);
const { ReviewBody } = await load("src/managed/reviews-view.tsx");
const { configureManaged, managedClient } = await load("src/managed/store.ts");
const { createHostedSectionLibrary } = await load(
  "src/managed/story-section-library.ts",
);
const { copyRefusal } = await load("src/story-studio/section-studio.tsx");
const { compilePresentation } =
  await import("../../server/managed/story-compile.mjs");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

const CHART = uuid(557);
const REF = `ws/${CHART}`;
const DOC = uuid(558);
const REV = uuid(559);
const TEXT = `# Report\n\n::chart-asset{ref=${REF} title="Placed title"}\n`;

const chartText = (headline) =>
  JSON.stringify({
    chart: 1,
    title: headline,
    form: "line",
    data: {
      columns: [
        { key: "month", label: "Month", type: "date" },
        { key: "share", label: "Share", type: "number" },
      ],
      rows: [
        ["2026-01", 91],
        ["2026-02", 92],
      ],
    },
    encoding: { x: "month", y: ["share"] },
    text: { headline: { text: headline } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
  });
const listOf = (headline) => [{ reference: REF, yaml: chartText(headline) }];

const part = { documentId: CHART, revisionId: uuid(560), publicationId: null };
const references = {
  view: "live",
  documentId: DOC,
  revisionId: REV,
  publicationId: null,
  changedSinceApproval: 0,
  embeds: [
    {
      directive: 0,
      name: "chart-asset",
      reference: REF,
      status: "draft",
      target: { ...part, kind: "chart", title: "Saved chart" },
    },
  ],
};

/** A part reader that counts its reads and answers the saved chart. */
function countingReader() {
  const reads = [];
  const content = { text: chartText("Saved chart headline") };
  replacePartReader({
    peek: () => undefined,
    read: async (wanted) => {
      reads.push(wanted);
      return content;
    },
  });
  return reads;
}

async function mounted(element, run) {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  try {
    await act(async () =>
      app.render(
        h(
          ThemeProvider,
          { storageKey: null, motionStorageKey: null },
          h(TooltipProvider, null, element),
        ),
      ),
    );
    await run(host);
  } finally {
    await act(async () => app.unmount());
    host.remove();
  }
}

/** Waits for the lazy chart code and the reads, as long as a loaded machine needs. */
async function until(condition, what) {
  const deadline = Date.now() + 30_000;
  while (!condition() && Date.now() < deadline)
    await act(() => new Promise((done) => setTimeout(done, 20)));
  assert.ok(condition(), what);
}

const body = (charts) =>
  h(
    ConvertedChartsProvider,
    { charts },
    h(DocumentationMarkdown, {
      text: TEXT,
      extensions: bodyExtensionsOf(TEXT, references, { images: null }),
      variant: "document",
    }),
  );
const shows = (host, words) => host.textContent.includes(words);
const figureOf = (host) => host.querySelector('[data-figure="chart"]');

test("a listed chart is drawn from the given text, with no read and no saved chart behind it", async () => {
  const reads = countingReader();
  await mounted(body(listOf("Converted headline")), async (host) => {
    await until(() => shows(host, "Converted headline"), "the listed chart");
    assert.ok(shows(host, "Placed title"), "the placement's own title");
    assert.equal(reads.length, 0);
    assert.equal(figureOf(host).getAttribute("data-embed-document"), "");
  });
});

test("an unlisted chart is read as before", async () => {
  const reads = countingReader();
  await mounted(body(undefined), async (host) => {
    await until(() => shows(host, "Saved chart headline"), "the saved chart");
    assert.equal(reads.length, 1);
    assert.equal(figureOf(host).getAttribute("data-embed-document"), CHART);
  });
});

test("two sides with one reference draw their own chart", async () => {
  countingReader();
  await mounted(
    h(
      "div",
      null,
      h("div", { id: "before" }, body(listOf("Before headline"))),
      h("div", { id: "after" }, body(listOf("After headline"))),
    ),
    async (host) => {
      const side = (id) => host.querySelector(`#${id}`);
      await until(
        () =>
          shows(side("before"), "Before headline") &&
          shows(side("after"), "After headline"),
        "both sides",
      );
      assert.ok(!shows(side("before"), "After headline"));
      assert.ok(!shows(side("after"), "Before headline"));
    },
  );
});

test("an inner text's own provider hides the outer list", async () => {
  const reads = countingReader();
  await mounted(
    h(
      ConvertedChartsProvider,
      { charts: listOf("Outer headline") },
      body(undefined),
    ),
    async (host) => {
      await until(() => shows(host, "Saved chart headline"), "the saved chart");
      assert.equal(reads.length, 1);
      assert.ok(!shows(host, "Outer headline"));
    },
  );
});

test("a listed text that is no chart says so and throws nothing", async () => {
  countingReader();
  await mounted(
    body([{ reference: REF, yaml: "nonsense: [" }]),
    async (host) => {
      await until(
        () => shows(host, "This chart has errors."),
        "the chart's own note",
      );
    },
  );
});

test("a preview without references keeps only the listed charts", async () => {
  const reads = countingReader();
  const other = `${TEXT}\n::chart-asset{ref=ws/${uuid(561)}}\n`;
  const preview = (charts) =>
    h(
      ConvertedChartsProvider,
      { charts },
      h(DocumentationMarkdown, {
        text: other,
        extensions: [structureExtension(other, charts)],
        variant: "document",
      }),
    );
  await mounted(
    preview(convertedChartMap(listOf("Preview headline"))),
    async (host) => {
      await until(() => shows(host, "Preview headline"), "the listed chart");
      assert.equal(host.querySelectorAll('[data-figure="chart"]').length, 1);
      assert.equal(reads.length, 0);
    },
  );
});

test("the revision preview hands its list on and says the source is converted", async () => {
  const reads = countingReader();
  await mounted(
    h(RevisionBody, {
      title: "Report",
      kind: "doc",
      revision: {
        yaml: TEXT,
        diagnostics: [],
        convertedCharts: listOf("History headline"),
      },
    }),
    async (host) => {
      await until(() => shows(host, "History headline"), "the listed chart");
      assert.equal(reads.length, 0);
      const tabs = [...host.querySelectorAll('[role="tab"]')];
      const source = tabs.find(
        (tab) => tab.textContent === REVISION_LABELS.markdownSource,
      );
      await act(async () => {
        source.dispatchEvent(
          new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
        );
      });
      await until(
        () => shows(host, REVISION_LABELS.convertedSource),
        "the note on the source",
      );
    },
  );
});

test("a linked section carries its publication's list into the dialog", async () => {
  const reads = countingReader();
  const text = `# Report\n\n## Numbers {#numbers}\n\n::chart-asset{ref=${REF}}\n`;
  const state = await loadDocumentSection(
    {
      getDocument: async () => {
        throw new ManagedApiError(404, "not-found", "no");
      },
      getPublishedDocument: async () => ({
        document: { kind: "doc", title: "Report" },
        snapshot: {
          root: { yaml: text, convertedCharts: listOf("Section headline") },
        },
      }),
      getRevision: async () => assert.fail("no head read"),
    },
    { documentId: DOC, section: "numbers" },
  );
  assert.equal(state.status, "ready");
  assert.equal(state.convertedCharts.length, 1);
  await mounted(h(DocumentSectionBody, { state }), async (host) => {
    await until(() => shows(host, "Section headline"), "the listed chart");
    assert.equal(reads.length, 0);
  });
});

test("a part's content carries its snapshot's list", () => {
  const list = listOf("Part headline");
  const source = { yaml: TEXT, files: {}, catalog: {}, convertedCharts: list };
  assert.equal(partContentOf(source).convertedCharts, list);
});

test("slide charts draw a listed chart without a read, and read an unlisted one", async () => {
  const story = `---\nkind: customer-pitch\ntemplate: corporate\ntitle: "A chart story"\ncustomer: ""\n---\n\n--- {#s-one}\n# One\n\n::chart-asset{#e-chart ref=${REF}}\n`;
  const { slides } = compilePresentation(story, contract).tree;
  const reads = countingReader();
  const embeds = [{ ...references.embeds[0], status: "restricted" }];
  const drawn = await drawSlideCharts(
    slides,
    embeds,
    undefined,
    undefined,
    true,
    convertedChartMap(listOf("Slide headline")),
  );
  const node = slides
    .flatMap((slide) => slide.regions.flatMap((region) => region.nodes))
    .find((value) => value.name === "chart-asset");
  assert.ok(node, "the slide places the chart");
  assert.match(drawn.embed(node), /data-chart="chart-\d+"/);
  // The chart's own title names it.
  assert.match(drawn.embed(node), /Slide headline/);
  assert.equal(reads.length, 0);
  drawn.release();

  const { title: _title, ...untitled } = JSON.parse(chartText("Untitled"));
  const bare = await drawSlideCharts(
    slides,
    embeds,
    undefined,
    undefined,
    true,
    convertedChartMap([{ reference: REF, yaml: JSON.stringify(untitled) }]),
  );
  assert.match(bare.embed(node), /aria-label="Chart"|>Chart</);
  bare.release();

  const saved = await drawSlideCharts(slides, references.embeds);
  assert.match(saved.embed(node), /data-chart="chart-\d+"/);
  assert.equal(reads.length, 1);
  saved.release();
});

test("kept pages are laid out again when only a listed chart differs", () => {
  const input = (charts) =>
    pagedInputsOf(
      {
        text: TEXT,
        name: "Report",
        references: null,
        images: null,
        ...(charts ? { convertedCharts: charts } : {}),
      },
      1,
    );
  const one = input(convertedChartMap(listOf("One")));
  assert.ok(!samePagedInputs(one, input(convertedChartMap(listOf("Two")))));
  assert.ok(samePagedInputs(one, input(convertedChartMap(listOf("One")))));
  assert.equal(input(convertedChartMap(undefined)).rest, input(null).rest);
});

test("the Markdown export writes a listed chart from its text and asks for nothing", async () => {
  const view = { publicationId: uuid(562), partsView: "live" };
  const restricted = {
    ...references,
    embeds: [{ ...references.embeds[0], status: "restricted", target: null }],
  };
  const withdraw = publishExportView({
    path: "managed/report",
    view,
    references: restricted,
    text: TEXT,
    convertedCharts: convertedChartMap(listOf("Exported headline")),
  });
  try {
    const reads = [];
    const deps = liveExportDeps({
      client: {
        getPublicationSnapshot: async (id) => {
          reads.push(id);
          return { publication: { number: 2 }, snapshot: { root: {} } };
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
    const built = await deps.buildMarkdown({
      text: TEXT,
      references: restricted,
      audience: "internal",
    });
    // The placement's own title names it, as it does a saved chart (DG-557).
    assert.match(built.markdown, /^## Placed title$/m);
    assert.match(built.markdown, /\| Month \| Share \|/);
    // Only the publication's own number is read, never a chart.
    assert.deepEqual(reads, [view.publicationId]);
  } finally {
    withdraw();
  }
});

test("a converted publication's text is never handed over to be saved", async () => {
  const client = (extra) => ({
    getPublicationSnapshot: async () => ({
      snapshot: { root: { yaml: TEXT, ...extra } },
    }),
  });
  assert.equal(await latestPublicationYaml(client({}), "p"), TEXT);
  await assert.rejects(
    latestPublicationYaml(client({ convertedCharts: listOf("Original") }), "p"),
    { name: "ConvertedSourceError" },
  );
});

test("the guards accept the list, its absence, and refuse each malformed one", () => {
  const item = (extra) => ({ reference: REF, yaml: "chart: 1", ...extra });
  const other = item({ reference: `ws/${uuid(563)}` });
  const parse = (list) =>
    guards.parseRevision(revision({ convertedCharts: list }), "Revision");
  const snapshot = (list) => {
    const base = renderSnapshot();
    return guards.parseRenderSnapshot({
      ...base,
      root: { ...base.root, convertedCharts: list },
    });
  };
  assert.deepEqual(parse([item(), other]).convertedCharts, [item(), other]);
  assert.deepEqual(snapshot([item()]).root.convertedCharts, [item()]);
  assert.ok(
    !("convertedCharts" in guards.parseRevision(revision(), "Revision")),
  );
  assert.ok(
    !("convertedCharts" in guards.parseRenderSnapshot(renderSnapshot()).root),
  );
  const many = Array.from({ length: 201 }, (_, at) =>
    item({ reference: `ws/${uuid(1000 + at)}` }),
  );
  assert.equal(parse(many.slice(0, 200)).convertedCharts.length, 200);
  const bad = {
    empty: [],
    null: null,
    "not a list": {},
    "too many": many,
    "a repeated reference": [item(), item()],
    "no reference": [{ yaml: "chart: 1" }],
    "no text": [{ reference: REF }],
    "an empty text": [item({ yaml: "" })],
    "a text too long": [item({ yaml: "a".repeat(1_000_001) })],
    "another form of reference": [item({ reference: "catalog/a/b" })],
    "a reference that is no id": [item({ reference: "ws/diagram" })],
    "another member": [item({ title: "x" })],
  };
  for (const [name, list] of Object.entries(bad)) {
    assert.throws(() => parse(list), name);
    assert.throws(() => snapshot(list), name);
  }
});

/** A Templates folder with one document, published with or without a converted list. */
const templateReader = (root) => ({
  getPublicArea: async () => assert.fail("the folder is known"),
  listLibrary: async () => ({
    items: [{ id: DOC, title: "Old report", kind: "doc" }],
    nextCursor: null,
  }),
  getPublishedDocument: async () => ({ snapshot: { root, components: [] } }),
});
const KNOWN = [{ id: uuid(561), slot: "public-templates" }];
const BLANK = DOCUMENT_STEP_CHOICES[0];

test("a converted template stays listed, cannot be chosen and says why", async () => {
  const [template] = await loadDocumentTemplates(
    templateReader({ yaml: TEXT, convertedCharts: listOf("Old") }),
    KNOWN,
  );
  assert.equal(template.blocked, TEMPLATE_REPUBLISH);
  const option = documentStartOptions(BLANK, [template]).find(
    (entry) => entry.id === DOC,
  );
  assert.equal(option.disabled, true);
  assert.equal(option.hint, TEMPLATE_REPUBLISH);
  assert.equal(option.refusal, TEMPLATE_REPUBLISH);

  const [plain] = await loadDocumentTemplates(
    templateReader({ yaml: TEXT }),
    KNOWN,
  );
  assert.equal(plain.blocked, undefined);
});

test("a converted template is refused when something chooses it anyway", () => {
  const template = {
    id: DOC,
    title: "Old report",
    text: TEXT,
    blocked: TEMPLATE_REPUBLISH,
  };
  assert.deepEqual(documentPreview(BLANK.id, DOC, [template], "New"), {
    text: null,
    error: TEMPLATE_REPUBLISH,
  });
});

test("a converted story starter is listed with the reason and gives no text", () => {
  const set = storyStartSet(
    [
      {
        id: DOC,
        title: "Demo story",
        text: "---\ntitle: x\n---\n",
        blocked: TEMPLATE_REPUBLISH,
      },
    ],
    [],
  );
  assert.equal(
    starterRefusal(set, "demo-story", null).reason,
    TEMPLATE_REPUBLISH,
  );
  assert.deepEqual(storyStartText(set, "demo-story", null, "New", null), {
    text: null,
    error: TEMPLATE_REPUBLISH,
  });
});

test("a refused choice is shown with its reason and cannot be picked", async () => {
  const chosen = [];
  const cell = h(ChoiceCell, {
    cell: "start",
    label: "Start from",
    value: "Outline",
    current: "outline",
    choices: [
      { id: "outline", label: "Outline" },
      { id: DOC, label: "Old report", line: "Why not.", disabled: true },
    ],
    onChoose: (id) => chosen.push(id),
    onPeek: () => {},
  });
  await mounted(cell, async (host) => {
    await act(async () => host.querySelector("button").click());
    const options = [...document.querySelectorAll('[role="option"]')];
    assert.equal(options.length, 2);
    assert.equal(options[1].getAttribute("aria-disabled"), "true");
    assert.match(options[1].textContent, /Why not\./);
    await act(async () => options[1].click());
    assert.deepEqual(chosen, []);
  });
});

test("copying a linked section of a converted story says why", async () => {
  const library = createHostedSectionLibrary({
    storyId: uuid(562),
    reads: {
      getPublishedDocument: async () => ({
        snapshot: {
          root: { yaml: "# x\n", convertedCharts: listOf("Old") },
        },
        document: { title: "Source" },
      }),
    },
    onChange: () => {},
  });
  const error = await library.readSource(`ws/${DOC}#sec-a`).then(
    () => assert.fail("a converted source was handed over"),
    (thrown) => thrown,
  );
  assert.match(copyRefusal(error), /has to be published again/);
  assert.notEqual(copyRefusal(new Error("offline")), error.message);
});

test("a listed chart is named by the placement, else by its own title", async () => {
  countingReader();
  const plain = `# Report\n\n::chart-asset{ref=${REF}}\n`;
  const drawn = (text, charts) =>
    h(
      ConvertedChartsProvider,
      { charts },
      h(DocumentationMarkdown, {
        text,
        extensions: bodyExtensionsOf(text, references, { images: null }),
        variant: "document",
      }),
    );
  for (const [text, name] of [
    [TEXT, "Placed title"],
    [plain, "Own headline"],
  ])
    await mounted(drawn(text, listOf("Own headline")), async (host) => {
      await until(
        () => figureOf(host)?.getAttribute("aria-label") === name,
        `the figure named "${name}"`,
      );
    });
  await mounted(
    drawn(plain, [{ reference: REF, yaml: "[1]" }]),
    async (host) => {
      await until(
        () => host.textContent.includes("This chart has errors."),
        "the chart's own note",
      );
      assert.equal(figureOf(host).getAttribute("aria-label"), "Chart");
    },
  );
});

test("an included document's chart is drawn from that document's own list", async () => {
  const host = uuid(570);
  const inner = uuid(571);
  const innerRev = uuid(572);
  const reads = [];
  const content = partContentOf({
    yaml: `# Part\n\n::chart-asset{ref=${REF}}\n`,
    files: new Map(),
    catalog: new Map(),
    convertedCharts: listOf("Included headline"),
  });
  replacePartReader({
    peek: (wanted) => (wanted.documentId === inner ? content : undefined),
    read: async (wanted) => {
      reads.push(wanted.documentId);
      return content;
    },
  });
  const text = `# Report\n\n::include{ref=ws/${inner}}\n`;
  const refs = {
    ...references,
    documentId: host,
    embeds: [
      {
        directive: 0,
        name: "include",
        reference: `ws/${inner}`,
        status: "draft",
        target: {
          documentId: inner,
          revisionId: innerRev,
          publicationId: null,
          kind: "doc",
          title: "Part",
        },
        embeds: [],
      },
    ],
  };
  await mounted(
    // The page's own text has another chart under the same reference.
    h(
      ConvertedChartsProvider,
      { charts: listOf("Host headline") },
      h(DocumentationMarkdown, {
        text,
        extensions: bodyExtensionsOf(text, refs, { images: null }),
        variant: "document",
      }),
    ),
    async (host) => {
      await until(() => shows(host, "Included headline"), "the listed chart");
      assert.ok(!shows(host, "Host headline"));
      assert.deepEqual(
        reads.filter((id) => id === CHART),
        [],
      );
    },
  );
});

test("a story's source says it is converted too", async () => {
  await mounted(
    h(RevisionBody, {
      title: "A story",
      kind: "story",
      revision: {
        yaml: "---\nkind: story\n---\n",
        diagnostics: [],
        convertedCharts: listOf("Story headline"),
      },
    }),
    async (host) => {
      assert.ok(!shows(host, REVISION_LABELS.convertedSource));
      const source = [...host.querySelectorAll('[role="tab"]')].find(
        (tab) => tab.textContent === REVISION_LABELS.source,
      );
      await act(async () => {
        source.dispatchEvent(
          new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
        );
      });
      await until(
        () => shows(host, REVISION_LABELS.convertedSource),
        "the note on a story's source",
      );
    },
  );
});

test("a publication page draws the listed chart and its note promises no restore", async () => {
  const before = managedClient();
  const reads = countingReader();
  const id = uuid(573);
  configureManaged({
    client: {
      getPublicationSnapshot: async () => ({
        publication: {
          id,
          documentId: DOC,
          kind: "doc",
          title: "Report",
          number: 1,
          createdAt: "2026-12-01T00:00:00.000Z",
        },
        snapshot: {
          ...renderSnapshot(),
          root: {
            yaml: TEXT,
            convertedCharts: listOf("Published headline"),
          },
        },
      }),
    },
  });
  try {
    await mounted(h(ManagedPublicationPage, { id }), async (host) => {
      await until(() => shows(host, "Published headline"), "the listed chart");
      assert.equal(reads.length, 0);
      const source = [...host.querySelectorAll('[role="tab"]')].find(
        (tab) => tab.textContent === REVISION_LABELS.markdownSource,
      );
      await act(async () => {
        source.dispatchEvent(
          new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
        );
      });
      await until(
        () => shows(host, REVISION_LABELS.convertedSource),
        "the note",
      );
      assert.doesNotMatch(REVISION_LABELS.convertedSource, /restore/i);
    });
  } finally {
    configureManaged({ client: before });
  }
});

test("a scene's story text hands its own list to the slide's embeds", async () => {
  const manifest = parse(await readFile(sampleDesignFile(), "utf8"));
  const story = `---\ntemplate: harbour\n---\n\n--- {#s-proof layout=title-content}\n# A chart\n\n::chart-asset{ref=${REF}}\n`;
  const handed = [];
  const sources = createHostedSceneSources({
    client: {
      getRevision: async (documentId) => ({
        yaml: story,
        ...(documentId === "listed"
          ? { convertedCharts: listOf("Scene headline") }
          : {}),
      }),
      getPublicationSnapshot: async () => {
        throw new Error("not used");
      },
    },
    design: { name: "harbour", manifest, contract, theme: {} },
    drawEmbeds: async (slides, signal, theme, source) => {
      handed.push(source.convertedCharts);
      return { embed: () => null, release: () => {} };
    },
  });
  await sources.prepare({
    story: "listed",
    revisionId: "r",
    scenes: [],
    sections: [],
  });
  for (const documentId of ["listed", "plain"])
    await sources.slide({
      type: "slide",
      documentId,
      revisionId: "r",
      id: "s-proof",
    });
  assert.equal(handed[0].get(REF), chartText("Scene headline"));
  assert.equal(handed[1], undefined);
});

test("the print layout draws the listed chart from its input, with no read", async () => {
  const reads = countingReader();
  const stop = new AbortController();
  let drawn = "";
  const watch = new window.MutationObserver(() => {
    const surface = document.querySelector(
      '[data-slot="document-print-surface"]',
    );
    if (!surface?.textContent.includes("Printed headline")) return;
    drawn = surface.textContent;
    stop.abort();
  });
  watch.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  try {
    // Page layout needs a browser; the run is stopped once the sheet shows the chart.
    await assert.rejects(
      layoutPrintDocument({
        text: TEXT,
        name: "Report",
        references,
        convertedCharts: convertedChartMap(listOf("Printed headline")),
        design: undefined,
        signal: stop.signal,
      }),
    );
  } finally {
    watch.disconnect();
  }
  assert.match(drawn, /Printed headline/);
  assert.equal(reads.length, 0);
});

/** Waits until the print layout's surface shows `text`; page layout itself needs a browser. */
const printed = (text) =>
  until(
    () =>
      document
        .querySelector('[data-slot="document-print-surface"]')
        ?.textContent.includes(text),
    `the print surface shows "${text}"`,
  );

/** A design proposal's samples are read and laid out from the text the server answered. */
const sampleTheme = mergeThemeLayers([], SHIPPED_BASE, {
  name: "harbour",
  version: "1.0.0",
});
const sampleDesign = (sample) => ({
  kind: "document-design",
  name: "harbour",
  documentId: uuid(570),
  change: "changed",
  version: "1.1.0",
  previousVersion: "1.0.0",
  manifest: { title: "Harbour" },
  theme: "t1",
  contract: null,
  samples: [sample],
});
const sampleOf = (publicationId) => ({
  kind: "doc",
  documentId: DOC,
  title: "Report",
  publicationId,
  revisionId: REV,
  follows: true,
});
/** A client that answers a sample's text, from either read, with its converted charts. */
const sampleReads = (headline) => {
  const root = { yaml: TEXT, convertedCharts: listOf(headline) };
  return {
    getRevision: async () => root,
    getPublicationSnapshot: async () => ({ snapshot: { root } }),
    documentReferences: async () => references,
    publicationReferences: async () => references,
  };
};

for (const [read, publicationId] of [
  ["revision", null],
  ["publication", uuid(571)],
]) {
  test(`a design proposal's preview draws the listed chart of a ${read} sample`, async () => {
    countingReader();
    const real = {
      client: managedClient(),
      seen: globalThis.IntersectionObserver,
    };
    globalThis.IntersectionObserver = class {
      constructor(report) {
        this.report = report;
      }
      observe() {
        this.report([{ isIntersecting: true }]);
      }
      disconnect() {}
    };
    configureManaged({ client: sampleReads("Previewed headline") });
    try {
      await mounted(
        h(DesignsDrawn, {
          intro: "Preview",
          preview: {
            designs: [sampleDesign(sampleOf(publicationId))],
            themes: [{ id: "t1", theme: sampleTheme }],
            omitted: 0,
          },
        }),
        () => printed("Previewed headline"),
      );
    } finally {
      configureManaged({ client: real.client });
      globalThis.IntersectionObserver = real.seen;
    }
  });

  test(`a design picture draws the listed chart of a ${read} sample`, async () => {
    countingReader();
    const sample = sampleOf(publicationId);
    const client = {
      ...sampleReads("Pictured headline"),
      getDesignDraftPreview: async () => ({
        designs: [sampleDesign(sample)],
        themes: [{ id: "t1", theme: sampleTheme }],
      }),
    };
    await mounted(
      h(DesignPictureRoute, {
        address: {
          draft: uuid(572),
          design: uuid(570),
          sample: DOC,
          theme: "light",
        },
        client,
      }),
      () => printed("Pictured headline"),
    );
  });
}

test("highlighting a disabled choice takes the last preview down", async () => {
  const peeks = [];
  const cell = h(ChoiceCell, {
    cell: "start",
    label: "Start from",
    value: "Outline",
    current: "outline",
    choices: [
      { id: "outline", label: "Outline" },
      { id: "report", label: "Report" },
      { id: DOC, label: "Old report", line: "Why not.", disabled: true },
    ],
    onChoose: () => {},
    onPeek: (id) => peeks.push(id),
  });
  await mounted(cell, async (host) => {
    await act(async () => host.querySelector("button").click());
    const list = document.querySelector('[role="listbox"]');
    for (const key of ["ArrowDown", "ArrowDown"])
      await act(async () => {
        list.dispatchEvent(
          new window.KeyboardEvent("keydown", { key, bubbles: true }),
        );
      });
    assert.deepEqual(peeks, ["report", null]);
  });
});

test("the history comparison of a converted side says so", async () => {
  const state = (converted) => ({
    tab: "structured",
    setTab: () => {},
    filter: null,
    setFilter: () => {},
    current: -1,
    step: () => {},
    select: () => {},
    items: () => [],
    body: { current: null },
    retry: () => {},
    result: {
      kind: "ready",
      before: {
        ...revision(DOC, REV, "doc"),
        yaml: TEXT,
        ...(converted ? { convertedCharts: listOf("Old headline") } : {}),
      },
      after: { ...revision(DOC, uuid(561), "doc"), yaml: TEXT },
      compare: {
        fromRevisionId: REV,
        toRevisionId: uuid(561),
        semanticStatus: "available",
        summary: {
          added: 0,
          changed: 0,
          removed: 0,
          linesAdded: 0,
          linesRemoved: 0,
          resolvedThreads: 0,
        },
        structured: [],
        structuredTruncated: false,
        hunks: [],
        hunksTruncated: false,
        visual: { before: "", after: "", marks: [] },
        resolvedThreads: [],
      },
    },
  });
  for (const converted of [true, false])
    await mounted(
      h(CompareReviewBody, {
        state: state(converted),
        document: { id: DOC, kind: "doc", headRevisionId: uuid(561) },
        pair: { from: REV, to: uuid(561) },
        canRestore: false,
        busy: false,
        onSwap: () => {},
        onRestore: () => {},
      }),
      async (host) => {
        assert.equal(
          shows(host, REVISION_LABELS.convertedSource),
          converted,
          "the note above the comparison",
        );
      },
    );
});

test("a review's comparison with a converted original says so", async () => {
  const side = (converted) => ({
    root: {
      yaml: TEXT,
      diagnostics: [],
      ...(converted ? { convertedCharts: listOf("Old headline") } : {}),
    },
    components: [],
    catalog: [],
    assets: [],
  });
  for (const converted of [true, false])
    await mounted(
      h(ReviewBody, {
        review: {
          proposal: {
            id: uuid(562),
            kind: "doc",
            submittedTitle: "Report",
            expectedPublicationId: uuid(563),
          },
          submitted: side(false),
          base: side(converted),
          comparison: {
            exactYamlDiff: "",
            changes: [],
            semanticStatus: "available",
          },
        },
      }),
      async (host) => {
        assert.equal(
          shows(host, REVISION_LABELS.convertedSource),
          converted,
          "the note above the review's comparison",
        );
      },
    );
});
