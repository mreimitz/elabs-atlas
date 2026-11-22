/**
 * Every story operation by name, in one table: the structure operations of `story-ops.ts`, the
 * scene edits of `scene-ops.ts`, the reusable-section operations of `section-ops.ts`, the
 * slide operations of `slide-ops.ts` (DG-227, MCP contract §2.4), and the RS-32 scene structure
 * (`scene-structure-ops.ts`) and slide element (`slide-element-ops.ts`) operations, and the
 * slide editor's region operations (`region-ops.ts`, DG-365). The
 * studio's command log, its previews and the DG-227 MCP `operations` replay all run through
 * here, so a replayed session reaches the same operations the studio applied.
 *
 * The table modules stay independent of one another (scene-ops, section-ops and slide-ops
 * import story-ops for types and a few building blocks; story-ops imports none); only this module
 * joins them, which keeps the import graph free of cycles. Same contract as the tables: text in,
 * text out, a typed refusal otherwise, and the first refusal of a run stops it with its index.
 * Pure TypeScript, React free and I/O free.
 */
import {
  STORY_OPERATIONS,
  applyStoryOperation as applyStructureOperation,
  summarizeStoryChange,
  type StoryOpSuccess,
  type StoryOperation,
} from "./story-ops";
import { SCENE_OPERATIONS, type SceneOperation } from "./scene-ops";
import {
  SECTION_OPERATIONS,
  type CreateReusableSectionArgs,
  type InsertSectionInstanceArgs,
  type MakeSectionCopyArgs,
  type MapSectionExitArgs,
  type RemoveSectionArgs,
  type ReplaceSectionArgs,
  type SectionOpRefusal,
  type SectionOpRefusalReason,
  type SetSectionInputArgs,
} from "./section-ops";
import {
  SLIDE_OPERATIONS,
  type SlideOpRefusal,
  type SlideOpRefusalReason,
  type SlideOperation,
} from "./slide-ops";
import {
  SCENE_STRUCTURE_OPERATIONS,
  type AddDetailSceneArgs,
  type DuplicateSceneArgs,
  type SetSceneVisibilityArgs,
} from "./scene-structure-ops";
import {
  SLIDE_ELEMENT_OPERATIONS,
  type SlideElementOperation,
} from "./slide-element-ops";
import { REGION_OPERATIONS, type RegionOperation } from "./region-ops";
import {
  SCENE_BEATS_OPERATIONS,
  type SceneBeatsOperation,
} from "./scene-beats-ops";

export type SectionOperation =
  | ({ op: "createReusableSection" } & CreateReusableSectionArgs)
  | ({ op: "insertSectionInstance" } & InsertSectionInstanceArgs)
  | ({ op: "mapSectionExit" } & MapSectionExitArgs)
  | ({ op: "setSectionInput" } & SetSectionInputArgs)
  | ({ op: "makeSectionCopy" } & MakeSectionCopyArgs)
  | ({ op: "removeSection" } & RemoveSectionArgs)
  | ({ op: "replaceSection" } & ReplaceSectionArgs);

export type SceneStructureOperation =
  | ({ op: "duplicateScene" } & DuplicateSceneArgs)
  | ({ op: "addDetailScene" } & AddDetailSceneArgs)
  | ({ op: "setSceneVisibility" } & SetSceneVisibilityArgs);

/** Any operation the dispatch runs: structure, scene, section, slide, scene structure, element or region. */
export type AnyStoryOperation =
  | StoryOperation
  | SceneOperation
  | SectionOperation
  | SlideOperation
  | SceneStructureOperation
  | SlideElementOperation
  | RegionOperation
  | SceneBeatsOperation;

/** Every reason a dispatched operation can be refused (the slide reasons include the rest). */
export type AnyStoryOpRefusalReason =
  SectionOpRefusalReason | SlideOpRefusalReason;
export type AnyStoryOpRefusal = SectionOpRefusal | SlideOpRefusal;
export type AnyStoryOpResult = StoryOpSuccess | AnyStoryOpRefusal;

type Run = (text: string, args: never) => AnyStoryOpResult;

/**
 * The scene, section, slide, scene structure, slide element and region tables; the structure table stays
 * behind `applyStoryOperation`. The RS-32 tables reuse the slide refusal reasons.
 */
const JOINED: Readonly<Record<string, Run>> = Object.freeze({
  ...(SCENE_OPERATIONS as Record<string, Run>),
  ...(SECTION_OPERATIONS as unknown as Record<string, Run>),
  ...(SLIDE_OPERATIONS as unknown as Record<string, Run>),
  ...(SCENE_STRUCTURE_OPERATIONS as unknown as Record<string, Run>),
  ...(SLIDE_ELEMENT_OPERATIONS as unknown as Record<string, Run>),
  ...(REGION_OPERATIONS as unknown as Record<string, Run>),
  ...(SCENE_BEATS_OPERATIONS as unknown as Record<string, Run>),
});

/** The names `dispatchStoryOperation` accepts, structure operations first. */
export const DISPATCHED_OPERATIONS: readonly string[] = Object.freeze([
  ...STORY_OPERATIONS,
  ...Object.keys(JOINED),
]);

/** Applies one operation by name from any of the tables. */
export function dispatchStoryOperation(
  text: string,
  operation: AnyStoryOperation,
): AnyStoryOpResult {
  if (operation && typeof operation === "object") {
    const { op, ...args } = operation as { op: unknown } & Record<
      string,
      unknown
    >;
    if (typeof op === "string" && Object.hasOwn(JOINED, op))
      return JOINED[op]!(text, args as never);
  }
  return applyStructureOperation(text, operation as StoryOperation);
}

/** Applies operations in order; the first refusal stops the run and is returned with its index. */
export function dispatchStoryOperations(
  text: string,
  operations: readonly AnyStoryOperation[],
):
  | (StoryOpSuccess & { previews: string[] })
  | (AnyStoryOpRefusal & { index: number }) {
  let current = text;
  const previews: string[] = [];
  for (const [index, operation] of operations.entries()) {
    const result = dispatchStoryOperation(current, operation);
    if (!result.ok) return { ...result, index };
    if (result.preview !== undefined) previews.push(result.preview);
    current = result.text;
  }
  return summarizeStoryChange(text, current, previews);
}

/** The preview of an operation without applying it: the same text the result carries. */
export function previewDispatchedOperation(
  text: string,
  operation: AnyStoryOperation,
): { ok: true; preview: string | null } | AnyStoryOpRefusal {
  const result = dispatchStoryOperation(text, operation);
  return result.ok ? { ok: true, preview: result.preview ?? null } : result;
}
