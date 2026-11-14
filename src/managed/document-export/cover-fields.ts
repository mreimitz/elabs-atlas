/**
 * DG-141 step 5: what a document's PDF cover and page frame show, as pure data (no React, no
 * browser). One shared layout serves every document kind (owner decision 2 of 2026-10-16); the
 * cover holds only the fields the document has:
 *
 * - title: the front matter `title`, else the document's name;
 * - customer: the front matter `customer`, when it has one;
 * - author: the front matter `author`, else the document owner's display name, when known;
 * - version: the front matter `version`, else the publication number when a publication is
 *   exported, else "Draft";
 * - date: the export date;
 * - customer logo: only when the caller passes an image URL for it (`customerLogo`), with the
 *   customer's name as its alt text, and only a URL the print may load (`safeLogoUrl`: a
 *   `blob:` or page URL of the page's own origin, or a raster `data:image/`). Where that image
 *   comes from is a follow-up: nothing in the document names a customer logo yet.
 *
 * DG-166 adds three optional fields a design's cover may show (the plain design shows none of
 * them, so its cover is unchanged): `type`, the cover's label ("Whitepaper"); `category`, the
 * eyebrow above the title; and `subtitle`, under the title. Each is a non-empty text or a number,
 * else absent. The design itself is the front matter `design`, else the kind's export style's,
 * else plain (`designOf`, the registry's `documentDesignOf`).
 *
 * The audience is the front matter `audience`; anything but `customer` (or none) is internal.
 * The footer says "Internal" for exactly the two internal export styles (`internal-reference`,
 * `internal-report`) and nothing for the others or a document without a kind.
 */
import {
  documentDesignOf,
  documentKind,
  type DocumentDesignId,
  type DocumentExportStyle,
} from "../../../server/managed/document-kinds.mjs";

export type ExportAudience = "internal" | "customer";

export const COVER_LABELS = {
  customer: "Customer",
  author: "Author",
  version: "Version",
  date: "Date",
  draft: "Draft",
  logoAlt: (customer: string) => `${customer} logo`,
  logoAltNoCustomer: "Customer logo",
  internal: "Internal",
} as const;

export interface CoverInput {
  /** The document's front matter mapping (`readFrontMatter(text).value`); null for none. */
  frontMatter: Record<string, unknown> | null;
  /** The document's name, the title when the front matter has none. */
  name: string;
  /** The document owner's display name, the author when the front matter names none. */
  ownerName?: string | null;
  /** The publication's number when a publication is exported; absent for a revision. */
  publicationNumber?: number | null;
  /** The export date. */
  exportDate: Date;
  /** The customer logo's image URL, when the caller has one. */
  customerLogo?: string | null;
  /** The page's origin; a logo URL of another origin is not drawn (absent: only `data:`). */
  origin?: string;
  /** The locale and time zone the date is written in (tests fix them; default: the browser's). */
  locale?: string;
  timeZone?: string;
}

export interface CoverFields {
  title: string;
  customer?: string;
  author?: string;
  version: string;
  date: string;
  logo?: { url: string; alt: string };
  /** DG-166: the cover's label, such as "Whitepaper" (front matter `type`). */
  type?: string;
  /** DG-166: the eyebrow above the title (front matter `category`). */
  category?: string;
  /** DG-166: the line under the title (front matter `subtitle`). */
  subtitle?: string;
}

/** A front matter value as cover text: a non-empty string, or a finite number; else absent. */
function textOf(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

export function coverFields(input: CoverInput): CoverFields {
  const fm = input.frontMatter ?? {};
  const customer = textOf(fm.customer);
  const author = textOf(fm.author) ?? textOf(input.ownerName);
  const publication =
    typeof input.publicationNumber === "number" &&
    Number.isInteger(input.publicationNumber) &&
    input.publicationNumber > 0
      ? String(input.publicationNumber)
      : undefined;
  const logoUrl = safeLogoUrl(textOf(input.customerLogo), input.origin);
  const type = textOf(fm.type);
  const category = textOf(fm.category);
  const subtitle = textOf(fm.subtitle);
  return {
    title: textOf(fm.title) ?? (input.name.trim() || input.name),
    ...(customer ? { customer } : {}),
    ...(author ? { author } : {}),
    version: textOf(fm.version) ?? publication ?? COVER_LABELS.draft,
    date: new Intl.DateTimeFormat(input.locale ?? "en-GB", {
      dateStyle: "long",
      ...(input.timeZone ? { timeZone: input.timeZone } : {}),
    }).format(input.exportDate),
    ...(logoUrl
      ? {
          logo: {
            url: logoUrl,
            alt: customer
              ? COVER_LABELS.logoAlt(customer)
              : COVER_LABELS.logoAltNoCustomer,
          },
        }
      : {}),
    ...(type ? { type } : {}),
    ...(category ? { category } : {}),
    ...(subtitle ? { subtitle } : {}),
  };
}

/**
 * DG-166: the design the document prints with (`documentDesignOf` of the registry). DG-329: a
 * document neither its `design:` nor its kind chooses for takes the tenant's default.
 */
export function designOf(
  frontMatter: Record<string, unknown> | null,
  tenantDefault: string | null = null,
): DocumentDesignId {
  return documentDesignOf(frontMatter, tenantDefault);
}

/** The export's audience: the front matter `audience`; missing or anything else is internal. */
export function exportAudienceOf(
  frontMatter: Record<string, unknown> | null,
): ExportAudience {
  return frontMatter?.audience === "customer" ? "customer" : "internal";
}

/** The export style of the front matter's document kind; null for none or an unknown kind. */
export function exportStyleOf(
  frontMatter: Record<string, unknown> | null,
): DocumentExportStyle | null {
  return documentKind(frontMatter?.kind)?.exportStyle ?? null;
}

const INTERNAL_STYLES: readonly DocumentExportStyle[] = [
  "internal-reference",
  "internal-report",
];

/** What the footer says beside the page number: "Internal" for the two internal styles. */
export function footerMarkOf(style: DocumentExportStyle | null): string | null {
  return style !== null && INTERNAL_STYLES.includes(style)
    ? COVER_LABELS.internal
    : null;
}

/** A raster image written into the URL; SVG is not (it can carry script and links). */
const LOGO_DATA = /^data:image\/(?:png|jpeg|gif|webp|avif)[;,]/i;

/**
 * `url` when the cover may draw it as the customer logo: a raster `data:image/`, or a `blob:`,
 * `https:` or `http:` URL (a relative one too) of `origin`. Anything else: undefined.
 */
export function safeLogoUrl(
  url: string | null | undefined,
  origin?: string,
): string | undefined {
  if (!url) return undefined;
  if (LOGO_DATA.test(url)) return url;
  if (!origin) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url, origin);
  } catch {
    return undefined;
  }
  if (!["blob:", "https:", "http:"].includes(parsed.protocol)) return undefined;
  return parsed.origin === origin ? parsed.href : undefined;
}
