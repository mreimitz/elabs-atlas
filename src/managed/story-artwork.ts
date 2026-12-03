/** A story's artwork belongs to its resolved theme, never another story's global catalog. */
import type { ContentThemeInput } from "../themes/content-root.mjs";
import { artUrl } from "../illustration/inline/art-source";

const DESIGN = /^design\/([a-z0-9][a-z0-9-]{0,63})$/;
const IMAGE = /^sha256:[a-f0-9]{64}$/;

/** Missing entries retain the shipped/catalog fallback; an explicit retirement draws nothing. */
export function storyArtworkUrl(
  ref: string,
  theme?: ContentThemeInput | null,
): string | null {
  const match = DESIGN.exec(ref);
  if (!match) return null;
  const artwork = theme && "artwork" in theme ? theme.artwork : null;
  if (
    artwork &&
    typeof artwork === "object" &&
    Object.hasOwn(artwork, match[1]!)
  ) {
    const piece = (artwork as Record<string, unknown>)[match[1]!];
    if (!piece || typeof piece !== "object") return null;
    const image = (piece as { image?: unknown }).image;
    if (typeof image === "string" && IMAGE.test(image))
      return `/api/v1/theme-artwork?image=${encodeURIComponent(image)}`;
    // A named but malformed piece must not silently draw another theme's picture.
    return null;
  }
  return artUrl(ref);
}
