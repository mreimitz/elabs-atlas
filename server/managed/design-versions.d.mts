/** Types of design-versions.mjs (DG-321). */
export type DesignKind = "story-template" | "theme" | "document-design";
export type Bump = "major" | "minor" | "patch";
export interface BumpReason {
  bump: Bump;
  path: string;
  message: string;
}
export const DESIGN_KINDS: readonly DesignKind[];
export function requiredThemeBump(
  previous: unknown,
  next: unknown,
  options?: { at?: string },
): BumpReason[];
export function requiredDesignBump(
  kind: DesignKind,
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
): { bump: "major" | "patch"; suggested: Bump; reasons: BumpReason[] };
export function checkDesignPublication(
  kind: DesignKind,
  previous: Record<string, unknown> | null,
  next: Record<string, unknown>,
): {
  ok: boolean;
  declared: Bump | null;
  required: "major" | "patch" | null;
  reasons: BumpReason[];
  problems: { code: string; message: string }[];
};
