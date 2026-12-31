/**
 * DG-591 (supervisor decision 2026-12-31): who may not download a table takes its rows out by no
 * other command either. The content services run for real over the policy fixture's facts and a
 * transaction double that records every call: a copy "with" rows and a template with example rows
 * are refused (`rows-copy-not-allowed`) before anything is written, by the switch of the topmost
 * document and never against its owners; the copy is asked again in the transaction that writes
 * it; who may not read the rows gets `not-found`, whatever the switch says; without rows both
 * stay allowed.
 *
 * What is written, over a real database: scripts/integration/managed-table-downloads.test.mjs.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { StoreError, storeError } from "../../server/managed/store-errors.mjs";
import { TableRowsError } from "../../server/managed/table-rows.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const TABLE = `table: 1
title: Jobs
one: job
columns:
  - { key: no, label: Job, type: text }
views:
  - { id: all, name: All, kind: grid }
`;
const PEOPLE = ["alice", "bob", "carol", "dana", "erin", "restricted-owner"];
const NAMES = [
  ...["T", "shared", "home", ...PEOPLE],
  ...["r7", "r8", "draft", "p7", "p8", "q7", "q8"],
];

/** The step after the rule: the copy or the template would be written from here on. */
class Past extends StoreError {
  constructor() {
    super("store-unavailable");
  }
}

/** Passes errors on as the real store does: any but its own becomes `store-unavailable` (503). */
const throughStore = async (fn, tx) => {
  try {
    return await fn(tx);
  } catch (error) {
    throw storeError(error, "callback");
  }
};

/**
 * Bob contributes to the folder of a table (`shared`) in a folder that Dana owns.
 * `allowed` is the switch; `onRoot` runs between the copy's read and its write.
 */
function world({ allowed = true, onRoot, edit = () => {}, rowsFail } = {}) {
  const ids = new Map(NAMES.map((name) => [name, randomUUID()]));
  const named = (value, key) => {
    if (typeof value === "string")
      return key === "visibility" ? value : (ids.get(value) ?? value);
    if (Array.isArray(value)) return value.map((one) => named(one));
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [ids.get(k) ?? k, named(v, k)]),
      );
    return value;
  };
  const base = fixture();
  base.facts.documents.shared.kind = "table";
  for (const id of ["r7", "r8", "draft"])
    Object.assign(base.facts.revisions[id], {
      dependencies: [],
      yaml: TABLE,
      assetIds: [],
    });
  // Bob's Personal area, where a copy goes.
  base.facts.folders.home = {
    ...base.facts.folders["alice-personal"],
    ...{ id: "home", ownerIds: ["bob"], personalOwnerId: "bob" },
  };
  base.facts.grants.home = [
    {
      ...base.facts.grants["alice-personal"][0],
      principal: { tenantId: "T", type: "user", objectId: "entra-bob" },
    },
  ];
  base.facts.personalAreas = { ...base.facts.personalAreas, home: "bob" };
  edit(base.facts);
  const { facts, actors } = named({ facts: base.facts, actors: base.actors });
  const state = { allowed };
  const calls = [];
  let actor;
  const tx = {
    policyEpoch: 9,
    canWrite: () => true,
    write() {},
    async query(text, [id]) {
      assert.match(text, /WITH RECURSIVE up AS/);
      calls.push("switch");
      return {
        rows: [{ id, owned: false, allowed: state.allowed, version: "1" }],
      };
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
            tenantId: ids.get("T"),
            objectId: actor.objectId,
          }),
        },
        folders: { areaSlots: async () => [null] },
      }),
    },
    documents: {
      lockIds: async () => void calls.push("lock"),
      ownedTables: async () => [],
      hasChartTable: async () => false,
    },
    designRecords: {
      revisionTexts: async (all) => new Map(all.map((id) => [id, TABLE])),
    },
    folders: {
      async personalRoot() {
        calls.push("root");
        onRoot?.(state);
        if (!onRoot) throw new Past();
        return {
          id: ids.get("home"),
          parentId: null,
          name: "Personal",
          accessMode: "restricted",
          ownerIds: [actor.id],
          version: "1",
        };
      },
    },
  };
  const read = [];
  const services = createContentServices({
    store: {
      read: (fn) => throughStore(fn, tx),
      transaction: (fn) => throughStore(fn, tx),
    },
    tenantId: ids.get("T"),
    clock: () => NOW,
    factsLoader: {
      load: async () => ({ ...structuredClone(facts), readRemaining: {} }),
    },
    async tableExampleRows(_tx, { documentId, decide }) {
      await decide({ f: facts, publicationId: null });
      read.push(documentId);
      if (rowsFail) throw rowsFail;
      return [{ no: "J-1" }];
    },
  });
  const run = async (who, command) => {
    actor = { ...actors[ids.get(who)], sessionId: randomUUID() };
    try {
      await command({ actor, requestId: randomUUID() });
    } catch (error) {
      return error instanceof Past ? "past" : (error.code ?? error);
    }
    return "done";
  };
  return {
    calls,
    read,
    copy: (who, rows, publication = "p8") =>
      run(who, (by) =>
        services.copy({
          ...by,
          input: { sourcePublicationId: ids.get(publication), rows },
        }),
      ),
    template: (who, rows) =>
      run(who, (by) =>
        services.saveTableTemplate({
          ...by,
          documentId: ids.get("shared"),
          input: { title: "Mine", rows },
        }),
      ),
  };
}

test("a copy with rows is refused to who may not download, before anything is written", async () => {
  const off = world({ allowed: false });
  assert.equal(await off.copy("bob", "with"), "rows-copy-not-allowed");
  assert.deepEqual(off.calls, ["switch"]);
  // An older publication is asked the same.
  assert.equal(await off.copy("bob", "with", "p7"), "rows-copy-not-allowed");
  assert.equal(await off.copy("bob", "empty"), "past");
  assert.equal(await off.copy("dana", "with"), "past");
  assert.equal(await world().copy("bob", "with"), "past");
});

test("the copy is asked again where it is written", async () => {
  const w = world({ onRoot: (state) => (state.allowed = false) });
  assert.equal(await w.copy("bob", "with"), "rows-copy-not-allowed");
  assert.deepEqual(w.calls, ["switch", "root", "lock", "switch"]);
});

test("who may not read the rows learns nothing of the switch", async () => {
  // Public: Alice reads the publication alone.
  const edit = (facts) => {
    facts.documents.shared.folderId = "public-team";
  };
  for (const allowed of [true, false]) {
    const w = world({ allowed, edit });
    assert.equal(await w.copy("alice", "with"), "not-found");
    assert.deepEqual(w.calls, []);
    assert.equal(await w.copy("alice", "empty"), "past");
  }
});

test("a template with example rows follows the same rule, one without rows does not ask", async () => {
  const off = world({ allowed: false });
  assert.equal(await off.template("bob", "examples"), "rows-copy-not-allowed");
  assert.deepEqual([off.read, off.calls], [[], ["switch"]]);
  assert.equal(await off.template("bob", "none"), "past");
  assert.deepEqual(off.calls, ["switch", "root"]);
  assert.equal(await off.template("dana", "examples"), "past");
  assert.equal(off.read.length, 1);
  assert.equal(await world().template("bob", "examples"), "past");
});

test("a refusal of the row store keeps its own code through the store", async () => {
  const rowsFail = new TableRowsError("too-large-to-sort");
  assert.equal(
    await world({ rowsFail }).template("dana", "examples"),
    "too-large-to-sort",
  );
});

test("over HTTP it is 403 with a sentence that names the way on", async () => {
  const answer = publicError(
    writeError(new StoreError("rows-copy-not-allowed")),
  );
  assert.deepEqual(
    [answer.status, answer.code],
    [403, "rows-copy-not-allowed"],
  );
  assert.match(answer.message, /only without its rows/);
});
