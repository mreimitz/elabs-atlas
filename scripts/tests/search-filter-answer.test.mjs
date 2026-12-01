// DG-482 (owner decision 2026-12-01, "Filter in place"): the Home library filter and the
// explorer's tree filter narrow their list in place, but their matches and their order come
// from the answer the search window reads (`useFindAnswer`, objective find), so the three always
// agree. While that answer is pending or failed the filters have no hits (the loaded titles
// stand in); an answer to an older query is never handed to a newer one. Synthetic client only.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.localStorage = window.localStorage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/search-filter-answer-entry.ts`,
    { server: { fs: { strict: false } } },
  )
).module;
const { act, createElement: h, createRoot } = ui;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hit = (n, title) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  title,
  kind: "diagram",
  folderId: null,
  source: "head",
  titleMatch: true,
  titleRanges: [],
  matches: [],
  tier: 0,
});
const titles = (hits) => hits?.map((one) => one.title) ?? null;

/**
 * Mounts `hook(query, enabled)` (by default `useFilterHits` with `options`); `renders` keeps
 * what every render returned. The view is unmounted when the test ends, failed or not, so a
 * failing test never leaves paging alive.
 */
async function mount(t, first, options, { enabled = true, hook } = {}) {
  const renders = [];
  const use = hook ?? ((query, on) => ui.useFilterHits(query, on, options));
  function Probe({ query, enabled }) {
    const hits = use(query, enabled);
    renders.push({ query, hits });
    return null;
  }
  const host = document.createElement("div");
  const view = createRoot(host);
  const render = (query, enabled = true) =>
    act(async () => view.render(h(Probe, { query, enabled })));
  t.after(() => act(async () => view.unmount()));
  await render(first, enabled);
  return {
    renders,
    get hits() {
      return renders.at(-1).hits;
    },
    render,
  };
}

test("a filter asks the search window's own question and keeps the answer's order", async (t) => {
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      return {
        items: [hit(2, "Lake notes"), hit(1, "Lake"), hit(3, "Old lake")],
        nextCursor: null,
        stage: "all",
      };
    },
  };
  const probe = await mount(t, "  lake ", { client });
  assert.equal(probe.hits, null, "no hits before the answer");
  await act(() => wait(120));
  assert.equal(calls.length, 1);
  const { signal, ...asked } = calls[0];
  assert.ok(signal, "the request can be stopped");
  assert.deepEqual(
    asked,
    ui.findOptions({
      text: "lake",
      titlesOnly: false,
      newestFirst: false,
      literal: false,
    }),
    "the very request the search window sends",
  );
  assert.equal(asked.objective, "find");
  assert.deepEqual(
    titles(probe.hits),
    ["Lake notes", "Lake", "Old lake"],
    "the answer's hits in the answer's order",
  );
});

test("pending or failed: no hits, and an older query's answer never stands for a newer one", async (t) => {
  let answer = async (query) => ({
    items: [hit(1, `${query} one`)],
    nextCursor: null,
  });
  const client = { searchDocuments: (options) => answer(options.query) };
  const probe = await mount(t, "lake", { client });
  await act(() => wait(120));
  assert.deepEqual(titles(probe.hits), ["lake one"]);
  const before = probe.renders.length;
  await probe.render("lakehouse");
  assert.ok(
    probe.renders
      .slice(before)
      .every((one) => one.query !== "lakehouse" || one.hits === null),
    `the "lake" answer is not shown for "lakehouse": ${JSON.stringify(
      probe.renders.slice(before).map((one) => titles(one.hits)),
    )}`,
  );
  await act(() => wait(120));
  assert.deepEqual(titles(probe.hits), ["lakehouse one"]);
  answer = () =>
    Promise.reject(Object.assign(new Error("down"), { status: 503 }));
  await probe.render("lake shore");
  await act(() => wait(120));
  assert.equal(probe.hits, null, "a failed answer leaves the loaded titles");
  await probe.render("");
  assert.equal(probe.hits, null, "no query, no hits");
});

test("a filter that is off asks nothing", async (t) => {
  let asked = 0;
  const client = {
    async searchDocuments() {
      asked += 1;
      return { items: [], nextCursor: null };
    },
  };
  const probe = await mount(t, "lake", { client }, { enabled: false });
  await act(() => wait(120));
  assert.equal(probe.hits, null);
  assert.equal(asked, 0);
});

test("the explorer reads one page; Home reads the answer's pages, at most four, each hit once", async (t) => {
  const pageOf = (calls) => async (options) => {
    calls.push(options);
    const n = calls.length;
    return {
      // A later page repeats a hit of the first: it is listed once.
      items:
        n === 1 ? [hit(1, "Doc 1")] : [hit(n, `Doc ${n}`), hit(1, "Doc 1")],
      // Six pages exist: the cap, not the last page, stops the reading.
      nextCursor: n < 6 ? `c${n}` : null,
    };
  };
  const tree = [];
  const one = await mount(t, "doc", {
    client: { searchDocuments: pageOf(tree) },
  });
  await act(() => wait(200));
  assert.equal(tree.length, 1, "one page: the tree lists at most 50 rows");
  assert.deepEqual(titles(one.hits), ["Doc 1"]);

  // Home's own hook, as its library filter calls it.
  const home = [];
  const homeClient = { searchDocuments: pageOf(home) };
  const four = await mount(t, "doc", undefined, {
    hook: (query, on) => ui.useHomeSearchHits(query, on, homeClient),
  });
  await act(() => wait(300));
  assert.equal(home.length, 4);
  assert.deepEqual(
    home.map((call) => call.cursor),
    [undefined, "c1", "c2", "c3"],
  );
  assert.ok(home.every((call) => call.query === "doc"));
  assert.deepEqual(titles(four.hits), ["Doc 1", "Doc 2", "Doc 3", "Doc 4"]);
});

test("a next page that fails is not asked for without end", async (t) => {
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      if (options.cursor) {
        await wait(5);
        throw new Error("offline");
      }
      return { items: [hit(1, "Doc 1")], nextCursor: "c1" };
    },
  };
  const probe = await mount(t, "doc", { pages: 4, client });
  // Several turns: React draws between them, so an unbounded retry would show.
  for (let i = 0; i < 8; i++) await act(() => wait(50));
  assert.ok(calls.length <= 4, `bounded: ${calls.length} requests`);
  assert.deepEqual(titles(probe.hits), ["Doc 1"], "the first page stays");
});
