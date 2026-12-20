/** Types of story-diagnostics.mjs: the `story` diagnostic stage (DG-287 scope 4). */

export const STORY_STAGE: "story";

export type StoryCode =
  | "L-401"
  | "L-402"
  | "L-403"
  | "L-404"
  | "L-405"
  | "L-406"
  | "L-407"
  | "L-408"
  | "L-409"
  | "L-410"
  | "L-411"
  | "L-412"
  | "L-413"
  | "L-414"
  | "L-415";

export interface StoryCodeInfo {
  severity: "error" | "warn";
  summary: string;
  repair: string;
}
export const STORY_CODES: Readonly<Record<StoryCode, Readonly<StoryCodeInfo>>>;

/**
 * One diagnostic, keys in this order. A story code has stage `story`; the envelope's shape
 * problems are `L-001` in stage `structure`. The ids are present only when known.
 */
export interface StoryDiagnostic {
  code: string;
  severity: "error" | "warn";
  stage: "story" | "structure";
  message: string;
  line: number | null;
  sceneId?: string;
  connectionId?: string;
  routeId?: string;
  sectionId?: string;
  repair?: string;
}

export interface StoryDiagnosticAt {
  line?: number | null;
  sceneId?: string | null;
  connectionId?: string | null;
  routeId?: string | null;
  sectionId?: string | null;
  repair?: string;
}
export function storyDiagnostic(
  code: string,
  message: string,
  at?: StoryDiagnosticAt,
): StoryDiagnostic;

/** A shared section's source as the caller reads it (resolution proper is DG-288's). */
export type ResolveSection = (link: string) => { exits: string[] } | null;

/** The whole-story rules over story-envelope.mjs's internal model. */
export function checkStoryGraph(
  model: unknown,
  options?: { resolveSection?: ResolveSection },
): StoryDiagnostic[];

/** DG-294: the section reuse codes (story-compile.mjs `compileStorySections`). */
export const SECTION_DEPTH_BUDGET: 3;
export type SectionCode =
  "L-501" | "L-502" | "L-503" | "L-504" | "L-312" | "L-314";
export const SECTION_CODES: Readonly<
  Record<
    SectionCode,
    Readonly<StoryCodeInfo & { stage: "story" | "references" }>
  >
>;
export interface SectionDiagnostic {
  code: SectionCode;
  severity: "error" | "warn";
  stage: "story" | "references";
  message: string;
  line: number | null;
  sceneId?: string;
  connectionId?: string;
  routeId?: string;
  sectionId?: string;
  repair: string;
}
export function sectionDiagnostic(
  code: SectionCode,
  message: string,
  at?: StoryDiagnosticAt,
): SectionDiagnostic;
