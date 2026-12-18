/**
 * DG-596 M2b: what the formula editor needs from the formula language (`src/spec/formula/`, built
 * in M1/M2a). The editor is written against this interface; a short adapter maps the language
 * module's exports onto it. Nothing here imports Monaco or React.
 *
 * Text conventions: `parse` and `check` work on the text the person sees (names as labels,
 * `{Day rate}`); diagnostics positions are offsets into that text. `readFormula` turns the shown
 * text into the stored form (keys), `showFormula` the other way, so renaming a column or value
 * changes no stored formula.
 */

export type FormulaValueKind = "number" | "text" | "date" | "boolean" | "list";
export type FormulaPlace =
  "chart" | "table" | "document" | "story" | "whiteboard";

export interface FormulaToken {
  type: string;
  text: string;
  from: number;
  to: number;
  closed?: boolean;
}

export interface FormulaFix {
  title: string;
  from: number;
  to: number;
  insert: string;
}

export interface FormulaDiagnostic {
  code: string;
  message: string;
  from: number;
  to: number;
  severity: "error" | "warning";
  fix?: FormulaFix;
}

export interface FormulaName {
  /** The stored identifier. */
  key: string;
  /** What people type and read. */
  label: string;
  type: FormulaValueKind;
  /** The value in the sample, shown beside the name in the list and on hover. */
  sample?: string;
  /** Where the name comes from when it is not this place's own (for example another table). */
  from?: string;
}

export interface FormulaContext {
  kind: FormulaPlace;
  names: FormulaName[];
  /** The key of the value or column this formula belongs to; it may not use itself. */
  self?: string;
  /** Does this key (transitively) use `self`? Lets the checker say "This calculation uses itself". */
  dependsOn?: (key: string) => boolean;
  /** `label`: `check` reads the shown text (names as labels) and its fixes insert labels. */
  match?: "key" | "label";
}

export interface FormulaParam {
  name: string;
  /** What the argument wants; `any` or an unknown word means every name fits. `condition` is a boolean. */
  kind: string;
  optional?: boolean;
  repeat?: boolean;
}

export interface FormulaFunction {
  name: string;
  group: string;
  signature: string;
  params: FormulaParam[];
  minArgs: number;
  maxArgs: number;
  meaning: string;
  example?: string;
  returns: string;
  availableIn: FormulaPlace[];
}

export interface FormulaParseResult {
  ast: unknown | null;
  diagnostics: FormulaDiagnostic[];
}

export type FormulaEvaluation =
  { value: unknown; display: string } | { error: string; words: string };

export interface FormulaLanguageService {
  tokenize(text: string): FormulaToken[];
  parse(text: string): FormulaParseResult;
  check(ast: unknown, context: FormulaContext): FormulaDiagnostic[];
  readFormula(display: string, names: FormulaName[]): string;
  showFormula(stored: string, names: FormulaName[]): string;
  functions: readonly FormulaFunction[];
  /** Functions Atlas leaves out, with the reason in words. */
  notAvailable: Readonly<Record<string, string>>;
}

/** The host's sample evaluation of the stored formula (the engine comes later). */
export type EvaluateSample = (stored: string) => FormulaEvaluation;

export const isEvaluationError = (
  e: FormulaEvaluation,
): e is { error: string; words: string } => "error" in e;

/** The diagnostics of one text: parse problems first, then the checker's. */
export function diagnose(
  service: FormulaLanguageService,
  text: string,
  context: FormulaContext,
): FormulaDiagnostic[] {
  if (!text.trim()) return [];
  const parsed = service.parse(text);
  // The editor shows labels, so the checker reads labels and its fixes insert labels.
  const checked =
    parsed.ast === null || parsed.ast === undefined
      ? []
      : service.check(parsed.ast, { ...context, match: "label" });
  const seen = new Set<string>();
  return [...parsed.diagnostics, ...checked].filter((d) => {
    const key = `${d.code}:${d.from}:${d.to}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const hasErrors = (diagnostics: readonly FormulaDiagnostic[]) =>
  diagnostics.some((d) => d.severity === "error");

/** Applies a fix to the text it was computed for. */
export function applyFix(text: string, fix: FormulaFix): string {
  return text.slice(0, fix.from) + fix.insert + text.slice(fix.to);
}

export const functionsFor = (
  service: FormulaLanguageService,
  kind: FormulaPlace,
) => service.functions.filter((f) => f.availableIn.includes(kind));

/**
 * A small deterministic service for tests and stories: names in braces are checked against the
 * context, a function name is checked against the list, and the fix is the nearest name. It is
 * not the language: it exists so the editor's behaviour can be tested without it.
 */
export function createFakeFormulaService(
  functions: readonly FormulaFunction[] = FAKE_FUNCTIONS,
  notAvailable: Record<string, string> = FAKE_NOT_AVAILABLE,
): FormulaLanguageService {
  const nameSpans = (text: string) => {
    const out: { from: number; to: number; label: string }[] = [];
    for (const m of text.matchAll(/\{([^}]*)\}/g))
      out.push({
        from: m.index!,
        to: m.index! + m[0].length,
        label: m[1]!.trim(),
      });
    return out;
  };
  const near = (word: string, options: string[]) => {
    const w = word.toLowerCase();
    return options.find((o) => {
      const l = o.toLowerCase();
      return l.startsWith(w) || w.startsWith(l) || distance(l, w) <= 2;
    });
  };
  return {
    functions,
    notAvailable,
    tokenize: (text) =>
      [
        ...text.matchAll(
          /\{[^}]*\}?|[A-Za-z_][\w.]*|\d+(?:\.\d+)?|"[^"]*"?|\S/g,
        ),
      ].map((m) => ({
        type: m[0].startsWith("{")
          ? "name"
          : /^[A-Za-z_]/.test(m[0])
            ? "word"
            : m[0].startsWith('"')
              ? "text"
              : /^\d/.test(m[0])
                ? "number"
                : "symbol",
        text: m[0],
        from: m.index!,
        to: m.index! + m[0].length,
      })),
    parse: (text) => {
      const diagnostics: FormulaDiagnostic[] = [];
      let depth = 0;
      for (const ch of text.replace(/\{[^}]*\}|"[^"]*"/g, (s) =>
        " ".repeat(s.length),
      ))
        depth += ch === "(" ? 1 : ch === ")" ? -1 : 0;
      if (depth > 0)
        diagnostics.push({
          code: "open-paren",
          message: "A ( needs its closing )",
          from: text.length,
          to: text.length,
          severity: "error",
        });
      return { ast: text, diagnostics };
    },
    check: (ast, context) => {
      const text = String(ast);
      const out: FormulaDiagnostic[] = [];
      const labels = context.names.map((n) => n.label);
      for (const s of nameSpans(text)) {
        if (labels.some((l) => l.toLowerCase() === s.label.toLowerCase()))
          continue;
        const guess = near(s.label, labels);
        out.push({
          code: "unknown-name",
          message: `Nothing here is called {${s.label}}.${guess ? ` Did you mean {${guess}}?` : ""}`,
          from: s.from,
          to: s.to,
          severity: "error",
          fix: guess
            ? {
                title: `Change to {${guess}}`,
                from: s.from,
                to: s.to,
                insert: `{${guess}}`,
              }
            : undefined,
        });
      }
      const bare = text.replace(/\{[^}]*\}|"[^"]*"/g, (s) =>
        " ".repeat(s.length),
      );
      for (const m of bare.matchAll(/([A-Za-z_][\w.]*)\s*\(/g)) {
        const upper = m[1]!.toUpperCase();
        if (functions.some((f) => f.name === upper)) continue;
        const reason = notAvailable[upper];
        const guess = reason
          ? undefined
          : near(
              upper,
              functions.map((f) => f.name),
            );
        out.push({
          code: reason ? "not-available" : "unknown-function",
          message:
            reason ??
            `There is no function ${upper}.${guess ? ` Did you mean ${guess}?` : ""}`,
          from: m.index!,
          to: m.index! + m[1]!.length,
          severity: "error",
          fix: guess
            ? {
                title: `Change to ${guess}`,
                from: m.index!,
                to: m.index! + m[1]!.length,
                insert: guess,
              }
            : undefined,
        });
      }
      return out;
    },
    readFormula: (display, names) =>
      display.replace(/\{([^}]*)\}/g, (all, label: string) => {
        const n = names.find(
          (x) => x.label.toLowerCase() === label.trim().toLowerCase(),
        );
        return n ? `{${n.key}}` : all;
      }),
    showFormula: (stored, names) =>
      stored.replace(/\{([^}]*)\}/g, (all, key: string) => {
        const n = names.find((x) => x.key === key.trim());
        return n ? `{${n.label}}` : all;
      }),
  };
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!;
      row[j] = Math.min(
        row[j]! + 1,
        row[j - 1]! + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = tmp;
    }
  }
  return row[b.length]!;
}

const ALL: FormulaPlace[] = [
  "chart",
  "table",
  "document",
  "story",
  "whiteboard",
];

export const FAKE_FUNCTIONS: FormulaFunction[] = [
  {
    name: "SUM",
    group: "Maths",
    signature: "SUM(number, [number…])",
    params: [
      { name: "number", kind: "number" },
      { name: "number", kind: "number", optional: true, repeat: true },
    ],
    minArgs: 1,
    maxArgs: 255,
    meaning: "Adds the numbers.",
    example: "SUM({Days}, {Rate})",
    returns: "number",
    availableIn: ALL,
  },
  {
    name: "IF",
    group: "Logic",
    signature: "IF(condition, value_if_true, [value_if_false])",
    params: [
      { name: "condition", kind: "boolean" },
      { name: "value_if_true", kind: "any" },
      { name: "value_if_false", kind: "any", optional: true },
    ],
    minArgs: 2,
    maxArgs: 3,
    meaning: "One value when the condition is true, another when it is not.",
    example: 'IF({Due} < TODAY(), "Late", "Open")',
    returns: "any",
    availableIn: ALL,
  },
  {
    name: "DAYS",
    group: "Dates",
    signature: "DAYS(end, start)",
    params: [
      { name: "end", kind: "date" },
      { name: "start", kind: "date" },
    ],
    minArgs: 2,
    maxArgs: 2,
    meaning: "The number of days between two dates.",
    example: "DAYS({Due}, TODAY())",
    returns: "number",
    availableIn: ["table", "chart", "document"],
  },
  {
    name: "TODAY",
    group: "Dates",
    signature: "TODAY()",
    params: [],
    minArgs: 0,
    maxArgs: 0,
    meaning: "Today's date in your organization's time zone.",
    example: "TODAY()",
    returns: "date",
    availableIn: ALL,
  },
  {
    name: "LEFT",
    group: "Text",
    signature: "LEFT(text, [count])",
    params: [
      { name: "text", kind: "text" },
      { name: "count", kind: "number", optional: true },
    ],
    minArgs: 1,
    maxArgs: 2,
    meaning: "The first characters of a text.",
    example: "LEFT({Name}, 3)",
    returns: "text",
    availableIn: ALL,
  },
  {
    name: "RUNNING",
    group: "Charts",
    signature: "RUNNING(number)",
    params: [{ name: "number", kind: "number" }],
    minArgs: 1,
    maxArgs: 1,
    meaning: "A running total down the rows.",
    returns: "number",
    availableIn: ["chart"],
  },
];

export const FAKE_NOT_AVAILABLE: Record<string, string> = {
  VLOOKUP:
    "VLOOKUP is not available. Atlas connects tables instead: connect the column to the other table, then show more from it.",
};
