/**
 * DG-162: the brand blocks inside the visual editor. A `:::hero`, `:::chart` or `:::datatable`
 * block is one atomic node, `atlas_block`, whose attributes are the directive's and whose `body`
 * is the block's body text exactly as written (its CSV, or a hero's picture, lead and links).
 * The editor never parses that body as Markdown: a CSV line such as `- 3,4` must not become a
 * list. The node view (`../views/brand-block-editor-view.tsx`) edits the attributes and the body
 * in place and draws the block live.
 *
 * In: `remarkAtlasBrandBlocks` runs on each parsed tree and turns each such container into an
 * `atlasBrandBlock` node carrying its body sliced from the parsed text (the Markdown library has
 * already split it into paragraphs), so `atlas_container` never sees it. Out: the node writes a
 * container directive whose only child is the body as raw text. A block the person did not edit
 * keeps its exact bytes through the write-back merge in any case.
 */
import { $nodeSchema, $remark } from "@milkdown/kit/utils";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import {
  ChartColumn,
  Gauge,
  PanelTop,
  Table2,
  type LucideIcon,
} from "lucide-react";
import { isBrandBlockName, type BrandBlockName } from "./brand-blocks";

export const BRAND_BLOCK = "atlas_block";
/** The mdast type a brand block's container becomes before the editor reads the tree. */
export const BRAND_BLOCK_MDAST = "atlasBrandBlock";

export const BRAND_BLOCK_LABELS: Record<BrandBlockName, string> = {
  hero: "Hero",
  chart: "Chart",
  datatable: "Data table",
  metrics: "Metrics",
};

export const BRAND_BLOCK_ICONS: Record<BrandBlockName, LucideIcon> = {
  hero: PanelTop,
  chart: ChartColumn,
  datatable: Table2,
  metrics: Gauge,
};

interface Mdast {
  type: string;
  name?: string;
  attributes?: Record<string, string | null | undefined> | null;
  children?: Mdast[];
  position?: { start?: { offset?: number }; end?: { offset?: number } };
  body?: string;
}

/**
 * The body of the container that spans `[start, end)` of `text`: from the line after its head
 * to its closing line (or to `end` when it has none), without the line end before the closer.
 */
export function containerBody(
  text: string,
  start: number,
  end: number,
): string {
  const headEnd = text.indexOf("\n", start);
  if (headEnd < 0 || headEnd >= end) return "";
  const closerStart = text.lastIndexOf("\n", end - 1) + 1;
  const closed =
    closerStart > headEnd &&
    /^:{3,}$/.test(text.slice(closerStart, end).trim());
  const body = text.slice(headEnd + 1, closed ? closerStart : end);
  return body.replace(/\r?\n$/, "");
}

/** Turns every brand block container of `tree` into an `atlasBrandBlock` node; returns it. */
export function liftBrandBlocks<T extends Mdast>(tree: T, text: string): T {
  const walk = (node: Mdast) => {
    node.children?.forEach((child, i, all) => {
      const start = child.position?.start?.offset;
      const end = child.position?.end?.offset;
      if (
        child.type === "containerDirective" &&
        isBrandBlockName(child.name) &&
        start !== undefined &&
        end !== undefined
      ) {
        all[i] = {
          type: BRAND_BLOCK_MDAST,
          name: child.name,
          attributes: child.attributes ?? {},
          body: containerBody(text, start, end),
          position: child.position,
        };
        return;
      }
      walk(child);
    });
  };
  walk(tree);
  return tree;
}

/** remark plugin (transformer): `liftBrandBlocks` over the text the tree was parsed from. */
export function remarkAtlasBrandBlocks() {
  return (tree: Mdast, file?: { value?: unknown }) => {
    const text = file?.value;
    if (typeof text === "string" && text) liftBrandBlocks(tree, text);
  };
}

export const atlasBrandBlockRemark = $remark(
  "atlasBrandBlocks",
  () => remarkAtlasBrandBlocks as never,
);

function attributesOf(node: Mdast): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(node.attributes ?? {}))
    out[key] = value ?? "";
  return out;
}

/** `:::hero|chart|datatable{…}` with a raw body → one atomic block. */
export const atlasBlockSchema = $nodeSchema(BRAND_BLOCK, () => ({
  group: "block",
  atom: true,
  isolating: true,
  draggable: true,
  selectable: true,
  attrs: {
    name: { default: "chart" },
    attributes: { default: {} as Record<string, string> },
    body: { default: "" },
  },
  parseDOM: [
    {
      tag: "div[data-atlas-block]",
      getAttrs: (dom: HTMLElement | string) => {
        if (typeof dom === "string") return false;
        const name = dom.getAttribute("data-atlas-block");
        if (!isBrandBlockName(name)) return false;
        let attributes: Record<string, string> = {};
        try {
          attributes = JSON.parse(dom.getAttribute("data-atlas-attrs") ?? "{}");
        } catch {
          attributes = {};
        }
        return {
          name,
          attributes,
          body: dom.getAttribute("data-atlas-body") ?? "",
        };
      },
    },
  ],
  toDOM: (node) => {
    const name = String(node.attrs.name);
    return [
      "div",
      {
        "data-atlas-block": name,
        "data-atlas-attrs": JSON.stringify(node.attrs.attributes ?? {}),
        "data-atlas-body": String(node.attrs.body ?? ""),
        class: `atlas-directive atlas-directive--block atlas-directive--${name}`,
        contenteditable: "false",
      },
      ["pre", {}, String(node.attrs.body ?? "")],
    ] as never;
  },
  parseMarkdown: {
    match: (node) => (node as Mdast).type === BRAND_BLOCK_MDAST,
    runner: (state, node, type) => {
      const d = node as Mdast;
      state.addNode(type, {
        name: d.name ?? "chart",
        attributes: attributesOf(d),
        body: d.body ?? "",
      });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === BRAND_BLOCK,
    runner: (state, node) => {
      state.openNode("containerDirective", undefined, {
        name: node.attrs.name,
        attributes: node.attrs.attributes,
      });
      const body = String(node.attrs.body ?? "");
      if (body) state.addNode("html", undefined, body);
      state.closeNode();
    },
  },
}));

/** Every plugin the brand blocks add to the editor (appended to the Atlas dialect's). */
export const brandBlockPlugins: MilkdownPlugin[] = [
  atlasBrandBlockRemark,
  atlasBlockSchema,
].flat() as MilkdownPlugin[];
