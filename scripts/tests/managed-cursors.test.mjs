import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import {
  CursorError,
  DEFAULT_PAGE_LIMIT,
  MAX_CURSOR_LENGTH,
  PageLimitError,
  createCursorCodec,
  createCursorPagination,
  cursorContextFromActor,
  normalizePageLimit,
  parseCursorKeyring,
} from "../../server/managed/cursors.mjs";

const NOW = 1_800_000_000_000;
const keyA = randomBytes(32);
const keyB = randomBytes(32);
const POSITION = {
  createdAt: "2026-10-03T12:34:56.123456Z",
  id: "6f1d1f0e-5b2a-4c4e-9a63-2f4a0d8e7c11",
};
const context = Object.freeze({
  tenantId: "tenant-1",
  actorId: "7b0b3f7e-1111-4c4e-9a63-2f4a0d8e7c11",
  sessionId: "8c1c4a8f-2222-4c4e-9a63-2f4a0d8e7c11",
  sessionVersion: "3",
  identityVersion: "sha256:identity-a",
  policyVersion: "41",
  expiresAt: NOW + 60 * 60 * 1000,
});
const filters = Object.freeze({ folderId: "f-1", type: null });
const base = Object.freeze({
  purpose: "documents.history",
  context,
  filters,
  limit: 20,
});

function codec(options = {}) {
  const rejects = [];
  let now = NOW;
  const c = createCursorCodec({
    keys: [{ id: "k2", key: keyA }],
    clock: () => now,
    onReject: (event) => rejects.push(event),
    ...options,
  });
  return {
    c,
    rejects,
    advance: (ms) => {
      now += ms;
    },
  };
}

function rejected(fn, rejects, reason) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof CursorError);
    assert.equal(error.code, "invalid-cursor");
    assert.equal(error.status, 400);
    assert.equal(
      error.message,
      "The cursor is invalid or expired. Restart the listing.",
    );
    assert.deepEqual(Object.keys(error).sort(), ["code", "name", "status"]);
    return true;
  });
  if (reason) assert.equal(rejects.at(-1)?.reason, reason);
}

test("roundtrip returns the internal position and bound limit", () => {
  const { c } = codec();
  const cursor = c.encode({ ...base, position: POSITION });
  assert.match(cursor, /^[A-Za-z0-9_-]+$/);
  assert.ok(cursor.length <= MAX_CURSOR_LENGTH);
  assert.deepEqual(c.decode(cursor, base), {
    position: POSITION,
    limit: 20,
    policyVersion: "41",
  });
  // Filter key order is normalized before binding.
  assert.deepEqual(
    c.decode(cursor, { ...base, filters: { type: null, folderId: "f-1" } })
      .position,
    POSITION,
  );
  // An omitted limit adopts the bound limit.
  assert.equal(c.decode(cursor, { ...base, limit: undefined }).limit, 20);
});

test("internal positions and bindings are never visible in the cursor", () => {
  const { c } = codec();
  const a = c.encode({ ...base, position: POSITION });
  const b = c.encode({ ...base, position: POSITION });
  assert.notEqual(a, b, "random salt and nonce make every cursor unique");
  for (const cursor of [a, b]) {
    const bytes = Buffer.from(cursor, "base64url");
    for (const secret of [
      POSITION.id,
      POSITION.createdAt,
      context.actorId,
      context.sessionId,
      context.tenantId,
      context.identityVersion,
      "folderId",
      "documents.history",
    ]) {
      assert.ok(!cursor.includes(secret));
      assert.ok(!bytes.includes(Buffer.from(secret)));
      assert.ok(!cursor.includes(Buffer.from(secret).toString("base64url")));
    }
  }
});

test("tampering any byte region is rejected generically", () => {
  const { c, rejects } = codec({
    keys: [
      { id: "k2", key: keyA },
      { id: "k1", key: keyB },
    ],
  });
  const cursor = c.encode({ ...base, position: POSITION });
  const bytes = Buffer.from(cursor, "base64url");
  const idLength = bytes[1];
  const body = 2 + idLength;
  const regions = {
    version: [0, "unsupported-version"],
    keyIdLength: [1, null],
    keyId: [2, "unknown-key"],
    salt: [body, "authentication-failed"],
    nonce: [body + 16, "authentication-failed"],
    ciphertext: [body + 28, "authentication-failed"],
    tag: [bytes.length - 1, "authentication-failed"],
  };
  for (const [region, [offset, reason]] of Object.entries(regions)) {
    const copy = Buffer.from(bytes);
    copy[offset] ^= 0x01;
    rejected(
      () => c.decode(copy.toString("base64url"), base),
      rejects,
      reason ?? undefined,
    );
    assert.ok(region);
  }
  // Every ciphertext byte is authenticated.
  for (let i = body + 28; i < bytes.length - 16; i++) {
    const copy = Buffer.from(bytes);
    copy[i] ^= 0x80;
    rejected(() => c.decode(copy.toString("base64url"), base), rejects);
  }
  // Header is AAD: switching to another known key ID fails authentication.
  const swapped = Buffer.concat([
    Buffer.from([1, 2]),
    Buffer.from("k1"),
    bytes.subarray(body),
  ]);
  rejected(
    () => c.decode(swapped.toString("base64url"), base),
    rejects,
    "authentication-failed",
  );
  // Truncation and extension.
  rejected(
    () => c.decode(bytes.subarray(0, -1).toString("base64url"), base),
    rejects,
  );
  rejected(
    () =>
      c.decode(
        Buffer.concat([bytes, Buffer.from([0])]).toString("base64url"),
        base,
      ),
    rejects,
  );
});

test("a cursor from another key is rejected; rotated keys still decode", () => {
  const old = codec({ keys: [{ id: "k1", key: keyB }] });
  const legacy = old.c.encode({ ...base, position: POSITION });

  const other = codec({ keys: [{ id: "k1", key: keyA }] });
  rejected(
    () => other.c.decode(legacy, base),
    other.rejects,
    "authentication-failed",
  );
  const unknown = codec({ keys: [{ id: "k9", key: keyB }] });
  rejected(
    () => unknown.c.decode(legacy, base),
    unknown.rejects,
    "unknown-key",
  );

  const rotated = codec({
    keys: [
      { id: "k2", key: keyA },
      { id: "k1", key: keyB },
    ],
  });
  assert.deepEqual(rotated.c.decode(legacy, base).position, POSITION);
  const fresh = rotated.c.encode({ ...base, position: POSITION });
  // New cursors use the current key only.
  rejected(() => old.c.decode(fresh, base), old.rejects, "unknown-key");
});

test("expiry is enforced at the boundary and capped by actor evidence", () => {
  const { c, rejects, advance } = codec({ ttlMs: 60_000 });
  const cursor = c.encode({ ...base, position: POSITION });
  advance(59_999);
  assert.deepEqual(c.decode(cursor, base).position, POSITION);
  advance(1);
  rejected(() => c.decode(cursor, base), rejects, "expired");

  const short = codec({ ttlMs: 60_000 });
  const capped = short.c.encode({
    ...base,
    context: { ...context, expiresAt: NOW + 1000 },
    position: POSITION,
  });
  short.advance(1000);
  rejected(
    () =>
      short.c.decode(capped, {
        ...base,
        context: { ...context, expiresAt: NOW + 1000 },
      }),
    short.rejects,
    "expired",
  );
  assert.throws(
    () =>
      c.encode({
        ...base,
        context: { ...context, expiresAt: NOW },
        position: POSITION,
      }),
    /cursor-context-expired/,
  );
});

test("every binding mismatch is rejected with the same public error", () => {
  const { c, rejects } = codec();
  const cursor = c.encode({ ...base, position: POSITION });
  const cases = [
    [{ purpose: "documents.list" }, "binding-mismatch"],
    [{ context: { ...context, tenantId: "tenant-2" } }, "binding-mismatch"],
    [{ context: { ...context, actorId: "someone-else" } }, "binding-mismatch"],
    [
      { context: { ...context, sessionId: "other-session" } },
      "binding-mismatch",
    ],
    [{ context: { ...context, sessionVersion: "4" } }, "binding-mismatch"],
    [
      { context: { ...context, identityVersion: "sha256:identity-b" } },
      "binding-mismatch",
    ],
    [{ filters: { folderId: "f-2", type: null } }, "binding-mismatch"],
    [{ filters: { folderId: "f-1" } }, "binding-mismatch"],
    [{ limit: 21 }, "limit-mismatch"],
    [{ context: { ...context, policyVersion: "42" } }, "policy-changed"],
  ];
  const messages = new Set();
  for (const [change, reason] of cases) {
    try {
      c.decode(cursor, { ...base, ...change });
      assert.fail("decode should fail");
    } catch (error) {
      assert.ok(error instanceof CursorError);
      messages.add(JSON.stringify([error.message, error.code, error.status]));
    }
    assert.equal(rejects.at(-1).reason, reason);
    assert.deepEqual(Object.keys(rejects.at(-1)).sort(), ["purpose", "reason"]);
  }
  assert.equal(messages.size, 1, "no oracle between failure reasons");
});

test("oversized, malformed and non-canonical input is rejected before decryption", () => {
  const { c, rejects } = codec();
  const cursor = c.encode({ ...base, position: POSITION });
  for (const bad of [
    "",
    "A".repeat(MAX_CURSOR_LENGTH + 1),
    `${cursor}=`,
    cursor.replace(/.$/, "+"),
    "not base64!",
    "AQ",
    "%2F%2F",
    Buffer.from([1, 0]).toString("base64url"),
    Buffer.from([1, 17, ...Buffer.alloc(64)]).toString("base64url"),
    null,
    42,
    { cursor },
  ])
    rejected(() => c.decode(bad, base), rejects);
  // Non-canonical trailing base64url bits (decode to the same bytes).
  const last = cursor.at(-1);
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const decoded = Buffer.from(cursor, "base64url");
  // This fixture's envelope length leaves unused trailing bits.
  assert.notEqual(decoded.length % 3, 0);
  const aliases = [...alphabet]
    .filter((ch) => ch !== last)
    .map((ch) => cursor.slice(0, -1) + ch)
    .filter((text) => Buffer.from(text, "base64url").equals(decoded));
  assert.ok(aliases.length > 0);
  for (const alias of aliases)
    rejected(() => c.decode(alias, base), rejects, "malformed");
  // The oversize check happens on string length, before any decoding work.
  rejected(
    () => c.decode("!".repeat(MAX_CURSOR_LENGTH + 1), base),
    rejects,
    "malformed",
  );
});

test("encode refuses positions that cannot fit the public schema", () => {
  const { c } = codec();
  assert.throws(
    () => c.encode({ ...base, position: { pad: "x".repeat(4000) } }),
    /cursor-position-too-large/,
  );
  for (const position of [null, undefined, { bad: undefined }, () => 1, 1n])
    assert.throws(() => c.encode({ ...base, position }));
  assert.throws(() => c.encode({ ...base, purpose: "Bad Purpose" }));
  assert.throws(() => c.encode({ ...base, limit: 101 }));
  assert.throws(() =>
    c.encode({
      ...base,
      context: { ...context, policyVersion: undefined },
      position: POSITION,
    }),
  );
  assert.throws(() =>
    c.encode({
      ...base,
      context: { ...context, extra: 1 },
      position: POSITION,
    }),
  );
});

test("the reject hook receives no cursor text, position or identity", () => {
  const { c, rejects } = codec();
  const cursor = c.encode({ ...base, position: POSITION });
  rejected(
    () =>
      c.decode(cursor, { ...base, context: { ...context, actorId: "other" } }),
    rejects,
  );
  const logged = JSON.stringify(rejects);
  for (const secret of [cursor, POSITION.id, context.actorId, "f-1"])
    assert.ok(!logged.includes(secret));
  // A throwing hook does not change the public outcome.
  const noisy = createCursorCodec({
    keys: [{ id: "k2", key: keyA }],
    clock: () => NOW,
    onReject: () => {
      throw new Error("log sink down");
    },
  });
  assert.throws(() => noisy.decode("AQ", base), CursorError);
});

test("keyring configuration is validated without echoing secrets", () => {
  const a = keyA.toString("base64url"),
    b = keyB.toString("base64url");
  assert.deepEqual(parseCursorKeyring(`k2:${a},k1:${b}`), [
    { id: "k2", key: a },
    { id: "k1", key: b },
  ]);
  for (const bad of [
    "",
    `k2:${a.slice(1)}`,
    `k2:${a},k2:${b}`,
    `bad id:${a}`,
    `:${a}`,
    `k2:${a}=`,
    [1, 2, 3, 4, 5].map((n) => `k${n}:${a}`).join(","),
  ])
    assert.throws(
      () => parseCursorKeyring(bad),
      (error) =>
        error.message === "Invalid ATLAS_CURSOR_KEYS configuration." &&
        !error.message.includes(a),
    );
  assert.throws(() => createCursorCodec({ keys: [] }));
  assert.throws(() =>
    createCursorCodec({ keys: [{ id: "k", key: randomBytes(16) }] }),
  );
  assert.throws(() =>
    createCursorCodec({ keys: [{ id: "k", key: keyA }], ttlMs: 10 }),
  );
});

test("page limits default to 50 and cap at 100", () => {
  assert.equal(normalizePageLimit(undefined), DEFAULT_PAGE_LIMIT);
  assert.equal(normalizePageLimit("100"), 100);
  assert.equal(normalizePageLimit(1), 1);
  for (const bad of [0, 101, 1.5, "0", "01", "101", "1e2", " 5", -1, true])
    assert.throws(() => normalizePageLimit(bad), PageLimitError);
});

test("pagination wraps internal pages into the public page shape", () => {
  const { c, rejects } = codec();
  const pages = createCursorPagination(c);
  const first = pages.begin({ ...base, limit: undefined, cursor: undefined });
  assert.equal(first.limit, 50);
  assert.equal(first.position, null);

  const request = pages.begin({ ...base, limit: "2", cursor: null });
  const out = pages.page({
    request,
    context,
    filters,
    result: {
      items: [{ id: 1 }, { id: 2 }],
      nextPosition: POSITION,
      exhausted: false,
    },
    project: (item) => ({ name: `n${item.id}` }),
  });
  assert.deepEqual(Object.keys(out), ["items", "nextCursor"]);
  assert.deepEqual(out.items, [{ name: "n1" }, { name: "n2" }]);
  assert.equal(typeof out.nextCursor, "string");
  assert.ok(!out.nextCursor.includes(POSITION.id));

  // Continue without restating the limit; the bound limit applies.
  const next = pages.begin({
    ...base,
    limit: undefined,
    cursor: out.nextCursor,
  });
  assert.deepEqual(next.position, POSITION);
  assert.equal(next.limit, 2);
  // Empty but unexhausted pages still continue (filtered denied candidates).
  const empty = pages.page({
    request: next,
    context,
    filters,
    result: { items: [], nextPosition: "a", exhausted: false },
  });
  assert.equal(typeof empty.nextCursor, "string");
  assert.deepEqual(
    pages.page({
      request: next,
      context,
      filters,
      result: { items: [{ id: 3 }], nextPosition: null, exhausted: true },
    }),
    { items: [{ id: 3 }], nextCursor: null },
  );

  // A policy change observed by the service discards the page.
  rejected(
    () =>
      pages.page({
        request: next,
        context: { ...context, policyVersion: "42" },
        filters,
        result: {
          items: [{ id: "stale" }],
          nextPosition: null,
          exhausted: true,
        },
      }),
    rejects,
    "policy-changed",
  );
  // A changed limit with a cursor is a cursor mismatch.
  rejected(
    () => pages.begin({ ...base, limit: 3, cursor: out.nextCursor }),
    rejects,
    "limit-mismatch",
  );
  // Invalid limits are request errors, not cursor errors.
  assert.throws(
    () => pages.begin({ ...base, limit: 101, cursor: undefined }),
    PageLimitError,
  );
});

test("pagination never fakes a terminal page or oversizes a page", () => {
  const { c } = codec();
  const pages = createCursorPagination(c);
  const request = pages.begin({ ...base, limit: 1 });
  for (const result of [
    { items: [], nextPosition: null, exhausted: false },
    { items: [], exhausted: false },
    { items: [], nextPosition: "x", exhausted: true },
    { items: [1, 2], nextPosition: null, exhausted: true },
    { items: [], nextPosition: null },
    { items: "no", nextPosition: null, exhausted: true },
    null,
  ])
    assert.throws(
      () => pages.page({ request, context, filters, result }),
      (error) => !(error instanceof CursorError),
    );
});

test("actor context helper maps rechecked actor evidence", () => {
  const actor = {
    id: context.actorId,
    sessionId: context.sessionId,
    sessionVersion: context.sessionVersion,
    identityVersion: context.identityVersion,
    expiresAt: context.expiresAt,
    eligible: true,
  };
  assert.deepEqual(
    cursorContextFromActor(actor, {
      tenantId: "tenant-1",
      policyVersion: "41",
    }),
    context,
  );
  const withoutPolicy = cursorContextFromActor(actor, { tenantId: "tenant-1" });
  assert.equal("policyVersion" in withoutPolicy, false);
  assert.throws(() =>
    cursorContextFromActor({ ...actor, sessionVersion: 3 }, { tenantId: "t" }),
  );
});
