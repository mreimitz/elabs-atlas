// The document decorations of the active organization pack, layered over the base Design family
// (DG-348, docs/organization-pack.md "Decorations"). The base is `catalog/design.yaml` with its
// files in `public/icons/design/`; a pack adds `decorations.catalog` (pieces by slug, the same
// format) and `decorations.artwork` (each piece's file). Every consumer reads the layered result:
// the build plugin (the release text and the release's slug-to-extension list), the managed
// build (the files it ships), the runtime staging and the Node hooks. Reads files only; never
// imports or runs anything from a pack.
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { OrganizationPackError } from "./organization-pack.mjs";
import { layerEntriesText } from "../src/catalog/pack-catalog.mjs";

/** The base Design family, relative to the repository root. */
export const BASE_DESIGN_CATALOG = "catalog/design.yaml";
export const BASE_DESIGN_ARTWORK = "public/icons/design";
/** The URL folder every piece's file is served from (base and pack alike). */
export const DESIGN_URL_FOLDER = "/icons/design/";
/** The core module whose body a pack replaces with its slug-to-extension list. */
export const RELEASE_DESIGN_FILES_MODULE =
  "server/managed/release-design-files.mjs";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
/**
 * A piece's `format` to its file extension: server/managed/design-files.mjs `DESIGN_EXTENSIONS`
 * (a unit test keeps the two equal). Not imported: that module imports the generated module this
 * one writes, and the Node hook that writes it must not load it.
 */
export const DESIGN_EXTENSIONS = Object.freeze({
  svg: "svg",
  png: "png",
  jpeg: "jpg",
});

const mapping = (text, pack, field) => {
  let value;
  try {
    value = parse(text);
  } catch (error) {
    throw new OrganizationPackError(
      pack,
      field,
      `is not readable YAML (${String(error.message).split("\n")[0]})`,
    );
  }
  if (value === null || value === undefined) return {};
  if (typeof value !== "object" || Array.isArray(value))
    throw new OrganizationPackError(
      pack,
      field,
      "must be a mapping of design pieces by slug",
    );
  return value;
};

/** The pack's pieces in file order, `{ slug, piece }` (none without `decorations.catalog`). */
function packPieces(pack) {
  const file = pack?.files?.["decorations.catalog"];
  if (!file) return { text: null, pieces: [] };
  const text = readFileSync(file, "utf8");
  const value = mapping(text, pack.id, "decorations.catalog");
  const pieces = Object.entries(value).map(([slug, piece]) => {
    if (!SLUG.test(slug))
      throw new OrganizationPackError(
        pack.id,
        "decorations.catalog",
        `piece "${slug}" is not a slug (lowercase letters, digits and '-')`,
      );
    return { slug, piece };
  });
  return { text, pieces };
}

const extensionOf = (piece) =>
  DESIGN_EXTENSIONS[piece?.format ?? "svg"] ?? "svg";

/**
 * A catalog text split at its first line that is neither blank nor a comment: `{ lead, body }`.
 * `lead` is the file's leading comment block (with the blank lines among it), `body` the rest.
 */
function leadingComment(text) {
  const match = /^(?:[ \t]*(?:#[^\n]*)?(?:\n|$))*/.exec(text);
  const end = match ? match[0].length : 0;
  return { lead: text.slice(0, end), body: text.slice(end) };
}

/**
 * The release Design family's text: the base catalog with the pack's pieces layered over it.
 * A pack that only adds pieces gets the two texts joined, byte for byte. A pack that overrides
 * a base slug keeps the base text's layout (DG-357): each field the pack names replaces that
 * field of the base piece in place, as the pack file writes it, a field the base piece lacks
 * follows its last field, and new pieces follow the base pieces in pack order, as the pack file
 * writes them (`layerEntriesText`, the release catalog's text layering). So an override that
 * repeats a base piece's text yields that text byte for byte.
 *
 * DG-350: comment lines above the pack file's first piece replace the base file's leading
 * comment (the pack's own file description is the release's); the joined text then carries them
 * once, at the top. Without such lines the base file keeps its own.
 */
export function layeredDesignCatalogText({ root = repositoryRoot, pack } = {}) {
  const base = readFileSync(join(root, BASE_DESIGN_CATALOG), "utf8");
  const { text, pieces } = packPieces(pack);
  if (text === null) return base;
  const baseValue = mapping(base, "base", BASE_DESIGN_CATALOG);
  const packSplit = leadingComment(text);
  const header = /^[ \t]*#/m.test(packSplit.lead) ? packSplit.lead : null;
  if (!pieces.some(({ slug }) => Object.hasOwn(baseValue, slug))) {
    const head = header === null ? base : header + leadingComment(base).body;
    const packText = header === null ? text : packSplit.body;
    return head + (head === "" || head.endsWith("\n") ? "" : "\n") + packText;
  }
  for (const { slug, piece } of pieces)
    if (Object.hasOwn(baseValue, slug) && !isPiece(piece))
      throw new OrganizationPackError(
        pack.id,
        "decorations.catalog",
        `piece "${slug}" must be a mapping of fields`,
      );
  const head = header === null ? base : header + leadingComment(base).body;
  return layerEntriesText(
    head,
    header === null ? text : packSplit.body,
    "decorations.catalog",
  );
}

const isPiece = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The pack's pieces, slug to file extension, in pack order (`{}` without decorations). */
export function packDesignFiles(pack) {
  return Object.fromEntries(
    packPieces(pack).pieces.map(({ slug, piece }) => [
      slug,
      extensionOf(piece),
    ]),
  );
}

/**
 * The pack's artwork: one `{ name, url, file }` per pack piece, `name` `<slug>.<ext>`, `url`
 * `/icons/design/<name>`, `file` its absolute path in `decorations.artwork`. Only the files the
 * pack's catalog declares; a missing file or a link stops the build with the pack's error.
 */
export function packDesignArtwork(pack) {
  const folder = pack?.files?.["decorations.artwork"];
  if (!folder) return [];
  return Object.entries(packDesignFiles(pack)).map(([slug, extension]) => {
    const name = `${slug}.${extension}`;
    const file = join(folder, name);
    let stat = null;
    try {
      stat = lstatSync(file);
    } catch {
      stat = null;
    }
    if (!stat?.isFile())
      throw new OrganizationPackError(
        pack.id,
        "decorations.artwork",
        `has no regular file ${name} for the piece "${slug}"`,
      );
    return { name, url: `${DESIGN_URL_FOLDER}${name}`, file };
  });
}

/**
 * The pack's logo piece for `tone` ("light" or "dark"): `{ slug, url, file }`, or null when the
 * pack names none. The slug must be one of the pack's own pieces.
 */
export function packDesignLogo(pack, tone = "light") {
  const slug = pack?.manifest?.decorations?.logo?.[tone];
  if (!slug) return null;
  const art = packDesignArtwork(pack).find(
    ({ name }) => name.slice(0, name.lastIndexOf(".")) === slug,
  );
  if (!art)
    throw new OrganizationPackError(
      pack.id,
      `decorations.logo.${tone}`,
      `names "${slug}", which is not one of the pack's pieces`,
    );
  return { slug, url: art.url, file: art.file };
}

/** The pack's logo slugs, `{ light?, dark? }`, each checked to be one of its pieces. */
export function packLogoSlugs(pack) {
  const out = {};
  for (const tone of ["light", "dark"]) {
    const logo = packDesignLogo(pack, tone);
    if (logo) out[tone] = logo.slug;
  }
  return out;
}

/** Source of `server/managed/release-design-files.mjs` for `pack`. */
export function releaseDesignFilesSource(pack) {
  return [
    "// Generated from the active organization pack (server/organization-pack-decorations.mjs).",
    `export const PACK_DESIGN_FILES = Object.freeze(${JSON.stringify(packDesignFiles(pack))});`,
    `export const PACK_DESIGN_LOGO = Object.freeze(${JSON.stringify(packLogoSlugs(pack))});`,
    `export const PACK_DESIGN_PACK_ID = ${JSON.stringify(pack.id)};`,
    "",
  ].join("\n");
}
