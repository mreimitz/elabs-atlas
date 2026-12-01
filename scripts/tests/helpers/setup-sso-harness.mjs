// DG-399 D5: a whole setup wizard run under enterprise single sign-on, for
// the setup tests and the break-glass sign-in test. The store keeps the setup
// repository's semantics for the whole flow; the probes stand in for the
// identity provider (a test seam of the service).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { parseCursorKeyring } from "../../../server/managed/cursors.mjs";
import { createSetupService } from "../../../server/managed/setup.mjs";
import { SIGN_IN_PROVIDERS } from "../../../server/managed/setup-probes.mjs";

const ORIGIN = "https://atlas.example.test";
const keyring = () =>
  parseCursorKeyring(`k1:${randomBytes(32).toString("base64url")}`);

export const ssoDraft = (sso = {}, personal) => ({
  provider: "enterprise-sso",
  admission: "directory-groups",
  sso: {
    protocol: "oidc",
    issuer: "https://login.example.org",
    clientId: "atlas-client",
    clientSecret: "sso~client.secret",
    admissionGroups: "atlas-users",
    administratorGroups: "atlas-admins",
    groupsClaim: "groups",
    ...sso,
  },
  ...(personal ? { personal } : {}),
});

/** The setup repository for a whole wizard run, with what finishing wrote. */
export function completionStore({ writeOwner } = {}) {
  const db = { row: null, settings: new Map(), owner: null, google: null };
  const noIdentity = {
    tested_issuer: null,
    tested_subject: null,
    tested_tenant_id: null,
    tested_object_id: null,
    tested_name: null,
    tested_email: null,
  };
  const setup = {
    async open() {
      return !db.row?.completed_at && !db.owner && !db.google;
    },
    async state() {
      return db.row ? { ...db.row } : null;
    },
    async issueToken(hash, at) {
      db.row = {
        sign_in_result: null,
        sign_in_tested: null,
        mail_tested: null,
        ...noIdentity,
        ...db.row,
        token_hash: hash,
        token_issued_at: at,
        token_used_at: null,
        session_hash: null,
        session_expires_at: null,
        completed_at: null,
      };
    },
    async useToken(sessionHash, expiresAt, at) {
      if (!db.row?.token_hash || db.row.token_used_at) return false;
      Object.assign(db.row, {
        token_used_at: at,
        session_hash: sessionHash,
        session_expires_at: expiresAt,
      });
      return true;
    },
    async holdProbe({ stateHash, bindingHash, sealed, expiresAt }) {
      Object.assign(db.row, {
        probe_state_hash: stateHash,
        probe_binding_hash: bindingHash,
        probe_draft: sealed,
        probe_expires_at: expiresAt,
      });
      return true;
    },
    async takeProbe({ stateHash, bindingHash }) {
      const row = db.row;
      if (
        !row?.probe_state_hash?.equals(stateHash) ||
        !row.probe_binding_hash.equals(bindingHash)
      )
        return null;
      const sealed = row.probe_draft;
      row.probe_state_hash = row.probe_binding_hash = row.probe_draft = null;
      return sealed;
    },
    async recordSignInResult(result, tested, identity) {
      Object.assign(db.row, {
        sign_in_result: result,
        sign_in_tested: tested,
        ...(identity
          ? {
              tested_issuer: identity.issuer,
              tested_subject: identity.subject,
              tested_tenant_id: identity.tenantId,
              tested_object_id: identity.objectId,
              tested_name: identity.name,
              tested_email: identity.email,
            }
          : noIdentity),
      });
    },
    async clearSignInTest() {
      Object.assign(db.row, { sign_in_result: null, sign_in_tested: null });
      Object.assign(db.row, noIdentity);
    },
    async createPasswordOwner(owner) {
      db.owner = owner;
      return writeOwner ? await writeOwner(owner) : "owner-1";
    },
    async createGoogleOwner(owner) {
      db.google = owner;
      return "owner-1";
    },
    async complete(at) {
      if (db.row.completed_at || !(db.owner || db.google)) return false;
      Object.assign(db.row, { completed_at: at, session_hash: null });
      return true;
    },
    async settings(keys) {
      return new Map(
        keys
          .filter((k) => db.settings.has(k))
          .map((k) => [k, db.settings.get(k)]),
      );
    },
    async putSetting(key, value, sealed) {
      db.settings.set(key, { value, sealed });
    },
  };
  // Entra's people and grants: never reached under single sign-on.
  const unreachable = new Proxy(
    {},
    {
      get: (_, name) => () => {
        throw new Error(`unexpected ${String(name)}`);
      },
    },
  );
  return {
    db,
    read: (fn) => fn({ setup }),
    // A failed transaction leaves nothing behind, as in PostgreSQL.
    transaction: async (fn) => {
      const saved = {
        ...db,
        row: db.row && { ...db.row },
        settings: new Map(db.settings),
      };
      try {
        return await fn({
          setup,
          subjects: unreachable,
          administration: unreachable,
          audit: unreachable,
        });
      } catch (error) {
        Object.assign(db, saved);
        throw error;
      }
    },
  };
}

/**
 * A setup service whose test sign-in signs in a tester at any provider.
 * `hashPassword` replaces the service's default hasher (the engine's) when
 * given; `writeOwner` also writes the owner where a test needs it.
 */
export async function ssoSetup({ hashPassword, writeOwner } = {}) {
  const store = completionStore({ writeOwner });
  const logs = [];
  let state = null;
  const service = createSetupService({
    store,
    setup: { publicOrigin: ORIGIN, environment: {} },
    keys: keyring(),
    logger: (entry) => logs.push(entry),
    ...(hashPassword ? { hashPassword } : {}),
    probes: {
      async beginSignIn() {
        state = randomBytes(16).toString("base64url");
        return {
          start: {
            authorizationUrl: `https://login.example.org/authorize?state=${state}`,
            state,
            nonce: "nonce",
            pkceVerifier: "verifier",
          },
        };
      },
      async completeSignIn(attempt) {
        return {
          kind: "success",
          message: "Sign-in works.",
          identity: {
            issuer: attempt.connection.sso.issuer,
            subject: "tester-1",
            tenantId: null,
            objectId: null,
            name: "Tess Tester",
            email: "tess@corp.example",
          },
        };
      },
    },
  });
  await service.issueToken();
  const session = await service.exchangeToken(
    logs.findLast((e) => e.event === "setup-token").token,
  );
  await service.saveOrganization(session, {
    name: "Example Org",
    shortName: "EX",
  });
  /** One passed test sign-in of `draft`, started and finished. */
  const passTest = async (draft) => {
    const begun = await service.beginSignInTest(session, draft);
    assert.ok(begun?.binding, JSON.stringify(begun));
    const done = await service.completeSignInTest({
      path: SIGN_IN_PROVIDERS["enterprise-sso"].callbackPath,
      search: `?code=code-1&state=${state}`,
      binding: begun.binding,
    });
    assert.equal(done.result.kind, "success", done.result.message);
  };
  const finish = (administrator) =>
    service.completeSetup(session, {
      requestId: "r1",
      ...(administrator ? { administrator } : {}),
    });
  return { store, service, session, passTest, finish, logs };
}
