// DG-337: a lock read decides "may this caller edit?" on the draft facts its
// read access already loaded: one `document.read` load, no second
// `document.write` load, and the same answer.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createLockServices } from "../../server/managed/lock-services.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { NOW, fixture } from "./managed-policy-fixtures.mjs";
import { STORE_SCHEMA } from "../../server/managed/repositories/common.mjs";

// The policy fixture with its "shared" document under a UUID (the lock
// services take UUIDs only); "shared" as a visibility value stays.
function withId(value, id, key = "") {
  if (value === "shared" && key !== "visibility") return id;
  if (Array.isArray(value)) return value.map((v) => withId(v, id));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k === "shared" ? id : k,
        withId(v, id, k),
      ]),
    );
  return value;
}

// The transaction's presence probe (`historySchema`), which answers the
// lock tables' presence among the other tables it probes.
const PROBE =
  "to_regclass('public.editing_locks') IS NOT NULL AS editing_locks";
const PROBED = [
  "revision_kind",
  "digests",
  "summary_edits",
  "comments",
  "search_text",
  "search_parts",
  "asset_grants",
  "override_bases",
  "folder_publications",
  "folder_publication_items",
  "editing_locks",
  "design_packages",
  "chart_conversions",
  "whiteboard_merges",
  "part_change_notices",
  "notification_email",
  "directory_blocks",
  "folder_design_systems",
  "design_copy_sources",
  "brand_settings",
];
function lockServices(
  facts,
  { locks = () => true, answer = () => [], graceOnly = false } = {},
) {
  const loads = [],
    statements = [],
    // One per store, as `tx[STORE_SCHEMA]` is (postgres.mjs).
    storeSchema = {};
  const tx = {
    [STORE_SCHEMA]: storeSchema,
    // A read-write transaction (the lock read records presence).
    canWrite() {
      return true;
    },
    write() {},
    async query(sql, values) {
      statements.push(sql);
      if (sql.includes(PROBE))
        return {
          rows: [Object.fromEntries(PROBED.map((k) => [k, locks()]))],
        };
      return { rows: answer(sql, values), rowCount: 1 };
    },
    comments: { publication: async () => null, people: async () => [] },
  };
  const services = createLockServices({
    context: {
      store: {
        // A fresh transaction object per call, as the store gives.
        transaction: async (fn) => {
          // A session in directory-outage grace may not write.
          if (graceOnly)
            throw Object.assign(new Error(), { code: "session-read-only" });
          return fn({ ...tx });
        },
        read: async (fn) => fn({ ...tx }),
      },
      authenticate: async () => ({ now: NOW }),
      decide(f, actor, now, action, resource, operation = {}) {
        requireDecision(
          evaluatePolicy({ facts: f, actor, now, action, resource, operation }),
        );
      },
    },
    sources: {
      async load(_tx, _actor, _state, action) {
        loads.push(action);
        return structuredClone(facts);
      },
    },
  });
  return { services, loads, statements, tx };
}

test("a draft reader without write access reads the lock as no editor, with one read load", async () => {
  const documentId = randomUUID(),
    f = fixture();
  // Alice reads this draft through an asset Reader grant; she may not
  // write it.
  f.facts.assetGrants = {
    ...f.facts.assetGrants,
    shared: [
      { id: "g1", role: "reader", principal: f.grant("alice").principal },
    ],
  };
  const facts = withId(f.facts, documentId),
    alice = { ...f.actors.alice, sessionId: randomUUID() };
  const d = facts.documents[documentId];
  assert.equal(
    evaluatePolicy({
      facts,
      actor: alice,
      now: NOW,
      action: "document.write",
      resource: {
        kind: "document",
        id: documentId,
        revisionId: d.headRevisionId,
      },
      operation: {},
    }).allowed,
    false,
  );
  const { services, loads } = lockServices(facts);
  const lock = await services.get({ actor: alice, documentId });
  assert.equal(lock.holder, null);
  assert.deepEqual(lock.viewers, []);
  assert.equal(lock.mine, false);
  assert.deepEqual(loads, ["document.read"]);

  // Bob, the folder's Contributor, edits: still one load, and he sees the
  // lock's state.
  const bob = { ...f.actors.bob, sessionId: randomUUID() },
    writer = lockServices(facts);
  const seen = await writer.services.get({ actor: bob, documentId });
  assert.deepEqual(writer.loads, ["document.read"]);
  assert.ok(
    writer.statements.some((s) => s.includes("FROM public.editing_locks")),
    "an editor reads the lock row",
  );
  assert.equal(seen.holder, null);
});

test("a store with the lock tables is probed for them once, not on every lock read", async () => {
  const documentId = randomUUID(),
    f = fixture();
  const facts = withId(f.facts, documentId),
    bob = { ...f.actors.bob, sessionId: randomUUID() };
  const { services, statements } = lockServices(facts);
  const probes = () => statements.filter((s) => s.includes(PROBE)).length;
  await services.get({ actor: bob, documentId });
  assert.equal(probes(), 1);
  await services.get({ actor: bob, documentId });
  await services.get({ actor: bob, documentId });
  assert.equal(
    probes(),
    1,
    "later lock reads on the same store skip the probe",
  );
  // A second store is probed on its own.
  const other = lockServices(facts);
  await other.services.get({ actor: bob, documentId });
  assert.equal(other.statements.filter((s) => s.includes(PROBE)).length, 1);
});

test("a store without the lock tables is probed again on the next lock read", async () => {
  const documentId = randomUUID(),
    f = fixture();
  const facts = withId(f.facts, documentId),
    bob = { ...f.actors.bob, sessionId: randomUUID() };
  let present = false;
  const { services, statements } = lockServices(facts, {
    locks: () => present,
  });
  await assert.rejects(services.get({ actor: bob, documentId }), {
    name: "StoreError",
    code: "store-unavailable",
  });
  // The migration adds the tables while the process runs.
  present = true;
  const lock = await services.get({ actor: bob, documentId });
  assert.equal(lock.holder, null);
  assert.equal(statements.filter((s) => s.includes(PROBE)).length, 2);
});

// DG-337: what an editor sees of the lock, as the one view statement
// returns it (typed rows tagged by `part`, viewers numbered newest first).
function viewRows(f, documentId) {
  const at = (s) => new Date(NOW - s * 1000);
  const id = (who) => f.actors[who].id;
  const blank = {
    position: null,
    holder_id: null,
    acquired_at: null,
    heartbeat_at: null,
    expires_at: null,
    takeover_requested_by: null,
    takeover_requested_at: null,
    live: null,
    subject_id: null,
    seen_at: null,
    display_name: null,
    marker_color: null,
  };
  return {
    documentId,
    rows: [
      {
        ...blank,
        part: "lock",
        holder_id: id("alice"),
        acquired_at: at(60),
        heartbeat_at: at(5),
        expires_at: new Date(NOW + 60000),
        takeover_requested_by: id("bob"),
        takeover_requested_at: at(2),
        live: true,
      },
      // Out of order: the service orders them by position.
      {
        ...blank,
        part: "seen",
        position: "2",
        subject_id: id("alice"),
        seen_at: at(5),
      },
      {
        ...blank,
        part: "seen",
        position: "1",
        subject_id: id("bob"),
        seen_at: at(0),
      },
      {
        ...blank,
        part: "person",
        // The UNION's first branch names the column: the person's ID
        // arrives as `subject_id`.
        subject_id: id("alice"),
        display_name: "Alice",
        marker_color: 2,
      },
      {
        ...blank,
        part: "person",
        subject_id: id("bob"),
        display_name: "Bob",
        marker_color: null,
      },
    ],
  };
}

test("DG-337: an editor's lock read records presence and reads the lock, viewers and people in one statement", async () => {
  const documentId = randomUUID(),
    f = fixture();
  const facts = withId(f.facts, documentId),
    bob = { ...f.actors.bob, sessionId: randomUUID() };
  const view = viewRows(f, documentId);
  let values = null;
  const { services, statements } = lockServices(facts, {
    answer: (sql, v) => {
      if (!sql.includes("FROM public.editing_locks")) return [];
      values = v;
      return view.rows;
    },
  });
  const lock = await services.get({ actor: bob, documentId });
  const after = statements.filter((s) => !s.includes(PROBE));
  assert.equal(after.length, 1, "one statement after the access check");
  assert.match(after[0], /INSERT INTO public\.asset_presence/);
  assert.deepEqual(values.slice(0, 1), [documentId]);
  assert.equal(values[3], bob.id);
  assert.deepEqual(lock.holder, {
    id: f.actors.alice.id,
    displayName: "Alice",
    markerColor: 2,
  });
  assert.equal(lock.mine, false);
  assert.deepEqual(lock.takeoverRequest, {
    requestedBy: { id: bob.id, displayName: "Bob", markerColor: null },
    requestedAt: new Date(NOW - 2000).toISOString(),
  });
  assert.deepEqual(
    lock.viewers.map((v) => [v.id, v.displayName, v.seenAt]),
    [
      [bob.id, "Bob", new Date(NOW).toISOString()],
      [f.actors.alice.id, "Alice", new Date(NOW - 5000).toISOString()],
    ],
  );
});

test("DG-337: a session that may not write reads the lock without recording presence", async () => {
  const documentId = randomUUID(),
    f = fixture();
  const facts = withId(f.facts, documentId),
    bob = { ...f.actors.bob, sessionId: randomUUID() };
  const view = viewRows(f, documentId);
  const { services, statements } = lockServices(facts, {
    graceOnly: true,
    answer: (sql) =>
      sql.includes("FROM public.editing_locks") ? view.rows : [],
  });
  const lock = await services.get({ actor: bob, documentId });
  const after = statements.filter((s) => !s.includes(PROBE));
  assert.equal(after.length, 1);
  assert.doesNotMatch(after[0], /INSERT/);
  assert.equal(lock.viewers.length, 2);
});
