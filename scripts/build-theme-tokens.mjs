// DG-320 (RS-27 concept §3.1): the shipped base theme's token table. Reads the active
// organization pack's theme (docs/organization-pack.md, "Theme"): the `[data-theme="<name>"]`
// block of each of its two schemes (`theme.schemes`) in its stylesheets (`theme.css`), and writes
// the pack's token table (`theme.tokens`), a React-free table the server, the PDF and the
// published viewer can read without a DOM. `ATLAS_PACK` chooses the pack, as everywhere.
//
// `tokens` holds exactly the brand-ui contract (`THEME_TOKEN_NAMES` of
// @elabs-ai/components-tokens), one value per name and scheme; `atlas` holds the block's other
// custom properties (Atlas's own fonts, type steps, hairlines, vendor tints), which no stored
// theme may override but an extension default may name. Values are the declarations' exact text
// with comments removed and whitespace collapsed.
//
// `pnpm theme:tokens` rewrites the file; scripts/tests/theme-tokens.test.mjs fails when the CSS
// and the committed table disagree.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { relative, resolve } from "node:path";
import { THEME_TOKEN_NAMES } from "@elabs-ai/components-tokens";
import { loadOrganizationPack } from "../server/organization-pack.mjs";

const root = new URL("../", import.meta.url);

/** Pack `id` (default: the active pack) under the repository at `from` (a directory URL). */
const packAt = (from = root, id) =>
  loadOrganizationPack({ root: fileURLToPath(from), ...(id ? { id } : {}) });

/** `file` (absolute) relative to the repository at `from`, with forward slashes. */
const repositoryPath = (from, file) =>
  relative(fileURLToPath(from), file).split("\\").join("/");

/** The stylesheet of `pack` that holds the `[data-theme="<name>"]` block. */
function sourceOf(pack, name) {
  const files = Object.entries(pack.files)
    .filter(([field]) => field.startsWith("theme.css."))
    .map(([, file]) => file)
    .filter((file) =>
      readFileSync(file, "utf8").includes(`[data-theme="${name}"]`),
    );
  if (files.length !== 1)
    throw new Error(
      `Pack ${pack.id}: ${files.length} theme stylesheets style ${name}; one must.`,
    );
  return files[0];
}

/** `pack`'s token table file, relative to the repository at `from`. */
export const tokenTablePath = (pack, from = root) =>
  repositoryPath(from, pack.files["theme.tokens"]);

/** Each of `pack`'s two stored theme names and the stylesheet that styles it. */
export const themeSources = (pack, from = root) =>
  Object.freeze(
    Object.fromEntries(
      [pack.manifest.theme.schemes.light, pack.manifest.theme.schemes.dark].map(
        (name) => [name, repositoryPath(from, sourceOf(pack, name))],
      ),
    ),
  );

const active = packAt();
/** The active pack's token table, relative to the repository. */
export const TOKEN_TABLE_PATH = tokenTablePath(active);
/** Each scheme's stored theme name and the active pack's stylesheet that styles it. */
export const BASE_THEME_SOURCES = themeSources(active);

/** The block body of `[data-theme="<value>"] { … }` in `css`, comments removed. */
function themeBlock(css, value) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const selector = `[data-theme="${value}"]`;
  const at = text.indexOf(selector);
  if (at === -1) throw new Error(`No ${selector} block.`);
  if (text.indexOf(selector, at + selector.length) !== -1)
    throw new Error(`More than one ${selector} block.`);
  const open = text.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  throw new Error(`Unclosed ${selector} block.`);
}

/** Splits a block body into `[name, value]` declarations, honouring quotes and brackets. */
function declarations(body) {
  const out = [];
  let start = 0,
    depth = 0,
    quote = null;
  const flush = (end) => {
    const part = body.slice(start, end).trim();
    start = end + 1;
    if (!part) return;
    const colon = part.indexOf(":");
    if (colon === -1)
      throw new Error(`Not a declaration: ${part.slice(0, 60)}`);
    out.push([
      part.slice(0, colon).trim(),
      part
        .slice(colon + 1)
        .trim()
        .replace(/\s+/g, " "),
    ]);
  };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === ";" && depth === 0) flush(i);
    else if (ch === "{" || ch === "}")
      throw new Error("A nested rule in a theme block is not supported.");
  }
  flush(body.length);
  return out;
}

/**
 * `{ tokens, atlas }` of one theme block: `tokens` every `THEME_TOKEN_NAMES` entry in contract
 * order, `atlas` the block's other custom properties in name order; ordinary properties
 * (`color-scheme`) are skipped. A missing or repeated contract token throws.
 */
export function parseThemeCss(css, value) {
  const seen = new Map();
  for (const [name, text] of declarations(themeBlock(css, value))) {
    // An ordinary property of the block (`color-scheme`) is the browser's, not a token.
    if (!name.startsWith("--")) continue;
    if (!/^--[a-z0-9-]+$/.test(name))
      throw new Error(`${value}: ${name} is not a custom property name.`);
    if (seen.has(name)) throw new Error(`${value}: ${name} is declared twice.`);
    seen.set(name, text);
  }
  const tokens = {};
  for (const name of THEME_TOKEN_NAMES) {
    if (!seen.has(name)) throw new Error(`${value}: ${name} is missing.`);
    tokens[name] = seen.get(name);
  }
  const contract = new Set(THEME_TOKEN_NAMES);
  const atlas = Object.fromEntries(
    [...seen]
      .filter(([name]) => !contract.has(name))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return { tokens, atlas };
}

/** The shipped base theme's version: the `theme.version` of pack `id` (default: the active one). */
export function baseThemeVersion(from = root, id) {
  const { manifest } = packAt(from, id);
  const version = manifest.theme.version;
  if (typeof version !== "string")
    throw new Error(`Pack ${manifest.id} declares no theme.version.`);
  return version;
}

/** The token table of pack `id` (default: the active one) as written to its `theme.tokens`. */
export function buildTokenTable(from = root, id) {
  const pack = packAt(from, id);
  const tokensPackage = JSON.parse(
    readFileSync(
      new URL("node_modules/@elabs-ai/components-tokens/package.json", from),
      "utf8",
    ),
  );
  const schemes = {};
  for (const [value, file] of Object.entries(themeSources(pack, from)))
    schemes[value] = parseThemeCss(
      readFileSync(new URL(file, from), "utf8"),
      value,
    );
  return {
    $comment:
      "Generated by scripts/build-theme-tokens.mjs from the organization pack's theme stylesheets (pnpm theme:tokens); do not edit.",
    theme: "base",
    version: baseThemeVersion(from, id),
    contract: `${tokensPackage.name}@${tokensPackage.version}`,
    tokenCount: THEME_TOKEN_NAMES.length,
    schemes,
  };
}

/** The table's file text: two-space JSON with a final newline. */
export const tokenTableText = (table) => `${JSON.stringify(table, null, 2)}\n`;

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const table = buildTokenTable();
  writeFileSync(new URL(TOKEN_TABLE_PATH, root), tokenTableText(table));
  for (const [value, scheme] of Object.entries(table.schemes))
    console.log(
      `${value}: ${Object.keys(scheme.tokens).length} tokens, ${Object.keys(scheme.atlas).length} Atlas properties`,
    );
}
