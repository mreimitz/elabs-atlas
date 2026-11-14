// DG-346-b: the theme, fonts and scheme names come from the organization pack (docs/organization-pack.md,
// "Theme"). Every pack's committed token table matches its stylesheets and covers every property
// the default pack's theme defines; the core theme module takes names and storage keys from the
// manifest; the pack stylesheets reach the cascade where `src/index.css` imports them; core CSS
// keys dark mode on the neutral `data-color-scheme` marker.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  buildTokenTable,
  themeSources,
  tokenTableText,
} from "../build-theme-tokens.mjs";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
  resolvePackId,
} from "../../server/organization-pack.mjs";
import {
  atlasPack,
  inlinePackStyleImports,
} from "../../server/organization-pack-plugin.mjs";
import { resolve as resolveForTests } from "../css-test-loader.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";

const root = new URL("../../", import.meta.url);
const rootPath = fileURLToPath(root);
const PACKS = readdirSync(new URL("pack/", root), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const packOf = (id) => loadOrganizationPack({ root: rootPath, id });
/** The pack this repository runs when ATLAS_PACK is unset. */
const DEFAULT_PACK = resolvePackId({ root: rootPath, env: {} }).id;
/** The packs besides the neutral one. */
const OTHER_PACKS = PACKS.filter((id) => id !== NEUTRAL_PACK);
const tableOf = (pack) =>
  JSON.parse(readFileSync(pack.files["theme.tokens"], "utf8"));
const propertiesOf = (scheme) =>
  new Set([...Object.keys(scheme.tokens), ...Object.keys(scheme.atlas)]);
/** Every custom property a stylesheet declares (`--name:`), comments left out. */
const declaredProperties = (file) =>
  new Set(
    [
      ...readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .matchAll(/(--[A-Za-z0-9_-]+)\s*:/g),
    ].map(([, name]) => name),
  );

test("the default pack and the neutral pack both carry a theme", () => {
  assert.ok(PACKS.includes(NEUTRAL_PACK), PACKS.join(", "));
  assert.ok(PACKS.includes(DEFAULT_PACK), DEFAULT_PACK);
  for (const id of PACKS) {
    const { files, manifest } = packOf(id);
    assert.ok(files["theme.tokens"], `${id}: theme.tokens`);
    assert.ok(files["theme.extensionDefaults"], `${id}: extensionDefaults`);
    assert.match(manifest.theme.version, /^\d+\.\d+\.\d+$/, id);
  }
});

test("every pack's committed token table equals the table built from its stylesheets", () => {
  for (const id of PACKS) {
    const pack = packOf(id);
    assert.equal(
      readFileSync(pack.files["theme.tokens"], "utf8").trim(),
      tokenTableText(buildTokenTable(root, id)).trim(),
      `${id}: run ATLAS_PACK=${id} pnpm theme:tokens`,
    );
    assert.deepEqual(Object.keys(tableOf(pack).schemes), [
      pack.manifest.theme.schemes.light,
      pack.manifest.theme.schemes.dark,
    ]);
  }
});

/** A property whose name carries one of pack `id`'s guard words is that organization's own. */
const ownProperty = (id, name) =>
  (packOf(id).manifest.guard?.words ?? []).some((word) =>
    name.toLowerCase().includes(word.toLowerCase()),
  );

test("the neutral theme defines every property every other pack's theme defines, with system fonts", () => {
  const neutral = packOf(NEUTRAL_PACK);
  const n = tableOf(neutral).schemes;
  for (const id of OTHER_PACKS) {
    const other = packOf(id);
    const q = tableOf(other).schemes;
    for (const scheme of ["light", "dark"]) {
      const want = propertiesOf(q[other.manifest.theme.schemes[scheme]]);
      const have = propertiesOf(n[neutral.manifest.theme.schemes[scheme]]);
      assert.deepEqual(
        [...want].filter((name) => !have.has(name) && !ownProperty(id, name)),
        [],
        `neutral ${scheme} misses properties of ${id}`,
      );
    }
  }
  for (const scheme of ["light", "dark"]) {
    const atlas = n[neutral.manifest.theme.schemes[scheme]].atlas;
    for (const font of ["--font-sans", "--font-display", "--font-mono"])
      assert.doesNotMatch(atlas[font], /Source Sans|Inter\b|Source Code/, font);
  }
  // Every custom property another pack's scheme stylesheet declares, the neutral one declares
  // too: a token missing from a neutral stylesheet (and so from its table) fails here.
  const sheets = (pack) =>
    Object.fromEntries(
      (pack.manifest.theme.css ?? []).map((_, index) => {
        const file = pack.files[`theme.css.${index}`];
        const text = readFileSync(file, "utf8");
        const scheme = ["light", "dark"].find((name) =>
          text.includes(`[data-theme="${pack.manifest.theme.schemes[name]}"]`),
        );
        return [scheme, declaredProperties(file)];
      }),
    );
  const neutralSheets = sheets(neutral);
  for (const id of OTHER_PACKS) {
    const otherSheets = sheets(packOf(id));
    for (const scheme of ["light", "dark"]) {
      assert.ok(otherSheets[scheme]?.size, `${id} ${scheme} stylesheet`);
      assert.deepEqual(
        [...otherSheets[scheme]].filter(
          (name) => !neutralSheets[scheme]?.has(name) && !ownProperty(id, name),
        ),
        [],
        `the neutral ${scheme} stylesheet misses ${id} custom properties`,
      );
    }
  }
  assert.equal(neutral.manifest.theme.fonts, undefined);
  for (const file of Object.values(themeSources(neutral)))
    assert.doesNotMatch(
      readFileSync(new URL(file, root), "utf8"),
      /@font-face|url\(/,
    );
});

test("the pack's stylesheets replace the styles import in place, fonts first", () => {
  for (const id of PACKS) {
    const pack = packOf(id);
    const code = `@import "a.css";\n@import "virtual:atlas-pack/styles";\n@import 'b.css';\n`;
    const files = [
      ...(pack.manifest.theme.fonts ?? []),
      ...(pack.manifest.theme.css ?? []),
    ].map((file) => `${pack.directory}/${file}`.split("\\").join("/"));
    assert.equal(
      inlinePackStyleImports(code, pack),
      `@import "a.css";\n${files.map((file) => `@import ${JSON.stringify(file)};`).join("\n")}\n@import 'b.css';\n`,
    );
    // No marker: nothing to transform.
    assert.equal(inlinePackStyleImports("a{}", pack), null);
  }
});

test("core CSS keys light and dark on data-color-scheme, never on a scheme name", () => {
  const index = readFileSync(new URL("src/index.css", root), "utf8");
  assert.match(
    index,
    /@custom-variant dark \(&:where\(\[data-color-scheme="dark"\], \[data-color-scheme="dark"\] \*\)\);/,
  );
  assert.match(index, /@import "virtual:atlas-pack\/styles";/);
  // Every scheme-name selector stands beside its marker twin (comment-marks-shapes.test.mjs
  // still reads the comment inks under the default pack's names); no rule keys on a name alone.
  // Every pack's scheme names, each with the scheme it names.
  const schemeByName = new Map(
    PACKS.flatMap((id) =>
      ["light", "dark"].map((scheme) => [
        packOf(id).manifest.theme.schemes[scheme],
        scheme,
      ]),
    ),
  );
  const names = [...schemeByName.keys()]
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  for (const file of [
    "src/index.css",
    "src/managed/blocks/whitepaper-blocks.css",
  ]) {
    const css = readFileSync(new URL(file, root), "utf8");
    const named = [
      ...css.matchAll(
        new RegExp(
          `\\[data-theme="(${names})"\\],\\s*\\[data-color-scheme="(light|dark)"\\]`,
          "g",
        ),
      ),
    ];
    for (const [, name, scheme] of named)
      assert.equal(schemeByName.get(name), scheme, file);
    const rest = named.reduce((text, [match]) => text.replace(match, ""), css);
    assert.doesNotMatch(rest, new RegExp(`data-theme="(?:${names})"`), file);
  }
});

/** The core theme module, built with pack `id`. */
const appTheme = async (id) =>
  (
    await runnerImport(`${rootPath}src/themes/app-theme.ts`, {
      root: rootPath,
      configFile: false,
      logLevel: "error",
      plugins: [atlasPack({ env: { ATLAS_PACK: id } })],
    })
  ).module;

test("the core theme module takes names, family and storage keys from the manifest", async () => {
  for (const id of PACKS) {
    const { manifest } = packOf(id);
    const { light, dark } = manifest.theme.schemes;
    const theme = await appTheme(id);
    assert.equal(theme.LIGHT_THEME, light, id);
    assert.equal(theme.DARK_THEME, dark, id);
    assert.equal(
      theme.THEME_STORAGE_KEY,
      `${manifest.theme.storagePrefix}-theme`,
      id,
    );
    assert.equal(
      theme.THEME_PREFERENCE_STORAGE_KEY,
      `${manifest.theme.storagePrefix}-theme-preference`,
      id,
    );
    assert.deepEqual(
      theme.appThemes.map((entry) => [entry.value, entry.dark, entry.family]),
      [
        [light, false, id],
        [dark, true, id],
      ],
      id,
    );
    assert.deepEqual(theme.schemeAttributes("dark"), {
      "data-theme": dark,
      "data-color-scheme": "dark",
    });
    assert.equal(theme.schemeOf(light), "light", id);
    assert.equal(theme.schemeOf(dark), "dark", id);
    // Another pack's scheme name is not this pack's.
    for (const other of PACKS)
      for (const name of Object.values(packOf(other).manifest.theme.schemes))
        if (name !== light && name !== dark)
          assert.equal(theme.schemeOf(name), undefined, `${id}: ${name}`);
  }

  const neutral = await appTheme(NEUTRAL_PACK);
  assert.equal(neutral.LIGHT_THEME, "light");
  assert.equal(neutral.DARK_THEME, "dark");
  assert.equal(neutral.THEME_STORAGE_KEY, "atlas-theme");
  assert.equal(neutral.themeName("dark"), "dark");
  assert.equal(neutral.schemeOf("acme-dark"), undefined);
  assert.deepEqual(
    neutral.appThemes.map((theme) => theme.family),
    ["neutral", "neutral"],
  );
});

test("the scheme marker follows data-theme and is absent for a name the pack does not own", async () => {
  const { markScheme } = await appTheme(DEFAULT_PACK);
  const { light, dark } = packOf(DEFAULT_PACK).manifest.theme.schemes;
  const element = () => {
    const attributes = new Map();
    return {
      attributes,
      getAttribute: (name) => attributes.get(name) ?? null,
      setAttribute: (name, value) => attributes.set(name, String(value)),
      removeAttribute: (name) => attributes.delete(name),
    };
  };
  const el = element();
  el.setAttribute("data-theme", dark);
  markScheme(el);
  assert.equal(el.getAttribute("data-color-scheme"), "dark");
  el.setAttribute("data-theme", light);
  markScheme(el);
  assert.equal(el.getAttribute("data-color-scheme"), "light");
  el.setAttribute("data-theme", "acme-dark");
  markScheme(el);
  assert.equal(el.getAttribute("data-color-scheme"), null);
});

test("a runnerImport without a configuration resolves the pack modules", async () => {
  // runnerImport never reads vite.config.ts; the test loader's Vite adds the plugin.
  const { LIGHT_THEME } = (
    await runnerImport(`${rootPath}src/themes/app-theme.ts`, { root: rootPath })
  ).module;
  assert.equal(
    LIGHT_THEME,
    loadOrganizationPack({ root: rootPath }).manifest.theme.schemes.light,
  );
});

/** The pack plugins a test Vite server runs with. */
const packPlugins = (server) =>
  server.config.plugins.filter(
    (plugin) => plugin.name === "atlas-organization-pack",
  );

test("a test's Vite server runs the pack plugin exactly once", async () => {
  const configs = {
    // Inline and without the plugin: the test loader's Vite adds it.
    inline: { root: rootPath, configFile: false, plugins: [] },
    // Inline with its own plugin (nested, as Vite allows): left alone.
    own: { root: rootPath, configFile: false, plugins: [[atlasPack()]] },
    // vite.config.ts lists the plugin: nothing added (two plugins drew two favicon links).
    file: { root: rootPath },
  };
  for (const [name, config] of Object.entries(configs)) {
    const server = await testViteServer({
      ...config,
      logLevel: "silent",
      server: { middlewareMode: true },
      appType: "custom",
    });
    try {
      assert.equal(packPlugins(server).length, 1, name);
    } finally {
      await server.close();
    }
  }
});

test("only test code gets the test loader's Vite; build scripts and configs get Vite itself", async () => {
  const real = { url: "file:///vite/index.js" };
  const next = async () => real;
  const from = async (path) =>
    (
      await resolveForTests(
        "vite",
        { parentURL: new URL(path, root).href },
        next,
      )
    ).url;
  for (const path of [
    "scripts/tests/organization-pack-theme.test.mjs",
    "scripts/tests/helpers/vite-server.mjs",
    "scripts/integration/managed-areas.test.mjs",
    "tests/story-player/history-harness/main.tsx",
    // `node --import ./scripts/register-css-test-loader.mjs --eval`, as tests start children.
    "[eval1]",
  ])
    assert.match(await from(path), /^atlas-pack:vite\?real=/, path);
  // A build script or configuration that lost atlasPack() must fail as it would in a real build.
  for (const path of [
    "vite.config.ts",
    "scripts/build-managed.mjs",
    "scripts/build-managed-engine.mjs",
    "scripts/build-viewer.mjs",
    "scripts/dev-managed.mjs",
    "server/spec-bridge.mjs",
    "node_modules/@vitejs/plugin-react/dist/index.js",
  ])
    assert.equal(await from(path), real.url, path);
});
