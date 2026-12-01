// DG-398 deliverable A: team sign-in by invitation and the self-service password reset, through
// the real Better Auth engine (better-auth, pinned) over its in-memory database adapter. No
// network and no database: the Atlas store's invitation rows are a fake with the repository's
// shape (the PostgreSQL run is scripts/integration/managed-better-auth.test.mjs), the mail port a
// recording fake with a system sender.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { memoryAdapter } from "better-auth/adapters/memory";
import { memoryStore } from "./helpers/identity-harness.mjs";
import { betterAuthInput } from "./helpers/better-auth-fake.mjs";
import { validateBetterAuthIdentityConfig } from "../../server/managed/identity-config.mjs";
import {
  betterAuthOptions,
  betterAuthRoutes,
  createBetterAuthEngine,
  createBetterAuthIdentity,
  createEmailInvitationAdmission,
  createEngineMessages,
  createPasswordResetSignOut,
  PASSWORD_RESET_REQUEST_ANSWER_MS,
} from "../../server/managed/identity-port/better-auth.mjs";
import { createMail, createNoMail } from "../../server/managed/mail.mjs";

const ORIGIN = "https://atlas.example.test";
const PREFIX = "/api/identity/better-auth";
const TENANT = "00000000-0000-4000-8000-000000000001";
const INVITER = "6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f";
const OWNER = { email: "owner@example.test", password: "owner-password-1" };
const RESET_SUBJECT = "Reset your Atlas password";
const VERIFY_SUBJECT = "Confirm your email address for Atlas";

const hashOf = (token) =>
  createHash("sha256").update(token, "utf8").digest("hex");
const newToken = () =>
  Buffer.from(randomUUID() + randomUUID())
    .toString("base64url")
    .slice(0, 43);

/**
 * The Atlas store as the admission sees it: open email invitations with the repository's
 * methods (openEmailInvitation, lockOpenEmailInvitation, consume), the subject record and the
 * audit. Every read and write is recorded so a test can show the token never reached them.
 */
function invitationStore() {
  const rows = [];
  const audit = [];
  const subjects = [];
  const tx = {
    administration: {
      async openEmailInvitation({ tenantId, id }) {
        assert.equal(tenantId, TENANT);
        const row = rows.find((r) => r.id === id && r.open);
        return row
          ? { id: row.id, email: row.email, tokenHash: row.tokenHash }
          : null;
      },
      async lockOpenEmailInvitation({ email }) {
        const row = rows.find((r) => r.email === email && r.open);
        return row
          ? {
              id: row.id,
              email: row.email,
              invitedBy: INVITER,
              invitedByName: "Gail Admin",
              invitedAt: new Date().toISOString(),
              tokenHash: row.tokenHash,
            }
          : null;
      },
      async lock() {
        return { adminVersion: 1 };
      },
      async invite() {
        return { version: 2 };
      },
      async consumeEmailInvitation({ id, consumedBy }) {
        const row = rows.find((r) => r.id === id);
        row.open = false;
        row.consumedBy = consumedBy;
      },
    },
    subjects: {
      async upsert(subject) {
        subjects.push(subject);
        return { id: randomUUID() };
      },
    },
    audit: {
      async append(entry) {
        audit.push(entry);
      },
    },
  };
  return {
    rows,
    audit,
    subjects,
    store: {
      read: (fn) => fn(tx),
      transaction: (fn) => fn(tx),
    },
    /** An open invitation; `token: null` is a row written before schema 116. */
    invite(email, { token = newToken() } = {}) {
      const id = randomUUID();
      rows.push({
        id,
        email,
        tokenHash: token === null ? null : hashOf(token),
        open: true,
      });
      return { id, token, link: `${id}.${token}` };
    },
  };
}

/** A mail port whose system sender records each message (mail.mjs's shape). */
function recordingMail() {
  const sent = [];
  return {
    sent,
    port: Object.freeze({
      adapter: "smtp",
      capabilities: Object.freeze({ sendAsPerson: false, sendAsSystem: true }),
      personMailbox: false,
      triggered: Object.freeze({
        kind: "system",
        able: true,
        single: true,
        bulk: true,
      }),
      bulk: true,
      async send(request) {
        sent.push(request);
        return { accepted: true, recipient: "someone@example.test" };
      },
      async ready() {
        return true;
      },
    }),
  };
}

function fakeRes() {
  return {
    status: 0,
    headers: {},
    body: "",
    headersSent: false,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    writeHead(status, headers) {
      this.status = status;
      this.headers = { ...this.headers, ...headers };
      this.headersSent = true;
    },
    end(body) {
      this.body = body ? String(body) : "";
    },
    destroy() {
      this.destroyed = true;
    },
  };
}

// The engine's rate-limit memory is module-global: each setup() is its own client address.
let setups = 0;

/**
 * The in-memory engine database, whose password-account writes fail while `faults.account` is
 * set (a failed engine write, inside a transaction or outside one).
 */
function faultyMemoryAdapter(db, faults) {
  const failing = (adapter) => ({
    ...adapter,
    async create(args) {
      if (args?.model === "account" && faults.account)
        throw new Error("account write failed");
      if (args?.model === "user" && faults.user) throw faults.user;
      return adapter.create(args);
    },
  });
  const factory = memoryAdapter(db);
  return (options) => {
    const adapter = factory(options);
    return {
      ...failing(adapter),
      transaction: (fn) => adapter.transaction((trx) => fn(failing(trx))),
    };
  };
}

async function setup({
  mail = null,
  owner = true,
  sso,
  defaultIdentity = false,
  // DG-509: more identity input (Google, email and password off).
  input = {},
} = {}) {
  setups += 1;
  const ownAddress = `203.0.113.${setups}`;
  const db = { user: [], session: [], account: [], verification: [] };
  // `revoke`: the Atlas store fails to end the person's sessions (DG-398 B).
  const faults = { account: false, user: null, revoke: false };
  // With `sso` the deployment admits by directory groups, not by invitation.
  const config = validateBetterAuthIdentityConfig(
    betterAuthInput({ ...(sso ? { sso } : {}), ...input }),
  );
  const invitations = invitationStore();
  const base = memoryStore(Date.now);
  // The person's personal API keys: the reset must leave them alone.
  const apiKeys = [];
  const store = {
    ...base,
    read: (fn) =>
      base.read((tx) =>
        fn({ ...tx, identityEngine: { endSessions: async () => 0 } }),
      ),
    transaction: (fn, options) =>
      base.transaction(
        (tx) =>
          fn({
            ...tx,
            identityEngine: { endSessions: async () => 0 },
            sessions: {
              ...tx.sessions,
              async revokeAll(input) {
                if (faults.revoke) throw new Error("the Atlas store is down");
                return tx.sessions.revokeAll(input);
              },
            },
            apiKeys: {
              async revokeAll({ subjectId }) {
                let count = 0;
                for (const key of apiKeys)
                  if (key.subjectId === subjectId && !key.revoked) {
                    key.revoked = true;
                    count += 1;
                  }
                return count;
              },
            },
          }),
        options,
      ),
  };
  const load = { adapter: async () => faultyMemoryAdapter(db, faults) };
  let engine;
  // `defaultIdentity`: createBetterAuthIdentity wires the engine itself (its test-only factory
  // seam adds only the in-memory database); otherwise the engine is assembled here.
  const identity = defaultIdentity
    ? createBetterAuthIdentity({
        config,
        store,
        readinessCacheMs: 0,
        engineFactory: (options) =>
          (engine = createBetterAuthEngine({ ...options, load })),
      })
    : createBetterAuthIdentity({
        config,
        store,
        readinessCacheMs: 0,
        engine: (engine = createBetterAuthEngine({
          config,
          load,
          admission: createEmailInvitationAdmission({
            store: invitations.store,
            tenantId: TENANT,
          }),
          signOut: createPasswordResetSignOut({
            store,
            tenantId: config.tenantId,
          }),
        })),
      });
  if (mail) identity.attachMail(mail);
  const ownerAccount = owner
    ? await engine.createOwnerAccount({ ...OWNER, name: "Olivia Owner" })
    : null;
  async function call(
    method,
    path,
    { body, origin = ORIGIN, address = ownAddress, cookie } = {},
  ) {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const headers = {
      ...(origin ? { origin: [origin] } : {}),
      ...(cookie ? { cookie: [cookie] } : {}),
      ...(text ? { "content-type": ["application/json"] } : {}),
    };
    const req = Object.assign(
      (async function* () {
        if (text) yield Buffer.from(text);
      })(),
      {
        method,
        url: path,
        headers: Object.fromEntries(
          Object.entries(headers).map(([k, v]) => [k, v[0]]),
        ),
        headersDistinct: headers,
        socket: { remoteAddress: address },
      },
    );
    const res = fakeRes();
    await betterAuthRoutes.handle({ req, res, identity, requestId: "req-1" });
    return res;
  }
  const signIn = (email, password, options) =>
    call("POST", `${PREFIX}/sign-in/email`, {
      body: { email, password },
      ...options,
    });
  /** One password sign-in from Atlas's login start to the Atlas session. */
  async function atlasSession(email, password) {
    const login = await identity.beginLogin({ returnPath: "/" });
    const state = new URL(login.authorizationUrl).searchParams.get("state");
    const bindingToken = login.cookies[0].value;
    const engineAnswer = await signIn(email, password);
    assert.equal(engineAnswer.status, 200, engineAnswer.body);
    const engineCookies = []
      .concat(engineAnswer.headers["Set-Cookie"] ?? [])
      .map((line) => line.split(";")[0]);
    const bridged = await call("GET", `${PREFIX}/bridge?state=${state}`, {
      cookie: [...engineCookies, `__Host-atlas_login=${bindingToken}`].join(
        "; ",
      ),
    });
    assert.equal(bridged.status, 303, bridged.body);
    const result = await identity.completeLogin({
      callbackUrl: bridged.headers.Location,
      bindingToken,
    });
    return result.cookies[0].value;
  }
  return {
    db,
    faults,
    base,
    apiKeys,
    config,
    engine,
    identity,
    invitations,
    call,
    signIn,
    atlasSession,
    ownerAccount,
  };
}

const accept = (f, body, options) =>
  f.call("POST", `${PREFIX}/invitation/accept`, { body, ...options });
const code = (res) => JSON.parse(res.body).code;
const credentialOf = (f, userId) =>
  f.db.account.find(
    (a) => a.userId === userId && a.providerId === "credential",
  );

// --- Criterion 7 (contract D): the invitation form admits the right person -------------------

test("invitation: the invited person accepts the link, chooses a password, is verified and signs in; the token stays out of the audit", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const invited = f.invitations.invite("ivy.invited@example.test");
  const answer = await accept(f, {
    invitation: invited.link,
    password: "ivy-password-12",
    name: "Ivy Invited",
  });
  assert.equal(answer.status, 200, answer.body);
  assert.deepEqual(JSON.parse(answer.body), {
    email: "ivy.invited@example.test",
  });
  assert.equal(answer.headers["Cache-Control"], "no-store");
  const user = f.db.user.find((u) => u.email === "ivy.invited@example.test");
  assert.ok(user);
  assert.equal(user.emailVerified, true, "accepting verifies the address");
  assert.equal(user.name, "Ivy Invited");
  assert.notEqual(user.atlasOwner, true);
  assert.ok(credentialOf(f, user.id)?.password, "a password account");
  // The Atlas admission: the person is recorded under the engine user's ID, the invitation
  // consumed, the acceptance audited without the token or its hash.
  assert.equal(f.invitations.rows[0].open, false);
  assert.deepEqual(
    f.invitations.subjects.map((s) => s.objectId),
    [user.id],
  );
  assert.equal(f.invitations.audit.length, 1);
  const audited = JSON.stringify(f.invitations.audit);
  assert.ok(!audited.includes(invited.token));
  assert.ok(!audited.includes(hashOf(invited.token)));
  assert.match(audited, /admin\.email-invitation\.accept/);
  // The password signs in (the fixed `{}`).
  const signedIn = await f.signIn(
    "ivy.invited@example.test",
    "ivy-password-12",
  );
  assert.equal(signedIn.status, 200, signedIn.body);
  assert.equal(signedIn.body, "{}");
  // The link works once.
  const again = await accept(f, {
    invitation: invited.link,
    password: "ivy-password-34",
  });
  assert.equal(again.status, 400);
  assert.equal(code(again), "invitation-invalid");
});

test("invitation: when the password account cannot be written, no engine user remains, the invitation is not consumed and the link still works", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const invited = f.invitations.invite("ines@example.test");
  f.faults.account = true;
  const failed = await accept(f, {
    invitation: invited.link,
    password: "ines-password-12",
  });
  assert.ok(failed.status >= 500, `${failed.status} ${failed.body}`);
  assert.equal(typeof code(failed), "string", "an Atlas error body");
  assert.deepEqual(
    f.db.user.map((u) => u.email),
    [OWNER.email],
  );
  assert.equal(f.db.account.length, 1, "only the owner's password account");
  assert.equal(f.invitations.rows[0].open, true, "not consumed");
  assert.deepEqual(f.invitations.subjects, []);
  assert.deepEqual(f.invitations.audit, []);
  f.faults.account = false;
  const accepted = await accept(f, {
    invitation: invited.link,
    password: "ines-password-12",
  });
  assert.equal(accepted.status, 200, accepted.body);
  assert.equal(f.invitations.rows[0].open, false);
  assert.equal(
    (await f.signIn("ines@example.test", "ines-password-12")).status,
    200,
  );
});

test("invitation: the admission checks the link again under its lock; a mismatched invitation ID or token hash consumes nothing", async () => {
  const invitations = invitationStore();
  const admission = createEmailInvitationAdmission({
    store: invitations.store,
    tenantId: TENANT,
  });
  const open = invitations.invite("lena@example.test");
  const other = invitations.invite("mia@example.test");
  const person = {
    id: randomUUID(),
    email: "lena@example.test",
    name: "Lena",
  };
  for (const [mismatch, why] of [
    [{ invitationId: other.id, tokenHash: hashOf(open.token) }, "another ID"],
    [{ invitationId: open.id, tokenHash: hashOf(other.token) }, "another hash"],
    [{ invitationId: open.id, tokenHash: hashOf(newToken()) }, "a wrong hash"],
    [{ invitationId: open.id, tokenHash: null }, "no hash"],
  ])
    assert.equal(await admission.admit({ ...person, ...mismatch }), false, why);
  assert.deepEqual(
    invitations.rows.map((r) => r.open),
    [true, true],
  );
  assert.deepEqual(invitations.subjects, []);
  assert.deepEqual(invitations.audit, []);
  assert.equal(
    await admission.admit({
      ...person,
      invitationId: open.id,
      tokenHash: hashOf(open.token),
    }),
    true,
  );
  assert.equal(invitations.rows[0].open, false);
});

test("invitation: when the deployment does not admit by invitation, the accept route is 404 and creates nobody", async (t) => {
  // The engine never starts here (no owner, no engine route), so the single sign-on issuer
  // is never contacted.
  const f = await setup({
    owner: false,
    sso: {
      issuer: "https://idp.example",
      clientId: "atlas-sso-test",
      clientSecret: "sso-secret",
      admissionGroups: ["atlas-users"],
      administratorGroups: ["atlas-admins"],
    },
  });
  t.after(() => f.engine.close());
  assert.equal(f.config.admissionPolicy, "directory-groups");
  const invited = f.invitations.invite("nina@example.test");
  const answer = await accept(f, {
    invitation: invited.link,
    password: "nina-password-12",
  });
  assert.equal(answer.status, 404, answer.body);
  assert.equal(code(answer), "not-found");
  assert.deepEqual(f.db.user, []);
  assert.equal(f.invitations.rows[0].open, true);
});

test("invitation: two acceptances racing for one address: the loser's insert meets the unique address and answers 409, never a server error", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const invited = f.invitations.invite("rita@example.test");
  // The other acceptance committed between this one's check and its insert.
  f.faults.user = Object.assign(new Error("duplicate key value"), {
    code: "23505",
  });
  const lost = await accept(f, {
    invitation: invited.link,
    password: "rita-password-12",
  });
  assert.equal(lost.status, 409, lost.body);
  assert.equal(code(lost), "conflict");
  assert.equal(f.invitations.rows[0].open, true);
  // Any other failure is still a server error.
  f.faults.user = new Error("connection lost");
  assert.ok(
    (
      await accept(f, {
        invitation: invited.link,
        password: "rita-password-12",
      })
    ).status >= 500,
  );
});

// --- ... and refuses the wrong one ------------------------------------------------------------

test("invitation: a wrong, cancelled, unknown or pre-116 link, a mismatched ID and a bad body are refused, never a server error, and create nobody", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const open = f.invitations.invite("pat@example.test");
  const other = f.invitations.invite("quinn@example.test");
  const cancelled = f.invitations.invite("rae@example.test");
  f.invitations.rows.find((r) => r.id === cancelled.id).open = false;
  const legacy = f.invitations.invite("sam@example.test", { token: null });
  const refusals = [
    [`${open.id}.${newToken()}`, "wrong token"],
    [`${open.id}.${other.token}`, "another invitation's token"],
    [`${other.id}.${open.token}`, "another invitation's ID"],
    [cancelled.link, "cancelled"],
    [`${randomUUID()}.${open.token}`, "unknown ID"],
    [`${legacy.id}.${newToken()}`, "stored before 116, no hash"],
  ];
  for (const [invitation, why] of refusals) {
    const answer = await accept(f, { invitation, password: "a-password-123" });
    assert.equal(answer.status, 400, why);
    assert.equal(code(answer), "invitation-invalid", why);
  }
  for (const [body, why] of [
    [{ invitation: open.link }, "no password"],
    [{ invitation: open.link, password: "short" }, "short password"],
    [{ invitation: open.link, password: "x".repeat(129) }, "long password"],
    [{ invitation: "not-a-link", password: "a-password-123" }, "no link"],
    [
      { invitation: open.link, password: "a-password-123", email: "x@y.z" },
      "extra key",
    ],
    [
      { invitation: open.link, password: "a-password-123", name: "a\nb" },
      "control character",
    ],
  ]) {
    const answer = await accept(f, body);
    assert.equal(answer.status, 400, why);
    assert.equal(code(answer), "invalid-request", why);
  }
  const crossSite = await accept(
    f,
    { invitation: open.link, password: "a-password-123" },
    { origin: "https://evil.example" },
  );
  assert.equal(crossSite.status, 403);
  // Nobody but the owner exists; every open invitation is still open.
  assert.deepEqual(
    f.db.user.map((u) => u.email),
    [OWNER.email],
  );
  assert.deepEqual(
    f.invitations.rows.filter((r) => r.open).map((r) => r.email),
    ["pat@example.test", "quinn@example.test", "sam@example.test"],
  );
  assert.equal(f.invitations.audit.length, 0);
});

test("invitation: an address that already has an account is 409; an uninvited person cannot sign in or get a password account", async (t) => {
  const f = await setup();
  t.after(() => f.engine.close());
  const owner = f.invitations.invite(OWNER.email);
  const taken = await accept(f, {
    invitation: owner.link,
    password: "a-password-123",
  });
  assert.equal(taken.status, 409, taken.body);
  assert.equal(code(taken), "conflict");
  assert.equal(f.invitations.rows[0].open, true);
  const uninvited = await f.signIn("uma@example.test", "a-password-123");
  assert.notEqual(uninvited.status, 200);
  // Nothing but the owner and the owner's password account exists.
  assert.equal(f.db.user.length, 1);
  assert.equal(f.db.account.length, 1);
});

// --- Criterion 4 of contract E mail: the reset goes through the port and the design ----------

test("reset: a password account gets one email from the system sender in the Atlas design; the link resets once, within 30 minutes, and ends engine sessions", async (t) => {
  const mail = recordingMail();
  const f = await setup({ mail: mail.port });
  t.after(() => f.engine.close());
  const methods = await f.call("GET", `${PREFIX}/methods`);
  assert.deepEqual(JSON.parse(methods.body), {
    google: false,
    passkey: true,
    password: true,
    passwordReset: true,
    sso: null,
  });
  const before = Date.now();
  const asked = await f.call("POST", `${PREFIX}/request-password-reset`, {
    body: { email: OWNER.email },
  });
  assert.equal(asked.status, 200, asked.body);
  assert.equal(asked.body, "{}");
  assert.equal(mail.sent.length, 1);
  const [sent] = mail.sent;
  assert.deepEqual(sent.from, { kind: "system" });
  assert.deepEqual(sent.to, { objectId: f.ownerAccount.id });
  assert.equal(sent.subject, RESET_SUBJECT);
  assert.ok(sent.html.startsWith("<!doctype html>"));
  assert.ok(sent.text.includes("30 minutes"));
  assert.ok(sent.html.includes(RESET_SUBJECT), "the design's headline");
  const link =
    /https:\/\/atlas\.example\.test\/sign-in#reset=([A-Za-z0-9_-]+)/.exec(
      sent.html,
    );
  assert.ok(link, "the link is Atlas's sign-in page on the origin");
  const token = link[1];
  const row = f.db.verification.find(
    (v) => v.identifier === `reset-password:${token}`,
  );
  assert.ok(row);
  const lifetime = new Date(row.expiresAt).getTime() - before;
  assert.ok(lifetime > 1790000 && lifetime <= 1801000, String(lifetime));
  // A signed-in engine session ends with the reset.
  assert.equal((await f.signIn(OWNER.email, OWNER.password)).status, 200);
  assert.equal(f.db.session.length, 1);
  const reset = await f.call("POST", `${PREFIX}/reset-password`, {
    body: { token, newPassword: "owner-password-2" },
  });
  assert.equal(reset.status, 200, reset.body);
  assert.equal(reset.body, "{}");
  assert.equal(f.db.session.length, 0);
  assert.notEqual((await f.signIn(OWNER.email, OWNER.password)).status, 200);
  assert.equal((await f.signIn(OWNER.email, "owner-password-2")).status, 200);
  // Single use: the same link again is one fixed 400, never the engine's text.
  const reused = await f.call("POST", `${PREFIX}/reset-password`, {
    body: { token, newPassword: "owner-password-3" },
  });
  assert.equal(reused.status, 400);
  assert.equal(code(reused), "invalid-request");
  assert.deepEqual(Object.keys(JSON.parse(reused.body)).sort(), [
    "code",
    "error",
    "requestId",
  ]);
});

test("reset: a completed reset signs the person out of Atlas in every browser and leaves the personal API keys working (owner decision 2026-11-30)", async (t) => {
  const mail = recordingMail();
  const f = await setup({ mail: mail.port });
  t.after(() => f.engine.close());
  const first = await f.atlasSession(OWNER.email, OWNER.password);
  const second = await f.atlasSession(OWNER.email, OWNER.password);
  for (const sessionToken of [first, second])
    assert.ok(await f.identity.authenticate({ sessionToken }));
  const subject = [...f.base.state.subjects.values()].find(
    (s) => s.objectId === f.ownerAccount.id.toLowerCase(),
  );
  assert.ok(subject, "the bridge recorded the person");
  f.apiKeys.push({ subjectId: subject.id, revoked: false });
  const asked = await f.call("POST", `${PREFIX}/request-password-reset`, {
    body: { email: OWNER.email },
  });
  assert.equal(asked.status, 200, asked.body);
  const token = /#reset=([A-Za-z0-9_-]+)/.exec(mail.sent[0].html)[1];
  // The email says exactly this and promises nothing about keys.
  assert.ok(
    mail.sent[0].html.includes(
      "it works once, for 30 minutes, and signs you out of Atlas in every browser.",
    ),
  );
  assert.ok(!/\bkeys?\b/i.test(mail.sent[0].text + mail.sent[0].html));
  const reset = await f.call("POST", `${PREFIX}/reset-password`, {
    body: { token, newPassword: "owner-password-2" },
  });
  assert.equal(reset.status, 200, reset.body);
  // Both Atlas browser sessions are refused now; the API key is untouched and no loss of
  // eligibility was recorded (the next sign-in works).
  for (const sessionToken of [first, second])
    await assert.rejects(
      f.identity.authenticate({ sessionToken }),
      (error) => error?.code === "authentication-required",
    );
  assert.deepEqual(f.apiKeys, [{ subjectId: subject.id, revoked: false }]);
  assert.equal(subject.eligibilityRevokedAt, null);
  const again = await f.atlasSession(OWNER.email, "owner-password-2");
  assert.ok(await f.identity.authenticate({ sessionToken: again }));
});

test("reset: the identity as composition builds it wires the sign-out; a reset revokes the Atlas sessions", async (t) => {
  const mail = recordingMail();
  const f = await setup({ mail: mail.port, defaultIdentity: true });
  t.after(() => f.engine.close());
  const session = await f.atlasSession(OWNER.email, OWNER.password);
  assert.ok(await f.identity.authenticate({ sessionToken: session }));
  await f.call("POST", `${PREFIX}/request-password-reset`, {
    body: { email: OWNER.email },
  });
  const token = /#reset=([A-Za-z0-9_-]+)/.exec(mail.sent[0].html)[1];
  const reset = await f.call("POST", `${PREFIX}/reset-password`, {
    body: { token, newPassword: "owner-password-2" },
  });
  assert.equal(reset.status, 200, reset.body);
  await assert.rejects(
    f.identity.authenticate({ sessionToken: session }),
    (error) => error?.code === "authentication-required",
  );
});

test("reset: the new password and the Atlas sign-out are one unit: a sign-out that fails keeps the old password, the Atlas sessions and the link, and answers a plain 503", async (t) => {
  const mail = recordingMail();
  const f = await setup({ mail: mail.port });
  t.after(() => f.engine.close());
  // An Atlas session, so the person has a subject and the sign-out has sessions to end.
  const session = await f.atlasSession(OWNER.email, OWNER.password);
  await f.call("POST", `${PREFIX}/request-password-reset`, {
    body: { email: OWNER.email },
  });
  const token = /#reset=([A-Za-z0-9_-]+)/.exec(mail.sent[0].html)[1];
  f.faults.revoke = true;
  const reset = await f.call("POST", `${PREFIX}/reset-password`, {
    body: { token, newPassword: "owner-password-2" },
  });
  assert.equal(reset.status, 503, reset.body);
  assert.equal(code(reset), "service-unavailable");
  assert.deepEqual(Object.keys(JSON.parse(reset.body)).sort(), [
    "code",
    "error",
    "requestId",
  ]);
  assert.ok(!reset.body.includes("store is down"), "no internals");
  // Nothing changed: the old password signs in, the new one does not, the Atlas session lives.
  assert.equal(
    (await f.signIn(OWNER.email, OWNER.password, { address: "198.51.100.1" }))
      .status,
    200,
  );
  assert.notEqual(
    (
      await f.signIn(OWNER.email, "owner-password-2", {
        address: "198.51.100.2",
      })
    ).status,
    200,
  );
  assert.ok(await f.identity.authenticate({ sessionToken: session }));
  // The link was not used up: with the store back, the same link resets and signs out.
  f.faults.revoke = false;
  const again = await f.call("POST", `${PREFIX}/reset-password`, {
    body: { token, newPassword: "owner-password-2" },
  });
  assert.equal(again.status, 200, again.body);
  await assert.rejects(
    f.identity.authenticate({ sessionToken: session }),
    (error) => error?.code === "authentication-required",
  );
  assert.equal(
    (
      await f.signIn(OWNER.email, "owner-password-2", {
        address: "198.51.100.3",
      })
    ).status,
    200,
  );
});

test("reset: the answer is the same for an unknown address and for a Google person, who gets no email, no token and never a password account", async (t) => {
  const mail = recordingMail();
  const f = await setup({ mail: mail.port });
  t.after(() => f.engine.close());
  const googleId = randomUUID();
  const now = new Date();
  f.db.user.push({
    id: googleId,
    email: "gina@example.test",
    name: "Gina",
    emailVerified: true,
    atlasOwner: false,
    createdAt: now,
    updatedAt: now,
  });
  f.db.account.push({
    id: randomUUID(),
    userId: googleId,
    providerId: "google",
    accountId: "google-sub-1",
    createdAt: now,
    updatedAt: now,
  });
  const answers = [];
  for (const email of [OWNER.email, "nobody@example.test", "gina@example.test"])
    answers.push(
      await f.call("POST", `${PREFIX}/request-password-reset`, {
        body: { email },
      }),
    );
  for (const answer of answers) {
    assert.equal(answer.status, 200);
    assert.equal(answer.body, "{}");
    assert.equal(answer.headers["Set-Cookie"], undefined);
  }
  assert.equal(mail.sent.length, 1, "only the password account");
  assert.deepEqual(mail.sent[0].to, { objectId: f.ownerAccount.id });
  assert.equal(
    f.db.verification.filter((v) => v.value === googleId).length,
    0,
    "no reset token for the Google person",
  );
  // Even a reset token planted for the Google person creates no password account.
  const planted = "planted-token-0123456789";
  f.db.verification.push({
    id: randomUUID(),
    identifier: `reset-password:${planted}`,
    value: googleId,
    expiresAt: new Date(Date.now() + 600000),
    createdAt: now,
    updatedAt: now,
  });
  await f.call("POST", `${PREFIX}/reset-password`, {
    body: { token: planted, newPassword: "gina-password-1" },
  });
  assert.equal(credentialOf(f, googleId), undefined);
  assert.notEqual(
    (await f.signIn("gina@example.test", "gina-password-1")).status,
    200,
  );
});

test("reset: the request answers no sooner than the fixed floor for every address, so its time does not tell which addresses have a password account (DG-398 B)", async (t) => {
  const mail = recordingMail();
  const f = await setup({ mail: mail.port });
  t.after(() => f.engine.close());
  assert.ok(PASSWORD_RESET_REQUEST_ANSWER_MS >= 500);
  // The owner (a password account, one token and one email) and an unknown address.
  for (const email of [OWNER.email, "nobody@example.test"]) {
    const started = performance.now();
    const answer = await f.call("POST", `${PREFIX}/request-password-reset`, {
      body: { email },
    });
    const took = performance.now() - started;
    assert.equal(answer.status, 200, answer.body);
    assert.equal(answer.body, "{}");
    // A timer may fire up to a millisecond early on some platforms.
    assert.ok(
      took >= PASSWORD_RESET_REQUEST_ANSWER_MS - 1,
      `${email}: ${Math.round(took)} ms`,
    );
  }
  assert.equal(mail.sent.length, 1, "only the password account");
});

test("logs: no invitation or reset token reaches a log line, on success or on failure, from Atlas or the engine (DG-398 B)", async (t) => {
  const lines = [];
  const methods = ["log", "info", "warn", "error", "debug"];
  const saved = methods.map((m) => console[m]);
  for (const m of methods)
    console[m] = (...args) =>
      lines.push(
        args
          .map((a) =>
            a instanceof Error
              ? `${a.stack}`
              : typeof a === "string"
                ? a
                : JSON.stringify(a),
          )
          .join(" "),
      );
  t.after(() => methods.forEach((m, i) => (console[m] = saved[i])));
  const mail = recordingMail();
  const f = await setup({ mail: mail.port });
  t.after(() => f.engine.close());
  // An invitation: a wrong token, then the right one, then the used one again.
  const invited = f.invitations.invite("lena@example.test");
  const wrong = `${invited.id}.${newToken()}`;
  for (const invitation of [wrong, invited.link, invited.link])
    await accept(f, { invitation, password: "lena-password-12" });
  // A reset that fails in the Atlas store (the engine logs that error), then one that works.
  await f.atlasSession(OWNER.email, OWNER.password);
  await f.call("POST", `${PREFIX}/request-password-reset`, {
    body: { email: OWNER.email },
  });
  const token = /#reset=([A-Za-z0-9_-]+)/.exec(mail.sent[0].html)[1];
  f.faults.revoke = true;
  assert.equal(
    (
      await f.call("POST", `${PREFIX}/reset-password`, {
        body: { token, newPassword: "owner-password-2" },
      })
    ).status,
    503,
  );
  f.faults.revoke = false;
  assert.equal(
    (
      await f.call("POST", `${PREFIX}/reset-password`, {
        body: { token, newPassword: "owner-password-2" },
      })
    ).status,
    200,
  );
  assert.ok(lines.length > 0, "the failure was logged");
  const logged = lines.join("\n");
  for (const secret of [
    invited.token,
    wrong.split(".")[1],
    token,
    "lena-password-12",
    "owner-password-2",
  ])
    assert.ok(!logged.includes(secret), "a token or password was logged");
});

test("reset: without a usable system sender there is no Forgot password, both routes are 404 and nothing is sent or stored", async (t) => {
  for (const mail of [
    null,
    createMail({ config: { adapter: "none" }, identityKind: "better-auth" }),
    createNoMail(),
  ]) {
    const f = await setup({ mail });
    t.after(() => f.engine.close());
    const methods = await f.call("GET", `${PREFIX}/methods`);
    assert.equal(JSON.parse(methods.body).passwordReset, false);
    for (const [path, body] of [
      ["request-password-reset", { email: OWNER.email }],
      [
        "reset-password",
        { token: "abcdefghijklmnopqrstuvwx", newPassword: "x".repeat(12) },
      ],
    ]) {
      const answer = await f.call("POST", `${PREFIX}/${path}`, { body });
      assert.equal(answer.status, 404, path);
      assert.equal(code(answer), "not-found");
    }
    assert.equal(f.db.verification.length, 0);
  }
});

test("reset: the engine's limiter allows three reset emails a minute per client address, then 429; a body with anything but the address is 400", async (t) => {
  const mail = recordingMail();
  const f = await setup({ mail: mail.port });
  t.after(() => f.engine.close());
  const statuses = [];
  for (let i = 0; i < 4; i += 1)
    statuses.push(
      (
        await f.call("POST", `${PREFIX}/request-password-reset`, {
          body: { email: "nobody@example.test" },
        })
      ).status,
    );
  assert.deepEqual(statuses, [200, 200, 200, 429]);
  // The refusal is Atlas's own managed Error, never the engine's text.
  const limited = await f.call("POST", `${PREFIX}/request-password-reset`, {
    body: { email: "nobody@example.test" },
  });
  assert.equal(limited.status, 429);
  assert.equal(code(limited), "capacity-exceeded");
  // Another client address is its own bucket.
  const elsewhere = await f.call("POST", `${PREFIX}/request-password-reset`, {
    body: { email: "nobody@example.test" },
    address: "192.0.2.77",
  });
  assert.equal(elsewhere.status, 200);
  for (const body of [
    { email: OWNER.email, redirectTo: "https://evil.example" },
    {},
    { email: 7 },
  ]) {
    const answer = await f.call("POST", `${PREFIX}/request-password-reset`, {
      body,
      address: "192.0.2.78",
    });
    assert.equal(answer.status, 400, JSON.stringify(body));
  }
  assert.equal(mail.sent.length, 0);
});

test("reset: the engine's limiter allows five reset attempts a minute per client address, then 429", async (t) => {
  const mail = recordingMail();
  const f = await setup({ mail: mail.port });
  t.after(() => f.engine.close());
  const statuses = [];
  for (let i = 0; i < 6; i += 1)
    statuses.push(
      (
        await f.call("POST", `${PREFIX}/reset-password`, {
          body: {
            token: `unknown-token-${i}-abcdefghijkl`,
            newPassword: "a-password-123",
          },
        })
      ).status,
    );
  assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429]);
  const limited = await f.call("POST", `${PREFIX}/reset-password`, {
    body: {
      token: "unknown-token-abcdefghijkl",
      newPassword: "a-password-123",
    },
  });
  assert.equal(code(limited), "capacity-exceeded");
  const elsewhere = await f.call("POST", `${PREFIX}/reset-password`, {
    body: {
      token: "unknown-token-abcdefghijkl",
      newPassword: "a-password-123",
    },
    address: "192.0.2.79",
  });
  assert.equal(elsewhere.status, 400);
});

// --- The engine's own callbacks, driven directly ---------------------------------------------

test("messages: the engine's sendVerificationEmail and sendResetPassword callbacks send through the port in the Atlas design, only from a system sender", async () => {
  const config = validateBetterAuthIdentityConfig(betterAuthInput());
  const mail = recordingMail();
  let port = mail.port;
  const messages = createEngineMessages({ config, mail: () => port });
  const options = betterAuthOptions(config, memoryAdapter({}), {
    passkey: () => ({ id: "passkey" }),
    messages,
  });
  const user = {
    id: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
    email: "vera@example.test",
  };
  await options.emailVerification.sendVerificationEmail({
    user,
    url: "https://engine.invalid/verify-email?token=abc",
    token: "verify-token-1",
  });
  await options.emailAndPassword.sendResetPassword({
    user,
    url: "https://engine.invalid/reset-password/reset-token-1",
    token: "reset-token-1",
  });
  assert.deepEqual(
    mail.sent.map((m) => [m.subject, m.from, m.to]),
    [
      [VERIFY_SUBJECT, { kind: "system" }, { objectId: user.id }],
      [RESET_SUBJECT, { kind: "system" }, { objectId: user.id }],
    ],
  );
  assert.ok(
    mail.sent[0].html.includes(`${ORIGIN}/sign-in#verify=verify-token-1`),
  );
  assert.ok(
    mail.sent[1].html.includes(`${ORIGIN}/sign-in#reset=reset-token-1`),
  );
  for (const sent of mail.sent) {
    assert.ok(sent.html.startsWith("<!doctype html>"));
    assert.ok(!sent.html.includes("engine.invalid"), "never the engine's URL");
    assert.ok(!/Microsoft/.test(sent.html), "not tied to Microsoft");
  }
  assert.equal(options.emailVerification.sendOnSignUp, false);
  assert.equal(options.emailVerification.sendOnSignIn, false);
  assert.equal(options.emailAndPassword.resetPasswordTokenExpiresIn, 1800);
  assert.equal(options.emailAndPassword.revokeSessionsOnPasswordReset, true);
  // A person mailbox (Entra) or no port sends nothing.
  port = {
    ...mail.port,
    triggered: { kind: "person", able: true, single: true },
  };
  await options.emailAndPassword.sendResetPassword({
    user,
    url: "x",
    token: "reset-token-2",
  });
  port = null;
  await options.emailVerification.sendVerificationEmail({
    user,
    url: "x",
    token: "verify-token-2",
  });
  assert.equal(mail.sent.length, 2);
  assert.equal(messages.available(), false);
});

// DG-509 (owner ruling 2026-12-01, option b): with email and password the
// owner's alone (no single sign-on, so Google is set up), "Forgot password?"
// answers everyone the same, but only the owner gets a reset email; and an
// invitation has no accept route, since the password it sets could not sign
// in.
const PASSWORD_OFF = {
  google: { clientId: "google-client", clientSecret: "google-secret" },
  emailPassword: false,
};

test("DG-509: with email and password the owner's alone, a reset email goes only to the owner; every address gets the same answer", async (t) => {
  const mail = recordingMail();
  const f = await setup({ mail: mail.port, input: PASSWORD_OFF });
  t.after(() => f.engine.close());
  const now = new Date();
  const id = randomUUID();
  f.db.user.push({
    id,
    name: "Pat Password",
    email: "pat@example.test",
    emailVerified: true,
    atlasOwner: false,
    createdAt: now,
    updatedAt: now,
  });
  f.db.account.push({
    id: randomUUID(),
    userId: id,
    providerId: "credential",
    accountId: id,
    password: "not-a-real-hash",
    createdAt: now,
    updatedAt: now,
  });
  const methods = JSON.parse((await f.call("GET", `${PREFIX}/methods`)).body);
  assert.equal(methods.password, false);
  assert.equal(methods.passwordReset, true);
  for (const email of [
    "pat@example.test",
    "nobody@example.test",
    OWNER.email,
  ]) {
    const answer = await f.call("POST", `${PREFIX}/request-password-reset`, {
      body: { email },
    });
    assert.equal(answer.status, 200, answer.body);
    assert.equal(answer.body, "{}", email);
  }
  // The engine's answer is the same for all three; give the sends a moment.
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(mail.sent.length, 1, "only the owner");
  assert.equal(
    JSON.stringify(mail.sent[0]).includes(f.ownerAccount.id.toLowerCase()),
    true,
    JSON.stringify(mail.sent[0]).slice(0, 300),
  );
});

test("DG-509: with email and password the owner's alone, the invitation accept route is 404 and creates nobody", async (t) => {
  const f = await setup({ input: PASSWORD_OFF });
  t.after(() => f.engine.close());
  assert.equal(f.config.admissionPolicy, "invitation");
  const users = f.db.user.length;
  const invited = f.invitations.invite("nina@example.test");
  const answer = await accept(f, {
    invitation: invited.link,
    password: "nina-password-12",
  });
  assert.equal(answer.status, 404, answer.body);
  assert.equal(code(answer), "not-found");
  assert.equal(f.db.user.length, users);
});

// DG-64 S3c: with single sign-on on, the reset gate (passwordResetGate, the
// verification hook) keeps the reset to the owner, the break-glass account.
// The mail hook filters nothing here (passwordOffForOthers is false with
// single sign-on), so the gate is the only defence: a person who still holds
// a password account from before single sign-on gets no reset token and no
// email, and every address gets the engine's same answer.
const SSO_ON = {
  issuer: "https://idp.example",
  clientId: "atlas-sso-test",
  clientSecret: "sso-secret",
  admissionGroups: ["atlas-users"],
  administratorGroups: ["atlas-admins"],
};

test("DG-64: with single sign-on on, a reset token and email go only to the owner; a person with a password account gets neither, and every address gets the same answer", async (t) => {
  const mail = recordingMail();
  const f = await setup({ mail: mail.port, sso: SSO_ON });
  t.after(() => f.engine.close());
  assert.equal(f.config.admissionPolicy, "directory-groups");
  const now = new Date();
  const id = randomUUID();
  f.db.user.push({
    id,
    name: "Pat Password",
    email: "pat@example.test",
    emailVerified: true,
    atlasOwner: false,
    createdAt: now,
    updatedAt: now,
  });
  f.db.account.push({
    id: randomUUID(),
    userId: id,
    providerId: "credential",
    accountId: id,
    password: "not-a-real-hash",
    createdAt: now,
    updatedAt: now,
  });
  const answers = [];
  for (const email of [
    "pat@example.test",
    "nobody@example.test",
    OWNER.email,
  ]) {
    const answer = await f.call("POST", `${PREFIX}/request-password-reset`, {
      body: { email },
    });
    answers.push([answer.status, answer.body]);
  }
  assert.deepEqual(answers, [
    [200, "{}"],
    [200, "{}"],
    [200, "{}"],
  ]);
  // The engine's answer is the same for all three; give the sends a moment.
  await new Promise((resolve) => setTimeout(resolve, 50));
  // The gate dropped the person's token: only the owner's reset row exists.
  const resetRows = f.db.verification.filter((v) =>
    v.identifier.startsWith("reset-password:"),
  );
  assert.deepEqual(
    resetRows.map((v) => v.value),
    [f.ownerAccount.id],
    "only the owner's reset token is stored",
  );
  assert.equal(mail.sent.length, 1, "only the owner gets a reset email");
  assert.deepEqual(mail.sent[0].to, { objectId: f.ownerAccount.id });
});
