// DG-346: the base theme data (token table, extension defaults, scheme keys) the server, the PDF
// and theme resolution read is the ACTIVE organization pack's (docs/organization-pack.md,
// "Theme"). The core module src/themes/base-theme-data.mjs names no pack: the build provides its
// content (the Vite plugin, the managed runtime and ops staging), and a repository checkout reads
// the active pack through the Node loader.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runnerImport } from "vite";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";
import { readGuard } from "../check-organization-words.mjs";
import {
  BASE_THEME_DATA_MODULE,
  atlasPack,
  baseThemeDataSource,
} from "../../server/organization-pack-plugin.mjs";
import { stagedModuleText } from "../build-managed.mjs";
import table, {
  baseSchemes,
  extensionDefaultsData,
} from "../../src/themes/base-theme-data.mjs";
import { SHIPPED_BASE } from "../../src/spec/theme-resolution.mjs";

const rootPath = fileURLToPath(new URL("../../", import.meta.url));
const packOf = (id) => loadOrganizationPack({ root: rootPath, id, log: null });
/** Every pack of this checkout, and those besides the neutral one. */
const PACKS = readdirSync(join(rootPath, "pack"))
  .filter((id) => existsSync(join(rootPath, "pack", id, "pack.json")))
  .sort();
const OTHER_PACKS = PACKS.filter((id) => id !== NEUTRAL_PACK);
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * The words that name an organization: the id and the organization's names of every pack
 * under pack/ other than the neutral one, plus the guard words of every pack
 * (scripts/check-organization-words.mjs). The neutral pack's output may contain none of them.
 */
function readOrganizationWords(base) {
  const words = new Set(
    readGuard(base).words.map((word) => word.toLowerCase()),
  );
  for (const id of readdirSync(join(base, "pack"))) {
    const file = join(base, "pack", id, "pack.json");
    if (id === NEUTRAL_PACK || !existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    for (const word of [
      manifest.id,
      manifest.organization?.name,
      manifest.organization?.shortName,
    ])
      if (word) words.add(word.toLowerCase());
  }
  return [...words];
}
const organizationWordList = readOrganizationWords(rootPath);

const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const dataOf = (pack) => ({
  table: json(pack.files["theme.tokens"]),
  defaults: json(pack.files["theme.extensionDefaults"]),
  schemes: pack.manifest.theme.schemes,
});
/** The exports of a module text, evaluated from a data: URL. */
const evaluate = async (text) =>
  import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`);

/** What theme resolution sees under `env`, from a child process (`root` as the repository). */
function childView({ env = {}, root = rootPath, loader = true } = {}) {
  const script = `
    const at = (path) => new URL(path, ${JSON.stringify(pathToFileURL(join(root, "/")).href)}).href;
    const data = await import(at("src/themes/base-theme-data.mjs"));
    const { SHIPPED_BASE } = await import(at("src/spec/theme-resolution.mjs"));
    const { themePropertyNames } = await import(at("src/spec/theme-css.mjs"));
    const { EXTENSION_DEFAULTS } = await import(at("src/themes/extension-defaults.mjs"));
    process.stdout.write(JSON.stringify({
      schemes: data.baseSchemes,
      table: data.default,
      defaults: data.extensionDefaultsData,
      light: SHIPPED_BASE.tokens.light,
      atlasDark: SHIPPED_BASE.atlas.dark,
      properties: themePropertyNames().size,
      roles: Object.keys(EXTENSION_DEFAULTS.brand ?? {}).length,
    }));`;
  const args = [
    ...(loader
      ? ["--import", join(rootPath, "scripts/register-css-test-loader.mjs")]
      : []),
    "--input-type=module",
    "-e",
    script,
  ];
  const childEnv = { ...process.env, ...env };
  for (const [name, value] of Object.entries(env))
    if (value === undefined) delete childEnv[name];
  return JSON.parse(
    execFileSync(process.execPath, args, {
      cwd: root,
      env: childEnv,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
}

test("the base theme module holds the active pack's table, defaults and scheme keys", () => {
  const active = loadOrganizationPack({ root: rootPath, log: null });
  const want = dataOf(active);
  assert.deepEqual(table, want.table);
  assert.deepEqual(extensionDefaultsData, want.defaults);
  assert.deepEqual(baseSchemes, want.schemes);
  assert.deepEqual(
    SHIPPED_BASE.tokens.light,
    want.table.schemes[want.schemes.light].tokens,
  );
  assert.deepEqual(
    SHIPPED_BASE.atlas.dark,
    want.table.schemes[want.schemes.dark].atlas,
  );
});

test("the base theme module's source names no pack and imports no pack file", () => {
  const source = readFileSync(join(rootPath, BASE_THEME_DATA_MODULE), "utf8");
  // No string names a pack folder or file; no word names the organization.
  assert.doesNotMatch(source, /["'`][^"'`\n]*pack\/[^"'`\n]*["'`]/);
  if (organizationWordList.length)
    assert.doesNotMatch(
      source,
      new RegExp(
        `\\b(?:${organizationWordList.map(escapeRegExp).join("|")})\\b`,
        "i",
      ),
    );
  // Another pack's own scheme names (its light and dark theme names).
  const packSchemeNames = OTHER_PACKS.flatMap((id) =>
    Object.values(packOf(id).manifest.theme.schemes),
  ).filter((name) => name !== "light" && name !== "dark");
  for (const file of [
    "src/spec/theme-resolution.mjs",
    "src/spec/theme-css.mjs",
  ])
    for (const name of packSchemeNames)
      assert.doesNotMatch(
        readFileSync(join(rootPath, file), "utf8"),
        new RegExp(`schemes\\[["\`]${escapeRegExp(name)}`),
        `${file} looks schemes up by the pack's names (baseSchemes)`,
      );
});

test("the generated module (build and staging) is data only and equals the source's view", async () => {
  for (const id of PACKS) {
    const pack = packOf(id);
    const text = baseThemeDataSource(pack);
    assert.doesNotMatch(text, /\bimport\b/, id);
    const module = await evaluate(text);
    const want = dataOf(pack);
    assert.deepEqual(module.default, want.table, id);
    assert.deepEqual(module.extensionDefaultsData, want.defaults, id);
    assert.deepEqual(module.baseSchemes, want.schemes, id);
  }
  // The runtime and ops staging write the active pack's generated module, never the source.
  const staged = String(
    await stagedModuleText(rootPath, BASE_THEME_DATA_MODULE),
  );
  assert.equal(
    staged,
    baseThemeDataSource(loadOrganizationPack({ root: rootPath, log: null })),
  );
  assert.doesNotMatch(staged, /\bimport\b|pack\//);
});

test("a Vite build with the pack plugin resolves themes against that pack's table", async () => {
  const neutral = dataOf(packOf("neutral"));
  const { module } = await runnerImport(
    `${rootPath}src/spec/theme-resolution.mjs`,
    {
      root: rootPath,
      configFile: false,
      logLevel: "error",
      plugins: [atlasPack({ env: { ATLAS_PACK: "neutral" } })],
    },
  );
  assert.deepEqual(
    module.SHIPPED_BASE.tokens.light,
    neutral.table.schemes[neutral.schemes.light].tokens,
  );
});

test("under ATLAS_PACK=neutral theme resolution uses the neutral table", () => {
  const neutral = dataOf(packOf("neutral"));
  const view = childView({ env: { ATLAS_PACK: "neutral" } });
  assert.deepEqual(view.schemes, { light: "light", dark: "dark" });
  assert.deepEqual(view.table, neutral.table);
  assert.deepEqual(view.defaults, neutral.defaults);
  assert.deepEqual(view.light, neutral.table.schemes.light.tokens);
  assert.deepEqual(view.atlasDark, neutral.table.schemes.dark.atlas);
  for (const id of OTHER_PACKS) {
    const other = dataOf(packOf(id));
    assert.notDeepEqual(
      view.light,
      other.table.schemes[other.schemes.light].tokens,
      id,
    );
  }
  assert.ok(view.properties > 0 && view.roles > 0);
});

test("a checkout with only the neutral pack loads the theme modules with the neutral pack", (t) => {
  const copy = mkdtempSync(join(tmpdir(), "atlas-pack-base-theme-"));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  for (const path of [
    "package.json",
    "schema/organization-pack.v2.json",
    "server/organization-pack.mjs",
    "server/organization-pack-plugin.mjs",
    // DG-348: the plugin's starter and decoration readers.
    "server/organization-pack-starters.mjs",
    "server/organization-pack-decorations.mjs",
    "src/catalog/pack-catalog.mjs",
    "src/spec/pack-layering.mjs",
    "src/themes/base-theme-data.mjs",
    "src/themes/extension-defaults.mjs",
    "src/spec/theme-resolution.mjs",
    // DG-611: theme resolution re-exports the follow word from its own module.
    "src/spec/design-follow.mjs",
    "src/spec/theme-css.mjs",
    // DG-549 part 2: theme-css draws a theme's own font files through their private names.
    "src/spec/theme-typefaces.mjs",
    // DG-550: the plugin derives an edition's diagram look from its profiles.
    "src/spec/theme-diagram-look.mjs",
    "src/style/profiles",
    "src/spec/semver.mjs",
    "pack/neutral",
  ])
    cpSync(join(rootPath, path), join(copy, path), { recursive: true });
  symlinkSync(join(rootPath, "node_modules"), join(copy, "node_modules"));
  const neutral = dataOf(packOf("neutral"));
  // Plain Node, ATLAS_PACK unset: the only pack is neutral.
  const view = childView({
    root: copy,
    loader: false,
    env: { ATLAS_PACK: undefined },
  });
  assert.deepEqual(view.schemes, neutral.schemes);
  assert.deepEqual(view.light, neutral.table.schemes.light.tokens);
  assert.ok(view.properties > 0 && view.roles > 0);
});
