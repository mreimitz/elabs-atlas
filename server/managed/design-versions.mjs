/**
 * DG-321 (RS-27 concept §3.5): the version rules of the three design kinds, on effective
 * manifests (src/spec/theme-resolution.mjs `effectiveManifest`): a story design
 * (`story-template`), a theme (`theme`) and a document design (`document-design`). Pure like
 * story-template.mjs, whose `requiredBump` and `checkPublicationStep` it reuses unchanged: no I/O,
 * no Node APIs, and it never throws on valid manifests.
 *
 * Comparing effective manifests (what the theme supplies already filled in) means a change that
 * moves values without changing them is a patch: moving the corporate tokens out of a story
 * design into its theme changes no effective value. The rules over the effective theme:
 * - a removed base token or extension role (a base release that drops it) is major;
 * - an added one is minor;
 * - a value that changes is patch, or minor when the layer that wrote it no longer does (a
 *   removed override that changes a value);
 * - a removed artwork slug is minor, an added one minor, a changed piece patch;
 * - fonts, logos, the label and the description changing are patch.
 * Renaming any design kind is major, as `requiredBump` already makes a renamed story template:
 * a theme (`/theme`), a document design (`/design`), a story design (`/template`). A design
 * switching to another theme is not a rename: its theme link is a patch, with the values' own
 * reasons (the effective theme's name is not compared).
 * Only a major constrains the step, as for story templates: `bump` is `major` or `patch`,
 * `suggested` the highest level any reason names.
 *
 * A story design is compared as before (`requiredBump` on the manifest, without `effective`,
 * `theme` and `theme-version`), plus its theme link and its effective theme. A document design
 * compares its family (major), its zones (removed major, added minor, changed patch), its
 * contents page (minor), its label, description and theme link (patch), plus its effective theme.
 *
 * Exports
 * - `DESIGN_KINDS` the kinds these rules cover.
 * - `requiredThemeBump(previous, next, { at })` the reasons of two effective themes.
 * - `requiredDesignBump(kind, previous, next)` `{ bump, suggested, reasons }`.
 * - `checkDesignPublication(kind, previous, next)` the result shape of `checkPublication`.
 */
import { pointer, same, describeValue, isObject } from "./schema-check.mjs";
import { checkPublicationStep, requiredBump } from "./story-template.mjs";

export const DESIGN_KINDS = Object.freeze([
  "story-template",
  "theme",
  "document-design",
]);
const RANK = { patch: 1, minor: 2, major: 3 };
const SCHEMES = ["light", "dark"];
const keysOf = (value) => (isObject(value) ? Object.keys(value) : []);

const summary = (reasons) => {
  const suggested = reasons.reduce(
    (top, reason) => (RANK[reason.bump] > RANK[top] ? reason.bump : top),
    "patch",
  );
  return {
    bump: suggested === "major" ? "major" : "patch",
    suggested,
    reasons,
  };
};

/**
 * The reasons two effective themes differ (`[{ bump, path, message }]`, paths under `at`,
 * default `/effective`). Either side null gives no reasons.
 */
export function requiredThemeBump(previous, next, { at = "/effective" } = {}) {
  const reasons = [];
  if (!isObject(previous) || !isObject(next)) return reasons;
  const need = (bump, path, message) => reasons.push({ bump, path, message });
  /** One keyed map: removed major, added minor, changed patch (minor when an override went). */
  const values = (a, b, originA, originB, path, label) => {
    for (const key of keysOf(a)) {
      const where = pointer(path, key);
      if (!Object.hasOwn(b ?? {}, key)) {
        need("major", where, `${label} ${key} was removed.`);
        continue;
      }
      if (same(a[key], b[key])) continue;
      const dropped =
        Object.hasOwn(originA ?? {}, key) &&
        originA[key] !== (originB ?? {})[key] &&
        !Object.hasOwn(originB ?? {}, key);
      need(
        dropped ? "minor" : "patch",
        where,
        dropped
          ? `${label} ${key} is no longer overridden: it changed from ${describeValue(a[key])} to ${describeValue(b[key])}.`
          : `${label} ${key} changed from ${describeValue(a[key])} to ${describeValue(b[key])}.`,
      );
    }
    for (const key of keysOf(b))
      if (!Object.hasOwn(a ?? {}, key))
        need("minor", pointer(path, key), `${label} ${key} was added.`);
  };
  for (const scheme of SCHEMES) {
    const [a, b] = [previous[scheme] ?? {}, next[scheme] ?? {}];
    const [oa, ob] = [previous.origin?.[scheme], next.origin?.[scheme]];
    values(
      a.tokens,
      b.tokens,
      oa,
      ob,
      `${at}/${scheme}/tokens`,
      `The ${scheme} base token`,
    );
    values(
      a.roles,
      b.roles,
      oa,
      ob,
      `${at}/${scheme}/roles`,
      `The ${scheme} role`,
    );
  }
  values(
    previous.fonts,
    next.fonts,
    previous.origin?.fonts,
    next.origin?.fonts,
    `${at}/fonts`,
    "Font",
  );
  values(
    previous.logos,
    next.logos,
    previous.origin?.logos,
    next.origin?.logos,
    `${at}/logos`,
    "Logo",
  );
  for (const slug of keysOf(previous.artwork))
    if (!Object.hasOwn(next.artwork ?? {}, slug))
      need(
        "minor",
        pointer(`${at}/artwork`, slug),
        `Artwork ${slug} was removed.`,
      );
    else if (!same(previous.artwork[slug], next.artwork[slug]))
      need("patch", pointer(`${at}/artwork`, slug), `Artwork ${slug} changed.`);
  for (const slug of keysOf(next.artwork))
    if (!Object.hasOwn(previous.artwork ?? {}, slug))
      need(
        "minor",
        pointer(`${at}/artwork`, slug),
        `Artwork ${slug} was added.`,
      );
  return reasons;
}

const changed = (reasons, a, b, path, message, bump = "patch") => {
  if (!same(a, b)) reasons.push({ bump, path, message });
};

/** The theme link of a design: its name and pin, patch when either changes. */
function themeLink(reasons, previous, next) {
  changed(
    reasons,
    previous.theme ?? null,
    next.theme ?? null,
    "/theme",
    `The theme changed from ${previous.theme ?? "none"} to ${next.theme ?? "none"}.`,
  );
  changed(
    reasons,
    previous["theme-version"] ?? null,
    next["theme-version"] ?? null,
    "/theme-version",
    `The theme version pin changed from ${previous["theme-version"] ?? "none"} to ${next["theme-version"] ?? "none"}.`,
  );
}

const withoutLinks = (manifest) => {
  const {
    effective: _effective,
    theme: _theme,
    "theme-version": _pin,
    ...rest
  } = manifest;
  return rest;
};

/**
 * The minimum release level `next` needs after `previous`, both effective manifests of `kind`:
 * `{ bump, suggested, reasons }` as `requiredBump` gives it.
 */
export function requiredDesignBump(kind, previous, next) {
  if (kind === "story-template") {
    const base = requiredBump(withoutLinks(previous), withoutLinks(next));
    const reasons = [...base.reasons];
    themeLink(reasons, previous, next);
    reasons.push(...requiredThemeBump(previous.effective, next.effective));
    return summary(reasons);
  }
  if (kind === "theme") {
    const reasons = [];
    if (previous.theme !== next.theme)
      reasons.push({
        bump: "major",
        path: "/theme",
        message: `The theme was renamed from ${previous.theme} to ${next.theme}.`,
      });
    changed(
      reasons,
      previous.label,
      next.label,
      "/label",
      "The label changed.",
    );
    changed(
      reasons,
      previous.description,
      next.description,
      "/description",
      "The description changed.",
    );
    reasons.push(...requiredThemeBump(previous.effective, next.effective));
    if (!reasons.length && !same(previous, next))
      reasons.push({ bump: "patch", path: "", message: "The theme changed." });
    return summary(reasons);
  }
  if (kind === "document-design") {
    const reasons = [];
    if (previous.design !== next.design)
      reasons.push({
        bump: "major",
        path: "/design",
        message: `The document design was renamed from ${previous.design} to ${next.design}.`,
      });
    if (previous.family !== next.family)
      reasons.push({
        bump: "major",
        path: "/family",
        message: `The layout family changed from ${previous.family} to ${next.family}.`,
      });
    changed(
      reasons,
      Boolean(previous.contents),
      Boolean(next.contents),
      "/contents",
      `The contents page changed from ${Boolean(previous.contents)} to ${Boolean(next.contents)}.`,
      "minor",
    );
    changed(
      reasons,
      previous.label,
      next.label,
      "/label",
      "The label changed.",
    );
    changed(
      reasons,
      previous.description,
      next.description,
      "/description",
      "The description changed.",
    );
    themeLink(reasons, previous, next);
    for (const zone of keysOf(previous.zones))
      if (!Object.hasOwn(next.zones ?? {}, zone))
        reasons.push({
          bump: "major",
          path: pointer("/zones", zone),
          message: `Zone ${zone} was removed.`,
        });
      else
        changed(
          reasons,
          previous.zones[zone],
          next.zones[zone],
          pointer("/zones", zone),
          `Zone ${zone} changed.`,
        );
    for (const zone of keysOf(next.zones))
      if (!Object.hasOwn(previous.zones ?? {}, zone))
        reasons.push({
          bump: "minor",
          path: pointer("/zones", zone),
          message: `Zone ${zone} was added.`,
        });
    reasons.push(...requiredThemeBump(previous.effective, next.effective));
    if (!reasons.length && !same(previous, next))
      reasons.push({
        bump: "patch",
        path: "",
        message: "The document design changed.",
      });
    return summary(reasons);
  }
  throw new TypeError(`Unknown design kind ${kind}.`);
}

/**
 * Whether `next` may be published after `previous` (null for a first publication), both
 * effective manifests of `kind`: `checkPublication`'s result and problem codes.
 */
export function checkDesignPublication(kind, previous, next) {
  if (!previous)
    return {
      ok: true,
      declared: null,
      required: null,
      reasons: [],
      problems: [],
    };
  return checkPublicationStep(
    previous.version,
    next.version,
    requiredDesignBump(kind, previous, next),
  );
}
