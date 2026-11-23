/**
 * DG-412 (RS-32 v2 target-24 to target-26, README "Presenting" points 1-5): the presenter's
 * chrome and keys, rendered in jsdom over a real presenter session.
 *
 * - "Next press" (`nextPress`): the frame is where the next press of Next lands, at its build,
 *   for every place of a walk (builds, scenes, a detour's end, the last press).
 * - The view: a top bar with five icons, the pad under the scene, "Next press" with the scene's
 *   detours, the notes (one muted line when empty); no splitter, no previous-scene preview, no
 *   card. Ten controls besides the map, the stage and the detours, and no follow-up (owner ruling
 *   2026-11-22); B and S, the keys that run the waiting screen and find, are on their tooltips.
 *   The pad's presenter names are on its buttons from the first render.
 * - The keys: the arrows move the story also while a native scene has the focus (its letters stay
 *   with it), `J` follows the scene's link, and keys typed in the story map stay with the map.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-presenter-layout.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const { createNavigator } = await load("src/story-player/navigation.ts");
const { padModel } = await load("src/story-player/chrome/pad-model.ts");
const { nextPress, NEXT_PRESS_TEXT } = await load(
  "src/story-player/present/next-press.ts",
);
const { PresenterView, PRESENTER_FLOW_HEIGHT } = await load(
  "src/story-player/present/presenter-view.tsx",
);
const { navigatorHeight, NAVIGATOR, STOP_BOX } = await load(
  "src/story-studio/navigator-layout.ts",
);
const {
  NO_CAPABILITIES,
  createPresenterSession,
  forgetPresentationSession,
  setStorageAccount,
} = await load("tests/story-player/present-session-entry.ts");
const { StoryPad } = await load("src/story-player/chrome/story-pad.tsx");
const { PresenterStoryMap } = await load(
  "src/story-player/present/presenter-story-map.tsx",
);
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");

const SESSION = "44444444-4444-4444-8444-444444444444";
const concept = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/stories/nav/concept.manifest.json`,
    "utf8",
  ),
);
/** The concept story with a link on s-open (to s-evidence) and no notes on s-value. */
const story = {
  ...concept,
  scenes: concept.scenes.map((s) =>
    s.id === "s-value" ? { ...s, notes: "" } : s,
  ),
  connections: [
    ...concept.connections,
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
setStorageAccount({ tenantId: "t", id: "u" });

const tick = () => new Promise((resolve) => setTimeout(resolve, 15));

// ── nextPress ──

test("Next press shows where the next press lands, at its build, on every place of a walk", () => {
  // s-overview has two builds, so the walk crosses a build, a scene, a detour and its end.
  const nav = createNavigator(concept, {
    resolvedBeats: (key) => (key === "s-overview" ? 2 : 1),
  });
  let s = nav.start("rt-exec");
  const walk = ["next", "next", "down", "down", "up", "next", "next"];
  const seen = [];
  for (const direction of [...walk, "next", "next", "next", "next"]) {
    const coming = nextPress(nav, s);
    const after = nav.move(s, "next");
    if (coming.kind === "frame") {
      assert.deepEqual(
        [coming.scene, coming.beat],
        [after.node, after.beat],
        `from ${s.node}@${s.beat}: the frame is the next press's place`,
      );
      assert.equal(coming.caption, padModel(nav, s).next.tooltip);
    }
    seen.push(`${s.node}@${s.beat}:${coming.kind}`);
    s = direction === "next" ? after : nav.move(s, direction);
  }
  assert.ok(seen.includes("s-overview@0:frame"), "a build of the scene");
  assert.ok(
    seen.some((p) => p.startsWith("s-arch") || p.startsWith("s-engine")),
    "a detour",
  );
  // The last press: no frame, the end of the route.
  const last = nav.jump(nav.start("rt-exec"), "s-next");
  assert.deepEqual(nextPress(nav, last), {
    kind: "end",
    caption: NEXT_PRESS_TEXT.end("Executive walkthrough"),
  });
});

test("Next press at a detour's end shows the scene it hangs from, at the build it was left on", () => {
  const nav = createNavigator(concept, {
    resolvedBeats: (key) => (key === "s-overview" ? 2 : 1),
  });
  const s = nav.start("rt-exec");
  const atBuild2 = nav.move(nav.move(s, "next"), "next");
  assert.deepEqual([atBuild2.node, atBuild2.beat], ["s-overview", 1]);
  const detour = nav.move(atBuild2, "down");
  const coming = nextPress(nav, detour);
  assert.equal(coming.kind, "frame");
  assert.deepEqual([coming.scene, coming.beat], ["s-overview", 1]);
});

// ── The view ──

function presenting(manifest = story) {
  window.location.hash = `#story/${manifest.story}&present`;
  forgetPresentationSession(SESSION);
  return createPresenterSession({
    manifest,
    sessionId: SESSION,
    rehearse: false,
    document,
    hash: window.location.hash,
    adapterFor: (scene) => ({
      // s-demo is a native scene (its canvas keeps every key but the arrows).
      capabilities: { ...NO_CAPABILITIES, native: scene.id === "s-demo" },
      load: () => Promise.resolve(),
      render(container) {
        const button = document.createElement("button");
        button.dataset.canvas = scene.id;
        container.append(button);
      },
      focus() {},
      pause() {},
      dispose() {},
      staticFallback: () => null,
      accessibleDescription: () => scene.id,
    }),
    channel: {
      now: () => 0,
      setInterval: () => 0,
      clearInterval() {},
      id: () => `tab-${Math.random()}`,
      open: () => {
        const port = new BroadcastChannel(`present-layout-${Math.random()}`);
        port.unref();
        return port;
      },
    },
  });
}

async function view(props = {}, manifest = story) {
  const session = presenting(manifest);
  await session.start();
  const container = document.createElement("div");
  document.body.append(container);
  const rootNode = createRoot(container);
  const map = h(
    "div",
    { "data-slot": "present-story-map" },
    h("button", { type: "button", "data-map-card": "" }, "card"),
  );
  await act(async () =>
    rootNode.render(
      h(PresenterView, {
        session,
        map,
        onReader() {},
        audienceUrl: "/audience",
        ...props,
      }),
    ),
  );
  const $ = (selector) => container.querySelector(selector);
  const $$ = (selector) => [...container.querySelectorAll(selector)];
  return {
    session,
    $,
    $$,
    at: () => [session.snapshot().state.node, session.snapshot().state.beat],
    async settle() {
      await act(async () => {
        await tick();
        await session.idle?.();
      });
    },
    async key(target, key) {
      await act(async () => {
        target.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );
        await tick();
        await session.idle?.();
      });
    },
    async click(element) {
      await act(async () => {
        element.dispatchEvent(
          new window.MouseEvent("click", { bubbles: true }),
        );
        await tick();
        await session.idle?.();
      });
    },
    async close() {
      await act(async () => rootNode.unmount());
      container.remove();
      session.dispose();
    },
  };
}

test("the presenter's chrome is the target's: five top-bar icons, the pad, Next press, notes; no splitter, no previous preview", async () => {
  const v = await view();
  try {
    const header = v.$('[data-slot="presenter-view"] header');
    const icons = [...header.querySelectorAll("[data-present-control]")].map(
      (el) => el.getAttribute("data-present-control"),
    );
    assert.deepEqual(icons, [
      "open-audience",
      "blank",
      "search",
      "reader",
      "end",
    ]);
    for (const el of header.querySelectorAll("[data-present-control]")) {
      assert.equal(el.textContent.trim(), "", "an icon, no word on it");
      assert.ok(el.classList.contains("size-8"), "one size: 32 px");
      assert.ok(el.getAttribute("aria-label"), "named");
    }
    // The audience window's state is shown on its icon (a dot while closed), not as a line.
    assert.ok(
      header.querySelector(
        '[data-present-control="open-audience"] [data-slot="present-audience-dot"]',
      ),
      "the closed audience window's dot",
    );
    assert.ok(
      v
        .$('[data-slot="present-audience-status"]')
        .classList.contains("sr-only"),
      "the status line is for assistive technology only",
    );
    // The buttons besides the top bar's: the pad (four directions, a link here) and nothing else.
    const pad = v.$('[data-slot="present-pad"] [data-slot="story-pad"]');
    assert.ok(pad, "the pad under the scene");
    assert.deepEqual(
      [...pad.querySelectorAll("[data-pad]")].map((b) => b.dataset.pad),
      ["link", "back", "up", "down", "next"],
    );
    assert.equal(
      v.$('[data-pad="next"]').getAttribute("data-present-control"),
      "continue",
    );
    assert.equal(v.$$("[data-present-resize]").length, 0, "no splitter");
    assert.equal(v.$$('[role="separator"]').length, 0, "no resize control");
    assert.equal(
      v.$$(
        '[data-slot="present-preview-previous"], [data-slot="present-previews"]',
      ).length,
      0,
      "no previous-scene preview",
    );
    assert.equal(v.$$('[data-slot="present-upcoming"]').length, 0);
    // The scene column and the right column, one hairline between.
    const side = v.$('[data-slot="present-side"]');
    assert.ok(side.className.includes("sm:border-l"), "one hairline");
    assert.equal(
      side.querySelectorAll(".rounded-lg.border").length,
      0,
      "no card",
    );
    // The flow under the scene and pad (target-24): no panel, card or padding around it, and
    // high enough for a stop's two detours under a link's arc, every title whole; the scene
    // column reserves that height with the pad's row.
    const flowPanel = v.$('[data-slot="present-map-panel"]');
    assert.equal(flowPanel.style.height, `${PRESENTER_FLOW_HEIGHT}px`);
    assert.doesNotMatch(
      flowPanel.className,
      /(^|\s)(bg-|border|rounded|shadow|p[tbyx]?-)/,
      "no box around the flow",
    );
    const twoDetoursUnderALink = navigatorHeight({
      links: [{ id: "l", from: "a", to: "b", label: null }],
      stops: [{ id: "a" }],
      detours: [0, 1].map((n) => ({
        y: STOP_BOX.height + NAVIGATOR.detour.gap + n * NAVIGATOR.detour.pitch,
      })),
    });
    assert.ok(
      twoDetoursUnderALink <= PRESENTER_FLOW_HEIGHT,
      `the flow holds two detours' titles (${twoDetoursUnderALink} <= ${PRESENTER_FLOW_HEIGHT})`,
    );
    const column = v.$('[data-slot="present-scene-column"]');
    assert.equal(
      column.style.getPropertyValue("--present-flow"),
      `${PRESENTER_FLOW_HEIGHT}px`,
    );
    assert.ok(
      v
        .$('[data-slot="present-scene-head"]')
        .className.includes("var(--present-flow)"),
      "the scene leaves the flow's height free",
    );
    // Next press: the next scene at its first build, its caption the pad's Next tooltip.
    assert.equal(
      v.$('[data-slot="present-next-press"] h2').textContent,
      "Next press",
    );
    assert.equal(
      v.$('[data-slot="present-preview-next"]').dataset.scene,
      "s-overview",
    );
    assert.equal(
      v.$('[data-slot="present-next"]').textContent,
      v.session.nav().title("s-overview"),
    );
    // The notes, at 18/28.
    assert.match(
      v.$('[data-slot="present-notes"]').textContent,
      /Open with the customer's question\./,
    );
    assert.ok(
      v.$('[data-slot="present-notes"] .text-\\[18px\\].leading-7'),
      "notes at 18/28",
    );
    assert.match(
      v.$('[data-slot="present-position"]').textContent,
      /^Scene 1 of 6 · /,
    );
  } finally {
    await v.close();
  }
});

test("the presenter has exactly ten controls, the target's: five top-bar icons and the pad's five; no follow-up", async () => {
  const v = await view();
  try {
    assert.deepEqual(v.at(), ["s-open", 0], "a scene with a link, no detours");
    const presenter = v.$('[data-slot="presenter-view"]');
    const controls = [
      ...presenter.querySelectorAll(
        'button, a[href], [role="button"], [role="menuitem"], input, select, textarea',
      ),
    ].filter(
      (el) =>
        !el.closest('[data-slot="present-story-map"]') &&
        !v.session.stage.contains(el),
    );
    assert.deepEqual(
      controls.map(
        (el) =>
          el.getAttribute("data-present-control") ??
          `pad:${el.getAttribute("data-pad")}`,
      ),
      [
        "open-audience",
        "blank",
        "search",
        "reader",
        "end",
        "pad:link",
        "back",
        "return",
        "pad:down",
        "continue",
      ],
    );
    assert.equal(controls.length, 10);
    assert.equal(
      v.$$("[data-story-follow-up]").length,
      0,
      "no follow-up control in the presenter",
    );
    for (const el of controls)
      assert.doesNotMatch(
        el.getAttribute("aria-label") ?? "",
        /follow-up/i,
        "no control names a follow-up",
      );
    // The waiting screen and find keep today's keys, and their tooltips say so.
    assert.equal(
      v.$('[data-present-control="blank"]').getAttribute("aria-keyshortcuts"),
      "B",
    );
    assert.equal(
      v.$('[data-present-control="search"]').getAttribute("aria-keyshortcuts"),
      "S",
    );
    await v.key(document.body, "b");
    assert.equal(
      v.session.snapshot().blank,
      true,
      "B shows the waiting screen",
    );
    await v.key(document.body, "b");
    assert.equal(v.session.snapshot().blank, false, "B again resumes");
  } finally {
    await v.close();
  }
});

test("the pad carries the presenter's control names from its first render", () => {
  const nav = createNavigator(concept);
  const html = renderToStaticMarkup(
    h(StoryPad, {
      model: padModel(nav, nav.move(nav.start("rt-exec"), "next")),
      onAction() {},
      controlData: {
        next: { "data-present-control": "continue" },
        back: { "data-present-control": "back" },
        up: { "data-present-control": "return" },
      },
    }),
  );
  for (const [pad, name] of [
    ["next", "continue"],
    ["back", "back"],
    ["up", "return"],
  ])
    assert.match(
      html,
      new RegExp(
        `<button[^>]*data-present-control="${name}"[^>]*data-pad="${pad}"`,
      ),
      `${pad} is named ${name} in the server markup, before any effect`,
    );
  assert.doesNotMatch(html, /data-present-control="[^"]*"[^>]*data-pad="down"/);
});

test("the detours of the scene are offered under Next press; inside one the line says where it hangs from", async () => {
  const v = await view();
  try {
    await v.click(v.$('[data-pad="next"]'));
    assert.deepEqual(v.at(), ["s-overview", 0]);
    const detours = v.$$('[data-present-control="explore"]');
    assert.deepEqual(
      detours.map((d) => d.dataset.edge),
      ["cn-arch", "cn-engine"],
    );
    // Bare arrow links, as the reader's line (target-25): no plate, no ring.
    for (const d of detours) {
      const classes = [...d.classList];
      assert.equal(
        classes.some((c) => c === "bg-secondary" || c.startsWith("inset-ring")),
        false,
        `${d.dataset.edge} has no gray plate`,
      );
      assert.ok(d.querySelector("svg"), "an arrow icon");
    }
    assert.ok(
      v
        .$('[data-slot="present-explore"]')
        .textContent.startsWith("Detours from here"),
    );
    await v.click(detours[1]);
    assert.deepEqual(v.at(), ["s-engine", 0]);
    assert.equal(v.$$('[data-present-control="explore"]').length, 0);
    assert.match(
      v.$('[data-slot="present-position"]').textContent,
      /^Detour from scene 2 · /,
    );
    // Right at the detour's end: back to its scene; Next press said so.
    assert.equal(
      v.$('[data-slot="present-preview-next"]').dataset.scene,
      "s-overview",
    );
    await v.click(v.$('[data-present-control="continue"]'));
    assert.deepEqual(v.at(), ["s-overview", 0]);
    // A scene without notes: one muted line.
    await v.click(v.$('[data-pad="next"]'));
    assert.deepEqual(v.at(), ["s-value", 0]);
    const empty = v.$('[data-slot="present-notes"] p');
    assert.equal(empty.textContent, "No notes for this scene.");
    assert.ok(empty.classList.contains("text-muted-foreground"));
  } finally {
    await v.close();
  }
});

test("inside a detour, Next press draws the diagram it returns to, at the next press's build", async () => {
  // The scene the detours hang from is a diagram: no thumbnail service, so the frame draws it in
  // the browser (the figure renderer, as the stage shows it), never an empty box.
  const diagrams = {
    ...story,
    scenes: story.scenes.map((s) =>
      s.id === "s-overview" ? { ...s, type: "diagram" } : s,
    ),
  };
  const drawn = [];
  const livePicture = (entry, beat) => {
    drawn.push(`${entry.id}:${beat}`);
    return h("span", { "data-live-picture": entry.id });
  };
  const v = await view({ livePicture }, diagrams);
  try {
    await v.click(v.$('[data-pad="next"]'));
    await v.click(v.$('[data-pad="down"]'));
    assert.deepEqual(v.at(), ["s-arch", 0]);
    const frame = v.$('[data-slot="present-preview-next"]');
    assert.equal(frame.dataset.scene, "s-overview");
    assert.equal(
      frame.querySelector("[data-live-picture]")?.dataset.livePicture,
      "s-overview",
      "the frame draws the scene the next press returns to",
    );
    assert.ok(
      drawn.includes(`s-overview:${frame.dataset.beat}`),
      `drawn at the next press's build: ${drawn.join(", ")}`,
    );
    assert.equal(
      v.$('[data-slot="present-next"]').textContent,
      padModel(v.session.nav(), v.session.snapshot().state).next.tooltip,
      "its caption is the next press's, as for any other",
    );
  } finally {
    await v.close();
  }
});

test("Next press asks the figure renderer for the stage's look: no title block, no legend, the build's step", async () => {
  // Visual review round 2 (target-26): the map card's exported picture carried the sheet's title
  // block and legend, which the stage does not show.
  const { nextPressFigure, NEXT_PRESS_LOOK } = await load(
    "/src/managed/studio-scene-render.tsx",
  );
  assert.deepEqual(NEXT_PRESS_LOOK, {
    background: true,
    dots: true,
    titleCard: false,
    legend: false,
  });
  const diagram = {
    id: "s-d",
    type: "diagram",
    title: "D",
    documentId: "doc",
    revisionId: "rev",
    beats: 3,
  };
  const at1 = nextPressFigure(diagram, 1);
  assert.equal(at1.look.titleCard, false);
  assert.equal(at1.look.legend, false);
  assert.equal(at1.lens, "technical");
  assert.deepEqual(at1.part, {
    documentId: "doc",
    revisionId: "rev",
    publicationId: null,
  });
  assert.equal(at1.step, 2, "beat 1 is the second step");
  assert.equal(nextPressFigure(diagram, 9).step, 3, "clamped to the last step");
  assert.equal(
    nextPressFigure({ ...diagram, beats: undefined }, 0).step,
    undefined,
    "one position: the whole drawing",
  );
  assert.equal(nextPressFigure({ ...diagram, type: "slide" }, 0), null);
});

test("the arrows move the story also while a native scene or the map has the focus; J follows the link; the map keeps its other keys", async () => {
  const v = await view();
  try {
    // J on s-open: the link to s-evidence.
    await v.key(document.body, "j");
    assert.deepEqual(v.at(), ["s-evidence", 0], "J follows the scene's link");
    await v.key(document.body, "ArrowLeft");
    assert.deepEqual(v.at(), ["s-open", 0], "Left: back to where J left");
    // To s-demo, a native scene, and focus its canvas.
    for (const _ of [1, 2, 3]) await v.key(document.body, "ArrowRight");
    assert.deepEqual(v.at(), ["s-demo", 0]);
    const canvas = v.session.stage.querySelector('[data-canvas="s-demo"]');
    assert.ok(canvas, "the native scene is drawn");
    canvas.focus();
    await v.key(canvas, "b");
    assert.equal(v.session.snapshot().blank, false, "the canvas keeps B");
    await v.key(canvas, "ArrowRight");
    assert.deepEqual(
      v.at(),
      ["s-evidence", 0],
      "an arrow moves the story from the canvas",
    );
    // DG-413: the story map is the navigator. Its arrows move the story (the two-direction
    // rule); its other keys stay with it.
    const card = v.$("[data-map-card]");
    card.focus();
    await v.key(card, "b");
    assert.equal(v.session.snapshot().blank, false, "the map keeps B");
    await v.key(card, "ArrowLeft");
    assert.deepEqual(
      v.at(),
      ["s-demo", 0],
      "an arrow moves the story from the map",
    );
  } finally {
    await v.close();
  }
});

test("the presenter's flow is the navigator, its frames flush with the scene's left edge", async () => {
  // The map's section frames read the viewport's transform (studio-groups.tsx).
  globalThis.DOMMatrix ??= class {
    constructor() {
      this.a = 1;
      this.e = 0;
      this.f = 0;
    }
  };
  const session = presenting(story);
  await session.start();
  const container = document.createElement("div");
  document.body.append(container);
  const rootNode = createRoot(container);
  try {
    await act(async () =>
      rootNode.render(
        h(
          ThemeProvider,
          { storageKey: null },
          h(PresenterStoryMap, { session }),
        ),
      ),
    );
    const map = container.querySelector("[data-navigator]");
    assert.ok(map, "the one story map, drawn as the navigator");
    assert.equal(
      map.getAttribute("data-navigator-inset"),
      String(NAVIGATOR.flush),
      "no reader's margin in from the scene's left edge",
    );
  } finally {
    await act(async () => rootNode.unmount());
    container.remove();
    session.dispose();
  }
});
