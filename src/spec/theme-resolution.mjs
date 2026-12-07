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
 *
 * Exports
 * - `SCHEMES`, `BASE_THEME`, `BASE_ALIASES`, `SHIPPED_BASE`, `createBaseTheme(spec)`.
 * - `selectPublication(candidates, { pin, approved, view })` the follow rule for one link.
 * - `createDesignIndex({ themes, storyDesigns, documentDesigns })` the loaded publications.
 * - `contentLinks(kind, data)` the links a front matter or a manifest names.
 * - `resolveTheme(subject, index, options)` the chain, the effective theme and the problems.
 * - `mergeThemeLayers(layers, base)` the effective theme of explicit layers, nearest first.
 * - `designLayer(kind, manifest)` the theme-shaped layer a design contributes.
 * - `effectiveManifest(kind, manifest, effective)` the manifest that versions compare
 *   (server/managed/design-versions.mjs).
 */
import table, {
  baseSchemes,
  dialectAliases,
} from "../themes/base-theme-data.mjs";
import {
  COLOUR_GROUPS,
  EXTENSION_DEFAULTS,
  ROLE_FOLLOWS,
} from "../themes/extension-defaults.mjs";
import { compareVersions, versionMajor } from "./semver.mjs";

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
}) {
  return deepFreeze({
    name: BASE_THEME,
    version,
    contract,
    tokens: { light: { ...tokens.light }, dark: { ...tokens.dark } },
    atlas: { light: { ...atlas.light }, dark: { ...atlas.dark } },
    defaults: structuredClone(defaults),
  });
}

/** The shipped base: src/themes/base-theme-data.mjs (the active pack's token table) plus the extension defaults. */
export const SHIPPED_BASE = createBaseTheme({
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
 * server/managed/story-templates.mjs `resolveTemplate` does.
 */
export function selectPublication(
  candidates,
  { pin = null, approved = null, view = "live" } = {},
) {
  const readable = (Array.isArray(candidates) ? candidates : [])
    .filter((c) => isObject(c) && c.readable !== false)
    .filter((c) => compareVersions(c.version, c.version) === 0)
    .sort(byPrecedence);
  const exact = (version, rule) => ({
    publication: readable.find((c) => c.version === version) ?? null,
    rule,
    heldBack: null,
  });
  if (pin !== null && pin !== undefined) return exact(String(pin), "pin");
  if (view === "as-approved" && approved) return exact(approved, "as-approved");
  const major = versionMajor(approved);
  if (major === null)
    return { publication: readable[0] ?? null, rule: "latest", heldBack: null };
  const publication =
    readable.find((c) => versionMajor(c.version) === major) ?? null;
  const top = readable[0];
  return {
    publication,
    rule: "same-major",
    heldBack: top && versionMajor(top.version) > major ? top.version : null,
  };
}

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
 * are ignored. The index is frozen; resolving never changes it.
 */
export function createDesignIndex({
  themes = [],
  storyDesigns = [],
  documentDesigns = [],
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
  return Object.freeze({
    /** The entries of `kind` named `name`, highest version first. */
    publications(kind, name) {
      return [...(out[kind]?.get(name) ?? [])].sort(byPrecedence);
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Links.

const text = (value) =>
  typeof value === "string" && value.trim() ? value.trim() : null;
const versionText = (value) =>
  value === undefined || value === null ? null : String(value);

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
        design: text(d.template)
          ? {
              kind: "story-template",
              name: text(d.template),
              pin: versionText(d["template-version"]),
            }
          : null,
        theme: null,
      };
    case "document":
      return {
        design: text(d.design)
          ? {
              kind: "document-design",
              name: text(d.design),
              pin: versionText(d["design-version"]),
            }
          : null,
        theme: null,
      };
    case "diagram":
    case "illustration":
      return { design: null, theme: theme(text(d.theme)) };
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

const THEME_GROUPS = ["tokens", ...COLOUR_GROUPS, "fonts", "logos", "artwork"];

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

  // Fonts: a written family, else the default custom property (light and dark agree).
  out.fonts = {};
  for (const role of Object.keys(base.defaults.fonts ?? {})) {
    const hit = list.find(
      ({ layer }) => typeof layer.fonts?.[role] === "string",
    );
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
  out.origin = origin;
  return out;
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
 * Resolves `subject` against `index` (`createDesignIndex`). `subject`:
 * `{ kind, data, approved?, overrides?, embedded? }`: `kind` one of `story`, `document`,
 * `diagram`, `illustration`, `story-template`, `document-design`, `theme`; `data` its front
 * matter (content) or its manifest (a design or a theme, which is then its own nearest layer:
 * a draft resolves as it would publish); `approved` the subject's as-approved record (`{ design,
 * theme }` versions, `{ extends }` for a theme); `overrides` a theme-shaped content layer.
 * Options: `defaultTheme` (the tenant default theme's name), `host` (the host's resolution,
 * for an `embedded` diagram or illustration, H12), `view` (`live` or `as-approved`), `base` and
 * `chainOnly` (`effective` is null: for a caller that only asks which publications are used).
 *
 * Returns `{ effective, theme, design, chain, problems }`: `effective` the merged theme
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
    chainOnly = false,
  } = options;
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
  } else if (links.design) {
    const link = links.design;
    const found = selectPublication(index.publications(link.kind, link.name), {
      pin: link.pin,
      approved: approved.design ?? null,
      view,
    });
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
    const found = selectPublication(index.publications("theme", link.name), {
      pin: link.pin,
      approved: linkApproved,
      view,
    });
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
    effective: chainOnly ? null : mergeThemeLayers(layers, base, nearest),
    theme: nearest,
    design,
    chain,
    problems,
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
