import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { layeredCatalogTexts } from "../../server/pack-catalog-files.mjs";
import { releaseDesignText } from "./helpers/release-design.mjs";

// DG-103: the private content engine carries the repository catalog as release content.
const work = await mkdtemp(join(tmpdir(), "atlas-release-catalog-"));
after(() => rm(work, { recursive: true, force: true }));
await buildManagedEngine({ outDir: work });
const engine = await import(
  pathToFileURL(join(work, "content-engine.mjs")).href
);

test("the content engine exports every release catalog source byte for byte", async () => {
  // DG-168: catalog/design.yaml is the Design family, exported apart, never a vendor.
  // DG-347: the release catalog is catalog/ with the active organization pack layered over it.
  const layered = await layeredCatalogTexts();
  const vendors = Object.keys(layered.vendors).sort();
  const parts = Object.keys(layered.parts).sort();
  assert.deepEqual(Object.keys(engine.RELEASE_CATALOG.vendors).sort(), vendors);
  assert.deepEqual(Object.keys(engine.RELEASE_CATALOG.parts).sort(), parts);
  for (const vendor of vendors)
    assert.equal(
      engine.RELEASE_CATALOG.vendors[vendor],
      layered.vendors[vendor],
      vendor,
    );
  assert.equal(engine.RELEASE_CATALOG.hierarchy, layered.hierarchy);
  assert.ok(Object.isFrozen(engine.RELEASE_CATALOG));
  assert.equal(engine.DESIGN_CATALOG_TEXT, releaseDesignText());
});
