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
/** DG-471: with the three line tones and the hero's side tone (`accent-side`). */
export declare function brandScreenTokens(
  dark: boolean,
): Tokens &
  Readonly<Record<"ink-edge" | "ink-mid" | "ink-mark" | "accent-side", string>>;
export declare function applyBuildProfile(svg: string, profile: string): string;
export declare const BRAND_SCREEN_VARIABLES: Tokens;
/**
 * DG-471: a palette may add the three line tones and the side tone; without them their backups
 * stay.
 */
export declare function applyFilePalette(
  svg: string,
  palette: Tokens &
    Partial<
      Readonly<
        Record<"ink-edge" | "ink-mid" | "ink-mark" | "accent-side", string>
      >
    >,
): string;
