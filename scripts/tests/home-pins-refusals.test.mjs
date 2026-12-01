/**
 * DG-493: the pins list check and its named refusals (home-pins-services.mjs
 * `requirePinList`, `pinRefusal`; routes/home-pins.mjs `pinsError`), and the
 * hosted MCP path to the same service (routes/inbox.mjs `mcpInboxAdapter`,
 * the `inbox` verbs `pins` and `set-pins`). No database: the service's reads
 * and writes are the DB suite managed-home-pins.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PIN_AREA_MESSAGE,
  PIN_LIMIT,
  PIN_LIMIT_MESSAGE,
  pinRefusal,
  requirePinList,
} from "../../server/managed/home-pins-services.mjs";
import { pinsError } from "../../server/managed/routes/home-pins.mjs";
import { mcpInboxAdapter } from "../../server/managed/routes/inbox.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { inboxFacade } from "../../server/managed/mcp/collaboration-tools.mjs";

const id = (n) => `0000abcd-0000-4000-8000-${String(n).padStart(12, "0")}`;
const doc = (n) => ({ type: "document", id: id(n) });
const folder = (n) => ({ type: "folder", id: id(n) });

/** The StoreError `fn` throws, checked to be `invalid-input`. */
function refusal(fn) {
  try {
    fn();
  } catch (error) {
    assert.equal(error?.name, "StoreError");
    assert.equal(error.code, "invalid-input");
    return error;
  }
  assert.fail("expected a refusal");
}

test("requirePinList keeps a well-formed list in order, as plain copies", () => {
  const items = [folder(1), doc(2), doc(3)];
  const list = requirePinList(items);
  assert.deepEqual(list, items);
  assert.notEqual(list[0], items[0]);
  assert.deepEqual(requirePinList([]), []);
  // Eight is allowed; the same id as a folder and as a document is two targets.
  const eight = Array.from({ length: PIN_LIMIT }, (_, i) => doc(i + 1));
  assert.equal(requirePinList(eight).length, 8);
  assert.equal(requirePinList([folder(1), doc(1)]).length, 2);
});

test("a ninth pin is the named limit refusal", () => {
  assert.equal(PIN_LIMIT, 8);
  const nine = Array.from({ length: PIN_LIMIT + 1 }, (_, i) => doc(i + 1));
  const error = refusal(() => requirePinList(nine));
  assert.equal(pinRefusal(error), "limit");
});

test("a malformed list or entry, or a duplicate, is a plain invalid-input", () => {
  for (const items of [
    undefined,
    null,
    "[]",
    { 0: doc(1) },
    [null],
    [[doc(1)]],
    [{ type: "area", id: id(1) }],
    [{ type: "document" }],
    [{ type: "document", id: id(1).toUpperCase() }],
    [{ type: "document", id: "not-a-uuid" }],
    [{ type: "document", id: 7 }],
    [{ ...doc(1), title: "Plan" }],
    [{ id: id(1) }],
    [doc(1), doc(1)],
  ]) {
    const error = refusal(() => requirePinList(items));
    assert.equal(pinRefusal(error), null, JSON.stringify(items));
  }
});

test("pinRefusal names only the pins refusals", () => {
  assert.equal(pinRefusal(new StoreError("invalid-input")), null);
  assert.equal(pinRefusal(new StoreError("not-found")), null);
  assert.equal(pinRefusal(new Error("invalid-input")), null);
  assert.equal(pinRefusal(undefined), null);
});

test("pinsError words the limit and the area with the route's sentences, anything else as every write", () => {
  const nine = Array.from({ length: PIN_LIMIT + 1 }, (_, i) => doc(i + 1));
  assert.deepEqual(
    publicError(pinsError(refusal(() => requirePinList(nine)))),
    { status: 400, code: "invalid-request", message: PIN_LIMIT_MESSAGE },
  );
  // The area refusal comes from setPins, after the targets are read; the
  // route recognises it by its rule alone.
  const area = new StoreError("invalid-input");
  Object.defineProperty(area, "pinRule", { value: "area" });
  assert.deepEqual(publicError(pinsError(area)), {
    status: 400,
    code: "invalid-request",
    message: PIN_AREA_MESSAGE,
  });
  for (const error of [
    refusal(() => requirePinList([doc(1), doc(1)])),
    new StoreError("unavailable"),
    new StoreError("capacity-exceeded"),
    new StoreError("not-found"),
  ]) {
    const mapped = publicError(pinsError(error));
    assert.deepEqual(mapped, publicError(writeError(error)), error.code);
    assert.notEqual(mapped.message, PIN_LIMIT_MESSAGE);
    assert.notEqual(mapped.message, PIN_AREA_MESSAGE);
  }
});

const pagination = { begin() {}, page() {} };
const inbox = {
  list: async () => ({}),
  unread: async () => ({}),
  markRead: async () => {},
  markAllRead: async () => {},
};

test("the MCP inbox adapter reaches the pins service as the key's person, apiKey: true", async () => {
  const calls = [];
  const pins = {
    pins: async (args) => (calls.push(["pins", args]), { items: [] }),
    setPins: async (args) => (calls.push(["setPins", args]), { items: [] }),
  };
  const actor = { id: id(9) };
  const adapter = mcpInboxAdapter({ inbox, pagination, tenantId: "t", pins });
  await adapter.pins({ actor });
  await adapter.setPins({ actor, items: [doc(1)] });
  assert.deepEqual(calls, [
    ["pins", { actor, apiKey: true }],
    ["setPins", { actor, items: [doc(1)], apiKey: true }],
  ]);
  // Without the service (or with half of it) the verbs have nothing to call.
  for (const without of [undefined, { pins: pins.pins }]) {
    const bare = mcpInboxAdapter({
      inbox,
      pagination,
      tenantId: "t",
      pins: without,
    });
    assert.equal(bare.pins, undefined);
    assert.equal(bare.setPins, undefined);
  }
});

test("the inbox verbs pins and set-pins call the adapter and map failures through pinsError", async () => {
  const calls = [];
  const tool = inboxFacade({
    inbox: {
      ...inbox,
      pins: async (args) => (calls.push(["pins", args]), { items: [] }),
      setPins: async (args) => (calls.push(["setPins", args]), { items: [] }),
    },
    maxBodyBytes: 4096,
  });
  const actor = { id: id(9) };
  assert.deepEqual(
    await tool.run({ actor, args: { verb: "pins" }, state: {} }),
    { verb: "pins", items: [] },
  );
  assert.deepEqual(
    await tool.run({
      actor,
      args: { verb: "set-pins", items: [folder(1)] },
      state: {},
    }),
    { verb: "set-pins", items: [] },
  );
  assert.deepEqual(calls, [
    ["pins", { actor }],
    ["setPins", { actor, items: [folder(1)] }],
  ]);
  assert.equal(tool.mapErrorFor({ verb: "pins" }), pinsError);
  assert.equal(tool.mapErrorFor({ verb: "set-pins" }), pinsError);
  assert.equal(tool.facade.verbs.pins.hint, "read");
  assert.equal(tool.facade.verbs["set-pins"].hint, "write");
  assert.equal(tool.facade.verbs["set-pins"].idempotent, true);
  assert.equal(tool.inputSchema.properties.items.maxItems, PIN_LIMIT);
  // Without the pins service both verbs refuse as unavailable, and the
  // mapping words that as the route's 503.
  const bare = inboxFacade({ inbox, maxBodyBytes: 4096 });
  for (const args of [{ verb: "pins" }, { verb: "set-pins", items: [] }]) {
    await assert.rejects(bare.run({ actor, args, state: {} }), (error) => {
      assert.equal(error.code, "unavailable");
      assert.equal(publicError(pinsError(error)).status, 503);
      return true;
    });
  }
});
