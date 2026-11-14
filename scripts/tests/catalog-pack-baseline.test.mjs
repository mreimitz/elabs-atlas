/**
 * DG-347: the neutral pack's release catalog is the base catalog alone: its folder layout and the
 * generic part are the base files, and every generic entry is one of the base generic file's. The
 * active pack's own baseline is that pack's check (`pack/<id>/checks/catalog-pack-baseline.test.mjs`).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { runnerImport } from "vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";

const app = fileURLToPath(new URL("../../", import.meta.url));

test("the neutral pack's release catalog is the base catalog alone", async () => {
  const { module } = await runnerImport(
    join(app, "src/catalog/catalog-bundle.ts"),
    {
      root: app,
      configFile: false,
      logLevel: "error",
      plugins: [atlasPack({ env: { ATLAS_PACK: "neutral" } })],
    },
  );
  const { module: release } = await runnerImport(
    join(app, "src/catalog/release-catalog.ts"),
    {
      root: app,
      configFile: false,
      logLevel: "error",
      plugins: [atlasPack({ env: { ATLAS_PACK: "neutral" } })],
    },
  );
  const read = (path) => readFileSync(join(app, path), "utf8");
  assert.equal(
    release.RELEASE_CATALOG.hierarchy,
    read("catalog/.folders.yaml"),
  );
  assert.equal(
    release.RELEASE_CATALOG.parts.generic,
    read("catalog/parts/generic.yaml"),
  );
  const vendors = new Set(module.BUNDLED_CATALOG.entries.map((e) => e.vendor));
  const generic = module.BUNDLED_CATALOG.entries.filter(
    (entry) => entry.vendor === "generic",
  );
  assert.equal(generic.length, 132);
  // Nothing a pack adds reaches the generic part: every entry is one of the base file's.
  const baseSlugs = new Set(
    Object.keys(parse(read("catalog/parts/generic.yaml"))),
  );
  assert.ok(generic.every((entry) => baseSlugs.has(entry.slug)));
  assert.deepEqual(
    module.BUNDLED_HIERARCHY.roots.map((root) => root.id),
    ["generic", "connectivity", "illustration-primitives", "vendors"],
  );
  assert.ok(vendors.has("aws"));
});
