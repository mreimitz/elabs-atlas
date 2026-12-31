/**
 * DG-557: the publication page and a review's published tab draw a document's placed charts at
 * the versions THAT publication sealed: one `view=approved` references read per publication shown
 * (never `live`), none where no saved chart is placed, and the embed placeholder until it answers
 * or after it fails. A review's submitted tab has no authorized read and asks nothing.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

installDom();
globalThis.IntersectionObserver = class {
  constructor(report) {
    this.report = report;
  }
  observe() {
    this.report([{ isIntersecting: true }]);
  }
  unobserve() {}
  disconnect() {}
};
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

const { ManagedPublicationPage } = await load(
  "src/managed/publication-view.tsx",
);
const { ReviewBody, REVIEW_LABELS } = await load(
  "src/managed/reviews-view.tsx",
);
const { RevisionBody, REVISION_LABELS } = await load(
  "src/managed/revision-body.tsx",
);
const { CHART_FIGURE_LABELS } = await load(
  "src/managed/figures/chart-figure.tsx",
);
const { replacePartReader } = await load("src/managed/figures/part-content.ts");
const { DOCUMENT_EMBED_LABELS } = await load(
  "src/managed/figures/embed-placeholder.tsx",
);
const { configureManaged } = await load("src/managed/store.ts");
const { parseDocumentReferences } = await load(
  "src/managed/document-embeds.ts",
);
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

const DOC = uuid(951);
const CHART = uuid(952);
const REF = `ws/${CHART}`;
const PROSE = "Prose beside the chart.";
const PLACED = `# Report\n\n${PROSE}\n\n::chart-asset{ref=${REF}}\n`;
const PIN = uuid(953);
const HEADLINE = "Sealed headline";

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

/** Reads the sealed chart version, or refuses it; records which versions were read. */
function chartReader({ refuse = false } = {}) {
  const reads = [];
  replacePartReader({
    peek: () => undefined,
    read: async (part) => {
      reads.push(part.revisionId);
      if (refuse) throw new Error("not-found");
      return { text: chartText(HEADLINE) };
    },
  });
  return reads;
}

/**
 * The server's `approved` answer (document-resolution.mjs), through the client's own strict guard;
 * `restricted` carries no target.
 */
const answer = (publicationId, status = "published") =>
  parseDocumentReferences({
    view: "approved",
    documentId: DOC,
    revisionId: uuid(954),
    publicationId,
    changedSinceApproval: 0,
    embeds: [
      {
        directive: 0,
        name: "chart-asset",
        reference: REF,
        status,
        ...(status === "restricted"
          ? {}
          : {
              target: {
                documentId: CHART,
                revisionId: PIN,
                publicationId: uuid(955),
                kind: "chart",
                title: "Saved chart title",
              },
            }),
      },
    ],
    images: [],
  });

/** A client that records every references read and answers it with `respond`. */
function client(respond, snapshot = {}) {
  const asked = [];
  configureManaged({
    client: {
      getPublicationSnapshot: async (id) => ({
        publication: {
          id,
          kind: snapshot.kind ?? "doc",
          title: "Published report",
          number: 1,
          createdAt: "2026-12-30T10:00:00.000Z",
        },
        snapshot: {
          root: {
            yaml: snapshot.yaml ?? PLACED,
            convertedCharts: snapshot.convertedCharts,
          },
          components: [],
          catalog: [],
          assets: [],
        },
      }),
      publicationReferences: (publicationId, view, signal) => {
        asked.push({ publicationId, view, signal });
        return respond(publicationId);
      },
      documentReferences: async (...call) => {
        asked.push({ documentReferences: call });
        return answer(null);
      },
    },
  });
  return asked;
}
const reads = (asked) =>
  asked.map(({ publicationId, view }) => [publicationId, view]);

async function mounted(run) {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  const show = (...elements) =>
    act(async () =>
      app.render(
        h(
          ThemeProvider,
          { storageKey: null, motionStorageKey: null },
          h(TooltipProvider, null, ...elements),
        ),
      ),
    );
  try {
    await run(host, show);
  } finally {
    await act(async () => app.unmount());
    host.remove();
  }
}

const tick = () => act(() => new Promise((done) => setTimeout(done, 20)));
async function until(condition, what) {
  const deadline = Date.now() + 30_000;
  while (!condition() && Date.now() < deadline) await tick();
  assert.ok(condition(), what);
}
async function openTab(host, label) {
  const tab = [...host.querySelectorAll('[role="tab"]')].find(
    (node) => node.textContent === label,
  );
  assert.ok(tab, `the ${label} tab`);
  await act(async () => {
    tab.dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
  });
  await tick();
  assert.equal(tab.getAttribute("aria-selected"), "true");
}
const embed = (scope) => scope.querySelector('[data-slot="document-embed"]');
const drawn = (scope) =>
  scope.querySelector('[data-slot="document-embed"][data-figure="chart"]');
const page = (id) => h(ManagedPublicationPage, { id });

test("the publication page draws the chart version the publication sealed, asking once", async () => {
  const content = chartReader();
  const id = uuid(961);
  const asked = client(async (publicationId) => answer(publicationId));
  await mounted(async (host, show) => {
    await show(page(id));
    await until(() => host.textContent.includes(HEADLINE), "the sealed chart");
    await openTab(host, REVISION_LABELS.markdownSource);
    assert.ok(host.textContent.includes(`::chart-asset{ref=${REF}}`));
    await openTab(host, REVISION_LABELS.document);
    await show(page(id));
    await until(() => host.textContent.includes(HEADLINE), "drawn again");
  });
  assert.deepEqual(reads(asked), [[id, "approved"]]);
  assert.deepEqual([...new Set(content)], [PIN]);
});

test("on the publication page a chart not readable there keeps the placeholder, unnamed and unread", async () => {
  const content = chartReader();
  client(async (id) => answer(id, "restricted"));
  await mounted(async (host, show) => {
    await show(page(uuid(962)));
    await until(
      () => host.textContent.includes(DOCUMENT_EMBED_LABELS.restricted),
      "the restricted placeholder",
    );
    assert.equal(drawn(host), null);
    assert.doesNotMatch(host.innerHTML, /Saved chart title/);
    assert.doesNotMatch(host.innerHTML, new RegExp(CHART));
  });
  assert.equal(content.length, 0);
});

test("a published chart now in the trash keeps its last approved title and draws nothing", async () => {
  const content = chartReader({ refuse: true });
  client(async (id) => answer(id, "withdrawn"));
  await mounted(async (host, show) => {
    await show(page(uuid(963)));
    await until(
      () => host.textContent.includes(CHART_FIGURE_LABELS.couldNotRead),
      "the note that the chart could not be shown",
    );
    assert.equal(drawn(host), null);
    assert.equal(embed(host).getAttribute("data-state"), "withdrawn");
    assert.ok(host.textContent.includes("Saved chart title"));
    assert.ok(host.textContent.includes(PROSE));
  });
  assert.ok(content.length > 0);
});

test("while the answer loads, and after it fails, the text reads and the place waits", async () => {
  const content = chartReader();
  let fail;
  const asked = client(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  await mounted(async (host, show) => {
    await show(page(uuid(964)));
    await until(() => host.textContent.includes(PROSE), "the text");
    const waits = () => {
      assert.ok(host.textContent.includes(PROSE));
      assert.equal(embed(host).getAttribute("data-state"), "unresolved");
      assert.ok(host.textContent.includes(DOCUMENT_EMBED_LABELS.unresolved));
    };
    waits();
    await act(async () => fail(new Error("offline")));
    await tick();
    waits();
  });
  assert.equal(asked.length, 1);
  assert.equal(content.length, 0);
});

test("leaving aborts the read, and a late answer is never drawn", async () => {
  chartReader();
  const pending = new Map();
  const asked = client(
    (id) => new Promise((resolve) => pending.set(id, resolve)),
  );
  const first = uuid(965);
  const second = uuid(966);
  await mounted(async (host, show) => {
    await show(page(first));
    await until(() => pending.has(first), "the first read");
    await show(page(second));
    await until(() => pending.has(second), "the second read");
    assert.equal(asked[0].signal.aborted, true);
    await act(async () => pending.get(first)(answer(first)));
    await tick();
    assert.equal(drawn(host), null);
  });
  assert.equal(asked[1].signal.aborted, true);
});

test("converted charts only, no placed chart, or another kind: nothing is asked", async () => {
  chartReader();
  const cases = [
    {
      convertedCharts: [
        { reference: REF, yaml: chartText("Converted headline") },
      ],
      seen: "Converted headline",
    },
    { yaml: `# Report\n\n${PROSE}\n`, seen: PROSE },
    { kind: "story-template", seen: "::chart-asset" },
    { kind: "story", seen: REVISION_LABELS.notDrawn },
  ];
  for (const [index, { seen, ...snapshot }] of cases.entries()) {
    const asked = client(async (id) => answer(id), snapshot);
    await mounted(async (host, show) => {
      await show(page(uuid(970 + index)));
      await until(() => host.textContent.includes(seen), seen);
      await tick();
    });
    assert.equal(asked.length, 0, seen);
  }
});

test("a revision body that is told no publication asks nothing", async () => {
  chartReader();
  const asked = client(async (id) => answer(id));
  await mounted(async (host, show) => {
    await show(
      h(RevisionBody, {
        title: "Item",
        revision: { yaml: PLACED, diagnostics: [] },
        kind: "doc",
      }),
    );
    await tick();
    assert.equal(embed(host), null);
  });
  assert.equal(asked.length, 0);
});

const BASE = uuid(981);
const reviewOf = () => ({
  proposal: {
    id: uuid(982),
    kind: "doc",
    targetDocumentId: DOC,
    targetFolderId: null,
    expectedPublicationId: BASE,
    submittedTitle: "Report",
  },
  submitted: {
    root: { yaml: PLACED, diagnostics: [] },
    components: [],
    catalog: [],
    assets: [],
  },
  base: {
    root: { yaml: PLACED, diagnostics: [] },
    components: [],
    catalog: [],
    assets: [],
  },
  comparison: { exactYamlDiff: "", changes: [], semanticStatus: "unchanged" },
});

test("a review asks only for its published tab, once, and never for the submitted one", async () => {
  chartReader();
  const asked = client(async (id) => answer(id));
  const review = reviewOf();
  await mounted(async (host, show) => {
    await show(h(ReviewBody, { review }));
    await tick();
    assert.equal(asked.length, 0, "nothing before the tab is opened");

    await openTab(host, REVIEW_LABELS.submitted);
    await until(() => host.textContent.includes(PROSE), "the submitted text");
    await tick();
    assert.equal(asked.length, 0, "the submitted tab asks nothing");
    assert.equal(drawn(host), null);

    await openTab(host, REVIEW_LABELS.published);
    await until(() => host.textContent.includes(HEADLINE), "the sealed chart");
    await openTab(host, REVIEW_LABELS.changes);
    await openTab(host, REVIEW_LABELS.published);
    await until(() => host.textContent.includes(HEADLINE), "drawn again");
  });
  assert.deepEqual(reads(asked), [[BASE, "approved"]]);
});
