// DG-337: the role map cache shared per store, and the request memo of
// administrator evidence. A namespace import, so a tree without these
// exports fails each test instead of failing to load the file.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as context from "../../server/managed/service-context.mjs";

test("DG-337: one cache per store; the administrator memo never answers other evidence", () => {
  const store = {};
  assert.equal(context.roleMapsFor(store), context.roleMapsFor(store));
  assert.notEqual(context.roleMapsFor(store), context.roleMapsFor({}));
  const actor = {
    id: randomUUID(),
    sessionVersion: "1",
    identityVersion: "1",
    groupIds: ["g1"],
  };
  const now = Date.parse("2026-11-11T00:00:00Z");
  assert.equal(
    context.administratorMemoKey(actor, now),
    context.administratorMemoKey({ ...actor, groupIds: ["g1"] }, now),
  );
  for (const other of [
    { ...actor, groupIds: ["g2"] },
    { ...actor, identityVersion: "2" },
    { ...actor, sessionVersion: "2" },
    { ...actor, id: randomUUID() },
  ])
    assert.notEqual(
      context.administratorMemoKey(other, now),
      context.administratorMemoKey(actor, now),
    );
  assert.notEqual(
    context.administratorMemoKey(actor, now + 1),
    context.administratorMemoKey(actor, now),
  );
});
