/**
 * DG-289: the story route (`src/story-player/page/story-route.tsx`) mounted in jsdom over a
 * stubbed `fetch`. The manifest's scenes are placeholders, so the scene sources read nothing
 * and every scene draws the placeholder card.
 *
 * - A `hashchange` (a link, Back, an edited address) moves the open story to the scene it names:
 *   the route keys the page on `useHashJumps`, so the session reopens at the new hash. The page's
 *   own `history.replaceState` fires no `hashchange` and keeps the session.
 * - A recheck that finds the story lost (403 or 404) ends the page in the route's error panel, and no
 *   scene of the story is left in the document.
 */
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.CSS ??= {
  escape: (value) => value.replace(/["\\]/g, "\\$&"),
  supports: () => false,
};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
// Vite's module runner cannot transform a stylesheet: a `.css` import loads as an empty module.
const noCss = {
  name: "story-route-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-route-css" : null),
  load: (id) => (id === "\0story-route-css" ? "export default '';" : null),
};
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [noCss],
    })
  ).module;
const { StoryRoute, STORY_ROUTE_LABELS } = await load(
  "src/story-player/page/story-route.tsx",
);
const { MANIFEST_RECHECK_MS } = await load("src/story-player/navigation.ts");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const ID = "11111111-1111-4111-8111-111111111111";
const FALLBACK = { "s-a": "First scene text", "s-b": "Second scene text" };
const MANIFEST = {
  story: ID,
  title: "A story",
  revisionId: "rev-1",
  scenes: [
    { id: "s-a", status: "restricted", fallback: FALLBACK["s-a"] },
    { id: "s-b", status: "restricted", fallback: FALLBACK["s-b"] },
  ],
  routes: [
    { id: "rt-main", title: "Main", default: true, stops: ["s-a", "s-b"] },
  ],
  connections: [],
  sections: [],
};

/** The manifest route answers `answer()`; every other address is a test failure. */
let answer = () => ({ status: 200, body: MANIFEST });
const reads = [];
globalThis.fetch = window.fetch = async (url) => {
  const address = String(url);
  if (!address.startsWith(`/api/v1/stories/${ID}/manifest`))
    throw new Error(`unexpected fetch ${address}`);
  reads.push(address);
  const { status, body } = answer(address);
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
};

const tick = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
/** Settles React and the session until `ready()` holds; at most 200 turns. */
async function until(ready, what) {
  for (let turn = 0; turn < 200; turn++) {
    if (ready()) return;
    await tick();
  }
  assert.fail(`never reached: ${what}`);
}
const shown = () =>
  [...document.querySelectorAll("section[data-story-stage]")].filter(
    (section) => !section.hidden,
  );

/** Mounts the route at `#story/<id>/<at>` on a fresh session store; `unmount` removes it all. */
async function render(at) {
  window.sessionStorage.clear();
  reads.length = 0;
  window.history.replaceState(null, "", `#story/${ID}/${at}`);
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  await act(async () =>
    tree.render(
      h(
        ThemeProvider,
        { storageKey: null, motionStorageKey: null },
        h(StoryRoute, { route: { kind: "story", id: ID, at } }),
      ),
    ),
  );
  return {
    host,
    async unmount() {
      await act(async () => tree.unmount());
      host.remove();
    },
  };
}

test("a link to another scene moves the open story; the page's own replaceState keeps the session", async () => {
  answer = () => ({ status: 200, body: MANIFEST });
  const page = await render("s-a");
  try {
    await until(
      () => shown().length === 1 && shown()[0].dataset.scene === "s-a",
      "scene A on the stage",
    );
    const sceneA = shown()[0];

    window.location.hash = `#story/${ID}/s-b`;
    await until(
      () => shown().length === 1 && shown()[0].dataset.scene === "s-b",
      "scene B on the stage after the hash changed",
    );
    assert.equal(sceneA.isConnected, false, "the old session's stage is gone");
    const sceneB = shown()[0];
    assert.match(sceneB.textContent, new RegExp(FALLBACK["s-b"]));

    // The page keeps the address with replaceState; that is no jump and must not reopen.
    window.history.replaceState(null, "", `#story/${ID}/s-a`);
    for (let turn = 0; turn < 10; turn++) await tick();
    assert.equal(sceneB.isConnected, true, "the same session keeps its stage");
    assert.deepEqual(
      shown().map((section) => section.dataset.scene),
      ["s-b"],
    );
    assert.equal(reads.length, 1, "a jump reopens the page, not the manifest");
  } finally {
    await page.unmount();
  }
});

for (const lostStatus of [403, 404])
  test(`a recheck that finds the story lost (${lostStatus}) ends the page in the error panel`, async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.now() });
    answer = () => ({ status: 200, body: MANIFEST });
    const page = await render("s-a");
    const { host } = page;
    try {
      await until(
        () =>
          shown().length === 1 &&
          host.querySelector('[data-story-control="continue"]'),
        "the page open on scene A",
      );
      answer = () => ({
        status: lostStatus,
        body: {
          error: { code: "forbidden", message: "You cannot read this story." },
          requestId: "req-1",
        },
      });
      // The recheck is overdue; the reader's next step re-reads the manifest.
      mock.timers.tick(MANIFEST_RECHECK_MS);
      await act(async () =>
        host
          .querySelector('[data-story-control="continue"]')
          .dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
      );
      await until(
        () =>
          host.querySelector('[data-slot="story-route"][data-state="failed"]'),
        "the route's error panel",
      );
      assert.equal(reads.length, 2, "the step's recheck read the manifest");
      assert.match(host.textContent, new RegExp(STORY_ROUTE_LABELS.lost));
      assert.equal(host.querySelector("[data-story-stage]"), null);
      assert.equal(host.querySelector('[data-slot="story-page"]'), null);
      for (const text of Object.values(FALLBACK))
        assert.ok(!host.textContent.includes(text), `${text} is gone`);
    } finally {
      await page.unmount();
      mock.timers.reset();
    }
  });

test("an author's unpublished story opens through the draft view and the recheck keeps that view", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  answer = (address) =>
    address.includes("view=revision-live")
      ? { status: 200, body: MANIFEST }
      : {
          status: 404,
          body: { error: { code: "not-found", message: "Not found." } },
        };
  const page = await render("s-a");
  const { host } = page;
  try {
    await until(
      () =>
        shown().length === 1 &&
        host.querySelector('[data-story-control="continue"]'),
      "the draft open on scene A",
    );
    assert.equal(reads.length, 2);
    assert.ok(
      !reads[0].includes("view="),
      "the published story is asked first",
    );
    assert.ok(reads[1].includes("view=revision-live"));
    mock.timers.tick(MANIFEST_RECHECK_MS);
    await act(async () =>
      host
        .querySelector('[data-story-control="continue"]')
        .dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
    );
    await until(() => reads.length === 3, "the recheck read");
    assert.ok(
      reads[2].includes("view=revision-live"),
      "the recheck asks the view that opened the story",
    );
    assert.equal(
      host.querySelector('[data-slot="story-route"][data-state="failed"]'),
      null,
    );
  } finally {
    await page.unmount();
    mock.timers.reset();
  }
});
