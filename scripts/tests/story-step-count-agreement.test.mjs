/**
 * DG-224 acceptance addition 4 (amendment 2026-10-31, S23): the stepping mode of a diagram on a
 * slide and the DG-290 diagram scene adapter agree on the step count, both checked against the
 * walkthrough resolver (`src/story/resolve-story.ts`). One walkthrough step is one beat in both
 * places (RS-26 study 5).
 *
 * - The stepping embed counts `steppingStepCount` over the part's story as the figure renderer
 *   reads it (`storyOfSource`, the same call `slide-embed-figures.ts` makes through the renderer).
 * - The diagram adapter is bound for real: it is rendered into jsdom, so the canvas pane binds the
 *   walkthrough store and `beats.count()` reads the drawn diagram's steps, not the manifest's.
 *
 * Both fixtures: the pilot's `s-missing` diagram (three steps, milestone 2's three fragments) and
 * the DG-290 scene walkthrough (four steps). One module graph (`step-count-entry.ts`), so the
 * adapter and the test read the same store.
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-step-count-agreement.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";
import {
  CANVAS_SCENE_IDS,
  canvasSceneManifest,
} from "../../tests/fixtures/story-player/canvas-scenes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
installDom();
globalThis.requestAnimationFrame ??= (run) =>
  setTimeout(() => run(performance.now()), 16);
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

// Vite's module runner cannot transform a stylesheet: a `.css` import loads as an empty module.
const noCss = {
  name: "step-count-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0step-count-css" : null),
  load: (id) => (id === "\0step-count-css" ? "export default '';" : null),
};
const M = (
  await runnerImport(`${root}tests/fixtures/story-player/step-count-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [noCss],
  })
).module;
M.setManagedRoutes(true);
const { act, createElement: h } = await import("react");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");
const providers = (children) =>
  h(
    ThemeProvider,
    { storageKey: null, motionStorageKey: null },
    h(TooltipProvider, null, children),
  );

// The manifest's diagram scene without its authored beat count, so the count the adapter
// reports can only come from the drawn diagram.
const {
  beats: _beats,
  beatIds: _ids,
  ...scene
} = canvasSceneManifest().scenes.find((s) => s.id === CANVAS_SCENE_IDS.diagram);

const FIXTURES = [
  [
    "the pilot's s-missing diagram",
    "tests/fixtures/story-player/til-layers.yaml",
    3,
  ],
  ["the scene walkthrough", "tests/fixtures/stories/scene-walkthrough.yaml", 4],
];

for (const [name, file, expected] of FIXTURES)
  test(`${name}: stepping, the diagram scene and the resolver count ${expected} steps`, async () => {
    const yaml = await readFile(`${root}${file}`, "utf8");
    const compiled = M.compileText(yaml, { files: {}, catalog: {} });
    const resolved = M.resolveStory(compiled.ast).steps.length;
    assert.equal(resolved, expected, "the resolver");

    const stepping = M.steppingStepCount(
      M.storyOfSource({ yaml, files: {}, catalog: {} }),
    );
    assert.equal(stepping, resolved, "the stepping embed");

    const adapter = M.createDiagramAdapter(scene, {
      load: async () => ({ source: yaml, path: `atlas:managed:${file}` }),
      providers,
    });
    await adapter.load();
    const host = document.createElement("div");
    document.body.append(host);
    try {
      await act(async () => adapter.render(host));
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      assert.equal(
        M.storyStore.get().path,
        `atlas:managed:${file}`,
        "the pane bound the walkthrough store to this diagram",
      );
      assert.equal(adapter.beats.count(), resolved, "the diagram scene");
      // The last beat is the last step: the scene's caption counts the same steps.
      await act(async () => adapter.beats.goTo(expected - 1));
      assert.deepEqual(
        { index: adapter.caption()?.index, count: adapter.caption()?.count },
        { index: expected - 1, count: expected },
      );
    } finally {
      await act(async () => adapter.dispose());
      host.remove();
    }
  });
