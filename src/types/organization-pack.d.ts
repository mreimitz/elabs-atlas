// Build-time modules of the active organization pack (server/organization-pack-plugin.mjs,
// docs/organization-pack.md). Served by every Vite build of the app and by the unit-test loader.
declare module "virtual:atlas-pack" {
  export interface OrganizationPack {
    readonly contract: number;
    readonly id: string;
    readonly organization: {
      readonly name: string;
      readonly shortName: string;
    };
    readonly product: {
      readonly name: string;
      readonly wording: Readonly<Record<string, string>>;
    };
    readonly theme: {
      readonly schemes: { readonly light: string; readonly dark: string };
      readonly storagePrefix: string;
      /** Theme names no stored theme may take besides `base`; the managed server refuses them. */
      readonly reservedNames?: readonly string[];
      /** The base theme's version (major.minor.patch). */
      readonly version?: string;
    };
    /** Starter content; the folder stays on the server (docs/organization-pack.md "Starters"). */
    readonly starters?: Readonly<Record<string, never>>;
    /** Document decorations; the browser keeps the logo pieces (docs/organization-pack.md "Decorations"). */
    readonly decorations?: {
      readonly logo?: { readonly light?: string; readonly dark?: string };
    };
    /** The file-format spellings of the organization's stored documents (docs/organization-pack.md, "Dialect aliases"). */
    readonly dialect?: {
      readonly aliases?: {
        readonly keys?: Readonly<Record<string, string>>;
        readonly themes?: Readonly<Record<string, string>>;
        readonly issueCodes?: Readonly<Record<string, string>>;
        readonly labels?: Readonly<Record<string, string>>;
        readonly styles?: Readonly<Record<string, string>>;
      };
      readonly schemas?: Readonly<Record<string, string>>;
      /** Base profile id → the pack's profile file (a path; read through src/themes/base-theme-data.mjs). */
      readonly profiles?: Readonly<Record<string, string>>;
      readonly themeFamily?: { readonly name: string; readonly hero?: string };
    };
    /** `deploy` and `guard` never reach the browser. */
    readonly [section: string]: unknown;
  }
  export interface OrganizationPackBrand {
    readonly logo?: string;
    readonly mark?: string;
    readonly favicon?: string;
    readonly email: Readonly<Record<string, string>>;
  }
  /** An SVG brand file drawn inline: its root element's attributes and its inner markup. */
  export interface OrganizationPackArt {
    readonly attributes: Readonly<Record<string, string>>;
    readonly body: string;
  }
  export const pack: OrganizationPack;
  /** URLs of the pack's brand files (fingerprinted build assets in the browser). */
  export const brand: OrganizationPackBrand;
  /** The SVG logo and mark as inline artwork (absent when the pack has none or not as SVG). */
  export const brandArt: {
    readonly logo?: OrganizationPackArt;
    readonly mark?: OrganizationPackArt;
  };
  export default pack;
}

/**
 * The pack for the private content engine (the managed server's window onto the pack): the
 * manifest data and the email images as attachments.
 */
declare module "virtual:atlas-pack/server" {
  import type { OrganizationPack } from "virtual:atlas-pack";
  export interface OrganizationPackEmailImage {
    readonly name: string;
    readonly contentId: string;
    readonly contentType: string;
    /** Base64. */
    readonly contentBytes: string;
  }
  export const pack: OrganizationPack;
  export const emailImages: Readonly<
    Record<string, OrganizationPackEmailImage>
  >;
  export default pack;
}

/** Side-effect import: the active pack's font and theme stylesheets, in manifest order. */
declare module "virtual:atlas-pack/styles" {}

/**
 * DG-347: the active pack's curated collection (manifest `catalog.curation` with its baseline
 * parsed), or null. Bundled into the private content engine only, never the browser.
 */
declare module "virtual:atlas-pack/curation" {
  export interface OrganizationPackCuration {
    readonly vendor: string;
    readonly version: number;
    readonly idPrefix: string;
    readonly iconSet: string;
    readonly retiredFolder: string;
    readonly baseline: {
      readonly parts: Readonly<Record<string, unknown>>;
      readonly folders: Readonly<Record<string, string>>;
      readonly entries: Readonly<Record<string, string>>;
    };
  }
  export const curation: OrganizationPackCuration | null;
  /** The release vendor entry older hosted catalogs receive once (`catalog.entryUpgrade`), or null. */
  export const entryUpgrade: {
    readonly vendor: string;
    readonly entry: string;
  } | null;
  export default curation;
}
