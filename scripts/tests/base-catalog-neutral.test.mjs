// DG-347: the base catalog names no organization pack (docs/organization-pack.md, "Catalog"). Its
// generic parts draw with icons every build has, so the neutral build ships all of them, and no
// base catalog file carries a pack's entry id prefix or icon set name. The values to forbid come
// from the packs' manifests, so this file names no organization.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { parse } from "yaml";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { baseCatalogTexts } from "../../server/pack-catalog-files.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));

/** Every non-neutral pack's entry id prefix and icon set names. */
function packMarks() {
  const marks = [];
  for (const id of readdirSync(join(repository, "pack"))) {
    if (id === NEUTRAL_PACK) continue;
    let pack;
    try {
      pack = loadOrganizationPack({
        root: repository,
        env: { ATLAS_PACK: id },
      });
    } catch {
      continue;
    }
    const prefix = pack.manifest.catalog?.curation?.idPrefix;
    if (prefix) marks.push({ pack: id, mark: prefix, kind: "id prefix" });
    for (const set of pack.manifest.icons?.sets ?? [])
      marks.push({ pack: id, mark: `${set.name}/`, kind: "icon set" });
  }
  return marks;
}

/** The base catalog files as `{ path: text }`, the layout included. */
function baseFiles() {
  const { vendors, parts, hierarchy } = baseCatalogTexts(repository);
  const files = {};
  for (const [vendor, text] of Object.entries(vendors))
    files[`catalog/${vendor}.yaml`] = text;
  for (const [vendor, text] of Object.entries(parts))
    files[`catalog/parts/${vendor}.yaml`] = text;
  if (hierarchy !== null) files["catalog/.folders.yaml"] = hierarchy;
  return files;
}

test("no base catalog file carries a pack's entry id prefix or icon set name", () => {
  // That a pack on disk declares marks to look for is that pack's own check
  // (pack/<id>/checks/); a checkout holding only the neutral pack has none to carry.
  const marks = packMarks();
  const found = [];
  for (const [path, text] of Object.entries(baseFiles()))
    for (const { pack, mark, kind } of marks)
      text.split("\n").forEach((line, index) => {
        if (line.includes(mark))
          found.push(`${path}:${index + 1}: ${kind} "${mark}" of pack ${pack}`);
      });
  assert.deepEqual(found, []);
});

test("every base generic part's icon resolves in the neutral build's icon names", async () => {
  const { module } = await runnerImport(
    join(repository, "src/icons/icon-names.ts"),
    {
      root: repository,
      configFile: false,
      logLevel: "error",
      plugins: [atlasPack({ env: { ATLAS_PACK: NEUTRAL_PACK } })],
    },
  );
  const generic = parse(
    readFileSync(join(repository, "catalog/parts/generic.yaml"), "utf8"),
  );
  const entries = Object.entries(generic);
  assert.equal(entries.length, 132);
  const unknown = entries
    .filter(([, fields]) => !module.ICON_NAMES.has(fields.icon))
    .map(([id, fields]) => `${id}: ${fields.icon}`);
  assert.deepEqual(unknown, []);
});
