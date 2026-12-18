/**
 * DG-208 (owner decision 2026-10-27, 1) — a document's comments in its read view (View mode,
 * and a reader's only view), the same as in the visual editor (`document-comments.tsx`): each
 * thread's mark over the rendered text, the chips in the right margin (never over the text),
 * the "+" beside the hovered block, and Cmd/Ctrl+Alt+M on a selected passage. The Comments
 * toggle and the panel are the page's comments host's (`DiagramComments`), in both modes.
 *
 * The anchors are found in the rendered text (`preview-anchors.ts`). A chart part is found by
 * the chart's model, read from the text (`brandBlocksOf`), the n-th chart of the text being the
 * n-th drawn chart; DG-268: among its section's charts only, by the anchor's chart id or place. An embedded figure's placement, and a passage no longer in its section, mark
 * their section. Nothing here writes to the document.
 *
 * Owner decision 2026-10-27, 12: the right-click menu offers the visual editor's comment entries
 * (the same registry, labels and targets: a selection, a chart or one of its parts, an embedded
 * figure and its placement, any other embed or picture), and each embedded figure's own threads
 * are drawn beside it, read-only, as the visual editor draws them. An embed's drawn group names
 * its directive (`embedDataProps`), which finds it in the text. DG-272 (owner decision
 * 2026-10-27): outside a selection, a right-click on a word names that word, selected as the
 * menu opens. Owner report 2026-10-27: a selected passage shows the visual editor's floating
 * toolbar with its Add comment, as the editor's selection does.
 */
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  IconButton,
} from "@elabs-ai/components-ui";
import type { VirtualElement } from "@floating-ui/react-dom";
import { MessageSquarePlus, Plus } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  decodeDirectiveValue,
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import {
  BLOCK_NAME_LABELS,
  directiveName,
} from "../document-editor/block-names";
import { brandBlocksOf } from "../document-editor/blocks/brand-blocks";
import type { ChartModel } from "../document-editor/blocks/brand-blocks";
import { isCommentKey } from "../document-editor/engine/comment-marks";
import {
  FloatingToolbar,
  type FloatingAnchorKind,
} from "../document-editor/toolbar/floating-toolbar";
import type { ToolGroup } from "../document-editor/toolbar/tools";
import {
  contextActionsFor,
  type ContextActionGroup,
} from "../interaction/context-actions";
import { ContextMenuEntries } from "../interaction/context-menu-entries";
import type { ContextTarget } from "../interaction/context-targets";
import {
  chartPartAt,
  chartPartLabel,
  chartPartMarks,
  DOCUMENT_TARGET_LABELS,
  DRAWN_TITLE,
  FIGURE_DIRECTIVES,
  PLACED_CHART,
  placedChartPartAt,
  selectionLabel,
  shortText,
  wordAround,
} from "../interaction/document-targets";
import {
  canComment,
  chartPartTarget,
  DOCUMENT_COMMENT_LABELS,
  elementBox,
  figureMarkThreads,
  lineBoxes,
  localBox,
  marksWithFigures,
  placedChartTarget,
  placeInReadView,
  rangeTextRects,
  registerDocumentCommentActions,
  textMarkKind,
  union,
  useFigureThreads,
  type DocumentPlace,
} from "./document-comments";
import { layoutMarginChips, marginColumn } from "./marks/chip-layout";
import { MarkOverlay } from "./marks/mark-layer";
import type {
  Box,
  CommentMarksValue,
  MarkTarget,
  MarkThread,
} from "./marks/types";
import {
  anchoredChart,
  chartNaming,
  isDocumentAnchor,
  type DocumentAnchor,
} from "./model";
import {
  locatePreviewQuote,
  previewAnchorOfSelection,
  previewSectionAt,
  previewSectionLabel,
  previewSections,
  proseParts,
  readRange,
  sectionRange,
  type PreviewSection,
} from "./preview-anchors";
import { composeBeside, elementRect, rangeRect } from "./floating-composer";
import { withSectionIds, writeSectionIds } from "./section-ids";
import { drawnThreads } from "./store";
import { useComments } from "./use-comments";

const PROSE = '[data-slot="documentation-prose"]';
const CHART = '[data-slot="atlas-chart"]';
const EMBED = '[data-slot="document-embed"]';
const PICTURE = '[data-slot="framed-picture"]';
/**
 * DG-374: the Web layout's lane group and its stack wrap blocks without being one: a comment
 * addresses the blocks inside them.
 */
const LANE_WRAPPER = "[data-web-lane-group], [data-web-lane-stack]";

/** The rendered text inside the read view's scroller; the paged view's sheets, its pages. */
const proseOf = (scroller: HTMLElement) =>
  scroller.querySelector('[data-slot="paged-view-sheets"]') ??
  scroller.querySelector(PROSE);

/**
 * The body's right edge, where a mark's leader starts. A masthead title can be narrower to
 * leave room for its section link; it must not pull comment chips over the body text.
 */
function proseEdge(prose: Element, scroller: HTMLElement): number {
  const [first = prose] = proseParts(prose);
  const line = Array.from(first.querySelectorAll("p, h1, h2, h3, h4, h5, h6"))
    .filter((each) => !each.closest('[data-slot="atlas-web-hero"]'))
    .map((each) => elementBox(each, scroller))
    .find((box) => box !== null);
  const box = line ?? elementBox(first, scroller);
  return box ? box.x + box.width : 0;
}

/** The blocks a range holds at the text's top level, drawn together (a wrapper by its blocks). */
function blocksBox(
  prose: Element,
  range: Range,
  scroller: HTMLElement,
): Box | null {
  const boxes: Box[] = [];
  const visit = (element: Element) => {
    if (!range.intersectsNode(element)) return;
    const box = element.matches(LANE_WRAPPER)
      ? null
      : elementBox(element, scroller);
    if (box) boxes.push(box);
    else Array.from(element.children).forEach(visit);
  };
  for (const part of proseParts(prose))
    Array.from(part.children).forEach(visit);
  return union(boxes);
}

/** The drawn charts of the text, each with its model (in reading order; a chart in a problem none). */
function drawnCharts(
  prose: Element,
  text: string,
): { figure: Element; model: ChartModel }[] {
  let models: ChartModel[];
  try {
    models = [...brandBlocksOf(text).entries()]
      .sort(([a], [b]) => a - b)
      .map(([, model]) => model)
      .filter((model): model is ChartModel => model.kind === "chart");
  } catch {
    return [];
  }
  const figures = Array.from(prose.querySelectorAll(CHART));
  if (figures.length !== models.length) return [];
  return figures.map((figure, i) => ({ figure, model: models[i]! }));
}

/** An embed directive of the text: its name, its decoded `ref`, and the document a `ws/` one draws. */
interface TextEmbed {
  name: string;
  ref: string | null;
  documentId: string | null;
  title: string;
}

/** The text's embed directives by offset (an included text's own directives are not in it). */
function textEmbeds(text: string): Map<number, TextEmbed> {
  const found = new Map<number, TextEmbed>();
  let parsed: ReturnType<typeof parseDocumentBody>;
  try {
    parsed = parseDocumentBody(text, documentBodyStart(text));
  } catch {
    return found;
  }
  for (const directive of parsed.directives) {
    const { ref, title, caption } = directive.attributes;
    found.set(directive.range[0], {
      name: directive.name,
      ref: ref === undefined ? null : decodeDirectiveValue(ref),
      documentId:
        directive.ref?.form === "ws" ? directive.ref.documentId : null,
      title: decodeDirectiveValue(title || caption || ""),
    });
  }
  return found;
}

/** The directive of the text an embed's drawn group draws, or null (one of an included text). */
function directiveOfGroup(
  group: Element,
  embeds: ReadonlyMap<number, TextEmbed>,
): TextEmbed | null {
  const offset = group.getAttribute("data-embed-offset");
  if (offset === null) return null;
  const directive = embeds.get(Number(offset));
  const drawn = group.getAttribute("data-embed-document");
  return directive &&
    directive.name === group.getAttribute("data-embed-directive") &&
    (drawn === null || drawn === directive.documentId)
    ? directive
    : null;
}

/** The innermost embed group around `element` that draws a directive of this text. */
function embedOf(
  element: Element,
  prose: Element,
  embeds: ReadonlyMap<number, TextEmbed>,
): { group: Element; directive: TextEmbed } | null {
  for (
    let group = element.closest(EMBED);
    group && prose.contains(group);
    group = group.parentElement?.closest(EMBED) ?? null
  ) {
    const directive = directiveOfGroup(group, embeds);
    if (directive) return { group, directive };
  }
  return null;
}

/** Each embedded `ws/` figure's first drawn group, by the figure's document. */
function drawnFigures(prose: Element, text: string): Map<string, Element> {
  const embeds = textEmbeds(text);
  const found = new Map<string, Element>();
  for (const group of prose.querySelectorAll(EMBED)) {
    const directive = directiveOfGroup(group, embeds);
    if (
      directive?.documentId &&
      FIGURE_DIRECTIVES.has(directive.name) &&
      !found.has(directive.documentId)
    )
      found.set(directive.documentId, group);
  }
  return found;
}

/** DG-557: the drawn groups of the text's placed charts, in reading order. */
function placedCharts(
  prose: Element,
  text: string,
): { group: Element; directive: TextEmbed }[] {
  const embeds = textEmbeds(text);
  return Array.from(
    prose.querySelectorAll(`${EMBED}[data-embed-directive="${PLACED_CHART}"]`),
  ).flatMap((group) => {
    const directive = directiveOfGroup(group, embeds);
    return directive ? [{ group, directive }] : [];
  });
}

/** The documents the text's embedded `ws/` figures draw. */
export function previewFigureIds(text: string): string[] {
  return [...textEmbeds(text).values()].flatMap((embed) =>
    embed.documentId !== null && FIGURE_DIRECTIVES.has(embed.name)
      ? [embed.documentId]
      : [],
  );
}

interface PreviewMeasured {
  targets: MarkTarget[];
  edge: number;
  width: number;
  height: number;
}

/** Where each thread's mark is drawn over the rendered text, in the scroller's coordinates. */
export function measurePreview(
  prose: Element,
  text: string,
  scroller: HTMLElement,
  threads: readonly MarkThread[],
  figureThreads: readonly { thread: MarkThread; documentId: string }[] = [],
): PreviewMeasured {
  const edge = proseEdge(prose, scroller);
  const sections = new Map(
    previewSections(prose, text).map((s) => [s.id, s] as const),
  );
  const charts = drawnCharts(prose, text);
  let placedGroups: ReturnType<typeof placedCharts> | undefined;
  const placed = () => (placedGroups ??= placedCharts(prose, text));
  const targets: MarkTarget[] = [];
  for (const thread of threads) {
    if (!isDocumentAnchor(thread.anchor)) continue;
    const anchor: DocumentAnchor = thread.anchor;
    const section = sections.get(anchor.blockId);
    if (!section) continue;
    const range = sectionRange(prose, section);
    const sectionMark = () => {
      const box = blocksBox(prose, range, scroller);
      if (box) targets.push({ thread, kind: "bracket", box, edge });
    };
    if (anchor.kind === "text") {
      const found = locatePreviewQuote(prose, section, anchor);
      const lines = found
        ? lineBoxes(rangeTextRects(found).map((r) => localBox(r, scroller)))
        : [];
      const box = union(lines);
      if (!found || !box) {
        sectionMark();
        continue;
      }
      const kind = textMarkKind(
        readRange(prose, found),
        lines,
        thread.replacement !== undefined,
      );
      targets.push({ thread, kind, box, lines, edge });
      continue;
    }
    if (anchor.kind === "chart") {
      // DG-268: only the section's own charts, by the anchor's chart id or place.
      const chart = anchoredChart(
        charts.filter(({ figure }) => range.intersectsNode(figure)),
        anchor,
        ({ model }) => model,
      );
      if (!chart) continue;
      const block = elementBox(chart.figure, scroller);
      if (!block) continue;
      if (anchor.series !== undefined || anchor.category !== undefined) {
        const series =
          anchor.series === undefined
            ? undefined
            : chart.model.series.findIndex((s) => s.name === anchor.series);
        const category =
          anchor.category === undefined
            ? undefined
            : chart.model.categories.indexOf(anchor.category);
        const marks = chartPartMarks(chart.figure, chart.model, {
          ...(series !== undefined ? { series } : {}),
          ...(category !== undefined ? { category } : {}),
        });
        const part = chartPartTarget(marks, anchor, scroller);
        if (part) {
          targets.push({ thread, ...part, edge });
          continue;
        }
      }
      targets.push({ thread, kind: "bracket", box: block, edge });
      continue;
    }
    if (anchor.kind === "embed") {
      // DG-557: a placed chart is a chart: its own mark, on the part the thread names.
      const group = placed().find(
        ({ directive, group }) =>
          directive.ref === anchor.ref && range.intersectsNode(group),
      )?.group;
      const box = group ? elementBox(group, scroller) : null;
      if (group && box) {
        const part = placedChartTarget(group, anchor, scroller);
        targets.push({ thread, ...(part ?? { kind: "bracket", box }), edge });
        continue;
      }
    }
    sectionMark();
  }
  // The figures' own threads, beside the figure's first placement (as in the visual editor).
  if (figureThreads.length > 0) {
    const figures = drawnFigures(prose, text);
    for (const { thread, documentId } of figureThreads) {
      const group = figures.get(documentId);
      const box = group ? elementBox(group, scroller) : null;
      if (box) targets.push({ thread, kind: "bracket", box, edge });
    }
  }
  return {
    targets,
    edge,
    width: scroller.clientWidth,
    height: scroller.scrollHeight,
  };
}

const sameMeasure = (a: PreviewMeasured | null, b: PreviewMeasured) =>
  a !== null &&
  a.edge === b.edge &&
  a.width === b.width &&
  a.height === b.height &&
  JSON.stringify(
    a.targets.map((t) => [t.thread, t.kind, t.box, t.lines, t.axis]),
  ) ===
    JSON.stringify(
      b.targets.map((t) => [t.thread, t.kind, t.box, t.lines, t.axis]),
    );

/**
 * Cmd/Ctrl+Alt+M with a passage of the rendered text selected: the composer on that passage.
 * False (nothing done) for any other key, no selection in this text, or no comments host.
 */
export function commentOnPreviewSelection(
  event: KeyboardEvent,
  prose: Element,
  text: string,
): boolean {
  if (!isCommentKey(event) || !canComment()) return false;
  const selection = prose.ownerDocument.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed)
    return false;
  const range = selection.getRangeAt(0);
  if (!prose.contains(range.commonAncestorContainer)) return false;
  const found = previewAnchorOfSelection(prose, withSectionIds(text), range);
  if (!found) return false;
  event.preventDefault();
  if (writeSectionIds(text, found.anchor.blockId))
    composeBeside(rangeRect(range), found.anchor, found.label);
  return true;
}

// ── The right-click menu ───────────────────────────────────────────────────────────────

export interface PreviewPointer {
  /** The element the right-click landed on. */
  element: Element;
  /** The elements at the point, top first; a chart part is found among them. */
  elements: readonly Element[];
  /** The point, in client coordinates. */
  x: number;
  y: number;
  /** The text selection when the button went down; null: none. */
  selection: Range | null;
  /** The word under the point (`wordAtPoint`); null or absent: none. */
  word?: Range | null;
}

const L = DOCUMENT_TARGET_LABELS;

/** Whether a client point is on one of a range's drawn lines. */
function onRange(range: Range, x: number, y: number): boolean {
  return Array.from(range.getClientRects()).some(
    (rect) =>
      x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom,
  );
}

/** Whether the point is inside a drawn, non-empty text range in `prose`. */
function pointIn(
  prose: Element,
  range: Range | null | undefined,
  x: number,
  y: number,
): range is Range {
  return (
    !!range &&
    !range.collapsed &&
    prose.contains(range.commonAncestorContainer) &&
    onRange(range, x, y)
  );
}

/** The word under a client point (the browser's caret there), or null off the words. */
export function wordAtPoint(doc: Document, x: number, y: number): Range | null {
  let node: Node | null = null;
  let offset = 0;
  if (typeof doc.caretRangeFromPoint === "function") {
    const caret = doc.caretRangeFromPoint(x, y);
    if (caret) [node, offset] = [caret.startContainer, caret.startOffset];
  } else if (typeof doc.caretPositionFromPoint === "function") {
    const caret = doc.caretPositionFromPoint(x, y);
    if (caret) [node, offset] = [caret.offsetNode, caret.offset];
  }
  // A text node (3), by type: the page's own `Text` may be another realm's.
  if (node?.nodeType !== 3) return null;
  const word = wordAround((node as Text).data, offset);
  if (!word) return null;
  const range = doc.createRange();
  range.setStart(node, word.from);
  range.setEnd(node, word.to);
  return range;
}

/**
 * The target of a right-click in the read view, the visual editor's (`resolveDocumentTarget`):
 * a chart or one of its parts, an embedded figure, any other embed or a picture (a block), the
 * text selection the press was inside, or else the word under the pointer (as a selection);
 * null where the browser's own menu stays. Where its thread goes is recorded for the menu's
 * comment actions (`placeInReadView`).
 */
export function resolvePreviewTarget(
  prose: Element,
  text: string,
  pointer: PreviewPointer,
): ContextTarget | null {
  const { element } = pointer;
  if (!prose.contains(element)) return null;
  // Sections as the next save names them: a heading written without its id has one there.
  const named = withSectionIds(text);
  const sections = previewSections(prose, named);
  const sectionOf = (node: Element) =>
    previewSectionAt(prose, sections, node, 0);
  const placed = (target: ContextTarget, place: DocumentPlace | null) => {
    placeInReadView(
      target,
      place && {
        ...place,
        prepare: () => writeSectionIds(text, place.anchor.blockId),
      },
    );
    return target;
  };
  /** A block's thread goes on its section, as in the visual editor. */
  const block = (label: string, drawn: Element) => {
    const section = sectionOf(drawn);
    return placed(
      { kind: "block", label },
      section
        ? {
            anchor: { kind: "block", blockId: section.id },
            label: previewSectionLabel(section),
          }
        : null,
    );
  };

  const chart = element.closest(CHART);
  if (chart && prose.contains(chart)) {
    const drawn = drawnCharts(prose, text).find((c) => c.figure === chart);
    const section = sectionOf(chart);
    if (!drawn) return block(L.chart, chart);
    // DG-268: the chart by its hidden name, else by its place among the section's charts.
    const naming = section
      ? chartNaming(
          drawn.model.id,
          drawnCharts(prose, text)
            .filter(({ figure }) =>
              sectionRange(prose, section).intersectsNode(figure),
            )
            .findIndex((c) => c.figure === chart) + 1,
        )
      : {};
    const part = chartPartAt(chart, pointer.elements, drawn.model);
    if (part) {
      const named = chartPartLabel(drawn.model, part);
      return placed(
        {
          kind: "chart-part",
          label: named.label,
          series: named.series,
          ...(named.category === undefined ? {} : { category: named.category }),
        },
        section
          ? {
              anchor: {
                kind: "chart",
                blockId: section.id,
                ...naming,
                ...(named.series ? { series: named.series } : {}),
                ...(named.category !== undefined
                  ? { category: named.category }
                  : {}),
              },
              label: named.label,
            }
          : null,
      );
    }
    const label = drawn.model.title
      ? `${L.chart}${L.separator}${shortText(drawn.model.title)}`
      : L.chart;
    return placed(
      { kind: "block", label },
      section
        ? { anchor: { kind: "chart", blockId: section.id, ...naming }, label }
        : null,
    );
  }

  const group = element.closest(EMBED);
  if (group && prose.contains(group)) {
    const found = embedOf(element, prose, textEmbeds(text));
    const placedChart = found?.directive.name === PLACED_CHART;
    if (found && (placedChart || FIGURE_DIRECTIVES.has(found.directive.name))) {
      const { directive } = found;
      const part = placedChart
        ? placedChartPartAt(found.group, pointer.elements)
        : null;
      const name = directiveName(directive.name);
      const title =
        found.group.querySelector(DRAWN_TITLE)?.textContent?.trim() ||
        directive.title;
      const { label, ...names } = part ?? {
        label: title ? `${name}${L.separator}${shortText(title)}` : name,
      };
      // DG-557: a placed chart is a chart of this text, not a figure with comments of its own.
      const target: ContextTarget = placedChart
        ? { kind: part ? "chart-part" : "block", label, ...names }
        : {
            kind: "figure",
            label,
            ...(directive.ref ? { ref: directive.ref } : {}),
          };
      const section = sectionOf(found.group);
      // A placement only for a `ws/` figure, as in the visual editor.
      return placed(
        target,
        section && directive.ref && directive.documentId !== null
          ? {
              anchor: {
                kind: "embed",
                blockId: section.id,
                ref: directive.ref,
                ...names,
              },
              label,
            }
          : null,
      );
    }
    const named = found?.group ?? group;
    return block(
      directiveName(
        found?.directive.name ??
          named.getAttribute("data-embed-directive") ??
          "",
      ),
      named,
    );
  }

  const picture = element.closest(PICTURE);
  if (picture && prose.contains(picture))
    return block(BLOCK_NAME_LABELS.image, picture);

  const { selection, word, x, y } = pointer;
  const passage = pointIn(prose, selection, x, y)
    ? selection
    : pointIn(prose, word, x, y)
      ? word
      : null;
  if (passage) {
    const found = previewAnchorOfSelection(prose, named, passage);
    if (found)
      return placed(
        { kind: "selection", label: selectionLabel(passage.toString()) },
        found,
      );
  }
  return null;
}

/** Where the browser's own menu stays: a field inside the text. */
const OWN_MENU = "input, textarea, select";

/**
 * The read view's right-click menu: the visual editor's menu (`DocumentContextMenu`'s look and
 * registry) on the read view's targets. Mounted only where the reader may comment.
 */
function PreviewContextMenu({
  scroller,
  prose,
  text,
}: {
  scroller: HTMLElement;
  prose: Element;
  text: string;
}) {
  const trigger = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState<{
    target: ContextTarget;
    groups: ContextActionGroup[];
  } | null>(null);
  /** The menu a `contextmenu` resolved, for the trigger's handler. */
  const resolved = useRef<typeof open>(null);
  /** The text selection when the right button went down, before the press can select a word. */
  const pressed = useRef<Range | null>(null);
  /** This press's pointerdown read the selection; its mousedown leaves it. */
  const readPress = useRef(false);
  useEffect(() => registerDocumentCommentActions(), []);
  useEffect(() => {
    const doc = prose.ownerDocument;
    const selectionNow = () => {
      const selection = doc.getSelection();
      return selection && selection.rangeCount > 0 && !selection.isCollapsed
        ? selection.getRangeAt(0).cloneRange()
        : null;
    };
    /** The menu at the event's point, with the word it names when no selection is under it. */
    const menuAt = (event: MouseEvent, selection: Range | null) => {
      const element = event.target instanceof Element ? event.target : null;
      if (!element || element.closest(OWN_MENU)) return null;
      const { clientX: x, clientY: y } = event;
      try {
        const word = pointIn(prose, selection, x, y)
          ? null
          : wordAtPoint(doc, x, y);
        const target = resolvePreviewTarget(prose, text, {
          element,
          elements:
            typeof doc.elementsFromPoint === "function"
              ? doc.elementsFromPoint(x, y)
              : [element],
          x,
          y,
          selection,
          word,
        });
        if (!target) return null;
        const groups = contextActionsFor(target);
        return groups.length > 0
          ? { target, groups, word: target.kind === "selection" ? word : null }
          : null;
      } catch {
        return null;
      }
    };
    // Before the browser moves the selection (macOS selects the word under a right press).
    const down = (event: MouseEvent) => {
      if (event.button !== 2) return;
      if (!(event.type === "mousedown" && readPress.current)) {
        readPress.current = event.type === "pointerdown";
        pressed.current = selectionNow();
      }
      // A press this menu answers keeps the selection as it was.
      if (menuAt(event, pressed.current)) event.preventDefault();
    };
    // Where nothing resolves, the browser shows its own menu.
    const resolve = (event: MouseEvent) => {
      if (event.target === trigger.current) return;
      const selection = pressed.current ?? selectionNow();
      readPress.current = false;
      pressed.current = null;
      const next = menuAt(event, selection);
      if (!next) return;
      event.preventDefault();
      event.stopPropagation();
      // A word the menu names is selected, so the reader sees what the comment goes on.
      if (next.word) {
        const shown = doc.getSelection();
        shown?.removeAllRanges();
        shown?.addRange(next.word);
      }
      resolved.current = { target: next.target, groups: next.groups };
      trigger.current?.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: event.clientX,
          clientY: event.clientY,
        }),
      );
    };
    scroller.addEventListener("pointerdown", down, true);
    scroller.addEventListener("mousedown", down, true);
    scroller.addEventListener("contextmenu", resolve, true);
    return () => {
      scroller.removeEventListener("pointerdown", down, true);
      scroller.removeEventListener("mousedown", down, true);
      scroller.removeEventListener("contextmenu", resolve, true);
    };
  }, [scroller, prose, text]);

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <span
          ref={trigger}
          hidden
          data-slot="preview-context-trigger"
          onContextMenu={() => {
            const next = resolved.current;
            resolved.current = null;
            if (next) setOpen(next);
          }}
        />
      </ContextMenuTrigger>
      <ContextMenuContent
        data-slot="document-context-menu"
        data-target-kind={open?.target.kind}
        // The focus stays where it is: on the page, or in the composer an action opened.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {open ? (
          <ContextMenuEntries
            target={open.target}
            groups={open.groups}
            headerSlot="document-context-header"
          />
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/**
 * DG-271: where the paged view's chips start: right of its pages, never over a page. `null`
 * while pages stand side by side (a small zoom), which keeps the marks only (default accepted
 * 2026-11-02, the owner may overrule it), or while no page is drawn.
 */
export function pagedChipEdge(
  sheets: Element,
  scroller: HTMLElement,
): number | null {
  const pages = Array.from(sheets.querySelectorAll(".pagedjs_page")).flatMap(
    (page) => {
      const box = elementBox(page, scroller);
      return box ? [box] : [];
    },
  );
  if (pages.length === 0) return null;
  for (let i = 1; i < pages.length; i++)
    if (Math.abs(pages[i]!.y - pages[i - 1]!.y) < 1) return null;
  return Math.max(...pages.map((page) => page.x + page.width));
}

/**
 * The read view's marks, chips and margin "+", drawn inside its scroller (`MarkdownPreview`'s
 * `overlay`); `text` is the text it renders. DG-271: `paged`, the paged view's (its chips
 * right of the pages, `pagedChipEdge`); `readOnly`, a presentation's: the marks and chips only,
 * which open their threads read-only (`CommentsReader`), and no way to start a comment.
 */
export function PreviewCommentOverlay({
  text,
  paged = false,
  readOnly = false,
}: {
  text: string;
  paged?: boolean;
  readOnly?: boolean;
}) {
  const probe = useRef<HTMLSpanElement>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [prose, setProse] = useState<Element | null>(null);
  useLayoutEffect(() => {
    const parent = probe.current?.parentElement ?? null;
    setScroller(parent);
    setProse(parent ? proseOf(parent) : null);
  }, [text]);
  const state = useComments((s) => s);
  const bound = state.host !== null;
  const shown = state.visible && bound;
  const threads = useMemo(
    () =>
      drawnThreads(state, null).filter((thread) =>
        isDocumentAnchor(thread.anchor),
      ),
    [state],
  );

  const figureIds = useMemo(() => previewFigureIds(text), [text]);
  const figureLists = useFigureThreads(figureIds);
  const figureThreads = useMemo(
    () => figureMarkThreads(figureLists, shown, state.filter.status),
    [figureLists, shown, state.filter.status],
  );

  const [measured, setMeasured] = useState<PreviewMeasured | null>(null);
  const [pageEdge, setPageEdge] = useState<number | null>(null);
  const frame = useRef(0);
  const remeasure = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      if (!scroller || !prose || !prose.isConnected) {
        setMeasured(null);
        return;
      }
      const next = measurePreview(
        prose,
        text,
        scroller,
        threads,
        figureThreads,
      );
      setMeasured((before) => (sameMeasure(before, next) ? before : next));
      setPageEdge(paged ? pagedChipEdge(prose, scroller) : null);
    });
  }, [scroller, prose, text, threads, figureThreads, paged]);
  useEffect(() => {
    remeasure();
  }, [remeasure]);
  useEffect(() => {
    if (!scroller || !prose) return;
    const resize = new ResizeObserver(remeasure);
    resize.observe(scroller);
    resize.observe(prose);
    // Charts and figures draw after the text (lazy views, loaded pictures).
    const mutation = new MutationObserver(remeasure);
    mutation.observe(prose, { childList: true, subtree: true });
    return () => {
      resize.disconnect();
      mutation.disconnect();
      cancelAnimationFrame(frame.current);
    };
  }, [scroller, prose, remeasure]);

  useEffect(() => {
    if (!prose || !bound || readOnly) return;
    const keydown = (event: KeyboardEvent) => {
      commentOnPreviewSelection(event, prose, text);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [prose, text, bound, readOnly]);

  const marks = useMemo<CommentMarksValue>(
    () =>
      marksWithFigures(threads, figureThreads, shown, state.focusedThreadId),
    [threads, figureThreads, shown, state.focusedThreadId],
  );

  // Chips go beside the text, never over it (a narrow pane keeps the marks only); the paged
  // view's beside its pages. DG-271 (supervisor decision 2026-11-02): a presentation's reader
  // stands where the chips would, so while it is open the marks are drawn alone.
  const readerOpen = readOnly && state.panelOpen;
  const chipEdge = readerOpen
    ? null
    : paged
      ? pageEdge
      : (measured?.edge ?? null);
  const column =
    measured && chipEdge !== null
      ? marginColumn(measured.width, chipEdge)
      : null;
  const columnX = column?.x ?? null;
  const compact = column?.compact ?? false;
  const layout = useCallback(
    (targets: readonly MarkTarget[]) =>
      columnX === null ? [] : layoutMarginChips(targets, columnX, compact),
    [columnX, compact],
  );

  return (
    <>
      <span ref={probe} hidden />
      {shown && measured && measured.targets.length > 0 ? (
        <MarkOverlay
          marks={marks}
          targets={measured.targets}
          sheet={null}
          canvas={{ width: measured.width, height: measured.height }}
          layout={layout}
          style={{ width: measured.width, height: measured.height }}
        />
      ) : null}
      {scroller && prose && bound && !readOnly ? (
        <>
          <PreviewMarginAdd
            scroller={scroller}
            prose={prose}
            text={text}
            edge={measured?.edge}
          />
          <PreviewContextMenu scroller={scroller} prose={prose} text={text} />
          <PreviewSelectionBubble prose={prose} text={text} />
        </>
      ) : null}
    </>
  );
}

/**
 * The section of the top-level block at a pointer's height, and that block's top. A block inside
 * a lane group (DG-374) is addressed as itself, never the group.
 */
export function previewBlockAt(
  prose: Element,
  sections: readonly PreviewSection[],
  clientY: number,
): { section: PreviewSection; block: Element } | null {
  const visit = (element: Element): Element | null => {
    const rect = element.getBoundingClientRect();
    if (
      (rect.width === 0 && rect.height === 0) ||
      element.matches(LANE_WRAPPER)
    ) {
      for (const child of Array.from(element.children)) {
        const found = visit(child);
        if (found) return found;
      }
      return null;
    }
    return clientY >= rect.top && clientY <= rect.bottom ? element : null;
  };
  const blocks = proseParts(prose).flatMap((part) => Array.from(part.children));
  for (const child of blocks) {
    const block = visit(child);
    if (!block) continue;
    // Its end, not its start: a Web heading is its wrapper's first child, so the wrapper's
    // start is also the end of the section before it (DG-317). A block holding a heading in
    // its middle (a quote) is the same section at both ends: only top-level headings open
    // sections. Were one to, the block would take the later section.
    const section = previewSectionAt(
      prose,
      sections,
      block,
      block.childNodes.length,
    );
    return section ? { section, block } : null;
  }
  return null;
}

/**
 * The "+" in the right margin beside the block under the pointer: it opens the composer on that
 * block's section, as in the visual editor.
 */
function PreviewMarginAdd({
  scroller,
  prose,
  text,
  edge,
}: {
  scroller: HTMLElement;
  prose: Element;
  text: string;
  edge: number | undefined;
}) {
  const [hovered, setHovered] = useState<{
    section: PreviewSection;
    top: number;
    /** The right edge of the block's figures (0 without one). */
    right: number;
  } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const element = event.target instanceof Element ? event.target : null;
      if (!element || button.current?.contains(element)) return;
      const found = previewBlockAt(
        prose,
        previewSections(prose, withSectionIds(text)),
        event.clientY,
      );
      if (!found) {
        setHovered(null);
        return;
      }
      const top = localBox(found.block.getBoundingClientRect(), scroller).y;
      // A figure's card can be wider than the text column, with DG-251's Expand in its corner.
      const figures = found.block.matches("[data-figure-id]")
        ? [found.block]
        : Array.from(found.block.querySelectorAll("[data-figure-id]"));
      const right = Math.max(
        0,
        ...figures.map((figure) => {
          const own = localBox(figure.getBoundingClientRect(), scroller);
          return own.x + own.width;
        }),
      );
      setHovered((current) =>
        current?.section.id === found.section.id &&
        current.top === top &&
        current.right === right
          ? current
          : { section: found.section, top, right },
      );
    };
    const leave = () => setHovered(null);
    scroller.addEventListener("pointermove", move);
    scroller.addEventListener("pointerleave", leave);
    return () => {
      scroller.removeEventListener("pointermove", move);
      scroller.removeEventListener("pointerleave", leave);
    };
  }, [scroller, prose, text]);
  if (!hovered || edge === undefined) return null;
  return (
    <div
      data-slot="comment-margin-add"
      data-diagram-export="exclude"
      className="absolute z-20"
      // Beside the text column, or beside a figure wider than it, outside its card.
      style={{ left: Math.max(edge, hovered.right) + 4, top: hovered.top }}
    >
      <IconButton
        ref={button}
        label={DOCUMENT_COMMENT_LABELS.margin}
        icon={<Plus />}
        variant="ghost"
        size="icon-sm"
        onClick={() => {
          if (!canComment() || !writeSectionIds(text, hovered.section.id))
            return;
          composeBeside(
            hovered.section.heading && elementRect(hovered.section.heading),
            { kind: "block", blockId: hovered.section.id },
            previewSectionLabel(hovered.section),
          );
        }}
      />
    </div>
  );
}

/** The passage a selection in the read view names, for its floating Add comment. */
interface SelectedPassage {
  anchor: DocumentAnchor;
  label: string;
  /** The text the passage was found in. */
  text: string;
  /** The passage's rectangle, the composer's place. */
  at: VirtualElement;
}

const SELECTION_TOOLS: ToolGroup<SelectedPassage>[] = [
  {
    id: "comment",
    label: DOCUMENT_COMMENT_LABELS.add,
    floating: true,
    tools: [
      {
        id: "comment",
        label: DOCUMENT_COMMENT_LABELS.add,
        icon: MessageSquarePlus,
        kind: "button",
        shortcut: "Mod-Alt-M",
        run: (passage) => {
          if (
            canComment() &&
            writeSectionIds(passage.text, passage.anchor.blockId)
          )
            composeBeside(passage.at, passage.anchor, passage.label);
        },
      },
    ],
  },
];

/**
 * The selection's floating toolbar in the read view: Add comment over a selected passage of the
 * rendered text (the visual editor's floating toolbar, the same composer as every way in).
 */
function PreviewSelectionBubble({
  prose,
  text,
}: {
  prose: Element;
  text: string;
}) {
  const [shown, setShown] = useState<{
    passage: SelectedPassage;
    anchor: VirtualElement & { kind: FloatingAnchorKind };
  } | null>(null);
  useEffect(() => {
    const doc = prose.ownerDocument;
    const update = () => {
      const selection = doc.getSelection();
      const range =
        selection && selection.rangeCount > 0 && !selection.isCollapsed
          ? selection.getRangeAt(0).cloneRange()
          : null;
      let found: { anchor: DocumentAnchor; label: string } | null = null;
      if (range && prose.contains(range.commonAncestorContainer)) {
        try {
          found = previewAnchorOfSelection(prose, withSectionIds(text), range);
        } catch {
          found = null;
        }
      }
      setShown(
        range && found
          ? {
              passage: { ...found, text, at: rangeRect(range) },
              anchor: {
                kind: "text",
                getBoundingClientRect: () => range.getBoundingClientRect(),
                getClientRects: () => range.getClientRects(),
              },
            }
          : null,
      );
    };
    update();
    doc.addEventListener("selectionchange", update);
    return () => doc.removeEventListener("selectionchange", update);
  }, [prose, text]);
  if (!shown) return null;
  return (
    <FloatingToolbar
      groups={SELECTION_TOOLS}
      context={shown.passage}
      label={DOCUMENT_COMMENT_LABELS.add}
      anchor={shown.anchor}
      open
    />
  );
}
