/**
 * DG-367: a real slide adapter tells the player's stage its own motion, and a render-mode page
 * plays nothing (RS-32 motion contract section 2).
 *
 * - `motion()` reports the header's `transition=`, never the design's stage transition the slide
 *   draws with when it names none: a slide naming none must not beat the design's meaning map
 *   (place 4) as if it were the scene's own transition (place 2).
 * - `auto-animate=true` reaches the stage: `motion().autoAnimate` and `data-slide-auto-animate`.
 * - `StoryPage` and `createStorySession` take `renderMode`: the stage then plays `none`.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-slide-motion.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";

installDom();
// The stage animates (scene-stage.ts); jsdom has no Web Animations.
window.HTMLElement.prototype.animate = function () {
  return {
    finished: new Promise(() => undefined),
    cancel() {},
    addEventListener() {},
  };
};
document.documentElement.dataset.motionPref = "full";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
  ],
});
after(() => server.close());
const load = (file) => server.ssrLoadModule(`${root}${file}`);
const { createStorySession } = await load(
  "src/story-player/page/story-session.ts",
);
const { StoryPage } = await load("src/story-player/page/story-page.tsx");
const { createSlideAdapter } = await load(
  "src/story-player/slide/slide-adapter.ts",
);
const { deckSlides } = await load("src/story-player/slide/slide-deck.ts");
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");

const sample = await sampleDesign();
// The design's stage transition differs from both the meaning map and the slides' own.
const template = {
  ...sample,
  stage: { ...(sample.stage ?? {}), transition: "zoom" },
};
const source = `---
kind: customer-pitch
template: corporate
title: Slide motion
---

--- {#s-none layout=title-content}
# Names none

--- {#s-own layout=title-content transition=slide}
# Names slide

--- {#s-auto layout=title-content auto-animate=true}
# Animates

--- {#s-off layout=title-content transition=none}
# Names none explicitly
`;
const authored = compilePresentation(source, contract).tree.slides;
const story = "11111111-1111-4111-8111-111111111111";
const scene = (id) => ({
  id,
  status: "ok",
  type: "slide",
  title: id,
  documentId: "story",
  revisionId: "story-revision",
  revisionKind: "draft",
  capabilities: ["show"],
  beats: 1,
});
const manifestOf = (stops) => ({
  story,
  title: "Slide motion",
  revisionId: "story-revision",
  resolvedAt: "2026-11-21T00:00:00Z",
  scenes: authored.map((slide) => scene(slide.id)),
  routes: [{ id: "main", title: "Main", default: true, stops }],
  connections: [],
  sections: [],
  // The design as the manifest sends it: stage zoom, continue by meaning fade.
  design: {
    stage: { transition: "zoom" },
    motion: {
      transitions: ["none", "fade", "slide", "zoom"],
      animations: ["appear"],
      exits: ["disappear"],
      speeds: { fast: 200, base: 400, slow: 700 },
      easings: ["standard", "enter", "exit"],
      meaning: { continue: "fade" },
    },
  },
});
const adapterFor =
  (mode = "present", design = template) =>
  (entry) =>
    createSlideAdapter(entry, {
      mode,
      showRevisionBanner: false,
      load: async () => {
        const node = authored.find((slide) => slide.id === entry.id);
        const [slide] = deckSlides({ slides: [node] }, design);
        return { slide, template: design };
      },
    });

async function drawn(id, mode = "present", design = template) {
  const adapter = adapterFor(mode, design)(scene(id));
  await adapter.load();
  const container = document.createElement("section");
  document.body.append(container);
  await act(async () => adapter.render(container));
  return {
    adapter,
    container,
    async close() {
      await act(async () => adapter.dispose());
      container.remove();
    },
  };
}

test("a slide reports its header's transition and never the design's stage transition", async () => {
  const own = await drawn("s-own");
  const none = await drawn("s-none");
  try {
    assert.equal(own.adapter.motion().transition, "slide");
    assert.equal(
      none.adapter.motion().transition,
      null,
      "a slide naming none leaves the order to the story default and the design",
    );
    // The drawn attribute keeps the stage fallback for the reader's transition chrome.
    assert.equal(
      none.container.querySelector("[data-slide-transition]").dataset
        .slideTransition,
      "zoom",
    );
  } finally {
    await own.close();
    await none.close();
  }
});

// One rule with the manifest's producer (server/managed/story-resolution.mjs `slideMotion`): a
// header transition the design does not list is no transition of the slide's own.
test("a slide naming a transition its design does not list reports none of its own", async () => {
  const unlisted = {
    ...template,
    motion: { ...template.motion, transitions: ["none", "fade", "zoom"] },
  };
  const own = await drawn("s-own", "present", unlisted);
  // `none` too: a design that does not list it leaves the slide without a transition of its own.
  const off = await drawn("s-off", "present", {
    ...template,
    motion: { ...template.motion, transitions: ["fade", "slide", "zoom"] },
  });
  const listed = await drawn("s-off");
  try {
    assert.equal(own.adapter.motion().transition, null);
    assert.equal(off.adapter.motion().transition, null);
    assert.equal(listed.adapter.motion().transition, "none");
  } finally {
    await own.close();
    await off.close();
    await listed.close();
  }
});

test("a slide reports auto-animate=true, in motion() and in the drawn slide", async () => {
  const auto = await drawn("s-auto");
  const plain = await drawn("s-own");
  try {
    assert.equal(auto.adapter.motion().autoAnimate, true);
    assert.equal(
      auto.container.querySelector("[data-slide-auto-animate]")?.dataset
        .slideAutoAnimate,
      "true",
    );
    assert.equal(plain.adapter.motion().autoAnimate, false);
    assert.equal(
      plain.container.querySelector("[data-slide-auto-animate]"),
      null,
    );
  } finally {
    await auto.close();
    await plain.close();
  }
});

test("a render-mode slide reports none and no auto-animate", async () => {
  const auto = await drawn("s-auto", "render");
  try {
    assert.deepEqual(auto.adapter.motion(), {
      transition: "none",
      autoAnimate: false,
    });
    assert.equal(
      auto.container.querySelector("[data-slide-auto-animate]"),
      null,
    );
  } finally {
    await auto.close();
  }
});

async function session(stops, options = {}) {
  const stage = document.createElement("main");
  document.body.append(stage);
  window.history.replaceState({}, "", `#story/${story}/${stops[0]}&present`);
  const s = createStorySession({
    manifest: manifestOf(stops),
    stage,
    mode: "present",
    hash: window.location.hash,
    writeHash: () => undefined,
    adapters: () => adapterFor(),
    ...options,
  });
  await act(async () => s.open());
  return {
    s,
    async continue() {
      const op = s
        .snapshot()
        .nav.available(s.snapshot().state)
        .find((candidate) => candidate.op === "continue");
      assert.ok(op, "continue available");
      await act(async () => s.run(op));
      await act(async () => s.idle());
    },
    async close() {
      await act(async () => s.dispose());
      stage.remove();
    },
  };
}

test("entering a slide that names none plays the design's meaning, not its stage transition", async () => {
  const p = await session(["s-own", "s-none"]);
  try {
    await p.continue();
    assert.equal(p.s.snapshot().state.node, "s-none");
    assert.deepEqual(p.s.snapshot().transition, {
      name: "fade",
      direction: "forward",
    });
  } finally {
    await p.close();
  }
});

test("a session in render mode plays none; without it the slide's own transition plays", async () => {
  const playing = await session(["s-none", "s-own"]);
  const still = await session(["s-none", "s-own"], { renderMode: true });
  try {
    await playing.continue();
    await still.continue();
    assert.equal(playing.s.snapshot().transition.name, "slide");
    assert.equal(still.s.snapshot().state.node, "s-own");
    assert.equal(still.s.snapshot().transition.name, "none");
  } finally {
    await playing.close();
    await still.close();
  }
});

test("StoryPage passes renderMode to its session", async () => {
  const run = async (renderMode) => {
    const host = document.createElement("div");
    document.body.append(host);
    window.history.replaceState({}, "", `#story/${story}/s-none&present`);
    let session = null;
    const reactRoot = createRoot(host);
    await act(async () =>
      reactRoot.render(
        createElement(StoryPage, {
          manifest: manifestOf(["s-none", "s-own"]),
          mode: "present",
          hash: `#story/${story}/s-none&present`,
          adapters: () => adapterFor(),
          onSession: (created) => {
            session = created;
          },
          ...(renderMode ? { renderMode: true } : {}),
        }),
      ),
    );
    assert.ok(session, "the page made a session");
    await act(async () => session.idle());
    const op = session
      .snapshot()
      .nav.available(session.snapshot().state)
      .find((candidate) => candidate.op === "continue");
    await act(async () => session.run(op));
    await act(async () => session.idle());
    const name = session.snapshot().transition?.name;
    await act(async () => reactRoot.unmount());
    host.remove();
    return name;
  };
  assert.equal(await run(false), "slide");
  assert.equal(await run(true), "none");
});
