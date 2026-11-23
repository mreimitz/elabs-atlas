/**
 * The catalog's pure core: text in, text out. Everything here works on YAML source texts, icon
 * names and plain values; nothing reads a disk, resolves a name or touches the network, so the
 * local file layer (`catalog-fs.mjs`) and the hosted database layer (`server/managed/`) share the
 * same editors, validators and merge. Failures are `CatalogError` (a status and a message); the
 * file layer turns them into its own error type.
 */
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  applyHierarchy,
  catalogEntryNames,
  EMPTY_HIERARCHY,
  validateHierarchy,
  validCatalogPath,
} from "./catalog-hierarchy.mjs";
import { isAlias, isMap, parseDocument, Scalar } from "yaml";
import { loadPackGuidance } from "./authoring-guidance.mjs";

export class CatalogError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.name = "CatalogError";
    this.status = status;
  }
}
const refuse = (message) => new CatalogError(400, message);

/** DG-97: the pack uploaded images form; no shipped pack uses the name. */
export const CUSTOM_VENDOR = "custom";
/** DG-97: an upload's size limit, well under publish's per-icon limit (750,000 bytes). */
export const MAX_IMAGE_BYTES = 512 * 1024;
export const IMAGE_TYPES = { svg: "image/svg+xml", png: "image/png" };

/** The dialect's node types (`ArchNodeType`); a catalog `kind` is one of them. */
export const KINDS = [
  "service",
  "actor",
  "datastore",
  "queue",
  "external",
  "note",
];
/**
 * What a catalog file may say in `kind:`. `protocol` (DG-92) is a catalog-level kind: placed as a
 * node it reads as the node type `service` (DG-115, owner 2026-10-27: a protocol node is a normal
 * node with its icon and card). The MCP fill tool still writes only the node types in KINDS.
 */
export const CATALOG_KINDS = [...KINDS, "protocol"];
/** Generic glyphs: icon-only entries, no catalog file, never filled. */
export const LUCIDE_VENDOR = "lucide";
/**
 * DG-168: `catalog/design.yaml` is the Design family of document artwork
 * (`server/managed/design-catalog.mjs`), not a vendor; no vendor may take the name.
 */
export const DESIGN_VENDOR = "design";
export const MAX_DESCRIPTION = 140;
/** Authored long-form content is separate from fill-loop summaries and URLs. */
export const MAX_DOCUMENTATION_BYTES = 100_000;
export const MAX_BATCH = 25;
// Keep these drawable defaults in step with ARCH_KIND_DEFAULT_ICON and catalog-merge.ts.
const KIND_ICONS = {
  service: "lucide/box",
  actor: "lucide/user",
  datastore: "lucide/database",
  queue: "lucide/layers",
  external: "lucide/globe",
  note: "lucide/file",
};
const MAX_TAGS = 8;
export const SLUG = /^[a-z0-9][a-z0-9-]*$/;
export const YAML_OPTIONS = { lineWidth: 0, flowCollectionPadding: false };

export const titleCase = (stem) =>
  stem.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export const isGlyph = (name) => name.startsWith(`${LUCIDE_VENDOR}/`);

/** A parsed file, or `{ problem }` when it does not parse or is not a map at the top. */
export function parseCatalog(text, label) {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    return { problem: `${label}: ${doc.errors[0].message.split("\n")[0]}` };
  }
  if (
    doc.contents !== null &&
    doc.contents !== undefined &&
    !isMap(doc.contents)
  ) {
    return { problem: `${label}: the top level must be a map (slug: fields).` };
  }
  return { doc, data: doc.toJS() ?? {} };
}

export const str = (v) =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
export const strings = (v) =>
  Array.isArray(v) ? v.filter((s) => typeof s === "string") : [];

/** The dialect node type a catalog kind stands for; `protocol` draws as `service` (DG-115). */
const nodeType = (kind) => (kind === "protocol" ? "service" : kind);

/**
 * The diagram kinds a catalog `usableIn` may name: a copy of `DIAGRAM_KINDS`
 * (`src/spec/dialect/types.ts`), because this file cannot import the app. `catalog-use-in.test.mjs`
 * pins the two together.
 */
export const DIAGRAM_KINDS = [
  "architecture",
  "marketecture",
  "process",
  "sequence",
  "erd",
  "tree",
  "illustration",
];

/** DG-93: a non-empty list of diagram kinds, else undefined (absent or invalid = every kind). */
function usableInOf(value) {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  if (!value.every((v) => DIAGRAM_KINDS.includes(v))) return undefined;
  return [...new Set(value)];
}

/** DG-93: `{ short, caption? }`, both strings. */
function tileOf(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  if (!str(value.short)) return undefined;
  if (value.caption != null && typeof value.caption !== "string")
    return undefined;
  const caption = str(value.caption);
  return { short: str(value.short), ...(caption ? { caption } : {}) };
}

/** DG-240: a part's default `artifacts` (see catalog-merge.ts `artifactsOf`). */
export function artifactsOf(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 8)
    return undefined;
  const text = (v) =>
    typeof v === "string" && v.trim() !== "" && v.length <= 128;
  if (
    !value.every(
      (a) =>
        a &&
        typeof a === "object" &&
        !Array.isArray(a) &&
        Object.keys(a).every((k) => k === "name" || k === "version") &&
        text(a.name) &&
        text(a.version),
    )
  )
    return undefined;
  return value.map((a) => ({ name: a.name, version: a.version }));
}

/** DG-240: a part's default `replicas`, a whole number from 1 to 999. */
export function replicasOf(value) {
  return Number.isInteger(value) && value >= 1 && value <= 999
    ? value
    : undefined;
}

/** Problems with a present `usableIn` / `tile`; the entry itself is kept (see catalog-merge.ts). */
export function fieldProblems(label, slug, fields) {
  const out = [];
  if (fields.usableIn != null && usableInOf(fields.usableIn) === undefined)
    out.push(
      `${label}: "${slug}" has an invalid usableIn (${JSON.stringify(fields.usableIn)}); use a non-empty list of ${DIAGRAM_KINDS.join(", ")}. The entry stays usable in every kind.`,
    );
  if (fields.tile != null && tileOf(fields.tile) === undefined)
    out.push(
      `${label}: "${slug}" has an invalid tile; use { short: <text>, caption: <text> }. The tile is ignored.`,
    );
  if (fields.artifacts != null && artifactsOf(fields.artifacts) === undefined)
    out.push(
      `${label}: "${slug}" has invalid artifacts; use a list of 1 to 8 { name: <text>, version: <text> }. The artifacts are ignored.`,
    );
  if (fields.replicas != null && replicasOf(fields.replicas) === undefined)
    out.push(
      `${label}: "${slug}" has an invalid replicas; use a whole number from 1 to 999. The replicas are ignored.`,
    );
  return out;
}

/** The metadata fields a catalog file adds to an icon entry. */
export function metadata(fields) {
  const kind = CATALOG_KINDS.includes(fields.kind)
    ? nodeType(fields.kind)
    : undefined;
  return {
    ...(str(fields.name) ? { label: str(fields.name) } : {}),
    ...(["auto", "source", "process", "consumer", "support"].includes(
      fields.layoutRole,
    )
      ? { layoutRole: fields.layoutRole }
      : {}),
    ...(str(fields.capability) ? { capability: str(fields.capability) } : {}),
    ...(str(fields.description)
      ? { description: str(fields.description) }
      : {}),
    ...(typeof fields.documentation === "string" && fields.documentation.trim()
      ? { documentation: fields.documentation }
      : {}),
    ...(str(fields.docs) ? { docs: str(fields.docs) } : {}),
    ...(kind ? { kind } : {}),
    ...(usableInOf(fields.usableIn)
      ? { usableIn: usableInOf(fields.usableIn) }
      : {}),
    ...(tileOf(fields.tile) ? { tile: tileOf(fields.tile) } : {}),
    tags: strings(fields.tags),
    aliases: strings(fields.aliases),
    ...(fields.docs_unverified === true ? { docsUnverified: true } : {}),
  };
}

/**
 * DG-97: the replacement a vendor-file entry names for its own shipped image, `{ icon }`, or
 * `{ problem }` (the entry keeps its own image), or `{}`. A replacement is an image, never a Lucide
 * glyph: the offline viewer draws glyphs by name and cannot remap a vendor name onto one.
 * Mirrored in `src/catalog/catalog-merge.ts`.
 */
export function replacementOf(fields, name, iconNames) {
  if (fields.generic === true || fields.icon == null) return {};
  const icon = typeof fields.icon === "string" ? fields.icon.trim() : null;
  if (icon === "" || icon === name) return {};
  if (icon === null || !iconNames.has(icon))
    return { problem: "has an unknown icon; using its own image." };
  if (isGlyph(icon))
    return {
      problem:
        "replaces its image with a glyph; only an image can replace one. Using its own image.",
    };
  return { icon };
}

const LOOP_PROBLEM =
  "has a replacement that leads back to its own image; using its own image.";

/** DG-97: icon name → the image its entry names instead, for every replaced shipped icon. */
export function replacementsOf(entries) {
  const out = {};
  for (const e of entries) {
    const own = `${e.vendor}/${e.slug}`;
    if (!e.part && !e.generic && e.icon !== own) out[own] = e.icon;
  }
  return out;
}

/**
 * DG-97: the names whose replacement chain comes back to themselves. Each keeps its own image, so
 * the canvas, exports and published HTML agree (mirrored in `src/catalog/catalog-merge.ts`).
 */
export function replacementLoops(replaced) {
  const looped = new Set();
  for (const start of Object.keys(replaced)) {
    const seen = new Set([start]);
    for (let at = replaced[start]; at !== undefined; at = replaced[at]) {
      if (at === start) {
        looped.add(start);
        break;
      }
      if (seen.has(at)) break;
      seen.add(at);
    }
  }
  return looped;
}

/** DG-93: can `kind` place the entry? An entry with no `usableIn` can be placed in every kind. */
export function usableInKind(entry, kind) {
  return !entry.usableIn || entry.usableIn.includes(kind);
}

/** The text `search` matches an entry against. */
const haystackOf = (e) =>
  [e.name, e.label, ...e.aliases, ...e.tags].join(" ").toLowerCase();
/** DG-245: precomputed search texts of frozen entries (`indexForSearch`). */
const HAYSTACKS = new WeakMap();
/** True when `e` and the arrays its search text reads can no longer change. */
const settled = (e) =>
  Object.isFrozen(e) && Object.isFrozen(e.aliases) && Object.isFrozen(e.tags);

/**
 * DG-245: computes each entry's search text once, for entries that are deeply frozen (the hosted
 * catalog's cached merge); `search` then reads it instead of rebuilding it per query. An entry
 * that can still change is skipped, so the result is always what `search` would compute.
 */
export function indexForSearch(entries) {
  for (const e of entries)
    if (settled(e) && !HAYSTACKS.has(e)) HAYSTACKS.set(e, haystackOf(e));
  return entries;
}

/**
 * Case-insensitive substring match on name, label, aliases and tags. `usableIn` (a diagram kind)
 * keeps the entries that can be placed in that kind, plus those that say nothing.
 */
export function search(entries, query, { vendor, limit = 20, usableIn } = {}) {
  const needle = String(query ?? "")
    .trim()
    .toLowerCase();
  const out = [];
  for (const e of entries) {
    if (vendor && e.vendor !== vendor) continue;
    if (usableIn && !usableInKind(e, usableIn)) continue;
    if (needle && !(HAYSTACKS.get(e) ?? haystackOf(e)).includes(needle))
      continue;
    out.push(e);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * DG-24 / DG-112 — what the MCP catalog tools return of an entry (no file paths). Local
 * `catalog_search` and the hosted `find` tool's `catalog` verb both answer with it.
 */
export function catalogBrief(e) {
  return {
    name: e.name,
    label: e.label,
    ...(e.layoutRole ? { layoutRole: e.layoutRole } : {}),
    ...(e.capability ? { capability: e.capability } : {}),
    ...(e.description ? { description: e.description } : {}),
    ...(e.kind ? { kind: e.kind } : {}),
    ...(e.tags.length > 0 ? { tags: e.tags } : {}),
    icon: e.icon,
    ...(e.generic ? { generic: true } : {}),
    ...(e.part ? { part: e.part } : {}),
  };
}

/**
 * DG-24 / DG-112 — `catalog_get`'s entry by full path or legacy alias, without its local icon
 * path, plus `yaml` from `snippet(entry)` (the app's `entrySnippet`). An unknown name is a
 * 404 that names up to five close entries.
 */
export function catalogEntryDetail(entries, name, snippet) {
  const entry = entries.find((e) => catalogEntryNames(e).includes(name));
  if (!entry) {
    const near = search(entries, String(name).split("/").pop(), { limit: 5 });
    throw new CatalogError(
      404,
      `No catalog entry "${name}".` +
        (near.length > 0
          ? ` Close: ${near.map((e) => e.name).join(", ")}.`
          : ""),
    );
  }
  const out = { ...entry, yaml: snippet(entry) };
  delete out.iconPath;
  return out;
}

/**
 * DG-24 / DG-112 — the fill loop's worklist over merged `entries`: entries of `vendor` that
 * are not curated and lack a description, docs or capability. `total` counts all of them;
 * `missing` is the next `limit` in slug order after `after` (so a slug the model skips never
 * blocks the loop). The vendor's existence is the caller's check.
 */
export function missingEntries(
  entries,
  vendor,
  { limit = MAX_BATCH, after } = {},
) {
  const open = entries
    .filter(
      (e) =>
        e.vendor === vendor &&
        !e.part &&
        !e.curated &&
        (!e.description || !e.docs || !e.capability),
    )
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const next =
    typeof after === "string" ? open.filter((e) => e.slug > after) : open;
  return {
    vendor,
    total: open.length,
    missing: next.slice(0, limit).map((e) => ({
      slug: e.slug,
      name: e.name,
      label: e.label,
      ...(e.generic ? { generic: true } : {}),
    })),
  };
}

/** Why a docs URL is refused outright, or null. Only public https pages are fetched. */
export function docsProblem(docs) {
  let url;
  try {
    url = new URL(docs);
  } catch {
    return "docs is not a URL";
  }
  if (url.protocol !== "https:") return "docs must be an https:// URL";
  const host = url.hostname;
  if (
    !host.includes(".") ||
    /^\[|^\d+\.\d+\.\d+\.\d+$/.test(host) ||
    /(^|\.)(localhost|local|internal)$/i.test(host)
  ) {
    return "docs must be a public web address";
  }
  return null;
}

/** One patch's structural problem, or null. Existing state is checked inside the write queue. */
export function patchProblem(p, iconNames) {
  if (p && Object.hasOwn(p, "documentation"))
    return "documentation is authored separately; the metadata fill cannot write it";
  if (!p || typeof p.slug !== "string" || !SLUG.test(p.slug))
    return "slug must contain lowercase letters, digits or hyphens";
  if (
    p.capability != null &&
    p.capability !== "" &&
    (typeof p.capability !== "string" ||
      !p.capability.trim() ||
      p.capability.length > 80 ||
      /[\r\n]/.test(p.capability))
  )
    return "capability must be a nonblank single line of at most 80 characters";
  if (
    p.layoutRole != null &&
    !["auto", "source", "process", "consumer", "support"].includes(p.layoutRole)
  )
    return "layoutRole must be auto, source, process, consumer or support";
  if (p.name != null && typeof p.name !== "string")
    return "name must be a string";
  if (
    p.icon != null &&
    p.icon !== "" &&
    (typeof p.icon !== "string" || !iconNames.has(p.icon))
  )
    return `icon "${p.icon}" must be a known icon name`;
  if (p.description !== undefined && p.description !== null) {
    if (
      typeof p.description !== "string" ||
      p.description.length > MAX_DESCRIPTION
    ) {
      return `description must be at most ${MAX_DESCRIPTION} characters`;
    }
    if (/[\r\n]/.test(p.description)) return "description must be one line";
  }
  if (p.docs !== undefined && p.docs !== null && p.docs !== "") {
    const problem = docsProblem(p.docs);
    if (problem) return problem;
  }
  if (p.kind !== undefined && p.kind !== null && !KINDS.includes(p.kind)) {
    return `kind must be one of ${KINDS.join(", ")}`;
  }
  for (const key of ["tags", "aliases"]) {
    const v = p[key];
    if (v !== undefined && v !== null) {
      if (
        !Array.isArray(v) ||
        v.length > MAX_TAGS ||
        v.some((t) => typeof t !== "string")
      ) {
        return `${key} must be a list of at most ${MAX_TAGS} strings`;
      }
    }
  }
  return null;
}

/**
 * The map for `slug`, appended when new. Never inserted in the middle: yaml attaches a
 * file's header comment to the first key, so an insert before it would carry the header down
 * (measured in hardening). The fill loop writes in slug order, so the file stays near-sorted.
 */
export function entryMap(doc, slug) {
  if (!isMap(doc.contents)) doc.contents = doc.createNode({});
  doc.contents.flow = false;
  const existing = doc.contents.get(slug, true);
  if (isMap(existing)) return existing;
  const entry = doc.createNode({});
  doc.contents.set(slug, entry);
  return entry;
}

export function setField(doc, entry, key, value) {
  if (value === undefined) return;
  if (
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  ) {
    entry.delete(key);
    return;
  }
  const node = doc.createNode(value);
  if (Array.isArray(value)) node.flow = true;
  entry.set(key, node);
}

/**
 * DG-97: what `editEntry` writes for `icon` — `undefined` (leave it), `null` (remove the key) or a
 * known name — or a refusal.
 */
export function imageField(value, { part, shipped, own, known }) {
  if (value === undefined) return undefined;
  if (value !== null && typeof value !== "string")
    throw refuse("icon must be an icon name.");
  const icon = value?.trim() ?? "";
  if (icon === "" || (shipped && icon === own)) {
    if (part) throw refuse("A part needs an image.");
    return null;
  }
  if (!known.has(icon))
    throw refuse(`icon "${icon}" must be a known icon name`);
  if (shipped && isGlyph(icon))
    throw refuse(
      "A product's own image can be replaced by another image, not by a glyph.",
    );
  return icon;
}

/** DG-97: why an uploaded PNG is refused, or null. */
export function pngProblem(bytes) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return signature.every((b, i) => bytes[i] === b)
    ? null
    : "The file is not a PNG image.";
}

/**
 * DG-97: why an uploaded SVG is refused, or null. Atlas draws icons only as images (`<img>`, a
 * CSS mask, a data URL in published HTML), where SVG scripts never run and nothing external
 * loads; these checks are a second line that keeps plainly active or external content out of
 * the library. They are not a full XML parser and the image contexts stay the guarantee, but
 * (DG-64) they read the file in document order the way a browser would: comments are skipped,
 * CDATA sections are taken literally, every other `<` must open a tag that tokenizes (one that
 * does not is refused), element and attribute names lose any namespace prefix and are
 * lower-cased, attribute values and text have their character references decoded, and before a
 * scheme is matched every whitespace, control and invisible formatting character is removed.
 * Refused: scripts and other documents; event handlers and animations (`animate`, `set`, ...)
 * whose `attributeName` is a link or an event handler; `javascript:`-like schemes in attribute
 * values and style text; links (`href`, `xlink:href`) and CSS `url()` other than a fragment or
 * a PNG, JPEG, GIF or WebP data URL; `xml:base`; (DG-440) HTML elements that load or run
 * something (`img`, `video`, `audio`, `source`, `form`, `meta`, ...) without a prefix, a
 * declaration of the XHTML namespace, and the unprefixed HTML URL attributes (`src`, `data`,
 * `poster`, `action`, `srcset`, `ping`, ...) on any element unless every URL in them is local
 * as for a link (a srcset with a parenthesis is refused); `@import`, `image-set()` and CSS
 * escapes in style text and SVG (unprefixed) attribute values; any DOCTYPE but the W3C SVG
 * one, entity declarations, named references other than XML's five (names read by the XML
 * NameStartChar and NameChar rules, and an `&` before a name character that cannot start a
 * name), processing instructions other than the leading XML declaration; (DG-440) comments
 * an HTML parser would end earlier than XML does (`commentProblem`) and any `<` in a CDATA
 * section (`cdataProblem`). Ordinary icon markup (`<style>`, gradients, `defs`, metadata,
 * editor attributes, generator comments, other animations) stays allowed. Every pass is
 * linear in the text: each piece (an attribute value, a text run, a CDATA section, a `url()`
 * value) is read once.
 */
export function svgProblem(text) {
  if (text.includes("\uFFFD")) return "The SVG is not UTF-8 text.";
  if (/<!ENTITY/i.test(text)) return "The SVG may not declare entities.";
  // Design tools often write the W3C DOCTYPE line; an internal subset or any other DOCTYPE (an
  // external DTD) is refused.
  for (const match of text.matchAll(/<!DOCTYPE/gi)) {
    const end = text.indexOf(">", match.index);
    const doctype = text.slice(match.index, end < 0 ? text.length : end + 1);
    if (doctype.includes("[")) return "The SVG may not declare entities.";
    if (!SVG_DOCTYPE.test(doctype))
      return "The SVG may only use the standard SVG DOCTYPE.";
  }
  const prologue =
    /^\uFEFF?\s*(<\?xml[^>]*\?>\s*)?((<!--(?:(?!-->)[\s\S])*-->|<!DOCTYPE[^>[]*>)\s*)*<svg[\s>]/i;
  // A comment ends at its first `-->`, so each leading comment matches one way only and a
  // file that never reaches `<svg` fails in linear time.
  if (!prologue.test(text)) return "The file is not an SVG image.";
  const rules = [
    [/<([\w.-]+:)?(script|handler|listener)[\s/>]/i, "may not contain scripts"],
    [
      /<([\w.-]+:)?(foreignObject|iframe|embed|object)[\s/>]/i,
      "may not embed other documents",
    ],
    [/[\s/"':]on[a-z]+\s*=/i, "may not carry event handlers"],
  ];
  const raw = rules.find(([pattern]) => pattern.test(text));
  if (raw) return `The SVG ${raw[1]}.`;
  return documentProblem(text);
}

/** The W3C SVG DOCTYPE, with or without its public identifier, in either quote. */
const SVG_DOCTYPE =
  /^<!DOCTYPE\s+svg(\s+PUBLIC\s+(["'])-\/\/W3C\/\/DTD SVG [0-9. A-Za-z]*\/\/EN\2\s+(["'])http:\/\/www\.w3\.org\/[\w./-]*\.dtd\3)?\s*>$/i;

const XML_REFERENCES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

// XML 1.0 (fifth edition) NameStartChar and NameChar, as regular expression class bodies.
const NAME_START_CHARS =
  ":A-Z_a-z\\u{c0}-\\u{d6}\\u{d8}-\\u{f6}\\u{f8}-\\u{2ff}\\u{370}-\\u{37d}\\u{37f}-\\u{1fff}\\u{200c}-\\u{200d}\\u{2070}-\\u{218f}\\u{2c00}-\\u{2fef}\\u{3001}-\\u{d7ff}\\u{f900}-\\u{fdcf}\\u{fdf0}-\\u{fffd}\\u{10000}-\\u{effff}";
const NAME_CHARS = `${NAME_START_CHARS}\\-.0-9\\u{b7}\\u{300}-\\u{36f}\\u{203f}-\\u{2040}`;
// A reference: `&#x` hex, `&#` decimal, or `&` and a run of XML name characters (one class,
// one quantifier, so it never backtracks). A run that does not start with a NameStartChar is
// no reference in XML (the `&` makes the file not well-formed) and is refused like an unknown
// name; the five known names all start with a letter, so only they decode. A bare `&` before a
// space or other non-name character is no match and stays accepted on purpose ("R & D").
// NameChar includes the combining marks U+0300 to U+036F as a range on purpose (they are name
// characters, not a combined glyph).
const REFERENCE = new RegExp(
  // eslint-disable-next-line no-misleading-character-class
  `&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|([${NAME_CHARS}]+));?`,
  "gu",
);

/**
 * `text` with its numeric character references (decimal or hex, with or without `;`, any
 * leading zeros) and XML's five named ones decoded, the way a browser reads them; null when it
 * uses another named reference (XML refuses it, an HTML parser would decode it) or an `&`
 * followed by name characters that are no XML name (a digit, `-`, `.` first). Names follow the
 * XML 1.0 NameStartChar and NameChar rules, so a non-ASCII, `_` or `:` name is read whole.
 */
function decodeReferences(text) {
  let unknown = false;
  const decoded = text.replace(REFERENCE, (whole, hex, decimal, name) => {
    if (name === undefined) {
      const code = hex === undefined ? Number(decimal) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "\uFFFD";
    }
    if (whole.endsWith(";") && Object.hasOwn(XML_REFERENCES, name))
      return XML_REFERENCES[name];
    unknown = true;
    return whole;
  });
  return unknown ? null : decoded;
}

/**
 * Code point ranges a browser ignores or treats as space inside a URL scheme: C0 and C1
 * controls, every Unicode space, and the invisible formatting characters (soft hyphen,
 * joiners, direction marks, variation selectors, tag characters and fillers).
 */
const INVISIBLE = [
  [0x00, 0x20],
  [0x7f, 0xa0],
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x61c, 0x61c],
  [0x115f, 0x1160],
  [0x1680, 0x1680],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x2000, 0x200f],
  [0x2028, 0x202f],
  [0x205f, 0x206f],
  [0x3000, 0x3000],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffd],
  [0xe0000, 0xe0fff],
];

// One precompiled class of every INVISIBLE range, built from the numbers above.
const INVISIBLE_CHARACTERS = new RegExp(
  `[${INVISIBLE.map(([low, high]) => `\\u{${low.toString(16)}}-\\u{${high.toString(16)}}`).join("")}]`,
  "gu",
);

/** A value lower-cased with whitespace, control and invisible formatting characters removed. */
const compact = (value) =>
  value.replace(INVISIBLE_CHARACTERS, "").toLowerCase();

// Only the start of a link decides whether it stays in the file; a longer run of leading
// blanks than this is refused rather than read in full.
const REFERENCE_PREFIX = 256;

/** A link or url() that stays inside the file: a fragment or an embedded raster image. */
const localReference = (value) => {
  const flat = compact(value.slice(0, REFERENCE_PREFIX)).replace(/^["']/, "");
  return (
    flat.startsWith("#") || /^data:image\/(png|jpeg|gif|webp)[;,]/.test(flat)
  );
};

/**
 * The values of every CSS `url(` in `css`. Each value ends at the nearest of the next `)` and
 * the next `url(`, so values never overlap and reading them all is linear.
 */
function cssUrls(css) {
  const starts = [...css.matchAll(/url\(/gi)].map((m) => m.index);
  let close = -1;
  return starts.map((start, i) => {
    const from = start + 4;
    if (close < from) {
      close = css.indexOf(")", from);
      if (close < 0) close = css.length;
    }
    return css.slice(from, Math.min(close, starts[i + 1] ?? css.length));
  });
}

/**
 * Why a piece of style text (`<style>` content, a `style` or presentation value) is refused;
 * `flat` is `compact(css)`, computed once by the caller.
 */
function cssProblem(css, flat) {
  if (css.includes("\\")) return "The SVG may not use escaped characters.";
  if (flat.includes("@import")) return "The SVG may not load external styles.";
  if (flat.includes("image-set("))
    return "The SVG may not load external images.";
  for (const value of cssUrls(css))
    if (!localReference(value)) return "The SVG may not load external images.";
  return null;
}

/** Why a value that a scheme could hide in is refused; `flat` is the compacted value. */
const schemeProblem = (flat) =>
  /(javascript|vbscript|livescript):/.test(flat)
    ? "The SVG may not contain javascript: links."
    : null;

const ANIMATIONS = new Set([
  "animate",
  "animatecolor",
  "animatemotion",
  "animatetransform",
  "set",
]);
// A start or end tag: no `<` inside it (XML allows none in attribute values), so each read stops
// at the next `<` and the whole pass stays linear. Any name is read, ASCII or not; the lookahead
// stops the name from giving characters back to the body, which made a long name with no `>`
// quadratic.
const START_TAG =
  /<([^\s/>"'=<!?]+)(?![^\s/>"'=<!?])((?:[^<>"']|"[^"<]*"|'[^'<]*')*)>/y;
const END_TAG = /<\/([^\s/>"'=<!?]+)(?![^\s/>"'=<!?])\s*>/y;
const ATTRIBUTE = /\s+([^\s=/>"'<]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const localName = (name) => name.slice(name.lastIndexOf(":") + 1).toLowerCase();
const NOT_WELL_FORMED = "The SVG is not well-formed.";
const ONLY_LOCAL_LINKS =
  "The SVG may only link to its own elements or embedded images.";
const NO_HTML = "The SVG may not contain HTML elements.";

// HTML elements that load or run something (DG-440). An icon is drawn as an image, but one
// inlined into an HTML page would let an HTML parser leave the SVG at `<img>` or `<meta>`, so
// these names are refused without a prefix. A prefixed name (`dc:source`, `h:img`) is never one
// of them to an HTML parser, and in XML it is XHTML only through a declaration of the XHTML
// namespace, which is refused on its own. `iframe`, `embed`, `object` and `foreignObject` are
// refused before as other documents.
const HTML_ELEMENTS = new Set([
  "applet",
  "audio",
  "base",
  "button",
  "fencedframe",
  "form",
  "frame",
  "frameset",
  "img",
  "input",
  "link",
  "meta",
  "picture",
  "portal",
  "source",
  "track",
  "video",
]);
// Attributes whose value an HTML element (or SVG 2 `ping`) loads or sends to as one URL, a
// srcset candidate list or a space-separated URL list. On any element, without a prefix, each
// URL must stay in the file like a link. A prefixed one (`stEvt:action`, `x:src`) is no HTML
// attribute, and `xmlns:data` declares a namespace; they get only the scheme check.
const URL_ATTRIBUTES = new Set([
  "action",
  "background",
  "codebase",
  "data",
  "dynsrc",
  "formaction",
  "longdesc",
  "lowsrc",
  "manifest",
  "poster",
  "src",
]);
const SRCSET_ATTRIBUTES = new Set(["imagesrcset", "srcset"]);
const URL_LIST_ATTRIBUTES = new Set(["attributionsrc", "ping"]);
const isHtmlSpace = (code) =>
  code === 0x20 ||
  code === 0x09 ||
  code === 0x0a ||
  code === 0x0c ||
  code === 0x0d;

/**
 * Every URL a browser reads from a srcset value without parentheses (the caller refuses one
 * with them: HTML lets a comma inside parentheses continue a candidate's descriptors, which
 * would hide the next URL, and real descriptors never use one), read the way HTML does: a
 * candidate's URL is the run of non-space characters after any spaces and commas (trailing
 * commas dropped); its descriptors end at the next comma. One pass, linear.
 */
function srcsetUrls(value) {
  const urls = [];
  let at = 0;
  for (;;) {
    while (
      at < value.length &&
      (isHtmlSpace(value.charCodeAt(at)) || value[at] === ",")
    )
      at++;
    if (at >= value.length) return urls;
    let end = at;
    while (end < value.length && !isHtmlSpace(value.charCodeAt(end))) end++;
    let last = end;
    while (last > at && value[last - 1] === ",") last--;
    urls.push(value.slice(at, last));
    at = end;
    if (last === end) {
      const comma = value.indexOf(",", at);
      at = comma < 0 ? value.length : comma;
    }
  }
}

/** Whether every URL an unprefixed HTML URL attribute (`name`, lower case) loads stays local. */
function urlAttributeLocal(name, value) {
  if (URL_ATTRIBUTES.has(name)) return localReference(value);
  if (SRCSET_ATTRIBUTES.has(name))
    return !value.includes("(") && srcsetUrls(value).every(localReference);
  if (URL_LIST_ATTRIBUTES.has(name))
    return value
      .split(/[\t\n\f\r ]+/)
      .every((url) => url === "" || localReference(url));
  return true;
}

/** Why one start tag's attributes are refused, or null. */
function attributesProblem(element, body) {
  ATTRIBUTE.lastIndex = 0;
  let end = 0;
  for (let attribute; (attribute = ATTRIBUTE.exec(body));) {
    end = ATTRIBUTE.lastIndex;
    const name = attribute[1].toLowerCase();
    const value = decodeReferences(attribute[2] ?? attribute[3]);
    if (value === null) return "The SVG may only use XML character references.";
    const local = localName(name);
    if (local.startsWith("on")) return "The SVG may not carry event handlers.";
    if (name === "xml:base") return ONLY_LOCAL_LINKS;
    if (local === "href" && !localReference(value)) return ONLY_LOCAL_LINKS;
    if (!name.includes(":") && !urlAttributeLocal(name, value))
      return ONLY_LOCAL_LINKS;
    // Every element in the XHTML namespace needs it declared; foreignObject, the one SVG place
    // for it, is refused, so declaring it at all is refused.
    if (
      (name === "xmlns" || name.startsWith("xmlns:")) &&
      compact(value).includes("w3.org/1999/xhtml")
    )
      return NO_HTML;
    if (ANIMATIONS.has(element) && local === "attributename") {
      const target = localName(compact(value.slice(0, REFERENCE_PREFIX)));
      if (target === "href" || target.startsWith("on"))
        return "The SVG may not animate links or event handlers.";
    }
    // Browsers read style only from `style` and the presentation attributes in no namespace;
    // a prefixed attribute (`s:style`, `s:fill`, `set s:to`) is never applied as style, so it
    // gets only the scheme check.
    const flat = compact(value);
    const problem =
      schemeProblem(flat) ??
      (name.includes(":") ? null : cssProblem(value, flat));
    if (problem) return problem;
  }
  return /^\s*\/?$/.test(body.slice(end)) ? null : NOT_WELL_FORMED;
}

const HIDDEN_MARKUP =
  "The SVG may not hide markup in a comment or CDATA section.";
// The end of an HTML raw text or escapable raw text element. After an HTML parser has left the
// SVG (at `<p>` or `<div>`, say), `<title>` or `<style>` reads as text up to this, whatever an
// XML comment around it says. It keeps the full HTML set on purpose, not only SVG's names.
const RAW_TEXT_END =
  /<\/(?:iframe|noembed|noframes|noscript|plaintext|script|style|textarea|title|xmp)/i;

/**
 * DG-440: why a comment body (between `<!--` and its first `-->`) is refused, or null. XML
 * reads it as one opaque piece, but an icon inlined into an HTML page may be read by an HTML
 * parser that has left the SVG, and there a comment also ends at `--!>` or at a leading `>` or
 * `->` (`<!-->`, `<!--->`); whatever follows is markup. So a comment may not hold `--` (XML
 * forbids it too, and it covers `--!>`), start with `>` or `->`, or hold the end of a raw
 * text element. Each check reads the body once.
 */
function commentProblem(body) {
  if (body.includes("--")) return NOT_WELL_FORMED;
  if (body.startsWith(">") || body.startsWith("->")) return HIDDEN_MARKUP;
  return RAW_TEXT_END.test(body) ? HIDDEN_MARKUP : null;
}

/**
 * DG-440: why a CDATA section's text is refused, or null. Outside foreign content an HTML
 * parser reads `<![CDATA[` as a bogus comment that ends at the first `>`, and a `<style>` is
 * not raw text everywhere (inside `<select>` under the older parse rules it is not), so no
 * CDATA section, `<style>` included, may hold a `<`: without one, nothing after an early end
 * can be markup. CSS selectors keep `>`.
 */
const cdataProblem = (piece) => (piece.includes("<") ? HIDDEN_MARKUP : null);

/**
 * Why the document is refused, or null: one pass in document order. Comments are skipped,
 * CDATA is literal text, the leading XML declaration and the W3C DOCTYPE (checked before) are
 * passed over, and every other `<` must be a start or end tag that tokenizes. The text and
 * CDATA inside a `style` element, joined as the browser joins them, are style text; other
 * text is inert and only its references are checked.
 */
function documentProblem(text) {
  const declaration = /^\uFEFF?\s*<\?xml[\s?]/.exec(text);
  const declarationAt = declaration ? declaration[0].indexOf("<?") : -1;
  let style = null; // the pieces of the open style element's text, or null outside one
  let rootSeen = false;
  let at = 0;
  const styleProblem = () => {
    const css = style.join("");
    style = null;
    const flat = compact(css);
    return schemeProblem(flat) ?? cssProblem(css, flat);
  };
  for (;;) {
    const open = text.indexOf("<", at);
    const decoded = decodeReferences(
      text.slice(at, open < 0 ? text.length : open),
    );
    if (decoded === null)
      return "The SVG may only use XML character references.";
    style?.push(decoded);
    if (open < 0) return style ? styleProblem() : null;
    if (text.startsWith("<!--", open)) {
      const close = text.indexOf("-->", open + 4);
      if (close < 0) return NOT_WELL_FORMED;
      const problem = commentProblem(text.slice(open + 4, close));
      if (problem) return problem;
      at = close + 3;
    } else if (text.startsWith("<![CDATA[", open)) {
      const close = text.indexOf("]]>", open + 9);
      if (close < 0) return NOT_WELL_FORMED;
      const cdata = text.slice(open + 9, close);
      const problem = cdataProblem(cdata);
      if (problem) return problem;
      style?.push(cdata);
      at = close + 3;
    } else if (text.startsWith("<?", open)) {
      if (open !== declarationAt)
        return "The SVG may not hold processing instructions.";
      const close = text.indexOf("?>", open + 2);
      if (close < 0) return NOT_WELL_FORMED;
      at = close + 2;
    } else if (/^<!DOCTYPE/i.test(text.slice(open, open + 9))) {
      const close = text.indexOf(">", open);
      if (rootSeen || close < 0) return NOT_WELL_FORMED;
      at = close + 1;
    } else if (text.startsWith("</", open)) {
      END_TAG.lastIndex = open;
      const tag = END_TAG.exec(text);
      if (!tag) return NOT_WELL_FORMED;
      if (style && localName(tag[1]) === "style") {
        const problem = styleProblem();
        if (problem) return problem;
      }
      at = END_TAG.lastIndex;
    } else {
      START_TAG.lastIndex = open;
      const tag = START_TAG.exec(text);
      if (!tag) return NOT_WELL_FORMED;
      rootSeen = true;
      const element = localName(tag[1]);
      if (/^(script|handler|listener)$/.test(element))
        return "The SVG may not contain scripts.";
      if (/^(foreignobject|iframe|embed|object)$/.test(element))
        return "The SVG may not embed other documents.";
      if (!tag[1].includes(":") && HTML_ELEMENTS.has(element)) return NO_HTML;
      const problem = attributesProblem(element, tag[2]);
      if (problem) return problem;
      if (element === "style" && !style && !/\/\s*$/.test(tag[2])) style = [];
      at = START_TAG.lastIndex;
    }
  }
}

/** SHA-256 of a source text (absent counts as empty): the revision a writer must quote. */
export const revisionOf = (text) =>
  createHash("sha256")
    .update(text ?? "")
    .digest("hex");

/** The comment-bearing starter text of a vendor file that does not exist yet. */
export const newVendorText = (vendor) => `# Atlas catalog — ${vendor}.\n{}\n`;

/** The file label a message and a result name: `catalog/<vendor>.yaml` or the parts file. */
export const sourceLabel = (vendor, part) =>
  part ? `catalog/parts/${vendor}.yaml` : `catalog/${vendor}.yaml`;

/** A vendor name's shape (a file layer also checks the vendor exists). */
export function assertVendorName(vendor) {
  if (
    typeof vendor !== "string" ||
    !SLUG.test(vendor) ||
    vendor === LUCIDE_VENDOR ||
    vendor === DESIGN_VENDOR
  ) {
    throw refuse(
      "vendor must be a lowercase slug; lucide is reserved for glyphs and design for document artwork.",
    );
  }
}

const assertSlug = (slug) => {
  if (typeof slug !== "string" || !SLUG.test(slug))
    throw refuse("slug must contain lowercase letters, digits or hyphens");
};

/**
 * The hierarchy text parsed and validated: `{ hierarchy, revision, doc }`. An absent text is the
 * empty hierarchy. A text that does not parse or validate is a 409 ("needs repair").
 */
export function parseHierarchyText(text) {
  const doc = parseDocument(text ?? "");
  try {
    if (doc.errors.length) throw doc.errors[0];
    return {
      hierarchy: validateHierarchy(
        text === null || text === undefined ? EMPTY_HIERARCHY : doc.toJS(),
      ),
      revision: revisionOf(text),
      doc,
    };
  } catch (error) {
    throw new CatalogError(
      409,
      `Catalog folders need repair: ${error.message}`,
    );
  }
}

/** The active pack's icon sets with `picker` (docs/organization-pack.md, Icons). */
const { shelflessIconSets: PACK_SHELFLESS_ICON_SETS } =
  await loadPackGuidance();

/**
 * Every catalog entry, merged from source texts (what `readAll` reads from disk and the hosted
 * catalog reads from the database).
 *
 * @param {{ index: Record<string, {path:string,label?:string,pack?:string}>,
 *   iconNames: ReadonlySet<string>, vendors: Map<string,string>, parts: Map<string,string>,
 *   hierarchyText: string|null, images?: object,
 *   shelflessIconSets?: readonly string[] }} input `shelflessIconSets`: the icon sets whose
 *   icons get no vendor entry (default: the active pack's sets with `picker`).
 */
export function mergeCatalog({
  index,
  iconNames,
  vendors,
  parts,
  hierarchyText,
  images = {},
  shelflessIconSets = PACK_SHELFLESS_ICON_SETS,
}) {
  const shelfless = new Set(shelflessIconSets);
  const problems = [];
  const entries = new Map();
  for (const name of [...iconNames].sort()) {
    const [vendor, slug] = name.split("/");
    // A picker set's icons are artwork for existing parts, not a second catalog/vendor shelf.
    if (shelfless.has(vendor)) continue;
    const icon = index[name];
    entries.set(name, {
      name,
      vendor,
      slug,
      label: icon?.label ?? slug,
      tags: [],
      aliases: [],
      icon: name,
      curated: false,
      ...(icon ? { iconPath: icon.path } : {}),
    });
  }
  for (const vendor of [...vendors.keys()].sort()) {
    const label = `catalog/${vendor}.yaml`;
    const parsed = parseCatalog(vendors.get(vendor) ?? "", label);
    if (parsed.problem) {
      problems.push(parsed.problem);
      continue;
    }
    for (const [slug, fields] of Object.entries(parsed.data)) {
      const name = `${vendor}/${slug}`;
      const base = entries.get(name);
      if (
        !fields ||
        typeof fields !== "object" ||
        Array.isArray(fields) ||
        !SLUG.test(vendor) ||
        !SLUG.test(slug) ||
        vendor === LUCIDE_VENDOR
      ) {
        problems.push(
          `${label}: "${slug}" needs a valid vendor, slug and fields map.`,
        );
        continue;
      }
      problems.push(...fieldProblems(label, slug, fields));
      if (base) {
        // A shipped icon wins over a leftover `generic: true` file entry's `icon:`; otherwise
        // `icon:` names its replacement (DG-97).
        const replacement = replacementOf(fields, name, iconNames);
        if (replacement.problem)
          problems.push(`${label}: "${slug}" ${replacement.problem}`);
        entries.set(name, {
          ...base,
          ...metadata(fields),
          ...(replacement.icon
            ? {
                icon: replacement.icon,
                ...(index[replacement.icon]
                  ? { iconPath: index[replacement.icon].path }
                  : {}),
              }
            : {}),
          curated: fields.curated === true,
        });
        continue;
      }
      let icon = str(fields.icon);
      if (!CATALOG_KINDS.includes(fields.kind)) {
        problems.push(`${label}: "${slug}" needs a valid kind.`);
        continue;
      }
      if (
        (icon && !iconNames.has(icon)) ||
        (fields.icon != null && typeof fields.icon !== "string")
      ) {
        problems.push(
          `${label}: "${slug}" has an unknown icon; using the kind glyph.`,
        );
        icon = undefined;
      }
      entries.set(name, {
        name,
        vendor,
        slug,
        label: slug,
        ...metadata(fields),
        icon: icon ?? KIND_ICONS[nodeType(fields.kind)],
        generic: true,
        curated: fields.curated === true,
      });
    }
  }
  // DG-97: a replacement chain that leads back to its start is dropped for every member.
  for (const name of replacementLoops(replacementsOf(entries.values()))) {
    const { iconPath: _drop, ...entry } = entries.get(name);
    entries.set(name, {
      ...entry,
      icon: name,
      ...(index[name] ? { iconPath: index[name].path } : {}),
    });
    problems.push(
      `catalog/${entry.vendor}.yaml: "${entry.slug}" ${LOOP_PROBLEM}`,
    );
  }
  for (const vendor of [...parts.keys()].sort()) {
    const label = `catalog/parts/${vendor}.yaml`;
    const parsed = parseCatalog(parts.get(vendor) ?? "", label);
    if (parsed.problem) {
      problems.push(parsed.problem);
      continue;
    }
    for (const [slug, fields] of Object.entries(parsed.data)) {
      const name = `${vendor}/${slug}`;
      const icon = str(fields?.icon);
      if (fields && typeof fields === "object" && !Array.isArray(fields))
        problems.push(...fieldProblems(label, slug, fields));
      if (entries.has(name)) {
        problems.push(
          `${label}: "${slug}" is also an icon name (${name}); rename the part.`,
        );
      } else if (!SLUG.test(slug) || !icon || !iconNames.has(icon)) {
        problems.push(
          `${label}: "${slug}" needs an icon: that is a known icon name.`,
        );
      } else {
        const badges = strings(fields.badges);
        const artifacts = artifactsOf(fields.artifacts);
        const replicas = replicasOf(fields.replicas);
        entries.set(name, {
          name,
          vendor,
          slug,
          label: slug,
          ...metadata(fields),
          icon,
          // Checked only once the maintainer says so in the file (N7): the shipped parts were
          // drafted by an agent, and a part is no more trusted than an entry until read.
          curated: fields.curated === true,
          part: {
            ...(str(fields.subtitle) ? { subtitle: str(fields.subtitle) } : {}),
            ...(badges.length > 0 ? { badges } : {}),
            ...(artifacts ? { artifacts } : {}),
            ...(replicas !== undefined ? { replicas } : {}),
          },
        });
      }
    }
  }
  const { hierarchy, revision } = parseHierarchyText(hierarchyText);
  return {
    entries: applyHierarchy([...entries.values()], hierarchy),
    images,
    problems,
    folders: hierarchy.folders,
    roots: hierarchy.roots ?? [],
    labels: hierarchy.labels ?? {},
    revision,
  };
}

/** The fill loop's batch bounds. */
export function checkPatchBatch(patches) {
  if (!Array.isArray(patches) || patches.length === 0)
    throw refuse("entries must not be empty.");
  if (patches.length > MAX_BATCH)
    throw refuse(`At most ${MAX_BATCH} entries per call.`);
}

/** Splits patches into the structurally valid and `{ slug, reason }` rejections. */
export function splitPatches(patches, known) {
  const rejected = [];
  const accepted = [];
  for (const p of patches) {
    const reason = patchProblem(p, known);
    if (reason) rejected.push({ slug: String(p?.slug), reason });
    else accepted.push(p);
  }
  return { accepted, rejected };
}

/**
 * The fill loop's write (`update`) on one vendor text. `reachable[i]` is the docs check of
 * `accepted[i]` (true, false, or null when it has no docs). Returns the new text (null when
 * nothing was written) and the result.
 *
 * @param {{ vendor: string, text: string|null, partsText: string|null, accepted: object[],
 *   rejected: object[], reachable: (boolean|null)[], isShipped: (name: string) => boolean,
 *   known: ReadonlySet<string> }} input
 */
export function applyFillPatches({
  vendor,
  text,
  partsText,
  accepted,
  rejected,
  reachable,
  isShipped,
  known,
}) {
  const label = `catalog/${vendor}.yaml`;
  const doc = parseDocument(text ?? newVendorText(vendor));
  if (doc.errors.length > 0 || (doc.contents && !isMap(doc.contents))) {
    throw new CatalogError(
      409,
      `${label} does not parse; fix it by hand first.`,
    );
  }
  const parts = parseCatalog(partsText ?? "{}", `catalog/parts/${vendor}.yaml`);
  if (parts.problem) throw new CatalogError(409, parts.problem);
  const partSlugs = new Set(Object.keys(parts.data));
  const result = {
    vendor,
    written: [],
    skippedCurated: [],
    docsUnverified: [],
    rejected,
  };
  accepted.forEach((p, i) => {
    // Resolve YAML aliases too: a curated map or flag may be anchored elsewhere.
    const current = doc.toJS()?.[p.slug];
    if (current?.curated === true) {
      result.skippedCurated.push(p.slug);
      return;
    }
    const generic = !isShipped(`${vendor}/${p.slug}`);
    const effectiveIcon = p.icon === undefined ? current?.icon : p.icon;
    if (
      generic &&
      effectiveIcon != null &&
      effectiveIcon !== "" &&
      !known.has(effectiveIcon)
    ) {
      result.rejected.push({
        slug: p.slug,
        reason: "icon must be a known icon name",
      });
      return;
    }
    const kind = p.kind === undefined ? current?.kind : p.kind;
    if (generic && !KINDS.includes(kind)) {
      result.rejected.push({
        slug: p.slug,
        reason: "a generic entry needs a valid kind",
      });
      return;
    }
    if (generic && partSlugs.has(p.slug)) {
      result.rejected.push({
        slug: p.slug,
        reason: "a part already uses this name; parts are never overwritten",
      });
      return;
    }
    const entry = entryMap(doc, p.slug);
    setField(doc, entry, "name", p.name);
    setField(doc, entry, "description", p.description);
    setField(doc, entry, "capability", p.capability);
    setField(doc, entry, "layoutRole", p.layoutRole);
    setField(doc, entry, "docs", p.docs);
    setField(doc, entry, "kind", p.kind);
    setField(doc, entry, "tags", p.tags);
    setField(doc, entry, "aliases", p.aliases);
    if (generic) {
      setField(doc, entry, "icon", p.icon);
      entry.set("generic", true);
    } else {
      // A leftover generic entry's glyph goes; a person's replacement image stays (DG-97).
      if (current?.generic === true) entry.delete("icon");
      entry.delete("generic");
    }
    entry.set("curated", false);
    if (reachable[i] === false) {
      entry.set("docs_unverified", true);
      result.docsUnverified.push(p.slug);
    } else if (reachable[i] === true || p.docs === null || p.docs === "") {
      entry.delete("docs_unverified");
    }
    result.written.push(p.slug);
  });
  return {
    text: result.written.length > 0 ? doc.toString(YAML_OPTIONS) : null,
    result,
  };
}

/**
 * A person's entry edit, validated (`PUT /api/catalog/entry`): `{ vendor, slug, part, fields }`.
 * The vendor's existence is the caller's check.
 */
export function planEdit(input) {
  const { vendor, slug, part, fields } = input ?? {};
  assertSlug(slug);
  if (!fields || typeof fields !== "object")
    throw refuse("fields are required.");
  const problem = patchProblem(
    { slug, ...fields, icon: undefined, curated: undefined },
    new Set(),
  );
  if (problem) throw refuse(problem);
  return { vendor, slug, part: Boolean(part), fields };
}

/** What an edit writes for `icon` (`undefined`, `null` or a known name), or a refusal. */
export function editIcon(plan, { shipped, known }) {
  return imageField(plan.fields.icon, {
    part: plan.part,
    shipped,
    own: `${plan.vendor}/${plan.slug}`,
    known,
  });
}

/** A replacement that would lead back to the entry's own image is refused. */
export function assertNoLoop(entries, own, icon) {
  const replaced = replacementsOf(entries);
  if (replacementLoops({ ...replaced, [own]: icon }).has(own))
    throw refuse(
      `${icon} already draws this product's image; choose another image.`,
    );
}

function parseSource(text, label) {
  const doc = parseDocument(text);
  if (doc.errors.length > 0 || !isMap(doc.contents))
    throw new CatalogError(
      409,
      `${label} does not parse; fix it by hand first.`,
    );
  return doc;
}

/**
 * Applies a planned edit to its source text (null when the file does not exist). Comments and
 * order survive (Document API).
 */
export function applyEdit(text, plan, { icon, shipped }) {
  const { vendor, slug, part, fields } = plan;
  const label = sourceLabel(vendor, part);
  const source = text ?? (shipped ? newVendorText(vendor) : null);
  if (source === null) throw new CatalogError(404, `${label} does not exist.`);
  const doc = parseSource(source, label);
  const existing = doc.contents.get(slug, true);
  if (!isMap(existing) && !shipped)
    throw new CatalogError(404, `No entry "${slug}" in ${label}.`);
  const entry = entryMap(doc, slug);
  if (icon !== undefined) {
    setField(doc, entry, "icon", icon);
    // A replacement must not read as a leftover generic entry's glyph (`replacementOf`).
    if (shipped) entry.delete("generic");
  }
  setField(doc, entry, "name", fields.name);
  setField(doc, entry, "description", fields.description);
  setField(doc, entry, "capability", fields.capability);
  setField(doc, entry, "docs", fields.docs);
  setField(doc, entry, "tags", fields.tags);
  setField(doc, entry, "aliases", fields.aliases);
  if (typeof fields.curated === "boolean") entry.set("curated", fields.curated);
  if (fields.docs === "" || fields.docs === null)
    entry.delete("docs_unverified");
  return { text: doc.toString(YAML_OPTIONS), label };
}

/** `DELETE /api/catalog/entry` input, validated. */
export function planRemove(input) {
  const { vendor, slug, part } = input ?? {};
  assertSlug(slug);
  return { vendor, slug, part: Boolean(part) };
}

/** The source text without the entry. */
export function applyRemove(text, { vendor, slug, part }) {
  const label = sourceLabel(vendor, part);
  if (text === null || text === undefined)
    throw new CatalogError(404, `${label} does not exist.`);
  const doc = parseSource(text, label);
  if (!doc.contents.has(slug))
    throw new CatalogError(404, `No entry "${slug}" in ${label}.`);
  doc.contents.delete(slug);
  return { text: doc.toString(YAML_OPTIONS), label };
}

const STALE_FOLDERS = "The catalog changed. Refresh and try again.";

/** A folder request, validated: `{ parent, label, slug, revision }`. */
export function planFolder(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw refuse("Expected a folder request object.");
  const { parent, name, revision } = input;
  if (!validCatalogPath(parent) || parent.split("/").length >= 8)
    throw refuse("Choose a valid parent folder (at most seven nested levels).");
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.trim().length > 80 ||
    name.includes("/") ||
    name.includes("\\") ||
    [...name].some((char) => char.charCodeAt(0) < 32)
  )
    throw refuse("Use a folder name of 1–80 characters without slashes.");
  const label = name.trim();
  const slug = labelSlug(label);
  if (!validCatalogPath(slug))
    throw refuse(
      "Use letters or numbers in the folder name (up to 64 path characters).",
    );
  return { parent, label, slug, revision };
}

/** `Data quality & governance` → `data-quality-governance`. */
function labelSlug(label) {
  return label
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Adds the folder to the hierarchy text. `vendorExists` says whether the parent's vendor is a
 * known pack or file; `entryNames` (when the parent is the vendor itself) holds the entry names
 * that would clash with the new path.
 *
 * @returns {{ text: string, path: string, label: string, revision: string }}
 */
export function applyFolder(plan, { hierarchyText, vendorExists, entryNames }) {
  const { parent, label, slug, revision } = plan;
  const current = parseHierarchyText(hierarchyText);
  if (revision !== current.revision) throw new CatalogError(409, STALE_FOLDERS);
  const vendor = parent.split("/")[0];
  if (vendor === "lucide" || !vendorExists)
    throw refuse("Unknown catalog vendor.");
  if (parent.includes("/") && !Object.hasOwn(current.hierarchy.folders, parent))
    throw refuse("The parent folder no longer exists.");
  const path = `${parent}/${slug}`;
  if (
    Object.hasOwn(current.hierarchy.folders, path) ||
    Object.entries(current.hierarchy.entries).some(
      ([name, folder]) => `${folder}/${name.split("/")[1]}` === path,
    ) ||
    (parent === vendor && entryNames?.has(path))
  )
    throw new CatalogError(
      409,
      "A folder or catalog entry already uses that path.",
    );
  const hierarchy = {
    ...current.hierarchy,
    folders: { ...current.hierarchy.folders, [path]: label },
  };
  validateHierarchy(hierarchy);
  const doc = current.doc;
  if (!doc.contents) doc.contents = doc.createNode(hierarchy);
  else doc.setIn(["folders", path], label);
  const text = doc.toString(YAML_OPTIONS);
  return { text, path, label, revision: revisionOf(text) };
}

/**
 * A new catalog item from an uploaded picture (`POST /api/catalog/entry`, owner 2026-10-28: the
 * explorer's "Upload icon…" inside a vendor's folder), validated: `{ vendor, folder, name, data }`
 * becomes `{ vendor, folder, label, slug, image }`. The picture joins the uploaded images as
 * `custom/<vendor>-<slug>` (`parseImageUpload`); the item is `<vendor>/<slug>`, filed in `folder`
 * (the vendor itself or one of its folders). The vendor's existence is the caller's check.
 */
export function planNewEntry(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw refuse("Expected a catalog item request object.");
  const { vendor, folder, name, data } = input;
  assertVendorName(vendor);
  if (vendor === CUSTOM_VENDOR)
    throw refuse("Uploaded images are added with POST /api/catalog/image.");
  if (
    typeof folder !== "string" ||
    !validCatalogPath(folder) ||
    (folder !== vendor && !folder.startsWith(`${vendor}/`))
  )
    throw refuse("Choose a folder of this vendor.");
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.trim().length > 80 ||
    [...name].some((char) => char.charCodeAt(0) < 32)
  )
    throw refuse("Use a name of 1–80 characters.");
  const label = name.trim();
  const slug = labelSlug(label).slice(0, 64).replace(/-$/, "");
  if (!SLUG.test(slug)) throw refuse("Use letters or numbers in the name.");
  const image = parseImageUpload({
    name: `${vendor}-${slug}`.slice(0, 64).replace(/-$/, ""),
    data,
  });
  return { vendor, folder, label, slug, image };
}

/**
 * The vendor file with the new item `slug` (`kind: service`, its name and its uploaded `icon`);
 * `text` is null when the vendor has no file yet. An item already there is a 409.
 */
export function applyNewEntry(text, { vendor, slug, label, icon }) {
  const source = sourceLabel(vendor, false);
  const doc = parseSource(text ?? newVendorText(vendor), source);
  if (doc.contents?.has(slug))
    throw new CatalogError(409, `An item called "${label}" already exists.`);
  const entry = entryMap(doc, slug);
  setField(doc, entry, "kind", "service");
  setField(doc, entry, "name", label);
  setField(doc, entry, "icon", icon);
  return doc.toString(YAML_OPTIONS);
}

/** The hierarchy text with the item `name` filed in the existing catalog folder `folder`. */
export function applyPlacement(hierarchyText, { name, folder }) {
  const current = parseHierarchyText(hierarchyText);
  if (!Object.hasOwn(current.hierarchy.folders, folder))
    throw refuse("The folder no longer exists.");
  const full = `${folder}/${name.split("/")[1]}`;
  if (Object.hasOwn(current.hierarchy.folders, full))
    throw new CatalogError(
      409,
      "A folder or catalog entry already uses that path.",
    );
  validateHierarchy({
    ...current.hierarchy,
    entries: { ...current.hierarchy.entries, [name]: folder },
  });
  const doc = current.doc;
  if (!doc.contents) doc.contents = doc.createNode(current.hierarchy);
  doc.setIn(["entries", name], folder);
  return doc.toString(YAML_OPTIONS);
}

/** The `catalog/<vendor>/<slug>` reference of a documentation request, validated. */
export function checkDocRef(ref) {
  if (
    typeof ref !== "string" ||
    !ref.startsWith("catalog/") ||
    !validCatalogPath(ref.slice(8)) ||
    ref.slice(8).split("/").length < 2
  )
    throw refuse("Choose an exact full catalog reference.");
}

/** The entry a documentation reference names, or a refusal. */
export function docEntry(entries, ref) {
  const entry = entries.find((item) => item.name === ref.slice(8));
  if (!entry) throw new CatalogError(404, "The catalog item no longer exists.");
  if (entry.vendor === LUCIDE_VENDOR)
    throw refuse("Generic glyphs do not have authored catalog documentation.");
  // Folder names are reference metadata; only validated vendor and slug become keys.
  if (!SLUG.test(entry.vendor) || !SLUG.test(entry.slug))
    throw refuse("Choose a valid catalog item.");
  return entry;
}

/** The entry's documentation in its owning source text (vendor or parts file). */
export function documentationOf(text, entry) {
  const parsed = parseCatalog(text ?? "{}\n", `catalog/${entry.vendor}.yaml`);
  if (parsed.problem) throw new CatalogError(409, parsed.problem);
  const value = parsed.data[entry.slug]?.documentation;
  return {
    doc: parsed.doc,
    documentation: typeof value === "string" && value.trim() ? value : "",
    revision: revisionOf(text),
  };
}

/** A documentation write request, validated: `{ ref, documentation, revision, vendor }`. */
export function planDocumentationWrite(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw refuse("Expected a documentation request object.");
  const { ref, documentation, revision } = input;
  if (
    Object.keys(input).some(
      (key) => !["ref", "documentation", "revision"].includes(key),
    )
  )
    throw refuse("Only reference, documentation and revision may be written.");
  if (
    typeof documentation !== "string" ||
    Buffer.byteLength(documentation, "utf8") > MAX_DOCUMENTATION_BYTES
  )
    throw refuse(
      `Documentation must be text of at most ${MAX_DOCUMENTATION_BYTES} UTF-8 bytes.`,
    );
  if (typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision))
    throw refuse("Reload the item's documentation before saving.");
  if (
    typeof ref !== "string" ||
    !ref.startsWith("catalog/") ||
    !validCatalogPath(ref.slice(8))
  )
    throw refuse("Choose an exact full catalog reference.");
  return { ref, documentation, revision, vendor: ref.slice(8).split("/")[0] };
}

/**
 * Writes the documentation into the entry's source (`source` is `documentationOf`'s result).
 * `unchanged` is true when nothing differs; otherwise `text` is the new source text.
 */
export function applyDocumentation(source, entry, documentation) {
  const { doc } = source;
  const current = doc.contents?.get(entry.slug, true);
  const old = isMap(current) ? current.get("documentation", true) : undefined;
  if (isAlias(current) || current?.anchor || isAlias(old) || old?.anchor)
    throw new CatalogError(
      409,
      "Anchored documentation needs a manual YAML edit.",
    );
  const content = documentation.trim() ? documentation : "";
  if (content === source.documentation) return { unchanged: true, content };
  const map = entryMap(doc, entry.slug);
  if (content) {
    const scalar = new Scalar(content);
    scalar.type = Scalar.BLOCK_LITERAL;
    map.flow = false;
    map.set("documentation", scalar);
  } else map.delete("documentation");
  const text = doc.toString(YAML_OPTIONS);
  return { unchanged: false, content, text, revision: revisionOf(text) };
}

/**
 * An uploaded image, validated: `{ name: "custom/<slug>", slug, ext, mediaType, bytes }`. `data`
 * is a base64 SVG or PNG data URL.
 */
export function parseImageUpload(input) {
  const { name, data } = input ?? {};
  if (typeof name !== "string" || !SLUG.test(name) || name.length > 64)
    throw refuse(
      "name must be at most 64 lowercase letters, digits or hyphens, starting with a letter or digit.",
    );
  const match =
    typeof data === "string" &&
    /^data:image\/(svg\+xml|png);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!match) throw refuse("Upload an SVG or PNG image.");
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length > MAX_IMAGE_BYTES)
    throw new CatalogError(
      413,
      `An image may be at most ${MAX_IMAGE_BYTES / 1024} KB.`,
    );
  const ext = match[1] === "png" ? "png" : "svg";
  const problem =
    ext === "png" ? pngProblem(bytes) : svgProblem(bytes.toString("utf8"));
  if (problem) throw refuse(problem);
  return {
    name: `${CUSTOM_VENDOR}/${name}`,
    slug: name,
    ext,
    mediaType: IMAGE_TYPES[ext],
    bytes,
  };
}
