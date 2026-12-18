/**
 * DG-596 (M5): what the document's formula card works on, apart from React. The directives of the
 * document are the editor's `atlas_formula` atoms; a trial replaces one atom's label and
 * attributes and asks `analyzeDirectives` (the answer every drawn view gives) what the whole
 * document would show, so the card's live result, the refusal of a taken name and the names a
 * formula may use after `{` are the preview's own.
 */
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";
import {
  analyzeDirectives,
  escapeLabel,
  type DirectiveResult,
  type RawDirective,
} from "../spec/document-formulas.mjs";
import type { FormulaName } from "../editor/formula/formula-service";
import { FORMULA } from "./engine/formula-node";

export type FormulaKind = "value" | "calc";
export type Attributes = Record<string, string>;

export interface FormulaAtom {
  node: ProseNode;
  pos: number;
}

/** Every value and calculation atom of `doc`, in order, with its position. */
export function formulaAtoms(doc: ProseNode): FormulaAtom[] {
  const out: FormulaAtom[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === FORMULA) out.push({ node, pos });
  });
  return out;
}

/** What the card edits: the parts of one directive. */
export interface FormulaDraft {
  kind: FormulaKind;
  /** The value's text, or the calculation's formula (names as `{Name}`). */
  label: string;
  name: string;
  format: string;
  decimals: string;
  /** Attributes the card has no field for (kept as written). */
  rest: Attributes;
}

export function draftOf(node: ProseNode): FormulaDraft {
  const { name, format, decimals, ...rest } = (node.attrs.attributes ??
    {}) as Attributes;
  return {
    kind: node.attrs.kind === "value" ? "value" : "calc",
    label: String(node.attrs.label),
    name: name ?? "",
    format: format ?? "",
    decimals: decimals ?? "",
    rest,
  };
}

export function attributesOf(draft: FormulaDraft): Attributes {
  const out: Attributes = {};
  if (draft.name.trim() !== "") out.name = draft.name.trim();
  if (draft.format !== "") out.format = draft.format;
  if (draft.decimals !== "") out.decimals = draft.decimals;
  return { ...out, ...draft.rest };
}

const BARE = /^[\w:.-]+$/;

/** The directive as its source syntax (`[`, `]` and `\\` of the label escaped): the name quoted, a plain format or decimals bare. */
export function directiveSource(draft: FormulaDraft): string {
  const attributes = attributesOf(draft);
  const pairs = Object.entries(attributes)
    .map(([key, value]) =>
      (key === "format" || key === "decimals") && BARE.test(value)
        ? `${key}=${value}`
        : `${key}="${value.replace(/(["\\])/g, "\\$1")}"`,
    )
    .join(" ");
  return `:${draft.kind}[${escapeLabel(draft.label)}]${pairs ? `{${pairs}}` : ""}`;
}

/** The attributes of the atom a draft makes. */
export function atomAttrs(draft: FormulaDraft) {
  return {
    kind: draft.kind,
    label: draft.label,
    attributes: attributesOf(draft),
    source: directiveSource(draft),
  };
}

const raw = (
  atoms: readonly FormulaAtom[],
  at: number,
  draft: FormulaDraft | null,
): RawDirective[] =>
  atoms.map(({ node }, index) => {
    const own = index === at && draft;
    return {
      kind: own ? draft.kind : node.attrs.kind === "value" ? "value" : "calc",
      label: own ? draft.label : String(node.attrs.label),
      attrs: own ? attributesOf(draft) : (node.attrs.attributes as Attributes),
      from: index,
      to: index,
    };
  });

/** What the document makes of atom `at` once `draft` replaces it. */
export function trialOf(
  atoms: readonly FormulaAtom[],
  at: number,
  draft: FormulaDraft,
): DirectiveResult | null {
  return analyzeDirectives(raw(atoms, at, draft)).results[at] ?? null;
}

const SORTS: Record<string, FormulaName["type"]> = {
  date: "date",
  text: "text",
  boolean: "boolean",
};

/** The named values and calculations other than atom `at`: what `{` offers, with sample values. */
export function namesBesides(
  atoms: readonly FormulaAtom[],
  at: number,
): FormulaName[] {
  const { results } = analyzeDirectives(raw(atoms, at, null));
  const out: FormulaName[] = [];
  const seen = new Set<string>();
  results.forEach((result, index) => {
    if (index === at || result.name === null) return;
    if (seen.has(result.name.toLowerCase())) return;
    seen.add(result.name.toLowerCase());
    out.push({
      key: result.name,
      label: result.name,
      type: SORTS[result.type] ?? "number",
      sample: result.text,
    });
  });
  return out;
}

/** The words of the problems that stop a save: a name that is taken, missing or malformed. */
export function nameProblem(result: DirectiveResult | null): string | null {
  const found = result?.diagnostics.find((d) =>
    ["duplicate-name", "missing-name", "bad-name"].includes(d.code),
  );
  return found?.message ?? null;
}

/** A name no value of the document has yet (`Value`, `Value 2`, …). */
export function freshName(atoms: readonly FormulaAtom[]): string {
  const taken = new Set(
    atoms.map(({ node }) =>
      String(
        (node.attrs.attributes as Attributes | undefined)?.name ?? "",
      ).toLowerCase(),
    ),
  );
  let name = "Value";
  for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `Value ${n}`;
  return name;
}

/** The starter of a new value or calculation. */
export function starterDraft(
  kind: FormulaKind,
  atoms: readonly FormulaAtom[],
): FormulaDraft {
  return {
    kind,
    label: kind === "value" ? "0" : "1 + 1",
    name: kind === "value" ? freshName(atoms) : "",
    format: "",
    decimals: "",
    rest: {},
  };
}

/**
 * Inserts a starter atom at the selection; the position of the new atom, or null when the
 * selection is not in running text.
 */
export function insertFormulaAtom(
  state: EditorState,
  kind: FormulaKind,
): { tr: Transaction; pos: number } | null {
  const type = state.schema.nodes[FORMULA];
  const { $from } = state.selection;
  if (!type || !$from.parent.inlineContent) return null;
  const node = type.create(
    atomAttrs(starterDraft(kind, formulaAtoms(state.doc))),
  );
  return {
    tr: state.tr.replaceSelectionWith(node, false),
    pos: state.selection.from,
  };
}

/** True when a label (a value's text or a formula) cannot be written: it has a line break. */
export const labelHasLineBreak = (label: string): boolean =>
  /[\r\n]/.test(label);
