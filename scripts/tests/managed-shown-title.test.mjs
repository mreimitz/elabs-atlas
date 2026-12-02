// DG-523: the shown form of a legacy title over 512 characters, and the read
// projections that answer it. The database behaviour (every read surface,
// the stored title untouched) is proven in
// scripts/integration/managed-legacy-title.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  keepsStoredTitle,
  shownTitle,
  withShownTitles,
} from "../../server/managed/shown-title.mjs";
import * as p from "../../server/managed/projections.mjs";
import { validateRequest } from "../../server/managed/service-context.mjs";

const wide = "\u{20000}";

test("a title over 512 characters is shown as its first 511 and …", () => {
  for (const title of ["", "Doc", "x".repeat(512), wide.repeat(512)])
    assert.equal(shownTitle(title), title);
  assert.equal(shownTitle("x".repeat(513)), "x".repeat(511) + "…");
  assert.equal(shownTitle("ab".repeat(400)), "ab".repeat(255) + "a…");
  // Counted by code point: 600 four-byte characters are 600, not 1200, and
  // none is cut in half.
  const shown = shownTitle(wide.repeat(600));
  assert.equal(shown, wide.repeat(511) + "…");
  assert.equal([...shown].length, 512);
  assert.ok(Buffer.byteLength(shown) <= 2048);
  assert.equal(shownTitle(null), null);
  assert.equal(shownTitle(7), 7);
});

test("only titles are shortened, in a copy, and only when one needs it", () => {
  assert.equal(
    withShownTitles({ title: "Doc", items: [{ title: "x" }] }),
    null,
  );
  const value = {
    title: "x".repeat(600),
    summary: "y".repeat(600),
    items: [{ submittedTitle: "z".repeat(513), name: "n".repeat(600) }],
  };
  const before = structuredClone(value);
  assert.deepEqual(withShownTitles(value), {
    title: "x".repeat(511) + "…",
    summary: "y".repeat(600),
    items: [{ submittedTitle: "z".repeat(511) + "…", name: "n".repeat(600) }],
  });
  assert.deepEqual(value, before, "the input is unchanged");
  const cycle = { title: "x".repeat(600) };
  cycle.self = cycle;
  assert.equal(withShownTitles(cycle), null);
});

test("a rename keeps the stored title only when sent its shown form", () => {
  const stored = "x".repeat(600);
  assert.equal(keepsStoredTitle(shownTitle(stored), stored), true);
  assert.equal(keepsStoredTitle(stored, stored), false);
  assert.equal(keepsStoredTitle("Renamed", stored), false);
  assert.equal(keepsStoredTitle("Doc", "Doc"), false);
  assert.equal(keepsStoredTitle("x".repeat(511) + "…", "x".repeat(512)), false);
});

const id = () => randomUUID();
const document = (title) => ({
  id: id(),
  folderId: id(),
  title,
  kind: "diagram",
  visibility: "shared",
  ownerId: id(),
  headRevisionId: id(),
  publicationId: null,
  lineage: null,
  deletedAt: null,
  version: "3",
});

test("a read answers a legacy title shortened; a request still refuses it", () => {
  for (const stored of ["x".repeat(700), "Legacy " + wide.repeat(600)]) {
    const model = document(stored);
    const answered = p.projectAuthoringDocument(model);
    assert.equal(answered.title, shownTitle(stored));
    assert.equal(model.title, stored, "the model is unchanged");
    assert.equal(
      p.validateShownModel("Document", model).title,
      shownTitle(stored),
    );
    // Request input stays exact: a rename to it is refused (512 at most).
    assert.throws(
      () => validateRequest("RenameDocument", { title: stored }),
      (e) => e.code === "invalid-input",
    );
    assert.throws(
      () => p.validateManagedModel("Document", model),
      p.ProjectionValidationError,
    );
  }
  // A title within the contract passes as it is, the same object.
  const model = document("Doc");
  assert.equal(p.validateShownModel("Document", model), model);
  // Any other fault still fails, with or without a long title.
  for (const bad of [
    { ...document("x".repeat(700)), version: "01" },
    { ...document("x".repeat(700)), title: "a\0" + "x".repeat(700) },
    { ...document("x".repeat(700)), extra: 1 },
  ])
    assert.throws(
      () => p.projectAuthoringDocument(bad),
      p.ProjectionValidationError,
    );
});
