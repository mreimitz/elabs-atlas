/**
 * DG-596 M2b: every decision the editor makes about a caret, as pure functions of the text, the
 * place's names and the language service: what to offer, which argument the caret is in, what
 * that argument wants, what a hover shows and what the parameter help shows. Monaco and the phone
 * field both draw these results, so they behave the same.
 */
import type {
  FormulaContext,
  FormulaFunction,
  FormulaLanguageService,
  FormulaName,
} from "./formula-service";
import { functionsFor } from "./formula-service";

export interface CallPosition {
  /** The function's name as typed. */
  name: string;
  /** Zero-based index of the argument the caret is in. */
  arg: number;
}

export interface CaretInfo {
  /** `name`: inside an open `{`; `any`: a word may start here; `text`: inside quotes. */
  mode: "name" | "any" | "text";
  /** Where the text to replace starts (the `{` for a name). */
  from: number;
  /** What was typed so far (without the `{`). */
  prefix: string;
  call: CallPosition | null;
}

const WORD = /[A-Za-z_][A-Za-z0-9_.]*$/;

interface Frame {
  name: string | null;
  arg: number;
}

/** Walks the text up to the caret, tracking quotes, braces and parentheses. */
export function caretInfo(text: string, caret: number): CaretInfo {
  const stack: Frame[] = [];
  let inString = false;
  let nameFrom = -1;
  for (let i = 0; i < caret; i++) {
    const ch = text[i]!;
    if (inString) {
      if (ch === '"') {
        if (text[i + 1] === '"' && i + 1 < caret) i++;
        else inString = false;
      }
      continue;
    }
    if (nameFrom >= 0) {
      if (ch === "}") nameFrom = -1;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") nameFrom = i;
    else if (ch === "(") {
      stack.push({
        name:
          /([A-Za-z_][A-Za-z0-9_.]*)\s*$/.exec(text.slice(0, i))?.[1] ?? null,
        arg: 0,
      });
    } else if (ch === ")") stack.pop();
    else if (ch === "," || ch === ";") {
      const top = stack[stack.length - 1];
      if (top) top.arg++;
    }
  }
  const call = (() => {
    for (let i = stack.length - 1; i >= 0; i--)
      if (stack[i]!.name) return { name: stack[i]!.name!, arg: stack[i]!.arg };
    return null;
  })();
  if (nameFrom >= 0)
    return {
      mode: "name",
      from: nameFrom,
      prefix: text.slice(nameFrom + 1, caret),
      call,
    };
  if (inString) return { mode: "text", from: caret, prefix: "", call };
  const word = WORD.exec(text.slice(0, caret))?.[0] ?? "";
  return { mode: "any", from: caret - word.length, prefix: word, call };
}

/** The call the caret is in, for parameter help. */
export const innerCall = (text: string, caret: number): CallPosition | null =>
  caretInfo(text, caret).call;

const KIND_ALIAS: Record<string, string> = {
  condition: "boolean",
  check: "boolean",
  bool: "boolean",
};

/** The kind the argument wants, or null when anything fits. */
export function wantedKind(
  service: FormulaLanguageService,
  call: CallPosition | null,
): string | null {
  if (!call) return null;
  const fn = service.functions.find((f) => f.name === call.name.toUpperCase());
  if (!fn || !fn.params.length) return null;
  let param = fn.params[call.arg];
  if (!param) {
    const last = fn.params[fn.params.length - 1]!;
    if (last.repeat) param = last;
  }
  if (!param) return null;
  const kind = KIND_ALIAS[param.kind] ?? param.kind;
  return ["number", "text", "date", "boolean", "list"].includes(kind)
    ? kind
    : null;
}

export interface Suggestion {
  kind: "name" | "function" | "keyword";
  /** What the list shows. */
  label: string;
  /** What is typed in. For a function the caller adds the parenthesis as `snippet`. */
  insert: string;
  /** Monaco snippet form (a function places the caret between its parentheses). */
  snippet: string;
  /** The word beside the label: a name's kind, a function's group. */
  tag: string;
  /** The line under the label: a name's sample value, a function's signature. */
  detail: string;
  /** Longer text: the meaning and the example. */
  documentation: string;
  /** Text the list filters on. */
  filterText: string;
  sortText: string;
  from: number;
  /** Characters after the caret to replace (the `}` already there). */
  trailing: number;
}

export const KIND_WORD: Record<string, string> = {
  number: "number",
  text: "text",
  date: "date",
  boolean: "yes or no",
  list: "list",
};

const pad = (n: number) => String(n).padStart(3, "0");

/**
 * What the list offers at the caret. After `{` the place's names (filtered by the list as one
 * types); elsewhere, outside quotes, names and functions of this place. Inside an argument names
 * of the wanted kind come first, and functions that return it before the others.
 */
export function suggestionsAt(
  service: FormulaLanguageService,
  context: FormulaContext,
  text: string,
  caret: number,
): Suggestion[] {
  const info = caretInfo(text, caret);
  if (info.mode === "text") return [];
  const trailing = info.mode === "name" && text[caret] === "}" ? 1 : 0;
  const want = info.mode === "any" ? wantedKind(service, info.call) : null;
  const names: Suggestion[] = context.names
    .filter((n) => n.key !== context.self)
    .map((n, k) => nameSuggestion(n, k, want, info.from, trailing));
  if (info.mode === "name") return names;
  const fns: Suggestion[] = functionsFor(service, context.kind).map((f) => ({
    kind: "function",
    label: f.name,
    insert: f.name,
    snippet: f.maxArgs === 0 ? `${f.name}()` : `${f.name}($0)`,
    tag: f.group,
    detail: f.signature,
    documentation: f.meaning + (f.example ? `\n\nExample: ${f.example}` : ""),
    filterText: f.name,
    sortText: (want && f.returns === want ? "1" : "2") + f.name,
    from: info.from,
    trailing: 0,
  }));
  const words: Suggestion[] = ["TRUE", "FALSE"].map((b) => ({
    kind: "keyword",
    label: b,
    insert: b,
    snippet: b,
    tag: "yes or no",
    detail: "",
    documentation: "",
    filterText: b,
    sortText: `3${b}`,
    from: info.from,
    trailing: 0,
  }));
  const typed = info.prefix.toLowerCase();
  // Names are offered without their braces only after a `{`; elsewhere they need the `{`.
  const wholeList = typed ? [...fns, ...words] : [...names, ...fns];
  return typed
    ? wholeList.filter((s) => s.filterText.toLowerCase().startsWith(typed))
    : wholeList;
}

function nameSuggestion(
  n: FormulaName,
  k: number,
  want: string | null,
  from: number,
  trailing: number,
): Suggestion {
  return {
    kind: "name",
    label: `{${n.label}}`,
    insert: `{${n.label}}`,
    snippet: `{${n.label}}`.replace(/[$}\\]/g, "\\$&"),
    tag: KIND_WORD[n.type] ?? n.type,
    detail: n.from ?? (n.sample !== undefined ? n.sample || "empty" : ""),
    documentation: `{${n.label}} · ${KIND_WORD[n.type] ?? n.type}${
      n.from ? ` · ${n.from}` : ""
    }${n.sample !== undefined ? `\n\nIn the sample: ${n.sample || "empty"}` : ""}`,
    filterText: `{${n.label}} ${n.label}`,
    sortText: (want && n.type === want ? "0" : "1") + pad(k),
    from,
    trailing,
  };
}

export interface HoverInfo {
  from: number;
  to: number;
  /** Markdown lines. */
  contents: string[];
}

/** What a hover shows at an offset: a function, a name, or why Atlas leaves a function out. */
export function hoverAt(
  service: FormulaLanguageService,
  context: FormulaContext,
  text: string,
  offset: number,
): HoverInfo | null {
  for (const m of text.matchAll(/\{([^}]*)\}?/g)) {
    const from = m.index!;
    const to = from + m[0].length;
    if (offset < from || offset > to) continue;
    const label = m[1]!.trim();
    const n = context.names.find(
      (x) => x.label.toLowerCase() === label.toLowerCase(),
    );
    if (!n) return null;
    return {
      from,
      to,
      contents: [
        `**{${n.label}}** · ${KIND_WORD[n.type] ?? n.type}${n.from ? ` · ${n.from}` : ""}`,
        ...(n.sample !== undefined
          ? [`In the sample: **${n.sample || "empty"}**`]
          : []),
      ],
    };
  }
  const masked = text.replace(/\{[^}]*\}?|"(?:[^"]|"")*"?/g, (s) =>
    " ".repeat(s.length),
  );
  for (const m of masked.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)(?=\s*\()/g)) {
    const from = m.index!;
    const to = from + m[1]!.length;
    if (offset < from || offset > to) continue;
    const upper = m[1]!.toUpperCase();
    const reason = service.notAvailable[upper];
    if (reason)
      return { from, to, contents: [`**${upper}** is not available`, reason] };
    const fn = service.functions.find((f) => f.name === upper);
    if (!fn) return null;
    return {
      from,
      to,
      contents: [
        `**${fn.signature}**`,
        fn.meaning + (fn.example ? `\n\nExample: \`${fn.example}\`` : ""),
      ],
    };
  }
  return null;
}

export interface SignatureInfo {
  label: string;
  meaning: string;
  /** [start, end) offsets of each parameter inside `label`. */
  parameters: [number, number][];
  active: number;
}

/** Offsets of each parameter's name inside the signature, left to right. */
export function parameterRanges(fn: FormulaFunction): [number, number][] {
  const out: [number, number][] = [];
  const open = fn.signature.indexOf("(");
  let at = open + 1;
  for (const p of fn.params) {
    const i = fn.signature.indexOf(p.name, at);
    if (i < 0) break;
    out.push([i, i + p.name.length]);
    at = i + p.name.length;
  }
  return out;
}

export function signatureAt(
  service: FormulaLanguageService,
  text: string,
  caret: number,
): SignatureInfo | null {
  const call = innerCall(text, caret);
  const fn =
    call && service.functions.find((f) => f.name === call.name.toUpperCase());
  if (!call || !fn) return null;
  const parameters = parameterRanges(fn);
  const last = Math.max(0, fn.params.length - 1);
  const repeats = fn.params[last]?.repeat;
  const active = Math.min(
    call.arg,
    repeats ? last : Math.max(0, parameters.length - 1),
  );
  return { label: fn.signature, meaning: fn.meaning, parameters, active };
}

export interface FunctionGroup {
  group: string;
  functions: FormulaFunction[];
}

/** The ƒ list: the functions of this place matching the search, by group in first-seen order. */
export function groupFunctions(
  service: FormulaLanguageService,
  context: FormulaContext,
  query: string,
): FunctionGroup[] {
  const q = query.trim().toLowerCase();
  const out: FunctionGroup[] = [];
  for (const f of functionsFor(service, context.kind)) {
    if (q && !`${f.name} ${f.meaning} ${f.group}`.toLowerCase().includes(q))
      continue;
    let g = out.find((x) => x.group === f.group);
    if (!g) out.push((g = { group: f.group, functions: [] }));
    g.functions.push(f);
  }
  return out;
}

/** The text a picked function inserts, and where the caret goes inside it. */
export function functionInsertion(fn: FormulaFunction): {
  text: string;
  caretBack: number;
} {
  return fn.maxArgs === 0
    ? { text: `${fn.name}()`, caretBack: 0 }
    : { text: `${fn.name}()`, caretBack: 1 };
}
