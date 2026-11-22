/**
 * DG-369 test harness: auto-animate in the editor's deck preview (`SlideStage`,
 * `src/story-player/slide/slide-view.tsx`), the stage the Slides view and the template preview
 * draw. The four slides of `tests/fixtures/story-player/morph-scenes.md` (the same deck as
 * `morph.html`), compiled here with the shipped compiler on the corporate starter template, in
 * source order: a, b, c, d. The editor takes no route step, so each step pairs with the slide
 * shown before it.
 *
 * `window.deckHarness.go(index)` shows slide `index` and resolves once the stage has drawn it;
 * `window.deckHarness.ids` are the deck's slide ids. Query: `theme=light|dark`.
 */
import { harnessTheme } from "../../harness-theme";
import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import scenesText from "../../fixtures/story-player/morph-scenes.md?raw";
import {
  appThemes as packThemes,
  schemeAttributes,
} from "../../../src/themes/app-theme";
import {
  contractFromManifest,
  parseTemplate,
} from "../../../server/managed/story-template.mjs";
import { compilePresentation } from "../../../server/managed/story-compile.mjs";
import { templatePreviewResolve } from "../../../src/managed/template-preview-model";
import { deckSlides } from "../../../src/story-player/slide/slide-deck";
import { SlideStage } from "../../../src/story-player/slide/slide-view";
import { packStarterText } from "../../pack-content";

const params = new URLSearchParams(location.search);
const scheme = params.get("theme") === "dark" ? "dark" : "light";
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));

const parsed = parseTemplate(packStarterText("corporate.story-template.yaml"));
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const template = parsed.manifest;
const compiled = compilePresentation(
  scenesText,
  contractFromManifest(template),
  null,
);
if (
  compiled.diagnostics.some((d: { severity: string }) => d.severity === "error")
)
  throw new Error(JSON.stringify(compiled.diagnostics));
const deck = deckSlides(compiled.tree, template);
const options = { resolve: templatePreviewResolve };

let setIndex: (index: number) => void = () => undefined;
function Harness() {
  const [index, set] = useState(0);
  setIndex = set;
  return (
    <SlideStage
      deck={deck}
      manifest={template}
      index={index}
      beat={0}
      mode="present"
      options={options}
    />
  );
}

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

createRoot(document.getElementById("root")!).render(
  <ThemeProvider
    themes={packThemes}
    defaultTheme={schemeAttributes(scheme)["data-theme"]}
    storageKey={null}
    motionStorageKey={null}
    defaultMotionPreference="system"
  >
    <Harness />
  </ThemeProvider>,
);
await frames();

Object.assign(window, {
  deckHarness: {
    ids: deck.map((d) => d.id),
    async go(index: number) {
      flushSync(() => setIndex(index));
      await frames();
    },
  },
});
document.documentElement.dataset.harness = "ready";
