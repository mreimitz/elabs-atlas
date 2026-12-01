import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import {
  ANNOUNCEMENT_LIMITS,
  announcementBatches,
  announcementDraft,
  announcementFingerprint,
  announcementSummary,
  createAnnouncementServices,
} from "../../server/managed/announcement-services.mjs";
import { ANNOUNCEMENT_BATCH_SIZE } from "../../server/managed/repositories/announcements.mjs";
import { BULK_MAIL_BCC_MAX } from "../../server/managed/directory.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { createMail } from "../../server/managed/mail.mjs";
import { EMAIL_ATTACHMENTS } from "../../server/managed/atlas-email.mjs";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import {
  ANNOUNCEMENT_REFUSALS,
  announcementAdapter,
  announcementRoutes,
} from "../../server/managed/routes/announcements.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

// DG-312 announcement emails: the batching, the history summary, the
// services over an in-memory store (recipients, batches of at most 100
// people, idempotency, partial failure and retry, the test to the sender
// only) and the routes' order (a non-administrator's 404 before anything
// else). The SQL, grants and claims against PostgreSQL are in the DB suite
// (scripts/integration/managed-announcements.test.mjs).

const tenantId = "11111111-1111-4111-8111-111111111111";
const ADMIN = "66666666-6666-4666-8666-666666666666";
const ADMIN_OBJECT = "77777777-7777-4777-8777-777777777777";
const OTHER_ADMIN = "88888888-8888-4888-8888-888888888888";
const NOW = Date.parse("2026-11-03T12:00:00.000Z");
const VERSION = "1.261103.120000";
const ORIGIN = "https://atlas.example";
const actorOf = (id, objectId) => ({
  id,
  tenantId,
  objectId,
  eligible: true,
  complete: true,
  identityVersion: "1",
  sessionVersion: "1",
  groupIds: [],
  verifiedAt: NOW - 1000,
  expiresAt: NOW + 3_600_000,
});
const admin = actorOf(ADMIN, ADMIN_OBJECT);
const hex = (n, width) => n.toString(16).padStart(width, "0");
const personId = (n) => `aaaaaaaa-0000-4000-8000-${hex(n, 12)}`;
const objectOf = (n) => `bbbbbbbb-0000-4000-8000-${hex(n, 12)}`;
const draft = (over = {}) => ({
  subject: "Atlas news",
  text: "Hello **everyone**.\n\n- one\n- two",
  releaseVersion: null,
  ...over,
});
const RELEASES = [
  {
    version: VERSION,
    date: "2026-11-03",
    title: "Announcements",
    paragraphs: ["Announcements", "Administrators can email everyone."],
    changes: [{ type: "new", text: "Announcement emails." }],
  },
];

/**
 * An in-memory store for the announcement paths, with the semantics of the
 * repository's SQL: recipients are signed-in or invited, unsuspended people
 * of the tenant other than the sender; a claim moves one batch from an
 * allowed status to `sending` atomically.
 */
function memoryStore({ people = 0, extra = [] } = {}) {
  const subjects = new Map();
  const add = (subject) =>
    subjects.set(subject.id, {
      tenantId,
      atlasAdministrator: false,
      suspendedAt: null,
      lastSignInAt: "2026-11-01T00:00:00.000Z",
      invited: false,
      ...subject,
    });
  add({
    id: ADMIN,
    objectId: ADMIN_OBJECT,
    displayName: "Alex Admin",
    atlasAdministrator: true,
  });
  add({
    id: OTHER_ADMIN,
    objectId: "99999999-9999-4999-8999-999999999999",
    displayName: "Olive Other",
    atlasAdministrator: true,
  });
  for (let n = 1; n <= people; n += 1)
    add({ id: personId(n), objectId: objectOf(n), displayName: `P${n}` });
  for (const subject of extra) add(subject);
  const announcements = [];
  const batches = [];
  const tests = [];
  const audit = [];
  const locks = [];
  const recipients = (senderId) =>
    [...subjects.values()]
      .filter(
        (s) =>
          s.id !== senderId &&
          s.suspendedAt === null &&
          (s.lastSignInAt !== null || s.invited),
      )
      .map((s) => s.id)
      .sort();
  const row = (a) => ({
    ...a,
    senderName: subjects.get(a.senderId).displayName,
  });
  const iso = (d) => new Date(d).toISOString();
  const tx = {
    policyEpoch: 1,
    canWrite() {
      return true;
    },
    write() {},
    audit: { append: async (entry) => audit.push(entry) },
    subjects: { get: async (id) => subjects.get(id) ?? null },
    readModels: {
      subjects: { get: async ({ id }) => subjects.get(id) ?? null },
      withMetadataBudget: () => ({
        subjects: { get: async ({ id }) => subjects.get(id) ?? null },
      }),
    },
    announcements: {
      lock: async ({ scope }) => locks.push(scope),
      recipientCount: async ({ senderId }) => recipients(senderId).length + 1,
      recipientIds: async ({ senderId }) => recipients(senderId),
      objectIds: async ({ ids }) =>
        new Map(
          ids
            .map((id) => subjects.get(id))
            .filter((s) => s && s.suspendedAt === null)
            .map((s) => [s.id, s.objectId]),
        ),
      findByKey: async ({ senderId, idempotencyKey }) =>
        announcements.find(
          (a) => a.senderId === senderId && a.idempotencyKey === idempotencyKey,
        ) ?? null,
      findRecent: async ({ fingerprint, since }) =>
        announcements.find(
          (a) => a.fingerprint === fingerprint && a.createdAt >= iso(since),
        ) ?? null,
      get: async ({ id }) => {
        const found = announcements.find((a) => a.id === id);
        return found ? row(found) : null;
      },
      list: async ({ limit }) =>
        announcements.slice().reverse().slice(0, limit).map(row),
      batches: async ({ ids }) =>
        batches
          .filter((b) => ids.includes(b.announcementId))
          .map((b) => ({
            ...b,
            people: b.recipientIds.length + (b.position === 0 ? 1 : 0),
          })),
      create: async ({ batches: groups, now, body, ...rest }) => {
        announcements.push({
          ...rest,
          body,
          createdAt: iso(now),
          sentAt: null,
        });
        groups.forEach((recipientIds, position) =>
          batches.push({
            announcementId: rest.id,
            position,
            recipientIds,
            status: "pending",
            attempts: 0,
            addressed: null,
            skipped: null,
            reason: null,
            claimedAt: null,
            finishedAt: null,
          }),
        );
      },
      claimBatch: async ({ announcementId, position, from, at }) => {
        const b = batches.find(
          (x) => x.announcementId === announcementId && x.position === position,
        );
        if (!b || !from.includes(b.status)) return null;
        Object.assign(b, {
          status: "sending",
          attempts: b.attempts + 1,
          reason: null,
          claimedAt: iso(at),
          finishedAt: null,
        });
        return { ...b };
      },
      finishBatch: async ({
        announcementId,
        position,
        at,
        status,
        addressed = null,
        skipped = null,
        reason = null,
        now,
      }) => {
        const b = batches.find(
          (x) => x.announcementId === announcementId && x.position === position,
        );
        if (!b || b.status !== "sending" || b.claimedAt !== iso(at))
          return false;
        Object.assign(b, {
          status,
          addressed,
          skipped,
          reason,
          finishedAt: iso(now),
        });
        return true;
      },
      failPending: async ({ announcementId, reason, now }) => {
        for (const b of batches)
          if (b.announcementId === announcementId && b.status === "pending")
            Object.assign(b, {
              status: "failed",
              reason,
              finishedAt: iso(now),
            });
      },
      markSent: async ({ announcementId, now }) => {
        const a = announcements.find((x) => x.id === announcementId);
        if (
          a.sentAt === null &&
          batches.every(
            (b) => b.announcementId !== announcementId || b.status === "sent",
          )
        )
          a.sentAt = iso(now);
      },
    },
    announcementTests: {
      countSince: async ({ senderId, since }) =>
        tests.filter((t) => t.senderId === senderId && t.at >= iso(since))
          .length,
      tested: async ({ senderId, fingerprint }) =>
        tests.some(
          (t) =>
            t.senderId === senderId &&
            t.fingerprint === fingerprint &&
            t.status === "sent",
        ),
      create: async ({ id, senderId, fingerprint, now }) =>
        tests.push({
          id,
          senderId,
          fingerprint,
          at: iso(now),
          status: "sending",
        }),
      finish: async ({ id, status }) => {
        const t = tests.find((x) => x.id === id && x.status === "sending");
        if (t) t.status = status;
      },
    },
  };
  return {
    subjects,
    announcements,
    batches,
    tests,
    audit,
    locks,
    read: async (fn) => fn(tx),
    transaction: async (fn) => fn(tx),
  };
}

function servicesWith(
  store,
  { sendBulkMail, clock, origin = ORIGIN, mail } = {},
) {
  let now = NOW;
  const time = clock ?? (() => now);
  return createAnnouncementServices({
    context: {
      store,
      settings: { tenantId },
      clock: time,
      authenticate: async () => ({
        now: time(),
        readBudget: { metadataBytes: 1_000_000 },
      }),
    },
    directory: sendBulkMail ? { sendBulkMail } : undefined,
    ...(mail ? { mail } : {}),
    origin,
    releases: async () => RELEASES,
  });
}

/** A mail service that records every message; `outcome(call)` answers it. */
function mailbox(outcome = () => undefined) {
  const sent = [];
  const sendBulkMail = async (message) => {
    sent.push(message);
    const answer = await outcome(sent.length, message);
    return (
      answer ?? {
        status: "sent",
        addressed: message.bcc.length,
        skipped: 0,
      }
    );
  };
  return { sent, sendBulkMail };
}

test("batches hold at most 99 others, so a message never has more than 100 recipients", () => {
  assert.equal(ANNOUNCEMENT_BATCH_SIZE, 99);
  assert.equal(BULK_MAIL_BCC_MAX, 99);
  assert.deepEqual(announcementBatches([]), [[]]);
  const ids = Array.from({ length: 250 }, (_, n) => personId(n + 1));
  const split = announcementBatches(ids);
  assert.deepEqual(
    split.map((batch) => batch.length),
    [99, 99, 52],
  );
  assert.deepEqual(split.flat(), ids);
  assert.deepEqual(
    announcementBatches(ids.slice(0, 99)).map((b) => b.length),
    [99],
  );
  assert.deepEqual(
    announcementBatches(ids.slice(0, 100)).map((b) => b.length),
    [99, 1],
  );
});

test("the draft: subject one trimmed line of at most 255 points, text with something to show", () => {
  assert.deepEqual(announcementDraft(draft({ subject: "  Hi  " })), {
    subject: "Hi",
    text: draft().text,
    releaseVersion: null,
  });
  for (const subject of [
    "",
    "   ",
    "two\nlines",
    "tab\there",
    "x".repeat(256),
    "\uD800",
  ])
    assert.throws(
      () => announcementDraft(draft({ subject })),
      (error) => error instanceof StoreError || error?.code === "invalid-input",
      JSON.stringify(subject),
    );
  assert.equal(
    announcementDraft(draft({ subject: "😀".repeat(255) })).subject.length,
    510,
  );
  for (const text of ["", "\n\n  \n", "x".repeat(10001)])
    assert.throws(
      () => announcementDraft(draft({ text })),
      JSON.stringify(text.slice(0, 9)),
    );
  // Addresses never come from the request: the draft has no such field.
  for (const field of ["to", "bcc", "recipients"])
    assert.throws(() =>
      announcementDraft({ ...draft(), [field]: ["x@example.test"] }),
    );
  // The fingerprint is the subject, text and release choice exactly.
  const base = announcementFingerprint(draft());
  assert.equal(base, announcementFingerprint(draft()));
  assert.notEqual(base, announcementFingerprint(draft({ subject: "Other" })));
  assert.notEqual(base, announcementFingerprint(draft({ text: "Other" })));
  assert.notEqual(
    base,
    announcementFingerprint(draft({ releaseVersion: VERSION })),
  );
});

test("the summary: sending, sent, partly failed and failed; a long-claimed batch is uncertain", () => {
  const row = {
    id: randomUUID(),
    subject: "S",
    releaseVersion: null,
    senderId: ADMIN,
    senderName: "Alex Admin",
    createdAt: new Date(NOW).toISOString(),
    sentAt: null,
    recipientCount: 150,
  };
  const b = (status, people, extra = {}) => ({
    status,
    people,
    reason: null,
    claimedAt: new Date(NOW).toISOString(),
    ...extra,
  });
  const at = (batches, now = NOW) =>
    announcementSummary(row, batches, { actorId: ADMIN, now });
  assert.equal(at([b("sent", 100), b("pending", 50)]).status, "sending");
  assert.equal(at([b("sent", 100), b("sent", 50)]).status, "sent");
  const partly = at([
    b("sent", 100),
    b("failed", 50, { reason: "unavailable" }),
  ]);
  assert.equal(partly.status, "partly-failed");
  assert.equal(partly.failedBatches, 1);
  assert.equal(partly.failedPeople, 50);
  assert.equal(partly.sentPeople, 100);
  assert.equal(partly.failureReason, "unavailable");
  assert.equal(
    at([b("failed", 100, { reason: "consent-required" })]).status,
    "failed",
  );
  const stuck = at(
    [b("sent", 100), b("sending", 50)],
    NOW + ANNOUNCEMENT_LIMITS.stuckMs,
  );
  assert.equal(stuck.status, "partly-failed");
  assert.equal(stuck.uncertainPeople, 50);
  assert.equal(stuck.failedBatches, 0);
  assert.equal(at([b("sending", 1)], NOW + 1000).status, "sending");
  assert.equal(at([]).mine, true);
  assert.equal(
    announcementSummary(row, [], { actorId: OTHER_ADMIN, now: NOW }).mine,
    false,
  );
});

test("send: everyone signed in or invited and not suspended, once each, in batches of 99 BCC with the sender To", async () => {
  const store = memoryStore({
    people: 200,
    extra: [
      {
        id: personId(901),
        objectId: objectOf(901),
        displayName: "Suspended",
        suspendedAt: "2026-10-01T00:00:00.000Z",
      },
      {
        id: personId(902),
        objectId: objectOf(902),
        displayName: "Invited",
        lastSignInAt: null,
        invited: true,
      },
      {
        id: personId(903),
        objectId: objectOf(903),
        displayName: "Never signed in, not invited",
        lastSignInAt: null,
      },
    ],
  });
  const mail = mailbox();
  const services = servicesWith(store, mail);
  const overview = await services.overview({ actor: admin });
  // 200 + the other administrator + invited + the sender.
  assert.equal(overview.recipients, 203);
  assert.equal(overview.email, true);
  const result = await services.send({
    actor: admin,
    input: draft(),
    idempotencyKey: randomUUID(),
    requestId: "req-1",
  });
  assert.equal(result.status, "sent");
  assert.equal(result.recipients, 203);
  assert.equal(result.batches, 3);
  assert.equal(mail.sent.length, 3);
  for (const message of mail.sent) {
    assert.ok(message.bcc.length <= 99);
    assert.equal(message.subject, "Atlas news");
    assert.match(message.html, /Hello <strong[^>]*>everyone<\/strong>/);
  }
  const all = mail.sent.flatMap((m) => m.bcc);
  assert.ok(!all.includes(objectOf(901)), "suspended people are left out");
  assert.ok(!all.includes(objectOf(903)), "never signed in nor invited");
  assert.ok(all.includes(objectOf(902)), "invited people are included");
  assert.ok(!all.includes(ADMIN_OBJECT), "the sender is To, never BCC");
  assert.equal(new Set(all).size, all.length, "each object once");
  assert.equal(all.filter((id) => id === objectOf(1)).length, 1);
  assert.equal(store.announcements.length, 1);
  assert.notEqual(store.announcements[0].sentAt, null);
  assert.deepEqual(
    store.audit.map((e) => [e.action, e.details.batches]),
    [["admin.announcements.send", 3]],
  );
});

test("send is idempotent: the same key never sends twice; another key for the same draft is refused for a day", async () => {
  const store = memoryStore({ people: 120 });
  const mail = mailbox();
  const services = servicesWith(store, mail);
  const key = randomUUID();
  const first = await services.send({
    actor: admin,
    input: draft(),
    idempotencyKey: key,
    requestId: "r1",
  });
  assert.equal(mail.sent.length, 2);
  // A double click, a retried request or a reload: the same answer, no mail.
  const again = await Promise.all([
    services.send({
      actor: admin,
      input: draft(),
      idempotencyKey: key,
      requestId: "r2",
    }),
    services.send({
      actor: admin,
      input: draft(),
      idempotencyKey: key,
      requestId: "r3",
    }),
  ]);
  for (const replay of again) assert.equal(replay.id, first.id);
  assert.equal(mail.sent.length, 2);
  assert.equal(store.announcements.length, 1);
  // The same key with another draft.
  await assert.rejects(
    services.send({
      actor: admin,
      input: draft({ subject: "Other" }),
      idempotencyKey: key,
      requestId: "r4",
    }),
    (error) =>
      error.code === "conflict" && error.reason === "idempotency-conflict",
  );
  // The same draft under a new key.
  await assert.rejects(
    services.send({
      actor: admin,
      input: draft(),
      idempotencyKey: randomUUID(),
      requestId: "r5",
    }),
    (error) =>
      error.code === "conflict" && error.reason === "announcement-duplicate",
  );
  assert.equal(mail.sent.length, 2);
  assert.ok(ANNOUNCEMENT_REFUSALS["announcement-duplicate"]);
  // The sends serialize on the tenant.
  assert.ok(store.locks.every((scope) => scope === tenantId));
});

test("partial failure: the failed batches and their people are shown; retry resends only those", async () => {
  const store = memoryStore({ people: 250 });
  // Batch 2 of 3 certainly fails; the rest still pending fail with it.
  const mail = mailbox((n) =>
    n === 2 ? { status: "unavailable" } : undefined,
  );
  const services = servicesWith(store, mail);
  const sent = await services.send({
    actor: admin,
    input: draft(),
    idempotencyKey: randomUUID(),
    requestId: "r1",
  });
  assert.equal(mail.sent.length, 2);
  assert.equal(sent.status, "partly-failed");
  assert.equal(sent.failedBatches, 2);
  // 251 recipients: batch 0 is the sender + 99, batch 1 is 99, batch 2 is 53.
  assert.equal(sent.sentPeople, 100);
  assert.equal(sent.failedPeople, 99 + 53);
  assert.equal(sent.failureReason, "unavailable");
  assert.equal(store.announcements[0].sentAt, null);
  const firstBatch = mail.sent[0].bcc;
  // Retry: only the failed batches leave, the sent one never again.
  mail.sent.length = 0;
  const retried = await servicesWith(store, mailbox()).retry({
    actor: admin,
    id: sent.id,
    requestId: "r2",
  });
  assert.equal(retried.status, "sent");
  assert.equal(retried.failedBatches, 0);
  assert.notEqual(store.announcements[0].sentAt, null);
  const resent = store.batches.filter((b) => b.attempts === 2);
  assert.deepEqual(
    resent.map((b) => b.position),
    [1],
  );
  assert.deepEqual(
    store.batches.map((b) => [b.position, b.status, b.attempts]),
    [
      [0, "sent", 1],
      [1, "sent", 2],
      [2, "sent", 1],
    ],
  );
  // A further retry sends nothing.
  const quiet = mailbox();
  await servicesWith(store, quiet).retry({
    actor: admin,
    id: sent.id,
    requestId: "r3",
  });
  assert.equal(quiet.sent.length, 0);
  assert.ok(firstBatch.length === 99);
  assert.deepEqual(
    store.audit.map((e) => [e.action, e.details.batches]),
    [
      ["admin.announcements.send", 1],
      ["admin.announcements.retry", 2],
    ],
  );
});

test("an uncertain batch is never sent again; only its sender may retry", async () => {
  const store = memoryStore({ people: 150 });
  const services = servicesWith(
    store,
    mailbox((n) => (n === 1 ? { status: "uncertain" } : undefined)),
  );
  const sent = await services.send({
    actor: admin,
    input: draft(),
    idempotencyKey: randomUUID(),
    requestId: "r1",
  });
  assert.equal(sent.status, "partly-failed");
  assert.equal(sent.uncertainPeople, 100);
  assert.equal(sent.failedPeople, 52);
  const retry = mailbox();
  await servicesWith(store, retry).retry({
    actor: admin,
    id: sent.id,
    requestId: "r2",
  });
  assert.equal(retry.sent.length, 1, "only the failed batch");
  assert.equal(store.batches[0].status, "uncertain");
  const other = actorOf(OTHER_ADMIN, "99999999-9999-4999-8999-999999999999");
  await assert.rejects(
    servicesWith(store, mailbox()).retry({
      actor: other,
      id: sent.id,
      requestId: "r3",
    }),
    (error) => error.reason === "announcement-sender",
  );
});

test("consent or a lost sign-in before the first batch is the error, and the batches wait for a retry", async () => {
  for (const code of ["consent-required", "directory-sign-in-required"]) {
    const store = memoryStore({ people: 120 });
    const services = servicesWith(
      store,
      mailbox(() => {
        throw new IdentityError(code);
      }),
    );
    const key = randomUUID();
    await assert.rejects(
      services.send({
        actor: admin,
        input: draft(),
        idempotencyKey: key,
        requestId: "r",
      }),
      { code },
    );
    assert.deepEqual(
      store.batches.map((b) => [b.status, b.reason]),
      [
        ["failed", code],
        ["failed", code],
      ],
    );
    assert.equal(store.audit.length, 0);
    // After the consent sign-in the same key sends the failed batches.
    const mail = mailbox();
    const replay = await servicesWith(store, mail).send({
      actor: admin,
      input: draft(),
      idempotencyKey: key,
      requestId: "r2",
    });
    assert.equal(replay.status, "sent");
    assert.equal(mail.sent.length, 2);
  }
});

test("a person who stops being an administrator mid-send sends no further batch", async () => {
  const store = memoryStore({ people: 250 });
  const services = servicesWith(
    store,
    mailbox((n) => {
      if (n === 1) store.subjects.get(ADMIN).atlasAdministrator = false;
    }),
  );
  await assert.rejects(
    services.send({
      actor: admin,
      input: draft(),
      idempotencyKey: randomUUID(),
      requestId: "r",
    }),
    { code: "not-found" },
  );
  assert.deepEqual(
    store.batches.map((b) => b.status),
    ["sent", "pending", "pending"],
  );
});

test("the test goes to the sender alone, prefixed [Test], at most 10 an hour, and marks the draft tested", async () => {
  const store = memoryStore({ people: 30 });
  const mail = mailbox();
  const services = servicesWith(store, mail);
  const before = await services.preview({ actor: admin, input: draft() });
  assert.equal(before.tested, false);
  assert.equal(before.recipients, 32);
  assert.equal(before.subject, "Atlas news");
  const result = await services.sendTest({
    actor: admin,
    input: draft(),
    requestId: "r",
  });
  assert.deepEqual(result, {
    status: "sent",
    reason: null,
    tested: true,
    remaining: 9,
  });
  assert.equal(mail.sent.length, 1);
  assert.deepEqual(mail.sent[0].bcc, [], "nobody but the sender");
  assert.equal(mail.sent[0].subject, "[Test] Atlas news");
  assert.equal(store.announcements.length, 0, "a test records no announcement");
  assert.equal(
    (await services.preview({ actor: admin, input: draft() })).tested,
    true,
  );
  // Another release choice is another version of the draft.
  assert.equal(
    (
      await services.preview({
        actor: admin,
        input: draft({ releaseVersion: VERSION }),
      })
    ).tested,
    false,
  );
  for (let n = 0; n < 9; n += 1)
    await services.sendTest({ actor: admin, input: draft(), requestId: "r" });
  await assert.rejects(
    services.sendTest({ actor: admin, input: draft(), requestId: "r" }),
    { code: "capacity-exceeded" },
  );
  assert.equal(mail.sent.length, 10);
  // A test that did not leave does not count as tested.
  const fresh = memoryStore();
  const failing = servicesWith(
    fresh,
    mailbox(() => ({ status: "refused" })),
  );
  const refused = await failing.sendTest({
    actor: admin,
    input: draft(),
    requestId: "r",
  });
  assert.deepEqual(refused, {
    status: "failed",
    reason: "refused",
    tested: false,
    remaining: 9,
  });
  assert.equal(
    (await failing.preview({ actor: admin, input: draft() })).tested,
    false,
  );
});

test("the preview is the email itself with its images inline, and the release notes when chosen", async () => {
  const store = memoryStore();
  const services = servicesWith(store, mailbox());
  const plain = await services.preview({ actor: admin, input: draft() });
  assert.doesNotMatch(plain.html, /cid:/);
  // The active pack's email images (brand.email; a pack's own check pins its images).
  const images = EMAIL_ATTACHMENTS.length;
  assert.equal(/data:image\/png;base64,/.test(plain.html), images > 0);
  // Every image whole, the dark ones too: a logo's image ID is the start of its
  // dark variant's, so a plain text replace broke the dark logo.
  const sources = [...plain.html.matchAll(/src="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(sources.length >= images, `${sources.length} images`);
  for (const src of sources)
    assert.match(src, /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/);
  assert.equal(
    new Set(sources).size,
    images,
    "light and dark logo and picture",
  );
  assert.match(plain.html, />Open Atlas</);
  assert.equal(plain.releaseDetail, null);
  const notes = await services.preview({
    actor: admin,
    input: draft({ releaseVersion: VERSION }),
  });
  assert.match(
    notes.html,
    new RegExp(`What's new in ${VERSION.replaceAll(".", "\\.")}`),
  );
  assert.match(notes.html, />See what(&#39;|')s new</);
  assert.match(
    notes.html,
    new RegExp(
      `href="${ORIGIN}/#settings&amp;release=${VERSION.replaceAll(".", "\\.")}"`,
    ),
  );
  assert.equal(notes.releaseDetail, "full");
  await assert.rejects(
    services.preview({
      actor: admin,
      input: draft({ releaseVersion: "9.9.9" }),
    }),
    { code: "invalid-input" },
  );
});

test("without a mail service the overview says so and test and send are unavailable", async () => {
  const store = memoryStore({ people: 3 });
  const services = servicesWith(store, {});
  assert.equal((await services.overview({ actor: admin })).email, false);
  for (const call of [
    () => services.sendTest({ actor: admin, input: draft(), requestId: "r" }),
    () =>
      services.send({
        actor: admin,
        input: draft(),
        idempotencyKey: randomUUID(),
        requestId: "r",
      }),
  ])
    await assert.rejects(call(), (error) => error.reason === "email");
  assert.equal(store.announcements.length, 0);
});

test("DG-403 B2: with email off (ATLAS_MAIL none) the overview says so and test, send and retry are 409 conflict, writing nothing", async () => {
  const store = memoryStore({ people: 3 });
  // A stopped announcement from before email was turned off.
  const failing = mailbox(() => ({ status: "unavailable" }));
  const stopped = await servicesWith(store, failing).send({
    actor: admin,
    input: draft({ subject: "Before" }),
    idempotencyKey: randomUUID(),
    requestId: "r0",
  });
  assert.equal(stopped.status, "failed");
  const off = createMail({ identityKind: "development" });
  assert.equal(off.adapter, "none");
  const services = servicesWith(store, { mail: off });
  assert.equal((await services.overview({ actor: admin })).email, false);
  const before = JSON.stringify(store.batches);
  for (const call of [
    () => services.sendTest({ actor: admin, input: draft(), requestId: "r" }),
    () =>
      services.send({
        actor: admin,
        input: draft(),
        idempotencyKey: randomUUID(),
        requestId: "r",
      }),
    () => services.retry({ actor: admin, id: stopped.id, requestId: "r" }),
  ])
    await assert.rejects(
      call(),
      (error) => error.code === "conflict" && error.reason === "email",
    );
  assert.equal(store.announcements.length, 1);
  assert.equal(JSON.stringify(store.batches), before);
});

test("every service answers a non-administrator not-found", async () => {
  const store = memoryStore({ people: 3 });
  store.subjects.get(personId(1)).displayName = "Employee";
  const employee = actorOf(personId(1), objectOf(1));
  const mail = mailbox();
  const services = servicesWith(store, mail);
  for (const call of [
    () => services.gate({ actor: employee }),
    () => services.overview({ actor: employee }),
    () => services.preview({ actor: employee, input: draft() }),
    () =>
      services.sendTest({ actor: employee, input: draft(), requestId: "r" }),
    () =>
      services.send({
        actor: employee,
        input: draft(),
        idempotencyKey: randomUUID(),
        requestId: "r",
      }),
  ])
    await assert.rejects(call(), { code: "not-found" });
  assert.equal(mail.sent.length, 0);
  assert.equal(store.announcements.length, 0);
});

// The routes, over a dispatcher with the same body rules as app.mjs.
const TENANT = tenantId;
const actors = {
  admin: { ...admin, sessionId: randomUUID() },
  employee: { ...actorOf(personId(1), objectOf(1)), sessionId: randomUUID() },
};
const identity = {
  async authenticate({ sessionToken }) {
    const actor = actors[sessionToken];
    if (!actor) throw new IdentityError("authentication-required");
    return actor;
  },
  authenticateUnsafe(input) {
    return unsafeThenAuthenticate(this, input);
  },
  async assertUnsafe({ origin, csrfToken }) {
    if (origin !== ORIGIN || csrfToken !== "csrf")
      throw new IdentityError("csrf-invalid");
    return true;
  },
};
function stubServices() {
  const calls = [];
  const record = (name) => async (input) => {
    calls.push([name, input]);
    return {};
  };
  return {
    calls,
    services: {
      overview: record("overview"),
      preview: record("preview"),
      sendTest: record("sendTest"),
      send: record("send"),
      retry: record("retry"),
    },
    admin: {
      gate: async ({ actor }) => {
        calls.push(["gate", { actor }]);
        if (actor.id !== admin.id) throw new StoreError("not-found");
      },
    },
  };
}
async function serve(t, dependencies) {
  const match = compileRoutes([announcementRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const route = match(requestPath(req.url), req.method);
    if (!route) return fail(404, "not-found", "No route.");
    try {
      await route.handler({
        req,
        res,
        params: route.params,
        requestId,
        dependencies,
        bodyLimit: route.maxBodyBytes ?? 0,
      });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}
function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
const ID = randomUUID();
const requests = [
  { path: "/api/v1/admin/announcements" },
  {
    path: "/api/v1/admin/announcements/preview",
    method: "POST",
    body: draft(),
  },
  { path: "/api/v1/admin/announcements/test", method: "POST", body: draft() },
  {
    path: "/api/v1/admin/announcements",
    method: "POST",
    body: draft(),
    key: true,
  },
  { path: `/api/v1/admin/announcements/${ID}/retry`, method: "POST" },
];
function send(port, who, r, extra = {}) {
  const text = r.body !== undefined ? JSON.stringify(r.body) : undefined;
  const headers = {
    Cookie: `__Host-atlas_session=${who}`,
    ...(r.method === "POST" ? { Origin: ORIGIN, "X-CSRF-Token": "csrf" } : {}),
    ...(r.key && !extra.noKey ? { "Idempotency-Key": randomUUID() } : {}),
    ...(text
      ? {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(text),
        }
      : {}),
    ...extra.headers,
  };
  return call(port, extra.path ?? r.path, {
    method: r.method ?? "GET",
    headers,
    body: extra.body ?? text,
  });
}

test("the request table names every announcement route", () => {
  assert.deepEqual(
    requests
      .map(
        (r) => `${r.method ?? "GET"} ${r.path.replace(ID, "{announcementId}")}`,
      )
      .sort(),
    announcementRoutes.map((r) => `${r.method} ${r.path}`).sort(),
  );
});

test("routes: a non-administrator gets 404 on every route before any validation", async (t) => {
  const stub = stubServices();
  const port = await serve(t, {
    identity,
    admin: stub.admin,
    announcements: announcementAdapter({ announcements: stub.services }),
  });
  for (const r of requests) {
    for (const extra of [
      {},
      { path: `${r.path}?x=1` },
      { path: r.path.replace(ID, "not-a-uuid") },
      ...(r.body ? [{ body: "{nope", headers: { "Content-Length": 5 } }] : []),
      ...(r.method === "POST"
        ? [{ headers: { "Idempotency-Key": "not-a-key" } }]
        : []),
    ]) {
      const response = await send(port, "employee", r, extra);
      assert.equal(response.status, 404, `${r.path} ${JSON.stringify(extra)}`);
      assert.equal(response.json.code, "not-found");
    }
  }
  assert.deepEqual(
    [...new Set(stub.calls.map(([name]) => name))],
    ["gate"],
    "no service method reached",
  );
});

test("routes: administrators reach the services with a server audit ID; send needs its Idempotency-Key", async (t) => {
  const stub = stubServices();
  const port = await serve(t, {
    identity,
    admin: stub.admin,
    announcements: announcementAdapter({ announcements: stub.services }),
  });
  for (const r of requests)
    assert.equal((await send(port, "admin", r)).status, 200, r.path);
  const byName = Object.fromEntries(stub.calls.filter(([n]) => n !== "gate"));
  assert.deepEqual(byName.preview.input, draft());
  assert.equal(byName.retry.id, ID);
  assert.match(byName.send.idempotencyKey, /^[0-9a-f-]{36}$/);
  assert.match(byName.send.requestId, /^[0-9a-f-]{36}$/);
  // Without a key, or with one where none belongs: 400.
  const sendRequest = requests[3];
  const missing = await send(port, "admin", sendRequest, {
    noKey: true,
  });
  assert.equal(missing.status, 400);
  const extraKey = await send(port, "admin", requests[1], {
    headers: { "Idempotency-Key": randomUUID() },
  });
  assert.equal(extraKey.status, 400);
  // CSRF before anything.
  const csrf = await send(port, "admin", requests[1], {
    headers: { "X-CSRF-Token": "wrong" },
  });
  assert.equal(csrf.status, 403);
  void TENANT;
});

test("routes: the refusals carry their sentence", async (t) => {
  const refusing = (reason, code) => async () => {
    throw Object.assign(new StoreError(code), { reason });
  };
  const stub = stubServices();
  stub.services.send = refusing("announcement-duplicate", "conflict");
  stub.services.preview = refusing("too-long", "invalid-input");
  stub.services.sendTest = refusing("email", "unavailable");
  const port = await serve(t, {
    identity,
    admin: stub.admin,
    announcements: announcementAdapter({ announcements: stub.services }),
  });
  const duplicate = await send(port, "admin", requests[3]);
  assert.equal(duplicate.status, 409);
  assert.equal(
    duplicate.json.error,
    ANNOUNCEMENT_REFUSALS["announcement-duplicate"],
  );
  const long = await send(port, "admin", requests[1]);
  assert.equal(long.status, 400);
  assert.equal(long.json.error, ANNOUNCEMENT_REFUSALS["too-long"]);
  const email = await send(port, "admin", requests[2]);
  assert.equal(email.status, 503);
  assert.equal(email.json.error, "Email isn't available on this server.");
});

test("routes (DG-403 B2): email off is 409 conflict with the same sentence, never a server error", async (t) => {
  // Real announcement services over the mail port the development sign-in composes (`none`).
  const store = memoryStore({ people: 3 });
  // A stopped announcement from before email was turned off, so retry reaches the mail check.
  const stopped = await servicesWith(
    store,
    mailbox(() => ({ status: "unavailable" })),
  ).send({
    actor: admin,
    input: draft({ subject: "Before" }),
    idempotencyKey: randomUUID(),
    requestId: "r0",
  });
  assert.equal(stopped.status, "failed");
  const mail = createMail({ identityKind: "development" });
  assert.equal(mail.adapter, "none");
  const stub = stubServices();
  const port = await serve(t, {
    identity,
    admin: stub.admin,
    announcements: announcementAdapter({
      announcements: servicesWith(store, { mail }),
    }),
  });
  const overview = await send(port, "admin", requests[0]);
  assert.equal(overview.status, 200, overview.body);
  assert.equal(overview.json.email, false);
  const retry = `/api/v1/admin/announcements/${stopped.id}/retry`;
  for (const [request, extra] of [
    [requests[2], {}],
    [requests[3], {}],
    [requests[4], { path: retry }],
  ]) {
    const off = await send(port, "admin", request, extra);
    assert.equal(off.status, 409, `${extra.path ?? request.path} ${off.body}`);
    assert.equal(off.json.code, "conflict");
    assert.equal(off.json.error, "Email isn't available on this server.");
  }
  assert.equal(store.announcements.length, 1);
});
