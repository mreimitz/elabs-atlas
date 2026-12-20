/** Types of block-kinds.mjs: the kinds of a document block and their YAML definitions (DG-165). */

export type BlockKind =
  "chart" | "datatable" | "comparison" | "pricing" | "diagram-view" | "hero";

export const BLOCK_KINDS: readonly BlockKind[];

export const BLOCK_LIMITS: {
  readonly maxBlocks: 500;
  readonly titleCharacters: 200;
  readonly definitionBytes: Readonly<Record<BlockKind, number>>;
};

/** One problem of a definition: `path` the dotted key ("" for the whole definition). */
export interface BlockProblem {
  path: string;
  message: string;
}

export type BlockValidation =
  | {
      ok: true;
      /** The definition as read from its YAML. */
      definition: Record<string, unknown>;
      /** The inline directive it stands for (chart, datatable, hero), else null. */
      markdown: string | null;
      /** The grammar's warnings on the inline form. */
      warnings: BlockProblem[];
    }
  | { ok: false; problems: BlockProblem[] };

/** DG-557: why `createBlock` makes no new chart block, and what to do instead. */
export const NEW_CHART_BLOCK_MESSAGE: string;

/** Whether `title` is a block title: trimmed, 1-200 code points, one line, no controls. */
export function isBlockTitle(title: unknown): title is string;

/** The inline directive a chart, datatable or hero definition stands for, else null. */
export function blockMarkdown(
  kind: BlockKind,
  definition: Record<string, unknown>,
): string | null;

/** Checks a block definition (YAML text) against its kind's schema. */
export function validateBlockDefinition(
  kind: unknown,
  yamlText: unknown,
): BlockValidation;

/** The attached pictures (`asset:<id>` ids) a valid hero definition names, in order, each once. */
export function blockImageIds(kind: unknown, yamlText: unknown): string[];

/** The document id (`ws/<id>`) a valid diagram view definition names, else null. */
export function blockViewTarget(
  kind: unknown,
  yamlText: unknown,
): string | null;

/** A diagram view definition with its `ref` switched by `ids` (source id to Public id), other bytes kept; null when it cannot be. */
export function rewriteBlockViewRef(
  kind: unknown,
  yamlText: string,
  ids: Readonly<Record<string, string>> | null | undefined,
): string | null;
