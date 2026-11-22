/**
 * DG-247: a document body as the blocks the Web layout places (RS-20 contract §5). Directives
 * come from the grammar (`parseDocumentBody`), the Markdown between them from the Markdown
 * parser, so a block's `offset` is where it starts in the text, which is how the renderer finds
 * the node it wraps. Each block carries the attributes, measured facts and marks the role
 * table's conditions read.
 */
import { parseMarkdown } from "@elabs-ai/components-editor/markdown/parse";
import {
  HERO_VARIANTS,
  documentBodyStart,
  parseBlockCsv,
  parseDocumentBody,
  splitChartBody,
  wordCount,
} from "../../../server/managed/document-references.mjs";
import { heroVariantOf } from "../../../server/managed/document-kinds.mjs";
import { readFrontMatter } from "../document-front-matter";
import { bandForm } from "./band-form";
import {
  directoryForm,
  type DirectoryForm,
  type DirectoryNode,
} from "./directory";

/** One block of the body: a directive or a top-level Markdown node, with its own blocks. */
export interface WebBlock {
  /** `name#n` (n counts that name in document order), or `heading <id>` for a heading with an id. */
  id: string;
  /** The directive name or the Markdown node type. */
  role: string;
  /** Where the block starts in the text. */
  offset: number;
  attributes: Record<string, string>;
  /** Measured facts the role table compares: `cols`, `avgCell`, `series`, `categories`, `words`,
   * and (DG-377) a directory's or routes block's `rows`. */
  facts: Record<string, number>;
  /** Words the role table and the renderer read: `inside full`, `main`, `heroDek`, `opener`,
   * (DG-377) `directory`, `routes`, … */
  marks: string[];
  children: WebBlock[];
}

/** The parsed body as the Web layout reads it. */
export interface WebBody {
  blocks: WebBlock[];
  /** The chapter level of contract §3, or null when the body has no heading that counts. */
  chapterLevel: number | null;
  /** DG-249 (contract §2 P2): the body has no main hero; one is drawn from the front matter. */
  heroSynthesised: boolean;
  /** That hero as a block of its own (`SYNTHESISED_HERO`, no text: offset -1), placed before
   * `blocks`; null when the body has its own main hero. */
  synthesisedHero: WebBlock | null;
}

/** DG-249: the id of the main hero drawn from the front matter. */
export const SYNTHESISED_HERO = "hero#main";

interface Directive {
  name: string;
  container: boolean;
  parent?: number;
  /** DG-249: a hero's position (contract §2 P1). */
  heroOf?: "document" | number | null;
  attributes: Record<string, string>;
  range: [number, number];
  bodyRange?: [number, number];
}

interface Heading {
  level: number;
  id?: string;
  range: [number, number];
  parent?: number;
}

interface MdNode {
  type: string;
  value?: string;
  depth?: number;
  children?: MdNode[];
  position?: { start?: { offset?: number } };
}

/** The directives a figure-only column may hold (contract §3, spike R5). */
const FIGURES = new Set(["diagram", "image", "story", "element"]);

/** Containers whose headings never set the chapter level (contract §3). */
const NOT_CHAPTER = new Set(["faq", "hero", "quote", "callout", "feature"]);

function plainText(node: MdNode): string {
  if (typeof node.value === "string") return node.value;
  return (node.children ?? []).map(plainText).join("");
}

/** Contract §5 `avgCell`: the mean, over the content columns (every column but the first, the
 * row labels, when there are two or more), of each column's longest cell, in characters. */
function tableFacts(node: MdNode): Record<string, number> {
  const rows = (node.children ?? []).map((row) =>
    (row.children ?? []).map((cell) => plainText(cell).trim().length),
  );
  const cols = Math.max(0, ...rows.map((row) => row.length));
  const first = cols > 1 ? 1 : 0;
  let sum = 0;
  for (let c = first; c < cols; c += 1)
    sum += Math.max(0, ...rows.map((row) => row[c] ?? 0));
  return { cols, avgCell: cols > first ? sum / (cols - first) : 0 };
}

function csvFacts(name: string, body: string): Record<string, number> {
  const csv = name === "chart" ? splitChartBody(body).csv : body;
  const { header, rows } = parseBlockCsv(csv) as {
    header: string[] | null;
    rows: string[][];
  };
  const cols = header?.length ?? 0;
  return name === "chart"
    ? { cols, series: Math.max(0, cols - 1), categories: rows.length }
    : { cols };
}

/** Reads `text` (a whole document, front matter included) into the blocks the layout places. */
export function readWebBody(text: string): WebBody {
  return readBody(text);
}

/**
 * DG-377: the directory and routes blocks of `text` with their rows and cards, by where each
 * starts in the text (the offset of its `WebBlock`, which carries the `directory` or `routes`
 * mark).
 */
export function readWebDirectories(
  text: string,
): ReadonlyMap<number, DirectoryForm> {
  const shapes = new Map<number, DirectoryForm>();
  readBody(text, { shapes });
  return shapes;
}

/**
 * DG-377: every Markdown table of `text` as its cells' words, row by row (the header first), by
 * where it starts in the text.
 */
export function readWebTables(text: string): ReadonlyMap<number, string[][]> {
  const tables = new Map<number, string[][]>();
  readBody(text, { tables });
  return tables;
}

interface Collect {
  shapes?: Map<number, DirectoryForm>;
  tables?: Map<number, string[][]>;
}

function readBody(text: string, collect: Collect = {}): WebBody {
  const { shapes, tables } = collect;
  const bodyStart = documentBodyStart(text);
  const model = parseDocumentBody(text, bodyStart) as {
    directives: Directive[];
    headings: Heading[];
    heroSynthesised: boolean;
  };
  const { directives, headings, heroSynthesised } = model;
  const frontMatter = readFrontMatter(text).value;
  const headingAt = new Map(headings.map((h) => [h.range[0], h]));
  const counts = new Map<string, number>();
  const nextId = (role: string) => {
    const n = counts.get(role) ?? 0;
    counts.set(role, n + 1);
    return `${role}#${n}`;
  };
  // Ids count each name in document order, so number the directives first, then the Markdown.
  const directiveIds = directives.map((d) => nextId(d.name));
  const childrenOf = new Map<number | undefined, number[]>();
  directives.forEach((d, i) => {
    const list = childrenOf.get(d.parent) ?? [];
    list.push(i);
    childrenOf.set(d.parent, list);
  });

  const markdownBlocks = (from: number, to: number): WebBlock[] => {
    const slice = text.slice(from, to);
    if (!slice.trim()) return [];
    const tree = parseMarkdown(slice) as unknown as MdNode;
    const out: WebBlock[] = [];
    for (const node of tree.children ?? []) {
      if (node.type === "yaml" || node.type === "definition") continue;
      const offset = from + (node.position?.start?.offset ?? 0);
      const heading = node.type === "heading" ? headingAt.get(offset) : null;
      // DG-377 (RS-33 contract 4 section 2): a directory or routes list or table is marked so,
      // with its row or card count.
      const shape =
        node.type === "list" || node.type === "table"
          ? directoryForm(node as DirectoryNode)
          : null;
      if (shape && (shape.form === "directory" || shape.form === "routes"))
        shapes?.set(offset, shape);
      if (node.type === "table")
        tables?.set(
          offset,
          (node.children ?? []).map((row) =>
            (row.children ?? []).map((cell) => plainText(cell).trim()),
          ),
        );
      const hub =
        shape?.form === "directory"
          ? { mark: "directory", rows: shape.rows.length }
          : shape?.form === "routes"
            ? { mark: "routes", rows: shape.cards.length }
            : null;
      const facts =
        node.type === "table"
          ? tableFacts(node)
          : node.type === "heading"
            ? { level: node.depth ?? 1 }
            : {};
      out.push({
        id: heading?.id ? `heading ${heading.id}` : "",
        role: node.type,
        offset,
        attributes: {},
        facts: hub ? { ...facts, rows: hub.rows } : facts,
        marks: hub ? [hub.mark] : [],
        children: [],
      });
    }
    return out;
  };

  const blocksIn = (
    from: number,
    to: number,
    parent: number | undefined,
  ): WebBlock[] => {
    const out: WebBlock[] = [];
    let at = from;
    for (const index of childrenOf.get(parent) ?? []) {
      const d = directives[index]!;
      out.push(...markdownBlocks(at, d.range[0]));
      const body = d.bodyRange;
      const facts =
        (d.name === "chart" || d.name === "datatable") && body
          ? csvFacts(d.name, text.slice(body[0], body[1]))
          : (d.name === "aside" || d.name === "band") && body
            ? { words: wordCount(text.slice(body[0], body[1])) }
            : {};
      out.push({
        id: directiveIds[index]!,
        role: d.name,
        offset: d.range[0],
        attributes: d.attributes ?? {},
        // A sub hero knows where its heading starts: the renderer draws the heading inside it.
        facts:
          typeof d.heroOf === "number"
            ? { ...facts, heading: headings[d.heroOf]!.range[0] }
            : facts,
        marks: d.heroOf === undefined ? [] : [heroPosition(d.heroOf)],
        children: body ? blocksIn(body[0], body[1], index) : [],
      });
      at = d.range[1];
    }
    out.push(...markdownBlocks(at, to));
    return out;
  };

  const blocks = blocksIn(bodyStart, text.length, undefined);
  const synthesisedHero: WebBlock | null = heroSynthesised
    ? {
        id: SYNTHESISED_HERO,
        role: "hero",
        offset: -1,
        attributes: {},
        facts: {},
        marks: ["main", "synthesised", heroVariantOf(frontMatter)],
        children: [],
      }
    : null;
  // Markdown blocks are numbered after the directives, in document order.
  const number = (list: WebBlock[]) => {
    for (const block of list) {
      if (!block.id) block.id = nextId(block.role);
      number(block.children);
    }
  };
  number(blocks);
  mark(blocks, frontMatter);
  return {
    blocks,
    chapterLevel: chapterLevel(blocks),
    heroSynthesised,
    synthesisedHero,
  };
}

const HERO_ITEMS: readonly string[] = HERO_VARIANTS;

/** DG-249: the mark of a hero's position; a standalone hero is drawn as a sub hero. */
const heroPosition = (heroOf: "document" | number | null) =>
  heroOf === "document" ? "main" : "sub";

/**
 * DG-249: the variant a hero is drawn with. A main hero takes its written variant, else the
 * front matter's `hero`, else its kind's default (`heroVariantOf`); a sub hero split or plain.
 * A variant its position does not take falls back.
 */
function heroVariant(
  block: WebBlock,
  frontMatter: Record<string, unknown> | null,
): string {
  const written = block.attributes.variant;
  if (block.marks.includes("main"))
    return heroVariantOf(
      frontMatter,
      written && HERO_ITEMS.includes(written) ? written : undefined,
    );
  return written === "plain" ? "plain" : "split";
}

const isFigureOnly = (column: WebBlock) =>
  column.children.length > 0 &&
  column.children.every((child) => FIGURES.has(child.role));

/** The marks the role table and the renderer read (contract §2 P3, P4 and spike R5). */
function mark(blocks: WebBlock[], frontMatter: Record<string, unknown> | null) {
  const inFlow = blocks.filter((b) => b.role !== "decoration");
  const first = inFlow[0];
  const mainHero = first?.marks.includes("main") ? first : null;
  const opening = mainHero ? inFlow[1] : first;
  const visit = (list: WebBlock[]) => {
    for (const block of list) {
      if (block.role === "hero")
        block.marks.push(heroVariant(block, frontMatter));
      visit(block.children);
    }
  };
  visit(blocks);
  for (const block of blocks) {
    if (block.role === "band") {
      if (
        block === opening &&
        block.children.some((child) => child.role === "lead")
      )
        block.marks.push("heroDek");
      const content = block.children.filter((c) => c.role !== "decoration");
      if (content[0]?.role === "heading") block.marks.push("opener");
      // DG-376 (RS-33 D8): a band over 120 words is drawn as a tinted section on the wide track.
      if (
        bandForm({
          words: block.facts.words ?? 0,
          opener: block.marks.includes("opener"),
          heroDek: block.marks.includes("heroDek"),
        }).form === "tinted"
      )
        block.marks.push("long");
      // DG-249: what the band prints with (contract §7).
      if (block.children.some((c) => c.role === "decoration"))
        block.marks.push("decorated");
      if (
        block.attributes.image ||
        block.children.some(
          (c) => c.role === "image" && c.attributes.background === "true",
        )
      )
        block.marks.push("image");
    }
    if (
      block.role === "columns" &&
      block.children.some((c) => c.role === "column" && isFigureOnly(c))
    )
      block.marks.push("figureFirst");
  }
}

/** Contract §3: the least heading level, leaving out headings that never open a chapter. */
function chapterLevel(blocks: WebBlock[]): number | null {
  let least: number | null = null;
  const visit = (list: WebBlock[]) => {
    for (const block of list) {
      if (block.role === "heading") {
        const level = block.facts.level ?? 1;
        least = least === null ? level : Math.min(least, level);
      }
      if (NOT_CHAPTER.has(block.role)) continue;
      if (block.role === "columns" && block.marks.includes("figureFirst"))
        continue;
      visit(block.children);
    }
  };
  visit(blocks);
  return least;
}
