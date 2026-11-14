/**
 * DG-293 groups harness: the shipped `StoryStudio` over a fixture story, with the app's toast
 * host (Undo messages), served by a throwaway Vite server
 * (scripts/tests/story-studio-groups-browser.mjs). The text store is a page variable
 * (`harness.text()`, every write in `harness.edits`), as in the S1 harness (main.tsx).
 * `harness.route(path)` moves the studio to another story path and `harness.unmount()` takes it
 * away, as a route change does in the app.
 *
 * Query: `theme=light|dark`, `fixture=mixed|grouped|routed|two-sections`, `phone=1`, `readonly=1`.
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { Toaster, TooltipProvider } from "@elabs-ai/components-ui";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import mixedText from "../../fixtures/stories/minimal-mixed.md?raw";
import groupedText from "../../fixtures/story-ops/section-group.after.md?raw";
import routedText from "./section-route-only.md?raw";
import twoSectionsText from "./two-sections.md?raw";
import { StoryStudio } from "../../../src/story-studio/story-studio";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const phone = params.get("phone") === "1";
const readOnly = params.get("readonly") === "1";
const PATH = "/stories/groups-harness";
const FIXTURES: Record<string, string> = {
  mixed: mixedText,
  grouped: groupedText,
  routed: routedText,
  "two-sections": twoSectionsText,
};
const initial = FIXTURES[params.get("fixture") ?? "mixed"] ?? mixedText;

const edits: string[] = [];
let current = initial;
const hooks: {
  route?: (path: string) => void;
  source?: (text: string) => void;
} = {};
const harness: Record<string, unknown> = {
  text: () => current,
  edits,
  route: (path: string) => hooks.route?.(path),
  // The source changed from outside the studio (the YAML editor, a colleague's save).
  source: (next: string) => {
    current = next;
    hooks.source?.(next);
  },
};
(window as unknown as { harness: unknown }).harness = harness;

function Harness() {
  const [text, setText] = useState(initial);
  const [path, setPath] = useState(PATH);
  hooks.route = setPath;
  hooks.source = setText;
  return (
    <StoryStudio
      path={path}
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

const root = createRoot(document.getElementById("app")!);
harness.unmount = () => root.unmount();
root.render(
  <TooltipProvider>
    <Toaster />
    <Harness />
  </TooltipProvider>,
);
document.documentElement.dataset.harness = "ready";
