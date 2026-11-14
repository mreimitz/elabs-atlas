// DG-337: the catalog view of a cached catalog base (`catalogViewOfBase`), built once per base.
// The product binding (`entryProducts`) is tested in managed-product-entry-products.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogViewOfBase } from "../../server/managed/product-catalog.mjs";

const base = (over = {}) =>
  Object.freeze({
    seeded: true,
    hierarchyText: null,
    vendors: new Map([["acme", "widget: {}\n"]]),
    ...over,
  });
test("an unseeded base resolves like the empty stored catalog", () => {
  const view = catalogViewOfBase(base({ seeded: false }));
  assert.equal(view.vendor("acme"), null);
});

test("the view is built once per base and never shared across bases", () => {
  const a = base();
  assert.equal(catalogViewOfBase(a), catalogViewOfBase(a));
  assert.notEqual(catalogViewOfBase(a), catalogViewOfBase(base()));
  assert.equal(catalogViewOfBase(a).vendor("acme"), "widget: {}\n");
});
