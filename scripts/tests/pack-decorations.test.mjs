/**
 * DG-348: the document decorations come from the organization pack: the shared modules carry the
 * active pack's slug list and logo, the neutral pack serves the base pieces only, and a pack's
 * pieces layer over the base ones. What an organization's pack serves byte for byte is checked
 * in that pack's checks.
 *
 * node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/pack-decorations.test.mjs
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build as viteBuild } from "vite";
import { parse } from "yaml";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { writeReleaseIcons } from "../build-managed.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import {
  BASE_DESIGN_ARTWORK,
  BASE_DESIGN_CATALOG,
  DESIGN_EXTENSIONS as PACK_DESIGN_EXTENSIONS,
  layeredDesignCatalogText,
  packDesignArtwork,
  packDesignLogo,
  releaseDesignFilesSource,
} from "../../server/organization-pack-decorations.mjs";
import {
  DESIGN_EXTENSIONS,
  DESIGN_FILES,
  designLogoSrc,
} from "../../server/managed/design-files.mjs";
import { DESIGN_SLUGS } from "../../server/managed/design-catalog.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const neutral = () =>
  loadOrganizationPack({ root, env: { ATLAS_PACK: "neutral" } });

/** What a build serves at /icons/design/: the base folder, then the pack's declared files. */
function served(pack) {
  const out = {};
  for (const name of readdirSync(join(root, BASE_DESIGN_ARTWORK)))
    out[`/icons/design/${name}`] = sha(
      readFileSync(join(root, BASE_DESIGN_ARTWORK, name)),
    );
  for (const { url, file } of packDesignArtwork(pack))
    out[url] = sha(readFileSync(file));
  return out;
}
const generated = (source) => {
  const files = source.match(/PACK_DESIGN_FILES = Object\.freeze\((.*)\);/);
  const logo = source.match(/PACK_DESIGN_LOGO = Object\.freeze\((.*)\);/);
  return { files: JSON.parse(files[1]), logo: JSON.parse(logo[1]) };
};
const BASE_FILES = Object.fromEntries(
  Object.entries(parse(readFileSync(join(root, BASE_DESIGN_CATALOG), "utf8")))
    .filter(([slug]) => !slug.startsWith("slide-"))
    .map(([slug, piece]) => [slug, DESIGN_EXTENSIONS[piece.format ?? "svg"]]),
);

test("plain Node gives the shared modules the active pack's slug list and logo", () => {
  // The engine, or pack/ read through the loader: the same as the pack's release module.
  const pack = loadOrganizationPack({ root, log: null });
  const { files } = generated(releaseDesignFilesSource(pack));
  const want = { ...BASE_FILES, ...files };
  assert.deepEqual(Object.entries(DESIGN_FILES), Object.entries(want));
  assert.deepEqual([...DESIGN_SLUGS], Object.keys(want));
  assert.equal(designLogoSrc(), packDesignLogo(pack, "light")?.url ?? null);
  assert.equal(designLogoSrc(true), packDesignLogo(pack, "dark")?.url ?? null);
});

// DG-357: the neutral pack's own pieces, the artwork of its story design, in its catalog order.
const NEUTRAL_SLUGS = [
  "deck-cover-arcs",
  "deck-cover-tiles",
  "deck-section-bars",
  "deck-section-ring",
  "deck-agenda-band",
  "deck-corner-ticks",
  "deck-appendix-lines",
];

test("the neutral pack serves the base decorations and its story design's pieces, and names no logo", () => {
  const pack = neutral();
  assert.deepEqual(pack.manifest.decorations, {
    catalog: "decorations/design.yaml",
    artwork: "decorations/artwork",
  });
  assert.deepEqual(
    packDesignArtwork(pack).map(({ name, url, file }) => [name, url, file]),
    NEUTRAL_SLUGS.map((slug) => [
      `${slug}.svg`,
      `/icons/design/${slug}.svg`,
      join(root, "pack/neutral/decorations/artwork", `${slug}.svg`),
    ]),
  );
  assert.equal(packDesignLogo(pack, "light"), null);
  assert.equal(packDesignLogo(pack, "dark"), null);
  // Its catalog file has no leading comment, so the base file's stays, followed by its pieces.
  assert.equal(
    layeredDesignCatalogText({ root, pack }),
    readFileSync(join(root, BASE_DESIGN_CATALOG), "utf8") +
      readFileSync(join(root, "pack/neutral/decorations/design.yaml"), "utf8"),
  );
  assert.deepEqual(generated(releaseDesignFilesSource(pack)), {
    files: Object.fromEntries(NEUTRAL_SLUGS.map((slug) => [slug, "svg"])),
    logo: {},
  });
  const urls = Object.keys(served(pack));
  assert.ok(urls.length > 0);
  for (const url of urls)
    assert.doesNotMatch(url, /slide-/, `${url} is no slide master piece`);
  assert.deepEqual(
    urls.map((url) => url.slice("/icons/design/".length)).sort(),
    [
      ...Object.entries(BASE_FILES).map(([slug, ext]) => `${slug}.${ext}`),
      ...NEUTRAL_SLUGS.map((slug) => `${slug}.svg`),
    ].sort(),
  );
});

test("the two copies of the format-to-extension table are equal", () => {
  assert.deepEqual(PACK_DESIGN_EXTENSIONS, DESIGN_EXTENSIONS);
});

/** A repository root with the neutral pack and an `acme` pack of `manifest` and `files`. */
function sandbox(t, decorations, files) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-pack-decorations-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (path, content) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  for (const id of ["neutral", "acme"])
    write(
      `pack/${id}/pack.json`,
      JSON.stringify({
        contract: 2,
        atlas: ">=0.1.0 <1.0.0",
        id,
        organization: { name: id, shortName: id },
        product: { name: "Atlas", wording: {} },
        theme: { schemes: { light: "light", dark: "dark" }, storagePrefix: id },
        starters: {},
        decorations: id === "acme" ? decorations : {},
      }),
    );
  write(
    BASE_DESIGN_CATALOG,
    "# base\nswoosh:\n  name: Swoosh\n  family: swoosh\nwash:\n  name: Wash\n",
  );
  write(`${BASE_DESIGN_ARTWORK}/swoosh.svg`, "<svg/>");
  for (const [path, content] of Object.entries(files))
    write(`pack/acme/${path}`, content);
  return {
    dir,
    pack: loadOrganizationPack({ root: dir, env: { ATLAS_PACK: "acme" } }),
  };
}
const DECORATIONS = {
  catalog: "decorations/design.yaml",
  artwork: "decorations/artwork",
};

test("a pack that names a base slug overrides its fields in place; new pieces follow", (t) => {
  const { dir, pack } = sandbox(t, DECORATIONS, {
    "decorations/design.yaml":
      "swoosh:\n  name: Acme swoosh\nmark:\n  name: Mark\n  format: png\n",
    "decorations/artwork/swoosh.svg": "<svg id='acme'/>",
    "decorations/artwork/mark.png": "png",
  });
  const text = layeredDesignCatalogText({ root: dir, pack });
  assert.deepEqual(Object.entries(parse(text)), [
    ["swoosh", { name: "Acme swoosh", family: "swoosh" }],
    ["wash", { name: "Wash" }],
    ["mark", { name: "Mark", format: "png" }],
  ]);
  assert.deepEqual(
    packDesignArtwork(pack).map(({ url }) => url),
    ["/icons/design/swoosh.svg", "/icons/design/mark.png"],
  );
});

// DG-357: a pack overrides a base piece by repeating it (an organization pack keeps its own
// originals over the neutral base pieces), and the release text a client stores byte for byte must not move.
const BASE_PIECES = [
  "# base header",
  "",
  "swoosh:",
  "  name: Swoosh",
  "  description: Thin crossing curves.",
  "  tags: [card, curve]",
  '  source: "Atlas, drawn (2026-10-18)"',
  "  curated: true",
  "wash:",
  "  name: Wash",
  "  tags: [background]",
  "",
].join("\n");

test("an override that repeats a base piece keeps the base text's layout, byte for byte", (t) => {
  const green = [
    "swoosh:",
    "  name: Swoosh",
    "  description: Thin crossing curves in green.",
    "  tags: [card, curve]",
    '  source: "Atlas, drawn (2026-10-18)"',
    "  curated: true",
    "",
  ].join("\n");
  const mark = "mark:\n  name: Mark\n  tags: [logo]\n";
  const { dir, pack } = sandbox(t, DECORATIONS, {
    "decorations/design.yaml": "# acme header\n" + green + mark,
    "decorations/artwork/swoosh.svg": "<svg id='acme'/>",
    "decorations/artwork/mark.svg": "<svg/>",
  });
  writeFileSync(join(dir, BASE_DESIGN_CATALOG), BASE_PIECES);
  assert.equal(
    layeredDesignCatalogText({ root: dir, pack }),
    "# acme header\n" +
      green +
      "wash:\n  name: Wash\n  tags: [background]\n" +
      mark,
  );
  // A partial override changes only the fields it names, in place; the base piece keeps the rest.
  const partial = sandbox(t, DECORATIONS, {
    "decorations/design.yaml": "swoosh:\n  tags: [band]\n  tone: dark\n",
    "decorations/artwork/swoosh.svg": "<svg/>",
  });
  writeFileSync(join(partial.dir, BASE_DESIGN_CATALOG), BASE_PIECES);
  assert.equal(
    layeredDesignCatalogText({ root: partial.dir, pack: partial.pack }),
    BASE_PIECES.replace("  tags: [card, curve]", "  tags: [band]").replace(
      "  curated: true\n",
      "  curated: true\n  tone: dark\n",
    ),
  );
});

/** A sandbox whose pack overrides the base `swoosh` piece's file; `wash` stays the base's. */
function overridingSandbox(t) {
  const box = sandbox(t, DECORATIONS, {
    "decorations/design.yaml": "swoosh:\n  name: Acme swoosh\n",
    "decorations/artwork/swoosh.svg": "<svg id='acme'/>",
  });
  writeFileSync(
    join(box.dir, BASE_DESIGN_ARTWORK, "wash.svg"),
    "<svg id='base-wash'/>",
  );
  writeFileSync(join(box.dir, "main.js"), "export const atlas = 1;\n");
  return box;
}

test("a pack piece's file wins over the base file of the same name in the dev server", async (t) => {
  const { dir } = overridingSandbox(t);
  const vite = await testViteServer({
    root: dir,
    configFile: false,
    envFile: false,
    logLevel: "silent",
    publicDir: join(dir, "public"),
    plugins: [atlasPack({ root: dir, env: { ATLAS_PACK: "acme" } })],
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  const http = createHttpServer(vite.middlewares);
  t.after(async () => {
    http.close();
    await vite.close();
  });
  await new Promise((done) => http.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${http.address().port}`;
  const get = async (path) => (await fetch(origin + path)).text();
  assert.equal(await get("/icons/design/swoosh.svg"), "<svg id='acme'/>");
  assert.equal(await get("/icons/design/wash.svg"), "<svg id='base-wash'/>");
});

test("a pack piece's file wins over the base file of the same name in a public build and the managed build", async (t) => {
  const { dir } = overridingSandbox(t);
  await viteBuild({
    root: dir,
    configFile: false,
    envFile: false,
    logLevel: "silent",
    publicDir: join(dir, "public"),
    plugins: [atlasPack({ root: dir, env: { ATLAS_PACK: "acme" } })],
    build: {
      outDir: join(dir, "dist"),
      emptyOutDir: true,
      rollupOptions: { input: join(dir, "main.js") },
    },
  });
  const read = (path) => readFileSync(join(dir, path), "utf8");
  assert.equal(read("dist/icons/design/swoosh.svg"), "<svg id='acme'/>");
  assert.equal(read("dist/icons/design/wash.svg"), "<svg id='base-wash'/>");
  // The managed build (`buildManaged`) writes its icons folder with `writeReleaseIcons`.
  const previous = process.env.ATLAS_PACK;
  process.env.ATLAS_PACK = "acme";
  t.after(() =>
    previous === undefined
      ? delete process.env.ATLAS_PACK
      : (process.env.ATLAS_PACK = previous),
  );
  await writeReleaseIcons({ from: dir, outDir: join(dir, "managed") });
  assert.equal(read("managed/icons/design/swoosh.svg"), "<svg id='acme'/>");
  assert.equal(read("managed/icons/design/wash.svg"), "<svg id='base-wash'/>");
});

test("a declared piece without its file, a link, or a logo that is not a pack piece is refused", (t) => {
  const missing = sandbox(t, DECORATIONS, {
    "decorations/design.yaml": "mark:\n  name: Mark\n",
    "decorations/artwork/other.svg": "<svg/>",
  });
  assert.throws(() => packDesignArtwork(missing.pack), {
    name: "OrganizationPackError",
    message: /decorations\.artwork.*no regular file mark\.svg/,
  });
  const linked = sandbox(t, DECORATIONS, {
    "decorations/design.yaml": "mark:\n  name: Mark\n",
    "decorations/artwork/other.svg": "<svg/>",
  });
  symlinkSync(
    join(linked.dir, "pack/acme/decorations/artwork/other.svg"),
    join(linked.dir, "pack/acme/decorations/artwork/mark.svg"),
  );
  assert.throws(() => packDesignArtwork(linked.pack), {
    message: /no regular file mark\.svg/,
  });
  const badLogo = sandbox(
    t,
    { ...DECORATIONS, logo: { light: "swoosh" } },
    {
      "decorations/design.yaml": "mark:\n  name: Mark\n",
      "decorations/artwork/mark.svg": "<svg/>",
    },
  );
  assert.throws(() => packDesignLogo(badLogo.pack, "light"), {
    message: /decorations\.logo\.light.*"swoosh".*not one of the pack's pieces/,
  });
  assert.throws(() => releaseDesignFilesSource(badLogo.pack), {
    message: /decorations\.logo\.light/,
  });
  const notSlug = sandbox(t, DECORATIONS, {
    "decorations/design.yaml": "Bad Slug:\n  name: Bad\n",
    "decorations/artwork/x.svg": "<svg/>",
  });
  assert.throws(() => packDesignArtwork(notSlug.pack), {
    message: /"Bad Slug" is not a slug/,
  });
});

test("the manifest refuses an artwork folder without its catalog and unknown fields", (t) => {
  assert.throws(
    () =>
      sandbox(
        t,
        { artwork: "decorations/artwork" },
        { "decorations/artwork/x.svg": "" },
      ),
    /catalog/,
  );
  assert.throws(
    () =>
      sandbox(
        t,
        { ...DECORATIONS, extra: 1 },
        {
          "decorations/design.yaml": "",
          "decorations/artwork/x.svg": "",
        },
      ),
    /extra|additional/i,
  );
});
