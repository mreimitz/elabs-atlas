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

/** DG-547: a parsed theme package (design-packages.mjs `parsePackage`). */
export interface PackageManifest {
  package: string;
  label?: string;
  description?: string;
  version: string;
  theme?: string;
  "theme-version"?: string;
  "story-designs"?: Record<string, string>;
  "document-designs"?: Record<string, string>;
}
export type MemberManifest = (
  kind: DesignKind,
  name: string,
  version: string,
) => Record<string, unknown> | null;
export function requiredPackageBump(
  previous: PackageManifest,
  next: PackageManifest,
  options?: { manifest?: MemberManifest },
): { bump: "major" | "patch"; suggested: Bump; reasons: BumpReason[] };
export function checkPackagePublication(
  previous: PackageManifest | null,
  next: PackageManifest,
  options?: { manifest?: MemberManifest; historic?: boolean },
): {
  ok: boolean;
  declared: Bump | null;
  required: "major" | "patch" | null;
  reasons: BumpReason[];
  problems: { code: string; message: string }[];
};
export function packageMemberList(
  pkg: PackageManifest | Record<string, unknown> | null,
): { kind: DesignKind; name: string; version: string }[];
export function versionStep(a: string, b: string): "major" | "minor" | "patch";
