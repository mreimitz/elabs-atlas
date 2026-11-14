import assert from "node:assert/strict";
import test from "node:test";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";

// review-services raises `dependency-unpublished` with the link only when the
// approver may read the unpublished draft; the HTTP routes and the hosted MCP
// write tools both map it through writeError.
const refusal = (reference) =>
  publicError(
    writeError(
      Object.assign(new Error("dependency-unpublished"), {
        name: "StoreError",
        code: "dependency-unpublished",
        reference,
      }),
    ),
  );

test("an approval refused for a readable draft link is 409 conflict naming the link", () => {
  const answer = refusal("ws/components/base");
  assert.equal(answer.status, 409);
  assert.equal(answer.code, "conflict");
  assert.equal(
    answer.message,
    "The proposal links ws/components/base at a draft that is not published. Publish that version of ws/components/base first, then approve again.",
  );
});

test("a submission into Public that uses a catalog file outside the Catalog is 409 conflict naming the part", () => {
  // DG-129: review-services raises `dependency-unpublished` with the
  // diagram's `catalog/<vendor>/<part>` reference when the catalog file it
  // pins is not a document of the Catalog area (DG-299).
  const answer = refusal("catalog/aws/s3");
  assert.equal(answer.status, 409);
  assert.equal(answer.code, "conflict");
  assert.equal(
    answer.message,
    "The diagram uses catalog/aws/s3 from a catalog file that is not in the Catalog. Propose that catalog file into the Catalog first, or use the Public version, then propose again.",
  );
});

test("a link unfit to quote is the plain conflict, never echoed", () => {
  const plain = "Request conflicts with current state.";
  for (const reference of [
    undefined,
    "",
    "ws/",
    "catalog/aws",
    "catalog//s3",
    "catalog/aws/",
    "catalog/aws/s3/extra",
    "catalog/../s3",
    "catalog/aws/s\n3",
    `catalog/aws/${"x".repeat(257)}`,
    "ws/a\u0000b",
    "ws/line\nbreak",
    "ws/del\u007f",
    `ws/${"x".repeat(257)}`,
  ]) {
    const answer = refusal(reference);
    assert.equal(answer.status, 409, String(reference));
    assert.equal(answer.code, "conflict");
    assert.equal(answer.message, plain, JSON.stringify(reference));
  }
  // 256 code points after ws/ (astral characters count once) are quoted.
  const long = `ws/${"😀".repeat(256)}`;
  assert.match(refusal(long).message, /^The proposal links ws\//);
});

// DG-256: profile-placement raises `product-draft-default` with the key path,
// the `ws/<id>` the approved text names and the item's title only when the
// approver may read it.
const draftDefault = (fields) =>
  publicError(
    writeError(
      Object.assign(new Error("product-draft-default"), {
        name: "StoreError",
        code: "product-draft-default",
        ...fields,
      }),
    ),
  );
const ICON = "ws/0b6f8a52-3c1d-4e7a-9f20-5d4c3b2a1e0f";

test("DG-256: a product refused for a draft default names the item's title and ws id", () => {
  const answer = draftDefault({
    reason: "defaults.icon",
    reference: ICON,
    title: "Cloud logo",
  });
  assert.equal(answer.status, 409);
  assert.equal(answer.code, "conflict");
  assert.equal(
    answer.message,
    `\`defaults.icon\` names Cloud logo (${ICON}), which is not published yet: publish it first.`,
  );
  assert.equal(
    draftDefault({ reason: "defaults.icon", reference: ICON }).message,
    `\`defaults.icon\` names ${ICON}, which is not published yet: publish it first.`,
  );
});

test("DG-256: a draft default refusal never echoes a path, id or title unfit to quote", () => {
  const plain = (path) =>
    `${path} names an item, which is not published yet: publish it first.`;
  assert.equal(draftDefault({}).message, plain("This product"));
  for (const reference of ["ws/x", `${ICON}\n`, "catalog/aws/s3", 7])
    assert.equal(
      draftDefault({ reason: "defaults.icon", reference, title: "Logo" })
        .message,
      plain("`defaults.icon`"),
    );
  for (const title of ["", "  ", "Lo\ngo", "Lo\u0000go", 7])
    assert.equal(
      draftDefault({ reason: "defaults.icon", reference: ICON, title }).message,
      `\`defaults.icon\` names ${ICON}, which is not published yet: publish it first.`,
    );
  assert.equal(
    draftDefault({ reason: "defaults.icon`; x", reference: ICON }).message,
    `This product names ${ICON}, which is not published yet: publish it first.`,
  );
});
