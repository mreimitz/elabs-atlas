// A pack check (docs/organization-pack.md, "Checks"), DG-357: under the neutral pack no design
// piece Atlas serves at /icons/design/ and no word of the served design catalog text carries a
// colour of the green palette the base pieces were first drawn in. They are drawn in the default
// component theme's colours now; an organization pack keeps its originals under the same slugs.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadOrganizationPack } from "../../../server/organization-pack.mjs";
import {
  BASE_DESIGN_ARTWORK,
  layeredDesignCatalogText,
  packDesignArtwork,
} from "../../../server/organization-pack-decorations.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const pack = loadOrganizationPack({
  root,
  env: { ATLAS_PACK: "neutral" },
  log: null,
});

/**
 * The first palette: its greens (#009845 and the gradient ends #00B04F, #00B050), the pale greens
 * of its dark pieces, its teals, its dark-theme accent and its navy.
 */
const FIRST_PALETTE = [
  "#009845",
  "#00B04F",
  "#00B050",
  "#4CC97A",
  "#8FE3A8",
  "#B8F0C8",
  "#10CFC9",
  "#0A8F8B",
  "#2BB463",
  "#19416C",
  "#19406C",
];
const found = (text) =>
  FIRST_PALETTE.filter((value) => text.toUpperCase().includes(value));

/** Every file served at /icons/design/: the base folder, then the pack's declared files. */
function served() {
  const files = new Map();
  for (const name of readdirSync(join(root, BASE_DESIGN_ARTWORK)))
    files.set(name, join(root, BASE_DESIGN_ARTWORK, name));
  for (const { name, file } of packDesignArtwork(pack)) files.set(name, file);
  return files;
}

test("no design piece served under the neutral pack carries a colour of the first palette", () => {
  const files = served();
  assert.ok(files.has("streak-light.svg") && files.has("deck-cover-arcs.svg"));
  for (const [name, file] of files) {
    if (!name.endsWith(".svg")) continue;
    assert.deepEqual(found(readFileSync(file, "utf8")), [], name);
  }
  assert.deepEqual(
    [...files.keys()].filter((name) => !name.endsWith(".svg")),
    [],
    "every neutral piece is a vector file this check reads",
  );
});

test("the design catalog text served under the neutral pack names no colour of the first palette or green", () => {
  const text = layeredDesignCatalogText({ root, pack });
  assert.deepEqual(found(text), []);
  assert.doesNotMatch(text, /green/i);
});
