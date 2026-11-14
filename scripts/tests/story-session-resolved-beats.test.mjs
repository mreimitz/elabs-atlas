/** Real session + slide adapter: a manifest cannot yet count an in-slide walkthrough. */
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
const { drawSlideEmbeds } = await load(
  "src/story-player/slide/slide-embed-figures.ts",
);
const { deckSlides } = await load("src/story-player/slide/slide-deck.ts");
const { act } = await import("react");
const template = await sampleDesign();
const source = `---
kind: customer-pitch
template: corporate
title: Session embeds
---

--- {#s-missing layout=title-content}
# Layers
::story{ref=ws/layers mode=stepping step=all lens=visual}

--- {#s-next layout=title-content}
# Next

--- {#s-detail layout=title-content}
# Detail
`;
const compilation = compilePresentation(source, contract);
const authored = compilation.tree.slides;
const story = "11111111-1111-4111-8111-111111111111";
const manifest = {
  story,
  title: "Session embeds",
  revisionId: "story-revision",
  resolvedAt: "2026-11-13T00:00:00Z",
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
    {
      id: "main",
      title: "Main",
      default: true,
      stops: ["s-missing", "s-next"],
    },
  ],
  connections: [
    {
      id: "details",
      from: "s-missing",
      to: "s-detail",
      meaning: "explore",
      label: "Details",
    },
  ],
  sections: [],
};
async function open(beat, mode = "page") {
  let stage = document.createElement("main");
  const hashes = [];
  const loads = [];
  const errors = [];
  const adapterFor = (scene) =>
    createSlideAdapter(scene, {
      mode: "render",
      load: async () => {
        loads.push(scene.id);
        const node = authored.find((slide) => slide.id === scene.id);
        const embeds = await drawSlideEmbeds([node], {
          part: () => ({
            documentId: "layers",
            revisionId: "layers-revision",
            publicationId: null,
          }),
          renderer: {
            story: async () => ({ steps: [{}, {}, {}] }),
            render: async (request) => ({
              url: `blob:layers-${request.step ?? "whole"}`,
              width: 500,
              height: 300,
            }),
            hold: () => () => {},
          },
        });
        const [slide] = deckSlides({ slides: [node] }, template, {
          storySteps: embeds.storySteps,
        });
        return {
          slide,
          template,
          options: { embed: embeds.embed },
          release: embeds.release,
        };
      },
    });
  const hash = `#story/${story}/s-missing${beat === undefined ? "" : `/${beat}`}${mode === "explore" ? "" : "&present"}`;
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
        id: () => "resolved-beats-test",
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
      writeHash: (next) => hashes.push(next),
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
  return {
    session,
    stage,
    hashes,
    loads,
    state,
    shadow,
    nav,
    async run(op) {
      const operation = nav()
        .available(state())
        .find((candidate) => candidate.op === op);
      assert.ok(operation, `${op} available`);
      await act(async () => session.run(operation));
    },
    async close() {
      await act(async () => session.dispose());
      stage.remove();
    },
  };
}

test("Continue stays on all three resolved beats, then leaves; Back restores beat and available labels/hash use the same count", async () => {
  const p = await open();
  try {
    assert.equal(p.session.snapshot().nav.beatsOf("s-missing"), 4);
    assert.equal(p.state().beat, 0);
    for (let beat = 1; beat <= 3; beat++) {
      const snap = p.session.snapshot();
      assert.equal(
        snap.nav.available(snap.state).find((op) => op.op === "continue").label,
        "Next reveal",
      );
      await p.run("continue");
      assert.equal(p.state().node, "s-missing");
      assert.equal(p.state().beat, beat);
      assert.equal(
        p
          .shadow()
          .querySelector('[data-sv-story="current"]')
          .getAttribute("data-story-step"),
        String(beat),
      );
      assert.equal(
        p.hashes.at(-1),
        `#story/${story}/s-missing/${beat}&present`,
      );
      assert.deepEqual(
        p.session
          .snapshot()
          .nav.parseDeepLink(p.hashes.at(-1).replace("&present", "")),
        { node: "s-missing", beat },
      );
    }
    await p.run("continue");
    assert.equal(p.state().node, "s-next");
    await p.run("back");
    assert.equal(p.state().node, "s-missing");
    assert.equal(p.state().beat, 3);
    assert.equal(p.session.runtime().adapterOf("s-missing").beat(), 3);
    assert.equal(manifest.scenes[0].beats, 1, "server manifest is not mutated");
    assert.equal(p.session.snapshot().manifest.revisionId, "story-revision");
  } finally {
    await p.close();
  }
});

test("a valid deep-link beat is validated after load, and Return from a detour restores it", async () => {
  const p = await open(2);
  try {
    assert.equal(p.state().node, "s-missing");
    assert.equal(p.state().beat, 2);
    assert.equal(p.session.runtime().adapterOf("s-missing").beat(), 2);
    assert.deepEqual(
      p.loads,
      ["s-missing"],
      "opening renders only the requested scene once",
    );
    await p.run("explore");
    assert.equal(p.state().node, "s-detail");
    await p.run("return");
    assert.equal(p.state().node, "s-missing");
    assert.equal(p.state().beat, 2);
    assert.equal(p.session.runtime().adapterOf("s-missing").beat(), 2);
    await p.run("continue");
    assert.equal(p.state().beat, 3);
    await p.run("continue");
    assert.equal(p.state().node, "s-next");
  } finally {
    await p.close();
  }
});

test("an out-of-range deep link is still rejected after the real count resolves", async () => {
  const p = await open(99);
  try {
    assert.equal(p.state().node, "s-missing");
    assert.equal(p.state().beat, 0);
    assert.equal(
      p.session.snapshot().nav.parseDeepLink(`#story/${story}/s-missing/99`),
      null,
    );
    assert.equal(p.hashes.at(-1), `#story/${story}/s-missing&present`);
  } finally {
    await p.close();
  }
});

for (const mode of ["present", "explore"]) {
  test(`hosted ${mode} uses resolved beats for Continue, Back, labels and URL`, async () => {
    const p = await open(undefined, mode);
    const sessionId = mode === "present" ? p.session.sessionId : null;
    try {
      if (sessionId !== null)
        assert.match(
          sessionId,
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        );
      for (let beat = 1; beat <= 3; beat++) {
        assert.equal(
          p
            .nav()
            .available(p.state())
            .find((op) => op.op === "continue").label,
          "Next reveal",
        );
        await p.run("continue");
        assert.equal(p.state().node, "s-missing");
        assert.equal(p.state().beat, beat);
        assert.equal(
          p
            .shadow()
            .querySelector('[data-sv-story="current"]')
            .getAttribute("data-story-step"),
          String(beat),
        );
        assert.equal(
          window.location.hash,
          `#story/${story}/s-missing/${beat}${mode === "present" ? `&present&session=${sessionId}` : ""}`,
        );
      }
      await p.run("continue");
      assert.equal(p.state().node, "s-next");
      await p.run("back");
      assert.equal(p.state().node, "s-missing");
      assert.equal(p.state().beat, 3);
      assert.equal(
        p
          .shadow()
          .querySelector('[data-sv-story="current"]')
          .getAttribute("data-story-step"),
        "3",
      );
      assert.equal(manifest.scenes[0].beats, 1, "source manifest stays fixed");
    } finally {
      await p.close();
    }
  });

  test(`hosted ${mode} opens a resolved beat deep link and restores it after a detour`, async () => {
    const p = await open(2, mode);
    try {
      assert.equal(p.state()?.node, "s-missing");
      assert.equal(p.state()?.beat, 2);
      assert.equal(
        p
          .shadow()
          .querySelector('[data-sv-story="current"]')
          .getAttribute("data-story-step"),
        "2",
      );
      assert.deepEqual(p.loads, ["s-missing"]);
      await p.run("explore");
      assert.equal(p.state().node, "s-detail");
      await p.run("return");
      assert.equal(p.state().node, "s-missing");
      assert.equal(p.state().beat, 2);
      await p.run("continue");
      assert.equal(p.state().beat, 3);
      await p.run("continue");
      assert.equal(p.state().node, "s-next");
      assert.deepEqual(p.nav().parseDeepLink(`#story/${story}/s-missing/3`), {
        node: "s-missing",
        beat: 3,
      });
    } finally {
      await p.close();
    }
  });
}
