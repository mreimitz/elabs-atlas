/**
 * DG-682: a default counts only while its design is live and lies in the Design area, by one
 * definition for every lookup; the release story design also counts where it lies until the
 * starter has moved it there. What PostgreSQL answers is proven in
 * scripts/integration/hosted-design-defaults.test.mjs, hosted-design-changes.test.mjs,
 * managed-starter-content.test.mjs and managed-restore-details.test.mjs; here: that each lookup
 * sends the one definition with one walk of the area, and when a notice goes out.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { contentRepositories } from "../../server/managed/repositories/content.mjs";
import { designChangeRepositories } from "../../server/managed/repositories/design-changes.mjs";
import * as designRecords from "../../server/managed/repositories/design-records.mjs";
import { STORY_DESIGN_MOVE_AUDIT_ACTION } from "../../server/managed/design-story-move.mjs";
import {
  isStarterStoryDesign,
  starterStoryDesignDelivery,
} from "../../server/managed/starter-seed.mjs";
import { STORE_SCHEMA } from "../../server/managed/repositories/common.mjs";

const { changedDefaults, designRecordRepositories } = designRecords;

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
/** The one exception: the starter published `d` as its story design, and has not marked it moved. */
const AWAITS = (tenant) =>
  `d.kind='story-template' AND EXISTS (SELECT 1 FROM starter_deliveries sd WHERE sd.tenant_id=${tenant} AND sd.document_id=d.id AND sd.state='delivered' AND sd.outcome='published' AND sd.item_key LIKE 'templates/%') AND NOT EXISTS (SELECT 1 FROM audit sm WHERE sm.resource_id=d.id AND sm.action='admin.starter-design.move')`;
const PLACED = (tenant) =>
  `(d.folder_id IN (SELECT id FROM area) OR (${AWAITS(tenant)}))`;
const COUNTS = `design_defaults f JOIN documents d ON d.id=f.document_id AND d.kind=f.kind AND d.deleted_at IS NULL AND ${PLACED("f.tenant_id")}`;
const WALK = "FROM folders WHERE slot='design-root' AND deleted_at IS NULL";
const times = (text, part) => text.split(part).length - 1;

test("every lookup of the default sends the one definition, and walks the Design area once", async () => {
  const lookups = {
    defaults: (r) => r.defaults(id(1)),
    defaultPublications: (r) => r.defaultPublications(id(1)),
    defaultKindsWithoutEffect: (r) => r.defaultKindsWithoutEffect(id(1)),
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

test("the exception knows the starter's story design by the seed's own key rule and the move's own marker", async () => {
  assert.equal(
    designRecords.starterDesignAwaitingMove?.("$1"),
    AWAITS("$1"),
    "one exception, a story-template only",
  );
  assert.equal(STORY_DESIGN_MOVE_AUDIT_ACTION, "admin.starter-design.move");
  const file = {
    path: "templates/corporate.story-template.yaml",
    kind: "story-template",
    group: "templates",
  };
  assert.equal(isStarterStoryDesign(file), true);
  const keys = [];
  await starterStoryDesignDelivery(
    {
      starterDeliveries: {
        publishedDocument: async ({ key }) => void keys.push(key),
      },
    },
    { tenantId: id(1), file },
  );
  assert.equal(keys.length, 2, "its key and the one before the story rename");
  // `LIKE 'templates/%'` in AWAITS takes both.
  assert.ok(keys.every((key) => key.startsWith("templates/")));
  // A theme or a document design is never one.
  for (const kind of ["theme", "document-design"])
    assert.equal(isStarterStoryDesign({ ...file, kind }), false);
});

test("the restore asks of a design here whether it counts, by the same rule", async () => {
  const { tx, sent } = recorder();
  await designRecordRepositories(tx).designRecords.defaultsHere({
    tenantId: id(1),
    choiceIds: [id(4)],
    documentIds: [id(5)],
    folderIds: [id(6)],
    seedAction: "seed",
  });
  const documents = sent.filter(({ sql }) => sql.includes("AS live"));
  assert.equal(documents.length, 1);
  assert.ok(
    documents[0].sql.includes(
      `(d.deleted_at IS NULL AND ${PLACED("$2")}) AS live`,
    ),
  );
  assert.deepEqual(documents[0].params, [[id(5)], id(1)]);
  assert.equal(sent.length, 5, "no statement of its own");
});

test("what counted before: a design moved in counted already only as the starter's, one restored never", async () => {
  const before = async (change) => {
    const { tx, sent } = recorder();
    await changedDefaults(tx, [id(2)], { change });
    assert.equal(sent.length, 1, change);
    assert.equal(times(sent[0].sql, WALK), 1, change);
    const [was, now, ...more] = sent[0].sql
      .slice(sent[0].sql.indexOf(") SELECT ("))
      .split(" AS was,");
    assert.deepEqual(more, []);
    assert.ok(now.includes(COUNTS), change);
    assert.ok(!now.includes("$1"), change);
    return was;
  };
  const moved = await before("moved");
  assert.ok(moved.includes(COUNTS));
  assert.ok(
    moved.includes(
      ` AND (d.id <> ALL($1::uuid[]) OR (${AWAITS("t.tenant_id")})) ORDER BY `,
    ),
  );
  const restored = await before("restored");
  assert.ok(restored.includes(COUNTS));
  assert.ok(restored.includes(" AND d.id <> ALL($1::uuid[]) ORDER BY "));
  const trashed = await before("trashed");
  assert.ok(
    trashed.includes(
      `(d.deleted_at IS NULL OR d.id = ANY($1::uuid[])) AND ${PLACED("f.tenant_id")}`,
    ),
  );
  assert.ok(!trashed.includes("<> ALL"));
  await assert.rejects(before(undefined), { code: "invalid-input" });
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
  assert.ok(sent[0].sql.includes(`OR (${AWAITS("t.tenant_id")})`), "moved in");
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
  // The move's marker is an audit row: it advances no document and no folder.
  assert.ok(
    sent[0].sql.includes(
      `(SELECT 's:'||coalesce(string_agg(DISTINCT d.id::text,',' ORDER BY d.id::text),'') FROM design_defaults f JOIN documents d ON d.id=f.document_id WHERE f.tenant_id=$1 AND ${AWAITS("$1")})`,
    ),
  );
  assert.deepEqual(sent[0].params[0], id(1));
});
