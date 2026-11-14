/**
 * DG-225 D4: the story panel's Validation tab. It lists every diagnostic of the story (all
 * slides, `validation-model.ts` merges the save's, the client compile's and the measured ones),
 * each with its severity, message, code, slide and line, in the editor's own problem-list heading
 * and row (`ProblemsHeading`, `ProblemRow` in `src/shell/problem-row.tsx`, shared with the Done
 * button's list). Choosing an entry selects its slide and the element or region it names
 * (`onSelectionChange`) and reveals its line in the source (`onRevealLine`). An entry with a fix
 * shows the fix's button to an author; the fix runs on the current source and writes the whole
 * next text through `onSourceEdit` (one engine splice), or shows why it declined and changes
 * nothing. A reader sees the same list without fix buttons.
 */
import { useMemo, useState } from "react";
import { Alert, AlertDescription, Button, Text } from "@elabs-ai/components-ui";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { ProblemRow, ProblemsHeading } from "../shell/problem-row";
import { readBoxGeometry } from "../story/slide-source-edit";
import { runFix } from "./fix-actions";
import { validationCount } from "./validation-model";
import type {
  EditorDiagnostic,
  FixRefusal,
  SlideEditingProps,
  SlideSelection,
} from "./types";

export const VALIDATION_LABELS = {
  heading: "Validation",
  none: "No problems.",
  errors: (count: number) => (count === 1 ? "1 error" : `${count} errors`),
  warnings: (count: number) =>
    count === 1 ? "1 warning" : `${count} warnings`,
  slide: (number: number) => `Slide ${number}`,
  frontMatter: "Front matter",
  line: (line: number) => `Line ${line}`,
} as const;

export interface ValidationTabProps extends SlideEditingProps {
  /** Every diagnostic of the story (all slides), in source order. */
  diagnostics: readonly EditorDiagnostic[];
  /** Reveals a 1-based line of the source (the source view shows it and puts the cursor there). */
  onRevealLine?: (line: number) => void;
}

/** The heading's summary, "2 errors, 1 warning", or "" for none. */
export function validationSummary(
  diagnostics: readonly EditorDiagnostic[],
): string {
  const { errors, warnings } = validationCount(diagnostics);
  return [
    errors > 0 ? VALIDATION_LABELS.errors(errors) : null,
    warnings > 0 ? VALIDATION_LABELS.warnings(warnings) : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * What choosing `d` selects: its box, else its region, else its slide; null when it is on no
 * slide (the front matter).
 */
export function selectionOf(
  d: EditorDiagnostic,
  source: string,
): SlideSelection | null {
  if (!d.slideId) return null;
  if (d.element && readBoxGeometry(source, d.slideId, d.element).ok)
    return { slideId: d.slideId, kind: "box", nodeId: d.element };
  if (d.region) return { slideId: d.slideId, kind: "region", nodeId: d.region };
  return { slideId: d.slideId, kind: null, nodeId: null };
}

const keyOf = (d: EditorDiagnostic, index: number) =>
  `${d.code}|${d.slideId ?? ""}|${d.line ?? ""}|${d.element ?? d.region ?? ""}|${index}`;

const sameSelection = (a: SlideSelection | null, b: SlideSelection | null) =>
  !!a &&
  !!b &&
  a.slideId === b.slideId &&
  a.kind === b.kind &&
  a.nodeId === b.nodeId;

export function ValidationTab({
  diagnostics,
  source,
  onSourceEdit,
  selection,
  onSelectionChange,
  onRevealLine,
  editable,
}: ValidationTabProps) {
  // The slides' numbers, 1-based in source order, for the entries' places.
  const numbers = useMemo(() => {
    const out = new Map<string, number>();
    for (const slide of parsePresentation(source).slides) {
      const id = slide.attributes.id;
      if (id && !out.has(id)) out.set(id, slide.index + 1);
    }
    return out;
  }, [source]);
  // The refusal of the last fix tried, shown under its entry until the source changes.
  const [refused, setRefused] = useState<{
    key: string;
    source: string;
    refusal: FixRefusal;
  } | null>(null);
  const summary = validationSummary(diagnostics);

  const choose = (d: EditorDiagnostic) => {
    const next = selectionOf(d, source);
    if (next) onSelectionChange(next);
    if (d.line !== undefined) onRevealLine?.(d.line);
  };
  const fix = (d: EditorDiagnostic, key: string) => {
    if (!d.fix) return;
    const result = runFix(d.fix, source);
    if ("refusal" in result) {
      setRefused({ key, source, refusal: result.refusal });
      return;
    }
    setRefused(null);
    onSourceEdit(result.text);
  };

  return (
    <div data-slot="validation-tab" className="flex min-w-0 flex-col">
      <ProblemsHeading heading={VALIDATION_LABELS.heading} summary={summary} />
      {diagnostics.length === 0 ? (
        <Text as="p" variant="caption" tone="muted" className="px-3 py-2">
          {VALIDATION_LABELS.none}
        </Text>
      ) : (
        <ul className="flex flex-col py-1">
          {diagnostics.map((d, index) => {
            const key = keyOf(d, index);
            const number =
              d.slideId === undefined ? undefined : numbers.get(d.slideId);
            const place = [
              d.code || null,
              d.slideId === undefined
                ? d.line !== undefined
                  ? VALIDATION_LABELS.frontMatter
                  : null
                : number !== undefined
                  ? VALIDATION_LABELS.slide(number)
                  : d.slideId,
              d.line !== undefined ? VALIDATION_LABELS.line(d.line) : null,
            ]
              .filter(Boolean)
              .join(" · ");
            const current = sameSelection(selectionOf(d, source), selection);
            const refusal =
              refused?.key === key && refused.source === source
                ? refused.refusal
                : null;
            return (
              <ProblemRow
                key={key}
                data-slot="validation-entry"
                data-code={d.code}
                data-slide={d.slideId ?? ""}
                data-line={d.line ?? ""}
                className="flex flex-col"
                severity={
                  d.severity === "warn"
                    ? "warning"
                    : d.severity === "info"
                      ? "info"
                      : "error"
                }
                message={d.message}
                place={place}
                current={current}
                onChoose={() => choose(d)}
              >
                {editable && d.fix ? (
                  <div className="flex flex-col items-start gap-1 ps-3.5 pe-3 pb-2">
                    <Button
                      variant="outline"
                      size="sm"
                      data-slot="validation-fix"
                      onClick={() => fix(d, key)}
                    >
                      {d.fix.label}
                    </Button>
                    {refusal ? (
                      <Alert
                        variant="destructive"
                        data-slot="validation-refusal"
                      >
                        <AlertDescription>{refusal.message}</AlertDescription>
                      </Alert>
                    ) : null}
                  </div>
                ) : null}
              </ProblemRow>
            );
          })}
        </ul>
      )}
    </div>
  );
}
