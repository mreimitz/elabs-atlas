// The organization pack in a Vite build (docs/organization-pack.md, "In the browser build"): the
// virtual modules carry the manifest, ship brand images and stylesheets as build assets, follow
// the selection rule, and a malformed pack stops the build with the loader's message.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = [
  'import "virtual:atlas-pack/styles";',
  'import pack, { brand } from "virtual:atlas-pack";',
  "globalThis.__pack = { id: pack.id, light: pack.theme.schemes.light, logo: brand.logo, header: brand.email.header };",
  "",
].join("\n");

function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-pack-vite-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

/** Builds entry.js of `dir` with only the pack plugin; returns the output files. */
async function bundle(dir, plugin) {
  const result = await build({
    root: dir,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: "silent",
    plugins: [plugin],
    build: {
      write: false,
      assetsInlineLimit: 0,
      rollupOptions: { input: join(dir, "entry.js") },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs.flatMap((output) => output.output);
}

const textOf = (file) =>
  file.type === "chunk" ? file.code : String(Buffer.from(file.source));

test("vite build: manifest data, brand images as assets and the stylesheets in manifest order", async () => {
  const dir = tree({
    "entry.js": ENTRY,
    "pack/acme/pack.json": JSON.stringify({
      contract: 2,
      atlas: ">=0.1.0 <1.0.0",
      id: "acme",
      organization: { name: "Example Org", shortName: "Example" },
      product: { name: "Atlas", wording: {} },
      theme: {
        schemes: { light: "acme-light", dark: "acme-dark" },
        storagePrefix: "acme",
        fonts: ["fonts/fonts.css"],
        css: ["theme/theme.css"],
      },
      brand: {
        logo: "brand/logo.svg",
        email: { header: "brand/header.png" },
      },
    }),
    "pack/acme/fonts/fonts.css": ".pack-font-marker{color:red}\n",
    "pack/acme/theme/theme.css": ".pack-theme-marker{color:blue}\n",
    "pack/acme/brand/logo.svg":
      '<svg xmlns="http://www.w3.org/2000/svg"><rect id="pack-logo-marker"/></svg>\n',
    "pack/acme/brand/header.png": "not-really-a-png",
    "pack/acme/split/notes.md": "working material",
  });
  try {
    const files = await bundle(dir, atlasPack({ root: dir, env: {} }));
    const code = files
      .filter((file) => file.type === "chunk")
      .map(textOf)
      .join("\n");
    assert.match(code, /"acme-light"/);
    assert.match(code, /storagePrefix/);
    assert.doesNotMatch(
      code,
      /brand\/logo\.svg|theme\/theme\.css/,
      "no pack paths reach the browser",
    );
    const assets = files.filter((file) => file.type === "asset");
    const logo = assets.find((file) => /logo-.*\.svg$/.test(file.fileName));
    assert.ok(logo, "the logo ships as a fingerprinted asset");
    assert.match(textOf(logo), /pack-logo-marker/);
    assert.ok(code.includes(logo.fileName), "brand.logo is the asset URL");
    assert.ok(assets.some((file) => /header-.*\.png$/.test(file.fileName)));
    const css = assets
      .filter((file) => file.fileName.endsWith(".css"))
      .map(textOf)
      .join("");
    const font = css.indexOf("pack-font-marker");
    const theme = css.indexOf("pack-theme-marker");
    assert.ok(
      font >= 0 && theme > font,
      "fonts first, then the theme stylesheets",
    );
    assert.ok(
      files.every((file) => !/notes/.test(file.fileName)),
      "split/ never reaches the build",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("vite build: a malformed pack stops the build with the loader's one-line message", async () => {
  const dir = tree({
    "entry.js": ENTRY,
    "pack/acme/pack.json": JSON.stringify({ contract: 0, id: "acme" }),
  });
  try {
    await assert.rejects(
      bundle(dir, atlasPack({ root: dir, env: {} })),
      /Organization pack "acme": contract 0 is too old/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("vite build of the repository's packs: by ATLAS_PACK and by the default rule", async () => {
  const dir = tree({ "entry.js": ENTRY });
  try {
    const built = async (env) => {
      const files = await bundle(dir, atlasPack({ root: repository, env }));
      return files
        .filter((file) => file.type === "chunk")
        .map(textOf)
        .join("\n");
    };
    assert.match(
      await built({ ATLAS_PACK: NEUTRAL_PACK }),
      new RegExp(`\\bid"?:\\s*"${NEUTRAL_PACK}"`),
    );
    const active = loadOrganizationPack({ env: {} });
    const code = await built({});
    assert.match(code, new RegExp(`\\bid"?:\\s*"${active.id}"`));
    assert.ok(
      code.includes(JSON.stringify(active.manifest.theme.schemes.light)),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
