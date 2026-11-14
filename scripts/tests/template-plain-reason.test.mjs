import assert from "node:assert/strict";
import { test } from "node:test";
import { plainReason } from "../../server/managed/story-templates.mjs";

/**
 * DG-228 D3 (owner rule: what a person reads names no id): the plain sentence of one version
 * rule entry names the sort of entry its machine `path` points at, never the key itself.
 */
test("plainReason: the sort of entry by its path, never the key", () => {
  assert.equal(
    plainReason({ bump: "major", path: "/layouts/title-content/regions/body" }),
    "This version removes or narrows a region of a layout.",
  );
  assert.equal(
    plainReason({ bump: "minor", path: "/kinds/customer-pitch" }),
    "This version adds or widens a story kind.",
  );
  assert.equal(
    plainReason({ bump: "patch", path: "/unknown/thing" }),
    "This version changes a part of the template.",
  );
});
