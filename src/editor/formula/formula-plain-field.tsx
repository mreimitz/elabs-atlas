/**
 * DG-596 M2b: the phone form of the formula field. Monaco works badly with touch keyboards, so
 * below 640 px or on a coarse pointer the field is a plain text area with the same result line,
 * the same problem words and fixes, and a row of names and functions above the keyboard, drawn
 * from the same `suggestionsAt` the Monaco list uses.
 */
import { useRef, useState } from "react";
import { Button, Textarea } from "@elabs-ai/components-ui";
import { FormulaFunctionList } from "./formula-function-list";
import type { FormulaEditorProps } from "./formula-props";
import { FormulaResultLine } from "./formula-result-line";
import { functionInsertion, suggestionsAt } from "./formula-position";
import { useFormulaState } from "./formula-state";

export function FormulaPlainField(props: FormulaEditorProps) {
  const { context, service, ariaLabel = "Formula", placeholder } = props;
  const state = useFormulaState(props);
  const ref = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(state.text.length);
  const suggestions = suggestionsAt(service, context, state.text, caret).slice(
    0,
    12,
  );

  const insert = (from: number, to: number, text: string, back = 0) => {
    const next = state.text.slice(0, from) + text + state.text.slice(to);
    state.setText(next);
    const at = from + text.length - back;
    setCaret(at);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(at, at);
    });
  };
  const fixNow = () => {
    const next = state.fixed();
    if (next !== null) state.setText(next);
  };
  return (
    <div data-slot="formula-plain-field" className="flex flex-col gap-2">
      <div className="flex items-start gap-1">
        <span aria-hidden className="pt-2 text-muted-foreground">
          =
        </span>
        <Textarea
          ref={ref}
          id={props.id}
          rows={2}
          value={state.text}
          placeholder={placeholder}
          autoFocus={props.autoFocus}
          aria-label={ariaLabel}
          aria-invalid={state.shown.diagnostics.length > 0 || undefined}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="min-h-0 flex-1 resize-none font-mono"
          onChange={(e) => {
            state.setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              state.save();
            } else if (e.key === "Escape" && props.onCancel) {
              e.preventDefault();
              e.stopPropagation();
              props.onCancel();
            }
          }}
        />
        <FormulaFunctionList
          service={service}
          context={context}
          onPick={(f) => {
            const { text, caretBack } = functionInsertion(f);
            insert(caret, caret, text, caretBack);
          }}
        />
      </div>
      <div
        data-slot="formula-suggestions"
        role="group"
        aria-label="Names and functions"
        className="flex gap-1 overflow-x-auto pb-1"
      >
        {suggestions.map((s) => (
          <Button
            type="button"
            key={`${s.kind}:${s.label}`}
            variant="secondary"
            size="sm"
            className="shrink-0 font-mono"
            onClick={() => {
              const text =
                s.kind === "function" ? s.snippet.replace("$0", "") : s.insert;
              const caretBack = s.snippet.includes("$0") ? 1 : 0;
              insert(s.from, caret + s.trailing, text, caretBack);
            }}
          >
            {s.label}
          </Button>
        ))}
      </div>
      <FormulaResultLine
        view={state.shown}
        sampleLabel={props.sampleLabel}
        onFix={fixNow}
      />
    </div>
  );
}

export default FormulaPlainField;
