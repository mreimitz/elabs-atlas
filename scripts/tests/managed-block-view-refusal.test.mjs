/**
 * DG-165: what a diagram view block may draw, and how a refusal of one names
 * the `::block` use (document-pins.mjs `blockViewAccepts`, `findKindOf`,
 * `referenceRefusal`). Imported as a namespace so this file loads on code
 * without `blockViewAccepts` and fails on its assertions there.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";

const pins = await import("../../server/managed/document-pins.mjs");

const ID = "0b0e4a8a-6f43-4f7e-9a39-4c3f7f1a2b3c";
const BLOCK = "66666666-6666-4666-8666-666666666666";
const blockLine = `::block{ref="blk/${BLOCK}"}`;

test("DG-165: a diagram view block takes a diagram or a component, and finds with kind=diagram", () => {
  assert.equal(typeof pins.blockViewAccepts, "function");
  assert.equal(pins.blockViewAccepts("diagram"), true);
  assert.equal(pins.blockViewAccepts("component"), true);
  for (const kind of ["doc", "story", "image", "catalog", undefined])
    assert.equal(pins.blockViewAccepts(kind), false, kind);
  assert.equal(pins.findKindOf({ view: `ws/${ID}` }), "diagram");
  const d = parseDocumentBody(`${blockLine}\n`).directives[0];
  assert.equal(
    pins.referenceRefusal(pins.REFERENCE_MESSAGES.missing, {
      index: 2,
      directive: d,
      view: `ws/${ID}`,
    }),
    `Directive 2 (::block ref="blk/${BLOCK}", a diagram view with ref="ws/${ID}"): ${pins.REFERENCE_MESSAGES.missing} To find one you may use, use find with kind=diagram.`,
  );
});
