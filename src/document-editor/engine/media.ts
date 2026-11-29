/**
 * DG-161: the media editor's view of the document: which picture or figure the selection is
 * on, and the transaction that writes its framing, caption and text alternative back. An
 * inline Markdown picture (`![alt](asset:…)`) is upgraded to an `::image` directive only when
 * the author gives it a framing or a caption; a plain picture stays a plain picture.
 *
 * DG-177: one settings window for every reference kind. `REFERENCE_SETTINGS` says what each kind
 * offers (its text, look, frame and size); `applyMedia` writes exactly those attributes and keeps
 * every other one as written, in its place. A look flag is written only when on (the clean
 * drawing is the default); a text is written only when ticked and not empty.
 *
 * Owner request 2026-10-19: a picture also takes a shape (`aspect`) and how it fills it (`fit`),
 * and a diagram, story or catalog reference can turn its hover card off (`details=false`, the
 * only value written: the card is shown by default).
 *
 * DG-185 (owner decision 2026-10-20): an included whole document opens the same window for its
 * title heading: the document's own title by default, its own words (`title`), or none
 * (`heading="false"`, the only value written). An include of a section or a part takes no title,
 * so it has no settings.
 */
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import {
  NodeSelection,
  Selection,
  type EditorState,
  type Transaction,
} from "@milkdown/kit/prose/state";
import {
  framingAttributes,
  framingOf,
  type Framing,
} from "../../managed/figures/framing";
import { lookOf, type FigureLook } from "../../managed/document-embeds";
import { LEAF, type DirectiveAttributes } from "./schema";

/** A node selection, by shape: the test runner may load two copies of prosemirror-state. */
function isNodeSelection(selection: Selection): selection is NodeSelection {
  return (
    (selection as NodeSelection).node instanceof Object && "node" in selection
  );
}

/** The reference directives the settings window edits, besides a plain Markdown picture. */
export type ReferenceKind =
  "image" | "diagram" | "story" | "element" | "catalog" | "include";

export type LookFlag = keyof FigureLook;

export interface ReferenceSettings {
  /** The texts it shows: its own title and description above it, its footer (`caption`) below. */
  text: readonly ("title" | "description" | "caption")[];
  /** The look flags its drawing takes. */
  look: readonly LookFlag[];
  /** Whether it can stand on a card (`frame="card"`). */
  frame: boolean;
  /** Whether a crop window applies. */
  crop: boolean;
  /** Owner request 2026-10-19: whether its frame takes a shape (`aspect`) and a `fit`. */
  shape: boolean;
  /** Owner request 2026-10-19: whether it has a hover card that can be turned off (`details`). */
  details: boolean;
  /** How its width is given: a share of the text width, pixels (an icon), or not at all. */
  width: "percent" | "pixels" | null;
  /** A story names its step (or the whole story). */
  step: boolean;
  /** A picture has a text alternative. */
  alt: boolean;
  /** DG-185: its title can be hidden (`heading="false"`); unticked, the title is left out. */
  heading: boolean;
  /** Owner request 2026-10-21: whether it starts on a new page (`newpage="false"` when not). */
  newPage: boolean;
}

const ALL_TEXT = ["title", "description", "caption"] as const;

/** DG-177: what each kind's settings window offers, as the grammar allows it. */
export const REFERENCE_SETTINGS: Record<ReferenceKind, ReferenceSettings> = {
  image: {
    text: ALL_TEXT,
    look: [],
    frame: true,
    crop: true,
    shape: true,
    details: false,
    width: "percent",
    step: false,
    alt: true,
    heading: false,
    newPage: false,
  },
  diagram: {
    text: ALL_TEXT,
    look: ["background", "dots", "titleCard", "legend"],
    frame: true,
    crop: true,
    shape: false,
    details: true,
    width: "percent",
    step: false,
    alt: false,
    heading: false,
    newPage: false,
  },
  story: {
    text: ALL_TEXT,
    look: ["background", "dots"],
    frame: true,
    crop: false,
    shape: false,
    details: true,
    width: "percent",
    step: true,
    alt: false,
    heading: false,
    newPage: false,
  },
  element: {
    text: ALL_TEXT,
    look: [],
    frame: false,
    crop: false,
    shape: false,
    details: false,
    width: null,
    step: false,
    alt: false,
    heading: false,
    newPage: false,
  },
  catalog: {
    text: ["title", "caption"],
    look: [],
    frame: false,
    crop: false,
    shape: false,
    details: true,
    width: "pixels",
    step: false,
    alt: false,
    heading: false,
    newPage: false,
  },
  include: {
    text: ["title"],
    look: [],
    frame: false,
    crop: false,
    shape: false,
    details: false,
    width: null,
    step: false,
    alt: false,
    heading: true,
    newPage: true,
  },
};

/** The attribute each look flag is written as, and its value when on. */
const LOOK_ATTRIBUTES: Record<LookFlag, [string, string]> = {
  background: ["background", "color"],
  dots: ["dots", "true"],
  titleCard: ["titlecard", "true"],
  legend: ["legend", "true"],
};

export type MediaTarget =
  | {
      kind: "inline-image";
      pos: number;
      node: ProseNode;
      src: string;
      alt: string;
    }
  | {
      kind: "image";
      pos: number;
      node: ProseNode;
      attributes: DirectiveAttributes;
    }
  | {
      kind: Exclude<ReferenceKind, "image">;
      pos: number;
      node: ProseNode;
      attributes: DirectiveAttributes;
    };

export interface MediaValue {
  framing: Framing;
  alt: string;
  /** The footer; empty: none. */
  caption: string;
  /** DG-177: the reference's own title and description; empty or absent: none. */
  title?: string;
  description?: string;
  /** DG-177: the drawing's look (a diagram's or a story step's); absent: as written. */
  look?: FigureLook;
  /** DG-177: what it shows ("Change…"); absent: as written. */
  ref?: string;
  /** DG-177: a story's step; null: the whole story; absent: as written. */
  step?: string | null;
  /** DG-177: an element card's node ("Change…"); absent: as written. */
  node?: string;
  /** Owner request 2026-10-19: whether its hover card shows; absent: as written. */
  details?: boolean;
  /** DG-185: whether an included document shows a title heading; absent: as written. */
  heading?: boolean;
  /** Owner request 2026-10-21: whether an included document starts on a new page; absent: as
   * written. */
  newPage?: boolean;
}

const REFERENCE_KINDS = new Set<string>([
  "image",
  "diagram",
  "story",
  "element",
  "catalog",
  "include",
]);

/**
 * Whether the settings window edits the directive `name` with `attributes`: every reference
 * kind, and an include only of a whole document (DG-185: a section or a part takes no title).
 */
export function isEditableReference(
  name: string,
  attributes: DirectiveAttributes,
): boolean {
  if (!REFERENCE_KINDS.has(name)) return false;
  return (
    name !== "include" ||
    (attributes.section === undefined && attributes.part === undefined)
  );
}

/** The picture or figure the selection is on, or null. */
export function mediaTargetAt(state: EditorState): MediaTarget | null {
  const { selection } = state;
  if (!isNodeSelection(selection)) return null;
  const { node } = selection;
  const pos = selection.from;
  if (node.type.name === "image")
    return {
      kind: "inline-image",
      pos,
      node,
      src: String(node.attrs.src ?? ""),
      alt: String(node.attrs.alt ?? ""),
    };
  if (node.type.name === LEAF) {
    const attributes = (node.attrs.attributes ?? {}) as DirectiveAttributes;
    const name = String(node.attrs.name);
    if (name === "image") return { kind: "image", pos, node, attributes };
    if (isEditableReference(name, attributes))
      return {
        kind: name as Exclude<ReferenceKind, "image">,
        pos,
        node,
        attributes,
      };
  }
  return null;
}

/** What the media editor opens with for a target. */
export function mediaValueOf(target: MediaTarget): MediaValue {
  if (target.kind === "inline-image")
    return { framing: { align: "left" }, alt: target.alt, caption: "" };
  const a = target.attributes;
  return {
    framing: framingOf(a),
    alt: a.alt ?? "",
    caption: a.caption ?? "",
    title: a.title ?? "",
    description: a.description ?? "",
    ...(target.kind === "image" ? {} : { look: lookOf(a) }),
    ...(a.ref !== undefined ? { ref: a.ref } : {}),
    ...(target.kind === "story" ? { step: a.step ?? null } : {}),
    ...(target.kind === "element" && a.node !== undefined
      ? { node: a.node }
      : {}),
    ...(target.kind !== "image" && REFERENCE_SETTINGS[target.kind].details
      ? { details: a.details !== "false" }
      : {}),
    ...(target.kind !== "image" && REFERENCE_SETTINGS[target.kind].heading
      ? { heading: a.heading !== "false" }
      : {}),
    ...(target.kind !== "image" && REFERENCE_SETTINGS[target.kind].newPage
      ? { newPage: a.newpage !== "false" }
      : {}),
  };
}

/** `::image` attributes in the grammar's order, from a value. */
function imageAttributes(
  src: string,
  value: MediaValue,
  keep: DirectiveAttributes = {},
) {
  const out: DirectiveAttributes = { src };
  if (value.alt) out.alt = value.alt;
  if (value.caption) out.caption = value.caption;
  Object.assign(out, framingAttributes(value.framing));
  if (value.title) out.title = value.title;
  if (value.description) out.description = value.description;
  if (keep.internal !== undefined) out.internal = keep.internal;
  // DG-170: the illustration slots are not edited here; the dialog must not drop them.
  for (const key of ["label", "icon", "accent", "highlight"] as const)
    if (keep[key] !== undefined) out[key] = keep[key];
  return out;
}

/** The transaction that writes `value` to `target`, or null when nothing changes. */
export function applyMedia(
  state: EditorState,
  target: MediaTarget,
  value: MediaValue,
): Transaction | null {
  const leafType = state.schema.nodes[LEAF];
  if (!leafType) return null;
  if (target.kind === "inline-image") {
    const framed =
      Object.keys(framingAttributes(value.framing)).length > 0 ||
      value.caption !== "";
    if (!framed) {
      if (value.alt === target.alt) return null;
      const tr = state.tr.setNodeMarkup(target.pos, undefined, {
        ...target.node.attrs,
        alt: value.alt,
      });
      return tr.setSelection(NodeSelection.create(tr.doc, target.pos));
    }
    const leaf = leafType.create({
      name: "image",
      attributes: imageAttributes(target.src, value),
    });
    const $pos = state.doc.resolve(target.pos);
    const paragraph = $pos.parent;
    const alone = paragraph.childCount === 1 && paragraph.isTextblock;
    let tr = state.tr;
    if (alone && $pos.depth >= 1) {
      const from = $pos.before($pos.depth);
      tr = tr.replaceWith(from, from + paragraph.nodeSize, leaf);
      return tr.setSelection(NodeSelection.create(tr.doc, from));
    }
    const after =
      $pos.depth >= 1
        ? $pos.after($pos.depth)
        : target.pos + target.node.nodeSize;
    tr = tr.delete(target.pos, target.pos + target.node.nodeSize);
    const at = tr.mapping.map(after);
    tr = tr.insert(at, leaf);
    return tr.setSelection(NodeSelection.create(tr.doc, at));
  }
  if (target.kind === "image") {
    const attributes = imageAttributes(
      target.attributes.src ?? "",
      value,
      target.attributes,
    );
    const tr = state.tr.setNodeMarkup(target.pos, undefined, {
      ...target.node.attrs,
      attributes,
    });
    return tr.setSelection(NodeSelection.create(tr.doc, target.pos));
  }
  const attributes = referenceAttributes(target.kind, target.attributes, value);
  const tr = state.tr.setNodeMarkup(target.pos, undefined, {
    ...target.node.attrs,
    attributes,
  });
  return tr.setSelection(NodeSelection.create(tr.doc, target.pos));
}

/**
 * DG-177: a reference's attributes after its settings: every attribute the window does not
 * edit stays as written and in its place (`ref`, `step` and `node` too, changed in place); then its
 * texts, its framing and its look, each only when the kind takes it and it is not the default.
 */
export function referenceAttributes(
  kind: Exclude<ReferenceKind, "image">,
  written: DirectiveAttributes,
  value: MediaValue,
): DirectiveAttributes {
  const settings = REFERENCE_SETTINGS[kind];
  const edited = new Set<string>([
    ...settings.text,
    ...settings.look.map((flag) => LOOK_ATTRIBUTES[flag][0]),
    ...(settings.frame ? ["frame"] : []),
    ...(settings.crop ? ["crop"] : []),
    ...(settings.width ? ["width", "align"] : []),
    ...(settings.details && value.details !== undefined ? ["details"] : []),
    ...(settings.heading && value.heading !== undefined ? ["heading"] : []),
    ...(settings.newPage && value.newPage !== undefined ? ["newpage"] : []),
  ]);
  const out: DirectiveAttributes = {};
  for (const [key, was] of Object.entries(written)) {
    if (key === "ref" && value.ref) out.ref = value.ref;
    else if (key === "node" && value.node) out.node = value.node;
    else if (key === "step" && value.step !== undefined) {
      if (value.step) out.step = value.step;
    } else if (
      // DG-467: a diagram's `frame="none"` or `"plain"` is not the card switch's to show; it
      // stays as written, in its place, unless the switch turns the card on.
      key === "frame" &&
      settings.frame &&
      (was === "none" || was === "plain") &&
      !value.framing.card
    )
      out[key] = was;
    else if (!edited.has(key)) out[key] = was;
    if (key === "ref" && settings.step && value.step && !("step" in written))
      out.step = value.step;
  }
  const text = (key: "title" | "description" | "caption") =>
    key === "caption" ? value.caption : value[key];
  // DG-185: a hidden title heading writes `heading="false"` and no title.
  const hidden = settings.heading && value.heading === false;
  for (const key of settings.text) {
    const shown = text(key)?.trim();
    if (shown && !(hidden && key === "title")) out[key] = shown;
  }
  if (hidden) out.heading = "false";
  // Owner request 2026-10-21: a whole document starts on a new page unless switched off.
  if (settings.newPage && value.newPage === false) out.newpage = "false";
  const framing = framingAttributes({
    ...value.framing,
    ...(settings.crop ? {} : { crop: undefined }),
    ...(settings.frame ? {} : { card: undefined }),
    ...(settings.shape ? {} : { aspect: undefined, fit: undefined }),
  });
  for (const [key, set] of Object.entries(framing))
    if (edited.has(key)) out[key] = set;
  if (value.look)
    for (const flag of settings.look)
      if (value.look[flag]) {
        const [key, on] = LOOK_ATTRIBUTES[flag];
        out[key] = on;
      }
  // The card is shown by default: only turning it off is written.
  if (settings.details && value.details === false) out.details = "false";
  return out;
}
