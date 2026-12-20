/**
 * DG-629 (migration 169): a copied design draft records the publication it was copied from. The
 * repository writes one row per draft, reads them back, finds the first source of a copy of a
 * copy (through the draft a document was published from), and on an older schema writes and
 * finds nothing.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { designRecordRepositories } from "../../server/managed/repositories/design-records.mjs";

/** A transaction whose schema probe says whether `design_copy_sources` exists. */
function fakeTx(present, rows = []) {
  const calls = [];
  let writes = 0;
  return {
    calls,
    get writes() {
      return writes;
    },
    write() {
      writes++;
    },
    async query(text, params) {
      if (text.includes("to_regclass('public.design_copy_sources')"))
        return { rows: [{ design_copy_sources: present }] };
      calls.push({ text, params });
      return { rows };
    },
  };
}

test("DG-629: each copied draft's source is written in one statement", async () => {
  const tx = fakeTx(true);
  const [a, b, pa, pb] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  await designRecordRepositories(tx).designRecords.insertCopySources([
    { documentId: a, sourcePublicationId: pa },
    { documentId: b, sourcePublicationId: pb },
  ]);
  assert.equal(tx.writes, 1);
  assert.equal(tx.calls.length, 1);
  assert.match(tx.calls[0].text, /^INSERT INTO design_copy_sources\(/);
  assert.deepEqual(tx.calls[0].params, [
    [a, b],
    [pa, pb],
  ]);
  // Nothing to record writes nothing.
  const none = fakeTx(true);
  await designRecordRepositories(none).designRecords.insertCopySources([]);
  assert.deepEqual([none.writes, none.calls.length], [0, 0]);
  // An id that is no uuid is refused before anything is written.
  await assert.rejects(
    designRecordRepositories(fakeTx(true)).designRecords.insertCopySources([
      { documentId: "x", sourcePublicationId: pa },
    ]),
    { code: "invalid-input" },
  );
});

test("DG-629: a source is read for the draft, or with published also for what it was published from", async () => {
  const [draft, source] = [randomUUID(), randomUUID()];
  const row = { document_id: draft, source_publication_id: source };
  const own = fakeTx(true, [row]);
  assert.deepEqual(
    await designRecordRepositories(own).designRecords.copySources([draft]),
    new Map([[draft, source]]),
  );
  assert.doesNotMatch(own.calls[0].text, /published_as/);
  const first = fakeTx(true, [row]);
  await designRecordRepositories(first).designRecords.copySources([draft], {
    published: true,
  });
  // The copied document's own row, or the row of the draft it was published from; the oldest
  // first, so a copy of a copy finds the first source.
  assert.match(first.calls[0].text, /x\.id=k\.id OR x\.published_as=k\.id/);
  assert.match(first.calls[0].text, /DISTINCT ON \(k\.id\)/);
  assert.match(first.calls[0].text, /ORDER BY k\.id,s\.created_at/);
});

test("DG-629: before migration 169 a copy records nothing and finds no source", async () => {
  const tx = fakeTx(false);
  const records = designRecordRepositories(tx).designRecords;
  await records.insertCopySources([
    { documentId: randomUUID(), sourcePublicationId: randomUUID() },
  ]);
  assert.deepEqual(await records.copySources([randomUUID()]), new Map());
  assert.equal(tx.calls.length, 0);
});
