/** DG-144 steps 4 and 5: a Markdown document flattened into one Markdown text, includes expanded (pure). */

import type { IncludeReadTarget } from "./document-includes.mjs";
import type { BoardScope } from "../../src/spec/whiteboard-embed-scope.mjs";

export const FLATTEN_BUDGET_BYTES: number;
export const FLATTEN_READ_BUDGET_BYTES: number;
export const READABLE_STATUSES: readonly ["published", "draft", "withdrawn"];
export const FLATTEN_NOTES: Readonly<{
  unavailable: string;
  cycle: string;
  "too-deep": string;
  "over-budget": string;
  "missing-section": string;
  unbalanced: string;
  include: string;
  truncated: string;
}>;
/** DG-296: a story part's scene restricted for the person (no title, kind or id). */
export const FLATTEN_SCENE_PLACEHOLDER: string;
/** DG-296: the note of a story part's scene the person may not read, by its placeholder status. */
export function flattenSceneNote(status: string): string;
/** DG-540: the note of a scoped board embed whose part is no longer on the board. */
export const FLATTEN_BOARD_SCOPE_GONE: string;
export const FLATTEN_LIMITS: Readonly<{
  elements: number;
  flows: number;
  steps: number;
  targets: number;
  label: number;
  text: number;
  documentation: number;
}>;

/** The part a reference table names (`DocumentReferences`' `target`). */
export interface FlattenTarget {
  documentId: string;
  kind?: string;
  title?: string;
  revisionId: string;
  publicationId?: string | null;
  changedSinceApproval?: boolean;
}

/** One entry of the resolver's reference table, as far as flattening reads it. */
export interface FlattenTableEntry {
  directive: number;
  name: string;
  reference: string;
  status: string;
  target?: FlattenTarget;
  embeds?: FlattenTableEntry[];
  /** DG-224, DG-288: a `::scene` or `::section` part's scenes, as listed for this person. */
  scenes?: FlattenScene[];
  /** DG-224: how many more scenes a `::section` part has past the listed ones. */
  moreScenes?: number;
  /** DG-540: a scoped `::whiteboard`'s scope as written and whether its revision still has it. */
  scope?: { value: string; found: boolean };
}

/**
 * One scene of a story part as the resolver lists it (`server/managed/story-parts.mjs`):
 * a readable scene (`status: "ok"`) or the DG-288 placeholder (any other status: no
 * title, only the story author's fallback).
 */
export interface FlattenScene {
  id: string;
  status: string;
  type?: string;
  title?: string;
  documentId?: string;
  revisionId?: string;
  publicationId?: string | null;
  revisionKind?: string;
  fallback?: string;
}

/** DG-296: a story text's digest (`digestStory`); `story` tells it from a diagram's. */
export interface StoryDigest {
  ok: true;
  story: true;
  title?: string;
  scenes: {
    id: string;
    type: string;
    title?: string;
    /** A slide's words: subtitle, content headings and text; never presenter notes. */
    text?: string;
    explanation?: string;
    fallback?: string;
    caption?: string;
    alt?: string;
  }[];
}

export interface FlattenReferences {
  embeds?: FlattenTableEntry[];
}

export type FlattenNoteKey = keyof typeof FLATTEN_NOTES;

export interface FlattenSlot {
  /** The expanded text this slot replaces: `[start, end)`. */
  span: [number, number];
  /** The level of the heading above the directive in the expanded text (0: none). */
  under: number;
  directive: {
    name: string;
    /** As written; an include's note keeps only `internal: "true"` (DG-141). */
    attributes: Record<string, string>;
    fragment: {
      step?: string;
      node?: string;
      section?: string;
      part?: string;
      /** DG-540: a `::whiteboard`'s scope (`readBoardScopeAttribute`). */
      scope?: BoardScope;
    };
  };
  /** A container's body as written (the override text). */
  body?: string;
  /**
   * DG-141: true when the directive is internal text as the text holding it
   * parses it (inside an `:::internal` block, or written `internal=true`).
   */
  internal?: true;
  state: "part" | "catalog" | "note";
  status?: string;
  target?: FlattenTarget;
  key?: string;
  /** A catalog card's entry name. */
  name?: string;
  note?: FlattenNoteKey;
  /** DG-296: a story part's scenes (`FlattenTableEntry.scenes`). */
  scenes?: FlattenScene[];
  moreScenes?: number;
  /** DG-540: a scoped `::whiteboard`'s `FlattenTableEntry.scope`. */
  scope?: { value: string; found: boolean };
}

export interface FlattenPlan {
  /** The root with its includes expanded; the slots' spans hold replacement marks. */
  text: string;
  slots: FlattenSlot[];
  /** An include budget of this flattening (not the table's) left a part out. */
  truncated?: boolean;
  /**
   * DG-141: each included stretch's `[start, end)` in `text`, outer before
   * inner; `internal` when it is internal text (its include, or an enclosing
   * one, is internal, or it is a section of internal text).
   */
  sources?: FlattenSource[];
}

export interface FlattenSource {
  span: [number, number];
  internal: boolean;
  /** The included document's depth (1 under the root). */
  depth: number;
}

/**
 * An included document's text read as the person, or anything else when
 * refused. A throw is a failure: planFlatten rejects with the first one.
 */
export type FlattenPartReader = (
  target: IncludeReadTarget,
) => Promise<string | null | undefined> | string | null | undefined;

export interface DiagramDigest {
  ok: true;
  title?: string;
  kind?: string;
  summary?: string;
  elements: {
    id: string;
    label?: string;
    type?: string;
    subtitle?: string;
    description?: string;
    ref?: string;
  }[];
  flows: { from: string; to: string; label?: string }[];
  steps: { id?: string; title?: string; text?: string; targets: string[] }[];
}

/** DG-261: a project file's digest (`digestProject`); `project` tells it from a diagram's. */
export interface ProjectDigest {
  ok: true;
  project: true;
  name?: string;
  type?: string;
  stage?: string;
  summary?: string;
  /** The logo, `ws/<id>` of an Image asset; nothing here reads it. */
  image?: string;
}

/** DG-258: a product file's digest (`digestProduct`); `product` tells it from a diagram's. */
export interface ProductDigest {
  ok: true;
  product: true;
  name?: string;
  summary?: string;
  /**
   * `defaults.icon` when it is `ws/<id>` of an Image asset (a DG-311 catalog entry icon is not
   * carried); nothing here reads it.
   */
  icon?: string;
}

export interface CatalogCardEntry {
  name: string;
  label?: string;
  part?: boolean;
  kind?: string;
  capability?: string;
  description?: string;
  documentation?: string;
  vendor?: string;
  slug?: string;
}

export function partKey(target: FlattenTarget): string;
export function inlineText(text: unknown, max?: number): string;
export function quotedText(text: unknown, max?: number): string;
export function digestDiagram(text: unknown): DiagramDigest | { ok: false };
export function digestStory(
  text: unknown,
): StoryDigest | { ok: false; story: true };
export function digestProject(
  text: unknown,
): ProjectDigest | { ok: false; project: true };
/** DG-261: the Markdown line of a `::project` slot. */
export function projectLine(
  slot: FlattenSlot,
  digest: ProjectDigest | { ok: false } | undefined,
): string;
export function digestProduct(
  text: unknown,
): ProductDigest | { ok: false; product: true };
/** DG-258: the Markdown line of a `::product` slot. */
export function productLine(
  slot: FlattenSlot,
  digest: ProductDigest | { ok: false } | undefined,
): string;
export function neutralizeIncluded(text: string): string;
export function planFlatten(
  text: string,
  references: FlattenReferences | null | undefined,
  options?: {
    readPart?: FlattenPartReader | null;
    /** The root's own id: an include of it below is a cycle. */
    documentId?: string | null;
    /**
     * DG-557: the target of a chart whose source came with the text holding
     * the directive (`convertedCharts`), else null. `reference` is as written;
     * `source` is the included document, null for the root.
     */
    givenChart?:
      | ((
          reference: string,
          source: IncludeReadTarget | null,
        ) => FlattenTarget | null)
      | null;
  },
): Promise<FlattenPlan>;
/** DG-540: a whiteboard figure as the Markdown export writes it; never any board text. */
export function whiteboardBlock(slot: FlattenSlot): string;
export function partsToRead(
  plan: FlattenPlan,
): { key: string; target: FlattenTarget }[];
export function catalogLookup(
  entries: unknown,
): (name: string) => CatalogCardEntry | undefined;
export function catalogKey(name: string): string;
export type CatalogLookupFn = (name: string) => CatalogCardEntry | undefined;
export function readPlan(
  plan: FlattenPlan,
  options: {
    /** The part's source text, or undefined when the person cannot read it. */
    read: (target: FlattenTarget) => Promise<string | undefined>;
    readCatalog?: () => Promise<CatalogLookupFn | null>;
    budget?: number;
    digest?: (text: string) => DiagramDigest | { ok: false };
  },
): Promise<{
  /**
   * DG-261: a ::project slot's key holds a `ProjectDigest` (or `{ ok: false,
   * project: true }`) at run time; the type gains it with the client half's
   * customer export (src/managed/document-export/customer-flatten.ts). DG-258:
   * a ::product slot's key holds a `ProductDigest` the same way, and DG-296 a
   * ::scene or ::section slot's a `StoryDigest`.
   */
  parts: Map<string, DiagramDigest | { ok: false }>;
  catalog: CatalogLookupFn | null;
  /** Part keys and catalogKey(name) the read budget left unread. */
  over: Set<string>;
  /** Bytes parsed. */
  spent: number;
}>;
/**
 * DG-141: replaces the text of a diagram, story, element or catalog slot the
 * flattening writes out as content (never a note); `fallback()` is the
 * default text. A string stands in its place and counts toward the budget;
 * any other value keeps the default. `slot` is the plan's own: read it, do
 * not change it.
 */
export type FlattenSlotRenderer = (
  slot: FlattenSlot,
  fallback: () => string,
) => string | null | undefined | Promise<string | null | undefined>;
export function flattenDocument(input: {
  text?: string;
  references?: FlattenReferences | null;
  readPart?: FlattenPartReader | null;
  documentId?: string | null;
  plan?: FlattenPlan;
  /** Part key to its text (or digest); a missing key could not be read. */
  parts?: Map<
    string,
    | string
    | DiagramDigest
    | ProjectDigest
    | ProductDigest
    | { ok: false }
    | { ok: false; project: true }
    | { ok: false; product: true }
  >;
  catalog?: ((name: string) => CatalogCardEntry | undefined) | null;
  over?: Set<string>;
  budget?: number;
  /** DG-141: an optional slot renderer; without it the output is unchanged. */
  renderSlot?: FlattenSlotRenderer | null;
}): Promise<{ markdown: string; truncated: boolean }>;
