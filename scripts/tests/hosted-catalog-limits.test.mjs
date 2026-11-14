// DG-108 limits: image file names and oversized source texts are refused cleanly.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertSourceSize,
  IMAGE_FILE,
} from "../../server/managed/catalog-services.mjs";
import { CatalogError } from "../../server/catalog-core.mjs";
import { MAX_SOURCE_BYTES } from "../../server/managed/repositories/hosted-catalog.mjs";

test("an image file name is one slug character plus at most 63 more", () => {
  const ok = `a${"b".repeat(63)}`;
  assert.ok(IMAGE_FILE.test(`${ok}.png`));
  assert.ok(!IMAGE_FILE.test(`${ok}b.png`));
  assert.ok(!IMAGE_FILE.test("-a.svg"));
});

test("a source text over the database limit is a 413 before any insert", () => {
  assert.equal(assertSourceSize("ok"), "ok");
  assert.equal(
    assertSourceSize("a".repeat(MAX_SOURCE_BYTES)).length,
    MAX_SOURCE_BYTES,
  );
  for (const big of [
    "a".repeat(MAX_SOURCE_BYTES + 1),
    "é".repeat(MAX_SOURCE_BYTES / 2 + 1),
  ])
    assert.throws(
      () => assertSourceSize(big),
      (e) => e instanceof CatalogError && e.status === 413,
    );
});
