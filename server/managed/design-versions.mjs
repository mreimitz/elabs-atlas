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
 * - `requiredPackageBump(previous, next, { manifest })` (DG-547) the rules of a theme package.
 * - `checkPackagePublication(previous, next, options)` (DG-547) whether a package version may
 *   be published after another.
 *
 * DG-547 (RS-41 build plan 2026-12-06 §3): a theme package (design-packages.mjs) is versioned
 * as one. Its required step is the largest of: each changed member's own rules
 * (`requiredDesignBump` on the effective manifests `manifest` looks up, its reasons prefixed by
 * the member; a member whose manifests are not given steps by its own version numbers, an
 * older member version being major), a removed member (major, so removing a layout from one
 * story design or a whole story design is a major package release, P3), a renamed package
 * (major), an added member (minor), and the label or description (patch). A package that
 * changes nothing is refused (`package-unchanged`). A new version is never a pre-release,
 * except the historic `1.0.0-pinned.N` versions the backfill writes (`historic: true`): those
 * only need to be greater, as does the first release after them.
 */
import { pointer, same, describeValue, isObject } from "./schema-check.mjs";
import { checkPublicationStep, requiredBump } from "./story-template.mjs";
import { parseVersion } from "../../src/spec/semver.mjs";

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

// ---------------------------------------------------------------------------------------------
// DG-547: theme packages.

/** The package member kinds and the package keys that list them. */
const MEMBER_KEYS = Object.freeze({
  "story-template": "story-designs",
  "document-design": "document-designs",
});
const MEMBER_WORDS = Object.freeze({
  theme: "theme",
  "story-template": "story design",
  "document-design": "document design",
});

/** `[{ kind, name, version }]` of a package (theme first, then story and document designs). */
export function packageMemberList(pkg) {
  const out = [];
  if (!isObject(pkg)) return out;
  if (typeof pkg.theme === "string" && typeof pkg["theme-version"] === "string")
    out.push({ kind: "theme", name: pkg.theme, version: pkg["theme-version"] });
  for (const [kind, key] of Object.entries(MEMBER_KEYS))
    for (const [name, version] of Object.entries(
      isObject(pkg[key]) ? pkg[key] : {},
    ))
      out.push({ kind, name, version: String(version) });
  return out;
}

/** The release level the step from version `a` to `b` is, `major` when `b` is not greater. */
export function versionStep(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return "major";
  for (let i = 0; i < 3; i++) {
    if (y.numbers[i] > x.numbers[i]) return ["major", "minor", "patch"][i];
    if (y.numbers[i] < x.numbers[i]) return "major";
  }
  return "patch";
}

/**
 * DG-547: the minimum release level package `next` needs after package `previous` (both parsed
 * packages, design-packages.mjs `parsePackage`), `{ bump, suggested, reasons }` as
 * `requiredDesignBump` gives it. `manifest(kind, name, version)` returns a member version's
 * effective manifest (design-resolution.mjs `effectiveManifest` of its publication) or null;
 * a changed member then needs what its manifests need and at least the step of its own version
 * numbers; without the manifests, the step of its numbers alone. `inherited` are reasons the two
 * manifests do not show: a design the package moves to another major of its theme.
 */
export function requiredPackageBump(
  previous,
  next,
  { manifest, inherited = [] } = {},
) {
  const reasons = [...inherited];
  const need = (bump, path, message) => reasons.push({ bump, path, message });
  if (previous.package !== next.package)
    need(
      "major",
      "/package",
      `The package was renamed from ${previous.package} to ${next.package}.`,
    );
  changed(reasons, previous.label, next.label, "/label", "The label changed.");
  changed(
    reasons,
    previous.description,
    next.description,
    "/description",
    "The description changed.",
  );
  const key = (m) => `${m.kind}\u0000${m.name}`;
  const before = new Map(packageMemberList(previous).map((m) => [key(m), m]));
  const after = new Map(packageMemberList(next).map((m) => [key(m), m]));
  const pathOf = (m) =>
    m.kind === "theme" ? "/theme" : pointer(`/${MEMBER_KEYS[m.kind]}`, m.name);
  for (const [k, old] of before) {
    const now = after.get(k);
    const word = `The ${MEMBER_WORDS[old.kind]} ${old.name}`;
    if (!now) {
      need("major", pathOf(old), `${word} was removed from the package.`);
      continue;
    }
    if (old.version === now.version) continue;
    const a = manifest?.(old.kind, old.name, old.version) ?? null;
    const b = manifest?.(now.kind, now.name, now.version) ?? null;
    if (a && b) {
      const member = requiredDesignBump(old.kind, a, b);
      for (const reason of member.reasons)
        need(
          reason.bump,
          `${pathOf(old)}${reason.path}`,
          `${word} ${old.version} to ${now.version}: ${reason.message}`,
        );
      // The member's own number counts too: an author may keep a larger step than needed.
      const step = versionStep(old.version, now.version);
      if (!member.reasons.some((r) => RANK[r.bump] >= RANK[step]))
        need(
          step,
          pathOf(old),
          `${word} moved from ${old.version} to ${now.version}.`,
        );
    } else
      need(
        versionStep(old.version, now.version),
        pathOf(old),
        `${word} moved from ${old.version} to ${now.version}.`,
      );
  }
  for (const [k, now] of after)
    if (!before.has(k))
      need(
        "minor",
        pathOf(now),
        `The ${MEMBER_WORDS[now.kind]} ${now.name} was added to the package.`,
      );
  return summary(reasons);
}

/**
 * DG-547: whether package `next` may be published after `previous` (null for a first
 * publication), both parsed packages: `checkDesignPublication`'s result shape. Problems:
 * `version-not-greater`, `version-bump-too-small` (as for designs), `package-unchanged` (no
 * member, name, label or description changed) and `version-pre-release` (a pre-release is
 * written only by the backfill, `historic: true`). The first release after a pre-release of
 * the same numbers (`1.0.0-pinned.3` then `1.0.0`) and a step between historic versions are
 * held to order only. `manifest` and `inherited` as `requiredPackageBump`.
 */
export function checkPackagePublication(
  previous,
  next,
  { manifest, inherited, historic = false } = {},
) {
  const pre = parseVersion(next.version)?.pre.length > 0;
  const problems = [];
  if (pre && !historic)
    problems.push({
      code: "version-pre-release",
      message: `Version ${next.version} is a pre-release; a package version is a release (major.minor.patch).`,
    });
  if (!previous)
    return {
      ok: problems.length === 0,
      declared: null,
      required: null,
      reasons: [],
      problems,
    };
  const required = requiredPackageBump(previous, next, {
    manifest,
    inherited,
  });
  const step = checkPublicationStep(previous.version, next.version, required);
  const fromPre = parseVersion(previous.version)?.pre.length > 0;
  const orderOnly =
    historic ||
    (fromPre &&
      same(
        parseVersion(previous.version)?.numbers,
        parseVersion(next.version)?.numbers,
      ));
  problems.push(
    ...step.problems.filter(
      (p) => !(orderOnly && p.code === "version-bump-too-small"),
    ),
  );
  if (!required.reasons.length)
    problems.push({
      code: "package-unchanged",
      message: `Version ${next.version} changes nothing in the package.`,
    });
  return { ...step, ok: problems.length === 0, problems };
}
