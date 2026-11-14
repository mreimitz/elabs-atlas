// DG-284 (owner decision Q7, RS-24 acceptance A06/A07): the palette reads every title hit
// through the server's title-only search, so a document whose title holds the query is listed
// even when the whole search stopped at its page cap; a failed search says how it failed and
// asks again; a comment row names its author for the shared avatar. Synthetic client only.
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

const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/palette-title-search-entry.ts`,
    { server: { fs: { strict: false } } },
  )
).module;
const { act, createElement: h, createRoot } = ui;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hit = (n, title, titleMatch = true) => ({
  id: id(n),
  title,
  kind: "diagram",
  folderId: null,
  source: "head",
  titleMatch,
  titleRanges: [],
  matches: titleMatch
    ? []
    : [{ field: "description", text: "orders flow here", ranges: [] }],
});
/** No areas: the palette's own loads fail quietly, as for a person with nothing listed. */
const noAreas = {
  personal: async () => {
    throw new Error("no area");
  },
  sharedFolders: async () => {
    throw new Error("no area");
  },
};
const empty = (calls) => ({
  async searchDocuments(options) {
    calls.push(options);
    return { items: [], nextCursor: null };
  },
});

async function mount(hook, props) {
  let seen = null;
  function Probe({ value }) {
    seen = Array.isArray(value) ? hook(...value) : hook(value);
    return null;
  }
  const host = document.createElement("div");
  const view = createRoot(host);
  await act(async () => view.render(h(Probe, { value: props })));
  return {
    get seen() {
      return seen;
    },
    unmount: () => act(async () => view.unmount()),
  };
}

test("Q7: a title hit past the whole search's page cap is still one of the palette's documents", async () => {
  ui.resetHostedSearch();
  const calls = [];
  ui.configureManaged({
    source: noAreas,
    client: {
      async searchDocuments(options) {
        calls.push(options);
        if (options.titleOnly)
          return { items: [hit(9000, "Orders map")], nextCursor: null };
        // Content hits in id order, more pages than the whole search reads.
        const page = calls.filter((c) => !c.titleOnly).length;
        return {
          items: Array.from({ length: 50 }, (_, n) =>
            hit(page * 100 + n, `Note ${page}-${n}`, false),
          ),
          nextCursor: `c${page}`,
        };
      },
    },
  });
  const probe = await mount(ui.useHostedPaletteDocuments, {
    enabled: true,
    open: true,
    query: "orders",
    exclude: new Set(),
  });
  await act(() => wait(250));
  const titles = probe.seen.map((doc) => doc.title);
  assert.ok(
    titles.includes("Orders map"),
    "the title hit the capped whole search never reached is listed",
  );
  assert.equal(new Set(probe.seen.map((doc) => doc.id)).size, titles.length);
  const whole = calls.filter((c) => !("titleOnly" in c));
  const byTitle = calls.filter((c) => c.titleOnly === true);
  assert.equal(
    whole.length,
    ui.SEARCH_MAX_PAGES,
    "the whole search is bounded as before",
  );
  assert.equal(byTitle.length, 1);
  assert.equal(calls.length, whole.length + byTitle.length);
  await probe.unmount();
  ui.resetHostedSearch();
});

test("Q7: the title search pages with titleOnly to its own bound and is cached apart", async () => {
  ui.resetHostedSearch();
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      return {
        items: [hit(calls.length, `Orders ${calls.length}`)],
        nextCursor: `c${calls.length}`,
      };
    },
  };
  const titles = await ui.searchHostedTitles(client, "orders");
  assert.equal(calls.length, ui.TITLE_MAX_PAGES);
  assert.ok(calls.every((c) => c.titleOnly === true && c.query === "orders"));
  assert.equal(titles.complete, false);
  calls.length = 0;
  await ui.searchHosted(client, "orders");
  assert.ok(
    calls.every((c) => !("titleOnly" in c)),
    "the whole search sends no titleOnly",
  );
  // Same query, both searches: two requests, one of them title-only.
  calls.length = 0;
  const a = ui.shareSearch("lake", empty(calls));
  const b = ui.shareTitleSearch("lake", empty(calls));
  await Promise.all([a.result, b.result]);
  assert.deepEqual(
    calls.map((c) => c.titleOnly === true),
    [false, true],
  );
  a.release();
  b.release();
  // Merged: title hits first, each id once, the whole search's comments.
  const merged = ui.mergeTitleHits(
    { hits: [hit(2, "B")], comments: [], complete: true },
    { hits: [hit(1, "A"), hit(2, "B")], comments: ["c"], complete: false },
  );
  assert.deepEqual(
    merged.hits.map((x) => x.title),
    ["B", "A"],
  );
  assert.deepEqual(merged.comments, ["c"]);
  assert.equal(merged.complete, false);
  ui.resetHostedSearch();
});

test("a failed search says whether the server is unavailable, and Try again asks again", async () => {
  ui.resetHostedSearch();
  let answer = () =>
    Promise.reject(Object.assign(new Error("down"), { status: 503 }));
  const asked = [];
  ui.configureManaged({
    source: noAreas,
    client: {
      searchDocuments(options) {
        asked.push(options.query);
        return answer();
      },
    },
  });
  const probe = await mount(ui.useHostedSearch, ["lake", true]);
  await act(() => wait(220));
  assert.equal(probe.seen.error, true);
  assert.equal(probe.seen.failure, "unavailable");
  assert.equal(probe.seen.pending, false);
  answer = () => Promise.reject(new Error("offline"));
  await act(async () => probe.seen.retry());
  assert.equal(probe.seen.pending, true, "asking again shows as pending");
  await act(() => wait(220));
  assert.equal(probe.seen.failure, "failed");
  answer = async () => ({ items: [hit(1, "Lake")], nextCursor: null });
  await act(async () => probe.seen.retry());
  await act(() => wait(220));
  assert.equal(probe.seen.error, false);
  assert.equal(probe.seen.failure, undefined);
  assert.deepEqual(
    probe.seen.hits.map((x) => x.title),
    ["Lake"],
  );
  assert.deepEqual(
    asked,
    ["lake", "lake", "lake"],
    "a failure is never cached",
  );
  await probe.unmount();
  ui.resetHostedSearch();
});

test("while a newer query is answered, an older answer's hits are not its matches", async () => {
  ui.resetHostedSearch();
  ui.configureManaged({
    source: noAreas,
    client: {
      searchDocuments(options) {
        // The first query answers at once; the newer one is still being answered.
        return options.query === "orders"
          ? Promise.resolve({
              items: [hit(11, "Note A", false)],
              nextCursor: null,
            })
          : new Promise(() => {});
      },
    },
  });
  let seen = null;
  function Probe({ query }) {
    seen = ui.useHostedPaletteDocuments({
      enabled: true,
      open: true,
      query,
      exclude: new Set(),
    });
    return null;
  }
  const view = createRoot(document.createElement("div"));
  await act(async () => view.render(h(Probe, { query: "orders" })));
  await act(() => wait(250));
  const note = () => seen.find((doc) => doc.title === "Note A");
  assert.ok(note()?.match, "the answer's content hit is the server's match");
  await act(async () => view.render(h(Probe, { query: "inkqhz" })));
  await act(() => wait(250));
  assert.equal(
    note()?.match,
    undefined,
    "the older answer's hit is no match of the query still being answered",
  );
  await act(async () => view.unmount());
  ui.resetHostedSearch();
});

test("a comment thread from an older query's answer is listed only by the palette's own filter", () => {
  const thread = {
    threadId: id(202),
    entryId: id(302),
    documentId: id(8),
    documentTitle: "Lakehouse",
    documentKind: "diagram",
    anchorLabel: null,
    status: "open",
    author: null,
    snippet: "The prod endpoint is slow.",
    createdAt: "2026-10-26T10:00:00.000Z",
  };
  assert.equal(ui.commentEntry(thread, () => {}).matched, true);
  assert.equal(ui.commentEntry(thread, () => {}, false).matched, false);
});

test("a comment row carries its author for the shared avatar; an unknown author has none", () => {
  const comment = (author) => ({
    threadId: id(201),
    entryId: id(301),
    documentId: id(7),
    documentTitle: "Lakehouse",
    documentKind: "diagram",
    anchorLabel: null,
    status: "open",
    author,
    snippet: "The prod endpoint is slow.",
    createdAt: "2026-10-26T10:00:00.000Z",
  });
  const entry = ui.commentEntry(
    comment({ id: id(400), displayName: "Eve", markerColor: 0 }),
    () => {},
  );
  assert.deepEqual(entry.person, { id: id(400), name: "Eve" });
  assert.equal(ui.commentEntry(comment(null), () => {}).person, undefined);
});
