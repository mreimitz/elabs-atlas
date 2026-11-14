/**
 * DG-323 A2: a Markdown document's front matter `design` is checked against the document
 * design names a save passes (the tenant's published ones, source-selection.mjs); without a
 * list, against the release's names (plain, whitepaper). Imports only the inspection, so a
 * revert of its `designNames` option alone fails this file.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { inspectDocument } from "../../server/managed/document-inspection.mjs";

test("DG-323: a document's front matter design is checked against the published names a save passes", () => {
  const text = (design) =>
    `---\ntitle: Notes\ndesign: ${design}\n---\n\n# Notes\n`;
  const designIssues = (result) =>
    result.diagnostics.filter((d) => /design/.test(d.message ?? ""));
  // No published list: the release's names (plain, whitepaper).
  assert.deepEqual(designIssues(inspectDocument(text("whitepaper"))), []);
  assert.equal(designIssues(inspectDocument(text("brochure"))).length, 1);
  // The tenant publishes plain alone: whitepaper is refused, plain accepted.
  assert.equal(
    designIssues(
      inspectDocument(text("whitepaper"), { designNames: ["plain"] }),
    ).length,
    1,
  );
  assert.deepEqual(
    designIssues(inspectDocument(text("plain"), { designNames: ["plain"] })),
    [],
  );
  // A published design the release does not ship is accepted.
  assert.deepEqual(
    designIssues(
      inspectDocument(text("brochure"), { designNames: ["brochure", "plain"] }),
    ),
    [],
  );
});
