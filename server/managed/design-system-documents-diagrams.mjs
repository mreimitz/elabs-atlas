/**
 * DG-606 (phase A, part b): the `documents` and `diagrams` parts of the design system read
 * model. Pure: the caller (the design system read route, in the seam step) passes what it has
 * already loaded.
 *
 * `documentsPart` lists the system's document designs with their page parts and usage. It never
 * repeats the theme's colours: a design's own colour overrides live in its editor, and the page
 * is drawn under the system's theme.
 *
 * `diagramsPart` shows the theme's diagram look as four style groups (node, flow, zone and
 * infrastructure), each as resolved `{ light, dark }` colours plus the line, radius and accent
 * values a style profile draws with. It reads `effective.diagramLook.technical` (DG-550) over the
 * shipped profile defaults.
 *
 * Shapes (JSON):
 *   documents = { designs: DocumentDesignPart[], total: number }
 *   DocumentDesignPart = { documentId, name, label, version, family, contents: boolean,
 *     pages: [{ kind: "cover"|"contents"|"chapter"|"closing", label }],
 *     parts: [{ id, label, content: "logo"|"art"|"text", piece: string|null,
 *               on: string, anchor: string|null, size: number|null, bleed: boolean,
 *               rect: {x,y,w,h}|null }],
 *     usage: { documents: number|null, assets: [{ id, title }] } } (DG-623: five named)
 *   diagrams = { lens: "technical", authored: boolean,
 *     nodes: [{ id: "hero"|"other", label, fill: Pair|null, text: Pair|null }],
 *     flows: [{ id: "data"|"control", label, stroke: Pair|null, width, dash, marker }],
 *     zones: { fill: Pair|null, radius, accentHeight,
 *              accents: [{ id, label, colour: Pair|null }] },
 *     infrastructure: { fill: Pair|null, text: Pair|null },
 *     counts: { nodes, flows, zones, infrastructure } }
 *   Pair = { light: "#rrggbb", dark: "#rrggbb" }
 */
// From the roles module, not design-systems.mjs: that module imports this one (no cycle).
import { hexOf } from "./design-system-roles.mjs";
import { resolveColour } from "./design-system-colours-type.mjs";

/** The most document designs one part lists. */
export const MAX_DOCUMENT_DESIGNS = 50;
/** The most zones one design lists. */
export const MAX_DESIGN_PARTS = 40;
/** Text caps, as the Artwork part's (DG-605). */
export const MAX_LABEL = 80;

const clip = (text, max) => [...String(text)].slice(0, max).join("");
const word = (value, fallback) =>
  typeof value === "string" && value ? clip(value, MAX_LABEL) : fallback;

const PAGE_LABELS = Object.freeze({
  cover: "Cover",
  contents: "Contents page",
  chapter: "Chapter opener",
  closing: "Closing band",
});
const PART_LABELS = Object.freeze({
  "cover-art": "Cover art",
  "chapter-art": "Page art",
  "cover-logo": "Logo",
});

const isObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const number = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** DG-623: the documents a design's usage names, and the longest title it carries. */
export const MAX_USAGE_DOCUMENTS = 5;
export const MAX_USAGE_TITLE = 120;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * DG-623: a design's `usage` from `uses`: a count alone (a number) names no document; a list
 * `[{ id, title }]` counts each distinct document once and names `MAX_USAGE_DOCUMENTS` by
 * title; null is unknown (`documents: null`, never a made-up zero).
 */
function designUsage(uses) {
  if (!Array.isArray(uses)) return { documents: number(uses), assets: [] };
  const seen = new Map();
  for (const use of uses)
    if (typeof use?.id === "string" && UUID.test(use.id) && !seen.has(use.id))
      seen.set(use.id, {
        id: use.id,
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
  return {
    documents: assets.length,
    assets: assets.slice(0, MAX_USAGE_DOCUMENTS),
  };
}
const humanize = (id) =>
  String(id)
    .replace(/[-_]+/g, " ")
    .replace(/^./, (c) => c.toUpperCase());

/** A stored zone as a part, or null when it places nothing a page draws. */
function partOf(id, value) {
  const zone = isObject(value) ? value : {};
  const [kind, piece] =
    Object.entries(isObject(zone.content) ? zone.content : {})[0] ?? [];
  if (kind !== "logo" && kind !== "art" && kind !== "text") return null;
  const rect = isObject(zone.rect) ? zone.rect : null;
  const [x, y, w, h] = rect
    ? [rect.x, rect.y, rect.w, rect.h].map(number)
    : [null, null, null, null];
  return {
    id,
    label: clip(PART_LABELS[id] ?? humanize(id), MAX_LABEL),
    content: kind,
    piece: word(piece, null),
    on: word(zone.on, "cover"),
    anchor: word(zone.anchor, null),
    size: number(zone.size),
    bleed: zone.bleed === true,
    rect: [x, y, w, h].every((n) => n !== null) ? { x, y, w, h } : null,
  };
}

/** The pages one design draws: the cover, contents when on, a chapter opener, a closing band. */
export function pagesOf(manifest) {
  const zones = isObject(manifest?.zones) ? Object.values(manifest.zones) : [];
  const kinds = [
    "cover",
    ...(manifest?.contents === false ? [] : ["contents"]),
    "chapter",
    ...(zones.some((z) => isObject(z) && z.on === "closing")
      ? ["closing"]
      : []),
  ];
  return kinds.map((kind) => ({ kind, label: PAGE_LABELS[kind] }));
}

/**
 * The `documents` part. `members` is the system's `members` (design-systems.mjs);
 * `manifestOf(member)` returns the member's stored document design (or undefined);
 * `usageOf(member)` the documents drawn with it: a list `[{ id, title }]` (DG-623, the readable
 * ones), a count, or null when not measured.
 */
export function documentsPart({
  members = [],
  manifestOf = () => undefined,
  usageOf = () => null,
} = {}) {
  const all = members.filter((m) => m.kind === "document-design");
  const designs = all.slice(0, MAX_DOCUMENT_DESIGNS).map((member) => {
    const manifest = manifestOf(member);
    const stored = isObject(manifest) ? manifest : {};
    const parts = Object.entries(isObject(stored.zones) ? stored.zones : {})
      // A key longer than 128 characters is left out, never cut (the contract's bound).
      .filter(([id]) => id.length >= 1 && id.length <= 128)
      .map(([id, value]) => partOf(id, value))
      .filter(Boolean)
      .slice(0, MAX_DESIGN_PARTS);
    return {
      documentId: member.documentId,
      name: member.name,
      label: clip(member.label ?? member.name, MAX_LABEL),
      version: member.version,
      family: word(stored.family, "plain"),
      contents: stored.contents !== false,
      pages: pagesOf(stored),
      parts,
      usage: designUsage(usageOf(member)),
    };
  });
  return { designs, total: all.length };
}

const ACCENTS = Object.freeze([
  ["vendor-cloud", "Vendor cloud"],
  ["sources", "Sources"],
  ["customer-managed", "Customer managed"],
  ["customer-vpc", "Customer VPC"],
  ["targets", "Targets"],
]);
const HEX = /^#[0-9a-f]{6}$/i;

/** A scheme's role as `#rrggbb` (a `var()` read through the scheme's tokens), or null. */
function schemeHex(effective, scheme, role) {
  const value = effective?.[scheme]?.roles?.[role];
  if (typeof value !== "string") return null;
  const hex = hexOf(resolveColour(value, effective?.[scheme]?.tokens ?? {}));
  return HEX.test(hex) ? hex.toLowerCase() : null;
}

/**
 * One role's colours as a pair, or null when neither scheme has a plain colour for it. A scheme
 * without one takes the other's, so a pair is always two `#rrggbb` values (the contract's).
 */
function pairOf(effective, role) {
  const light = schemeHex(effective, "light", role);
  const dark = schemeHex(effective, "dark", role);
  if (light === null && dark === null) return null;
  return { light: light ?? dark, dark: dark ?? light };
}

/** A look colour that is a plain hex as a pair; null for a variable, alpha or a word. */
const lookPair = (value) =>
  typeof value === "string" && HEX.test(value)
    ? { light: value.toLowerCase(), dark: value.toLowerCase() }
    : null;

const DEFAULT_FLOWS = Object.freeze({
  data: { width: 1.5, dash: "none", marker: "arrow" },
  control: { width: 1.5, dash: "6 4", marker: "arrow" },
});

/** The `diagrams` part of one effective theme. */
export function diagramsPart(effective) {
  const look = isObject(effective?.diagramLook?.technical)
    ? effective.diagramLook.technical
    : {};
  const text = pairOf(effective, "diagram.typography");
  const muted = pairOf(effective, "diagram.muted");
  const nodes = [
    {
      id: "hero",
      label: "Key part",
      fill: pairOf(effective, "diagram.hero"),
      text,
    },
    {
      id: "other",
      label: "Other part",
      fill: pairOf(effective, "diagram.other"),
      text,
    },
  ];
  const flows = ["data", "control"].map((id) => {
    const own = isObject(look.flows?.[id]) ? look.flows[id] : {};
    return {
      id,
      label: id === "data" ? "Data flow" : "Control flow",
      stroke: lookPair(own.stroke) ?? muted,
      width: number(own.width) ?? DEFAULT_FLOWS[id].width,
      dash: word(own.dash, DEFAULT_FLOWS[id].dash),
      marker: word(own.marker, DEFAULT_FLOWS[id].marker),
    };
  });
  const zones = {
    fill: pairOf(effective, "diagram.zone"),
    radius: number(look.zones?.radius) ?? 8,
    accentHeight: number(look.zones?.accentHeight) ?? 0,
    accents: ACCENTS.map(([id, label]) => ({
      id,
      label,
      colour: lookPair(look.zones?.accents?.[id]) ?? muted,
    })),
  };
  const infrastructure = { fill: pairOf(effective, "diagram.infra"), text };
  return {
    lens: "technical",
    authored: isObject(effective?.diagramLook),
    nodes,
    flows,
    zones,
    infrastructure,
    counts: {
      nodes: nodes.length,
      flows: flows.length,
      zones: zones.accents.length,
      infrastructure: 1,
    },
  };
}
