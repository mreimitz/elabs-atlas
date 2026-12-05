// The pack test kit's harnesses (test-kit/harness.mjs, docs/organization-pack.md, "Harnesses
// and authoring", DG-529): layoutHarness() publishes the core's measurement scripts,
// authoringPackage() renders pack markers and checks a bundle, organizationWords() reads every
// pack's guard. The builder side: scripts/tests/builder-image.test.mjs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as kit from "../../test-kit/index.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = (name) =>
  import(new URL(`../${name}.mjs`, import.meta.url).href);

test("layoutHarness publishes the measurement scripts' own functions, frozen per group", async () => {
  const harness = await kit.layoutHarness();
  assert.ok(Object.isFrozen(harness));
  assert.deepEqual(Object.keys(harness), [
    "kindBaseline",
    "layoutBaseline",
    "layoutQuality",
    "acts",
  ]);
  const modules = {
    kindBaseline: await script("kind-baseline"),
    layoutBaseline: await script("layout-baseline"),
    layoutQuality: await script("layout-quality"),
    acts: await script("acts-measure"),
  };
  const names = {
    kindBaseline: [
      "corpusDir",
      "inputs",
      "frozenCatalog",
      "loadApi",
      "compile",
      "snapshotAll",
      "readBaseline",
      "diffSnapshots",
    ],
    layoutBaseline: [
      "loadModules",
      "snapshotAll",
      "flatten",
      "readBaseline",
      "diffSnapshots",
    ],
    layoutQuality: ["openHarness"],
    acts: ["loadMeasure"],
  };
  for (const [group, list] of Object.entries(names)) {
    assert.ok(Object.isFrozen(harness[group]), group);
    assert.deepEqual(Object.keys(harness[group]), list, group);
    for (const name of list) {
      assert.notEqual(modules[group][name], undefined, `${group}.${name}`);
      assert.equal(
        harness[group][name],
        modules[group][name],
        `${group}.${name}`,
      );
    }
  }
  // A real read through the harness: the active pack's frozen catalog and corpus.
  assert.equal(typeof harness.kindBaseline.corpusDir, "string");
  const catalog = await harness.kindBaseline.frozenCatalog();
  assert.ok(Array.isArray(catalog) && catalog.length > 0);
  assert.deepEqual(catalog, await modules.kindBaseline.frozenCatalog());
  const inputs = await harness.kindBaseline.inputs();
  assert.ok(inputs.some((input) => input.name.startsWith("corpus/")));
});

test("layoutHarness measures the active pack only and names the pack to activate", async () => {
  const active = (await kit.loadPack()).id;
  assert.equal(
    (await kit.layoutHarness({ id: active })).kindBaseline.corpusDir,
    (await kit.layoutHarness()).kindBaseline.corpusDir,
  );
  await assert.rejects(
    () => kit.layoutHarness({ id: "not-the-active-pack" }),
    (error) =>
      error instanceof kit.PackTestKitError &&
      error.message ===
        `Pack test kit: layoutHarness({ id: "not-the-active-pack" }) measures the active pack only (active: ${active}); run the check with ATLAS_PACK=not-the-active-pack`,
  );
});

test("authoringPackage renders the pack's markers and checks a bundle as the command does", async () => {
  const pkg = await kit.authoringPackage();
  const keys = Object.keys(pkg.markers);
  assert.ok(keys.length > 0, "the pack declares authoring markers");
  const [key] = keys;
  assert.equal(
    pkg.render(`a {{pack:${key}}} b {{pack:noSuchMarkerKey}}`),
    `a ${pkg.markers[key]} b {{pack:noSuchMarkerKey}}`,
  );
  assert.equal(pkg.check(), pkg.bundle.sha256);
  assert.equal(pkg.check(pkg.bundle), pkg.bundle.sha256);
  assert.equal(await kit.checkAuthoringPackage(pkg.bundle), pkg.bundle.sha256);
  // One file changed and every hash made consistent again: only the sources can tell.
  const stale = JSON.parse(JSON.stringify(pkg.bundle));
  const digest = (value) => createHash("sha256").update(value).digest("hex");
  const file = stale.files.find(
    (entry) => entry.path === "skills/atlas/references/tools.md",
  );
  file.content += "\nA line the sources do not have.\n";
  file.bytes = Buffer.byteLength(file.content);
  file.sha256 = digest(file.content);
  const { sha256: _old, ...payload } = stale;
  stale.sha256 = digest(`${JSON.stringify(payload, null, 2)}\n`);
  assert.throws(
    () => pkg.check(stale),
    /^Error: Stale authoring package; regenerate from the canonical manifest and sources$/,
  );
  // The check never changes the bundle it is given.
  assert.equal(pkg.check(), pkg.bundle.sha256);
});

// This covers organizationWords() in the source checkout only, as before the builder carried
// scripts/check-organization-words.mjs. That it runs in the builder (and returns the neutral
// pack's empty list there) is the builder tree run's: scripts/tests/builder-image.test.mjs.
test("organizationWords returns the words every pack's guard declares", async () => {
  const { readGuard } = await script("check-organization-words");
  const words = await kit.organizationWords();
  assert.ok(Array.isArray(words));
  assert.deepEqual(
    words,
    readGuard(root).words.filter((word) => word.trim().length > 0),
  );
});
