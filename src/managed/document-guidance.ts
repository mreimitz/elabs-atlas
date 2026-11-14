/**
 * DG-140 D3: guidance blocks (`:::guidance` container directives) of a parsed Markdown document.
 * A section is the run of root children from one heading (any depth) to the next; the preamble before
 * the first heading is a section too. A guidance block shows only while its section has no content of
 * its own: content is any root child other than headings, guidance blocks and the front matter node.
 * A guidance container that lost its closing `:::` line, or that spans a heading, is read as
 * ordinary content (its children take its place), so a missing fence never hides or boxes the
 * headings and text after it.
 */
interface MdPoint {
  line?: number;
  column?: number;
  offset?: number;
}

export interface MdNode {
  type: string;
  name?: string;
  children?: MdNode[];
  position?: { start: MdPoint; end: MdPoint };
  [key: string]: unknown;
}

export interface GuidanceBlockInfo {
  start: number;
  end: number;
  sectionHasContent: boolean;
}

const isGuidance = (n: MdNode) =>
  n.type === "containerDirective" && n.name === "guidance";
const isContent = (n: MdNode) =>
  n.type !== "heading" && n.type !== "yaml" && !isGuidance(n);

/**
 * Whether a guidance container is missing its closing `:::` line. The parser then runs it to the end
 * of the file, or to the closing fence of a container nested in it, which it cuts off on that line.
 * A closed one ends with its own fence on a line of its own: below its opening line and below its
 * last child, at column 4 or later (a fence is at least three colons).
 */
function isUnclosed(node: MdNode, root: MdNode): boolean {
  const start = node.position?.start;
  const end = node.position?.end;
  const lastLine = node.children?.at(-1)?.position?.end.line;
  if (end?.line !== undefined && lastLine === end.line) return true;
  const fileEnd = root.position?.end.offset;
  if (end?.offset === undefined || fileEnd === undefined) return false;
  if (end.offset < fileEnd) return false;
  if (end.column !== undefined && end.column < 4) return true;
  return start?.line !== undefined && start.line === end.line;
}

/** A guidance block sits inside one section; one that spans a heading or runs on is content. */
const readsAsContent = (node: MdNode, root: MdNode) =>
  isGuidance(node) &&
  (isUnclosed(node, root) ||
    (node.children ?? []).some((c) => c.type === "heading"));

/** The root's children, each guidance container read as content replaced by its children. */
function rootChildren(tree: MdNode): MdNode[] {
  const flat = (nodes: MdNode[]): MdNode[] =>
    nodes.flatMap((n) =>
      readsAsContent(n, tree) ? flat(n.children ?? []) : [n],
    );
  return flat(tree.children ?? []);
}

/** The root's children grouped into sections. */
function sectionsOf(tree: MdNode): MdNode[][] {
  const sections: MdNode[][] = [[]];
  for (const child of rootChildren(tree)) {
    if (child.type === "heading") sections.push([child]);
    else sections[sections.length - 1]?.push(child);
  }
  return sections;
}

export function guidanceBlocks(tree: MdNode): GuidanceBlockInfo[] {
  const out: GuidanceBlockInfo[] = [];
  for (const section of sectionsOf(tree)) {
    const sectionHasContent = section.some(isContent);
    for (const node of section)
      if (isGuidance(node))
        out.push({
          start: node.position?.start.offset ?? 0,
          end: node.position?.end.offset ?? 0,
          sectionHasContent,
        });
  }
  return out;
}

/**
 * A new tree: guidance of sections with content is removed; the rest becomes an `atlasGuidance` node
 * for the renderer. Guidance deeper than the root is left alone. The input is not changed.
 */
export function presentGuidance(tree: MdNode): MdNode {
  const children: MdNode[] = [];
  for (const section of sectionsOf(tree)) {
    const hasContent = section.some(isContent);
    for (const node of section) {
      if (!isGuidance(node)) children.push(node);
      else if (!hasContent)
        children.push({
          type: "atlasGuidance",
          children: node.children,
          position: node.position,
        });
    }
  }
  return { ...tree, children };
}
