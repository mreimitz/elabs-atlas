/**
 * DG-166: the whitepaper design, after the whitepaper sample the owner handed over (RS-14
 * note of 2026-10-18). The `customer-brochure` export style prints in it (`EXPORT_STYLE_DESIGNS`),
 * and any document can name it (`design: whitepaper`).
 *
 * - Cover: the organization's logo top left and the cover label (`type`, uppercase) top right; the customer
 *   logo when there is one; the `category` eyebrow beside a green rule, the large green title and
 *   the grey `subtitle`; the light-streak artwork across the middle, running off the right edge;
 *   the organization's web address (`organization.website`) at the bottom; no page number.
 * - Running boxes: no header; bottom right `title | n` above a hairline; "Internal" bottom left
 *   for the two internal export styles.
 * - Body (`whitepaper.css`): green section headings, uppercase tracked navy subheadings, green
 *   bullets, numbered circles, bold navy emphasis, underlined navy links, grey body text with
 *   generous leading, a table with a green header band, and chapter openers that keep with their
 *   first lines; data-lines artwork at the foot of every other chapter opener's page, swapping
 *   sides.
 * - No contents page (a whitepaper reads front to back).
 *
 * The palette is defined once here (`WHITEPAPER_PALETTE`) from the light theme's brand tokens;
 * the navy, which has no theme token, is `--atlas-brand-navy` (`blocks/whitepaper-blocks.css`).
 */
import { organizationWebsite } from "../../../pack/wording";
import type { ReactNode } from "react";
import { CoverLogo } from "./cover-logo";
import type { CoverFields } from "../cover-fields";
import cssText from "./whitepaper.css?raw";
import { coverPlacements, decorationMarker } from "./page-art";
import type { DesignPlacement, DocumentDesign } from "./types";
import type { DocumentCoverMark } from "./cover-logo";

export const WHITEPAPER_LABELS = {
  /** The organization's web address on the cover's foot (`organization.website`); none, no line. */
  site: organizationWebsite()?.site ?? null,
} as const;

/** The whitepaper's colours: brand tokens of the light theme, and the sample's navy. */
export const WHITEPAPER_PALETTE = Object.freeze({
  "--wp-green": "var(--atlas-brand-green)",
  "--wp-green-text": "var(--atlas-brand-green)",
  "--wp-navy": "var(--atlas-brand-navy)",
  "--wp-teal": "var(--atlas-brand-teal-ink)",
  "--wp-ink": "var(--foreground)",
  "--wp-body": "var(--foreground-2)",
  "--wp-muted": "var(--muted-foreground)",
  "--wp-rule": "var(--border)",
  "--wp-on-brand": "var(--primary-foreground)",
});

export const WHITEPAPER_PLACEMENTS: readonly DesignPlacement[] = Object.freeze([
  {
    on: "cover",
    art: "design/streak-light",
    at: "right-middle",
    size: 0.8,
    bleed: true,
  },
  {
    on: "chapter",
    art: "design/data-lines",
    at: "bottom-right",
    size: 0.45,
    bleed: true,
    every: 2,
    alternate: true,
  },
] as const);

const PLACEHOLDER = /\{\{([A-Za-z][A-Za-z0-9_-]{0,63})\}\}/g;

/**
 * Owner walk-through 2026-10-19: a template's `{{name}}` placeholders show as a labelled slot
 * on the page ("Title" in a dashed box) rather than raw braces; the fields panel fills them.
 */
function withPlaceholders(value: string): ReactNode {
  if (!PLACEHOLDER.test(value)) return value;
  PLACEHOLDER.lastIndex = 0;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const match of value.matchAll(PLACEHOLDER)) {
    if (match.index > at) parts.push(value.slice(at, match.index));
    const name = match[1]!;
    parts.push(
      <span
        key={`${match.index}`}
        data-slot="document-print-placeholder"
        data-name={name}
      >
        {name.charAt(0).toUpperCase() + name.slice(1).replace(/[_-]/g, " ")}
      </span>,
    );
    at = match.index + match[0].length;
  }
  if (at < value.length) parts.push(value.slice(at));
  return parts;
}

export function WhitepaperCover({
  fields,
  placements = WHITEPAPER_PLACEMENTS,
  logo,
}: {
  fields: CoverFields;
  placements?: readonly DesignPlacement[];
  /** DG-328 G: the published design's cover logo, its picture and place (`CoverLogo`). */
  logo?: DocumentCoverMark;
}) {
  return (
    <section data-slot="document-print-cover">
      {coverPlacements(placements).map((art) => (
        <span key={`${art.rule}-${art.art}`} {...decorationMarker(art)} />
      ))}
      <div data-slot="document-print-cover-head">
        <CoverLogo logo={logo?.art} rect={logo?.rect} inverse={logo?.inverse} />
        {fields.type ? (
          <span data-slot="document-print-type">
            {withPlaceholders(fields.type)}
          </span>
        ) : null}
      </div>
      {fields.logo ? (
        <img
          data-slot="document-print-customer-logo"
          src={fields.logo.url}
          alt={fields.logo.alt}
        />
      ) : null}
      <div data-slot="document-print-cover-main">
        {fields.category ? (
          <p data-slot="document-print-category">
            {withPlaceholders(fields.category)}
          </p>
        ) : null}
        <h1 data-slot="document-print-title">
          {withPlaceholders(fields.title)}
        </h1>
        {fields.subtitle ? (
          <p data-slot="document-print-subtitle">
            {withPlaceholders(fields.subtitle)}
          </p>
        ) : null}
      </div>
      {WHITEPAPER_LABELS.site ? (
        <p data-slot="document-print-cover-site">{WHITEPAPER_LABELS.site}</p>
      ) : null}
    </section>
  );
}

export const WHITEPAPER_DESIGN: DocumentDesign = Object.freeze({
  id: "whitepaper",
  label: "Whitepaper",
  css: cssText,
  variables: WHITEPAPER_PALETTE,
  Cover: WhitepaperCover,
  contents: false,
  running: Object.freeze([
    {
      box: "bottom-left",
      content: "mark",
      size: "7.5pt",
      weight: 600,
    },
    {
      box: "bottom-right",
      content: "title-page",
      size: "7.5pt",
      rule: true,
    },
  ] as const),
  placements: WHITEPAPER_PLACEMENTS,
});
