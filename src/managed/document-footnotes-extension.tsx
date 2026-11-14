/**
 * DG-169: Markdown footnotes (`text[^1]` and a definition `[^1]: note`) in the safe renderer.
 * The parser (GFM) reads a reference only when its definition exists anywhere in the text; this
 * extension then numbers the notes in reading order, draws each reference as a superscript link
 * and gathers the definitions into one numbered list at the end of the text, each note with a
 * link back to every reference to it. A definition nothing refers to is not drawn (as on GitHub);
 * a reference without a definition stays the text the author typed. The source is never changed.
 *
 * Numbering is depth first: a note gets the next number at its first reference, and the notes its
 * own text refers to are numbered right after it. The print step (`placeFootnotes`) floats each
 * note to the foot of the page holding its first reference in the same order, so the numbers
 * Paged.js counts on paper are the numbers drawn here.
 *
 * Every place a document body is drawn adds this extension last (`bodyExtensionsOf`, a
 * revision's preview, a proposal's review), after the embeds have re-nested the containers by
 * their source lines. An included document's notes are listed at the end of that include.
 *
 * On screen a link moves to its target inside the same text (`documentation-prose`) and focuses
 * it, without touching the address (the app's routes live in the hash).
 */
import type { MouseEvent, ReactNode } from "react";
import { ProseLink } from "@elabs-ai/components-ui";
import type {
  MarkdownExtension,
  MarkdownNode,
} from "../documentation/documentation-markdown";

export const FOOTNOTE_LABELS = {
  list: "Footnotes",
  reference: (n: number) => `Footnote ${n}`,
  back: (n: number, k: number) =>
    k > 1 ? `Back to reference ${n} (${k})` : `Back to reference ${n}`,
} as const;

interface FootnoteNode extends MarkdownNode {
  identifier?: string;
  label?: string;
}

/** A reference, numbered: `occurrence` counts the references to the same note, from 1. */
interface RefNode extends MarkdownNode {
  type: "atlasFootnoteRef";
  number: number;
  occurrence: number;
  scope: string;
}

interface NoteNode extends MarkdownNode {
  type: "atlasFootnote";
  number: number;
  scope: string;
}

interface BackNode extends MarkdownNode {
  type: "atlasFootnoteBack";
  number: number;
  occurrence: number;
  scope: string;
}

/** The element ids of note `n` and of its `k`-th reference (letters, digits and hyphens). */
export const footnoteId = (scope: string, n: number) => `fn-${scope}-${n}`;
export const footnoteRefId = (scope: string, n: number, k = 1) =>
  k > 1 ? `fnref-${scope}-${n}-${k}` : `fnref-${scope}-${n}`;

const textOf = (node: MarkdownNode): string =>
  node.value ?? (node.children ?? []).map(textOf).join("");

/** A short hash of the notes, so two texts on one page (an include) keep their ids apart. */
function scopeOf(definitions: Map<string, FootnoteNode>): string {
  let hash = 5381;
  for (const [id, node] of definitions)
    for (const character of `${id}\u0000${textOf(node)}\u0001`)
      hash = ((hash * 33) ^ character.charCodeAt(0)) >>> 0;
  return hash.toString(36);
}

/** The first definition of each identifier, anywhere in the tree (GFM: the first one counts). */
function collectDefinitions(tree: MarkdownNode): Map<string, FootnoteNode> {
  const found = new Map<string, FootnoteNode>();
  const stack: MarkdownNode[] = [tree];
  while (stack.length > 0) {
    const node = stack.pop() as FootnoteNode;
    if (node.type === "footnoteDefinition") {
      const id = node.identifier ?? "";
      if (!found.has(id)) found.set(id, node);
      // A definition inside another one is the parser's business; the outer one is the note.
      continue;
    }
    const children = node.children ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]!);
  }
  // In source order: the stack visited the tree front to back.
  return found;
}

export function transformFootnotes(tree: MarkdownNode): MarkdownNode {
  const definitions = collectDefinitions(tree);
  if (definitions.size === 0) return tree;
  const scope = scopeOf(definitions);
  const numbers = new Map<string, number>();
  const counts = new Map<number, number>();
  const notes: { number: number; children: MarkdownNode[] }[] = [];

  const visit = (node: MarkdownNode): MarkdownNode | null => {
    if (node.type === "footnoteDefinition") return null;
    if (node.type === "footnoteReference") {
      const id = (node as FootnoteNode).identifier ?? "";
      const definition = definitions.get(id);
      if (!definition) return node;
      let number = numbers.get(id);
      if (number === undefined) {
        number = numbers.size + 1;
        numbers.set(id, number);
        counts.set(number, 0);
        const note = { number, children: [] as MarkdownNode[] };
        notes.push(note);
        // Depth first: the notes this note refers to come right after it.
        note.children = visitAll(definition.children ?? []);
      }
      const occurrence = (counts.get(number) ?? 0) + 1;
      counts.set(number, occurrence);
      return { type: "atlasFootnoteRef", number, occurrence, scope } as RefNode;
    }
    if (!node.children) return node;
    return { ...node, children: visitAll(node.children) };
  };
  const visitAll = (nodes: readonly MarkdownNode[]): MarkdownNode[] => {
    const out: MarkdownNode[] = [];
    for (const child of nodes) {
      const next = visit(child);
      if (next) out.push(next);
    }
    return out;
  };

  const body = visit(tree) ?? tree;
  if (notes.length === 0) return body;
  notes.sort((a, b) => a.number - b.number);
  const items = notes.map(({ number, children }): NoteNode => {
    const backs: MarkdownNode[] = [];
    const total = counts.get(number) ?? 1;
    for (let k = 1; k <= total; k += 1)
      backs.push({
        type: "atlasFootnoteBack",
        number,
        occurrence: k,
        scope,
      } as BackNode);
    const last = children[children.length - 1];
    const content =
      last?.type === "paragraph"
        ? [
            ...children.slice(0, -1),
            { ...last, children: [...(last.children ?? []), ...backs] },
          ]
        : [...children, { type: "paragraph", children: backs }];
    return { type: "atlasFootnote", number, scope, children: content };
  });
  return {
    ...body,
    children: [
      ...(body.children ?? []),
      { type: "atlasFootnotes", children: items },
    ],
  };
}

/** Moves to the element `id` inside the same text and focuses it; the address stays. */
function jump(event: MouseEvent<HTMLAnchorElement>, id: string): void {
  event.preventDefault();
  const scope = event.currentTarget.closest(
    '[data-slot="documentation-prose"]',
  );
  const target =
    scope?.querySelector<HTMLElement>(`[id="${id}"]`) ??
    document.getElementById(id);
  if (!target) return;
  target.scrollIntoView({ block: "nearest" });
  target.focus({ preventScroll: true });
}

export const footnotesExtension: MarkdownExtension = {
  transform: transformFootnotes,
  nodes: {
    atlasFootnoteRef: (node, _children, key) => {
      const { number, occurrence, scope } = node as RefNode;
      const target = footnoteId(scope, number);
      return (
        <sup
          key={key}
          data-slot="document-footnote-ref"
          data-footnote-number={number}
          className="leading-none"
        >
          <ProseLink
            id={footnoteRefId(scope, number, occurrence)}
            href={`#${target}`}
            aria-label={FOOTNOTE_LABELS.reference(number)}
            className="no-underline hover:underline"
            onClick={(event) => jump(event, target)}
          >
            {number}
          </ProseLink>
        </sup>
      );
    },
    atlasFootnotes: (_node, children: ReactNode, key) => (
      <section
        key={key}
        data-slot="document-footnotes"
        aria-label={FOOTNOTE_LABELS.list}
        className="mt-4 border-t border-border pt-4 text-caption text-muted-foreground"
      >
        <ol className="m-0 flex list-decimal flex-col gap-2 ps-6">
          {children}
        </ol>
      </section>
    ),
    atlasFootnote: (node, children, key) => {
      const { number, scope } = node as NoteNode;
      return (
        <li
          key={key}
          id={footnoteId(scope, number)}
          value={number}
          tabIndex={-1}
          data-slot="document-footnote-item"
          data-footnote-number={number}
          className="rounded-sm focus-ring [&_p]:m-0 [&_p]:text-caption [&_p]:leading-normal"
        >
          {children}
        </li>
      );
    },
    atlasFootnoteBack: (node, _children, key) => {
      const { number, occurrence, scope } = node as BackNode;
      const target = footnoteRefId(scope, number, occurrence);
      return (
        <span key={key}>
          {" "}
          <ProseLink
            href={`#${target}`}
            data-slot="document-footnote-back"
            aria-label={FOOTNOTE_LABELS.back(number, occurrence)}
            onClick={(event) => jump(event, target)}
          >
            {"↩︎"}
          </ProseLink>
        </span>
      );
    },
  },
};
