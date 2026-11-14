/** Types of semver.mjs (DG-321). */
export interface ParsedVersion {
  numbers: [number, number, number];
  pre: string[];
}
export declare function parseVersion(text: unknown): ParsedVersion | null;
export declare function compareVersions(
  a: unknown,
  b: unknown,
): -1 | 0 | 1 | null;
export declare function versionMajor(text: unknown): number | null;
