/**
 * DG-225 D1 test harness: the story editor's views and panel shell on a static page, served by
 * a throwaway Vite server (scripts/tests/story-editor-views-browser.mjs, port 5301). It draws
 * the shipped parts (`StoryViewControls`, `SlidesPane` with its `StoryPanel`, the block panel
 * dock) over the pilot story (pack/<id>/checks/fixtures/presentations/pilot-ai-analysis.md) on the
 * corporate template, with the editor-mode store choosing the view, as the hosted workspace's
 * story branch does.
 *
 * Stand-ins, named so the report can say what this does not cover:
 * - the source editor is a plain text area bound through the same `bindSourceCursor` as the
 *   hosted Monaco editor (`monacoSourceCursor`), its click and key-up being the author's moves;
 * - the text store is a page variable that records every written text (`harness.edits`), in
 *   place of `markdownTextActions.setText`;
 * - the template comes from the active pack's starter design, not `GET /api/v1/story-contract`,
 *   with the icon inventory the product builds from the design's sets (`templateIconInventory`);
 * - there is no saved revision (`saved={null}`): the Validation tab lists the client compile's
 *   diagnostics of the text as typed;
 * - the app keymap's Escape chain is its one call this page needs: `popTopLayer` (`keymap.ts`).
 *
 * Query: `theme=light|dark`, `reader=1` (a reader: the slides alone, read-only), `stress=1`
 * (long titles and many slides), `boxes=1` (the box fixture,
 * tests/fixtures/story-player/box-slide.md, in place of the pilot: one slide with two boxes),
 * `zoneOverTitle=1` (the design's first locked zone moved to straddle the top edge of the
 * title-content title: no shipped design lets one reach a title, so the overlap the slot
 * layer must press through is placed here by hand; the zone keeps its name and size).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
const pilotText = packCheckText("presentations/pilot-ai-analysis.md");
import boxText from "../../fixtures/story-player/box-slide.md?raw";
import {
  contractFromManifest,
  parseTemplate,
} from "../../../server/managed/story-template.mjs";
import {
  BlockPanelDocked,
  BlockPanelDockProvider,
} from "../../../src/document-editor/block-panel-dock";
import { popTopLayer } from "../../../src/shell/layer-stack";
import { SlidesPane } from "../../../src/story-editor/slides-pane";
import {
  bindSourceCursor,
  storyEditorStore,
  useStoryView,
  type SourceCursor,
} from "../../../src/story-editor/store";
import type { StoryTemplate } from "../../../src/story-editor/template-load";
import { StoryViewControls } from "../../../src/story-editor/view-controls";
import { templateIconInventory } from "../../../src/managed/template-preview-model";
import { packStarterText, packCheckText } from "../../pack-content";

const manifestText = packStarterText("corporate.story-template.yaml");

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const reader = params.get("reader") === "1";
const stress = params.get("stress") === "1";
const boxes = params.get("boxes") === "1";

const parsed = parseTemplate(manifestText);
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
if (params.get("zoneOverTitle") === "1") placeZoneOverTitle(parsed.manifest);

type Rect = { x: number; y: number; w: number; h: number };
/** Moves the first locked zone over the title's top edge, at the title's right end. */
function placeZoneOverTitle(manifest: object) {
  const design = manifest as {
    fixed?: Record<string, Rect>;
    layouts?: Record<string, { regions?: Record<string, { at?: Rect }> }>;
  };
  const title = design.layouts?.["title-content"]?.regions?.title?.at;
  const [name, zone] = Object.entries(design.fixed ?? {})[0] ?? [];
  if (!title || !name || !zone)
    throw new Error("zoneOverTitle: no title-content title or no fixed zone");
  design.fixed![name] = {
    ...zone,
    x: title.x + title.w - zone.w,
    y: title.y - Math.round(zone.h / 2),
  };
}
const template: StoryTemplate = {
  reference: { template: "corporate", version: null },
  manifest: parsed.manifest,
  // The icon inventory as the product builds it from the design's sets (the design's waiting
  // screen, template-preview-model.ts), so the pack's own pilot reads against its own design.
  contract: contractFromManifest(parsed.manifest, {
    icons: templateIconInventory(parsed.manifest),
  }) as StoryTemplate["contract"],
};

const LONG =
  "A deliberately long slide title that keeps going to show how the panel heading and the stage cope with it";
/** The pilot, or (stress) the pilot with a long first title and twenty more slides. */
function initialText(): string {
  if (boxes) return boxText;
  if (!stress) return pilotText;
  const extra = Array.from(
    { length: 20 },
    (_, i) =>
      `--- {#s-extra-${i + 1} layout=title-content}\n# ${LONG} (${i + 1})\n\nBody of extra slide ${i + 1}.\n`,
  ).join("\n");
  // The pilot's cover title, its first heading.
  const pilotTitle = pilotText.match(/^# .+$/m)![0];
  const at = pilotText.indexOf("--- {#s-appendix");
  return `${pilotText.slice(0, at).replace(pilotTitle, `# ${LONG}`)}${extra}\n${pilotText.slice(at)}`;
}

// The page's text store: every write is recorded, in order.
let text = initialText();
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
const useText = () =>
  useSyncExternalStore(textStore.subscribe, textStore.get, textStore.get);

const PATH = "/harness/story";
const phone = () => window.innerWidth < 768;

/** A text area as the source editor: its click and key-up are the author's cursor moves. */
function textareaCursor(area: HTMLTextAreaElement): SourceCursor {
  return {
    text: () => area.value,
    offset: () => area.selectionStart,
    onAuthorMove(listener) {
      const move = () => listener();
      area.addEventListener("click", move);
      area.addEventListener("keyup", move);
      return () => {
        area.removeEventListener("click", move);
        area.removeEventListener("keyup", move);
      };
    },
    reveal(offset) {
      area.setSelectionRange(offset, offset);
      const line = area.value.slice(0, offset).split("\n").length;
      area.scrollTop = Math.max(0, (line - 3) * 20);
    },
  };
}

function Source() {
  const value = useText();
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const area = ref.current;
    return area ? bindSourceCursor(PATH, textareaCursor(area)) : undefined;
  }, []);
  return (
    <textarea
      ref={ref}
      data-slot="harness-source"
      aria-label="Markdown source"
      spellCheck={false}
      className="h-full w-full resize-none bg-background p-3 font-mono text-meta text-foreground"
      value={value}
      onChange={(event) => textStore.set(event.target.value)}
    />
  );
}

function Slides({ editable }: { editable: boolean }) {
  const value = useText();
  return (
    <SlidesPane
      path={PATH}
      source={value}
      onSourceEdit={textStore.set}
      template={template}
      editable={editable}
      saved={null}
      phone={phone()}
    />
  );
}

/**
 * The top bar's rule (`shell/top-bar.tsx`): a story's view controls are drawn only in Edit. The
 * harness draws the bar for a reader too, so a regression that shows them to a reader fails.
 */
function TopBar({ edit }: { edit: boolean }) {
  return (
    <header className="flex shrink-0 items-center justify-center border-b p-2">
      {edit ? <StoryViewControls phone={phone()} /> : null}
    </header>
  );
}

function Editor() {
  const view = useStoryView(phone());
  return (
    <>
      <TopBar edit />
      <div
        data-slot="harness-area"
        data-view={view}
        className="flex min-h-0 flex-1"
      >
        {view === "source" ? (
          <Source />
        ) : (
          <BlockPanelDockProvider>
            {view === "split" ? (
              <div className="min-h-0 w-2/5 shrink-0 border-e">
                <Source />
              </div>
            ) : null}
            <BlockPanelDocked>
              <Slides editable />
            </BlockPanelDocked>
          </BlockPanelDockProvider>
        )}
      </div>
    </>
  );
}

function Harness() {
  return (
    <TooltipProvider>
      {reader ? (
        <>
          <TopBar edit={false} />
          <div className="flex min-h-0 flex-1">
            <Slides editable={false} />
          </div>
        </>
      ) : (
        <Editor />
      )}
    </TooltipProvider>
  );
}

// As the app keymap does (`keymap.ts`): Escape closes the topmost app layer.
window.addEventListener("keydown", (event) => {
  popTopLayer(event);
});

createRoot(document.getElementById("app")!).render(<Harness />);

Object.assign(window, {
  harness: {
    initial: text,
    text: () => text,
    edits,
    story: () => storyEditorStore.get().stories[PATH] ?? null,
  },
});
document.documentElement.dataset.harness = "ready";
