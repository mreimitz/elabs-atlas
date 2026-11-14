/**
 * DG-225 D2 test harness: the slot layer and the Slide tab sections on the real slide stage,
 * over the pilot story (pack/<id>/checks/fixtures/presentations/pilot-ai-analysis.md) on the corporate
 * starter template, served by a throwaway Vite server (scripts/tests/story-slot-edit-browser.mjs,
 * port 5302). The source is the page's state: every edit the parts write replaces it, the
 * shipped compiler compiles it again and the stage redraws, as the story editor does.
 *
 * Query: `theme=light|dark`, `reader=1` (not editable), `long=1` (a long cover title),
 * `slide=<id>` (the slide shown first). `window.slotHarness` reads the source and edits count.
 * Escape reaches the app's layer stack through the same window listener the shell installs.
 */
import { harnessTheme } from "../../harness-theme";
import { useCallback, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
const pilotText = packCheckText("presentations/pilot-ai-analysis.md");
import {
  contractFromManifest,
  parseTemplate,
  type TemplateManifest,
} from "../../../server/managed/story-template.mjs";
import {
  compilePresentation,
  type PresentationTreeNode,
} from "../../../server/managed/story-compile.mjs";
import {
  iconFileUrl,
  templatePreviewResolve,
} from "../../../src/managed/template-preview-model";
import { deckSlides } from "../../../src/story-player/slide/slide-deck";
import { SlideStage } from "../../../src/story-player/slide/slide-view";
import { popTopLayer } from "../../../src/shell/layer-stack";
import { SlotLayer } from "../../../src/story-editor/slot-layer";
import { SlideTabSections } from "../../../src/story-editor/slide-tab-sections";
import type { PanelTab, SlideSelection } from "../../../src/story-editor/types";
import { packStarterText, packCheckText } from "../../pack-content";

const manifestText = packStarterText("corporate.story-template.yaml");

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const reader = params.get("reader") === "1";
// The pilot's cover title (its first heading), and that title grown into a long one.
const pilotTitle = pilotText.match(/^# (.+)$/m)![1];
const LONG = `${pilotTitle.replace(/\?$/, "")} when every platform, hyperscaler and model vendor now promises answers from my own data in plain language`;
const initialSource =
  params.get("long") === "1"
    ? pilotText.replace(`# ${pilotTitle}\n## `, `# ${LONG}\n## `)
    : pilotText;

const parsed = parseTemplate(manifestText);
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const manifest: TemplateManifest = parsed.manifest;
const contract = contractFromManifest(manifest);

async function loadIcons(text: string): Promise<Map<string, string>> {
  const tree = compilePresentation(text, contract, null).tree;
  const refs = new Set<string>();
  for (const m of JSON.stringify(tree).matchAll(/"icon":"([^"]+)"/g))
    refs.add(m[1]!);
  const icons = new Map<string, string>();
  await Promise.all(
    [...refs].map(async (ref) => {
      const url = iconFileUrl(ref);
      if (!url) return;
      const response = await fetch(url);
      if (response.ok) icons.set(ref, await response.text());
    }),
  );
  return icons;
}

const state = {
  source: initialSource,
  edits: 0,
  panelTab: null as PanelTab | null,
};
let goTo: (slideId: string) => void = () => {};
let replaceSource: (text: string) => void = () => {};

function Harness({ icons }: { icons: Map<string, string> }) {
  const [source, setSource] = useState(initialSource);
  const [slideId, setSlideId] = useState(params.get("slide") ?? "s-cover");
  const [selection, setSelection] = useState<SlideSelection | null>(null);
  const [focusedSlot, setFocusedSlot] = useState<string | null>(null);
  const [canvas, setCanvas] = useState<{
    el: HTMLElement | null;
    scale: number;
  }>({ el: null, scale: 1 });
  replaceSource = (text) => {
    state.source = text;
    setSource(text);
  };
  goTo = (id) => {
    setSlideId(id);
    setSelection(null);
  };
  const deck = useMemo(() => {
    const tree = compilePresentation(source, contract, null)
      .tree as PresentationTreeNode;
    return deckSlides(tree, manifest);
  }, [source]);
  const index = Math.max(
    0,
    deck.findIndex((slide) => slide.id === slideId),
  );
  const onSourceEdit = useCallback((next: string) => {
    state.source = next;
    state.edits += 1;
    setSource(next);
  }, []);
  const onCanvas = useCallback(
    (el: HTMLElement | null, scale: number) => setCanvas({ el, scale }),
    [],
  );
  const editing = {
    source,
    onSourceEdit,
    canvas: canvas.el,
    scale: canvas.scale,
    slideId,
    manifest,
    selection,
    onSelectionChange: setSelection,
    editable: !reader,
  };
  return (
    <div className="flex min-h-dvh flex-col gap-4 p-4 lg:flex-row">
      <main className="relative min-w-0 flex-1" data-slot="harness-stage">
        <SlideStage
          deck={deck}
          manifest={manifest}
          index={index}
          beat={0}
          mode="render"
          onCanvas={onCanvas}
          options={{
            resolve: templatePreviewResolve,
            icon: (ref: string) => icons.get(ref) ?? null,
          }}
          overlay={
            <SlotLayer
              {...editing}
              focusedSlot={focusedSlot}
              onFocusedSlotChange={setFocusedSlot}
              onOpenPanel={(tab) => {
                state.panelTab = tab;
                document
                  .querySelector<HTMLElement>('[data-slot="harness-panel"]')
                  ?.focus();
              }}
            />
          }
        />
      </main>
      <aside
        tabIndex={-1}
        data-slot="harness-panel"
        aria-label="Slide"
        className="w-full shrink-0 rounded-lg border border-border bg-card p-4 lg:w-80"
      >
        <SlideTabSections {...editing} diagnostics={[]} />
      </aside>
    </div>
  );
}

window.addEventListener("keydown", (event) => {
  popTopLayer(event);
});

const icons = await loadIcons(initialSource);
const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );
createRoot(document.getElementById("app")!).render(<Harness icons={icons} />);
await frames();
Object.assign(window, {
  slotHarness: {
    initial: initialSource,
    source: () => state.source,
    edits: () => state.edits,
    panelTab: () => state.panelTab,
    /** Replaces the source as the source pane would (not counted as an edit of the parts). */
    async setSource(text: string) {
      flushSync(() => replaceSource(text));
      await frames();
    },
    async go(slideId: string) {
      flushSync(() => goTo(slideId));
      await frames();
    },
  },
});
document.documentElement.dataset.harness = "ready";
