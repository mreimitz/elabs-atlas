/**
 * DG-504 milestone 1: the optional Idempotency-Key of the three email writes
 * (server/managed/email-keys.mjs). A fake store keeps the claims in memory
 * with the repository's rules (claim, finish, release); the database
 * behaviour itself (expiry, the advisory lock, grants) is proved by the
 * managed-invitations DB suite.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createEmailKeys, unsent } from "../../server/managed/email-keys.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const TENANT = randomUUID();
const actor = Object.freeze({ id: randomUUID() });

function harness() {
  const rows = new Map();
  const log = [];
  let failFinish = false;
  const id = (k) => JSON.stringify([k.tenantId, k.actorId, k.operation, k.key]);
  const tx = {
    emailRequestKeys: {
      async claim({ fingerprint, ...key }) {
        log.push("claim");
        const row = rows.get(id(key));
        if (row) {
          if (row.fingerprint !== fingerprint)
            throw new StoreError("idempotency-conflict");
          if (row.state !== "done")
            throw new StoreError("idempotency-in-progress");
          return { result: row.result };
        }
        rows.set(id(key), { fingerprint, state: "sending", result: null });
        return { claimed: true };
      },
      async finish({ result, ...key }) {
        log.push("finish");
        if (failFinish) throw new Error("database gone");
        const row = rows.get(id(key));
        if (row?.state === "sending")
          Object.assign(row, { state: "done", result });
      },
      async release(key) {
        log.push("release");
        if (rows.get(id(key))?.state === "sending") rows.delete(id(key));
      },
    },
  };
  const c = {
    settings: { tenantId: TENANT },
    authenticate: async (seen, who) => {
      assert.equal(seen, tx);
      assert.equal(typeof who.id, "string");
      log.push("authenticate");
    },
    store: { transaction: async (work) => work(tx) },
  };
  return {
    keys: createEmailKeys(c),
    rows,
    log,
    failFinish: () => (failFinish = true),
  };
}

/** A send that records each call and answers `outcome`. */
function sender(outcome = (n) => ({ value: { sent: n }, sent: true })) {
  const calls = [];
  const send = async (options) => {
    calls.push(options);
    return outcome(calls.length, options);
  };
  return { send, calls };
}

const request = { folderId: "f", input: { recipients: ["a", "b"] } };

test("without a key the send runs every time and nothing is claimed", async () => {
  const h = harness();
  const s = sender();
  for (let n = 1; n <= 2; n++) {
    const value = await h.keys.keyed({
      actor,
      operation: "sendShareEmail",
      key: undefined,
      request,
      send: s.send,
    });
    assert.deepEqual(value, { sent: n });
  }
  assert.equal(s.calls.length, 2);
  assert.equal(s.calls[0].keep, null);
  assert.deepEqual(h.log, []);
});

test("the same key and request send once; the repeat answers the stored result", async () => {
  const h = harness();
  const s = sender();
  const key = randomUUID();
  const run = () =>
    h.keys.keyed({
      actor,
      operation: "sendShareEmail",
      key,
      request,
      send: s.send,
    });
  assert.deepEqual(await run(), { sent: 1 });
  assert.deepEqual(await run(), { sent: 1 });
  assert.equal(s.calls.length, 1);
  // Each transaction authenticates before it touches the claim.
  assert.deepEqual(h.log, [
    "authenticate",
    "claim",
    "authenticate",
    "finish",
    "authenticate",
    "claim",
  ]);
  // Key order inside the request does not matter (canonical fingerprint).
  assert.deepEqual(
    await h.keys.keyed({
      actor,
      operation: "sendShareEmail",
      key,
      request: { input: { recipients: ["a", "b"] }, folderId: "f" },
      send: s.send,
    }),
    { sent: 1 },
  );
  assert.equal(s.calls.length, 1);
});

test("a keep called by the send stores the answer once, before the send returns", async () => {
  const h = harness();
  const key = randomUUID();
  let storedBeforeReturn;
  const value = await h.keys.keyed({
    actor,
    operation: "sendInvitationEmail",
    key,
    request: { subjectId: "s" },
    send: async ({ keep }) => {
      await keep({ to: "x" });
      storedBeforeReturn = [...h.rows.values()][0].state;
      return { value: { to: "x" }, sent: true };
    },
  });
  assert.deepEqual(value, { to: "x" });
  assert.equal(storedBeforeReturn, "done");
  assert.equal(h.log.filter((e) => e === "finish").length, 1);
});

test("the same key with another request is idempotency-conflict, and nothing is sent", async () => {
  const h = harness();
  const s = sender();
  const key = randomUUID();
  await h.keys.keyed({
    actor,
    operation: "sendShareEmail",
    key,
    request,
    send: s.send,
  });
  await assert.rejects(
    h.keys.keyed({
      actor,
      operation: "sendShareEmail",
      key,
      request: { ...request, folderId: "g" },
      send: s.send,
    }),
    (error) => error.code === "idempotency-conflict",
  );
  assert.equal(s.calls.length, 1);
});

test("a claim still sending answers idempotency-in-progress and never sends twice", async () => {
  const h = harness();
  const key = randomUUID();
  let release;
  const first = h.keys.keyed({
    actor,
    operation: "sendShareEmail",
    key,
    request,
    send: () =>
      new Promise((resolve) => {
        release = () => resolve({ value: { sent: 1 }, sent: true });
      }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  const s = sender();
  await assert.rejects(
    h.keys.keyed({
      actor,
      operation: "sendShareEmail",
      key,
      request,
      send: s.send,
    }),
    (error) => error.code === "idempotency-in-progress",
  );
  assert.equal(s.calls.length, 0);
  release();
  assert.deepEqual(await first, { sent: 1 });
});

test("a send that sent nothing gives the key back, so it can be sent again", async () => {
  const h = harness();
  const key = randomUUID();
  const s = sender((n) => ({ value: { sent: n }, sent: n > 1 }));
  const run = () =>
    h.keys.keyed({
      actor,
      operation: "sendShareEmail",
      key,
      request,
      send: s.send,
    });
  assert.deepEqual(await run(), { sent: 1 });
  assert.equal(h.rows.size, 0);
  assert.deepEqual(await run(), { sent: 2 });
  assert.equal(s.calls.length, 2);
});

test("an error raised before any email gives the key back; any other error keeps it sending", async () => {
  const h = harness();
  const before = randomUUID();
  await assert.rejects(
    h.keys.keyed({
      actor,
      operation: "sendInvitationEmail",
      key: before,
      request: { subjectId: "s" },
      send: async () => {
        throw unsent(new StoreError("consent-required"));
      },
    }),
    (error) => error.code === "consent-required",
  );
  assert.equal(h.rows.size, 0);
  const during = randomUUID();
  await assert.rejects(
    h.keys.keyed({
      actor,
      operation: "sendInvitationEmail",
      key: during,
      request: { subjectId: "s" },
      send: async () => {
        throw new StoreError("mail-uncertain");
      },
    }),
  );
  assert.equal(h.rows.size, 1);
  // The email may have left, so the repeat is refused, not sent again.
  const s = sender();
  await assert.rejects(
    h.keys.keyed({
      actor,
      operation: "sendInvitationEmail",
      key: during,
      request: { subjectId: "s" },
      send: s.send,
    }),
    (error) => error.code === "idempotency-in-progress",
  );
  assert.equal(s.calls.length, 0);
});

test("an answer that cannot be stored still answers, and the key stays sending", async () => {
  const h = harness();
  h.failFinish();
  const key = randomUUID();
  const s = sender();
  const run = () =>
    h.keys.keyed({
      actor,
      operation: "sendShareEmail",
      key,
      request,
      send: s.send,
    });
  assert.deepEqual(await run(), { sent: 1 });
  await assert.rejects(
    run(),
    (error) => error.code === "idempotency-in-progress",
  );
  assert.equal(s.calls.length, 1);
});

test("keys are scoped per operation and per person", async () => {
  const h = harness();
  const s = sender();
  const key = randomUUID();
  await h.keys.keyed({
    actor,
    operation: "sendShareEmail",
    key,
    request,
    send: s.send,
  });
  await h.keys.keyed({
    actor,
    operation: "sendDocumentShareEmail",
    key,
    request,
    send: s.send,
  });
  await h.keys.keyed({
    actor: { id: randomUUID() },
    operation: "sendShareEmail",
    key,
    request,
    send: s.send,
  });
  assert.equal(s.calls.length, 3);
});

test("unsent marks an error without changing what it says", () => {
  const error = new StoreError("capacity-exceeded");
  assert.equal(unsent(error), error);
  assert.equal(error.unsent, true);
  assert.equal(Object.keys(error).includes("unsent"), false);
  assert.equal(unsent(null), null);
});
