/**
 * DG-555: the Source view of the chart editor: the chart as text, in the repository's Monaco
 * wrapper. A text the chart format refuses is marked on its lines and listed under the editor;
 * the editor (`chart-editor.tsx`) then keeps the last valid chart on the Chart view.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  CodeEditorProps,
  MonacoCodeEditor,
} from "@elabs-ai/components-editor";
import { RecoverableCodeEditor } from "../editor/recoverable-code-editor";
import type { ChartDiagnostic } from "../spec/chart-source.mjs";
import { rowsNote, textErrors } from "./chart-unloaded";

/** `onMount`'s second argument; the editor package does not export the name. */
type MonacoApi = Parameters<NonNullable<CodeEditorProps["onMount"]>>[1];

/** Marker owner for `setModelMarkers`: replacing it replaces only these markers. */
const MARKER_OWNER = "atlas-chart";

/**
 * As the YAML editor (editor-pane.tsx), no delayed highlight work, which ends in an uncaught
 * "Canceled" when the view is left. Unlike it, Monaco keeps its own input surface: on the
 * <textarea> one the first character typed over a selection was lost (seen in Chromium).
 */
const EDITOR_OPTIONS = { occurrencesHighlight: "off" } as const;

export interface ChartSourceViewProps {
  text: string;
  /** The problems of `text`; empty when it is a valid chart. */
  diagnostics: readonly ChartDiagnostic[];
  onText: (text: string) => void;
}

export function ChartSourceView({
  text,
  diagnostics,
  onText,
}: ChartSourceViewProps) {
  const editorRef = useRef<MonacoCodeEditor | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);
  const [mounted, setMounted] = useState(0);
  const problemsId = useId();
  // DG-593: rows that are not loaded are no problem of the text; a note says it.
  const waiting = rowsNote(diagnostics);
  const problems = useMemo(() => textErrors(diagnostics), [diagnostics]);

  useEffect(() => {
    const monacoApi = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (!mounted || !monacoApi || !model) return;
    monacoApi.editor.setModelMarkers(
      model,
      MARKER_OWNER,
      problems.map((item) => {
        const line = Math.min(
          Math.max(item.line ?? 1, 1),
          model.getLineCount(),
        );
        return {
          severity: monacoApi.MarkerSeverity.Error,
          message: item.message,
          startLineNumber: line,
          startColumn: model.getLineFirstNonWhitespaceColumn(line) || 1,
          endLineNumber: line,
          endColumn: model.getLineMaxColumn(line),
        };
      }),
    );
    // A replaced editor disposes its model; its markers must not outlive it.
    return () => monacoApi.editor.setModelMarkers(model, MARKER_OWNER, []);
  }, [problems, mounted, text]);

  return (
    <div
      data-part="chart-source-view"
      className="flex h-full min-h-0 flex-col gap-3"
    >
      <p className="m-0 text-xs text-muted-foreground">
        The chart as text. This is what is saved and what an AI client reads and
        writes.
      </p>
      <div className="min-h-64 flex-1 overflow-hidden rounded-md border bg-card">
        <RecoverableCodeEditor
          path="chart.yaml"
          language="yaml"
          height="100%"
          options={EDITOR_OPTIONS}
          value={text}
          onChange={(value) => onText(value ?? "")}
          onMount={(editor, monacoApi) => {
            editorRef.current = editor;
            monacoRef.current = monacoApi;
            setMounted((generation) => generation + 1);
          }}
          ariaLabel="Chart source"
          ariaInvalid={problems.length > 0}
          ariaDescribedBy={problems.length > 0 ? problemsId : undefined}
        />
      </div>
      {waiting ? (
        <p
          role="status"
          data-part="chart-rows-not-loaded"
          className="m-0 text-sm"
        >
          {waiting}
        </p>
      ) : null}
      {problems.length > 0 ? (
        <ul
          id={problemsId}
          role="alert"
          data-part="chart-source-problems"
          className="m-0 flex max-h-40 list-none flex-col gap-1 overflow-y-auto p-0 text-sm"
        >
          {problems.map((item, at) => (
            <li key={at} data-line={item.line ?? ""} className="flex gap-2">
              <span className="shrink-0 font-semibold text-destructive">
                {item.line ? `Line ${item.line}` : "Source"}
              </span>
              <span>{item.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
