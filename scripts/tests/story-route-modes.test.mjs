/**
 * DG-291, DG-292, DG-296: the hosted story route (`src/story-player/page/story-route.tsx`) with
 * the app's mode surfaces (`HOSTED_STORY_MODES`, `story-modes.tsx`), mounted in jsdom over a
 * stubbed `fetch`, as `src/app.tsx` mounts it. The manifest's scenes are placeholders, so the
 * scene sources read nothing and every scene draws the placeholder card.
 *
 * - `#story/<id>/<scene>&present` shows the presenter view (not the story page's own strip),
 *   reads the manifest with `mode=present`, and "Open audience window" opens
 *   `#story/<id>&present=audience` on the same origin, in its own popup window sized to the
 *   screen, with `noopener`. The presenter offers no follow-up (owner ruling 2026-11-22,
 *   DG-412): the reader's More menu starts one.
 * - `#story/<id>&present=audience` shows the audience window over its own `mode=explore` read
 *   (no presenter notes), and its own "unavailable" state when that read is refused.
 * - `#story/<id>` shows the Explore opening; `#story/<id>/<scene>` the Explore scene with one
 *   control strip.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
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
// Shared resize handles attach DOM listeners with an abort signal from the same realm.
globalThis.AbortController = window.AbortController;
globalThis.AbortSignal = window.AbortSignal;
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
// jsdom has no IntersectionObserver; nothing here comes near the viewport, so the Explore
// opening's scene pictures stay unasked (a browser asks the thumbnail service once they do).
globalThis.IntersectionObserver ??= class {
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
window.HTMLElement.prototype.scrollIntoView ??= () => undefined;
// Node's BroadcastChannel dispatches a Node `MessageEvent`, which jsdom's `Event` global
// rejects; this stand-in delivers to every other channel of the same name, asynchronously and
// cloned, as the browser does between a presenter tab and its audience window.
const channels = new Map();
/** Every message posted on a channel, in order. */
const posted = [];
class SameContextChannel {
  constructor(name) {
    this.name = name;
    this.onmessage = null;
    if (!channels.has(name)) channels.set(name, new Set());
    channels.get(name).add(this);
  }
  postMessage(message) {
    posted.push(message);
    for (const other of channels.get(this.name) ?? []) {
      if (other === this) continue;
      const data = structuredClone(message);
      setTimeout(() => other.onmessage?.({ data }), 0);
    }
  }
  close() {
    channels.get(this.name)?.delete(this);
  }
}
globalThis.BroadcastChannel = window.BroadcastChannel = SameContextChannel;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const {
  act,
  createElement: h,
  useEffect,
  useState,
  StrictMode,
  Fragment,
} = await import("react");
const { createRoot } = await import("react-dom/client");
const { ssrTestServer } = await import("./helpers/vite-server.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
// Vite cannot transform a stylesheet here: a `.css` import loads as an empty module.
const noCss = {
  name: "story-route-modes-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-route-modes-css" : null),
  load: (id) =>
    id === "\0story-route-modes-css" ? "export default '';" : null,
};
// A server that stays open for the whole file: the modes import parts of the app on demand.
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());
const {
  StoryRoute,
  HOSTED_STORY_MODES,
  GateSessionProvider,
  useStudioHref,
  StoryRehearseItem,
  StoryAutoplayItem,
  FileMenu,
  TooltipProvider,
} = await server.ssrLoadModule(
  "/scripts/tests/helpers/story-route-modes-entry.ts",
);
const { documentBody, managedSession } =
  await import("./helpers/managed-ui-fixtures.mjs");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const ID = "11111111-1111-4111-8111-111111111111";
const SESSION = "33333333-3333-4333-8333-333333333333";
const UUID_PATTERN =
  "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const { newPresentationSession } = await server.ssrLoadModule(
  "/src/story-player/present/session-identity.ts",
);
/** A second story, for the studio read's per-story answer. */
const OTHER = "22222222-2222-4222-8222-222222222222";
const MANIFEST = {
  story: ID,
  title: "A story",
  revisionId: "rev-1",
  scenes: [
    { id: "s-a", status: "restricted", fallback: "First scene text" },
    { id: "s-b", status: "restricted", fallback: "Second scene text" },
  ],
  routes: [
    { id: "rt-main", title: "Main", default: true, stops: ["s-a", "s-b"] },
  ],
  connections: [],
  sections: [],
};

/** The manifest route answers `answer(address)`; the Personal area is refused (403). */
let answer = () => ({ status: 200, body: MANIFEST });
const reads = [];
const others = [];
/** The story's document read (the author read), when a test answers it; else refused. */
let documentAnswer = null;
const documentReads = [];
globalThis.fetch = window.fetch = async (url, init = {}) => {
  const address = String(url);
  const json = (status, body) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  if (address.startsWith(`/api/v1/stories/${ID}/manifest`)) {
    reads.push(address);
    const { status, body } = answer(address);
    return json(status, body);
  }
  if (
    (address === `/api/v1/documents/${ID}` ||
      address === `/api/v1/documents/${OTHER}`) &&
    documentAnswer
  ) {
    documentReads.push(address);
    const { status, body } = documentAnswer();
    const response = json(
      status,
      address.endsWith(OTHER) && body?.id ? { ...body, id: OTHER } : body,
    );
    response.headers.set("ETag", '"4"');
    return response;
  }
  others.push(`${init.method ?? "GET"} ${address}`);
  return json(403, {
    error: { code: "forbidden", message: "Not in this test." },
  });
};

const tick = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
async function until(ready, what) {
  for (let turn = 0; turn < 200; turn++) {
    if (ready()) return;
    await tick();
  }
  assert.fail(`never reached: ${what}`);
}
const $ = (selector) => document.querySelector(selector);
const click = (element) =>
  act(async () =>
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
  );

/**
 * The app's story case (`src/app.tsx`): the route follows the hash (`present` from the route
 * grammar), and Present or Rehearse mounts apart from the shell's Explore, so leaving either
 * for `#story/<id>` mounts Explore afresh. `fixed` keeps the first route (a second window).
 */
function AppStory({ route, fixed, embedded = false }) {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    if (fixed) return undefined;
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, [fixed]);
  const parts = hash.replace(/^#/, "").split("&").slice(1);
  const present = parts.some(
    (p) => p === "present" || p.startsWith("present="),
  );
  const now = fixed ? route : present ? { present: true } : {};
  const full =
    Boolean(now.present) ||
    parts.includes("rehearse") ||
    parts.includes("autoplay") ||
    parts.includes("autoplay=loop");
  return h(StoryRoute, {
    key: full ? "full" : "shell",
    route: { kind: "story", id: ID, ...now },
    modes: HOSTED_STORY_MODES,
    // The hosted document page's mount (`document-view.tsx`) passes `embedded`.
    ...(embedded ? { embedded: true } : {}),
  });
}

/** Mounts the hosted route at `hash` as the app does; `unmount` removes it all. */
async function render(
  hash,
  route,
  { fixed = false, session = null, embedded = false } = {},
) {
  window.sessionStorage.clear();
  reads.length = 0;
  others.length = 0;
  documentReads.length = 0;
  window.history.replaceState(null, "", hash);
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  await act(async () =>
    tree.render(
      h(
        GateSessionProvider,
        { value: session },
        h(
          ThemeProvider,
          { storageKey: null, motionStorageKey: null },
          h(AppStory, { route, fixed, embedded }),
        ),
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

test("&present shows the presenter view and opens the audience window; it offers no follow-up", async () => {
  answer = () => ({ status: 200, body: MANIFEST });
  const opened = [];
  const open = window.open;
  window.open = (...args) => {
    opened.push(args);
    return null;
  };
  // The presenter's screen: 1920 by 1080 available, on a second monitor to the right of a 1440
  // wide one. The audience window is 80% of it at 16:9, centred on that area (owner report
  // 2026-11-24: its own window, never a tab).
  const screen = Object.getOwnPropertyDescriptor(window, "screen");
  Object.defineProperty(window, "screen", {
    configurable: true,
    value: {
      availWidth: 1920,
      availHeight: 1080,
      availLeft: 1440,
      availTop: 0,
    },
  });
  const page = await render(`#story/${ID}/s-a&present`, {
    at: "s-a",
    present: true,
  });
  try {
    await until(
      () =>
        $(
          '[data-slot="story-page"][data-story-mode="present"][data-story-ready="true"]',
        ) && $('[data-slot="presenter-view"][data-scene="s-a"]'),
      "the presenter view on scene A",
    );
    assert.equal(reads.length, 1);
    assert.match(reads[0], /[?&]mode=present\b/);
    assert.equal(
      $('[data-slot="story-control-strip"]'),
      null,
      "Present draws no reader strip",
    );

    await click($('[data-present-control="open-audience"]'));
    assert.equal(opened.length, 1);
    const instance = new URLSearchParams(
      window.location.hash.split("&").slice(1).join("&"),
    ).get("session");
    assert.match(instance, new RegExp(`^${UUID_PATTERN}$`));
    assert.equal(
      opened[0][0],
      `http://localhost/#story/${ID}&present=audience&session=${instance}&view=publication-live&revision=rev-1`,
    );
    assert.equal(
      opened[0][2],
      "popup,width=1536,height=864,left=1632,top=108,noopener",
    );

    await click($('[data-present-control="continue"]'));
    await until(
      () => $('[data-slot="presenter-view"][data-scene="s-b"]'),
      "the presenter view on scene B",
    );
    assert.equal(
      window.location.hash,
      `#story/${ID}/s-b&present&view=publication-live&revision=rev-1&session=${instance}`,
    );

    // DG-412, owner ruling 2026-11-22: the follow-up left the presenter (the reader's More menu
    // starts one), so the presenter neither offers it nor reads the Personal root.
    assert.equal(
      $("[data-story-follow-up]"),
      null,
      "the presenter offers no follow-up",
    );
    assert.equal(
      others.some((r) => r.startsWith("GET /api/v1/personal")),
      false,
      "nothing reads the Personal root",
    );
  } finally {
    window.open = open;
    if (screen) Object.defineProperty(window, "screen", screen);
    else delete window.screen;
    await page.unmount();
  }
});

test("&present=audience shows the audience window over a notes-free read", async () => {
  answer = () => ({ status: 200, body: MANIFEST });
  const page = await render(
    `#story/${ID}&present=audience&session=${SESSION}`,
    {
      present: true,
    },
  );
  try {
    await until(
      () => $('[data-slot="audience-window"]'),
      "the audience window",
    );
    assert.equal(reads.length, 1);
    assert.match(reads[0], /[?&]mode=explore\b/);
    assert.equal($('[data-slot="presenter-view"]'), null);
    assert.equal($('[data-slot^="present-"]'), null);
    assert.equal($('[data-slot="story-control-strip"]'), null);
  } finally {
    await page.unmount();
  }
});

test("an audience window that may not read the story shows its unavailable state", async () => {
  answer = () => ({
    status: 403,
    body: { error: { code: "forbidden", message: "No." } },
  });
  const page = await render(
    `#story/${ID}&present=audience&session=${SESSION}`,
    {
      present: true,
    },
  );
  try {
    await until(
      () => $('[data-slot="audience-window"] [role="alert"]'),
      "the audience window's unavailable state",
    );
    assert.equal($('[data-slot="story-route"]'), null);
  } finally {
    await page.unmount();
  }
});

test("without present the route shows Explore: the opening, then a deep link's scene", async () => {
  answer = () => ({ status: 200, body: MANIFEST });
  let page = await render(`#story/${ID}`, {});
  try {
    await until(
      () => $('[data-slot="explore-opening"] [data-explore="start"]'),
      "the Explore opening",
    );
    assert.match(reads[0], /[?&]mode=explore\b/);
    assert.ok($('[data-slot="story-page"][data-story-mode="explore"]'));
    // Restricted scenes expose no thumbnail request or source title (DG-360 story page; DG-361:
    // the route choice and the cover stay neutral placeholders before playback).
    assert.equal(
      document.querySelectorAll('[data-slot="explore-scene-picture"]').length,
      0,
    );
    // DG-411 (v2, no route picker): the story page shows every route as one row, one per route.
    assert.equal(
      $('[data-slot="explore-opening"]').getAttribute("data-layout"),
      "storyline",
    );
    assert.equal(document.querySelectorAll("[data-board-route]").length, 1);
    assert.equal(
      document.querySelectorAll('[data-slot="explore-scene-picture"]').length,
      0,
    );
    assert.ok(
      !document
        .querySelector('[data-slot="explore-opening"]')
        .textContent.includes("First scene text"),
    );
    assert.ok(!others.some((address) => address.includes("thumbnail")));
  } finally {
    await page.unmount();
  }
  page = await render(`#story/${ID}/s-b`, { at: "s-b" });
  try {
    await until(
      () =>
        $('[data-slot="explore-scene"][data-scene="s-b"]') &&
        $('[data-slot="story-page"][data-story-ready="true"]'),
      "the Explore scene B",
    );
    assert.equal(
      document.querySelectorAll('[data-slot="story-pad"]').length,
      1,
      "one pad: the reader's own (DG-412: the pad replaces the control strip)",
    );
  } finally {
    await page.unmount();
  }
});

/** Two readable slides: scene A carries notes with raw HTML, scene B none. */
const PAYLOAD = '<img src="x" onerror="window.notesRan=1">';
const READABLE = {
  ...MANIFEST,
  scenes: [
    {
      id: "s-a",
      status: "ok",
      type: "slide",
      title: "Alpha scene",
      notes: `Say **this first**.\n\n${PAYLOAD}<script>window.notesRan=1</script>`,
      capabilities: ["show"],
      documentId: ID,
      revisionId: "rev-1",
    },
    {
      id: "s-b",
      status: "ok",
      type: "slide",
      title: "Beta scene",
      capabilities: ["show"],
      documentId: ID,
      revisionId: "rev-1",
    },
  ],
};

test("presenter notes use the story text renderer: emphasis is drawn, raw HTML stays text", async () => {
  answer = () => ({ status: 200, body: READABLE });
  delete window.notesRan;
  const page = await render(`#story/${ID}/s-a&present`, {
    at: "s-a",
    present: true,
  });
  try {
    await until(
      () => $('[data-slot="presenter-view"][data-scene="s-a"]'),
      "the presenter view on scene A",
    );
    const notes = $('[data-slot="present-notes"]');
    assert.equal(notes.querySelector("strong")?.textContent, "this first");
    assert.equal(notes.querySelector("img, script"), null);
    assert.ok(notes.textContent.includes(PAYLOAD), "the HTML shows as text");
    await tick();
    assert.equal(window.notesRan, undefined);

    await click($('[data-present-control="continue"]'));
    await until(
      () => $('[data-slot="presenter-view"][data-scene="s-b"]'),
      "the presenter view on scene B",
    );
    assert.equal(
      $('[data-slot="present-notes"]').textContent.trim(),
      "No notes for this scene.",
    );
  } finally {
    await page.unmount();
  }
});

test("End story is one step: the audience shows its ending and the presenter closes to the story page", async () => {
  answer = () => ({ status: 200, body: READABLE });
  const instance = newPresentationSession(ID);
  const audience = await render(
    `#story/${ID}&present=audience&session=${instance}`,
    { present: true },
    { fixed: true },
  );
  const presenter = await render(
    `#story/${ID}/s-a&present&session=${instance}`,
    {
      at: "s-a",
      present: true,
    },
  );
  try {
    await until(
      () =>
        $('[data-slot="presenter-view"][data-scene="s-a"]') &&
        $('[data-slot="audience-window"]'),
      "the presenter view and the audience window",
    );
    await click($('[data-present-control="continue"]'));
    await until(
      () => $('[data-slot="presenter-view"][data-scene="s-b"]'),
      "the presenter view on scene B",
    );

    const before = window.history.length;
    // One activation of End story: no second step, no Close control.
    await click($('[data-present-control="end"]'));
    // Both mounts share this test's location, so the audience page here leaves its ending card
    // with the hash; what is proved is the explicit end frame the audience window receives.
    assert.ok(
      posted.some((m) => m.type === "end" && m.reason === "ended"),
      "the audience received its end frame",
    );
    assert.equal(window.location.hash, `#story/${ID}&view=publication-live`);
    assert.equal(window.history.length, before + 1, "a history entry");
    await until(
      () =>
        $(
          '[data-slot="story-page"][data-story-mode="explore"] [data-slot="explore-opening"]',
        ),
      "the story page's Explore opening",
    );
    assert.equal(window.location.hash, `#story/${ID}&view=publication-live`);
    // Both windows share this test's one location, so the audience page here follows the hash
    // too; in the browser it does not. What keeps it on its ending card is that, after "end",
    // the presenter sends nothing that moves it (only a `state` frame leaves the ending).
    const after = posted.slice(posted.findIndex((m) => m.type === "end") + 1);
    assert.deepEqual(
      after.filter((m) => m.type === "state" || m.type === "claim"),
      [],
    );
  } finally {
    await presenter.unmount();
    await audience.unmount();
  }
});

test("a presenter route that sees Close before the app does opens no new presenter session", async () => {
  // In a browser the route's own hash listener can run before the app re-renders (seen in
  // Chromium): the route must not reopen Present at `#story/<id>` and write `&present` back.
  answer = () => ({ status: 200, body: MANIFEST });
  const page = await render(
    `#story/${ID}/s-a&present`,
    { at: "s-a", present: true },
    { fixed: true },
  );
  try {
    await until(
      () => $('[data-slot="presenter-view"][data-scene="s-a"]'),
      "the presenter view on scene A",
    );
    await click($('[data-present-control="end"]'));
    for (let turn = 0; turn < 20; turn++) await tick();
    assert.equal(window.location.hash, `#story/${ID}&view=publication-live`);
    assert.equal($('[data-slot="presenter-view"]'), null);
  } finally {
    await page.unmount();
  }
});

test("&rehearse opens the presenter view without an audience window, reads only the manifest, and ending returns to the story page", async () => {
  answer = () => ({ status: 200, body: MANIFEST });
  const page = await render(`#story/${ID}&rehearse`, {});
  try {
    await until(
      () =>
        $('[data-slot="presenter-view"][data-rehearse][data-scene="s-a"]') &&
        $('[data-slot="story-page"][data-story-ready="true"]'),
      "the rehearsal on scene A",
    );
    assert.match(reads[0], /[?&]mode=present\b/);
    assert.equal($('[data-present-control="open-audience"]'), null);
    await click($('[data-present-control="continue"]'));
    await until(
      () => $('[data-slot="presenter-view"][data-scene="s-b"]'),
      "the rehearsal on scene B",
    );
    assert.ok(window.location.hash.endsWith(`/s-b&rehearse`));
    // The rehearsal's whole server trace: the manifest reads Present makes, nothing else.
    assert.deepEqual(others, [], "no request beyond the manifest");
    for (const read of reads) assert.ok(read.includes("mode=present"));
    const before = window.history.length;
    await click($('[data-present-control="end"]'));
    assert.equal(window.location.hash, `#story/${ID}`);
    assert.equal(window.history.length, before + 1);
    await until(
      () =>
        $(
          '[data-slot="story-page"][data-story-mode="explore"] [data-slot="explore-opening"]',
        ),
      "the story page's Explore opening",
    );
    assert.equal(window.location.hash, `#story/${ID}`);
  } finally {
    await page.unmount();
  }
});

/**
 * Waits in real time (autoplay's timer runs on the real clock here). It returns
 * as soon as `ready` holds, so a long limit costs nothing: on a busy machine a
 * one-second scene can take several.
 */
async function within(ms, ready, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ready()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  }
  assert.fail(`never reached: ${what}`);
}
const key = (k) =>
  act(async () =>
    window.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: k,
        code: k === " " ? "Space" : k,
        bubbles: true,
      }),
    ),
  );

test("DG-371: &autoplay plays the story by itself, reads the explore manifest, pauses on Space, and Escape returns to the story page", async () => {
  // One second a press, so the test runs on the real clock.
  answer = () => ({
    status: 200,
    body: { ...MANIFEST, defaults: { duration: 1 } },
  });
  const page = await render(`#story/${ID}&autoplay`, {});
  try {
    await until(
      () =>
        $(
          '[data-slot="autoplay"][data-autoplay-status="playing"][data-scene="s-a"]',
        ) && $('[data-slot="story-page"][data-story-ready="true"]'),
      "autoplay on scene A",
    );
    assert.ok(reads.length > 0);
    for (const read of reads) assert.match(read, /[?&]mode=explore\b/);
    assert.equal($('[data-slot="presenter-view"]'), null, "no presenter view");
    assert.ok($('[data-slot="autoplay-time-left"]'), "the time-left line");
    const toggle = $('[data-autoplay-action="toggle"]');
    assert.equal(toggle.getAttribute("aria-label"), "Pause");
    // Space pauses: nothing moves.
    await key(" ");
    assert.ok($('[data-slot="autoplay"][data-autoplay-status="paused"]'));
    assert.equal(
      $('[data-autoplay-action="toggle"]').getAttribute("aria-label"),
      "Play",
    );
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert.ok($('[data-slot="autoplay"][data-scene="s-a"]'), "paused stays");
    // Space resumes; the timer moves on to scene B, then stops there: the last stop.
    await key(" ");
    await within(
      20_000,
      () => $('[data-slot="autoplay"][data-scene="s-b"]'),
      "autoplay on scene B",
    );
    await within(
      20_000,
      () =>
        $(
          '[data-slot="autoplay"][data-autoplay-status="ended"][data-scene="s-b"]',
        ),
      "autoplay ended on the last stop",
    );
    assert.equal(
      window.location.hash,
      `#story/${ID}&autoplay`,
      "the address stays",
    );
    assert.deepEqual(others, [], "no request beyond the manifest");
    await key("Escape");
    await until(
      () =>
        $(
          '[data-slot="story-page"][data-story-mode="explore"] [data-slot="explore-opening"]',
        ),
      "the story page",
    );
    assert.equal(window.location.hash, `#story/${ID}`);
  } finally {
    await page.unmount();
  }
});

test("DG-371: Play automatically in the document bar's More menu opens the story playing by itself", async () => {
  answer = () => ({ status: 200, body: MANIFEST });
  const page = await render(`#story/${ID}`, {});
  const host = document.createElement("div");
  document.body.append(host);
  const more = createRoot(host);
  try {
    await until(
      () => $('[data-story-action="play"]'),
      "Play on the story page",
    );
    await act(async () =>
      more.render(
        h(
          TooltipProvider,
          null,
          h(FileMenu, {
            items: h(Fragment),
            actions: h(StoryAutoplayItem, { storyId: ID }),
          }),
        ),
      ),
    );
    await act(async () => {
      $('[data-slot="document-file-menu"]').dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await until(() => $('[data-story-menu="autoplay"]'), "the More item");
    assert.equal(
      $('[data-story-menu="autoplay"]').textContent,
      "Play automatically",
    );
    await click($('[data-story-menu="autoplay"]'));
    await until(
      () => /&autoplay&launch=/.test(window.location.hash),
      "Play automatically from the bar's More",
    );
    assert.doesNotMatch(window.location.hash, /presentation=|&present\b/);
    await until(
      () => $('[data-slot="autoplay"][data-scene="s-a"]'),
      "autoplay on scene A",
    );
  } finally {
    await act(async () => more.unmount());
    host.remove();
    await page.unmount();
  }
});

test("the one Play entry (owner ruling 2026-11-22): a route row offers Play only, Rehearse is the document bar's More item, and a scene offers Presenter view and Rehearse at the current scene", async () => {
  answer = () => ({ status: 200, body: MANIFEST });
  const storyline = await render(`#story/${ID}`, {});
  let more = null;
  try {
    await until(() => $('[data-story-action="play"]'), "Play on the storyline");
    const play = $('[data-story-action="play"]');
    assert.equal(play.disabled, false);
    assert.equal($('[data-story-action="present"]'), null, "no second Present");
    assert.equal($('[data-story-action="play-menu"]'), null, "no Play caret");
    // The route's own "more" holds none of Present, Rehearse or Download PDF.
    const routeMore = $('[data-board-action="more"]');
    assert.ok(routeMore, "the route's more icon stays");
    // Reading: the route's own actions are not designed (README, "Not designed here"), so its
    // More opens nothing; the absence checks below hold for the whole page, not only a menu.
    assert.equal(
      routeMore.disabled,
      true,
      "reading: the route's More has no items",
    );
    await act(async () => {
      routeMore.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    for (let turn = 0; turn < 5; turn++) await tick();
    for (const gone of [
      '[data-story-menu="present"]',
      '[data-story-menu="rehearse"]',
      '[data-explore="download-pdf"]',
    ])
      assert.equal($(gone), null, `${gone} is not on the story page`);
    // The document bar's More menu (top-bar.tsx mounts this item there) rehearses the route
    // this page shows, through the page's own launch preparation.
    const host = document.createElement("div");
    document.body.append(host);
    more = createRoot(host);
    await act(async () =>
      more.render(
        h(
          TooltipProvider,
          null,
          h(FileMenu, {
            items: h(Fragment),
            actions: h(StoryRehearseItem, { storyId: ID }),
          }),
        ),
      ),
    );
    const barMore = $('[data-slot="document-file-menu"]');
    await act(async () => {
      barMore.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await until(() => $('[data-story-menu="rehearse"]'), "the bar's More item");
    await click($('[data-story-menu="rehearse"]'));
    await until(
      () => /&rehearse&launch=/.test(window.location.hash),
      "Rehearse from the bar's More",
    );
    assert.match(
      window.location.hash,
      new RegExp(
        `^#story/${ID}(/s-a)?&rehearse&launch=\\d+&view=publication-live&revision=rev-1$`,
      ),
    );
    await act(async () => more.unmount());
    host.remove();
    more = null;
  } finally {
    if (more) await act(async () => more.unmount());
    await storyline.unmount();
  }
  window.location.hash = "";
  const page = await render(`#story/${ID}/s-b`, { at: "s-b" });
  try {
    await until(
      () => $('[data-slot="explore-scene"][data-scene="s-b"]'),
      "the Explore scene B",
    );
    const presenter = $('[data-story-action="presenter-view"]');
    assert.equal(presenter.disabled, false);
    await click(presenter);
    assert.match(
      window.location.hash,
      new RegExp(
        `^#story/${ID}/s-b&present&launch=\\d+&view=publication-live&revision=rev-1&session=${UUID_PATTERN}$`,
      ),
    );
    await until(
      () => $('[data-slot="presenter-view"][data-scene="s-b"]'),
      "Present on the scene Explore showed",
    );

    window.location.hash = `#story/${ID}/s-b`;
    await until(
      () =>
        $('[data-slot="explore-scene"][data-scene="s-b"]') &&
        $('[data-story-action="player-menu"]'),
      "Explore on scene B again",
    );
    const menu = $('[data-story-action="player-menu"]');
    await act(async () => {
      menu.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await until(() => $('[data-story-menu="rehearse"]'), "the scene's menu");
    await click($('[data-story-menu="rehearse"]'));
    assert.match(
      window.location.hash,
      new RegExp(
        `^#story/${ID}/s-b&rehearse&launch=\\d+&view=publication-live&revision=rev-1$`,
      ),
    );
    await until(
      () => $('[data-slot="presenter-view"][data-rehearse][data-scene="s-b"]'),
      "Rehearse on the scene Explore showed",
    );
  } finally {
    await page.unmount();
  }
});

/** Mounts Explore for `session` with the document read answering `doc`; waits for that read. */
async function exploreWithDocument(session, doc, manifest = MANIFEST) {
  answer = () => ({ status: 200, body: manifest });
  documentAnswer = doc;
  const page = await render(`#story/${ID}`, {}, { session });
  try {
    await until(() => $('[data-slot="story-page-bar"]'), "the story page bar");
    await until(() => documentReads.length === 1, "the story's document read");
    for (let turn = 0; turn < 5; turn++) await tick();
  } catch (error) {
    // A failed wait still unmounts: a live Explore session would keep the run open.
    documentAnswer = null;
    await page.unmount();
    throw error;
  }
  return page;
}
const storyDocument = (extra = {}) => ({
  status: 200,
  body: documentBody({ id: ID, kind: "story", title: "A story", ...extra }),
});

test("Open in studio shows on the storyline page bar when the person's own document read says they may edit", async () => {
  const page = await exploreWithDocument(managedSession(), () =>
    storyDocument(),
  );
  try {
    await until(() => $('[data-story-action="studio"]'), "Open in studio");
    const studio = $('[data-story-action="studio"]');
    assert.equal(studio.tagName, "A");
    assert.equal(studio.getAttribute("href"), `#m/doc/${ID}&edit-story`);
    assert.equal(studio.textContent, "Edit story");
    assert.deepEqual(documentReads, [`/api/v1/documents/${ID}`]);
  } finally {
    documentAnswer = null;
    await page.unmount();
  }
});

test("Open in studio stays away for a reader: canEdit false, a refused read, or a session that refuses writing", async () => {
  const cases = [
    [
      "canEdit: false",
      managedSession(),
      () => storyDocument({ canEdit: false }),
    ],
    [
      "a publication reader (404)",
      managedSession(),
      () => ({
        status: 404,
        body: { error: { code: "not_found", message: "Not found." } },
      }),
    ],
    [
      "document.write refused",
      managedSession({
        "document.write": { allowed: false, reason: "read_only" },
      }),
      () => storyDocument(),
    ],
  ];
  for (const [what, session, doc] of cases) {
    const page = await exploreWithDocument(session, doc);
    try {
      // A Boolean: a failed assertion that prints a jsdom element can run for minutes.
      assert.equal(Boolean($('[data-story-action="studio"]')), false, what);
      assert.ok($('[data-story-action="play"]'), what);
    } finally {
      documentAnswer = null;
      await page.unmount();
    }
  }
  // Without a hosted session nothing is read and nothing is offered.
  documentAnswer = () => storyDocument();
  const page = await render(`#story/${ID}`, {});
  try {
    await until(() => $('[data-story-action="play"]'), "the story page bar");
    for (let turn = 0; turn < 5; turn++) await tick();
    assert.deepEqual(documentReads, []);
    assert.equal(Boolean($('[data-story-action="studio"]')), false);
  } finally {
    documentAnswer = null;
    await page.unmount();
  }
});

test("an editor's empty story offers Open in studio in Explore's opening too", async () => {
  const page = await exploreWithDocument(
    managedSession(),
    () => storyDocument(),
    { ...MANIFEST, scenes: [], routes: [] },
  );
  try {
    await until(
      () => $('[data-explore="open-in-studio"]'),
      "the opening's Open in studio",
    );
    assert.equal(
      $('[data-explore="open-in-studio"]').getAttribute("href"),
      `#m/doc/${ID}&edit-story`,
    );
  } finally {
    documentAnswer = null;
    await page.unmount();
  }
});

test("an editor's empty story shows Open in studio once: in the opening, not also in the bar", async () => {
  const page = await exploreWithDocument(
    managedSession(),
    () => storyDocument(),
    { ...MANIFEST, scenes: [], routes: [] },
  );
  try {
    await until(
      () => $('[data-explore="open-in-studio"]'),
      "the opening's Open in studio",
    );
    assert.equal(
      document.querySelectorAll(
        '[data-story-action="studio"], [data-explore="open-in-studio"]',
      ).length,
      1,
    );
    assert.equal(
      $('[data-slot="story-page-bar"] [data-story-action="studio"]'),
      null,
    );
  } finally {
    documentAnswer = null;
    await page.unmount();
  }
});

test("jumps between scenes reread the story's document once, not per jump, and the link returns with the storyline page", async () => {
  const page = await exploreWithDocument(managedSession(), () =>
    storyDocument(),
  );
  try {
    await until(() => $('[data-story-action="studio"]'), "Open in studio");
    for (const scene of ["s-a", "s-b", "s-a"]) {
      window.location.hash = `#story/${ID}/${scene}`;
      await until(
        () => $(`[data-slot="explore-scene"][data-scene="${scene}"]`),
        `Explore on scene ${scene}`,
      );
      for (let turn = 0; turn < 3; turn++) await tick();
    }
    assert.deepEqual(documentReads, [`/api/v1/documents/${ID}`]);
    // Over a scene the player's two bars are all there is; the link is on the storyline page.
    assert.equal(Boolean($('[data-story-action="studio"]')), false);
    window.location.hash = `#story/${ID}`;
    await until(() => $('[data-story-action="studio"]'), "the link stays");
    for (let turn = 0; turn < 3; turn++) await tick();
    assert.deepEqual(documentReads, [`/api/v1/documents/${ID}`]);
  } finally {
    documentAnswer = null;
    await page.unmount();
  }
});

test("leaving Present for Explore keeps the studio answer: one document read for the page's life", async () => {
  const page = await exploreWithDocument(managedSession(), () =>
    storyDocument(),
  );
  try {
    await until(() => $('[data-story-action="studio"]'), "Open in studio");
    // Present mounts the route apart from the shell; Close mounts Explore afresh.
    window.location.hash = `#story/${ID}/s-a&present`;
    await until(
      () => $('[data-slot="presenter-view"][data-scene="s-a"]'),
      "the presenter view",
    );
    window.location.hash = `#story/${ID}/s-a`;
    await until(
      () => $('[data-slot="explore-scene"][data-scene="s-a"]'),
      "Explore again",
    );
    window.location.hash = `#story/${ID}`;
    await until(() => $('[data-story-action="studio"]'), "the link again");
    for (let turn = 0; turn < 5; turn++) await tick();
    assert.deepEqual(documentReads, [`/api/v1/documents/${ID}`]);
  } finally {
    documentAnswer = null;
    await page.unmount();
  }
});

test("the studio answer is kept per story: another story reads its own document, and coming back reads again", async () => {
  documentReads.length = 0;
  documentAnswer = () => storyDocument();
  const session = managedSession();
  const seen = [];
  function Probe({ storyId }) {
    const href = useStudioHref(storyId);
    seen.push([storyId, href]);
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  let tree = createRoot(host);
  const show = (storyId) =>
    act(async () =>
      tree.render(
        h(GateSessionProvider, { value: session }, h(Probe, { storyId })),
      ),
    );
  try {
    await show(ID);
    await until(() => seen.at(-1)?.[1] !== null, "the first story's answer");
    assert.match(seen.at(-1)[1], new RegExp(ID));
    await show(ID); // A re-render asks nothing.
    await show(OTHER);
    await until(
      () => seen.at(-1)?.[0] === OTHER && seen.at(-1)?.[1] !== null,
      "the second story's answer",
    );
    assert.match(seen.at(-1)[1], new RegExp(OTHER), "never the first story's");
    await show(ID);
    await until(() => seen.at(-1)?.[1] !== null, "the first story again");
    for (let turn = 0; turn < 3; turn++) await tick();
    assert.deepEqual(documentReads, [
      `/api/v1/documents/${ID}`,
      `/api/v1/documents/${OTHER}`,
      `/api/v1/documents/${ID}`,
    ]);
    // A fresh mount for the story last asked (as leaving Present for Explore does) shows the
    // link from its first render and reads nothing.
    await act(async () => tree.unmount());
    seen.length = 0;
    tree = createRoot(host);
    await show(ID);
    for (let turn = 0; turn < 3; turn++) await tick();
    assert.match(String(seen[0]?.[1]), new RegExp(ID), "the link at once");
    assert.equal(documentReads.length, 3, "no read for the remount");
  } finally {
    documentAnswer = null;
    await act(async () => tree.unmount());
    host.remove();
  }
});

test("a refusal is kept for the page's life; a read that got no answer is asked again once", async () => {
  documentReads.length = 0;
  const session = managedSession();
  const seen = [];
  function Probe({ storyId }) {
    seen.push(useStudioHref(storyId));
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  let tree = null;
  const mount = async () => {
    if (tree) await act(async () => tree.unmount());
    tree = createRoot(host);
    await act(async () =>
      tree.render(
        h(GateSessionProvider, { value: session }, h(Probe, { storyId: ID })),
      ),
    );
    for (let turn = 0; turn < 5; turn++) await tick();
  };
  try {
    // No answer at all (the network failed): no link, and the next mount asks again.
    documentAnswer = () => {
      throw new TypeError("Failed to fetch");
    };
    await mount();
    assert.equal(seen.at(-1), null, "no link without an answer");
    assert.equal(documentReads.length, 1);
    // That second read is refused (403): an answer, kept, so later mounts read nothing.
    documentAnswer = () => ({
      status: 403,
      body: { error: { code: "forbidden", message: "Not yours." } },
    });
    await mount();
    assert.equal(seen.at(-1), null, "no link after a refusal");
    assert.equal(documentReads.length, 2, "the failed read is asked again");
    await mount();
    await mount();
    assert.equal(seen.at(-1), null);
    assert.equal(documentReads.length, 2, "a refusal is not asked again");
  } finally {
    documentAnswer = null;
    if (tree) await act(async () => tree.unmount());
    host.remove();
  }
});

test("Present logs a scene whose adapter fails, as Explore does", async () => {
  answer = () => ({ status: 200, body: READABLE });
  const warned = [];
  const warn = console.warn;
  console.warn = (...args) => warned.push(args.join(" "));
  const page = await render(`#story/${ID}/s-a&present`, {
    at: "s-a",
    present: true,
  });
  try {
    await until(
      () => $('[data-slot="presenter-view"][data-scene="s-a"]'),
      "the presenter view",
    );
    await until(
      () => warned.some((w) => w.includes("story scene failed: s-a")),
      "the failed scene's log line",
    );
  } finally {
    console.warn = warn;
    await page.unmount();
  }
});

test("a story without scenes offers Play disabled as Nothing to present, and no caret", async () => {
  answer = () => ({
    status: 200,
    body: { ...MANIFEST, scenes: [], routes: [] },
  });
  const page = await render(`#story/${ID}`, {});
  try {
    await until(
      () => $('[data-slot="story-page-bar"]') && $('[data-state="empty"]'),
      "the story page bar and the empty storyline",
    );
    const play = $('[data-story-action="play"]');
    assert.ok(play, "the one Play entry");
    assert.equal(play.textContent, "Nothing to present");
    assert.equal(play.disabled, true);
    assert.equal(Boolean($('[data-story-action="play-menu"]')), false);
    assert.equal(Boolean($('[data-story-action="present"]')), false);
    assert.match($('[data-state="empty"]').textContent, /no route yet/);
  } finally {
    await page.unmount();
  }
});

test("src/app.tsx mounts the story route with the hosted modes, Rehearse at full viewport (source-level)", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(`${root}/src/app.tsx`, "utf8");
  // The render switch's story case: the one that mounts the route.
  const at = app.indexOf("<StoryRoute");
  const story = app.slice(
    app.lastIndexOf('case "story":', at),
    app.indexOf('case "settings":', at),
  );
  assert.match(
    app,
    /import \{[^}]*HOSTED_STORY_MODES[^}]*\} from "\.\/story-player\/page\/story-modes"/,
  );
  const mounts = story.match(/<StoryRoute\b[^>]*\/>/g) ?? [];
  assert.equal(mounts.length, 1, "the full-viewport presentation mount");
  assert.match(story, /<ManagedDocumentPage\b[^>]*storyRoute=\{route\}/);
  const document = await readFile(
    `${root}/src/managed/document-view.tsx`,
    "utf8",
  );
  assert.match(
    document,
    /<StoryRoute\b[^>]*modes=\{HOSTED_STORY_MODES\}[^>]*embedded/,
  );
  for (const mount of mounts)
    assert.match(mount, /modes=\{HOSTED_STORY_MODES\}/);
  assert.match(story, /isRehearseHash\(window\.location\.hash\)/);
  // DG-371: the story playing by itself is full viewport too.
  assert.match(story, /isAutoplayHash\(window\.location\.hash\)/);
});

test("Presenter omits the extra version and Storyline row; End ends the audience and returns to the overview in one step", async () => {
  posted.length = 0;
  answer = () => ({ status: 200, body: READABLE });
  const instance = newPresentationSession(ID);
  const audience = await render(
    `#story/${ID}&present=audience&session=${instance}`,
    { present: true },
    { fixed: true },
  );
  const presenter = await render(
    `#story/${ID}/s-a&present&session=${instance}`,
    {
      at: "s-a",
      present: true,
    },
  );
  try {
    await until(
      () =>
        presenter.host.querySelector(
          '[data-slot="presenter-view"][data-scene="s-a"]',
        ) && audience.host.querySelector('[data-slot="audience-window"]'),
      "presenter and audience ready",
    );
    assert.equal(
      Boolean(presenter.host.querySelector('[data-slot="story-version"]')),
      false,
      "no extra version row above the full-viewport presenter",
    );
    assert.equal(
      Boolean(presenter.host.querySelector('[data-story-action="storyline"]')),
      false,
      "no duplicate Storyline exit above the presenter toolbar",
    );
    assert.doesNotMatch(
      presenter.host.textContent,
      /Presenting (current saved|published) version/,
    );
    const end = presenter.host.querySelector('[data-present-control="end"]');
    await click(end);
    assert.ok(
      posted.some(
        (message) => message.type === "end" && message.reason === "ended",
      ),
      "audience received an explicit end frame before navigation",
    );
    // Both mounts share this test's location; a real audience tab keeps its independent hash.
    // The browser walk checks the rendered ending card across actual pages.
    const afterEnd = posted.slice(
      posted.findIndex((message) => message.type === "end") + 1,
    );
    assert.deepEqual(
      afterEnd.filter(
        (message) => message.type === "state" || message.type === "claim",
      ),
      [],
    );
    await until(
      () => presenter.host.querySelector('[data-slot="explore-opening"]'),
      "Storyline overview after exit",
    );
    assert.match(
      window.location.hash,
      new RegExp(`^#story/${ID}(&view=publication-live)?$`),
    );
  } finally {
    await presenter.unmount();
    await audience.unmount();
  }
});

test("Version drift offers an explicit Refresh story action instead of an ineffective retry", async () => {
  answer = () => ({ status: 200, body: MANIFEST });
  const page = await render(
    `#story/${ID}/s-a&view=publication-live&revision=older`,
    {},
  );
  try {
    await until(
      () => page.host.querySelector('[data-story-action="refresh"]'),
      "explicit refresh action",
    );
    assert.match(page.host.textContent, /changed since you opened/);
    assert.equal(
      page.host.querySelector('[data-story-action="refresh"]').textContent,
      "Refresh story",
    );
    assert.doesNotMatch(page.host.textContent, /Try again/);
  } finally {
    await page.unmount();
  }
});

test("StrictMode route effect replay retains the checked launch manifest and exact prepared sources", async () => {
  const { launchStory, exitToStoryline } = await server.ssrLoadModule(
    "/src/story-player/page/story-launch.ts",
  );
  window.history.replaceState(null, "", `#story/${ID}&view=revision-live`);
  answer = () => ({ status: 200, body: MANIFEST });
  reads.length = 0;
  let prepared = 0;
  const structure = async () => ({ story: null, slides: [] });
  const sources = {
    prepare: async () => {
      throw new Error("checked sources must never prepare again");
    },
    entry: () => ({}),
    canvas: async () => {
      throw new Error("unused");
    },
    slide: async () => {
      throw new Error("unused");
    },
    structure,
  };
  await launchStory(ID, {
    preparation: {
      view: "revision-live",
      prepareSources: async () => {
        prepared++;
        return sources;
      },
    },
  });
  const before = reads.length;
  answer = () => ({
    status: 200,
    body: { ...MANIFEST, title: "Unchecked later content" },
  });
  const seen = [];
  const modes = {
    present: (props) => {
      seen.push(props);
      return h("div", { "data-checked-present": "" }, props.manifest.title);
    },
    explore: () => null,
    audience: () => null,
  };
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  try {
    await act(async () =>
      tree.render(
        h(
          StrictMode,
          null,
          h(
            ThemeProvider,
            { storageKey: null, motionStorageKey: null },
            h(StoryRoute, {
              route: { kind: "story", id: ID, present: true },
              modes,
            }),
          ),
        ),
      ),
    );
    await until(
      () => host.querySelector("[data-checked-present]"),
      "checked presenter after effect replay",
    );
    assert.equal(
      reads.length,
      before,
      "StrictMode must not refetch the manifest or rebuild live sources",
    );
    assert.equal(prepared, 1);
    assert.ok(seen.length >= 2, "StrictMode rendered the route more than once");
    assert.ok(
      seen.every((props) => props.readStructure === structure),
      "every render uses the exact preflight source cache",
    );
    assert.equal(host.textContent, MANIFEST.title);
  } finally {
    await act(async () => tree.unmount());
    host.remove();
    exitToStoryline(ID, "revision-live");
  }
});

test("Reader return restores scroll after the mounted scene finishes loading and focusing", async () => {
  const { launchStory, returnFromStory } = await server.ssrLoadModule(
    "/src/story-player/page/story-launch.ts",
  );
  const { NO_CAPABILITIES } = await server.ssrLoadModule(
    "/src/story-player/adapter.ts",
  );
  const manifest = {
    ...READABLE,
    scenes: READABLE.scenes.map((scene) => ({
      ...scene,
      explanation: "Long explanation",
    })),
  };
  const capture = document.createElement("div");
  // DG-412: the reader has no explanation panel (target-20); its scene area is the named scroller.
  capture.dataset.storyScroll = "reader";
  capture.scrollTop = 360;
  document.body.append(capture);
  window.sessionStorage.clear();
  window.history.replaceState(null, "", `#story/${ID}/s-a&view=revision-live`);
  await launchStory(ID, {
    preparation: { view: "revision-live" },
    fetch: async () => new Response(JSON.stringify(manifest), { status: 200 }),
  });
  returnFromStory(ID);
  capture.remove();
  let finish;
  const loaded = new Promise((resolve) => {
    finish = resolve;
  });
  let loading = false;
  let focused = false;
  const frames = new Map();
  let frameId = 0;
  const oldFrame = globalThis.requestAnimationFrame;
  const oldCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++frameId, callback);
    return frameId;
  };
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  const paint = async () =>
    act(async () => {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((callback) => callback(0));
    });
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  try {
    const adapters = () => () => ({
      capabilities: NO_CAPABILITIES,
      load: async () => {
        loading = true;
        await loaded;
      },
      render: (container) => {
        container.textContent = "Ready scene";
      },
      focus: () => {
        focused = true;
        host.querySelector('[data-story-scroll="reader"]').scrollTop = 0;
      },
      pause() {},
      capture: () => null,
      restore() {},
      dispose() {},
      staticFallback: () => null,
      accessibleDescription: () => "Scene",
    });
    await act(async () =>
      tree.render(
        h(
          StrictMode,
          null,
          h(
            ThemeProvider,
            { storageKey: null, motionStorageKey: null },
            HOSTED_STORY_MODES.explore({
              storyId: ID,
              manifest,
              adapters,
              hash: window.location.hash,
              view: "revision-live",
              reread: async () => manifest,
              refetch: async () => manifest,
            }),
          ),
        ),
      ),
    );
    await until(() => loading, "scene load waiting after its stage mounts");
    await paint(); // A frame before async scene readiness must not consume return restoration.
    await act(async () => finish());
    await until(() => focused, "scene focus after load");
    await paint();
    assert.equal(
      host.querySelector('[data-story-scroll="reader"]').scrollTop,
      360,
    );
  } finally {
    await act(async () => tree.unmount());
    host.remove();
    globalThis.requestAnimationFrame = oldFrame;
    globalThis.cancelAnimationFrame = oldCancel;
  }
});

test("an audience link without one valid presentation identity cannot join a story-wide channel", async () => {
  answer = () => ({ status: 200, body: MANIFEST });
  for (const suffix of [
    "",
    "&session=bad",
    `&session=${SESSION}&session=${SESSION}`,
  ]) {
    const before = posted.length;
    const page = await render(`#story/${ID}&present=audience${suffix}`, {
      present: true,
    });
    try {
      await until(
        () =>
          page.host.querySelector('[data-slot="audience-session-unavailable"]'),
        "invalid audience session panel",
      );
      assert.equal(
        page.host.querySelector('[data-slot="audience-window"]'),
        null,
      );
      assert.equal(
        posted
          .slice(before)
          .some((m) => m.type === "hello" || m.type === "claim"),
        false,
      );
    } finally {
      await page.unmount();
    }
  }
});

// DG-412 (RS-32 v2 target-24 to target-26) removed the presenter's three splitters with the
// panels; DG-439 (owner report 2026-11-23) brought back two resize edges without splitter
// chrome: the hairline and the map's top edge. What the splitter test also guarded, that keys
// typed in a part of the presenter that owns them do not move the story, holds for the story
// map, which keeps every key but the arrows.
test("the presenter has its two resize edges, and keys typed in its story map stay out of story navigation but its arrows", async () => {
  answer = () => ({ status: 200, body: READABLE });
  const presenter = await render(`#story/${ID}/s-a&present`, { present: true });
  try {
    await until(
      () =>
        presenter.host.querySelector(
          '[data-slot="presenter-view"][data-scene="s-a"]',
        ),
      "presenter ready",
    );
    assert.deepEqual(
      [...presenter.host.querySelectorAll('[role="separator"]')].map((el) => [
        el.dataset.presentResize,
        el.getAttribute("aria-label"),
      ]),
      [
        ["rows", "Resize the scene and the story map"],
        ["columns", "Resize the scene and the notes column"],
      ],
      "the presenter's two resize edges, and no other separator",
    );
    await until(
      () => presenter.host.querySelector('[data-slot="present-story-map"]'),
      "the story map in the flow's place",
    );
    const map = presenter.host.querySelector('[data-slot="present-story-map"]');
    const inside = document.createElement("button");
    map.append(inside);
    await act(async () => {
      inside.focus();
      // DG-413: the map is the navigator; only its arrows are the story's (below).
      for (const key of [" ", "b", "s"]) {
        inside.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    });
    await tick();
    assert.equal(
      presenter.host
        .querySelector('[data-slot="presenter-view"]')
        .getAttribute("data-scene"),
      "s-a",
      "keys in the map must not advance the story",
    );
    await act(async () => {
      inside.focus();
      inside.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "ArrowRight",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await until(
      () =>
        presenter.host
          .querySelector('[data-slot="presenter-view"]')
          ?.getAttribute("data-scene") !== "s-a",
      "an arrow in the map moves the story (DG-413)",
    );
    inside.remove();
    assert.equal(
      Boolean(
        presenter.host.querySelector('[data-slot="present-waiting-overlay"]'),
      ),
      false,
      "keys in the map must not blank the audience",
    );
    assert.equal(
      Boolean(document.querySelector('[role="dialog"]')),
      false,
      "keys in the map must not open scene search",
    );
  } finally {
    await presenter.unmount();
  }
});

test("an Explore deep link is ready only once its scene holds focus, so the first key reaches the story", async () => {
  // A hosted shell leaves focus where the person last was (here a sidebar button, as closing
  // Settings returns it there). The page must not say it is ready while its scene still loads:
  // a key pressed then lands on that button, outside the story, and is lost.
  answer = () => ({ status: 200, body: MANIFEST });
  const shell = document.createElement("button");
  shell.textContent = "Account";
  document.body.append(shell);
  shell.focus();
  let firstReady = null;
  const observer = new window.MutationObserver(() => {
    if (firstReady || !$('[data-slot="story-page"][data-story-ready="true"]'))
      return;
    const focused = document.activeElement;
    firstReady = {
      inScene: Boolean(focused?.closest('[data-slot="explore-scene"]')),
    };
    // The reader's key, the moment the page says it is ready.
    focused?.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["data-story-ready"],
    childList: true,
  });
  const page = await render(`#story/${ID}/s-a`, { at: "s-a" });
  try {
    await until(() => firstReady, "the page ready on scene A");
    assert.equal(
      firstReady.inScene,
      true,
      "focus is in the scene when the page says it is ready",
    );
    await until(
      () => window.location.hash.split("&")[0] === `#story/${ID}/s-b`,
      "Right arrow at the first ready moment continues to scene B",
    );
  } finally {
    observer.disconnect();
    shell.remove();
    await page.unmount();
  }
});

// DG-411 fix round 1: the hosted document page (the route mounted `embedded`) drew a line above
// the page saying which version it reads; no target draws it, and draft and saved state belong to
// the document bar only (`.claude/rules/ui-controls.md`).
test("the story page inside the hosted document page draws no version line", async () => {
  for (const view of ["revision-live", "publication-live"]) {
    answer = () => ({ status: 200, body: { ...MANIFEST, view } });
    const page = await render(
      `#story/${ID}&view=${view}`,
      { view },
      { fixed: true, embedded: true },
    );
    try {
      await until(
        () => $('[data-board="v2"]'),
        `the v2 reading page (${view})`,
      );
      for (let turn = 0; turn < 5; turn++) await tick();
      assert.equal(Boolean($('[data-slot="story-version"]')), false, view);
      assert.doesNotMatch(
        document.body.textContent,
        /Published version|Current saved version/,
        view,
      );
    } finally {
      await page.unmount();
    }
  }
});

// DG-411 (RS-32 v2 rule 5, a state is shown once): the reading page's bar no longer says which
// version it reads (a Draft badge, or "Published version"); that state belongs to the document bar.
test("the reading page does not repeat the story's version or save state", async () => {
  const page = await exploreWithDocument(managedSession(), () =>
    storyDocument(),
  );
  try {
    assert.ok($('[data-board="v2"]'), "the v2 reading page");
    assert.equal(Boolean($('[data-slot="story-version"]')), false);
    assert.doesNotMatch(
      document.body.textContent,
      /Published version|Current saved version|\bDraft\b|\bSaved\b/,
    );
  } finally {
    documentAnswer = null;
    await page.unmount();
  }
});
