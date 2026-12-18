/**
 * DG-323, DG-324 (RS-27 concept §3.2; owner decisions H9 to H12): what a content root carries for
 * its theme, the one seam between the theme data and every host that draws content. Pure and React
 * free; `content-theme-context.tsx` is its React side.
 *
 * A host's theme, everywhere below, is any of: a theme document (schema/theme.v1.json) extending
 * the shipped base; an `EffectiveTheme` as the server resolved it (`/api/v1/story-contract`'s
 * `theme.effective`); or a `ResolvedContentTheme` as a published snapshot stored it. Absent, the
 * shipped base or a theme that fails to read: the corporate theme (`CONTENT_THEME`,
 * `src/themes/corporate/corporate-theme.mjs`), so today's pixels are what no theme means.
 *
 * - `resolveContentTheme(theme)` the frozen `{ name, light, dark }` a host carries, each scheme
 *   the custom properties for its root. A snapshot embeds exactly this.
 * - `contentThemeRoot(scheme, theme)` `{ "data-atlas-theme", style }`, as a React style object.
 * - `contentThemeKey(theme)` a short key for a drawn figure's cache; "" for the corporate theme.
 * - `illustrationRoles(scheme, theme)` the seven `illustration` roles.
 * - `illustrationDelta(scheme, theme)` the roles where a theme departs from the corporate theme.
 * - `validateResolvedContentTheme(value)` the closed shape a snapshot may carry.
 * - DG-549: a theme whose effective form names `typefaces` carries them too (`typefaces`, each
 *   family with its files); the server passes an effective theme with only usable files
 *   (`withUsableTypefaces`, src/spec/theme-resolution.mjs). Without typefaces nothing changes.
 * - DG-550: a theme whose effective form has a diagram look carries it (`diagramLook`,
 *   `{ technical?, visual? }`); `diagramLookOf(theme)` reads it. Without one nothing changes.
 *
 * The departure properties (`--atlas-delta-<group>-<role>`)
 * Corporate's roles and what today's paint reads are not the same colours everywhere: a print
 * drawing paints `var(--primary)`, where corporate's `illustration.accent` is #009845, and a
 * marketecture's hero accent paints `var(--primary)`, where corporate's `diagram.hero` is #007A38.
 * Both must stay pixel-identical on the default theme, and both must follow a theme somebody
 * chose. So those paint sites read `var(--atlas-delta-diagram-hero, var(--primary))`: the
 * departure property exists on a root only where its theme departs from corporate, and is never
 * set under corporate itself. A `diagram` role counts only when a theme in the chain wrote it: its
 * unwritten default is the role's fixed navy design, which the theme-following canvas never painted.
 *
 * A brand role reaches its consumers in the merge (`ROLE_FOLLOWS`, `mergeThemeLayers`): the
 * server's `effective`, its `root` and this root all hold the same follower. What this seam adds is
 * whether the paint site sees it: a role carries a departure when its value is not corporate's, or
 * when a layer other than corporate's wrote it, so a theme keeping `diagram.hero: "#007A38"` beside
 * a departing `brand.accent` paints #007A38 and not `var(--primary)`.
 *
 * The values equal the global fallback (the pack's `theme/themes.css`, the same emitter's light output on
 * `:root`), so a root that carries the corporate theme draws exactly as before.
 *
 * Results are computed once per theme object and frozen.
 */
import {
  BASE_ALIASES,
  SHIPPED_BASE,
  designLayer,
  mergeThemeLayers,
} from "../spec/theme-resolution.mjs";
import {
  brandProperty,
  emittedValueAllowed,
  emitThemeRoot,
  themePropertyNames,
} from "../spec/theme-css.mjs";
import {
  EXTENSION_DEFAULTS,
  DOCUMENT_SIDEBAR_ROLES,
} from "./extension-defaults.mjs";
import { CORPORATE_THEME } from "./corporate/corporate-theme.mjs";
import {
  DIAGRAM_LOOK_LENSES,
  diagramLookIssues,
} from "../spec/theme-diagram-look.mjs";

/** The theme a content root carries when its host names none: the shipped corporate theme. */
export const CONTENT_THEME = CORPORATE_THEME;

const SCHEMES = ["light", "dark"];
const NAME = /^[a-z][a-z0-9-]*$/;
const MAX_PROPERTY_VALUE = 200;
/** `--atlas-delta-<group>-<role>`: where a theme departs from the corporate theme. */
export const deltaProperty = (group, role) => `--atlas-delta-${group}-${role}`;
const DELTA_GROUPS = ["diagram", "illustration"];
/** The effective theme of a theme document over the shipped base. */
export function effectiveThemeOf(theme) {
  return mergeThemeLayers(
    [
      {
        origin: `theme:${theme?.theme ?? "base"}`,
        layer: designLayer("theme", theme),
      },
    ],
    SHIPPED_BASE,
    {
      name: typeof theme?.theme === "string" ? theme.theme : "base",
      version: typeof theme?.version === "string" ? theme.version : null,
    },
  );
}

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isEffective = (theme) =>
  isObject(theme.light) &&
  isObject(theme.dark) &&
  isObject(theme.light.roles) &&
  isObject(theme.dark.roles);
/** DG-549 part 2: whether `theme` is an effective theme (theme-resolution.mjs), not resolved values. */
export const isEffectiveTheme = (theme) =>
  isObject(theme) && isEffective(theme);
const isResolved = (theme) =>
  typeof theme.name === "string" &&
  isObject(theme.light) &&
  isObject(theme.dark) &&
  !isObject(theme.light.roles);

const CORPORATE_EFFECTIVE = effectiveThemeOf(CORPORATE_THEME);
const CORPORATE_ROOT = emitThemeRoot(CORPORATE_EFFECTIVE);

/**
 * DG-549: the typefaces a root carries, each family with its files, deep frozen; null when
 * there are none (a theme without typefaces resolves exactly as before).
 */
function freezeTypefaces(typefaces) {
  if (!isObject(typefaces)) return null;
  const out = {};
  for (const [family, face] of Object.entries(typefaces)) {
    if (!isObject(face) || !Array.isArray(face.files) || !face.files.length)
      continue;
    out[family] = Object.freeze({
      ...(typeof face.source === "string" ? { source: face.source } : {}),
      ...(typeof face.licence === "string" ? { licence: face.licence } : {}),
      files: Object.freeze(
        face.files.map((file) =>
          Object.freeze({
            file: file.file,
            weight: file.weight,
            style: file.style,
          }),
        ),
      ),
    });
  }
  return Object.keys(out).length ? Object.freeze(out) : null;
}

/** Deep frozen `value` (a plain JSON tree). */
const deepFreeze = (value) => {
  if (isObject(value))
    for (const item of Object.values(value)) deepFreeze(item);
  return Object.freeze(value);
};

/** DG-550: the diagram look a root carries, each lens a valid look; null when there is none. */
function freezeLook(look) {
  if (!isObject(look)) return null;
  const out = {};
  for (const lens of DIAGRAM_LOOK_LENSES)
    if (isObject(look[lens]) && !diagramLookIssues(look[lens]).length)
      out[lens] = structuredClone(look[lens]);
  return Object.keys(out).length ? deepFreeze(out) : null;
}

function freezeResolved(name, light, dark, typefaces = null, look = null) {
  const faces = freezeTypefaces(typefaces);
  const diagramLook = freezeLook(look);
  return Object.freeze({
    name,
    light: Object.freeze(light),
    dark: Object.freeze(dark),
    ...(faces ? { typefaces: faces } : {}),
    ...(diagramLook ? { diagramLook } : {}),
  });
}

/** What a root carries for an effective theme: the emitter's output plus its departures. */
function resolveEffective(effective) {
  const root = emitThemeRoot(effective);
  const name = root.attributes["data-atlas-theme"];
  const out = {};
  for (const scheme of SCHEMES) {
    const properties = { ...root[scheme].properties };
    const corporate = CORPORATE_ROOT[scheme].properties;
    const origin = effective.origin?.[scheme] ?? {};
    const corporateOrigin = CORPORATE_EFFECTIVE.origin[scheme];
    for (const group of DELTA_GROUPS)
      for (const role of Object.keys(EXTENSION_DEFAULTS[group] ?? {})) {
        const property = brandProperty(group, role);
        const value = properties[property];
        if (typeof value !== "string") continue;
        const key = `${group}.${role}`;
        const from = origin[key];
        if (
          value === corporate[property] &&
          (from === undefined || from === corporateOrigin[key])
        )
          continue;
        // An unwritten diagram default is not a choice (see the header).
        if (group === "diagram" && from === undefined) continue;
        properties[deltaProperty(group, role)] = value;
      }
    out[scheme] = properties;
  }
  return freezeResolved(
    name,
    out.light,
    out.dark,
    effective.typefaces,
    effective.diagramLook,
  );
}

const CORPORATE_RESOLVED = resolveEffective(CORPORATE_EFFECTIVE);
const sameValues = (a, b) => {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  );
};
/** The corporate theme is the default however it arrived: no key, no root of its own. */
const canonical = (resolved) =>
  !resolved.typefaces &&
  // DG-550: an edition's base look reaches every theme, the default included.
  JSON.stringify(resolved.diagramLook ?? null) ===
    JSON.stringify(CORPORATE_RESOLVED.diagramLook ?? null) &&
  resolved.name === CORPORATE_RESOLVED.name &&
  SCHEMES.every((scheme) =>
    sameValues(resolved[scheme], CORPORATE_RESOLVED[scheme]),
  )
    ? CORPORATE_RESOLVED
    : resolved;
const cache = new WeakMap();
const rootCache = new WeakMap();

const FAMILY = /^[A-Za-z0-9 -]{1,80}$/;
const FONT_FILE = /^sha256:[0-9a-f]{64}$/;
const WEIGHTS = new Set([100, 200, 300, 400, 500, 600, 700, 800, 900]);
const STYLES = new Set(["normal", "italic"]);
/** DG-550: the closed shape of a resolved theme's `diagramLook`. */
function validateLook(look, bad) {
  if (!isObject(look) || !Object.keys(look).length) throw bad("diagramLook");
  for (const [lens, value] of Object.entries(look))
    if (!DIAGRAM_LOOK_LENSES.includes(lens) || diagramLookIssues(value).length)
      throw bad(`diagramLook ${lens}`);
}

/** DG-549: the closed shape of a resolved theme's `typefaces`. */
function validateTypefaces(typefaces, bad) {
  if (!isObject(typefaces)) throw bad("typefaces");
  const families = Object.entries(typefaces);
  if (families.length < 1 || families.length > 16) throw bad("typefaces");
  for (const [family, face] of families) {
    if (!FAMILY.test(family) || !isObject(face)) throw bad("typeface");
    if (
      Object.keys(face).some(
        (key) => !["source", "licence", "files"].includes(key),
      )
    )
      throw bad("typeface");
    for (const [key, limit] of [
      ["source", 300],
      ["licence", 2000],
    ])
      if (
        face[key] !== undefined &&
        (typeof face[key] !== "string" || face[key].length > limit)
      )
        throw bad(`typeface ${key}`);
    if (
      !Array.isArray(face.files) ||
      face.files.length < 1 ||
      face.files.length > 16
    )
      throw bad("typeface files");
    for (const file of face.files)
      if (
        !isObject(file) ||
        Object.keys(file).some(
          (key) => !["file", "weight", "style"].includes(key),
        ) ||
        typeof file.file !== "string" ||
        !FONT_FILE.test(file.file) ||
        !WEIGHTS.has(file.weight) ||
        !STYLES.has(file.style)
      )
        throw bad("typeface file");
  }
}

/**
 * Throws unless `value` is a `ResolvedContentTheme`: a theme name and, per scheme, only the
 * emitter's property names (or their departures) with values the emitter could have written
 * (`emittedValueAllowed`). What a published file may carry; arbitrary CSS cannot enter through it.
 */
export function validateResolvedContentTheme(value) {
  const bad = (why) => new Error(`Invalid published content theme: ${why}.`);
  if (!isObject(value)) throw bad("not an object");
  if (
    Object.keys(value).some(
      (key) =>
        !["name", "light", "dark", "typefaces", "diagramLook"].includes(key),
    )
  )
    throw bad("unknown key");
  if (value.typefaces !== undefined) validateTypefaces(value.typefaces, bad);
  if (value.diagramLook !== undefined) validateLook(value.diagramLook, bad);
  if (typeof value.name !== "string" || !NAME.test(value.name))
    throw bad("name");
  const allowed = themePropertyNames();
  const deltas = new Set(
    DELTA_GROUPS.flatMap((group) =>
      Object.keys(EXTENSION_DEFAULTS[group] ?? {}).map((role) =>
        deltaProperty(group, role),
      ),
    ),
  );
  for (const scheme of SCHEMES) {
    if (!isObject(value[scheme])) throw bad(scheme);
    for (const [name, text] of Object.entries(value[scheme])) {
      if (!allowed.has(name) && !deltas.has(name))
        throw bad(`property ${name}`);
      if (typeof text !== "string" || text.length > MAX_PROPERTY_VALUE)
        throw bad(`value of ${name}`);
      if (!emittedValueAllowed(name, text, scheme))
        throw bad(`value of ${name}`);
    }
  }
}

/**
 * The frozen `{ name, light, dark }` of `theme`. No theme, the shipped base under any of its names,
 * or anything unreadable is the corporate theme: what no theme means.
 */
export function resolveContentTheme(theme) {
  if (!isObject(theme)) return CORPORATE_RESOLVED;
  if (cache.has(theme)) return cache.get(theme);
  let resolved = CORPORATE_RESOLVED;
  if (theme === CONTENT_THEME) {
    // The default, without re-emitting it.
  } else if (isEffective(theme)) {
    if (!BASE_ALIASES.includes(theme.name)) resolved = resolveEffective(theme);
    else {
      // Base historically draws through the corporate fallback. Keep every existing role
      // unchanged; carry only the new authored sidebar roles through that compatibility seam.
      const effective = resolveEffective(theme);
      const schemes = {};
      for (const scheme of SCHEMES) {
        const properties = { ...CORPORATE_RESOLVED[scheme] };
        for (const role of Object.keys(DOCUMENT_SIDEBAR_ROLES)) {
          const from = theme.origin?.[scheme]?.[`document.${role}`];
          if (
            from === "content" ||
            (typeof from === "string" && from.startsWith("design:"))
          ) {
            const property = brandProperty("document", role);
            properties[property] = effective[scheme][property];
          }
        }
        schemes[scheme] = properties;
      }
      resolved = freezeResolved(
        CORPORATE_RESOLVED.name,
        schemes.light,
        schemes.dark,
      );
    }
  } else if (isResolved(theme)) {
    try {
      validateResolvedContentTheme(theme);
      resolved = freezeResolved(
        theme.name,
        { ...theme.light },
        { ...theme.dark },
        theme.typefaces ?? null,
        theme.diagramLook ?? null,
      );
    } catch {
      resolved = CORPORATE_RESOLVED;
    }
  } else if (typeof theme.theme === "string") {
    if (!BASE_ALIASES.includes(theme.theme))
      resolved = resolveEffective(effectiveThemeOf(theme));
  }
  resolved = canonical(resolved);
  cache.set(theme, resolved);
  return resolved;
}

/**
 * The attribute and inline style a content root carries for `theme` in `scheme` (`light`, or
 * `dark` on a dark screen; print and PDF always take `light`).
 */
export function contentThemeRoot(scheme, theme = CONTENT_THEME) {
  const resolved = resolveContentTheme(theme);
  let entry = rootCache.get(resolved);
  if (!entry) {
    entry = {};
    for (const name of SCHEMES)
      entry[name] = Object.freeze({
        "data-atlas-theme": resolved.name,
        style: Object.freeze({ ...resolved[name] }),
      });
    rootCache.set(resolved, entry);
  }
  return entry[scheme === "dark" ? "dark" : "light"];
}

/** A stable short key of what `theme` paints; "" for the corporate theme. */
export function contentThemeKey(theme) {
  const resolved = resolveContentTheme(theme);
  if (resolved === CORPORATE_RESOLVED) return "";
  let hash = 5381;
  const text = JSON.stringify([
    resolved.light,
    resolved.dark,
    ...(resolved.typefaces || resolved.diagramLook
      ? [resolved.typefaces ?? null]
      : []),
    ...(resolved.diagramLook ? [resolved.diagramLook] : []),
  ]);
  for (let i = 0; i < text.length; i += 1)
    hash = (Math.imul(hash, 33) ^ text.charCodeAt(i)) >>> 0;
  return `${resolved.name}.${hash.toString(36)}`;
}

/**
 * DG-550: the diagram look `theme` carries, `{ technical?, visual? }` (each a partial style
 * profile, src/spec/theme-diagram-look.mjs); null when it carries none, as under corporate.
 */
export function diagramLookOf(theme) {
  return resolveContentTheme(theme).diagramLook ?? null;
}

/** The seven `illustration` roles of `theme` for `scheme`, as the emitter wrote them. */
export function illustrationRoles(scheme, theme) {
  const resolved = resolveContentTheme(theme);
  const values = resolved[scheme === "dark" ? "dark" : "light"];
  return Object.fromEntries(
    Object.keys(EXTENSION_DEFAULTS.illustration).map((role) => [
      role,
      values[brandProperty("illustration", role)] ??
        CORPORATE_RESOLVED[scheme === "dark" ? "dark" : "light"][
          brandProperty("illustration", role)
        ],
    ]),
  );
}

/** The `illustration` roles where `theme` departs from the corporate theme: `{}` under corporate. */
export function illustrationDelta(scheme, theme) {
  const resolved = resolveContentTheme(theme);
  const values = resolved[scheme === "dark" ? "dark" : "light"];
  const out = {};
  for (const role of Object.keys(EXTENSION_DEFAULTS.illustration)) {
    const value = values[deltaProperty("illustration", role)];
    if (typeof value === "string") out[role] = value;
  }
  return out;
}
