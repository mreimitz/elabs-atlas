// DG-337 M: a product's catalog binding and name come from one parse of its text, remembered
// per store (never globally) by the text's digest, up to PRODUCT_BINDING_MEMO texts, the least
// recently used dropped first. Kept apart from managed-product-entry-products.test.mjs so each
// file proves one change.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  productBinding,
  PRODUCT_BINDING_MEMO,
} from "../../server/managed/product-catalog.mjs";

const PRODUCT = "kind: product\nname: Widget\ncatalog: catalog/acme/widget\n";

test("a product text is parsed once per store; a new text, another store or no store parses again", () => {
  const store = {},
    other = {};
  const first = productBinding(store, PRODUCT);
  assert.deepEqual(first, {
    reference: "catalog/acme/widget",
    name: "Widget",
  });
  // DG-337 M: remembered, the same answer object, not a new parse.
  assert.equal(productBinding(store, PRODUCT), first);
  assert.ok(Object.isFrozen(first));
  assert.notEqual(productBinding(other, PRODUCT), first);
  assert.deepEqual(productBinding(other, PRODUCT), first);
  const unremembered = productBinding(null, PRODUCT);
  assert.notEqual(unremembered, first);
  assert.notEqual(productBinding(null, PRODUCT), unremembered);
  // A new revision is a new text: its own answer.
  const renamed = PRODUCT.replace("Widget", "Gadget");
  assert.equal(productBinding(store, renamed).name, "Gadget");
  assert.equal(productBinding(store, PRODUCT), first);
  // No name, no binding, no text.
  assert.deepEqual(productBinding(store, "kind: product\n"), {
    reference: null,
    name: undefined,
  });
  assert.deepEqual(productBinding(store, null), {
    reference: null,
    name: undefined,
  });
});

test("the memo keeps the most recently used texts up to its bound", () => {
  const store = {};
  const text = (i) =>
    `kind: product\nname: P${i}\ncatalog: catalog/acme/p${i}\n`;
  const answers = [];
  for (let i = 0; i < PRODUCT_BINDING_MEMO; i++)
    answers.push(productBinding(store, text(i)));
  // Used again, texts 0 and 1 are the newest; the next two in push out 2 and 3.
  assert.equal(productBinding(store, text(0)), answers[0]);
  assert.equal(productBinding(store, text(1)), answers[1]);
  productBinding(store, text(PRODUCT_BINDING_MEMO));
  productBinding(store, text(PRODUCT_BINDING_MEMO + 1));
  assert.equal(productBinding(store, text(0)), answers[0]);
  assert.equal(productBinding(store, text(1)), answers[1]);
  assert.equal(productBinding(store, text(4)), answers[4]);
  const again = productBinding(store, text(2));
  assert.notEqual(again, answers[2]);
  assert.deepEqual(again, answers[2]);
});
