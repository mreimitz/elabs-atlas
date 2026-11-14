/**
 * DG-75 step 4: when does a private copy show "the original was updated". Pure decisions
 * plus the publication read; no network, no rendering.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: model } = await runnerImport(
  `${root}src/managed/source-update-model.ts`,
);
const {
  sourceUpdate,
  readPublications,
  SOURCE_LABELS,
  sourceUpdateInputs,
  sourceUpdateFor,
  latestPublicationYaml,
  isCompareDenied,
} = model;
const { module: clientModule } = await runnerImport(
  `${root}src/managed/client.ts`,
);
const { ManagedApiError } = clientModule;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const publication = (number) => ({
  id: id(100 + number),
  documentId: id(1),
  number,
  revisionId: id(200 + number),
  author: { id: id(9), displayName: "Ada Author" },
  approver: { id: id(8), displayName: "Rae Reviewer" },
  createdAt: "2026-10-01T10:00:00.000Z",
  rendererVersion: "1",
  title: "Original",
  kind: "diagram",
  displayMetadataStatus: "recorded",
});
const lineage = {
  sourceDocumentId: id(1),
  sourcePublicationId: id(101),
  sourceRevisionId: id(201),
};

test("a copy based on the newest publication has no update", () => {
  const pubs = [publication(1)];
  assert.equal(
    sourceUpdate(lineage, { reviewBasePublicationId: null }, pubs),
    null,
  );
});

test("a newer publication is an update, found in any list order", () => {
  const pubs = [publication(3), publication(1), publication(2)];
  const update = sourceUpdate(
    lineage,
    { reviewBasePublicationId: id(101) },
    pubs,
  );
  assert.equal(update.latest.number, 3);
  assert.equal(update.base.number, 1);
  assert.equal(update.baseRevisionId, id(201));
});

test("the review base, not the origin, decides after a reconcile", () => {
  const pubs = [publication(1), publication(2), publication(3)];
  assert.equal(
    sourceUpdate(lineage, { reviewBasePublicationId: id(103) }, pubs),
    null,
  );
  const update = sourceUpdate(
    lineage,
    { reviewBasePublicationId: id(102) },
    pubs,
  );
  assert.equal(update.base.number, 2);
  assert.equal(update.baseRevisionId, id(202));
});

test("no lineage, or nothing published, is never an update", () => {
  assert.equal(
    sourceUpdate(null, { reviewBasePublicationId: null }, [publication(2)]),
    null,
  );
  assert.equal(
    sourceUpdate(lineage, { reviewBasePublicationId: null }, []),
    null,
  );
});

test("an unlisted base still offers the update; the origin revision is used only when it is the base", () => {
  const update = sourceUpdate(lineage, { reviewBasePublicationId: null }, [
    publication(2),
  ]);
  assert.equal(update.base, null);
  assert.equal(update.baseRevisionId, id(201));
  const other = sourceUpdate(lineage, { reviewBasePublicationId: id(555) }, [
    publication(2),
  ]);
  assert.equal(other.baseRevisionId, null);
});

test("readPublications follows cursors and stops at the page cap", async () => {
  const calls = [];
  const client = {
    listPublications: async (_doc, { cursor }) => {
      calls.push(cursor);
      return { items: [publication(calls.length)], nextCursor: "more" };
    },
  };
  const all = await readPublications(client, id(1));
  assert.equal(all.length, 5);
  assert.deepEqual(calls, [undefined, "more", "more", "more", "more"]);
});

test("the notice wording names the date and the author", () => {
  const text = SOURCE_LABELS.body("1 Oct 2026", "Ada Author");
  assert.match(text, /updated on 1 Oct 2026 by Ada Author/);
});

test("the update read inputs are exactly the original and the review base", () => {
  const inputs = sourceUpdateInputs(lineage, { reviewBasePublicationId: null });
  assert.deepEqual(Object.keys(inputs).sort(), [
    "basePublicationId",
    "sourceDocumentId",
    "sourcePublicationId",
    "sourceRevisionId",
  ]);
});

test("start from the original takes the latest publication snapshot, not the original's revisions", async () => {
  const calls = [];
  const client = {
    getPublicationSnapshot: async (publicationId) => {
      calls.push(publicationId);
      return {
        publication: publication(3),
        snapshot: { root: { yaml: "v3" } },
      };
    },
    getRevision: async () => assert.fail("must not read the original revision"),
  };
  assert.equal(await latestPublicationYaml(client, id(103)), "v3");
  assert.deepEqual(calls, [id(103)]);
});

test("the update read does not depend on the head revision", () => {
  const head = (n) => ({ reviewBasePublicationId: id(101), id: id(n) });
  assert.deepEqual(
    sourceUpdateInputs(lineage, head(500)),
    sourceUpdateInputs(lineage, head(501)),
  );
  assert.equal(
    sourceUpdateInputs(null, { reviewBasePublicationId: null }),
    null,
  );
  const update = sourceUpdateFor(sourceUpdateInputs(lineage, head(500)), [
    publication(1),
    publication(2),
  ]);
  assert.equal(update.latest.number, 2);
});

test("only not-found and forbidden count as a denied comparison", () => {
  const denied = (status) =>
    isCompareDenied(new ManagedApiError(status, "code", "x"));
  assert.equal(denied(404), true);
  assert.equal(denied(403), true);
  assert.equal(denied(500), false);
  assert.equal(isCompareDenied(new Error("x")), false);
});
