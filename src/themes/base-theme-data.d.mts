// Types of the build-provided base-theme-data.mjs (docs/organization-pack.md, "Theme").
export interface DialectAliasTables {
  /** Pack spelling of a key → its canonical key. */
  readonly keys: Readonly<Record<string, string>>;
  /** Pack theme name → the canonical theme name it means (`base`). */
  readonly themes: Readonly<Record<string, string>>;
  /** Canonical issue code → the code the pack reports. */
  readonly issueCodes: Readonly<Record<string, string>>;
  /** Label key → the pack's wording of it in issue messages and editor choices. */
  readonly labels: Readonly<Record<string, string>>;
  /** Pack style profile name → the canonical profile it means. */
  readonly styles: Readonly<Record<string, string>>;
}
export interface DialectStyle {
  /** Canonical base profile id → the text of the pack's profile that replaces it. */
  readonly profiles: Readonly<Record<string, string>>;
  /** The theme names that bind the pack's hero: `name` and `name-…` (any case). */
  readonly themeFamily: {
    readonly name: string;
    readonly hero?: string;
  } | null;
  /**
   * DG-550: what the pack's profiles draw differently from the base profiles, as the base
   * package's diagram look (src/spec/theme-diagram-look.mjs), or null.
   */
  readonly look: import("../spec/theme-diagram-look.mjs").DiagramLooks | null;
}
export const extensionDefaultsData: {
  roles: Record<string, string>;
  follows: Record<string, unknown>;
};
type ContentColour =
  string | { readonly light?: string; readonly dark?: string };
/** The pack's content theme (`theme.content`; docs/organization-pack.md, "Theme"). */
export const contentThemeData: {
  readonly label: string;
  readonly description: string;
  readonly brand: Readonly<Record<string, ContentColour>>;
  readonly fonts?: Readonly<{ display: string; body: string }>;
  readonly slide: Readonly<Record<string, ContentColour>>;
  readonly document: Readonly<Record<string, ContentColour>>;
  readonly diagram: Readonly<Record<string, ContentColour>>;
  readonly illustration: Readonly<Record<string, ContentColour>>;
  readonly confirmWithBrand?: readonly string[];
  readonly documentDesigns?: Readonly<
    Record<string, Readonly<{ description?: string }>>
  >;
};
export const baseSchemes: { readonly light: string; readonly dark: string };
export const dialectAliases: DialectAliasTables;
export const dialectStyle: DialectStyle;
/** The pack's texts core modules read in every context (docs/organization-pack.md, Wording). */
export interface PackTexts {
  /** The name of the pack's icon set marked `illustration`, or null when it has none. */
  illustrationIconSet: string | null;
  /** `product.wording`: key → the pack's text (placeholders unfilled). */
  readonly wording: Readonly<Record<string, string>>;
  /** The pack's vendor icon packs: catalog vendors with an icon set of the same name. */
  readonly iconPacks: readonly string[];
  /** `product.releaseNotes`' texts: release version → field (`summary`, `changes.<n>`, …) → text. */
  readonly releaseNotes: Readonly<
    Record<string, Readonly<Record<string, string>>>
  >;
  /** DG-460: `product.releaseNotes`' `entries`, whole release entries the pack adds. */
  readonly releaseEntries: readonly PackReleaseEntry[];
}
/** One release entry a pack adds (the shape of `ReleaseNote` in src/settings/release-notes.ts). */
export interface PackReleaseEntry {
  date: string;
  version?: string;
  title: string;
  summary?: string;
  important?: { title: string; detail: string };
  changes: { type: "new" | "improved" | "fixed"; text: string }[];
  fixedFeedback?: {
    feedbackId: string;
    issue?: number;
    kind: "bug" | "feature";
    title: string;
  }[];
}
export const packText: PackTexts;
declare const table: Record<string, unknown>;
export default table;
