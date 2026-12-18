/**
 * DG-551 (RS-41 build plan, bulk upload): the bundle a whole theme package travels in. It is one
 * JSON document; the pictures travel beside it, one file per content hash.
 *
 *   {
 *     "format": "atlas-design-bundle",
 *     "version": 1,
 *     "package": "<the package's YAML>",
 *     "designs": [{ "kind": "theme", "name": "corporate", "text": "<the design's YAML>" }],
 *     "files": [{ "hash": "<sha-256>", "mediaType": "image/png", "bytes": 1234 }]
 *   }
 *
 * The text is deterministic: `designs` in the package's member order, `files` sorted by hash,
 * so the same package always exports as the same bytes. `files` only describes what the sender
 * has at hand; which pictures an import needs is read from the theme texts (`bundlePictures`).
 * DG-549 (F6): the font files a theme's `typefaces` name travel the same way (`bundleFonts`,
 * `bundleFiles` for both), as WOFF2, TrueType or OpenType files.
 * A design the package names but the bundle leaves out stays as it is on the server.
 *
 * Pure: the import and export (design-bundle-services.mjs) decide rights and store.
 */
import { parseDesignYaml, MAX_THEME_LENGTH } from "./theme.mjs";
import {
  MAX_PACKAGE_LENGTH,
  MAX_PACKAGE_MEMBERS,
  PACKAGE_MEMBER_KINDS,
  packageMembers,
  parsePackage,
} from "./design-packages.mjs";
import { DESIGN_NAME_KEYS } from "./design-start.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { namedImages, uploadRefusal } from "./theme-artwork-services.mjs";
import { namedTypefaces } from "./theme-font-services.mjs";
import { MAX_EFFECTIVE_ARTWORK_PIECES } from "../../src/spec/theme-artwork-rules.mjs";
import {
  MAX_TYPEFACE_FILES,
  MAX_TYPEFACES,
  themeFontFormat,
} from "../../src/spec/theme-font-rules.mjs";

export const DESIGN_BUNDLE_FORMAT = "atlas-design-bundle";
export const DESIGN_BUNDLE_VERSION = 1;
/** The most bytes of one bundle description (the bound of `design_transfer_files.content`). */
export const MAX_DESIGN_BUNDLE_BYTES = 4 * 1024 * 1024;
/** The most pictures one bundle carries: what one theme may draw from. */
export const MAX_BUNDLE_PICTURES = MAX_EFFECTIVE_ARTWORK_PIECES;
/** DG-549: the most font files one bundle carries: what one theme's typefaces may name. */
export const MAX_BUNDLE_FONTS = MAX_TYPEFACES * MAX_TYPEFACE_FILES;
/** The most files of any kind one bundle carries. */
export const MAX_BUNDLE_FILES = MAX_BUNDLE_PICTURES + MAX_BUNDLE_FONTS;

const HASH = /^[a-f0-9]{64}$/;
const ASSET_REFERENCE = /\basset:[A-Za-z0-9][A-Za-z0-9-]{0,63}\b/g;
const KIND_WORDS = Object.freeze({
  theme: "theme",
  "story-template": "story design",
  "document-design": "document design",
  "design-package": "theme package",
});
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const refuse = (message) => uploadRefusal(422, message);
const memberKey = (kind, name) => `${kind}\u0000${name}`;

function closed(value, keys, what) {
  if (!isObject(value)) throw refuse(`${what} is a map of keys.`);
  for (const key of Object.keys(value))
    if (!keys.includes(key)) throw refuse(`${what} has no key ${key}.`);
}

/** `"the theme corporate"`: a bundled design as a sentence names it. */
export const bundledName = ({ kind, name }) =>
  `the ${KIND_WORDS[kind]} ${name}`;

function checkedFiles(files) {
  if (files === undefined) return [];
  // DG-549: font files (by the type the bundle states) count apart from pictures.
  const fonts = Array.isArray(files)
    ? files.filter((file) => themeFontFormat(file?.mediaType)).length
    : 0;
  if (
    !Array.isArray(files) ||
    files.length - fonts > MAX_BUNDLE_PICTURES ||
    fonts > MAX_BUNDLE_FONTS
  )
    throw refuse(
      `The bundle's files are a list of at most ${MAX_BUNDLE_PICTURES} pictures and ${MAX_BUNDLE_FONTS} font files.`,
    );
  const seen = new Set();
  for (const file of files) {
    closed(file, ["hash", "mediaType", "bytes"], "A file of the bundle");
    if (typeof file.hash !== "string" || !HASH.test(file.hash))
      throw refuse("A file's hash is its SHA-256 in lower-case hex.");
    if (seen.has(file.hash))
      throw refuse(`The bundle lists the file ${file.hash} twice.`);
    seen.add(file.hash);
  }
  return files;
}

/**
 * The bundle of `value` (the parsed JSON, or its text), checked:
 * `{ package: { text, manifest }, designs: [{ kind, name, version, text }] }`, designs in the
 * package's member order. A 422 upload refusal with one sentence otherwise. Each design's own
 * rules (its schema, its contrast) are the save's, not checked here.
 */
export function parseDesignBundle(value) {
  let bundle = value;
  if (typeof bundle === "string") {
    if (Buffer.byteLength(bundle) > MAX_DESIGN_BUNDLE_BYTES)
      throw uploadRefusal(413, "The bundle is larger than 4 MB.");
    try {
      bundle = JSON.parse(bundle);
    } catch {
      throw refuse("The bundle is not valid JSON.");
    }
  }
  closed(
    bundle,
    ["format", "version", "package", "designs", "files"],
    "The bundle",
  );
  if (bundle.format !== DESIGN_BUNDLE_FORMAT)
    throw refuse(`The bundle's format is ${DESIGN_BUNDLE_FORMAT}.`);
  if (bundle.version !== DESIGN_BUNDLE_VERSION)
    throw refuse(
      `This server reads bundles of version ${DESIGN_BUNDLE_VERSION}.`,
    );
  if (
    typeof bundle.package !== "string" ||
    bundle.package.length > MAX_PACKAGE_LENGTH
  )
    throw refuse("The bundle's package is the package's YAML text.");
  const { manifest, diagnostics } = parsePackage(bundle.package);
  if (!manifest)
    throw refuse(
      `The bundle's package is not valid. ${diagnostics[0]?.message ?? ""}`.trim(),
    );
  if (
    !Array.isArray(bundle.designs) ||
    bundle.designs.length > MAX_PACKAGE_MEMBERS
  )
    throw refuse(
      `The bundle's designs are a list of at most ${MAX_PACKAGE_MEMBERS} designs.`,
    );
  checkedFiles(bundle.files);
  const order = new Map(
    packageMembers(manifest).map((m, at) => [memberKey(m.kind, m.name), at]),
  );
  const designs = new Map();
  for (const design of bundle.designs) {
    closed(design, ["kind", "name", "text"], "A design of the bundle");
    const { kind, name, text } = design;
    if (!PACKAGE_MEMBER_KINDS.includes(kind))
      throw refuse(
        `A design's kind is one of ${PACKAGE_MEMBER_KINDS.join(", ")}.`,
      );
    if (typeof name !== "string" || typeof text !== "string")
      throw refuse("A design of the bundle has a name and its YAML text.");
    if (Buffer.byteLength(text) > assetKind(kind).maxBytes)
      throw refuse(`The text of ${bundledName(design)} is too long.`);
    const key = memberKey(kind, name);
    if (!order.has(key))
      throw refuse(
        `The bundle has ${bundledName(design)}, but its package does not name it.`,
      );
    if (designs.has(key))
      throw refuse(`The bundle has ${bundledName(design)} twice.`);
    const identity = statedIdentity(kind, text);
    if (identity?.name !== name)
      throw refuse(
        `The text of ${bundledName(design)} must say ${DESIGN_NAME_KEYS[kind]}: ${name} and a version.`,
      );
    designs.set(key, { kind, name, version: identity.version, text });
  }
  const sorted = [...designs].sort(([a], [b]) => order.get(a) - order.get(b));
  return {
    package: { text: bundle.package, manifest },
    designs: sorted.map(([, design]) => design),
  };
}

/**
 * `{ name, version }` a design's text states, or null. Read from the plain YAML, so a design with
 * an error in it keeps its name: an import goes on to the checks, whose answer says what is wrong,
 * and finds the person's unfinished draft of that name instead of starting another.
 */
export function statedIdentity(kind, text) {
  const { value } = parseDesignYaml(text, {
    code: "bundle-yaml",
    what: "design",
    limit: assetKind(kind).maxBytes,
  });
  const name = value?.[DESIGN_NAME_KEYS[kind]];
  return typeof name === "string" && typeof value.version === "string"
    ? { name, version: value.version }
    : null;
}

/** The parsed theme values of `designs`. */
const themeValues = (designs) =>
  designs
    .filter(({ kind }) => kind === "theme")
    .map(
      ({ text }) =>
        parseDesignYaml(text, {
          code: "theme-yaml",
          what: "theme",
          limit: MAX_THEME_LENGTH,
        }).value,
    );

/** The hashes of the pictures the bundled (or stored) theme texts of `designs` name, sorted. */
export function bundlePictures(designs) {
  const hashes = new Set();
  for (const value of themeValues(designs))
    for (const piece of namedImages(value)) hashes.add(piece.hash);
  return [...hashes].sort();
}

/** DG-549: the hashes of the font files the theme texts of `designs` name, sorted. */
export function bundleFonts(designs) {
  const hashes = new Set();
  for (const value of themeValues(designs))
    for (const face of namedTypefaces(value))
      for (const file of face.files) hashes.add(file.hash);
  return [...hashes].sort();
}

/**
 * Every file the theme texts of `designs` name, pictures and font files, sorted: what a bundle
 * carries beside its text (DG-549 F6).
 */
export const bundleFiles = (designs) =>
  [...new Set([...bundlePictures(designs), ...bundleFonts(designs)])].sort();

/**
 * The references of `designs` to Image documents (`asset:<id>`): they name a document of this
 * server, so a bundle cannot carry them. `[{ kind, name, reference }]`, one per reference.
 */
export function bundleLeftBehind(designs) {
  return designs.flatMap(({ kind, name, text }) =>
    [...new Set(text.match(ASSET_REFERENCE) ?? [])].map((reference) => ({
      kind,
      name,
      reference,
    })),
  );
}

/**
 * The bundle text of package YAML `packageText` with `designs` (`[{ kind, name, text }]`) and
 * `files` (`[{ hash, mediaType, bytes }]`), deterministic.
 */
export function designBundleText({ packageText, designs, files }) {
  const { manifest } = parsePackage(packageText);
  const order = new Map(
    packageMembers(manifest).map((m, at) => [memberKey(m.kind, m.name), at]),
  );
  const at = (design) => order.get(memberKey(design.kind, design.name)) ?? 1e9;
  return `${JSON.stringify(
    {
      format: DESIGN_BUNDLE_FORMAT,
      version: DESIGN_BUNDLE_VERSION,
      package: packageText,
      designs: [...designs]
        .sort((a, b) => at(a) - at(b))
        .map(({ kind, name, text }) => ({ kind, name, text })),
      files: [...files]
        .sort((a, b) => (a.hash < b.hash ? -1 : 1))
        .map(({ hash, mediaType, bytes }) => ({ hash, mediaType, bytes })),
    },
    null,
    2,
  )}\n`;
}
