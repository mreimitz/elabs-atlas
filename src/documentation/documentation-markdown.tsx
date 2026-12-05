/** The editor's Markdown dialect, rendered as safe brand prose without HTML or media fetches. */
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { parseMarkdown } from "@elabs-ai/components-editor/markdown/parse";
import {
  ProseBlockquote,
  ProseHeading,
  ProseInlineCode,
  ProseLink,
  ProseList,
  ProseListItem,
  ProseText,
  Separator,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@elabs-ai/components-ui";
import { isLayerLink, SurfaceLink } from "../interaction/surface-link";
import { DocumentTable } from "./table-scroll";
/** A node of the parsed Markdown tree (mdast), as the renderer reads it. */
export interface MarkdownNode {
  type: string;
  children?: MarkdownNode[];
  value?: string;
  depth?: number;
  /** A validated authored heading identity, retained separately from its visible text. */
  headingId?: string;
  url?: string;
  alt?: string;
  ordered?: boolean;
  checked?: boolean | null;
  lang?: string;
  /** Where the node starts in the text (the parser's; extensions keep it on the nodes they make). */
  position?: { start?: { offset?: number } };
}
/**
 * An optional addition to the renderer. `transform` returns a new tree before it is drawn (it
 * must not change the tree it is given); `nodes` draws node types the renderer does not know,
 * given the node, its drawn children and its React key. Built-in node types keep their own
 * drawing and cannot be overridden.
 */
export interface MarkdownExtension {
  transform?: (tree: MarkdownNode) => MarkdownNode;
  nodes?: Record<
    string,
    (node: MarkdownNode, children: ReactNode, key: number) => ReactNode
  >;
  /**
   * DG-372 (RS-33 contract 3, section 1): the element a `#` heading is drawn as, the deeper
   * levels following it (at most h6). Without it `#` is an h3 (the page's h1 and h2 are the
   * app's own); the Web presentation's layout sets 2, and the last extension that sets it wins.
   * Markdown drawn inside another (an included documentation part, a catalog card) that sets
   * none keeps the base of the Markdown around it (DG-410).
   */
  headingBase?: 2 | 3;
}

/** DG-410: the heading base of the Markdown being drawn, for Markdown nested inside it. */
const HeadingBaseContext = createContext<2 | 3>(3);

/** Native print keeps authored identities; ordinary reading draws no heading identifiers. */
export const PrintHeadingIdentityContext = createContext(false);

/**
 * The heading an in-page `#anchor` link scrolls to: the first body heading of `scope` whose text,
 * slugged, is `anchor`. Body headings run from `h{headingBase}` to h6, so the Web presentation
 * (`headingBase` 2, chapters drawn as h2, DG-372) finds its chapters and the Pages view and the
 * PDF (h3 to h6) search what they always did.
 */
export function anchorHeading(
  scope: ParentNode | null,
  anchor: string,
  headingBase: 2 | 3 = 3,
): Element | undefined {
  const levels = [2, 3, 4, 5, 6].filter((level) => level >= headingBase);
  return Array.from(
    scope?.querySelectorAll(levels.map((level) => `h${level}`).join(",")) ?? [],
  ).find(
    (item) =>
      item.textContent
        ?.toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, "")
        .trim()
        .replace(/\s+/g, "-") === anchor,
  );
}

/** How an extension draws a node type the renderer does not know. */
type NodeRenderer = NonNullable<MarkdownExtension["nodes"]>[string];

const NO_NODES: ReadonlyMap<string, NodeRenderer> = new Map();

function render(
  node: MarkdownNode,
  key: number,
  nodes: ReadonlyMap<string, NodeRenderer> = NO_NODES,
  headingBase: 2 | 3 = 3,
  printHeadingIdentity = false,
): ReactNode {
  const children = node.children?.map((child, index) =>
    render(child, index, nodes, headingBase, printHeadingIdentity),
  );
  switch (node.type) {
    case "root":
      return children;
    case "text":
      return node.value;
    case "paragraph":
      return <ProseText key={key}>{children}</ProseText>;
    case "heading":
      return (
        <ProseHeading
          key={key}
          data-document-heading={
            printHeadingIdentity ? node.headingId : undefined
          }
          level={
            Math.min(6, (node.depth ?? 1) + headingBase - 1) as
              2 | 3 | 4 | 5 | 6
          }
        >
          {children}
        </ProseHeading>
      );
    case "strong":
      return <strong key={key}>{children}</strong>;
    case "emphasis":
      return <em key={key}>{children}</em>;
    case "delete":
      return <del key={key}>{children}</del>;
    case "inlineCode":
      return <ProseInlineCode key={key}>{node.value}</ProseInlineCode>;
    case "code":
      // Owner report 2026-10-21: a long line wraps, as on paper, rather than running off the
      // page (the paged view and the PDF cannot scroll it); a word longer than the line breaks.
      return (
        <pre
          key={key}
          data-slot="documentation-code"
          className="whitespace-pre-wrap rounded-lg border border-border bg-surface-muted p-4 text-code [overflow-wrap:anywhere]"
        >
          <code>{node.value}</code>
        </pre>
      );
    case "blockquote":
      return <ProseBlockquote key={key}>{children}</ProseBlockquote>;
    case "list":
      return (
        <ProseList key={key} ordered={node.ordered}>
          {children}
        </ProseList>
      );
    case "listItem":
      // A task item (owner report 2026-10-18): its mark takes the bullet's place and sits on
      // the first line of its text, which is a paragraph of its own.
      if (node.checked != null)
        return (
          <ProseListItem
            key={key}
            data-task={node.checked ? "done" : "open"}
            className="-ms-6 flex list-none items-baseline gap-2"
          >
            <span
              role="img"
              aria-label={node.checked ? "Completed" : "Incomplete"}
              className="w-4 shrink-0 text-center text-muted-foreground"
            >
              {node.checked ? "✓" : "○"}
            </span>
            <div className="min-w-0 flex-1">{children}</div>
          </ProseListItem>
        );
      return <ProseListItem key={key}>{children}</ProseListItem>;
    case "link":
      // DG-283: an Atlas or outside address is the link layer's (in-window Atlas tab, icon,
      // card); an in-page anchor keeps scrolling to its heading here.
      if (node.url && isLayerLink(node.url))
        return (
          <SurfaceLink key={key} href={node.url}>
            {children}
          </SurfaceLink>
        );
      return node.url && /^(https?:\/\/|mailto:|#)/i.test(node.url) ? (
        <ProseLink
          key={key}
          href={node.url}
          onClick={
            node.url.startsWith("#")
              ? (event) => {
                  event.preventDefault();
                  let anchor: string;
                  try {
                    anchor = decodeURIComponent(node.url!.slice(1));
                  } catch {
                    return;
                  }
                  const scope = event.currentTarget.closest(
                    '[data-slot="documentation-prose"]',
                  );
                  const heading = anchorHeading(scope, anchor, headingBase);
                  heading?.scrollIntoView({ block: "nearest" });
                }
              : undefined
          }
        >
          {children}
        </ProseLink>
      ) : (
        <span key={key}>{children}</span>
      );
    case "thematicBreak":
      return <Separator key={key} />;
    case "break":
      return <br key={key} />;
    case "table":
      return (
        <DocumentTable key={key}>
          <TableHeader>
            <TableRow>
              {node.children?.[0]?.children?.map((cell, i) => (
                <TableHead key={i}>
                  {cell.children?.map((child, k) =>
                    render(child, k, nodes, headingBase),
                  )}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {node.children?.slice(1).map((row, i) => (
              <TableRow key={i}>
                {row.children?.map((cell, j) => (
                  <TableCell key={j}>
                    {cell.children?.map((child, k) =>
                      render(child, k, nodes, headingBase),
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </DocumentTable>
      );
    case "html":
      return (
        <Text key={key} className="whitespace-pre-wrap break-words">
          {node.value}
        </Text>
      );
    case "image":
      return (
        <Text key={key} tone="muted">
          {node.alt || "Image reference"}
        </Text>
      );
    case "yaml":
      return null;
    default: {
      // An extension draws a node type the renderer does not know (never a built-in one).
      const custom = nodes.get(node.type);
      if (custom) return custom(node, children, key);
      return children ?? node.value ?? null;
    }
  }
}
/**
 * DG-139 (finding F1 of the sanitisation review): how deep the drawn tree may nest. Content nested
 * deeper is drawn as its plain text, so a document nested thousands of levels deep (2,000 `>`
 * overflowed the stack while drawing) still draws; ordinary documents never come near it.
 */
export const MAX_MARKDOWN_DEPTH = 100;

/** The text under `node` in document order, read without recursion. */
function plainText(node: MarkdownNode): string {
  const parts: string[] = [];
  const stack: MarkdownNode[] = [node];
  while (stack.length > 0) {
    const next = stack.pop() as MarkdownNode;
    if (typeof next.value === "string") parts.push(next.value);
    const children = next.children ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const child = children[i];
      if (child) stack.push(child);
    }
  }
  return parts.join(" ");
}

/**
 * A copy of `tree` with each node at the depth cap replaced by its plain text, built without
 * recursion and without changing `tree`. A list or table is replaced one or two levels earlier,
 * so its items, rows and cells never hold bare text.
 */
function capDepth(tree: MarkdownNode): MarkdownNode {
  const top = tree.children ? { ...tree, children: [...tree.children] } : tree;
  const stack: [MarkdownNode, number][] = [[top, 0]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop() as [MarkdownNode, number];
    const children = node.children ?? [];
    const at = depth + 1;
    for (const [i, child] of children.entries()) {
      if (!child.children) continue;
      const flat =
        at >= MAX_MARKDOWN_DEPTH ||
        (child.type === "list" && at >= MAX_MARKDOWN_DEPTH - 1) ||
        (child.type === "table" && at >= MAX_MARKDOWN_DEPTH - 2);
      if (flat) {
        children[i] = { type: "text", value: plainText(child) };
      } else {
        const copy = { ...child, children: [...child.children] };
        children[i] = copy;
        stack.push([copy, at]);
      }
    }
  }
  return top;
}

/** The parsed text, capped; its paragraphs as plain text when the parser itself gives up. */
function parseCapped(text: string): MarkdownNode {
  try {
    return capDepth(parseMarkdown(text) as unknown as MarkdownNode);
  } catch {
    // The library's parser overflows the stack on very deep nesting (10,000 `>`).
    return {
      type: "root",
      children: text
        .split(/\n[ \t]*\r?\n/)
        .filter((block) => block.trim() !== "")
        .map((block) => ({
          type: "paragraph",
          children: [{ type: "text", value: block }],
        })),
    };
  }
}

/**
 * `extensions` (optional) apply their `transform`s in order to the parsed tree and add their
 * `nodes` (a later extension's renderer wins for the same type). Without extensions the output
 * is exactly the plain renderer's. Pass a stable array: a new one re-parses the text.
 */
export function DocumentationMarkdown({
  text,
  extensions,
  variant,
}: {
  text: string;
  extensions?: readonly MarkdownExtension[];
  /** A document's body: its headings take the document scale (index.css). */
  variant?: "document";
}) {
  const around = useContext(HeadingBaseContext);
  const printHeadingIdentity = useContext(PrintHeadingIdentityContext);
  const { tree, nodes, headingBase } = useMemo(() => {
    let tree = parseCapped(text);
    if (!extensions?.length)
      return { tree, nodes: NO_NODES, headingBase: around };
    const nodes = new Map<string, NodeRenderer>();
    let headingBase: 2 | 3 = around;
    for (const extension of extensions) {
      if (extension.transform) tree = extension.transform(tree);
      for (const [type, draw] of Object.entries(extension.nodes ?? {}))
        nodes.set(type, draw);
      if (extension.headingBase) headingBase = extension.headingBase;
    }
    // A transform can nest again (blocks that the Atlas grammar keeps open), so cap once more.
    return { tree: capDepth(tree), nodes, headingBase };
  }, [text, extensions, around]);
  return (
    <div
      data-slot="documentation-prose"
      data-variant={variant}
      className="flex min-w-0 flex-col gap-4 break-words [&_table]:min-w-0 [&_p]:leading-relaxed"
    >
      <HeadingBaseContext.Provider value={headingBase}>
        {render(tree, 0, nodes, headingBase, printHeadingIdentity)}
      </HeadingBaseContext.Provider>
    </div>
  );
}
