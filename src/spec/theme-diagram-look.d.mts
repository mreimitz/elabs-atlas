export type DiagramLookLens = "technical" | "visual";
/** One lens's look: a partial style profile, only the fields `DIAGRAM_LOOK_RULES` names. */
export type DiagramLook = Record<string, unknown>;
export interface DiagramLooks {
  technical?: DiagramLook;
  visual?: DiagramLook;
}
export type LookRule =
  | "color"
  | "boolean"
  | { enum: readonly unknown[] }
  | { min: number; max: number }
  | { fields: Record<string, LookRule> };
export const DIAGRAM_LOOK_LENSES: readonly DiagramLookLens[];
export const DIAGRAM_LOOK_RULES: { fields: Record<string, LookRule> };
export const LOOK_COLOUR_PATTERN: string;
export const LOOK_COLOUR: RegExp;
export function diagramLookIssues(
  value: unknown,
  path?: readonly (string | number)[],
): { path: (string | number)[]; message: string }[];
export function cleanDiagramLook(look: unknown): DiagramLook | null;
export function mergeDiagramLooks(
  layers: readonly (DiagramLooks | null | undefined)[],
): DiagramLooks | null;
export function applyDiagramLook<T>(profile: T, look: unknown): T;
export function lookFromProfiles(
  base: Readonly<Record<string, unknown>>,
  edition: Readonly<Record<string, unknown>>,
): { look: DiagramLooks | null; leftOut: string[] };
