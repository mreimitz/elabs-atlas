// DG-477: the title-ordered candidate position and query of a folder's
// listing. The database behaviour (order, no duplicate, no gap) is proven in
// scripts/integration/managed-folder-title-order.test.mjs; this checks the
// position's validation and the query a title-ordered page sends.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  readModelRepositories,
  titlePosition,
} from "../../server/managed/repositories/read-models.mjs";

const tenantId = randomUUID();
const invalid = (e) => e?.code === "invalid-input";

/** Read models over a fake transaction that records every query. */
function recording(rows = [], { designPackages = true } = {}) {
  const sent = [];
  const tx = {
    async query(text, values) {
      // The transaction's presence probe (`historySchema`).
      if (text.includes("to_regclass"))
        return { rows: [{ design_packages: designPackages }] };
      sent.push({ text, values });
      return { rows: text.startsWith("SELECT id") ? rows : [] };
    },
  };
  return { reads: readModelRepositories(tx).readModels, sent };
}

test("a title position is exactly {title, id}: a stored title and a document id", () => {
  const id = randomUUID();
  assert.deepEqual(titlePosition({ title: "Doc 2", id }), {
    title: "Doc 2",
    id,
  });
  assert.deepEqual(titlePosition({ id, title: "" }), { id, title: "" });
  titlePosition({ title: "é".repeat(512), id });
  // DG-519: counted by code point, as PostgreSQL's left() counts: 512
  // characters outside the Basic Multilingual Plane (1024 UTF-16 units) are
  // a stored title's key prefix, 513 are not.
  titlePosition({ title: "\u{20000}".repeat(512), id });
  titlePosition({ title: "a\u{1F600}".repeat(256), id });
  for (const v of [
    null,
    id,
    [],
    { id },
    { title: "Doc" },
    { title: "Doc", id, extra: 1 },
    { title: 2, id },
    { title: "Doc", id: "not-an-id" },
    { title: "x".repeat(513), id },
    { title: "\u{20000}".repeat(513), id },
    { title: "\u{20000}".repeat(511) + "xx", id },
    { title: "a\u0000b", id },
    { title: "line\nbreak", id },
    { title: "del\u007f", id },
    Object.assign(Object.create({ inherited: 1 }), { title: "Doc", id }),
  ])
    assert.throws(() => titlePosition(v), invalid, JSON.stringify(v));
});

test("DG-547: a proposal list leaves out what a package approval made for its members", async () => {
  const { reads, sent } = recording();
  await reads.proposals.listCandidates({
    tenantId,
    authorId: randomUUID(),
    after: null,
    limit: 5,
  });
  const [{ text }] = sent;
  assert.match(text, /^SELECT id FROM proposals WHERE /);
  assert.match(
    text,
    /NOT \(status='approved' AND EXISTS\(SELECT 1 FROM design_package_proposal_members s /,
  );
  // Before migration 138 no package approval made any proposal, and the
  // table is not there to ask.
  const older = recording([], { designPackages: false });
  await older.reads.proposals.listCandidates({
    tenantId,
    after: null,
    limit: 5,
  });
  assert.match(older.sent[0].text, /^SELECT id FROM proposals WHERE /);
  assert.doesNotMatch(older.sent[0].text, /design_package_proposal_members/);
});

test("a folder's title-ordered page continues after {title, id} by the title key", async () => {
  const { reads, sent } = recording();
  const folderId = randomUUID(),
    after = { title: "Doc 2", id: randomUUID() };
  const page = await reads.documents.listCandidates({
    tenantId,
    visibility: "shared",
    folderId,
    order: "title",
    after,
    limit: 5,
  });
  assert.deepEqual(page, {
    items: [],
    positions: [],
    nextPosition: null,
    exhausted: true,
  });
  const [{ text, values }] = sent;
  assert.match(
    text,
    /^SELECT id,left\(title, 512\) AS sort_title FROM documents WHERE /,
    "each row carries its stored title's first 512 characters, the key's prefix",
  );
  assert.ok(
    text.includes(
      "($1::uuid IS NULL OR (lower(left(title, 512)) COLLATE public.atlas_title,id)>(lower(left($3::text, 512)) COLLATE public.atlas_title,$1::uuid))",
    ),
    text,
  );
  assert.ok(
    text.endsWith(
      "ORDER BY lower(left(title, 512)) COLLATE public.atlas_title,id LIMIT $2",
    ),
    text,
  );
  // Plain filters with a value compare with "=", so the title indexes of
  // migration 108 (folder_id, visibility) apply.
  assert.ok(/\bfolder_id=\$\d+/.test(text), text);
  assert.ok(!/folder_id IS NOT DISTINCT FROM/.test(text), text);
  assert.deepEqual(values.slice(0, 3), [after.id, 6, after.title]);
  assert.ok(values.includes(folderId));
});

test("the library's title order is its shown title, the recorded display title", async () => {
  const { reads, sent } = recording();
  await reads.publications.listCandidates({
    tenantId,
    folderId: randomUUID(),
    currentOnly: true,
    order: "title",
    after: { title: "Published document", id: randomUUID() },
    limit: 9,
  });
  const title =
    "COALESCE((SELECT m.title FROM publication_display_metadata m WHERE m.publication_id=publications.id AND m.status='recorded'),'Published document')";
  assert.ok(
    sent[0].text.startsWith(`SELECT id,left(${title}, 512) AS sort_title `),
  );
  assert.ok(
    sent[0].text.endsWith(
      `ORDER BY lower(left(${title}, 512)) COLLATE public.atlas_title,id LIMIT $2`,
    ),
  );
});

test("id order stays as it was, and a wrong order or position is invalid input", async () => {
  const { reads, sent } = recording();
  const after = randomUUID();
  await reads.documents.listCandidates({
    tenantId,
    visibility: "shared",
    after,
    limit: 5,
  });
  assert.ok(sent[0].text.includes("($1::uuid IS NULL OR id>$1)"));
  assert.ok(sent[0].text.endsWith("ORDER BY id LIMIT $2"), sent[0].text);
  assert.ok(!sent[0].text.includes("atlas_title"));
  assert.deepEqual(sent[0].values.slice(0, 2), [after, 6]);
  for (const v of [
    // An id position in title order, a title position in id order.
    { order: "title", after },
    { order: "id", after: { title: "Doc", id: after } },
    { after: { title: "Doc", id: after } },
    { order: "name", after: null },
    { order: "title", after: { title: "Doc", id: after, x: 1 } },
  ])
    await assert.rejects(
      reads.documents.listCandidates({
        tenantId,
        folderId: randomUUID(),
        limit: 5,
        ...v,
      }),
      invalid,
      JSON.stringify(v),
    );
});
