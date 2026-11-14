/**
 * The problems of the document being edited, shown by the top bar's Done button (owner report
 * 2026-10-18): the button carries the error or warning sign in place of its key, and hovering it
 * lists the problems; choosing one puts the editor's cursor on it. This replaced the problem
 * panel under every editor and the separate count button beside Done.
 */
import type { ReactNode } from "react";
import type { DiagramIssue } from "../state/compile-text";
import { editActions, useDiagram } from "../state/diagram-store";
import { usePublishedProblems } from "./edit-problems-store";
import { modeActions } from "./mode-store";
import { ProblemRow, ProblemsHeading } from "./problem-row";

export { ProblemRow, ProblemsHeading };

export const PROBLEMS_LABELS = {
  heading: "Problems",
  errors: (count: number) => (count === 1 ? "1 error" : `${count} errors`),
  warnings: (count: number) =>
    count === 1 ? "1 warning" : `${count} warnings`,
  showList: "Press Down Arrow to show the list.",
  line: (line: number, col: number) => `Line ${line}, column ${col}`,
} as const;

/** "2 errors, 1 warning", or "" when there are neither. */
export function problemsSummary(issues: readonly DiagramIssue[]): string {
  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;
  return [
    errors > 0 ? PROBLEMS_LABELS.errors(errors) : null,
    warnings > 0 ? PROBLEMS_LABELS.warnings(warnings) : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** A diagram's problem: the phone shows the editor, and the editor reveals the position. */
function revealInDiagramEditor(issue: DiagramIssue) {
  modeActions.setPhonePane("editor");
  editActions.revealInEditor(issue.range?.start ?? { line: 1, col: 1 });
}

/**
 * The problems of document `path` while it is edited: the ones its editor published, else a
 * diagram's compile issues (`diagram`: the open document is a diagram). Null outside Edit.
 */
export function useEditProblems(
  path: string | null,
  edit: boolean,
  diagram: boolean,
): {
  issues: readonly DiagramIssue[];
  reveal: (issue: DiagramIssue) => void;
} | null {
  const published = usePublishedProblems(path);
  const compiled = useDiagram((s) => s.compiled.issues);
  if (!edit) return null;
  if (published) return published;
  return diagram ? { issues: compiled, reveal: revealInDiagramEditor } : null;
}

/** The list Done shows: a heading with the counts, one row per problem, then `footer`. */
export function ProblemsList({
  issues,
  onReveal,
  footer,
}: {
  issues: readonly DiagramIssue[];
  onReveal: (issue: DiagramIssue) => void;
  /** Shown under the list, such as why a shared document is not saved. */
  footer?: ReactNode;
}) {
  return (
    <div data-slot="edit-problems" className="flex flex-col">
      <ProblemsHeading
        heading={PROBLEMS_LABELS.heading}
        summary={problemsSummary(issues)}
      />
      <ul className="flex max-h-80 flex-col overflow-y-auto py-1">
        {issues.map((issue, index) => {
          const start = issue.range?.start ?? { line: 1, col: 1 };
          return (
            <ProblemRow
              key={`${issue.code}-${issue.path}-${index}`}
              severity={issue.severity}
              message={issue.message}
              place={
                issue.range ? PROBLEMS_LABELS.line(start.line, start.col) : null
              }
              onChoose={() => onReveal(issue)}
            />
          );
        })}
      </ul>
      {footer}
    </div>
  );
}
