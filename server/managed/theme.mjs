// DG-320 (RS-27 concept §3.1): validation of a stored theme. The schema (theme-schema.mjs,
// published as schema/theme.v1.json) fixes the shape; this module rewrites its diagnostics as
// plain sentences and checks what a schema cannot: the reserved theme names (`base` and the
// active organization pack's) and the `extends` chain (base, or one stored theme that extends
// base: depth at most 2). Resolution (merging the layers into values) is DG-321's.
import { parseDocument, stringify } from "yaml";
import { COLOUR_GROUPS } from "../../src/themes/extension-defaults.mjs";
import {
  DIAGRAM_LOOK_LENSES,
  DIAGRAM_LOOK_RULES,
} from "../../src/spec/theme-diagram-look.mjs";
import schema, {
  THEME_TOKEN_CONTRACT,
  THEME_TOKEN_NAMES,
} from "./theme-schema.mjs";
import { createSchemaCheck, isObject } from "./schema-check.mjs";
import { fillWording, packReservedThemeNames } from "./organization.mjs";
import { yamlWriteProblem } from "./safe-yaml.mjs";

export const THEME_SCHEMA = schema;
/** The shipped base theme's name; no stored theme may take it. */
export const BASE_THEME = "base";

/**
 * Names no stored theme may take, each with the sentence that refuses it: the base theme's, and
 * the names the organization pack reserves in `theme.reservedNames` (the shipped theme family
 * its base theme is drawn from). `reserved` exists for tests.
 */
export function reservedThemeNames(reserved = packReservedThemeNames) {
  const names = {
    [BASE_THEME]:
      "base is the shipped theme's name; a stored theme needs another name.",
  };
  for (const name of reserved)
    if (!Object.hasOwn(names, name))
      names[name] = fillWording(
        "{name} is the name of the shipped {organization} theme; a stored theme needs another name.",
        { name },
      );
  return Object.freeze(names);
}

/**
 * The active pack's reserved theme names (see reservedThemeNames). The database checks only
 * `base` (content_theme_publications.theme_name; migration 081 also named one organization's
 * theme family, a later migration relaxed that), so the pack's names are enforced here.
 */
export const RESERVED_THEME_NAMES = reservedThemeNames();
/** `extends` depth: a stored theme extends base (1) or a theme that extends base (2). */
export const MAX_THEME_DEPTH = 2;
export const MAX_THEME_LENGTH = 256 * 1024;
const MAX_DIAGNOSTICS = 50;

const check = createSchemaCheck(schema, "theme-schema");
const COLOURS = new Set(COLOUR_GROUPS);
const COLOUR_FORMS =
  "a colour (#RRGGBB, oklch(), rgb(), hsl() or var(--token)), or a light and a dark colour";

const segments = (path) =>
  path
    .split("/")
    .slice(1)
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));

const roleList = (group) =>
  Object.keys(schema.properties[group]?.properties ?? {}).join(", ");

/**
 * The plain sentence for one schema diagnostic of a theme-shaped value, `parts` its path below
 * the theme groups (a document design passes its path below `overrides`); `owner` names what
 * may override, for the message. Null when no plain sentence fits.
 */
export function plainThemeMessage(
  diagnostic,
  parts,
  { owner = "A theme" } = {},
) {
  const [group, second, third] = parts;
  const { keyword } = diagnostic;
  if (group === "tokens") {
    if (parts.length === 2 && keyword === "additionalProperties")
      return `tokens takes the schemes light and dark only; ${second} is not a scheme.`;
    if (parts.length === 3 && keyword === "propertyNames")
      return `${third} is not a base token. ${owner} may override only the ${THEME_TOKEN_NAMES.length} tokens of ${THEME_TOKEN_CONTRACT}, and ${third} is not one of them.`;
    if (parts.length === 3)
      return `The ${second} value of ${third} must be a CSS value of at most 200 characters, without ; { } < > or a backslash.`;
  }
  if (group === "diagram" && DIAGRAM_LOOK_LENSES.includes(second))
    return plainLookMessage(keyword, parts);
  if (COLOURS.has(group)) {
    if (parts.length === 2 && keyword === "additionalProperties")
      return `${second} is not a ${group} role. The ${group} roles are ${roleList(group)}.`;
    if (parts.length >= 2) return `${group}.${second} must be ${COLOUR_FORMS}.`;
  }
  if ((group === "fonts" || group === "logos") && parts.length === 2) {
    if (keyword === "additionalProperties")
      return `${second} is not a ${group} entry. The ${group} entries are ${roleList(group)}.`;
    return group === "fonts"
      ? `fonts.${second} must be a font family name of letters, digits, spaces and hyphens.`
      : `logos.${second} must name an artwork piece (lowercase letters, digits and hyphens).`;
  }
  if (group === "artwork" && parts.length === 2 && keyword === "propertyNames")
    return `${second} is not a valid artwork name: use lowercase letters, digits and hyphens.`;
  if (group === "typefaces") return plainTypefaceMessage(diagnostic, parts);
  return null;
}

/**
 * DG-550: the plain sentence for a schema diagnostic under `diagram.technical` or
 * `diagram.visual`, a diagram look: what the field takes, or which fields the object holds.
 */
function plainLookMessage(keyword, parts) {
  const [, lens, ...rest] = parts;
  let rule = DIAGRAM_LOOK_RULES;
  let depth = 0;
  for (const key of rest) {
    const next = rule.fields?.[key];
    if (!next) break;
    rule = next;
    depth += 1;
  }
  const at = ["diagram", lens, ...rest.slice(0, depth)].join(".");
  const fields = (r) => Object.keys(r.fields).join(", ");
  if (rule.fields) {
    if (depth < rest.length || keyword === "additionalProperties")
      return `${at} takes ${fields(rule)}${depth < rest.length ? `; ${rest[depth]} is not one of them` : ""}. A diagram look changes only how a diagram is drawn, not what a style profile means.`;
    return `${at} holds one or more of ${fields(rule)}.`;
  }
  if (rule === "color")
    return `${at} must be a colour: #hex, var(--token), none, transparent or currentColor.`;
  if (rule === "boolean") return `${at} must be true or false.`;
  if (rule.enum) return `${at} must be one of ${rule.enum.join(", ")}.`;
  return `${at} must be a number from ${rule.min} to ${rule.max}.`;
}

/** DG-549: the plain sentence for a schema diagnostic under `typefaces`, or null. */
function plainTypefaceMessage({ keyword }, parts) {
  const [, family, field, index, key] = parts;
  if (parts.length === 1)
    return keyword === "maxProperties"
      ? "typefaces holds at most 16 families."
      : "typefaces is a map of font families, each with its files (and, if you like, its source and licence).";
  if (parts.length === 2 && keyword === "propertyNames")
    return `${family} is not a valid font family name: use letters, digits, spaces and hyphens, at most 80 characters.`;
  if (parts.length === 2)
    return keyword === "required"
      ? `typefaces.${family} needs at least one file.`
      : `typefaces.${family} is a family with files (and optionally source and licence), or null to retire it.`;
  if (parts.length === 3 && keyword === "required")
    return `typefaces.${family} needs at least one file.`;
  if (field === "source")
    return `typefaces.${family}.source says where the font comes from, in at most 300 characters.`;
  if (field === "licence")
    return `typefaces.${family}.licence is the licence's text or a link to it, in at most 2000 characters.`;
  if (field === "files" && parts.length === 3)
    return `typefaces.${family}.files lists 1 to 16 files, each with file, weight and style.`;
  if (field === "files" && key === "file")
    return `typefaces.${family}.files.${index}.file names a stored font as sha256: and 64 hex digits.`;
  if (field === "files" && key === "weight")
    return `typefaces.${family}.files.${index}.weight is one of 100, 200, 300, 400, 500, 600, 700, 800 or 900.`;
  if (field === "files" && key === "style")
    return `typefaces.${family}.files.${index}.style is normal or italic.`;
  if (field === "files")
    return `typefaces.${family}.files.${index} takes file, weight and style.`;
  if (parts.length === 3 && keyword === "additionalProperties")
    return `typefaces.${family} takes source, licence and files only; ${field} is not one of them.`;
  return null;
}

/** DG-549: a family's files differ in weight or style; the second of a pair is the problem. */
export function checkTypefaceFiles(theme) {
  const out = [];
  const typefaces = theme?.typefaces;
  if (!isObject(typefaces)) return out;
  for (const [family, face] of Object.entries(typefaces)) {
    if (!isObject(face) || !Array.isArray(face.files)) continue;
    const seen = new Set();
    face.files.forEach((file, index) => {
      const key = `${file?.weight} ${file?.style}`;
      if (seen.has(key))
        out.push(
          problem(
            "uniqueItems",
            `/typefaces/${family.replace(/~/g, "~0").replace(/\//g, "~1")}/files/${index}`,
            `typefaces.${family} has two files of weight ${file.weight}, ${file.style}. A family holds one file per weight and style.`,
          ),
        );
      seen.add(key);
    });
  }
  return out;
}

function plainMessage(diagnostic) {
  const parts = segments(diagnostic.path);
  if (parts.length === 1 && diagnostic.keyword === "additionalProperties")
    return `${parts[0]} is not part of a theme. A theme holds colours only under tokens (light, dark) or an extension group (${COLOUR_GROUPS.join(", ")}); fonts, logos, artwork and typefaces have their own groups.`;
  if (parts.length === 1 && diagnostic.keyword === "required")
    return `A theme needs ${parts[0]}.`;
  return (
    plainThemeMessage(diagnostic, parts) ??
    `${parts.join(".") || "The theme"}: ${diagnostic.message}`
  );
}

const problem = (keyword, path, message) => ({
  code: "theme-schema",
  severity: "error",
  keyword,
  path,
  message,
});

/**
 * The `extends` problems of `theme`. `lookup(name)` returns the stored theme of that name (its
 * manifest) or null; without it only the theme's own names are checked.
 */
export function checkThemeChain(theme, lookup) {
  const out = [];
  if (!isObject(theme)) return out;
  if (
    typeof theme.theme === "string" &&
    Object.hasOwn(RESERVED_THEME_NAMES, theme.theme)
  )
    out.push(problem("reserved", "/theme", RESERVED_THEME_NAMES[theme.theme]));
  const parent = theme.extends;
  if (typeof parent !== "string" || parent === BASE_THEME) return out;
  if (parent === theme.theme) {
    out.push(problem("extends", "/extends", "A theme cannot extend itself."));
    return out;
  }
  if (typeof lookup !== "function") return out;
  const found = lookup(parent);
  if (!isObject(found))
    out.push(
      problem(
        "extends",
        "/extends",
        `${theme.theme} extends ${parent}, which is not a readable theme.`,
      ),
    );
  else if (found.extends !== BASE_THEME)
    out.push(
      problem(
        "extends",
        "/extends",
        `${theme.theme} extends ${parent}, which itself extends ${found.extends}. A theme extends base or a theme that extends base: at most ${MAX_THEME_DEPTH} levels.`,
      ),
    );
  return out;
}

/** The diagnostics of a parsed theme; an empty list means valid. */
export function validateTheme(value, { lookup } = {}) {
  const out = [];
  try {
    if (!isObject(value))
      out.push(problem("type", "", "A theme is a YAML mapping."));
    else {
      for (const diagnostic of check(value))
        out.push({ ...diagnostic, message: plainMessage(diagnostic) });
      if (!out.length) out.push(...checkTypefaceFiles(value));
      if (!out.length) out.push(...checkThemeChain(value, lookup));
    }
  } catch (error) {
    out.push(
      problem(
        "internal",
        "",
        `The theme could not be checked: ${error?.message ?? error}`,
      ),
    );
  }
  return out.slice(0, MAX_DIAGNOSTICS);
}

/**
 * Parses YAML text into a plain value, or a `{ diagnostics }` refusal (shared by the design kinds).
 * DG-443: the text is held to the YAML write bounds (safe-yaml.mjs `yamlWriteProblem`) before it
 * is parsed; a stored text past one (stored before DG-64) is refused with the bound's sentence.
 */
export function parseDesignYaml(text, { code, what, limit }) {
  const refuse = (message) => ({
    value: null,
    diagnostics: [{ code, severity: "error", path: "", message }],
  });
  if (typeof text !== "string") return refuse(`The ${what} is not text.`);
  if (text.length > limit)
    return refuse(`The ${what} is longer than ${limit} characters.`);
  const bound = yamlWriteProblem(text);
  if (bound !== null) return refuse(bound.message);
  try {
    const document = parseDocument(text, {
      uniqueKeys: true,
      prettyErrors: true,
    });
    if (document.errors.length)
      return refuse(document.errors[0].message.split("\n")[0]);
    return { value: document.toJS({ maxAliasCount: 100 }), diagnostics: [] };
  } catch (error) {
    return refuse(String(error?.message ?? error).split("\n")[0]);
  }
}

/** Parses and validates a theme's YAML text. */
export function parseTheme(text, options) {
  const parsed = parseDesignYaml(text, {
    code: "theme-yaml",
    what: "theme",
    limit: MAX_THEME_LENGTH,
  });
  if (parsed.diagnostics.length)
    return { manifest: null, diagnostics: parsed.diagnostics };
  const diagnostics = validateTheme(parsed.value, options);
  return { manifest: diagnostics.length ? null : parsed.value, diagnostics };
}

/**
 * DG-327: the `theme:` name a stored theme's text declares, valid or not (a draft may be
 * unfinished), or null when the text is not YAML or names none. The new-theme draft refuses a
 * name any live theme document's text already declares.
 */
export function declaredThemeName(text) {
  const { value } = parseDesignYaml(text, {
    code: "theme-yaml",
    what: "theme",
    limit: MAX_THEME_LENGTH,
  });
  return isObject(value) && typeof value.theme === "string"
    ? value.theme
    : null;
}

/**
 * DG-327: the exact text of a new theme's draft: its name, the first version, the shipped base
 * as its parent and its label; everything else is inherited from base until its author sets it.
 */
export function newThemeText({ name, label, extendsTheme = BASE_THEME }) {
  // DG-611-c: `extendsTheme` the theme a design system started from another one builds on.
  return `theme: ${name}\nversion: 1.0.0\nextends: ${stringify(extendsTheme, { lineWidth: 0 }).trimEnd()}\nlabel: ${stringify(label, { lineWidth: 0 }).trimEnd()}\n`;
}
