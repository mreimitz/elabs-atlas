/**
 * DG-153: Folder, Document, PublishedDocumentItem and DeletedDocumentItem carry
 * created and last-edited times and the owner's display name (schema 31). The
 * contract keeps them optional; the projections send them whenever the row has
 * them. The database behaviour is in scripts/integration/managed-item-times.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import * as p from "../../server/managed/projections.mjs";
import {
  documentFields,
  itemTimes,
  ownerField,
  withOwner,
} from "../../server/managed/item-fields.mjs";
import {
  folderDto,
  authoringDto,
} from "../../server/managed/folder-services.mjs";
import { SUPPORTED_SCHEMA_VERSION } from "../../server/managed/schema-version.mjs";
import { publishedItem } from "../../server/managed/read-services.mjs";

const contract = JSON.parse(
  await readFile(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const schemas = contract.components.schemas;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const createdAt = "2026-10-01T09:00:00.000Z";
const updatedAt = "2026-10-02T10:30:00.000Z";
const dana = { id: id(1), displayName: "Dana Example" };

const documentRow = (extra = {}) => ({
  id: id(2),
  folderId: id(3),
  title: "Landscape",
  kind: "diagram",
  visibility: "shared",
  ownerId: dana.id,
  headRevisionId: id(4),
  publicationId: null,
  lineage: null,
  publishedAs: null,
  deletedAt: null,
  version: "3",
  // Repository columns that never reach the response.
  tenantId: id(9),
  catalogSource: null,
  ...extra,
});
const folderRow = (extra = {}) => ({
  id: id(3),
  parentId: null,
  name: "Team",
  accessMode: "restricted",
  ownerIds: [dana.id, id(7)],
  version: "5",
  slot: null,
  ...extra,
});

test("schema 31 adds the item times as optional, never required, properties", () => {
  assert.ok(SUPPORTED_SCHEMA_VERSION >= 31);
  const time = { type: "string", format: "date-time", maxLength: 64 };
  const expect = {
    Folder: ["createdAt", "updatedAt", "owner"],
    Document: ["createdAt", "updatedAt", "owner"],
    DeletedDocumentItem: ["updatedAt"],
    PublishedDocumentItem: ["createdAt", "updatedAt"],
  };
  for (const [name, keys] of Object.entries(expect)) {
    const s = schemas[name];
    const shapes = [s, ...(s.oneOf ?? [])];
    for (const shape of shapes)
      for (const key of keys) {
        assert.ok(key in shape.properties, `${name}.${key}`);
        assert.ok(!shape.required.includes(key), `${name}.${key} required`);
        const { description, ...rest } = shape.properties[key];
        if (key === "owner")
          assert.equal(rest.$ref, "#/components/schemas/SubjectDisplay");
        else assert.deepEqual(rest, time, `${name}.${key}`);
        assert.equal(typeof description, "string", `${name}.${key}`);
      }
  }
  // The folder description states that a folder does not roll up its children.
  assert.match(schemas.Folder.properties.updatedAt.description, /roll up/);
  assert.deepEqual(
    Object.keys(schemas.PublishedItemModel.properties.target.properties).sort(),
    ["createdAt", "folderId", "id", "kind", "updatedAt"],
  );
});

test("documentFields sends the times and the owner display, and only the contract keys", () => {
  const facts = { subjects: { [dana.id]: { ...dana, objectId: id(8) } } };
  const out = authoringDto(documentRow({ createdAt, updatedAt }), facts);
  assert.equal(out.createdAt, createdAt);
  assert.equal(out.updatedAt, updatedAt);
  assert.deepEqual(out.owner, dana);
  assert.ok(!("tenantId" in out) && !("catalogSource" in out));
  // A repository row that carries its owner needs no facts.
  assert.deepEqual(
    documentFields(documentRow({ createdAt, updatedAt, owner: dana })).owner,
    dana,
  );
  // An owner object for another subject is never used for this one.
  assert.deepEqual(
    ownerField(dana.id, { id: id(7), displayName: "Other" }, null),
    {},
  );
  // A row without times (before schema 31) sends neither, still valid.
  const old = authoringDto(documentRow());
  assert.ok(
    !("createdAt" in old) && !("updatedAt" in old) && !("owner" in old),
  );
  assert.deepEqual(itemTimes({ createdAt }), {});
});

test("withOwner reads the owner display in the same transaction", async () => {
  const calls = [];
  const tx = {
    readModels: {
      subjects: {
        async get(v) {
          calls.push(v);
          return { ...dana, objectId: id(8), tenantId: id(9) };
        },
      },
    },
  };
  const row = await withOwner(tx, id(9), documentRow({ createdAt, updatedAt }));
  assert.deepEqual(calls, [{ tenantId: id(9), id: dana.id }]);
  assert.deepEqual(authoringDto(row).owner, dana);
});

test("folderDto sends the times and the first owner", () => {
  const out = folderDto(
    folderRow({ createdAt, updatedAt, owner: dana }),
    null,
    null,
    null,
  );
  assert.equal(out.createdAt, createdAt);
  assert.equal(out.updatedAt, updatedAt);
  assert.deepEqual(out.owner, dana);
  // From policy facts when the row is a fact copy (no owner object).
  const facts = { subjects: { [dana.id]: dana } };
  assert.deepEqual(
    folderDto(folderRow({ createdAt, updatedAt }), facts, null, null).owner,
    dana,
  );
  // ownerDisplay keeps its /shared meaning and is never set here.
  assert.ok(!("ownerDisplay" in out));
  const old = folderDto(folderRow(), null, null, null);
  assert.ok(!("createdAt" in old) && !("owner" in old));
});

test("published and deleted items carry the times their model gives", () => {
  const model = {
    target: {
      id: id(2),
      folderId: id(3),
      kind: "diagram",
      createdAt,
      updatedAt,
    },
    owner: dana,
    publication: { id: id(5), number: 1, createdAt: "2026-10-03T10:00:00Z" },
    displayMetadata: {
      status: "recorded",
      title: "Card",
      kind: "diagram",
      summary: "",
    },
  };
  const card = p.projectPublishedDocumentItem(model);
  assert.equal(card.createdAt, createdAt);
  assert.equal(card.updatedAt, updatedAt);
  assert.equal(card.publishedAt, "2026-10-03T10:00:00Z");
  const { createdAt: _c, updatedAt: _u, ...target } = model.target;
  const old = p.projectPublishedDocumentItem({ ...model, target });
  assert.ok(!("createdAt" in old) && !("updatedAt" in old));
  const deleted = {
    id: id(2),
    folderId: id(3),
    title: "Old",
    kind: "diagram",
    visibility: "private",
    owner: dana,
    deletedAt: "2026-10-04T10:00:00Z",
    restore: { allowed: true, reason: "allowed" },
  };
  assert.equal(
    p.projectDeletedDocumentItem({ ...deleted, updatedAt }).updatedAt,
    updatedAt,
  );
  assert.ok(!("updatedAt" in p.projectDeletedDocumentItem(deleted)));
});

test("a library item carries the published revision's time, never the draft's", () => {
  // The draft was saved, renamed or handed over after the publication: its
  // updatedAt is later than the published revision's time.
  const revisionAt = "2026-10-02T08:00:00.000Z",
    publishedAt = "2026-10-02T09:00:00.000Z",
    draftAt = "2026-10-05T16:45:00.000Z";
  const publication = {
    id: id(5),
    documentId: id(2),
    revisionDocumentId: id(2),
    revisionId: id(4),
    number: "1",
    createdAt: publishedAt,
    displayMetadata: {
      status: "recorded",
      title: "Card",
      kind: "diagram",
      summary: "",
    },
  };
  const facts = {
    documents: {
      [id(2)]: documentRow({
        createdAt,
        updatedAt: draftAt,
        headRevisionId: id(6),
      }),
    },
    revisions: {
      [id(4)]: { id: id(4), documentId: id(2), createdAt: revisionAt },
      [id(6)]: { id: id(6), documentId: id(2), createdAt: draftAt },
    },
    subjects: { [dana.id]: { ...dana, objectId: id(8) } },
  };
  const model = publishedItem(publication, facts);
  assert.deepEqual(model.target, {
    id: id(2),
    folderId: id(3),
    kind: "diagram",
    createdAt,
    updatedAt: revisionAt,
  });
  const card = p.projectPublishedDocumentItem(model);
  assert.equal(card.createdAt, createdAt);
  assert.equal(card.updatedAt, revisionAt);
  assert.equal(card.publishedAt, publishedAt);
  assert.ok(!JSON.stringify(card).includes(draftAt));
  // A revision the facts hold for another document is never used; nor is a
  // missing one: the card then sends no times rather than the draft's.
  for (const revisions of [
    { [id(4)]: { id: id(4), documentId: id(7), createdAt: revisionAt } },
    {},
  ]) {
    const other = p.projectPublishedDocumentItem(
      publishedItem(publication, { ...facts, revisions }),
    );
    assert.ok(!("createdAt" in other) && !("updatedAt" in other));
  }
  // The contract says so on every branch and on the internal model.
  const item = schemas.PublishedDocumentItem;
  for (const shape of [item, ...item.oneOf])
    assert.match(shape.properties.updatedAt.description, /published revision/);
  assert.match(
    schemas.PublishedItemModel.properties.target.properties.updatedAt
      .description,
    /published revision/,
  );
});
