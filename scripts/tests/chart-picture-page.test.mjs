/**
 * DG-560: the page the render service photographs for an assistant's picture of a chart. The
 * server writes the address and the page reads it, so both are held against each other here; then
 * the page itself: what it reads, when it says it is ready, and what it says when it cannot draw.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-picture-page.test.mjs
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import {
  CHART_PICTURE_THEMES,
  CHART_PICTURE_WIDTHS,
  chartPicturePageUrl,
} from "../../server/managed/story-exports.mjs";
import { loadSource } from "./helpers/chart-sheet-mount.mjs";
import { ROWS_NOT_LOADED, TABLE_CHART } from "./helpers/table-chart.mjs";

// The page draws outside a test's `act`.
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const CHART = "11111111-1111-4111-8111-111111111111";
const REVISION = "22222222-2222-4222-8222-222222222222";
const PUBLICATION = "33333333-3333-4333-8333-333333333333";
const SOURCE = JSON.stringify({
  chart: 1,
  title: "Orders on time",
  form: "line",
  data: {
    columns: [
      { key: "month", label: "Month", type: "date" },
      { key: "share", label: "Share", type: "number", unit: "%" },
    ],
    rows: [
      ["2026-01", 91],
      ["2026-02", 92],
      ["2026-03", 93.5],
    ],
  },
  encoding: { x: "month", y: ["share"] },
  text: { headline: { text: "Deliveries recovered" } },
  parts: [{ id: "chart", kind: "chart", width: "full" }],
});

const { parseRoute, setManagedRoutes, toHash } = await loadSource(
  "src/routes/use-hash.ts",
);
const { ChartPictureRoute } = await loadSource(
  "src/managed/charts/chart-picture-route.tsx",
);

const signal = () => document.documentElement.dataset;
const pages = () => [...document.querySelectorAll("[data-render-page]")];

/** A client that answers the one read it is given and records every read asked of it. */
function reader(answer) {
  const reads = [];
  const take = async (...read) => {
    reads.push(read);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return {
    reads,
    getRevision: async (id, revision) => ({
      yaml: await take("revision", id, revision),
    }),
    getPublicationSnapshot: async (id) => ({
      snapshot: { root: { yaml: await take("publication", id) } },
    }),
  };
}

let left = () => {};
afterEach(() => left());

/** Mounts the page; `left` takes it down again. */
function open(address, client) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let open = true;
  left = () => {
    if (!open) return;
    open = false;
    root.unmount();
    host.remove();
  };
  root.render(h(ChartPictureRoute, { address, client }));
}

async function until(done, what) {
  for (let tries = 0; tries < 400; tries += 1) {
    if (done()) return;
    await new Promise((next) => setTimeout(next, 25));
  }
  assert.fail(`waited too long for ${what}`);
}
const settled = () =>
  until(
    () => ["ready", "failed"].includes(signal().renderState),
    "the render signal",
  );

test("the page reads every address the server writes, and writes it the same", () => {
  setManagedRoutes(true);
  for (const version of [
    { revisionId: REVISION },
    { publicationId: PUBLICATION },
  ])
    for (const width of Object.keys(CHART_PICTURE_WIDTHS))
      for (const theme of CHART_PICTURE_THEMES) {
        const url = chartPicturePageUrl(CHART, { ...version, width, theme });
        const hash = url.slice(1);
        const route = parseRoute(hash);
        assert.deepEqual(route, {
          kind: "chart-picture",
          id: CHART,
          ...(version.revisionId
            ? { revision: REVISION }
            : { publication: PUBLICATION }),
          width,
          theme,
        });
        assert.equal(toHash(route), hash);
      }
});

test("an address that names no single version, width or theme is no picture page", () => {
  setManagedRoutes(true);
  const good = `#chart/${CHART}&revision=${REVISION}&width=full&theme=light`;
  assert.equal(parseRoute(good).kind, "chart-picture");
  for (const bad of [
    `#chart/${CHART}`,
    `#chart/${CHART}&width=full&theme=light`,
    `#chart/${CHART}&revision=${REVISION}&publication=${PUBLICATION}&width=full&theme=light`,
    `#chart/${CHART}&revision=head&width=full&theme=light`,
    `#chart/orders&revision=${REVISION}&width=full&theme=light`,
    `#chart/${CHART}&revision=${REVISION}&width=wide&theme=light`,
    `#chart/${CHART}&revision=${REVISION}&width=full&theme=sepia`,
    `${good}&extra=1`,
  ])
    assert.notEqual(parseRoute(bad).kind, "chart-picture", bad);
  setManagedRoutes(false);
  assert.notEqual(parseRoute(good).kind, "chart-picture", "without a session");
  setManagedRoutes(true);
});

test("the page reads only the version it names and offers one finished drawing", async () => {
  for (const [version, read, width, theme] of [
    [{ revision: REVISION }, ["revision", CHART, REVISION], "column", "dark"],
    [
      { publication: PUBLICATION },
      ["publication", PUBLICATION],
      "phone",
      "light",
    ],
  ]) {
    const client = reader(SOURCE);
    open({ id: CHART, ...version, width, theme }, client);
    await until(() => signal().renderState === "loading", "the loading signal");
    assert.equal(pages().length, 0, "no page to photograph while it draws");
    await settled();
    assert.equal(signal().renderState, "ready", signal().renderError);
    assert.deepEqual(client.reads, [read]);
    const [page, ...others] = pages();
    assert.equal(others.length, 0);
    assert.equal(page.dataset.renderPage, "0");
    assert.equal(page.dataset.scene, "chart");
    assert.equal(page.dataset.renderKind, "slide");
    assert.match(page.textContent, /Deliveries recovered/);
    assert.equal(page.querySelectorAll('[data-part$="-loading"]').length, 0);
    const stage = page.closest("[data-color-scheme]");
    assert.equal(stage.dataset.colorScheme, theme);
    assert.equal(stage.style.width, `${CHART_PICTURE_WIDTHS[width]}px`);
    left();
    await until(() => pages().length === 0, "the drawing to go");
    assert.equal(signal().renderState, undefined, "no stale ready");
  }
});

test("a refused read and a broken chart fail the job and say why on the page", async () => {
  const refused = Object.assign(new Error("This chart was not found."), {
    status: 404,
  });
  for (const [answer, code, words] of [
    [refused, "http-404", /^This chart was not found\.$/],
    ["chart: 1\nform: pie-in-the-sky\n", "failed", /\S/],
  ]) {
    open(
      { id: CHART, revision: REVISION, width: "full", theme: "light" },
      reader(answer),
    );
    await settled();
    assert.equal(signal().renderState, "failed");
    assert.equal(signal().renderError, code);
    await until(() => document.querySelector('[role="alert"]'), "the message");
    assert.match(document.querySelector('[role="alert"]').textContent, words);
    assert.equal(pages().length, 0, "nothing to photograph");
    left();
    assert.equal(signal().renderState, undefined);
    assert.equal(signal().renderError, undefined);
  }
});

test("a page left while it reads never reports ready", async () => {
  let answer;
  const client = {
    getRevision: () =>
      new Promise((resolve) => {
        answer = () => resolve({ yaml: SOURCE });
      }),
  };
  open(
    { id: CHART, revision: REVISION, width: "full", theme: "light" },
    client,
  );
  await until(() => answer, "the read");
  left();
  answer();
  await new Promise((next) => setTimeout(next, 300));
  assert.equal(signal().renderState, undefined);
  assert.equal(
    document.querySelectorAll('[data-part="chart-export"]').length,
    0,
    "nothing is drawn any more",
  );
  assert.equal(pages().length, 0);
});

test("a chart that reads a table is a finished picture of the sentence that says so", async () => {
  open(
    { id: CHART, revision: REVISION, width: "column", theme: "dark" },
    reader(TABLE_CHART),
  );
  await settled();
  assert.equal(signal().renderState, "ready", signal().renderError);
  const [page, ...others] = pages();
  assert.equal(others.length, 0);
  assert.equal(page.textContent, ROWS_NOT_LOADED);
  assert.equal(page.dataset.colorScheme, "dark");
  assert.equal(page.style.width, `${CHART_PICTURE_WIDTHS.column}px`);
  assert.equal(document.querySelector('[role="alert"]'), null);
});

test("the sentence page waits for the fonts, and one left meanwhile is never ready", async () => {
  const pause = () => new Promise((next) => setTimeout(next, 50));
  try {
    for (const leave of [false, true]) {
      let come;
      Object.defineProperty(document, "fonts", {
        configurable: true,
        value: { ready: new Promise((resolve) => (come = resolve)) },
      });
      open(
        { id: CHART, revision: REVISION, width: "full", theme: "light" },
        reader(TABLE_CHART),
      );
      await until(() => pages().length === 1, "the sentence");
      await pause();
      assert.equal(signal().renderState, "loading");
      if (leave) left();
      come();
      await pause();
      assert.equal(signal().renderState, leave ? undefined : "ready");
      left();
    }
  } finally {
    delete document.fonts;
  }
});
