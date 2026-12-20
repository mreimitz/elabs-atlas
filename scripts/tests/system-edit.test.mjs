// DG-608 (C1): what Edit on a design system's page asks the server for
// (src/design/system-edit.mjs). The server's side, that a second Edit reopens the same draft,
// is the DB proof in scripts/integration/managed-design-packages.test.mjs, "drafts and refusals".
import assert from "node:assert/strict";
import { test } from "node:test";
import { systemEditRequest } from "../../src/design/system-edit.mjs";

const system = (extra) => ({
  id: "package-1",
  publicationId: "publication-package",
  members: [
    { kind: "story-template", publicationId: "publication-story" },
    { kind: "theme", publicationId: "publication-theme" },
    { kind: "document-design", publicationId: "publication-paper" },
  ],
  ...extra,
});

test("Edit drafts the system's theme from its current publication", () => {
  assert.deepEqual(systemEditRequest(system()), {
    sourcePublicationId: "publication-theme",
  });
});

test("a system without a theme opens its package draft", () => {
  assert.deepEqual(
    systemEditRequest(
      system({
        members: [
          { kind: "story-template", publicationId: "publication-story" },
        ],
      }),
    ),
    { packageId: "package-1" },
  );
});

test("nothing to draft for the built-in system or one not yet published", () => {
  assert.equal(systemEditRequest(system({ id: "base" })), null);
  assert.equal(systemEditRequest(system({ publicationId: null })), null);
});
