// The pack test kit's pack build results (test-kit/build-results.mjs, DG-529): each name gives
// what the build's own function makes of the active (neutral) pack, and refuses what it cannot
// read honestly. Another pack's id is exercised in a builder-shaped tree with a temporary pack
// (scripts/tests/pack-test-kit-node.test.mjs).
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as kit from "../../test-kit/index.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import * as plugin from "../../server/organization-pack-plugin.mjs";
import { releaseDesignFilesSource } from "../../server/organization-pack-decorations.mjs";
import { layeredCatalogTexts } from "../../server/pack-catalog-files.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const neutral = () =>
  loadOrganizationPack({ root, env: { ATLAS_PACK: "neutral" }, log: null });

const refusal = (pattern) => (error) =>
  error instanceof kit.PackTestKitError && pattern.test(error.message);

test("packIcons: the build's layered index, its text, and the file behind an icon URL path", async () => {
  const icons = await kit.packIcons();
  const expected = plugin.layeredIconIndex(neutral());
  assert.deepEqual(icons.index, expected);
  assert.equal(icons.indexText, plugin.iconIndexText(expected));
  const [first] = Object.keys(icons.index);
  const file = icons.file(`/icons/${first}.svg`);
  assert.ok(file && statSync(file).isFile(), `${first} has a file`);
  assert.equal(file, plugin.shippedIconFile(neutral(), `/icons/${first}.svg`));
  assert.equal(icons.file("/icons/no-such-set/none.svg"), null);
  // An icon set's folder, as the build resolves it (the first edition lists a set's files).
  const set = first.split("/")[0];
  const folder = icons.file(`/icons/${set}`);
  assert.ok(folder && statSync(folder).isDirectory(), `${set} has a folder`);
  assert.equal(folder, plugin.shippedIconFile(neutral(), `/icons/${set}`));
  assert.equal(dirname(file), folder);
  assert.equal(icons.file("/icons/no-such-set"), null);
  for (const bad of [
    "/icons/../package.json",
    "/icons/a/../../x.svg",
    "icons/a/b.svg",
    "/public/icons/a/b.svg",
    "/icons",
    "/icons/",
    "/icons/a/",
    "/icons/..",
    "/icons/a\\..\\b.svg",
  ])
    assert.throws(() => icons.file(bad), refusal(/not an icon URL path/), bad);
});

test("packModule: each build module as plain Node imports it, from the build's own source", async () => {
  const pack = neutral();
  const browser = await kit.packModule("browser");
  assert.deepEqual(browser.pack, plugin.browserPackData(pack));
  assert.deepEqual(Object.keys(await kit.packModule("styles")), []);
  const server = await kit.packModule("server");
  assert.deepEqual(server.pack, plugin.packServerData(pack).pack);
  const curation = await kit.packModule("curation");
  assert.deepEqual(curation.entryUpgrade, plugin.packEntryUpgrade(pack));
  const designFiles = await kit.packModule("design-files");
  assert.equal(designFiles.PACK_DESIGN_PACK_ID, "neutral");
  assert.ok(
    releaseDesignFilesSource(pack).includes("PACK_DESIGN_FILES"),
    "the design files source is the build's",
  );
  const themeData = await kit.packModule("base-theme-data");
  assert.deepEqual(themeData.baseSchemes, plugin.baseThemeData(pack).schemes);
  await assert.rejects(
    kit.packModule("nope"),
    refusal(/pack module "nope" is not published \(published: browser, styles/),
  );
});

test("catalogTexts and catalogRead: the release catalog texts and the server reader's catalog", async () => {
  assert.deepEqual(
    await kit.catalogTexts(),
    await layeredCatalogTexts({ root }),
  );
  const reader = await kit.catalogRead();
  const catalog = await reader.readAll(
    Object.keys((await kit.packIcons()).index),
  );
  assert.ok(Array.isArray(catalog.entries) && catalog.entries.length > 0);
  await assert.rejects(
    kit.catalogRead({ id: "other" }),
    refusal(
      /catalogRead\(\) reads the pack this process loaded \("neutral"\).*ATLAS_PACK=other/,
    ),
  );
});

test("starterContent: the staged starter tree in a throwaway folder, with the build's lists", async () => {
  const staged = await kit.starterContent();
  assert.ok(!staged.dir.startsWith(root), "outside the checkout");
  assert.deepEqual(staged.paths, [...staged.paths].sort());
  for (const path of staged.paths)
    assert.ok(existsSync(join(staged.dir, path)), path);
  assert.ok(
    staged.designContent instanceof Map && staged.designContent.size > 0,
  );
  for (const [path, content] of staged.designContent) {
    assert.ok(staged.paths.includes(path), path);
    assert.equal(readFileSync(join(staged.dir, path), "utf8"), content);
  }
  for (const path of staged.projectFiles)
    assert.ok(staged.paths.includes(path), path);
  assert.ok(staged.files.every((file) => file.startsWith("workspace/")));
  await assert.rejects(
    kit.starterContent({ id: "other" }),
    refusal(/starterContent\(\) reads the pack this process loaded/),
  );
});

test("releaseIcons and buildBoundary: the release icons folder and the build's boundary plugin", async () => {
  const icons = await kit.releaseIcons();
  assert.ok(!icons.dir.startsWith(root), "outside the checkout");
  const [first] = Object.keys((await kit.packIcons()).index);
  assert.ok(icons.files.includes(`${first}.svg`), first);
  assert.deepEqual(icons.files, [...icons.files].sort());
  for (const file of icons.files.slice(0, 20))
    assert.ok(existsSync(join(icons.dir, file)), file);
  await assert.rejects(
    kit.releaseIcons({ id: "other" }),
    refusal(/releaseIcons\(\) reads the pack this process loaded/),
  );
  const boundary = await kit.buildBoundary();
  assert.equal(boundary.name, "atlas-managed-build-boundary");
  assert.equal(typeof boundary.resolveId, "function");
});

test("the throwaway folders share one exit hook, and every one is gone when the process exits", () => {
  // In a child process: each throwaway name adds no exit hook beyond the kit's first one, and
  // the folders it made are removed at exit.
  const probe = `
const kit = await import(${JSON.stringify(new URL("../../test-kit/index.mjs", import.meta.url).href)});
const before = process.listenerCount("exit");
const dirs = [];
for (let i = 0; i < 3; i++) dirs.push((await kit.releaseIcons()).dir);
dirs.push((await kit.starterContent()).dir);
const { existsSync } = await import("node:fs");
console.log(JSON.stringify({ hooks: process.listenerCount("exit") - before, dirs, present: dirs.every((d) => existsSync(d)) }));
`;
  const out = execFileSync(
    process.execPath,
    [
      "--import",
      "./scripts/register-css-test-loader.mjs",
      "--input-type=module",
      "-e",
      probe,
    ],
    { cwd: root, encoding: "utf8", timeout: 120000 },
  );
  const { hooks, dirs, present } = JSON.parse(out.trim().split("\n").at(-1));
  assert.equal(present, true, "the folders exist while the process runs");
  assert.equal(new Set(dirs).size, 4, "a folder per call");
  assert.equal(hooks, 1, "one exit hook for every throwaway folder");
  for (const dir of dirs)
    assert.equal(existsSync(dir), false, `${dir} removed`);
});
