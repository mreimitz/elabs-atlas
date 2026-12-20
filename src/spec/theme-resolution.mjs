/**
 * DG-321 (RS-27 concept §3.1, §3.2 and §3.5; owner decisions H9 to H12): theme resolution. What a
 * story, document, diagram, illustration, story design, document design or theme looks like is
 * one effective theme, merged from a chain of layers, nearest first:
 *
 *   content → design → theme → parent theme → base
 *
 * Pure and React free: no I/O, no DOM, no lookups. The caller loads every publication the chain
 * may need first (the server in one batch, DG-321 D2; the browser from what it already holds) and
 * hands them in as a `createDesignIndex` index; resolving never reads anything else, so resolving
 * 500 stories over one index issues no query at all. It lives in src/spec/ because the server,
 * the PDF, the published viewer and the editor preview must agree on every value; the server's
 * loading adapter is server/managed/'s (D2), the CSS of a content root is theme-css.mjs.
 *
 * Links and the follow rule (concept §3.5)
 * - A story names its story design (`template:`, pinned by `template-version:`), a document its
 *   document design (`design:`, `design-version:`), a design its theme (`theme:`,
 *   `theme-version:`), a theme its parent (`extends:`, never pinned), and a diagram or an
 *   illustration may name a theme (`theme:`). `theme: base`, and each name the active pack's
 *   `dialect.aliases.themes` maps to `base`, are the shipped base.
 * - Each link resolves to the pinned version; else to the highest readable publication with the
 *   major the referrer recorded when it was approved (`approved`, the as-approved record);
 *   else, never approved, to the highest readable publication. So a minor or a patch reaches
 *   every follower at once, and a new major is held back (reported as `heldBack`) until the
 *   referrer approves a version that accepts it. The as-approved view (`view: "as-approved"`)
 *   resolves each link to exactly the approved version.
 * - An embedded diagram or illustration takes its host's effective theme (H12); a standalone one
 *   its own `theme:`, else the tenant default (`defaultTheme`), else base. A design without a
 *   theme takes the tenant default too.
 * - A theme that cannot be read falls back to its parent or to base, with a problem, so content
 *   still renders; a design that cannot be read contributes no layer.
 *
 * Merge (concept §3.1)
 * - Key by key, nearest layer wins. Base tokens are merged per scheme; an extension colour role
 *   written as a bare value sets both schemes, `{ light }` or `{ dark }` only that one, so an
 *   override in `dark` only leaves `light` inherited. Fonts and logos have no scheme. Artwork
 *   merges by slug: a nearer piece replaces the whole piece of that slug, other slugs are kept.
 * - A role nobody writes takes its default (src/themes/extension-defaults.mjs): a base token
 *   of the effective tokens of the same scheme, or another role, so a theme that writes nothing
 *   is the application theme (H9).
 * - A consumer role follows its source role (`ROLE_FOLLOWS`: the hero `brand.accent`, an
 *   illustration role its default source) when, in that scheme, a nearer layer wrote the source
 *   than wrote the consumer. Corporate writes both in one layer, so nothing moves; a theme
 *   extending it that writes only `brand.accent` takes the hero and the illustration's accent with
 *   it; a theme that writes both keeps both, even at corporate's colour. The follower's origin is
 *   the layer that wrote its source.
 * - A story design contributes its `tokens` as `slide` roles and its `fonts.family` as both
 *   fonts; a document design its `overrides` (theme shapes); content may pass theme-shaped
 *   `overrides` of its own.
 * - DG-600: a theme's own font files outrank a story design's family name. A font role the story
 *   design writes with a family that has no files (every starter names Inter) takes the nearest
 *   theme's family for that role when that family has files; a design naming a family that has
 *   files keeps it. A theme without typefaces resolves exactly as before.
 *
 * Deciding late (DG-547)
 * - A caller whose readability decisions are expensive (the server's `publication.read`) need not
 *   decide every version first. It passes every candidate and a Set `used`, which collects the
 *   publication ids that fixed the answer, in the order they matter; it decides those, adds an
 *   unreadable one to the index's `excluded` Set and resolves again. Once every used id is
 *   readable, the answer is exactly the one over the readable candidates alone: each step takes
 *   the first candidate of a fixed order that fits, so leaving out others cannot change it, and
 *   a step whose answer an unreadable candidate could change puts that candidate in `used`.
 *   server/managed/design-decisions.mjs is that loop.
 *
 * Exports
 * - `SCHEMES`, `BASE_THEME`, `BASE_ALIASES`, `SHIPPED_BASE`, `createBaseTheme(spec)`.
 * - `selectPublication(candidates, { pin, approved, view })` the follow rule for one link.
 * - `createDesignIndex({ themes, storyDesigns, documentDesigns, packages })` the loaded
 *   publications (DG-547: `packages`, theme package versions; none, and resolving is exactly
 *   as before packages).
 * - `contentLinks(kind, data)` the links a front matter or a manifest names (DG-611: `follow`
 *   names none).
 * - `FOLLOW`, `CHOICE_KEY`, `followsFolder(kind, data)`, `folderChoice(kind, system)` and
 *   `folderStep(kind, data, system)` (DG-611): the nearest folder's design system, the step
 *   between content's own choice and the workspace default.
 * - `resolveTheme(subject, index, options)` the chain, the effective theme and the problems.
 * - `mergeThemeLayers(layers, base)` the effective theme of explicit layers, nearest first.
 * - `designLayer(kind, manifest)` the theme-shaped layer a design contributes.
 * - `effectiveManifest(kind, manifest, effective)` the manifest that versions compare
 *   (server/managed/design-versions.mjs).
 */
import { mergeDiagramLooks } from "./theme-diagram-look.mjs";
import table, {
  baseSchemes,
  dialectAliases,
  dialectStyle,
} from "../themes/base-theme-data.mjs";
import {
  COLOUR_GROUPS,
  EXTENSION_DEFAULTS,
  ROLE_FOLLOWS,
} from "../themes/extension-defaults.mjs";
import { compareVersions, parseVersion, versionMajor } from "./semver.mjs";
import { typefaceName } from "./theme-typefaces.mjs";

export const SCHEMES = Object.freeze(["light", "dark"]);
/** The shipped base theme's name. */
export const BASE_THEME = "base";
/**
 * Theme names that mean the shipped base: `base` and (DG-354) each name the active pack's
 * `dialect.aliases.themes` maps to `base`, in the pack's order.
 */
export const BASE_ALIASES = Object.freeze([
  "base",
  ...Object.keys(dialectAliases.themes).filter(
    (name) => name !== "base" && dialectAliases.themes[name] === "base",
  ),
]);
/** A stored theme extends base or a theme that extends base (server/managed/theme.mjs). */
export const MAX_THEME_DEPTH = 2;
/** Bound of one role's chain of role defaults. */
const MAX_DEFAULT_DEPTH = 8;
const FONT_FAMILY = /^[A-Za-z0-9 -]+$/;
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const own = (value, key) => isObject(value) && Object.hasOwn(value, key);

const deepFreeze = (value) => {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
};

/**
 * A base theme: `{ name: "base", version, contract, tokens: { light, dark }, atlas: { light,
 * dark }, defaults }`. `tokens` are the brand-ui tokens by scheme, `atlas` Atlas's own custom
 * properties (the fonts), `defaults` the extension defaults. Tests pass another base to model a
 * base release; content always resolves against `SHIPPED_BASE`.
 */
export function createBaseTheme({
  version,
  contract = null,
  tokens,
  atlas = { light: {}, dark: {} },
  defaults = EXTENSION_DEFAULTS,
  diagramLook = null,
}) {
  return deepFreeze({
    name: BASE_THEME,
    version,
    contract,
    tokens: { light: { ...tokens.light }, dark: { ...tokens.dark } },
    atlas: { light: { ...atlas.light }, dark: { ...atlas.dark } },
    defaults: structuredClone(defaults),
    ...(diagramLook && { diagramLook: structuredClone(diagramLook) }),
  });
}

/**
 * The shipped base: src/themes/base-theme-data.mjs (the active pack's token table) plus the
 * extension defaults and (DG-550) the edition's diagram look, what its own style profiles draw.
 */
export const SHIPPED_BASE = createBaseTheme({
  diagramLook: dialectStyle.look ?? null,
  version: table.version,
  contract: table.contract,
  tokens: {
    light: table.schemes[baseSchemes.light].tokens,
    dark: table.schemes[baseSchemes.dark].tokens,
  },
  atlas: {
    light: table.schemes[baseSchemes.light].atlas,
    dark: table.schemes[baseSchemes.dark].atlas,
  },
});

// ---------------------------------------------------------------------------------------------
// The follow rule.

const byCreation = (a, b) =>
  String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")) ||
  String(a.publicationId ?? "").localeCompare(String(b.publicationId ?? ""));
const byPrecedence = (a, b) =>
  compareVersions(b.version, a.version) ||
  String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")) ||
  String(a.publicationId ?? "").localeCompare(String(b.publicationId ?? ""));

/**
 * The publication one link resolves to among `candidates` (`[{ publicationId, version,
 * createdAt, readable? }]`; `readable: false` ones are skipped): `{ publication, rule,
 * heldBack }`. `rule` is `pin` (`pin` set: exactly that version), `as-approved` (the as-approved
 * view: exactly the `approved` version), `same-major` (the highest with the major of `approved`)
 * or `latest` (nothing approved: the highest). `heldBack` is the highest readable version of a
 * greater major that the same-major rule kept back, else null. `publication` is null when no
 * candidate fits. Equal versions go to the oldest publication, then the smaller id, as
 * server/managed/story-templates.mjs `resolveTemplate` does. `used` (a Set, see above) takes the
 * chosen publication and the one `heldBack` names.
 */
export function selectPublication(
  candidates,
  { pin = null, approved = null, view = "live", used = null } = {},
) {
  const readable = (Array.isArray(candidates) ? candidates : [])
    .filter((c) => isObject(c) && c.readable !== false)
    .filter((c) => compareVersions(c.version, c.version) === 0)
    .sort(byPrecedence);
  const taken = (c) => {
    if (c) used?.add(c.publicationId);
    return c ?? null;
  };
  const exact = (version, rule) => ({
    publication: taken(readable.find((c) => c.version === version)),
    rule,
    heldBack: null,
  });
  if (pin !== null && pin !== undefined) return exact(String(pin), "pin");
  if (view === "as-approved" && approved) return exact(approved, "as-approved");
  const major = versionMajor(approved);
  if (major === null)
    return { publication: taken(readable[0]), rule: "latest", heldBack: null };
  const publication = taken(
    readable.find((c) => versionMajor(c.version) === major),
  );
  // A top version of no later major holds nothing back, and no lower version would either.
  const top = readable[0];
  const later = top && versionMajor(top.version) > major ? taken(top) : null;
  return {
    publication,
    rule: "same-major",
    heldBack: later?.version ?? null,
  };
}

const isRelease = (version) => parseVersion(version)?.pre.length === 0;
/** DG-547: whether package version `v` is past the package's first major. */
const isPast = (v, firstMajor) =>
  firstMajor !== null && versionMajor(v.version) > firstMajor;

// ---------------------------------------------------------------------------------------------
// The loaded publications.

const KIND_NAME = Object.freeze({
  theme: "theme",
  "story-template": "template",
  "document-design": "design",
});

/**
 * An index over already loaded, already validated publications, grouped by kind and name. Each
 * entry: `{ publicationId, createdAt, manifest, approved?, readable? }`; its name and version are
 * the manifest's (`theme`/`template`/`design` and `version`). `approved` is the entry's
 * as-approved record: the version each of its own links resolved to at its approval
 * (`{ theme }` for a design, `{ extends }` for a theme). Entries without a valid name or version
 * are ignored. The index is frozen; resolving never changes it. `excluded` (a Set of publication
 * ids, DG-547) is read at each lookup: what it holds is as if it had never been passed.
 */
export function createDesignIndex({
  themes = [],
  storyDesigns = [],
  documentDesigns = [],
  packages = [],
  excluded = null,
} = {}) {
  const lists = {
    theme: themes,
    "story-template": storyDesigns,
    "document-design": documentDesigns,
  };
  const out = {};
  for (const [kind, list] of Object.entries(lists)) {
    const groups = new Map();
    for (const entry of Array.isArray(list) ? list : []) {
      const name = entry?.manifest?.[KIND_NAME[kind]];
      const version = entry?.manifest?.version;
      if (typeof name !== "string" || compareVersions(version, version) !== 0)
        continue;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push({ ...entry, name, version });
    }
    out[kind] = groups;
  }
  // DG-547: theme package versions, by package name, and the package each member name is in
  // (the newest package version that names it decides, so a member that moved stays moved).
  const packageGroups = new Map();
  const memberPackages = new Map();
  const kept = (list) =>
    excluded?.size
      ? list.filter((entry) => !excluded.has(entry.publicationId))
      : list;
  const validPackages = (Array.isArray(packages) ? packages : [])
    .filter(
      (entry) =>
        isObject(entry) &&
        typeof entry.name === "string" &&
        compareVersions(entry.version, entry.version) === 0 &&
        Array.isArray(entry.members),
    )
    .sort(byCreation);
  for (const entry of validPackages) {
    if (!packageGroups.has(entry.name)) packageGroups.set(entry.name, []);
    packageGroups.get(entry.name).push(entry);
    for (const member of entry.members)
      if (isObject(member) && typeof member.name === "string") {
        const key = `${member.kind}\u0000${member.name}`;
        if (!memberPackages.has(key)) memberPackages.set(key, []);
        memberPackages.get(key).push(entry);
      }
  }
  return Object.freeze({
    /** The entries of `kind` named `name`, highest version first. */
    publications(kind, name) {
      return [...kept(out[kind]?.get(name) ?? [])].sort(byPrecedence);
    },
    /**
     * DG-547: the theme package a member of `kind` named `name` is in, `{ name, versions,
     * firstMajor }` (every loaded version, oldest first), or null (no package: the legacy
     * path). `firstMajor` is the major of the package's first release (an entry's own
     * `firstMajor` when it carries one, as the store's do: a loaded index may hold only some
     * versions), null before one. `used` (a Set) takes the version that says which package it
     * is, and the one that says the first major unless every version says the same.
     */
    packageFor(kind, name, used = null) {
      const newest = kept(memberPackages.get(`${kind}\u0000${name}`) ?? []).at(
        -1,
      );
      if (!newest) return null;
      const versions = [...kept(packageGroups.get(newest.name))];
      const known = versions.find((v) => Number.isInteger(v.firstMajor));
      const release = versions.find((v) => isRelease(v.version));
      if (used) {
        used.add(newest.publicationId);
        const agreed =
          known && versions.every((v) => v.firstMajor === known.firstMajor);
        const first = known ?? release;
        if (first && !agreed) used.add(first.publicationId);
      }
      return {
        name: newest.name,
        versions,
        firstMajor:
          known?.firstMajor ?? (release ? versionMajor(release.version) : null),
      };
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Links.

const text = (value) =>
  typeof value === "string" && value.trim() ? value.trim() : null;
/** DG-611: a link's name, where `follow` (the folder step's word) names nothing. */
const named = (value) => {
  const name = text(value);
  return name === FOLLOW ? null : name;
};

/**
 * DG-611 (RS-50 output 2026-12-19 §3): the front-matter value that says "draw me with the nearest
 * folder's design system". It is the same as writing no key, so it is never a design's name.
 */
export const FOLLOW = "follow";
/** DG-611: the front-matter key that holds content's own design choice, by resolver kind. */
export const CHOICE_KEY = Object.freeze({
  story: "template",
  document: "design",
  diagram: "theme",
  illustration: "theme",
});
/** DG-611: the package member kind the folder step takes for content of each resolver kind. */
const FOLDER_MEMBER_KIND = Object.freeze({
  story: "story-template",
  document: "document-design",
  diagram: "theme",
  illustration: "theme",
});

/**
 * DG-611: whether content of resolver kind `kind` with front matter `data` follows the nearest
 * folder's design system: it names no design of its own (no choice key, a blank one or
 * `follow`). A design, a theme and any other kind never follow.
 */
export function followsFolder(kind, data) {
  const key = CHOICE_KEY[kind];
  if (!key) return false;
  return named(isObject(data) ? data[key] : undefined) === null;
}

/**
 * DG-611-c: the design content of resolver kind `kind` (front matter `data`) names itself:
 * `{ kind, name }`, the package member kind such a name stands for and the name, or null when
 * it names none (it follows, or the kind takes no choice).
 */
export function ownChoice(kind, data) {
  const key = CHOICE_KEY[kind];
  const memberKind = FOLDER_MEMBER_KIND[kind];
  if (!key || !memberKind || !isObject(data)) return null;
  const name = named(data[key]);
  return name === null ? null : { kind: memberKind, name };
}

/**
 * DG-611: what a folder's design system `system` supplies to content of resolver kind `kind`:
 * `{ key, kind, name }` (the front-matter key it stands for, the member kind and the member's
 * name), or null when the system holds no member of that kind. `system` is `{ name, members:
 * [{ kind, name }] }`, the package's current publication. Of several members of the kind, the
 * one named like the package wins, else the first by name, so the choice never depends on the
 * order the members were loaded in.
 */
export function folderChoice(kind, system) {
  const memberKind = FOLDER_MEMBER_KIND[kind];
  if (!memberKind || !isObject(system) || !Array.isArray(system.members))
    return null;
  const names = system.members
    .filter((m) => m?.kind === memberKind && text(m.name) && m.name !== FOLLOW)
    .map((m) => m.name)
    .sort();
  if (!names.length) return null;
  const name = names.includes(system.name) ? system.name : names[0];
  return { key: CHOICE_KEY[kind], kind: memberKind, name };
}

/**
 * DG-611: the resolution step content of resolver kind `kind` takes (`data` its front matter):
 * `{ step, data }`. `step` is `own` (it names a design), `folder` (it follows and the nearest
 * folder's design system `system` supplies one: `data` then names that member, as if written)
 * or `default` (it follows and no folder supplies one: the workspace default applies, `data`
 * unchanged but for a `follow` value, which is dropped). Resolution order (owner 2026-12-19):
 * the asset's own choice, the nearest folder's design system, the workspace default.
 */
export function folderStep(kind, data, system = null) {
  const own = isObject(data) ? data : {};
  const key = CHOICE_KEY[kind];
  if (!key || !followsFolder(kind, own)) return { step: "own", data: own };
  const { [key]: _follow, ...rest } = own;
  const choice = system ? folderChoice(kind, system) : null;
  if (!choice) return { step: "default", data: rest };
  return { step: "folder", data: { ...rest, [key]: choice.name } };
}
const versionText = (value) =>
  value === undefined || value === null ? null : String(value);

/**
 * DG-547: a story's or document's `package-version:` pin (the whole theme package, theme
 * included), as `{ packagePin }` on its design link; nothing when absent, so a link without it
 * is exactly as before.
 */
const packagePin = (d) => {
  const pin = versionText(d["package-version"]);
  return pin === null ? {} : { packagePin: pin };
};

/**
 * The links `data` names for a subject of `kind`: `{ design, theme }`, each `{ kind?, name, pin }`
 * or null. `story` reads `template`/`template-version`, `document` `design`/`design-version`,
 * `diagram` and `illustration` `theme`, `story-template` and `document-design` `theme`/
 * `theme-version`, `theme` its `extends` (as `theme`, never pinned).
 */
export function contentLinks(kind, data) {
  const d = isObject(data) ? data : {};
  const theme = (name, pin = null) => (name ? { name, pin } : null);
  switch (kind) {
    case "story":
      return {
        design: named(d.template)
          ? {
              kind: "story-template",
              name: named(d.template),
              pin: versionText(d["template-version"]),
              ...packagePin(d),
            }
          : null,
        theme: null,
      };
    case "document":
      return {
        design: named(d.design)
          ? {
              kind: "document-design",
              name: named(d.design),
              pin: versionText(d["design-version"]),
              ...packagePin(d),
            }
          : null,
        theme: null,
      };
    case "diagram":
    case "illustration":
      return { design: null, theme: theme(named(d.theme)) };
    case "story-template":
    case "document-design":
      return {
        design: null,
        theme: theme(text(d.theme), versionText(d["theme-version"])),
      };
    case "theme":
      return { design: null, theme: theme(text(d.extends)) };
    default:
      return { design: null, theme: null };
  }
}

// ---------------------------------------------------------------------------------------------
// Layers.

const THEME_GROUPS = [
  "tokens",
  ...COLOUR_GROUPS,
  "fonts",
  "logos",
  "artwork",
  "typefaces",
];

/** The theme-shaped part of a theme manifest (or of any theme-shaped value). */
function themeShape(value) {
  if (!isObject(value)) return {};
  return Object.fromEntries(
    THEME_GROUPS.filter((group) => isObject(value[group])).map((group) => [
      group,
      value[group],
    ]),
  );
}

/**
 * The theme-shaped layer a design of `kind` contributes: a story design's `tokens` as `slide`
 * roles (both schemes) and its `fonts.family` as both fonts; a document design's `overrides`.
 */
export function designLayer(kind, manifest) {
  if (!isObject(manifest)) return {};
  if (kind === "story-template") {
    const layer = {};
    if (isObject(manifest.tokens)) layer.slide = { ...manifest.tokens };
    const family = manifest.fonts?.family;
    if (typeof family === "string" && family)
      layer.fonts = { display: family, body: family };
    return layer;
  }
  if (kind === "document-design") return themeShape(manifest.overrides);
  if (kind === "theme") return themeShape(manifest);
  return {};
}

/** The value a colour override sets for `scheme`, or undefined. */
function schemeValue(value, scheme) {
  if (typeof value === "string") return value;
  if (isObject(value) && typeof value[scheme] === "string")
    return value[scheme];
  return undefined;
}

/**
 * The effective theme of `layers` (nearest first: `[{ origin, layer }]`, `layer` theme-shaped)
 * over `base`:
 * `{ name, version, base, contract, light: { tokens, roles }, dark: { tokens, roles }, fonts,
 * logos, artwork, origin: { light, dark, fonts, logos, artwork } }`.
 * `tokens` holds every base token by its brand-ui name, `roles` every colour role as
 * `group.role`; `fonts` and `logos` are scheme free (a logo is an artwork slug, or null for
 * brand-ui's own lockup). `origin` names the layer that wrote each key; a key without an origin
 * is base's value or a role default. `name` and `version` are the caller's (the nearest theme).
 */
export function mergeThemeLayers(
  layers,
  base = SHIPPED_BASE,
  { name = BASE_THEME, version = null } = {},
) {
  const list = (Array.isArray(layers) ? layers : []).filter((l) =>
    isObject(l?.layer),
  );
  const origin = { light: {}, dark: {}, fonts: {}, logos: {}, artwork: {} };
  const out = {
    name,
    version: version ?? (name === BASE_THEME ? base.version : null),
    base: base.version,
    contract: base.contract,
  };

  for (const scheme of SCHEMES) {
    const tokens = { ...base.tokens[scheme] };
    for (const token of Object.keys(tokens))
      for (const { origin: from, layer } of list) {
        const value = layer.tokens?.[scheme]?.[token];
        if (typeof value === "string") {
          tokens[token] = value;
          origin[scheme][token] = from;
          break;
        }
      }
    const written = {};
    const writtenAt = {};
    for (const group of COLOUR_GROUPS)
      for (const role of Object.keys(base.defaults[group] ?? {}))
        for (const [at, { origin: from, layer }] of list.entries()) {
          const value = own(layer[group], role)
            ? schemeValue(layer[group][role], scheme)
            : undefined;
          if (value !== undefined) {
            written[`${group}.${role}`] = value;
            writtenAt[`${group}.${role}`] = at;
            origin[scheme][`${group}.${role}`] = from;
            break;
          }
        }
    for (const [key, source] of Object.entries(ROLE_FOLLOWS)) {
      const [group, role] = key.split(".");
      if (
        own(base.defaults[group], role) &&
        Object.hasOwn(writtenAt, source) &&
        writtenAt[source] < (writtenAt[key] ?? Infinity)
      ) {
        written[key] = written[source];
        origin[scheme][key] = origin[scheme][source];
      }
    }
    const roles = {};
    const resolve = (key, depth) => {
      if (Object.hasOwn(roles, key)) return roles[key];
      if (Object.hasOwn(written, key)) return (roles[key] = written[key]);
      const [group, role] = key.split(".");
      const fallback = base.defaults[group]?.[role];
      let value = null;
      if (typeof fallback === "string" && fallback.startsWith("--"))
        value = tokens[fallback] ?? base.atlas[scheme]?.[fallback] ?? null;
      else if (typeof fallback === "string" && depth < MAX_DEFAULT_DEPTH)
        value = resolve(fallback, depth + 1);
      return (roles[key] = value);
    };
    for (const group of COLOUR_GROUPS)
      for (const role of Object.keys(base.defaults[group] ?? {}))
        resolve(`${group}.${role}`, 0);
    // Contract order: groups, then roles, as the defaults list them.
    out[scheme] = {
      tokens,
      roles: Object.fromEntries(
        COLOUR_GROUPS.flatMap((group) =>
          Object.keys(base.defaults[group] ?? {}).map((role) => [
            `${group}.${role}`,
            roles[`${group}.${role}`],
          ]),
        ),
      ),
    };
  }

  // Typefaces (DG-549): by family, the nearest whole, like artwork; null retires a family (it is
  // drawn as the edition draws it). Present only when a layer names one, so a theme without
  // typefaces resolves exactly as before. Merged before the fonts, which consult them (DG-600).
  if (list.some(({ layer }) => isObject(layer.typefaces))) {
    out.typefaces = {};
    origin.typefaces = {};
    for (const { origin: from, layer } of [...list].reverse())
      for (const [family, face] of Object.entries(
        isObject(layer.typefaces) ? layer.typefaces : {},
      ))
        if (face === null || isObject(face)) {
          out.typefaces[family] = face === null ? null : structuredClone(face);
          origin.typefaces[family] = from;
        }
  }
  const hasFiles = (family) =>
    typeof family === "string" &&
    isObject(out.typefaces) &&
    Object.hasOwn(out.typefaces, family) &&
    typefaceName(out.typefaces[family]) !== null;
  // Fonts: a written family, else the default custom property (light and dark agree). DG-600
  // (lead 2026-12-19): a theme's own files outrank a story design's family name. A role a story
  // design writes with a family that has no files takes the nearest other layer's family for that
  // role when that family has files; a design naming a family with files (the only way a design
  // draws one beyond the edition's) keeps it. Without typefaces nothing moves.
  out.fonts = {};
  for (const role of Object.keys(base.defaults.fonts ?? {})) {
    const writes = ({ layer }) => typeof layer.fonts?.[role] === "string";
    let hit = list.find(writes);
    if (hit?.kind === "story-template" && !hasFiles(hit.layer.fonts[role])) {
      const theme = list.find((l) => l.kind !== "story-template" && writes(l));
      if (theme && hasFiles(theme.layer.fonts[role])) hit = theme;
    }
    if (hit) {
      out.fonts[role] = hit.layer.fonts[role];
      origin.fonts[role] = hit.origin;
    } else {
      const fallback = base.defaults.fonts[role];
      out.fonts[role] =
        base.atlas.light?.[fallback] ?? base.tokens.light?.[fallback] ?? null;
    }
  }
  // Logos: an artwork slug, else (a base token default) brand-ui's own lockup.
  out.logos = {};
  const logo = (role, depth) => {
    if (Object.hasOwn(out.logos, role)) return out.logos[role];
    const hit = list.find(
      ({ layer }) => typeof layer.logos?.[role] === "string",
    );
    if (hit) {
      origin.logos[role] = hit.origin;
      return (out.logos[role] = hit.layer.logos[role]);
    }
    const fallback = base.defaults.logos?.[role];
    if (
      typeof fallback === "string" &&
      fallback.startsWith("logos.") &&
      depth < MAX_DEFAULT_DEPTH
    )
      return (out.logos[role] = logo(fallback.slice(6), depth + 1));
    return (out.logos[role] = null);
  };
  for (const role of Object.keys(base.defaults.logos ?? {})) logo(role, 0);
  // Artwork: by slug, the nearest piece whole; farther layers' slugs first so order is stable.
  // A null piece is a retirement (DG-323): it stays null, so the slug draws nothing.
  out.artwork = {};
  for (const { origin: from, layer } of [...list].reverse())
    for (const [slug, piece] of Object.entries(
      isObject(layer.artwork) ? layer.artwork : {},
    ))
      if (piece === null) {
        out.artwork[slug] = null;
        origin.artwork[slug] = from;
      } else if (isObject(piece)) {
        out.artwork[slug] = structuredClone(piece);
        origin.artwork[slug] = from;
      }
  // The diagram look (DG-550): each lens's fields nearest first, over the base's own look.
  // Present only when a layer or the base writes one, so a theme without a look resolves
  // exactly as before.
  const look = mergeDiagramLooks([
    ...list.map(({ layer }) => layer.diagram),
    base.diagramLook,
  ]);
  if (look) out.diagramLook = look;
  out.origin = origin;
  return out;
}

/** The value `base` gives the font role `role` when no theme writes it. */
const baseFont = (base, role) => {
  const fallback = base.defaults.fonts?.[role];
  return base.atlas.light?.[fallback] ?? base.tokens.light?.[fallback] ?? null;
};

/**
 * DG-549: the typefaces of an effective theme (`mergeThemeLayers`) a surface may draw, given the
 * set of font file hashes (bare hex) that are stored and whole (`usable`):
 * `{ typefaces, fonts, fallbacks }`.
 * - `typefaces`: each family with only its usable files, in order; a family left with none is
 *   dropped, and so is a retired (null) family;
 * - `fonts`: the effective fonts, with every role whose family had files but none usable set to
 *   the base font (the role's default), so nothing names a font that cannot load;
 * - `fallbacks`: `[{ role, family }]` of the roles that fell back.
 * A family the theme names without a typeface entry is untouched: the edition draws it.
 */
export function usableTypefaces(effective, usable, base = SHIPPED_BASE) {
  const typefaces = {};
  const lost = new Set();
  const held = usable instanceof Set ? usable : new Set(usable ?? []);
  for (const [family, face] of Object.entries(
    isObject(effective?.typefaces) ? effective.typefaces : {},
  )) {
    if (!isObject(face)) continue;
    const files = (Array.isArray(face.files) ? face.files : []).filter(
      (file) =>
        typeof file?.file === "string" &&
        held.has(file.file.replace(/^sha256:/, "")),
    );
    if (files.length)
      typefaces[family] = {
        ...structuredClone(face),
        files: structuredClone(files),
      };
    else lost.add(family);
  }
  const fonts = { ...(isObject(effective?.fonts) ? effective.fonts : {}) };
  const fallbacks = [];
  for (const [role, family] of Object.entries(fonts))
    if (typeof family === "string" && lost.has(family)) {
      fonts[role] = baseFont(base, role);
      fallbacks.push({ role, family });
    }
  return { typefaces, fonts, fallbacks };
}

/**
 * DG-549: `effective` with only the typefaces a surface may draw (`usableTypefaces`): its
 * `typefaces` the usable families, its `fonts` with the base font where a family has no usable
 * file. `effective` itself when it names no typefaces.
 */
export function withUsableTypefaces(effective, usable, base = SHIPPED_BASE) {
  if (!isObject(effective) || !isObject(effective.typefaces)) return effective;
  const { typefaces, fonts } = usableTypefaces(effective, usable, base);
  return { ...effective, typefaces, fonts };
}

// ---------------------------------------------------------------------------------------------
// Resolution.

const plain = {
  "design-not-found": (l) =>
    `The ${l.kind === "document-design" ? "document design" : "story design"} ${l.name} is not published or not readable.`,
  "design-version-not-found": (l) =>
    `Version ${l.version} of the ${l.kind === "document-design" ? "document design" : "story design"} ${l.name} is not published or not readable.`,
  "theme-not-found": (l) =>
    `The theme ${l.name} is not published or not readable; ${l.fallback} is used instead.`,
  "theme-version-not-found": (l) =>
    `Version ${l.version} of the theme ${l.name} is not published or not readable; ${l.fallback} is used instead.`,
  "package-version-not-found": (l) =>
    `Version ${l.version} of the theme package ${l.name} is not published or does not hold this design; the design's own version is used instead.`,
  "theme-too-deep": (l) =>
    `The theme ${l.name} extends a theme that itself extends another; a theme extends base or a theme that extends base. ${l.fallback} is used from there.`,
};
const problem = (code, link) => ({
  code,
  link: link.layer,
  name: link.name,
  message: plain[code](link),
});

/**
 * DG-547: the theme package version a story's or document's design `link` resolves through,
 * or null when the design is in no package or no rule finds a version (the caller then takes
 * the legacy path, exactly as before packages). Answers `{ name, version, publicationId,
 * members, rule, heldBack, member, problem? }`, `member` the design's member row in that
 * version. The rules, in order:
 * - `package-version:` pinned: exactly that version (`pin`); none such: null, with a problem;
 * - as-approved with a package record: the package version it recorded (`approved.package`,
 *   `{ name, version }`, of this package); with no package record (only legacy records, or
 *   none at all), null, so the legacy path applies exactly, even under a legacy design pin
 *   (P5: as-approved pages are unchanged by the backfill);
 * - the design's own version pinned (`template-version:`/`design-version:`, written before
 *   packages), live: the first package version, by creation, that froze that member version
 *   (`pin`);
 * - live with a package record: the highest release of the recorded major (`same-major`);
 * - live with only a legacy design record (`approved.design`, the member version): content
 *   approved before packages counts as being on the package's first major, so among the
 *   versions of that major and the historic `1.0.0-pinned.N` ones, the one whose member has the
 *   highest member version of the recorded member major (the member-major guard); null before
 *   the package's first release (a backfill that stopped part way);
 * - never approved: the highest release (`latest`).
 *
 * `heldBack` is the highest package release of a later major that holds the design (the two
 * following rules with a record), else null; `later` that version's members, for the design's
 * and the theme's own `heldBack`. `laterMajor` is true when the chosen version is past the
 * package's first major: then its theme applies to every design in it (`resolveTheme`).
 * Pre-release package versions (the historic ones) are reached only by a pin, an as-approved
 * record or the member-major guard. `selectPackageVersion` is the same for a caller that
 * resolves a design alone (story-templates.mjs `resolveTemplate`). `used` (a Set, see the
 * module comment) takes the package versions the answer rests on.
 */
export function selectPackageVersion(
  index,
  link,
  approved = {},
  view = "live",
  used = null,
) {
  return packageStep(index, link, approved ?? {}, view, used);
}

function packageStep(index, link, approved, view, used) {
  const group =
    typeof index.packageFor === "function"
      ? index.packageFor(link.kind, link.name, used)
      : null;
  if (!group) return null;
  const memberOf = (v) =>
    v.members.find((m) => m.kind === link.kind && m.name === link.name) ?? null;
  const versions = group.versions
    .filter((v) => v.readable !== false && memberOf(v))
    .sort(byPrecedence);
  const recorded =
    isObject(approved.package) && approved.package.name === group.name
      ? (approved.package.version ?? null)
      : null;
  const byMember = (a, b) =>
    compareVersions(memberOf(b).version, memberOf(a).version) ||
    byPrecedence(a, b);
  const releases = versions.filter((v) => isRelease(v.version));
  let chosen = null;
  let rule = null;
  let following = false;
  if (link.packagePin !== undefined && link.packagePin !== null) {
    chosen = versions.find((v) => v.version === link.packagePin) ?? null;
    rule = "pin";
    if (!chosen)
      return {
        missing: problem("package-version-not-found", {
          layer: "design",
          name: group.name,
          version: link.packagePin,
        }),
      };
  } else if (view === "as-approved") {
    // As approved is exactly what the approval recorded: its package version, else (approved
    // before packages, or never approved) the legacy path, even for content with a legacy
    // design pin, whose pinned package version froze the theme it follows live, not the one
    // the design was approved on.
    if (recorded === null) return null;
    chosen = versions.find((v) => v.version === recorded) ?? null;
    rule = "as-approved";
  } else if (link.pin !== null && link.pin !== undefined) {
    chosen =
      versions
        .filter((v) => memberOf(v).version === link.pin)
        .sort(byCreation)[0] ?? null;
    rule = "pin";
  } else if (recorded !== null) {
    const found = selectPublication(releases, { approved: recorded });
    chosen = found.publication;
    rule = found.rule;
    following = true;
  } else if (approved.design) {
    // No release yet: the backfill is still writing the history, whose versions are there for
    // the content that pins them or is held on them, so following content stays as it was.
    if (group.firstMajor === null) return null;
    const major = versionMajor(approved.design);
    chosen =
      versions
        .filter(
          (v) =>
            !isPast(v, group.firstMajor) &&
            versionMajor(memberOf(v).version) === major,
        )
        .sort(byMember)[0] ?? null;
    rule = "same-major";
    following = true;
  } else {
    chosen = releases[0] ?? null;
    rule = "latest";
  }
  if (!chosen) return null;
  used?.add(chosen.publicationId);
  // Also when it holds nothing back: an older release may hold a later major of the design.
  if (following && releases[0]) used?.add(releases[0].publicationId);
  // A design major inside the package's first major (a migrated design's older major, held on
  // a historic version) is held back too: the highest release of the same package major.
  const later =
    following &&
    (versionMajor(releases[0]?.version) > versionMajor(chosen.version) ||
      versionMajor(releases[0] && memberOf(releases[0]).version) >
        versionMajor(memberOf(chosen).version))
      ? releases[0]
      : null;
  return {
    name: group.name,
    version: chosen.version,
    publicationId: chosen.publicationId,
    members: chosen.members,
    rule,
    heldBack: later?.version ?? null,
    later: later?.members ?? null,
    laterMajor: isPast(chosen, group.firstMajor),
    member: memberOf(chosen),
  };
}

/**
 * DG-547: the package version a design's own live view draws its theme from, as new content on
 * the design does: the highest release that froze publication `publicationId`, else (a draft, a
 * proposed text) the highest release that holds the design. Null when there is none, or when
 * the publication is frozen by historic versions only (the legacy rule).
 */
function designPackageStep(index, link, publicationId, used) {
  const step = packageStep(index, link, {}, "live", used);
  if (!step || !publicationId) return step;
  const { versions, firstMajor } = index.packageFor(link.kind, link.name);
  const froze = versions.filter((v) =>
    v.members.some((m) => m.publicationId === publicationId),
  );
  if (!froze.length) return step;
  const chosen = froze
    .filter((v) => v.readable !== false && isRelease(v.version))
    .sort(byPrecedence)[0];
  // One version that froze it is enough to rule out following the highest release.
  used?.add((chosen ?? froze[0]).publicationId);
  return chosen
    ? {
        ...step,
        version: chosen.version,
        publicationId: chosen.publicationId,
        members: chosen.members,
        laterMajor: isPast(chosen, firstMajor),
      }
    : null;
}

/** The version of `member` in `later`'s members when its major is greater, else null. */
function heldVersion(later, { kind, name, version }) {
  const found = later?.find((m) => m.kind === kind && m.name === name);
  return found && versionMajor(found.version) > versionMajor(version)
    ? found.version
    : null;
}

/**
 * Resolves `subject` against `index` (`createDesignIndex`). `subject`:
 * `{ kind, data, approved?, overrides?, embedded? }`: `kind` one of `story`, `document`,
 * `diagram`, `illustration`, `story-template`, `document-design`, `theme`; `data` its front
 * matter (content) or its manifest (a design or a theme, which is then its own nearest layer:
 * a draft resolves as it would publish); `approved` the subject's as-approved record (`{ design,
 * theme }` versions, `{ extends }` for a theme); `overrides` a theme-shaped content layer.
 * DG-611: option `folder` (`{ folderId, name }`, the folder whose design system the caller's
 * `folderStep` took, and that package's name) adds `folderId` to `package` when the design
 * resolved through that package.
 * Options: `defaultTheme` (the tenant default theme's name), `host` (the host's resolution,
 * for an `embedded` diagram or illustration, H12), `view` (`live` or `as-approved`), `base` and
 * `used` (a Set that takes the publication ids the answer rests on, see the module comment).
 *
 * Returns `{ effective, theme, design, chain, problems }` (and `package`, DG-547, only when
 * the content's design resolved through a theme package: `{ name, version, publicationId,
 * rule, heldBack }`, `heldBack` the later package major a record kept back, or null):
 * `effective` the merged theme
 * (`mergeThemeLayers`), `theme` `{ name, version, publicationId }` of the nearest theme (base:
 * `publicationId` null), `design` `{ kind, name, version, publicationId, manifest }` or null,
 * `chain` the layers nearest first `[{ layer, kind, name, version, publicationId, rule,
 * heldBack }]` and `problems` `[{ code, link, name, message }]` (plain sentences).
 */
export function resolveTheme(subject, index, options = {}) {
  const {
    defaultTheme = null,
    host = null,
    view = "live",
    base = SHIPPED_BASE,
    used = null,
    folder = null,
  } = options;
  /** The publication `publicationId` of a design or theme the package version names, if loaded. */
  const frozen = (kind, name, publicationId) => {
    const found = index
      .publications(kind, name)
      .find((p) => p.publicationId === publicationId);
    if (found) used?.add(publicationId);
    return found ?? null;
  };
  const kind = subject?.kind;
  const data = isObject(subject?.data) ? subject.data : {};
  const approved = isObject(subject?.approved) ? subject.approved : {};
  if (
    subject?.embedded &&
    host &&
    (kind === "diagram" || kind === "illustration")
  )
    return {
      ...host,
      chain: [
        {
          layer: "host",
          kind,
          name: host.theme.name,
          version: host.theme.version,
          publicationId: host.theme.publicationId,
          rule: "host",
          heldBack: null,
        },
        ...host.chain,
      ],
    };

  const chain = [];
  const layers = [];
  const problems = [];
  if (isObject(subject?.overrides)) {
    chain.push({
      layer: "content",
      kind,
      name: null,
      version: null,
      publicationId: null,
      rule: "own",
      heldBack: null,
    });
    layers.push({ origin: "content", layer: themeShape(subject.overrides) });
  }

  // The design layer: looked up for content, the subject itself for a design.
  let design = null;
  let viaPackage = null;
  let resolvedPackage = null;
  let themeLink = null;
  let themeApproved = null;
  const links = contentLinks(kind, data);
  if (kind === "story-template" || kind === "document-design") {
    design = {
      kind,
      name: data[KIND_NAME[kind]] ?? null,
      version: data.version ?? null,
      publicationId: subject.publicationId ?? null,
      manifest: data,
    };
    chain.push({
      layer: "design",
      kind,
      name: design.name,
      version: design.version,
      publicationId: design.publicationId,
      rule: "own",
      heldBack: null,
    });
    themeLink = links.theme;
    themeApproved = approved.theme ?? null;
    if (view === "live" && design.name)
      viaPackage = designPackageStep(
        index,
        { kind, name: design.name, pin: null },
        design.publicationId,
        used,
      );
  } else if (links.design) {
    const link = links.design;
    // DG-547: through the design's theme package first; its design and theme publications are
    // the package version's, else (no package, no version, a member not loaded) the legacy path.
    const step = packageStep(index, link, approved, view, used);
    if (step?.missing) problems.push(step.missing);
    const member = step?.member
      ? frozen(link.kind, link.name, step.member.publicationId)
      : null;
    const found = member
      ? {
          publication: member,
          rule: step.rule,
          heldBack: heldVersion(step.later, {
            kind: link.kind,
            name: link.name,
            version: member.version,
          }),
        }
      : selectPublication(index.publications(link.kind, link.name), {
          pin: link.pin,
          approved: approved.design ?? null,
          view,
          used,
        });
    if (member) {
      viaPackage = step;
      resolvedPackage = {
        name: step.name,
        version: step.version,
        publicationId: step.publicationId,
        rule: step.rule,
        heldBack: step.heldBack,
        // DG-611: the folder whose design system supplied the design names itself here.
        ...(isObject(folder) && folder.name === step.name
          ? { folderId: folder.folderId ?? null }
          : {}),
      };
    }
    if (found.publication) {
      const p = found.publication;
      design = {
        kind: link.kind,
        name: p.name,
        version: p.version,
        publicationId: p.publicationId,
        manifest: p.manifest,
      };
      chain.push({
        layer: "design",
        kind: link.kind,
        name: p.name,
        version: p.version,
        publicationId: p.publicationId,
        rule: found.rule,
        heldBack: found.heldBack,
      });
      themeLink = contentLinks(link.kind, p.manifest).theme;
      // The as-approved view of approved content shows the theme version its approval recorded;
      // otherwise (and live) the design's own approval sets the same-major line.
      themeApproved =
        view === "as-approved" && approved.theme
          ? approved.theme
          : isObject(p.approved)
            ? (p.approved.theme ?? null)
            : null;
    } else {
      const version =
        link.pin ?? (found.rule === "as-approved" ? approved.design : null);
      problems.push(
        problem(version ? "design-version-not-found" : "design-not-found", {
          layer: "design",
          kind: link.kind,
          name: link.name,
          version,
        }),
      );
    }
  } else if (kind === "diagram" || kind === "illustration") {
    themeLink = links.theme;
    themeApproved = approved.theme ?? null;
  } else if (kind === "theme") {
    chain.push({
      layer: "theme",
      kind,
      name: data.theme ?? null,
      version: data.version ?? null,
      publicationId: subject.publicationId ?? null,
      rule: "own",
      heldBack: null,
    });
    layers.push({
      origin: `theme:${data.theme}`,
      layer: designLayer("theme", data),
    });
    themeLink = links.theme;
    themeApproved = approved.extends ?? null;
  }
  if (design)
    layers.push({
      origin: `design:${design.name}`,
      // DG-600: the merge tells a story design's family from a theme's.
      kind: design.kind,
      layer: designLayer(design.kind, design.manifest),
    });
  if (!themeLink && kind !== "theme" && defaultTheme)
    themeLink = { name: defaultTheme, pin: null };

  // The theme chain: at most MAX_THEME_DEPTH stored themes, then base.
  let nearest =
    kind === "theme"
      ? {
          name: data.theme ?? null,
          version: data.version ?? null,
          publicationId: subject.publicationId ?? null,
        }
      : null;
  const seen = new Set(kind === "theme" ? [data.theme] : []);
  let storedDepth = kind === "theme" ? 1 : 0;
  let link = themeLink;
  let linkApproved = themeApproved;
  let layerName = kind === "theme" ? "parent" : "theme";
  // DG-547 (owner 2026-12-06: a pin freezes the whole package, theme included): the package
  // version's theme member stands for the design's theme link when the design names that theme
  // and pins no theme version of its own. Lead 2026-12-07: a theme major reaches content only
  // through a package major, and then it reaches every design in the package. So following
  // within the package's first major, only while it keeps the major the design's theme record
  // holds (a migrated design beside a newer theme major stays held, as the legacy rule would);
  // past the first major, always. As approved, only without a theme record (the record is
  // exactly the theme the approval drew); else the legacy rule decides.
  let packageTheme = null;
  if (viaPackage && link && !link.pin) {
    const t = viaPackage.members.find(
      (m) => m.kind === "theme" && m.name === link.name,
    );
    const following =
      viaPackage.rule === "same-major" || viaPackage.rule === "latest";
    const major = versionMajor(linkApproved);
    const held =
      (following &&
        !viaPackage.laterMajor &&
        major !== null &&
        versionMajor(t?.version) !== major) ||
      (viaPackage.rule === "as-approved" &&
        linkApproved !== null &&
        linkApproved !== undefined);
    if (t && !held) packageTheme = frozen("theme", t.name, t.publicationId);
  }
  while (link && !BASE_ALIASES.includes(link.name)) {
    if (seen.has(link.name) || storedDepth >= MAX_THEME_DEPTH) {
      problems.push(
        problem("theme-too-deep", {
          layer: layerName,
          name: link.name,
          fallback: BASE_THEME,
        }),
      );
      break;
    }
    const legacy = selectPublication(index.publications("theme", link.name), {
      pin: link.pin,
      approved: linkApproved,
      view,
      // Beside the package's theme only its rule is read, which no candidate decides.
      used: packageTheme ? null : used,
    });
    const found = packageTheme
      ? {
          publication: packageTheme,
          rule:
            viaPackage.laterMajor || viaPackage.rule === "pin"
              ? viaPackage.rule
              : legacy.rule,
          heldBack: heldVersion(viaPackage.later, {
            kind: "theme",
            name: link.name,
            version: packageTheme.version,
          }),
        }
      : legacy;
    packageTheme = null;
    if (!found.publication) {
      const version =
        link.pin ?? (found.rule === "as-approved" ? linkApproved : null);
      problems.push(
        problem(version ? "theme-version-not-found" : "theme-not-found", {
          layer: layerName,
          name: link.name,
          version,
          fallback: BASE_THEME,
        }),
      );
      break;
    }
    const p = found.publication;
    seen.add(p.name);
    storedDepth += 1;
    chain.push({
      layer: layerName,
      kind: "theme",
      name: p.name,
      version: p.version,
      publicationId: p.publicationId,
      rule: found.rule,
      heldBack: found.heldBack,
    });
    layers.push({
      origin: `theme:${p.name}`,
      layer: designLayer("theme", p.manifest),
    });
    nearest ??= {
      name: p.name,
      version: p.version,
      publicationId: p.publicationId,
    };
    link = contentLinks("theme", p.manifest).theme;
    linkApproved = isObject(p.approved) ? (p.approved.extends ?? null) : null;
    layerName = "parent";
  }
  chain.push({
    layer: "base",
    kind: "theme",
    name: BASE_THEME,
    version: base.version,
    publicationId: null,
    rule: "base",
    heldBack: null,
  });
  nearest ??= { name: BASE_THEME, version: base.version, publicationId: null };

  return {
    effective: mergeThemeLayers(layers, base, nearest),
    theme: nearest,
    design,
    chain,
    problems,
    ...(resolvedPackage ? { package: resolvedPackage } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Effective manifests (what versions compare, concept §3.5).

/**
 * The weights a story design without its own `fonts` gets with the theme's family: the four the
 * shipped corporate story design uses (workspace/templates/corporate.story-template.yaml; a test
 * keeps them equal). A theme names families only, no weights.
 */
export const TEMPLATE_FONT_WEIGHTS = Object.freeze({
  light: 300,
  regular: 400,
  medium: 500,
  bold: 600,
});

/** The first family of a CSS font-family value, unquoted (null when none fits a family name). */
function firstFamily(value) {
  if (typeof value !== "string") return null;
  const first = value
    .split(",")[0]
    .trim()
    .replace(/^["']|["']$/g, "");
  return FONT_FAMILY.test(first) ? first : null;
}

/**
 * The effective manifest of a design or theme of `kind` under its `effective` theme
 * (`resolveTheme(...).effective`): the manifest with what the theme supplies filled in, plus
 * `effective`. A story design's `tokens` are its effective `slide` roles in the light scheme
 * (slides use one token set; print and PDF take light), its `fonts` its own or the theme's
 * display family with `TEMPLATE_FONT_WEIGHTS`, its `artwork` its own. A document design drops `overrides` (they are in
 * `effective`); a theme keeps its name, version, label and description.
 */
export function effectiveManifest(kind, manifest, effective) {
  if (!isObject(manifest) || !isObject(effective)) return null;
  if (kind === "story-template") {
    const tokens = {};
    for (const [key, value] of Object.entries(effective.light.roles))
      if (key.startsWith("slide.")) tokens[key.slice(6)] = value;
    const family = firstFamily(effective.fonts.display);
    return {
      ...structuredClone(manifest),
      tokens,
      fonts: manifest.fonts
        ? structuredClone(manifest.fonts)
        : { family, weights: { ...TEMPLATE_FONT_WEIGHTS } },
      artwork: structuredClone(manifest.artwork ?? {}),
      effective,
    };
  }
  if (kind === "document-design") {
    const { overrides: _overrides, ...rest } = structuredClone(manifest);
    return { ...rest, effective };
  }
  if (kind === "theme")
    return {
      theme: manifest.theme,
      version: manifest.version,
      ...(manifest.label !== undefined ? { label: manifest.label } : {}),
      ...(manifest.description !== undefined
        ? { description: manifest.description }
        : {}),
      effective,
    };
  return null;
}
