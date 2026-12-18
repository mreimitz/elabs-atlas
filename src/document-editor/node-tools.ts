/**
 * DG-194: the node toolbar's edits on a selected picture, figure or chart, without the settings
 * window. Align and Width write exactly what the Edit settings window writes for the same
 * choice: a picture or reference goes through the window's own write (`applyMedia` with the
 * window's value, `mediaValueOf`), a chart through its size attributes (`chartSizeAttributes`,
 * the chart's resize handles). Width Full is the window's Full width (`align="full"`, no width);
 * Width Half is 50 % at the current alignment; Width Card is the window's "On a card" switch
 * (`frame="card"`, only where the window offers it) and keeps the width. A picture's or
 * figure's side handle writes the window's Width slider value (`widthPercentNode`, 5 % steps,
 * 100 % its own width); the toolbar's Width and the window are its keyboard alternative, and
 * the handle itself takes the arrow keys as a chart's does. Each function returns
 * the transaction to dispatch, or null when it does not apply.
 */
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type {
  EditorState,
  Selection,
  Transaction,
} from "@milkdown/kit/prose/state";
import { NodeSelection } from "@milkdown/kit/prose/state";
import type { Framing, FramingAlign } from "../managed/figures/framing";
import { BRAND_BLOCK } from "./blocks/editor-node";
import { chartIdsIn, withChartId } from "./engine/chart-ids";
import { LEAF } from "./engine/schema";
import {
  REFERENCE_SETTINGS,
  applyMedia,
  mediaTargetAt,
  mediaValueOf,
  type MediaTarget,
} from "./engine/media";
import { chartSizeAttributes } from "./views/chart-editor-dialog";
import { withAttribute } from "./views/brand-block-editor-view";

export type NodeAlign = "left" | "center" | "right";
export type NodeWidth = "full" | "half";

export type NodeTarget =
  | { kind: "media"; target: MediaTarget }
  | { kind: "chart"; pos: number; node: ProseNode };

const HALF = "50%";

/** A node selection, by shape: the test runner may load two copies of prosemirror-state. */
function isNodeSelection(selection: Selection): selection is NodeSelection {
  return (
    (selection as NodeSelection).node instanceof Object && "node" in selection
  );
}

/** The selected picture, reference or chart the node toolbar acts on, or null. */
export function nodeTargetAt(state: EditorState): NodeTarget | null {
  const media = mediaTargetAt(state);
  if (media) return { kind: "media", target: media };
  const { selection } = state;
  if (
    isNodeSelection(selection) &&
    selection.node.type.name === BRAND_BLOCK &&
    selection.node.attrs.name === "chart"
  )
    return { kind: "chart", pos: selection.from, node: selection.node };
  return null;
}

/** Whether the target takes an alignment and a width in percent (the window's Size section). */
export function nodeTakesSize(target: NodeTarget): boolean {
  if (target.kind === "chart") return true;
  const kind =
    target.target.kind === "inline-image" ? "image" : target.target.kind;
  return REFERENCE_SETTINGS[kind].width === "percent";
}

function chartAttributes(node: ProseNode): Record<string, string> {
  return (node.attrs.attributes ?? {}) as Record<string, string>;
}

function chartSize(attributes: Record<string, string>) {
  const align = attributes.align;
  return {
    width: attributes.width ?? "",
    height: attributes.height ?? "",
    align: (align === "center" || align === "right"
      ? align
      : "left") as NodeAlign,
  };
}

function framingOf(target: MediaTarget): Framing {
  return mediaValueOf(target).framing;
}

/** The target's alignment; null at full width (it has none). */
export function nodeAlignOf(target: NodeTarget): NodeAlign | null {
  if (target.kind === "chart") {
    const size = chartSize(chartAttributes(target.node));
    return size.width ? size.align : null;
  }
  const { align } = framingOf(target.target);
  return align === "full" ? null : align;
}

/** The target's width as the node toolbar names it; null for any other width. */
export function nodeWidthOf(target: NodeTarget): NodeWidth | null {
  if (target.kind === "chart") {
    const { width } = chartSize(chartAttributes(target.node));
    return width === "" ? "full" : width === HALF ? "half" : null;
  }
  const framing = framingOf(target.target);
  if (framing.align === "full") return "full";
  return framing.width === HALF ? "half" : null;
}

/** Whether Align applies: a chart aligns only once it is narrower than the column. */
export function canAlign(target: NodeTarget): boolean {
  if (!nodeTakesSize(target)) return false;
  return target.kind !== "chart" || nodeAlignOf(target) !== null;
}

/**
 * GitHub #20: the framing Align draws the target at, for `alignmentShows`: its written width and
 * crop (Full width drops to its own width, as `alignNode` writes it). The node's place in the
 * document is `pos`, where its drawing is.
 */
export function nodeAlignedFraming(target: NodeTarget): {
  framing: Pick<Framing, "width" | "crop">;
  pos: number;
} {
  if (target.kind === "chart") {
    const { width } = chartSize(chartAttributes(target.node));
    return { framing: width ? { width } : {}, pos: target.pos };
  }
  const { width, crop } = framingOf(target.target);
  return {
    framing: { ...(width ? { width } : {}), ...(crop ? { crop } : {}) },
    pos: target.target.pos,
  };
}

function writeChart(
  state: EditorState,
  target: Extract<NodeTarget, { kind: "chart" }>,
  patch: Partial<{ width: string; align: NodeAlign }>,
): Transaction | null {
  const attributes = chartAttributes(target.node);
  const next = chartSizeAttributes(attributes, {
    ...chartSize(attributes),
    ...patch,
  });
  if (JSON.stringify(next) === JSON.stringify(attributes)) return null;
  const tr = state.tr.setNodeMarkup(target.pos, undefined, {
    ...target.node.attrs,
    // DG-268: an edited chart without a hidden name gets one.
    attributes: withChartId(next, chartIdsIn(state.doc)),
  });
  return tr.setSelection(NodeSelection.create(tr.doc, target.pos));
}

function writeFraming(
  state: EditorState,
  target: MediaTarget,
  framing: Framing,
): Transaction | null {
  return applyMedia(state, target, { ...mediaValueOf(target), framing });
}

/** Aligns the selected picture, figure or chart; a full-width one keeps its column width. */
export function alignNode(
  state: EditorState,
  align: NodeAlign,
): Transaction | null {
  const target = nodeTargetAt(state);
  if (!target || !canAlign(target)) return null;
  if (target.kind === "chart") return writeChart(state, target, { align });
  const framing = framingOf(target.target);
  const next: Framing = { ...framing, align: align as FramingAlign };
  return writeFraming(state, target.target, next);
}

/** Sets the selected picture, figure or chart to the full column or half of it. */
export function widthNode(
  state: EditorState,
  width: NodeWidth,
): Transaction | null {
  const target = nodeTargetAt(state);
  if (!target || !nodeTakesSize(target)) return null;
  if (target.kind === "chart")
    return writeChart(state, target, { width: width === "full" ? "" : HALF });
  const framing = framingOf(target.target);
  const { width: _width, ...rest } = framing;
  void _width;
  const next: Framing =
    width === "full"
      ? { ...rest, align: "full" }
      : {
          ...framing,
          align: framing.align === "full" ? "left" : framing.align,
          width: HALF,
        };
  return writeFraming(state, target.target, next);
}

/**
 * DG-194: the window's width range in percent of the text width (its slider): 5 to 100 in
 * steps of 5, 100 being the picture's own width (no `width` written).
 */
export const NODE_WIDTH_PERCENT = { min: 5, max: 100, step: 5 } as const;

/** A width in percent snapped as the window's slider snaps it. */
export function snapWidthPercent(percent: number): number {
  const { min, max, step } = NODE_WIDTH_PERCENT;
  return Math.min(max, Math.max(min, Math.round(percent / step) * step));
}

/**
 * DG-194: the width in percent of the text width after a picture's or figure's side handle
 * moved `dx` pixels: `start` is its drawn width, `column` the text width. A centred one grows on
 * both sides; a right-aligned one has its handle on the left.
 */
export function draggedWidthPercent(
  start: number,
  dx: number,
  column: number,
  align: FramingAlign,
): number {
  const delta = align === "center" ? 2 * dx : align === "right" ? -dx : dx;
  return snapWidthPercent(((start + delta) / Math.max(1, column)) * 100);
}

/** The selected picture's or figure's width in percent; null for its own width or full. */
export function nodeWidthPercentOf(target: NodeTarget): number | null {
  if (target.kind !== "media") return null;
  const { width, align } = framingOf(target.target);
  if (align === "full" || !width?.endsWith("%")) return null;
  return Number(width.slice(0, -1));
}

/**
 * DG-194: sets the selected picture or figure to `percent` of the text width, as the window's
 * Width slider writes it: snapped to its steps, 100 is the picture's own width (no `width`),
 * and a full-width one leaves Full for the left (as Width Half does).
 */
export function widthPercentNode(
  state: EditorState,
  percent: number,
): Transaction | null {
  const target = nodeTargetAt(state);
  if (!target || target.kind !== "media" || !nodeTakesSize(target)) return null;
  const framing = framingOf(target.target);
  const snapped = snapWidthPercent(percent);
  const { width: _width, ...rest } = framing;
  void _width;
  if (snapped === NODE_WIDTH_PERCENT.max) {
    if (framing.align === "full" || !framing.width) return null;
    return writeFraming(state, target.target, rest);
  }
  return writeFraming(state, target.target, {
    ...rest,
    align: framing.align === "full" ? "left" : framing.align,
    width: `${snapped}%`,
  });
}

/** Whether the target can stand on a card (the window shows its "On a card" switch). */
export function nodeTakesCard(target: NodeTarget): boolean {
  if (target.kind === "chart") return false;
  const kind =
    target.target.kind === "inline-image" ? "image" : target.target.kind;
  return REFERENCE_SETTINGS[kind].frame;
}

/** Whether the selected picture or figure stands on a card. */
export function nodeCardOf(target: NodeTarget): boolean {
  return target.kind === "media" && framingOf(target.target).card === true;
}

/** Puts the selected picture or figure on a card or takes it off, as the window's switch. */
export function cardNode(
  state: EditorState,
  card: boolean,
): Transaction | null {
  const target = nodeTargetAt(state);
  if (!target || target.kind !== "media" || !nodeTakesCard(target)) return null;
  const { card: _card, ...rest } = framingOf(target.target);
  void _card;
  return writeFraming(
    state,
    target.target,
    card ? { ...rest, card: true } : rest,
  );
}

/** Owner report 2026-10-18 (as the settings window's link): where a diagram or story opens. */
export function nodeOpenHref(target: NodeTarget): string | null {
  if (target.kind !== "media") return null;
  const { target: media } = target;
  if (media.kind !== "diagram" && media.kind !== "story") return null;
  const ref = media.attributes.ref;
  return ref?.startsWith("ws/") ? `#m/doc/${ref.slice(3)}` : null;
}

/** Whether the target is an uploaded picture (Replace chooses a new file for it). */
export function nodeIsPicture(target: NodeTarget): boolean {
  return (
    target.kind === "media" &&
    (target.target.kind === "inline-image" || target.target.kind === "image")
  );
}

/**
 * The transaction that points the picture at `at` at a newly uploaded file (`src`), keeping its
 * other attributes (alt, framing, caption) as written; it stays selected. Null when no picture
 * stands there any more.
 */
export function replacePictureSource(
  state: EditorState,
  at: number,
  src: string,
): Transaction | null {
  const node = state.doc.nodeAt(at);
  if (!node) return null;
  let tr: Transaction;
  if (node.type.name === "image")
    tr = state.tr.setNodeMarkup(at, undefined, { ...node.attrs, src });
  else if (node.type.name === LEAF && node.attrs.name === "image")
    tr = state.tr.setNodeMarkup(at, undefined, {
      ...node.attrs,
      attributes: {
        ...((node.attrs.attributes ?? {}) as Record<string, string>),
        src,
      },
    });
  else return null;
  return tr.setSelection(NodeSelection.create(tr.doc, at));
}

/** The placed `name` that still shows `reference` nearest to `at`, or null. */
function nearestPlaced(
  state: EditorState,
  at: number,
  name: string,
  reference: string,
): number | null {
  let found: number | null = null;
  state.doc.descendants((node, pos) => {
    if (
      node.type.name === LEAF &&
      node.attrs.name === name &&
      (node.attrs.attributes as Record<string, string> | null)?.ref ===
        reference &&
      (found === null || Math.abs(pos - at) < Math.abs(found - at))
    )
      found = pos;
  });
  return found;
}

/**
 * DG-574: the transaction that points a placed chart at another one (`next`), keeping its other
 * attributes. The text may have changed while the new chart was made, so it takes the chart that
 * still shows `reference` nearest to `at`. Null when none does.
 */
export function replaceChartReference(
  state: EditorState,
  at: number,
  reference: string,
  next: string,
): Transaction | null {
  const found = nearestPlaced(state, at, "chart-asset", reference);
  if (found === null) return null;
  const { attrs } = state.doc.nodeAt(found)!;
  return state.tr.setNodeMarkup(found, undefined, {
    ...attrs,
    attributes: {
      ...(attrs.attributes as Record<string, string>),
      ref: next,
    },
  });
}

/**
 * DG-540: the transaction that sets what a placed board shows (`scope`, as the directive writes
 * it; null for the whole board, which is written without one), keeping its other attributes.
 * Like `replaceChartReference` it takes the board that still shows `reference` nearest to `at`,
 * since the text may have changed while the picker was open. Null when none does.
 */
export function replaceWhiteboardScope(
  state: EditorState,
  at: number,
  reference: string,
  scope: string | null,
): Transaction | null {
  const found = nearestPlaced(state, at, "whiteboard", reference);
  if (found === null) return null;
  const { attrs } = state.doc.nodeAt(found)!;
  // The scope keeps its place in the line (a new one follows the reference), so the saved text
  // changes by that attribute alone.
  const attributes: Record<string, string> = {};
  for (const [key, value] of Object.entries(
    (attrs.attributes ?? {}) as Record<string, string>,
  )) {
    if (key !== "scope") attributes[key] = value;
    else if (scope !== null) attributes.scope = scope;
    if (
      key === "ref" &&
      scope !== null &&
      !("scope" in (attrs.attributes ?? {}))
    )
      attributes.scope = scope;
  }
  return state.tr.setNodeMarkup(found, undefined, { ...attrs, attributes });
}

/** Whether "Replace" can pick another target: a reference the page's picker offers. */
export function nodeReplaceKind(target: NodeTarget): string | null {
  if (target.kind !== "media") return null;
  const kind = target.target.kind;
  return kind === "inline-image" || kind === "image" || kind === "include"
    ? null
    : kind;
}

/**
 * DG-194 (owner decision 2026-10-27): whether the target takes a caption, the settings window's
 * Footer: a picture and every reference kind but an included document. A chart takes one too,
 * in its own editor (DG-176's Annotate › Caption).
 */
export function nodeTakesCaption(target: NodeTarget): boolean {
  if (target.kind === "chart") return true;
  const kind =
    target.target.kind === "inline-image" ? "image" : target.target.kind;
  return REFERENCE_SETTINGS[kind].text.includes("caption");
}

/** Whether the selected picture, figure or chart has a caption written. */
export function nodeCaptionOf(target: NodeTarget): boolean {
  if (target.kind === "chart")
    return (chartAttributes(target.node).caption ?? "") !== "";
  return mediaValueOf(target.target).caption !== "";
}

/**
 * The node toolbar's Caption off: the selected picture or figure without its caption, written
 * as the settings window writes an emptied Footer (the attribute leaves). Null when there is
 * no caption to remove. Caption on writes nothing here: it opens the window on the empty field.
 * A chart's caption leaves as its own editor writes an emptied Caption field (`withAttribute`).
 */
export function captionOffNode(state: EditorState): Transaction | null {
  const target = nodeTargetAt(state);
  if (!target || !nodeCaptionOf(target)) return null;
  if (target.kind === "chart") {
    const tr = state.tr.setNodeMarkup(target.pos, undefined, {
      ...target.node.attrs,
      attributes: withAttribute(
        chartAttributes(target.node),
        "caption",
        "",
        true,
      ),
    });
    return tr.setSelection(NodeSelection.create(tr.doc, target.pos));
  }
  return applyMedia(state, target.target, {
    ...mediaValueOf(target.target),
    caption: "",
  });
}
