// RS-26 study 5 spike (research evidence, not product code): the browser page of
// `2026-11-06-study-5-scene-probe.mjs`. Mounts the shipped `CanvasPane` inside a 16:9 stage
// with the study's fixture diagram loaded, and exposes an outside "story controller"
// (`window.__scene`) that drives the shipped walkthrough store by index, the way DG-290's
// diagram adapter would. Query: `?variant=presenting|canvasOnly`. The page's hash is set by the
// probe before load: the story's own route, or the diagram's route for contrast.
import "../../../../src/index.css";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { orgThemes } from "../../../../src/themes/org/theme";
import { CanvasPane } from "../../../../src/panes/canvas-pane";
import { diagramActions } from "../../../../src/state/diagram-store";
import { storyActions, storyStore } from "../../../../src/story/story-store";
import { lensActions, lensStore } from "../../../../src/shell/lens-store";
import { setManagedRoutes } from "../../../../src/routes/use-hash";
import { managedPath } from "../../../../src/state/managed-path";
import { registerIconPacks } from "../../../../src/icons/register-packs";
import source from "../../../../tests/fixtures/stories/scene-walkthrough.yaml?raw";

export const DIAGRAM_ID = "0b6a3c2e-5d1f-4a8e-9c7b-2f4e6d8a1c30";

const variant = new URLSearchParams(location.search).get("variant") ?? "presenting";
setManagedRoutes(true);
registerIconPacks();
diagramActions.load(source, managedPath(DIAGRAM_ID));

declare global {
  interface Window {
    __scene: Record<string, unknown>;
  }
}
window.__scene = {
  go: (index: number) => storyActions.go(index),
  end: () => storyActions.end(),
  state: () => {
    const s = storyStore.get();
    return { index: s.index, playing: s.playing, camera: s.camera, steps: s.story.steps.length };
  },
  steps: () =>
    storyStore.get().story.steps.map((step) => ({
      id: step.id,
      title: step.title,
      nodeIds: step.nodeIds,
      edgeIds: step.edgeIds,
      callouts: step.callouts.map((c) => c.at),
    })),
  lens: (next: "technical" | "visual") => lensActions.setLens(next),
  lensState: () => ({ position: lensStore.get().position, target: lensStore.get().target }),
};

function Stage() {
  return createElement(
    "main",
    { "data-slot": "spike-stage", style: { width: 1280, height: 720, position: "relative" } },
    createElement(CanvasPane, variant === "canvasOnly" ? { canvasOnly: true } : { presenting: true }),
  );
}

createRoot(document.getElementById("app")!).render(
  createElement(
    ThemeProvider,
    {
      themes: orgThemes,
      defaultTheme: "org-light",
      storageKey: null,
      motionStorageKey: null,
    },
    createElement(TooltipProvider, null, createElement(Stage)),
  ),
);
document.body.dataset.probeReady = "1";
