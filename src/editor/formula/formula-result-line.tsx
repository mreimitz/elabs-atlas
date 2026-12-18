/** DG-596 M2b: the one line under a formula field that always answers: the result, or what is wrong. */
import { Button } from "@elabs-ai/components-ui";
import { resultLineOf, type FormulaView } from "./formula-model";

export function FormulaResultLine({
  view,
  sampleLabel,
  onFix,
}: {
  view: FormulaView;
  sampleLabel?: string;
  onFix?: () => void;
}) {
  const line = resultLineOf(view);
  return (
    <div
      data-slot="formula-result"
      aria-live="polite"
      className="flex min-h-6 items-center gap-2 text-meta text-muted-foreground"
    >
      {line.kind === "hint" && (
        <span>
          Start with a name in braces or a function. Ctrl+Space shows everything
          you can use.
        </span>
      )}
      {line.kind === "problem" && (
        <>
          <span data-slot="formula-problem" className="text-destructive-text">
            {line.message}
          </span>
          {line.fix && onFix && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-slot="formula-fix"
              title="Ctrl+."
              onClick={onFix}
            >
              {line.fix.title}
            </Button>
          )}
        </>
      )}
      {line.kind === "error" && (
        <span data-slot="formula-problem" className="text-destructive-text">
          {sampleLabel ? `${sampleLabel}: ` : ""}
          <b>{line.code}</b> {line.words}
        </span>
      )}
      {line.kind === "result" && (
        <span data-slot="formula-value">
          {sampleLabel ? `${sampleLabel}: ` : "Result: "}
          <b className="text-foreground tabular-nums">
            {line.display || "empty"}
          </b>
        </span>
      )}
    </div>
  );
}
