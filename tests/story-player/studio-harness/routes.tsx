/**
 * DG-293 S5 test harness: the route editor and the connection panel mounted directly (no shell)
 * over the mixed fixture story, with a page variable as the text store (`harness.text()`, every
 * write in `harness.edits`). Served by scripts/tests/story-studio-routes-browser.mjs.
 *
 * Query: `theme=light|dark`, `panel=routes|connection`, `select=<connection id>`, `phone=1` (the
 * panel fills the width, as it does in a phone sheet), `readonly=1`.
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import mixedText from "../../fixtures/stories/minimal-mixed.md?raw";
import { applyStoryOperations } from "../../../src/spec/story-ops/story-ops";
import type { StudioContext } from "../../../src/story-studio/extensions";
import { connectionPanel } from "../../../src/story-studio/connection-panel";
import { routesPanel } from "../../../src/story-studio/route-editor";
import { readStudio } from "../../../src/story-studio/studio-model";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const phone = params.get("phone") === "1";
const panel =
  params.get("panel") === "connection" ? connectionPanel : routesPanel;
const selection = params.get("select");
const editable = params.get("readonly") !== "1";

const edits: string[] = [];
const said: string[] = [];
let current = mixedText;
(window as unknown as { harness: unknown }).harness = {
  text: () => current,
  edits,
  said,
};

function Harness() {
  const [text, setText] = useState(mixedText);
  const context: StudioContext = {
    path: "/stories/harness",
    text,
    model: readStudio(text),
    editable,
    selection,
    apply(operations) {
      const result = applyStoryOperations(current, operations);
      if (!result.ok) return false;
      edits.push(result.text);
      current = result.text;
      setText(result.text);
      return true;
    },
    propose: () => false,
    select() {},
    open() {},
    announce: (message) => said.push(message),
  };
  return (
    <aside
      data-slot="studio-panel"
      aria-label={panel.label}
      className={`flex flex-col border-l p-3 ${phone ? "w-full" : "ml-auto h-dvh w-80"}`}
    >
      <div
        data-slot="studio-panel-content"
        className="min-h-0 flex-1 overflow-auto"
      >
        {panel.render(context)}
      </div>
    </aside>
  );
}

createRoot(document.getElementById("app")!).render(
  <TooltipProvider>
    <Harness />
  </TooltipProvider>,
);
document.documentElement.dataset.harness = "ready";
