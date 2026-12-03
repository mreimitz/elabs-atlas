/**
 * DG-327 step 2: how the theme editor turns one action into one change of the draft's text.
 * Plain JavaScript (types in theme-edit.d.mts) so Node's test runner loads it directly.
 *
 * Every edit is one span splice (src/spec/design-splice.mjs) on the draft's current text, guarded
 * by a snapshot of what the editor drew: the value at the target in the text the editor last drew
 * from. A target that holds something else by now is refused (`"changed"`), so a change made in
 * Source, or by a later revision, is never overwritten.
 *
 * Where a role is stored. The editor's roles keep the prototype's vocabulary (concept §3.3); a
 * stored theme (schema/theme.v1.json) names some of them differently, so `ROLE_STORAGE` maps a
 * role to its stored key. Three document roles have no stored key of their own: the page, the
 * first heading and the running text are drawn in the brand roles they follow, so the editor
 * offers no field for them and says which role to change instead.
 */
import {
  readAt,
  resetThemeFont,
  resetThemeLogo,
  resetThemeRole,
  setThemeFont,
  setThemeLogo,
  setThemeRole,
} from "../spec/design-splice.mjs";

/** A role whose stored key differs from its own, or `null` when a theme stores no value for it. */
export const ROLE_STORAGE = Object.freeze({
  "slide.background": Object.freeze({ group: "slide", key: "surface" }),
  "slide.title": Object.freeze({ group: "slide", key: "ink-strong" }),
  "slide.body": Object.freeze({ group: "slide", key: "ink" }),
  "slide.rule": Object.freeze({ group: "slide", key: "accent" }),
  "slide.dark-background": Object.freeze({
    group: "slide",
    key: "surface-dark",
  }),
  "slide.dark-title": Object.freeze({ group: "slide", key: "ink-inverse" }),
  "slide.footer": Object.freeze({ group: "slide", key: "muted" }),
  "document.page": null,
  "document.heading-1": null,
  "document.body": null,
});

const STORED_ROLE = new Map(
  Object.entries(ROLE_STORAGE)
    .filter(([, stored]) => stored !== null)
    .map(([role, stored]) => [`${stored.group}.${stored.key}`, role]),
);

/** Where a role is stored: its group and key, or `null` when a theme stores no value for it. */
export function roleStorage(roleId) {
  if (Object.hasOwn(ROLE_STORAGE, roleId)) return ROLE_STORAGE[roleId];
  const dot = roleId.indexOf(".");
  return dot > 0
    ? { group: roleId.slice(0, dot), key: roleId.slice(dot + 1) }
    : null;
}

/**
 * DG-327 (critic round 3): the path in a theme's text a role or a font or logo slot is written
 * at, for "Open in Source" on a refusal (`sourcePlace` turns it into a line). `null`: a role a
 * theme stores no value for.
 */
export function themeSourcePath(target) {
  if (target === "display" || target === "body") return ["fonts", target];
  if (target === "primary" || target === "inverse") return ["logos", target];
  const stored = roleStorage(target);
  return stored ? [stored.group, stored.key] : null;
}

/** The role a stored key draws: `slide.surface` is the slide background; most keep their id. */
export function storedRole(group, key) {
  const id = `${group}.${key}`;
  return STORED_ROLE.get(id) ?? id;
}

/** A stored role value's colour for one scheme: a bare value is both schemes. */
export function storedScheme(value, scheme) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const one = value[scheme];
    return typeof one === "string" ? one : undefined;
  }
  return undefined;
}

/** Two colours as one: hex compares without case, anything else as written. */
export function sameColour(a, b) {
  if (a === undefined || b === undefined) return a === b;
  const fold = (value) =>
    value.trim().startsWith("#") ? value.trim().toUpperCase() : value.trim();
  return fold(a) === fold(b);
}

/**
 * The font families a theme may name here: the families Atlas serves itself, under the SIL Open
 * Font License (the pack's font stylesheet self-hosts Source Sans 3, the story renderer
 * Inter and the opt-in source-compatible Inter v3). The first is the shipped default.
 */
export const SHIPPED_FONTS = Object.freeze([
  "Source Sans 3",
  "Inter",
  "Inter v3",
]);

const refusedRead = (read) => ({
  ok: false,
  reason: "invalid",
  detail: read.detail ?? "the drawn text does not parse",
});

/**
 * Sets (`value` a colour) or resets (`value` `null`) one role for one scheme or both, on `text`,
 * with the snapshot read from `drawn`, the text the editor drew. A role with no stored key is
 * `"source-only"`: the editor names the role that draws it instead.
 */
export function editThemeRole(text, drawn, roleId, scheme, value) {
  const stored = roleStorage(roleId);
  if (!stored)
    return {
      ok: false,
      reason: "source-only",
      detail: `${roleId} has no stored key`,
    };
  const read = readAt(drawn, [stored.group, stored.key]);
  if (!read.ok) return refusedRead(read);
  const op = {
    group: stored.group,
    role: stored.key,
    scheme,
    read: read.value,
  };
  return value === null
    ? resetThemeRole(text, op)
    : setThemeRole(text, { ...op, value });
}

/** Sets or resets (`null`) the display or body family. */
export function editThemeFont(text, drawn, slot, value) {
  const read = readAt(drawn, ["fonts", slot]);
  if (!read.ok) return refusedRead(read);
  return value === null
    ? resetThemeFont(text, { slot, read: read.value })
    : setThemeFont(text, { slot, value, read: read.value });
}

/** Sets or resets (`null`) the primary or inverse logo, an artwork name. */
export function editThemeLogo(text, drawn, slot, value) {
  const read = readAt(drawn, ["logos", slot]);
  if (!read.ok) return refusedRead(read);
  return value === null
    ? resetThemeLogo(text, { slot, read: read.value })
    : setThemeLogo(text, { slot, value, read: read.value });
}
