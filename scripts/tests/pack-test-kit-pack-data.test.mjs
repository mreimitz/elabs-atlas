// The pack test kit's routes to a pack's plugin data, starters, curation, icon indexes and
// design artwork (docs/organization-pack.md, "The pack test kit", DG-529): `core("pack-plugin")`
// gives the build's own plugin and browser data, `coreFile` names the core's two icon index
// files, `packIcons().file` resolves a design piece to the pack's artwork where the build serves
// it, `packStarterContent({ id })` stages any pack's starters, and `curateCatalog()` regenerates
// the active pack's curated catalog. The last two tests run in a tree holding only what the
// builder image carries, with temporary packs that override a design piece, add a starter and
// curate a collection.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as kit from "../../test-kit/index.mjs";
import * as plugin from "../../server/organization-pack-plugin.mjs";
import { builderTreeFiles } from "./helpers/builder-tree.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

test('core("pack-plugin") is the plugin and browser data the build uses, nothing else', async () => {
  const facade = await kit.core("pack-plugin");
  assert.deepEqual(Object.keys(facade).sort(), [
    "atlasPack",
    "browserPackData",
  ]);
  assert.equal(facade.atlasPack, plugin.atlasPack);
  assert.equal(facade.browserPackData, plugin.browserPackData);
  // The browser sees the pack's starters and decorations without the build's folders.
  const data = facade.browserPackData(await kit.loadPack({ id: "neutral" }));
  assert.deepEqual(data.starters, {});
  assert.deepEqual(data.decorations, {});
});

test("coreFile names the core's source and served icon index files", () => {
  assert.equal(kit.coreFile("icon-index"), join(root, "src/icons/index.json"));
  assert.equal(
    kit.coreFile("public-icon-index"),
    join(root, "public/icons/index.json"),
  );
  for (const name of ["icon-index", "public-icon-index"])
    assert.equal(typeof JSON.parse(readFileSync(kit.coreFile(name))), "object");
});

test("coreFile (1.2.0) names the base workspace, design catalog, release design files and public folder", async () => {
  const expected = {
    "base-workspace": "workspace",
    "base-design-catalog": "catalog/design.yaml",
    "release-design-files": "server/managed/release-design-files.mjs",
    public: "public",
  };
  for (const [name, path] of Object.entries(expected)) {
    assert.equal(kit.coreFile(name), join(root, path), name);
    assert.ok(existsSync(kit.coreFile(name)), name);
  }
  assert.equal(
    join(kit.coreFile("base-workspace"), "starters"),
    kit.coreFile("base-starters"),
  );
  // The pack plugin answers its load hook for exactly these ids.
  const pack = (await kit.core("pack-plugin")).atlasPack({
    env: { ...process.env, ATLAS_PACK: "neutral" },
  });
  const load = (id) => pack.load.call({ addWatchFile() {} }, id);
  assert.match(
    load(`${kit.coreFile("base-design-catalog")}?raw`),
    /^export default "/,
  );
  assert.equal(typeof load(kit.coreFile("release-design-files")), "string");
  assert.equal(load(`${kit.coreFile("base-design-catalog")}?other`), undefined);
});

test("coreFile (1.2.0) names the repository root, the renderer folders, the schemas and the core files the first edition read by path", () => {
  const expected = {
    "node-renderers": "src/nodes",
    "edge-renderers": "src/edges",
    "whitepaper-blocks": "src/managed/blocks/whitepaper-blocks.css",
    "release-catalog": "src/catalog/release-catalog.ts",
    "base-style-profiles": "src/style/profiles",
    "css-test-loader": "scripts/register-css-test-loader.mjs",
    "dialect-schema.v1": "schema/arch-diagram.v1.schema.json",
    "dialect-schema.v2": "schema/arch-diagram.v2.schema.json",
    "story-template-schema": "schema/story-template.v1.json",
    "base-catalog-folders": "catalog/.folders.yaml",
    "base-catalog-parts": "catalog/parts",
  };
  for (const [name, path] of Object.entries(expected)) {
    assert.equal(kit.coreFile(name), join(root, path), name);
    assert.ok(existsSync(kit.coreFile(name)), name);
  }
  // The root is an absolute path without a trailing slash; a pack's own files sit below it.
  const repositoryRoot = kit.coreFile("repository-root");
  assert.equal(repositoryRoot, root.replace(/\/$/, ""));
  assert.ok(existsSync(join(repositoryRoot, "pack/neutral/pack.json")));
  // The renderer folders hold each kind's nodes and the shared calm ink.
  for (const kind of ["sequence", "process", "tree", "erd", "marketecture"])
    assert.ok(existsSync(join(kit.coreFile("node-renderers"), kind)), kind);
  assert.ok(existsSync(join(kit.coreFile("edge-renderers"), "calm-ink.ts")));
  for (const name of [
    "dialect-schema.v1",
    "dialect-schema.v2",
    "story-template-schema",
  ])
    assert.equal(
      typeof JSON.parse(readFileSync(kit.coreFile(name), "utf8")),
      "object",
      name,
    );
  // A child process registers the CSS test loader by its path and imports a stylesheet.
  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(kit.coreFile("css-test-loader")).href,
      "--input-type=module",
      "-e",
      `await import(${JSON.stringify(pathToFileURL(kit.coreFile("whitepaper-blocks")).href)}); console.log("ok");`,
    ],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), "ok");
});

test("packIcons().file gives a pack's own design piece where the build serves it, the base piece elsewhere", async () => {
  const icons = await kit.packIcons({ id: "neutral" });
  const [own] = (await kit.core("pack-decorations")).packDesignArtwork(
    await kit.loadPack({ id: "neutral" }),
  );
  assert.ok(own, "the neutral pack declares design artwork");
  assert.equal(icons.file(own.url), own.file);
  assert.equal(
    icons.file("/icons/design/swoosh.svg"),
    join(kit.coreFile("design-artwork"), "swoosh.svg"),
  );
  assert.equal(icons.file("/icons/design/no-such-piece.svg"), null);
});

const ACME_SWOOSH = "<svg id='acme-swoosh'/>";
const ACME_STARTER = "templates/acme-only.yaml";
const GAP_PIECE = "gap-piece";

/** A copy of the neutral pack as pack `id` (no guard), changed by `change(manifest, dir)`. */
function packFrom(tree, id, change) {
  const dir = join(tree, "pack", id);
  cpSync(join(root, "pack/neutral"), dir, { recursive: true });
  rmSync(join(dir, "checks"), { recursive: true, force: true });
  const manifest = JSON.parse(readFileSync(join(dir, "pack.json"), "utf8"));
  delete manifest.$schema;
  delete manifest.guard;
  manifest.id = id;
  change(manifest, dir);
  writeFileSync(join(dir, "pack.json"), JSON.stringify(manifest, null, 2));
}

const write = (file, content) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
};

/**
 * A builder-shaped tree with `acme` (a swoosh of its own and a starter), `gap` (a declared design
 * piece without its artwork file) and `curated`.
 */
async function builderTree(work) {
  const tree = join(work, "app");
  for (const file of builderTreeFiles()) {
    mkdirSync(dirname(join(tree, file)), { recursive: true });
    cpSync(join(root, file), join(tree, file));
  }
  // COPY --from=test-kit-data /kit-data/ ./test-kit/data/
  const data = await import("../../test-kit/data.mjs");
  data.stageData(join(tree, data.STAGED_DATA));
  symlinkSync(join(root, "node_modules"), join(tree, "node_modules"), "dir");
  packFrom(tree, "acme", (_manifest, dir) => {
    appendFileSync(
      join(dir, "decorations/design.yaml"),
      "swoosh:\n  name: Acme swoosh\n",
    );
    write(join(dir, "decorations/artwork/swoosh.svg"), ACME_SWOOSH);
    write(join(dir, "workspace", ACME_STARTER), "name: Acme only\n");
  });
  // A pack declaring a design piece whose artwork file is missing.
  packFrom(tree, "gap", (_manifest, dir) => {
    appendFileSync(
      join(dir, "decorations/design.yaml"),
      `${GAP_PIECE}:\n  name: Gap piece\n`,
    );
  });
  // A curated collection of one icon in the generic vendor's parts (scripts/pack-curation.mjs).
  packFrom(tree, "curated", (manifest, dir) => {
    manifest.icons = { sets: [{ name: "kitset" }] };
    manifest.catalog = {
      vendors: [],
      parts: ["catalog/parts/generic.yaml"],
      layout: "catalog/layout.yaml",
      curation: {
        baseline: "curation/baseline.json",
        vendor: "generic",
        version: 2,
        idPrefix: "kit-",
        iconSet: "kitset",
        retiredFolder: "generic/kit-retired",
      },
    };
    write(
      join(dir, "icons/kitset/one.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>',
    );
    write(
      join(dir, "icons/kitset/provenance.json"),
      JSON.stringify({
        collection: {
          "icons/one.svg": { entry: "kit-one", icon: "kitset/one" },
        },
        logos: {},
      }),
    );
    write(
      join(dir, "catalog/parts/generic.yaml"),
      "kit-one:\n  name: One\n  icon: kitset/one\n  kind: service\n  description: An icon.\n  tags: [a, b, c]\n",
    );
    write(join(dir, "catalog/layout.yaml"), "folders: {}\nentries: {}\n");
    write(
      join(dir, "curation/settings.json"),
      JSON.stringify({
        metadata: ["metadata.json"],
        review: "review.json",
        folders: { kit: "Kit" },
        collectionMarker: "kit collection",
      }),
    );
    write(
      join(dir, "curation/metadata.json"),
      JSON.stringify({
        "kit-one": {
          name: "Kit one",
          description: "The one icon of the kit's collection.",
          tags: ["kit", "one", "icon"],
          folder: "generic/kit",
          kind: "service",
        },
      }),
    );
    write(
      join(dir, "curation/review.json"),
      JSON.stringify({ corrections: {}, duplicates: {} }),
    );
    write(
      join(dir, "curation/baseline.json"),
      JSON.stringify({ parts: {}, folders: {}, entries: {} }),
    );
  });
  return tree;
}

/** Runs `source` in `tree` with pack `pack` active; its last output line is JSON. */
function probe(tree, pack, source) {
  const run = spawnSync(
    process.execPath,
    [
      "--import",
      "./scripts/register-css-test-loader.mjs",
      "--input-type=module",
      "--eval",
      `const kit = await import("@atlas/pack-test-kit");
const out = {};
const probe = async (key, run) => {
  try { out[key] = { ok: await run() }; }
  catch (error) { out[key] = { error: (error instanceof kit.PackTestKitError ? "kit: " : "") + error.message }; }
};
${source}
console.log(JSON.stringify(out));`,
    ],
    {
      cwd: tree,
      env: { ...process.env, ATLAS_PACK: pack },
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
}

test("in a builder-shaped tree: another pack's browser data, design piece and staged starters", async () => {
  const work = mkdtempSync(join(tmpdir(), "atlas-kit-pack-data-"));
  try {
    const tree = await builderTree(work);
    const out = probe(
      tree,
      "neutral",
      `const { readFileSync } = await import("node:fs");
const { relative } = await import("node:path");
const at = (file) => file && relative(process.cwd(), file);
await probe("plugin", async () => {
  const { atlasPack, browserPackData } = await kit.core("pack-plugin");
  const data = browserPackData(await kit.loadPack({ id: "acme" }));
  return { plugin: atlasPack({ env: { ATLAS_PACK: "acme" } }).name, starters: data.starters, decorations: data.decorations };
});
await probe("indexes", async () => [at(kit.coreFile("icon-index")), at(kit.coreFile("public-icon-index"))]);
await probe("swoosh acme", async () => readFileSync((await kit.packIcons({ id: "acme" })).file("/icons/design/swoosh.svg"), "utf8"));
await probe("swoosh active", async () => at((await kit.packIcons()).file("/icons/design/swoosh.svg")));
await probe("starters acme", async () => {
  const staged = await kit.packStarterContent({ id: "acme" });
  return { paths: staged.paths, files: staged.files, designs: [...staged.designContent.keys()], own: readFileSync(staged.dir + "/${ACME_STARTER}", "utf8") };
});
await probe("starters active", async () => (await kit.packStarterContent()).paths);
await probe("starterContent", async () => (await kit.starterContent()).paths);
await probe("starterContent acme", async () => (await kit.starterContent({ id: "acme" })).paths);
await probe("curate neutral", async () => (await kit.curateCatalog()).length);
await probe("curate acme", async () => (await kit.curateCatalog(undefined, { id: "acme" })).length);`,
    );
    assert.deepEqual(out.plugin.ok, {
      plugin: "atlas-organization-pack",
      starters: {},
      decorations: {},
    });
    assert.deepEqual(out.indexes.ok, [
      "src/icons/index.json",
      "public/icons/index.json",
    ]);
    // The pack's own swoosh, not the base copy; with the neutral pack the base copy.
    assert.equal(out["swoosh acme"].ok, ACME_SWOOSH);
    assert.equal(out["swoosh active"].ok, "public/icons/design/swoosh.svg");
    // Another pack's starters, staged while the neutral pack is active.
    const acme = out["starters acme"].ok;
    assert.ok(acme, out["starters acme"].error);
    assert.ok(acme.paths.includes(ACME_STARTER));
    assert.ok(acme.files.includes(`workspace/${ACME_STARTER}`));
    assert.equal(acme.own, "name: Acme only\n");
    assert.ok(acme.designs.includes("designs/defaults.yaml"));
    // No id: the active pack's tree, as starterContent() stages it.
    assert.deepEqual(out["starters active"].ok, out.starterContent.ok);
    assert.ok(!out.starterContent.ok.includes(ACME_STARTER));
    assert.deepEqual(
      out.starterContent.ok,
      acme.paths.filter((path) => path !== ACME_STARTER),
    );
    // starterContent() keeps refusing another pack.
    assert.match(
      out["starterContent acme"].error ?? "",
      /^kit: .*reads the pack this process loaded \("neutral"\).*ATLAS_PACK=acme/,
    );
    // The neutral pack curates nothing (the core says so); another pack is refused.
    assert.match(
      out["curate neutral"].error ?? "",
      /^Organization pack "neutral" has no catalog curation/,
    );
    assert.match(
      out["curate acme"].error ?? "",
      /^kit: .*curates the active pack only \(active: neutral\).*ATLAS_PACK=acme/,
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("in a builder-shaped tree: curateCatalog() regenerates the active pack's curated catalog, idempotently", async () => {
  const work = mkdtempSync(join(tmpdir(), "atlas-kit-curation-"));
  try {
    const tree = await builderTree(work);
    const source = `const { readFileSync, writeFileSync } = await import("node:fs");
const { relative } = await import("node:path");
await probe("first", async () => {
  const provenance = JSON.parse(readFileSync("pack/curated/icons/kitset/provenance.json", "utf8"));
  const written = await kit.curateCatalog(provenance);
  for (const { file, text } of written) writeFileSync(file, text);
  return { written: written.map(({ path, file }) => [path, relative(process.cwd(), file)]), provenance };
});`;
    const first = probe(tree, "curated", source).first;
    assert.ok(first.ok, first.error);
    assert.deepEqual(first.ok.written, [
      ["catalog/parts/generic.yaml", "catalog/parts/generic.yaml"],
      [
        "pack/curated/catalog/parts/generic.yaml",
        "pack/curated/catalog/parts/generic.yaml",
      ],
      ["pack/curated/catalog/layout.yaml", "pack/curated/catalog/layout.yaml"],
    ]);
    // Curation records each icon's entry and folder in the provenance it read.
    assert.deepEqual(first.ok.provenance.collection["icons/one.svg"], {
      entry: "kit-one",
      icon: "kitset/one",
      catalogEntry: "kit-one",
      folder: "generic/kit",
    });
    assert.equal(
      readFileSync(join(tree, "catalog/parts/generic.yaml"), "utf8"),
      readFileSync(join(root, "catalog/parts/generic.yaml"), "utf8"),
    );
    const layout = readFileSync(
      join(tree, "pack/curated/catalog/layout.yaml"),
      "utf8",
    );
    assert.match(layout, /generic\/kit-one: generic\/kit/);
    assert.match(layout, /genericCuration: 2/);
    // Regenerating what is shipped changes nothing; without an argument it reads the pack's
    // recorded provenance.
    const again = probe(
      tree,
      "curated",
      `const { readFileSync } = await import("node:fs");
await probe("again", async () => (await kit.curateCatalog()).every(({ file, text }) => readFileSync(file, "utf8") === text));`,
    ).again;
    assert.equal(again.ok, true, again.error);
    assert.ok(existsSync(join(tree, "scripts/curate-pack-catalog.mjs")));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("in a builder-shaped tree: packIcons().file refuses a declared design piece without its artwork, icon sets still resolve", async () => {
  const work = mkdtempSync(join(tmpdir(), "atlas-kit-design-gap-"));
  try {
    const tree = await builderTree(work);
    const out = probe(
      tree,
      "neutral",
      `const { relative } = await import("node:path");
const icons = await kit.packIcons({ id: "gap" });
await probe("gap", async () => icons.file("/icons/design/${GAP_PIECE}.svg"));
await probe("set", async () => relative(process.cwd(), icons.file("/icons/k8s/cm.svg")));`,
    );
    // The build stops on the missing piece (the pack's error), never a silent null or base copy.
    assert.equal(
      out.gap.ok,
      undefined,
      "a declared piece without its file resolves",
    );
    assert.match(
      out.gap.error ?? "",
      /^Organization pack "gap".*decorations\.artwork.*has no regular file gap-piece\.svg for the piece "gap-piece"/,
    );
    assert.equal(out.set.ok, "public/icons/k8s/cm.svg");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
