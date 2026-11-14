import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  aggregateEtag,
  requireIfMatch,
  validateIfMatch,
} from "../../server/managed/preconditions.mjs";
test("strong ETags bind tenant/kind/resource and exact bigint without numeric coercion", () => {
  const tuple = {
      tenantId: randomUUID(),
      kind: "document",
      id: randomUUID(),
      version: "9007199254740993",
    },
    tag = aggregateEtag(tuple);
  assert.match(tag, /^"[A-Za-z0-9_-]{43}"$/);
  assert.equal(aggregateEtag({ ...tuple }), tag);
  assert.equal(
    requireIfMatch({ ...tuple, ifMatch: tag, lockedVersion: tuple.version }),
    tuple.version,
  );
  for (const change of [
    { tenantId: randomUUID() },
    { id: randomUUID() },
    { kind: "folder" },
    { kind: "proposal" },
    { version: "9007199254740994" },
  ])
    assert.notEqual(aggregateEtag({ ...tuple, ...change }), tag);
  for (const version of [1, 1n, "01", "0", "9223372036854775808"])
    assert.throws(() => aggregateEtag({ ...tuple, version }));
});
test("missing428 malformed400 mismatch412 semantics apply at service boundary", () => {
  for (const value of [undefined, null, ""])
    assert.throws(
      () => validateIfMatch(value),
      (e) => e.code === "precondition-required",
    );
  for (const value of [
    "*",
    'W/"abc"',
    '"abc"',
    '"' + "a".repeat(43) + '", "' + "b".repeat(43) + '"',
  ])
    assert.throws(
      () => validateIfMatch(value),
      (e) => e.code === "invalid-input",
    );
  assert.throws(
    () =>
      requireIfMatch({
        tenantId: randomUUID(),
        kind: "document",
        id: randomUUID(),
        lockedVersion: "1",
        ifMatch: '"' + "a".repeat(43) + '"',
      }),
    (e) => e.code === "precondition-failed",
  );
});

test("proposal tags use the same aggregate scheme and reject document tags", () => {
  const tuple = { tenantId: randomUUID(), id: randomUUID(), version: "1" };
  const tag = aggregateEtag({ ...tuple, kind: "proposal" });
  assert.equal(
    requireIfMatch({
      ...tuple,
      kind: "proposal",
      lockedVersion: "1",
      ifMatch: tag,
    }),
    "1",
  );
  assert.throws(
    () =>
      requireIfMatch({
        ...tuple,
        kind: "proposal",
        lockedVersion: "1",
        ifMatch: aggregateEtag({ ...tuple, kind: "document" }),
      }),
    (e) => e.code === "precondition-failed",
  );
});
