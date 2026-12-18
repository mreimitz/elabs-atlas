/**
 * DG-158: the ProseMirror nodes the visual editor adds to Milkdown's CommonMark and GFM presets.
 *
 * - `atlas_leaf` is one `::name{attributes}` line (an embed, a page break, a part marker); it
 *   is atomic: selected, moved, deleted or edited through its own view, never typed into.
 * - `atlas_container` is a `:::name{attributes}` block with an editable body (an override, an
 *   internal block, guidance, a column grid and its columns).
 * - `heading` is the preset's heading with the grammar's id as an attribute (`atlasId`), parsed
 *   from and written back as the trailing `{#id}`.
 * - DG-194: `atlas_highlight` is the text mark for `:mark[text]`, drawn as `<mark>`.
 *
 * Attributes are kept as the parser gives them (an object whose key order is the written
 * order), so an untouched directive serializes with the same keys in the same order. The chrome
 * `toDOM` draws is the fallback (clipboard, no React); the editor registers React views for the
 * names it knows (`views/`).
 */
import { headingSchema, imageSchema } from "@milkdown/kit/preset/commonmark";
import { $markSchema, $nodeSchema, $remark } from "@milkdown/kit/utils";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { Fragment, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { remarkAtlasDirectives, remarkAtlasHeadingIds } from "./remark-atlas";
import { formulaPlugins } from "./formula-node";
import { brandBlockPlugins } from "../blocks/editor-node";
import { HIGHLIGHT_CLASS, HIGHLIGHT_NAME } from "./highlight";

export type DirectiveAttributes = Record<string, string>;

interface DirectiveMdast {
  type: string;
  name?: string;
  attributes?: Record<string, string | null | undefined> | null;
  children?: unknown[];
}

/** The directive's attributes as strings (the parser may give `null` for a bare key). */
function attributesOf(node: DirectiveMdast): DirectiveAttributes {
  const out: DirectiveAttributes = {};
  for (const [key, value] of Object.entries(node.attributes ?? {}))
    out[key] = value ?? "";
  return out;
}

// The plugins read a narrower processor shape than unified's types declare.
export const atlasDirectiveRemark = $remark(
  "atlasDirective",
  () => remarkAtlasDirectives as never,
);

export const atlasHeadingIdRemark = $remark(
  "atlasHeadingIds",
  () => remarkAtlasHeadingIds as never,
);

export const LEAF = "atlas_leaf";
export const CONTAINER = "atlas_container";

const summary = (name: string, attrs: DirectiveAttributes) =>
  [name, ...Object.entries(attrs).map(([k, v]) => `${k}=${v}`)].join(" ");

/** `::name{…}` → an atomic block. */
export const atlasLeafSchema = $nodeSchema(LEAF, () => ({
  group: "block",
  atom: true,
  isolating: true,
  draggable: true,
  selectable: true,
  attrs: {
    name: { default: "diagram" },
    attributes: { default: {} as DirectiveAttributes },
  },
  parseDOM: [
    {
      tag: "div[data-atlas-leaf]",
      getAttrs: (dom: HTMLElement | string) => {
        if (typeof dom === "string") return false;
        return {
          name: dom.getAttribute("data-atlas-leaf") ?? "diagram",
          attributes: JSON.parse(dom.getAttribute("data-atlas-attrs") ?? "{}"),
        };
      },
    },
  ],
  toDOM: (node) => {
    const name = String(node.attrs.name);
    const attrs = (node.attrs.attributes ?? {}) as DirectiveAttributes;
    return [
      "div",
      {
        "data-atlas-leaf": name,
        "data-atlas-attrs": JSON.stringify(attrs),
        class: `atlas-directive atlas-directive--leaf atlas-directive--${name}`,
        contenteditable: "false",
      },
      summary(name, attrs),
    ] as never;
  },
  parseMarkdown: {
    match: (node) => (node as DirectiveMdast).type === "leafDirective",
    runner: (state, node, type) => {
      const d = node as DirectiveMdast;
      state.addNode(type, {
        name: d.name ?? "diagram",
        attributes: attributesOf(d),
      });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === LEAF,
    runner: (state, node) => {
      state.addNode("leafDirective", undefined, undefined, {
        name: node.attrs.name,
        attributes: node.attrs.attributes,
      });
    },
  },
}));

/** `:::name{…}` … `:::` → a block with an editable body. */
export const atlasContainerSchema = $nodeSchema(CONTAINER, () => ({
  content: "block+",
  group: "block",
  defining: true,
  draggable: true,
  attrs: {
    name: { default: "internal" },
    attributes: { default: {} as DirectiveAttributes },
  },
  parseDOM: [
    {
      tag: "div[data-atlas-container]",
      getAttrs: (dom: HTMLElement | string) => {
        if (typeof dom === "string") return false;
        return {
          name: dom.getAttribute("data-atlas-container") ?? "internal",
          attributes: JSON.parse(dom.getAttribute("data-atlas-attrs") ?? "{}"),
        };
      },
    },
  ],
  toDOM: (node) => {
    const name = String(node.attrs.name);
    const attrs = (node.attrs.attributes ?? {}) as DirectiveAttributes;
    return [
      "div",
      {
        "data-atlas-container": name,
        "data-atlas-attrs": JSON.stringify(attrs),
        class: `atlas-directive atlas-directive--container atlas-directive--${name}`,
      },
      [
        "div",
        { class: "atlas-directive__head", contenteditable: "false" },
        summary(name, attrs),
      ],
      ["div", { class: "atlas-directive__body" }, 0],
    ] as never;
  },
  parseMarkdown: {
    match: (node) => (node as DirectiveMdast).type === "containerDirective",
    runner: (state, node, type) => {
      const d = node as DirectiveMdast;
      state.openNode(type, {
        name: d.name ?? "internal",
        attributes: attributesOf(d),
      });
      // An empty block (an empty column) holds one paragraph to type into; it writes nothing.
      const children = d.children?.length
        ? d.children
        : [{ type: "paragraph", children: [] }];
      state.next(children as never);
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === CONTAINER,
    runner: (state, node) => {
      state.openNode("containerDirective", undefined, {
        name: node.attrs.name,
        attributes: node.attrs.attributes,
      });
      state.next(node.content);
      state.closeNode();
    },
  },
}));

/** The preset heading with the grammar's `{#id}` as `atlasId`. */
export const atlasHeadingSchema = headingSchema.extendSchema(
  (prev) => (ctx) => {
    const base = prev(ctx);
    return {
      ...base,
      attrs: {
        ...base.attrs,
        atlasId: { default: null as string | null },
      },
      parseMarkdown: {
        match: ({ type }) => type === "heading",
        runner: (state, node, type) => {
          const n = node as {
            depth?: number;
            data?: { atlasId?: string };
            children?: unknown[];
          };
          state.openNode(type, {
            level: n.depth ?? 1,
            atlasId: n.data?.atlasId ?? null,
          });
          state.next((n.children ?? []) as never);
          state.closeNode();
        },
      },
      toMarkdown: {
        match: (node) => node.type.name === "heading",
        runner: (state, node) => {
          state.openNode("heading", undefined, { depth: node.attrs.level });
          // As the preset does: a trailing hard break is not written (a heading has no next line).
          const last = node.lastChild;
          if (node.childCount >= 1 && last?.type.name === "hardbreak") {
            const kept: ProseNode[] = [];
            node.content.forEach((child, _offset, index) => {
              if (index !== node.childCount - 1) kept.push(child);
            });
            state.next(Fragment.fromArray(kept));
          } else state.next(node.content);
          const id = node.attrs.atlasId;
          if (typeof id === "string" && id)
            state.addNode("text", undefined, ` {#${id}}`);
          state.closeNode();
        },
      },
    };
  },
);

/**
 * The preset image with a parser that survives a picture without a title: remark gives
 * `title: null`, which the preset's string attribute refuses, so every `![alt](asset:…)`
 * would fail to open. The serializer writes no title when there is none.
 */
export const atlasImageSchema = imageSchema.extendSchema((prev) => (ctx) => {
  const base = prev(ctx);
  return {
    ...base,
    parseMarkdown: {
      match: ({ type }) => type === "image",
      runner: (state, node, type) => {
        const n = node as {
          url?: string;
          alt?: string | null;
          title?: string | null;
        };
        state.addNode(type, {
          src: n.url ?? "",
          alt: n.alt ?? "",
          title: n.title ?? "",
        });
      },
    },
    toMarkdown: {
      match: (node) => node.type.name === "image",
      runner: (state, node) => {
        state.addNode("image", undefined, undefined, {
          url: node.attrs.src,
          alt: node.attrs.alt,
          ...(node.attrs.title ? { title: node.attrs.title } : {}),
        });
      },
    },
  };
});

export const HIGHLIGHT = "atlas_highlight";

/** DG-194: `:mark[text]` → highlighted text (any attributes the author wrote are kept). */
export const atlasHighlightSchema = $markSchema(HIGHLIGHT, () => ({
  // Written outside the other marks (Milkdown's default is 50): `:mark[**bold** text]`, as an
  // author writes it, not `**:mark[bold]**:mark[ text]`.
  priority: 40,
  attrs: { attributes: { default: {} as DirectiveAttributes } },
  parseDOM: [{ tag: "mark" }],
  // The same classes the preview, the viewer and the PDF draw it with (`highlight-extension.tsx`).
  toDOM: () => ["mark", { class: HIGHLIGHT_CLASS }, 0] as never,
  parseMarkdown: {
    match: (node) =>
      (node as DirectiveMdast).type === "textDirective" &&
      (node as DirectiveMdast).name === HIGHLIGHT_NAME,
    runner: (state, node, type) => {
      const d = node as DirectiveMdast;
      state.openMark(type, { attributes: attributesOf(d) });
      state.next((d.children ?? []) as never);
      state.closeMark(type);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === HIGHLIGHT,
    runner: (state, mark) => {
      state.withMark(mark, "textDirective", undefined, {
        name: HIGHLIGHT_NAME,
        attributes: mark.attrs.attributes,
      });
    },
  },
}));

/** Every plugin the Atlas dialect adds to the editor. */
export const atlasSchemaPlugins: MilkdownPlugin[] = [
  atlasDirectiveRemark,
  atlasHeadingIdRemark,
  atlasLeafSchema,
  atlasContainerSchema,
  atlasHeadingSchema,
  atlasImageSchema,
  atlasHighlightSchema,
  // DG-596: `:value` and `:calc`.
  ...formulaPlugins,
  // DG-162: `:::hero`, `:::chart`, `:::datatable` with their raw body.
  ...brandBlockPlugins,
].flat() as MilkdownPlugin[];
