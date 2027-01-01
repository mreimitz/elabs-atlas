/**
 * DG-682: a default counts only while its design is live and lies in the Design area, by one
 * definition for every lookup. What PostgreSQL answers is proven in
 * scripts/integration/hosted-design-defaults.test.mjs and hosted-design-changes.test.mjs; here: that
 * each lookup sends the one definition with one walk of the area, and when a notice goes out.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { contentRepositories } from "../../server/managed/repositories/content.mjs";
import { designChangeRepositories } from "../../server/managed/repositories/design-changes.mjs";
import { designRecordRepositories } from "../../server/managed/repositories/design-records.mjs";
import { STORE_SCHEMA } from "../../server/managed/repositories/common.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A transaction that records its statements; `answer` gives the rows of one. */
function recorder({ canWrite = true, answer = () => [] } = {}) {
  const sent = [],
    notices = [];
  return {
    sent,
    notices,
    tx: {
      [STORE_SCHEMA]: {
        complete: Object.freeze({
          folderDesignSystems: false,
          designPackages: false,
        }),
      },
      canWrite: () => canWrite,
      write() {},
      policyWrite() {},
      outbox: { enqueue: (notice) => notices.push(notice) },
      async query(sql, params) {
        sent.push({ sql, params });
        return { rows: answer(sql, params), rowCount: 0 };
      },
    },
  };
}
const COUNTS =
  "design_defaults f JOIN documents d ON d.id=f.document_id AND d.kind=f.kind AND d.deleted_at IS NULL AND d.folder_id IN (SELECT id FROM area)";
const WALK = "FROM folders WHERE slot='design-root' AND deleted_at IS NULL";
const times = (text, part) => text.split(part).length - 1;

test("every lookup of the default sends the one definition, and walks the Design area once", async () => {
  const lookups = {
    defaults: (r) => r.defaults(id(1)),
    defaultPublications: (r) => r.defaultPublications(id(1)),
    listingReads: (r) =>
      r.listingReads({
        revisionIds: [id(2)],
        folderIds: [id(3)],
        limit: 10,
        tenantId: id(1),
      }),
    defaultsHere: (r) =>
      r.defaultsHere({
        tenantId: id(1),
        choiceIds: [id(4)],
        documentIds: [id(5)],
        folderIds: [id(6)],
        seedAction: "seed",
      }),
  };
  for (const [name, lookup] of Object.entries(lookups)) {
    const { tx, sent } = recorder({ canWrite: name !== "listingReads" });
    await lookup(designRecordRepositories(tx).designRecords);
    const reading = sent.filter(({ sql }) => sql.includes(COUNTS));
    assert.equal(reading.length, 1, name);
    assert.equal(times(reading[0].sql, WALK), 1, name);
  }
});

test("a design that came into the area is announced only when it is the default now, once", async () => {
  let rows = [];
  const { tx, sent, notices } = recorder({ answer: () => rows });
  const { documents } = contentRepositories(tx);
  const enter = (...documentIds) =>
    documents.enteredDesignArea({ documentIds, requestId: "r" });
  rows = [
    { was: id(1), now: id(2) },
    { was: id(3), now: id(3) },
    { was: id(4), now: null },
    { was: null, now: id(5) },
  ];
  await enter(id(2), id(3), id(5));
  const told = [id(2), id(5)].map((resourceId) => ({
    type: "design.changed",
    resourceId,
    requestId: "r",
  }));
  assert.deepEqual(notices, told);
  assert.equal(sent.length, 1, "one statement, however many designs");
  assert.deepEqual(sent[0].params, [[id(2), id(3), id(5)]]);
  assert.ok(sent[0].sql.includes(COUNTS));
  assert.equal(times(sent[0].sql, WALK), 1);
  await enter(id(2));
  assert.deepEqual(notices, told, "once per document and transaction");
});

test("the design generation reads the folders above every design a default names, in its one statement", async () => {
  const { tx, sent } = recorder({ answer: () => [{ generation: "g" }] });
  assert.equal(
    await designChangeRepositories(tx).designChanges.generation({
      tenantId: id(1),
    }),
    "g",
  );
  assert.equal(sent.length, 1);
  assert.match(
    sent[0].sql,
    /^WITH RECURSIVE up AS \(.* UNION SELECT p\.id,p\.parent_id,p\.version FROM folders p JOIN up ON p\.id=up\.parent_id\) /,
  );
  assert.match(
    sent[0].sql,
    /string_agg\(id::text\|\|':'\|\|version::text,',' ORDER BY id\),''\) FROM up\)/,
  );
});
