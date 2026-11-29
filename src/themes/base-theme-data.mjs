/**
 * The shipped base theme's data (DG-320) of the active organization pack: its token table
 * (`theme.tokens`), its extension defaults (`theme.extensionDefaults`), the table's scheme
 * keys, (DG-354) the dialect alias tables and drawing styles and (DG-352) the pack's texts, so the server, the PDF, the published viewer and the browser resolve themes against the
 * same values without a DOM (docs/organization-pack.md, "Theme").
 *
 * The build provides this module's content (`baseThemeDataSource` in
 * server/organization-pack-plugin.mjs): every Vite build and dev server with `atlasPack()` (the
 * app, the viewer, the content engine) replaces it with the active pack's data, and the managed
 * runtime and ops staging (scripts/build-managed.mjs) write that generated module in its place,
 * so the production runtime holds the data and never reads pack/. Only a repository checkout
 * runs this source (unit tests, dev servers, scripts in plain Node): it reads the active pack
 * through the Node loader. The specifiers are computed so no bundler or runtime import check
 * follows them.
 */
const at = (name) =>
  new URL(["..", "..", "server", name].join("/"), import.meta.url).href;
const [
  { loadOrganizationPack },
  {
    baseThemeData,
    dialectAliases: aliasesOf,
    dialectStyle: styleOf,
    packTexts,
  },
] = await Promise.all([
  import(at("organization-pack.mjs")),
  import(at("organization-pack-plugin.mjs")),
]);
const pack = loadOrganizationPack();
const data = baseThemeData(pack);

/** `{ roles, follows }` of the pack's extension defaults file. */
export const extensionDefaultsData = data.extensionDefaults;

/**
 * The pack's content theme (`theme.content`): the label, description and colour groups of the
 * seeded theme `corporate`, its `confirmWithBrand` list and its document designs' descriptions
 * (`documentDesigns`). src/themes/corporate/ reads it, so no organization's colours live in core.
 */
export const contentThemeData = data.content;

/** The token table's scheme keys: `{ light, dark }` (the pack's `theme.schemes`). */
export const baseSchemes = data.schemes;

/**
 * The pack's dialect alias tables (`dialect.aliases`): `{ keys, themes, issueCodes, labels }`.
 * src/spec reads them through src/spec/dialect/aliases.ts (docs/organization-pack.md, "Dialect
 * aliases").
 */
export const dialectAliases = aliasesOf(pack);

/**
 * The pack's drawing styles: `{ profiles, themeFamily }`, the text of each base profile the pack
 * replaces (`dialect.profiles`, by canonical id) and its theme family (`dialect.themeFamily`, or
 * null). src/style reads them (docs/organization-pack.md, "Dialect aliases").
 */
export const dialectStyle = styleOf(pack);

/**
 * The pack's texts core modules read wherever they run: `{ wording, iconPacks, releaseNotes,
 * releaseEntries }` (`packTexts` in server/organization-pack-plugin.mjs;
 * docs/organization-pack.md, Wording).
 */
export const packText = packTexts(pack);

/** The base theme's token table (`scripts/build-theme-tokens.mjs` writes it). */
export default data.tokens;
