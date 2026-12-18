/**
 * DG-596 M2b: the editor's state, apart from any drawing. Typed text is cleaned, problems are held
 * back until typing stops, the result line is chosen, and Escape closes a list before the card.
 */
import type {
  EvaluateSample,
  FormulaContext,
  FormulaDiagnostic,
  FormulaEvaluation,
  FormulaLanguageService,
} from "./formula-service";
import { diagnose, hasErrors } from "./formula-service";

/** Problems appear this long after typing stops (a good result shows at once). */
export const PROBLEM_DELAY_MS = 500;

/**
 * What typing may change on the way in: a leading `=` is dropped, `×` and `÷` become `*` and `/`,
 * line breaks become spaces. Text inside quotes and braces is left as typed.
 */
export function normaliseTyped(text: string): string {
  let out = "";
  let inString = false;
  let inName = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      out += ch;
      if (ch === '"') inString = false;
    } else if (inName) {
      out += ch === "\n" || ch === "\r" ? " " : ch;
      if (ch === "}") inName = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "{") {
      inName = true;
      out += ch;
    } else if (ch === "×") out += "*";
    else if (ch === "÷") out += "/";
    else if (ch === "\n" || ch === "\r") out += " ";
    else out += ch;
  }
  return out.replace(/^\s*=\s*/, "");
}

export interface FormulaView {
  text: string;
  diagnostics: FormulaDiagnostic[];
  evaluation: FormulaEvaluation | null;
}

/** Everything the result line and the markers are drawn from, for one text. */
export function viewOf(
  service: FormulaLanguageService,
  context: FormulaContext,
  evaluateSample: EvaluateSample | undefined,
  text: string,
): FormulaView {
  const diagnostics = diagnose(service, text, context);
  const evaluation =
    text.trim() && !hasErrors(diagnostics) && evaluateSample
      ? evaluateSample(service.readFormula(text, context.names))
      : null;
  return { text, diagnostics, evaluation };
}

export interface ProblemGate {
  push(view: FormulaView): void;
  /** Shows the latest view now (Enter on a half-typed formula, a fix button). */
  flush(): void;
  dispose(): void;
}

/**
 * Holds problems back: a view without problems is shown at once and cancels a waiting one; a view
 * with problems is shown after `delay` of quiet, and each new view restarts the wait.
 */
export function createProblemGate(
  show: (view: FormulaView) => void,
  delay: number = PROBLEM_DELAY_MS,
  timers: {
    set: (fn: () => void, ms: number) => unknown;
    clear: (id: unknown) => void;
  } = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  },
): ProblemGate {
  let timer: unknown = null;
  let latest: FormulaView | null = null;
  const cancel = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };
  return {
    push(view) {
      latest = view;
      cancel();
      const bad =
        view.diagnostics.length > 0 ||
        (view.evaluation !== null && "error" in view.evaluation);
      if (!bad) return show(view);
      timer = timers.set(() => {
        timer = null;
        if (latest) show(latest);
      }, delay);
    },
    flush() {
      cancel();
      if (latest) show(latest);
    },
    dispose: cancel,
  };
}

export type ResultLine =
  | { kind: "hint" }
  | { kind: "problem"; message: string; fix?: FormulaDiagnostic["fix"] }
  | { kind: "error"; code: string; words: string }
  | { kind: "result"; display: string }
  | { kind: "pending" };

/** What the one answer line says. Problems win over results; a good formula with no sample says nothing more. */
export function resultLineOf(view: FormulaView): ResultLine {
  if (!view.text.trim()) return { kind: "hint" };
  const first =
    view.diagnostics.find((d) => d.severity === "error") ?? view.diagnostics[0];
  if (first) return { kind: "problem", message: first.message, fix: first.fix };
  const e = view.evaluation;
  if (!e) return { kind: "pending" };
  if ("error" in e) return { kind: "error", code: e.error, words: e.words };
  return { kind: "result", display: e.display };
}

export interface EscapeOutcome {
  /** Close the open list (suggestions, parameter help) and keep the card. */
  closeList: boolean;
  /** Close the card. */
  cancel: boolean;
  /** Keep the key from reaching anything else (the card's own Escape handler). */
  consume: boolean;
}

/** Escape closes a list first; only with no list open does it close the card. */
export function escapeOutcome(
  listOpen: boolean,
  canCancel: boolean,
): EscapeOutcome {
  if (listOpen) return { closeList: true, cancel: false, consume: true };
  return { closeList: false, cancel: canCancel, consume: canCancel };
}
