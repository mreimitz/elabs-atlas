// DG-284 (RS-24 acceptance A07): remote search waits 150 ms after the last keystroke, and a
// slow answer to an older query never replaces the newer query's results. Synthetic client.
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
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

const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const search = await load("scripts/tests/helpers/workspace-search-entry.ts");
const store = search;
const React = search;
const { createRoot } = search;
const { act } = React;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hit = (id, title) => ({
  id,
  title,
  kind: "diagram",
  folderId: null,
  source: "head",
  titleMatch: true,
  titleRanges: [],
  matches: [],
});

test("the debounce is 150 ms and an older, slower answer never replaces a newer one", async () => {
  assert.equal(search.SEARCH_DEBOUNCE_MS, 150);
  search.resetHostedSearch();
  const asked = [];
  const answers = new Map();
  store.configureManaged({
    client: {
      searchDocuments({ query }) {
        asked.push(query);
        return new Promise((resolve) => answers.set(query, resolve));
      },
    },
  });
  let seen = null;
  function Probe({ query }) {
    seen = search.useHostedSearch(query, true);
    return null;
  }
  const host = document.createElement("div");
  const view = createRoot(host);
  await act(async () =>
    view.render(React.createElement(Probe, { query: "fig" })),
  );
  await act(() => wait(100));
  assert.deepEqual(asked, [], "nothing asked before 150 ms");
  await act(() => wait(80));
  assert.deepEqual(asked, ["fig"]);
  await act(async () =>
    view.render(React.createElement(Probe, { query: "figure 1" })),
  );
  await act(() => wait(180));
  assert.deepEqual(asked, ["fig", "figure 1"]);
  // The newer query answers first, the older one after it.
  await act(async () => {
    answers.get("figure 1")({
      items: [hit("b", "Figure 1")],
      nextCursor: null,
    });
  });
  await act(async () => {
    answers.get("fig")({ items: [hit("a", "Figure 11")], nextCursor: null });
  });
  await act(() => wait(10));
  assert.equal(seen.query, "figure 1");
  assert.deepEqual(
    seen.hits.map((h) => h.title),
    ["Figure 1"],
    "the stale answer is ignored",
  );
  await act(async () => view.unmount());
  search.resetHostedSearch();
});
