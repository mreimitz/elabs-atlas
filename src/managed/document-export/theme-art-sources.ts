import type { EffectiveTheme } from "../../spec/theme-resolution.mjs";
import { themeArtworkSrc } from "../../design/theme-artwork-client";

/** Keep explicit retirements, so page art cannot fall back to a different theme's picture. */
export function documentThemeArtSources(
  theme: Pick<EffectiveTheme, "artwork">,
): Readonly<Record<string, string | null>> {
  return Object.fromEntries(
    Object.entries(theme.artwork).map(([slug, piece]) => [
      `design/${slug}`,
      typeof piece?.image === "string" &&
      /^sha256:[a-f0-9]{64}$/.test(piece.image)
        ? themeArtworkSrc(piece.image)
        : null,
    ]),
  );
}
