import { randomBytes, randomUUID } from "node:crypto";

/**
 * A Better Auth engine in memory (DG-397), with the narrow interface the
 * adapter uses (server/managed/identity-port/better-auth.mjs): users, engine
 * sessions by token, and the engine session cookie. No network, no
 * database; the real engine runs in scripts/integration/managed-better-auth.
 */
export const ENGINE_COOKIE = "__Secure-atlas-engine.session_token";

export function fakeBetterAuthEngine() {
  const users = new Map();
  const sessions = new Map();
  const flags = { down: false, failUsers: false };
  return {
    users,
    sessions,
    flags,
    // `ssoMember` (DG-399): `{administrator}` for a person a mapped group
    // admitted at the last single sign-on, as the engine's member row.
    addUser({
      atlasOwner = false,
      name = "Person",
      email,
      ssoMember = null,
    } = {}) {
      const id = randomUUID();
      users.set(id, {
        id,
        name,
        email: email ?? `${id.slice(0, 8)}@example.test`,
        atlasOwner,
        ssoMember,
      });
      return id;
    },
    deleteUser(id) {
      users.delete(id);
      for (const [token, userId] of sessions)
        if (userId === id) sessions.delete(token);
    },
    /** An engine session for `userId` (unchecked), as the cookie header. */
    signIn(userId) {
      const token = randomBytes(24).toString("base64url");
      sessions.set(token, userId);
      return {
        token,
        headers: new Headers({ cookie: `${ENGINE_COOKIE}=${token}` }),
      };
    },
    async handle() {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    async currentSession(headers) {
      const cookie = headers.get("cookie") ?? "";
      const match = cookie.match(
        /__Secure-atlas-engine\.session_token=([^;]+)/,
      );
      const userId = match ? sessions.get(match[1]) : undefined;
      return userId ? { token: match[1], userId } : null;
    },
    async endSession(token) {
      sessions.delete(token);
    },
    async user(id) {
      if (flags.failUsers) throw new Error("engine database down");
      return users.get(id) ?? null;
    },
    async ready() {
      return !flags.down;
    },
    /** As repositories/identity.mjs `identityEngine.endSessions`. */
    endSessionsOf(userId) {
      let ended = 0;
      for (const [token, owner] of sessions)
        if (owner === userId) {
          sessions.delete(token);
          ended += 1;
        }
      return ended;
    },
    async close() {},
  };
}

/** A harness store whose transactions also reach the fake engine's sessions. */
export function withEngineSessions(store, engine) {
  const wrap = (tx) => ({
    ...tx,
    identityEngine: {
      endSessions: async (userId) => engine.endSessionsOf(userId),
    },
  });
  return {
    ...store,
    read: (fn) => store.read((tx) => fn(wrap(tx))),
    transaction: (fn, options) =>
      store.transaction((tx) => fn(wrap(tx)), options),
  };
}

/** The adapter's identity input with the session numbers of the tests. */
export const betterAuthInput = (overrides = {}) => ({
  origin: "https://atlas.example.test",
  callbackUrl: "https://atlas.example.test/api/auth/callback",
  secret: "s".repeat(40),
  absoluteSessionMs: 6 * 3600000,
  idleSessionMs: 6 * 3600000,
  evidenceMaxAgeMs: 300000,
  attemptTtlMs: 600000,
  ...overrides,
});
