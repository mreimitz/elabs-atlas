import { useRoute } from "../routes/use-hash";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  type CodeEditorProps,
  type MonacoCodeEditor,
} from "@elabs-ai/components-editor";
import { RecoverableCodeEditor as CodeEditor } from "../editor/recoverable-code-editor";
import {
  Kbd,
  StatePanel,
  ToggleGroup,
  ToggleGroupItem,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import { Eye, FileCode2, FileText, PencilLine } from "lucide-react";
import { WithTooltip } from "../shell/with-tooltip";
import DocumentationEditor, {
  type DocumentationEditorHandle,
} from "../documentation/documentation-editor";
import { documentationFromText } from "../documentation/document-text";
import { registerAuthoringFlush } from "../state/authoring-flush";
import { useLens } from "../shell/lens-store";
import type { CompiledDiagram, DiagramIssue } from "../state/compile-text";
import {
  diagramActions,
  diagramStore,
  useDiagram,
} from "../state/diagram-store";
import { elementAt, elementRanges, type ElementRange } from "../state/pipeline";
import { registerDiagramLanguage } from "../editor/language-service";
import { attachEditor } from "../managed/editing/editor-write-back";

/** `onMount`'s second argument. The editor package does not export the name; never import Monaco's global. */
type MonacoApi = Parameters<NonNullable<CodeEditorProps["onMount"]>>[1];

/** Marker owner for `setModelMarkers`: replacing it replaces only our markers. */
const MARKER_OWNER = "arch-diagram";

/** Monaco's `editor.action.toggleTabFocusMode` default chord: Ctrl+Shift+M on macOS, Ctrl+M elsewhere. */
const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iP(hone|ad|od)/.test(navigator.platform);
const TAB_FOCUS_KEYS = IS_MAC ? ["Ctrl", "Shift", "M"] : ["Ctrl", "M"];

/**
 * The canvas-selected entry in the text: a wash over its range and a rail in the gutter beside
 * each of its lines. Review-wave3 N4: `--accent` is a hover wash that a neutral theme may set
 * within a hair of the editor's background (the pack's light theme: 1.02:1), so the wash cannot be the only
 * channel; the rail is the conventions' accent-rail gesture. `primary-text`, not `primary`: the
 * light theme's lime primary is 1.36:1 on the gutter, its text rung is at least 6:1 in light,
 * dark and the pack's light theme. The class names are literal so Tailwind generates them.
 */
const HIGHLIGHT_OPTIONS = {
  className: "bg-accent",
  isWholeLine: false,
  linesDecorationsClassName: "border-s-2 border-s-primary-text",
} as const;

/**
 * The same entry while text is selected: the rail alone. Monaco draws inline decorations above
 * its selection layer, so the opaque wash hid every selected character inside the entry and a
 * drag-selection showed only the slivers past each line's end (owner report 2026-10-10).
 */
const HIGHLIGHT_RAIL_OPTIONS = {
  isWholeLine: false,
  linesDecorationsClassName: HIGHLIGHT_OPTIONS.linesDecorationsClassName,
} as const;

/** Keep Monaco on its <textarea> surface (see the P4 note at the CodeEditor). */
const EDITOR_OPTIONS = {
  editContext: false,
  quickSuggestions: { other: true, strings: true, comments: false },
  suggestOnTriggerCharacters: true,
  wordBasedSuggestions: "off",
  // YAML has no document-highlight provider; avoid its unused delayed work during disposal.
  occurrencesHighlight: "off",
  // P4: library gap — CodeEditor's container clips overflow, so a problem's hover and the
  // suggestion list were cut off at the pane's edge (owner report 2026-10-10). Fixed overflow
  // widgets are positioned against the viewport instead.
  fixedOverflowWidgets: true,
  // DG-284 (owner report 2026-10-31): no cursor mark or border drawn in the pane's top-right
  // corner beside an open panel; the ruler's problem marks stay.
  hideCursorInOverviewRuler: true,
  overviewRulerBorder: false,
} as const;

/** Element ranges per compile, built on first use (a cursor move or a canvas selection). */
const rangeCache = new WeakMap<CompiledDiagram, ElementRange[]>();
function rangesOf(compiled: CompiledDiagram, text: string): ElementRange[] {
  let ranges = rangeCache.get(compiled);
  if (!ranges) {
    ranges = elementRanges(text, compiled);
    rangeCache.set(compiled, ranges);
  }
  return ranges;
}

function toMarkers(monacoApi: MonacoApi, issues: readonly DiagramIssue[]) {
  const severity = {
    error: monacoApi.MarkerSeverity.Error,
    warning: monacoApi.MarkerSeverity.Warning,
    info: monacoApi.MarkerSeverity.Info,
  } as const;
  return issues.map((issue) => {
    const start = issue.range?.start ?? { line: 1, col: 1 };
    const end = issue.range?.end ?? start;
    return {
      severity: severity[issue.severity],
      message: issue.message,
      code: issue.code,
      source: issue.stage,
      startLineNumber: start.line,
      startColumn: start.col,
      endLineNumber: end.line,
      endColumn: end.col,
    };
  });
}

/**
 * The left-hand YAML editor (DG-02), wired to the store (DG-12): validator markers on the
 * text, the issues list below it, and selection kept in step with the canvas.
 */
export function EditorPane() {
  const [section, setSection] = useState("yaml");
  const [documentationMode, setDocumentationMode] = useState<
    "editor" | "viewer"
  >("editor");
  const documentationEditor = useRef<DocumentationEditorHandle>(null);
  const route = useRoute();
  const drilling = route.kind === "doc" && Boolean(route.into?.length);
  const readOnly = drilling || route.kind === "view";
  const text = useDiagram((s) => s.text);
  const loadCount = useDiagram((s) => s.loadCount);
  const path = useDiagram((s) => s.path);
  const revealRequest = useDiagram((s) => s.revealRequest);
  const [error, setError] = useState<string | null>(null);
  useLayoutEffect(
    () =>
      registerAuthoringFlush(() => {
        const current = diagramStore.get();
        if (
          section !== "documentation" ||
          drilling ||
          route.kind === "view" ||
          current.path !== path ||
          current.loadCount !== loadCount
        )
          return true;
        try {
          const markdown = documentationEditor.current?.getText();
          if (markdown !== undefined) diagramActions.setDocumentation(markdown);
          setError(null);
          return true;
        } catch (reason) {
          setError(
            reason instanceof Error
              ? reason.message
              : "The documentation could not be changed.",
          );
          return false;
        }
      }),
    [section, drilling, route.kind, path, loadCount],
  );
  useEffect(() => {
    if (revealRequest) setSection("yaml");
  }, [revealRequest]);
  let documentation = "";
  let yamlError: string | null = null;
  try {
    documentation = documentationFromText(text);
  } catch (reason) {
    yamlError =
      reason instanceof Error
        ? reason.message
        : "Fix the YAML before editing documentation.";
  }
  const authoringControls = (
    <TooltipProvider>
      <div
        data-slot="document-authoring-controls"
        className="flex shrink-0 items-center justify-between gap-2"
      >
        <ToggleGroup
          type="single"
          value={section}
          onValueChange={(value) => {
            if (!value || value === section) return;
            if (
              section === "documentation" &&
              !drilling &&
              route.kind !== "view"
            ) {
              try {
                const latest = documentationEditor.current?.getText();
                if (latest !== undefined)
                  diagramActions.setDocumentation(latest);
                setError(null);
              } catch (reason) {
                setError(
                  reason instanceof Error
                    ? reason.message
                    : "The documentation could not be changed.",
                );
                return;
              }
            }
            if (value === "documentation") setDocumentationMode("editor");
            setSection(value);
          }}
          variant="segmented"
          size="sm"
          aria-label="Document authoring"
        >
          <WithTooltip label="YAML">
            <ToggleGroupItem value="yaml">
              <FileCode2 aria-hidden="true" />
            </ToggleGroupItem>
          </WithTooltip>
          <WithTooltip label="Documentation">
            <ToggleGroupItem value="documentation">
              <FileText aria-hidden="true" />
            </ToggleGroupItem>
          </WithTooltip>
        </ToggleGroup>
        {section === "documentation" && !yamlError ? (
          <ToggleGroup
            type="single"
            value={readOnly ? "viewer" : documentationMode}
            onValueChange={(next) => {
              if (
                (next !== "editor" && next !== "viewer") ||
                next === documentationMode ||
                readOnly
              )
                return;
              try {
                // Capture the active engine before switching to the read-only preview.
                const latest = documentationEditor.current?.getText();
                if (latest !== undefined)
                  diagramActions.setDocumentation(latest);
                setError(null);
                setDocumentationMode(next);
              } catch (reason) {
                setError(
                  reason instanceof Error
                    ? reason.message
                    : "The documentation could not be changed.",
                );
              }
            }}
            variant="segmented"
            size="sm"
            aria-label="Documentation view"
          >
            <WithTooltip label="Editor">
              <ToggleGroupItem value="editor" disabled={readOnly}>
                <PencilLine aria-hidden="true" />
              </ToggleGroupItem>
            </WithTooltip>
            <WithTooltip label="Viewer">
              <ToggleGroupItem value="viewer">
                <Eye aria-hidden="true" />
              </ToggleGroupItem>
            </WithTooltip>
          </ToggleGroup>
        ) : null}
      </div>
    </TooltipProvider>
  );
  return (
    <div
      data-slot="diagram-editor-pane"
      className="flex h-full min-h-0 flex-col"
    >
      {section !== "documentation" ||
      documentationMode === "viewer" ||
      readOnly ||
      yamlError ? (
        <div
          data-slot="document-authoring-toolbar"
          className="flex h-header shrink-0 items-center justify-between border-b border-border bg-surface px-3"
        >
          {authoringControls}
        </div>
      ) : null}
      {/* Keep the YAML engine mounted across this switch so its selection and undo survive. */}
      <div className="min-h-0 flex-1" hidden={section !== "yaml"}>
        <YamlEditorPane active={section === "yaml"} />
      </div>
      {section === "documentation" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {yamlError ? (
            <StatePanel
              kind="error"
              title="Documentation is unavailable"
              description={yamlError}
            />
          ) : (
            <>
              {error ? (
                <p
                  role="alert"
                  className="border-b border-border px-3 py-2 text-caption"
                >
                  {error}
                </p>
              ) : null}
              <DocumentationEditor
                key={loadCount}
                ref={documentationEditor}
                value={documentation}
                readOnly={readOnly}
                mode={documentationMode}
                toolbarActions={authoringControls}
                onChange={(value) => {
                  try {
                    diagramActions.setDocumentation(value);
                    setError(null);
                  } catch (reason) {
                    setError(
                      reason instanceof Error
                        ? reason.message
                        : "The documentation could not be changed.",
                    );
                  }
                }}
              />
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

function YamlEditorPane({ active }: { active: boolean }) {
  const route = useRoute();
  const drilling = route.kind === "doc" && Boolean(route.into?.length);
  const hintId = useId();
  const text = useDiagram((s) => s.text);
  const compiled = useDiagram((s) => s.compiled);
  const selectedId = useDiagram((s) => s.selectedId);
  const loadCount = useDiagram((s) => s.loadCount);
  // The technical file is read-only for exactly the window `canvas-pane.tsx`'s
  // `technicalLensLocked` closes every other technical write path for (the visual lens showing,
  // or a switch to/from it mid-flight): without this, typing here still autosaved the file even
  // though the inspector was already locked for the same document.
  const lensLocked = useLens(
    (s) => s.position !== 0 || s.target !== "technical",
  );
  const editorRef = useRef<MonacoCodeEditor | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);
  const releaseLanguage = useRef<(() => void) | null>(null);
  useEffect(() => () => releaseLanguage.current?.(), []);
  // The editor instance's generation: a loaded document mounts a new one (below), and every
  // effect that touches the editor re-runs against it. 0 until the first mount.
  const [mounted, setMounted] = useState(0);
  // Canvas → editor highlight, one collection per editor instance.
  const highlight = useRef<ReturnType<
    MonacoCodeEditor["createDecorationsCollection"]
  > | null>(null);
  // The highlighted entry's range, kept so a selection change can redraw it without its wash.
  const highlighted = useRef<
    Parameters<MonacoCodeEditor["revealRange"]>[0] | null
  >(null);
  const drawHighlight = () => {
    const editor = editorRef.current;
    const range = highlighted.current;
    if (!editor || !highlight.current) return;
    if (!range) {
      highlight.current.clear();
      return;
    }
    const selecting =
      editor.getSelections()?.some((s) => !s.isEmpty()) ?? false;
    highlight.current.set([
      {
        range,
        options: selecting ? HIGHLIGHT_RAIL_OPTIONS : HIGHLIGHT_OPTIONS,
      },
    ]);
  };

  const onMount: CodeEditorProps["onMount"] = (editor, monacoApi) => {
    releaseLanguage.current?.();
    releaseLanguage.current = registerDiagramLanguage(editor, monacoApi);
    editorRef.current = editor;
    monacoRef.current = monacoApi;
    // DG-137: a hosted save's ids and zone conversion join the undo step of the change that
    // caused the save (released with the editor).
    attachEditor(
      "yaml",
      editor,
      (a, b, c, d) => new monacoApi.Selection(a, b, c, d),
    );
    highlight.current = editor.createDecorationsCollection();
    // Editor → canvas: the cursor inside an entry selects it. Only while the editor has
    // focus, so a programmatic cursor move (an issue click) is not read as a selection.
    // Disposed with the editor on unmount.
    editor.onDidChangeCursorPosition((event) => {
      const model = editor.getModel();
      if (!model || !editor.hasTextFocus()) return;
      const { compiled: latest, compiledText } = diagramStore.get();
      const offset = model.getOffsetAt(event.position);
      diagramActions.select(elementAt(rangesOf(latest, compiledText), offset));
    });
    editor.onDidChangeCursorSelection(drawHighlight);
    setMounted((generation) => generation + 1);
  };

  // Markers: every issue, every stage, on its own range.
  useEffect(() => {
    const editor = editorRef.current;
    const monacoApi = monacoRef.current;
    const model = editor?.getModel();
    if (!mounted || !monacoApi || !model) return;
    monacoApi.editor.setModelMarkers(
      model,
      MARKER_OWNER,
      toMarkers(monacoApi, compiled.issues),
    );
    // A replaced editor disposes its model; its markers must not outlive it.
    return () => monacoApi.editor.setModelMarkers(model, MARKER_OWNER, []);
  }, [compiled, mounted]);

  // Canvas → editor: highlight the selected entry; reveal it when the canvas chose it.
  useEffect(() => {
    const editor = editorRef.current;
    if (!mounted || !editor || !highlight.current) return;
    const { compiledText } = diagramStore.get();
    const entry =
      selectedId === null
        ? undefined
        : rangesOf(compiled, compiledText).find((r) => r.id === selectedId);
    if (!entry) {
      highlighted.current = null;
      drawHighlight();
      return;
    }
    const { start, end } = entry.range;
    const range = {
      startLineNumber: start.line,
      startColumn: start.col,
      endLineNumber: end.line,
      endColumn: end.col,
    };
    highlighted.current = range;
    drawHighlight();
    if (!editor.hasTextFocus())
      editor.revealRangeInCenterIfOutsideViewport(range);
  }, [selectedId, compiled, mounted]);

  // DG-14: "Show in YAML" (inspector) — put the cursor on the selected entry and focus it.
  const revealRequest = useDiagram((s) => s.revealRequest);
  // The request last handled: a new editor instance (a loaded document) must not replay it.
  const revealed = useRef(0);
  useEffect(() => {
    const editor = editorRef.current;
    if (!active || !mounted || !editor || revealRequest === revealed.current)
      return;
    revealed.current = revealRequest;
    const {
      compiled: latest,
      compiledText,
      selectedId: id,
      revealAt,
    } = diagramStore.get();
    const entry =
      revealAt !== null || id === null
        ? undefined
        : rangesOf(latest, compiledText).find((r) => r.id === id);
    const start = revealAt ?? entry?.range.start;
    if (!start) return;
    editor.setPosition({ lineNumber: start.line, column: start.col });
    editor.revealLineInCenter(start.line);
    editor.focus();
  }, [revealRequest, mounted, active]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* P4: library gap — CodeEditor draws no focus indicator (wave-2 review m2). The ring is
          inset, because the resizable panel clips an outside ring, and drawn on an ::after
          overlay, because Monaco's opaque layers cover the wrapper's own box-shadow and
          outline. docs/findings/DG-13-examples-review.md. */}
      <div className="relative min-h-0 flex-1 after:pointer-events-none after:absolute after:inset-0 has-[textarea:focus-visible]:after:focus-ring-static-inset">
        <CodeEditor
          data-slot="diagram-yaml-editor"
          // Review-wave3 M2: a loaded document (an example, a file, a share link: every
          // `loadText`, the same boundary DG-16's history resets at) gets a new editor, so
          // Monaco's undo stack starts at the load and ⌘Z inside the editor cannot bring the
          // previous document back.
          // P4: library gap — `path` swaps in a fresh model, but seeds it with the OLD model's
          // text; the new `value` then arrives through `executeEdits` and is itself undoable
          // (packages/editor/src/code-editor/code-editor.tsx:291-299, 306-322). A remount is
          // the only way to reset the undo stack from outside. docs/findings/DG-16-undo-share-files.md.
          key={loadCount}
          path={`diagram/${encodeURIComponent(hintId)}/${loadCount}.yaml`}
          value={text}
          onChange={diagramActions.setText}
          onMount={onMount}
          language="yaml"
          height="100%"
          readOnly={lensLocked || drilling}
          ariaLabel="Diagram YAML"
          ariaInvalid={!compiled.ok}
          // P4: library gap — CodeEditor has no disclosed way to Tab out (Tab indents) and
          // replaces Monaco's own accessibility hint in the label; the caption below advises
          // the chord (WCAG 2.1.2). See docs/findings/DG-02-shell-a11y.md.
          ariaDescribedBy={hintId}
          contextMenu="brand"
          // P4: library gap — CodeEditor stamps aria-invalid/aria-describedby on Monaco's
          // <textarea>, but Monaco 0.55 in Chromium focuses its EditContext <div> and hides
          // the textarea from AT. Off, the textarea is the focused surface again.
          // docs/findings/DG-12-editor-integration.md.
          options={EDITOR_OPTIONS}
        />
      </div>
      {/* Owner report 2026-10-18: no hint line under the editor; screen readers still hear it. */}
      <p id={hintId} className="sr-only">
        {TAB_FOCUS_KEYS.map((key, index) => (
          <span key={key}>
            {index > 0 && "+"}
            <Kbd>{key}</Kbd>
          </span>
        ))}{" "}
        switches Tab between indenting and moving focus out of the editor.
      </p>
    </div>
  );
}
