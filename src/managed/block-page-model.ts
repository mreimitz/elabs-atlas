/**
 * DG-165 part 3b: the standalone block page and the Blocks rows, as pure functions (no React,
 * no fetch), so they are testable without a DOM.
 *
 * - `blockHref` is the block page's address, `#m/doc/<documentId>/block/<blockId>`.
 * - `draftOf` checks an unsaved definition with the server's own per-kind schema
 *   (`server/managed/block-kinds.mjs`, pure and written for the browser too) and says what it
 *   draws as, so the page draws the definition being written; the server decides again on Save.
 * - `problemLines` places each problem (the 422's or the draft's) at the line of its dotted key.
 * - `saveFailureOf` reads a refused save: a stale ETag (412, 428) is a reload message, never a
 *   silent overwrite; a 422 carries its problems; anything else is the managed sentence.
 * - `starterDefinition` is the YAML a new block of a kind starts from; every one is valid.
 */
import { parseDocument, isMap, isSeq, type Node } from "yaml";
import { validateBlockDefinition } from "../../server/managed/block-kinds.mjs";
import {
  blockDrawingOf,
  type BlockDrawing,
} from "../document-editor/blocks/block-assets";
import { toHash } from "../routes/use-hash";
import { isManagedApiError, managedErrorMessage } from "./client";
import type { BlockKind, BlockProblem, BlockSummary } from "./document-blocks";

export const BLOCK_KIND_LABELS: Record<BlockKind, string> = {
  chart: "Chart",
  datatable: "Data table",
  comparison: "Comparison",
  pricing: "Pricing table",
  "diagram-view": "Diagram view",
  hero: "Hero",
};

/**
 * The kinds a new block may start as from a starter definition alone. A diagram view needs a
 * diagram to name (`ref`), so it has no starter: New block… offers it (`NEW_BLOCK_KINDS`) with
 * a picker for that diagram, and writes its definition from the choice
 * (`diagramViewDefinition` in `block-form-model.ts`).
 */
export const CREATABLE_BLOCK_KINDS = [
  "chart",
  "datatable",
  "comparison",
  "pricing",
  "hero",
] as const satisfies readonly BlockKind[];
export type CreatableBlockKind = (typeof CREATABLE_BLOCK_KINDS)[number];

/** The kinds New block… offers, in its order: the starters, then a diagram view. */
export const NEW_BLOCK_KINDS = [
  ...CREATABLE_BLOCK_KINDS,
  "diagram-view",
] as const satisfies readonly BlockKind[];
export type NewBlockKind = (typeof NEW_BLOCK_KINDS)[number];

/** The YAML a new block of `kind` starts from (each passes its kind's schema). */
export function starterDefinition(kind: CreatableBlockKind): string {
  switch (kind) {
    case "chart":
      return [
        "type: bar",
        "title: Revenue by quarter",
        "data: |",
        "  Quarter,Revenue",
        "  Q1,10",
        "  Q2,12",
        "  Q3,15",
        "",
      ].join("\n");
    case "datatable":
      return [
        "caption: Regions",
        "data: |",
        "  Region,Customers",
        "  North,120",
        "  South,95",
        "",
      ].join("\n");
    case "comparison":
      return [
        "title: Plans compared",
        "columns:",
        "  - name: Basic",
        "  - name: Pro",
        "    highlight: true",
        "rows:",
        "  - feature: Single sign-on",
        "    values: [false, true]",
        "  - feature: Support",
        "    values: [Email, Phone and email]",
        "",
      ].join("\n");
    case "pricing":
      return [
        "title: Pricing",
        "plans:",
        "  - name: Basic",
        "    price: 10",
        "    period: per month",
        "    features: [One workspace]",
        "  - name: Pro",
        "    price: 25",
        "    period: per month",
        "    features: [Every workspace, Priority support]",
        "    highlight: true",
        "",
      ].join("\n");
    case "hero":
      return [
        "title: A clear headline",
        "subtitle: One sentence on what this page is about.",
        "",
      ].join("\n");
  }
}

/** The block page's address. */
export function blockHref(documentId: string, blockId: string): string {
  return toHash({ kind: "managed", view: "block", documentId, blockId });
}

/** The document page's address (Back to document). */
export function documentHref(documentId: string): string {
  return toHash({ kind: "managed", view: "document", id: documentId });
}

/** What an unsaved definition draws as, and what its kind's schema says of it. */
export interface BlockDraft {
  ok: boolean;
  problems: BlockProblem[];
  warnings: BlockProblem[];
  /** The drawing of the draft; null when the schema refuses it. */
  drawing: BlockDrawing | null;
}

type Validation =
  | {
      ok: true;
      markdown: string | null;
      warnings: BlockProblem[];
    }
  | { ok: false; problems: BlockProblem[] };

export function draftOf(kind: BlockKind, definition: string): BlockDraft {
  const result = validateBlockDefinition(kind, definition) as Validation;
  if (!result.ok)
    return {
      ok: false,
      problems: [...result.problems],
      warnings: [],
      drawing: null,
    };
  return {
    ok: true,
    problems: [],
    warnings: [...result.warnings],
    drawing: blockDrawingOf({ kind, definition, markdown: result.markdown }),
  };
}

/** A problem with the 1-based line its key starts on (null: the whole definition). */
export interface PlacedProblem extends BlockProblem {
  line: number | null;
}

function lineOfOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++)
    if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** The node (or, for a map entry, its key) a dotted path names; null when there is none. */
function rangeOf(root: Node | null, path: string): [number, number] | null {
  if (!root || path === "") return null;
  let node: Node | null = root;
  let range: [number, number] | null = null;
  for (const part of path.split(".")) {
    if (!node) return range;
    if (isMap(node)) {
      const items: { key: unknown; value: unknown }[] = node.items;
      const pair = items.find(
        (item) =>
          item.key !== null &&
          typeof item.key === "object" &&
          "value" in item.key &&
          String((item.key as { value: unknown }).value) === part,
      );
      if (!pair) return range;
      const key = pair.key as Node;
      if (key.range) range = [key.range[0], key.range[1]];
      node = (pair.value as Node | null) ?? null;
    } else if (isSeq(node) && /^\d+$/.test(part)) {
      const item = node.items[Number(part)] as Node | undefined;
      if (!item) return range;
      if (item.range) range = [item.range[0], item.range[1]];
      node = item;
    } else return range;
  }
  return range;
}

/**
 * Places each problem at the line of its dotted key (`plans.0.price`), the nearest key the
 * definition has when the named one is missing (a required key: its parent), or null for the
 * whole definition and a definition that does not read as YAML.
 */
export function problemLines(
  definition: string,
  problems: readonly BlockProblem[],
): PlacedProblem[] {
  let root: Node | null = null;
  try {
    const doc = parseDocument(definition, { prettyErrors: false });
    root = doc.errors.length ? null : ((doc.contents as Node | null) ?? null);
  } catch {
    root = null;
  }
  return problems.map((problem) => {
    const range = rangeOf(root, problem.path);
    return {
      ...problem,
      line: range ? lineOfOffset(definition, range[0]) : null,
    };
  });
}

/** The offset of the first character of a 1-based line, for placing the caret. */
export function offsetOfLine(text: string, line: number): number {
  let current = 1;
  for (let i = 0; i < text.length; i++) {
    if (current === line) return i;
    if (text.charCodeAt(i) === 10) current++;
  }
  return current === line ? text.length : 0;
}

export const BLOCK_SAVE_LABELS = {
  stale:
    "Someone changed this block since you opened it. Reload to see their version; your text stays here until you do.",
  invalid: "This block's definition is not valid for its kind.",
} as const;

export type BlockSaveFailure =
  | { kind: "stale"; message: string }
  | { kind: "invalid"; message: string; problems: BlockProblem[] }
  | { kind: "other"; message: string };

/** What a refused block save shows. */
export function saveFailureOf(error: unknown): BlockSaveFailure {
  if (isManagedApiError(error)) {
    if (error.status === 412 || error.status === 428)
      return { kind: "stale", message: BLOCK_SAVE_LABELS.stale };
    if (error.status === 422)
      return {
        kind: "invalid",
        message: error.message || BLOCK_SAVE_LABELS.invalid,
        problems: error.problems.map((problem) => ({
          path: problem.path ?? "",
          message: problem.message,
        })),
      };
  }
  return { kind: "other", message: managedErrorMessage(error) };
}

/** The Blocks rows of a listing, in the listing's order (by title, ignoring case). */
export interface BlockRowModel {
  id: string;
  title: string;
  kind: BlockKind;
  kindLabel: string;
  href: string;
}

export function blockRows(
  documentId: string,
  blocks: readonly BlockSummary[],
): BlockRowModel[] {
  return blocks
    .filter((block) => !block.deleted)
    .map((block) => ({
      id: block.id,
      title: block.title,
      kind: block.kind,
      kindLabel: BLOCK_KIND_LABELS[block.kind],
      href: blockHref(documentId, block.id),
    }));
}

/** A title free among the document's live blocks (ignoring case): `base`, `base 2`, … */
export function freeBlockTitle(
  base: string,
  blocks: readonly BlockSummary[],
): string {
  const taken = new Set(
    blocks.filter((b) => !b.deleted).map((b) => b.title.toLowerCase()),
  );
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; n < 1000; n++) {
    const title = `${base} ${n}`;
    if (!taken.has(title.toLowerCase())) return title;
  }
  return `${base} ${Date.now()}`;
}
