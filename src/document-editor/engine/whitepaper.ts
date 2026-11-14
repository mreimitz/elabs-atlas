/**
 * DG-167: the whitepaper blocks as editor transactions and source snippets, one table for both
 * toolbars so the visual editor and the source editor insert the same text. A band and a dark
 * quote stand only at the top level of the body (the grammar's rule), so they land after the
 * top-level block around the selection; every other block lands after the selection's block.
 * A new block carries the attributes the grammar requires, with placeholder values the author
 * changes in the block's form.
 */
import { blockIcon } from "../../icons/illustration-icon-set";
import { organizationWebsite } from "../../pack/wording";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Fragment } from "@milkdown/kit/prose/model";
import {
  Selection,
  type EditorState,
  type Transaction,
} from "@milkdown/kit/prose/state";
import { CONTAINER, type DirectiveAttributes } from "./schema";
import { insertBlockAfter } from "./structure";

export type WhitepaperInsertId =
  | "callout"
  | "quote"
  | "quote-dark"
  | "features"
  | "features-list"
  | "steps"
  | "band"
  | "band-teal"
  | "band-light"
  | "lead"
  | "cta"
  | "aside";

export interface WhitepaperInsert {
  id: WhitepaperInsertId;
  /** The directive it writes. */
  name: string;
  label: string;
  attributes: DirectiveAttributes;
}

/**
 * The icon a new callout or feature starts with: an icon of the organization pack's illustration
 * set, or a base line icon when the pack has no such set (DG-356).
 */
export const DEFAULT_CALLOUT_ICON = blockIcon("lightbulb-insights", "sparkles");
export const DEFAULT_FEATURE_ICON = blockIcon("rocket", "zap");
const withIcon = (icon: string | undefined): DirectiveAttributes =>
  icon ? { icon } : {};

export const WHITEPAPER_INSERT_LABELS = {
  menu: "Whitepaper block",
  feature: "Feature",
  step: (n: number) => `Step ${n}`,
  ctaTitle: "Find out more",
  ctaLabel: "Learn more",
  /** The organization's website (`organization.website`), else a placeholder to replace. */
  ctaHref: organizationWebsite()?.href ?? "https://example.com/",
} as const;

export const WHITEPAPER_INSERTS: readonly WhitepaperInsert[] = [
  { id: "lead", name: "lead", label: "Lead paragraph", attributes: {} },
  {
    id: "callout",
    name: "callout",
    label: "Callout",
    attributes: { ...withIcon(DEFAULT_CALLOUT_ICON), tone: "teal" },
  },
  { id: "quote", name: "quote", label: "Quote", attributes: {} },
  {
    id: "quote-dark",
    name: "quote",
    label: "Quote on a dark band",
    attributes: { tone: "dark" },
  },
  {
    id: "features",
    name: "features",
    label: "Feature grid",
    attributes: { columns: "2" },
  },
  {
    id: "features-list",
    name: "features",
    label: "Feature list",
    attributes: { layout: "list" },
  },
  { id: "steps", name: "steps", label: "Numbered steps", attributes: {} },
  // DG-253: a side note, drawn as a note in the text column (a text block, listed with them).
  { id: "aside", name: "aside", label: "Aside", attributes: {} },
  {
    id: "band",
    name: "band",
    label: "Dark band",
    attributes: { tone: "dark" },
  },
  {
    id: "band-teal",
    name: "band",
    label: "Teal band",
    attributes: { tone: "teal" },
  },
  {
    id: "band-light",
    name: "band",
    label: "Light band",
    attributes: { tone: "light" },
  },
  {
    id: "cta",
    name: "cta",
    label: "Call to action",
    attributes: {
      title: WHITEPAPER_INSERT_LABELS.ctaTitle,
      href: WHITEPAPER_INSERT_LABELS.ctaHref,
      label: WHITEPAPER_INSERT_LABELS.ctaLabel,
    },
  },
];

/** Whether the block may stand only at the top level of the body. */
export function isTopLevelOnly(
  name: string,
  attributes: DirectiveAttributes,
): boolean {
  return name === "band" || (name === "quote" && attributes.tone === "dark");
}

/** A directive's opening line, every value quoted (as the editor writes it back). */
export function directiveHead(
  name: string,
  attributes: DirectiveAttributes,
): string {
  const entries = Object.entries(attributes);
  if (entries.length === 0) return `:::${name}`;
  const text = entries
    .map(
      ([key, value]) =>
        `${key}="${value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`,
    )
    .join(" ");
  return `:::${name}{${text}}`;
}

const STEP_COUNT = 3;
const FEATURE_COUNT = 2;

function featureItem(): DirectiveAttributes {
  return {
    ...withIcon(DEFAULT_FEATURE_ICON),
    title: WHITEPAPER_INSERT_LABELS.feature,
  };
}

/** The Markdown the source editor inserts for one of the blocks. */
export function whitepaperSnippet(id: WhitepaperInsertId): string {
  const insert = WHITEPAPER_INSERTS.find((entry) => entry.id === id);
  if (!insert) throw new Error(`No whitepaper block ${id}.`);
  const head = directiveHead(insert.name, insert.attributes);
  // The visual editor writes a blank line between sibling features: so does the snippet.
  if (insert.name === "features")
    return [
      head,
      Array.from(
        { length: FEATURE_COUNT },
        () => `${directiveHead("feature", featureItem())}\n\n:::`,
      ).join("\n\n"),
      ":::",
    ].join("\n");
  if (insert.name === "steps")
    return [
      head,
      ...Array.from(
        { length: STEP_COUNT },
        (_, i) => `${i + 1}. ${WHITEPAPER_INSERT_LABELS.step(i + 1)}`,
      ),
      ":::",
    ].join("\n");
  return `${head}\n\n:::`;
}

function containerType(state: EditorState) {
  const container = state.schema.nodes[CONTAINER];
  if (!container)
    throw new Error("The Atlas directive nodes are not in the schema.");
  return container;
}

function paragraph(state: EditorState, text?: string): ProseNode {
  const type = state.schema.nodes.paragraph!;
  return text ? type.create(null, state.schema.text(text)) : type.create();
}

/** One `:::feature` with an empty paragraph to type into. */
export function featureNode(state: EditorState): ProseNode {
  return containerType(state).create(
    { name: "feature", attributes: featureItem() },
    paragraph(state),
  );
}

function stepsList(state: EditorState): ProseNode {
  const { ordered_list: list, list_item: item } = state.schema.nodes;
  if (!list || !item) return paragraph(state);
  return list.create(
    { order: 1 },
    Array.from({ length: STEP_COUNT }, (_, i) =>
      item.create(null, paragraph(state, WHITEPAPER_INSERT_LABELS.step(i + 1))),
    ),
  );
}

/** The block's node, with its starting body. */
export function whitepaperNode(
  state: EditorState,
  insert: WhitepaperInsert,
): ProseNode {
  const attrs = { name: insert.name, attributes: { ...insert.attributes } };
  const body =
    insert.name === "features"
      ? Array.from({ length: FEATURE_COUNT }, () => featureNode(state))
      : insert.name === "steps"
        ? [stepsList(state)]
        : [paragraph(state)];
  return containerType(state).create(attrs, Fragment.fromArray(body));
}

/** Inserts the block; the caret lands in its first text. */
export function insertWhitepaperBlock(
  state: EditorState,
  id: WhitepaperInsertId,
): Transaction | null {
  const insert = WHITEPAPER_INSERTS.find((entry) => entry.id === id);
  if (!insert) return null;
  const node = whitepaperNode(state, insert);
  if (!isTopLevelOnly(insert.name, insert.attributes))
    return insertBlockAfter(state, node, "inside");
  const { $from } = state.selection;
  // After the top-level block around the selection (or at the end of an empty document).
  const at = $from.depth >= 1 ? $from.after(1) : state.doc.content.size;
  const tr = state.tr.insert(at, node);
  tr.setSelection(Selection.near(tr.doc.resolve(at + 1), 1));
  return tr.scrollIntoView();
}

/** Adds an empty feature at the end of the `:::features` block at `pos`. */
export function addFeature(
  state: EditorState,
  pos: number,
): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || node.type.name !== CONTAINER || node.attrs.name !== "features")
    return null;
  const end = pos + node.nodeSize - 1;
  const tr = state.tr.insert(end, featureNode(state));
  tr.setSelection(Selection.near(tr.doc.resolve(end + 1), 1));
  return tr.scrollIntoView();
}

/**
 * The attributes after setting `key` to `value` (an empty value removes the key). A key already
 * written keeps its place, so the line changes only where the author changed it.
 */
export function withAttribute(
  attributes: DirectiveAttributes,
  key: string,
  value: string,
): DirectiveAttributes {
  const next: DirectiveAttributes = {};
  let seen = false;
  for (const [k, v] of Object.entries(attributes)) {
    if (k !== key) next[k] = v;
    else {
      seen = true;
      if (value !== "") next[k] = value;
    }
  }
  if (!seen && value !== "") next[key] = value;
  return next;
}
