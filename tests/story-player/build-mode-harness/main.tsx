/**
 * DG-368 test harness: the slide editor's Build mode and beat scrubber, on the shipped
 * `SlidesPane` (src/story-editor/slides-pane.tsx) in Edit, served by the throwaway Vite server of
 * scripts/tests/story-build-mode-browser.mjs (port 5368). The page keeps the Markdown source in a
 * text store that records every write (`harness.edits`), as the editor-views harness does, and
 * draws it on the active pack's corporate design.
 *
 * Fixtures (exact text, never edited): `fixture=base` (default) is
 * tests/fixtures/stories-rework/base.md, whose s-overview has two boxes and no build;
 * `fixture=ids` is identity/ids-primitives.after.md, whose s-value has a card row with ids.
 * Query: `theme=light|dark`, `slide=<id>` (default s-overview), `reader=1` (read-only),
 * `player=1`: the same slide also on a playing stage (`SlideStage`, `mode="present"`) under the
 * editor, its beat set by `harness.setBeat`, so the test sees an exit effect play.
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { useMemo, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import baseText from "../../fixtures/stories-rework/base.md?raw";
import idsText from "../../fixtures/stories-rework/identity/ids-primitives.after.md?raw";
import {
  contractFromManifest,
  parseTemplate,
} from "../../../server/managed/story-template.mjs";
import { compilePresentation } from "../../../server/managed/story-compile.mjs";
import { templatePreviewResolve } from "../../../src/managed/template-preview-model";
import { popTopLayer } from "../../../src/shell/layer-stack";
import { deckSlides } from "../../../src/story-player/slide/slide-deck";
import { SlideStage } from "../../../src/story-player/slide/slide-view";
import { SlidesPane } from "../../../src/story-editor/slides-pane";
import {
  storyEditorActions,
  storyEditorStore,
} from "../../../src/story-editor/store";
import type { StoryTemplate } from "../../../src/story-editor/template-load";
import { packStarterText } from "../../pack-content";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const reader = params.get("reader") === "1";
const player = params.get("player") === "1";
const fixture = params.get("fixture") === "ids" ? idsText : baseText;
const slide = params.get("slide") ?? "s-overview";

const parsed = parseTemplate(packStarterText("corporate.story-template.yaml"));
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const template: StoryTemplate = {
  reference: { template: "corporate", version: null },
  manifest: parsed.manifest,
  contract: contractFromManifest(parsed.manifest) as StoryTemplate["contract"],
};

let text = fixture;
const edits: string[] = [];
const listeners = new Set<() => void>();
const textStore = {
  get: () => text,
  set(next: string) {
    if (next === text) return;
    text = next;
    edits.push(next);
    listeners.forEach((l) => l());
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

const PATH = "/harness/build";
const phone = () => window.innerWidth < 768;

let setPlayerBeat: (beat: number) => void = () => {};
const playerOptions = { resolve: templatePreviewResolve, icon: () => null };

/** The slide on a playing stage, as the player shows it (motion on unless reduced). */
function Player({ value }: { value: string }) {
  const [beat, setBeat] = useState(0);
  setPlayerBeat = setBeat;
  const deck = useMemo(
    () =>
      deckSlides(
        compilePresentation(value, template.contract, null).tree,
        template.manifest,
      ),
    [value],
  );
  const at = Math.max(
    0,
    deck.findIndex((d) => d.id === slide),
  );
  return (
    <div data-slot="harness-player" className="h-72 shrink-0 border-t p-2">
      <SlideStage
        deck={deck}
        manifest={template.manifest}
        index={at}
        beat={beat}
        mode="present"
        options={playerOptions}
        style={{ width: 480 }}
      />
    </div>
  );
}

function Harness() {
  const value = useSyncExternalStore(
    textStore.subscribe,
    textStore.get,
    textStore.get,
  );
  return (
    <TooltipProvider>
      {player ? <Player value={value} /> : null}
      <div className="flex min-h-0 flex-1">
        <SlidesPane
          path={PATH}
          source={value}
          onSourceEdit={textStore.set}
          template={template}
          editable={!reader}
          saved={null}
          phone={phone()}
          filmstrip={false}
        />
      </div>
    </TooltipProvider>
  );
}

window.addEventListener("keydown", (event) => {
  popTopLayer(event);
});

const index = Math.max(
  0,
  [...fixture.matchAll(/^--- \{#([\w-]+)/gm)].findIndex((m) => m[1] === slide),
);
storyEditorActions.present(PATH, { slideId: slide, index }, "source");
createRoot(document.getElementById("app")!).render(<Harness />);

Object.assign(window, {
  harness: {
    fixture,
    text: () => text,
    edits,
    story: () => storyEditorStore.get().stories[PATH] ?? null,
    /** Replaces the source (as a source edit would). */
    setText(next: string) {
      flushSync(() => textStore.set(next));
    },
    setBeat(beat: number) {
      flushSync(() => setPlayerBeat(beat));
    },
  },
});
document.documentElement.dataset.harness = "ready";
