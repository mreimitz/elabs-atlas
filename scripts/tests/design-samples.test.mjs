import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  maySetSamples,
  sampleAllowed,
  sampleOwner,
  sampleSet,
} from "../../server/managed/design-samples.mjs";
import {
  MAX_DESIGN_SAMPLES,
  designSampleRepositories,
} from "../../server/managed/repositories/design-samples.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

/**
 * DG-552: the documents a design is tried out on, over in-memory rows. Who may open a draft, the
 * 403 of someone who owns no section, and the previews drawn on the set are proved on PostgreSQL
 * (the suites managed-design-packages and managed-design-starts).
 */
const refuse = async () => {
  throw new StoreError("not-found");
};

test("a set belongs to the package a design is in, else to the design", async () => {
  const [design, free, pack] = [randomUUID(), randomUUID(), randomUUID()];
  const tx = {
    designRecords: {
      packageMemberships: async ([id]) =>
        new Map(id === design ? [[id, { packageDocumentId: pack }]] : []),
    },
  };
  const owner = (kind, documentId) => sampleOwner(tx, { kind, documentId });
  assert.equal(await owner("theme", design), pack);
  assert.equal(await owner("theme", free), free);
  assert.equal(await owner("design-package", pack), pack);
});

test("a document the caller may not read, or in the Trash, is its id and nothing else", async () => {
  const row = (kind, title, live = true) => ({
    documentId: randomUUID(),
    kind,
    title,
    live,
  });
  const rows = [
    row("story", "Deck"),
    row("doc", "Secret"),
    row("diagram", "Binned", false),
  ];
  const asked = [];
  const set = await sampleSet(
    { designSamples: { list: async () => rows } },
    {
      ownerId: randomUUID(),
      mayRead: async (one) => {
        asked.push(one.title);
        return one.title !== "Secret";
      },
    },
  );
  assert.deepEqual(set, [
    {
      documentId: rows[0].documentId,
      kind: "story",
      title: "Deck",
      readable: true,
    },
    { documentId: rows[1].documentId, readable: false },
    { documentId: rows[2].documentId, readable: false },
  ]);
  assert.deepEqual(asked, ["Deck", "Secret"]);
});

test("only live content the caller may read joins a set", async () => {
  const allowed = (document, may = true) =>
    sampleAllowed(
      { presentationTemplates: { document: async () => document } },
      { documentId: randomUUID(), mayRead: async () => may },
    );
  for (const kind of ["story", "doc", "diagram"])
    assert.equal(await allowed({ kind, deleted: false }), true, kind);
  for (const kind of ["theme", "design-package", "component", "chart"])
    assert.equal(await allowed({ kind, deleted: false }), false, kind);
  assert.equal(await allowed({ kind: "doc", deleted: true }), false);
  assert.equal(await allowed({ kind: "doc", deleted: false }, false), false);
  assert.equal(await allowed(null), false);
});

test("a set may be changed only by someone who reads its design, and a fault is no answer", async () => {
  const may = (authorized) =>
    maySetSamples(
      {
        designRecords: { packageMemberDocuments: async () => [] },
        presentationTemplates: {
          document: async () => ({
            kind: "theme",
            publicationId: randomUUID(),
            deleted: false,
          }),
        },
      },
      { actor: {}, state: {}, ownerId: randomUUID(), authorized },
    );
  assert.equal(await may(refuse), false);
  await assert.rejects(
    may(async () => {
      throw new Error("database");
    }),
    /database/,
  );
});

test("a package its section owner cannot read is decided by the sections of its designs", async () => {
  const pack = randomUUID();
  const sections = [randomUUID(), randomUUID()];
  const asked = [];
  const answer = await maySetSamples(
    {
      designRecords: {
        packageMemberDocuments: async (id) =>
          id === pack ? sections.map((folderId) => ({ folderId })) : [],
      },
    },
    {
      actor: {},
      state: {},
      ownerId: pack,
      authorized: async (action, resource) => {
        asked.push([action, resource.id]);
        throw new StoreError("not-found");
      },
    },
  );
  assert.equal(answer, false);
  assert.deepEqual(
    asked,
    sections.map((id) => ["folder.read", id]),
  );
});

test("the store refuses a set that is too long or repeats a document, before it writes", async () => {
  let writes = 0;
  const { designSamples } = designSampleRepositories({
    write: () => writes++,
    query: async () => ({ rows: [] }),
  });
  const id = randomUUID();
  const ids = Array.from({ length: MAX_DESIGN_SAMPLES + 1 }, () =>
    randomUUID(),
  );
  for (const bad of [ids, [id, id], ["x"], "x", null])
    await assert.rejects(designSamples.replace(randomUUID(), bad), {
      code: "invalid-input",
    });
  assert.equal(writes, 0);
  await designSamples.replace(randomUUID(), ids.slice(1));
  assert.equal(writes, 1);
});
