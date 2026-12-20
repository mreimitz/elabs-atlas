import type { DiagramLooks } from "./theme-diagram-look.mjs";
/** Types of theme-resolution.mjs (DG-321). */
export type Scheme = "light" | "dark";
export type DesignKind = "theme" | "story-template" | "document-design";
export type SubjectKind =
  | "story"
  | "document"
  | "diagram"
  | "illustration"
  | "story-template"
  | "document-design"
  | "theme";
export type FollowRule =
  "pin" | "as-approved" | "same-major" | "latest" | "own" | "host" | "base";

export interface BaseTheme {
  name: "base";
  version: string;
  contract: string | null;
  tokens: Record<Scheme, Record<string, string>>;
  atlas: Record<Scheme, Record<string, string>>;
  defaults: Record<string, Record<string, string>>;
  /** DG-550: the edition's diagram look (its own style profiles), when it has one. */
  diagramLook?: DiagramLooks;
}
export const SCHEMES: readonly Scheme[];
export const BASE_THEME: "base";
export const BASE_ALIASES: readonly string[];
export const MAX_THEME_DEPTH: number;
export const SHIPPED_BASE: BaseTheme;
export function createBaseTheme(spec: {
  version: string;
  contract?: string | null;
  tokens: Record<Scheme, Record<string, string>>;
  atlas?: Record<Scheme, Record<string, string>>;
  defaults?: Record<string, Record<string, string>>;
  diagramLook?: DiagramLooks | null;
}): BaseTheme;

/** An already loaded publication of a design kind. */
export interface DesignRecord {
  publicationId: string;
  createdAt?: string;
  /** The parsed, validated manifest; its name and version are read from it. */
  manifest: Record<string, unknown>;
  /** As-approved: the version each of its links resolved to at approval. */
  approved?: { theme?: string | null; extends?: string | null } | null;
  readable?: boolean;
}
export interface IndexedRecord extends DesignRecord {
  name: string;
  version: string;
}
/** DG-547: one theme package version and the member publications it froze. */
export interface PackageRecord {
  publicationId: string;
  createdAt?: string;
  name: string;
  version: string;
  readable?: boolean;
  /** The major of the package's first release; derived from the loaded versions when absent. */
  firstMajor?: number | null;
  members: {
    kind: DesignKind;
    name: string;
    publicationId: string;
    version: string;
  }[];
}
export interface DesignIndex {
  publications(kind: DesignKind, name: string): IndexedRecord[];
  packageFor(
    kind: DesignKind,
    name: string,
    used?: Set<string> | null,
  ): {
    name: string;
    versions: PackageRecord[];
    firstMajor: number | null;
  } | null;
}
export function createDesignIndex(records?: {
  themes?: DesignRecord[];
  storyDesigns?: DesignRecord[];
  documentDesigns?: DesignRecord[];
  packages?: PackageRecord[];
  /** Publication ids left out at each lookup; the caller may add to it between resolutions. */
  excluded?: Set<string> | null;
}): DesignIndex;

export function selectPublication<
  T extends {
    publicationId?: string;
    version: string;
    createdAt?: string;
    readable?: boolean;
  },
>(
  candidates: T[],
  options?: {
    pin?: string | null;
    approved?: string | null;
    view?: "live" | "as-approved";
    /** Takes the publication ids the answer rests on. */
    used?: Set<string> | null;
  },
): { publication: T | null; rule: FollowRule; heldBack: string | null };

export interface Link {
  kind?: DesignKind;
  name: string;
  pin: string | null;
  /** DG-547: a story's or document's `package-version:`, only when present. */
  packagePin?: string;
}
/** DG-547: the theme package version a design link resolves through (`resolveTheme`'s step). */
export function selectPackageVersion(
  index: DesignIndex,
  link: Link,
  approved?: {
    design?: string | null;
    package?: { name: string; version: string } | null;
  } | null,
  view?: "live" | "as-approved",
  used?: Set<string> | null,
):
  | {
      name: string;
      version: string;
      publicationId: string;
      members: PackageRecord["members"];
      rule: "pin" | "as-approved" | "same-major" | "latest";
      /** The highest later package release a record kept back, or null. */
      heldBack: string | null;
      later: PackageRecord["members"] | null;
      /** The chosen version is past the package's first major. */
      laterMajor: boolean;
      member: PackageRecord["members"][number] | null;
    }
  | { missing: { code: string; message: string } }
  | null;
export function contentLinks(
  kind: SubjectKind,
  data: unknown,
): { design: Link | null; theme: Link | null };

export interface EffectiveTheme {
  name: string;
  version: string | null;
  base: string;
  contract: string | null;
  light: {
    tokens: Record<string, string>;
    roles: Record<string, string | null>;
  };
  dark: {
    tokens: Record<string, string>;
    roles: Record<string, string | null>;
  };
  fonts: Record<string, string | null>;
  /** An artwork slug, or null for brand-ui's own lockup. */
  logos: Record<string, string | null>;
  artwork: Record<string, Record<string, unknown>>;
  /** DG-549: font families by name, present only when a layer names one; null retires. */
  typefaces?: Record<string, TypefaceValue | null>;
  /** DG-550: the diagram look, present only when a layer or the base writes one. */
  diagramLook?: DiagramLooks;
  /** The layer (`content`, `design:<name>`, `theme:<name>`) that wrote each key. */
  origin: {
    light: Record<string, string>;
    dark: Record<string, string>;
    fonts: Record<string, string>;
    logos: Record<string, string>;
    artwork: Record<string, string>;
    typefaces?: Record<string, string>;
  };
}
/** DG-549: one font family of a theme's `typefaces`. */
export interface TypefaceValue {
  source?: string;
  licence?: string;
  files: { file: string; weight: number; style: "normal" | "italic" }[];
}
export function usableTypefaces(
  effective: EffectiveTheme,
  usable: Iterable<string>,
  base?: BaseTheme,
): {
  typefaces: Record<string, TypefaceValue>;
  fonts: Record<string, string | null>;
  fallbacks: { role: string; family: string }[];
};
export function withUsableTypefaces(
  effective: EffectiveTheme,
  usable: Iterable<string>,
  base?: BaseTheme,
): EffectiveTheme;
export function mergeThemeLayers(
  layers: {
    origin: string;
    /** DG-600: a design layer's kind; a story design's family yields to a theme's files. */
    kind?: string;
    layer: Record<string, unknown>;
  }[],
  base?: BaseTheme,
  nearest?: { name?: string; version?: string | null },
): EffectiveTheme;
export function designLayer(
  kind: DesignKind,
  manifest: unknown,
): Record<string, unknown>;

export interface ChainLayer {
  layer: "host" | "content" | "design" | "theme" | "parent" | "base";
  kind: string;
  name: string | null;
  version: string | null;
  publicationId: string | null;
  rule: FollowRule;
  heldBack: string | null;
}
export interface ResolutionProblem {
  code:
    | "design-not-found"
    | "design-version-not-found"
    | "theme-not-found"
    | "theme-version-not-found"
    | "theme-too-deep"
    | "package-version-not-found";
  link: string;
  name: string;
  message: string;
}
export interface Resolution {
  effective: EffectiveTheme;
  theme: { name: string; version: string | null; publicationId: string | null };
  design: {
    kind: DesignKind;
    name: string | null;
    version: string | null;
    publicationId: string | null;
    manifest: Record<string, unknown>;
  } | null;
  chain: ChainLayer[];
  problems: ResolutionProblem[];
  /** DG-547: the theme package version the design resolved through, when one did. */
  package?: {
    name: string;
    version: string;
    publicationId: string;
    rule: FollowRule;
    /** The highest later package release a record kept back, or null. */
    heldBack: string | null;
  };
}
export function resolveTheme(
  subject: {
    kind: SubjectKind;
    data?: unknown;
    publicationId?: string | null;
    approved?: {
      design?: string | null;
      theme?: string | null;
      extends?: string | null;
      package?: { name: string; version: string } | null;
    } | null;
    overrides?: Record<string, unknown> | null;
    embedded?: boolean;
  },
  index: DesignIndex,
  options?: {
    defaultTheme?: string | null;
    host?: Resolution | null;
    view?: "live" | "as-approved";
    base?: BaseTheme;
    /** Takes the publication ids the answer rests on. */
    used?: Set<string> | null;
  },
): Resolution;
export const TEMPLATE_FONT_WEIGHTS: Readonly<{
  light: number;
  regular: number;
  medium: number;
  bold: number;
}>;
export function effectiveManifest(
  kind: DesignKind,
  manifest: unknown,
  effective: EffectiveTheme,
): (Record<string, unknown> & { effective: EffectiveTheme }) | null;

/** DG-611: the front-matter value that says "draw me with the nearest folder's design system". */
export const FOLLOW: "follow";
export type ChoiceKind = "story" | "document" | "diagram" | "illustration";
export const CHOICE_KEY: Readonly<Record<ChoiceKind, string>>;
export function followsFolder(kind: ChoiceKind, data: unknown): boolean;
export function ownChoice(
  kind: ChoiceKind,
  data: unknown,
): { kind: DesignKind; name: string } | null;
export function folderChoice(
  kind: ChoiceKind,
  system: { name: string; members: readonly { kind: string; name: string }[] },
): { key: string; kind: DesignKind; name: string } | null;
