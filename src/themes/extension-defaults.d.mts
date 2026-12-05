/** Types of extension-defaults.mjs (DG-320). */
export type ExtensionGroup =
  | "brand"
  | "fonts"
  | "logos"
  | "artwork"
  | "slide"
  | "document"
  | "diagram"
  | "illustration";
export type ColourGroup =
  "brand" | "slide" | "document" | "diagram" | "illustration";
/** `"--name"` (a base custom property) or `"group.role"` (another extension role). */
export type ExtensionDefault = string;
export declare const COLOUR_GROUPS: readonly ColourGroup[];
export declare const EXTENSION_GROUPS: readonly ExtensionGroup[];
export declare const EXTENSION_DEFAULTS: Readonly<
  Record<Exclude<ExtensionGroup, "artwork">, Readonly<Record<string, string>>>
>;
/** `group.role` of a consumer to the `group.role` it follows (see the module). */
export declare const ROLE_FOLLOWS: Readonly<Record<string, string>>;
export declare function extensionRoles(group: string): string[];

export declare const DOCUMENT_SIDEBAR_ROLES: Readonly<Record<string, string>>;
