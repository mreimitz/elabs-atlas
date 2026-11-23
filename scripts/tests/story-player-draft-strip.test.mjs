/**
 * DG-412: the player shows draft state once, in the document bar (README "The player" reading
 * rule 1, `.claude/rules/ui-controls.md`). A slide scene in the reader, the presenter, the
 * audience window and their previews draws no "Draft" strip inside the frame; the scene keeps
 * its revision as data (`data-revision`). The print view, outside the player, keeps the strip.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-player-draft-strip.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const { createAdapterRegistry } = await load(
  "src/story-player/page/adapter-registry.ts",
);
const { printSources } = await load("src/story-player/print/print-route.tsx");
const { deckSlides } = await load("src/story-player/slide/slide-deck.ts");
const { act } = await import("react");

const template = await sampleDesign();
const [authored] = compilePresentation(
  `---
kind: customer-pitch
template: corporate
title: Draft strip
---

--- {#s-draft layout=title-content}
# A draft scene
`,
  contract,
).tree.slides;
const draftScene = {
  id: "s-draft",
  status: "ok",
  type: "slide",
  title: "A draft scene",
  documentId: "story",
  revisionId: "story-revision",
  revisionKind: "draft",
  capabilities: ["show"],
  beats: 1,
};
const sources = {
  slide: async () => {
    const [slide] = deckSlides({ slides: [authored] }, template);
    return { slide, template };
  },
};

async function drawn(adapterFor) {
  const adapter = adapterFor(draftScene);
  await adapter.load();
  const container = document.createElement("section");
  document.body.append(container);
  await act(async () => adapter.render(container));
  return {
    container,
    async close() {
      await act(async () => adapter.dispose());
      container.remove();
    },
  };
}

test("the player's slide scene draws no draft strip, in reading and in the previews", async () => {
  for (const slideMode of [undefined, "render"]) {
    const scene = await drawn(
      createAdapterRegistry({
        sources,
        providers: (children) => children,
        signals: { continue: () => {} },
        ...(slideMode ? { slideMode } : {}),
      }),
    );
    try {
      const frame = scene.container.querySelector('[data-slot="slide-scene"]');
      assert.ok(frame, "the slide scene is drawn");
      assert.equal(frame.dataset.revision, "draft", "the revision stays data");
      // A count, not the node: a failing diff of a jsdom node is huge.
      assert.equal(
        scene.container.querySelectorAll('[data-slot="slide-scene-banner"]')
          .length,
        0,
        `no draft strip inside the frame (${slideMode ?? "present"})`,
      );
      assert.equal(
        scene.container.textContent.includes("unpublished changes"),
        false,
      );
    } finally {
      await scene.close();
    }
  }
});

test("the player's route builds its scenes without turning the draft strip on", () => {
  const route = readFileSync(
    `${root}src/story-player/page/story-route.tsx`,
    "utf8",
  );
  assert.equal(
    route.includes("showRevisionBanner"),
    false,
    "story-route.tsx takes the registry's default: no strip in the player",
  );
});

test("the print view, outside the player, keeps the draft strip", async () => {
  const scene = await drawn(printSources(sources).adapterFor);
  try {
    const strip = scene.container.querySelector(
      '[data-slot="slide-scene-banner"]',
    );
    assert.equal(Boolean(strip), true, "the printed draft says so");
    assert.equal(strip.textContent.includes("unpublished changes"), true);
  } finally {
    await scene.close();
  }
});
