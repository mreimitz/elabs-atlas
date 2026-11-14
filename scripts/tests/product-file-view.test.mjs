/**
 * DG-256, DG-257: a product's page is its reading page (owner mockup 2026-10-31) and, since
 * DG-257's editing in place, also its Form (`src/managed/product/product-profile.ts`,
 * `src/managed/profile/profile-area.ts`): Source shows its file beside the page in Edit on a wide
 * screen, read only on a phone. A kind without a Form never offers one. Pure modules only: no
 * browser, no request.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const product = await load("src/managed/product/product-profile.ts");
const area = await load("src/managed/profile/profile-area.ts");

test("DG-257: a product's page is also its Form", () => {
  assert.notEqual(product.PRODUCT_PROFILE.Page, null);
  assert.notEqual(product.PRODUCT_PROFILE.form, false);
  assert.equal(product.PRODUCT_PROFILE.sourceLabel, "Product file (YAML)");
  assert.ok(Object.isFrozen(product.PRODUCT_PROFILE));
  // What the text workspace passes for the product (`page: Page !== null && form !== false`).
  const page =
    product.PRODUCT_PROFILE.Page !== null &&
    product.PRODUCT_PROFILE.form !== false;
  const at = (editor, phone) =>
    area.profileArea({ editing: true, editor, phone, page });
  assert.equal(at("visual", false), "form");
  assert.equal(at("visual", true), "form", "a phone edits in the Form too");
  assert.equal(at("source", false), "source-beside");
  assert.equal(at("source", true), "source");
});

test("a profile without a page never offers its Form", () => {
  const at = (editing, editor, phone) =>
    area.profileArea({ editing, editor, phone, page: false });
  assert.equal(at(false, "visual", false), "read");
  assert.equal(at(true, "visual", false), "source-beside");
  assert.equal(at(true, "source", false), "source-beside");
  assert.equal(at(true, "visual", true), "source");
  // A profile with a page (the project page) keeps its Form.
  assert.equal(
    area.profileArea({ editing: true, editor: "visual", phone: false }),
    "form",
  );
});

test("the product file is edited only in Edit on a wide screen", () => {
  const readOnly = (editing, phone, editable = true) =>
    area.profileSourceReadOnly(
      area.profileArea({ editing, editor: "source", phone, page: false }),
      editable,
    );
  assert.equal(readOnly(false, false), true, "View reads the file");
  assert.equal(readOnly(true, false), false, "Edit on a wide screen edits it");
  assert.equal(readOnly(true, true), true, "a phone only reads it");
  assert.equal(readOnly(true, false, false), true, "a reader never edits it");
});
