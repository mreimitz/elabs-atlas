/**
 * DG-370: a scene link in a rendered slide, followed in each player session (the story page,
 * the presenter and the reader), with the real slide adapter drawing the slide into its shadow
 * root. A click on a linked element, or Enter on a linked run of words, lands on the scene as a
 * go-to that keeps the way back (one frame on the stack, the derived connection named), the
 * page does not navigate (the hash is the session's, never `#s-detail`), and Return comes back
 * to the scene and beat the link left.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-links-sessions.test.mjs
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
const { createPresenterSession } = await load(
  "src/story-player/present/presenter-session.ts",
);
const { createExploreSession } = await load(
  "src/story-player/explore/explore-session.ts",
);
const { createSlideAdapter } = await load(
  "src/story-player/slide/slide-adapter.ts",
);
const { deckSlides } = await load("src/story-player/slide/slide-deck.ts");
const { act } = await import("react");
const template = await sampleDesign();

const source = `---
kind: customer-pitch
template: corporate
title: Session links
---

--- {#s-open layout=title-content}
# Open

See [the detail](#s-detail) first.

:::box{#b-go x=4 y=40 w=30 h=20 link="#s-detail"}
Go to the detail
:::

--- {#s-next layout=title-content}
# Next

--- {#s-detail layout=title-content}
# Detail
`;
const compilation = compilePresentation(source, contract);
const authored = compilation.tree.slides;
assert.deepEqual(
  compilation.links?.map((l) => l.target.scene),
  ["s-detail", "s-detail"],
  "the compiler reads both links",
);
const story = "22222222-2222-4222-8222-222222222222";
const LINK = "link:s-open:s-detail";
const manifest = {
  story,
  title: "Session links",
  revisionId: "story-revision",
  resolvedAt: "2026-11-22T00:00:00Z",
  scenes: authored.map((slide) => ({
    id: slide.id,
    status: "ok",
    type: "slide",
    title: slide.id,
    documentId: "story",
    revisionId: "story-revision",
    revisionKind: "draft",
    capabilities: ["show"],
    beats: 1,
  })),
  routes: [
    { id: "main", title: "Main", default: true, stops: ["s-open", "s-next"] },
  ],
  connections: [
    {
      id: LINK,
      from: "s-open",
      to: "s-detail",
      meaning: "goto",
      label: "",
      via: null,
      derived: "link",
    },
  ],
  sections: [],
};

async function open(mode) {
  let stage = document.createElement("main");
  const errors = [];
  const adapterFor = (scene) =>
    createSlideAdapter(scene, {
      mode: "present",
      load: async () => {
        const node = authored.find((slide) => slide.id === scene.id);
        const [slide] = deckSlides({ slides: [node] }, template);
        return { slide, template, options: {} };
      },
    });
  const hash = `#story/${story}/s-open${mode === "explore" ? "" : "&present"}`;
  window.history.replaceState({}, "", hash);
  let session;
  if (mode === "present") {
    session = createPresenterSession({
      manifest,
      hash,
      adapterFor,
      onAdapterError: (key) => errors.push(key),
      channel: {
        now: () => 0,
        id: () => "links-test",
        setInterval: () => 0,
        clearInterval() {},
        open: () => ({ onmessage: null, postMessage() {}, close() {} }),
      },
    });
    stage = session.stage;
    document.body.append(stage);
    await act(async () => session.start());
  } else if (mode === "explore") {
    session = createExploreSession({
      manifest,
      hash,
      adapterFor,
      onAdapterError: (key) => errors.push(key),
    });
    document.body.append(stage);
    await act(async () => {
      session.attachStage(stage);
      await session.idle();
    });
  } else {
    session = createStorySession({
      manifest,
      stage,
      mode: "present",
      hash,
      writeHash() {},
      onAdapterError: (key) => errors.push(key),
      adapters: () => adapterFor,
    });
    document.body.append(stage);
    await act(async () => session.open());
  }
  assert.deepEqual(errors, []);
  const state = () => session.snapshot().state;
  const nav = () =>
    mode === "present" ? session.nav() : session.snapshot().nav;
  const shadow = () =>
    stage.querySelector(
      `[data-story-stage][data-scene="${state().node}"] [aria-roledescription="slide"]`,
    )?.shadowRoot;
  const settle = async () => {
    for (let i = 0; i < 20; i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 5));
        await session.idle?.();
      });
  };
  return { session, stage, state, nav, shadow, settle };
}

for (const mode of ["page", "present", "explore"]) {
  for (const how of ["element", "words"]) {
    test(`${mode}: a ${how} scene link is a go-to with Return`, async () => {
      const p = await open(mode);
      try {
        await p.settle();
        assert.equal(p.state().node, "s-open");
        const target = p
          .shadow()
          ?.querySelector(
            how === "element"
              ? '[data-id="b-go"][data-link-scene="s-detail"]'
              : 'a[data-link-scene="s-detail"]',
          );
        assert.ok(target, `the ${how} link is drawn`);
        assert.equal(target.tabIndex, 0, "a scene link is reachable by Tab");
        const before = window.location.hash;
        await act(async () => {
          if (how === "element")
            target.dispatchEvent(
              new window.MouseEvent("click", {
                bubbles: true,
                composed: true,
                cancelable: true,
                button: 0,
              }),
            );
          else {
            target.focus();
            target.dispatchEvent(
              new window.KeyboardEvent("keydown", {
                key: "Enter",
                bubbles: true,
                composed: true,
                cancelable: true,
              }),
            );
          }
        });
        await p.settle();
        assert.equal(p.state().node, "s-detail", "landed on the scene");
        assert.equal(p.state().stack.length, 1, "the way back is kept");
        assert.equal(p.state().stack[0].via, LINK);
        assert.notEqual(window.location.hash, "#s-detail", "no page jump");
        assert.ok(
          window.location.hash === before ||
            window.location.hash.includes(story),
        );
        const back = p
          .nav()
          .available(p.state())
          .find((o) => o.op === "return");
        assert.ok(back, "Return is offered");
        await act(async () => p.session.run(back));
        await p.settle();
        assert.equal(p.state().node, "s-open", "Return comes back");
        assert.equal(p.state().beat, 0);
        assert.equal(p.state().stack.length, 0);
      } finally {
        await act(async () => p.session.dispose());
        p.stage.remove();
      }
    });
  }
}
