/**
 * The organization's name, the product wording and the email images, read from the active
 * organization pack (docs/organization-pack.md, "Wording"); the server counterpart of
 * src/pack/wording.ts. The production runtime has no pack files: it reads the pack through the
 * private content engine, which bundles the build-time module `virtual:atlas-pack/server`.
 * Under the unit-test loader (scripts/css-test-loader.mjs) that module is served directly, so
 * tests need no built engine.
 */

// Not a literal specifier: the runtime import check (scripts/build-managed.mjs) would read it
// as a package. Plain Node refuses the scheme at once and the engine is used.
const PACK_SERVER_MODULE = ["virtual", "atlas-pack/server"].join(":");

const ENGINE_URL = new URL(
  "../../.managed/content-engine.mjs",
  import.meta.url,
);

/**
 * `{ pack, emailImages }` from the test loader's module, else the content engine, else (outside
 * production only) the repository's pack/. The options exist for tests.
 */
export async function loadPackData({
  serverModule = PACK_SERVER_MODULE,
  engineUrl = ENGINE_URL,
  env = process.env,
} = {}) {
  try {
    const module = await import(serverModule);
    return { pack: module.pack, emailImages: module.emailImages };
  } catch (error) {
    if (
      error?.code !== "ERR_UNSUPPORTED_ESM_URL_SCHEME" &&
      error?.code !== "ERR_MODULE_NOT_FOUND"
    )
      throw error;
  }
  let engine;
  try {
    engine = await import(engineUrl.href);
  } catch (error) {
    if (error?.code !== "ERR_MODULE_NOT_FOUND" || error.url !== engineUrl.href)
      throw error;
    if (env.NODE_ENV === "production")
      throw new Error(
        `Organization pack unavailable: content engine missing (${engineUrl.pathname}). Build it with pnpm build:managed.`,
      );
    return repositoryPackData();
  }
  if (!engine.organizationPack)
    throw new Error(
      "The content engine (.managed/content-engine.mjs) was built before the organization pack and has no organizationPack export: rebuild with `node scripts/build-managed-engine.mjs`.",
    );
  return {
    pack: engine.organizationPack,
    emailImages: engine.organizationEmailImages,
  };
}

/**
 * A repository checkout with no built engine (unit tests that start the server in plain Node)
 * reads pack/ through the build-time loader. A production runtime never gets here: it refuses
 * (NODE_ENV=production) before reading pack/, and it stages neither pack/ nor these build-time
 * modules, so the specifiers are computed and the runtime import check does not ask for them.
 */
async function repositoryPackData() {
  const at = (name) => new URL(`../${name}`, import.meta.url).href;
  const [{ loadOrganizationPack }, { packServerData }] = await Promise.all([
    import(at("organization-pack.mjs")),
    import(at("organization-pack-plugin.mjs")),
  ]);
  return packServerData(loadOrganizationPack());
}

const data = await loadPackData();

/** The organization's name as shown to people. */
export const organizationName = data.pack.organization.name;
/** The organization's short name. */
export const organizationShortName = data.pack.organization.shortName;
/**
 * DG-401 slice C1: the names in effect, the pack's unless the start set an
 * override (start.mjs, from config.organizationOverride: the environment,
 * else what the setup wizard stored). Plain text; every reader escapes it.
 */
let override = Object.freeze({ name: null, shortName: null });
export function setOrganizationOverride({
  name = null,
  shortName = null,
} = {}) {
  override = Object.freeze({ name, shortName });
}
export function currentOrganization() {
  return Object.freeze({
    name: override.name ?? organizationName,
    shortName: override.shortName ?? organizationShortName,
  });
}
/** The product's name. */
export const productName = data.pack.product.name;

/**
 * The pack's stored colour scheme names, light then dark (`theme.schemes`). The hosted contract
 * reads them as the vocabulary `theme.schemes` (server/managed/managed-contract.mjs).
 */
export const themeSchemes = Object.freeze([
  data.pack.theme.schemes.light,
  data.pack.theme.schemes.dark,
]);
/**
 * The theme names the pack reserves (`theme.reservedNames`; none when absent): names no stored
 * theme may take, besides the core's `base` (server/managed/theme.mjs).
 */
export const packReservedThemeNames = Object.freeze([
  ...(data.pack.theme.reservedNames ?? []),
]);

/** How the pack spells the canonical visual style profile `marketecture` (`dialect.aliases.styles`). */
const visualProfile =
  Object.entries(data.pack.dialect?.aliases?.styles ?? {}).find(
    ([alias, canonical]) =>
      canonical === "marketecture" && alias !== "marketecture",
  )?.[0] ?? "marketecture";
/**
 * The style profile ids in the pack's spelling, technical then visual. The hosted contract reads
 * them as the vocabulary `style.profiles`.
 */
export const styleProfiles = Object.freeze(["atlas-clean", visualProfile]);
/** What a workspace's visual style may be: `inherit` or the visual profile (`style.visualChoices`). */
export const styleVisualChoices = Object.freeze(["inherit", visualProfile]);

const NAMES = Object.freeze({
  organization: organizationName,
  organizationShort: organizationShortName,
  product: productName,
});

/**
 * `template` with `{organization}`, `{organizationShort}` and `{product}` replaced by the pack's
 * names, and any other `{name}` by `values[name]`. A placeholder with no value stays as written.
 */
export function fillWording(template, values = {}) {
  return template.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (whole, name) => {
    const value = values[name] ?? NAMES[name];
    return value === undefined ? whole : value;
  });
}

/** The pack's text for `key`, else the core's `fallback`; placeholders filled. */
export function wording(key, fallback, values) {
  const own = Object.prototype.hasOwnProperty.call(
    data.pack.product.wording,
    key,
  )
    ? data.pack.product.wording[key]
    : undefined;
  return fillWording(own ?? fallback, values);
}

/** The organization's website (`organization.website`) as written, or "" when it has none. */
export function organizationWebsite() {
  return wording("organization.website", "");
}

/**
 * The pack's email images by key (`logo`, `logo-dark`, `blueprint`, `blueprint-dark`), each
 * `{ name, contentId, contentType, contentBytes }` (base64). A pack may supply none of them.
 */
export const EMAIL_IMAGES = Object.freeze(
  Object.fromEntries(
    Object.entries(data.emailImages ?? {}).map(([key, image]) => [
      key,
      Object.freeze({ ...image }),
    ]),
  ),
);

/**
 * DG-352: the starter items the first hosted release seeded (`starters.firstRelease`, release
 * paths); server/managed/starter-seed.mjs, `FIRST_RELEASE_STARTERS`. Empty without one.
 */
export const firstReleaseStarters = Object.freeze([
  ...(data.pack.firstReleaseStarters ?? []),
]);

/**
 * DG-352: the served-text helpers over the active pack (`guidance` slots, the dialect's key
 * spellings, the pack's icon sets and vendors); server/authoring-guidance.mjs, `packGuidance`.
 */
export const {
  guidance,
  dialectKeySpelling,
  illustrationIconSet,
  shelflessIconSets,
  packIconPacks,
  packCatalogVendors,
  vendorExamples,
  catalogEntryExample,
  withPackIconPacks,
  iconSetInText,
  blockIconSet,
  illustrationIconField,
} = packGuidance(data.pack);

import { packGuidance } from "../authoring-guidance.mjs";
