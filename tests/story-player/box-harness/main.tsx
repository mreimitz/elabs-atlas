/**
 * DG-225 D3 test harness: the box layer (src/story-editor/box-layer.tsx) over the real slide
 * stage, and the geometry fields beside it, on a static page served by the throwaway Vite server
 * of scripts/tests/story-box-edit-browser.mjs (port 5303). The story editor's own page (D1) does
 * not exist on this branch, so this page stands in for it: it keeps the Markdown source in state,
 * compiles it with the shipped compiler on every edit, draws the slide with `SlideStage`, and
 * hands the layer the canvas and scale from `onCanvas`, as the editor will.
 *
 * The fixture (tests/fixtures/story-player/box-slide.md, exact text) is a copy of the pilot's "s-layer" slide with two boxes added
 * (the pilot deck has none). The shell's Escape chain is stood in for by `popTopLayer` on the
 * window, so Escape reaches the layer stack the way it does in the app.
 *
 * Query: `theme=light|dark`, `readonly=1` (a reader: `editable` false).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import fixtureText from "../../fixtures/story-player/box-slide.md?raw";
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
import { BoxLayer } from "../../../src/story-editor/box-layer";
import { GeometryFields } from "../../../src/story-editor/geometry-fields";
import type { SlideSelection } from "../../../src/story-editor/types";
import { packStarterText } from "../../pack-content";

const manifestText = packStarterText("corporate.story-template.yaml");

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const editable = params.get("readonly") !== "1";

const parsed = parseTemplate(manifestText);
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const manifest: TemplateManifest = parsed.manifest;
const contract = contractFromManifest(manifest);
const SLIDE = "s-layer";

const state = {
  source: fixtureText,
  edits: [] as string[],
  selection: null as SlideSelection | null,
};

function Harness({ icons }: { icons: Map<string, string> }) {
  const [source, setSource] = useState(fixtureText);
  const [selection, setSelection] = useState<SlideSelection | null>(null);
  const [canvas, setCanvas] = useState<HTMLElement | null>(null);
  const [scale, setScale] = useState(1);
  state.source = source;
  state.selection = selection;
  harnessSetSource = setSource;
  harnessSelect = setSelection;

  const deck = useMemo(() => {
    const compiled = compilePresentation(source, contract, null);
    return deckSlides(compiled.tree as PresentationTreeNode, manifest);
  }, [source]);
  const options = useMemo(
    () => ({
      resolve: templatePreviewResolve,
      icon: (ref: string) => icons.get(ref) ?? null,
    }),
    [icons],
  );
  const onSourceEdit = (next: string) => {
    state.edits.push(next);
    setSource(next);
  };
  const editing = {
    source,
    onSourceEdit,
    canvas,
    scale,
    slideId: SLIDE,
    manifest,
    selection,
    onSelectionChange: setSelection,
    editable,
  };
  return (
    <div className="flex min-h-dvh flex-col gap-4 p-4 md:flex-row">
      <div id="stage" className="min-w-0 flex-1">
        <SlideStage
          deck={deck}
          manifest={manifest}
          index={Math.max(
            0,
            deck.findIndex((d) => d.id === SLIDE),
          )}
          beat={0}
          mode="render"
          options={options}
          onCanvas={(c, s) => {
            setCanvas(c);
            setScale(s);
          }}
          overlay={<BoxLayer {...editing} />}
        />
      </div>
      <aside
        id="panel"
        aria-label="Slide"
        className="flex w-full flex-col gap-3 md:w-64"
      >
        <h2 className="text-subtitle">Slide</h2>
        <GeometryFields {...editing} />
      </aside>
    </div>
  );
}

let harnessSetSource: (text: string) => void = () => {};
let harnessSelect: (next: SlideSelection | null) => void = () => {};

/** Every icon the fixture names, read once from its catalog file. */
async function loadIcons(): Promise<Map<string, string>> {
  const icons = new Map<string, string>();
  const refs = [...fixtureText.matchAll(/icon=([\w/-]+)/g)].map((m) => m[1]);
  await Promise.all(
    refs.map(async (ref) => {
      const url = iconFileUrl(ref);
      if (!url) return;
      const response = await fetch(url);
      if (response.ok) icons.set(ref, await response.text());
    }),
  );
  return icons;
}

// The shell's keymap pops the top app layer on Escape (layer-stack.ts); this page has no shell.
window.addEventListener("keydown", (event) => {
  popTopLayer(event);
});

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

const icons = await loadIcons();
createRoot(document.getElementById("harness")!).render(
  <Harness icons={icons} />,
);
await frames();

Object.assign(window, {
  harness: {
    editable,
    fixture: fixtureText,
    source: () => state.source,
    edits: () => state.edits.length,
    selection: () => state.selection,
    /** Replaces the source (as an undo in the source editor would). */
    async setSource(text: string) {
      flushSync(() => harnessSetSource(text));
      await frames();
    },
    async select(nodeId: string | null) {
      flushSync(() =>
        harnessSelect(nodeId ? { slideId: SLIDE, kind: "box", nodeId } : null),
      );
      await frames();
    },
    /** The template's region and chrome rectangles, canvas px. */
    manifest: {
      regions: (
        manifest as {
          layouts: Record<
            string,
            { regions: Record<string, { at?: unknown }> }
          >;
        }
      ).layouts["title-content"].regions,
      fixed: (manifest as { fixed: Record<string, unknown> }).fixed,
    },
    frames,
  },
});
document.documentElement.dataset.harness = "ready";
