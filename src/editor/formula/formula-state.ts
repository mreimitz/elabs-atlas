/** DG-596 M2b: the formula field's state as a hook, shared by the Monaco editor and the phone field. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormulaEditorProps } from "./formula-props";
import {
  createProblemGate,
  normaliseTyped,
  viewOf,
  type FormulaView,
} from "./formula-model";
import { applyFix, hasErrors } from "./formula-service";

export function useFormulaState(
  props: Pick<
    FormulaEditorProps,
    | "value"
    | "onSave"
    | "onTextChange"
    | "context"
    | "service"
    | "evaluateSample"
  >,
) {
  const { value, context, service, evaluateSample } = props;
  const names = context.names;
  const [text, setTextRaw] = useState(() => service.showFormula(value, names));
  const onSave = useRef(props.onSave);
  onSave.current = props.onSave;
  const onTextChange = useRef(props.onTextChange);
  onTextChange.current = props.onTextChange;

  // A stored value that changed from outside (another sample, a rename) replaces the text.
  const lastStored = useRef(value);
  useEffect(() => {
    if (value === lastStored.current) return;
    lastStored.current = value;
    setTextRaw((t) =>
      service.readFormula(t, names) === value
        ? t
        : service.showFormula(value, names),
    );
  }, [value, names, service]);

  const view = useMemo(
    () => viewOf(service, context, evaluateSample, text),
    [service, context, evaluateSample, text],
  );
  const [shown, setShown] = useState<FormulaView>(view);
  const gate = useRef<ReturnType<typeof createProblemGate> | null>(null);
  useEffect(() => {
    const g = createProblemGate(setShown);
    gate.current = g;
    return () => g.dispose();
  }, []);
  useEffect(() => gate.current?.push(view), [view]);

  const setText = useCallback((typed: string) => {
    const next = normaliseTyped(typed);
    setTextRaw(next);
    onTextChange.current?.(next);
  }, []);

  /**
   * Saves `typed`, the field's own text, when the caller has it: a key pressed straight after
   * typing may come before the typed text is drawn, and must not save the text before it.
   */
  const save = useCallback(
    (typed?: string) => {
      const current = typed === undefined ? text : normaliseTyped(typed);
      const currentView =
        current === text
          ? view
          : viewOf(service, context, evaluateSample, current);
      if (current !== text) setText(current);
      if (hasErrors(currentView.diagnostics)) {
        gate.current?.push(currentView);
        gate.current?.flush();
        return false;
      }
      const stored = service.readFormula(current, names);
      lastStored.current = stored;
      onSave.current(stored);
      return true;
    },
    [view, service, context, evaluateSample, text, names, setText],
  );

  /** The first fix of the current text (not of a held-back view), applied. */
  const firstFix = useCallback(() => {
    const d = view.diagnostics.find((x) => x.fix);
    return d?.fix ?? null;
  }, [view]);
  const fixed = useCallback(() => {
    const f = firstFix();
    return f ? applyFix(text, f) : null;
  }, [firstFix, text]);

  return { text, setText, view, shown, save, firstFix, fixed };
}
