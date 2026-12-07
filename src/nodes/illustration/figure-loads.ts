/**
 * DG-174 — what an illustration figure loads before it draws: each icon's and art reference's
 * SVG text, converted once (`iconFromText`) into the drawing the renderer places. An icon is read
 * from the icon index (the app's `/icons/...` file, or the snapshot's embedded copy in the
 * published viewer, where `register-packs` is the viewer's adapter); an uploaded image
 * (`custom/<slug>`) from the icon library. Art is read from `artUrl` (`design/<slug>` bundled,
 * `ws/<id>` an asset). A name that cannot be read or converted (a Lucide glyph, a raster, an SVG
 * the contract cannot carry) stays undefined, and the renderer draws its placeholder.
 */
import {
  iconFromText,
  type ConvertedIcon,
} from "../../illustration/kit/icon-core.mjs";
import { artUrl, fetchSvgText } from "../../illustration/inline";
import type { OwnArtwork } from "../../managed/document-export/designs/page-art";
import { drawingPalette } from "../../themes/drawing-palette.mjs";
import { libraryImage, resolveIcon } from "../../icons/icon-library";
import { ICON_INDEX } from "../../icons/register-packs";

/** The URL an icon name is drawn from, or null (a Lucide glyph, an unknown name). */
export function figureIconUrl(name: string): string | null {
  const drawn = resolveIcon(name);
  const entry =
    libraryImage(drawn) ??
    (ICON_INDEX as Record<string, { path: string } | undefined>)[drawn];
  return entry?.path ?? null;
}

const converted = new Map<string, ConvertedIcon | null>();

/** `text` converted for the drawing (cached by text), or undefined when it cannot be. */
export function convertFigureMark(
  text: string,
  label: string,
): ConvertedIcon | undefined {
  const hit = converted.get(text);
  if (hit !== undefined) return hit ?? undefined;
  let icon: ConvertedIcon | null = null;
  try {
    // DG-358: an icon's colours are read against the pack's palette, which its set was drawn in.
    icon = iconFromText(text, label, { palette: drawingPalette() });
  } catch {
    icon = null;
  }
  converted.set(text, icon);
  return icon ?? undefined;
}

export interface FigureMarks {
  icons: ReadonlyMap<string, ConvertedIcon>;
  arts: ReadonlyMap<string, ConvertedIcon>;
}

async function loadAll(
  names: readonly string[],
  urlOf: (name: string) => string | null,
): Promise<Map<string, ConvertedIcon>> {
  const out = new Map<string, ConvertedIcon>();
  await Promise.all(
    names.map(async (name) => {
      const url = urlOf(name);
      const text = url ? await fetchSvgText(url) : null;
      const icon = text ? convertFigureMark(text, name) : undefined;
      if (icon) out.set(name, icon);
    }),
  );
  return out;
}

/**
 * Every icon and art drawing a figure names, loaded and converted (missing ones left out).
 * DG-569: `own`, the artwork of the content's own design, resolves `design/<slug>` art first.
 */
export async function loadFigureMarks(
  icons: readonly string[],
  arts: readonly string[],
  own?: OwnArtwork,
): Promise<FigureMarks> {
  const [i, a] = await Promise.all([
    loadAll(icons, figureIconUrl),
    loadAll(arts, (ref) => artUrl(ref, own)),
  ]);
  return { icons: i, arts: a };
}
