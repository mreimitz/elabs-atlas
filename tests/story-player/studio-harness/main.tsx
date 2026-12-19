/**
 * DG-293 S1 test harness: the story studio on a static page, served by a throwaway Vite server
 * (scripts/tests/story-studio-browser.mjs). It draws the shipped `StoryStudio` over a fixture
 * story with a page variable as the text store (`harness.text()`, every write in
 * `harness.edits`), in place of the hosted page's `markdownTextActions.setText` and its save.
 *
 * Query: `theme=light|dark`, `fixture=pilot|mixed|nested|empty|large` (large: the RS-26 study 8
 * story, `large-story.ts`), `phone=1`, `focus=<id>,<id>`
 * (a focused section chain), `expand=<id>,<id>` (those sections drawn expanded), `reorder=1` (the pilot's s-missing moved one stop earlier, made at
 * once as the studio makes it: DG-365, no Confirm), `select=<id>` (selected and framed once the map is up, the scene
 * panel open), `readonly=1` (read-only mode: every editing control disabled and labelled).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { useState } from "react";
import { createRoot } from "react-dom/client";
const pilotText = packCheckText("presentations/pilot-ai-analysis.md");
import mixedText from "../../fixtures/stories/minimal-mixed.md?raw";
import sectionedText from "../../fixtures/story-ops/section-create.after.md?raw";
import emptyText from "../../fixtures/story-ops/empty.md?raw";
import { applyStoryOperations } from "../../../src/spec/story-ops/story-ops";
import { StoryStudio } from "../../../src/story-studio/story-studio";
import { studioActions } from "../../../src/story-studio/studio-store";
import { packCheckText } from "../../pack-content";
import { largeStoryText } from "./large-story";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const phone = params.get("phone") === "1";
const readOnly = params.get("readonly") === "1";
const PATH = "/stories/harness";

const nested = sectionedText.replace(
  "      scenes:\n        - sc-arch\n        - sc-demo\n        - sc-detail\n      exits:\n        - done\n",
  '      scenes:\n        - sc-arch\n        - se-inner\n      exits:\n        - done\n    - id: se-inner\n      title: "The live part"\n      scenes:\n        - sc-demo\n        - sc-detail\n      exits:\n        - done\n',
);
const FIXTURES: Record<string, string> = {
  pilot: pilotText,
  mixed: mixedText,
  nested,
  empty: emptyText,
  large: largeStoryText(),
};
const fixture = FIXTURES[params.get("fixture") ?? "pilot"] ?? pilotText;
const reorder =
  params.get("reorder") === "1"
    ? applyStoryOperations(fixture, [
        { op: "moveStop" as const, stop: "s-missing", to: 1 },
      ])
    : null;
const initial = reorder?.ok ? reorder.text : fixture;

const edits: string[] = [];
let current = initial;
(window as unknown as { harness: unknown }).harness = {
  text: () => current,
  edits,
};

const expand = params.get("expand");
if (expand)
  for (const id of expand.split(","))
    studioActions.setCollapsed(PATH, id, false);

const focus = params.get("focus");
if (focus) studioActions.focus(PATH, focus.split(","));
if (reorder) studioActions.select(PATH, "s-missing");

const select = params.get("select");
if (select) {
  studioActions.setPanel(PATH, "scene");
  setTimeout(() => studioActions.select(PATH, select, true), 300);
}
function Harness() {
  const [text, setText] = useState(initial);
  return (
    <StoryStudio
      path={PATH}
      text={text}
      onSourceEdit={(next) => {
        edits.push(next);
        current = next;
        setText(next);
      }}
      editable={!readOnly}
      readOnly={readOnly}
      phone={phone}
    />
  );
}

// Criterion 15's timing (scripts/tests/story-studio-timing-browser.mjs) measures from here.
(window as unknown as { studioStart: number }).studioStart = performance.now();
createRoot(document.getElementById("app")!).render(
  <TooltipProvider>
    <Harness />
  </TooltipProvider>,
);
document.documentElement.dataset.harness = "ready";
