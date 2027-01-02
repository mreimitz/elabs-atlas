/**
 * DG-593: a request for a chart draws the chart, on the review page's submitted and published
 * tabs (`RevisionBody`) and in the preview of one of its versions. A chart never reaches the
 * diagram compiler: one whose rows are not loaded, or whose text does not read, is a sentence
 * and its exact text.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import { ROWS_NOT_LOADED, TABLE_CHART } from "./helpers/table-chart.mjs";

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

const { RevisionBody } = await load("src/managed/revision-body.tsx");
const { RevisionPreview } = await load("src/managed/revision-preview.tsx");
const { configureManaged } = await load("src/managed/store.ts");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

const { table } = JSON.parse(TABLE_CHART).data;
const OWN_ROWS = JSON.stringify({
  ...JSON.parse(TABLE_CHART),
  data: {
    columns: table.columns,
    rows: [
      ["North", 91],
      ["South", 87],
    ],
  },
});
const UNREADABLE = "chart: 1\ntitle: [";
const CANNOT = "This chart cannot be shown.";

const tick = () => act(() => new Promise((done) => setTimeout(done, 20)));
async function until(condition, what, ms = 30_000) {
  const deadline = Date.now() + ms;
  while (!condition() && Date.now() < deadline) await tick();
  assert.ok(condition(), what);
}

async function mounted(element, run) {
  const host = document.body.appendChild(document.createElement("div"));
  const reactRoot = createRoot(host);
  try {
    await act(async () =>
      reactRoot.render(
        h(ThemeProvider, null, h(TooltipProvider, null, element)),
      ),
    );
    await run(host);
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
}

const body = (yaml) =>
  h(RevisionBody, {
    title: "Orders",
    kind: "chart",
    revision: { yaml, diagnostics: [] },
    placedFrom: { publicationId: uuid(1) },
  });
const drawn = (host) => host.querySelector('[data-part="chart-sheet"]');
const sentence = (host) =>
  host.querySelector('[data-slot="revision-chart-not-drawn"]')?.textContent;
const source = (host) => host.querySelector("pre")?.textContent;
const tabs = (host) =>
  [...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);

test("a chart with its own rows is drawn, and its text is a tab away", async () => {
  await mounted(body(OWN_ROWS), async (host) => {
    await until(() => drawn(host), "the chart is drawn");
    assert.deepEqual(tabs(host), ["Chart", "YAML"]);
    assert.ok(!host.textContent.includes("This revision cannot be drawn."));
    const yaml = [...host.querySelectorAll('[role="tab"]')][1];
    await act(async () => {
      yaml.dispatchEvent(
        new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
      );
    });
    assert.equal(source(host), OWN_ROWS);
  });
});

test("a chart that reads a table says its rows are not loaded and shows its text", async () => {
  const asked = [];
  const before = globalThis.fetch;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    throw new Error("no read expected");
  };
  try {
    await mounted(body(TABLE_CHART), async (host) => {
      await until(() => sentence(host), "the sentence");
      assert.equal(sentence(host), ROWS_NOT_LOADED);
      assert.equal(source(host), TABLE_CHART);
      assert.equal(drawn(host), null);
      assert.deepEqual(asked, []);
    });
  } finally {
    globalThis.fetch = before;
  }
});

test("a text that does not read says so and shows it", async () => {
  await mounted(body(UNREADABLE), async (host) => {
    await until(() => sentence(host), "the sentence");
    assert.equal(sentence(host), CANNOT);
    assert.equal(source(host), UNREADABLE);
    assert.equal(drawn(host), null);
  });
});

test("an old version of a chart is drawn as a chart in its preview", async () => {
  configureManaged({
    client: {
      getRevisionSnapshot: async () => {
        throw new Error("no snapshot");
      },
    },
  });
  for (const bare of [true, false])
    await mounted(
      h(RevisionPreview, {
        documentId: uuid(2),
        revision: {
          id: uuid(3),
          yaml: OWN_ROWS,
          diagnostics: [],
          createdAt: "2027-01-02T10:00:00.000Z",
        },
        name: "Before",
        kind: "chart",
        bare,
      }),
      async (host) => {
        await until(() => drawn(host), `the chart is drawn (bare ${bare})`);
      },
    );
});
