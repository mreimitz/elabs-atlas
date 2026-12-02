/**
 * DG-489 step 3: the client reads of the two DG-488 routes. The strict guard of a Needs row and
 * list and of a Since row and list (the contract's fields, nothing else, one subject per Needs
 * row), and the three client calls: GET /me/needs, GET /me/since?limit= and the POST /me/home/seen
 * with the CSRF token and no body.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  errorBody,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/home-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const person = () => ({ id: uuid(), displayName: "Bea Author" });
const needs = (over = {}) => ({
  id: "mention:abc",
  kind: "mention",
  actor: person(),
  count: 1,
  createdAt: "2026-11-30T10:00:00.000Z",
  excerpt: "Can you look at this?",
  document: { documentId: uuid(), title: "Payments platform" },
  ...over,
});
const since = (over = {}) => ({
  kind: "document-shared",
  actor: null,
  target: { type: "document", id: uuid(), title: "Runbook" },
  count: 1,
  at: "2026-11-30T09:00:00.000Z",
  ...over,
});

// ── Needs ───────────────────────────────────────────────────────────────────────────────

test("a Needs row of every kind is read as the contract says it", () => {
  const rows = [
    needs(),
    needs({ id: "reply:x", kind: "reply" }),
    needs({
      id: "takeover-request:d",
      kind: "takeover-request",
      excerpt: null,
    }),
    needs({
      id: "project-application:a",
      kind: "project-application",
      excerpt: null,
      document: undefined,
      project: { documentId: uuid(), title: "Launch" },
    }),
    needs({
      id: "template-update:p",
      kind: "template-update",
      actor: null,
      count: 6,
      excerpt: null,
      document: undefined,
      template: {
        documentId: uuid(),
        title: "Quarterly",
        version: "1.2.0",
        publicationId: uuid(),
      },
    }),
    needs({
      id: "review-request:folder-publication:f",
      kind: "review-request",
      excerpt: null,
      document: undefined,
      folderPublication: { id: uuid(), name: "Handbook" },
    }),
    // Administrator rows carry no subject.
    needs({
      id: "starter-content",
      kind: "starter-content",
      actor: null,
      excerpt: null,
      document: undefined,
    }),
    needs({
      id: "orphaned-folders",
      kind: "orphaned-folders",
      actor: null,
      count: 4,
      excerpt: null,
      document: undefined,
    }),
  ].map((r) => JSON.parse(JSON.stringify(r)));
  for (const r of rows) assert.deepEqual(ui.parseNeedsRow(r), r, r.id);
});

test("a Needs row with a stray key, a wrong type, two subjects or a missing field is refused", () => {
  const bad = [
    { ...needs(), extra: 1 },
    needs({ kind: "design-major" }),
    needs({ count: 0 }),
    needs({ count: 1.5 }),
    needs({ createdAt: "today" }),
    needs({ excerpt: 7 }),
    needs({ actor: { id: uuid() } }),
    needs({ document: { documentId: "nope", title: "x" } }),
    needs({ document: { documentId: uuid(), title: "x", extra: 1 } }),
    needs({ project: { documentId: uuid(), title: "x" } }),
    needs({
      template: { documentId: uuid(), title: "x" },
      document: undefined,
    }),
    needs({ folderPublication: { id: uuid() }, document: undefined }),
    null,
    "row",
  ];
  for (const value of bad.map((v) => JSON.parse(JSON.stringify(v))))
    assert.throws(() => ui.parseNeedsRow(value), JSON.stringify(value));
  for (const key of ["id", "kind", "actor", "count", "createdAt", "excerpt"]) {
    const { [key]: _gone, ...without } = needs();
    assert.throws(() => ui.parseNeedsRow(without), `missing ${key}`);
  }
});

test("a Needs list is {items, total}: more than 20 rows or any bad row refuses it", () => {
  const ok = {
    items: [needs(), needs({ id: "reply:y", kind: "reply" })],
    total: 2,
  };
  assert.deepEqual(ui.parseNeedsList(ok), ok);
  assert.deepEqual(ui.parseNeedsList({ items: [], total: 0 }), {
    items: [],
    total: 0,
  });
  for (const value of [
    { items: [needs()] },
    { items: [needs()], total: 1, more: true },
    { items: [needs()], total: -1 },
    { items: [needs()], total: "1" },
    { items: [needs({ kind: "x" })], total: 1 },
    { items: Array.from({ length: 21 }, () => needs()), total: 21 },
    [],
  ])
    assert.throws(
      () => ui.parseNeedsList(value),
      JSON.stringify(value).slice(0, 80),
    );
});

test("a large Needs count and total, and a large Since count, are read: the contract sets no maximum", () => {
  // schema/managed-api.v1.json: NeedsRow.count, NeedsPage.total and SinceRow.count have only a
  // minimum, so the client accepts any count the server sends.
  const big = 250_000;
  const row = needs({ count: big });
  assert.equal(ui.parseNeedsRow(row).count, big);
  assert.equal(ui.parseNeedsList({ items: [row], total: big }).total, big);
  assert.equal(ui.parseSinceRow(since({ count: 5_000_000 })).count, 5_000_000);
  // The minimums stay.
  assert.throws(() => ui.parseNeedsRow(needs({ count: 0 })));
  assert.throws(() => ui.parseNeedsList({ items: [], total: -1 }));
  assert.throws(() => ui.parseSinceRow(since({ count: 0 })));
});

// ── Since ───────────────────────────────────────────────────────────────────────────────

test("a Since row reads its actor (or null), its target and its newest time", () => {
  const rows = [
    since(),
    since({
      kind: "folder-changes",
      actor: person(),
      count: 4,
      target: { type: "folder", id: uuid(), title: "Team" },
    }),
    since({
      kind: "project-update",
      actor: person(),
      target: { type: "project", id: uuid(), title: "Launch" },
    }),
    since({ kind: "watched-publication", actor: person() }),
    since({
      kind: "product-update",
      target: { type: "release", id: "1.9.0", title: "1.9.0" },
    }),
  ];
  for (const r of rows) assert.deepEqual(ui.parseSinceRow(r), r, r.kind);
  const bad = [
    { ...since(), extra: 1 },
    since({ kind: "folder-renamed" }),
    since({ target: { type: "story", id: "x", title: "t" } }),
    since({ target: { type: "document", id: "x" } }),
    since({ target: { type: "document", id: "x", title: "t", more: 1 } }),
    since({ count: 0 }),
    since({ at: "yesterday" }),
    since({ actor: { displayName: "x" } }),
    null,
  ];
  for (const value of bad)
    assert.throws(() => ui.parseSinceRow(value), JSON.stringify(value));
});

// ── DG-502 row details ──────────────────────────────────────────────────────────────────

const templateRow = (template) =>
  needs({
    id: "template-update:p",
    kind: "template-update",
    actor: null,
    count: 6,
    excerpt: null,
    document: undefined,
    template: {
      documentId: uuid(),
      title: "Quarterly",
      version: "1.3.0",
      publicationId: uuid(),
      ...template,
    },
  });

test("DG-502: a template-update row keeps a known step and drops one this client does not know", () => {
  assert.deepEqual([...ui.TEMPLATE_STEPS], ["major", "minor", "patch"]);
  for (const step of ui.TEMPLATE_STEPS) {
    const row = JSON.parse(JSON.stringify(templateRow({ step })));
    assert.deepEqual(ui.parseNeedsRow(row), row, step);
  }
  for (const step of ["prerelease", "MINOR", 2, null, ""]) {
    const row = JSON.parse(JSON.stringify(templateRow({ step })));
    const read = ui.parseNeedsRow(row);
    assert.equal("step" in read.template, false, JSON.stringify(step));
    const { step: _dropped, ...rest } = row.template;
    assert.deepEqual(read.template, rest);
  }
  // A key the contract does not name is still refused.
  assert.throws(() =>
    ui.parseNeedsRow(
      JSON.parse(JSON.stringify(templateRow({ stepFrom: "1.2.0" }))),
    ),
  );
});

test("DG-502: a folder-shared row reads with or without its sharer", () => {
  const rows = [
    since({
      kind: "folder-shared",
      actor: person(),
      target: { type: "folder", id: uuid(), title: "Architecture" },
    }),
    since({
      kind: "folder-shared",
      actor: null,
      target: { type: "folder", id: uuid(), title: "Architecture" },
    }),
  ];
  for (const r of rows) assert.deepEqual(ui.parseSinceRow(r), r);
});

test("DG-502: a project-update keeps a known stage and a product-update a headline; bad values are dropped", () => {
  for (const stage of [
    "planning",
    "building",
    "testing",
    "released",
    "archived",
  ]) {
    const row = since({
      kind: "project-update",
      actor: person(),
      target: { type: "project", id: uuid(), title: "Launch" },
      stage,
    });
    assert.deepEqual(ui.parseSinceRow(row), row, stage);
  }
  const longest = "é".repeat(ui.SINCE_HEADLINE_MAX);
  for (const headline of ["Faster search and folder shares", longest]) {
    const row = since({
      kind: "product-update",
      target: { type: "release", id: "1.9.0", title: "1.9.0" },
      headline,
    });
    assert.deepEqual(ui.parseSinceRow(row), row, headline);
  }
  const plain = since({
    kind: "product-update",
    target: { type: "release", id: "1.9.0", title: "1.9.0" },
  });
  for (const extra of [
    { stage: "shipped" },
    { stage: 3 },
    { headline: "" },
    { headline: "   " },
    { headline: 7 },
    { headline: `${longest}x` },
  ])
    assert.deepEqual(
      ui.parseSinceRow({ ...plain, ...extra }),
      plain,
      JSON.stringify(extra),
    );
});

test("a Since list is {items, since, total}; a quiet day has no items and keeps the mark", () => {
  const quiet = { items: [], since: "2026-11-23T10:00:00.000Z", total: 0 };
  assert.deepEqual(ui.parseSinceList(quiet), quiet);
  const ok = { items: [since()], since: "2026-11-29T10:00:00.000Z", total: 3 };
  assert.deepEqual(ui.parseSinceList(ok), ok);
  for (const value of [
    { items: [], total: 0 },
    { items: [], since: "last week", total: 0 },
    { items: [], since: quiet.since },
    { ...quiet, total: 101 },
    { ...quiet, more: 1 },
    { ...quiet, items: Array.from({ length: 21 }, () => since()) },
    { ...quiet, items: [since({ kind: "x" })] },
  ])
    assert.throws(
      () => ui.parseSinceList(value),
      JSON.stringify(value).slice(0, 80),
    );
});

// ── The client calls ────────────────────────────────────────────────────────────────────

test("listNeeds and listSince read their routes and refuse a malformed answer", async () => {
  const quiet = { items: [], since: "2026-11-23T10:00:00.000Z", total: 0 };
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "GET /api/v1/me/needs": (() => {
      const answers = [
        respond(200, { items: [needs()], total: 1 }),
        respond(200, { items: [needs({ kind: "x" })], total: 1 }),
        respond(401, errorBody("unauthenticated")),
      ];
      return () => answers.shift();
    })(),
    "GET /api/v1/me/since": () => respond(200, quiet),
    "GET /api/v1/me/since?limit=3": () => respond(200, quiet),
  });
  const client = ui.createManagedClient(fetcher);
  assert.equal((await client.listNeeds()).total, 1);
  await assert.rejects(client.listNeeds(), { code: "invalid-response" });
  await assert.rejects(client.listNeeds(), { status: 401 });
  assert.deepEqual(await client.listSince(), quiet);
  assert.deepEqual(await client.listSince({ limit: 3 }), quiet);
  assert.deepEqual(
    calls.filter((c) => c.key.startsWith("GET /api/v1")).map((c) => c.key),
    [
      "GET /api/v1/me/needs",
      "GET /api/v1/me/needs",
      "GET /api/v1/me/needs",
      "GET /api/v1/me/since",
      "GET /api/v1/me/since?limit=3",
    ],
  );
});

test("markHomeSeen posts with the CSRF token and no body; a refusal is an error", async () => {
  const answers = [
    respond(204, undefined),
    respond(503, errorBody("session-read-only")),
  ];
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/me/home/seen": () => answers.shift(),
  });
  const client = ui.createManagedClient(fetcher);
  assert.equal(await client.markHomeSeen(), undefined);
  await assert.rejects(client.markHomeSeen(), { status: 503 });
  const writes = calls.filter((c) => c.key === "POST /api/v1/me/home/seen");
  assert.equal(writes.length, 2);
  for (const call of writes) {
    assert.equal(call.headers.get("X-CSRF-Token"), CSRF);
    assert.equal(call.body, null);
  }
});

// ── DG-494: the Featured read and the Home announcement (draft contract section 5) ─────

const publication = (over = {}) => ({
  id: uuid(),
  folderId: uuid(),
  title: "Payments platform",
  kind: "doc",
  owner: person(),
  publicationId: uuid(),
  publicationNumber: 2,
  publishedAt: "2026-11-30T10:00:00.000Z",
  displayMetadataStatus: "recorded",
  ...over,
});

test("parseHomeFeatured keeps the listing's item with the optional summary and views30d, at most two", () => {
  const one = publication({ summary: "Why it matters", views30d: 14 });
  const parsed = ui.parseHomeFeatured({ items: [one, publication()] });
  assert.equal(parsed.items[0].summary, "Why it matters");
  assert.equal(parsed.items[0].views30d, 14);
  assert.equal(parsed.items[1].summary, undefined);
  assert.deepEqual(ui.parseHomeFeatured({ items: [] }), { items: [] });
  assert.throws(() =>
    ui.parseHomeFeatured({
      items: [publication(), publication(), publication()],
    }),
  );
  assert.throws(() =>
    ui.parseHomeFeatured({ items: [publication({ views30d: -1 })] }),
  );
  assert.throws(() =>
    ui.parseHomeFeatured({ items: [publication({ rank: 1 })] }),
  );
});

test("parseHomeAnnouncement: the sentence, the full note, null for none, and no link field", () => {
  const note = {
    id: "ann-1",
    text: "Planned maintenance on Friday.",
    subject: "Planned maintenance on Friday.",
    blocks: [
      { kind: "p", text: "Atlas is read-only from 22:00." },
      { kind: "ul", start: 1, items: ["Saving waits", "Reading works"] },
    ],
  };
  assert.deepEqual(ui.parseHomeAnnouncement({ announcement: note }), {
    announcement: note,
  });
  assert.deepEqual(ui.parseHomeAnnouncement({ announcement: null }), {
    announcement: null,
  });
  assert.throws(() =>
    ui.parseHomeAnnouncement({ announcement: { ...note, link: "https://x" } }),
  );
  assert.throws(() =>
    ui.parseHomeAnnouncement({
      announcement: { ...note, blocks: [{ kind: "html", text: "<b>x</b>" }] },
    }),
  );
});

test("the Home reads and the dismissal: GET featured, GET announcement, POST dismiss with the CSRF token", async () => {
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "GET /api/v1/home/featured": () => respond(200, { items: [] }),
    "GET /api/v1/home/announcement": () => respond(200, { announcement: null }),
    "POST /api/v1/home/announcement/ann-1/dismiss": () =>
      respond(204, undefined),
  });
  const client = ui.createManagedClient(fetcher);
  assert.deepEqual(await client.getHomeFeatured(), { items: [] });
  assert.deepEqual(await client.getHomeAnnouncement(), { announcement: null });
  assert.equal(await client.dismissHomeAnnouncement("ann-1"), undefined);
  const post = calls.find(
    (c) => c.key === "POST /api/v1/home/announcement/ann-1/dismiss",
  );
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(post.body, null);
});
