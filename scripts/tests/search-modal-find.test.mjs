// DG-482 (RS-38 contract 4 section 12): the search modal asks the server once per question
// (objective find, the route's default, never a separate jump request), 60 ms after the last
// key; a newer question stops the older request and its late answer is never drawn; "Titles
// only" and "Newest first" ask again, nothing else does; a failure says how and Try again asks
// again. Synthetic client only.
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
    `${root}scripts/tests/helpers/search-modal-find-entry.ts`,
    {
      server: { fs: { strict: false } },
    },
  )
).module;
const { act, createElement: h, createRoot } = ui;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hit = (n, title) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  title,
  kind: "doc",
  tier: 0,
});
const request = (text, extra = {}) => ({
  text,
  titlesOnly: false,
  newestFirst: false,
  literal: false,
  ...extra,
});

async function mount(client, first) {
  let seen = null;
  function Probe({ value }) {
    seen = ui.useFindAnswer(value.request, value.enabled ?? true, client);
    return null;
  }
  const host = document.createElement("div");
  const view = createRoot(host);
  const render = (value) => act(async () => view.render(h(Probe, { value })));
  await render(first);
  return {
    get seen() {
      return seen;
    },
    render,
    unmount: () => act(async () => view.unmount()),
  };
}

test("one request per question, 60 ms after the last key, objective find", async () => {
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      return { items: [hit(1, "Orders")], nextCursor: null, stage: "all" };
    },
  };
  assert.equal(ui.FIND_DEBOUNCE_MS, 60);
  const probe = await mount(client, { request: request("o") });
  await probe.render({ request: request("or") });
  await probe.render({ request: request("ord") });
  await act(() => wait(20));
  assert.equal(calls.length, 0, "nothing is sent while keys keep coming");
  await act(() => wait(120));
  assert.equal(calls.length, 1, "one request for the question that stayed");
  assert.equal(calls[0].query, "ord");
  assert.equal(calls[0].typing, true);
  assert.equal(calls[0].objective, "find");
  assert.ok(!calls[0].titleOnly, "the whole search, not a second title search");
  assert.equal(probe.seen.answer.items[0].title, "Orders");
  assert.equal(probe.seen.text, "ord");
  assert.equal(probe.seen.pending, false);
  await probe.unmount();
});

test("a newer question stops the older request and its late answer is never drawn", async () => {
  const signals = [];
  const release = [];
  const client = {
    searchDocuments(options) {
      signals.push(options.signal);
      return new Promise((resolve, reject) => {
        options.signal.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
        release.push(() =>
          resolve({
            items: [hit(signals.length, options.query)],
            nextCursor: null,
          }),
        );
      });
    },
  };
  const probe = await mount(client, { request: request("first") });
  await act(() => wait(120));
  assert.equal(signals.length, 1);
  await probe.render({ request: request("second") });
  assert.equal(signals[0].aborted, true, "the older request was cancelled");
  await act(() => wait(120));
  assert.equal(signals.length, 2);
  release[1]();
  await act(() => wait(10));
  assert.equal(probe.seen.text, "second");
  assert.equal(
    probe.seen.failure,
    undefined,
    "a cancelled request is no failure",
  );
  await probe.unmount();
});

test("while the next answer is awaited the previous one stays", async () => {
  const gates = [];
  const client = {
    searchDocuments(options) {
      return new Promise((resolve) =>
        gates.push(() =>
          resolve({
            items: [hit(gates.length, options.query)],
            nextCursor: null,
          }),
        ),
      );
    },
  };
  const probe = await mount(client, { request: request("alpha") });
  await act(() => wait(120));
  gates[0]();
  await act(() => wait(10));
  await probe.render({ request: request("alphabet") });
  assert.equal(probe.seen.pending, true);
  assert.equal(probe.seen.answer.items[0].title, "alpha", "still the old rows");
  assert.equal(
    probe.seen.text,
    "alpha",
    "named as the answer to the old question",
  );
  await probe.unmount();
});

test("Titles only, Newest first and the literal question ask again; an unchanged request does not", async () => {
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      return { items: [], nextCursor: null };
    },
  };
  const probe = await mount(client, { request: request("orders") });
  await act(() => wait(120));
  await probe.render({ request: request("orders") });
  await act(() => wait(120));
  assert.equal(calls.length, 1, "the same request is not sent twice");
  await probe.render({ request: request("orders", { titlesOnly: true }) });
  await act(() => wait(120));
  assert.equal(calls[1].titleOnly, true);
  await probe.render({ request: request("orders", { newestFirst: true }) });
  await act(() => wait(120));
  assert.equal(calls[2].sort, "updated");
  assert.ok(!calls[2].titleOnly);
  await probe.render({ request: request("orders", { literal: true }) });
  await act(() => wait(120));
  assert.equal(calls[3].literal, true);
  assert.equal(calls.length, 4);
  await probe.unmount();
});

test("an empty or disabled question sends nothing", async () => {
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      return { items: [], nextCursor: null };
    },
  };
  const probe = await mount(client, { request: request("   ") });
  await probe.render({ request: request("orders"), enabled: false });
  await act(() => wait(150));
  assert.equal(calls.length, 0);
  assert.equal(probe.seen.answer, null);
  await probe.unmount();
});

test("a failed search says whether the server is unavailable, and Try again asks again", async () => {
  let fail = Object.assign(new Error("down"), { status: 503 });
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      if (fail) throw fail;
      return { items: [hit(1, "Orders")], nextCursor: null };
    },
  };
  const probe = await mount(client, { request: request("orders") });
  await act(() => wait(150));
  assert.equal(probe.seen.failure, "unavailable");
  fail = Object.assign(new Error("bad"), { status: 400 });
  await act(async () => probe.seen.retry());
  await act(() => wait(150));
  assert.equal(probe.seen.failure, "failed");
  fail = null;
  await act(async () => probe.seen.retry());
  await act(() => wait(150));
  assert.equal(probe.seen.failure, undefined);
  assert.equal(probe.seen.answer.items.length, 1);
  assert.equal(calls.length, 3);
  await probe.unmount();
});

test("Show more reads the next page with the same question and appends it once", async () => {
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      return options.cursor
        ? { items: [hit(1, "Orders"), hit(2, "Orders two")], nextCursor: null }
        : { items: [hit(1, "Orders")], nextCursor: "c1" };
    },
  };
  const probe = await mount(client, { request: request("orders") });
  await act(() => wait(150));
  assert.equal(probe.seen.hasMore, true);
  await act(async () => probe.seen.loadMore());
  await act(() => wait(20));
  assert.equal(calls[1].cursor, "c1");
  assert.equal(calls[1].query, "orders");
  assert.deepEqual(
    probe.seen.answer.items.map((item) => item.title),
    ["Orders", "Orders two"],
  );
  assert.equal(probe.seen.hasMore, false);
  await probe.unmount();
});
