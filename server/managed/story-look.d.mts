/** Types of story-look.mjs (DG-325). */
export const TITLE_LEADING: number;
export const LEADING: Readonly<{
  slide: number;
  inline: number;
  fixed: number;
}>;
export const REGION_SCALE: Readonly<Record<string, string>>;
export function regionStep(
  name: string,
  def: { at: { h: number }; scale?: string },
  layout: { artwork?: readonly string[] } | null | undefined,
  scale?: Readonly<Record<string, number>>,
): string | undefined;
export const ARTWORK_PLACEMENT: Readonly<{
  layer: string;
  anchored: string;
  left: string;
  right: string;
  full: string;
  flip: string;
}>;
export function listRule(manifest: Record<string, unknown>): string;
export function surfaceRoles(
  manifest: Record<string, unknown>,
  surface: string,
): {
  background?: string;
  ink?: string;
  title?: string;
  subtitle?: string;
  iconBase?: string;
  iconAccent?: string;
  keyPhrase?: string;
};
export function logoFor(
  zone: { logo?: Readonly<Record<string, string>> },
  manifest: Record<string, unknown>,
  surface: string,
): string | undefined;
export interface StoryTypeLook {
  size?: number;
  leading: number;
  weight: number;
  colour?: string;
  align?: "right";
  /** Set by the design canvas from a region's `valign`; `regionLook` never returns it. */
  valign?: "middle" | "bottom";
  list?: "decimal" | "disc";
  listRule?: string;
}
export function regionLook(
  manifest: Record<string, unknown>,
  layoutId: string,
  name: string,
  def: { type?: unknown; weight?: unknown; ink?: unknown; at: { h: number } },
): StoryTypeLook;
export function regionWeight(
  manifest: Record<string, unknown>,
  def: { weight?: unknown } | undefined,
): number | null;
export function regionTypeCss(
  manifest: Record<string, unknown>,
  def:
    | { weight?: unknown; ink?: unknown; align?: unknown; valign?: unknown }
    | undefined,
): string;
export function fixedLook(
  manifest: Record<string, unknown>,
  def: { text?: unknown },
  surface?: string,
): StoryTypeLook;
export function footerBandTop(manifest: Record<string, unknown>): number | null;
export function artworkShape(piece: { width?: unknown } | undefined): string;
export const COVER_GROUND: string;
export function footerCover(
  manifest: Record<string, unknown>,
  piece: { clearOfFooter?: unknown } | undefined,
): string;
export const CUSTOMER_LOGO: string;
export function customerLogoCover(
  layout:
    | { regions?: Record<string, { at?: { y: number; h: number } }> }
    | null
    | undefined,
  piece: { clearOfCustomerLogo?: unknown } | undefined,
): string;
export function customerLogoShift(
  layout:
    | { regions?: Record<string, { at?: { y: number; h: number } }> }
    | null
    | undefined,
  piece: { clearOfCustomerLogo?: boolean | { shift?: unknown } } | undefined,
): string;
export function logoRegionFit(
  name: string,
  region: { type?: unknown; at?: { x: number; w: number } } | null | undefined,
  canvasWidth: number,
): string;
export function fixedFor(
  manifest: Record<string, unknown>,
  layoutId: string | null,
): Record<string, Record<string, unknown>>;
