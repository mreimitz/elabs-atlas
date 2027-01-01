/**
 * A shared section's asset input: its list says when it was cut, and typing searches the assets,
 * not only the ones listed first (jsdom, over a fake `findAssets`).
 */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, afterEach, test } from "node:test";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "story-studio-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-studio-css" : null),
  load: (id) => (id === "\0story-studio-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());
const { AssetPicker } = await server.ssrLoadModule(
  "/src/story-studio/section-studio.tsx",
);
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const LINE = "Not everything is listed. Type a name to find the rest.";
const asset = (id, title) => ({
  id,
  title,
  type: "image",
  access: "available",
});

let mounted = null;
afterEach(async () => {
  if (!mounted) return;
  await act(async () => mounted.root.unmount());
  mounted.host.remove();
  mounted = null;
});

const wait = (ms = 0) =>
  act(async () => new Promise((done) => setTimeout(done, ms)));

async function open(findAssets, picked = [], value = "") {
  const host = document.createElement("div");
  document.body.append(host);
  mounted = { host, root: createRoot(host) };
  mounted.render = (value) =>
    act(async () =>
      mounted.root.render(
        h(AssetPicker, {
          id: "logo",
          value,
          findAssets,
          disabled: false,
          bad: false,
          describedBy: "logo-hint",
          onPick: (value) => picked.push(value),
        }),
      ),
    );
  await mounted.render(value);
  await act(async () => host.querySelector("[data-asset-picker]").click());
  await wait();
}

const options = () =>
  [...document.querySelectorAll("[cmdk-item]")].map((el) => el.textContent);
const line = () => document.querySelector('[data-slot="list-cut"]');

async function type(text) {
  const input = document.querySelector("[cmdk-input]");
  const set = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    set.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await wait(300);
}

async function press(key) {
  await act(async () => {
    document
      .querySelector("[cmdk-input]")
      .dispatchEvent(
        new window.KeyboardEvent("keydown", { key, bubbles: true }),
      );
  });
  await wait();
}

test("a cut asset list says so, a whole one does not", async () => {
  for (const cut of [true, false]) {
    await open(async () =>
      Object.assign([asset("a1", "Alpha")], cut ? { cut } : {}),
    );
    assert.equal(line().textContent, cut ? LINE : "");
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
    mounted = null;
  }
});

test("the answer for what is typed decides whether the line shows", async () => {
  await open(async (query) => {
    const found = [asset("a1", "Alpha")];
    if (query === "al") return Object.assign(found, { cut: true });
    return query ? found : Object.assign(found, { cut: true });
  });
  await type("al");
  assert.equal(line().textContent, LINE, "a cut search says so");
  await type("alp");
  assert.equal(line().textContent, "", "a whole search says nothing");
});

test("typing searches the assets, so one that was not listed can be found and picked", async () => {
  const asked = [];
  const picked = [];
  await open(async (query) => {
    asked.push(query);
    return query
      ? [asset("z9", "Zulu logo")]
      : Object.assign([asset("a1", "Alpha")], { cut: true });
  }, picked);
  await type("zulu");
  assert.deepEqual(asked, ["", "zulu"]);
  assert.equal(options()[0], "Zulu logo");
  assert.equal(line().textContent, "", "a whole search says nothing of a cut");
  await act(async () => document.querySelector("[cmdk-item]").click());
  assert.deepEqual(picked, ["ws/z9"]);
});

test("a typed ws/ reference that no asset matches is still taken", async () => {
  const picked = [];
  await open(async (query) => (query ? [] : [asset("a1", "Alpha")]), picked);
  await type("ws/elsewhere");
  assert.equal(options().length, 1);
  await act(async () => document.querySelector("[cmdk-item]").click());
  assert.deepEqual(picked, ["ws/elsewhere"]);
});

test("while the search has not answered, Enter takes no name as a reference", async () => {
  const picked = [];
  let answer;
  await open(
    (query) =>
      query
        ? new Promise((done) => (answer = done))
        : Promise.resolve([asset("a1", "Alpha")]),
    picked,
  );
  await type("zulu");
  assert.deepEqual(options(), []);
  assert.equal(document.querySelector("[cmdk-empty]"), null, "nothing said");
  await press("Enter");
  assert.deepEqual(picked, []);
  await act(async () => answer([]));
  assert.equal(options().length, 1, "answered: the typed text is offered");
  await type("ws/zulu");
  assert.equal(options().length, 1, "a reference is offered at once");
  await press("Enter");
  assert.deepEqual(picked, ["ws/zulu"]);
});

test("opened again, the first row is highlighted again", async () => {
  await open(async () => [asset("a1", "Alpha"), asset("b2", "Beta")]);
  const highlighted = () =>
    document.querySelector('[cmdk-item][aria-selected="true"]').textContent;
  await press("ArrowDown");
  assert.equal(highlighted(), "Beta");
  const trigger = mounted.host.querySelector("[data-asset-picker]");
  await act(async () => trigger.click());
  await wait();
  assert.equal(document.querySelector("[cmdk-input]"), null, "closed");
  await act(async () => trigger.click());
  await wait();
  assert.equal(highlighted(), "Alpha");
});

const trigger = () => mounted.host.querySelector("[data-asset-picker]");

test("a picked asset that no list holds shows its title, read by its id", async () => {
  const asked = [];
  const find = Object.assign(async () => [asset("a1", "Alpha")], {
    titleOf: async (id) => {
      asked.push(id);
      return "Zulu logo";
    },
  });
  await open(find, [], "ws/z9");
  assert.deepEqual(asked, ["z9"]);
  assert.equal(trigger().textContent, "Zulu logo");
});

test("two assets with one title each show it, one replacing the other", async () => {
  const find = Object.assign(async () => [], { titleOf: async () => "Logo" });
  await open(find, [], "ws/z9");
  assert.equal(trigger().textContent, "Logo");
  await mounted.render("ws/z8");
  await wait();
  assert.equal(trigger().textContent, "Logo");
});

test("a listed asset is not read again", async () => {
  const asked = [];
  const find = Object.assign(async () => [asset("a1", "Alpha")], {
    titleOf: async (id) => (asked.push(id), "Other"),
  });
  await open(find, [], "ws/a1");
  assert.deepEqual(asked, []);
  assert.equal(trigger().textContent, "Alpha");
});

test("the finder reads a title the person may read, and no other", async () => {
  const { studioAssetFinder } = await server.ssrLoadModule(
    "/src/managed/story-section-library.ts",
  );
  const refused = async () => {
    throw Object.assign(new Error("not found"), { status: 404 });
  };
  const finder = studioAssetFinder({
    getDocument: async (id) =>
      id === "draft" ? { value: { title: "Draft title" } } : refused(),
    getPublishedDocument: async (id) =>
      id === "published"
        ? { document: { title: "Published title" } }
        : refused(),
  });
  const { signal } = new AbortController();
  assert.equal(await finder.titleOf("draft", signal), "Draft title");
  assert.equal(await finder.titleOf("published", signal), "Published title");
  assert.equal(await finder.titleOf("restricted", signal), null);
  // A refused or missing asset keeps showing its reference.
  await open(
    Object.assign(async () => [], { titleOf: finder.titleOf }),
    [],
    "ws/restricted",
  );
  assert.equal(trigger().textContent, "ws/restricted");
});
