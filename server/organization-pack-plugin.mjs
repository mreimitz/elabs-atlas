// The organization pack in the browser build (docs/organization-pack.md). Two build-time
// virtual modules carry the active pack into every Vite build and dev server that bundles the
// app: `virtual:atlas-pack` (the manifest data and brand asset URLs) and
// `virtual:atlas-pack/styles` (the pack's font and theme stylesheets, in manifest order).
// `virtual:atlas-pack/server` carries the manifest data and the email images as bytes into the
// private content engine, the managed server's only window onto the pack. The plugin also
// serves the pack's favicon at `/favicon.<ext>`, and it provides the content of the core module
// src/themes/base-theme-data.mjs: the active pack's token table and extension defaults
// (`baseThemeDataSource`; docs/organization-pack.md, "Theme").
// The Node unit-test loader (scripts/css-test-loader.mjs) serves the same modules.
// DG-348: it also serves the release starter list (src/managed/release-starters.ts) with the
// pack's starters layered over the base, and (decorations) the release Design family text
// (catalog/design.yaml?raw) and slug list (server/managed/release-design-files.mjs) with the pack's
// pieces, whose files it serves at /icons/design/ in dev and writes there in a build that copies
// the public folder.
import {
  loadOrganizationPack,
  OrganizationPackError,
} from "./organization-pack.mjs";
import { layeredStarters } from "./organization-pack-starters.mjs";
import {
  BASE_DESIGN_CATALOG,
  layeredDesignCatalogText,
  packDesignArtwork,
  RELEASE_DESIGN_FILES_MODULE,
  releaseDesignFilesSource,
} from "./organization-pack-decorations.mjs";
import {
  copyFileSync,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse as parseYaml } from "yaml";
import { lookFromProfiles } from "../src/spec/theme-diagram-look.mjs";

export const PACK_MODULE = "virtual:atlas-pack";
export const PACK_STYLES_MODULE = "virtual:atlas-pack/styles";
export const PACK_SERVER_MODULE = "virtual:atlas-pack/server";
export const PACK_CURATION_MODULE = "virtual:atlas-pack/curation";
const resolved = (id) => "\0" + id;
/** The media types of the design artwork formats (server/managed/design-files.mjs). */
const ARTWORK_TYPES = Object.freeze({
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
});

/** The core module whose content the build provides (`baseThemeDataSource`), repository-relative. */
export const BASE_THEME_DATA_MODULE = "src/themes/base-theme-data.mjs";
const slashes = (path) => path.split("\\").join("/");
const BASE_THEME_DATA_FILE = slashes(
  fileURLToPath(new URL(`../${BASE_THEME_DATA_MODULE}`, import.meta.url)),
);

/** The manifest the browser sees: files reach it as URLs (`brand`) and styles, never as paths. */
export function browserPackData(loaded) {
  // Deploy parameters (Azure names, repository) are for scripts; the browser never sees them.
  const {
    brand: _brand,
    catalog: _catalog,
    deploy: _deploy,
    icons: _icons,
    guidance: _guidance,
    theme,
    ...rest
  } = loaded.manifest;
  const {
    css: _css,
    fonts: _fonts,
    tokens: _tokens,
    extensionDefaults: _extensionDefaults,
    ...scheme
  } = theme;
  // DG-348: the starters folder (the release starter list) and the starter products (the
  // staged seed) are build input, not browser data.
  if (rest.starters) {
    const {
      folder: _folder,
      productGroups: _productGroups,
      products: _products,
      // DG-352: the first release's starters reach the server only (`firstReleaseStarters`).
      firstRelease: _firstRelease,
      ...starters
    } = rest.starters;
    rest.starters = starters;
  }
  // DG-352: the release notes file reaches core modules as `packText.releaseNotes`.
  if (rest.product) {
    const { releaseNotes: _releaseNotes, ...product } = rest.product;
    rest.product = product;
  }
  // DG-348: the decorations files are build input; the browser keeps the logo choice.
  if (rest.decorations) {
    const {
      catalog: _catalog,
      artwork: _artwork,
      ...decorations
    } = rest.decorations;
    rest.decorations = decorations;
  }
  return { ...rest, theme: scheme };
}

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
/** The core module whose body the plugin replaces with the layered starter list (DG-348). */
export const RELEASE_STARTERS_MODULE = "src/managed/release-starters.ts";

/**
 * Source of `src/managed/release-starters.ts` in a build with the plugin: the base starters
 * (`workspace/starters/`) with the active pack's layered over them, each file a Vite `?raw`
 * import so the build records (and the release check sees) every file it bundles.
 */
export function releaseStartersSource(loaded, { root = repositoryRoot } = {}) {
  const files = layeredStarters({ root, pack: loaded });
  return [
    ...files.map(
      ({ file }, index) =>
        `import starter${index} from ${JSON.stringify(file + "?raw")};`,
    ),
    "export const RELEASE_STARTER_SOURCES = Object.freeze([",
    ...files.map(
      ({ key }, index) =>
        `  Object.freeze({ path: ${JSON.stringify(key)}, text: starter${index} }),`,
    ),
    "]);",
    "",
  ].join("\n");
}

function brandEntries(loaded) {
  const brand = loaded.manifest.brand ?? {};
  const entries = [];
  for (const name of ["logo", "mark", "favicon"])
    if (brand[name]) entries.push([[name], loaded.files[`brand.${name}`]]);
  for (const name of Object.keys(brand.email ?? {}))
    entries.push([["email", name], loaded.files[`brand.email.${name}`]]);
  return entries;
}

const SVG_ROOT =
  /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg\b(?:([^>]*?)\/>|([^>]*)>([\s\S]*)<\/svg>)\s*$/;
const SVG_ATTRIBUTE =
  /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/**
 * An SVG brand file as `{ attributes, body }`: the root element's attributes and its inner
 * markup, so the app draws the artwork inline (it follows the text colour and theme tokens, as
 * an `<img>` could not). Inlined markup runs in the app's page, so artwork with scripts, styles,
 * embedded HTML, event handler attributes or links that leave the file is refused, not cleaned.
 */
export function brandArtOf(text, { pack, field }) {
  const match = SVG_ROOT.exec(text);
  if (!match)
    throw new OrganizationPackError(
      pack,
      field,
      "is not an SVG file with one <svg> root element",
    );
  const refused = refusedArtwork(text);
  if (refused)
    throw new OrganizationPackError(
      pack,
      field,
      `contains ${refused}; inline brand artwork may hold no scripts, styles, <foreignObject>, event handler attributes or links other than #fragment references`,
    );
  const attributes = {};
  const [, empty, root, body = ""] = match;
  for (const [, name, double, single] of (empty ?? root).matchAll(
    SVG_ATTRIBUTE,
  ))
    attributes[name] = double ?? single;
  return { attributes, body: body.trim() };
}

const REFUSED_ELEMENT = /<\s*(script|foreignObject|style)\b/i;
const EVENT_ATTRIBUTE = /[\s"'/](on[a-z]+)\s*=/i;
const LINK_ATTRIBUTE =
  /[\s"'/]((?:xlink:)?href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*))/gi;

/** What an SVG brand file holds that the app may not inline, or null. */
function refusedArtwork(text) {
  const element = REFUSED_ELEMENT.exec(text);
  if (element) return `<${element[1]}>`;
  const handler = EVENT_ATTRIBUTE.exec(text);
  if (handler) return `an event handler attribute (${handler[1]})`;
  for (const [, name, double, single, bare] of text.matchAll(LINK_ATTRIBUTE)) {
    const value = (double ?? single ?? bare ?? "").trim();
    if (!value.startsWith("#")) return `a link that leaves the file (${name})`;
  }
  return null;
}

/**
 * `{ logo?, mark? }`: the SVG logo and mark as inline artwork (brandArtOf). An empty file, or a
 * file in another format, has no inline artwork; the app then shows the organization's name.
 */
export function brandArt(loaded) {
  const art = {};
  for (const name of ["logo", "mark"]) {
    const file = loaded.files[`brand.${name}`];
    if (!file || extname(file).toLowerCase() !== ".svg") continue;
    const text = readFileSync(file, "utf8");
    if (text.trim())
      art[name] = brandArtOf(text, {
        pack: loaded.id,
        field: `brand.${name}`,
      });
  }
  return art;
}

const EMAIL_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
};

/**
 * The email images as attachments: `{ <key>: { name, contentId, contentType, contentBytes } }`,
 * the file name, its name without extension as the content ID and the bytes as base64.
 */
export function emailImages(loaded) {
  const images = {};
  for (const key of Object.keys(loaded.manifest.brand?.email ?? {})) {
    const file = loaded.files[`brand.email.${key}`];
    const contentType = EMAIL_TYPES[extname(file).toLowerCase()];
    if (!contentType)
      throw new OrganizationPackError(
        loaded.id,
        `brand.email.${key}`,
        "is not a PNG, JPEG or GIF image",
      );
    images[key] = {
      name: basename(file),
      contentId: basename(file, extname(file)),
      contentType,
      contentBytes: readFileSync(file).toString("base64"),
    };
  }
  return images;
}

const FAVICON_TYPES = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/** `{ file, path, type }` of the pack's favicon (served at `/favicon.<ext>`), or null. */
export function faviconOf(loaded) {
  const file = loaded.files["brand.favicon"];
  if (!file) return null;
  const extension = extname(file).toLowerCase();
  const type = FAVICON_TYPES[extension];
  if (!type)
    throw new OrganizationPackError(
      loaded.id,
      "brand.favicon",
      "is not an SVG, PNG or ICO file",
    );
  return { file, path: `/favicon${extension}`, type };
}

/**
 * The data of `virtual:atlas-pack/server`: `{ pack, emailImages }`. The server's `pack` is the
 * browser's plus what text served to AI clients needs (DG-352): `guidance` (slot → text, see
 * `guidanceTexts`), `icons` (the icon set names and flags; no paths), `catalogVendors` (the
 * vendor ids of `catalog.vendors`) and `firstReleaseStarters` (`starters.firstRelease`, the
 * starter seed's first-release history; server/managed/starter-seed.mjs).
 */
export function packServerData(loaded) {
  return {
    pack: {
      ...browserPackData(loaded),
      icons: loaded.manifest.icons ?? { sets: [] },
      catalogVendors: (loaded.manifest.catalog?.vendors ?? []).map((file) =>
        file.slice(file.lastIndexOf("/") + 1).replace(/\.yaml$/, ""),
      ),
      guidance: guidanceTexts(loaded),
      firstReleaseStarters: [...(loaded.manifest.starters?.firstRelease ?? [])],
    },
    emailImages: emailImages(loaded),
  };
}

/**
 * The pack's guidance (docs/organization-pack.md, Guidance): slot → text, from `guidance.text`
 * and the whole content of each `guidance.files` file (UTF-8). A slot named in both is refused.
 */
export function guidanceTexts(loaded) {
  const texts = { ...(loaded.manifest.guidance?.text ?? {}) };
  for (const slot of Object.keys(loaded.manifest.guidance?.files ?? {})) {
    if (Object.prototype.hasOwnProperty.call(texts, slot))
      throw new OrganizationPackError(
        loaded.id,
        `guidance.files.${slot}`,
        "names a slot guidance.text also names",
      );
    texts[slot] = readFileSync(loaded.files[`guidance.files.${slot}`], "utf8");
  }
  return texts;
}

/** Source of `virtual:atlas-pack/server`: the manifest data and the email images, as data. */
export function packServerSource(loaded) {
  const data = packServerData(loaded);
  return [
    `export const pack = ${JSON.stringify(data.pack)};`,
    `export const emailImages = ${JSON.stringify(data.emailImages)};`,
    "export default pack;",
    "",
  ].join("\n");
}

/**
 * The base theme data of the active pack: `{ tokens, extensionDefaults, content, schemes }`, the
 * parsed `theme.tokens` table, the parsed `theme.extensionDefaults` file, the parsed
 * `theme.content` file (the seeded theme `corporate`'s values, without its `$` notes) and the
 * table's scheme keys (`{ light, dark }`). A pack that names none of the files takes the neutral
 * pack's (an upstream pack always carries all three); the scheme keys are those of the pack
 * whose table it is.
 */
export function baseThemeData(loaded) {
  const neutral = () =>
    loadOrganizationPack({
      root: resolve(loaded.directory, "..", ".."),
      id: "neutral",
      log: null,
    });
  const tableSource = loaded.files["theme.tokens"] ? loaded : neutral();
  const defaultsSource = loaded.files["theme.extensionDefaults"]
    ? loaded
    : neutral();
  const json = (pack, field) => {
    try {
      return JSON.parse(readFileSync(pack.files[field], "utf8"));
    } catch (error) {
      throw new OrganizationPackError(
        pack.id,
        field,
        `is not valid JSON (${error.message})`,
      );
    }
  };
  const tokens = json(tableSource, "theme.tokens");
  const schemes = { ...tableSource.manifest.theme.schemes };
  for (const name of Object.values(schemes))
    if (!tokens?.schemes?.[name]?.tokens)
      throw new OrganizationPackError(
        tableSource.id,
        "theme.tokens",
        `has no scheme "${name}" (run ATLAS_PACK=${tableSource.id} pnpm theme:tokens)`,
      );
  const contentSource = loaded.files["theme.content"] ? loaded : neutral();
  const {
    $comment: _comment,
    $tokens: _tokens,
    ...content
  } = json(contentSource, "theme.content");
  return {
    tokens,
    extensionDefaults: json(defaultsSource, "theme.extensionDefaults"),
    content,
    schemes,
  };
}

/**
 * The dialect alias tables of the active pack (`dialect.aliases`; docs/organization-pack.md,
 * "Dialect aliases"): `{ keys, themes, issueCodes, labels, styles }`, each a flat map, `{}` when
 * absent.
 */
export function dialectAliases(loaded) {
  const aliases = loaded.manifest.dialect?.aliases ?? {};
  const table = (name) => ({ ...(aliases[name] ?? {}) });
  return {
    keys: table("keys"),
    themes: table("themes"),
    issueCodes: table("issueCodes"),
    labels: table("labels"),
    styles: table("styles"),
  };
}

/**
 * The drawing styles of the active pack (docs/organization-pack.md, "Dialect aliases"):
 * `{ profiles, themeFamily, look }`. `profiles` maps a base profile's canonical id to the text of
 * the pack's profile file (`dialect.profiles`), which replaces the base profile; `themeFamily` is
 * `dialect.themeFamily` (`{ name, hero? }`) or null. DG-550: `look` is what those files draw
 * differently from the base profiles, as the base package's diagram look (`{ technical?,
 * visual? }`, src/spec/theme-diagram-look.mjs), or null; a pack profile drawing a look field in
 * a value a theme's look cannot hold is refused, so the base package carries its whole look.
 */
export function dialectStyle(loaded) {
  const profiles = {};
  for (const id of Object.keys(loaded.manifest.dialect?.profiles ?? {}))
    profiles[id] = readFileSync(loaded.files[`dialect.profiles.${id}`], "utf8");
  const family = loaded.manifest.dialect?.themeFamily;
  return {
    profiles,
    themeFamily: family ? { ...family } : null,
    look: editionLook(profiles, loaded.id),
  };
}

/** The base profiles' folder (`coreFile("base-style-profiles")`). */
const BASE_STYLE_PROFILES = join(repositoryRoot, "src", "style", "profiles");

/** DG-550: the base package's diagram look of the pack profile texts `profiles`, or null. */
export function editionLook(profiles, pack = null) {
  const ids = Object.keys(profiles);
  if (!ids.length) return null;
  const base = {};
  const edition = {};
  for (const id of ids) {
    base[id] = parseYaml(
      readFileSync(join(BASE_STYLE_PROFILES, `${id}.yaml`), "utf8"),
    );
    edition[id] = parseYaml(profiles[id]);
  }
  const { look, leftOut } = lookFromProfiles(base, edition);
  if (leftOut.length)
    throw new OrganizationPackError(
      pack,
      "dialect.profiles",
      `draws ${leftOut.join(", ")} in a value a theme's diagram look cannot hold.`,
    );
  return look;
}

/** The release note fields a pack's `product.releaseNotes` may replace (by release version). */
const RELEASE_NOTE_FIELD =
  /^(?:title|summary|important\.title|important\.detail|changes\.(?:0|[1-9][0-9]{0,3}))$/;
/** A release version as `product.releaseNotes` names one (`1.<yymmdd>.<hhmmss>`, `1.0.0`). */
const RELEASE_VERSION = /^\d+\.\d+\.\d+$/;
/** A submission's Atlas id, as `fixedFeedback` names it (DG-309). */
const FEEDBACK_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RELEASE_ENTRY_KEYS = new Set([
  "date",
  "version",
  "title",
  "summary",
  "important",
  "changes",
  "fixedFeedback",
]);
const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim() !== "";

/**
 * DG-460: what is wrong with `entry`, one release entry of `product.releaseNotes`'s `entries`,
 * as a phrase, or null when it has the shape of a core entry (`ReleaseNote` in
 * src/settings/release-notes.ts): a real `date` (`YYYY-MM-DD`), an optional release `version`,
 * a `title`, an optional `summary` and `important` (`{ title, detail }`), at least one change
 * (`{ type: new | improved | fixed, text }`) and at most 1000 `fixedFeedback` items
 * (`{ feedbackId, issue?, kind: bug | feature, title }`, each submission once). Wording rules
 * (no work-item codes, file names or commands) are the core's test's, over the merged list.
 */
function releaseEntryProblem(entry) {
  if (!isPlainObject(entry)) return "is not an object";
  const unknown = Object.keys(entry).find(
    (key) => !RELEASE_ENTRY_KEYS.has(key),
  );
  if (unknown)
    return `has ${JSON.stringify(unknown)}, not a release note field`;
  const date = entry.date;
  if (
    typeof date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Number.isNaN(Date.parse(`${date}T00:00:00Z`)) ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  )
    return "has no release day (date, YYYY-MM-DD)";
  if (
    entry.version !== undefined &&
    (typeof entry.version !== "string" || !RELEASE_VERSION.test(entry.version))
  )
    return "has a version that is not a release version";
  if (!isText(entry.title)) return "has no title";
  if (entry.summary !== undefined && !isText(entry.summary))
    return "has an empty summary";
  if (
    entry.important !== undefined &&
    (!isPlainObject(entry.important) ||
      Object.keys(entry.important).some(
        (key) => key !== "title" && key !== "detail",
      ) ||
      !isText(entry.important.title) ||
      !isText(entry.important.detail))
  )
    return "has an important note without its title and detail";
  if (!Array.isArray(entry.changes) || entry.changes.length === 0)
    return "has no changes";
  for (const change of entry.changes)
    if (
      !isPlainObject(change) ||
      Object.keys(change).some((key) => key !== "type" && key !== "text") ||
      !["new", "improved", "fixed"].includes(change.type) ||
      !isText(change.text)
    )
      return "has a change that is not { type: new, improved or fixed, text }";
  if (entry.fixedFeedback === undefined) return null;
  if (!Array.isArray(entry.fixedFeedback) || entry.fixedFeedback.length > 1000)
    return "has fixedFeedback that is not a list of at most 1000 submissions";
  const ids = new Set();
  for (const item of entry.fixedFeedback) {
    if (
      !isPlainObject(item) ||
      Object.keys(item).some(
        (key) => !["feedbackId", "issue", "kind", "title"].includes(key),
      ) ||
      typeof item.feedbackId !== "string" ||
      !FEEDBACK_ID.test(item.feedbackId) ||
      (item.issue !== undefined &&
        !(Number.isSafeInteger(item.issue) && item.issue > 0)) ||
      !["bug", "feature"].includes(item.kind) ||
      !isText(item.title) ||
      item.title.length > 200 ||
      /[\r\n]/.test(item.title)
    )
      return "has a fixedFeedback item that is not { feedbackId, issue?, kind: bug or feature, title }";
    if (ids.has(item.feedbackId))
      return `names the submission ${item.feedbackId} twice`;
    ids.add(item.feedbackId);
  }
  return null;
}

/**
 * `product.releaseNotes` read (DG-352, DG-460): `{ texts, entries }`. The file is either the
 * texts table alone (release version to `{ <field>: text }`) or `{ "entries": [...], "texts":
 * {...} }`, both parts optional; `entries` are whole release entries the pack adds to the core's
 * history. `refuse(problem)` throws.
 */
function readPackReleaseNotes(value, refuse) {
  if (!isPlainObject(value)) refuse("is not an object of releases");
  const split =
    Object.hasOwn(value, "entries") || Object.hasOwn(value, "texts");
  if (split) {
    const extra = Object.keys(value).find(
      (key) => key !== "entries" && key !== "texts",
    );
    if (extra)
      refuse(
        `has ${JSON.stringify(extra)} beside "entries" and "texts"; only those two`,
      );
  }
  const texts = split ? (value.texts ?? {}) : value;
  if (!isPlainObject(texts)) refuse("texts is not an object of releases");
  for (const [version, fields] of Object.entries(texts)) {
    if (!RELEASE_VERSION.test(version) || !isPlainObject(fields))
      refuse(
        `names ${JSON.stringify(version)}, not a release version with its fields`,
      );
    for (const [field, text] of Object.entries(fields))
      if (!RELEASE_NOTE_FIELD.test(field) || typeof text !== "string" || !text)
        refuse(
          `${version}: ${JSON.stringify(field)} is not a release note field with its text`,
        );
  }
  const entries = split ? (value.entries ?? []) : [];
  if (!Array.isArray(entries))
    refuse("entries is not a list of release entries");
  const versions = new Set();
  const feedback = new Set();
  entries.forEach((entry, index) => {
    const where = `entries[${index}]${
      typeof entry?.version === "string" ? ` (${entry.version})` : ""
    }`;
    const problem = releaseEntryProblem(entry);
    if (problem) refuse(`${where} ${problem}`);
    // One entry per release; at most one waits for its release name.
    const key = entry.version ?? "";
    if (versions.has(key))
      refuse(
        `${where} ${entry.version ? "repeats a release" : "is a second entry without a version"}`,
      );
    versions.add(key);
    for (const item of entry.fixedFeedback ?? []) {
      if (feedback.has(item.feedbackId))
        refuse(`${where} names the submission ${item.feedbackId} fixed twice`);
      feedback.add(item.feedbackId);
    }
  });
  return { texts, entries };
}

/**
 * The `product.wording` keys `packText` carries: only those that modules loaded without the
 * pack plugin (src/server-surface.ts, plain Node) read. The rest stay in `virtual:atlas-pack`.
 */
const PACK_TEXT_WORDING = ["erd.bestFor", "documents.iconRule"];

/**
 * The pack's texts that core modules read in every context (the app, the content engine, the
 * staged runtime and plain Node): `illustrationIconSet` (the name of the icon set marked `illustration`, or null), `wording` (the `PACK_TEXT_WORDING` keys of `product.wording`), `iconPacks` (each catalog
 * vendor of `catalog.vendors` that also has an icon set of that name, in manifest order),
 * `releaseNotes` (`product.releaseNotes`' texts: release version to `{ <field>: text }`, the
 * release history's texts the pack words) and (DG-460) `releaseEntries` (its `entries`, whole
 * release entries the pack adds to the history; docs/organization-pack.md, Wording).
 */
export function packTexts(loaded) {
  const sets = new Set(
    (loaded.manifest.icons?.sets ?? []).map((set) => set.name),
  );
  const iconPacks = (loaded.manifest.catalog?.vendors ?? [])
    .map((file) => file.slice(file.lastIndexOf("/") + 1).replace(/\.yaml$/, ""))
    .filter((vendor) => sets.has(vendor));
  let releaseNotes = {};
  let releaseEntries = [];
  const file = loaded.files["product.releaseNotes"];
  if (file) {
    const refuse = (problem) => {
      throw new OrganizationPackError(
        loaded.id,
        "product.releaseNotes",
        problem,
      );
    };
    let value;
    try {
      value = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      refuse("is not valid JSON");
    }
    ({ texts: releaseNotes, entries: releaseEntries } = readPackReleaseNotes(
      value,
      refuse,
    ));
  }
  return {
    illustrationIconSet:
      (loaded.manifest.icons?.sets ?? []).find((set) => set.illustration)
        ?.name ?? null,
    wording: Object.fromEntries(
      PACK_TEXT_WORDING.filter(
        (key) => loaded.manifest.product.wording?.[key] !== undefined,
      ).map((key) => [key, loaded.manifest.product.wording[key]]),
    ),
    iconPacks,
    releaseNotes,
    releaseEntries,
  };
}

/** The content of src/themes/base-theme-data.mjs for the active pack: data, no import. */
export function baseThemeDataSource(loaded) {
  const data = baseThemeData(loaded);
  return [
    `// Generated from organization pack "${loaded.id}" (server/organization-pack-plugin.mjs).`,
    `export const extensionDefaultsData = ${JSON.stringify(data.extensionDefaults)};`,
    `export const contentThemeData = ${JSON.stringify(data.content)};`,
    `export const baseSchemes = ${JSON.stringify(data.schemes)};`,
    `export const dialectAliases = ${JSON.stringify(dialectAliases(loaded))};`,
    `export const dialectStyle = ${JSON.stringify(dialectStyle(loaded))};`,
    `export const packText = ${JSON.stringify(packTexts(loaded))};`,
    `export default ${JSON.stringify(data.tokens)};`,
    "",
  ].join("\n");
}

/**
 * Source of `virtual:atlas-pack`. `asset` is "vite" (each brand file becomes a Vite `?url`
 * import, so the build fingerprints and ships it) or "node" (a file: URL, for unit tests).
 */
export function packModuleSource(loaded, { asset = "vite" } = {}) {
  const imports = [];
  const brand = { email: {} };
  brandEntries(loaded).forEach(([keys, file], index) => {
    let value;
    if (asset === "vite") {
      imports.push(
        `import brand${index} from ${JSON.stringify(file + "?url")};`,
      );
      value = `brand${index}`;
    } else value = JSON.stringify(pathToFileURL(file).href);
    if (keys.length === 1) brand[keys[0]] = value;
    else brand.email[keys[1]] = value;
  });
  const email = Object.entries(brand.email)
    .map(([key, value]) => `${JSON.stringify(key)}: ${value}`)
    .join(", ");
  const fields = Object.entries(brand)
    .filter(([key]) => key !== "email")
    .map(([key, value]) => `${JSON.stringify(key)}: ${value}`);
  fields.push(`"email": Object.freeze({ ${email} })`);
  return [
    ...imports,
    `const freeze = (value) => { if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };`,
    `export const pack = freeze(${JSON.stringify(browserPackData(loaded))});`,
    `export const brand = Object.freeze({ ${fields.join(", ")} });`,
    `export const brandArt = freeze(${JSON.stringify(brandArt(loaded))});`,
    "export default pack;",
    "",
  ].join("\n");
}

/** Source of `virtual:atlas-pack/styles`: the font stylesheets, then the theme stylesheets. */
export function packStylesSource(loaded) {
  const files = packStyleFiles(loaded);
  return (
    files.map((file) => `import ${JSON.stringify(file)};`).join("\n") + "\n"
  );
}

/** Absolute paths of the pack's font stylesheets, then its theme stylesheets. */
function packStyleFiles(loaded) {
  const theme = loaded.manifest.theme;
  return [
    ...(theme.fonts ?? []).map(
      (_, index) => loaded.files[`theme.fonts.${index}`],
    ),
    ...(theme.css ?? []).map((_, index) => loaded.files[`theme.css.${index}`]),
  ];
}

/**
 * The CSS spelling of the styles module: a stylesheet that holds the line
 * `@import "virtual:atlas-pack/styles";` gets the pack's stylesheets imported in its place, so
 * they keep their position in that sheet's cascade (`src/index.css` puts them between the
 * design-system tokens and the app's own rules). Returns the new text, or null when the sheet has
 * no such line.
 */
export function inlinePackStyleImports(code, loaded) {
  const marker = /@import\s+(["'])virtual:atlas-pack\/styles\1\s*;/g;
  if (!marker.test(code)) return null;
  const imports = packStyleFiles(loaded)
    .map((file) => `@import ${JSON.stringify(file.split("\\").join("/"))};`)
    .join("\n");
  return code.replace(marker, () => imports);
}

/**
 * The pack's catalog files as text (DG-347): `{ vendors, parts, hierarchy, placement }` by vendor id (the file
 * name without `.yaml`), the shape `layerReleaseCatalog` (src/catalog/pack-catalog.mjs) layers over
 * the base catalog. Read at build time; the browser never sees a pack path.
 */
export function packCatalogTexts(loaded) {
  const catalog = loaded.manifest.catalog ?? {};
  const read = (field) => readFileSync(loaded.files[field], "utf8");
  const texts = (kind) => {
    const byId = {};
    (catalog[kind] ?? []).forEach((path, index) => {
      const id = path.slice(path.lastIndexOf("/") + 1).replace(/\.yaml$/, "");
      if (id in byId)
        throw new OrganizationPackError(
          loaded.id,
          `catalog.${kind}.${index}`,
          `names "${id}.yaml" twice (one catalog file per vendor id)`,
        );
      byId[id] = read(`catalog.${kind}.${index}`);
    });
    return byId;
  };
  return {
    vendors: texts("vendors"),
    parts: texts("parts"),
    hierarchy: catalog.layout ? read("catalog.layout") : null,
    // DG-350: where new parts entries go (`layerReleaseCatalog`), data only.
    placement: catalog.placement ?? {},
  };
}

/** The pack's curated collection (conventions plus its baseline), or null. */
export function packCuration(loaded) {
  const curation = loaded.manifest.catalog?.curation;
  if (!curation) return null;
  const { baseline: _baseline, ...conventions } = curation;
  return {
    ...conventions,
    baseline: JSON.parse(
      readFileSync(loaded.files["catalog.curation.baseline"], "utf8"),
    ),
  };
}

const frozenExport = (name, value) =>
  [
    `const freeze = (value) => { if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };`,
    `export const ${name} = freeze(${JSON.stringify(value)});`,
    `export default ${name};`,
    "",
  ].join("\n");

/**
 * The real module the plugin replaces with the pack's catalog texts (its own code is the fallback
 * for Vite runs without this plugin), so the catalog needs no virtual import deep in the app.
 */
export const PACK_CATALOG_FILE = fileURLToPath(
  new URL("../src/catalog/pack-catalog-source.ts", import.meta.url),
);
/** Source that replaces `src/catalog/pack-catalog-source.ts`. */
export const packCatalogSource = (loaded) =>
  frozenExport("catalog", packCatalogTexts(loaded));
/**
 * The release vendor entry hosted catalogs seeded before it shipped receive once (manifest
 * `catalog.entryUpgrade`, `{ vendor, entry }`), or null.
 */
export const packEntryUpgrade = (loaded) =>
  loaded.manifest.catalog?.entryUpgrade ?? null;

/**
 * Source of `virtual:atlas-pack/curation` (bundled into the content engine only): `curation` and
 * `entryUpgrade`, the pack's one-off startup corrections of hosted catalogs.
 */
export const packCurationSource = (loaded) =>
  frozenExport("curation", packCuration(loaded)) +
  `export const entryUpgrade = freeze(${JSON.stringify(packEntryUpgrade(loaded))});\n`;

// --- Icon sets (DG-347) ------------------------------------------------------------------------
//
// A pack's icon sets live in `pack/<id>/icons/<name>/`, declared by manifest `icons.sets`. The
// build serves and ships them at `/icons/<name>/...`, the same URLs the base sets in
// `public/icons/<name>/` have, and the icon index the app, the content engine and
// `/icons/index.json` carry is the base index (`src/icons/index.json`, `pnpm icons:index`) with
// the pack's entries layered in. The browser reads the sets through `src/icons/pack-icons.ts`,
// which this plugin replaces.

/** The base icon index, generated from `public/icons/` (`scripts/build-icon-index.mjs`). */
const baseIconIndexFile = (loaded) =>
  join(dirname(dirname(loaded.directory)), "src", "icons", "index.json");

const titleCase = (stem) =>
  stem.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * The index entries of icon set folders, `{ "<set>/<stem>": { path, label, pack } }`: every
 * `*.svg` directly inside each folder (subfolders such as `dark/` are variants, never icons),
 * labelled from the file name unless the folder's `labels.json` (`{ "<stem>": "<label>" }`) names
 * it. `sets` is `[{ name, dir }]`. The one rule `pnpm icons:index` and the pack layer share.
 */
export function iconIndexOf(sets) {
  const index = {};
  for (const { name, dir } of sets) {
    const labelsPath = join(dir, "labels.json");
    const labels = existsSync(labelsPath)
      ? JSON.parse(readFileSync(labelsPath, "utf8"))
      : {};
    for (const file of readdirSync(dir)) {
      if (extname(file).toLowerCase() !== ".svg") continue;
      const stem = basename(file, ".svg");
      index[`${name}/${stem}`] = {
        path: `/icons/${name}/${file}`,
        label: labels[stem] ?? titleCase(stem),
        pack: name,
      };
    }
  }
  return index;
}

/** An icon index with its keys sorted, the order every index file and module has. */
export const sortedIconIndex = (index) =>
  Object.fromEntries(
    Object.keys(index)
      .sort()
      .map((key) => [key, index[key]]),
  );

/** The text of an icon index file (`public/icons/index.json`, `/icons/index.json`). */
export const iconIndexText = (index) =>
  JSON.stringify(sortedIconIndex(index), null, 2) + "\n";

/** Refuses a path inside a pack that is a symbolic link or resolves outside `inside`. */
function packOwned(loaded, field, path, inside) {
  let real;
  try {
    if (lstatSync(path).isSymbolicLink())
      throw new OrganizationPackError(loaded.id, field, "is a symbolic link");
    real = realpathSync(path);
  } catch (error) {
    if (error instanceof OrganizationPackError) throw error;
    throw new OrganizationPackError(
      loaded.id,
      field,
      `names no folder (${path})`,
    );
  }
  const root = realpathSync(inside);
  if (real !== root && !real.startsWith(root + sep))
    throw new OrganizationPackError(
      loaded.id,
      field,
      "escapes the pack directory",
    );
  return real;
}

/**
 * The active pack's icon sets: each declared set (manifest `icons.sets`) with `dir`, its folder
 * `icons/<name>/` inside the pack. Refused (one line naming the field): a set named twice, a set
 * whose name is a base set, a folder that is missing, a symbolic link or outside the pack.
 */
export function packIconSets(loaded, { baseIndex } = {}) {
  const sets = loaded.manifest.icons?.sets ?? [];
  const base = new Set(
    Object.values(baseIndex ?? readBaseIconIndex(loaded)).map((e) => e.pack),
  );
  const seen = new Set();
  let illustration = -1;
  return sets.map((set, index) => {
    const field = `icons.sets.${index}`;
    if (set.illustration === true) {
      if (illustration >= 0)
        throw new OrganizationPackError(
          loaded.id,
          `${field}.illustration`,
          `is set on a second icon set (icons.sets.${illustration} has it; at most one)`,
        );
      illustration = index;
    }
    if (seen.has(set.name))
      throw new OrganizationPackError(
        loaded.id,
        field,
        `names set "${set.name}" twice`,
      );
    if (base.has(set.name))
      throw new OrganizationPackError(
        loaded.id,
        field,
        `names "${set.name}", a base icon set (a pack adds sets, it never replaces one)`,
      );
    seen.add(set.name);
    const icons = join(loaded.directory, "icons");
    packOwned(loaded, "icons", icons, loaded.directory);
    const dir = packOwned(loaded, field, join(icons, set.name), icons);
    if (!lstatSync(dir).isDirectory())
      throw new OrganizationPackError(loaded.id, field, "names no folder");
    return { ...set, dir };
  });
}

/** The base index (`src/icons/index.json`); a root without one (a test tree) has no base sets. */
const readBaseIconIndex = (loaded) =>
  existsSync(baseIconIndexFile(loaded))
    ? JSON.parse(readFileSync(baseIconIndexFile(loaded), "utf8"))
    : {};

/**
 * The file behind a shipped icon URL path (`/icons/<set>/<file>`): a pack set's file in the pack,
 * any other below the repository's `public/`. Tools and tests read icons through it as the app
 * serves them.
 */
export function shippedIconFile(loaded, urlPath) {
  const [, , name, ...rest] = String(urlPath).split("/");
  const set = packIconSets(loaded).find((s) => s.name === name);
  return set
    ? join(set.dir, ...rest)
    : join(
        dirname(baseIconIndexFile(loaded)),
        "..",
        "..",
        "public",
        String(urlPath),
      );
}

/** The pack's own index entries (its sets only), keys sorted. */
export const packIconIndex = (loaded, options) =>
  sortedIconIndex(iconIndexOf(packIconSets(loaded, options)));

/** The whole icon index of a build with this pack: the base index with the pack's sets. */
export function layeredIconIndex(loaded) {
  const baseIndex = readBaseIconIndex(loaded);
  return sortedIconIndex({
    ...baseIndex,
    ...packIconIndex(loaded, { baseIndex }),
  });
}

/** The set descriptors the browser reads (no folders). */
const browserIconSets = (loaded) =>
  (loaded.manifest.icons?.sets ?? []).map((set) => ({ ...set }));

/** The real module the plugin replaces with the pack's icon sets and their index entries. */
export const PACK_ICONS_FILE = fileURLToPath(
  new URL("../src/icons/pack-icons.ts", import.meta.url),
);
/** Source that replaces `src/icons/pack-icons.ts`: `sets` and `index` (the pack's entries). */
export const packIconsSource = (loaded) =>
  [
    `const freeze = (value) => { if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };`,
    `export const sets = freeze(${JSON.stringify(browserIconSets(loaded))});`,
    `export const index = freeze(${JSON.stringify(packIconIndex(loaded))});`,
    "",
  ].join("\n");

function walkSet(loaded, field, dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink())
      throw new OrganizationPackError(
        loaded.id,
        field,
        `holds a symbolic link (${entry.name})`,
      );
    if (entry.isDirectory()) files.push(...walkSet(loaded, field, path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

/**
 * Ships the pack's icon sets into a build's `icons/` folder (`<iconsDir>/<name>/...`, every file
 * of the set folder, byte for byte) and writes `<iconsDir>/index.json`, the layered index. The
 * build has already copied the base sets there (`public/icons/`).
 */
export function writePackIcons(loaded, iconsDir) {
  const sets = packIconSets(loaded);
  sets.forEach((set, index) => {
    for (const file of walkSet(loaded, `icons.sets.${index}`, set.dir)) {
      const target = join(iconsDir, set.name, file.slice(set.dir.length + 1));
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(file, target);
    }
  });
  mkdirSync(iconsDir, { recursive: true });
  writeFileSync(
    join(iconsDir, "index.json"),
    iconIndexText(layeredIconIndex(loaded)),
  );
}

// DG-358: the catalog's Illustration Primitives (`public/icons/illustration-primitives/`, byte
// for byte the drawing kit's fixtures) carry the toolkit's neutral backup colours behind their
// tokens, the colours a file shows where nothing sets the tokens (an image, a download). Wherever
// they are served (the dev server, a build that copies `public/`, `pnpm build:managed`) those
// backups become the active pack's drawing palette (`src/themes/drawing-palette.mjs`), so a pack
// with its own look ships them in its colours. The neutral pack's palette is the files' own
// colours, so its output is byte for byte the source.
export const PRIMITIVES_FOLDER = "illustration-primitives";
const PRIMITIVE_FILE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.svg$/;
const PRIMITIVE_URL = new RegExp(
  `^/icons/${PRIMITIVES_FOLDER}/([a-z0-9]+(?:-[a-z0-9]+)*\\.svg)$`,
);

/**
 * The active pack's drawing palette (the standard profile's light backups). Imported when first
 * asked: the palette module reads the pack's theme data, whose repository source imports this
 * plugin, so a static import here would be a cycle.
 */
export async function packDrawingPalette() {
  const { drawingPalette } = await import(
    new URL("../src/themes/drawing-palette.mjs", import.meta.url).href
  );
  return drawingPalette();
}

/** The primitive drawing files directly in `dir`: regular `<stem>.svg` files, never a link. */
function primitiveFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => PRIMITIVE_FILE.test(name))
    .filter((name) => lstatSync(join(dir, name)).isFile())
    .sort();
}

/**
 * Repaints the primitive drawings a build wrote into `<iconsDir>/illustration-primitives/` with
 * `palette`'s backup colours. A folder that is not there (a tree without the set) is left alone.
 */
export async function repaintPrimitiveFiles(iconsDir, palette) {
  const { repaintDrawingFallbacks } = await import(
    new URL("../src/themes/drawing-palette.mjs", import.meta.url).href
  );
  const dir = join(iconsDir, PRIMITIVES_FOLDER);
  for (const name of primitiveFiles(dir)) {
    const file = join(dir, name);
    const text = readFileSync(file, "utf8");
    const painted = repaintDrawingFallbacks(text, palette);
    if (painted !== text) writeFileSync(file, painted);
  }
}

/**
 * Dev-server middleware: answers `/icons/illustration-primitives/<stem>.svg` with the file under
 * `<publicDir>/icons/` repainted in `palette()`'s colours. Anything else, a name that is not a
 * primitive file, or a link, is passed on.
 */
export function primitivesMiddleware({
  publicDir,
  palette = packDrawingPalette,
}) {
  return (request, response, next) => {
    const match = PRIMITIVE_URL.exec((request.url ?? "").split("?")[0]);
    if (
      !match ||
      !publicDir ||
      (request.method !== "GET" && request.method !== "HEAD")
    )
      return next();
    const dir = join(publicDir, "icons", PRIMITIVES_FOLDER);
    if (!primitiveFiles(dir).includes(match[1])) return next();
    Promise.all([
      palette(),
      import(
        new URL("../src/themes/drawing-palette.mjs", import.meta.url).href
      ),
    ])
      .then(([colours, { repaintDrawingFallbacks }]) => {
        const text = repaintDrawingFallbacks(
          readFileSync(join(dir, match[1]), "utf8"),
          colours,
        );
        response.setHeader("Content-Type", "image/svg+xml");
        response.setHeader("Cache-Control", "no-cache");
        response.end(request.method === "HEAD" ? undefined : text);
      })
      .catch(next);
  };
}

const ICON_TYPES = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json",
};

/**
 * Dev-server middleware: `/icons/index.json` as the layered index and `/icons/<set>/<file>` of a
 * pack set from its folder. Anything else (the base sets in `public/`) goes on to Vite.
 */
export function packIconsMiddleware(getPack) {
  return (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    let path;
    try {
      path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    } catch {
      return next();
    }
    if (!path.startsWith("/icons/")) return next();
    const loaded = getPack();
    const send = (type, body) => {
      res.statusCode = 200;
      res.setHeader("Content-Type", type);
      res.setHeader("Cache-Control", "no-cache");
      if (req.method === "HEAD") return res.end();
      if (typeof body === "string" || Buffer.isBuffer(body))
        return res.end(body);
      body.pipe(res);
    };
    if (path === "/icons/index.json")
      return send("application/json", iconIndexText(layeredIconIndex(loaded)));
    const [, , name, ...rest] = path.split("/");
    const set = packIconSets(loaded).find((s) => s.name === name);
    if (
      !set ||
      !rest.length ||
      rest.some((s) => !s || s.startsWith(".") || s.includes("\\"))
    )
      return next();
    const type = ICON_TYPES[extname(path).toLowerCase()];
    const file = join(set.dir, ...rest);
    let real;
    try {
      real = realpathSync(file);
    } catch {
      return next();
    }
    if (!type || !real.startsWith(set.dir + sep) || !lstatSync(file).isFile())
      return next();
    send(type, createReadStream(real));
  };
}

const PACK_MODULES = [
  PACK_MODULE,
  PACK_STYLES_MODULE,
  PACK_SERVER_MODULE,
  PACK_CURATION_MODULE,
];

/** The source of one pack module (`asset` as in `packModuleSource`). */
export function packModule(loaded, id, { asset = "vite" } = {}) {
  if (id === PACK_MODULE) return packModuleSource(loaded, { asset });
  if (id === PACK_STYLES_MODULE)
    return asset === "vite" ? packStylesSource(loaded) : "";
  if (id === PACK_SERVER_MODULE) return packServerSource(loaded);
  if (id === PACK_CURATION_MODULE) return packCurationSource(loaded);
  return null;
}

/**
 * Vite plugin serving the pack modules. The pack is loaded at build or dev-server start, so a
 * malformed pack stops the build with the loader's one-line message before any page is served.
 * `palette` is the async source of the catalog drawings' backup colours (DG-358; default: the
 * active pack's drawing palette).
 */
export function atlasPack({
  root,
  env = process.env,
  palette = packDrawingPalette,
} = {}) {
  let loaded = null;
  const load = () => (loaded ??= loadOrganizationPack({ root, env }));
  // DG-347: where a build copies `public/` (`icons/` among it), the pack's icon sets join it.
  let publicIcons = null;
  const startersModule = resolve(
    root ?? repositoryRoot,
    RELEASE_STARTERS_MODULE,
  );
  const designFilesModule = resolve(
    root ?? repositoryRoot,
    RELEASE_DESIGN_FILES_MODULE,
  );
  const designCatalog = resolve(root ?? repositoryRoot, BASE_DESIGN_CATALOG);
  let emitArtwork = false;
  return {
    name: "atlas-organization-pack",
    enforce: "pre",
    configResolved(config) {
      publicIcons =
        config.command === "build" &&
        config.publicDir &&
        config.build.copyPublicDir !== false &&
        !config.build.ssr &&
        existsSync(join(config.publicDir, "icons"))
          ? resolve(config.root, config.build.outDir, "icons")
          : null;
      // Only a build that copies the public folder ships /icons/design/; the others (the
      // managed build copies public/icons itself, the engine and the viewer) write no artwork.
      emitArtwork =
        config.command === "build" &&
        Boolean(config.publicDir) &&
        config.build.copyPublicDir !== false &&
        !config.build.ssr &&
        !config.build.lib;
    },
    configureServer(server) {
      server.middlewares.use(packIconsMiddleware(load));
      server.middlewares.use(
        primitivesMiddleware({ publicDir: server.config.publicDir, palette }),
      );
      server.middlewares.use((request, response, next) => {
        const favicon = faviconOf(load());
        if (!favicon || request.url?.split("?")[0] !== favicon.path)
          return next();
        response.setHeader("Content-Type", favicon.type);
        response.end(readFileSync(favicon.file));
      });
      // DG-348: the pack's artwork at the URL the base pieces use; only the declared files.
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0];
        const art = packDesignArtwork(load()).find(({ url }) => url === path);
        if (!art || (req.method !== "GET" && req.method !== "HEAD"))
          return next();
        res.setHeader("Content-Type", ARTWORK_TYPES[art.name.split(".").pop()]);
        res.setHeader("Cache-Control", "no-cache");
        res.end(req.method === "HEAD" ? undefined : readFileSync(art.file));
      });
    },
    buildStart() {
      const pack = load();
      packIconSets(pack);
    },
    resolveId(source) {
      if (PACK_MODULES.includes(source)) return resolved(source);
    },
    load(id) {
      const [file, query] = id.split("?");
      if (slashes(file) === BASE_THEME_DATA_FILE) {
        const pack = load();
        this.addWatchFile(join(pack.directory, "pack.json"));
        for (const field of [
          "theme.tokens",
          "theme.extensionDefaults",
          "theme.content",
        ])
          if (pack.files[field]) this.addWatchFile(pack.files[field]);
        for (const [field, file] of Object.entries(pack.files))
          if (field.startsWith("dialect.profiles.")) this.addWatchFile(file);
        return baseThemeDataSource(pack);
      }
      if (file === designFilesModule) {
        const pack = load();
        this.addWatchFile(join(pack.directory, "pack.json"));
        return releaseDesignFilesSource(pack);
      }
      if (file === designCatalog && query === "raw") {
        const pack = load();
        this.addWatchFile(join(pack.directory, "pack.json"));
        if (pack.files["decorations.catalog"])
          this.addWatchFile(pack.files["decorations.catalog"]);
        return `export default ${JSON.stringify(
          layeredDesignCatalogText({ root: root ?? repositoryRoot, pack }),
        )};`;
      }
      if (file === startersModule) {
        const pack = load();
        this.addWatchFile(join(pack.directory, "pack.json"));
        return releaseStartersSource(pack, { root: root ?? repositoryRoot });
      }
      const catalogFile = file === PACK_CATALOG_FILE;
      const iconsFile = file === PACK_ICONS_FILE;
      const source = PACK_MODULES.find((name) => id === resolved(name));
      if (!source && !catalogFile && !iconsFile) return;
      const pack = load();
      this.addWatchFile(join(pack.directory, "pack.json"));
      if (iconsFile) return packIconsSource(pack);
      if (catalogFile || source === PACK_CURATION_MODULE)
        for (const [field, file] of Object.entries(pack.files))
          if (field.startsWith("catalog.")) this.addWatchFile(file);
      return catalogFile ? packCatalogSource(pack) : packModule(pack, source);
    },
    // The favicon: linked from the page, served by the dev server and written beside the page
    // by a build that has one (never by the engine or viewer builds, which have no page).
    transformIndexHtml: {
      order: "post",
      handler() {
        const favicon = faviconOf(load());
        if (!favicon) return [];
        return [
          {
            tag: "link",
            attrs: { rel: "icon", type: favicon.type, href: favicon.path },
            injectTo: "head",
          },
        ];
      },
    },
    generateBundle() {
      if (emitArtwork)
        for (const { url, file } of packDesignArtwork(load()))
          this.emitFile({
            type: "asset",
            fileName: url.slice(1),
            source: readFileSync(file),
          });
      const favicon = faviconOf(load());
      const page = [...this.getModuleIds()].some((id) => id.endsWith(".html"));
      if (favicon && page)
        this.emitFile({
          type: "asset",
          fileName: favicon.path.slice(1),
          source: readFileSync(favicon.file),
        });
    },
    transform(code, id) {
      // Before Tailwind (both `pre`; this plugin is listed first), so it inlines the imports.
      if (
        !/\.css(?:\?|$)/.test(id) ||
        !code.includes("virtual:atlas-pack/styles")
      )
        return null;
      const pack = load();
      for (const file of packStyleFiles(pack)) this.addWatchFile(file);
      const inlined = inlinePackStyleImports(code, pack);
      return inlined === null ? null : { code: inlined, map: null };
    },
    async writeBundle() {
      if (!publicIcons) return;
      writePackIcons(load(), publicIcons);
      await repaintPrimitiveFiles(publicIcons, await palette());
    },
    watchChange(file) {
      if (
        loaded &&
        (file === join(loaded.directory, "pack.json") ||
          Object.values(loaded.files).includes(file))
      )
        loaded = null;
    },
  };
}
