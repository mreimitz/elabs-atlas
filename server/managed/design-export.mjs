/**
 * DG-TBD (RS-50 exports, after DG-607's DESIGN.md): a design system as CSS variables, as design
 * tokens JSON and as a brand pack archive. Pure: no I/O, no clock, no network. Every writer
 * starts from the same `DesignSystem` body (`systemDetail`, design-systems.mjs) and reads it
 * through design-md.mjs `designMdData`, so the four exports name the same roles, families and
 * steps with the same caps.
 *
 * Formats (`DESIGN_EXPORT_FORMATS`, the `format` of GET /api/v1/design-systems/{system}/export
 * and of the MCP `design` verb `read` `part`):
 *
 * - `design-md`: DESIGN.md (design-md.mjs), unchanged.
 * - `css`: `design-system.css`. Light values on `:root`; the dark values under
 *   `@media (prefers-color-scheme: dark)` (unless the page sets `data-theme="light"`) and under
 *   `:root[data-theme="dark"]`. Variables: `--color-<role>` per colour role, `--font-<use>` per
 *   family, `--type-<surface>-<step>-size`, `-leading` and `-weight` per type step. A name is the
 *   role, use, surface or step in lower case with every other run of characters as one `-`; a
 *   name already taken gets `-2`, `-3`. A role with no value in a mode is left out of that mode
 *   (a missing dark value falls back to the light one). Family names are CSS strings (a CSS
 *   generic family such as `system-ui` stays a keyword); text from people appears only in
 *   strings and comments, escaped so it cannot end either.
 * - `tokens-json`: `design.tokens.json` in the Design Tokens Community Group format (the
 *   2025.10 report): groups, `$type`, `$value`, `$description`, `$extensions`.
 *   - `color.light.<role>` and `color.dark.<role>` (`$type` color on the `color` group): the two
 *     modes as two groups, since the format has no modes of its own. A role with dots is nested
 *     by its dots (`brand.accent` is `color.light.brand.accent`); the exact role is also kept in
 *     `$extensions.atlas.role`. A colour `$value` is `{ colorSpace: "srgb", components, hex }`.
 *   - `font.family.<use>` (`fontFamily`), with the use, weights, embedding and licence in
 *     `$extensions.atlas`.
 *   - `type.<surface>.<step>` groups holding `size` and `leading` (`dimension`, `{ value, unit }`),
 *     `weight` (`fontWeight`) and `family` (`fontFamily`); the step's label in
 *     `$extensions.atlas.label`. The format allows px and rem only, so a pt step is written in px
 *     (x 4/3) with the pt value in `$extensions.atlas` `{ value, unit: "pt" }`.
 *   - the system's name, package name, version and description in the root
 *     `$extensions.atlas`.
 *   `parseDesignTokens` reads such a file back to `DesignMdData` (the importer's `tokens-json`
 *   format, design-import.mjs): this writer's output exactly, and any other token file as far as
 *   it can (hex strings and older string dimensions too); what it cannot read is a problem.
 * - `brand-pack`: `brand-pack.zip` (`brandPackOf`): `DESIGN.md`, `design.tokens.json`,
 *   `design-system.css`, `fonts/<family>-<weight>[-italic].<ext>` (the theme's own font files),
 *   `logos/<ground>-<slug>.<ext>`, `artwork/<slug>.<ext>`, and `brand-pack.json` (the manifest:
 *   name, version, every file with its size and media type, and `notCarried`, each font, logo
 *   or artwork piece the pack holds no file for, with the reason). The whole archive is at most
 *   `MAX_BRAND_PACK_BYTES`; past it `BrandPackTooLargeError`, never a part of the pack.
 */
import { designMdData, renderDesignMd } from "./design-md.mjs";
import { DesignImportError } from "./design-import-common.mjs";
import {
  packZipEntry,
  zipEntrySize,
  zipPacked,
  ZIP_END_BYTES,
} from "./zip-archive.mjs";

export const CSS_FORMAT = "css";
export const TOKENS_JSON_FORMAT = "tokens-json";
export const BRAND_PACK_FORMAT = "brand-pack";
/** Every export format, in the order the contract lists them. */
export const DESIGN_EXPORT_FORMATS = Object.freeze([
  "design-md",
  CSS_FORMAT,
  TOKENS_JSON_FORMAT,
  BRAND_PACK_FORMAT,
]);
/** Each format's file: its download name and media type. */
export const DESIGN_EXPORT_FILES = Object.freeze({
  "design-md": Object.freeze({
    filename: "DESIGN.md",
    mediaType: "text/markdown; charset=utf-8",
  }),
  css: Object.freeze({
    filename: "design-system.css",
    mediaType: "text/css; charset=utf-8",
  }),
  "tokens-json": Object.freeze({
    filename: "design.tokens.json",
    mediaType: "application/json; charset=utf-8",
  }),
  "brand-pack": Object.freeze({
    filename: "brand-pack.zip",
    mediaType: "application/zip",
  }),
});
/** The largest brand pack archive, in bytes (32 MiB); a larger one is refused whole. */
export const MAX_BRAND_PACK_BYTES = 32 * 1024 * 1024;
/** The manifest's name inside the brand pack. */
export const BRAND_PACK_MANIFEST = "brand-pack.json";
/** The `$extensions` key this writer and reader use. */
const EXT = "atlas";
/** The most token nodes the reader walks, and how deep. */
export const MAX_TOKEN_NODES = 20_000;
export const MAX_TOKEN_DEPTH = 16;
const MAX_PROBLEMS = 100;
const MAX_ROWS = 1000;
const MAX_NAME = 200;
const MAX_LABEL = 2000;

const list = (value) => (Array.isArray(value) ? value : []);
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const clip = (value, max) => [...value].slice(0, max).join("");
/** One line of text, as design-md.mjs reads it, or null. */
function text(value, max = MAX_LABEL) {
  if (typeof value !== "string") return null;
  const one = clip(value.replace(/\s+/gu, " ").trim(), max).trim();
  return one === "" ? null : one;
}
const hexOf = (value) => {
  if (typeof value !== "string") return null;
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  const digits = match[1].toLowerCase();
  return `#${digits.length === 3 ? [...digits].map((d) => d + d).join("") : digits}`;
};
/** A plain decimal number as design-md.mjs keeps it (at most 10000), else null. */
const measureOf = (value) =>
  Number.isFinite(value) &&
  value > 0 &&
  value <= 10000 &&
  /^\d+(?:\.\d+)?$/.test(String(value))
    ? value
    : null;
const round = (value, places) => {
  const f = 10 ** places;
  return Math.round(value * f) / f;
};

/** A name part: lower case, every other run of characters one `-`, or null when empty. */
const slugOf = (value) => {
  const slug = String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
  return slug || null;
};
/** A namer that answers `slug`, then `slug-2`, `slug-3` for a name already given. */
function uniqueNames() {
  const taken = new Set();
  return (slug) => {
    let name = slug;
    for (let n = 2; taken.has(name); n += 1) name = `${slug}-${n}`;
    taken.add(name);
    return name;
  };
}

// ---------------------------------------------------------------------------------------------
// CSS variables

const GENERIC_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "math",
  "emoji",
  "fangsong",
]);
/** A CSS string of `value`: quotes, backslashes and control characters escaped. */
const cssString = (value) =>
  `"${[...value]
    .map((ch) => {
      const code = ch.codePointAt(0);
      if (ch === '"' || ch === "\\") return `\\${ch}`;
      if (code < 32 || code === 127) return `\\${code.toString(16)} `;
      return ch;
    })
    .join("")}"`;
const cssFamily = (family) =>
  GENERIC_FAMILIES.has(family.toLowerCase())
    ? family.toLowerCase()
    : cssString(family);
/** Comment text that cannot end its comment. */
const cssComment = (value) =>
  [...value]
    .map((ch) => (ch.codePointAt(0) < 32 || ch === "\u007f" ? " " : ch))
    .join("")
    .replace(/\*\//g, "* /");

/** The CSS variables of `DesignMdData` (`designMdData`). */
export function renderDesignCss(data) {
  const name = data.name ?? "Design system";
  const colourName = uniqueNames();
  const colours = [];
  for (const row of data.colours) {
    const slug = slugOf(row.role);
    if (!slug) continue;
    colours.push({ name: `--color-${colourName(slug)}`, ...row });
  }
  const familyName = uniqueNames();
  const families = [];
  for (const row of data.type) {
    const slug = slugOf(row.use ?? row.family);
    if (!slug) continue;
    families.push({ name: `--font-${familyName(slug)}`, ...row });
  }
  const stepName = uniqueNames();
  const steps = [];
  for (const row of data.scale) {
    const slug = [slugOf(row.surface), slugOf(row.label)]
      .filter(Boolean)
      .join("-");
    if (!slug || measureOf(row.size) === null) continue;
    steps.push({ name: `--type-${stepName(slug)}`, ...row });
  }
  const lines = [
    `/* ${cssComment(name)}${data.version ? ` (version ${cssComment(data.version)})` : ""}: the CSS variables of an Atlas design system. */`,
    '/* Light values on :root; dark values under prefers-color-scheme: dark and [data-theme="dark"]. */',
    "",
    ":root {",
  ];
  const lightRows = colours.filter((c) => c.light);
  if (lightRows.length) {
    lines.push("  /* Colours */");
    for (const c of lightRows) lines.push(`  ${c.name}: ${c.light};`);
  }
  if (families.length) {
    lines.push("  /* Type families */");
    for (const f of families)
      lines.push(`  ${f.name}: ${cssFamily(f.family)};`);
  }
  if (steps.length) {
    lines.push("  /* Type scale */");
    for (const s of steps) {
      lines.push(`  ${s.name}-size: ${s.size}${s.unit};`);
      if (measureOf(s.leading) !== null)
        lines.push(`  ${s.name}-leading: ${s.leading}${s.unit};`);
      if (Number.isInteger(s.weight))
        lines.push(`  ${s.name}-weight: ${s.weight};`);
    }
  }
  lines.push("}");
  const darkRows = colours.filter((c) => c.dark);
  if (darkRows.length) {
    const block = darkRows.map((c) => `${c.name}: ${c.dark};`);
    lines.push(
      "",
      "@media (prefers-color-scheme: dark) {",
      '  :root:not([data-theme="light"]) {',
      ...block.map((line) => `    ${line}`),
      "  }",
      "}",
      "",
      ':root[data-theme="dark"] {',
      ...block.map((line) => `  ${line}`),
      "}",
    );
  }
  return `${lines.join("\n")}\n`;
}

/** One design system's CSS variables (`designMdData`, then `renderDesignCss`). */
export function designCssOf(system) {
  return renderDesignCss(designMdData(system));
}

// ---------------------------------------------------------------------------------------------
// Design tokens JSON: the writer

const colourValue = (hex) => ({
  colorSpace: "srgb",
  components: [1, 3, 5].map((at) =>
    round(parseInt(hex.slice(at, at + 2), 16) / 255, 4),
  ),
  hex,
});
/** A dimension in the format's units: px as it is, pt as px (x 4/3) with the pt kept. */
const dimension = (value, unit) =>
  unit === "pt"
    ? {
        $type: "dimension",
        $value: { value: round((value * 4) / 3, 4), unit: "px" },
        $extensions: { [EXT]: { value, unit: "pt" } },
      }
    : { $type: "dimension", $value: { value, unit: "px" } };
/** The token path segments of a role (`brand.accent` is two), or null when one is unusable. */
const rolePath = (role) => {
  const parts = role.split(".");
  return parts.every(
    (p) => p && !p.startsWith("$") && !/[{}]/.test(p) && p !== "__proto__",
  )
    ? parts
    : null;
};
/** Puts `token` at `path` below `group`; false when a token or group is already in the way. */
function place(group, path, token) {
  let at = group;
  for (const part of path.slice(0, -1)) {
    if (!Object.hasOwn(at, part)) at[part] = {};
    at = at[part];
    if (!isObject(at) || Object.hasOwn(at, "$value")) return false;
  }
  const last = path.at(-1);
  if (Object.hasOwn(at, last)) return false;
  at[last] = token;
  return true;
}

/** The design tokens JSON text of `DesignMdData` (`designMdData`). */
export function renderDesignTokens(data) {
  const name = data.name ?? "Design system";
  const light = {};
  const dark = {};
  for (const row of data.colours) {
    const path = rolePath(row.role);
    if (!path) continue;
    const token = (hex) => ({
      $value: colourValue(hex),
      ...(row.label ? { $description: row.label } : {}),
      $extensions: { [EXT]: { role: row.role } },
    });
    if (row.light) place(light, path, token(row.light));
    if (row.dark) place(dark, path, token(row.dark));
  }
  const family = {};
  const familyName = uniqueNames();
  for (const row of data.type) {
    const slug = slugOf(row.use ?? row.family);
    if (!slug) continue;
    family[familyName(slug)] = {
      $type: "fontFamily",
      $value: row.family,
      $extensions: {
        [EXT]: {
          use: row.use,
          weights: row.weights,
          embedding: row.embedding,
          licence: row.licence,
        },
      },
    };
  }
  const type = {};
  const stepName = new Map();
  for (const row of data.scale) {
    const surface = slugOf(row.surface) ?? "other";
    const slug = slugOf(row.label);
    if (!slug || measureOf(row.size) === null) continue;
    if (!stepName.has(surface)) stepName.set(surface, uniqueNames());
    const group = (type[surface] ??= {});
    group[stepName.get(surface)(slug)] = {
      $extensions: { [EXT]: { label: row.label, surface: row.surface } },
      size: dimension(row.size, row.unit),
      ...(measureOf(row.leading) !== null
        ? { leading: dimension(row.leading, row.unit) }
        : {}),
      ...(Number.isInteger(row.weight)
        ? { weight: { $type: "fontWeight", $value: row.weight } }
        : {}),
      ...(row.family
        ? { family: { $type: "fontFamily", $value: row.family } }
        : {}),
    };
  }
  const tree = {
    $description: `${name}${data.version ? ` (version ${data.version})` : ""}: the design tokens of an Atlas design system, light and dark colours as the groups color.light and color.dark.`,
    $extensions: {
      [EXT]: {
        name: data.name,
        packageName: data.packageName,
        version: data.version,
        description: data.description,
      },
    },
    color: { $type: "color", light, dark },
    font: { family },
    type,
  };
  return `${JSON.stringify(tree, null, 2)}\n`;
}

/** One design system's design tokens JSON (`designMdData`, then `renderDesignTokens`). */
export function designTokensOf(system) {
  return renderDesignTokens(designMdData(system));
}

// ---------------------------------------------------------------------------------------------
// Design tokens JSON: the reader (the importer's `tokens-json` format)

const COLOUR_GROUPS = new Set(["color", "colour", "colors", "colours"]);
const MODES = new Set(["light", "dark"]);
const atlasOf = (node) =>
  isObject(node?.$extensions) && isObject(node.$extensions[EXT])
    ? node.$extensions[EXT]
    : {};

/** A colour `$value` (a hex string, or an object with `hex` or sRGB `components`) as #rrggbb. */
function colourOf(value) {
  if (typeof value === "string") return hexOf(value);
  if (!isObject(value)) return null;
  const hex = hexOf(value.hex);
  if (hex) return hex;
  const parts = value.components;
  if (
    value.colorSpace === "srgb" &&
    Array.isArray(parts) &&
    parts.length === 3 &&
    parts.every((p) => Number.isFinite(p) && p >= 0 && p <= 1)
  )
    return `#${parts
      .map((p) =>
        Math.round(p * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
  return null;
}
/** A dimension `$value` (`{ value, unit }` or a string such as `40px`) as `{ value, unit }`. */
function dimensionOf(token) {
  const kept = atlasOf(token);
  if (kept.unit === "pt" && measureOf(kept.value) !== null)
    return { value: kept.value, unit: "pt" };
  const v = token?.$value;
  let value = null;
  let unit = null;
  if (isObject(v)) {
    value = v.value;
    unit = v.unit;
  } else if (typeof v === "string") {
    const match = /^\s*(\d+(?:\.\d+)?)\s*(px|pt)\s*$/.exec(v);
    if (match) {
      value = Number(match[1]);
      unit = match[2];
    }
  }
  if (!["px", "pt"].includes(unit) || measureOf(value) === null) return null;
  return { value, unit };
}
const weightOf = (value) =>
  Number.isInteger(value) && value >= 1 && value <= 1000 ? value : null;
const familyOf = (value) =>
  text(Array.isArray(value) ? value[0] : value, MAX_NAME);
const humanized = (key) => {
  const words = key.replace(/[-_]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : null;
};

/**
 * The tokens of a parsed tree: `[{ path, type, node }]`, each `$value` node with its inherited
 * `$type`, walked at most `MAX_TOKEN_DEPTH` deep and `MAX_TOKEN_NODES` nodes wide.
 */
function tokensOf(tree, problem) {
  const out = [];
  let nodes = 0;
  let stopped = false;
  const walk = (node, path, inherited) => {
    if (stopped) return;
    nodes += 1;
    if (nodes > MAX_TOKEN_NODES) {
      stopped = true;
      problem(
        `The file has more than ${MAX_TOKEN_NODES} groups and tokens; the rest is not read.`,
      );
      return;
    }
    const type = typeof node.$type === "string" ? node.$type : inherited;
    if (Object.hasOwn(node, "$value")) {
      out.push({ path, type, node });
      return;
    }
    if (path.length >= MAX_TOKEN_DEPTH) {
      problem(
        `A group nested deeper than ${MAX_TOKEN_DEPTH} levels is not read: ${path.join(".")}.`,
      );
      return;
    }
    for (const key of Object.keys(node)) {
      if (key.startsWith("$")) continue;
      if (isObject(node[key])) walk(node[key], [...path, key], type);
    }
  };
  walk(tree, [], undefined);
  return out;
}

/**
 * `DesignMdData` plus `problems` of a design tokens JSON text. Text that is not JSON, or JSON
 * whose top is not a group, is the importer's refusal (`DesignImportError`, 422
 * validation-failed); everything else is read as far as it can be, the rest named in
 * `problems` (`[{ line: null, message }]`, at most 100).
 */
export function parseDesignTokens(source) {
  const what = "design tokens file";
  if (typeof source !== "string")
    throw new DesignImportError("not-json", { what });
  let tree;
  try {
    tree = JSON.parse(
      source.charCodeAt(0) === 0xfeff ? source.slice(1) : source,
    );
  } catch {
    throw new DesignImportError("not-json", { what });
  }
  if (!isObject(tree))
    throw new DesignImportError("not-a-token-group", { what });
  const problems = [];
  const problem = (message) => {
    if (problems.length < MAX_PROBLEMS) problems.push({ line: null, message });
  };
  const root = atlasOf(tree);
  const colours = new Map();
  const type = [];
  const scale = new Map();
  for (const { path, type: tokenType, node } of tokensOf(tree, problem)) {
    const where = path.join(".");
    const kept = atlasOf(node);
    if (tokenType === "color") {
      const rest = COLOUR_GROUPS.has(path[0]?.toLowerCase())
        ? path.slice(1)
        : path;
      const modeAt = rest.findIndex((p) => MODES.has(p.toLowerCase()));
      const mode = modeAt < 0 ? "light" : rest[modeAt].toLowerCase();
      const role =
        text(kept.role, MAX_NAME) ??
        text(rest.filter((_, i) => i !== modeAt).join("."), MAX_NAME);
      const hex = colourOf(node.$value);
      if (!role) continue;
      if (!hex) {
        problem(
          `${where}: the colour value is not one Atlas reads (a hex value or sRGB).`,
        );
        continue;
      }
      if (!colours.has(role)) {
        if (colours.size >= MAX_ROWS) continue;
        colours.set(role, { role, label: null, light: null, dark: null });
      }
      const row = colours.get(role);
      row[mode] ??= hex;
      row.label ??= text(node.$description);
      continue;
    }
    // A step: type.<surface>.<step>.<size | leading | weight | family>.
    const stepKey = path.slice(0, -1).join(".");
    const field = path.at(-1);
    if (path[0] === "type" && path.length === 4) {
      if (!scale.has(stepKey)) {
        if (scale.size >= MAX_ROWS) continue;
        const group = path.reduce((at, key, i) => (i < 3 ? at[key] : at), tree);
        const info = atlasOf(group);
        scale.set(stepKey, {
          label: text(info.label, MAX_NAME) ?? humanized(path[2]),
          surface: text(info.surface, 40) ?? path[1],
          size: null,
          leading: null,
          unit: null,
          weight: null,
          family: null,
        });
      }
      const step = scale.get(stepKey);
      if (
        (field === "size" || field === "leading") &&
        tokenType === "dimension"
      ) {
        const d = dimensionOf(node);
        if (!d)
          problem(`${where}: the size is not a px or pt value Atlas reads.`);
        else if (step.unit && step.unit !== d.unit)
          problem(`${where}: the leading is in another unit than the size.`);
        else {
          step[field] = d.value;
          step.unit = d.unit;
        }
      } else if (field === "weight" && tokenType === "fontWeight")
        step.weight = weightOf(node.$value);
      else if (field === "family" && tokenType === "fontFamily")
        step.family = familyOf(node.$value);
      continue;
    }
    if (tokenType === "fontFamily") {
      const family = familyOf(node.$value);
      if (!family || type.length >= MAX_ROWS) continue;
      const use = text(kept.use, MAX_NAME) ?? humanized(path.at(-1));
      const weights = list(kept.weights).filter(
        (w) =>
          weightOf(w?.weight) !== null &&
          ["normal", "italic"].includes(w.style),
      );
      type.push({
        use,
        family,
        weights: weights.map((w) => ({ weight: w.weight, style: w.style })),
        embedding: ["embedded", "system", "missing"].includes(kept.embedding)
          ? kept.embedding
          : "missing",
        licence: text(kept.licence),
      });
    }
  }
  const steps = [...scale.values()].filter((s) => {
    if (s.size !== null) return true;
    problem(`Type step ${s.label ?? ""} has no size; it is not read.`);
    return false;
  });
  if (!colours.size && !type.length && !steps.length)
    problem(
      "The file has no colour, font family or type scale tokens Atlas reads.",
    );
  return {
    name: text(root.name),
    packageName: text(root.packageName, 64),
    version: text(root.version, 64),
    description: text(root.description, 4000) ?? text(tree.$description, 4000),
    colours: [...colours.values()].map((c) => ({
      ...c,
      label: c.label ?? c.role,
    })),
    type,
    scale: steps,
    logos: { light: null, dark: null, others: [] },
    artwork: [],
    rules: [],
    problems,
  };
}

// ---------------------------------------------------------------------------------------------
// The brand pack

/** A brand pack past `limit` bytes: refused whole (413), never cut. */
export class BrandPackTooLargeError extends Error {
  constructor(limit) {
    super(
      `The brand pack would be larger than ${Math.round(limit / (1024 * 1024))} MiB, the most one download may be. Download DESIGN.md, CSS or tokens on their own, or remove large font, logo or artwork files from the design system.`,
    );
    this.name = "BrandPackTooLargeError";
    this.limit = limit;
  }
}

const FONT_HASH = /[?&]font=sha256:([0-9a-f]{64})(?:&|$)/;
const IMAGE_HASH = /[?&]image=sha256:([0-9a-f]{64})(?:&|$)/;
const hashIn = (pattern, ...urls) => {
  for (const url of urls)
    if (typeof url === "string") {
      const match = pattern.exec(url);
      if (match) return match[1];
    }
  return null;
};
const EXTENSIONS = Object.freeze({
  "font/woff2": "woff2",
  "font/woff": "woff",
  "font/ttf": "ttf",
  "font/otf": "otf",
  "font/sfnt": "ttf",
  "image/svg+xml": "svg",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
});
const baseType = (mediaType) =>
  typeof mediaType === "string"
    ? mediaType.split(";")[0].trim().toLowerCase()
    : "";

/**
 * The stored files a brand pack of `system` (a `DesignSystem` body) asks for:
 * `{ fonts: [{ hash, base, name }], pictures: [{ hash, folder, base, name, kind }], notCarried }`
 * (`base` the file name before its extension). The caller reads `fonts` from the theme font
 * store and `pictures` from the picture store, as the reading person.
 */
export function brandPackSources(system) {
  const body = isObject(system) ? system : {};
  const notCarried = [];
  const fonts = [];
  const seenFonts = new Set();
  for (const family of list(body.type?.families)) {
    const name = text(family?.family, MAX_NAME);
    if (!name) continue;
    const downloads = list(family.downloads).filter((d) =>
      hashIn(FONT_HASH, d?.url),
    );
    if (!downloads.length) {
      notCarried.push({
        kind: "font",
        name,
        reason:
          family.system === true
            ? "A system font: Atlas holds no file for it."
            : "Atlas holds no font file for this family.",
      });
      continue;
    }
    for (const d of downloads) {
      const hash = hashIn(FONT_HASH, d.url);
      if (seenFonts.has(hash)) continue;
      seenFonts.add(hash);
      const weight = Number.isInteger(d.weight) ? d.weight : 400;
      fonts.push({
        hash,
        base: `${slugOf(name) ?? "font"}-${weight}${d.style === "italic" ? "-italic" : ""}`,
        name,
      });
    }
  }
  const pictures = [];
  const logos = isObject(body.logos) ? body.logos : {};
  const logo = (variant, ground) => {
    if (!isObject(variant)) {
      if (ground !== "other")
        notCarried.push({
          kind: "logo",
          name: ground,
          reason: `The design system has no logo for ${ground} grounds.`,
        });
      return;
    }
    const slug = slugOf(variant.id) ?? "logo";
    const hash = hashIn(IMAGE_HASH, variant.download?.url, variant.url);
    const name = text(variant.label) ?? slug;
    if (!hash) {
      notCarried.push({
        kind: "logo",
        name,
        reason: "Atlas holds no picture for this logo.",
      });
      return;
    }
    pictures.push({
      hash,
      folder: "logos",
      base: `${ground}-${slug}`,
      name,
      kind: "logo",
    });
  };
  logo(logos.light, "light");
  logo(logos.dark, "dark");
  for (const variant of list(logos.others)) logo(variant, "other");
  for (const kind of list(body.artwork?.kinds))
    for (const piece of list(kind?.pieces)) {
      const slug = slugOf(piece?.id);
      if (!slug) continue;
      const hash = hashIn(IMAGE_HASH, piece.download?.url);
      const name = text(piece.label) ?? slug;
      if (!hash) {
        notCarried.push({
          kind: "artwork",
          name,
          reason: "Atlas holds no picture for this piece.",
        });
        continue;
      }
      pictures.push({
        hash,
        folder: "artwork",
        base: slug,
        name,
        kind: "artwork",
      });
    }
  return { fonts, pictures, notCarried };
}

/**
 * The brand pack of `system` (a `DesignSystem` body): `{ name, version, files, notCarried,
 * archive }`, `files` `[{ path, bytes, mediaType }]` (every entry, the manifest last; the
 * manifest's own list leaves itself out), `archive`
 * the zip's bytes. `held` = `{ fonts, pictures }`, Maps of a hash to the stored
 * `{ mediaType, bytes }` (`brandPackSources` says which); a hash not held goes into
 * `notCarried`. Past `limit` bytes it throws `BrandPackTooLargeError`, stopping as soon as the
 * entries packed so far pass it.
 */
export function brandPackOf(
  system,
  { fonts = new Map(), pictures = new Map() } = {},
  { limit = MAX_BRAND_PACK_BYTES } = {},
) {
  const data = designMdData(system);
  const sources = brandPackSources(system);
  const notCarried = [...sources.notCarried];
  const entries = [];
  const files = [];
  let size = ZIP_END_BYTES;
  const add = (path, value, mediaType) => {
    const entry = packZipEntry(path, value);
    size += zipEntrySize(entry);
    if (size > limit) throw new BrandPackTooLargeError(limit);
    entries.push(entry);
    files.push({ path, bytes: entry.data.length, mediaType });
  };
  add(
    "DESIGN.md",
    renderDesignMd(data),
    DESIGN_EXPORT_FILES["design-md"].mediaType,
  );
  add(
    "design.tokens.json",
    renderDesignTokens(data),
    DESIGN_EXPORT_FILES["tokens-json"].mediaType,
  );
  add(
    "design-system.css",
    renderDesignCss(data),
    DESIGN_EXPORT_FILES.css.mediaType,
  );
  const names = uniqueNames();
  const stored = (source, held, folder) => {
    const file = held.get(source.hash);
    const mediaType = baseType(file?.mediaType);
    const extension = EXTENSIONS[mediaType];
    if (!file || !extension || !(file.bytes?.length > 0)) {
      notCarried.push({
        kind: source.kind ?? "font",
        name: source.name,
        reason: "The file is not in Atlas's store.",
      });
      return;
    }
    const base = names(`${folder}/${source.base}`);
    add(`${base}.${extension}`, file.bytes, mediaType);
  };
  for (const font of sources.fonts) stored(font, fonts, "fonts");
  for (const picture of sources.pictures)
    stored(picture, pictures, picture.folder);
  const manifest = {
    format: "atlas-brand-pack",
    formatVersion: 1,
    name: data.name,
    packageName: data.packageName,
    version: data.version,
    files,
    notCarried,
  };
  add(
    BRAND_PACK_MANIFEST,
    `${JSON.stringify(manifest, null, 2)}\n`,
    "application/json; charset=utf-8",
  );
  return {
    name: data.name,
    version: data.version,
    files,
    notCarried,
    archive: zipPacked(entries),
  };
}
