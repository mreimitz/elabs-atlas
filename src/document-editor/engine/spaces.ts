/**
 * Owner request 2026-10-21: an empty line left in the visual editor is space on the page. An
 * empty paragraph among the blocks of the page or of a container block is written as
 * `::space`, which the preview, the page view and the PDF draw as one line of space; `::space`
 * opens as an empty paragraph again. Empty paragraphs at the end of the page or of a container
 * write nothing (the editor keeps one there to type into), and neither does the one paragraph
 * of an empty column. An empty paragraph elsewhere (a list item, a table cell) is not a line of
 * the page and writes nothing, as before.
 *
 * In edit mode an empty line that becomes space and every line break carry a marker
 * (`visual-editor.css`), so the author sees where they sit and can delete them like text; a
 * read-only editor shows no marker. Owner 2026-10-21: the empty line's marker is a dashed rule
 * across the line named "Empty line", as visible as the page break's, not a faint pilcrow.
 */
import { $node, $prose, $remark } from "@milkdown/kit/utils";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { Fragment, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { MdNode } from "./remark-atlas";
import { CONTAINER, LEAF } from "./schema";

export const SPACE = "space";

/** The name the editor draws on an empty line that is space (`data-atlas-space`). */
export const EMPTY_LINE_LABEL = "Empty line";

const isEmptyParagraph = (node: ProseNode) =>
  node.type.name === "paragraph" && node.content.size === 0;

/**
 * The positions in `blocks` (the children of the page or of a container) of the empty
 * paragraphs written as `::space`: every one before the last block that is not one.
 */
function spaceIndexes(blocks: Fragment): Set<number> {
  let end = blocks.childCount;
  while (end > 0 && isEmptyParagraph(blocks.child(end - 1))) end -= 1;
  const out = new Set<number>();
  for (let index = 0; index < end; index += 1)
    if (isEmptyParagraph(blocks.child(index))) out.add(index);
  return out;
}

/**
 * `blocks` as written: each empty line a `::space` leaf, the trailing empty lines left out,
 * containers likewise. A container of empty paragraphs only (an empty column) keeps them: they
 * write nothing and keep the container valid.
 */
export function blocksForMarkdown(blocks: Fragment): Fragment {
  const spaces = spaceIndexes(blocks);
  const kept: ProseNode[] = [];
  let trailing = blocks.childCount;
  while (trailing > 0 && isEmptyParagraph(blocks.child(trailing - 1)))
    trailing -= 1;
  blocks.forEach((node, _offset, index) => {
    if (index >= trailing) return;
    if (spaces.has(index)) {
      const leaf = node.type.schema.nodes[LEAF];
      if (leaf) kept.push(leaf.create({ name: SPACE, attributes: {} }));
      return;
    }
    if (node.type.name === CONTAINER && node.content.childCount > 0) {
      const content = blocksForMarkdown(node.content);
      kept.push(content.childCount > 0 ? node.copy(content) : node);
      return;
    }
    kept.push(node);
  });
  return Fragment.fromArray(kept);
}

/** The preset document (same id, so it replaces it), writing its blocks through `blocksForMarkdown`. */
export const atlasDocSchema = $node("doc", () => ({
  content: "block+",
  parseMarkdown: {
    match: ({ type }) => type === "root",
    runner: (state, node, type) => {
      state.injectRoot(node, type);
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "doc",
    runner: (state, node) => {
      state.openNode("root");
      state.next(blocksForMarkdown(node.content));
    },
  },
}));

/** remark plugin (transformer): every `::space` without attributes opens as an empty paragraph. */
export function remarkAtlasSpaces() {
  return (tree: MdNode) => {
    const walk = (node: MdNode) => {
      node.children?.forEach((child, index, list) => {
        const d = child as MdNode & {
          name?: string;
          attributes?: Record<string, unknown> | null;
        };
        if (
          d.type === "leafDirective" &&
          d.name === SPACE &&
          Object.keys(d.attributes ?? {}).length === 0
        )
          list[index] = { type: "paragraph", children: [] };
        else walk(child);
      });
    };
    walk(tree);
  };
}

export const atlasSpaceRemark = $remark(
  "atlasSpaces",
  () => remarkAtlasSpaces as never,
);

/** The marks the editor draws: an empty line that is space, a line break. */
export function spaceDecorations(doc: ProseNode): DecorationSet {
  const decorations: Decoration[] = [];
  const blocks = (parent: ProseNode, start: number) => {
    const spaces = spaceIndexes(parent.content);
    parent.forEach((node, offset, index) => {
      const pos = start + offset;
      if (spaces.has(index))
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: "atlas-empty-line",
            "data-atlas-space": EMPTY_LINE_LABEL,
          }),
        );
      else if (node.type.name === CONTAINER) blocks(node, pos + 1);
    });
  };
  blocks(doc, 0);
  doc.descendants((node, pos) => {
    if (node.type.name !== "hardbreak") return true;
    decorations.push(
      Decoration.widget(pos, breakMark, { side: -1, key: "atlas-break" }),
    );
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

function breakMark(): HTMLElement {
  const mark = document.createElement("span");
  mark.className = "atlas-break-mark";
  mark.setAttribute("data-atlas-break", "");
  mark.setAttribute("aria-hidden", "true");
  mark.contentEditable = "false";
  mark.textContent = "↵";
  return mark;
}

export const spaceMarksKey = new PluginKey<DecorationSet>("atlasSpaceMarks");

export const atlasSpaceMarks = $prose(
  () =>
    new Plugin<DecorationSet>({
      key: spaceMarksKey,
      state: {
        init: (_, state) => spaceDecorations(state.doc),
        apply: (tr, set) => (tr.docChanged ? spaceDecorations(tr.doc) : set),
      },
      props: {
        decorations: (state) => spaceMarksKey.getState(state),
      },
    }),
);

export const atlasSpacePlugins: MilkdownPlugin[] = [
  atlasSpaceRemark,
  atlasDocSchema,
  atlasSpaceMarks,
].flat() as MilkdownPlugin[];
