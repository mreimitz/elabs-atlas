/**
 * DG-143 step 7: the owner inbox in the hosted UI. The badge and line model, the strict parsers
 * and client calls, the refresh and mark behaviour, the popover's rendering, and that the bell
 * shows only for a signed-in person on the hosted server. Static rendering, no browser, no server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  errorBody,
  managedSession,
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
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    origin: "http://x",
    replace(hash) {
      this.hash = hash;
    },
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

// Static rendering reads the client snapshot of `useSyncExternalStore`.
const SHIM = "/@managed-inbox-react-shim";
const plugins = [
  {
    name: "managed-inbox-react-shim",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/managed-inbox-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins,
  })
).module;

const DOC = uuid(501);
const PART = uuid(502);
const PUBLICATION = uuid(503);
const entry = (n, over = {}) => ({
  id: uuid(n),
  event: "part-republished",
  createdAt: "2026-10-15T09:30:00.000Z",
  read: false,
  document: { documentId: DOC, title: "Payments overview" },
  part: {
    documentId: PART,
    kind: "component",
    title: "Card gateway",
    publicationId: PUBLICATION,
    publicationNumber: 3,
  },
  ...over,
});
const withPart = (n, part) => entry(n, { part: { ...entry(n).part, ...part } });
const withDocument = (n, document) =>
  entry(n, { document: { ...entry(n).document, ...document } });
const parsed = (items, next = null) => ui.parseInboxPage(page(items, next));

// ── Model ───────────────────────────────────────────────────────────────────────────────

test("the badge is hidden at zero, shows the count, and adds + when the server stopped counting", () => {
  assert.equal(ui.inboxBadge(null), null, "unknown or failed count");
  assert.equal(ui.inboxBadge({ unread: 0, more: false }), null);
  assert.equal(
    ui.inboxBadge({ unread: 0, more: true }),
    null,
    "nothing visible is unread, even if the server stopped looking",
  );
  assert.equal(ui.inboxBadge({ unread: 1, more: false }), "1");
  assert.equal(ui.inboxBadge({ unread: 37, more: false }), "37");
  assert.equal(ui.inboxBadge({ unread: 100, more: false }), "100");
  assert.equal(
    ui.inboxBadge({ unread: 37, more: true }),
    "37+",
    "never claims more than it counted",
  );
  assert.equal(ui.inboxBadge({ unread: 100, more: true }), "100+");
  assert.equal(ui.INBOX_LABELS.open(null), "Inbox");
  assert.equal(ui.INBOX_LABELS.open("3"), "Inbox, 3 unread");
  assert.equal(ui.INBOX_LABELS.open("100+"), "Inbox, 100+ unread");
});

test("each event reads as one plain sentence about the part", () => {
  assert.equal(
    ui.inboxLine(entry(1)),
    "Card gateway was published as version 3",
  );
  assert.equal(
    ui.inboxLine(entry(2, { event: "part-withdrawn" })),
    "Card gateway was withdrawn",
  );
  assert.equal(
    ui.inboxLine(entry(3, { event: "override-source-changed" })),
    "The source of an override of Card gateway changed",
  );
});

test("a row links to the owner's document by its title and says whether it is unread", () => {
  const [unread, read] = parsed([entry(1), entry(2, { read: true })]).items.map(
    ui.inboxRow,
  );
  assert.equal(unread.href, `#m/doc/${DOC}`);
  assert.equal(unread.documentTitle, "Payments overview");
  assert.equal(unread.unread, true);
  assert.equal(read.unread, false);
  assert.equal(unread.createdAt, "2026-10-15T09:30:00.000Z");
  assert.equal(
    ui.inboxHasUnread({ unread: 0, more: false }, [{ read: true }]),
    false,
  );
  assert.equal(ui.inboxHasUnread(null, [{ read: false }]), true);
  assert.equal(ui.inboxHasUnread({ unread: 2, more: false }, []), true);
});

// ── Parsers ─────────────────────────────────────────────────────────────────────────────

test("the page parser accepts the contract and refuses other shapes", () => {
  const ok = parsed(
    [
      entry(1),
      entry(2, { event: "part-withdrawn", read: true }),
      entry(3, { event: "override-source-changed" }),
      withPart(4, { kind: "doc", publicationNumber: 1 }),
      // DG-288: a story whose shared section another story uses is that story's part.
      withPart(5, { kind: "story", title: "Governance library" }),
    ],
    "c",
  );
  assert.equal(ok.nextCursor, "c");
  assert.equal(ok.items.length, 5);
  assert.equal(ok.items[4].part.kind, "story");
  assert.deepEqual(ok.items[0], entry(1));
  assert.deepEqual(parsed([]).items, []);
  const bad = [
    page([entry(1, { event: "part-renamed" })]),
    page([withPart(1, { title: "" })]),
    page([withDocument(1, { title: "" })]),
    page([withPart(1, { publicationNumber: 0 })]),
    page([withPart(1, { publicationNumber: 1.5 })]),
    page([withPart(1, { kind: "catalog-entry" })]),
    page([withPart(1, { publicationId: "nope" })]),
    page([withDocument(1, { documentId: "nope" })]),
    page([entry(1, { id: "nope" })]),
    page([entry(1, { read: "no" })]),
    page([entry(1, { createdAt: "yesterday" })]),
    page([{ ...entry(1), extra: 1 }]),
    page([entry(1, { part: { ...entry(1).part, extra: 1 } })]),
    page([{ ...entry(1), part: undefined }]),
    page([entry(1)], ""),
    { items: [] },
    page(Array.from({ length: 101 }, (_, i) => entry(i + 1))),
  ];
  for (const body of bad)
    assert.throws(
      () => ui.parseInboxPage(body),
      undefined,
      JSON.stringify(body).slice(0, 80),
    );
});

test("the unread parser accepts the contract and refuses other shapes", () => {
  assert.deepEqual(ui.parseInboxUnread({ unread: 0, more: false }), {
    unread: 0,
    more: false,
  });
  assert.deepEqual(ui.parseInboxUnread({ unread: 100, more: true }), {
    unread: 100,
    more: true,
  });
  for (const body of [
    { unread: -1, more: false },
    { unread: 101, more: true },
    { unread: "3", more: false },
    { unread: 3 },
    { unread: 3, more: "yes" },
    { unread: 3, more: false, extra: 1 },
    null,
  ])
    assert.throws(
      () => ui.parseInboxUnread(body),
      undefined,
      JSON.stringify(body),
    );
});

// ── Client ──────────────────────────────────────────────────────────────────────────────

test("the client reads the inbox and the count, and refuses a malformed answer", async () => {
  const { fetcher, calls } = scriptedFetch({
    "GET /api/v1/me/inbox?cursor=abc&limit=5": () =>
      respond(200, page([entry(1)], "next")),
    "GET /api/v1/me/inbox": () => respond(200, { items: 1 }),
    "GET /api/v1/me/inbox/unread": () =>
      respond(200, { unread: 4, more: false }),
  });
  const client = ui.createManagedClient(fetcher);
  const first = await client.inbox({ cursor: "abc", limit: 5 });
  assert.equal(first.items[0].id, uuid(1));
  assert.equal(first.nextCursor, "next");
  assert.deepEqual(await client.inboxUnread(), { unread: 4, more: false });
  await assert.rejects(client.inbox(), { code: "invalid-response" });
  assert.deepEqual(
    calls.map((call) => call.key),
    [
      "GET /api/v1/me/inbox?cursor=abc&limit=5",
      "GET /api/v1/me/inbox/unread",
      "GET /api/v1/me/inbox",
    ],
  );
});

test("marking read posts with the CSRF token and no body; a refusal is an error", async () => {
  const id = uuid(7);
  const other = uuid(8);
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`POST /api/v1/me/inbox/${id}/read`]: () => respond(204, undefined),
    "POST /api/v1/me/inbox/read-all": () => respond(204, undefined),
    [`POST /api/v1/me/inbox/${other}/read`]: () =>
      respond(404, errorBody("not-found")),
  });
  const client = ui.createManagedClient(fetcher);
  assert.equal(await client.markInboxRead(id), undefined);
  assert.equal(await client.markAllInboxRead(), undefined);
  await assert.rejects(client.markInboxRead(other), { code: "not-found" });
  // A malformed id is never sent.
  await assert.rejects(client.markInboxRead("nope"), {
    code: "invalid-request",
  });
  const writes = calls.filter((call) => call.key !== "GET /api/auth/csrf");
  assert.deepEqual(
    writes.map((call) => call.key),
    [
      `POST /api/v1/me/inbox/${id}/read`,
      "POST /api/v1/me/inbox/read-all",
      `POST /api/v1/me/inbox/${other}/read`,
    ],
  );
  for (const call of writes) {
    assert.equal(call.headers.get("X-CSRF-Token"), CSRF);
    assert.equal(call.body, null);
  }
});

// ── Refresh and marks ───────────────────────────────────────────────────────────────────

/** A fake client: scripted answers, every call recorded. */
function fakeClient({ count = [], pages = {}, mark = async () => {} } = {}) {
  const calls = [];
  const counts = [...count];
  return {
    calls,
    client: {
      async inboxUnread() {
        calls.push("unread");
        const next = counts.shift();
        if (next instanceof Error) throw next;
        return next ?? { unread: 0, more: false };
      },
      async inbox({ cursor }) {
        calls.push(`inbox ${cursor}`);
        const next = pages[String(cursor)];
        if (next instanceof Error) throw next;
        return next;
      },
      async markInboxRead(id) {
        calls.push(`read ${id}`);
        await mark(id);
      },
      async markAllInboxRead() {
        calls.push("read-all");
        await mark("all");
      },
    },
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the controller reads the count when asked and again on open; a failing count shows no badge and no error", async () => {
  const errors = [];
  const fake = fakeClient({
    count: [{ unread: 2, more: false }, new Error("down")],
    pages: { null: parsed([entry(1), entry(2)]) },
  });
  const inbox = ui.createInboxController(
    () => fake.client,
    (title, description) => errors.push([title, description]),
  );
  await inbox.refreshCount();
  assert.deepEqual(inbox.count.get().value, { unread: 2, more: false });
  inbox.open();
  await settle();
  assert.equal(inbox.count.get().value, null, "the failed count clears it");
  assert.equal(ui.inboxBadge(inbox.count.get().value), null);
  assert.deepEqual(errors, [], "no error noise for a count");
  assert.equal(inbox.pager.store.get().items.length, 2);
  assert.deepEqual(fake.calls, ["unread", "unread", "inbox null"]);
});

test("Mark read updates the row and reads the count again; a refusal keeps it unread", async () => {
  const errors = [];
  let refuse = false;
  const fake = fakeClient({
    count: [
      { unread: 1, more: false },
      { unread: 1, more: false },
    ],
    pages: { null: parsed([entry(1), entry(2)]) },
    mark: async () => {
      if (refuse) throw Object.assign(new Error("no"), { status: 404 });
    },
  });
  const inbox = ui.createInboxController(
    () => fake.client,
    (title) => errors.push(title),
  );
  await inbox.pager.load();
  assert.equal(await inbox.markRead(uuid(1)), true);
  await settle(); // the count is asked for but not awaited, so focus can move at once
  const items = inbox.pager.store.get().items;
  assert.equal(items.find((e) => e.id === uuid(1)).read, true);
  assert.equal(items.find((e) => e.id === uuid(2)).read, false);
  assert.deepEqual(inbox.count.get().value, { unread: 1, more: false });
  refuse = true;
  assert.equal(await inbox.markRead(uuid(2)), false);
  await settle();
  assert.equal(
    inbox.pager.store.get().items.find((e) => e.id === uuid(2)).read,
    false,
  );
  assert.deepEqual(errors, ["Could not mark it read"]);
  assert.deepEqual(fake.calls, [
    "inbox null",
    `read ${uuid(1)}`,
    "unread",
    `read ${uuid(2)}`,
    "unread",
  ]);
});

test("Mark all read marks every listed entry and reads the count again", async () => {
  const fake = fakeClient({
    count: [{ unread: 0, more: false }],
    pages: { null: parsed([entry(1), entry(2)], "c") },
  });
  const inbox = ui.createInboxController(
    () => fake.client,
    () => assert.fail("no error expected"),
  );
  await inbox.pager.load();
  assert.equal(await inbox.markAllRead(), true);
  assert.ok(inbox.pager.store.get().items.every((e) => e.read));
  assert.equal(inbox.pager.store.get().cursor, "c", "the list keeps its place");
  assert.deepEqual(inbox.count.get().value, { unread: 0, more: false });
  assert.deepEqual(fake.calls, ["inbox null", "read-all", "unread"]);
});

test("a remounted bell keeps its badge: the count is asked once per page load and never abandoned", async () => {
  const fake = fakeClient({
    count: [
      { unread: 3, more: false },
      { unread: 2, more: false },
    ],
    pages: { null: parsed([entry(1)]) },
  });
  const inbox = ui.createInboxController(
    () => fake.client,
    () => assert.fail("no error expected"),
  );
  // Mount, then unmount before the count answers (a route change), then mount again.
  const detach = inbox.attach();
  detach();
  const detachAgain = inbox.attach();
  await settle();
  assert.equal(ui.inboxBadge(inbox.count.get().value), "3", "not abandoned");
  detachAgain();
  inbox.attach();
  await settle();
  assert.equal(ui.inboxBadge(inbox.count.get().value), "3", "the badge stays");
  assert.deepEqual(fake.calls, ["unread"], "one count per page load");
  // Opening the popover still asks again.
  inbox.open();
  await settle();
  assert.equal(ui.inboxBadge(inbox.count.get().value), "2");
  assert.deepEqual(fake.calls, ["unread", "unread", "inbox null"]);
});

test("a count that failed on mount is not asked again on remount, only on open", async () => {
  const fake = fakeClient({
    count: [new Error("down"), { unread: 1, more: false }],
    pages: { null: parsed([entry(1)]) },
  });
  const inbox = ui.createInboxController(
    () => fake.client,
    () => assert.fail("no error noise for a count"),
  );
  inbox.attach()();
  inbox.attach();
  await settle();
  assert.equal(inbox.count.get().value, null);
  assert.deepEqual(fake.calls, ["unread"]);
  inbox.open();
  await settle();
  assert.equal(ui.inboxBadge(inbox.count.get().value), "1");
});

test("every bell on the page reads the one shared controller", async () => {
  const fake = fakeClient({ count: [{ unread: 3, more: false }] });
  try {
    const inbox = ui.resetSharedInbox(() => fake.client);
    inbox.attach();
    await settle();
    const bell = () =>
      renderToStaticMarkup(
        h(
          ui.GateSessionProvider,
          { value: managedSession() },
          h(ui.InboxButton),
        ),
      );
    for (const html of [bell(), bell()]) {
      assert.match(html, /aria-label="Inbox, 3 unread"/);
      assert.match(html, />3</);
    }
    assert.deepEqual(fake.calls, ["unread"]);
  } finally {
    ui.resetSharedInbox();
  }
});

// ── Rendering ───────────────────────────────────────────────────────────────────────────

const panel = (over = {}, list = {}) =>
  renderToStaticMarkup(
    h(ui.InboxPanel, {
      headingId: "inbox-heading",
      count: { unread: 0, more: false },
      list: {
        items: [],
        cursor: null,
        status: "ready",
        error: null,
        emptyContinuation: false,
        ...list,
      },
      onRetry() {},
      onMore() {},
      onMarkRead: async () => true,
      onMarkAllRead: async () => true,
      onNavigate() {},
      ...over,
    }),
  );

test("the popover lists entries with their links, Mark read on unread ones and Mark all read", () => {
  const items = parsed([
    entry(1),
    entry(2, { event: "part-withdrawn", read: true }),
    entry(3, { event: "override-source-changed" }),
  ]).items;
  const html = panel({ count: { unread: 2, more: false } }, { items });
  assert.match(html, /id="inbox-heading"[^>]*>Inbox</, "the popover's name");
  assert.match(html, /Card gateway was published as version 3/);
  assert.match(html, /Card gateway was withdrawn/);
  assert.match(html, /The source of an override of Card gateway changed/);
  assert.equal(
    (html.match(new RegExp(`href="#m/doc/${DOC}"`, "g")) ?? []).length,
    3,
  );
  assert.match(html, /Payments overview/);
  assert.equal((html.match(/>Mark read</g) ?? []).length, 2);
  assert.match(
    html,
    /aria-label="Mark read: Card gateway was published as version 3"/,
  );
  assert.equal((html.match(/data-unread="true"/g) ?? []).length, 2);
  assert.match(html, />Mark all read</);
  assert.match(html, /<time datetime="2026-10-15T09:30:00.000Z">/i);
  assert.doesNotMatch(html, /Load more/);
  assert.doesNotMatch(html, /No notifications/);
});

test("DG-294 a story's entry about a shared section links What changed, Open source and Preview my story, never Apply", () => {
  const story = { kind: "story", title: "Platform essentials" };
  const [republished, withdrawn, override, component] = parsed([
    withPart(1, story),
    entry(2, { event: "part-withdrawn", part: { ...entry(2).part, ...story } }),
    entry(3, {
      event: "override-source-changed",
      part: { ...entry(3).part, ...story },
    }),
    entry(4),
  ]).items;
  assert.deepEqual(ui.inboxRow(republished).storyPart, {
    whatChanged: `#m/pub/${PUBLICATION}`,
    source: `#m/doc/${PART}`,
    preview: `#story/${DOC}`,
  });
  assert.deepEqual(
    ui.inboxRow(withdrawn).storyPart,
    { whatChanged: null, source: null, preview: `#story/${DOC}` },
    "a withdrawn source keeps only the preview, where the section is unavailable",
  );
  assert.equal(ui.inboxRow(override).storyPart, null);
  assert.equal(ui.inboxRow(component).storyPart, null, "a document's part");
  assert.equal(
    ui.inboxRow(republished).href,
    `#m/doc/${DOC}`,
    "the row's title still opens the reader's story",
  );

  const html = panel({}, { items: [republished, withdrawn, component] });
  const line = "Platform essentials was published as version 3";
  assert.match(html, new RegExp(line));
  assert.match(
    html,
    new RegExp(
      `href="#m/pub/${PUBLICATION}"[^>]*aria-label="What changed: ${line}"[^>]*>What changed<`,
    ),
  );
  assert.match(
    html,
    new RegExp(
      `href="#m/doc/${PART}"[^>]*aria-label="Open source: ${line}"[^>]*>Open source<`,
    ),
  );
  assert.match(
    html,
    new RegExp(
      `href="#story/${DOC}"[^>]*aria-label="Preview my story: ${line}"[^>]*>Preview my story<`,
    ),
  );
  assert.match(
    html,
    /href="#story\/[^"]+"[^>]*aria-label="Preview my story: Platform essentials was withdrawn"/,
  );
  assert.equal(
    (html.match(/data-slot="managed-inbox-story-part"/g) ?? []).length,
    2,
    "only the story's two rows carry the links",
  );
  assert.equal((html.match(/>What changed</g) ?? []).length, 1);
  assert.equal((html.match(/>Open source</g) ?? []).length, 1);
  assert.doesNotMatch(html, /Apply|Adopt/, "no Apply action (criterion 7)");
});

test("Mark all read is offered only while something is unread", () => {
  const read = parsed([entry(1, { read: true })]).items;
  assert.doesNotMatch(panel({}, { items: read }), /Mark all read/);
  assert.match(
    panel({ count: { unread: 100, more: true } }, { items: read }),
    /Mark all read/,
  );
  assert.match(
    panel({ count: null }, { items: parsed([entry(1)]).items }),
    /Mark all read/,
  );
});

test("the popover shows the empty, loading and error states and Load more", () => {
  assert.match(panel(), /No notifications\./);
  const loading = panel({}, { status: "loading" });
  assert.match(loading, /Loading notifications/);
  assert.doesNotMatch(loading, /No notifications/);
  const failed = panel({}, { status: "error", error: "Server said no" });
  assert.match(failed, /Notifications could not be loaded/);
  assert.match(failed, /Server said no/);
  assert.match(failed, /Try again/);
  const more = panel({}, { items: parsed([entry(1)]).items, cursor: "c" });
  assert.match(more, /Load more/);
  const laterFailure = panel(
    {},
    {
      items: parsed([entry(1)]).items,
      cursor: "c",
      status: "error",
      error: "Lost",
    },
  );
  assert.match(laterFailure, /role="alert"/);
  assert.match(laterFailure, /Try again/);
});

test("an empty page that continues is not the empty state", () => {
  const html = panel({}, { cursor: "c", emptyContinuation: true });
  assert.doesNotMatch(html, /No notifications/);
  assert.match(html, /Load more/);
  assert.match(html, /Atlas stopped looking/);
});

test("the bell shows only for a signed-in person on the hosted server", () => {
  const bell = (session) =>
    renderToStaticMarkup(
      h(ui.GateSessionProvider, { value: session }, h(ui.InboxButton)),
    );
  const hosted = bell(managedSession());
  assert.match(hosted, /data-slot="managed-inbox-button"/);
  assert.match(hosted, /aria-label="Inbox"/);
  assert.equal(bell(null), "", "no session (failed probe, published page)");
});

// ── DG-210: comments, editing and reviews ───────────────────────────────────────────────

const THREAD = uuid(504);
const PROPOSAL = uuid(505);
const EVE = { id: uuid(506), displayName: "Eve Example" };
const activity = (n, event, over = {}) => {
  const { part: _part, ...rest } = entry(n);
  return {
    ...rest,
    event,
    updatedAt: "2026-10-15T09:40:00.000Z",
    actor: EVE,
    count: 1,
    ...(event.startsWith("comment-") ? { threadId: THREAD } : {}),
    ...(event.startsWith("review-") ? { proposalId: PROPOSAL } : {}),
    ...over,
  };
};
const COLLABORATION = [
  "comment-new",
  "comment-reply",
  "comment-mention",
  "comment-resolved",
  "comment-reopened",
  "lock-takeover-request",
  "review-requested",
  "review-decided",
];

test("the page parser accepts every collaboration entry and refuses mixed shapes", () => {
  assert.deepEqual(ui.NOTIFICATION_EVENTS, COLLABORATION);
  const items = COLLABORATION.map((event, i) => activity(i + 1, event));
  assert.deepEqual(parsed(items).items, items);
  const bad = [
    activity(1, "comment-new", { threadId: undefined }),
    activity(1, "comment-new", { proposalId: PROPOSAL }),
    activity(1, "review-requested", { threadId: THREAD }),
    activity(1, "review-decided", { proposalId: "nope" }),
    activity(1, "lock-takeover-request", { threadId: THREAD }),
    activity(1, "comment-new", { count: 0 }),
    activity(1, "comment-new", { count: 1.5 }),
    activity(1, "comment-new", { actor: { id: uuid(9) } }),
    activity(1, "comment-new", { updatedAt: "later" }),
    activity(1, "comment-new", { part: entry(1).part }),
    { ...entry(1), actor: EVE },
  ];
  for (const item of bad)
    assert.throws(
      () => ui.parseInboxPage(page([item])),
      /Unexpected managed response/,
      JSON.stringify(item),
    );
});

test("a collaboration entry names who did what on which document, and counts a burst", () => {
  const line = (event, count = 1) =>
    ui.inboxLine(activity(1, event, { count }));
  assert.deepEqual(
    COLLABORATION.map((event) => line(event)),
    [
      "Eve Example commented on Payments overview",
      "Eve Example replied on Payments overview",
      "Eve Example mentioned you on Payments overview",
      "Eve Example resolved a comment on Payments overview",
      "Eve Example reopened a comment on Payments overview",
      "Eve Example asked to take over editing on Payments overview",
      "Eve Example asked for a review on Payments overview",
      "Eve Example reviewed your request on Payments overview",
    ],
  );
  assert.equal(line("comment-new", 5), "5 new comments on Payments overview");
  assert.equal(line("comment-reply", 2), "2 new replies on Payments overview");
  assert.equal(
    line("comment-mention", 3),
    "Eve Example mentioned you 3 times on Payments overview",
  );
  assert.equal(
    line("comment-resolved", 4),
    "4 comments resolved on Payments overview",
  );
  assert.equal(
    line("comment-reopened", 2),
    "2 comments reopened on Payments overview",
  );
});

test("a comment row opens its thread, a review row its review, a takeover row the document", () => {
  assert.equal(
    ui.inboxHref(activity(1, "comment-mention")),
    `#m/doc/${DOC}&comment=${THREAD}`,
  );
  assert.equal(
    ui.inboxHref(activity(1, "review-requested")),
    `#m/review/${PROPOSAL}`,
  );
  assert.equal(
    ui.inboxHref(activity(1, "lock-takeover-request")),
    `#m/doc/${DOC}`,
  );
  assert.equal(ui.inboxHref(entry(1)), `#m/doc/${DOC}`);
  const row = ui.inboxRow(activity(1, "comment-new", { read: true }));
  assert.equal(row.createdAt, "2026-10-15T09:40:00.000Z", "a burst's latest");
  assert.equal(row.documentId, DOC);
  assert.equal(row.unread, false);
});

test("a project stage move parses, reads as who moved which project where, and opens the project page", () => {
  // DG-261: `stage` names the stage the move published; `count` is always 1.
  const moved = activity(1, "project-stage", {
    document: { documentId: DOC, title: "Atlas" },
    stage: "building",
  });
  assert.deepEqual(parsed([moved]).items, [moved]);
  assert.equal(ui.inboxLine(moved), "Eve Example moved Atlas to Building");
  assert.equal(ui.inboxHref(moved), `#m/doc/${DOC}`);
  const row = ui.inboxRow(moved);
  assert.equal(row.href, `#m/doc/${DOC}`);
  assert.equal(row.createdAt, "2026-10-15T09:40:00.000Z");
  for (const stage of ["planning", "testing", "released", "archived"])
    assert.equal(
      ui.inboxLine({ ...moved, stage }),
      `Eve Example moved Atlas to ${stage[0].toUpperCase()}${stage.slice(1)}`,
    );
  // It is not a switch in Settings: the server's settings do not list it.
  assert.ok(!ui.NOTIFICATION_EVENTS.includes("project-stage"));
  for (const item of [
    { ...moved, stage: undefined },
    { ...moved, stage: "shipped" },
    { ...moved, threadId: THREAD },
    { ...moved, proposalId: PROPOSAL },
    { ...moved, part: entry(1).part },
    activity(1, "comment-new", { stage: "building" }),
    activity(1, "lock-takeover-request", { stage: "building" }),
  ])
    assert.throws(
      () => ui.parseInboxPage(page([item])),
      /Unexpected managed response/,
      JSON.stringify(item),
    );
});

test("DG-276 an owner handover parses, names who handed which document over, and opens it", () => {
  const handed = activity(1, "owner-handover");
  assert.deepEqual(parsed([handed]).items, [handed]);
  assert.equal(
    ui.inboxLine(handed),
    "Eve Example made you the owner of Payments overview",
  );
  assert.equal(ui.inboxHref(handed), `#m/doc/${DOC}`);
  assert.equal(ui.inboxRow(handed).documentId, DOC);
  // Not a switch in Settings: always delivered.
  assert.ok(!ui.NOTIFICATION_EVENTS.includes("owner-handover"));
  for (const item of [
    { ...handed, threadId: THREAD },
    { ...handed, proposalId: PROPOSAL },
    { ...handed, part: entry(1).part },
    { ...handed, stage: "building" },
    { ...handed, actor: undefined },
  ])
    assert.throws(
      () => ui.parseInboxPage(page([item])),
      /Unexpected managed response/,
      JSON.stringify(item),
    );
});

test("DG-276 every row that names a person shows that person's avatar; a part notice shows none", () => {
  // Owner rule: every person shown in the UI has the shared avatar (picture or initials).
  const people = [
    ...COLLABORATION.map((event, i) => activity(i + 1, event)),
    activity(20, "owner-handover"),
    activity(21, "project-stage", { stage: "building" }),
  ];
  const items = parsed([...people, entry(30)]).items;
  assert.deepEqual(
    items.map((item) => ui.inboxRow(item).person),
    [...people.map(() => EVE), null],
  );
  const html = panel({}, { items });
  const rows = html.split('data-slot="managed-inbox-entry"').slice(1);
  assert.equal(rows.length, people.length + 1);
  for (const row of rows.filter((r) => r.includes("Eve Example"))) {
    assert.match(row, /data-slot="person-avatar"/);
    // Eve's initials, in her own ink, beside the line that names her.
    assert.match(row, /data-ink="[^"]+"/);
    assert.match(row, />EE</);
  }
  const part = rows.find((r) => r.includes("Card gateway was published"));
  assert.ok(part, "the part notice row");
  assert.doesNotMatch(part, /data-slot="person-avatar"/);
});

test("rows group by document in the order of their newest row", () => {
  const OTHER = uuid(510);
  const rows = parsed([
    activity(1, "comment-new"),
    withDocument(2, { documentId: OTHER, title: "Checkout" }),
    entry(3),
    activity(4, "comment-reply", {
      document: { documentId: OTHER, title: "Checkout" },
    }),
  ]).items.map(ui.inboxRow);
  const groups = ui.inboxGroups(rows);
  assert.deepEqual(
    groups.map((group) => [
      group.documentTitle,
      group.rows.map((row) => row.id),
    ]),
    [
      ["Payments overview", [uuid(1), uuid(3)]],
      ["Checkout", [uuid(2), uuid(4)]],
    ],
  );
  assert.deepEqual(ui.inboxGroups([]), []);
  const html = panel(
    {},
    { items: parsed([entry(1), activity(2, "comment-new")]).items },
  );
  assert.equal(
    (html.match(/data-slot="managed-inbox-group"/g) ?? []).length,
    1,
  );
  assert.match(html, /<ul aria-label="Payments overview"/);
  assert.equal(
    (html.match(/data-slot="managed-inbox-entry"/g) ?? []).length,
    2,
  );
  assert.match(html, new RegExp(`href="#m/doc/${DOC}&amp;comment=${THREAD}"`));
});

test("the bell asks the count on the shared 30 second cadence while the page is visible and on its return", () => {
  assert.equal(ui.SHARED_POLL_MS, 30_000);
  const listeners = new Set();
  const page = {
    visibilityState: "visible",
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  };
  let tick = null;
  const timers = {
    setInterval: (run, interval) => {
      assert.equal(interval, ui.SHARED_POLL_MS);
      tick = run;
      return 7;
    },
    clearInterval: (handle) => {
      assert.equal(handle, 7);
      tick = null;
    },
  };
  const cadence = ui.createPollCadence({ page: () => page, timers });
  let asked = 0;
  const stop = ui.pollInboxCount(() => asked++, { cadence });
  assert.equal(asked, 0, "the mount reads the count itself");
  tick();
  assert.equal(asked, 1);
  page.visibilityState = "hidden";
  for (const listener of listeners) listener();
  assert.equal(tick, null, "a hidden page stops the cadence");
  assert.equal(asked, 1, "a hidden page asks nothing");
  page.visibilityState = "visible";
  for (const listener of listeners) listener();
  assert.equal(asked, 2, "asked again when the page shows");
  assert.notEqual(tick, null, "and the cadence resumes");
  stop();
  assert.equal(tick, null);
  assert.equal(listeners.size, 0);
  // No page (server rendering): nothing runs.
  ui.pollInboxCount(() => assert.fail("no page"), {
    cadence: ui.createPollCadence({ page: () => null, timers }),
  })();
});

test("DG-339: while the stream is up the bell asks the count on each inbox.changed event, with a 60 second fallback", () => {
  const page = {
    visibilityState: "visible",
    addEventListener() {},
    removeEventListener() {},
  };
  let interval = null;
  const waits = [];
  const timers = {
    setInterval: (_run, ms) => {
      interval = ms;
      return 7;
    },
    clearInterval: () => {
      interval = null;
    },
    setTimeout: (run) => (waits.push(run), waits.length),
    clearTimeout() {},
  };
  const cadence = ui.createPollCadence({ page: () => page, timers });
  let up = false;
  const status = new Set();
  const listeners = new Map();
  cadence.follow({
    up: () => up,
    onStatus: (l) => (status.add(l), () => status.delete(l)),
    on: (type, l) => {
      listeners.set(type, l);
      return () => listeners.delete(type);
    },
  });
  let asked = 0;
  const stop = ui.pollInboxCount(() => asked++, { cadence });
  assert.equal(interval, ui.SHARED_POLL_MS, "stream down: every 30 s");
  assert.deepEqual([...listeners.keys()], ["inbox.changed"]);
  up = true;
  for (const l of status) l({ up: true, resumed: false, reopened: false });
  assert.equal(
    interval,
    ui.STREAM_FALLBACK_POLL_MS,
    "stream up: the 60 s fallback",
  );
  listeners.get("inbox.changed")({ type: "inbox.changed", resourceId: "me" });
  assert.equal(waits.length, 1);
  waits.shift()();
  assert.equal(asked, 1, "the event asks the count");
  stop();
  assert.equal(listeners.size, 0);
  assert.equal(interval, null);
});

test("the watch and settings parsers accept the contract and refuse other shapes", () => {
  for (const state of ["watch", "mute", "default"])
    assert.deepEqual(ui.parseDocumentWatch({ state }), { state });
  for (const bad of [{ state: "follow" }, {}, { state: "watch", x: 1 }, null])
    assert.throws(
      () => ui.parseDocumentWatch(bad),
      /Unexpected managed response/,
    );
  const email = { email: "off", emailAvailable: false };
  assert.deepEqual(ui.parseNotificationSettings({ offEvents: [], ...email }), {
    offEvents: [],
    ...email,
  });
  for (const mode of ["off", "each", "daily"])
    assert.deepEqual(
      ui.parseNotificationSettings({
        offEvents: COLLABORATION,
        email: mode,
        emailAvailable: true,
      }),
      { offEvents: COLLABORATION, email: mode, emailAvailable: true },
    );
  for (const bad of [
    { offEvents: ["part-withdrawn"], ...email },
    { offEvents: ["comment-new", "comment-new"], ...email },
    { offEvents: "comment-new", ...email },
    { offEvents: [...COLLABORATION, "comment-new"], ...email },
    { offEvents: [], extra: 1, ...email },
    { offEvents: [] },
    { offEvents: [], email: "weekly", emailAvailable: true },
    { offEvents: [], email: "off", emailAvailable: "yes" },
    { offEvents: [], email: "off" },
  ])
    assert.throws(
      () => ui.parseNotificationSettings(bad),
      /Unexpected managed response/,
      JSON.stringify(bad),
    );
  // Every switchable event has its words in Settings.
  assert.deepEqual(Object.keys(ui.NOTIFICATION_LABELS.events), COLLABORATION);
});

test("Settings offers the change email as one choice, disabled with a reason without mail", () => {
  const choice = (over) =>
    renderToStaticMarkup(
      h(ui.NotificationEmailChoice, {
        email: "off",
        available: true,
        disabled: false,
        onChange() {},
        ...over,
      }),
    );
  const labels = ui.NOTIFICATION_LABELS.email;
  const html = choice({ email: "daily" });
  assert.ok(html.includes(labels.label));
  // Never, For each change and Once a day, in that order, the stored one checked.
  assert.deepEqual(Object.keys(labels.choices), ["off", "each", "daily"]);
  assert.deepEqual(
    [...html.matchAll(/data-notification-email-choice="(\w+)"/g)].map(
      (m) => m[1],
    ),
    ["off", "each", "daily"],
  );
  for (const [label] of Object.values(labels.choices))
    assert.ok(html.includes(`>${label}<`), label);
  assert.match(
    html,
    /role="radio" aria-checked="true"[^>]*data-state="checked"[^>]*value="daily"/,
  );
  assert.equal(html.match(/aria-checked="true"/g)?.length, 1);
  // Available: enabled, no reason.
  assert.ok(!html.includes(labels.unavailable));
  assert.ok(!/<button[^>]*role="radio"[^>]*disabled=""/.test(html));
  // Without a system mail sender: every choice disabled, the reason shown and linked.
  const off = choice({ available: false });
  assert.ok(off.includes(labels.unavailable));
  assert.equal(off.match(/role="radio"[^>]*disabled=""/g)?.length, 3);
  assert.match(off, /aria-describedby="[^"]+-reason"/);
  // A save in flight disables it too, without the reason.
  const busy = choice({ disabled: true });
  assert.equal(busy.match(/role="radio"[^>]*disabled=""/g)?.length, 3);
  assert.ok(!busy.includes(labels.unavailable));
});

test("the client reads and writes Watch and the switches with the CSRF token", async () => {
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`GET /api/v1/documents/${DOC}/watch`]: () =>
      respond(200, { state: "default" }),
    [`PUT /api/v1/documents/${DOC}/watch`]: () =>
      respond(200, { state: "watch" }),
    "GET /api/v1/me/notification-settings": () =>
      respond(200, { offEvents: [], email: "off", emailAvailable: true }),
    "PUT /api/v1/me/notification-settings": () =>
      respond(200, {
        offEvents: ["comment-new"],
        email: "daily",
        emailAvailable: true,
      }),
  });
  const client = ui.createManagedClient(fetcher);
  assert.deepEqual(await client.documentWatch(DOC), { state: "default" });
  assert.deepEqual(await client.setDocumentWatch(DOC, "watch"), {
    state: "watch",
  });
  assert.deepEqual(await client.notificationSettings(), {
    offEvents: [],
    email: "off",
    emailAvailable: true,
  });
  const stored = {
    offEvents: ["comment-new"],
    email: "daily",
    emailAvailable: true,
  };
  assert.deepEqual(
    await client.setNotificationSettings(["comment-new"]),
    stored,
  );
  assert.deepEqual(
    await client.setNotificationSettings(["comment-new"], "daily"),
    stored,
  );
  await assert.rejects(client.documentWatch("nope"), {
    code: "invalid-request",
  });
  const writes = calls.filter((call) => call.key.startsWith("PUT "));
  assert.deepEqual(
    writes.map((call) => [call.key, JSON.parse(call.body)]),
    [
      [`PUT /api/v1/documents/${DOC}/watch`, { state: "watch" }],
      ["PUT /api/v1/me/notification-settings", { offEvents: ["comment-new"] }],
      [
        "PUT /api/v1/me/notification-settings",
        { offEvents: ["comment-new"], email: "daily" },
      ],
    ],
  );
  for (const call of writes)
    assert.equal(call.headers.get("X-CSRF-Token"), CSRF);
});

test("Watch and Mute each toggle their own state", () => {
  assert.deepEqual(ui.watchMenuLabels("default"), {
    watch: "Watch",
    mute: "Mute",
  });
  assert.deepEqual(ui.watchMenuLabels("watch"), {
    watch: "Unwatch",
    mute: "Mute",
  });
  assert.deepEqual(ui.watchMenuLabels("mute"), {
    watch: "Watch",
    mute: "Unmute",
  });
});

test("DG-309 a fix notice names the release, lists the reader's fixed titles and opens that release in About", () => {
  const fixed = {
    id: uuid(40),
    event: "feedback-fixed",
    createdAt: "2026-11-01T12:00:00.000Z",
    read: false,
    release: { version: "1.261101.120000" },
    items: [
      { id: uuid(41), kind: "bug", title: "Save does nothing" },
      { id: uuid(42), kind: "feature", title: "Dark <editor>" },
    ],
  };
  assert.deepEqual(parsed([fixed]).items, [fixed]);
  assert.equal(ui.inboxLine(fixed), "Fixed in 1.261101.120000");
  assert.equal(ui.inboxHref(fixed), "#settings&release=1.261101.120000");
  const row = ui.inboxRow(fixed);
  assert.equal(row.detail, "Save does nothing\nDark <editor>");
  assert.equal(row.person, null, "no person caused it: no avatar");
  assert.equal(row.documentId, "release:1.261101.120000");
  assert.equal(row.documentTitle, "What's new in 1.261101.120000");
  // Always delivered: not a switch in Settings.
  assert.ok(!ui.NOTIFICATION_EVENTS.includes("feedback-fixed"));
  // Grouped apart from document entries; titles shown as text.
  const items = parsed([fixed, entry(1)]).items;
  assert.equal(ui.inboxGroups(items.map(ui.inboxRow)).length, 2);
  const html = panel({}, { items });
  assert.match(html, /Fixed in 1\.261101\.120000/);
  assert.match(html, /Dark &lt;editor&gt;/);
  assert.match(html, /href="#settings&amp;release=1\.261101\.120000"/);
  for (const item of [
    { ...fixed, document: { documentId: DOC, title: "x" } },
    { ...fixed, actor: { id: uuid(43), displayName: "Eve" } },
    { ...fixed, items: [] },
    { ...fixed, items: Array.from({ length: 31 }, () => fixed.items[0]) },
    { ...fixed, release: { version: "1.0 beta" } },
    { ...fixed, release: undefined },
    { ...fixed, items: [{ ...fixed.items[0], kind: "idea" }] },
    { ...fixed, items: [{ ...fixed.items[0], extra: 1 }] },
  ])
    assert.throws(
      () => ui.parseInboxPage(page([item])),
      /Unexpected managed response/,
      JSON.stringify(item).slice(0, 120),
    );
});

test("Home's inbox link reveals the phone's closed sheet and its bell opens as it mounts (DG-489)", () => {
  const calls = [];
  // No bell and no place that holds one: nothing happens, and a later bell stays closed.
  ui.openInbox();
  const quiet = ui.registerInboxOpener(() => calls.push("quiet bell"));
  quiet();
  // A phone: the bell sits in the closed sidebar sheet, so the link opens the sheet first.
  const unreveal = ui.registerInboxRevealer(() => {
    calls.push("sheet");
    return true;
  });
  ui.openInbox();
  assert.deepEqual(calls, ["sheet"]);
  const unregister = ui.registerInboxOpener(() => calls.push("bell"));
  assert.deepEqual(calls, ["sheet", "bell"], "the bell that mounts opens once");
  unregister();
  const again = ui.registerInboxOpener(() => calls.push("bell again"));
  assert.deepEqual(
    calls,
    ["sheet", "bell"],
    "a later mount does not open again",
  );
  // A mounted bell opens directly; the sheet is not asked.
  ui.openInbox();
  assert.deepEqual(calls, ["sheet", "bell", "bell again"]);
  again();
  unreveal();
  // Off a phone the revealer has nothing to show: a bell mounting later stays closed.
  const desk = ui.registerInboxRevealer(() => false);
  ui.openInbox();
  const late = ui.registerInboxOpener(() => calls.push("late bell"));
  assert.deepEqual(calls, ["sheet", "bell", "bell again"]);
  late();
  desk();
});
