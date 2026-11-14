/**
 * DG-293 chooser harness: the shipped `StoryStudio` with the chooser (`onInsert`) and the scene
 * panel (`panels`) plugged in, over a fixture story, served by a throwaway Vite server
 * (scripts/tests/story-studio-chooser-browser.mjs). The page variable is the text store
 * (`harness.text()`, every write in `harness.edits`).
 *
 * The shell's `context.apply` runs every operation through the dispatch module
 * (`src/spec/story-ops/dispatch.ts`), so scene operations get the shell's Undo entry like any
 * other; this harness's bridge only injects a refused save and records what was opened.
 *
 * Query: `theme=light|dark`, `fixture=empty|pilot|mixed`, `phone=1`, `long=1` (a long asset title and owner), `select=<id>` (selected
 * once the map is up, the scene panel open), `assets=fail` (the first asset search fails),
 * `restricted=<scene id>,…` (those scenes' assets cannot be opened), `refuse=1` (the next change
 * is rejected, as a failed save would be), `readonly=1`.
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { useCallback, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
const pilotText = packCheckText("presentations/pilot-ai-analysis.md");
import mixedText from "../../fixtures/stories/minimal-mixed.md?raw";
import emptyText from "../../fixtures/story-ops/empty.md?raw";
import {
  dispatchStoryOperations,
  type AnyStoryOperation,
} from "../../../src/spec/story-ops/dispatch";
import type {
  StudioContext,
  StudioExtensions,
} from "../../../src/story-studio/extensions";
import { scenePanel } from "../../../src/story-studio/scene-panel";
import {
  StudioChooser,
  useStudioChooser,
  type ChooserAsset,
} from "../../../src/story-studio/studio-chooser";
import { layoutSketchOf } from "../../../src/story-studio/layout-sketch";
import { StoryStudio } from "../../../src/story-studio/story-studio";
import { studioActions } from "../../../src/story-studio/studio-store";
import { packCheckText } from "../../pack-content";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const phone = params.get("phone") === "1";
const PATH = "/stories/chooser-harness";
const FIXTURES: Record<string, string> = {
  empty: emptyText,
  pilot: pilotText,
  mixed: mixedText,
};
const initial = FIXTURES[params.get("fixture") ?? "empty"] ?? emptyText;
const restricted = new Set((params.get("restricted") ?? "").split(","));

const LONG = params.get("long") === "1";
export const ASSETS: ChooserAsset[] = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    title: LONG
      ? "The architecture of the order platform across every region, with its data flows, its owners and the systems that retire next year"
      : "The architecture",
    type: "diagram",
    access: "available",
    owner: {
      subjectId: null,
      name: LONG ? "Dana Reyes-Montgomery Vandenberghe" : "Dana Reyes",
    },
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    title: "Order flow",
    type: "diagram",
    access: "available",
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    title: "Pricing guide",
    type: "document-excerpt",
    access: "available",
    owner: { subjectId: null, name: "Sam Okafor" },
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    title: "Team photo",
    type: "image",
    access: "available",
  },
  {
    id: "00000000-0000-4000-8000-000000000005",
    title: "Board-only roadmap",
    type: "diagram",
    access: "restricted",
    owner: { subjectId: null, name: "Lee Park" },
  },
  {
    // A video is never offered (RS-26 study 7); the chooser drops it.
    id: "00000000-0000-4000-8000-000000000006",
    title: "Launch video",
    type: "video" as ChooserAsset["type"],
    access: "available",
  },
];
// A custom template's shapes: another canvas and places no shipped template has.
const CANVAS = { width: 1000, height: 500 };
const LAYOUTS = [
  {
    name: "cover",
    title: "Cover",
    sketch: layoutSketchOf(
      [
        {
          name: "title",
          type: "inline",
          at: { x: 50, y: 200, w: 500, h: 100 },
        },
      ],
      CANVAS,
    ),
  },
  {
    name: "title-content",
    title: "Title and content",
    sketch: layoutSketchOf(
      [
        { name: "title", type: "inline", at: { x: 50, y: 25, w: 900, h: 75 } },
        {
          name: "content",
          type: "blocks",
          at: { x: 50, y: 125, w: 900, h: 350 },
        },
      ],
      CANVAS,
    ),
  },
  {
    name: "two-column",
    title: "Two columns",
    sketch: layoutSketchOf(
      [
        { name: "left", type: "blocks", at: { x: 50, y: 50, w: 200, h: 400 } },
        { name: "right", type: "image", at: { x: 300, y: 50, w: 650, h: 400 } },
      ],
      CANVAS,
    ),
  },
  { name: "section", title: "Section break" },
];

const edits: string[] = [];
const opened: string[] = [];
const searches: string[] = [];
let current = initial;
let failSearch = params.get("assets") === "fail";
let refuseNext = params.get("refuse") === "1";

(window as unknown as { harness: unknown }).harness = {
  text: () => current,
  edits,
  opened,
  searches,
  replay: (operations: AnyStoryOperation[]) =>
    dispatchStoryOperations(initial, operations),
  refuseNext: () => {
    refuseNext = true;
  },
};

const select = params.get("select");
if (select) {
  studioActions.setPanel(PATH, "scene");
  setTimeout(() => studioActions.select(PATH, select, true), 300);
}

function findAssets(query: string): Promise<readonly ChooserAsset[]> {
  searches.push(query);
  if (failSearch) {
    failSearch = false;
    return Promise.reject(new Error("search failed"));
  }
  const q = query.toLowerCase();
  return Promise.resolve(
    ASSETS.filter((a) => !q || a.title.toLowerCase().includes(q)),
  );
}
const assetHref = (asset: { id: string }) =>
  `/tests/story-player/studio-harness/index.html#asset=${asset.id}`;

function Harness() {
  const [text, setText] = useState(initial);
  const write = useCallback((next: string) => {
    edits.push(next);
    current = next;
    setText(next);
  }, []);
  const chooser = useStudioChooser();
  const { onInsert } = chooser;
  const bridge = useCallback(
    (context: StudioContext): StudioContext => ({
      ...context,
      apply(operations, label, refused) {
        if (refuseNext) {
          refuseNext = false;
          // As the shell does: the live region says it, and the caller's own line shows why.
          const reason = "That value cannot be used here.";
          context.announce(`Not changed: ${reason}`);
          refused?.(reason);
          return false;
        }
        return context.apply(operations, label, refused);
      },
      open(id) {
        opened.push(id);
        context.open(id);
      },
    }),
    [],
  );
  const extensions = useMemo<StudioExtensions>(() => {
    const panel = scenePanel({
      access: (scene) =>
        scene.id && restricted.has(scene.id) ? "restricted" : "available",
      assetHref: (ref) => assetHref({ id: ref.slice(3) }),
    });
    return {
      onInsert: (at, context) => onInsert(at, bridge(context)),
      panels: [
        { ...panel, render: (context) => panel.render(bridge(context)) },
        // The hosted app's fourth tab, for the row's width.
        ...(params.get("tabs") === "4"
          ? [{ id: "readiness", label: "Readiness", render: () => null }]
          : []),
      ],
      sceneAccess: (scene) =>
        scene.id && restricted.has(scene.id) ? "restricted" : "available",
    };
  }, [onInsert, bridge]);
  return (
    <>
      <StoryStudio
        path={PATH}
        text={text}
        onSourceEdit={write}
        editable={params.get("readonly") !== "1"}
        phone={phone}
        extensions={extensions}
      />
      <StudioChooser
        request={chooser.request}
        onClose={chooser.close}
        layouts={LAYOUTS}
        findAssets={findAssets}
        assetHref={assetHref}
        onLinkedSection={
          params.get("linked") === "1"
            ? (at) => opened.push(`linked:${at.after ?? ""}`)
            : undefined
        }
      />
    </>
  );
}

createRoot(document.getElementById("app")!).render(
  <TooltipProvider>
    <Harness />
  </TooltipProvider>,
);
document.documentElement.dataset.harness = "ready";
