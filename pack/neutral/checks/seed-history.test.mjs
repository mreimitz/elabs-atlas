// A neutral pack check: with no organization pack, the hosted seed has no first-release
// starter history and the starter products add no catalog entry (DG-352): neither list is a
// core literal any more.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { starterCatalogEntries } from "../../../scripts/build-managed.mjs";
import { FIRST_RELEASE_STARTERS } from "../../../server/managed/starter-seed.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("the neutral pack records no first-release starters", () => {
  assert.deepEqual(FIRST_RELEASE_STARTERS, []);
});

test("the neutral pack's starter products add no catalog entry", () => {
  assert.deepEqual(starterCatalogEntries(root), []);
});
