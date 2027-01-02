/**
 * DG-588, DG-593: whether the approval of a workbook publishes one of its tables again
 * (`shownAsSent` in server/managed/table-published.mjs). Over a double of the three reads it
 * makes; the approval itself is in scripts/integration/managed-table-publishing.test.mjs.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-shown-as-sent.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { shownAsSent } from "../../server/managed/table-published.mjs";

const recorded = (title) => ({ status: "recorded", title });
const ENTRY = { title: "Vendors", rows: "move", sources: {}, carries: false };
/** What is said of a table whose publication recorded `metadata`, sent as `entry`. */
const said = (metadata, { entry = {}, linked = {}, hash = "h", before } = {}) =>
  shownAsSent(
    {
      publications: {
        get: async () => ({
          proposalId: "proposal",
          revisionId: "shown",
          displayMetadata: metadata,
        }),
      },
      revisions: { get: async () => ({ contentHash: "h" }) },
      query: async () => ({
        rows: [{ answers: before ?? { rows: "move", sources: {} } }],
      }),
    },
    { id: "table", title: "Vendors", publicationId: "publication", ...linked },
    { contentHash: hash },
    { ...ENTRY, ...entry },
  );

test("a table sent with the title its publication recorded is as sent: approving it again publishes nothing", async () => {
  assert.deepEqual(await said(recorded("Vendors")), {
    content: true,
    title: true,
  });
});

// Expected red with `linked.title` in place of the recorded title, and with `title: true`.
test("the title counts that the publication recorded, whatever the document is called by now", async () => {
  for (const title of ["Vendors", "Suppliers"])
    assert.deepEqual(
      await said(recorded("Suppliers"), { linked: { title } }),
      { content: true, title: false },
      title,
    );
  assert.deepEqual(
    await said(recorded("Vendors"), { linked: { title: "Suppliers" } }),
    { content: true, title: true },
  );
});

test("a publication that recorded no title has another one, until the next recorded it", async () => {
  for (const metadata of [
    undefined,
    { status: "unavailable", title: null },
    { status: "unavailable", title: "Vendors" },
  ])
    assert.equal((await said(metadata)).title, false);
});

test("other text or answers, and rows taken anew each time, are never as sent", async () => {
  for (const [name, more] of Object.entries({
    "another text": { hash: "other" },
    "another answer": { entry: { sources: { s: "leave-out" } } },
    "a copy before": { before: { rows: "copy", sources: {} } },
    "a fixed copy": { entry: { rows: "copy" } },
    "rows of another table": { entry: { sources: { s: "show" } } },
    "carried rows": { entry: { carries: true } },
    "not published": { linked: { publicationId: null } },
  }))
    assert.equal((await said(recorded("Vendors"), more)).content, false, name);
});
