/**
 * DG-168: the catalog's Design family, brand artwork for documents. Pure: no I/O, no Node APIs,
 * so the hosted server, the content engine and the browser share it.
 *
 * The pieces are release content: their metadata is `catalog/design.yaml` (one mapping per
 * slug), their file `public/icons/design/<slug>.<ext>` (SVG by default; DG-222-C added PNG and
 * JPEG for artwork extracted from a slide master, `format` in the catalog), served at
 * `designSrc(slug)`. They are not
 * a vendor and never a diagram node: no folder, no pinning, no revisions, no per-piece
 * permissions; whoever may read the catalog may read them. A document places one with
 * `::decoration{ref="design/<slug>" at=… size=… bleed=…}` (document-references.mjs checks the
 * attributes); `at` and `size` default from the piece's `anchor` and `size`, `bleed` from its
 * `bleed`.
 *
 * Exports
 * - `DESIGN_FAMILIES`, `DESIGN_TONES`, `DESIGN_ANCHORS` (the decoration anchors),
 *   `DESIGN_FORMATS` (`svg`, `png`, `jpeg`), `DESIGN_FILES` (the release's pieces, slug to file
 *   extension) and `DESIGN_SLUGS` (its keys: the one list the server's document inspection
 *   checks a slug against; a unit test keeps both equal to `catalog/design.yaml` and the files).
 * - `designSlugOf(ref)`, `designSrc(slug)`, `decorationSnippet(slug)`.
 * - `parseDesignCatalog(text)` `{ entries, problems }`: entries in file order, each
 *   `{ name: "design/<slug>", slug, label, description, family, anchor, bleed, size, tone,
 *   format, source, curated, tags, aliases, src }`; an entry with a problem is left out and named in
 *   `problems`.
 * - `designCatalogOf(engine)` the content engine's family (`DESIGN_CATALOG_TEXT`), read once.
 * - `searchDesign`, `designBrief`, `designEntryDetail`: the MCP catalog tools' view.
 * - `decorationMarker(attributes, entries)` the marker values with the defaults filled, or null
 *   for a reference that names no piece; `decorationMarkerAttributes(marker)` and
 *   `decorationMarkerHtml(marker)` the marker every body surface renders:
 *   `<span data-slot="atlas-decoration" data-src="/icons/design/<slug>.<ext>" data-at="<anchor>"
 *   data-size="<0.05-1>" data-bleed="true|false" aria-hidden="true"></span>`.
 * - `decorationDiagnostics(parsed, slugs)` one `bad-ref` warning per `::decoration` whose
 *   well-formed `design/<slug>` names no piece (the value's range); it is drawn as nothing.
 */
import { parse } from "yaml";
import {
  DESIGN_EXTENSIONS,
  DESIGN_FILES,
  DESIGN_FORMATS,
  designSrc,
} from "./design-files.mjs";
import {
  DECORATION_ANCHORS,
  DESIGN_REF,
  decorationPosition,
  decorationSize,
} from "./document-references.mjs";

export const DESIGN_FAMILIES = Object.freeze([
  "streak",
  "data-lines",
  "swoosh",
  "background",
  "logo",
]);
export const DESIGN_TONES = Object.freeze(["light", "dark"]);
export const DESIGN_ANCHORS = DECORATION_ANCHORS;
export { DESIGN_FILES, DESIGN_FORMATS, designSrc };
/** The release's pieces, in `catalog/design.yaml` order. */
export const DESIGN_SLUGS = Object.freeze(Object.keys(DESIGN_FILES));
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FIELDS = new Set([
  "name",
  "description",
  "family",
  "anchor",
  "bleed",
  "size",
  "tone",
  "format",
  "source",
  "curated",
  "tags",
  "aliases",
]);
const MAX_TEXT = 1000;

/** The slug a `design/<slug>` reference names, or null. */
export function designSlugOf(ref) {
  if (typeof ref !== "string") return null;
  const match = DESIGN_REF.exec(ref);
  return match ? match[1] : null;
}
/** The directive that places a piece with its catalog defaults. */
export const decorationSnippet = (slug) => `::decoration{ref="design/${slug}"}`;

const text = (value) =>
  typeof value === "string" && value.trim() !== "" && value.length <= MAX_TEXT;
const words = (value) =>
  value === undefined ||
  (Array.isArray(value) &&
    value.length <= 20 &&
    value.every((v) => typeof v === "string" && v.length <= 64));

/** The problem of one entry, or null. */
function entryProblem(slug, raw) {
  if (!SLUG.test(slug)) return "the key must be a lowercase slug";
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    return "must be a mapping of fields";
  for (const key of Object.keys(raw))
    if (!FIELDS.has(key)) return `has an unknown field ${key}`;
  if (!text(raw.name)) return "needs a name";
  if (!text(raw.description)) return "needs a description";
  if (!DESIGN_FAMILIES.includes(raw.family))
    return `family is one of ${DESIGN_FAMILIES.join(", ")}`;
  if (!DESIGN_ANCHORS.includes(raw.anchor))
    return `anchor is one of ${DESIGN_ANCHORS.join(", ")}`;
  if (typeof raw.bleed !== "boolean") return "bleed is true or false";
  if (typeof raw.size !== "number" || !(raw.size >= 0.05 && raw.size <= 1))
    return "size is a share of the page width from 0.05 to 1";
  if (!DESIGN_TONES.includes(raw.tone))
    return `tone is one of ${DESIGN_TONES.join(", ")}`;
  if (raw.format !== undefined && !DESIGN_FORMATS.includes(raw.format))
    return `format is one of ${DESIGN_FORMATS.join(", ")}`;
  if (
    Object.hasOwn(DESIGN_FILES, slug) &&
    DESIGN_FILES[slug] !== DESIGN_EXTENSIONS[raw.format ?? "svg"]
  )
    return `format must match the release file (.${DESIGN_FILES[slug]})`;
  if (!text(raw.source)) return "needs a source";
  if (typeof raw.curated !== "boolean") return "curated is true or false";
  if (!words(raw.tags)) return "tags is a list of short words";
  if (!words(raw.aliases)) return "aliases is a list of short names";
  return null;
}

/** `catalog/design.yaml` read: `{ entries, problems }`; an absent text is an empty family. */
export function parseDesignCatalog(source) {
  const entries = [];
  const problems = [];
  if (typeof source !== "string" || source.trim() === "")
    return { entries, problems };
  let doc;
  try {
    doc = parse(source, { maxAliasCount: 0 });
  } catch {
    problems.push("catalog/design.yaml is not readable YAML.");
    return { entries, problems };
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    problems.push("catalog/design.yaml must be a mapping of pieces by slug.");
    return { entries, problems };
  }
  for (const [slug, raw] of Object.entries(doc)) {
    const problem = entryProblem(slug, raw);
    if (problem) {
      problems.push(`design/${slug}: ${problem}.`);
      continue;
    }
    entries.push(
      Object.freeze({
        name: `design/${slug}`,
        slug,
        label: raw.name,
        description: raw.description,
        family: raw.family,
        anchor: raw.anchor,
        bleed: raw.bleed,
        size: raw.size,
        tone: raw.tone,
        format: raw.format ?? "svg",
        source: raw.source,
        curated: raw.curated,
        tags: Object.freeze([...(raw.tags ?? [])]),
        aliases: Object.freeze([...(raw.aliases ?? [])]),
        src: designSrc(slug, raw.format),
      }),
    );
  }
  return { entries, problems };
}

let lastText;
let lastRead;
/**
 * The content engine's Design family (`engine.DESIGN_CATALOG_TEXT`) read once per text; an
 * engine without it (built before DG-168) has an empty family.
 */
export function designCatalogOf(engine) {
  const source = engine?.DESIGN_CATALOG_TEXT;
  if (source !== lastText || !lastRead) {
    lastText = source;
    lastRead = parseDesignCatalog(source);
  }
  return { entries: [...lastRead.entries], problems: [...lastRead.problems] };
}

/** Case-insensitive substring search over name, label, family, tone, tags and aliases. */
export function searchDesign(entries, query, { limit = 20 } = {}) {
  const needle = String(query ?? "")
    .trim()
    .toLowerCase();
  const out = [];
  for (const e of entries) {
    if (out.length >= limit) break;
    const hay = [
      e.name,
      e.label,
      e.family,
      e.tone,
      "design",
      "decoration",
      ...e.tags,
      ...e.aliases,
    ]
      .join(" ")
      .toLowerCase();
    if (!needle || hay.includes(needle)) out.push(e);
  }
  return out;
}

/** What find's `catalog` verb returns of a piece: never a node; `place` is its directive. */
export function designBrief(e) {
  return {
    name: e.name,
    label: e.label,
    description: e.description,
    family: e.family,
    anchor: e.anchor,
    size: e.size,
    bleed: e.bleed,
    tone: e.tone,
    ...(e.tags.length > 0 ? { tags: [...e.tags] } : {}),
    src: e.src,
    place: decorationSnippet(e.slug),
  };
}

/** `catalog_get` of `design/<slug>`: the piece and its directive as `yaml`, or null. */
export function designEntryDetail(entries, name) {
  const slug = designSlugOf(name);
  const entry = slug ? entries.find((e) => e.slug === slug) : undefined;
  if (!entry) return null;
  return {
    ...entry,
    tags: [...entry.tags],
    aliases: [...entry.aliases],
    yaml: decorationSnippet(entry.slug),
  };
}

/**
 * The marker of a `::decoration` with attributes `attributes` (strings as written): `{ src, at,
 * size, bleed }` with each missing or invalid value taken from the piece, or null when the
 * reference names no piece in `entries`.
 */
export function decorationMarker(attributes, entries) {
  const slug = designSlugOf(attributes?.ref);
  const piece = slug ? entries.find((e) => e.slug === slug) : undefined;
  if (!piece) return null;
  const at = DESIGN_ANCHORS.includes(attributes.at)
    ? attributes.at
    : piece.anchor;
  const size = decorationSize(attributes.size) ?? piece.size;
  const bleed =
    attributes.bleed === "true"
      ? true
      : attributes.bleed === "false"
        ? false
        : piece.bleed;
  // DG-178: the marker names the piece (`design/<slug>`), so the page layout draws whichever
  // picture the piece has now (a replaced one included), never the release file by path.
  const x = decorationPosition(attributes.x);
  const y = decorationPosition(attributes.y);
  return {
    src: piece.name,
    at,
    size: String(size),
    bleed,
    ...(x !== null && y !== null ? { x: String(x), y: String(y) } : {}),
  };
}

/** The marker's attributes, in the contract's order. */
export function decorationMarkerAttributes(marker) {
  return {
    "data-slot": "atlas-decoration",
    "data-src": marker.src,
    "data-at": marker.at,
    "data-size": marker.size,
    "data-bleed": marker.bleed ? "true" : "false",
    ...(marker.x !== undefined && marker.y !== undefined
      ? { "data-x": marker.x, "data-y": marker.y }
      : {}),
    "aria-hidden": "true",
  };
}

/** The marker as HTML (every value is a slug, an anchor, a number or a boolean: nothing to escape). */
export function decorationMarkerHtml(marker) {
  const attrs = Object.entries(decorationMarkerAttributes(marker))
    .map(([key, value]) => `${key}="${value}"`)
    .join(" ");
  return `<span ${attrs}></span>`;
}

/**
 * One `bad-ref` warning per leaf `::decoration` whose `ref` is a well-formed `design/<slug>` that
 * names none of `slugs` (a malformed one already has the grammar's error).
 */
export function decorationDiagnostics(parsed, slugs = DESIGN_SLUGS) {
  const known = new Set(slugs);
  const out = [];
  for (const directive of parsed?.directives ?? []) {
    if (directive.name !== "decoration" || directive.container) continue;
    const slug = designSlugOf(directive.attributes?.ref);
    if (!slug || known.has(slug)) continue;
    out.push({
      stage: "dialect",
      code: "bad-ref",
      severity: "warning",
      path: "",
      message:
        "No design piece in the catalog has this name, so nothing is drawn; the catalog's Design shelf lists the pieces.",
      range: directive.attributeRanges?.ref?.value ?? directive.headRange,
    });
  }
  return out;
}
