import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createEventServices } from "../../server/managed/event-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

// listVisible against a fake read transaction and an injected facts loader;
// decisions come from the real policy evaluator over the shared fixture.
// The PostgreSQL path is covered in
// scripts/integration/managed-document-owner.test.mjs.

const TENANT = randomUUID();

// The fixture's tenant is "T"; the service requires a UUID tenant.
function retenant(value) {
  if (value === "T") return TENANT;
  if (Array.isArray(value)) return value.map(retenant);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, retenant(v)]),
    );
  return value;
}

/**
 * `outcomes[i]` drives the facts load of the i-th outbox event:
 * "visible" (bob reads the head), "hidden" (bob may not), or a StoreError
 * code the load throws. `remaining(i)` is the readRemaining it reports.
 */
function world(
  outcomes,
  {
    remaining = () => ({}),
    epoch = 41,
    fence = () => null,
    // DG-339: each event's type (default `document.changed`), its reader
    // (a fixture actor) and, for a type naming no resource, a null id.
    types = [],
    reader = "bob",
    nullResource = () => false,
    // DG-339: a resource ID in place of the event's own document ID (for
    // `inbox.changed`, the person it names), and a subject ID (a UUID, as
    // every stored one) in place of the reader's fixture ID.
    resourceOf = () => undefined,
    actorId = null,
    // A head revision for every loaded document in place of the source's
    // ("r8" makes "shared"'s head its published revision, p8's).
    headRevision = null,
    // DG-339: a change to each loaded document's facts (`facts`, its `id`).
    adjust = null,
  } = {},
) {
  const base = retenant(fixture());
  const ids = outcomes.map(() => randomUUID());
  const loads = [];
  const fences = [];
  const factsFor = (id, source) => {
    const facts = structuredClone(base.facts);
    facts.documents[id] = {
      ...facts.documents[source],
      id,
      ...(headRevision ? { headRevisionId: headRevision } : {}),
    };
    for (const r of Object.values(facts.revisions))
      if (r.documentId === source) r.documentId = id;
    if (facts.history?.[source]) facts.history[id] = facts.history[source];
    // With a head override, the source's publications and their proposals
    // follow the copy, so the policy can match a published head to its
    // publication.
    if (headRevision) {
      for (const p of Object.values(facts.publications ?? {}))
        for (const key of ["documentId", "revisionDocumentId"])
          if (p[key] === source) p[key] = id;
      for (const q of Object.values(facts.proposals ?? {}))
        for (const key of ["targetDocumentId", "submittedDocumentId"])
          if (q[key] === source) q[key] = id;
      if (facts.publicationHistory?.[source])
        facts.publicationHistory[id] = facts.publicationHistory[source];
    }
    adjust?.(facts, id);
    return facts;
  };
  const factsLoader = {
    async load(_tx, { action, resource }) {
      // DG-339: a current publication's facts ("shared" is published as p8).
      if (resource.kind === "publication") {
        loads.push({ action, publicationId: resource.id });
        return { ...structuredClone(base.facts), readRemaining: {} };
      }
      const i = ids.indexOf(resource.id);
      loads.push({ action, index: i });
      const outcome = outcomes[i];
      if (outcome === "undecidable") {
        // The document's grants are incomplete: the evaluator itself
        // answers policy-unavailable for this document alone.
        const facts = factsFor(resource.id, "shared");
        facts.complete.grants = false;
        return { ...facts, readRemaining: remaining(i) };
      }
      if (outcome !== "visible" && outcome !== "hidden")
        throw new StoreError(outcome);
      // bob reads "shared" at its head and not the private "copy".
      return {
        ...factsFor(resource.id, outcome === "visible" ? "shared" : "copy"),
        readRemaining: remaining(i),
      };
    },
  };
  const events = ids.map((resourceId, i) => ({
    sequence: String(i + 1),
    id: randomUUID(),
    type: types[i] ?? "document.changed",
    resourceId: nullResource(i) ? null : (resourceOf(i) ?? resourceId),
    occurredAt: new Date(NOW).toISOString(),
    requestId: `req-${i + 1}`,
  }));
  const actor = {
    ...base.actors[reader],
    ...(actorId ? { id: actorId } : {}),
    sessionId: randomUUID(),
  };
  const tx = {
    policyEpoch: epoch,
    canWrite() {
      return false;
    },
    write() {
      throw new StoreError("read-only-transaction");
    },
    sessions: {
      getValid: async ({ id }) => ({ id, subjectId: actor.id }),
    },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: {
          get: async ({ id }) => ({
            id,
            tenantId: TENANT,
            objectId: actor.objectId,
          }),
        },
      }),
    },
    outbox: {
      async list({ after, limit }) {
        return events
          .filter((e) => BigInt(e.sequence) > BigInt(after))
          .slice(0, limit);
      },
      // DG-339: the newest access mark concerning the reader (migration 087).
      async accessFence(input) {
        fences.push({ ...input, afterLoads: loads.length });
        return fence(input);
      },
    },
  };
  const services = createEventServices({
    store: { read: (fn) => fn(tx) },
    tenantId: TENANT,
    clock: () => NOW,
    factsLoader,
  });
  return {
    ids,
    loads,
    fences,
    actor,
    factsLoader,
    services,
    tx,
    list: (input = {}) =>
      services.listVisible({ actor, after: "0", limit: 100, ...input }),
  };
}

test("the after cursor is bounded by the PostgreSQL bigint range", async () => {
  const w = world(["visible"]);
  await assert.rejects(w.list({ after: "9223372036854775808" }), {
    name: "StoreError",
    code: "invalid-input",
  });
  await assert.rejects(w.list({ after: "9999999999999999999" }), {
    name: "StoreError",
    code: "invalid-input",
  });
  const last = await w.list({ after: "9223372036854775807" });
  assert.deepEqual(last, { items: [], nextAfter: "9223372036854775807" });
});

test("visible events pass; hidden ones are skipped with the cursor past them", async () => {
  const w = world(["visible", "hidden", "visible"]);
  const page = await w.list();
  assert.deepEqual(
    page.items.map((e) => e.resourceId),
    [w.ids[0], w.ids[2]],
  );
  assert.equal(page.nextAfter, "3");
});

test("a document whose facts load fails with policy-unavailable is withheld, not the page", async () => {
  const w = world([
    "visible",
    "hidden",
    "visible",
    "policy-unavailable",
    "visible",
  ]);
  const page = await w.list();
  assert.deepEqual(
    page.items.map((e) => e.resourceId),
    [w.ids[0], w.ids[2], w.ids[4]],
  );
  assert.equal(page.nextAfter, "5");
  // Resuming moves on: the failed document never stalls the cursor.
  assert.deepEqual(await w.list({ after: page.nextAfter }), {
    items: [],
    nextAfter: "5",
  });
});

test("a document that exceeds a full read budget is withheld, not the page", async () => {
  // First load of the page: the whole budget was available, so the
  // document can never fit. It is withheld and the page goes on.
  const w = world(["read-budget-exceeded", "hidden", "visible", "visible"]);
  const page = await w.list();
  assert.deepEqual(
    page.items.map((e) => e.resourceId),
    [w.ids[2], w.ids[3]],
  );
  assert.equal(page.nextAfter, "4");
});

test("a page whose shared budget runs out stops before the event and resumes", async () => {
  const w = world(["visible", "hidden", "read-budget-exceeded", "visible"]);
  const first = await w.list();
  assert.deepEqual(
    first.items.map((e) => e.resourceId),
    [w.ids[0]],
  );
  // Not past the event that could not be evaluated.
  assert.equal(first.nextAfter, "2");
  // The next page evaluates it first, with a fresh budget; still too big,
  // it is withheld and the later visible event is delivered.
  const second = await w.list({ after: first.nextAfter });
  assert.deepEqual(
    second.items.map((e) => e.resourceId),
    [w.ids[3]],
  );
  assert.equal(second.nextAfter, "4");
});

test("one read budget is shared by every event of a page", async () => {
  // The first event's load leaves no folder-member budget; with a fresh
  // budget per event the second would still load.
  const w = world(["visible", "visible", "visible"], {
    remaining: (i) => (i === 0 ? { folderMembers: 0 } : {}),
  });
  const first = await w.list();
  assert.deepEqual(
    first.items.map((e) => e.resourceId),
    [w.ids[0]],
  );
  assert.equal(first.nextAfter, "1");
  assert.deepEqual(
    w.loads.map((l) => l.index),
    [0],
  );
  // A new page starts with a new budget.
  const second = await w.list({ after: first.nextAfter });
  assert.deepEqual(
    second.items.map((e) => e.resourceId),
    [w.ids[1], w.ids[2]],
  );
  assert.equal(second.nextAfter, "3");
});

test("a policy-unavailable decision for one document withholds only it", async () => {
  const w = world(["visible", "undecidable", "visible"]);
  const facts = await w.factsLoader.load(null, {
    action: "event.subscribe",
    resource: { kind: "document", id: w.ids[1] },
  });
  assert.equal(
    evaluatePolicy({
      facts,
      actor: w.actor,
      now: NOW,
      action: "event.subscribe",
      resource: {
        kind: "document",
        id: w.ids[1],
        revisionId: facts.documents[w.ids[1]].headRevisionId,
      },
      operation: {},
    }).code,
    "policy-unavailable",
  );
  const page = await w.list();
  assert.deepEqual(
    page.items.map((e) => e.resourceId),
    [w.ids[0], w.ids[2]],
  );
  assert.equal(page.nextAfter, "3");
});

test("actor-level failures fail the whole page closed", async () => {
  await assert.rejects(world(["visible"], { epoch: "x" }).list(), {
    name: "StoreError",
    code: "policy-unavailable",
  });
  await assert.rejects(world(["visible", "authentication-required"]).list(), {
    name: "StoreError",
    code: "authentication-required",
  });
});

test("DG-338: positions name the outbox sequence of each delivered event, hidden ones skipped", async () => {
  const w = world(["visible", "hidden", "visible"]);
  const page = await w.list({ positions: true });
  assert.deepEqual(
    page.items.map((item) => item.resourceId),
    [w.ids[0], w.ids[2]],
  );
  assert.deepEqual(page.positions, ["1", "3"]);
  assert.equal(page.nextAfter, "3");
  await assert.rejects(w.list({ positions: "yes" }), {
    name: "StoreError",
    code: "invalid-input",
  });
});

test("DG-338: head rechecks the session before naming the outbox head; tail names it alone", async () => {
  const w = world(["visible"]);
  w.tx.outbox.head = async () => "7";
  assert.equal(await w.services.head({ actor: w.actor }), "7");
  assert.equal(await w.services.tail(), "7");
  w.tx.sessions.getValid = async () => null;
  await assert.rejects(w.services.head({ actor: w.actor }));
  w.tx.policyEpoch = "unreadable";
  w.tx.sessions.getValid = async ({ id }) => ({ id, subjectId: w.actor.id });
  await assert.rejects(w.services.head({ actor: w.actor }), {
    code: "policy-unavailable",
  });
});

test("event time: an event at or below the reader's newest access mark is withheld, the cursor still passes it", async () => {
  // DG-339: events 1 and 2 predate a change that may have let bob in
  // (a mark at clock 2); bob may read all three documents now.
  const w = world(["visible", "visible", "visible"], { fence: () => "2" });
  const page = await w.list({ positions: true });
  assert.deepEqual(
    page.items.map((e) => e.resourceId),
    [w.ids[2]],
  );
  assert.deepEqual(page.positions, ["3"]);
  assert.equal(page.nextAfter, "3");
  // One marks read per page, after every facts load, for bob, from the
  // page's first visible event.
  assert.deepEqual(w.fences, [
    { from: "1", subjectId: w.actor.id, afterLoads: 3 },
  ]);
});

test("event time: a mark above every event of the page withholds the whole page", async () => {
  const w = world(["visible", "visible"], { fence: () => "9" });
  const page = await w.list({ positions: true });
  assert.deepEqual(page.items, []);
  assert.deepEqual(page.positions, []);
  assert.equal(page.nextAfter, "2");
});

test("event time: no mark at or above the page keeps every visible event, and a page with nothing visible reads no marks", async () => {
  const open = world(["visible", "hidden", "visible"]);
  const page = await open.list();
  assert.deepEqual(
    page.items.map((e) => e.resourceId),
    [open.ids[0], open.ids[2]],
  );
  // The marks are still read once, after every facts load of the page.
  assert.deepEqual(open.fences, [
    { from: "1", subjectId: open.actor.id, afterLoads: 3 },
  ]);
  const hidden = world(["hidden", "hidden"], { fence: () => "9" });
  assert.deepEqual((await hidden.list()).items, []);
  assert.deepEqual(hidden.fences, []);
});

// DG-339 "Event types": each type's reader rule, through the same filter.

test("event types: comment.changed reaches only a reader of the document's head", async () => {
  // bob reads the head of the first document and not the second.
  const head = world(["visible", "hidden"], {
    types: ["comment.changed", "comment.changed"],
  });
  const page = await head.list({ positions: true });
  assert.deepEqual(
    page.items.map((e) => [e.type, e.resourceId]),
    [["comment.changed", head.ids[0]]],
  );
  assert.equal(page.nextAfter, "2");
  // carol reads the publication of "shared" but not its head: no notice,
  // and the publication is never consulted for this type.
  const reader = world(["visible"], {
    types: ["comment.changed"],
    reader: "carol",
  });
  assert.deepEqual((await reader.list()).items, []);
  assert.deepEqual(
    reader.loads.map((l) => l.action),
    ["event.subscribe"],
  );
});

test("event types: lock.changed reaches only the document's editors, on the facts already loaded", async () => {
  // Owner decisions 2026-11-13 ("Live lock notice", "Only editors"): the
  // people who see the holder in GET .../lock, those who pass
  // document.write. bob, a contributor, edits the first document only.
  const editor = world(["visible", "hidden"], {
    types: ["lock.changed", "lock.changed"],
  });
  const page = await editor.list({ positions: true });
  assert.deepEqual(
    page.items.map((e) => [e.type, e.resourceId]),
    [["lock.changed", editor.ids[0]]],
  );
  assert.equal(page.nextAfter, "2");
  // One load per event: the write is decided on the facts already loaded.
  assert.deepEqual(
    editor.loads.map((l) => l.action),
    ["event.subscribe", "event.subscribe"],
  );
  // carol, a plain reader of the head (the published revision r8), gets
  // document.changed but no lock.changed.
  const published = world(["visible", "visible"], {
    types: ["document.changed", "lock.changed"],
    reader: "carol",
    headRevision: "r8",
  });
  assert.deepEqual(
    (await published.list()).items.map((e) => e.type),
    ["document.changed"],
  );
  // carol reads only the publication, not the head: nothing.
  const publication = world(["visible"], {
    types: ["lock.changed"],
    reader: "carol",
  });
  assert.deepEqual((await publication.list()).items, []);
  // bob demoted to reader: nothing, on the facts of the moment.
  const demoted = world(["visible"], {
    types: ["lock.changed"],
    headRevision: "r8",
    adjust: (facts) => {
      for (const g of facts.grants.team)
        if (g.principal.objectId === facts.subjects.bob.objectId)
          g.role = "reader";
    },
  });
  assert.deepEqual((await demoted.list()).items, []);
});

test("event types: lock.changed skips readers of drafts who may not edit", async () => {
  // carol reads a folder inside alice's Personal area: she reads its
  // shared drafts (owner decision 2026-10-24), so she gets comment.changed,
  // but she may not edit, so she sees no lock holder and no lock.changed.
  const personal = world(["visible", "visible", "visible"], {
    types: ["document.changed", "comment.changed", "lock.changed"],
    reader: "carol",
    adjust: (facts, id) => {
      Object.assign(facts.documents[id], {
        folderId: "alice-projects",
        ownerId: "alice",
        authorId: "alice",
        publicationId: null,
      });
      facts.grants["alice-projects"].push({
        principal: {
          tenantId: TENANT,
          type: "user",
          objectId: facts.subjects.carol.objectId,
        },
        role: "reader",
      });
    },
  });
  assert.deepEqual(
    (await personal.list()).items.map((e) => e.type),
    ["document.changed", "comment.changed"],
  );
  // erin reads the document through its own reader grant (DG-301), which
  // shares its drafts too: the same.
  const asset = world(["visible", "visible", "visible"], {
    types: ["document.changed", "comment.changed", "lock.changed"],
    reader: "erin",
    adjust: (facts, id) => {
      facts.assetGrants = {
        [id]: [
          {
            principal: {
              tenantId: TENANT,
              type: "user",
              objectId: facts.subjects.erin.objectId,
            },
            role: "reader",
          },
        ],
      };
    },
  });
  assert.deepEqual(
    (await asset.list()).items.map((e) => e.type),
    ["document.changed", "comment.changed"],
  );
  // The same grant as contributor makes erin an editor: lock.changed too.
  const assetEditor = world(["visible"], {
    types: ["lock.changed"],
    reader: "erin",
    adjust: (facts, id) => {
      facts.assetGrants = {
        [id]: [
          {
            principal: {
              tenantId: TENANT,
              type: "user",
              objectId: facts.subjects.erin.objectId,
            },
            role: "contributor",
          },
        ],
      };
    },
  });
  assert.deepEqual(
    (await assetEditor.list()).items.map((e) => e.type),
    ["lock.changed"],
  );
});

test("event types: comment.changed skips a reader whose head read is the publication, since they see only its threads", async () => {
  // The head of "shared" is its published revision r8: carol, a plain
  // reader, passes event.subscribe on it, but has no draft access, so
  // draft-thread activity must not reach her.
  const reader = world(["visible", "visible"], {
    types: ["document.changed", "comment.changed"],
    reader: "carol",
    headRevision: "r8",
  });
  const page = await reader.list();
  assert.deepEqual(
    page.items.map((e) => [e.type, e.resourceId]),
    [["document.changed", reader.ids[0]]],
    "the head is readable, yet comment.changed is withheld",
  );
  assert.equal(page.nextAfter, "2");
  // No extra load: the draft check reads the facts already loaded.
  assert.deepEqual(
    reader.loads.map((l) => l.action),
    ["event.subscribe", "event.subscribe"],
  );
  // bob, a contributor, still gets it on the same head.
  const author = world(["visible"], {
    types: ["comment.changed"],
    headRevision: "r8",
  });
  assert.deepEqual(
    (await author.list()).items.map((e) => e.type),
    ["comment.changed"],
  );
});

test("event types: design.changed reaches a reader of the head or of the current publication, nobody else", async () => {
  // carol may read the publication p8 of "shared" but not its head.
  const reader = world(["visible", "hidden"], {
    types: ["design.changed", "design.changed"],
    reader: "carol",
  });
  const page = await reader.list();
  assert.deepEqual(
    page.items.map((e) => [e.type, e.resourceId]),
    [["design.changed", reader.ids[0]]],
  );
  assert.deepEqual(reader.loads, [
    { action: "event.subscribe", index: 0 },
    { action: "publication.read", publicationId: "p8" },
    // The second document has no publication: nothing more to consult.
    { action: "event.subscribe", index: 1 },
  ]);
  // The same reader gets no document.changed for the same document.
  const draft = world(["visible"], { reader: "carol" });
  assert.deepEqual((await draft.list()).items, []);
  // erin reads neither.
  const outsider = world(["visible"], {
    types: ["design.changed"],
    reader: "erin",
  });
  assert.deepEqual((await outsider.list()).items, []);
  // bob reads the head: no publication load.
  const author = world(["visible"], { types: ["design.changed"] });
  assert.equal((await author.list()).items.length, 1);
  assert.deepEqual(
    author.loads.map((l) => l.action),
    ["event.subscribe"],
  );
});

test("event types: catalog.changed names no resource and reaches any signed-in reader without a facts load", async () => {
  const w = world(["hidden", "hidden"], {
    types: ["catalog.changed", "catalog.changed"],
    reader: "erin",
    // The second one wrongly names a resource: withheld, fail closed.
    nullResource: (i) => i === 0,
  });
  const page = await w.list({ positions: true });
  assert.deepEqual(
    page.items.map((e) => [e.type, e.resourceId]),
    [["catalog.changed", null]],
  );
  assert.deepEqual(page.positions, ["1"]);
  assert.equal(page.nextAfter, "2");
  assert.deepEqual(w.loads, []);
  // Still behind the page's session check.
  w.tx.sessions.getValid = async () => null;
  await assert.rejects(w.list(), { name: "IdentityError" });
});

test("event types: a type without a reader rule reaches no one, however readable its resource", async () => {
  // publication.created and release.available have their own rules since
  // the owner's decision of 2026-11-12 (tests below).
  const withheld = [
    "folder.policy.changed",
    "access.revoked",
    // An unknown type (inbox.changed has its own rule since DG-339).
    "unknown.changed",
  ];
  // A ruled control at the end, which bob may read: it alone arrives, so
  // the page is not simply empty.
  const w = world([...withheld.map(() => "visible"), "visible"], {
    types: [...withheld, "comment.changed"],
  });
  const page = await w.list();
  assert.deepEqual(
    page.items.map((e) => [e.type, e.resourceId]),
    [["comment.changed", w.ids[withheld.length]]],
  );
  assert.equal(page.nextAfter, String(withheld.length + 1));
  // Only the control's facts were loaded.
  assert.deepEqual(w.loads, [
    { action: "event.subscribe", index: withheld.length },
  ]);
  const blank = world(
    withheld.map(() => "visible"),
    { types: withheld, nullResource: () => true },
  );
  assert.deepEqual((await blank.list()).items, []);
});

test("event types: the event time fence applies to every new type", async () => {
  const w = world(["visible", "visible", "visible", "visible"], {
    types: [
      "catalog.changed",
      "comment.changed",
      "design.changed",
      "catalog.changed",
    ],
    nullResource: (i) => i === 0 || i === 3,
    fence: () => "3",
  });
  const page = await w.list({ positions: true });
  assert.deepEqual(
    page.items.map((e) => e.type),
    ["catalog.changed"],
  );
  assert.deepEqual(page.positions, ["4"]);
  assert.deepEqual(w.fences, [
    { from: "1", subjectId: w.actor.id, afterLoads: 2 },
  ]);
});

test("event types: inbox.changed reaches only the person it names, without a facts load", async () => {
  const types = ["inbox.changed", "inbox.changed", "inbox.changed"];
  const bob = randomUUID(),
    alice = randomUUID();
  // bob's own inbox, alice's, and bob's again.
  const named = (i) => (i === 1 ? alice : bob);
  const w = world(["hidden", "hidden", "hidden"], {
    types,
    actorId: bob,
    resourceOf: named,
  });
  const page = await w.list({ positions: true });
  assert.deepEqual(
    page.items.map((e) => [e.type, e.resourceId]),
    [
      ["inbox.changed", w.actor.id],
      ["inbox.changed", w.actor.id],
    ],
  );
  assert.deepEqual(page.positions, ["1", "3"]);
  assert.equal(page.nextAfter, "3");
  assert.deepEqual(w.loads, []);
  // alice, reading the same outbox, gets only her own.
  const other = world(["hidden", "hidden", "hidden"], {
    types,
    reader: "alice",
    actorId: alice,
    resourceOf: named,
  });
  assert.deepEqual(
    (await other.list()).items.map((e) => e.resourceId),
    [alice],
  );
  // A third person gets neither.
  const third = world(["visible", "visible", "visible"], {
    types,
    reader: "carol",
    actorId: randomUUID(),
    resourceOf: named,
  });
  assert.deepEqual((await third.list()).items, []);
  // Still behind the page's session check.
  w.tx.sessions.getValid = async () => null;
  await assert.rejects(w.list(), { name: "IdentityError" });
});

test("event types: inbox.changed naming no one, or a document, reaches no one", async () => {
  let reader;
  const w = world(["visible", "visible", "visible"], {
    types: ["inbox.changed", "inbox.changed", "inbox.changed"],
    actorId: (reader = randomUUID()),
    // The first names no one; the second a document the reader may read;
    // the third names the reader, the only one delivered.
    nullResource: (i) => i === 0,
    resourceOf: (i) => (i === 2 ? reader : undefined),
  });
  const page = await w.list();
  assert.deepEqual(
    page.items.map((e) => [e.type, e.resourceId]),
    [["inbox.changed", w.actor.id]],
  );
  assert.equal(page.nextAfter, "3");
  assert.deepEqual(w.loads, []);
  // Only the delivered event is fenced; the withheld two never are.
  assert.deepEqual(w.fences, [
    { from: "3", subjectId: w.actor.id, afterLoads: 0 },
  ]);
});

test("event types: the event time fence applies to inbox.changed", async () => {
  let bob;
  const w = world(["hidden", "hidden", "hidden"], {
    types: ["inbox.changed", "inbox.changed", "inbox.changed"],
    actorId: (bob = randomUUID()),
    resourceOf: () => bob,
    fence: () => "2",
  });
  const page = await w.list({ positions: true });
  assert.deepEqual(page.positions, ["3"]);
  assert.deepEqual(
    page.items.map((e) => [e.type, e.resourceId]),
    [["inbox.changed", w.actor.id]],
  );
  assert.equal(page.nextAfter, "3");
  assert.deepEqual(w.fences, [
    { from: "1", subjectId: w.actor.id, afterLoads: 0 },
  ]);
});

test("withheld types: folder.policy.changed and access.revoked reach no actor, whoever reads or is named", async () => {
  // Owner decision 2026-11-12: neither type is ever delivered. Every
  // fixture actor (bob a contributor, carol a publication reader, dana the
  // folder owner, erin an administrator, alice, the restricted folder's
  // owner) reads the same outbox: one of each withheld type naming a
  // readable document, one naming no resource, one naming the reader
  // (the affected person), an unknown type, and a ruled control naming the
  // reader, so a page that is simply empty proves nothing.
  const withheld = ["folder.policy.changed", "access.revoked"];
  for (const reader of [
    "alice",
    "bob",
    "carol",
    "dana",
    "erin",
    "restricted-owner",
  ]) {
    const self = randomUUID();
    const types = [
      ...withheld,
      ...withheld,
      ...withheld,
      "unknown.changed",
      "inbox.changed",
    ];
    const w = world(
      types.map(() => "visible"),
      {
        types,
        reader,
        actorId: self,
        // 0-1 a readable document, 2-3 no resource, 4-5 the reader, 6 an
        // unknown type naming the reader, 7 the control.
        nullResource: (i) => i === 2 || i === 3,
        resourceOf: (i) => (i >= 4 ? self : undefined),
      },
    );
    const page = await w.list({ positions: true });
    assert.deepEqual(
      page.items.map((e) => [e.type, e.resourceId]),
      [["inbox.changed", self]],
      reader,
    );
    assert.deepEqual(page.positions, [String(types.length)], reader);
    assert.equal(page.nextAfter, String(types.length), reader);
    // No facts were loaded for a withheld type.
    assert.deepEqual(w.loads, [], reader);
  }
});

test("event types: publication.created reaches exactly the readers of the document's current publication", async () => {
  // carol may read the publication p8 of "shared" but not its head; the
  // second document (the private "copy") has no publication.
  const reader = world(["visible", "hidden"], {
    types: ["publication.created", "publication.created"],
    reader: "carol",
  });
  const page = await reader.list({ positions: true });
  assert.deepEqual(
    page.items.map((e) => [e.type, e.resourceId]),
    [["publication.created", reader.ids[0]]],
  );
  assert.deepEqual(page.positions, ["1"]);
  assert.equal(page.nextAfter, "2");
  // The head is never decided: the publication alone is.
  assert.deepEqual(reader.loads, [
    { action: "event.subscribe", index: 0 },
    { action: "publication.read", publicationId: "p8" },
    { action: "event.subscribe", index: 1 },
  ]);
  // bob, a contributor, reads the publication too.
  const author = world(["visible"], { types: ["publication.created"] });
  assert.deepEqual(
    (await author.list()).items.map((e) => e.type),
    ["publication.created"],
  );
  // erin, an administrator without a grant on the folder, reads neither
  // the head nor the publication: nothing, as for a stranger.
  const outsider = world(["visible"], {
    types: ["publication.created"],
    reader: "erin",
  });
  assert.deepEqual((await outsider.list()).items, []);
  // A document that is gone (deleted, or hidden from the reader as not
  // found) reaches no one, and the page goes on to a ruled control.
  const gone = world(["not-found", "visible"], {
    types: ["publication.created", "document.changed"],
  });
  const after = await gone.list();
  assert.deepEqual(
    after.items.map((e) => [e.type, e.resourceId]),
    [["document.changed", gone.ids[1]]],
  );
  assert.equal(after.nextAfter, "2");
  // An event naming no document reaches no one and loads nothing.
  const blank = world(["visible"], {
    types: ["publication.created"],
    nullResource: () => true,
  });
  assert.deepEqual((await blank.list()).items, []);
  assert.deepEqual(blank.loads, []);
});

test("event types: publication.created is withheld once the document has no current publication", async () => {
  // Control: with its publication, carol (a reader of the publication
  // only) gets the notice.
  const published = world(["visible"], {
    types: ["publication.created"],
    reader: "carol",
  });
  assert.equal((await published.list()).items.length, 1);
  // The same readable document, its publication withdrawn (no current
  // publication): carol, who read only the publication, and bob, who
  // reads the head, both get nothing, while bob still gets the control.
  for (const reader of ["carol", "bob"]) {
    const w = world(["visible", "visible"], {
      types: ["publication.created", "document.changed"],
      reader,
    });
    const load = w.factsLoader.load;
    w.factsLoader.load = async (tx, input) => {
      const facts = await load(tx, input);
      if (input.resource.kind === "document")
        for (const d of Object.values(facts.documents))
          if (d.id === input.resource.id) d.publicationId = null;
      return facts;
    };
    const page = await w.list();
    assert.deepEqual(
      page.items.map((e) => [e.type, e.resourceId]),
      reader === "bob" ? [["document.changed", w.ids[1]]] : [],
      reader,
    );
    assert.equal(page.nextAfter, "2", reader);
    // The publication is never loaded: there is none to read.
    assert.ok(
      w.loads.every((l) => l.action === "event.subscribe"),
      reader,
    );
  }
});

test("event types: release.available names no resource and reaches any signed-in reader without a facts load", async () => {
  const w = world(["hidden", "hidden"], {
    types: ["release.available", "release.available"],
    reader: "erin",
    // The second one wrongly names a resource: withheld, fail closed.
    nullResource: (i) => i === 0,
  });
  const page = await w.list({ positions: true });
  assert.deepEqual(
    page.items.map((e) => Object.keys(e).sort()),
    [["id", "occurredAt", "requestId", "resourceId", "type"]],
  );
  assert.deepEqual(
    page.items.map((e) => [e.type, e.resourceId]),
    [["release.available", null]],
  );
  assert.deepEqual(page.positions, ["1"]);
  assert.equal(page.nextAfter, "2");
  assert.deepEqual(w.loads, []);
  // Every other signed-in reader gets it too.
  for (const reader of ["alice", "bob", "carol", "dana"]) {
    const other = world(["hidden"], {
      types: ["release.available"],
      reader,
      nullResource: () => true,
    });
    assert.equal((await other.list()).items.length, 1, reader);
  }
  // Still behind the page's session check, and the event time fence.
  const fenced = world(["hidden"], {
    types: ["release.available"],
    nullResource: () => true,
    fence: () => "1",
  });
  assert.deepEqual((await fenced.list()).items, []);
  w.tx.sessions.getValid = async () => null;
  await assert.rejects(w.list(), { name: "IdentityError" });
});
