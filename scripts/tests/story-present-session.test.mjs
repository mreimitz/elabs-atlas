/**
 * DG-291: what a presenter session writes to the address and the tab's saved story session
 * (src/story-player/present/presenter-session.ts). A scene still entering when the presenter
 * pressed End or left finishes afterwards, and a canvas can move its beat late: none of that may
 * put `&present` back in an address that has moved on, or the session End cleared. A reload or a
 * copied link would reopen Present.
 *
 * Run: node --test scripts/tests/story-present-session.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const SESSION = "11111111-1111-4111-8111-111111111111";
const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  NO_CAPABILITIES,
  createPresenterSession,
  forgetPresentationSession,
  setStorageAccount,
  storySessionKey,
} = (
  await runnerImport(`${root}tests/story-player/present-session-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const manifest = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/stories/nav/concept.manifest.json`,
    "utf8",
  ),
);
const STORY_PAGE = `#story/${manifest.story}`;
const PRESENTING = `${STORY_PAGE}&present`;
const FIRST_SCENE = `${STORY_PAGE}/s-open&present&session=${SESSION}`;
const ACCOUNT = { tenantId: "t", id: "u" };
const SAVED = storySessionKey(
  manifest.story,
  `${ACCOUNT.tenantId}:${ACCOUNT.id}`,
  SESSION,
);

setStorageAccount(ACCOUNT);

/** A hosted tab at `&present`, with a session whose scenes in `held` load only when released. */
function presenter({
  held = [],
  existingDom,
  sessionId = SESSION,
  beats = false,
  rehearse = false,
  live = false,
  story = manifest,
} = {}) {
  const dom =
    existingDom ??
    new JSDOM("<!doctype html><body></body>", {
      url: `https://atlas.test/${PRESENTING}`,
    });
  globalThis.window = dom.window;
  globalThis.sessionStorage = dom.window.sessionStorage;
  if (!existingDom) forgetPresentationSession(sessionId);
  const gates = new Map(
    held.map((key) => {
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      let begin;
      const begun = new Promise((resolve) => {
        begin = resolve;
      });
      return [key, { gate, release, begin, begun }];
    }),
  );
  const pauses = [];
  const frames = [];
  const views = [];
  const ports = [];
  /** Per scene: what its live view reads, and who listens (a canvas scene's camera and card). */
  const shown = new Map();
  const session = createPresenterSession({
    manifest: story,
    sessionId,
    rehearse,
    document: dom.window.document,
    hash: dom.window.location.hash,
    adapterFor: (scene) => ({
      capabilities: { ...NO_CAPABILITIES, beats },
      ...(beats
        ? { beats: { count: () => 3, current: () => 0, goTo() {} } }
        : {}),
      load: () => {
        gates.get(scene.id)?.begin();
        return gates.get(scene.id)?.gate ?? Promise.resolve();
      },
      render() {},
      focus() {},
      pause() {
        pauses.push(scene.id);
      },
      dispose() {},
      staticFallback: () => null,
      accessibleDescription: () => scene.id,
      ...(live
        ? {
            live: (() => {
              const entry = { view: null, listeners: new Set() };
              // The runtime may build a scene more than once (neighbours are prepared).
              shown.set(scene.id, [...(shown.get(scene.id) ?? []), entry]);
              return {
                read: () => entry.view,
                apply() {},
                subscribe(listener) {
                  entry.listeners.add(listener);
                  return () => entry.listeners.delete(listener);
                },
              };
            })(),
          }
        : {}),
    }),
    channel: {
      now: () => 0,
      setInterval: () => 0,
      clearInterval() {},
      id: () => `tab-${Math.random()}`,
      open: () => {
        const port = new BroadcastChannel(`present-session-${Math.random()}`);
        port.unref();
        const post = port.postMessage.bind(port);
        port.postMessage = (message) => {
          if (message.type === "state") frames.push(message);
          if (message.type === "view") views.push(message);
          post(message);
        };
        ports.push(port);
        return port;
      },
    },
  });
  return {
    dom,
    session,
    pauses,
    frames,
    views,
    /** The scene's camera or card changed: it now reads `view`. */
    move(key, view) {
      for (const entry of shown.get(key) ?? []) {
        entry.view = view;
        entry.listeners.forEach((listener) => listener());
      }
    },
    /** The audience window forwards a key it was pressed with (`ForwardedOp`). */
    audienceKey(op) {
      for (const port of ports)
        port.onmessage?.({
          data: {
            type: "key",
            storyId: manifest.story,
            sessionId,
            audience: "audience-1",
            op,
          },
        });
    },
    release: (key) => gates.get(key).release(),
    loading: (key) => gates.get(key).begun,
    hash: () => dom.window.location.hash,
    /** Close: `closeToStoryPage` moves the address, then the page disposes the session. */
    close() {
      dom.window.location.hash = STORY_PAGE;
      session.dispose();
    },
    saved: () => dom.window.sessionStorage.getItem(SAVED),
  };
}

/** Everything a released scene runs has finished once a timer has passed. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 15));

test("a live session writes the scene to the address and the tab's saved session", async () => {
  const tab = presenter();
  await tab.session.start();
  assert.equal(tab.hash(), FIRST_SCENE);
  assert.ok(tab.saved());
  tab.session.dispose();
});

test("a first scene that finishes entering after End and Close writes nothing back", async () => {
  const tab = presenter({ held: ["s-open"] });
  const started = tab.session.start();
  await tab.loading("s-open");
  tab.session.end();
  tab.close();
  tab.release("s-open");
  await started;
  await settled();
  assert.equal(tab.hash(), STORY_PAGE);
  assert.equal(tab.saved(), null);
});

test("a first scene that finishes entering after End alone leaves the address and saves nothing", async () => {
  const tab = presenter({ held: ["s-open"] });
  const started = tab.session.start();
  await tab.loading("s-open");
  tab.session.end();
  tab.release("s-open");
  await started;
  await settled();
  assert.equal(tab.hash(), PRESENTING);
  assert.equal(tab.saved(), null);
  assert.equal(tab.session.snapshot().ended, true);
  tab.session.dispose();
});

test("a first scene that finishes entering after the page left, with no End, writes nothing", async () => {
  const tab = presenter({ held: ["s-open"] });
  const started = tab.session.start();
  await tab.loading("s-open");
  tab.close();
  tab.release("s-open");
  await started;
  await settled();
  assert.equal(tab.hash(), STORY_PAGE);
  assert.equal(tab.saved(), null);
});

test("a step already entering its scene when the page left writes nothing", async () => {
  const tab = presenter({ held: ["s-value"] });
  await tab.session.start();
  const stepping = tab.session.show("s-value");
  await settled();
  sessionStorage.clear();
  tab.close();
  tab.release("s-value");
  await stepping;
  await settled();
  assert.equal(tab.hash(), STORY_PAGE);
  assert.equal(tab.saved(), null);
});

test("a beat a scene moves after the page left writes nothing", async () => {
  const tab = presenter();
  await tab.session.start();
  sessionStorage.clear();
  tab.close();
  tab.session.sceneBeat(1);
  assert.equal(tab.hash(), STORY_PAGE);
  assert.equal(tab.saved(), null);
});

test("a beat a scene moves after End writes nothing back", async () => {
  const tab = presenter();
  await tab.session.start();
  tab.session.end();
  assert.equal(tab.saved(), null, "End clears the saved session");
  const address = tab.hash();
  tab.session.sceneBeat(1);
  assert.equal(tab.hash(), address);
  assert.equal(tab.saved(), null);
  tab.session.dispose();
});

test("a beat a live scene moves still reaches the address", async () => {
  const tab = presenter();
  await tab.session.start();
  tab.session.sceneBeat(1);
  assert.equal(tab.hash(), `${STORY_PAGE}/s-open/1&present&session=${SESSION}`);
  tab.session.dispose();
});

test("pointer movement leaves navigation and persistence untouched; boundaries reset it", async () => {
  const tab = presenter();
  const session = tab.session;
  await session.start();
  const point = { x: 0.3, y: 0.7, color: "#00aa66" };
  const before = session.snapshot();
  const saved = tab.saved();
  const hash = tab.hash();
  let resets = 0;
  const unsubscribe = session.onPointerReset(() => resets++);
  for (let i = 0; i < 20; i++) assert.equal(session.pointer(point), true);
  assert.equal(session.snapshot(), before);
  assert.equal(tab.saved(), saved);
  assert.equal(tab.hash(), hash);
  session.sceneBeat(1);
  assert.ok(resets > 0, "a native build clears the held marker");
  const afterBeat = resets;
  const step = session.continue();
  assert.ok(
    resets > afterBeat,
    "navigation clears synchronously before awaiting the adapter",
  );
  await step;
  session.toggleBlank();
  assert.equal(session.pointer(point), false);
  session.toggleBlank();
  assert.equal(session.pointer(point), true);
  session.end();
  assert.equal(session.pointer(point), false);
  unsubscribe();
  tab.close();
});

test("the shown scene's live view is sent as it changes, once per frame at most, and stops with the scene", async () => {
  const tab = presenter({ live: true });
  // Past the session's animation frame (a 16 ms timer where the window has none).
  const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 40));
  await tab.session.start();
  await nextFrame();
  assert.deepEqual(tab.views, [], "a scene that reads nothing sends nothing");
  const area = { x: 0, y: 0, width: 800, height: 450 };
  // A camera tween: three changes before the next animation frame are one view.
  tab.move("s-open", { frame: { ...area, x: 1 }, card: null });
  tab.move("s-open", { frame: { ...area, x: 2 }, card: null });
  tab.move("s-open", { frame: { ...area, x: 3 }, card: "api" });
  await nextFrame();
  assert.equal(tab.views.length, 1);
  assert.deepEqual(tab.views[0].frame, { ...area, x: 3 });
  assert.equal(tab.views[0].card, "api");
  assert.equal(tab.views[0].sceneId, "s-open");
  assert.equal(tab.views[0].frameSeq, tab.frames.at(-1).seq);
  await tab.session.show("s-value");
  await nextFrame();
  const sent = tab.views.length;
  tab.move("s-open", { frame: area, card: null });
  await nextFrame();
  assert.equal(
    tab.views.length,
    sent,
    "a scene no longer shown is not followed",
  );
  tab.move("s-value", { frame: area, card: null });
  await nextFrame();
  assert.equal(tab.views.at(-1).sceneId, "s-value");
  tab.session.toggleBlank();
  const blanked = tab.views.length;
  tab.move("s-value", { frame: { ...area, y: 5 }, card: null });
  await nextFrame();
  assert.equal(tab.views.length, blanked, "Waiting sends no view");
  tab.session.dispose();
});

test("one presentation reload restores its own route history and blank state", async () => {
  const first = presenter();
  await first.session.start();
  await first.session.continue();
  const before = first.session.snapshot().state;
  first.session.toggleBlank();
  assert.equal(first.session.snapshot().blank, true);
  first.session.dispose();
  const reload = presenter({ existingDom: first.dom });
  try {
    await reload.session.start();
    assert.equal(reload.session.snapshot().blank, true);
    assert.equal(
      reload.pauses.at(-1),
      before.node,
      "reload pauses the prepared scene behind waiting",
    );
    assert.deepEqual(
      reload.session.coverage(),
      [],
      "reload does not count a hidden scene as shown",
    );
    assert.deepEqual(reload.session.snapshot().state, before);
    await reload.session.continue();
    assert.equal(
      reload.session.snapshot().blank,
      true,
      "navigation stays private after reload",
    );
    reload.session.toggleBlank();
    assert.equal(reload.session.snapshot().blank, false);
  } finally {
    reload.session.dispose();
  }
  const independent = presenter({
    existingDom: first.dom,
    sessionId: "22222222-2222-4222-8222-222222222222",
  });
  try {
    await independent.session.start();
    assert.equal(independent.session.snapshot().blank, false);
    assert.deepEqual(independent.session.snapshot().state.history, []);
  } finally {
    independent.session.dispose();
  }
});

test("changing account stops the old presentation and its transport", async () => {
  const tab = presenter();
  try {
    await tab.session.start();
    setStorageAccount({ tenantId: "t", id: "other" });
    assert.equal(tab.session.snapshot().unavailable, true);
    const scene = tab.session.snapshot().state.node;
    await tab.session.continue();
    assert.equal(tab.session.snapshot().state.node, scene);
    assert.equal(
      tab.session.pointer({ x: 0.5, y: 0.5, color: "#000000" }),
      false,
    );
  } finally {
    tab.session.dispose();
    setStorageAccount(ACCOUNT);
  }
});

test("a scene finishing after an account switch cannot resurrect navigation or write into the new account", async () => {
  const tab = presenter({ held: ["s-open"] });
  const starting = tab.session.start();
  await tab.loading("s-open");
  setStorageAccount({ tenantId: "t", id: "other" });
  tab.dom.window.location.hash = "#home";
  tab.release("s-open");
  await starting;
  tab.session.sceneBeat(1);
  assert.equal(tab.hash(), "#home");
  assert.equal(tab.session.snapshot().unavailable, true);
  const newKey = storySessionKey(manifest.story, "t:other", SESSION);
  assert.equal(tab.dom.window.sessionStorage.getItem(newKey), null);
  assert.equal(tab.dom.window.sessionStorage.getItem(SAVED), null);
  tab.session.dispose();
  setStorageAccount(ACCOUNT);
});

for (const rehearse of [false, true]) {
  test(`an early Continue waits for native beats during ${rehearse ? "rehearsal" : "presentation"} startup`, async () => {
    const tab = presenter({ held: ["s-open"], beats: true, rehearse });
    const started = tab.session.start();
    const loading = tab.session.snapshot().busy;
    const continued = tab.session.continue();
    try {
      await settled();
      assert.equal(
        tab.session.snapshot().state.node,
        "s-open",
        "loading must not skip the opening scene",
      );
      tab.release("s-open");
      await Promise.all([started, continued]);
      assert.equal(tab.session.snapshot().state.node, "s-open");
      assert.equal(
        tab.session.snapshot().state.beat,
        1,
        "the queued action reveals the first native fragment",
      );
      assert.equal(
        loading,
        true,
        "navigation controls are disabled while loading",
      );
      assert.equal(tab.session.snapshot().busy, false);
    } finally {
      tab.release("s-open");
      tab.session.dispose();
    }
  });
}
test("waiting stays active through private navigation and resumes only on an explicit toggle", async () => {
  const tab = presenter();
  await tab.session.start();
  tab.session.toggleBlank();
  const heldFrames = tab.frames.length;
  const covered = tab.session.coverage();
  await tab.session.show("s-value");
  await tab.session.back();
  await tab.session.show("s-evidence");
  assert.equal(tab.session.snapshot().state.node, "s-evidence");
  assert.equal(tab.session.snapshot().blank, true);
  assert.ok(tab.frames.slice(heldFrames).every((frame) => frame.blank));
  assert.equal(
    tab.pauses.at(-1),
    "s-evidence",
    "the prepared media scene is paused",
  );
  assert.deepEqual(
    tab.session.coverage(),
    covered,
    "private scenes are not recorded as shown",
  );
  tab.session.toggleBlank();
  assert.equal(tab.session.snapshot().blank, false);
  assert.equal(tab.frames.at(-1).blank, false);
  assert.equal(tab.frames.at(-1).sceneId, "s-evidence");
  assert.equal(tab.session.coverage().at(-1).node, "s-evidence");
  tab.session.dispose();
});

test("DG-291: a step that finishes in its own task posts the audience frame before the presenter view hears of it, never busy", async () => {
  const tab = presenter();
  await tab.session.start();
  const heard = [];
  const stop = tab.session.subscribe(() =>
    heard.push({
      busy: tab.session.snapshot().busy,
      frames: tab.frames.length,
    }),
  );
  try {
    for (const press of [
      () => tab.session.continue(),
      () => tab.session.back(),
    ]) {
      const before = tab.frames.length;
      const from = heard.length;
      await press();
      const step = heard.slice(from);
      assert.ok(step.length > 0, "the presenter view hears of the step");
      assert.ok(
        step.every((call) => !call.busy),
        "a step that never waits shows no busy state",
      );
      assert.ok(
        step[0].frames > before,
        "the audience frame is posted before the presenter view renders",
      );
    }
  } finally {
    stop();
    tab.session.dispose();
  }
});

test("DG-291: a step whose scene is still loading shows the busy state until it arrives", async () => {
  const tab = presenter({ held: ["s-evidence"] });
  await tab.session.start();
  const navigating = tab.session.show("s-evidence");
  try {
    await tab.loading("s-evidence");
    await settled();
    assert.equal(tab.session.snapshot().busy, true);
    tab.release("s-evidence");
    await navigating;
    assert.equal(tab.session.snapshot().busy, false);
    assert.equal(tab.session.snapshot().state.node, "s-evidence");
  } finally {
    tab.release("s-evidence");
    tab.session.dispose();
  }
});

test("waiting enabled while the selected scene loads pauses it before publishing its frame", async () => {
  const tab = presenter({ held: ["s-evidence"] });
  await tab.session.start();
  const navigating = tab.session.show("s-evidence");
  await settled();
  tab.session.toggleBlank();
  const heldFrames = tab.frames.length;
  tab.release("s-evidence");
  await navigating;
  assert.equal(tab.session.snapshot().blank, true);
  assert.equal(tab.pauses.at(-1), "s-evidence");
  assert.ok(tab.frames.slice(heldFrames).every((frame) => frame.blank));
  tab.session.dispose();
});

test("waiting enabled while the initial scene loads pauses the finished scene too", async () => {
  const tab = presenter({ held: ["s-open"] });
  const starting = tab.session.start();
  await tab.loading("s-open");
  tab.session.toggleBlank();
  tab.release("s-open");
  await starting;
  assert.equal(tab.session.snapshot().blank, true);
  assert.equal(tab.pauses.at(-1), "s-open");
  assert.equal(tab.frames.at(-1).blank, true);
  assert.deepEqual(tab.session.coverage(), []);
  tab.session.dispose();
});

test("explicit resume during a queued private navigation shows the prepared scene when ready", async () => {
  const tab = presenter({ held: ["s-evidence"] });
  await tab.session.start();
  tab.session.toggleBlank();
  const navigating = tab.session.show("s-evidence");
  await settled();
  assert.equal(tab.session.snapshot().blank, true);
  tab.session.toggleBlank();
  assert.equal(tab.frames.at(-1).blank, false);
  tab.release("s-evidence");
  await navigating;
  assert.equal(tab.session.snapshot().blank, false);
  assert.equal(tab.frames.at(-1).sceneId, "s-evidence");
  assert.equal(tab.frames.at(-1).blank, false);
  tab.session.dispose();
});

test("DG-412: the pad's moves run in the presenter, and the audience window's forwarded keys press them", async () => {
  const tab = presenter();
  const { session } = tab;
  await session.start();
  const at = () => {
    const { state } = session.snapshot();
    return [state.node, state.stack.length];
  };
  await session.move("back");
  assert.deepEqual(at(), ["s-open", 0], "nothing before the first scene");
  await session.move("next");
  assert.deepEqual(at(), ["s-overview", 0]);
  await session.move("down");
  assert.deepEqual(at(), ["s-arch", 1]);
  await session.move("down");
  assert.deepEqual(
    at(),
    ["s-security", 2],
    "Down again: s-arch has a detour of its own, so Down goes deeper (DG-442)",
  );
  await session.move("up");
  assert.deepEqual(at(), ["s-arch", 1], "Up: back out of it");
  await session.move("next");
  assert.deepEqual(at(), ["s-overview", 0], "Right at a detour's end returns");
  // The audience window forwards its arrows; they are the same presses.
  tab.audienceKey("explore");
  await settled();
  assert.deepEqual(at(), ["s-arch", 1]);
  tab.audienceKey("explore");
  await settled();
  assert.deepEqual(
    at(),
    ["s-security", 2],
    "a forwarded Down goes where the presenter's Down goes: into s-arch's own detour",
  );
  tab.audienceKey("continue");
  await settled();
  assert.deepEqual(
    at(),
    ["s-arch", 1],
    "Right at the inner detour's end returns",
  );
  tab.audienceKey("continue");
  await settled();
  assert.deepEqual(at(), ["s-overview", 0]);
  session.dispose();
});

test("DG-412: J forwarded by the audience window follows the scene's link, as the presenter's J does", async () => {
  // s-open links to s-evidence (an authored go-to): J leaves the line and does not return.
  const story = {
    ...manifest,
    connections: [
      ...manifest.connections,
      {
        id: "cn-jump",
        from: "s-open",
        to: "s-evidence",
        meaning: "goto",
        label: "Jump to the evidence",
        via: null,
      },
    ],
  };
  const tab = presenter({ story });
  const { session } = tab;
  await session.start();
  const at = () => [
    session.snapshot().state.node,
    session.snapshot().state.beat,
  ];
  assert.deepEqual(at(), ["s-open", 0]);
  tab.audienceKey("link");
  await settled();
  assert.deepEqual(
    at(),
    ["s-evidence", 0],
    "a forwarded J jumps along the link",
  );
  session.dispose();
});
