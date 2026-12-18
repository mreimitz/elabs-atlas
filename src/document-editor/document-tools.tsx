/**
 * DG-158: the document editor's tools over the engine: what the toolbar shell shows for a
 * Markdown document in Visual mode. Each tool reads the ProseMirror state for its active and
 * enabled answers and runs a Milkdown command (or a small transaction of its own). Inserts
 * that need the page (a picture, a reference) call back into the context, which the page
 * fills in; everything else is the engine's.
 *
 * DG-194: where each group is drawn (`documentToolbarGroups`). With the top bar and the bubble,
 * the bar keeps the document-level groups and the bubble shows the text marks for a selection,
 * the selected block's tools (the node toolbar for a picture, figure or chart), Turn into, and a
 * column grid's or table's controls while the caret is in one. With the top bar only, the bar
 * keeps the marks too and draws the context groups in a slot at its end, after every other
 * group, so they never move the bar's buttons.
 */
import { redoCommand, undoCommand } from "@milkdown/kit/plugin/history";
import {
  blockquoteSchema,
  bulletListSchema,
  codeBlockSchema,
  createCodeBlockCommand,
  emphasisSchema,
  headingSchema,
  inlineCodeSchema,
  insertHrCommand,
  linkSchema,
  listItemSchema,
  orderedListSchema,
  strongSchema,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  turnIntoTextCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
  liftListItemCommand,
} from "@milkdown/kit/preset/commonmark";
import {
  insertTableCommand,
  strikethroughSchema,
  toggleStrikethroughCommand,
} from "@milkdown/kit/preset/gfm";
import {
  addColumnAfter,
  addRowAfter,
  deleteColumn,
  deleteRow,
  deleteTable,
} from "@milkdown/kit/prose/tables";
import { toggleMark } from "@milkdown/kit/prose/commands";
import { redoDepth, undoDepth } from "@milkdown/kit/prose/history";
import type { MarkType, NodeType } from "@milkdown/kit/prose/model";
import {
  NodeSelection,
  type EditorState,
  type Transaction,
} from "@milkdown/kit/prose/state";
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Highlighter,
  Image,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  Redo2,
  Search,
  SquareCode,
  SquarePlus,
  Strikethrough,
  Table,
  Undo2,
  Blocks,
  Link as Reference,
  MessageSquarePlus,
  Calculator,
  Hash,
} from "lucide-react";
import type { Ctx } from "@milkdown/kit/ctx";
import {
  ArrowDown,
  ArrowUp,
  Columns2,
  Columns3,
  Columns4,
  LayoutPanelLeft,
  Scissors,
  Trash2,
  CopyPlus,
  Ungroup,
  PanelLeftClose,
  PanelRightOpen,
  SeparatorVertical,
} from "lucide-react";
import {
  blockAt,
  canMoveBlock,
  duplicateBlock,
  moveBlock,
} from "./engine/block-moves";
import { turnInto, turnIntoChoices, turnIntoFamily } from "./engine/turn-into";
import {
  alignNode,
  canAlign,
  nodeAlignOf,
  nodeOpenHref,
  nodeIsPicture,
  nodeReplaceKind,
  nodeAlignedFraming,
  nodeTakesSize,
  nodeTargetAt,
  nodeWidthOf,
  widthNode,
  cardNode,
  nodeCardOf,
  nodeTakesCard,
  captionOffNode,
  nodeCaptionOf,
  nodeTakesCaption,
  type NodeAlign,
  type NodeTarget,
  type NodeWidth,
} from "./node-tools";
import { ownWidthAt, textWidthAt } from "./node-sizes";
import { alignmentShows } from "../managed/figures/framing";
import { requestBlockEdit } from "./block-edit";
import { atlasHighlightSchema, CONTAINER } from "./engine/schema";
import type { AtlasEditorHandle } from "./engine/create-editor";
import {
  addColumn,
  gridAt,
  gridDivider,
  gridRatio,
  insertColumns,
  insertDecoration,
  insertPageBreak,
  removeColumn,
  setGridDivider,
  setGridRatio,
  unwrapGrid,
} from "./engine/structure";
import type { ToolGroup } from "./toolbar/tools";
import {
  GalleryVertical,
  LayoutGrid,
  Lightbulb,
  ListOrdered as StepsIcon,
  MousePointerClick,
  PanelRight,
  RectangleHorizontal,
  Square,
  Rows3,
  TextQuote,
  Type,
} from "lucide-react";
import {
  WHITEPAPER_INSERTS,
  insertWhitepaperBlock,
  type WhitepaperInsertId,
} from "./engine/whitepaper";
import {
  BRAND_BLOCK_INSERTS,
  insertBrandBlock,
} from "./blocks/brand-block-insert";
import {
  contentDesignPieces,
  type ContentArtwork,
} from "../catalog/design-overrides";
import { DesignPieceIcon } from "./toolbar/design-piece-icon";
import {
  bandPreview,
  designPiecePreview,
  type BandPreviewKind,
} from "./toolbar/insert-previews";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  BetweenHorizontalEnd,
  Captions,
  BetweenVerticalEnd,
  ExternalLink,
  Grid2x2X,
  Replace,
  Settings2,
  Shapes,
  StretchHorizontal,
  TableColumnsSplit,
  TableRowsSplit,
} from "lucide-react";

/** DG-167: the icon of each whitepaper block in both toolbars' Insert menus. */
export const WHITEPAPER_INSERT_ICONS: Record<WhitepaperInsertId, typeof Type> =
  {
    lead: Type,
    callout: Lightbulb,
    quote: TextQuote,
    "quote-dark": TextQuote,
    features: LayoutGrid,
    "features-list": Rows3,
    steps: StepsIcon,
    band: RectangleHorizontal,
    "band-teal": RectangleHorizontal,
    "band-light": GalleryVertical,
    cta: MousePointerClick,
    aside: PanelRight,
  };

/** DG-285: the whitepaper blocks the Insert gallery draws as layout tiles, with their preview. */
const LAYOUT_PREVIEWS: Partial<Record<WhitepaperInsertId, BandPreviewKind>> = {
  band: "dark",
  "band-teal": "teal",
  "band-light": "light",
  cta: "cta",
};

/** What the document tools act on. */
export interface DocumentToolContext {
  handle: AtlasEditorHandle;
  state: EditorState;
  readOnly: boolean;
  /** Opens the link form for the selection (the page draws it). */
  openLink(): void;
  /** Starts a picture insert (the page's upload path). */
  insertPicture(): void;
  /** Starts a reference insert (the page's picker). */
  insertReference(): void;
  /** DG-165: starts a block insert (the page's Blocks); absent: no Block… choice. */
  insertBlock?(): void;
  /**
   * DG-555: Insert › Chart makes a new saved chart and places it (`::chart-asset`). Absent: the
   * chart block with its starter content, as before (a page that saves no charts).
   */
  insertChart?(): void;
  /**
   * DG-596 (M5): Insert › Calculation and Value: puts a starter directive at the caret and opens
   * its card. Absent: the page has no card (a story slide's text), and neither choice is shown.
   */
  insertFormula?(kind: "calc" | "value"): void;
  /** DG-161: opens the media editor for the selected picture or figure (DG-177: any reference). */
  openMedia(): void;
  /**
   * DG-194: the node toolbar's Replace on a reference: opens the settings window (DG-195's
   * block editor shell) on its Replace step, the same list and the same "same kind only" rule.
   * Absent: the page has no reference list, and Replace is not shown on a reference.
   */
  replaceReference?(): void;
  /**
   * DG-194: the node toolbar's Replace on a picture: the page's upload path for a new file; the
   * picture keeps its other attributes. Absent: Replace is not shown on a picture.
   */
  replacePicture?(): void;
  /**
   * DG-194: opens the visual editor's Search and replace panel. Absent: the page has no such
   * panel, and Search is not shown.
   */
  openSearch?(): void;
  /**
   * DG-194 (owner decision 2026-10-27): the node toolbar's Caption on: opens the settings window
   * with its Footer ticked, empty and focused; nothing is written until the person types and
   * applies. Absent: Caption is not shown.
   */
  openCaption?(): void;
  /**
   * DG-208: opens the comment composer on the selected text (the document's comments). Absent:
   * the page takes no comments here, and Add comment is not shown.
   */
  addComment?(): void;
}

export const DOCUMENT_TOOL_LABELS = {
  toolbar: "Document formatting",
  history: "History",
  undo: "Undo",
  redo: "Redo",
  find: "Search",
  search: "Search and replace",
  blocks: "Paragraph style",
  style: "Style",
  paragraph: "Paragraph",
  heading1: "Heading 1",
  heading2: "Heading 2",
  heading3: "Heading 3",
  heading4: "Heading 4",
  marks: "Text",
  bold: "Bold",
  italic: "Italic",
  strikethrough: "Strikethrough",
  code: "Inline code",
  highlight: "Highlight",
  link: "Link",
  comment: "Add comment",
  lists: "Lists",
  bulletList: "Bullet list",
  orderedList: "Numbered list",
  taskList: "Task list",
  structure: "Blocks",
  quote: "Quote",
  codeBlock: "Code block",
  rule: "Horizontal rule",
  table: "Table",
  insert: "Insert",
  picture: "Picture…",
  reference: "Diagram or reference…",
  /** DG-165: one of the document's blocks (a chart, a table, a pricing table…). */
  documentBlock: "Block…",
  calculation: "Calculation",
  calculationSubtext:
    "A result worked out from values, such as a total with VAT.",
  formulaValue: "Value",
  formulaValueSubtext:
    "A named number, date or text other calculations can use.",
  insertMedia: "Media",
  insertText: "Text blocks",
  insertLayout: "Bands and layout",
  insertDesign: "Document artwork",
  insertData: "Data",
  insertSearch: "Find a block to insert",
  insertEmpty: "Nothing matches.",
  // DG-285: the Insert gallery: its filters, its words and the bands' plain-language uses.
  insertAll: "All",
  insertCategories: "Show",
  insertCategoryText: "Text",
  insertCategoryLayout: "Layout",
  insertCategoryMedia: "Media",
  insertCategoryData: "Data",
  insertCategoryArtwork: "Artwork",
  insertBlock: "Insert block",
  insertCancel: "Cancel",
  insertSelected: "Selected block",
  insertUses: {
    band: "Sets a section apart on a full-width navy band.",
    "band-teal": "A full-width teal section for a figure or a statement.",
    "band-light": "A quiet tinted section for a summary or a key point.",
    cta: "A closing band with a heading, a line of text and one button.",
  } as Partial<Record<string, string>>,
  pageBreak: "Page break",
  columns: "Columns",
  columnsEqual: (n: number) => `${n} equal columns`,
  columnsRatio: (ratio: string) => `Columns ${ratio.replace(/:/g, " : ")}`,
  grid: "Column grid",
  gridRatio: "Column widths",
  gridEqual: "Equal",
  gridDivider: "Lines between columns",
  gridAddColumn: "Add a column",
  gridRemoveColumn: "Remove this column",
  gridUnwrap: "Remove the grid, keep the text",
  media: "Reference",
  editMedia: "Edit settings…",
  node: "Picture or figure",
  align: "Align",
  alignLeft: "Left",
  alignCenter: "Centre",
  alignRight: "Right",
  alignNote:
    "Left, centre and right show once it is narrower than the text: lower its width.",
  width: "Width",
  widthFull: "Full",
  widthHalf: "Half",
  widthCard: "Card",
  caption: "Caption",
  replace: "Replace…",
  openDiagram: "Open diagram",
  turnInto: "Turn into",
  tableGroup: "Table",
  tableAddRow: "Add a row below",
  tableAddColumn: "Add a column to the right",
  tableDeleteRow: "Delete this row",
  tableDeleteColumn: "Delete this column",
  tableDelete: "Delete the table",
  block: "Block",
  moveUp: "Move up",
  moveDown: "Move down",
  duplicateBlock: "Duplicate",
  deleteBlock: "Delete block",
} as const;

function markActive(state: EditorState, type: MarkType): boolean {
  const { from, $from, to, empty } = state.selection;
  if (empty) return Boolean(type.isInSet(state.storedMarks ?? $from.marks()));
  return state.doc.rangeHasMark(from, to, type);
}

/** The nearest ancestor of the selection start of `type`, from the inside out. */
function ancestor(state: EditorState, type: NodeType): number | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth >= 0; depth--)
    if ($from.node(depth).type === type) return depth;
  return null;
}

function blockOf(state: EditorState) {
  const { $from } = state.selection;
  return $from.depth > 0 ? $from.parent : null;
}

function inTextBlock(state: EditorState): boolean {
  return blockOf(state)?.isTextblock ?? false;
}

/** Turns the list items in the selection into task items (`checked` set) or back. */
function setTaskItems(context: DocumentToolContext, task: boolean): void {
  const { handle } = context;
  handle.action((ctx: Ctx) => {
    const view = handle.view();
    const state = view.state;
    const itemType = listItemSchema.type(ctx);
    const { from, to } = state.selection;
    let tr = state.tr;
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type === itemType)
        tr = tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          checked: task ? (node.attrs.checked ?? false) : null,
        });
      return true;
    });
    if (tr.docChanged) view.dispatch(tr);
  });
}

function taskListActive(context: DocumentToolContext): boolean {
  const { state, handle } = context;
  return handle.action((ctx) => {
    const depth = ancestor(state, listItemSchema.type(ctx));
    if (depth === null) return false;
    const checked = state.selection.$from.node(depth).attrs.checked;
    return checked === true || checked === false;
  });
}

/** Dispatches a transaction (none: nothing happens) and keeps the focus in the editor. */
function dispatch(context: DocumentToolContext, tr: Transaction | null): void {
  if (!tr) return;
  const view = context.handle.view();
  view.dispatch(tr);
  view.focus();
}

const inGrid = (c: DocumentToolContext) => gridAt(c.state) !== null;

/**
 * DG-194: the block Turn into acts on: a selected whitepaper block, else the nearest one around
 * the selection whose family has other variants (DG-193's choices, `engine/turn-into.ts`).
 */
export function turnIntoTarget(state: EditorState): {
  pos: number;
  node: import("@milkdown/kit/prose/model").Node;
  depth: number;
} | null {
  const { selection } = state;
  if (selection instanceof NodeSelection || "node" in selection) {
    const node = (selection as NodeSelection).node;
    if (node?.type.name === CONTAINER) {
      const depth = selection.$from.depth + 1;
      return turnIntoChoices(node, depth).length > 0
        ? { pos: selection.from, node, depth }
        : null;
    }
  }
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name !== CONTAINER) continue;
    if (turnIntoChoices(node, depth).length > 0)
      return { pos: $from.before(depth), node, depth };
  }
  return null;
}

/** DG-194: the table around the selection: its position and node, or null. */
export function tableAt(
  state: EditorState,
): { pos: number; node: import("@milkdown/kit/prose/model").Node } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.spec.tableRole === "table")
      return { pos: $from.before(depth), node };
  }
  return null;
}

const inTable = (c: DocumentToolContext) => tableAt(c.state) !== null;

/** Runs a prosemirror-tables command on the editor and keeps the focus there. */
function tableCommand(
  c: DocumentToolContext,
  command: (
    state: EditorState,
    dispatch?: (tr: Transaction) => void,
  ) => boolean,
): void {
  const view = c.handle.view();
  command(view.state, view.dispatch);
  view.focus();
}

/** Whether a prosemirror-tables command applies to the context's state. */
const tableCan = (
  c: DocumentToolContext,
  command: (state: EditorState) => boolean,
) => !c.readOnly && inTable(c) && command(c.state);

const node = (c: DocumentToolContext) => nodeTargetAt(c.state);

/**
 * GitHub #20: whether Align's left, centre and right show on the target: it aligns at all
 * (`canAlign`) and is drawn narrower than the text (`alignmentShows`, the settings window's
 * same test, with the sizes the page draws).
 */
function alignShows(c: DocumentToolContext, target: NodeTarget): boolean {
  if (!canAlign(target)) return false;
  const { framing, pos } = nodeAlignedFraming(target);
  return alignmentShows(framing, {
    own: ownWidthAt(c.handle, pos),
    text: textWidthAt(c.handle, pos),
  });
}

function alignChoice(align: NodeAlign, label: string, icon: typeof AlignLeft) {
  return {
    id: `align-${align}`,
    label,
    icon,
    isActive: (c: DocumentToolContext) => {
      const target = node(c);
      return target !== null && nodeAlignOf(target) === align;
    },
    isEnabled: (c: DocumentToolContext) => {
      const target = node(c);
      return !c.readOnly && target !== null && alignShows(c, target);
    },
    run: (c: DocumentToolContext) => dispatch(c, alignNode(c.state, align)),
  };
}

function widthChoice(width: NodeWidth, label: string, icon: typeof AlignLeft) {
  return {
    id: `width-${width}`,
    label,
    icon,
    isActive: (c: DocumentToolContext) => {
      const target = node(c);
      return target !== null && nodeWidthOf(target) === width;
    },
    isEnabled: (c: DocumentToolContext) => {
      const target = node(c);
      return !c.readOnly && target !== null && nodeTakesSize(target);
    },
    run: (c: DocumentToolContext) => dispatch(c, widthNode(c.state, width)),
  };
}

/** Turn into's choices: every whitepaper variant that has siblings, shown for its own block. */
const TURN_INTO_CHOICES = WHITEPAPER_INSERTS.filter(
  (insert) => turnIntoFamily(insert.name).length > 0,
).map((insert) => ({
  id: `turn-into-${insert.id}`,
  label: insert.label,
  icon: WHITEPAPER_INSERT_ICONS[insert.id],
  isShown: (c: DocumentToolContext) => {
    const target = turnIntoTarget(c.state);
    return (
      target !== null &&
      turnIntoChoices(target.node, target.depth).some(
        (choice) => choice.id === insert.id,
      )
    );
  },
  isActive: (c: DocumentToolContext) => {
    const target = turnIntoTarget(c.state);
    return (
      target !== null &&
      turnIntoChoices(target.node, target.depth).some(
        (choice) => choice.id === insert.id && choice.current,
      )
    );
  },
  isEnabled: (c: DocumentToolContext) => !c.readOnly,
  run: (c: DocumentToolContext) => {
    const target = turnIntoTarget(c.state);
    if (target) dispatch(c, turnInto(c.state, target.pos, insert.id));
  },
}));

function columnsChoice(
  count: 2 | 3 | 4,
  ratio: string | undefined,
  icon: typeof Columns2,
) {
  const t = DOCUMENT_TOOL_LABELS;
  return {
    id: `columns-${ratio ?? count}`,
    label: ratio ? t.columnsRatio(ratio) : t.columnsEqual(count),
    icon,
    run: (c: DocumentToolContext) =>
      dispatch(c, insertColumns(c.state, count, ratio)),
  };
}

function ratioChoice(ratio: string | null, label: string) {
  return {
    id: `ratio-${ratio ?? "equal"}`,
    label,
    isActive: (c: DocumentToolContext) => {
      const grid = gridAt(c.state);
      if (!grid) return false;
      const written = (grid.node.attrs.attributes as Record<string, string>)
        .ratio;
      return ratio === null
        ? !written
        : gridRatio(grid.node) === ratio && Boolean(written);
    },
    isEnabled: (c: DocumentToolContext) => {
      const grid = gridAt(c.state);
      return (
        !c.readOnly &&
        grid !== null &&
        (ratio === null || ratio.split(":").length === grid.node.childCount)
      );
    },
    run: (c: DocumentToolContext) => dispatch(c, setGridRatio(c.state, ratio)),
  };
}

/**
 * The document's tool groups; `groups.flatMap(g => g.tools)` lists every tool once. DG-569: `own`
 * is the document's own design artwork (`ContentArtworkContext`): the Insert menu lists that
 * design's pieces (its theme's added ones in, its retired ones out) before the tenant default
 * theme's.
 */
export function documentToolGroups(
  own?: ContentArtwork,
): ToolGroup<DocumentToolContext>[] {
  const t = DOCUMENT_TOOL_LABELS;
  const writable = (c: DocumentToolContext) => !c.readOnly;
  const inText = (c: DocumentToolContext) =>
    !c.readOnly && inTextBlock(c.state);
  const headingChoice = (
    level: 1 | 2 | 3 | 4,
    label: string,
    icon: typeof Heading1,
  ) => ({
    id: `heading-${level}`,
    label,
    icon,
    detail: `${"#".repeat(level)} `,
    isActive: (c: DocumentToolContext) =>
      c.handle.action((ctx) => {
        const block = blockOf(c.state);
        return (
          block?.type === headingSchema.type(ctx) && block.attrs.level === level
        );
      }),
    isEnabled: inText,
    run: (c: DocumentToolContext) => {
      c.handle.call(wrapInHeadingCommand.key, level);
      c.handle.view().focus();
    },
  });
  return [
    {
      id: "history",
      label: t.history,
      tools: [
        {
          id: "undo",
          label: t.undo,
          icon: Undo2,
          kind: "button",
          shortcut: "Mod-Z",
          isEnabled: (c) => writable(c) && undoDepth(c.state) > 0,
          run: (c) => c.handle.call(undoCommand.key),
        },
        {
          id: "redo",
          label: t.redo,
          icon: Redo2,
          kind: "button",
          shortcut: "Mod-Shift-Z",
          isEnabled: (c) => writable(c) && redoDepth(c.state) > 0,
          run: (c) => c.handle.call(redoCommand.key),
        },
      ],
    },
    {
      id: "blocks",
      label: t.blocks,
      floating: true,
      tools: [
        {
          id: "block-style",
          label: t.style,
          icon: Pilcrow,
          kind: "select",
          isEnabled: inText,
          choices: [
            {
              id: "paragraph",
              label: t.paragraph,
              icon: Pilcrow,
              isActive: (c) =>
                c.handle.action((ctx) => {
                  const block = blockOf(c.state);
                  return (
                    block !== null && block.type !== headingSchema.type(ctx)
                  );
                }),
              isEnabled: inText,
              run: (c) => {
                c.handle.call(turnIntoTextCommand.key);
                c.handle.view().focus();
              },
            },
            headingChoice(1, t.heading1, Heading1),
            headingChoice(2, t.heading2, Heading2),
            headingChoice(3, t.heading3, Heading3),
            headingChoice(4, t.heading4, Heading4),
          ],
        },
      ],
    },
    {
      id: "marks",
      label: t.marks,
      floating: true,
      tools: [
        {
          id: "bold",
          label: t.bold,
          icon: Bold,
          kind: "toggle",
          shortcut: "Mod-B",
          isActive: (c) =>
            c.handle.action((ctx) =>
              markActive(c.state, strongSchema.type(ctx)),
            ),
          isEnabled: inText,
          run: (c) => c.handle.call(toggleStrongCommand.key),
        },
        {
          id: "italic",
          label: t.italic,
          icon: Italic,
          kind: "toggle",
          shortcut: "Mod-I",
          isActive: (c) =>
            c.handle.action((ctx) =>
              markActive(c.state, emphasisSchema.type(ctx)),
            ),
          isEnabled: inText,
          run: (c) => c.handle.call(toggleEmphasisCommand.key),
        },
        {
          id: "strikethrough",
          label: t.strikethrough,
          icon: Strikethrough,
          kind: "toggle",
          shortcut: "Mod-Alt-X",
          isActive: (c) =>
            c.handle.action((ctx) =>
              markActive(c.state, strikethroughSchema.type(ctx)),
            ),
          isEnabled: inText,
          run: (c) => c.handle.call(toggleStrikethroughCommand.key),
        },
        {
          id: "code",
          label: t.code,
          icon: Code,
          kind: "toggle",
          shortcut: "Mod-E",
          isActive: (c) =>
            c.handle.action((ctx) =>
              markActive(c.state, inlineCodeSchema.type(ctx)),
            ),
          isEnabled: inText,
          run: (c) => c.handle.call(toggleInlineCodeCommand.key),
        },
        {
          // DG-194 (owner decision 2026-10-26): stored as `:mark[text]`, one brand colour.
          id: "highlight",
          label: t.highlight,
          icon: Highlighter,
          kind: "toggle",
          isActive: (c) =>
            c.handle.action((ctx) =>
              markActive(c.state, atlasHighlightSchema.type(ctx)),
            ),
          isEnabled: inText,
          // `toggleMark` on the view (one transaction, one undo step), as the other marks do
          // through their commands.
          run: (c) =>
            c.handle.action((ctx) => {
              const view = c.handle.view();
              toggleMark(atlasHighlightSchema.type(ctx))(
                view.state,
                view.dispatch,
              );
            }),
        },
        {
          id: "link",
          label: t.link,
          icon: Link2,
          kind: "toggle",
          shortcut: "Mod-K",
          isActive: (c) =>
            c.handle.action((ctx) => markActive(c.state, linkSchema.type(ctx))),
          isEnabled: inText,
          // DG-194: the link popover sets, opens, copies and removes a link.
          run: (c) => c.openLink(),
        },
        {
          // DG-208: a comment on the selected passage (the same composer as every other way in).
          id: "comment",
          label: t.comment,
          icon: MessageSquarePlus,
          kind: "button",
          isShown: (c) => c.addComment !== undefined,
          // A read-only surface has no toolbar to press (its bar is disabled throughout).
          isEnabled: (c) => !c.readOnly && !c.state.selection.empty,
          run: (c) => c.addComment?.(),
        },
      ],
    },
    {
      id: "lists",
      label: t.lists,
      tools: [
        {
          id: "bullet-list",
          label: t.bulletList,
          icon: List,
          kind: "toggle",
          isActive: (c) =>
            c.handle.action(
              (ctx) =>
                ancestor(c.state, bulletListSchema.type(ctx)) !== null &&
                !taskListActive(c),
            ),
          isEnabled: inText,
          run: (c) => {
            if (
              c.handle.action(
                (ctx) => ancestor(c.state, bulletListSchema.type(ctx)) !== null,
              )
            )
              c.handle.call(liftListItemCommand.key);
            else c.handle.call(wrapInBulletListCommand.key);
          },
        },
        {
          id: "ordered-list",
          label: t.orderedList,
          icon: ListOrdered,
          kind: "toggle",
          isActive: (c) =>
            c.handle.action(
              (ctx) => ancestor(c.state, orderedListSchema.type(ctx)) !== null,
            ),
          isEnabled: inText,
          run: (c) => {
            if (
              c.handle.action(
                (ctx) =>
                  ancestor(c.state, orderedListSchema.type(ctx)) !== null,
              )
            )
              c.handle.call(liftListItemCommand.key);
            else c.handle.call(wrapInOrderedListCommand.key);
          },
        },
        {
          id: "task-list",
          label: t.taskList,
          icon: ListChecks,
          kind: "toggle",
          isActive: taskListActive,
          isEnabled: inText,
          run: (c) => {
            if (taskListActive(c)) setTaskItems(c, false);
            else {
              if (
                c.handle.action(
                  (ctx) => ancestor(c.state, listItemSchema.type(ctx)) === null,
                )
              )
                c.handle.call(wrapInBulletListCommand.key);
              setTaskItems(c, true);
            }
          },
        },
      ],
    },
    {
      id: "structure",
      label: t.structure,
      tools: [
        {
          id: "quote",
          label: t.quote,
          icon: Quote,
          kind: "toggle",
          isActive: (c) =>
            c.handle.action(
              (ctx) => ancestor(c.state, blockquoteSchema.type(ctx)) !== null,
            ),
          isEnabled: inText,
          run: (c) => c.handle.call(wrapInBlockquoteCommand.key),
        },
        {
          id: "code-block",
          label: t.codeBlock,
          icon: SquareCode,
          kind: "toggle",
          isActive: (c) =>
            c.handle.action(
              (ctx) => blockOf(c.state)?.type === codeBlockSchema.type(ctx),
            ),
          isEnabled: inText,
          run: (c) => c.handle.call(createCodeBlockCommand.key),
        },
        {
          id: "rule",
          label: t.rule,
          icon: Minus,
          kind: "button",
          isEnabled: writable,
          run: (c) => c.handle.call(insertHrCommand.key),
        },
        {
          id: "table",
          label: t.table,
          icon: Table,
          kind: "button",
          isEnabled: inText,
          run: (c) => c.handle.call(insertTableCommand.key, { row: 3, col: 3 }),
        },
        {
          id: "page-break",
          label: t.pageBreak,
          icon: Scissors,
          kind: "button",
          isEnabled: writable,
          run: (c) => dispatch(c, insertPageBreak(c.state)),
        },
        {
          id: "columns",
          label: t.columns,
          icon: LayoutPanelLeft,
          kind: "menu",
          isEnabled: (c) => writable(c) && gridAt(c.state) === null,
          choices: [
            columnsChoice(2, undefined, Columns2),
            columnsChoice(3, undefined, Columns3),
            columnsChoice(4, undefined, Columns4),
            columnsChoice(2, "1:2", Columns2),
            columnsChoice(2, "2:1", Columns2),
            columnsChoice(3, "1:2:1", Columns3),
          ],
        },
      ],
    },
    {
      id: "grid",
      label: t.grid,
      floating: true,
      tools: [
        {
          id: "grid-ratio",
          label: t.gridRatio,
          icon: LayoutPanelLeft,
          kind: "select",
          isShown: inGrid,
          isEnabled: (c) => writable(c) && inGrid(c),
          choices: [
            ratioChoice(null, t.gridEqual),
            ...[
              "1:2",
              "2:1",
              "1:3",
              "3:1",
              "1:2:1",
              "2:1:1",
              "1:1:2",
              "1:1:1:1",
            ].map((ratio) => ratioChoice(ratio, ratio.replace(/:/g, " : "))),
          ],
        },
        {
          // Owner request 2026-10-19: a line between the columns (`divider="true"`).
          id: "grid-divider",
          label: t.gridDivider,
          icon: SeparatorVertical,
          kind: "toggle",
          isShown: inGrid,
          isActive: (c) => {
            const grid = gridAt(c.state);
            return grid !== null && gridDivider(grid.node);
          },
          isEnabled: (c) => writable(c) && inGrid(c),
          run: (c) => {
            const grid = gridAt(c.state);
            if (grid)
              dispatch(c, setGridDivider(c.state, !gridDivider(grid.node)));
          },
        },
        {
          id: "grid-add-column",
          label: t.gridAddColumn,
          icon: PanelRightOpen,
          kind: "button",
          isShown: inGrid,
          isEnabled: (c) =>
            writable(c) && (gridAt(c.state)?.node.childCount ?? 4) < 4,
          run: (c) => dispatch(c, addColumn(c.state)),
        },
        {
          id: "grid-remove-column",
          label: t.gridRemoveColumn,
          icon: PanelLeftClose,
          kind: "button",
          isShown: inGrid,
          isEnabled: (c) => {
            const grid = gridAt(c.state);
            return (
              writable(c) &&
              grid !== null &&
              grid.column !== null &&
              grid.node.childCount > 2
            );
          },
          run: (c) => dispatch(c, removeColumn(c.state)),
        },
        {
          id: "grid-unwrap",
          label: t.gridUnwrap,
          icon: Ungroup,
          kind: "button",
          isShown: inGrid,
          isEnabled: (c) => writable(c) && inGrid(c),
          run: (c) => dispatch(c, unwrapGrid(c.state)),
        },
      ],
    },
    {
      // DG-194: a whitepaper block's other variants (DG-193's list, as in the block menu).
      id: "turn-into",
      label: t.turnInto,
      floating: true,
      tools: [
        {
          id: "turn-into",
          label: t.turnInto,
          icon: Shapes,
          kind: "select",
          isShown: (c) => turnIntoTarget(c.state) !== null,
          isEnabled: writable,
          choices: TURN_INTO_CHOICES,
        },
      ],
    },
    {
      // DG-194: the table's controls while the caret is in one.
      id: "table",
      label: t.tableGroup,
      floating: true,
      tools: [
        {
          id: "table-add-row",
          label: t.tableAddRow,
          icon: BetweenHorizontalEnd,
          kind: "button",
          isShown: inTable,
          isEnabled: (c) => tableCan(c, addRowAfter),
          run: (c) => tableCommand(c, addRowAfter),
        },
        {
          id: "table-add-column",
          label: t.tableAddColumn,
          icon: BetweenVerticalEnd,
          kind: "button",
          isShown: inTable,
          isEnabled: (c) => tableCan(c, addColumnAfter),
          run: (c) => tableCommand(c, addColumnAfter),
        },
        {
          id: "table-delete-row",
          label: t.tableDeleteRow,
          icon: TableRowsSplit,
          kind: "button",
          isShown: inTable,
          isEnabled: (c) => tableCan(c, deleteRow),
          run: (c) => tableCommand(c, deleteRow),
        },
        {
          id: "table-delete-column",
          label: t.tableDeleteColumn,
          icon: TableColumnsSplit,
          kind: "button",
          isShown: inTable,
          isEnabled: (c) => tableCan(c, deleteColumn),
          run: (c) => tableCommand(c, deleteColumn),
        },
        {
          id: "table-delete",
          label: t.tableDelete,
          icon: Grid2x2X,
          kind: "button",
          isShown: inTable,
          isEnabled: (c) => tableCan(c, deleteTable),
          run: (c) => tableCommand(c, deleteTable),
        },
      ],
    },
    {
      // DG-194: the node toolbar of a selected picture, figure or chart; DG-161's settings
      // window stays one click away (Edit…).
      id: "node",
      label: t.node,
      floating: true,
      tools: [
        {
          id: "node-align",
          label: t.align,
          icon: AlignLeft,
          kind: "select",
          isShown: (c) => {
            const target = node(c);
            return target !== null && nodeTakesSize(target);
          },
          // GitHub #20: the menu opens whenever the target takes a size; where its left, centre
          // and right cannot show they are off and its note says why.
          isEnabled: (c) => {
            const target = node(c);
            return writable(c) && target !== null && nodeTakesSize(target);
          },
          note: (c) => {
            const target = node(c);
            return target !== null && !alignShows(c, target)
              ? t.alignNote
              : null;
          },
          choices: [
            alignChoice("left", t.alignLeft, AlignLeft),
            alignChoice("center", t.alignCenter, AlignCenter),
            alignChoice("right", t.alignRight, AlignRight),
          ],
        },
        {
          id: "node-width",
          label: t.width,
          icon: StretchHorizontal,
          kind: "select",
          isShown: (c) => {
            const target = node(c);
            return target !== null && nodeTakesSize(target);
          },
          isEnabled: (c) => writable(c) && node(c) !== null,
          choices: [
            widthChoice("full", t.widthFull, StretchHorizontal),
            widthChoice("half", t.widthHalf, RectangleHorizontal),
            {
              // The settings window's "On a card" (`frame="card"`); it keeps the width.
              id: "width-card",
              label: t.widthCard,
              icon: Square,
              check: true,
              isShown: (c: DocumentToolContext) => {
                const target = node(c);
                return target !== null && nodeTakesCard(target);
              },
              isActive: (c: DocumentToolContext) => {
                const target = node(c);
                return target !== null && nodeCardOf(target);
              },
              isEnabled: writable,
              run: (c: DocumentToolContext) => {
                const target = node(c);
                if (target) dispatch(c, cardNode(c.state, !nodeCardOf(target)));
              },
            },
          ],
        },
        {
          // Owner decision 2026-10-27: on opens the settings window on the empty caption
          // field (no placeholder is ever written); off removes the caption attribute.
          id: "node-caption",
          label: t.caption,
          icon: Captions,
          kind: "toggle",
          isShown: (c) => {
            const target = node(c);
            if (target === null || !nodeTakesCaption(target)) return false;
            // A chart's caption is its own editor's (DG-176); a picture's the settings window's.
            return target.kind === "chart" || c.openCaption !== undefined;
          },
          isActive: (c) => {
            const target = node(c);
            return target !== null && nodeCaptionOf(target);
          },
          isEnabled: writable,
          run: (c) => {
            const target = node(c);
            if (!target) return;
            if (nodeCaptionOf(target)) dispatch(c, captionOffNode(c.state));
            else if (target.kind === "chart")
              requestBlockEdit(c.handle.view(), target.pos, "caption");
            else c.openCaption?.();
          },
        },
        {
          id: "node-replace",
          label: t.replace,
          icon: Replace,
          kind: "button",
          isShown: (c) => {
            const target = node(c);
            if (target === null) return false;
            return nodeIsPicture(target)
              ? c.replacePicture !== undefined
              : c.replaceReference !== undefined &&
                  nodeReplaceKind(target) !== null;
          },
          isEnabled: writable,
          run: (c) => {
            const target = node(c);
            if (!target) return;
            if (nodeIsPicture(target)) c.replacePicture?.();
            else if (nodeReplaceKind(target)) c.replaceReference?.();
          },
        },
        {
          id: "node-open",
          label: t.openDiagram,
          icon: ExternalLink,
          kind: "button",
          isShown: (c) => {
            const target = node(c);
            return target !== null && nodeOpenHref(target) !== null;
          },
          isEnabled: writable,
          run: (c) => {
            const target = node(c);
            const href = target ? nodeOpenHref(target) : null;
            if (href) window.location.hash = href.slice(1);
          },
        },
        {
          // The settings window (DG-161, DG-177); for a chart its own editor (DG-176).
          id: "edit-media",
          label: t.editMedia,
          icon: Settings2,
          kind: "button",
          isShown: (c) => node(c) !== null,
          isEnabled: (c) => writable(c) && node(c) !== null,
          run: (c) => {
            const target = node(c);
            if (target?.kind === "chart")
              requestBlockEdit(c.handle.view(), target.pos);
            else c.openMedia();
          },
        },
      ],
    },
    {
      id: "block",
      label: t.block,
      floating: true,
      tools: [
        {
          id: "move-up",
          label: t.moveUp,
          icon: ArrowUp,
          kind: "button",
          shortcut: "Alt-ArrowUp",
          isShown: (c) => blockAt(c.state) !== null,
          isEnabled: (c) => writable(c) && canMoveBlock(c.state, -1),
          run: (c) => dispatch(c, moveBlock(c.state, -1)),
        },
        {
          id: "move-down",
          label: t.moveDown,
          icon: ArrowDown,
          kind: "button",
          shortcut: "Alt-ArrowDown",
          isShown: (c) => blockAt(c.state) !== null,
          isEnabled: (c) => writable(c) && canMoveBlock(c.state, 1),
          run: (c) => dispatch(c, moveBlock(c.state, 1)),
        },
        // DG-193: the selected block's copy lands right after it (Cmd+D).
        {
          id: "duplicate-block",
          label: t.duplicateBlock,
          icon: CopyPlus,
          kind: "button",
          shortcut: "Mod-d",
          isShown: (c) => c.state.selection instanceof NodeSelection,
          isEnabled: (c) =>
            writable(c) && c.state.selection instanceof NodeSelection,
          run: (c) => dispatch(c, duplicateBlock(c.state)),
        },
        {
          id: "delete-block",
          label: t.deleteBlock,
          icon: Trash2,
          kind: "button",
          shortcut: "Mod-Backspace",
          isShown: (c) => c.state.selection instanceof NodeSelection,
          isEnabled: (c) =>
            writable(c) && c.state.selection instanceof NodeSelection,
          run: (c) => {
            const view = c.handle.view();
            view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
            view.focus();
          },
        },
      ],
    },
    {
      id: "insert",
      label: t.insert,
      tools: [
        {
          id: "insert",
          label: t.insert,
          icon: SquarePlus,
          kind: "menu",
          isEnabled: writable,
          // DG-191: a search box over the choices; the slash menu lists the same choices.
          search: {
            placeholder: t.insertSearch,
            empty: t.insertEmpty,
            // DG-285: the gallery's filters, one per group.
            categories: [
              {
                id: "text",
                label: t.insertCategoryText,
                groups: [t.insertText],
              },
              {
                id: "layout",
                label: t.insertCategoryLayout,
                groups: [t.insertLayout],
              },
              {
                id: "media",
                label: t.insertCategoryMedia,
                groups: [t.insertMedia],
              },
              {
                id: "data",
                label: t.insertCategoryData,
                groups: [t.insertData],
              },
              {
                id: "artwork",
                label: t.insertCategoryArtwork,
                groups: [t.insertDesign],
              },
            ],
            gallery: {
              all: t.insertAll,
              categories: t.insertCategories,
              insert: t.insertBlock,
              cancel: t.insertCancel,
              selected: t.insertSelected,
            },
          },
          // Owner report 2026-10-19: one grouped menu (media, text, bands and layout, design
          // pictures, data) instead of a flat list; the design pieces are inserted from here.
          choices: [
            {
              id: "picture",
              label: t.picture,
              icon: Image,
              group: t.insertMedia,
              aliases: ["img", "image", "pic", "photo", "figure", "upload"],
              run: (c) => c.insertPicture(),
            },
            {
              id: "reference",
              label: t.reference,
              icon: Reference,
              group: t.insertMedia,
              aliases: ["diagram", "story", "element", "catalog", "embed"],
              run: (c) => c.insertReference(),
            },
            {
              id: "document-block",
              label: t.documentBlock,
              icon: Blocks,
              group: t.insertMedia,
              aliases: ["chart", "table", "comparison", "pricing", "hero"],
              isShown: (c) => c.insertBlock !== undefined,
              run: (c) => c.insertBlock?.(),
            },
            // DG-167: the whitepaper blocks.
            ...WHITEPAPER_INSERTS.map((insert) => ({
              id: `whitepaper-${insert.id}`,
              label: insert.label,
              icon: WHITEPAPER_INSERT_ICONS[insert.id],
              aliases: [insert.name],
              group:
                insert.name === "band" || insert.name === "cta"
                  ? t.insertLayout
                  : t.insertText,
              // DG-285: a band and a call to action are the gallery's layout tiles.
              ...(insert.id in LAYOUT_PREVIEWS
                ? {
                    preview: bandPreview(LAYOUT_PREVIEWS[insert.id]!),
                    subtext: t.insertUses[insert.id],
                  }
                : {}),
              run: (c: DocumentToolContext) =>
                dispatch(c, insertWhitepaperBlock(c.state, insert.id)),
            })),
            // DG-178: the tenant's current design pieces (added ones in, retired ones out), each
            // with its picture. DG-569: the document's own design's pieces first.
            ...contentDesignPieces(own).map((piece) => ({
              id: `design-${piece.slug}`,
              label: piece.label,
              icon: DesignPieceIcon(piece.slug, piece.tone),
              // DG-285: an artwork tile with the piece's picture and what it is for.
              preview: designPiecePreview(piece.slug, piece.tone),
              subtext: piece.description,
              group: t.insertDesign,
              aliases: [piece.family, ...piece.tags, ...piece.aliases],
              run: (c: DocumentToolContext) =>
                dispatch(c, insertDecoration(c.state, piece.slug)),
            })),
            // DG-162: a hero, a chart, a data table with starter content.
            ...BRAND_BLOCK_INSERTS.map(({ id, label, icon, name }) => ({
              id,
              label,
              icon,
              group: t.insertData,
              aliases: [name],
              run: (c: DocumentToolContext) =>
                name === "chart" && c.insertChart
                  ? c.insertChart()
                  : dispatch(c, insertBrandBlock(c.state, name)),
            })),
            // DG-596 (M5): after the other Data choices, a calculation and a value in running text, each with its card.
            {
              id: "formula-calc",
              label: t.calculation,
              icon: Calculator,
              group: t.insertData,
              aliases: ["calc", "formula", "sum", "total", "result"],
              subtext: t.calculationSubtext,
              isShown: (c) => c.insertFormula !== undefined,
              isEnabled: (c) =>
                !c.readOnly && c.state.selection.$from.parent.inlineContent,
              run: (c) => c.insertFormula?.("calc"),
            },
            {
              id: "formula-value",
              label: t.formulaValue,
              icon: Hash,
              group: t.insertData,
              aliases: ["number", "variable", "constant", "name"],
              subtext: t.formulaValueSubtext,
              isShown: (c) => c.insertFormula !== undefined,
              isEnabled: (c) =>
                !c.readOnly && c.state.selection.$from.parent.inlineContent,
              run: (c) => c.insertFormula?.("value"),
            },
          ],
        },
      ],
    },
    {
      // DG-194: the top bar's Search and replace (the visual editor's panel; Source keeps
      // Monaco's find). Finding works in a read-only document too; replacing does not.
      id: "find",
      label: t.find,
      tools: [
        {
          id: "search",
          label: t.search,
          icon: Search,
          kind: "button",
          isShown: (c) => c.openSearch !== undefined,
          run: (c) => c.openSearch?.(),
        },
      ],
    },
  ];
}

/** DG-194: the groups that come and go with the selection (the bubble's, or the bar's slot). */
const CONTEXT_GROUPS: ReadonlySet<string> = new Set([
  "turn-into",
  "grid",
  "table",
  "node",
  "block",
]);
/** The text marks and the link: the bubble's with the bubble, else the bar's. */
const TEXT_GROUPS: ReadonlySet<string> = new Set(["marks"]);

/** What a selection the bubble floats by is: a run of text, a selected block, a bare caret. */
export type BubbleKind = "text" | "block" | "caret";

/** The groups the bubble shows for each kind of selection, in the tool list's order. */
const BUBBLE_GROUPS: Record<BubbleKind, ReadonlySet<string>> = {
  text: new Set(["marks", "turn-into", "grid", "table"]),
  block: new Set(["turn-into", "grid", "node", "block"]),
  // The caret in a column grid or a table: that block's controls (DG-194).
  caret: new Set(["grid", "table"]),
};

export interface DocumentToolbarGroups<C> {
  /** The top bar's groups, left to right. */
  bar: ToolGroup<C>[];
  /** The top bar's context slot at its end (the top bar only). */
  slot: ToolGroup<C>[];
  /** The bubble's groups (the top bar plus the bubble). */
  bubble: ToolGroup<C>[];
}

/**
 * DG-194 (owner decision 2026-10-24): where each document group is drawn. The top bar plus the
 * bubble: the bar keeps the document-level groups and the bubble the marks and every context
 * group. The top bar only: the bar keeps the marks too, the context groups in its end slot.
 */
export function documentToolbarGroups<C>(
  groups: ToolGroup<C>[],
  presentation: "fixed" | "both",
): DocumentToolbarGroups<C> {
  const fixed = presentation === "fixed";
  return {
    bar: groups.filter(
      (group) =>
        !CONTEXT_GROUPS.has(group.id) && (fixed || !TEXT_GROUPS.has(group.id)),
    ),
    slot: fixed ? groups.filter((group) => CONTEXT_GROUPS.has(group.id)) : [],
    bubble: fixed
      ? []
      : groups.filter(
          (group) => CONTEXT_GROUPS.has(group.id) || TEXT_GROUPS.has(group.id),
        ),
  };
}

/** The bubble's groups for a kind of selection. */
export function bubbleGroups<C>(
  groups: ToolGroup<C>[],
  kind: BubbleKind,
): ToolGroup<C>[] {
  return groups.filter((group) => BUBBLE_GROUPS[kind].has(group.id));
}
