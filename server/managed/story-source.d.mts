/** Types of story-source.mjs: the presentation source grammar and save-time id pass (DG-221). */

export const PRESENTATION_ID: RegExp;
export const ID_PREFIXES: Readonly<{
  slide: "s-";
  box: "b-";
  embed: "e-";
  heading: "h-";
  primitive: "p-";
}>;
export const EMBED_LEAVES: readonly string[];
export const EMBED_CONTAINERS: readonly string[];

export interface PresentationAttribute {
  key: string;
  value: string;
  valueRange: [start: number, end: number];
  at: number;
}
export interface PresentationAttributes {
  id: string | null;
  idRange: [start: number, end: number] | null;
  classes: string[];
  attributes: PresentationAttribute[];
  problems: { message: string; at: number }[];
}
export function parseAttributes(
  source: string,
  offset?: number,
): PresentationAttributes;

export interface PresentationTextLine {
  text: string;
  line: number;
  start: number;
}
export type PresentationSourceNode =
  | (PresentationAttributes & {
      type: "directive";
      form: "leaf" | "container";
      name: string;
      line: number;
      column: number;
      braceRange: [start: number, end: number] | null;
      nameEnd: number;
      children: PresentationSourceNode[];
      closed: boolean;
    })
  | { type: "text"; fenced: boolean; lines: PresentationTextLine[] }
  | {
      type: "heading";
      depth: number;
      text: string;
      line: number;
      id: string | null;
      idRange: [start: number, end: number] | null;
      textEnd: number;
    };

export interface PresentationSourceSlide {
  index: number;
  line: number;
  firstLineStart: number;
  header:
    | (PresentationAttributes & {
        line: number;
        braceRange: [start: number, end: number] | null;
        nameEnd: number;
      })
    | null;
  attributes: PresentationAttributes;
  title: Extract<PresentationSourceNode, { type: "heading" }> | null;
  subtitle: Extract<PresentationSourceNode, { type: "heading" }> | null;
  regions: {
    name: string | null;
    explicit: boolean;
    line: number;
    nodes: PresentationSourceNode[];
  }[];
  notes: { text: string; line: number } | null;
  unclosed: PresentationSourceNode[];
  strayCloses: number[];
  /** The line of the first container nested deeper than `MAX_CONTAINER_DEPTH`. */
  tooDeep?: number;
}

export const MAX_CONTAINER_DEPTH: number;

export function parsePresentation(text: string): {
  frontMatter: {
    data: Record<string, unknown> | null;
    errors: string[];
    line: number;
  } | null;
  slides: PresentationSourceSlide[];
  problems: { message: string; line: number }[];
};
export function walkSlide(
  slide: PresentationSourceSlide,
): Generator<PresentationSourceNode>;
export function presentationIdsOf(text: string): string[];
/** A deterministic `randomId(length)` for `addPresentationIds`, seeded by `seed`. */
export function seededRandomId(seed: string): (length: number) => string;
export function addPresentationIds(
  text: string,
  options?: { randomId?: (length: number) => string; reserved?: string[] },
): {
  text: string;
  added: {
    kind: "slide" | "box" | "embed" | "heading" | "primitive";
    id: string;
    line: number;
  }[];
};
