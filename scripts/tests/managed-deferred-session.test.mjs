// DG-584 carry-over (DG-594): a browser session checked inside the service's
// own transaction (identity deferSession, resolveCredential) and the session
// row it read, reused by the service recheck (rememberedValidSession). A
// remembered session is reused only for the same token and that session's
// CSRF token; a changed or revoked one falls back to the full check.
import assert from "node:assert/strict";
import test from "node:test";
import { identityHarness, configInput } from "./helpers/identity-harness.mjs";
import {
  rememberedValidSession,
  resolveCredential,
} from "../../server/managed/identity.mjs";

const tokens = (result) => ({
  sessionToken: result.cookies[0].value,
  csrfToken: result.cookies[1].value,
});

function harness() {
  return identityHarness({
    input: {
      absoluteSessionMs: 6 * 3600000,
      idleSessionMs: 3600000,
      // Fresh evidence for ten minutes: a deferred check can answer alone.
      sessionEvidenceReuseMs: 600000,
    },
  });
}
const sessionRow = (h) => [...h.store.state.sessions.values()][0];
const resolve = (h, deferred) =>
  h.store.transaction((tx) => resolveCredential(tx, deferred.credential));

test("no deferred check before this process checked the session in full", async () => {
  const h = harness();
  const input = tokens(await h.login());
  assert.equal(
    h.identity.deferSession({ sessionToken: input.sessionToken }),
    null,
  );
  await h.identity.authenticate({ sessionToken: input.sessionToken });
  const deferred = h.identity.deferSession({
    sessionToken: input.sessionToken,
  });
  assert.notEqual(deferred, null);
  assert.equal(deferred.outcome(), "pending");
  // A malformed token never defers.
  assert.equal(h.identity.deferSession({ sessionToken: "short" }), null);
});

test("the same token and CSRF token reuse the checked session", async () => {
  const h = harness();
  const input = tokens(await h.login());
  const full = await h.identity.authenticate({
    sessionToken: input.sessionToken,
  });
  const deferred = h.identity.deferSession({
    sessionToken: input.sessionToken,
    unsafe: { origin: configInput.origin, csrfToken: input.csrfToken },
  });
  assert.notEqual(deferred, null);
  const actor = await resolve(h, deferred);
  assert.equal(deferred.outcome(), "authenticated");
  assert.equal(actor.id, full.id);
  assert.equal(actor.sessionId, full.sessionId);
});

test("another CSRF token, a wrong Origin or another token falls back to the full check", async () => {
  const h = harness();
  const input = tokens(await h.login());
  await h.identity.authenticate({ sessionToken: input.sessionToken });
  const other = tokens(await h.login());
  for (const unsafe of [
    { origin: configInput.origin, csrfToken: "B".repeat(43) },
    // The other session's CSRF token is not this session's.
    { origin: configInput.origin, csrfToken: other.csrfToken },
    { origin: "https://elsewhere.example.test", csrfToken: input.csrfToken },
    { origin: configInput.origin, csrfToken: undefined },
    { origin: undefined, csrfToken: input.csrfToken },
  ])
    assert.equal(
      h.identity.deferSession({ sessionToken: input.sessionToken, unsafe }),
      null,
      JSON.stringify(unsafe),
    );
  // A token never checked in full (the second sign-in) does not defer.
  assert.equal(
    h.identity.deferSession({ sessionToken: other.sessionToken }),
    null,
  );
});

test("a revoked session fails its deferred check and is forgotten", async () => {
  const h = harness();
  const input = tokens(await h.login());
  await h.identity.authenticate({ sessionToken: input.sessionToken });
  const deferred = h.identity.deferSession({
    sessionToken: input.sessionToken,
  });
  sessionRow(h).revokedAt = new Date(h.now());
  await assert.rejects(resolve(h, deferred), {
    code: "authentication-required",
  });
  assert.equal(deferred.outcome(), "failed");
  // The next request takes the full check again, which refuses it.
  assert.equal(
    h.identity.deferSession({ sessionToken: input.sessionToken }),
    null,
  );
  await assert.rejects(
    h.identity.authenticate({ sessionToken: input.sessionToken }),
    { code: "authentication-required" },
  );
});

test("stale evidence answers nothing and asks for the full check", async () => {
  const h = harness();
  const input = tokens(await h.login());
  await h.identity.authenticate({ sessionToken: input.sessionToken });
  h.advance(700000);
  const deferred = h.identity.deferSession({
    sessionToken: input.sessionToken,
  });
  assert.notEqual(deferred, null);
  await assert.rejects(resolve(h, deferred));
  assert.equal(deferred.outcome(), "full-check");
  // Not a refusal: the session stays remembered for the full check's rerun.
  assert.notEqual(
    h.identity.deferSession({ sessionToken: input.sessionToken }),
    null,
  );
});

test("rememberedValidSession reuses only the same, unrevoked, unexpired session", () => {
  const now = new Date("2026-12-19T10:00:00.000Z");
  const row = {
    id: "00000000-0000-4000-8000-000000000001",
    version: "3",
    revokedAt: null,
    absoluteExpiresAt: "2026-12-19T12:00:00.000Z",
    idleExpiresAt: "2026-12-19T11:00:00.000Z",
    csrfHash: "h",
  };
  const args = { id: row.id, version: "3", now };
  const copy = rememberedValidSession(row, args);
  assert.deepEqual(copy, row);
  assert.notEqual(copy, row);
  for (const [why, r, a] of [
    ["no row", null, args],
    ["another session", row, { ...args, id: "other" }],
    ["a changed version", row, { ...args, version: "4" }],
    ["revoked", { ...row, revokedAt: now.toISOString() }, args],
    [
      "absolute expiry reached",
      { ...row, absoluteExpiresAt: now.toISOString() },
      args,
    ],
    [
      "idle expiry passed",
      { ...row, idleExpiresAt: "2026-12-19T09:00Z" },
      args,
    ],
    ["no time", row, { ...args, now: "2026-12-19T10:00:00Z" }],
    ["no arguments", row, undefined],
  ])
    assert.equal(rememberedValidSession(r, a), null, why);
});
