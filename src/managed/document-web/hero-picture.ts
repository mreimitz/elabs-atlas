/**
 * DG-373 (RS-33 contract 3, §2 "Hero picture"): whether the masthead draws a picture. A picture is
 * drawn when its width to height ratio is at most 4 and it is vector artwork or at least as large
 * as the wide track at 16:7, times 1.5 (1392 by 609 px); otherwise the masthead stays typographic.
 * Ported from the RS-33 reference rule (`heroPicture`); its cases are
 * `tests/fixtures/document-reader/masthead/hero-picture.cases.json`.
 */

/** The frame's wide track (RS-33 contract 1): the text track, the gap and the lane. */
const WIDE_TRACK = 608 + 40 + 280;
/** The raster density a picture must hold at the wide track. */
const DENSITY = 1.5;
/** The widest picture, as width over height, that is not a sliver. */
const MAX_RATIO = 4;

/** The smallest raster picture the masthead draws. */
export const HERO_PICTURE_MIN = Object.freeze({
  width: Math.round(WIDE_TRACK * DENSITY),
  height: Math.round(((WIDE_TRACK * 7) / 16) * DENSITY),
});

export interface HeroArt {
  width: number;
  height: number;
  /** Vector artwork scales without loss: only its shape counts. */
  vector?: boolean;
}

export type HeroPictureDecision =
  { draw: true } | { draw: false; reason: "sliver" | "too small" };

export function heroPicture({
  width,
  height,
  vector = false,
}: HeroArt): HeroPictureDecision {
  if (width / height > MAX_RATIO) return { draw: false, reason: "sliver" };
  if (vector) return { draw: true };
  return width >= HERO_PICTURE_MIN.width && height >= HERO_PICTURE_MIN.height
    ? { draw: true }
    : { draw: false, reason: "too small" };
}
