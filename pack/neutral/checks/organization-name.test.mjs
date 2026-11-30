// A pack check (docs/organization-pack.md, "Checks"), DG-462: the neutral pack's organization name
// is "Atlas". The core tests (scripts/tests/document-cover-logo.test.mjs) expect whatever name the
// active pack carries, so the value they once wrote as a literal is pinned here.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPack } from "@atlas/pack-test-kit";

test("the neutral organization is named Atlas", async () => {
  const pack = await loadPack({ id: "neutral" });
  assert.equal(pack.manifest.organization.name, "Atlas");
});
