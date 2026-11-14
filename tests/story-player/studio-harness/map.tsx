/**
 * DG-293 S2 (map) test harness: the shipped `StoryStudio` over the map fixtures, served by a
 * throwaway Vite server (scripts/tests/story-studio-map-browser.mjs). The text store is a page
 * variable (`harness.text()`, every write in `harness.edits`), as in the S1 harness (main.tsx).
 *
 * Query: `theme=light|dark`, `fixture=mixed|branch|issues|pilot|stress`, `phone=1`,
 * `thumbs=loading` (every card's thumbnail still being made), `thumbs=service` (the hosted
 * provider, src/managed/studio-scene-thumbnail.tsx, asking the thumbnail route),
 * `restricted=<id>,<id>` (scenes whose content this author may not see, through the
 * `sceneAccess` extension).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { Toaster, TooltipProvider } from "@elabs-ai/components-ui";
import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
const pilotText = packCheckText("presentations/pilot-ai-analysis.md");
import mixedText from "../../fixtures/stories/minimal-mixed.md?raw";
import { StoryStudio } from "../../../src/story-studio/story-studio";
import type { StudioExtensions } from "../../../src/story-studio/extensions";
import { useKnownHead } from "../../../src/managed/known-head";
import { studioSceneThumbnail } from "../../../src/managed/studio-scene-thumbnail";
import { BRANCH, issues, stress } from "./map-fixtures";
import { packCheckText } from "../../pack-content";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const phone = params.get("phone") === "1";
const PATH = "/stories/map-harness";

const FIXTURES: Record<string, string> = {
  pilot: pilotText,
  mixed: mixedText,
  branch: BRANCH,
  issues: issues(mixedText),
  stress: stress(),
};
const initial = FIXTURES[params.get("fixture") ?? "mixed"] ?? mixedText;
const restricted = new Set(
  (params.get("restricted") ?? "").split(",").filter(Boolean),
);
const loading = params.get("thumbs") === "loading";
const service = params.get("thumbs") === "service";
const extensions: StudioExtensions = {
  sceneAccess: (scene) =>
    restricted.has(scene.id) ? "restricted" : "available",
  // `thumbs=loading`: every card's thumbnail is being made (the preview band's skeleton).
  ...(loading ? { sceneThumbnail: () => "loading" as const } : {}),
  // `warn=<id>`: that card is flagged as the hosted page flags an unfinished slide.
  ...(params.get("warn")
    ? {
        sceneIssues: new Map([
          [
            params.get("warn")!,
            [{ sentence: "Needs content", tone: "warning" as const }],
          ],
        ]),
      }
    : {}),
};

const edits: string[] = [];
let current = initial;
(window as unknown as { harness: unknown }).harness = {
  text: () => current,
  edits,
};

const DOC = "33333333-3333-4333-8333-333333333333";
const HEAD = "44444444-4444-4444-8444-444444444444";

function Harness() {
  const [text, setText] = useState(initial);
  // `thumbs=service`: the page's references as the workspace sees them. `harness.setRevision(id)`
  // is an autosave moving the head revision; `harness.reloadRevision(id)` first drops the
  // references to null (as `useDocumentReferences` does while a new answer loads), then
  // delivers them. `useKnownHead` is the workspace's own hook (src/managed/known-head.ts).
  const [references, setReferences] = useState<{
    documentId: string;
    revisionId: string;
  } | null>({ documentId: DOC, revisionId: HEAD });
  const known = useKnownHead(references);
  const api = (window as unknown as { harness: Record<string, unknown> })
    .harness;
  api.setRevision = (revisionId: string) =>
    setReferences({ documentId: DOC, revisionId });
  api.reloadRevision = (revisionId: string, ms = 300) => {
    setReferences(null);
    setTimeout(() => setReferences({ documentId: DOC, revisionId }), ms);
  };
  const merged = useMemo(
    () => ({
      ...extensions,
      ...(service && known
        ? studioSceneThumbnail(known.documentId, known.revisionId)
        : {}),
    }),
    [known],
  );
  return (
    <StoryStudio
      path={PATH}
      text={text}
      onSourceEdit={(next) => {
        edits.push(next);
        current = next;
        setText(next);
      }}
      editable
      phone={phone}
      extensions={merged}
    />
  );
}

createRoot(document.getElementById("app")!).render(
  <TooltipProvider>
    <Harness />
    {/* The app's own toaster (src/app.tsx): a reorder's message and its Undo. */}
    <Toaster />
  </TooltipProvider>,
);
document.documentElement.dataset.harness = "ready";
