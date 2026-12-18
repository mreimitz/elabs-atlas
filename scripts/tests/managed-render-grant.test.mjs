import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  GRANT_DEPENDENCIES,
  MAX_RENDER_GRANT_CHARS,
  MAX_RENDER_GRANT_READS,
  MAX_RENDER_GRANT_TTL_MS,
  RENDER_GRANT_HEADER,
  RENDER_GRANT_TTL_MS,
  admitRenderGrant,
  createRenderGrants,
} from "../../server/managed/render-grant.mjs";
import { storyExportError } from "../../server/managed/routes/story-exports.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import {
  createFeedbackTokenSeal,
  createRenderGrantSeal,
  createTokenSeal,
} from "../../server/managed/token-seal.mjs";

// DG-226 render grant: the web server admits a render service's browser for one job, as the
// requesting person, for that job's reads only. Fake store and services; the real server.

const ORIGIN = "https://atlas.example.test";
const HOST = "atlas.example.test";
const tenantId = randomUUID();
const keys = [{ id: "k1", key: Buffer.alloc(32, 7) }];
const otherKeys = [{ id: "k9", key: Buffer.alloc(32, 8) }];
const STORY = randomUUID();
const DOC = randomUUID();
const REV = randomUUID();
const OTHER_DOC = randomUUID();
const OTHER_REV = randomUUID();
const PUB = randomUUID();

function person({ credential, invitation = false } = {}) {
  const now = Date.now();
  return {
    tenantId,
    objectId: randomUUID(),
    displayName: "Ada Lovelace",
    groupIds: ["g-1"],
    eligible: true,
    complete: true,
    identityVersion: "3",
    verifiedAt: now - 1000,
    expiresAt: now + 600_000,
    writableUntil: now + 600_000,
    id: randomUUID(),
    sessionId: randomUUID(),
    sessionVersion: "1",
    ...(invitation ? { eligibilityBasis: "invitation" } : {}),
    ...(credential ? { credential } : {}),
  };
}

const manifest = Object.freeze({
  story: STORY,
  publicationId: PUB,
  scenes: [
    { key: "a", status: "ok", documentId: DOC, revisionId: REV },
    // Not readable for this person: never in the scope.
    {
      key: "b",
      status: "forbidden",
      documentId: OTHER_DOC,
      revisionId: OTHER_REV,
    },
  ],
  sections: [],
});

/** The store the grant rechecks against: sessions, API keys, subjects, invitations. */
function fakeStore(actor) {
  const state = {
    session: {
      id: actor.sessionId,
      version: actor.sessionVersion,
      subjectId: actor.id,
    },
    subject: {
      tenantId,
      objectId: actor.objectId,
      suspendedAt: null,
    },
    invited: true,
    reads: 0,
    fail: null,
    // The credential row's stored groups; the actor's unless a test changes them.
    groupIds: null,
  };
  const storedGroups = () => {
    const groups = state.groupIds ?? actor.groupIds;
    return Array.isArray(groups) ? [...groups] : groups;
  };
  const tx = {
    // A read transaction, as the managed store opens it.
    canWrite: () => false,
    write: () => {
      throw Object.assign(new Error("read only"), {
        code: "read-only-transaction",
      });
    },
    sessions: {
      getValid: async ({ id, version }) =>
        state.session &&
        state.session.id === id &&
        state.session.version === version
          ? { ...state.session, eligibilityGroupIds: storedGroups() }
          : null,
    },
    apiKeys: {
      getValid: async ({ id, version }) =>
        state.session &&
        state.session.id === id &&
        state.session.version === version
          ? {
              id: state.session.id,
              subjectId: actor.id,
              tenantId,
              subjectSuspendedAt: null,
              subjectEligibilityRevokedAt: null,
              createdAt: new Date(actor.verifiedAt - 1000).toISOString(),
              eligibilityIdentityVersion: actor.identityVersion,
              eligibilityCheckedAt: new Date(actor.verifiedAt).toISOString(),
              eligibilityGroupIds: storedGroups(),
              expiresAt: null,
            }
          : null,
    },
    subjects: {
      get: async () => (state.subject ? { ...state.subject } : null),
      invited: async () => state.invited,
    },
  };
  return {
    state,
    store: {
      read: async (fn) => {
        state.reads += 1;
        if (state.fail) throw state.fail;
        return fn(tx);
      },
    },
  };
}

function grantsFor(actor, { clock = Date.now, origin = ORIGIN } = {}) {
  const { state, store } = fakeStore(actor);
  return {
    state,
    grants: createRenderGrants({ keys, tenantId, origin, store, clock }),
  };
}

const target = (doc = DOC, rev = REV) =>
  `/api/v1/documents/${doc}/revisions/${rev}`;
const verifyInput = (grant, extra = {}) => ({
  grant,
  method: "GET",
  target: target(),
  host: HOST,
  origin: undefined,
  ...extra,
});
const refusedWith = (reason, status) => (error) =>
  error.reason === reason && error.status === status;

test("a minted grant verifies as its read-only person for its job's reads", async () => {
  const actor = person();
  const { grants, state } = grantsFor(actor);
  const jobId = randomUUID();
  const before = Date.now();
  const { grant, expiresAt } = grants.mint({ jobId, actor, manifest });
  assert.match(grant, /^[A-Za-z0-9_-]+$/);
  assert.ok(grant.length <= MAX_RENDER_GRANT_CHARS, "the service takes it");
  assert.ok(expiresAt - before <= RENDER_GRANT_TTL_MS + 50);
  assert.ok(expiresAt - before >= RENDER_GRANT_TTL_MS - 1000);
  const verified = await grants.verify(verifyInput(grant));
  assert.equal(verified.claims.job, jobId);
  assert.equal(verified.claims.sub, actor.id);
  assert.equal(verified.claims.story, STORY);
  assert.equal(verified.claims.origin, ORIGIN);
  assert.deepEqual(verified.claims.scope, {
    story: STORY,
    publications: [PUB],
    revisions: [`${DOC}/${REV}`],
  });
  assert.equal(verified.actor.id, actor.id);
  assert.equal(verified.actor.sessionId, actor.sessionId);
  assert.deepEqual(verified.actor.groupIds, actor.groupIds);
  // Read-only from issue, and never valid past the grant.
  assert.ok(verified.actor.writableUntil < verified.claims.iat);
  assert.ok(verified.actor.expiresAt <= expiresAt);
  assert.equal(verified.allowsSession, false);
  assert.equal(state.reads, 1, "the credential was rechecked");
  // The session read and the in-scope manifest are allowed; nothing else.
  assert.equal(
    (await grants.verify(verifyInput(grant, { target: "/api/session" })))
      .allowsSession,
    true,
  );
  await grants.verify(
    verifyInput(grant, {
      target: `/api/v1/stories/${STORY}/manifest?view=publication-live`,
    }),
  );
  // The grant never outlives the person's evidence.
  const short = { ...actor, expiresAt: Date.now() + 20_000 };
  short.writableUntil = short.expiresAt;
  assert.ok(
    grants.mint({ jobId, actor: short, manifest }).expiresAt <= short.expiresAt,
  );
});

test("minting refuses bad input: job id, actor shape, tenant, deadline", () => {
  const actor = person();
  const { grants } = grantsFor(actor);
  const jobId = randomUUID();
  assert.throws(() => grants.mint({ jobId: "x", actor, manifest }), TypeError);
  assert.throws(
    () =>
      grants.mint({
        jobId,
        actor: { ...actor, tenantId: randomUUID() },
        manifest,
      }),
    TypeError,
  );
  assert.throws(
    () =>
      grants.mint({
        jobId,
        actor: { ...actor, credential: "other" },
        manifest,
      }),
    TypeError,
  );
  assert.throws(
    () =>
      grants.mint({ jobId, actor: { ...actor, eligible: false }, manifest }),
    TypeError,
  );
  assert.throws(
    () =>
      grants.mint({
        jobId,
        actor,
        manifest,
        deadlineMs: MAX_RENDER_GRANT_TTL_MS,
      }),
    TypeError,
  );
});

test("minting for an actor whose evidence expired is 401 authentication-required", () => {
  const actor = person();
  const { grants } = grantsFor(actor);
  const expired = () =>
    grants.mint({
      jobId: randomUUID(),
      actor: { ...actor, expiresAt: Date.now() - 1, writableUntil: 0 },
      manifest,
    });
  assert.throws(expired, (error) => {
    assert.ok(error instanceof IdentityError, String(error));
    assert.equal(error.code, "authentication-required");
    assert.equal(error.status, 401);
    return true;
  });
  // The export routes answer it as the 401 every other route gives an expired actor.
  let thrown;
  try {
    expired();
  } catch (error) {
    thrown = error;
  }
  assert.deepEqual(publicError(storyExportError(thrown)), {
    status: 401,
    code: "authentication-required",
    message: publicError(new IdentityError("authentication-required")).message,
  });
});

test("a grant over the read limit is never minted, and every grant within it fits the service", async () => {
  // The grant carries a digest of the groups, not the ids (claims version 2): the
  // longest grant is the one with the most reads, whatever the person's groups.
  const actor = person();
  actor.groupIds = Array.from({ length: 290 }, () => randomUUID()).sort();
  const { grants } = grantsFor(actor);
  const story = (scenes) => ({
    story: STORY,
    publicationId: PUB,
    scenes: Array.from({ length: scenes }, (_, i) => ({
      key: `s${i}`,
      status: "ok",
      documentId: randomUUID(),
      revisionId: randomUUID(),
    })),
    sections: [],
  });
  const tooLarge = (error) =>
    error.code === "render-scope-too-large" && error.status === 413;
  // The story's publication plus one revision per scene: the most reads a grant takes.
  const most = grants.mint({
    jobId: randomUUID(),
    actor,
    manifest: story(MAX_RENDER_GRANT_READS - 1),
  }).grant;
  assert.ok(
    most.length <= MAX_RENDER_GRANT_CHARS,
    `${most.length} characters at ${MAX_RENDER_GRANT_READS} reads`,
  );
  // More reads than a grant carries: a client error, never a truncated scope.
  assert.throws(
    () =>
      grants.mint({
        jobId: randomUUID(),
        actor,
        manifest: story(MAX_RENDER_GRANT_READS),
      }),
    tooLarge,
  );
});

/** The test manifest with a placed published chart and a placed draft diagram (DG-575). */
const CHART_PUB = randomUUID();
const placedManifest = (extra = {}) => ({
  ...manifest,
  placedAssets: {
    references: [PUB],
    publications: [CHART_PUB],
    revisions: [`${OTHER_DOC}/${OTHER_REV}`],
    pages: new Map(),
    fingerprint: "f",
    ...extra,
  },
});

test("DG-575: a grant admits the placed assets and their story's live references, nothing near them", async () => {
  const actor = person();
  const { grants, state } = grantsFor(actor);
  const jobId = randomUUID();
  const { grant } = grants.mint({ jobId, actor, manifest: placedManifest() });
  const read = (path, extra) =>
    grants.verify(verifyInput(grant, { target: path, ...extra }));
  const live = `/api/v1/publications/${PUB}/references?view=live`;
  const chart = `/api/v1/publications/${CHART_PUB}/snapshot`;
  const { claims } = await read(live);
  assert.deepEqual(claims.scope.references, [PUB]);
  await read(chart);
  await read(`${target(OTHER_DOC, OTHER_REV)}/snapshot`);
  for (const path of [
    // An asset this story does not place, whoever may read it.
    `/api/v1/publications/${randomUUID()}/snapshot`,
    // Another revision of a placed asset, and its document without one.
    `${target(OTHER_DOC, randomUUID())}/snapshot`,
    `/api/v1/documents/${OTHER_DOC}`,
    // The references of a placed asset, of a scene, and of another story.
    `/api/v1/publications/${CHART_PUB}/references?view=live`,
    `${target(OTHER_DOC, OTHER_REV)}/references?view=live`,
    `${target()}/references?view=live`,
    `/api/v1/publications/${randomUUID()}/references?view=live`,
    // Another view of this story's references.
    `/api/v1/publications/${PUB}/references`,
    `/api/v1/publications/${PUB}/references?view=approved`,
  ])
    await assert.rejects(read(path), (error) => error.status === 403, path);
  await assert.rejects(read(chart, { method: "POST" }));
  // The grant of a story that places nothing admits none of it.
  const plain = grants.mint({ jobId: randomUUID(), actor, manifest }).grant;
  for (const path of [live, chart])
    await assert.rejects(
      grants.verify(verifyInput(plain, { target: path })),
      (error) => error.status === 403,
      path,
    );
  // Nothing is readable once the person is signed out or the job has ended.
  const { session } = state;
  state.session = null;
  await assert.rejects(read(chart));
  state.session = session;
  await read(chart);
  grants.end(jobId);
  await assert.rejects(read(chart));
  await assert.rejects(read(live));
});

test("DG-575: an expired grant reads no placed asset", async () => {
  const actor = person();
  let now = Date.now();
  const { grants } = grantsFor(actor, { clock: () => now });
  const { grant } = grants.mint({
    jobId: randomUUID(),
    actor,
    manifest: placedManifest(),
  });
  const input = verifyInput(grant, {
    target: `/api/v1/publications/${CHART_PUB}/snapshot`,
  });
  await grants.verify(input);
  now += RENDER_GRANT_TTL_MS + 1;
  await assert.rejects(grants.verify(input));
});

test("DG-575: a grant marks only its own reads as stories whose references may be read", () => {
  const actor = person();
  const { grants } = grantsFor(actor);
  assert.throws(() =>
    grants.mint({
      jobId: randomUUID(),
      actor,
      manifest: placedManifest({ references: [randomUUID()] }),
    }),
  );
});

test("DG-575: a grant whose story marks name no read of its scope is refused", async () => {
  const actor = person();
  const { grants, state } = grantsFor(actor);
  const { grant } = grants.mint({
    jobId: randomUUID(),
    actor,
    manifest: placedManifest(),
  });
  const seal = createRenderGrantSeal(keys);
  const claims = JSON.parse(
    seal.open({ tenantId, origin: ORIGIN, sealed: grant }),
  );
  const marked = (f) =>
    verifyInput(
      seal.seal({
        tenantId,
        origin: ORIGIN,
        claims: JSON.stringify({ ...claims, scope: { ...claims.scope, f } }),
      }),
      { target: `/api/v1/publications/${PUB}/references?view=live` },
    );
  await grants.verify(marked(claims.scope.f));
  const before = state.reads;
  const reads = claims.scope.p.length + claims.scope.r.length;
  for (const f of [[reads], [-1], [0.5], ["0"], [null], 0, {}])
    await assert.rejects(
      grants.verify(marked(f)),
      refusedWith("unreadable", 401),
      JSON.stringify(f),
    );
  assert.equal(state.reads, before, "no refused grant reached the store");
});

test("DG-575: the read limit counts a placed asset once, and the largest grant still fits", () => {
  const actor = person();
  const { grants } = grantsFor(actor);
  const pairs = (count) =>
    Array.from({ length: count }, () => `${randomUUID()}/${randomUUID()}`);
  // A draft story of one scene; every other read is a placed draft, the longest kind, and every
  // one of the reads is also marked, more marks than a real story has.
  const mint = (revisions) =>
    grants.mint({
      jobId: randomUUID(),
      actor,
      manifest: {
        story: STORY,
        scenes: [{ key: "a", status: "ok", documentId: DOC, revisionId: REV }],
        sections: [],
        placedAssets: {
          references: [`${DOC}/${REV}`, ...revisions],
          publications: [],
          revisions,
          pages: new Map(),
          fingerprint: "f",
        },
      },
    }).grant;
  const most = pairs(MAX_RENDER_GRANT_READS - 1);
  const grant = mint(most);
  assert.ok(
    grant.length <= MAX_RENDER_GRANT_CHARS,
    `${grant.length} characters at ${MAX_RENDER_GRANT_READS} reads`,
  );
  // Placed again on other slides: the same reads, so still within the limit.
  mint([...most, ...most.slice(0, 20)]);
  assert.throws(
    () => mint([...most, ...pairs(1)]),
    (error) => error.code === "render-scope-too-large" && error.status === 413,
  );
});

test("DG-552: a grant for a design draft opens that draft's preview and nothing else of it", async () => {
  const actor = person();
  const { grants, state } = grantsFor(actor);
  const draft = randomUUID();
  const { grant } = grants.mint({
    jobId: randomUUID(),
    actor,
    manifest: { ...manifest, designDraft: draft },
  });
  const read = (path, extra) =>
    grants.verify(verifyInput(grant, { target: path, ...extra }));
  const preview = `/api/v1/design-drafts/${draft}/preview`;
  const { claims } = await read(preview);
  assert.equal(claims.scope.designDraft, draft);
  await read(target());
  for (const path of [
    `/api/v1/design-drafts/${randomUUID()}/preview`,
    `${preview}?kind=theme`,
    `${preview}/page`,
    `/api/v1/design-drafts/${draft}/package`,
    `/api/v1/documents/${draft}`,
  ])
    await assert.rejects(read(path), (error) => error.status === 403, path);
  await assert.rejects(read(preview, { method: "PUT" }));
  // A grant without a draft opens no preview, and a text that is no id is no scope.
  const plain = grants.mint({ jobId: randomUUID(), actor, manifest }).grant;
  await assert.rejects(
    grants.verify(verifyInput(plain, { target: preview })),
    (error) => error.status === 403,
  );
  assert.throws(() =>
    grants.mint({
      jobId: randomUUID(),
      actor,
      manifest: { ...manifest, designDraft: "draft" },
    }),
  );
  const seal = createRenderGrantSeal(keys);
  const opened = JSON.parse(
    seal.open({ tenantId, origin: ORIGIN, sealed: grant }),
  );
  const before = state.reads;
  for (const d of [null, "", draft, 1, {}])
    await assert.rejects(
      grants.verify(
        verifyInput(
          seal.seal({
            tenantId,
            origin: ORIGIN,
            claims: JSON.stringify({
              ...opened,
              scope: { ...opened.scope, d },
            }),
          }),
          { target: preview },
        ),
      ),
      refusedWith("unreadable", 401),
      JSON.stringify(d),
    );
  assert.equal(state.reads, before, "no refused grant reached the store");
});

test("a person in hundreds of groups gets a grant that reads with all their groups", async () => {
  // Transitive Entra memberships put staff in hundreds of groups (290 for one production
  // account, 2026-11-25). Before claims version 2 a grant carried at most 64, so every PDF and slide
  // picture of such a person was 413 render-scope-too-large.
  const actor = person();
  actor.groupIds = Array.from({ length: 290 }, () => randomUUID()).sort();
  const { grants } = grantsFor(actor);
  const { grant } = grants.mint({ jobId: randomUUID(), actor, manifest });
  assert.ok(grant.length <= MAX_RENDER_GRANT_CHARS, `${grant.length}`);
  // The sealed text names no group id.
  const opened = JSON.parse(
    createRenderGrantSeal(keys).open({
      tenantId,
      origin: ORIGIN,
      sealed: grant,
    }),
  );
  assert.equal(opened.v, 2);
  assert.equal(Object.hasOwn(opened.actor, "groupIds"), false);
  assert.match(opened.actor.groups, /^[A-Za-z0-9_-]{43}$/);
  for (const id of actor.groupIds)
    assert.ok(!JSON.stringify(opened).includes(id), "a group id in the grant");
  const verified = await grants.verify(verifyInput(grant));
  assert.deepEqual(verified.actor.groupIds, actor.groupIds);
  assert.ok(Object.isFrozen(verified.actor.groupIds));
  // An API key actor reads its groups from its key row the same way.
  const keyActor = { ...person({ credential: "api-key" }) };
  keyActor.groupIds = actor.groupIds;
  const keyGrants = grantsFor(keyActor).grants;
  const keyGrant = keyGrants.mint({
    jobId: randomUUID(),
    actor: keyActor,
    manifest,
  }).grant;
  assert.deepEqual(
    (await keyGrants.verify(verifyInput(keyGrant))).actor.groupIds,
    actor.groupIds,
  );
});

test("a grant whose person's stored groups changed since minting is refused", async () => {
  // A newer directory check stored other groups: the grant no longer names this person's
  // evidence, so the request is refused rather than run with groups the grant was not minted for.
  const actor = person();
  actor.groupIds = [randomUUID(), randomUUID()].sort();
  const { grants, state } = grantsFor(actor);
  const { grant } = grants.mint({ jobId: randomUUID(), actor, manifest });
  await grants.verify(verifyInput(grant));
  state.groupIds = [...actor.groupIds, randomUUID()].sort();
  await assert.rejects(
    grants.verify(verifyInput(grant)),
    refusedWith("groups", 401),
  );
  state.groupIds = actor.groupIds.slice(1);
  await assert.rejects(
    grants.verify(verifyInput(grant)),
    refusedWith("groups", 401),
  );
  // A row without stored groups is refused the same way.
  state.groupIds = "not a list";
  await assert.rejects(
    grants.verify(verifyInput(grant)),
    refusedWith("groups", 401),
  );
  state.groupIds = null;
  await grants.verify(verifyInput(grant));
});

test("an expired, tampered, foreign or wrong-origin grant is refused", async () => {
  const actor = person();
  let now = Date.now();
  const clock = () => now;
  const { grants, state } = grantsFor(actor, { clock });
  const { grant } = grants.mint({ jobId: randomUUID(), actor, manifest });

  // Expired: one millisecond past its end.
  now += RENDER_GRANT_TTL_MS;
  await assert.rejects(
    grants.verify(verifyInput(grant)),
    refusedWith("expired", 401),
  );
  now -= RENDER_GRANT_TTL_MS;

  // Tampered: any changed character fails the seal.
  for (const at of [5, Math.floor(grant.length / 2), grant.length - 2]) {
    const flipped =
      grant.slice(0, at) +
      (grant[at] === "A" ? "B" : "A") +
      grant.slice(at + 1);
    await assert.rejects(
      grants.verify(verifyInput(flipped)),
      refusedWith("unreadable", 401),
    );
  }
  await assert.rejects(
    grants.verify(verifyInput("not a grant")),
    refusedWith("unreadable", 401),
  );

  // Another sealed kind on the same keyring (held directory token, feedback token) never
  // opens as a grant, even with grant-shaped claims.
  const claims = JSON.stringify({ v: 1 });
  for (const foreign of [
    createTokenSeal(keys).seal({
      tenantId,
      objectId: actor.objectId,
      token: claims,
    }),
    createFeedbackTokenSeal(keys).seal({ tenantId, token: claims }),
  ])
    await assert.rejects(
      grants.verify(verifyInput(foreign)),
      refusedWith("unreadable", 401),
    );

  // Another keyring, tenant or origin: the seal does not open.
  const elsewhere = createRenderGrants({
    keys: otherKeys,
    tenantId,
    origin: ORIGIN,
    store: fakeStore(actor).store,
    clock,
  });
  await assert.rejects(
    grants.verify(
      verifyInput(
        elsewhere.mint({ jobId: randomUUID(), actor, manifest }).grant,
      ),
    ),
    refusedWith("unreadable", 401),
  );
  const otherOrigin = grantsFor(actor, {
    clock,
    origin: "https://other.example.test",
  }).grants;
  await assert.rejects(
    otherOrigin.verify({ ...verifyInput(grant), host: "other.example.test" }),
    refusedWith("unreadable", 401),
  );
  // A grant sealed for this origin with claims naming another origin is refused too.
  const forged = createRenderGrantSeal(keys).seal({
    tenantId,
    origin: ORIGIN,
    claims: JSON.stringify({
      ...JSON.parse(
        createRenderGrantSeal(keys).open({
          tenantId,
          origin: ORIGIN,
          sealed: grant,
        }),
      ),
      origin: "https://other.example.test",
    }),
  });
  await assert.rejects(
    grants.verify(verifyInput(forged)),
    refusedWith("unreadable", 401),
  );

  // The request must reach the public origin: Host and, when sent, Origin.
  await assert.rejects(
    grants.verify(verifyInput(grant, { host: "evil.example.test" })),
    refusedWith("host", 401),
  );
  await assert.rejects(
    grants.verify(verifyInput(grant, { origin: "https://evil.example.test" })),
    refusedWith("origin", 401),
  );
  await assert.rejects(
    grants.verify(verifyInput(grant, { origin: "null" })),
    refusedWith("origin", 401),
  );
  assert.equal(state.reads, 0, "no refused grant reached the store");

  // A job whose result arrived refuses its grant.
  const job = randomUUID();
  const ended = grants.mint({ jobId: job, actor, manifest }).grant;
  grants.end(job);
  await assert.rejects(
    grants.verify(verifyInput(ended)),
    refusedWith("job-ended", 401),
  );
});

test("a grant whose scope names an id in a non-canonical form is refused", async () => {
  // 22 base64url characters carry 132 bits: the last character's four low bits are padding, so
  // 16 texts decode to each id. The seal stops a forgery; this keeps one text per id regardless.
  const actor = person();
  const { state, grants } = grantsFor(actor);
  const { grant } = grants.mint({ jobId: randomUUID(), actor, manifest });
  const seal = createRenderGrantSeal(keys);
  const claims = JSON.parse(
    seal.open({ tenantId, origin: ORIGIN, sealed: grant }),
  );
  const ALPHABET =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const bend = (text) =>
    text.slice(0, -1) + ALPHABET[ALPHABET.indexOf(text.at(-1)) + 1];
  const resealed = (scope) =>
    seal.seal({
      tenantId,
      origin: ORIGIN,
      claims: JSON.stringify({ ...claims, scope }),
    });
  // The untouched claims, resealed, still verify: only the bent id is refused.
  await grants.verify(verifyInput(resealed(claims.scope)));
  const before = state.reads;
  const variants = [
    { ...claims.scope, s: bend(claims.scope.s) },
    { ...claims.scope, p: claims.scope.p.map(bend) },
    {
      ...claims.scope,
      r: claims.scope.r.map((pair) => bend(pair.slice(0, 22)) + pair.slice(22)),
    },
    { ...claims.scope, r: claims.scope.r.map(bend) },
  ];
  for (const scope of variants)
    await assert.rejects(
      grants.verify(verifyInput(resealed(scope))),
      refusedWith("unreadable", 401),
    );
  assert.equal(state.reads, before, "no refused grant reached the store");
});

test("an admitted grant request receives only the grant's dependencies", async () => {
  const fixture = serverFixture();
  const { grant } = fixture.grants.mint({
    jobId: randomUUID(),
    actor: fixture.actor,
    manifest,
  });
  const extra = Object.fromEntries(
    [
      ...GRANT_DEPENDENCIES,
      "writes",
      "admin",
      "keys",
      "publish",
      "exports",
    ].map((name) => [name, fixture.dependencies[name] ?? { name }]),
  );
  const req = {
    method: "GET",
    url: target(),
    headers: { host: HOST, [RENDER_GRANT_HEADER]: grant },
    headersDistinct: { host: [HOST], [RENDER_GRANT_HEADER]: [grant] },
  };
  const res = { setHeader() {} };
  const admitted = await admitRenderGrant({
    req,
    res,
    path: target(),
    dependencies: { ...fixture.dependencies, ...extra },
    requestId: "r1",
  });
  assert.ok(admitted?.dependencies, "the grant is admitted");
  assert.deepEqual(
    Object.keys(admitted.dependencies).sort(),
    ["identity", ...GRANT_DEPENDENCIES].sort(),
  );
  for (const name of [
    "writes",
    "admin",
    "keys",
    "publish",
    "exports",
    "renderGrants",
  ])
    assert.equal(admitted.dependencies[name], undefined, name);
  assert.notEqual(
    admitted.dependencies.identity,
    fixture.dependencies.identity,
    "the deployment identity is replaced by the grant-scoped one",
  );
});

test("verify allows GET of the job's reads only", async () => {
  const actor = person();
  const { grants } = grantsFor(actor);
  const { grant } = grants.mint({ jobId: randomUUID(), actor, manifest });
  // The print page's reads: the story, its scenes, their frozen images and uploaded icons.
  for (const path of [
    `/api/v1/stories/${STORY}/manifest`,
    target(),
    `${target()}/snapshot`,
    `/api/v1/publications/${PUB}`,
    `/api/v1/publications/${PUB}/snapshot`,
    `/api/v1/assets/${OTHER_DOC}/content`,
    `/api/v1/assets/${OTHER_DOC}/content?revisionId=${REV}`,
    "/api/v1/story-contract?template=pitch",
    "/icons/custom/aws-lambda.svg",
    "/icons/custom/k8s.png",
  ])
    await grants.verify(verifyInput(grant, { target: path }));
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD"])
    await assert.rejects(
      grants.verify(verifyInput(grant, { method })),
      refusedWith("method", 403),
    );
  for (const path of [
    target(OTHER_DOC, OTHER_REV),
    target(DOC, OTHER_REV),
    `/api/v1/stories/${randomUUID()}/manifest`,
    `/api/v1/documents/${DOC}`,
    `/api/v1/documents/${DOC}/visit`,
    `/api/v1/documents/${DOC}/views`,
    "/api/v1/admin/announcements",
    "/api/v1/api-keys",
    "/api/auth/csrf",
    "/api/v1/profile",
    `/api/v1/documents/${DOC}%2Frevisions/${REV}`,
    `/api/v1/documents/${DOC}/revisions/../revisions/${REV}`,
    `${target()}?x=1`,
    `${ORIGIN}${target()}`,
    "/mcp",
    `${target(OTHER_DOC, OTHER_REV)}/snapshot`,
    `/api/v1/publications/${randomUUID()}/snapshot`,
    `/api/v1/assets/${DOC}/content?revisionId=${OTHER_REV}`,
    `/api/v1/assets/${DOC}/content?revisionId=${DOC}`,
    "/icons/custom/A.png",
    "/icons/custom/a.gif",
    "/icons/custom/a.png?x=1",
    "/icons/custom/x/a.png",
    "/icons/custom/.png",
    "/icons/a.png",
  ])
    await assert.rejects(
      grants.verify(verifyInput(grant, { target: path })),
      refusedWith("path", 403),
      path,
    );
});

test("a suspended, deleted or signed-out person is refused while the grant is still valid", async () => {
  for (const [name, change] of [
    [
      "suspended",
      (state) => (state.subject.suspendedAt = new Date().toISOString()),
    ],
    ["deleted", (state) => (state.subject = null)],
    ["signed out", (state) => (state.session = null)],
    ["session revoked", (state) => (state.session.version = "2")],
    [
      "moved directory object",
      (state) => (state.subject.objectId = randomUUID()),
    ],
  ]) {
    const actor = person();
    const { grants, state } = grantsFor(actor);
    const { grant } = grants.mint({ jobId: randomUUID(), actor, manifest });
    await grants.verify(verifyInput(grant));
    change(state);
    await assert.rejects(
      grants.verify(verifyInput(grant)),
      refusedWith("person", 401),
      name,
    );
  }
  // An invited person whose invitation was cancelled.
  const invited = person({ invitation: true });
  const invitedGrants = grantsFor(invited);
  const { grant } = invitedGrants.grants.mint({
    jobId: randomUUID(),
    actor: invited,
    manifest,
  });
  await invitedGrants.grants.verify(verifyInput(grant));
  invitedGrants.state.invited = false;
  await assert.rejects(
    invitedGrants.grants.verify(verifyInput(grant)),
    refusedWith("person", 401),
  );
  // A grant minted from a personal API key dies with the key.
  const keyed = person({ credential: "api-key" });
  const keyedGrants = grantsFor(keyed);
  const keyGrant = keyedGrants.grants.mint({
    jobId: randomUUID(),
    actor: keyed,
    manifest,
  }).grant;
  await keyedGrants.grants.verify(verifyInput(keyGrant));
  keyedGrants.state.session = null;
  await assert.rejects(
    keyedGrants.grants.verify(verifyInput(keyGrant)),
    refusedWith("person", 401),
  );
  // A store outage is 503, never a pass.
  const outageActor = person();
  const down = grantsFor(outageActor);
  const downGrant = down.grants.mint({
    jobId: randomUUID(),
    actor: outageActor,
    manifest,
  }).grant;
  down.state.fail = new Error("connection reset");
  await assert.rejects(
    down.grants.verify(verifyInput(downGrant)),
    refusedWith("recheck-failed", 503),
  );
});

// ---- Through the real server ------------------------------------------------------------------

async function startServer(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-render-grant-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"), { recursive: true });
  await writeFile(
    join(dir, "dist", "index.html"),
    "<!doctype html><title>Atlas</title>",
  );
  await writeFile(
    join(dir, "dist", ".atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const logs = [];
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: (entry) => logs.push(entry),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return { port: server.address().port, logs };
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        // A body always carries its length (Node sends GET and DELETE bodies unframed).
        headers: {
          host: HOST,
          ...(body === undefined
            ? {}
            : { "content-length": String(Buffer.byteLength(body)) }),
          ...headers,
        },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* not JSON */
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function serverFixture() {
  const actor = person();
  const { store, state } = fakeStore(actor);
  const grants = createRenderGrants({ keys, tenantId, origin: ORIGIN, store });
  const calls = [];
  const dependencies = {
    renderGrants: grants,
    // The deployment identity: never consulted for a grant request.
    identity: {
      origin: ORIGIN,
      authenticate: async () => {
        calls.push("identity.authenticate");
        throw new IdentityError("authentication-required");
      },
      csrf: async () => {
        calls.push("identity.csrf");
        return { token: "c".repeat(43) };
      },
    },
    sessions: {
      read: async (who) => {
        calls.push(`sessions.read:${who.id}`);
        return { subject: { id: who.id, displayName: who.displayName } };
      },
    },
    reads: {
      getRevision: async (input) => {
        calls.push(`reads.getRevision:${input.actor.id}:${input.documentId}`);
        assert.ok(input.actor.writableUntil < Date.now(), "read-only actor");
        return { id: input.revisionId, yaml: "kind: story\n" };
      },
      getDocument: async () => {
        calls.push("reads.getDocument");
        return { value: {}, etag: `"${"d".repeat(43)}"` };
      },
    },
    catalog: {
      ...Object.fromEntries(
        [
          "gate",
          "readAll",
          "readRevision",
          "readDocumentation",
          "writeDocumentation",
          "createFolder",
          "editEntry",
          "removeEntry",
          "addImage",
        ].map((name) => [name, async () => calls.push(`catalog.${name}`)]),
      ),
      readImage: async ({ actor: who, file }) => {
        calls.push(`catalog.readImage:${who.id}:${file}`);
        assert.ok(who.writableUntil < Date.now(), "read-only actor");
        return { type: "image/png", revision: "r1", bytes: Buffer.from("png") };
      },
    },
    writes: {
      // Present on the server, never handed to a grant request.
      createDocument: async () => {
        calls.push("writes.createDocument");
      },
    },
  };
  return { actor, grants, state, calls, dependencies };
}

test("server: an admitted grant reads as its person; the session answer has no CSRF token", async (t) => {
  const fixture = serverFixture();
  const { port, logs } = await startServer(t, fixture.dependencies);
  const { grant } = fixture.grants.mint({
    jobId: randomUUID(),
    actor: fixture.actor,
    manifest,
  });
  const headers = { "X-Atlas-Render-Grant": grant };

  const read = await call(port, target(), { headers });
  assert.equal(read.status, 200, read.text);
  assert.equal(read.headers["x-atlas-render"], "grant");
  assert.equal(read.headers["set-cookie"], undefined);
  assert.deepEqual(fixture.calls, [
    `reads.getRevision:${fixture.actor.id}:${DOC}`,
  ]);

  const session = await call(port, "/api/session", { headers });
  assert.equal(session.status, 200, session.text);
  assert.equal(session.headers["x-atlas-render"], "grant");
  assert.equal(session.headers["set-cookie"], undefined);
  assert.deepEqual(session.json, {
    subject: { id: fixture.actor.id, displayName: "Ada Lovelace" },
  });
  assert.doesNotMatch(session.text, /csrf/i);
  // The CSRF endpoint is out of scope for a grant.
  const csrf = await call(port, "/api/auth/csrf", { headers });
  assert.equal(csrf.status, 403);
  assert.ok(!fixture.calls.includes("identity.csrf"));
  assert.ok(!fixture.calls.includes("identity.authenticate"));

  // An uploaded catalog icon the diagram draws: read as the person.
  const icon = await call(port, "/icons/custom/a.png", { headers });
  assert.equal(icon.status, 200, icon.text);
  assert.equal(icon.text, "png");
  assert.equal(icon.headers["x-atlas-render"], "grant");
  assert.equal(icon.headers["set-cookie"], undefined);
  assert.equal(
    fixture.calls.at(-1),
    `catalog.readImage:${fixture.actor.id}:a.png`,
  );
  assert.ok(!fixture.calls.includes("identity.authenticate"));

  // Static assets stay public; the grant is not consulted.
  const page = await call(port, "/", {
    headers: { ...headers, accept: "text/html" },
  });
  assert.equal(page.status, 200);
  assert.equal(page.headers["x-atlas-render"], undefined);

  // The grant text never reaches a log, whole or in part.
  const logged = JSON.stringify(logs);
  for (const part of [grant, grant.slice(0, 24), grant.slice(-24)])
    assert.ok(!logged.includes(part), "grant in the log");
  const admitted = logs.filter(
    (entry) => entry.event === "render-grant" && entry.outcome === "admitted",
  );
  assert.equal(admitted.length, 3);
  assert.equal(admitted[0].subjectId, fixture.actor.id);
});

test("server: methods, paths and credentials outside the grant are refused with the ordinary body", async (t) => {
  const fixture = serverFixture();
  const { port, logs } = await startServer(t, fixture.dependencies);
  const { grant } = fixture.grants.mint({
    jobId: randomUUID(),
    actor: fixture.actor,
    manifest,
  });
  const headers = { "X-Atlas-Render-Grant": grant };
  const refused = async (path, options, status, code) => {
    const response = await call(port, path, options);
    assert.equal(response.status, status, `${options.method ?? "GET"} ${path}`);
    assert.equal(response.json?.code, code, path);
    assert.equal(typeof response.json?.error, "string");
    assert.equal(typeof response.json?.requestId, "string");
    assert.equal(response.headers["x-atlas-render"], undefined);
    return response;
  };

  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const response = await refused(
      target(),
      {
        method,
        headers: {
          ...headers,
          "content-type": "application/json",
        },
        body: "{}",
      },
      403,
      "forbidden",
    );
    // The unread body never becomes the next request on this connection.
    assert.equal(response.headers.connection, "close", method);
  }
  for (const method of ["DELETE", "HEAD", "OPTIONS"]) {
    const response = await call(port, target(), { method, headers });
    assert.equal(response.status, 403, method);
  }
  await refused(
    "/api/v1/documents",
    { method: "POST", headers, body: "{}" },
    403,
    "forbidden",
  );
  await refused(
    `/api/v1/documents/${DOC}/visit`,
    { method: "POST", headers, body: "{}" },
    403,
    "forbidden",
  );
  for (const path of [
    target(OTHER_DOC, OTHER_REV),
    `/api/v1/documents/${DOC}`,
    `/api/v1/documents/${DOC}/visit`,
    "/api/v1/admin/announcements",
    `/api/v1/documents/${DOC}%2Frevisions/${REV}`,
    "/api/version",
  ])
    await refused(path, { headers }, 403, "forbidden");
  for (const path of [
    "/mcp",
    "/health/ready",
    "/icons/custom/A.png",
    "/icons/custom/a.gif",
    "/icons/custom/a.png?x=1",
  ])
    await refused(path, { headers }, 403, "forbidden");
  {
    const response = await call(port, "/icons/custom/a.png", {
      method: "HEAD",
      headers,
    });
    assert.equal(response.status, 403);
  }
  await refused(
    "/mcp",
    { method: "POST", headers, body: "{}" },
    403,
    "forbidden",
  );
  // A dot segment never reaches the grant check: the target itself is invalid.
  await refused(
    `/api/v1/documents/${DOC}/revisions/../revisions/${REV}`,
    { headers },
    400,
    "invalid-request",
  );
  // A grant with a session cookie, a CSRF cookie or another credential: 400.
  for (const extra of [
    { cookie: `__Host-atlas_session=${"S".repeat(43)}` },
    { cookie: `__Host-atlas_csrf=${"C".repeat(43)}` },
    { authorization: "Bearer atlas_pk_x" },
  ])
    await refused(
      target(),
      { headers: { ...headers, ...extra } },
      400,
      "invalid-request",
    );
  // A repeated grant header is ambiguous.
  await new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path: target(), method: "GET" },
      (res) => {
        res.resume();
        res.on("end", () => {
          try {
            assert.equal(res.statusCode, 400);
            resolve();
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.setHeader("host", HOST);
    req.setHeader("X-Atlas-Render-Grant", [grant, grant]);
    req.on("error", reject);
    req.end();
  });
  // Another host, a GET with a body, an unknown grant.
  await refused(
    target(),
    { headers: { ...headers, host: "evil.example.test" } },
    401,
    "authentication-required",
  );
  await refused(target(), { headers, body: "x" }, 400, "invalid-request");
  await refused(
    target(),
    { headers: { "X-Atlas-Render-Grant": "x".repeat(43) } },
    401,
    "authentication-required",
  );

  assert.deepEqual(fixture.calls, [], "no refused request reached a service");
  assert.ok(!JSON.stringify(logs).includes(grant.slice(0, 24)));
  assert.ok(
    logs.some(
      (entry) =>
        entry.event === "render-grant" &&
        entry.outcome === "refused" &&
        entry.reason === "combined-credential",
    ),
  );
});

test("server: a person suspended after minting is refused on the next request", async (t) => {
  const fixture = serverFixture();
  const { port } = await startServer(t, fixture.dependencies);
  const { grant } = fixture.grants.mint({
    jobId: randomUUID(),
    actor: fixture.actor,
    manifest,
  });
  const headers = { "X-Atlas-Render-Grant": grant };
  assert.equal((await call(port, target(), { headers })).status, 200);
  fixture.state.subject.suspendedAt = new Date().toISOString();
  const after = await call(port, target(), { headers });
  assert.equal(after.status, 401);
  assert.equal(after.json.code, "authentication-required");
  assert.equal(after.headers["set-cookie"], undefined);
  assert.equal(
    fixture.calls.filter((name) => name.startsWith("reads.")).length,
    1,
  );
});

test("server: without render grants configured a grant is refused, never a fallback", async (t) => {
  const fixture = serverFixture();
  const { grant } = fixture.grants.mint({
    jobId: randomUUID(),
    actor: fixture.actor,
    manifest,
  });
  delete fixture.dependencies.renderGrants;
  const { port, logs } = await startServer(t, fixture.dependencies);
  const response = await call(port, target(), {
    headers: { "X-Atlas-Render-Grant": grant },
  });
  assert.equal(response.status, 401);
  assert.equal(response.json.code, "authentication-required");
  assert.deepEqual(fixture.calls, []);
  // Refused by the grant gate, not by a route that found no cookie.
  assert.ok(
    logs.some(
      (entry) =>
        entry.event === "render-grant" &&
        entry.outcome === "refused" &&
        entry.reason === "unconfigured",
    ),
  );
  // A static page is still served with the header; the grant is not consulted.
  const page = await call(port, "/", {
    headers: { "X-Atlas-Render-Grant": grant, accept: "text/html" },
  });
  assert.equal(page.status, 200);
});

// ---- Revision grants (DG-226, owner decision 2026-11-07: thumbnails of drafts and revisions) ----

const STORY_REV = randomUUID();
const OTHER_STORY_REV = randomUUID();
/** A manifest read at one story revision: its root is in the scope. */
const revisionManifest = Object.freeze({ ...manifest, revisionId: STORY_REV });
const storyManifest = (query = "") =>
  `/api/v1/stories/${STORY}/manifest${query}`;

test("a revision grant seals its revision: only that revision's draft manifest read", async () => {
  const actor = person();
  const { grants } = grantsFor(actor);
  const { grant } = grants.mint({
    jobId: randomUUID(),
    actor,
    manifest: revisionManifest,
    revisionId: STORY_REV,
  });
  const verified = await grants.verify(
    verifyInput(grant, { target: storyManifest("?view=revision-live") }),
  );
  assert.equal(verified.claims.rev, STORY_REV);
  assert.ok(
    verified.claims.scope.revisions.includes(`${STORY}/${STORY_REV}`),
    "the sealed revision is the scope's root",
  );
  // The job's other reads are unchanged.
  await grants.verify(verifyInput(grant));
  await grants.verify(
    verifyInput(grant, {
      target: `/api/v1/documents/${STORY}/revisions/${STORY_REV}`,
    }),
  );
  // Any other manifest read (the publication's, the head's by default) is outside the grant.
  for (const query of [
    "",
    "?view=publication-live",
    "?view=publication-approved",
    "?view=revision-pinned",
  ])
    await assert.rejects(
      grants.verify(verifyInput(grant, { target: storyManifest(query) })),
      refusedWith("path", 403),
      query,
    );
  // Another revision of the story is not in its scope.
  await assert.rejects(
    grants.verify(
      verifyInput(grant, {
        target: `/api/v1/documents/${STORY}/revisions/${OTHER_STORY_REV}`,
      }),
    ),
    refusedWith("path", 403),
  );
  // An ordinary grant keeps its publication read and seals no revision.
  const plain = grants.mint({ jobId: randomUUID(), actor, manifest }).grant;
  const ordinary = await grants.verify(
    verifyInput(plain, { target: storyManifest("?view=publication-live") }),
  );
  assert.equal(ordinary.claims.rev, undefined);
});

test("a revision grant is minted only for its manifest's own root revision", async () => {
  const actor = person();
  const { grants } = grantsFor(actor);
  for (const revisionId of [
    OTHER_STORY_REV,
    STORY_REV.toUpperCase(),
    "head",
    "",
    null,
  ])
    assert.throws(
      () =>
        grants.mint({
          jobId: randomUUID(),
          actor,
          manifest: revisionManifest,
          revisionId,
        }),
      TypeError,
      String(revisionId),
    );
  // A forged `rev` outside the sealed scope never opens, even under the deployment's keys.
  const { grant } = grants.mint({
    jobId: randomUUID(),
    actor,
    manifest: revisionManifest,
    revisionId: STORY_REV,
  });
  const seal = createRenderGrantSeal(keys);
  const claims = JSON.parse(
    seal.open({ tenantId, origin: ORIGIN, sealed: grant }),
  );
  const resealed = (rev) =>
    seal.seal({
      tenantId,
      origin: ORIGIN,
      claims: JSON.stringify({ ...claims, rev }),
    });
  await grants.verify(verifyInput(resealed(STORY_REV)));
  for (const rev of [OTHER_STORY_REV, REV, "head", null])
    await assert.rejects(
      grants.verify(verifyInput(resealed(rev))),
      refusedWith("unreadable", 401),
      String(rev),
    );
});

test("server: a revision grant's draft manifest read resolves its sealed revision as the person", async (t) => {
  const fixture = serverFixture();
  const reads = [];
  fixture.dependencies.storyManifests = {
    manifest: async (input) => {
      reads.push({
        actor: input.actor.id,
        documentId: input.documentId,
        view: input.view,
        revisionId: input.revisionId,
      });
      return { ...revisionManifest, revisionId: input.revisionId ?? null };
    },
  };
  const { port } = await startServer(t, fixture.dependencies);
  const revision = fixture.grants.mint({
    jobId: randomUUID(),
    actor: fixture.actor,
    manifest: revisionManifest,
    revisionId: STORY_REV,
  }).grant;
  const ok = await call(port, storyManifest("?view=revision-live"), {
    headers: { "X-Atlas-Render-Grant": revision },
  });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.revisionId, STORY_REV);
  assert.deepEqual(reads, [
    {
      actor: fixture.actor.id,
      documentId: STORY,
      view: "revision-live",
      revisionId: STORY_REV,
    },
  ]);
  // The publication's manifest is refused at the gate, never read.
  const refused = await call(port, storyManifest("?view=publication-live"), {
    headers: { "X-Atlas-Render-Grant": revision },
  });
  assert.equal(refused.status, 403);
  assert.equal(reads.length, 1);
  // An ordinary grant's draft read is the head's: no revision is pinned.
  const plain = fixture.grants.mint({
    jobId: randomUUID(),
    actor: fixture.actor,
    manifest,
  }).grant;
  const head = await call(port, storyManifest("?view=revision-live"), {
    headers: { "X-Atlas-Render-Grant": plain },
  });
  assert.equal(head.status, 200, head.text);
  assert.equal(reads.at(-1).revisionId, undefined);
});

test("an admitted revision grant hands the route story manifests pinned to its revision", async () => {
  const fixture = serverFixture();
  const reads = [];
  const base = {
    manifest: async (input) => {
      reads.push(input);
      return { story: input.documentId, revisionId: input.revisionId };
    },
  };
  const { grant } = fixture.grants.mint({
    jobId: randomUUID(),
    actor: fixture.actor,
    manifest: revisionManifest,
    revisionId: STORY_REV,
  });
  const path = storyManifest("?view=revision-live");
  const admitted = await admitRenderGrant({
    req: {
      method: "GET",
      url: path,
      headers: { host: HOST, [RENDER_GRANT_HEADER]: grant },
      headersDistinct: { host: [HOST], [RENDER_GRANT_HEADER]: [grant] },
    },
    res: { setHeader() {} },
    path,
    dependencies: { ...fixture.dependencies, storyManifests: base },
    requestId: "r1",
  });
  const pinned = admitted.dependencies.storyManifests;
  assert.notEqual(pinned, base, "the route never sees the unpinned service");
  const actor = fixture.actor;
  const drawn = await pinned.manifest({
    actor,
    documentId: STORY,
    view: "revision-live",
  });
  assert.equal(drawn.revisionId, STORY_REV);
  // Another story, another view or another revision asked through it: not-found, never read.
  for (const input of [
    { actor, documentId: randomUUID(), view: "revision-live" },
    { actor, documentId: STORY, view: "publication-live" },
    { actor, documentId: STORY, view: "revision-pinned" },
    {
      actor,
      documentId: STORY,
      view: "revision-live",
      revisionId: OTHER_STORY_REV,
    },
  ])
    await assert.rejects(pinned.manifest(input), (error) => {
      assert.equal(error.code, "not-found");
      return true;
    });
  assert.equal(reads.length, 1);
});

test("theme artwork render grants admit only their resolved hashes and remain read only", async () => {
  const actor = person();
  const { grants } = grantsFor(actor);
  const hash = "a".repeat(64);
  const target = `/api/v1/theme-artwork?image=sha256%3A${hash}`;
  const { grant } = grants.mint({
    jobId: randomUUID(),
    actor,
    manifest: { ...manifest, themeArtwork: [hash] },
  });
  const verified = await grants.verify(verifyInput(grant, { target }));
  assert.deepEqual(verified.claims.scope.artwork, [hash]);
  await assert.rejects(
    grants.verify(
      verifyInput(grant, { target: target.replace(hash, "b".repeat(64)) }),
    ),
    refusedWith("path", 403),
  );
  await assert.rejects(
    grants.verify(verifyInput(grant, { method: "POST", target })),
    (error) => error.status === 403,
  );
  const old = grants.mint({ jobId: randomUUID(), actor, manifest }).grant;
  await assert.rejects(
    grants.verify(verifyInput(old, { target })),
    refusedWith("path", 403),
  );
});

test("server: theme artwork grants read exact scoped bytes as the person", async (t) => {
  const fixture = serverFixture();
  const hash = "a".repeat(64);
  fixture.dependencies.themeArtwork = {
    read: async ({ actor, image }) => {
      assert.equal(actor.id, fixture.actor.id);
      assert.ok(actor.writableUntil < Date.now(), "read-only actor");
      assert.equal(image, `sha256:${hash}`);
      fixture.calls.push("themeArtwork.read");
      return { mediaType: "image/png", hash, bytes: Buffer.from("png") };
    },
  };
  const { port } = await startServer(t, fixture.dependencies);
  const { grant } = fixture.grants.mint({
    jobId: randomUUID(),
    actor: fixture.actor,
    manifest: { ...manifest, themeArtwork: [hash] },
  });
  const headers = { "X-Atlas-Render-Grant": grant };
  const target = `/api/v1/theme-artwork?image=sha256%3A${hash}`;
  const read = await call(port, target, { headers });
  assert.equal(read.status, 200, read.text);
  assert.equal(read.text, "png");
  assert.equal(read.headers["content-type"], "image/png");
  assert.equal(read.headers["x-atlas-render"], "grant");
  const refused = await call(port, target.replace(hash, "b".repeat(64)), {
    headers,
  });
  assert.equal(refused.status, 403);
  assert.deepEqual(fixture.calls, ["themeArtwork.read"]);
});

test("theme font render grants admit only their resolved hashes and remain read only (DG-549)", async () => {
  assert.ok(GRANT_DEPENDENCIES.includes("themeFonts"));
  const actor = person();
  const { grants } = grantsFor(actor);
  const hash = "c".repeat(64);
  const target = `/api/v1/theme-fonts?font=sha256%3A${hash}`;
  const { grant } = grants.mint({
    jobId: randomUUID(),
    actor,
    manifest: { ...manifest, themeFonts: [hash] },
  });
  const verified = await grants.verify(verifyInput(grant, { target }));
  assert.deepEqual(verified.claims.scope.fonts, [hash]);
  assert.equal(verified.claims.scope.artwork, undefined);
  await assert.rejects(
    grants.verify(
      verifyInput(grant, { target: target.replace(hash, "d".repeat(64)) }),
    ),
    refusedWith("path", 403),
  );
  // A font hash does not open the picture read, nor a picture hash the font read.
  await assert.rejects(
    grants.verify(
      verifyInput(grant, {
        target: `/api/v1/theme-artwork?image=sha256%3A${hash}`,
      }),
    ),
    refusedWith("path", 403),
  );
  await assert.rejects(
    grants.verify(verifyInput(grant, { method: "POST", target })),
    (error) => error.status === 403,
  );
  const old = grants.mint({ jobId: randomUUID(), actor, manifest }).grant;
  await assert.rejects(
    grants.verify(verifyInput(old, { target })),
    refusedWith("path", 403),
  );
});

test("server: theme font grants read exact scoped bytes as the person (DG-549)", async (t) => {
  const fixture = serverFixture();
  const hash = "c".repeat(64);
  fixture.dependencies.themeFonts = {
    authorizeUpload: async () => {
      throw new Error("no upload under a grant");
    },
    upload: async () => {
      throw new Error("no upload under a grant");
    },
    known: async () => new Map(),
    read: async ({ actor, font }) => {
      assert.equal(actor.id, fixture.actor.id);
      assert.ok(actor.writableUntil < Date.now(), "read-only actor");
      assert.equal(font, `sha256:${hash}`);
      fixture.calls.push("themeFonts.read");
      return { mediaType: "font/woff2", hash, bytes: Buffer.from("wOF2") };
    },
  };
  const { port } = await startServer(t, fixture.dependencies);
  const { grant } = fixture.grants.mint({
    jobId: randomUUID(),
    actor: fixture.actor,
    manifest: { ...manifest, themeFonts: [hash] },
  });
  const headers = { "X-Atlas-Render-Grant": grant };
  const target = `/api/v1/theme-fonts?font=sha256%3A${hash}`;
  const read = await call(port, target, { headers });
  assert.equal(read.status, 200, read.text);
  assert.equal(read.text, "wOF2");
  assert.equal(read.headers["content-type"], "font/woff2");
  assert.equal(read.headers["x-atlas-render"], "grant");
  const refused = await call(port, target.replace(hash, "d".repeat(64)), {
    headers,
  });
  assert.equal(refused.status, 403);
  assert.deepEqual(fixture.calls, ["themeFonts.read"]);
});

test("server: a diagram's own design picture is read under a grant only by a hash the grant carries (DG-569)", async (t) => {
  const fixture = serverFixture();
  const hash = "a".repeat(64);
  const other = "b".repeat(64);
  const reads = [];
  for (const name of [
    "readDesign",
    "writeDesignArt",
    "writeDesignLayout",
    "addDesignPiece",
    "retireDesignPiece",
    "undoDesign",
  ])
    fixture.dependencies.catalog[name] = async () => {
      throw new Error(`${name} is never reached with a grant`);
    };
  fixture.dependencies.catalog.readDesignArt = async ({
    actor,
    slug,
    revision,
  }) => {
    assert.equal(actor.id, fixture.actor.id);
    assert.ok(actor.writableUntil < Date.now(), "read-only actor");
    reads.push(`${slug}/${revision}`);
    return {
      mediaType: "image/svg+xml",
      revision,
      bytes: Buffer.from("<svg/>"),
    };
  };
  const { port } = await startServer(t, fixture.dependencies);
  const mint = (themeArtwork) => ({
    "X-Atlas-Render-Grant": fixture.grants.mint({
      jobId: randomUUID(),
      actor: fixture.actor,
      manifest: { ...manifest, ...(themeArtwork ? { themeArtwork } : {}) },
    }).grant,
  });
  const headers = mint([hash]);
  const target = `/api/catalog/design-art/streak-light/${hash}.svg`;
  const read = await call(port, target, { headers });
  assert.equal(read.status, 200, read.text);
  assert.equal(read.text, "<svg/>");
  assert.equal(read.headers["content-type"], "image/svg+xml");
  assert.equal(read.headers["x-atlas-render"], "grant");
  for (const refused of [
    target.replace(hash, other),
    `${target}?x=1`,
    target.replace(".svg", ".gif"),
    target.replace("streak-light", "Streak"),
    target.replace("streak-light", "a/b"),
    "/api/catalog/design",
    "/api/catalog/all",
  ])
    assert.equal(
      (await call(port, refused, { headers })).status,
      403,
      `${refused} is outside the grant`,
    );
  // Encoded slashes and dot segments: outside the grant, whether the server refuses the path
  // first (400) or the grant does (403).
  for (const path of [
    target.replace("streak-light", "a%2Fb"),
    target.replace("streak-light", "a%2fb"),
    target.replace("streak-light", "a%5Cb"),
    target.replace("streak-light", ".."),
    target.replace("streak-light", "%2e%2e"),
    target.replace("streak-light/", "streak-light/../streak-light/"),
    target.replace("streak-light/", "streak-light/./"),
    target.replace("streak-light/", "streak-light//"),
  ]) {
    await assert.rejects(
      fixture.grants.verify({
        ...verifyInput(headers["X-Atlas-Render-Grant"]),
        target: path,
      }),
      refusedWith("path", 403),
      path,
    );
    const { status } = await call(port, path, { headers });
    assert.ok([400, 403].includes(status), `${path}: ${status}`);
  }
  assert.equal(
    (await call(port, target, { headers, method: "POST" })).status,
    403,
  );
  // A story whose design sets no picture carries no hash, so nothing opens.
  assert.equal((await call(port, target, { headers: mint(null) })).status, 403);
  assert.deepEqual(reads, [`streak-light/${hash}`]);
});

test("an expired grant reads no design picture, whatever hash it carries (DG-569)", async () => {
  const actor = person();
  let now = Date.now();
  const { grants } = grantsFor(actor, { clock: () => now });
  const hash = "a".repeat(64);
  const { grant } = grants.mint({
    jobId: randomUUID(),
    actor,
    manifest: { ...manifest, themeArtwork: [hash] },
  });
  const read = {
    ...verifyInput(grant),
    target: `/api/catalog/design-art/streak-light/${hash}.svg`,
  };
  await grants.verify(read);
  now += RENDER_GRANT_TTL_MS;
  await assert.rejects(grants.verify(read), refusedWith("expired", 401));
});
