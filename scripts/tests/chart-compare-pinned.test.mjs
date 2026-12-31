/**
 * DG-557: a side of History's comparison of a document draws its placed charts as THAT revision
 * pinned them: one `view=pinned` references read per revision (never `live`), none for a version
 * that places no saved chart, and the embed placeholder until it answers or after it fails.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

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

const { RevisionPreview, PREVIEW_LABELS } = await load(
  "src/managed/revision-preview.tsx",
);
const { default: AtlasAssetPreview } = await load(
  "src/links/atlas-asset-preview.tsx",
);
const { CHART_FIGURE_LABELS } = await load(
  "src/managed/figures/chart-figure.tsx",
);
const { replacePartReader } = await load("src/managed/figures/part-content.ts");
const { DOCUMENT_EMBED_LABELS } = await load(
  "src/managed/figures/embed-placeholder.tsx",
);
const { configureManaged } = await load("src/managed/store.ts");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

const DOC = uuid(901);
const CHART = uuid(902);
const REF = `ws/${CHART}`;
const PINS = { old: uuid(903), new: uuid(904) };
const PROSE = "Prose beside the chart.";
const PLACED = `# Report\n\n${PROSE}\n\n::chart-asset{ref=${REF}}\n`;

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
const HEADLINES = {
  [PINS.old]: "Earlier pinned headline",
  [PINS.new]: "Later pinned headline",
};

/** Reads each chart version by the revision the answer names; counts them. */
function chartReader() {
  const reads = [];
  replacePartReader({
    peek: () => undefined,
    read: async (part) => {
      reads.push(part.revisionId);
      return { text: chartText(HEADLINES[part.revisionId]) };
    },
  });
  return reads;
}

const revisionOf = (n, yaml = PLACED, extra = {}) => ({
  id: uuid(n),
  documentId: DOC,
  yaml,
  diagnostics: [],
  createdAt: "2026-12-30T10:00:00.000Z",
  ...extra,
});

/**
 * The server's pinned answer: one entry for the chart directive at index `directive`, shaped as
 * document-resolution.mjs writes it (`restricted` carries no target).
 */
const answer = (pin, { status = "draft", directive = 0 } = {}) => ({
  view: "pinned",
  documentId: DOC,
  revisionId: uuid(905),
  publicationId: null,
  changedSinceApproval: 0,
  embeds: [
    {
      directive,
      name: "chart-asset",
      reference: REF,
      status,
      ...(status === "restricted"
        ? {}
        : {
            target: {
              documentId: CHART,
              revisionId: pin,
              publicationId: status === "draft" ? null : uuid(906),
              kind: "chart",
              title: "Saved chart title",
            },
          }),
    },
  ],
});

/** A client that records the references reads and answers each with `respond`. */
function client(respond) {
  const asked = [];
  configureManaged({
    client: {
      documentReferences: (documentId, revisionId, view, signal) => {
        asked.push({ documentId, revisionId, view, signal });
        return respond(revisionId);
      },
    },
  });
  return asked;
}

const side = (revision, name = "Before", extra = {}) =>
  h(RevisionPreview, {
    documentId: DOC,
    kind: "doc",
    revision,
    name,
    ...extra,
  });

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
const sides = (host) => [
  ...host.querySelectorAll('[data-slot="managed-revision-preview"]'),
];
const drawn = (scope) =>
  scope.querySelector('[data-slot="document-embed"][data-figure="chart"]');
const embed = (scope) => scope.querySelector('[data-slot="document-embed"]');

test("each side draws the version of the one chart its revision pinned", async () => {
  const reads = chartReader();
  const before = revisionOf(911);
  const after = revisionOf(912);
  const asked = client(async (id) =>
    answer(id === before.id ? PINS.old : PINS.new),
  );
  await mounted(async (host, show) => {
    const both = () => [side(before), side(after, "After")];
    await show(...both());
    await until(
      () =>
        sides(host)[0].textContent.includes(HEADLINES[PINS.old]) &&
        sides(host)[1].textContent.includes(HEADLINES[PINS.new]),
      "both pinned versions are drawn",
    );
    assert.doesNotMatch(
      sides(host)[0].textContent,
      new RegExp(HEADLINES[PINS.new]),
    );
    assert.doesNotMatch(
      sides(host)[1].textContent,
      new RegExp(HEADLINES[PINS.old]),
    );
    assert.ok(host.textContent.includes(PREVIEW_LABELS.markdownCharts));
    assert.ok(!host.textContent.includes(PREVIEW_LABELS.markdown));

    // A rerender with marks, and a tab that unmounts and mounts the sides again.
    await show(
      side(before, "Before", { currentMark: "x" }),
      side(after, "After", { marks: [] }),
    );
    await show();
    await show(...both());
    await until(
      () => sides(host)[1].textContent.includes(HEADLINES[PINS.new]),
      "drawn again",
    );
  });
  assert.deepEqual(
    asked.map(({ documentId, revisionId, view }) => [
      documentId,
      revisionId,
      view,
    ]),
    [
      [DOC, before.id, "pinned"],
      [DOC, after.id, "pinned"],
    ],
  );
  assert.deepEqual([...new Set(reads)].sort(), [PINS.old, PINS.new].sort());
});

test("the bare link preview draws the pinned chart too", async () => {
  chartReader();
  const asked = client(async () => answer(PINS.old));
  await mounted(async (host, show) => {
    await show(side(revisionOf(913), "Report", { bare: true }));
    await until(
      () => host.textContent.includes(HEADLINES[PINS.old]),
      "the pinned chart",
    );
  });
  assert.deepEqual(
    asked.map((call) => call.view),
    ["pinned"],
  );
});

// `restricted` is also the answer for a chart pinned as a draft and deleted since.
test("a chart not readable here, or a deleted draft, keeps the placeholder, unnamed and unread", async () => {
  const reads = chartReader();
  client(async () => answer(null, { status: "restricted" }));
  await mounted(async (host, show) => {
    await show(side(revisionOf(914)));
    await until(
      () => host.textContent.includes(DOCUMENT_EMBED_LABELS.restricted),
      "the restricted placeholder",
    );
    assert.equal(drawn(host), null);
    assert.doesNotMatch(host.innerHTML, /Saved chart title/);
    assert.doesNotMatch(host.innerHTML, new RegExp(CHART));
  });
  assert.equal(reads.length, 0);
});

// `withdrawn`: the pinned publication of a chart now in the trash. The answer names it; the
// content read is refused (policy.mjs `publication()` refuses a deleted document).
test("a published chart now in the trash keeps its last approved title and draws nothing", async () => {
  const reads = [];
  replacePartReader({
    peek: () => undefined,
    read: async (part) => {
      reads.push(part.revisionId);
      throw new Error("not-found");
    },
  });
  client(async () => answer(PINS.old, { status: "withdrawn" }));
  await mounted(async (host, show) => {
    await show(side(revisionOf(915)));
    await until(
      () => host.textContent.includes(CHART_FIGURE_LABELS.couldNotRead),
      "the note that the chart could not be shown",
    );
    assert.equal(drawn(host), null);
    assert.equal(embed(host).getAttribute("data-state"), "withdrawn");
    assert.ok(host.textContent.includes(DOCUMENT_EMBED_LABELS.withdrawn));
    assert.ok(host.textContent.includes("Saved chart title"));
    assert.ok(host.textContent.includes(PROSE));
  });
  assert.ok(reads.length > 0);
});

test("while the answer loads, and after it fails, the text reads and the place waits", async () => {
  const reads = chartReader();
  let fail;
  const asked = client(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  await mounted(async (host, show) => {
    const revision = revisionOf(916);
    await show(side(revision));
    const waits = () => {
      assert.ok(host.textContent.includes(PROSE));
      assert.equal(embed(host).getAttribute("data-state"), "unresolved");
      assert.ok(host.textContent.includes(DOCUMENT_EMBED_LABELS.unresolved));
      assert.equal(host.querySelector('[aria-busy="true"]'), null);
    };
    waits();
    await act(async () => fail(new Error("offline")));
    await tick();
    waits();
    await show(side(revision, "Before", { currentMark: "x" }));
    await show(side(revision, "Before", { marks: [] }));
    assert.equal(asked.length, 1, "a rerender does not ask again");
    // A tab change: the side goes away and is drawn anew.
    await show();
    await show(side(revision));
    assert.equal(asked.length, 2, "a side drawn anew asks again");
    waits();
  });
  assert.equal(reads.length, 0);
});

test("a late answer of the revision shown before is never drawn", async () => {
  chartReader();
  const first = revisionOf(917);
  const second = revisionOf(918);
  const pending = new Map();
  const asked = client(
    (id) => new Promise((resolve) => pending.set(id, resolve)),
  );
  await mounted(async (host, show) => {
    await show(side(first));
    await show(side(second));
    assert.equal(asked[0].signal.aborted, true);
    await act(async () => pending.get(first.id)(answer(PINS.old)));
    await tick();
    assert.equal(drawn(host), null);
    await act(async () => pending.get(second.id)(answer(PINS.new)));
    await until(
      () => host.textContent.includes(HEADLINES[PINS.new]),
      "the shown revision's chart",
    );
    assert.doesNotMatch(host.textContent, new RegExp(HEADLINES[PINS.old]));
  });
  assert.equal(asked.length, 2);
});

test("a version with converted charts only, or with no placed chart, asks nothing", async () => {
  const reads = chartReader();
  const asked = client(async () => answer(PINS.old));
  const listed = revisionOf(919, PLACED, {
    convertedCharts: [
      { reference: REF, yaml: chartText("Converted headline") },
    ],
  });
  await mounted(async (host, show) => {
    await show(side(listed), side(revisionOf(920, `# Report\n\n${PROSE}\n`)));
    await until(
      () => host.textContent.includes("Converted headline"),
      "the listed chart",
    );
    assert.equal(drawn(host).getAttribute("data-embed-document"), "");
    assert.ok(!host.textContent.includes(PREVIEW_LABELS.markdownCharts));
  });
  assert.equal(asked.length, 0);
  assert.equal(reads.length, 0);
});

test("only placed charts change: another embed keeps the renderer's own drawing", async () => {
  chartReader();
  client(async () => answer(PINS.old, { directive: 1 }));
  const text = `::diagram{ref=ws/${uuid(930)}}\n\n::chart-asset{ref=${REF}}\n`;
  await mounted(async (host, show) => {
    await show(side(revisionOf(921, text)));
    await until(
      () => host.textContent.includes(HEADLINES[PINS.old]),
      "the chart",
    );
    assert.equal(
      host.querySelectorAll('[data-slot="document-embed"]').length,
      1,
    );
  });
});

/** The chart's directive index as the server counts it (document-resolution.mjs). */
const serverIndex = (text) =>
  parseDocumentBody(text, documentBodyStart(text)).directives.findIndex(
    (directive) => directive.name === "chart-asset",
  );

test("a research document's chart after part front matter is matched and drawn", async () => {
  chartReader();
  // A part's front matter is data: its directive-like line and its code fence are not the body's.
  const text = [
    "---",
    "kind: research",
    "---",
    "",
    "::part{path=concepts/one}",
    "---",
    "type: Concept",
    "note: |",
    `  ::diagram{ref=ws/${uuid(931)}}`,
    "  ```",
    "---",
    "",
    "First.",
    "",
    `::chart-asset{ref=${REF}}`,
    "",
  ].join("\n");
  const directive = serverIndex(text);
  assert.ok(directive >= 0);
  client(async () => answer(PINS.new, { directive }));
  await mounted(async (host, show) => {
    await show(side(revisionOf(922, text)));
    await until(
      () => host.textContent.includes(HEADLINES[PINS.new]),
      "the chart below the part front matter",
    );
    assert.doesNotMatch(host.textContent, /::part/);
    assert.equal(drawn(host).getAttribute("data-embed-document"), CHART);
  });
});

test("a link preview asks for a document's charts, never for a story's or a template's", async () => {
  chartReader();
  const kinds = [
    ["doc", uuid(941)],
    ["story", uuid(942)],
    ["story-template", uuid(943)],
  ];
  for (const [kind, id] of kinds) {
    const asked = [];
    const revision = { ...revisionOf(944), documentId: id };
    configureManaged({
      client: {
        getDocument: async () => ({
          value: {
            id,
            kind,
            title: "Linked",
            folderId: uuid(945),
            headRevisionId: revision.id,
          },
          etag: "1",
        }),
        getRevision: async () => revision,
        documentReferences: async (...call) => {
          asked.push(call);
          return answer(PINS.old);
        },
      },
    });
    await mounted(async (host, show) => {
      await show(h(AtlasAssetPreview, { target: { kind: "document", id } }));
      await until(() => host.textContent.includes(PROSE), `${kind} is drawn`);
      await tick();
      assert.equal(asked.length, kind === "doc" ? 1 : 0, kind);
    });
  }
});
