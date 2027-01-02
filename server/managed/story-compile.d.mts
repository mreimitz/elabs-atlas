/** Types of story-compile.mjs: the presentation compiler and static validator (DG-221). */

import type { Story } from "./story-envelope.mjs";

export const STAGES: Readonly<Record<0 | 1 | 2 | 3 | 4, PresentationStage>>;
export type PresentationStage =
  "structure" | "brand" | "measured" | "references" | "story";

export interface PresentationDiagnostic {
  code: string;
  severity: "error" | "warn";
  stage: PresentationStage;
  slide: string | null;
  region: string | null;
  element: string | null;
  range: { line: number; column: number } | null;
  message: string;
  /** The repair a story-stage diagnostic suggests (story-diagnostics.mjs). */
  repair?: string;
}

export interface PresentationReferenceInfo {
  kind: string;
  status: "published" | "draft" | "withdrawn";
  stories?: { name: string; steps: number }[];
  slides?: { id: string; embeds: { ref: string; slide: string }[] }[];
}
export interface PresentationResolver {
  self?: string | null;
  resolve(ref: string): PresentationReferenceInfo | null;
  /** A shared section's declared exits, for the story stage's L-407 (DG-288 resolves). */
  resolveSection?(link: string): { exits: string[] } | null;
  /**
   * DG-294: the source text of the story a section link names (the part before `#`), or null
   * when it cannot be read; or, for a story the reader may not read, only the linked members of
   * its owned sections (followed to find a cycle, nothing else). When given, the compiler runs
   * `compileStorySections`.
   */
  loadStory?(ref: string): StorySectionSource;
}

/**
 * DG-294: what `loadStory` answers for a linked story: its text, its linked-member structure
 * only (`restricted`), or null.
 */
export type StorySectionSource =
  | string
  | {
      restricted: true;
      sections: Record<string, { id: string; link: string }[]>;
    }
  | null;

/** One shared section instance of the instance tree (DG-294). */
export interface StorySectionInstance {
  /** The instance path, `in-plat/in-pgov`; a member scene is the path plus its source id. */
  path: string;
  id: string;
  link: string;
  parent: string | null;
  depth: number;
  title: string | null;
  scenes: string[];
  details: string[];
  /** Exit name -> path, in the host's coordinates. */
  exits: Record<string, string>;
  inputs: Record<string, unknown>;
}
export function compileStorySections(
  text: string,
  options?: {
    self?: string | null;
    loadStory?: (ref: string) => StorySectionSource;
  },
): {
  instances: StorySectionInstance[];
  scenes: string[];
  diagnostics: import("./story-diagnostics.mjs").SectionDiagnostic[];
};

/** A node of the compiled tree; every node is plain JSON. */
export interface PresentationTreeNode {
  type: string;
  [key: string]: unknown;
}
export interface PresentationSlideEntry {
  id: string | null;
  index: number;
  line: number;
  layout: string;
  title: string | null;
  hidden: boolean;
  /**
   * The slide's beats (RS-18 contract section 7.6, the renderer's convention, DG-223a): beat 0
   * the opening with every build hidden, build n visible from beat n; one more than the highest
   * beat anything names.
   */
  beats: number;
}
export interface PresentationCompilation {
  tree: {
    type: "presentation";
    template: { name: string; version?: string } | null;
    meta: Record<string, string>;
    slides: PresentationTreeNode[];
  };
  slides: PresentationSlideEntry[];
  /** The story structure (story-envelope.mjs), or null when the envelope cannot be read. */
  story: Story | null;
  diagnostics: PresentationDiagnostic[];
  /**
   * DG-294: the section instance tree's findings (L-312, L-314, L-501..L-504), the same objects
   * `diagnostics` holds; empty without a resolver `loadStory`.
   */
  sectionDiagnostics: PresentationDiagnostic[];
  /**
   * RS-32 (linkElement): every link on a slide, an element's `link=` (`element` its id) or a
   * Markdown `[words](#scene)` (`words: true`, `element` null). A scene target the story does
   * not have is also an L-402 diagnostic.
   */
  links: PresentationLink[];
  references: {
    ref: string;
    directive: string;
    slide: string | null;
    line: number;
  }[];
}

export interface PresentationLink {
  slide: string | null;
  element: string | null;
  line: number;
  target: { scene: string } | { url: string };
  words?: true;
}

/** RS-32 motion contract section 1: a design's motion block without these keys means these. */
export const MOTION_DEFAULTS: Readonly<{
  exits: readonly string[];
  speeds: Readonly<{ fast: number; base: number; slow: number }>;
  easings: readonly MotionEasing[];
}>;
export type MotionEasing = "standard" | "enter" | "exit";
export const MOTION_EASINGS: readonly MotionEasing[];
export const MOTION_SPEEDS: readonly ("fast" | "base" | "slow")[];

export function plainText(markdown: string): string;
export function presentationReferences(text: string): {
  ref: string;
  directive: string;
  slide: string | null;
  line: number;
  /** The `n` attribute of a `::slide` embed, as written. */
  n?: string;
}[];
/** What the references stage checks for: a save (and the preview) or an approval. */
export type ReferencePurpose = "save" | "approve";
export const REFERENCE_PURPOSES: readonly ReferencePurpose[];
/** DG-SLOW: the findings one compile lists; one more then says how many it leaves out. */
export const MAX_FINDINGS: number;
/** The message of that one more finding, whose code is empty. */
export const MORE_FINDINGS: RegExp;
export function moreFindings(count: number): string;
export interface CompileOptions {
  /** Internal template validation only: false checks syntax and declared sets without catalog names. All story/runtime calls remain strict by default. */
  iconNamesAvailable?: boolean;
  /** DG-329: `contract` is the tenant's default design; a story that names none is not refused. */
  defaultTemplate?: boolean;
  /** L-301 is `warn` for "save" and `error` for "approve" (the default). */
  purpose?: ReferencePurpose;
  /** DG-SLOW: list every finding, for a caller that needs all of them. */
  everyFinding?: boolean;
}
export function compilePresentation(
  text: string,
  contract: Record<string, unknown> | null,
  resolver?: PresentationResolver | null,
  options?: CompileOptions,
): PresentationCompilation;
export const compile: typeof compilePresentation;
