/**
 * DG-609: what the PowerPoint (design-import-pptx.mjs) and PDF (design-import-pdf.mjs) design
 * system extractors share. Pure: no I/O, no clock, no network.
 *
 * Both extractors answer `{ data, checks, problems, pictures }`:
 *
 * - `data` is a `DesignMdData` (design-md.mjs), the shape `parseDesignMd` answers for DESIGN.md;
 * - `checks` is `[{ part, key, from }]`, one entry per value the extractor filled (lead decision
 *   2026-12-20: every value taken from a PowerPoint or a PDF carries a "check this" mark).
 *   `part` is one of `CHECK_PARTS`; `key` names the value inside its part (a colour's role, a
 *   type row's use, a scale step's label, a logo's ground, an artwork slug, the Atlas slide layout filled);
 *   `from` says in plain words where in the file it was found;
 * - `problems` is `[{ line: null, message }]`, what was found but not taken;
 * - `pictures` is `[{ slug, name, mediaType, bytes, use, kind }]`, `use` one of `PICTURE_USES`,
 *   `kind` the theme artwork kind it was bounded as, each named by a logo or artwork row of `data`
 *   with the same slug.
 *
 * The PowerPoint extractor adds `slides`, the slide layouts for the story design
 * (design-import-slide-layouts.mjs).
 *
 * A file an extractor cannot read is refused with `DesignImportError`, which carries the
 * transport mapping the PowerPoint template import already answers (template-import-services):
 * a bound is 413 `request-too-large`, anything else 422 `validation-failed`. `reason` names the
 * cause as a stable code; the message never echoes the file.
 */
import {
  SMALL_THEME_ARTWORK_BYTES,
  themeArtworkFormat,
  themeArtworkLimit,
} from "../../src/spec/theme-artwork-rules.mjs";

export const CHECK_PARTS = Object.freeze([
  "colours",
  "type",
  "scale",
  "logos",
  "artwork",
  "layouts",
  "brand",
]);
export const PICTURE_USES = Object.freeze([
  "logo-light",
  "logo-dark",
  "artwork",
]);

/** The most pictures one import takes (logos and artwork together); the rest is a problem. */
export const MAX_IMPORT_PICTURES = 24;
/** The most picture bytes one import takes in all; a picture past it is a problem. */
export const MAX_IMPORT_PICTURE_BYTES = 32 * 1024 * 1024;
/** The most colours, type rows and layouts one import takes; the rest is a problem. */
export const MAX_IMPORT_COLOURS = 48;
export const MAX_IMPORT_TYPE = 8;
export const MAX_IMPORT_LAYOUTS = 100;
/** The most problems one import lists; one more line says how many were left out. */
export const MAX_IMPORT_PROBLEMS = 100;
export { SMALL_THEME_ARTWORK_BYTES };

/** The longest label, family or place an extractor keeps (code points). */
export const MAX_IMPORT_TEXT = 200;

/** The package reader's bound codes (as template-import-services counts them): 413. */
export const PACKAGE_BOUND_CODES = Object.freeze([
  "package-too-large",
  "too-many-entries",
  "entry-too-large",
  "compression-ratio",
  "xml-too-large",
]);

export class DesignImportError extends Error {
  /**
   * `reason` is the stable cause (a package reader code, or this module's own); `bound` says
   * whether a size or count bound refused the file (413) rather than its content (422).
   */
  constructor(reason, { bound = false, what = "file" } = {}) {
    super(
      bound
        ? `The ${what} is larger than an import may be (${reason}).`
        : `The ${what} is not one Atlas can start a design system from (${reason}).`,
    );
    this.name = "DesignImportError";
    this.reason = reason;
    this.status = bound ? 413 : 422;
    this.code = bound ? "request-too-large" : "validation-failed";
  }
}

/** One line of file text: control characters and whitespace runs as one space, capped. */
export function cleanText(value, max = MAX_IMPORT_TEXT) {
  if (typeof value !== "string") return null;
  const one = value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const capped = [...one].slice(0, max).join("").trim();
  return capped === "" ? null : capped;
}

/** A slug of `text` (lowercase letters, digits, single hyphens, at most 48), else `fallback`. */
export function slugOf(text, fallback) {
  const slug = String(text ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^[^a-z]+/, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  return slug || fallback;
}

/** `DesignMdData` with nothing filled. */
export const emptyData = () => ({
  name: null,
  packageName: null,
  version: null,
  description: null,
  colours: [],
  type: [],
  scale: [],
  logos: { light: null, dark: null, others: [] },
  artwork: [],
  rules: [],
});

/** The DESIGN.md format word of a media type (`jpeg`, not `jpg`), or null. */
export const formatOfMediaType = (mediaType) => themeArtworkFormat(mediaType);

/**
 * The collector both extractors fill. `check(part, key, from)` records one mark; `problem(text)`
 * one problem (capped); `picture(...)` takes a picture under the count, byte and per-kind bounds
 * and answers its slug, or null with a problem when a bound leaves it out.
 */
export function createCollector() {
  const data = emptyData();
  const checks = [];
  const problems = [];
  const pictures = [];
  const slugs = new Set();
  let omitted = 0;
  let pictureBytes = 0;
  let picturesLeft = 0;

  const problem = (message) => {
    if (problems.length < MAX_IMPORT_PROBLEMS)
      problems.push({ line: null, message });
    else omitted += 1;
  };
  const check = (part, key, from) => {
    if (!CHECK_PARTS.includes(part)) throw new Error(`unknown part ${part}`);
    checks.push({
      part,
      key: String(key),
      from: cleanText(from, 400) ?? "the file",
    });
  };
  const uniqueSlug = (wanted) => {
    const base = slugOf(wanted, "picture");
    let slug = base;
    for (let n = 2; slugs.has(slug); n += 1) slug = `${base}-${n}`;
    slugs.add(slug);
    return slug;
  };
  /**
   * Takes one picture: `{ slug, name, mediaType, bytes, use, kind }` (kind as the theme artwork
   * rules know it). Answers the slug it was stored under, or null when it was left out.
   */
  const picture = ({ slug, name, mediaType, bytes, use, kind }) => {
    const format = themeArtworkFormat(mediaType);
    const label = cleanText(name) ?? slug;
    if (!format || !(bytes instanceof Uint8Array) || bytes.length === 0) {
      problem(
        `The picture "${label}" is not a PNG, JPEG or SVG Atlas can store; it was not taken.`,
      );
      return null;
    }
    if (pictures.length >= MAX_IMPORT_PICTURES) {
      picturesLeft += 1;
      return null;
    }
    const limit = themeArtworkLimit(format, kind);
    if (bytes.length > limit) {
      problem(
        `The picture "${label}" is larger than a ${kind} may be (${limit === SMALL_THEME_ARTWORK_BYTES ? "512 KB" : "8 MB"}); it was not taken.`,
      );
      return null;
    }
    if (pictureBytes + bytes.length > MAX_IMPORT_PICTURE_BYTES) {
      picturesLeft += 1;
      return null;
    }
    pictureBytes += bytes.length;
    const stored = uniqueSlug(slug);
    // `kind` rides along so the picture store judges its size as the theme will (DG-609 D5).
    pictures.push({ slug: stored, name: label, mediaType, bytes, use, kind });
    return stored;
  };
  const finish = () => {
    if (picturesLeft)
      problem(
        `${picturesLeft} more picture${picturesLeft === 1 ? " was" : "s were"} left out: an import takes at most ${MAX_IMPORT_PICTURES} pictures and ${MAX_IMPORT_PICTURE_BYTES / (1024 * 1024)} MB.`,
      );
    if (omitted)
      problems.push({
        line: null,
        message: `${omitted} more problem${omitted === 1 ? " was" : "s were"} not listed.`,
      });
    return { data, checks, problems, pictures };
  };
  return { data, check, problem, picture, finish };
}
