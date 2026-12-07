/**
 * DG-323 (RS-27 concept §3.4 and §7): the cover's `logo` zone. A document design's cover shows
 * the logo of its theme (`logos.primary`), never a logo of its company: the design modules name
 * no company. A theme without logo artwork of its own (`logos.primary` null, the shipped base's
 * default) shows the shipped base's lockup, the logo the app shell draws.
 *
 * DG-328 G: what the published document design says reaches the cover (`designs/zones.ts`,
 * `loadDocumentCoverMark`):
 * - The picture, first match: the design's own logo (`overrides.logos.<role>`), the theme's
 *   logo of the zone's role (`logos.primary`, or `logos.inverse` for an `inverse` zone), the base
 *   lockup. An artwork logo is drawn from the URL the page art draws that piece from
 *   (`resolveArtSource`, the tenant's picture once registered); a piece that is retired or not a
 *   slug draws the lockup. The lockup of an `inverse` zone is the organization pack's logo piece
 *   for dark grounds when the pack names one (`packLogoSrc`), placed or not, as the document
 *   design editor draws it; otherwise the base lockup, `BaseLockup`.
 * - A picture whose file does not load (review 2026-11-20, G1): an unplaced logo draws the next
 *   picture of its role (an inverse zone's pack piece for dark grounds), then the base lockup. A
 *   placed logo's marker names its pack piece (`data-fallback`); the page handler swaps that in
 *   once, and when there is none or it fails too, removes the picture and shows the base lockup
 *   the placeholder holds hidden (`data-logo-fallback`), in the family's place. It never swaps
 *   twice, so a failing fallback cannot loop.
 * - The place: a logo zone's `rect` (shares of the page box, the frame the document design
 *   editor and the art zones use) puts the logo's centre at the rect's centre at the rect's width
 *   (at least 5% of the page), exactly as an art zone's rect places its picture (`zonePlacement`).
 *   So the placed logo is a page-art decoration marker (`coverLogoMarker`): the page handler
 *   paints it over the whole page box (`paintPageArt`, `decorationStyle`), where the editor's
 *   sample page draws it, never clipped by the cover's content box. Its picture is the artwork
 *   logo's (`design/<slug>`, the tenant's picture through the art resolver) or, for the lockup,
 *   the organization pack's logo piece (`designLogoSrc`; for an `inverse` zone the pack's piece
 *   for dark grounds when it names one, as the story design editor picks it), the picture the
 *   editor shows; a pack without one draws the lockup in the family's place.
 *   The marker stands in a placeholder where the logo stood in the cover head: the family's logo
 *   height at no width, so the title and the type label keep the place the editor shows them in
 *   (review 2026-11-19: an empty marker let the head collapse and the title rise by 7 to 11 mm).
 *   The placeholder carries the logo's accessible name; the painted picture is decoration.
 *   A zone's `rect` keeps its stored size (`zones.ts` `zoneRect`): its centre is the stored
 *   rect's, its drawn width the rect's width within 0.05 to 1 (review 2026-11-20, G2).
 *   Without a rect the logo stays where the family puts it, the markup exactly as before.
 * The paged view and the PDF draw the same cover component, so they draw the same logo.
 */
import { cn } from "@elabs-ai/components-ui";
import { useState } from "react";
import { organizationName } from "../../../pack/wording";
import { BrandLogo as BaseLockup } from "../../../shell/brand-logo";
import { designLogoSrc } from "../../../../server/managed/design-files.mjs";
import { useContentArtwork } from "../../../catalog/content-artwork";
import { resolveArtSource, type OwnArtwork } from "./page-art";

/** A zone's `rect`: its top-left corner and size as shares of the page box. */
export interface ZoneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The cover logo a document draws: its artwork slug (null: the base lockup) and its place. */
export interface DocumentCoverMark {
  art: string | null;
  rect: ZoneRect | null;
  /** The zone shows the `inverse` logo (for dark grounds); absent: the primary logo. */
  inverse?: true;
}

/** An artwork slug (the catalog's piece names, `zones.ts` `SLUG`). */
const LOGO_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const logoSlug = (value: unknown): string | null =>
  typeof value === "string" && LOGO_SLUG.test(value) ? value : null;

/**
 * The artwork logo a cover draws, first match: the design's own logo (`overrides.logos.<role>`),
 * the theme's logo of the zone's role; null: the base lockup. One rule for the document
 * (`zones.ts` `coverLogoOf`) and the document design editor's sample page (`document-look.tsx`),
 * so the two cannot draw different logos.
 */
export function coverLogoArt(
  override: unknown,
  themeLogo: unknown,
): string | null {
  return logoSlug(override) ?? logoSlug(themeLogo);
}

/**
 * The organization pack's logo piece a logo zone draws for the base lockup: for an `inverse`
 * zone the pack's piece for dark grounds when it names one, else its piece for light grounds;
 * null when the pack names none. One rule for the document (`coverLogoMarker`, `LogoPicture`)
 * and the document design editor's sample page (`document-look.tsx`).
 */
export function packLogoSrc(inverse = false): string | null {
  return (inverse ? designLogoSrc(true) : null) ?? designLogoSrc();
}

/** A centre to 6 decimals, as an art zone's (`zones.ts` `round6`). */
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * The decoration marker that paints the cover logo at `rect` on the page box (the page-art
 * contract, `decorationMarker`): centred on the rect at its width, as `zonePlacement` places an
 * art zone's rect. Null when there is no picture to paint (an invalid slug, or the lockup of a
 * pack that names no logo piece). DG-569: `own`, the document's own design artwork, resolves
 * the pictures first (a logo piece its theme retires paints nothing).
 */
export function coverLogoMarker(
  logo: string | null,
  rect: ZoneRect,
  inverse = false,
  own?: OwnArtwork,
): Record<string, string> | null {
  const pack = packLogoSrc(inverse);
  const src = logo ? `design/${logo}` : pack;
  const drawn = resolveArtSource(src, own);
  if (!src || !drawn) return null;
  // The pack's piece of the role, drawn when an artwork logo's file does not load (G1).
  const fallback =
    logo &&
    pack &&
    resolveArtSource(pack, own) &&
    resolveArtSource(pack, own) !== drawn
      ? pack
      : null;
  return {
    "data-slot": "atlas-decoration",
    "data-src": src,
    "data-at": "top-left",
    "data-size": String(Math.min(1, Math.max(0.05, rect.w))),
    "data-bleed": "false",
    "data-x": String(round6(rect.x + rect.w / 2)),
    "data-y": String(round6(rect.y + rect.h / 2)),
    "data-logo": logo ?? "lockup",
    ...(fallback ? { "data-fallback": fallback } : {}),
    "aria-hidden": "true",
  };
}

function LogoPicture({
  logo,
  inverse,
  className,
}: {
  logo: string | null;
  inverse: boolean;
  className: string;
}) {
  // The pictures of the role, first match first: the artwork logo, then (an inverse zone) the
  // pack's piece for dark grounds; the base lockup after them (G4: as the editor draws it).
  const dark = inverse ? designLogoSrc(true) : null;
  // DG-569: the document's own design artwork first.
  const own = useContentArtwork();
  const sources = [
    logo ? { src: resolveArtSource(`design/${logo}`, own), name: logo } : null,
    dark ? { src: resolveArtSource(dark, own), name: "lockup" } : null,
  ].filter(
    (one): one is { src: string; name: string } => one !== null && !!one.src,
  );
  // A file that does not load draws the next picture, never a broken one (the print path waits
  // for every picture to decide before it lays the pages out).
  const [failed, setFailed] = useState<readonly string[]>([]);
  const shown = sources.find((one) => !failed.includes(one.src));
  if (!shown) return <BaseLockup className={className} />;
  return (
    <img
      key={shown.src}
      data-slot="document-print-logo"
      data-logo={shown.name}
      src={shown.src}
      alt={organizationName}
      className={cn("block w-auto shrink-0", className)}
      onError={() =>
        setFailed((was) =>
          was.includes(shown.src) ? was : [...was, shown.src],
        )
      }
    />
  );
}

export function CoverLogo({
  logo = null,
  rect = null,
  inverse = false,
  className = "h-10",
}: {
  /** The logo's artwork slug (the design's, else the theme's logo of the role); null: the lockup. */
  logo?: string | null | undefined;
  /** The logo zone's `rect`; null keeps the family's place. */
  rect?: ZoneRect | null | undefined;
  /** The zone shows the `inverse` logo. */
  inverse?: boolean | undefined;
  className?: string;
}) {
  const own = useContentArtwork();
  const marker = rect ? coverLogoMarker(logo, rect, inverse, own) : null;
  if (!marker)
    return <LogoPicture logo={logo} inverse={inverse} className={className} />;
  return (
    <span
      data-slot="document-print-logo-place"
      role="img"
      aria-label={organizationName}
      className={cn("block shrink-0", className)}
    >
      <span {...marker} />
      {/* Shown by the page handler when the placed picture does not load (G1). */}
      <span data-logo-fallback="" hidden>
        <BaseLockup className={className} />
      </span>
    </span>
  );
}
