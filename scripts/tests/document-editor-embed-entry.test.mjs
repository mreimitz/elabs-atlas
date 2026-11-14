/**
 * Owner report 2026-10-18: the visual editor draws a reference as the page draws it. The entry
 * for one directive (`editorEmbedEntry`) comes from the page's own body model, run on that
 * directive alone with the saved revision's answer for the same reference, wherever the
 * directive stood in the saved text. A reference the answer does not hold yet (just inserted)
 * has no entry, so the editor keeps its card.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { editorEmbedEntry } = (
  await runnerImport(`${root}/src/document-editor/embed-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const DOC = uuid(901);
const PART = uuid(902);
const REVISION = uuid(903);
const OTHER = uuid(904);

/** The saved revision's answer: the diagram is the page's fourth directive there. */
const references = {
  view: "live",
  documentId: DOC,
  revisionId: uuid(905),
  publicationId: null,
  changedSinceApproval: 0,
  embeds: [
    {
      directive: 3,
      name: "diagram",
      reference: `ws/${PART}`,
      status: "draft",
      target: {
        documentId: PART,
        kind: "diagram",
        title: "Halo check",
        revisionId: REVISION,
        publicationId: null,
      },
    },
  ],
  images: [],
};

test("a resolved diagram gets the page's entry: its part, title and attributes", () => {
  const entry = editorEmbedEntry(
    "diagram",
    { ref: `ws/${PART}`, lens: "visual", width: "wide" },
    references,
  );
  assert.ok(entry, "the editor has something to draw");
  assert.equal(entry.directive, "diagram");
  assert.equal(entry.state, "draft");
  assert.equal(entry.target?.title, "Halo check");
  assert.equal(entry.part?.revisionId, REVISION);
  assert.equal(entry.attributes?.lens, "visual");
  assert.equal(entry.attributes?.width, "wide");
});

test("a reference the saved answer does not hold yet keeps the card", () => {
  assert.equal(
    editorEmbedEntry("diagram", { ref: `ws/${OTHER}` }, references),
    null,
  );
  assert.equal(
    editorEmbedEntry("story", { ref: `ws/${PART}` }, references),
    null,
    "the same reference under another directive is not the diagram",
  );
  assert.equal(editorEmbedEntry("diagram", { ref: `ws/${PART}` }, null), null);
  assert.equal(editorEmbedEntry("diagram", {}, references), null);
});

test("a catalog entry is drawn without an answer: it follows the current catalog", () => {
  const entry = editorEmbedEntry(
    "catalog",
    { ref: "catalog/aws/lambda" },
    null,
  );
  assert.equal(entry?.state, "catalog");
  assert.equal(entry?.reference, "catalog/aws/lambda");
});
