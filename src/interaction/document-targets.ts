/**
 * DG-206 — what a right-click (or the Menu key) landed on in a document's visual editor: a text
 * selection, a block (named as DG-193's handle names it, linked by its `{#id}` heading), a part
 * of a chart (a bar's series and category) or an embedded figure (a diagram, story or element
 * directive). React-free; it reads the editor's view and the DOM under the pointer, so the page
 * wires it with a few lines and the tests run it on a real editor under jsdom.
 *
 * - A right-click names a chart (or one of its bars) or a figure wherever it lands, and a text
 *   selection where it lands inside one that was there before the press (`pressedSelection`,
 *   read before a browser selects the word under the pointer). Elsewhere on a word it names
 *   that word as a selection (DG-272, owner decision 2026-10-27: "when nothing is selected the
 *   word"); off the words (a line's end, between blocks) it names nothing and the browser's own
 *   menu stays. The Menu key and Shift+F10 reach the caret's block (`keyboardDocumentTarget`).
 * - Mark this section… selects `section`: the enclosing block, or for a heading its section
 *   (up to the next heading of the same or a higher level).
 * - Copy link to here is offered where the block has DG-193's anchor (`blockAnchorId`).
 */
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import {
  NodeSelection,
  TextSelection,
  type EditorState,
} from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { drawnChartParts, type ChartParts } from "../chart/chart-parts";
import { blockName, directiveNameOf } from "../document-editor/block-names";
import { copyAnchorOf } from "../document-editor/block-host";
import {
  blockAnchorId,
  blockAt,
  movableDepth,
  type BlockPlace,
} from "../document-editor/engine/block-moves";
import {
  brandBlockModel,
  isBrandBlockName,
  type ChartModel,
} from "../document-editor/blocks/brand-blocks";
import { BRAND_BLOCK } from "../document-editor/blocks/editor-node";
import type {
  ContextTarget,
  DocumentRange,
  DocumentSurface,
} from "./context-targets";

export const DOCUMENT_TARGET_LABELS = {
  selection: "Selection",
  chart: "Chart",
  /** Between the target's kind and its name, as the comments prototype's header shows it. */
  separator: " · ",
} as const;

const L = DOCUMENT_TARGET_LABELS;

/** The directives that embed a figure drawn from a diagram (owner decision 7, plan §11). */
export const FIGURE_DIRECTIVES: ReadonlySet<string> = new Set([
  "diagram",
  "story",
  "element",
]);

const EXCERPT_LENGTH = 40;

/** Text on one line, cut to `max` characters with an ellipsis (at a word's end where one is
 * in the second half). */
export function shortText(text: string, max = EXCERPT_LENGTH): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const space = line[max - 1] === " " ? cut.length : cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The header of a selection: `Selection · “its first words…”`. */
export function selectionLabel(text: string): string {
  const excerpt = shortText(text);
  return excerpt ? `${L.selection}${L.separator}“${excerpt}”` : L.selection;
}

/** A letter, a digit or `_` (any script). */
const WORD_CHAR = /[\p{L}\p{N}_]/u;
/** An apostrophe, part of a word between two of its letters (`don't`, `owner’s`). */
const APOSTROPHE = /['\u2019]/;

/**
 * The word in `text` at `offset` (the character there, or the one before it at a word's end):
 * letters, digits and inner apostrophes. Null off the words.
 */
export function wordAround(
  text: string,
  offset: number,
): { from: number; to: number } | null {
  const isWord = (at: number) => {
    const char = text[at];
    if (char === undefined) return false;
    if (WORD_CHAR.test(char)) return true;
    return (
      APOSTROPHE.test(char) &&
      WORD_CHAR.test(text[at - 1] ?? "") &&
      WORD_CHAR.test(text[at + 1] ?? "")
    );
  };
  const at = isWord(offset) ? offset : isWord(offset - 1) ? offset - 1 : -1;
  if (at < 0) return null;
  let from = at;
  let to = at + 1;
  while (isWord(from - 1)) from--;
  while (isWord(to)) to++;
  return { from, to };
}

/** The word at the document position `pos`, inside its text block; null off the words. */
function wordAt(doc: ProseNode, pos: number): DocumentRange | null {
  const $pos = doc.resolve(pos);
  const block = $pos.parent;
  if (!block.isTextblock) return null;
  // One character per inline leaf (a picture, a line break), so offsets are positions.
  const text = block.textBetween(0, block.content.size, undefined, "\ufffc");
  if (text.length !== block.content.size) return null;
  const word = wordAround(text, $pos.parentOffset);
  const start = $pos.start();
  return word ? { from: start + word.from, to: start + word.to } : null;
}

/** A node selection, by shape: the test runner may load two copies of prosemirror-state. */
function isNodeSelection(
  selection: EditorState["selection"],
): selection is NodeSelection {
  return "node" in selection && selection.node instanceof Object;
}

/** The editor's text selection as a range, or null when it is empty or a selected block. */
export function pressedSelection(state: EditorState): DocumentRange | null {
  const { selection } = state;
  return selection.empty || isNodeSelection(selection)
    ? null
    : { from: selection.from, to: selection.to };
}

/** The surface the actions use: the page's Copy anchor link and the editor's selection. */
/** Selects `range` in the editor (focused, so the page draws it), unless it is the selection. */
export function selectRange(view: EditorView, range: DocumentRange): void {
  view.focus();
  const { state } = view;
  if (state.selection.from !== range.from || state.selection.to !== range.to)
    view.dispatch(
      state.tr.setSelection(
        TextSelection.create(state.doc, range.from, range.to),
      ),
    );
}

export function documentSurface(view: EditorView): DocumentSurface {
  return {
    copyAnchor: copyAnchorOf(view.state),
    editable: view.editable,
    clip(kind, range) {
      selectRange(view, range);
      // The editor's own cut and copy (its clipboard serializer, one undo step for a cut).
      let done = false;
      try {
        done = document.execCommand(kind);
      } catch {
        done = false;
      }
      if (done) return;
      const text = view.state.doc.textBetween(range.from, range.to, "\n\n");
      void navigator.clipboard?.writeText(text).then(() => {
        if (kind === "cut" && view.editable)
          view.dispatch(view.state.tr.deleteRange(range.from, range.to));
      });
    },
    async paste(range) {
      let text: string;
      try {
        text = await navigator.clipboard.readText();
      } catch {
        return false;
      }
      const { state } = view;
      if (!view.editable || range.to > state.doc.content.size) return false;
      view.dispatch(
        state.tr.setSelection(
          TextSelection.create(state.doc, range.from, range.to),
        ),
      );
      view.focus();
      // The editor's own paste of plain text (its paste rules, one undo step).
      try {
        return view.pasteText(text);
      } catch {
        return false;
      }
    },
    select(range) {
      const { doc } = view.state;
      const node = doc.nodeAt(range.from);
      // A range that is one block without text (a chart, a figure) is that block, selected.
      const selection =
        node &&
        !node.isTextblock &&
        !node.isInline &&
        node.isAtom &&
        range.from + node.nodeSize === range.to
          ? NodeSelection.create(doc, range.from)
          : TextSelection.between(
              doc.resolve(range.from),
              doc.resolve(range.to),
            );
      view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
      view.focus();
    },
  };
}

/** The range of a heading's section: the heading and what follows it up to the next heading
 * of the same or a higher level in the same list of blocks. */
export function headingSection(
  doc: ProseNode,
  place: Pick<BlockPlace, "node" | "pos">,
): DocumentRange {
  const level = Number(place.node.attrs.level) || 1;
  const $pos = doc.resolve(place.pos);
  const parent = $pos.parent;
  const start = $pos.start();
  let to = place.pos + place.node.nodeSize;
  let reached = false;
  let stopped = false;
  parent.forEach((child, offset) => {
    if (stopped) return;
    const at = start + offset;
    if (at === place.pos) {
      reached = true;
      return;
    }
    if (!reached) return;
    if (
      child.type.name === "heading" &&
      (Number(child.attrs.level) || 1) <= level
    ) {
      stopped = true;
      return;
    }
    to = at + child.nodeSize;
  });
  return { from: place.pos, to };
}

/** What Mark this section… selects for a block: a heading's section, else the block. */
export function blockSection(
  doc: ProseNode,
  place: Pick<BlockPlace, "node" | "pos">,
): DocumentRange {
  return place.node.type.name === "heading"
    ? headingSection(doc, place)
    : { from: place.pos, to: place.pos + place.node.nodeSize };
}

/** The movable block at a position (its depth as the block handle counts it), or null. */
function blockAround(doc: ProseNode, pos: number): BlockPlace | null {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  const depth = movableDepth($pos);
  if ($pos.depth < depth) {
    const node = $pos.nodeAfter;
    return node && !node.isInline
      ? { node, pos: $pos.pos, parent: $pos.parent, index: $pos.index() }
      : null;
  }
  return {
    node: $pos.node(depth),
    pos: $pos.before(depth),
    parent: $pos.node(depth - 1),
    index: $pos.index(depth - 1),
  };
}

/** What Mark this section… selects for a selection: the blocks it touches, or the section of
 * the heading it sits in. */
export function selectionSection(
  doc: ProseNode,
  range: DocumentRange,
): DocumentRange | null {
  const first = blockAround(doc, range.from);
  const last = blockAround(doc, range.to);
  if (!first || !last) return null;
  if (first.pos === last.pos) return blockSection(doc, first);
  return {
    from: Math.min(first.pos, last.pos),
    to: Math.max(
      first.pos + first.node.nodeSize,
      last.pos + last.node.nodeSize,
    ),
  };
}

/** A block's header: DG-193's name, with a heading's text and a chart's title after it. */
export function blockLabel(node: ProseNode): string {
  const name = blockName(node) ?? node.type.name;
  if (node.type.name === "heading") {
    const text = shortText(node.textContent);
    return text ? `${name}${L.separator}${text}` : name;
  }
  return name;
}

function attributesOf(node: ProseNode): Record<string, string> {
  return (node.attrs.attributes ?? {}) as Record<string, string>;
}

/** The chart a brand block draws, or null for any other node. */
export function chartModelOf(node: ProseNode): ChartModel | null {
  if (node.type.name !== BRAND_BLOCK) return null;
  const name = String(node.attrs.name);
  if (!isBrandBlockName(name) || name !== "chart") return null;
  const model = brandBlockModel(
    name,
    attributesOf(node),
    String(node.attrs.body ?? ""),
  );
  return model.kind === "chart" ? model : null;
}

const BAR_GROUP = 'g[class*="bar-series-"]';
/** A chart's series groups in drawing order: brand-ui's bar series, or Atlas's own drawing. */
const SERIES_GROUP = `${BAR_GROUP}, g[data-series]`;
/** The marks a series group draws, one per value that has a number. */
const MARK = 'rect, circle, path[data-slot="bar-negative"]';

function seriesIndexOf(figure: Element, group: Element): number | null {
  const own = group.getAttribute("data-series");
  if (own !== null) {
    // Atlas's drawing numbers its series; brand-ui's labels carry a series key, not a number.
    const index = Number(own);
    return Number.isInteger(index) && own.trim() !== "" ? index : null;
  }
  const groups = Array.from(figure.querySelectorAll(BAR_GROUP));
  const index = groups.indexOf(group);
  return index >= 0 ? index : null;
}

/**
 * The series and category of the chart mark among `elements` (the element under the pointer,
 * or the stack of elements at the point, top first), or null when none is a chart mark. A
 * series draws one mark per value that has a number, in record order, so the mark's place in
 * its group is the record among those values.
 */
export function chartPartAt(
  figure: Element,
  elements: readonly Element[],
  model: ChartParts,
): { series: number; category: number | null } | null {
  for (const element of elements) {
    if (!figure.contains(element)) continue;
    const mark = element.closest(MARK);
    const group = mark?.closest(SERIES_GROUP);
    if (!mark || !group || !figure.contains(group)) continue;
    if (mark.closest("defs")) continue;
    const series = seriesIndexOf(figure, group);
    if (series === null || !model.series[series]) continue;
    const marks = Array.from(group.querySelectorAll(MARK)).filter(
      (each) => !each.closest("defs"),
    );
    const at = marks.indexOf(mark);
    const records = model.series[series]!.values.flatMap((value, i) =>
      value === null ? [] : [i],
    );
    const category =
      at >= 0 && marks.length === records.length ? records[at]! : null;
    return { series, category };
  }
  return null;
}

/**
 * DG-208: the drawn marks of a chart part, the reverse of `chartPartAt`: the marks of one
 * series (`series`), of one category across the series (`category`), or one value (both).
 */
export function chartPartMarks(
  figure: Element,
  model: ChartParts,
  part: { series?: number; category?: number },
): Element[] {
  const found: Element[] = [];
  for (const group of figure.querySelectorAll(SERIES_GROUP)) {
    if (group.closest("defs")) continue;
    const series = seriesIndexOf(figure, group);
    if (series === null || !model.series[series]) continue;
    if (part.series !== undefined && series !== part.series) continue;
    const marks = Array.from(group.querySelectorAll(MARK)).filter(
      (each) => !each.closest("defs"),
    );
    const records = model.series[series]!.values.flatMap((value, i) =>
      value === null ? [] : [i],
    );
    if (marks.length !== records.length) continue;
    marks.forEach((mark, at) => {
      if (part.category === undefined || records[at] === part.category)
        found.push(mark);
    });
  }
  return found;
}

/**
 * DG-208: a bar's value label, where its series shows labels. brand-ui draws a labelled bar as
 * its own group, the bar and then its label (`<g><rect/><text/></g>`); an unlabelled bar sits
 * straight in the series group. Null when the bar has no label.
 */
export function chartValueLabel(mark: Element): Element | null {
  const own = mark.parentElement;
  if (!own || own.matches(SERIES_GROUP)) return null;
  return (
    Array.from(own.children).find(
      (each) => each !== mark && each.tagName.toLowerCase() === "text",
    ) ?? null
  );
}

/** The header of a chart part: `Chart · <category>, <series>` (one series: its category). */
export function chartPartLabel(
  model: ChartParts,
  part: { series: number; category: number | null },
): { label: string; series: string; category?: string } {
  const series = model.series[part.series]?.name ?? "";
  const category =
    part.category === null ? undefined : model.categories[part.category];
  const names =
    category === undefined
      ? series
      : model.series.length > 1
        ? `${category}, ${series}`
        : category;
  return {
    label: `${L.chart}${L.separator}${shortText(names)}`,
    series,
    ...(category === undefined ? {} : { category }),
  };
}

/** DG-557: the directive that places a saved chart, a chart whose data is an asset of its own. */
export const PLACED_CHART = "chart-asset";

/** The bar drawings of a placed chart whose marks can be named: one mark group per series. */
const namedDrawings = (figure: Element) =>
  drawnChartParts(figure).filter(
    ({ drawing, parts }) =>
      drawing.querySelectorAll(BAR_GROUP).length === parts.series.length,
  );

/**
 * DG-557: the part of a placed chart among `elements`, as `chartPartLabel` names it; null for the
 * chart as a whole (no bar there, or one whose series shares its name with another).
 */
export function placedChartPartAt(
  figure: Element,
  elements: readonly Element[],
): ReturnType<typeof chartPartLabel> | null {
  const drawings = namedDrawings(figure);
  const names = drawings.flatMap(({ parts }) => parts.series);
  for (const { drawing, parts } of drawings) {
    const part = chartPartAt(drawing, elements, parts);
    if (!part) continue;
    const { name } = parts.series[part.series]!;
    return names.filter((series) => series.name === name).length === 1
      ? chartPartLabel(parts, part)
      : null;
  }
  return null;
}

/** DG-557: the drawn marks of a placed chart's part, by its names; none where it is not drawn. */
export function placedChartMarks(
  figure: Element,
  part: { series?: string; category?: string },
): Element[] {
  if (part.series === undefined && part.category === undefined) return [];
  return namedDrawings(figure).flatMap(({ drawing, parts }) => {
    const series = parts.series.findIndex(({ name }) => name === part.series);
    const category =
      part.category === undefined
        ? undefined
        : parts.categories.indexOf(part.category);
    if (category === -1 || (part.series !== undefined && series === -1))
      return [];
    return chartPartMarks(drawing, parts, {
      ...(part.series === undefined ? {} : { series }),
      ...(category === undefined ? {} : { category }),
    });
  });
}

/** Where an embed draws its title: the placement's own, a placed chart's headline, a caption. */
export const DRAWN_TITLE =
  'figcaption, [data-slot$="-title"], [data-part="chart-headline"]';

/** A figure's header: its kind and the title it is drawn with (or its written title). */
function figureLabel(node: ProseNode, element: Element | null): string {
  const name = blockName(node) ?? node.type.name;
  const attributes = attributesOf(node);
  const drawn = element?.querySelector(DRAWN_TITLE)?.textContent?.trim();
  const title = drawn || attributes.title || attributes.caption || "";
  return title ? `${name}${L.separator}${shortText(title)}` : name;
}

function anchorOf(node: ProseNode): { anchor?: string } {
  const anchor = blockAnchorId(node);
  return anchor === null ? {} : { anchor };
}

/** The target of one block: a chart, a figure or any other block. */
function blockTarget(
  doc: ProseNode,
  place: Pick<BlockPlace, "node" | "pos">,
  surface: DocumentSurface,
  element: Element | null,
  elements: readonly Element[],
): ContextTarget {
  const { node, pos } = place;
  const range = { from: pos, to: pos + node.nodeSize };
  const directive = directiveNameOf(node);
  if (directive !== null && FIGURE_DIRECTIVES.has(directive)) {
    const ref = attributesOf(node).ref;
    return {
      kind: "figure",
      label: figureLabel(node, element),
      range,
      section: range,
      ...(ref ? { ref } : {}),
      surface,
    };
  }
  if (directive === PLACED_CHART) {
    const part = element ? placedChartPartAt(element, elements) : null;
    const { label, ...names } = part ?? { label: figureLabel(node, element) };
    return {
      kind: part ? "chart-part" : "block",
      label,
      ...names,
      range,
      section: range,
      surface,
    };
  }
  const chart = chartModelOf(node);
  if (chart) {
    const figure = element?.closest('[data-slot="atlas-chart"]') ?? null;
    const part = figure ? chartPartAt(figure, elements, chart) : null;
    if (part) {
      const named = chartPartLabel(chart, part);
      return {
        kind: "chart-part",
        label: named.label,
        series: named.series,
        ...(named.category === undefined ? {} : { category: named.category }),
        range,
        section: range,
        surface,
      };
    }
    return {
      kind: "block",
      label: chart.title
        ? `${L.chart}${L.separator}${shortText(chart.title)}`
        : L.chart,
      range,
      section: range,
      surface,
    };
  }
  return {
    kind: "block",
    label: blockLabel(node),
    range,
    section: blockSection(doc, place),
    ...anchorOf(node),
    surface,
  };
}

function selectionTarget(
  state: EditorState,
  range: DocumentRange,
  surface: DocumentSurface,
): ContextTarget {
  const { doc } = state;
  const section = selectionSection(doc, range);
  const block = blockAround(doc, range.from);
  return {
    kind: "selection",
    label: selectionLabel(doc.textBetween(range.from, range.to, " ", " ")),
    range,
    ...(section ? { section } : {}),
    ...(block ? anchorOf(block.node) : {}),
    surface,
  };
}

/** The block without text whose own view draws `element` (a chart, a figure), or null. */
function atomOfDom(view: EditorView, element: HTMLElement): BlockPlace | null {
  let pos: number;
  try {
    pos = view.posAtDOM(element, 0);
  } catch {
    return null;
  }
  const { doc } = view.state;
  // Inside an atom's view, the position is the one before or after it.
  for (const at of [pos, pos - 1]) {
    if (at < 0 || at > doc.content.size) continue;
    const node = doc.nodeAt(at);
    const dom = view.nodeDOM(at);
    if (
      node?.isAtom &&
      !node.isInline &&
      dom instanceof Node &&
      dom.contains(element)
    ) {
      const $at = doc.resolve(at);
      return { node, pos: at, parent: $at.parent, index: $at.index() };
    }
  }
  return null;
}

export interface DocumentPointer {
  /** The element the right-click landed on. */
  element: Element | null;
  /** The elements at the point, top first (`document.elementsFromPoint`); default: `element`. */
  elements?: readonly Element[];
  /** The text position under the pointer (`view.posAtCoords`), or null outside the text. */
  pos: number | null;
  /** The text selection when the button went down (`pressedSelection`); absent: none. */
  selection?: DocumentRange | null;
  /** Whether the pointer is on the drawn letters of a word's range; absent: it is. */
  onWord?: (word: DocumentRange) => boolean;
}

/**
 * The target under a right-click in the editor `view`: a chart, a chart part or a figure, a text
 * selection the press was inside, or else the word under the pointer (as a selection); null
 * anywhere else (the page keeps the browser's own menu).
 */
export function resolveDocumentTarget(
  view: EditorView,
  pointer: DocumentPointer,
  surface: DocumentSurface = documentSurface(view),
): ContextTarget | null {
  const { element, pos } = pointer;
  const { state } = view;
  if (!element || !view.dom.contains(element)) return null;
  const elements = pointer.elements ?? [element];
  const selection = pointer.selection ?? null;
  // A block drawn by its own view (a chart, a figure) is that block, wherever in it.
  const own = element.closest(
    '[data-slot="atlas-chart"], [data-slot="atlas-directive-leaf"]',
  );
  const drawn =
    own instanceof HTMLElement && view.dom.contains(own)
      ? atomOfDom(view, own)
      : null;
  if (drawn) return blockTarget(state.doc, drawn, surface, element, elements);
  if (
    selection !== null &&
    selection.from !== selection.to &&
    pos !== null &&
    pos >= selection.from &&
    pos <= selection.to
  )
    return selectionTarget(state, selection, surface);
  const word = pos === null ? null : wordAt(state.doc, pos);
  if (word && (pointer.onWord?.(word) ?? true))
    return selectionTarget(state, word, surface);
  return null;
}

/**
 * The target of the Menu key or Shift+F10 in the editor: the selection, the selected block, or
 * the block the caret is in; with the position the menu opens at.
 */
export function keyboardDocumentTarget(
  view: EditorView,
  surface: DocumentSurface = documentSurface(view),
): { target: ContextTarget; at: number } | null {
  const { state } = view;
  const { selection } = state;
  if (!selection.empty && !isNodeSelection(selection))
    return {
      target: selectionTarget(
        state,
        { from: selection.from, to: selection.to },
        surface,
      ),
      at: selection.from,
    };
  const place = blockAt(state);
  if (!place) return null;
  const dom = view.nodeDOM(place.pos);
  const element = dom instanceof Element ? dom : null;
  return {
    target: blockTarget(state.doc, place, surface, element, []),
    at: isNodeSelection(selection) ? place.pos : selection.from,
  };
}
