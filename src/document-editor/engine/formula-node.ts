/**
 * DG-596 (M5): `:value[…]{…}` and `:calc[…]{…}` in the visual editor, read-only. Each is one
 * inline atom that keeps the text the author wrote and writes it back exactly (the stock
 * serializer would escape a formula's `*`). The atom shows its result: after every change a view
 * plugin analyses all of the document's values and calculations together
 * (`src/spec/document-formulas.mjs`, the same answer the preview gives) and sets each atom's text.
 * Editing the directive is done in the Markdown source until the editing card ships.
 */
import { $nodeSchema, $prose } from "@milkdown/kit/utils";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { EditorView } from "@milkdown/kit/prose/view";
import {
  analyzeDirectives,
  escapeLabel,
} from "../../spec/document-formulas.mjs";

export const FORMULA = "atlas_formula";
const ATTRIBUTE = "data-atlas-formula";

type Attributes = Record<string, string>;

interface FormulaMdast {
  type: string;
  name?: string;
  attributes?: Record<string, string | null | undefined> | null;
  children?: unknown[];
  data?: { source?: string };
}

/** The text of a directive's label as written (emphasis marks the parser took apart, restored). */
function labelOf(children: unknown[] | undefined): string {
  const part = (node: {
    type?: string;
    value?: string;
    children?: unknown[];
  }): string => {
    if (node.type === "emphasis") return `*${labelOf(node.children)}*`;
    if (node.type === "strong") return `**${labelOf(node.children)}**`;
    if (typeof node.value === "string") return node.value;
    return labelOf(node.children);
  };
  return (children ?? []).map((c) => part(c as never)).join("");
}

/** The directive written again, for one that has no source text of its own. */
function written(kind: string, label: string, attributes: Attributes): string {
  const pairs = Object.entries(attributes)
    .map(([key, value]) => `${key}="${value.replace(/(["\\])/g, "\\$1")}"`)
    .join(" ");
  return `:${kind}[${escapeLabel(label)}]${pairs ? `{${pairs}}` : ""}`;
}

export const atlasFormulaSchema = $nodeSchema(FORMULA, () => ({
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  attrs: {
    kind: { default: "calc" },
    label: { default: "" },
    attributes: { default: {} as Attributes },
    source: { default: "" },
  },
  parseDOM: [
    {
      tag: `span[${ATTRIBUTE}]`,
      getAttrs: (dom: HTMLElement | string) => {
        if (typeof dom === "string") return false;
        return {
          kind: dom.getAttribute(ATTRIBUTE) ?? "calc",
          label: dom.getAttribute("data-label") ?? "",
          attributes: JSON.parse(dom.getAttribute("data-attributes") ?? "{}"),
          source: dom.getAttribute("data-source") ?? "",
        };
      },
    },
  ],
  toDOM: (node) =>
    [
      "span",
      {
        [ATTRIBUTE]: String(node.attrs.kind),
        "data-label": String(node.attrs.label),
        "data-attributes": JSON.stringify(node.attrs.attributes ?? {}),
        "data-source": String(node.attrs.source),
        class:
          "atlas-formula rounded-sm bg-muted px-1 font-medium tabular-nums data-[state=error]:text-destructive",
        contenteditable: "false",
      },
      String(node.attrs.label),
    ] as never,
  parseMarkdown: {
    match: (node) => {
      const d = node as FormulaMdast;
      return (
        d.type === "textDirective" && (d.name === "value" || d.name === "calc")
      );
    },
    runner: (state, node, type) => {
      const d = node as FormulaMdast;
      const attributes: Attributes = {};
      for (const [key, value] of Object.entries(d.attributes ?? {}))
        attributes[key] = value ?? "";
      const label = labelOf(d.children);
      state.addNode(type, {
        kind: d.name,
        label,
        attributes,
        source: d.data?.source ?? written(String(d.name), label, attributes),
      });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === FORMULA,
    runner: (state, node) => {
      // Verbatim: an `html` node is written as it is.
      state.addNode("html", undefined, String(node.attrs.source));
    },
  },
}));

/** Every value and calculation atom of `doc`, in order. */
function atoms(doc: ProseNode): ProseNode[] {
  const out: ProseNode[] = [];
  doc.descendants((node) => {
    if (node.type.name === FORMULA) out.push(node);
  });
  return out;
}

/** Sets each drawn atom's text to its result. */
export function refreshFormulas(view: EditorView): void {
  const found = atoms(view.state.doc);
  if (found.length === 0) return;
  const dom = Array.from(view.dom.querySelectorAll(`[${ATTRIBUTE}]`));
  if (dom.length !== found.length) return;
  const { results } = analyzeDirectives(
    found.map((node, index) => ({
      kind: node.attrs.kind === "value" ? "value" : "calc",
      label: String(node.attrs.label),
      attrs: node.attrs.attributes as Attributes,
      from: index,
      to: index,
    })),
  );
  results.forEach((result, index) => {
    const el = dom[index] as HTMLElement;
    if (el.textContent !== result.text) el.textContent = result.text;
    el.dataset.state = result.error === null ? "ready" : "error";
  });
}

export const formulaRefreshPlugin = $prose(
  () =>
    new Plugin({
      key: new PluginKey("atlas-formula-results"),
      view(view) {
        let frame = 0;
        const schedule = () => {
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => refreshFormulas(view));
        };
        schedule();
        return {
          // A changed document shows its results at once (a card's edit, a typed value); the
          // first drawing and other updates wait for the next frame.
          update: (next, previous) => {
            if (next.state.doc === previous.doc) schedule();
            else {
              cancelAnimationFrame(frame);
              refreshFormulas(next);
            }
          },
          destroy: () => cancelAnimationFrame(frame),
        };
      },
    }),
);

export const formulaPlugins: MilkdownPlugin[] = [
  atlasFormulaSchema,
  formulaRefreshPlugin,
].flat() as MilkdownPlugin[];
