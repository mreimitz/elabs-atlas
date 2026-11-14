/**
 * DG-262: the project page flows in the browser's data layer — the strict reader of
 * `Application` (RS-23 contract §4) inside `ProjectResolved`, the optional `following` on a card,
 * the client's contributor, owner, application and follow requests driven through a scripted
 * fetch, and the four new inbox events: parsed, worded, and an application decided from its row.
 * No network, no server, no browser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  page,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const project = await load("src/managed/project/project-guards.ts");
const { createManagedClient } = await load("src/managed/client.ts");
const guards = await load("src/managed/guards.ts");
const inbox = await load("src/managed/inbox.ts");
const inboxUi = await load("src/managed/inbox-button.tsx");

const REFUSED = { name: "ManagedResponseError" };
const APPLICANT = { id: uuid(), displayName: "Chris Colleague" };
const OWNER = { id: uuid(), displayName: "Bea Author" };
const PROJECT = uuid();

function application(overrides = {}) {
  return {
    id: uuid(),
    projectDocumentId: PROJECT,
    applicant: APPLICANT,
    note: "I would build the release timeline.",
    createdAt: "2026-10-27T09:00:00.000Z",
    status: "open",
    decidedBy: null,
    decidedAt: null,
    comment: null,
    ...overrides,
  };
}

function resolved(overrides = {}) {
  const document = documentBody({ kind: "project", title: "Atlas" });
  return {
    document,
    etag: '"doc-1"',
    revisionId: document.headRevisionId,
    publicationId: null,
    project: {
      name: "Atlas",
      slug: "atlas",
      type: "software",
      stage: "building",
      owner: OWNER,
      contributors: [{ ...APPLICANT, since: "2026-10-27" }],
    },
    applications: { open: [] },
    following: true,
    followerCount: 4,
    diagnostics: [],
    ...overrides,
  };
}

function card(overrides = {}) {
  return {
    folderId: uuid(),
    documentId: PROJECT,
    name: "Atlas",
    slug: "atlas",
    type: "software",
    stage: "building",
    summary: null,
    iconDocumentId: null,
    coverDocumentId: null,
    owner: OWNER,
    contributorCount: 1,
    followerCount: 3,
    tags: [],
    products: [],
    lastRelease: null,
    lastActivityAt: "2026-10-26T10:00:00Z",
    draft: false,
    publicationId: uuid(),
    etag: null,
    permissions: { setStage: false },
    following: false,
    ...overrides,
  };
}

test("an application reads exactly the contract's keys, open or decided", () => {
  const open = application();
  assert.deepEqual(project.parseApplication(open), open);
  const declined = application({
    status: "declined",
    decidedBy: OWNER,
    decidedAt: "2026-10-27T10:00:00.000Z",
    comment: "Not this quarter.",
  });
  assert.deepEqual(project.parseApplication(declined), declined);
  for (const change of [
    (a) => (a.extra = 1),
    (a) => delete a.comment,
    (a) => (a.status = "pending"),
    (a) => (a.note = "x".repeat(1001)),
    (a) => (a.applicant = { id: "nope", displayName: "X" }),
    (a) => (a.decidedAt = "yesterday"),
  ]) {
    const body = application();
    change(body);
    assert.throws(() => project.parseApplication(body), REFUSED);
  }
});

test("a resolved project carries its open applications, read strictly", () => {
  const one = application();
  const value = project.parseProjectResolved(
    resolved({ applications: { open: [one] } }),
  );
  assert.deepEqual(value.applications.open, [one]);
  assert.equal(value.following, true);
  assert.equal(value.followerCount, 4);
  assert.deepEqual(project.parseProjectResolved(resolved()).applications, {
    open: [],
  });
  assert.throws(
    () =>
      project.parseProjectResolved(
        resolved({ applications: { open: [{ id: uuid() }] } }),
      ),
    REFUSED,
  );
  assert.throws(
    () =>
      project.parseProjectResolved(
        resolved({ applications: { open: [], closed: [] } }),
      ),
    REFUSED,
  );
});

test("a card's following is read as sent, null on a read-only card, and never left out", () => {
  assert.equal(
    project.parseProjectCard(card({ following: true })).following,
    true,
  );
  assert.equal(
    project.parseProjectCard(card({ following: null })).following,
    null,
  );
  assert.throws(
    () => project.parseProjectCard(card({ following: "yes" })),
    REFUSED,
  );
  const missing = card({ following: true });
  delete missing.following;
  assert.throws(() => project.parseProjectCard(missing), REFUSED);
});

test("contributors and owner go out as subject ids under If-Match and read the new ETag", async () => {
  const one = resolved();
  const at = `/api/v1/projects/${one.document.id}`;
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`PUT ${at}/contributors`]: () => respond(200, one, { ETag: '"doc-2"' }),
    [`PUT ${at}/owner`]: () => respond(200, one, { ETag: '"doc-3"' }),
  });
  const client = createManagedClient(fetcher);
  const subject = uuid();
  const set = await client.setProjectContributors(one.document.id, '"doc-1"', [
    subject,
  ]);
  assert.equal(set.etag, '"doc-2"');
  const put = calls.find((c) => c.key === `PUT ${at}/contributors`);
  assert.deepEqual(JSON.parse(put.body), { subjects: [subject] });
  assert.equal(put.headers.get("If-Match"), '"doc-1"');
  assert.equal(put.headers.get("X-CSRF-Token"), CSRF);

  const handed = await client.setProjectOwner(one.document.id, null, subject);
  assert.equal(handed.etag, '"doc-3"');
  const owner = calls.find((c) => c.key === `PUT ${at}/owner`);
  assert.deepEqual(JSON.parse(owner.body), { subject });
  // Without an ETag (a reader of the publication alone) no If-Match is sent.
  assert.equal(owner.headers.get("If-Match"), null);
  // A colleague chosen from the directory is sent as their OwnerSelection.
  const chosen = { type: "user", tenantId: subject, objectId: subject };
  await client.setProjectContributors(one.document.id, '"doc-1"', [
    subject,
    chosen,
  ]);
  assert.deepEqual(
    JSON.parse(calls.findLast((c) => c.key === `PUT ${at}/contributors`).body),
    { subjects: [subject, chosen] },
  );
  await client.setProjectOwner(one.document.id, '"doc-1"', chosen);
  assert.deepEqual(
    JSON.parse(calls.findLast((c) => c.key === `PUT ${at}/owner`).body),
    { subject: chosen },
  );
  await assert.rejects(
    client.setProjectOwner(one.document.id, null, { ...chosen, objectId: "x" }),
  );
  // A non-canonical subject is never sent.
  await assert.rejects(
    client.setProjectContributors(one.document.id, null, ["nope"]),
  );
  await assert.rejects(client.setProjectOwner(one.document.id, null, "nope"));
});

test("apply, list, decide and withdraw send the contract's requests; a decided one is 409", async () => {
  const one = application();
  const at = `/api/v1/projects/${PROJECT}/applications`;
  let decision = () =>
    respond(200, {
      ...one,
      status: "approved",
      decidedBy: OWNER,
      decidedAt: "2026-10-27T10:00:00.000Z",
    });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`POST ${at}`]: () => respond(201, one),
    [`GET ${at}?status=open&limit=20`]: () => respond(200, page([one])),
    [`POST ${at}/${one.id}/decision`]: () => decision(),
  });
  const client = createManagedClient(fetcher);
  const applied = await client.applyToProject(PROJECT, "  I would help.  ");
  assert.equal(applied.status, "open");
  assert.deepEqual(JSON.parse(calls.find((c) => c.key === `POST ${at}`).body), {
    note: "I would help.",
  });
  const listed = await client.listApplications(PROJECT, {
    status: "open",
    limit: 20,
  });
  assert.equal(listed.items[0].id, one.id);
  const approved = await client.decideApplication(PROJECT, one.id, {
    decision: "approve",
    comment: "ignored",
  });
  assert.equal(approved.status, "approved");
  await client.decideApplication(PROJECT, one.id, {
    decision: "decline",
    comment: "  Not now.  ",
  });
  await client.decideApplication(PROJECT, one.id, {
    decision: "decline",
    comment: "   ",
  });
  await client.decideApplication(PROJECT, one.id, { decision: "withdraw" });
  const bodies = calls
    .filter((c) => c.key === `POST ${at}/${one.id}/decision`)
    .map((c) => JSON.parse(c.body));
  // A comment goes only with a decline, and a blank one is not sent.
  assert.deepEqual(bodies, [
    { decision: "approve" },
    { decision: "decline", comment: "Not now." },
    { decision: "decline" },
    { decision: "withdraw" },
  ]);
  decision = () =>
    respond(409, { error: "Already decided.", code: "conflict" });
  await assert.rejects(
    client.decideApplication(PROJECT, one.id, { decision: "approve" }),
    (error) => error.name === "ManagedApiError" && error.status === 409,
  );
  await assert.rejects(
    client.decideApplication(PROJECT, "nope", { decision: "approve" }),
  );
});

test("follow and unfollow read {following, followerCount}; a member's unfollow is refused", async () => {
  const at = `/api/v1/projects/${PROJECT}/follow`;
  let unfollow = () => respond(200, { following: false, followerCount: 3 });
  const { fetcher } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`PUT ${at}`]: () => respond(200, { following: true, followerCount: 4 }),
    [`DELETE ${at}`]: () => unfollow(),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(await client.followProject(PROJECT), {
    following: true,
    followerCount: 4,
  });
  assert.deepEqual(await client.unfollowProject(PROJECT), {
    following: false,
    followerCount: 3,
  });
  unfollow = () => respond(409, { error: "Members follow.", code: "conflict" });
  await assert.rejects(
    client.unfollowProject(PROJECT),
    (error) => error.name === "ManagedApiError" && error.status === 409,
  );
  unfollow = () => respond(200, { following: false });
  await assert.rejects(client.unfollowProject(PROJECT), {
    name: "ManagedApiError",
    message: /unexpected response/,
  });
});

const DOC = PROJECT;
const activity = (n, event, over = {}) => ({
  id: uuid(n),
  event,
  createdAt: "2026-10-27T09:30:00.000Z",
  updatedAt: "2026-10-27T09:40:00.000Z",
  read: false,
  document: { documentId: DOC, title: "Atlas" },
  actor: APPLICANT,
  count: 1,
  ...over,
});

test("the four project events parse, read as plain sentences and open the project", () => {
  const APP = uuid();
  const applied = activity(1, "project-application", {
    applicationId: APP,
    note: "I would help.",
  });
  const approved = activity(2, "project-application-approved", {
    actor: OWNER,
  });
  const declined = activity(3, "project-application-declined", {
    actor: OWNER,
    comment: "Not this quarter.",
  });
  const released = activity(4, "project-release", {
    actor: OWNER,
    version: "v0.9.3",
  });
  const items = guards.parseInboxPage(
    page([applied, approved, declined, released]),
  ).items;
  assert.equal(items[0].applicationId, APP);
  assert.equal(items[0].note, "I would help.");
  assert.equal(items[1].comment, null);
  assert.equal(items[2].comment, "Not this quarter.");
  assert.equal(items[3].version, "v0.9.3");
  assert.deepEqual(items.map(inbox.inboxLine), [
    "Chris Colleague applied to contribute to Atlas",
    "Bea Author approved your application to Atlas",
    "Bea Author declined your application to Atlas",
    "Bea Author published release v0.9.3 of Atlas",
  ]);
  assert.equal(
    inbox.inboxLine({ ...items[3], version: null }),
    "Bea Author published the releases of Atlas",
  );
  const rows = items.map(inbox.inboxRow);
  assert.ok(rows.every((row) => row.href === `#m/doc/${DOC}`));
  assert.deepEqual(rows[0].application, {
    projectDocumentId: DOC,
    applicationId: APP,
  });
  assert.equal(rows[0].detail, "I would help.");
  assert.equal(rows[2].detail, "Not this quarter.");
  assert.equal(rows[1].application, null);
  // Not switches in Settings: the server's settings do not list them.
  for (const event of [
    "project-application",
    "project-application-approved",
    "project-application-declined",
    "project-release",
  ])
    assert.ok(!guards.NOTIFICATION_EVENTS.includes(event), event);
  // An application entry without its application, or a stray key, is refused.
  for (const item of [
    activity(5, "project-application"),
    { ...applied, applicationId: "nope" },
    { ...approved, stage: "building" },
    { ...released, threadId: uuid() },
    activity(6, "comment-new", { applicationId: APP, threadId: uuid() }),
  ])
    assert.throws(
      () => guards.parseInboxPage(page([item])),
      /Unexpected managed response/,
      JSON.stringify(item),
    );
});

test("an application row offers Approve and Decline…, and says once it is decided", () => {
  const APP = uuid();
  const row = inbox.inboxRow(
    guards.parseInboxPage(
      page([activity(7, "project-application", { applicationId: APP })]),
    ).items[0],
  );
  const render = (decided) =>
    renderToStaticMarkup(
      h(inboxUi.InboxRows, {
        rows: [row],
        onMarkRead: async () => true,
        onNavigate() {},
        decided,
        onApprove() {},
        onDecline() {},
      }),
    );
  const open = render({});
  assert.match(open, /data-slot="managed-inbox-approve"/);
  assert.match(open, />Approve</);
  assert.match(open, />Decline…</);
  assert.match(
    open,
    /aria-label="Approve: Chris Colleague applied to contribute to Atlas"/,
  );
  const done = render({ [row.id]: "approved" });
  assert.doesNotMatch(done, /managed-inbox-approve/);
  assert.match(done, />Application approved</);
});

test("deciding from the inbox calls the decision route and marks the entry read", async () => {
  const APP = uuid();
  const entry = activity(8, "project-application", { applicationId: APP });
  let decision = () =>
    respond(200, application({ id: APP, status: "declined" }));
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "GET /api/v1/me/inbox?limit=50": () => respond(200, page([entry])),
    "GET /api/v1/me/inbox/unread": () =>
      respond(200, { unread: 0, more: false }),
    [`POST /api/v1/projects/${DOC}/applications/${APP}/decision`]: () =>
      decision(),
    [`POST /api/v1/me/inbox/${entry.id}/read`]: () => respond(204),
  });
  const client = createManagedClient(fetcher);
  const controller = inboxUi.createInboxController(() => client);
  await controller.pager.load();
  await controller.decide(entry.id, "decline", "Not now.");
  const sent = calls.find((c) => c.key.endsWith("/decision"));
  assert.deepEqual(JSON.parse(sent.body), {
    decision: "decline",
    comment: "Not now.",
  });
  assert.deepEqual(controller.decided.get().value, {
    [entry.id]: "declined",
  });
  assert.equal(controller.pager.store.get().items[0].read, true);
  // A refusal reaches the caller (the dialog shows it) and leaves the row undecided.
  decision = () =>
    respond(409, { error: "Already decided.", code: "conflict" });
  const other = inboxUi.createInboxController(() => client);
  await other.pager.load();
  await assert.rejects(
    other.decide(entry.id, "approve"),
    (error) => error.status === 409,
  );
  assert.deepEqual(other.decided.get().value, {});
  controller.abort();
  other.abort();
});
