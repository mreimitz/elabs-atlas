/**
 * DG-193: what a page gives the visual editor's block handle beyond the editor itself, as one
 * ProseMirror plugin the page adds (`VisualEditorProps.plugins`): the Block panel (which block
 * it edits, if any) and Copy anchor link (the page knows the document's address). The block the
 * panel edits is kept as a position mapped through every change, so typing elsewhere keeps the
 * panel on its block and deleting the block closes the panel. A surface without the plugin has
 * no panel: its handle menu offers Edit only where the block has an editor of its own (a chart's
 * dialog, a picture's or reference's settings).
 */
import {
  Plugin,
  PluginKey,
  type EditorState,
  type Transaction,
} from "@milkdown/kit/prose/state";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { ReplaceStep } from "@milkdown/kit/prose/transform";
import type { EditorView } from "@milkdown/kit/prose/view";
import { directiveNameOf } from "./block-names";

export interface BlockHostState {
  /** The start of the block the Block panel edits; null while the panel is closed. */
  panel: number | null;
  /** Counts the panel's openings: a new one (another block's Edit) starts its form afresh. */
  opened: number;
}

export interface BlockHostOptions {
  /** Copies a link to the heading id `id` of this document. */
  copyAnchor?: (id: string) => void;
  /** Every new editor state (the page redraws its panel from it); null once the editor is gone. */
  onState?: (view: EditorView | null) => void;
}

type Meta = { panel: number | null };

export const blockHostKey = new PluginKey<BlockHostState>("atlas-block-host");

/** The blocks the Block panel edits: their attributes are the whole of their settings. */
const PANEL_BLOCKS = new Set([
  "band",
  "lead",
  "features",
  "feature",
  "callout",
  "quote",
  "steps",
  "cta",
  "aside",
  "hero",
  "datatable",
  "decoration",
]);

/** Whether the Block panel edits the block `name` (a directive's name). */
export function isPanelBlock(name: string): boolean {
  return PANEL_BLOCKS.has(name);
}

export function blockHostPlugin(options: BlockHostOptions = {}): Plugin {
  return new Plugin<BlockHostState>({
    key: blockHostKey,
    copyAnchor: options.copyAnchor,
    state: {
      init: () => ({ panel: null, opened: 0 }),
      apply: (tr, value) => {
        const meta = tr.getMeta(blockHostKey) as Meta | undefined;
        if (meta)
          return {
            panel: meta.panel,
            opened: meta.panel === null ? value.opened : value.opened + 1,
          };
        if (value.panel === null || !tr.docChanged) return value;
        const before = tr.before.nodeAt(value.panel);
        if (!before) return { ...value, panel: null };
        // A replaced document (the text a save gives back with its new heading ids, a Source
        // edit) maps every position as deleted: the block is found again by what changed.
        const across = replacesDocument(tr)
          ? acrossReplace(tr.before, tr.doc, value.panel)
          : null;
        // Otherwise the block's two ends, mapped: still one block between them, so it is the
        // same block. A hero's or data table's change replaces the whole (atom) node, which a
        // mapped start alone would count as deleted; a deleted block leaves its ends together.
        const start = across?.start ?? tr.mapping.map(value.panel, 1);
        const end =
          across?.end ?? tr.mapping.map(value.panel + before.nodeSize, -1);
        const node = tr.doc.nodeAt(start);
        const name = node ? directiveNameOf(node) : null;
        const kept =
          node !== null &&
          start + node.nodeSize === end &&
          name !== null &&
          name === directiveNameOf(before) &&
          isPanelBlock(name);
        return { ...value, panel: kept ? start : null };
      },
    },
    view: (view) => {
      options.onState?.(view);
      return {
        update: (next) => options.onState?.(next),
        destroy: () => options.onState?.(null),
      };
    },
  });
}

/** Whether `tr` is one replacement of the whole document (the engine's `replace`). */
function replacesDocument(tr: Transaction): boolean {
  const [step] = tr.steps;
  return (
    tr.steps.length === 1 &&
    step instanceof ReplaceStep &&
    step.from === 0 &&
    step.to === tr.before.content.size
  );
}

/**
 * Where the block at `pos` of `before` stands in `after`: the same place among the blocks of
 * its name and settings, in reading order, when the document holds as many of them as before.
 * Text changed inside or around it keeps it; its own settings changed, or one such block more
 * or fewer (which one went is unknown), close the panel. Positions are no guide here: the
 * parsed text also gives every heading its id afresh, so the documents differ from the start.
 */
function acrossReplace(
  before: ProseNode,
  after: ProseNode,
  pos: number,
): { start: number; end: number } | null {
  const node = before.nodeAt(pos);
  if (!node) return null;
  const like = (other: ProseNode) => other.sameMarkup(node);
  const was = blocksLike(before, like);
  const now = blocksLike(after, like);
  const index = was.indexOf(pos);
  const start = now[index];
  if (index < 0 || was.length !== now.length || start === undefined)
    return null;
  return { start, end: start + (after.nodeAt(start)?.nodeSize ?? 0) };
}

/** The starts of the directive blocks of `doc` that `like` accepts, in reading order. */
function blocksLike(
  doc: ProseNode,
  like: (node: ProseNode) => boolean,
): number[] {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (directiveNameOf(node) !== null && like(node)) found.push(pos);
    return true;
  });
  return found;
}

/** Whether the page gave the editor a Block panel. */
export function hasBlockPanel(state: EditorState): boolean {
  return blockHostKey.getState(state) !== undefined;
}

/** The block the panel edits, or null. */
export function panelBlockPos(state: EditorState): number | null {
  return blockHostKey.getState(state)?.panel ?? null;
}

/** How many times the panel was opened (a key for its form). */
export function panelOpened(state: EditorState): number {
  return blockHostKey.getState(state)?.opened ?? 0;
}

/** The transaction that opens the panel on the block at `pos` (null closes it). */
export function setPanelBlock(
  state: EditorState,
  pos: number | null,
): Transaction {
  return state.tr.setMeta(blockHostKey, { panel: pos } satisfies Meta);
}

/** The page's Copy anchor link, or null when it gave none. */
export function copyAnchorOf(
  state: EditorState,
): ((id: string) => void) | null {
  const plugin = blockHostKey.get(state);
  const copy = plugin?.spec.copyAnchor as ((id: string) => void) | undefined;
  return copy ?? null;
}
