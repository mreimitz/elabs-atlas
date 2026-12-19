/**
 * DG-225 D4 test harness: the story panel's Validation tab on the pilot story, served by the
 * throwaway Vite server of scripts/tests/story-validation-browser.mjs. It loads the app's
 * stylesheet (`src/index.css`), so the tab draws as it does in Atlas.
 *
 * The page stands in for the story editor (D1) and only for the state the tab reads and sets:
 * the source, the selection (the slide on the stage follows the selected slide), the line the
 * source view reveals, and author or reader. The save's diagnostics are the real server
 * inspection's, computed by the test in Node and handed in (`harness.setSaved`); the client
 * compile runs here on the corporate template's contract, as the editor does.
 *
 * Query: `theme=light|dark`, `reader=1`.
 */
// The design tokens first, so the app stylesheet's themes win over their `:root` defaults.
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { StrictMode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
const pilot = packCheckText("presentations/pilot-ai-analysis.md");
import {
  contractFromManifest,
  parseTemplate,
} from "../../../server/managed/story-template.mjs";
import type { Diagnostic } from "../../../src/managed/guards";
import type { MeasuredDiagnostic } from "../../../src/story-player/slide/slide-measure";
import { editorDiagnostics } from "../../../src/story-editor/validation-model";
import { ValidationTab } from "../../../src/story-editor/validation-tab";
import { templateIconInventory } from "../../../src/managed/template-preview-model";
import type {
  EditorDiagnostic,
  SlideSelection,
} from "../../../src/story-editor/types";
import { packStarterText, packCheckText } from "../../pack-content";

const manifestText = packStarterText("corporate.story-template.yaml");

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));

const parsed = parseTemplate(manifestText);
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const manifest = parsed.manifest;
// The icon inventory as the product builds it from the design's sets (template-preview-model.ts),
// so the pack's own pilot reads against its own design.
const icons = templateIconInventory(manifest);
const contract = contractFromManifest(manifest, { icons }) as Record<
  string,
  unknown
>;

type Saved = { text: string; diagnostics: Diagnostic[] } | null;
interface Harness {
  pilot: string;
  source(): string;
  setSource(text: string): void;
  setSaved(saved: Saved): void;
  setMeasured(list: MeasuredDiagnostic[]): void;
  setEditable(editable: boolean): void;
  /** Keeps the list as it is now while the source changes (a list computed for an older text). */
  freeze(frozen: boolean): void;
  edits(): number;
}
declare global {
  interface Window {
    harness: Harness;
  }
}

function App() {
  const [source, setSource] = useState(pilot);
  const [saved, setSaved] = useState<Saved>(null);
  const [measured, setMeasured] = useState<MeasuredDiagnostic[]>([]);
  const [editable, setEditable] = useState(params.get("reader") !== "1");
  const [selection, setSelection] = useState<SlideSelection | null>(null);
  const [revealed, setRevealed] = useState<number | null>(null);
  const [edits, setEdits] = useState(0);
  const [frozen, setFrozen] = useState<EditorDiagnostic[] | null>(null);
  const current = useMemo(
    () => editorDiagnostics({ source, saved, contract, measured }),
    [source, saved, measured],
  );
  const diagnostics = frozen ?? current;
  window.harness = {
    pilot,
    source: () => source,
    setSource,
    setSaved,
    setMeasured,
    setEditable,
    freeze: (on) => setFrozen(on ? current : null),
    edits: () => edits,
  };
  const lines = source.split("\n");
  return (
    <div
      data-selection={
        selection
          ? `${selection.slideId}|${selection.kind ?? ""}|${selection.nodeId ?? ""}`
          : ""
      }
      data-revealed={revealed ?? ""}
      className="flex min-h-screen flex-col gap-4 p-4 md:flex-row"
    >
      <aside className="w-full shrink-0 rounded-md border bg-card md:w-[360px]">
        <ValidationTab
          diagnostics={diagnostics}
          source={source}
          onSourceEdit={(text) => {
            setEdits((n) => n + 1);
            setSource(text);
          }}
          canvas={null}
          scale={1}
          slideId={selection?.slideId ?? "s-title"}
          manifest={manifest}
          selection={selection}
          onSelectionChange={setSelection}
          onRevealLine={setRevealed}
          editable={editable}
        />
      </aside>
      {revealed === null ? null : (
        <pre
          data-slot="harness-revealed"
          className="min-w-0 flex-1 overflow-auto rounded-md border p-2 text-meta"
        >
          {lines
            .slice(Math.max(0, revealed - 3), revealed + 2)
            .map((line, i) => {
              const number = Math.max(1, revealed - 2) + i;
              return (
                <div
                  key={number}
                  className={number === revealed ? "bg-accent" : undefined}
                >
                  {`${String(number).padStart(4)}  ${line}`}
                </div>
              );
            })}
        </pre>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
requestAnimationFrame(() => {
  document.documentElement.dataset.harness = "ready";
});
