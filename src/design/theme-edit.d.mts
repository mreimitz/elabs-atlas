/** Types of theme-edit.mjs (DG-327): one theme editor action as one splice of the draft's text. */
import type { SpliceResult, SpliceScheme } from "../spec/design-splice.mjs";

export interface RoleStorage {
  readonly group: "brand" | "slide" | "document" | "diagram" | "illustration";
  readonly key: string;
}

export declare const ROLE_STORAGE: Readonly<Record<string, RoleStorage | null>>;
export declare function roleStorage(roleId: string): RoleStorage | null;
export declare function themeSourcePath(target: string): string[] | null;
export declare function storedRole(group: string, key: string): string;
export declare function storedScheme(
  value: unknown,
  scheme: "light" | "dark",
): string | undefined;
export declare function sameColour(
  a: string | undefined,
  b: string | undefined,
): boolean;
export declare const SHIPPED_FONTS: readonly string[];

export declare function editThemeRole(
  text: string,
  drawn: string,
  roleId: string,
  scheme: SpliceScheme,
  value: string | null,
): SpliceResult;
export declare function editThemeFont(
  text: string,
  drawn: string,
  slot: "display" | "body",
  value: string | null,
): SpliceResult;
export declare function editThemeLogo(
  text: string,
  drawn: string,
  slot: "primary" | "inverse",
  value: string | null,
): SpliceResult;
