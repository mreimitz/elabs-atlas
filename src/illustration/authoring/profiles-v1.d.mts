type Tokens = Readonly<
  Record<
    "ink" | "ink-faint" | "paper" | "wash" | "shade" | "accent" | "accent-2",
    string
  >
>;
export declare const BRAND_PROFILE: "atlas-brand/1";
export declare const PROFILE_ATTRIBUTE: "data-illustration-profile";
export declare const PROFILE_RADIUS: Readonly<Record<string, number>>;
export declare const BRAND_LIGHT: Tokens;
export declare const BRAND_DARK: Tokens;
export declare function brandScreenTokens(dark: boolean): Tokens;
export declare function applyBuildProfile(svg: string, profile: string): string;
export declare const BRAND_SCREEN_VARIABLES: Tokens;
export declare function applyFilePalette(svg: string, palette: Tokens): string;
