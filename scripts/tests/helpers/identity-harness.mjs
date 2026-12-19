import {
  generateKeyPairSync,
  createSign,
  randomUUID,
  createHash,
} from "node:crypto";
import * as oidc from "openid-client";
import { validateIdentityConfig } from "../../../server/managed/identity-config.mjs";
import { createEntraIdentity } from "../../../server/managed/identity.mjs";
import { createEntraDirectory } from "../../../server/managed/directory.mjs";
import { eligibilityValues } from "../../../server/managed/repositories/identity.mjs";
import { StoreError } from "../../../server/managed/store-errors.mjs";

export const tenantId = "11111111-1111-4111-8111-111111111111";
export const objectId = "22222222-2222-4222-8222-222222222222";
export const groupId = "33333333-3333-4333-8333-333333333333";
export const configInput = {
  tenantId,
  clientId: "44444444-4444-4444-8444-444444444444",
  clientSecret: "test-only-secret",
  origin: "https://atlas.example.test",
  callbackUrl: "https://atlas.example.test/api/auth/callback",
  eligibilityGroupIds: [groupId],
  membershipMode: "transitive",
  readinessObjectId: objectId,
  absoluteSessionMs: 600000,
  idleSessionMs: 60000,
  evidenceMaxAgeMs: 10000,
  attemptTtlMs: 60000,
  networkTimeoutMs: 1000,
  maxGraphPages: 5,
  maxGraphResults: 50,
  maxGraphResponseBytes: 10000,
  // Every request asks the directory unless a test turns reuse on.
  sessionEvidenceReuseMs: 0,
};
const digest = (value) => createHash("sha256").update(value).digest("hex");
const json = (value) =>
  new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });

// Mirrors the PostgreSQL row shape of the last successful eligibility check.
// The PostgreSQL repository's own check runs first, so a group list it would
// refuse (unsorted, duplicated, not UUIDs) is refused here too (DG-399).
const persistedEligibility = (eligibility) =>
  eligibility
    ? (eligibilityValues(eligibility),
      {
        eligibilityCheckedAt: new Date(+eligibility.checkedAt).toISOString(),
        eligibilityIdentityVersion: eligibility.identityVersion,
        eligibilityGroupIds: [...eligibility.groupIds],
      })
    : {
        eligibilityCheckedAt: null,
        eligibilityIdentityVersion: null,
        eligibilityGroupIds: null,
      };
// Deterministic repositories model shared storage contracts only. PostgreSQL
// transaction/locking/durability evidence belongs to test-managed-db.mjs.
export function memoryStore(clock) {
  const state = {
    attempts: new Map(),
    sessions: new Map(),
    subjects: new Map(),
    // DG-400 S2: subject IDs the identity provider's SCIM client deactivated.
    directoryBlocks: new Set(),
    fail: false,
    commits: 0,
  };
  function tx(write) {
    return {
      loginAttempts: {
        create: async (row) => {
          if (!write) throw Error();
          state.attempts.set(row.stateHash, row);
        },
        consume: async ({ stateHash, bindingHash, now }) => {
          const row = state.attempts.get(stateHash);
          if (!row || row.bindingHash !== bindingHash || +row.expiresAt <= +now)
            return null;
          state.attempts.delete(stateHash);
          return row;
        },
      },
      directoryBlocks: {
        blocked: async (subjectId) => state.directoryBlocks.has(subjectId),
      },
      subjects: {
        upsert: async ({
          identityProvider = "entra",
          externalSubject = null,
          ...row
        }) => {
          let previous = [...state.subjects.values()].find(
            (item) => item.objectId === row.objectId,
          );
          // The subject key of schema 103 as PostgreSQL holds it: a new row
          // whose (tenant, provider, external subject or object ID) another
          // row already has is refused (subjects_provider_subject); a known
          // row keeps the provider and external subject it was created with.
          const key = (item) =>
            `${item.tenantId}\n${item.identityProvider ?? "entra"}\n${item.externalSubject ?? item.objectId}`;
          if (
            !previous &&
            [...state.subjects.values()].some(
              (item) =>
                key(item) ===
                key({ ...row, identityProvider, externalSubject }),
            )
          )
            throw new StoreError("conflict");
          previous = {
            ...row,
            identityProvider: previous
              ? (previous.identityProvider ?? "entra")
              : identityProvider,
            externalSubject: previous
              ? (previous.externalSubject ?? null)
              : externalSubject,
            eligibilityRevokedAt: previous?.eligibilityRevokedAt ?? null,
            // An Atlas suspension (schema 9) survives a sign-in's upsert.
            ...(previous?.suspendedAt != null
              ? { suspendedAt: previous.suspendedAt }
              : {}),
            id: previous?.id ?? randomUUID(),
          };
          state.subjects.set(previous.id, previous);
          return previous;
        },
        get: async (id) => state.subjects.get(id),
        find: async ({ tenantId, objectId }) =>
          [...state.subjects.values()].find(
            (item) => item.tenantId === tenantId && item.objectId === objectId,
          ) ?? null,
      },
      sessions: {
        create: async ({ eligibility, ...row }) => {
          if (!write) throw Error();
          const session = {
            ...row,
            ...persistedEligibility(eligibility),
            id: randomUUID(),
            version: "1",
          };
          state.sessions.set(session.id, session);
          return session;
        },
        findValid: async ({ tokenHash, now }) =>
          [...state.sessions.values()].find(
            (row) =>
              row.tokenHash === tokenHash &&
              !row.revokedAt &&
              +row.absoluteExpiresAt > +now &&
              +row.idleExpiresAt > +now,
          ) ?? null,
        getValid: async ({ id, version, now }) => {
          const row = state.sessions.get(id);
          return row &&
            row.version === version &&
            !row.revokedAt &&
            +row.absoluteExpiresAt > +now &&
            +row.idleExpiresAt > +now
            ? row
            : null;
        },
        revoke: async ({ id, now }) => {
          const row = state.sessions.get(id);
          row.revokedAt = now;
          row.version = String(+row.version + 1);
          return row;
        },
        revokeSubject: async ({ subjectId, now }) => {
          if (!write) throw Error();
          const subject = state.subjects.get(subjectId);
          if (subject)
            subject.eligibilityRevokedAt = new Date(
              Math.max(
                +now,
                subject.eligibilityRevokedAt
                  ? Date.parse(subject.eligibilityRevokedAt)
                  : -Infinity,
              ),
            ).toISOString();
          let count = 0;
          for (const row of state.sessions.values())
            if (row.subjectId === subjectId && !row.revokedAt) {
              row.revokedAt = now;
              row.version = String(+row.version + 1);
              count++;
            }
          return count;
        },
        // The repository's administrative end of every session (forced
        // sign-out, DG-398's password reset): no loss of eligibility recorded.
        revokeAll: async ({ subjectId, now }) => {
          if (!write) throw Error();
          let count = 0;
          for (const row of state.sessions.values())
            if (row.subjectId === subjectId && !row.revokedAt) {
              row.revokedAt = now;
              row.version = String(+row.version + 1);
              count++;
            }
          return count;
        },
        touch: async ({ id, version, idleExpiresAt, now, eligibility }) => {
          const row = state.sessions.get(id);
          if (
            !row ||
            row.revokedAt ||
            row.version !== version ||
            +row.idleExpiresAt <= +now ||
            +row.absoluteExpiresAt <= +now
          )
            return null;
          const revokedAt = state.subjects.get(
            row.subjectId,
          )?.eligibilityRevokedAt;
          if (
            eligibility &&
            revokedAt &&
            Date.parse(revokedAt) >= +eligibility.checkedAt
          )
            return null;
          row.idleExpiresAt = new Date(
            Math.min(+idleExpiresAt, +row.absoluteExpiresAt),
          );
          // Same monotonic rule as PostgreSQL: an older check never wins.
          if (
            eligibility &&
            (row.eligibilityCheckedAt == null ||
              +eligibility.checkedAt >= Date.parse(row.eligibilityCheckedAt))
          )
            Object.assign(row, persistedEligibility(eligibility));
          return row;
        },
      },
    };
  }
  return {
    state,
    ready: async () => !state.fail,
    read: async (fn) => {
      if (state.fail) throw Error("test storage outage");
      return fn(tx(false));
    },
    transaction: async (fn) => {
      if (state.fail) throw Error("test storage outage");
      const result = await fn(tx(true));
      state.commits++;
      return result;
    },
    clock,
  };
}

// `vault`: a held-token vault for the delegated directory (held-token-vault.mjs
// shape); two harnesses sharing one stand for a restart or another replica.
export function identityHarness({
  input = {},
  store: sharedStore,
  vault,
  logger,
} = {}) {
  let now = Date.now();
  const clock = () => now;
  const config = validateIdentityConfig({ ...configInput, ...input });
  const store = sharedStore ?? memoryStore(clock);
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const alternate = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = {
    ...publicKey.export({ format: "jwk" }),
    kid: "key1",
    alg: "RS256",
    use: "sig",
  };
  const controls = {
    claims: {},
    badSignature: false,
    algorithm: "RS256",
    tokenFailure: false,
    user: {
      id: objectId,
      userType: "Member",
      accountEnabled: true,
      displayName: "Test employee",
    },
    pages: [
      { value: [{ id: groupId, "@odata.type": "#microsoft.graph.group" }] },
    ],
    pageFailure: 0,
    exchanges: 0,
    graphReads: 0,
    expectedCommit: 0,
  };
  const codes = new Map();
  const server = {
    issuer: config.issuer,
    authorization_endpoint: `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/authorize`,
    token_endpoint: `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
    jwks_uri: "https://login.microsoftonline.com/common/discovery/v2.0/keys",
    response_types_supported: ["code"],
    id_token_signing_alg_values_supported: ["RS256"],
    token_endpoint_auth_methods_supported: ["client_secret_post"],
  };
  const fetch = async (url, options = {}) => {
    const target = new URL(url);
    if (target.pathname.endsWith("/.well-known/openid-configuration"))
      return json({ ...server, ...controls.metadataOverrides });
    if (target.pathname.endsWith("/keys")) return json({ keys: [jwk] });
    if (target.pathname.endsWith("/token")) {
      const body = new URLSearchParams(options.body);
      if (body.get("grant_type") === "client_credentials")
        return json({
          access_token: "graph-application-token",
          token_type: "Bearer",
          expires_in: 300,
        });
      // Delegated access refreshes a person's held Graph token.
      if (body.get("grant_type") === "refresh_token") {
        controls.refreshes = (controls.refreshes ?? 0) + 1;
        controls.refreshTokens = [
          ...(controls.refreshTokens ?? []),
          body.get("refresh_token"),
        ];
        if (controls.refreshNetworkFailure)
          throw new TypeError("isolated provider unavailable");
        // The invitation email's separate Mail.Send grant (owner decision
        // 2026-10-11): `controls.mailRefreshFailure` is Entra's OAuth error
        // for it (for example missing consent, AADSTS65001); `mailScope`
        // the scope Entra reports.
        const scope = body.get("scope");
        controls.refreshScopes = [...(controls.refreshScopes ?? []), scope];
        if (scope?.includes("Mail.Send"))
          return controls.mailRefreshFailure
            ? new Response(JSON.stringify(controls.mailRefreshFailure), {
                status: 400,
                headers: { "content-type": "application/json" },
              })
            : json({
                access_token: `mail-access-token-${controls.refreshes}`,
                refresh_token: `mail-refresh-token-${controls.refreshes}`,
                token_type: "Bearer",
                expires_in: 300,
                scope:
                  controls.mailScope ?? "https://graph.microsoft.com/Mail.Send",
              });
        // Colleague profiles' separate User.ReadBasic.All grant:
        // `controls.profilesRefreshFailure` and `profilesScope` likewise.
        if (scope?.includes("User.ReadBasic.All"))
          return controls.profilesRefreshFailure
            ? new Response(JSON.stringify(controls.profilesRefreshFailure), {
                status: 400,
                headers: { "content-type": "application/json" },
              })
            : json({
                access_token: `profiles-access-token-${controls.refreshes}`,
                refresh_token: `profiles-refresh-token-${controls.refreshes}`,
                token_type: "Bearer",
                expires_in: 300,
                scope:
                  controls.profilesScope ??
                  "https://graph.microsoft.com/User.ReadBasic.All",
              });
        return controls.refreshFailure
          ? new Response(JSON.stringify({ error: "invalid_grant" }), {
              status: 400,
              headers: { "content-type": "application/json" },
            })
          : json({
              access_token: `refreshed-access-token-${controls.refreshes}`,
              refresh_token: `rotated-refresh-token-${controls.refreshes}`,
              token_type: "Bearer",
              expires_in: 300,
            });
      }
      controls.exchanges++;
      if (controls.networkFailure)
        throw new TypeError("isolated provider unavailable");
      if (controls.beforeExchange) await controls.beforeExchange();
      if (store.state.commits <= controls.expectedCommit)
        throw Error("attempt was not committed");
      const entry = codes.get(body.get("code"));
      codes.delete(body.get("code"));
      if (
        !entry ||
        controls.tokenFailure ||
        (await oidc.calculatePKCECodeChallenge(
          body.get("code_verifier") ?? "",
        )) !== entry.challenge
      )
        return new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      const claims = {
        iss: config.issuer,
        sub: objectId,
        aud: config.clientId,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 300,
        nonce: entry.nonce,
        tid: tenantId,
        oid: objectId,
        ...controls.claims,
      };
      const header = Buffer.from(
        JSON.stringify({
          alg: controls.algorithm,
          kid: controls.kid ?? "key1",
        }),
      ).toString("base64url");
      const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
      const signature = createSign("RSA-SHA256")
        .update(`${header}.${payload}`)
        .sign(controls.badSignature ? alternate.privateKey : privateKey)
        .toString("base64url");
      return json({
        id_token: `${header}.${payload}.${signature}`,
        access_token: "never-browser-access-token",
        token_type: "Bearer",
        expires_in: 300,
        ...controls.tokenExtras,
      });
    }
    if (target.origin === "https://graph.microsoft.com") {
      controls.graphReads++;
      controls.onGraph?.(target, options);
      // The invitation email: `controls.sendMailStatus` (202 by default) or
      // `sendMailFailure` (a transport failure); `controls.sentMail` records
      // each request.
      if (target.pathname === "/v1.0/me/sendMail") {
        controls.sentMail = [
          ...(controls.sentMail ?? []),
          {
            method: options.method,
            headers: options.headers,
            redirect: options.redirect,
            body: JSON.parse(options.body),
          },
        ];
        if (controls.sendMailFailure)
          throw new TypeError("isolated provider unavailable");
        return new Response(
          controls.sendMailStatus && controls.sendMailStatus !== 202
            ? JSON.stringify({ error: { code: "ErrorAccessDenied" } })
            : null,
          { status: controls.sendMailStatus ?? 202 },
        );
      }
      // Delegated access: the signed-in person's own profile.
      if (target.pathname === "/v1.0/me")
        return controls.meStatus
          ? new Response("{}", { status: controls.meStatus })
          : json(controls.me ?? controls.user);
      // The person's own photo: `controls.photo.small` (240x240) and
      // `.original`, each image bytes or an HTTP status (404 by default).
      const photo = /^\/v1\.0\/me\/(photos\/240x240|photo)\/\$value$/.exec(
        target.pathname,
      );
      if (photo && controls.photo) {
        const answer =
          controls.photo[photo[1] === "photo" ? "original" : "small"];
        return Buffer.isBuffer(answer)
          ? new Response(answer, { headers: { "content-type": "image/jpeg" } })
          : new Response("{}", { status: answer ?? 404 });
      }
      if (target.pathname === "/v1.0/users" && controls.userList)
        return json(controls.userList);
      // Basic profiles of other people (delegated access).
      const other = /^\/v1\.0\/users\/([0-9a-f-]{36})$/.exec(target.pathname);
      if (other && controls.profiles?.[other[1]] !== undefined)
        return controls.profiles[other[1]] === 404
          ? new Response(
              JSON.stringify({ error: { code: "Request_ResourceNotFound" } }),
              { status: 404 },
            )
          : json(controls.profiles[other[1]]);
      if (target.pathname.endsWith(`/users/${objectId}`))
        return controls.userStatus
          ? new Response(JSON.stringify(controls.userBody ?? {}), {
              status: controls.userStatus,
            })
          : json(controls.user);
      // Atlas holds only User.Read.All: the targeted check would need
      // GroupMember.Read.All, so any use of it is a regression.
      if (target.pathname.endsWith("/checkMemberGroups"))
        throw Error("checkMemberGroups needs GroupMember.Read.All");
      const page = Number(target.searchParams.get("$skiptoken") ?? 0);
      if (page === controls.pageFailure - 1)
        return new Response("{}", { status: 503 });
      return json(controls.pages[page] ?? { value: [] });
    }
    throw Error("Unexpected test URL");
  };
  let client;
  const factory = async () => {
    client = await oidc.discovery(
      new URL(config.issuer),
      config.clientId,
      {
        client_secret: config.clientSecret,
        id_token_signed_response_alg: "RS256",
      },
      oidc.ClientSecretPost(config.clientSecret),
      { [oidc.customFetch]: fetch },
    );
    return client;
  };
  const directory = createEntraDirectory({
    config,
    getOidcConfiguration: async () => client ?? factory(),
    fetch,
    clock,
    ...(vault ? { vault } : {}),
  });
  const identity = createEntraIdentity({
    config,
    store,
    directory,
    clock,
    oidcConfigurationFactory: factory,
    ...(logger ? { logger } : {}),
  });
  async function begin(returnPath = "/") {
    const login = await identity.beginLogin({ returnPath });
    return callbackFor(login);
  }
  function callbackFor(login) {
    const authorization = new URL(login.authorizationUrl);
    const code = randomUUID();
    codes.set(code, {
      challenge: authorization.searchParams.get("code_challenge"),
      nonce: authorization.searchParams.get("nonce"),
    });
    controls.expectedCommit = store.state.commits;
    return {
      authorization,
      callbackUrl: `${config.callbackUrl}?code=${code}&state=${authorization.searchParams.get("state")}`,
      bindingToken: login.cookies[0].value,
      login,
    };
  }
  async function login() {
    const attempt = await begin();
    return identity.completeLogin(attempt);
  }
  return {
    identity,
    transport: fetch,
    callbackFor,
    config,
    store,
    directory,
    controls,
    begin,
    login,
    advance: (ms) => {
      now += ms;
    },
    // The harness's own clock, for tests that put two harnesses (two slots)
    // on one timeline: each starts at its own creation time.
    now: () => now,
    digest,
  };
}
