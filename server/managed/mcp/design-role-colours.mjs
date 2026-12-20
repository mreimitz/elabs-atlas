/**
 * DG-608 C8: the colours an MCP client sets on a theme draft by role, the same change the theme
 * editor's colour field makes (src/design/theme-edit.mjs editThemeRole: one guarded span splice
 * per role and scheme, so comments and the rest of the text stay as written).
 *
 * Pure: no store, no actor. design-area-tools.mjs checks the request with `colourEdits` before
 * anything is written and applies the checked edits with `applyColours` to the draft's text.
 *
 * A role is named as the editor names it: `group.key` for every colour role a theme stores
 * (src/themes/extension-defaults.mjs, the colour groups), or one of the editor's own names
 * (`slide.background`, which a theme stores as `slide.surface`; theme-edit.mjs ROLE_STORAGE).
 * The three document roles with no stored key (`document.page`, `document.heading-1`,
 * `document.body`) are refused: they are drawn in the brand roles they follow.
 */
import {
  isColour,
  normalizeColour,
} from "../../../src/design/theme-colour.mjs";
import {
  editThemeRole,
  ROLE_STORAGE,
  roleStorage,
  storedScheme,
  sameColour,
} from "../../../src/design/theme-edit.mjs";
import { readAt } from "../../../src/spec/design-splice.mjs";
import {
  COLOUR_GROUPS,
  extensionRoles,
} from "../../../src/themes/extension-defaults.mjs";

/** At most this many role changes in one call. */
export const MAX_COLOUR_EDITS = 64;

/** The schemes a role's colour is given for; the same colour for both is one value for both. */
export const COLOUR_SCHEMES = Object.freeze(["light", "dark"]);

/** Every role name a colour change may name, stored keys first, then the editor's own names. */
export const THEME_COLOUR_ROLES = Object.freeze([
  ...COLOUR_GROUPS.flatMap((group) =>
    extensionRoles(group).map((key) => `${group}.${key}`),
  ),
  ...Object.keys(ROLE_STORAGE),
]);

const KNOWN = new Set(THEME_COLOUR_ROLES);

/** Edit distance of two short role names (Levenshtein), for the nearest-roles hint. */
function distance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1)
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    previous = current;
  }
  return previous[b.length];
}

/** Up to `count` known roles nearest to `role`, nearest first (ties in the known order). */
export function nearestRoles(role, count = 3) {
  return THEME_COLOUR_ROLES.filter((known) => ROLE_STORAGE[known] !== null)
    .map((known, index) => ({ known, index, d: distance(role, known) }))
    .sort((x, y) => x.d - y.d || x.index - y.index)
    .slice(0, count)
    .map(({ known }) => known);
}

const quoted = (value) => JSON.stringify(String(value).slice(0, 80));

/**
 * The checked edits of `colours`, a map of role to `{light?, dark?}` (at least one; the same
 * colour for both is one edit for both schemes), or the issues that refuse the whole call:
 * `{ok: true, edits: [{role, scheme, value}]}` (value canonical) or `{ok: false, issues}`. Two
 * names of one stored role (`slide.background` and `slide.surface`) are refused.
 */
export function colourEdits(colours) {
  if (!colours || typeof colours !== "object" || Array.isArray(colours))
    return {
      ok: false,
      issues: [
        'colours: a map of role to {light?, dark?}, e.g. {"brand.accent": {"light": "#0F62FE"}}.',
      ],
    };
  const entries = Object.entries(colours);
  if (entries.length === 0)
    return { ok: false, issues: ["colours: name at least one role."] };
  if (entries.length > MAX_COLOUR_EDITS)
    return {
      ok: false,
      issues: [`colours: at most ${MAX_COLOUR_EDITS} roles in one call.`],
    };
  const issues = [];
  const edits = [];
  const stores = new Map();
  for (const [role, entry] of entries) {
    const at = `colours.${role}`;
    if (!KNOWN.has(role)) {
      issues.push(
        `colours: ${quoted(role)} is no colour role of a theme; nearest: ${nearestRoles(role).join(", ")}.`,
      );
      continue;
    }
    const stored = roleStorage(role);
    if (stored === null) {
      issues.push(
        `${at}: ${role} has no colour of its own in a theme; it is drawn in the brand role it follows, so change that role instead.`,
      );
      continue;
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      issues.push(`${at}: an object {light?, dark?}.`);
      continue;
    }
    const extra = Object.keys(entry).filter(
      (key) => !COLOUR_SCHEMES.includes(key),
    );
    const given = COLOUR_SCHEMES.filter(
      (scheme) => entry[scheme] !== undefined,
    );
    if (extra.length > 0 || given.length === 0) {
      issues.push(`${at}: light, dark or the two of them, nothing else.`);
      continue;
    }
    const bad = given.filter(
      (scheme) => typeof entry[scheme] !== "string" || !isColour(entry[scheme]),
    );
    if (bad.length > 0) {
      for (const scheme of bad)
        issues.push(
          `${at}.${scheme}: ${quoted(entry[scheme])} is no colour a theme stores (hex, oklch(), oklab(), rgb(), hsl() or var(--name)).`,
        );
      continue;
    }
    const key = `${stored.group}.${stored.key}`;
    if (stores.has(key)) {
      issues.push(
        `${at}: ${role} is the role ${stores.get(key)} already names; name it once.`,
      );
      continue;
    }
    stores.set(key, role);
    const values = Object.fromEntries(
      given.map((scheme) => [scheme, normalizeColour(entry[scheme])]),
    );
    if (given.length === 2 && values.light === values.dark)
      edits.push({ role, scheme: "both", value: values.light });
    else
      for (const scheme of given)
        edits.push({ role, scheme, value: values[scheme] });
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, edits };
}

/** A stored role value's colour for `scheme`; `both` reads light (a bare value is both). */
function wasOf(text, stored, scheme) {
  const read = readAt(text, [stored.group, stored.key]);
  if (!read.ok) return null;
  const value = storedScheme(read.value, scheme === "both" ? "light" : scheme);
  if (scheme === "both" && read.value && typeof read.value === "object") {
    const dark = storedScheme(read.value, "dark");
    if (!sameColour(value, dark)) return null;
  }
  return value ?? null;
}

/**
 * Applies checked `edits` to `text` one after another, each a guarded splice on the text as the
 * edits before it left it. Returns `{ok: true, text, changed: [{role, scheme, was, now}]}` (an
 * edit to the value the role already holds is left out of `changed` and writes nothing), or the
 * first refusal `{ok: false, reason, detail, role}` (theme-edit.mjs reasons), nothing applied.
 */
export function applyColours(text, edits) {
  let current = text;
  const changed = [];
  for (const { role, scheme, value } of edits) {
    const stored = roleStorage(role);
    const was = wasOf(current, stored, scheme);
    if (was !== null && sameColour(was, value)) continue;
    const result = editThemeRole(current, current, role, scheme, value);
    if (!result.ok) return { ...result, role };
    current = result.text;
    changed.push({ role, scheme, was, now: value });
  }
  return { ok: true, text: current, changed };
}
