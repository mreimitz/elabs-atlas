/**
 * DG-605: the Artwork and Logos parts of one design system's read model. Pure: the caller hands in
 * the system's effective theme (`effective.artwork`, `effective.logos`) and, for artwork, what only
 * the server knows (usage counts, who added a piece, the colours an SVG draws with).
 *
 * Shapes (all JSON, small; every url is the theme-artwork read the Design area already uses):
 *
 *   ArtworkPart = { total, kinds: [{ kind, label, count, pieces: ArtworkPiece[] }] }
 *   ArtworkPiece = {
 *     id, label, kind, format | null, description | null,
 *     anchor: { position: "Top right" | null, bleed: boolean },
 *     colours: { followsTheme: boolean, swatches: string[] } | null, // swatches are #rrggbb
 *     grounds: { light: { url, shown }, dark: { url, shown } },     // shown: false = vanishes there
 *     usage: { count, assets: [{ id, kind, title }] } | null,      // readable assets placing it
 *     author: { id, name } | null,
 *     download: { url, filename },
 *   }
 *   LogosPart = {
 *     light: LogoVariant | null, dark: LogoVariant | null, others: LogoVariant[],
 *     clearSpace: { ratio, of: "height", text }, sizes: [{ id, label, width }], minWidth,
 *   }
 *   LogoVariant = { id, label, ground: "light" | "dark" | "any", role: "primary" | "inverse" | null,
 *                   format | null, url, download: { url, filename } }
 *
 * Every value the server cannot measure is null and the page hides its row, never a made-up zero:
 * `usage` is null when the usage read was partial (a bound or the read budget) or not taken,
 * `colours` when the picture is no SVG Atlas read (a PNG, a JPEG, a WebP, a large SVG), `author`
 * when the store names nobody for the picture (a frozen DG-178 one).
 *
 * `light` is the theme's primary logo (or a piece made for light grounds, or one that serves any
 * ground); `dark` is the inverse logo likewise. A logo serving any ground with no dark one beside
 * it fills both slots, so no slot is empty while Health says its ground has a logo. Kinds appear in `ARTWORK_KIND_ORDER`, empty ones
 * left out; pieces inside a kind sort by label.
 */

const IMAGE_PATTERN = /^sha256:[0-9a-f]{64}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const EXTENSIONS = Object.freeze({
  svg: "svg",
  png: "png",
  jpeg: "jpg",
  webp: "webp",
});

export const ARTWORK_KIND_ORDER = Object.freeze([
  "logo",
  "icon",
  "element",
  "background",
  "photo",
]);
export const ARTWORK_KIND_LABELS = Object.freeze({
  logo: "Logos",
  icon: "Icons",
  element: "Elements",
  background: "Backgrounds",
  photo: "Photos",
});
export const MAX_ARTWORK_PIECES = 600;
/** The longest label and description a piece shows (theme text is user data). */
export const MAX_ARTWORK_LABEL = 80;
export const MAX_ARTWORK_DESCRIPTION = 280;
/** The most colour swatches one piece lists. */
export const MAX_ARTWORK_SWATCHES = 8;
/** The most logos `others` lists. */
export const MAX_OTHER_LOGOS = 20;
/** The most assets one piece's usage names (the count covers them all). */
export const MAX_USAGE_ASSETS = 5;
/** The longest asset title a usage entry shows. */
export const MAX_USAGE_TITLE = 120;
/** The most distinct slugs one document's text is scanned for. */
export const MAX_REFS_PER_TEXT = 100;
/** The largest SVG whose colours are read, and the most bytes one system read decodes. */
export const MAX_COLOUR_SVG_BYTES = 64 * 1024;
export const MAX_COLOUR_READ_BYTES = 2 * 1024 * 1024;

/** The logo clear space and sizes every logo is shown with (a rule of the system, not stored). */
export const LOGO_CLEAR_SPACE = Object.freeze({
  ratio: 0.5,
  of: "height",
  text: "Keep half the logo's height free on every side.",
});
export const LOGO_SIZES = Object.freeze([
  Object.freeze({ id: "small", label: "Small", width: 96 }),
  Object.freeze({ id: "medium", label: "Medium", width: 160 }),
  Object.freeze({ id: "large", label: "Large", width: 240 }),
]);
export const LOGO_MIN_WIDTH = 64;

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
/** At most `max` code points (the contract counts code points). */
const clip = (text, max) => [...text].slice(0, max).join("");
const label = (slug, piece) =>
  clip(
    typeof piece?.label === "string" && piece.label.trim()
      ? piece.label.trim()
      : capital(slug.replace(/[-_]+/g, " ")),
    MAX_ARTWORK_LABEL,
  );
const urlOf = (image) => `/api/v1/theme-artwork?image=${image}`;
const formatOf = (piece) =>
  Object.hasOwn(EXTENSIONS, piece?.format) ? piece.format : null;
const kindOf = (piece) =>
  ARTWORK_KIND_ORDER.includes(piece?.kind) ? piece.kind : "element";
const toneOf = (piece) =>
  ["light", "dark", "any"].includes(piece?.tone) ? piece.tone : "any";
const download = (slug, piece) => ({
  url: urlOf(piece.image),
  filename: `${slug}.${EXTENSIONS[formatOf(piece) ?? "svg"]}`,
});

/** "top-right" as "Top right"; null when the piece names no anchor. */
function anchorWords(anchor) {
  if (typeof anchor !== "string" || !/^[a-z-]{1,40}$/.test(anchor)) return null;
  return capital(anchor.replace(/-/g, " "));
}

/**
 * The artwork of a system, grouped by kind.
 * `usage`: slug -> `[{ id, kind, title }]` (the readable assets placing it), or null when usage
 * was not measured (every piece then answers `usage: null`; a slug missing from a measured map
 * is used nowhere). `authors`: image hash -> `{ id, name }`; `colours`: image hash ->
 * `{ followsTheme, swatches }` (`svgColours`). A hash missing from those maps answers null.
 */
export function artworkPart(
  effective,
  { usage = null, authors = {}, colours = {} } = {},
) {
  const artwork = effective?.artwork ?? {};
  const groups = new Map(ARTWORK_KIND_ORDER.map((kind) => [kind, []]));
  let total = 0;
  for (const slug of Object.keys(artwork).sort()) {
    const piece = artwork[slug];
    if (!piece || !IMAGE_PATTERN.test(piece.image ?? "")) continue;
    if (total >= MAX_ARTWORK_PIECES) break;
    total += 1;
    const tone = toneOf(piece);
    const hash = piece.image.slice("sha256:".length);
    const drawn = Object.hasOwn(colours, hash) ? colours[hash] : null;
    const uses =
      usage === null
        ? null
        : Object.hasOwn(usage, slug) && Array.isArray(usage[slug])
          ? usage[slug]
          : [];
    const author = Object.hasOwn(authors, hash) ? authors[hash] : null;
    groups.get(kindOf(piece)).push({
      id: slug,
      label: label(slug, piece),
      kind: kindOf(piece),
      format: formatOf(piece),
      description:
        typeof piece.description === "string" && piece.description.trim()
          ? clip(piece.description.trim(), MAX_ARTWORK_DESCRIPTION)
          : null,
      anchor: {
        position: anchorWords(piece.anchor),
        bleed: piece.bleed === true,
      },
      colours: colourSummary(drawn),
      grounds: {
        light: { url: urlOf(piece.image), shown: tone !== "dark" },
        dark: { url: urlOf(piece.image), shown: tone !== "light" },
      },
      usage: uses === null ? null : usageSummaryOf(uses),
      author:
        typeof author?.id === "string" &&
        author.id.length > 0 &&
        author.id.length <= 256 &&
        typeof author.name === "string" &&
        author.name.trim()
          ? { id: author.id, name: clip(author.name.trim(), MAX_ARTWORK_LABEL) }
          : null,
      download: download(slug, piece),
    });
  }
  const kinds = [];
  for (const kind of ARTWORK_KIND_ORDER) {
    const pieces = groups
      .get(kind)
      .sort((a, b) => a.label.localeCompare(b.label));
    if (pieces.length)
      kinds.push({
        kind,
        label: ARTWORK_KIND_LABELS[kind],
        count: pieces.length,
        pieces,
      });
  }
  return { total, kinds };
}

/** A measured colour read as the contract carries it (`svgColours`), or null. */
function colourSummary(drawn) {
  if (!drawn || typeof drawn !== "object" || !Array.isArray(drawn.swatches))
    return null;
  const swatches = [
    ...new Set(
      drawn.swatches
        .filter((hex) => typeof hex === "string" && HEX.test(hex))
        .map((hex) => hex.toLowerCase()),
    ),
  ].slice(0, MAX_ARTWORK_SWATCHES);
  return { followsTheme: drawn.followsTheme === true, swatches };
}

const USAGE_ASSET_KINDS = new Set(["document", "document-design"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `[{ id, kind, title }]` as `{ count, assets }`: every distinct asset counted, five named. */
function usageSummaryOf(uses) {
  const seen = new Map();
  for (const use of uses)
    if (
      typeof use?.id === "string" &&
      UUID.test(use.id) &&
      USAGE_ASSET_KINDS.has(use.kind) &&
      !seen.has(use.id)
    )
      seen.set(use.id, {
        id: use.id,
        kind: use.kind,
        title: clip(
          typeof use.title === "string" && use.title.trim()
            ? use.title.trim()
            : "Untitled",
          MAX_USAGE_TITLE,
        ),
      });
  const assets = [...seen.values()].sort(
    (a, b) => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1),
  );
  return { count: assets.length, assets: assets.slice(0, MAX_USAGE_ASSETS) };
}

/** CSS colour words an SVG may paint with, as #rrggbb (the ones artwork uses; others are skipped). */
const NAMED = Object.freeze({
  white: "#ffffff",
  black: "#000000",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  gray: "#808080",
  grey: "#808080",
});
const PAINT =
  /(?:\b(?:fill|stroke|stop-color|color)\s*=\s*["']\s*|\b(?:fill|stroke|stop-color|color)\s*:\s*)([^"';}<>\s][^"';}<>]*)/gi;

/** One paint value as #rrggbb, "theme" when it follows the theme, or null (none, url(), …). */
function paintOf(raw) {
  const value = raw.trim().toLowerCase();
  if (value === "currentcolor" || value.startsWith("var(")) return "theme";
  const long = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(value);
  if (long) return `#${long[1]}`;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])[0-9a-f]?$/.exec(value);
  if (short)
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  const rgb =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,[^)]*)?\)$/.exec(
      value,
    );
  if (rgb) {
    const parts = rgb.slice(1, 4).map(Number);
    if (parts.every((n) => n <= 255))
      return `#${parts.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  }
  return Object.hasOwn(NAMED, value) ? NAMED[value] : null;
}

/**
 * The colours an SVG's text paints with (`fill`, `stroke`, `stop-color`, `color`, as attributes
 * or in a style), first seen first, at most `MAX_ARTWORK_SWATCHES`, and whether it paints with the
 * theme (`currentColor` or a CSS variable). Null for no text or a text too large to read.
 */
export function svgColours(text) {
  if (typeof text !== "string" || text.length > MAX_COLOUR_SVG_BYTES)
    return null;
  const swatches = [];
  let followsTheme = false;
  for (const match of text.matchAll(PAINT)) {
    const paint = paintOf(match[1]);
    if (paint === "theme") followsTheme = true;
    else if (paint && !swatches.includes(paint)) swatches.push(paint);
    if (swatches.length >= MAX_ARTWORK_SWATCHES && followsTheme) break;
  }
  return { followsTheme, swatches: swatches.slice(0, MAX_ARTWORK_SWATCHES) };
}

const DECORATION =
  /::decoration\{[^}\n]*?\bref\s*=\s*["']?design\/([a-z0-9][a-z0-9-]{0,63})["']?/g;

/** The artwork slugs a document's text places (`::decoration{ref="design/<slug>"}`), distinct. */
export function decorationSlugs(text) {
  if (typeof text !== "string") return [];
  const out = new Set();
  for (const match of text.matchAll(DECORATION)) {
    out.add(match[1]);
    if (out.size >= MAX_REFS_PER_TEXT) break;
  }
  return [...out];
}

/** The artwork slugs a document design's zones show (`content.art`), distinct. */
export function zoneArtSlugs(manifest) {
  const out = new Set();
  const visit = (value, depth) => {
    if (depth > 8 || out.size >= MAX_REFS_PER_TEXT || !value) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    const art = value.content?.art;
    if (typeof art === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(art))
      out.add(art);
    for (const child of Object.values(value)) visit(child, depth + 1);
  };
  visit(manifest, 0);
  return [...out];
}

/** The logos of a system: one variant per ground, the rest, the clear space and sizes. */
export function logosPart(effective) {
  const artwork = effective?.artwork ?? {};
  const logos = effective?.logos ?? {};
  // A piece without a tone of its own: the primary logo is made for light grounds, the inverse
  // one for dark grounds (as the theme names them), any other logo serves any ground.
  const variantOf = (slug, role) => {
    const piece = artwork[slug];
    if (!piece || !IMAGE_PATTERN.test(piece.image ?? "")) return null;
    return {
      id: slug,
      label: label(slug, piece),
      ground: ["light", "dark", "any"].includes(piece.tone)
        ? piece.tone
        : role === "primary"
          ? "light"
          : role === "inverse"
            ? "dark"
            : "any",
      role,
      format: formatOf(piece),
      url: urlOf(piece.image),
      download: download(slug, piece),
    };
  };
  const primary =
    typeof logos.primary === "string"
      ? variantOf(logos.primary, "primary")
      : null;
  const inverse =
    typeof logos.inverse === "string"
      ? variantOf(logos.inverse, "inverse")
      : null;
  const rest = Object.keys(artwork)
    .sort()
    .filter((slug) => kindOf(artwork[slug]) === "logo")
    .map((slug) => variantOf(slug, null))
    .filter((v) => v && v.id !== primary?.id && v.id !== inverse?.id);
  // A slot's candidates in order: its own named logo, the other named logo, the rest; a variant
  // made for the other ground never fills it. So a primary logo made for dark grounds counts as
  // the dark one, an inverse one made for light grounds as the light one.
  const candidates = (own, other, ground) =>
    [own, other, ...rest].filter(
      (v) => v && (v.ground === ground || v.ground === "any"),
    );
  const light = candidates(primary, inverse, "light")[0] ?? null;
  let dark =
    candidates(inverse, primary, "dark").find((v) => v.id !== light?.id) ??
    null;
  // One logo serving any ground fills both slots (`servesBothGrounds`), so the Logos page, the
  // overview and the Health items agree: a lone "any" logo leaves no slot empty.
  if (!dark && servesBothGrounds(light)) dark = light;
  const placed = new Set([light?.id, dark?.id]);
  const others = [primary, inverse, ...rest]
    .filter((v) => v && !placed.has(v.id))
    .slice(0, MAX_OTHER_LOGOS);
  return {
    light,
    dark,
    others,
    clearSpace: { ...LOGO_CLEAR_SPACE },
    sizes: LOGO_SIZES.map((size) => ({ ...size })),
    minWidth: LOGO_MIN_WIDTH,
  };
}

/** Whether a variant is one logo serving both grounds (so it fills both slots). */
export function servesBothGrounds(variant) {
  return variant?.ground === "any";
}

/**
 * The Health items "logo variant missing": one per ground, ok when the Logos part's slot for that
 * ground holds a logo (`logosPart`'s `light` and `dark`, where one serving any ground fills both),
 * so Health says exactly what the Logos page and the overview show. Same ids and words as the
 * inline items of `healthItems` they replace.
 */
export function logoVariantHealthItems(part, { builtIn = false } = {}) {
  return ["light", "dark"].map((ground) => {
    const has = part?.[ground] != null;
    return {
      id: `logo-${ground}`,
      status: has ? "ok" : "warning",
      text: has
        ? `A logo for ${ground} backgrounds is set.`
        : `No logo for ${ground} backgrounds.`,
      action: has || builtIn ? null : { kind: "upload", page: "logos" },
    };
  });
}
