// GitHub #25: a Public save that stayed a draft logs what held it back.
import assert from "node:assert/strict";
import { test } from "node:test";

import { publishBlock } from "../../server/managed/composition.mjs";

const id = "0b1c2d3e-4f50-4617-8899-aabbccddeeff";

test("a blocked Public publish names the part that held it back", () => {
  assert.deepEqual(
    publishBlock(
      Object.assign(new Error("x"), {
        code: "dependency-unpublished",
        reference: `ws/${id}`,
      }),
    ),
    { code: "dependency-unpublished", reference: `ws/${id}` },
  );
  assert.deepEqual(
    publishBlock(
      Object.assign(new Error("x"), {
        code: "product-draft-default",
        reason: "gallery",
        reference: `ws/${id}`,
        title: "Secret title",
      }),
    ),
    { code: "product-draft-default", reference: `ws/${id}`, reason: "gallery" },
  );
});

test("the log copies no free text from the error", () => {
  assert.deepEqual(
    publishBlock(
      Object.assign(new Error("boom"), {
        code: "Some Code With Spaces",
        reference: "catalog/../etc/passwd",
        reason: "a reason, with words",
      }),
    ),
    { code: "publish-failed" },
  );
  assert.deepEqual(publishBlock(null), { code: "publish-failed" });
  assert.deepEqual(publishBlock({ followed: true }), {
    code: "publish-failed",
  });
});
