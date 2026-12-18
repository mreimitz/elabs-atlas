/**
 * DG-321 (RS-27 concept §3.2; owner decision H11): the CSS of a content root. Pure and React
 * free. Given an effective theme (src/spec/theme-resolution.mjs `resolveTheme(...).effective`),
 * it gives what a renderer sets on its content root (a story stage, a document page, a diagram
 * root, an illustration root): the attribute `data-atlas-theme` and, per scheme, the inline
 * custom properties.
 *
 * - Base tokens a layer overrode, under their brand-ui names (`THEME_TOKEN_NAMES`, the contract of
 *   the generated base token table). Tokens nobody overrode are left to the page's own theme.
 * - Every extension colour role and both fonts as `--atlas-brand-<group>-<role>` (the existing
 *   `--atlas-brand-*` prefix; brand-ui's `--brand-*` is brand-ui's). They are emitted whether or
 *   not a layer wrote them, since no stylesheet defines them. Logos and artwork are pictures, not
 *   CSS values, and are not emitted.
 * - DG-549: per font role whose family has files in the theme's `typefaces`,
 *   `--atlas-typeface-<role>`: the family's private name (src/spec/theme-typefaces.mjs), then the
 *   shipped base font of the role, which draws when the file does not load. A surface puts it
 *   before the font it draws today; nothing else names it.
 * - Light and dark separately: the content root takes the page's scheme on screen and light in
 *   print and PDF; inline properties hold one scheme, so the renderer sets the scheme it shows.
 *   A nested dark band inside light content (a dark slide, a dark document band; concept §3.2)
 *   gets `emitThemeRoot(...).dark` on its own element, so its subtree reads the dark values.
 *
 * Scoped, never global (H11): nothing here names `:root`, `html`, `body` or `data-theme`, and no
 * output is a selector or a rule, so the app shell stays on the shipped base. Every name is checked
 * against `themePropertyNames()`, and every value against an allow grammar; anything else is left
 * out and reported in `rejected` (`unsafe-value`):
 * - a colour role or base token: the theme schema's colour grammar (`COLOUR_PATTERN` of
 *   server/managed/theme-schema.mjs, copied as `COLOUR`; a test keeps them equal), or the shipped
 *   base value of a token in that scheme verbatim (shipped data, such as `color-mix(...)`);
 * - a base token also: a plain number or length (`8`, `1.5`, `0.25rem`), for the non-colour tokens;
 * - a font: one family name (`FONT_FAMILY`, the schema's font grammar), always quoted, or the
 *   shipped base font stack verbatim;
 * - a typeface: one private name (`TYPEFACE_NAME`), always quoted, then a shipped base font stack
 *   verbatim.
 * So no `url(`, quote, comment, `;`, brace or angle bracket reaches the output.
 *
 * Exports
 * - `themePropertyNames()` the names the emitter may write, as a Set.
 * - `brandProperty(group, role)` `--atlas-brand-<group>-<role>`.
 * - `themeRootProperties(effective, scheme)` `{ properties: [[name, value]], rejected }`.
 * - `themeRootStyle(effective, scheme)` the `style` attribute text.
 * - `emitThemeRoot(effective)` `{ attributes: { "data-atlas-theme" }, light, dark }`, each scheme
 *   `{ properties: { name: value }, style, rejected }`.
 */
import table, { baseSchemes } from "../themes/base-theme-data.mjs";
import {
  COLOUR_GROUPS,
  EXTENSION_DEFAULTS,
} from "../themes/extension-defaults.mjs";
import {
  roleTypefaces,
  TYPEFACE_NAME,
  TYPEFACE_ROLES,
  typefaceProperty,
} from "./theme-typefaces.mjs";

const SCHEMES = ["light", "dark"];
const TOKEN_NAMES = Object.freeze(
  Object.keys(table.schemes[baseSchemes.light].tokens),
);
const TOKEN_SET = new Set(TOKEN_NAMES);
const EMITTED_GROUPS = [...COLOUR_GROUPS, "fonts"];
/** The theme schema's colour grammar (server/managed/theme-schema.mjs `COLOUR_PATTERN`). */
export const COLOUR =
  "^(?:#(?:[0-9A-Fa-f]{3,4}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})|(?:oklch|oklab|rgb|rgba|hsl|hsla)\\([0-9A-Za-z .,%/+-]{1,80}\\)|var\\(--[a-z0-9-]{1,80}\\))$";
const COLOUR_VALUE = new RegExp(COLOUR);
const LENGTH = /^-?(?:[0-9]{1,6}|[0-9]{0,6}\.[0-9]{1,6})(?:px|rem|em|%)?$/;
const FONT_FAMILY = /^[A-Za-z0-9 -]+$/;
const SHIPPED = Object.fromEntries(
  SCHEMES.map((scheme) => [
    scheme,
    new Set(Object.values(table.schemes[baseSchemes[scheme]].tokens)),
  ]),
);
const NAME = /^[a-z][a-z0-9-]*$/;

/** `--atlas-brand-<group>-<role>`. */
export const brandProperty = (group, role) => `--atlas-brand-${group}-${role}`;

const ALLOWED = new Set([
  ...TOKEN_NAMES,
  ...EMITTED_GROUPS.flatMap((group) =>
    Object.keys(EXTENSION_DEFAULTS[group] ?? {}).map((role) =>
      brandProperty(group, role),
    ),
  ),
  ...TYPEFACE_ROLES.map(typefaceProperty),
]);

/** The custom property names the emitter may write: the base tokens and the extension roles. */
export function themePropertyNames() {
  return new Set(ALLOWED);
}

/** The shipped base font stacks (`--font-display`, `--font-sans`), written as they ship. */
const SHIPPED_FONTS = new Set(
  SCHEMES.flatMap((scheme) =>
    ["--font-display", "--font-sans"].map(
      (name) => table.schemes[baseSchemes[scheme]].atlas?.[name],
    ),
  ).filter((value) => typeof value === "string"),
);
const isFont = (text) => FONT_FAMILY.test(text) || SHIPPED_FONTS.has(text);
/**
 * DG-549 part 2: the shipped stack a typeface role falls back to in `scheme` when its file does not
 * load (the base font, as `usableTypefaces` falls back), so a surface never reaches the family's
 * bare name, which the browser does not hold.
 */
const TYPEFACE_FALLBACK_TOKEN = {
  display: "--font-display",
  body: "--font-sans",
};
const typefaceFallback = (role, scheme) =>
  table.schemes[baseSchemes[scheme]].atlas?.[TYPEFACE_FALLBACK_TOKEN[role]];

/** Whether `value` may be written for a colour role (`token` false) or a base token. */
const safeValue = (value, scheme, token) =>
  COLOUR_VALUE.test(value) ||
  SHIPPED[scheme].has(value) ||
  (token && LENGTH.test(value));

/**
 * Whether `text` is a value the emitter could have written for property `name` under `scheme`:
 * what a stored copy of its output (`validateResolvedContentTheme`) is held to. A font is a family
 * name in the quotes the emitter adds, or a shipped stack; a base token follows `safeValue`, and
 * every other property (a colour role, a departure) follows it as a colour role.
 */
export function emittedValueAllowed(name, text, scheme) {
  if (!SCHEMES.includes(scheme) || typeof text !== "string") return false;
  if (name.startsWith("--atlas-typeface-")) {
    const [, face, stack] = /^"([^"]*)", (.+)$/.exec(text) ?? [];
    return (
      face !== undefined && TYPEFACE_NAME.test(face) && SHIPPED_FONTS.has(stack)
    );
  }
  if (name.startsWith("--atlas-brand-fonts-")) {
    if (SHIPPED_FONTS.has(text)) return true;
    const family = /^"([^"]*)"$/.exec(text)?.[1];
    return family !== undefined && FONT_FAMILY.test(family);
  }
  return safeValue(text, scheme, TOKEN_SET.has(name));
}

/**
 * The inline custom properties of `effective` for `scheme` (`light` or `dark`), in order:
 * overridden base tokens in contract order, then the extension roles group by group.
 */
export function themeRootProperties(effective, scheme) {
  const properties = [];
  const rejected = [];
  const values = effective?.[scheme];
  if (!SCHEMES.includes(scheme) || !values) return { properties, rejected };
  const push = (name, value, check) => {
    if (!ALLOWED.has(name) || typeof value !== "string" || !value.trim()) {
      if (value !== null && value !== undefined)
        rejected.push({ name, reason: "unknown-or-empty" });
      return;
    }
    const text = value.trim();
    if (!check(text)) {
      rejected.push({ name, reason: "unsafe-value" });
      return;
    }
    const quote = check === isFont && FONT_FAMILY.test(text);
    properties.push([name, quote ? `"${text}"` : text]);
  };
  const isToken = (text) => safeValue(text, scheme, true);
  const isRole = (text) => safeValue(text, scheme, false);
  const overridden = effective.origin?.[scheme] ?? {};
  for (const token of TOKEN_NAMES)
    if (Object.hasOwn(overridden, token) && TOKEN_SET.has(token))
      push(token, values.tokens?.[token], isToken);
  for (const group of COLOUR_GROUPS)
    for (const role of Object.keys(EXTENSION_DEFAULTS[group] ?? {}))
      push(
        brandProperty(group, role),
        values.roles?.[`${group}.${role}`],
        isRole,
      );
  for (const role of Object.keys(EXTENSION_DEFAULTS.fonts ?? {})) {
    push(brandProperty("fonts", role), effective.fonts?.[role], isFont);
  }
  // DG-549: a role whose family has files draws through its private name (theme-typefaces.mjs).
  // The value ends with the base font, which draws when the file does not load.
  for (const [role, face] of roleTypefaces(effective)) {
    const fallback = typefaceFallback(role, scheme);
    if (typeof fallback === "string" && SHIPPED_FONTS.has(fallback))
      properties.push([typefaceProperty(role), `"${face}", ${fallback}`]);
  }
  return { properties, rejected };
}

/** The `style` attribute text of `effective` for `scheme`. */
export function themeRootStyle(effective, scheme) {
  return themeRootProperties(effective, scheme)
    .properties.map(([name, value]) => `${name}: ${value}`)
    .join("; ");
}

/**
 * What a content root carries for `effective`: `{ attributes: { "data-atlas-theme" }, light,
 * dark }`, each scheme `{ properties, style, rejected }` (`properties` an object in emission
 * order). The theme name falls back to `base` when it is not a theme name.
 */
export function emitThemeRoot(effective) {
  const name =
    typeof effective?.name === "string" && NAME.test(effective.name)
      ? effective.name
      : "base";
  const out = { attributes: { "data-atlas-theme": name } };
  for (const scheme of SCHEMES) {
    const { properties, rejected } = themeRootProperties(effective, scheme);
    out[scheme] = {
      properties: Object.fromEntries(properties),
      style: properties.map(([n, v]) => `${n}: ${v}`).join("; "),
      rejected,
    };
  }
  return out;
}
