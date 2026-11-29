import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { StoreError } from "../../../server/managed/store-errors.mjs";

/**
 * DG-403 (contract E3, criteria 2 and 4): the one conformance suite of the
 * storage port, run against every adapter. `makeHarness(t)` resolves:
 *
 * - `byteStore`: the adapter under test;
 * - `write(fn)`: one write transaction, `fn(tx)`; it commits unless `fn`
 *   throws, and then rolls back and rejects with that error when it is a
 *   `StoreError` (the managed store passes a StoreError through as it is and
 *   maps any other error to `store-unavailable`, postgres.mjs `storeError`,
 *   so a raw error never leaves the store);
 * - `reference(tx, objectKey, bytes)`: inserts, in `tx`, the row that
 *   references the object (an asset_objects row);
 * - `unreachable()`: an adapter of the same kind whose store cannot be
 *   reached;
 * - `secrets`: strings (connection strings, credentials) that no result or
 *   error may contain.
 *
 * `test` is node:test's (or a subtest factory); each case gets a fresh
 * harness.
 */
export function byteStoreConformance({ test, name, makeHarness }) {
  const image = (length, seed = 1) =>
    Uint8Array.from({ length }, (_, i) => (i * 7 + seed) % 251);
  const key = () => `image/${randomUUID()}`;
  const stored = async (h, bytes) => {
    const objectKey = key();
    await h.write(async (tx) => {
      await h.reference(tx, objectKey, bytes);
      await h.byteStore.put(tx, objectKey, bytes);
    });
    return objectKey;
  };
  const codeOf = async (promise) => {
    try {
      await promise;
    } catch (error) {
      return error?.code;
    }
    return "resolved";
  };
  const drain = async (iterable) => {
    const parts = [];
    for await (const part of iterable) parts.push(Buffer.from(part));
    return parts;
  };
  const leaks = (h, value) =>
    h.secrets.filter((secret) => {
      const text =
        value instanceof Error
          ? `${value.message} ${String(value)} ${JSON.stringify(value)} ${value.stack}`
          : JSON.stringify(value);
      return text.includes(secret);
    });

  test(`${name}: put then get returns the same bytes`, async (t) => {
    const h = await makeHarness(t);
    const bytes = image(4099);
    const objectKey = await stored(h, bytes);
    const read = await h.byteStore.get(objectKey);
    assert.ok(Buffer.isBuffer(read), "get answers a Buffer, never a URL");
    assert.deepEqual(Buffer.from(read), Buffer.from(bytes));
    assert.equal(
      createHash("sha256").update(read).digest("hex"),
      createHash("sha256").update(bytes).digest("hex"),
    );
  });

  test(`${name}: chunks return the bytes in order`, async (t) => {
    const h = await makeHarness(t);
    const bytes = image(10, 3);
    const objectKey = await stored(h, bytes);
    const parts = await drain(h.byteStore.chunks(objectKey, bytes.length, 3));
    assert.deepEqual(
      parts.map((part) => part.length),
      [3, 3, 3, 1],
    );
    assert.deepEqual(Buffer.concat(parts), Buffer.from(bytes));
    // The default chunk size reads a small image in one part.
    const whole = await drain(h.byteStore.chunks(objectKey, bytes.length));
    assert.deepEqual(Buffer.concat(whole), Buffer.from(bytes));
    assert.equal(whole.length, 1);
    // A stored length other than the expected one yields nothing.
    const yielded = [];
    await assert.rejects(
      (async () => {
        for await (const part of h.byteStore.chunks(
          objectKey,
          bytes.length + 1,
          4,
        ))
          yielded.push(part);
      })(),
      { code: "unavailable" },
    );
    assert.deepEqual(yielded, []);
  });

  test(`${name}: a missing key is not-found`, async (t) => {
    const h = await makeHarness(t);
    const missing = key();
    assert.equal(await codeOf(h.byteStore.get(missing)), "not-found");
    assert.equal(
      await codeOf(drain(h.byteStore.chunks(missing, 10, 4))),
      "not-found",
    );
  });

  test(`${name}: a rolled-back transaction leaves no readable object after sweep`, async (t) => {
    const h = await makeHarness(t);
    const objectKey = key();
    const bytes = image(64, 5);
    // A StoreError, as a service refuses a write: the store rejects with
    // this very error after its rollback.
    const refusal = new StoreError("conflict");
    await assert.rejects(
      h.write(async (tx) => {
        await h.reference(tx, objectKey, bytes);
        await h.byteStore.put(tx, objectKey, bytes);
        throw refusal;
      }),
      (error) => error === refusal,
    );
    const swept = await h.byteStore.sweep({ olderThan: Date.now() + 60000 });
    assert.ok(Number.isSafeInteger(swept.removed) && swept.removed >= 0);
    assert.deepEqual(Object.keys(swept), ["removed"]);
    assert.equal(await codeOf(h.byteStore.get(objectKey)), "not-found");
    // A committed object survives the sweep: a row references it.
    const kept = await stored(h, bytes);
    await h.byteStore.sweep({ olderThan: Date.now() + 60000 });
    assert.deepEqual(
      Buffer.from(await h.byteStore.get(kept)),
      Buffer.from(bytes),
    );
    assert.equal(
      await codeOf(h.byteStore.sweep({ olderThan: Number.NaN })),
      "invalid-input",
    );
  });

  test(`${name}: delete takes a key and is safe to repeat`, async (t) => {
    const h = await makeHarness(t);
    const missing = key();
    await h.byteStore.delete(missing);
    await h.byteStore.delete(missing);
    assert.equal(await codeOf(h.byteStore.delete("")), "invalid-input");
    assert.equal(await codeOf(h.byteStore.delete(null)), "invalid-input");
  });

  test(`${name}: ready reports whether the store can be reached`, async (t) => {
    const h = await makeHarness(t);
    assert.equal(await h.byteStore.ready(), true);
    const down = await h.unreachable();
    assert.equal(await down.ready(), false);
  });

  test(`${name}: no result or error carries a storage URL or credential`, async (t) => {
    const h = await makeHarness(t);
    assert.ok(h.secrets.length > 0, "the harness names its secrets");
    const bytes = image(32, 9);
    const objectKey = await stored(h, bytes);
    const results = [
      await h.byteStore.get(objectKey).then((b) => b.toString("base64")),
      await h.byteStore.sweep({ olderThan: Date.now() }),
      await h.byteStore.ready(),
      Object.keys(h.byteStore),
      h.byteStore.adapter,
    ];
    for (const result of results) {
      assert.deepEqual(leaks(h, result), []);
      assert.ok(!JSON.stringify(result).includes("://"), "no URL");
    }
    const errors = [];
    const down = await h.unreachable();
    // Each attempt starts only when the one before it settled, so none
    // rejects unobserved or runs on after the case ends.
    for (const attempt of [
      () => h.byteStore.get(key()),
      () => drain(h.byteStore.chunks(objectKey, bytes.length + 1, 4)),
      () => h.byteStore.delete(""),
      () => down.get(objectKey),
      () => drain(down.chunks(objectKey, bytes.length)),
    ])
      try {
        await attempt();
        errors.push(null);
      } catch (error) {
        errors.push(error);
      }
    for (const error of errors) {
      assert.ok(error instanceof Error, "each attempt is refused");
      assert.equal(typeof error.code, "string", "a refusal names a code");
      assert.deepEqual(leaks(h, error), []);
      assert.ok(!error.message.includes("://"), "no URL in a message");
    }
    assert.equal(await down.ready(), false);
  });
}
