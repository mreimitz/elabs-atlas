/**
 * DG-328: what the document design editor writes into a document design draft's text
 * (schema/document-design.v1.json), as span splices that keep every other byte: comments, key
 * order, quoting and flow or block style survive. Modelled on `story-design-text.mjs`; every
 * write goes through `src/spec/design-splice.mjs` (`setScalar`, `removeEntry`) except adding a
 * `rect` to a zone that only had an anchor, which is one inserted line checked the same way
 * (the new text must parse to the old one with exactly that change).
 *
 * The editor works on one flat map of setting to string (`document-design-model.ts`):
 *
 * - `family` → `family`, `plain` or `whitepaper` (required: never removed).
 * - `colour:<group>.<role>` → `overrides.<group>.<role>` (`colour:brand.accent`), one colour for
 *   both schemes. A role the text writes as `{ light, dark }` reads as its light value; a write
 *   there is `"source-only"` (the Form would collapse the pair), a reset removes it.
 * - `font:display`, `font:body` → `overrides.fonts.<slot>`.
 * - `logo:primary` → `overrides.logos.primary`, an artwork name.
 * - `zone:<id>` → `zones.<id>.rect`, `x,y,w,h` in page shares (`formatRect`). The rect places a
 *   picture by its centre (`x + w/2`, `y + h/2`, src/managed/document-export/designs/zones.ts),
 *   `x` and `y` from -1 with the centre from -0.5 to 1.5, `w` and `h` up to 1. A move writes
 *   only the numbers that changed, so a move of a one-line `rect: { x, y, w, h }` changes one
 *   line. A reset of a rect the published version did not have removes it, when the zone has an
 *   anchor to fall back to.
 *
 * `writeSetting(text, { key, value, read })` answers like a splice: `{ ok: true, text, span }`
 * or `{ ok: false, reason, detail }`, `reason` `"changed"` (the text no longer holds `read`, the
 * flat value the editor drew), `"source-only"` (an anchor or alias on the way, a pair the Form
 * would collapse, a mapping written so a line cannot be added) or `"invalid"` (the text does not
 * parse, the zone does not exist, a bad value). The editor offers Source for the last two
 * (`draft.reveal` at `sourcePlace(text, settingPath(key))`).
 *
 * Pure and React free: node tests import it directly.
 */
import { isAlias, isMap, isScalar, parseDocument } from "yaml";
import { removeEntry, setScalar } from "../spec/design-splice.mjs";

export { sourcePlace } from "./story-design-text.mjs";

export const DOCUMENT_FAMILY_IDS = Object.freeze([
  "plain",
  "whitepaper",
  "basic",
]);
export const RECT_KEYS = Object.freeze(["x", "y", "w", "h"]);
/** The lowest a rect's `x` or `y` may be (schema `zone-offset`). */
export const ZONE_OFFSET_MIN = -1;
/** How far past a page edge a zone's centre may sit (server/managed/document-design.mjs). */
export const CENTRE_OUTSIDE = 0.5;

const NAME = /^[a-z][a-z0-9-]*$/;
const FONT = /^[A-Za-z0-9 -]+$/;
const COLOUR =
  /^(?:#(?:[0-9A-Fa-f]{3,4}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})|(?:oklch|oklab|rgb|rgba|hsl|hsla)\([0-9A-Za-z .,%/+-]{1,80}\)|var\(--[a-z0-9-]{1,80}\))$/;
const COLOUR_GROUPS = Object.freeze(["brand", "document"]);
const FONT_SLOTS = Object.freeze(["display", "body"]);

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const record = (value) => (isPlainObject(value) ? value : {});
const finite = (value) => typeof value === "number" && Number.isFinite(value);

/** A share to 4 decimals: what the editor writes and compares. */
export const round4 = (value) => Math.round(value * 10000) / 10000;

/** A rect as the flat map's value: `x,y,w,h`, each to 4 decimals. */
export function formatRect(rect) {
  return RECT_KEYS.map((key) => round4(rect[key])).join(",");
}

/** The flat map's rect value as numbers; `null` when it is no rect. */
export function parseRect(value) {
  const parts = (value ?? "").split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [x, y, w, h] = parts;
  return { x, y, w, h };
}

/** A rect read from the text, when it holds all four numbers. */
function rectOf(value) {
  const rect = record(value);
  return RECT_KEYS.every((key) => finite(rect[key]))
    ? { x: rect.x, y: rect.y, w: rect.w, h: rect.h }
    : null;
}

/** A colour as the flat map reads it: a bare value, or the light one of a pair. */
function colourOf(value) {
  if (typeof value === "string") return value;
  const pair = record(value);
  return typeof pair.light === "string"
    ? pair.light
    : typeof pair.dark === "string"
      ? pair.dark
      : undefined;
}

/** The path a setting is written at in the text; `null` for no setting. */
export function settingPath(key) {
  if (key === "family") return ["family"];
  if (typeof key !== "string") return null;
  if (key.startsWith("colour:")) {
    const [group, role, ...rest] = key.slice(7).split(".");
    return COLOUR_GROUPS.includes(group) && role && rest.length === 0
      ? ["overrides", group, role]
      : null;
  }
  if (key.startsWith("font:")) {
    const slot = key.slice(5);
    return FONT_SLOTS.includes(slot) ? ["overrides", "fonts", slot] : null;
  }
  if (key === "logo:primary") return ["overrides", "logos", "primary"];
  if (key.startsWith("zone:") && key.length > 5)
    return ["zones", key.slice(5), "rect"];
  return null;
}

/** What a document design sets over its theme (schema `overrides`), in the editor's terms. */
export function documentOverridesOf(manifest) {
  const overrides = record(record(manifest).overrides);
  const colours = {};
  for (const group of COLOUR_GROUPS)
    for (const [role, value] of Object.entries(record(overrides[group]))) {
      const colour = colourOf(value);
      if (colour) colours[`${group}.${role}`] = colour;
    }
  const fonts = {};
  for (const slot of FONT_SLOTS) {
    const family = record(overrides.fonts)[slot];
    if (typeof family === "string" && family) fonts[slot] = family;
  }
  const logo = record(overrides.logos).primary;
  // The inverse logo (`overrides.logos.inverse`): the Form does not set it, but a document drawn
  // with the design does, so a published design's page reads it too (review 2026-11-20, F1).
  const inverseLogo = record(overrides.logos).inverse;
  return {
    ...(Object.keys(colours).length ? { colours } : {}),
    ...(Object.keys(fonts).length ? { fonts } : {}),
    ...(typeof logo === "string" && logo ? { logo } : {}),
    ...(typeof inverseLogo === "string" && inverseLogo ? { inverseLogo } : {}),
  };
}

/** A document design's settings as the editor's flat map (the module comment's keys). */
export function documentValuesOf(manifest) {
  const plain = record(manifest);
  const values = {};
  if (typeof plain.family === "string") values.family = plain.family;
  const overrides = documentOverridesOf(plain);
  for (const [role, value] of Object.entries(overrides.colours ?? {}))
    values[`colour:${role}`] = value;
  for (const [slot, value] of Object.entries(overrides.fonts ?? {}))
    values[`font:${slot}`] = value;
  if (overrides.logo) values["logo:primary"] = overrides.logo;
  for (const [id, zone] of Object.entries(record(plain.zones))) {
    const rect = rectOf(record(zone).rect);
    if (rect) values[`zone:${id}`] = formatRect(rect);
  }
  return values;
}

/**
 * A draft's text read once per change: its plain value and flat map, or `null` when it does not
 * parse as a mapping (the editor then changes nothing and offers Source).
 */
export function documentTextFacts(text) {
  if (typeof text !== "string") return null;
  let doc;
  try {
    doc = parseDocument(text);
  } catch {
    return null;
  }
  if (doc.errors.length > 0 || !isMap(doc.contents)) return null;
  let plain;
  try {
    plain = doc.toJS({ maxAliasCount: 10000 });
  } catch {
    return null;
  }
  if (!isPlainObject(plain)) return null;
  return { plain, values: documentValuesOf(plain) };
}

/**
 * The narrowest a placed piece is drawn: the paged view widens anything narrower to 5% of the page
 * (`clampSize` in src/managed/document-export/designs/zones.ts), so the editor keeps it there too.
 */
export const ZONE_MIN_WIDTH = 0.05;
/** The lowest height the editor keeps: keeps h above 0; h only places the centre. */
export const ZONE_MIN_HEIGHT = 0.02;

/** Whether one axis of a rect is one the server accepts (`rectAccepted`'s test, per side). */
function sideAccepted(start, size) {
  const centre = start + size / 2;
  return (
    start >= ZONE_OFFSET_MIN &&
    start <= 1 + CENTRE_OUTSIDE &&
    centre >= -CENTRE_OUTSIDE &&
    centre <= 1 + CENTRE_OUTSIDE
  );
}

/**
 * Keeps a rect inside what the server and the paged view accept: `w` from `minW` and `h` from
 * `minH` to 1, the centre from -0.5 to 1.5 of the page (so `x`, `y` never below -1). The values
 * come back already at the 4 decimals `formatRect` writes, rounded toward the inside where plain
 * rounding would put a centre past a bound, so what the editor writes is what `rectAccepted` takes.
 */
export function clampZoneRect(
  rect,
  minW = ZONE_MIN_WIDTH,
  minH = ZONE_MIN_HEIGHT,
) {
  const w = round4(Math.min(1, Math.max(minW, rect.w)));
  const h = round4(Math.min(1, Math.max(minH, rect.h)));
  const side = (start, size) => {
    const low = Math.max(ZONE_OFFSET_MIN, -CENTRE_OUTSIDE - size / 2);
    const high = 1 + CENTRE_OUTSIDE - size / 2;
    let value = round4(Math.min(high, Math.max(low, start)));
    // Rounding can step a hair past a bound; step back inside by one ten-thousandth at a time.
    const inward = value > (low + high) / 2 ? -0.0001 : 0.0001;
    for (let step = 0; step < 4 && !sideAccepted(value, size); step += 1)
      value = round4(value + inward);
    return value;
  };
  return { x: side(rect.x, w), y: side(rect.y, h), w, h };
}

/** Whether a rect is one the server accepts (server/managed/document-design.mjs `zoneProblems`). */
export function rectAccepted(rect) {
  if (!rect || !RECT_KEYS.every((key) => finite(rect[key]))) return false;
  if (rect.w < 0 || rect.h < 0 || rect.w > 1 || rect.h > 1) return false;
  return sideAccepted(rect.x, rect.w) && sideAccepted(rect.y, rect.h);
}

const fail = (reason, detail) => ({ ok: false, reason, detail });

/** The changed range of `after` against `before`: their common start and end set apart. */
function spanOf(before, after) {
  let from = 0;
  const shorter = Math.min(before.length, after.length);
  while (from < shorter && before[from] === after[from]) from += 1;
  let tail = 0;
  while (
    tail < shorter - from &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail += 1;
  return { from, to: after.length - tail };
}

/** Deep equality of parsed values; key order does not count. */
function same(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => same(item, b[index]))
    );
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
  );
}

const findPair = (map, key) =>
  isMap(map)
    ? map.items.find(
        (pair) => isScalar(pair.key) && String(pair.key.value) === key,
      )
    : undefined;

/**
 * Adds `rect: { x: …, y: …, w: …, h: … }` to a zone that has none: one line after the zone's
 * last entry (a block mapping), or one entry before the closing brace (a one-line flow mapping).
 */
function insertRect(text, id, rect, plain) {
  const doc = parseDocument(text);
  if (doc.contents?.anchor) return fail("source-only", "an anchor on the way");
  const zonesPair = findPair(doc.contents, "zones");
  const zones = zonesPair?.value;
  if (isAlias(zones) || zones?.anchor)
    return fail("source-only", "an alias on the way");
  const pair = findPair(zones, id);
  const zone = pair?.value;
  if (!pair || !zone) return fail("invalid", `no zone ${id}`);
  if (isAlias(zone) || zone.anchor)
    return fail("source-only", "an alias on the way");
  if (!isMap(zone) || zone.items.length === 0)
    return fail("source-only", "a zone the Form cannot add a line to");
  const body = `rect: { ${RECT_KEYS.map((key) => `${key}: ${round4(rect[key])}`).join(", ")} }`;
  let out;
  if (zone.flow) {
    const [start, end] = zone.range;
    const close = text.lastIndexOf("}", end);
    if (close < start || text.slice(start, close).includes("\n"))
      return fail("source-only", "a flow mapping over several lines");
    out = `${text.slice(0, close).replace(/\s*$/, "")}, ${body} ${text.slice(close)}`;
  } else {
    const first = zone.items[0].key?.range?.[0];
    if (first === undefined) return fail("source-only", "an unusual zone");
    const lineStart = text.lastIndexOf("\n", first - 1) + 1;
    const indent = text.slice(lineStart, first);
    if (!/^ *$/.test(indent))
      return fail("source-only", "a zone whose keys do not start their lines");
    const last = zone.items.at(-1);
    const end = last.value?.range?.[1] ?? last.key?.range?.[1] ?? first;
    let at = text[end - 1] === "\n" ? end : text.indexOf("\n", end);
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    if (at === -1) out = `${text}${eol}${indent}${body}`;
    else {
      if (text[end - 1] !== "\n") at += 1;
      out = `${text.slice(0, at)}${indent}${body}${eol}${text.slice(at)}`;
    }
  }
  let after;
  try {
    after = parseDocument(out);
  } catch {
    return fail("source-only", "the splice would not parse");
  }
  if (after.errors.length)
    return fail("source-only", "the splice would not parse");
  const expected = structuredClone(plain);
  expected.zones[id].rect = Object.fromEntries(
    RECT_KEYS.map((key) => [key, round4(rect[key])]),
  );
  if (!same(after.toJS({ maxAliasCount: 10000 }), expected))
    return fail("source-only", "the splice would change more than its target");
  return { ok: true, text: out, span: spanOf(text, out) };
}

/** Writes a zone's rect: only the numbers that changed, or the rect added or removed. */
function writeRect(text, plain, id, next) {
  const zone = record(record(plain.zones)[id]);
  if (!isPlainObject(record(plain.zones)[id]))
    return fail("invalid", `no zone ${id}`);
  const path = ["zones", id, "rect"];
  if (next === null) {
    if (zone.rect === undefined)
      return { ok: true, text, span: { from: 0, to: 0 } };
    if (typeof zone.anchor !== "string")
      return fail("invalid", "a zone needs a rect or an anchor");
    return removeEntry(text, { path, read: zone.rect });
  }
  const rect = parseRect(next);
  if (!rect || !rectAccepted(rect)) return fail("invalid", "bad rectangle");
  if (zone.rect === undefined) return insertRect(text, id, rect, plain);
  if (!isPlainObject(zone.rect))
    return fail("source-only", "the zone's rect is not a mapping");
  let out = text;
  for (const key of RECT_KEYS) {
    const now = zone.rect[key];
    const value = round4(rect[key]);
    if (finite(now) && round4(now) === value) continue;
    const result = setScalar(out, { path: [...path, key], value, read: now });
    if (!result.ok) return result;
    out = result.text;
  }
  return { ok: true, text: out, span: spanOf(text, out) };
}

function validValue(key, value) {
  if (key === "family") return DOCUMENT_FAMILY_IDS.includes(value);
  if (key.startsWith("colour:")) return COLOUR.test(value);
  if (key.startsWith("font:")) return FONT.test(value) && value.length <= 80;
  if (key === "logo:primary") return NAME.test(value) && value.length <= 64;
  return true;
}

/**
 * Writes one setting of the flat map into the text (`value` `null`: the setting is removed, so
 * the theme decides again). `read` is the flat value the editor drew (`undefined`: absent).
 */
export function writeSetting(text, op) {
  if (!op || typeof op !== "object" || !("read" in op))
    return fail("invalid", "no read snapshot");
  const { key, value, read } = op;
  const path = settingPath(key);
  if (!path) return fail("invalid", "no such setting");
  if (value !== null && (typeof value !== "string" || !validValue(key, value)))
    return fail("invalid", "bad value");
  const facts = documentTextFacts(text);
  if (!facts) return fail("invalid", "the text does not parse");
  const { plain, values } = facts;
  if ((values[key] ?? null) !== (read ?? null)) return fail("changed");
  if ((values[key] ?? null) === value)
    return { ok: true, text, span: { from: 0, to: 0 } };
  if (key.startsWith("zone:"))
    return writeRect(text, plain, key.slice(5), value);
  if (key === "family" && value === null)
    return fail("invalid", "a document design needs a family");
  let current = plain;
  for (const segment of path) current = record(current)[segment];
  if (value === null) return removeEntry(text, { path, read: current });
  if (current !== undefined && typeof current !== "string")
    return fail("source-only", "a light and dark pair");
  return setScalar(text, { path, value, read: current });
}
