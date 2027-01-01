/**
 * DG-609: a design system started from a PowerPoint (`.pptx` or `.potx`). Server-only and pure:
 * no filesystem, no network, no clock. `extractPresentation(bytes, options)` reads the file
 * through the bounded PowerPoint template importer (`importPresentation`, story-import.mjs, and
 * its package reader, ooxml-package.mjs; no second ZIP or XML reader) and answers
 * `{ data, checks, problems, pictures, slides }` (design-import-common.mjs; `slides` is this
 * reader's own).
 *
 * What it takes, all from the first slide master:
 *
 * - the theme's colour scheme, by SLOT (never by value) into the brand colour roles:
 *   `THEME_ROLES` (RS-18, the slots the template import maps), plus `accent2`, which that map
 *   leaves out, as `brand.accent-strong`. Light values only: a theme has one colour scheme, so
 *   no dark value is filled (a dark variant only where the file really has one);
 * - the theme's major and minor fonts, as the `Headings` and `Text` type rows;
 * - the master's title and body text sizes, as the `Title` and `Body` scale steps (pt), only
 *   where the master sets them;
 * - the slide layouts, as `slides` (design-import-slide-layouts.mjs `slideLayoutsOf`, which
 *   states which layout is picked), for the mapper to write into the story design. Each picked
 *   one has a `layouts` check keyed by the Atlas layout it fills; the mapper drops the check of
 *   a layout that does not go in;
 * - the logos: the template importer's bottom-left logo on its reference layouts (`logo` on a
 *   light layout is the light logo, on a dark one the dark logo; `logo-inverse` the dark logo),
 *   then the master's own small pictures (at most a fifth of the slide each way) for a ground
 *   still empty. The master carries no ground of its own here, so a master logo only fills the
 *   light ground; a dark logo is only ever the one the file places on a dark layout;
 * - artwork: each other distinct picture the template importer takes (the contrail and each
 *   layout's largest picture), then the master's other pictures, bounded by count and bytes
 *   (`MAX_IMPORT_PICTURES`, `MAX_IMPORT_PICTURE_BYTES`, the theme artwork size per kind).
 *
 * Every value it fills carries exactly one check (lead decision 2026-12-20). What it finds but
 * does not take (an unsafe SVG, a plain filled shape, a picture past a bound, an empty theme
 * slot) is a problem. A file the reader refuses is a `DesignImportError`: a bound is 413, any
 * other refusal 422, as the template import answers.
 */
import { PACKAGE_LIMITS } from "./ooxml-package.mjs";
import {
  importPresentation,
  PackageError,
  THEME_ROLES,
} from "./story-import.mjs";
import { roleLabel } from "./design-system-roles.mjs";
import {
  cleanText,
  createCollector,
  DesignImportError,
  formatOfMediaType,
  MAX_IMPORT_LAYOUTS,
  PACKAGE_BOUND_CODES,
  SMALL_THEME_ARTWORK_BYTES,
} from "./design-import-common.mjs";
import { slideLayoutsOf } from "./design-import-slide-layouts.mjs";

/** Limits of a design import: the reader's defaults, the archive held to the upload cap. */
export const DESIGN_IMPORT_PACKAGE_LIMITS = Object.freeze({
  ...PACKAGE_LIMITS,
  maxArchiveBytes: 16 * 1024 * 1024,
});

/**
 * Brand colour role to theme slot, in the order the rows are written. `THEME_ROLES` plus
 * `accent2`, which the template map leaves out. `surface-dark-deep` is not taken: the template
 * import derives it, and a design import fills only what the file holds.
 */
export const PPTX_COLOUR_ROLES = Object.freeze(
  [
    ["surface", THEME_ROLES.surface],
    ["surface-alt", THEME_ROLES["surface-alt"]],
    ["surface-dark", THEME_ROLES["surface-dark"]],
    ["ink", THEME_ROLES.ink],
    ["ink-strong", THEME_ROLES["ink-strong"]],
    ["ink-inverse", THEME_ROLES["ink-inverse"]],
    ["accent", THEME_ROLES.accent],
    ["accent-strong", "accent2"],
    ["accent-2", THEME_ROLES["accent-2"]],
    ["highlight", THEME_ROLES.highlight],
    ["contrast", THEME_ROLES.contrast],
    ["muted", THEME_ROLES.muted],
    ["link", THEME_ROLES.link],
    ["link-visited", THEME_ROLES["link-visited"]],
  ].map(([role, slot]) => Object.freeze([`brand.${role}`, slot])),
);

/**
 * A master picture this small (each way, as a share of the slide) may be a logo. Keep it at or
 * under 0.3: the template reader (story-import.mjs) takes a picture wider than that along the top
 * edge as artwork of its own, and a logo it also took would be reported as "not placed".
 */
const LOGO_SHARE = 0.2;
/** A picture this large (each way) is a background. */
const BACKGROUND_SHARE = 0.9;
const HEX = /^#?([0-9a-f]{6})$/i;

const quoted = (text) => `"${text}"`;

/** Where a picture of the artwork list of a template import sits, in plain words. */
function placeOf(entry, name) {
  const shape = cleanText(name ?? entry?.shape);
  const layout = cleanText(entry?.layout);
  const where = layout ? `layout ${quoted(layout)}` : "the slide master";
  return shape ? `${where}, picture ${quoted(shape)}` : where;
}

/** The artwork kind of a picture: raster pictures that fill the slide or are large are not elements. */
function kindOf({ extension, bytes, at, anchor }, width, height) {
  if (extension === "svg") return "element";
  const full =
    anchor === "full" ||
    (at &&
      at.w >= width * BACKGROUND_SHARE &&
      at.h >= height * BACKGROUND_SHARE);
  if (full) return "background";
  return bytes > SMALL_THEME_ARTWORK_BYTES ? "photo" : "element";
}

function refusal(error) {
  return new DesignImportError(error.code, {
    bound: PACKAGE_BOUND_CODES.includes(error.code),
    what: "PowerPoint file",
  });
}

/**
 * Reads a PowerPoint's slide master into a design system draft. `bytes` is the file (a Buffer
 * or Uint8Array); `options.limits` overrides the package reader's bounds.
 */
export function extractPresentation(bytes, options = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0)
    throw new DesignImportError("not-a-package", { what: "PowerPoint file" });
  let result;
  try {
    result = importPresentation(bytes, {
      withMedia: true,
      limits: { ...DESIGN_IMPORT_PACKAGE_LIMITS, ...(options.limits ?? {}) },
    });
  } catch (error) {
    if (error instanceof PackageError) throw refusal(error);
    throw error;
  }
  const { data, check, problem, picture, finish } = createCollector();
  const width = result.canvas.width;
  const height = result.canvas.height;
  const themeName = cleanText(result.theme.name);
  const ofTheme = themeName ? ` of the theme ${quoted(themeName)}` : "";

  // Colours, by slot.
  const emptySlots = [];
  for (const [role, slot] of PPTX_COLOUR_ROLES) {
    const match = HEX.exec(result.theme.slots?.[slot] ?? "");
    if (!match) {
      if (!emptySlots.includes(slot)) emptySlots.push(slot);
      continue;
    }
    data.colours.push({
      role,
      label: roleLabel(role),
      light: `#${match[1].toLowerCase()}`,
      dark: null,
    });
    check("colours", role, `theme colour ${slot}${ofTheme}`);
  }
  if (emptySlots.length)
    problem(
      `The theme has no colour in ${emptySlots.join(", ")}; those roles were left empty.`,
    );

  // Type: the major font for headings, the minor font for text.
  const heading = cleanText(result.theme.heading);
  const body = cleanText(result.theme.font);
  for (const [use, family, from] of [
    ["Headings", heading, `the heading font (major font)${ofTheme}`],
    ["Text", body, `the body font (minor font)${ofTheme}`],
  ]) {
    if (!family) continue;
    data.type.push({
      use,
      family,
      weights: [],
      embedding: "missing",
      licence: null,
    });
    check("type", use, from);
  }
  if (!heading && !body) problem("The theme names no fonts.");

  // Scale: the master's title and body text sizes, where it sets them.
  for (const [label, size, family, style] of [
    ["Title", result.master?.sizes?.title, heading, "title"],
    ["Body", result.master?.sizes?.body, body, "body"],
  ]) {
    if (!(Number.isFinite(size) && size > 0)) continue;
    data.scale.push({
      label,
      surface: "slides",
      size,
      leading: null,
      unit: "pt",
      weight: null,
      family: family ?? null,
    });
    check("scale", label, `the slide master's ${style} text style`);
  }

  // Pictures. `taken` holds every media part already used, so no picture is taken twice.
  const taken = new Set();
  const unsafe = (name) =>
    problem(
      `The SVG picture ${quoted(cleanText(name) ?? "picture")} carries scripts, links or embedded content; it was not taken.`,
    );
  const pieceOf = (id) =>
    (result.pieces ?? []).find((p) => p.part && p.usedBy?.includes(id));
  const entryOf = (id) => (result.artwork ?? []).find((a) => a.id === id);

  // Where a logo the import took sits, and the files it took as logos (for the slide layouts).
  let logoAt = null;
  const logoParts = [];
  const fillLogo = (ground, source, from) => {
    const label = cleanText(source.name) ?? "Logo";
    const slug = picture({
      slug: `logo-${ground}`,
      name: label,
      mediaType: source.mediaType,
      bytes: source.data,
      use: `logo-${ground}`,
      kind: "logo",
    });
    if (!slug) return;
    logoAt ??= source.at ?? null;
    logoParts.push(source.part);
    data.logos[ground] = {
      slug,
      label,
      format: formatOfMediaType(source.mediaType),
    };
    check("logos", ground, from);
  };
  const takeLayoutLogo = (id, ground) => {
    const entry = entryOf(id);
    const piece = pieceOf(id);
    if (!entry || !piece || data.logos[ground]) return;
    taken.add(piece.part);
    if (piece.safe === false) return unsafe(entry.shape);
    if (!piece.data) return;
    fillLogo(
      ground,
      {
        name: entry.shape,
        mediaType: piece.mediaType,
        data: piece.data,
        at: entry.at,
        part: piece.part,
      },
      placeOf(entry),
    );
  };
  const logoEntry = entryOf("logo");
  if (logoEntry)
    takeLayoutLogo("logo", logoEntry.surface === "dark" ? "dark" : "light");
  takeLayoutLogo("logo-inverse", "dark");

  const masterPictures = result.master?.pictures ?? [];
  const looksLikeLogo = (p) =>
    p.at.w <= width * LOGO_SHARE && p.at.h <= height * LOGO_SHARE;
  const masterArtwork = [];
  for (const p of masterPictures) {
    if (taken.has(p.part)) continue;
    if (p.safe === false) {
      taken.add(p.part);
      unsafe(p.name);
      continue;
    }
    if (!p.data) continue;
    if (looksLikeLogo(p) && !data.logos.light) {
      taken.add(p.part);
      fillLogo("light", p, placeOf(null, p.name));
      continue;
    }
    masterArtwork.push(p);
  }

  const addArtwork = (wanted, label, source, kind, from) => {
    const slug = picture({
      slug: wanted,
      name: label,
      mediaType: source.mediaType,
      bytes: source.data,
      use: "artwork",
      kind,
    });
    if (!slug) return;
    data.artwork.push({
      slug,
      label,
      kind,
      format: formatOfMediaType(source.mediaType),
      description: null,
    });
    check("artwork", slug, from);
  };
  for (const piece of result.pieces ?? []) {
    const entry = entryOf(piece.usedBy?.[0]);
    if (!piece.part) {
      const layout = cleanText(entry?.layout);
      problem(
        `A plain filled shape on ${layout ? `layout ${quoted(layout)}` : "the slide master"} was not taken as artwork.`,
      );
      continue;
    }
    if (taken.has(piece.part)) continue;
    taken.add(piece.part);
    if (piece.safe === false) {
      unsafe(entry?.shape);
      continue;
    }
    if (!piece.data) continue;
    const label = cleanText(entry?.shape) ?? piece.usedBy?.[0] ?? "Artwork";
    addArtwork(
      piece.usedBy?.[0] ?? label,
      label,
      piece,
      kindOf(
        {
          extension: piece.extension,
          bytes: piece.data.length,
          at: entry?.at,
          anchor: entry?.anchor,
        },
        width,
        height,
      ),
      placeOf(entry),
    );
  }
  for (const p of masterArtwork) {
    if (taken.has(p.part)) continue;
    taken.add(p.part);
    const label = cleanText(p.name) ?? "Master picture";
    addArtwork(
      `master-${label}`,
      label,
      p,
      looksLikeLogo(p)
        ? "logo"
        : kindOf(
            { extension: p.extension, bytes: p.data.length, at: p.at },
            width,
            height,
          ),
      placeOf(null, p.name),
    );
  }

  // Slide layouts: the picked ones for the story design, each with its check.
  const slides = slideLayoutsOf(result, { logoAt, logoParts });
  for (const { layout, name, index } of slides.layouts)
    check("layouts", layout, `slide master, layout ${index}: ${quoted(name)}`);
  if (slides.omitted)
    problem(
      `${slides.omitted} more layouts were not listed: an import lists at most ${MAX_IMPORT_LAYOUTS}.`,
    );

  return { ...finish(), slides };
}
