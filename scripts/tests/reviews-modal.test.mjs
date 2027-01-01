/**
 * DG-215 — the Reviews modal's React-free parts and its Decision block: the views reader the
 * audience line uses, the comment client's proposal options, the store (open, close on a route
 * change, the page an old review address returns to), the links that open the modal in place,
 * the filters' words and arithmetic, and the choices a reviewer or an author is offered.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.window ??= {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
};
const {
  guards,
  createManagedClient,
  ManagedApiError,
  createCommentClient,
  store,
  link,
  model,
  decision,
  createPager,
  setManagedRoutes,
} = (
  await runnerImport(`${root}scripts/tests/helpers/reviews-modal-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
setManagedRoutes(true);

const DOC = "11111111-1111-4111-8111-111111111111";
const PUB = "22222222-2222-4222-8222-222222222222";
const PROP = "33333333-3333-4333-8333-333333333333";
const ADA = "44444444-4444-4444-8444-444444444444";
const BEN = "55555555-5555-4555-8555-555555555555";

const views = (extra = {}) => ({
  documentId: DOC,
  window: "30d",
  total: 150,
  uniqueViewers: 38,
  byChannel: { user: 143, mcp: 7 },
  lastViewedAt: "2026-10-26T10:00:00.000Z",
  bySource: [{ channel: "user", source: "viewer", count: 143 }],
  byPublication: [
    { publicationId: PUB, publicationNumber: 1, count: 143 },
    { publicationId: null, publicationNumber: null, count: 7 },
  ],
  ...extra,
});

const respond = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

// ── The views reader ──────────────────────────────────────────────────────────────────────

test("a document's views parse with their per-publication counts; readers stay optional", () => {
  const parsed = guards.parseAssetViews(views());
  assert.equal(parsed.uniqueViewers, 38);
  assert.deepEqual(parsed.byPublication[0], {
    publicationId: PUB,
    publicationNumber: 1,
    count: 143,
  });
  assert.equal(parsed.byPublication[1].publicationId, null);
  assert.equal(parsed.readers, undefined);
  const named = guards.parseAssetViews(
    views({
      readers: [
        { name: "Ada", lastViewedAt: "2026-10-26T10:00:00.000Z", count: 3 },
      ],
    }),
  );
  assert.equal(named.readers[0].name, "Ada");
});

test("a views body the contract does not allow is refused", () => {
  for (const bad of [
    views({ total: -1 }),
    views({ window: "30 days" }),
    views({ extra: 1 }),
    views({ byPublication: [{ publicationId: PUB, count: 1 }] }),
    views({ byChannel: { user: 1 } }),
    { ...views(), uniqueViewers: undefined },
  ])
    assert.throws(() => guards.parseAssetViews(bad));
});

test("getDocumentViews asks the document's views for 30 days unless told otherwise", async () => {
  const calls = [];
  const client = createManagedClient(async (input) => {
    calls.push(String(input));
    return respond(200, views());
  });
  const read = await client.getDocumentViews(DOC);
  assert.equal(read.byPublication[0].count, 143);
  await client.getDocumentViews(DOC, { window: "7d" });
  assert.deepEqual(calls, [
    `/api/v1/documents/${DOC}/views?window=30d`,
    `/api/v1/documents/${DOC}/views?window=7d`,
  ]);
});

// ── The comment client's proposal options ─────────────────────────────────────────────────

test("the comment client lists one proposal's threads and stores a new one with the proposal", async () => {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, ...init });
    if (url === "/api/auth/csrf")
      return respond(200, { token: "t".repeat(40) });
    // The list's answer is not this test's subject: a refusal ends the read after the call.
    return respond(403, { error: "No", code: "forbidden", requestId: "r" });
  };
  const client = createCommentClient(fetcher);
  await client.list(DOC, undefined, { proposalId: PROP }).catch(() => {});
  await client.list(DOC).catch(() => {});
  assert.equal(
    calls[0].url,
    `/api/v1/documents/${DOC}/comments?status=all&proposal=${PROP}`,
  );
  assert.equal(calls[1].url, `/api/v1/documents/${DOC}/comments?status=all`);
  await client
    .create(DOC, {
      anchor: { kind: "element", elementId: "api" },
      anchorLabel: "API",
      body: "Is this right?",
      mentions: [],
      proposalId: PROP,
    })
    .catch(() => {});
  await client
    .create(DOC, {
      anchor: { kind: "element", elementId: "api" },
      body: "Plain",
      mentions: [],
    })
    .catch(() => {});
  const posts = calls.filter((call) => call.method === "POST");
  assert.equal(JSON.parse(posts[0].body).proposalId, PROP);
  assert.equal("proposalId" in JSON.parse(posts.at(-1).body), false);
});

// ── The store ─────────────────────────────────────────────────────────────────────────────

test("the modal opens on an entry, stays open on the page it opened on and closes on another", () => {
  window.location.hash = "#home";
  const { reviewsActions, reviewsStore, reviewsCloseReason } = store;
  const generation = reviewsStore.get().generation;
  reviewsActions.open({ selection: { kind: "proposal", id: PROP } });
  assert.equal(reviewsStore.get().open, true);
  assert.deepEqual(reviewsStore.get().selection, {
    kind: "proposal",
    id: PROP,
  });
  assert.equal(reviewsStore.get().generation, generation + 1);
  // Opening again while open keeps the lists as they are.
  reviewsActions.open({ filter: "mine" });
  assert.equal(reviewsStore.get().generation, generation + 1);
  assert.equal(reviewsStore.get().filter, "mine");
  reviewsActions.routeChanged("#home");
  assert.equal(reviewsStore.get().open, true, "the page it opened on");
  reviewsActions.routeChanged("#m/document/x");
  assert.equal(reviewsStore.get().open, false);
  assert.equal(reviewsCloseReason(), "route");
  reviewsActions.open();
  assert.deepEqual(
    reviewsStore.get().selection,
    { kind: "proposal", id: PROP },
    "the list reopens where it was",
  );
  reviewsActions.close();
  assert.equal(reviewsCloseReason(), "person");
  reviewsActions.select(null);
  reviewsActions.setFilter("to-review");
  reviewsActions.setSearch("");
});

test("an old review address returns to the last page shown, else Home", () => {
  assert.equal(store.reviewsReturnPage(), null);
  store.reviewsActions.pageShown("#m/folder/abc");
  assert.equal(store.reviewsReturnPage(), "#m/folder/abc");
});

// ── Links ─────────────────────────────────────────────────────────────────────────────────

test("review addresses keep their shape and name the entry they open", () => {
  assert.equal(
    link.reviewHref({ kind: "proposal", id: PROP }),
    `#m/review/${PROP}`,
  );
  assert.equal(
    link.reviewHref({ kind: "folder", id: PUB }),
    `#m/folder-review/${PUB}`,
  );
  assert.equal(link.reviewHashSelection("#m/reviews"), null);
  assert.deepEqual(link.reviewHashSelection(`#m/review/${PROP}`), {
    kind: "proposal",
    id: PROP,
  });
  assert.deepEqual(link.reviewHashSelection(`#m/folder-review/${PUB}`), {
    kind: "folder",
    id: PUB,
  });
  assert.equal(link.reviewHashSelection("#home"), undefined);
  assert.equal(link.reviewHashSelection(`#m/document/${DOC}`), undefined);
});

test("only a plain primary click on a same-page review link opens the modal in place", () => {
  const plain = {
    button: 0,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    defaultPrevented: false,
  };
  const href = `#m/review/${PROP}`;
  assert.deepEqual(link.opensReviewsInPlace(plain, href, null), {
    kind: "proposal",
    id: PROP,
  });
  assert.equal(link.opensReviewsInPlace(plain, "#m/reviews", "_self"), null);
  for (const modified of [
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
    { defaultPrevented: true },
  ])
    assert.equal(
      link.opensReviewsInPlace({ ...plain, ...modified }, href, null),
      undefined,
    );
  assert.equal(link.opensReviewsInPlace(plain, href, "_blank"), undefined);
  assert.equal(link.opensReviewsInPlace(plain, "#home", null), undefined);
  assert.equal(
    link.opensReviewsInPlace(plain, `https://x/${href}`, null),
    undefined,
  );
});

test("the link listener prevents the plain click it handles and ignores the rest", () => {
  let listener = null;
  const root = {
    addEventListener: (_type, fn) => (listener = fn),
    removeEventListener: (_type, fn) => {
      if (listener === fn) listener = null;
    },
  };
  class FakeElement {
    constructor(attrs) {
      this.attrs = attrs;
    }
    closest() {
      return this.attrs ? this : null;
    }
    getAttribute(name) {
      return this.attrs?.[name] ?? null;
    }
  }
  globalThis.Element = FakeElement;
  const opened = [];
  const stop = link.interceptReviewLinks(root, (s) => opened.push(s));
  const click = (attrs, extra = {}) => {
    const event = {
      target: new FakeElement(attrs),
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...extra,
    };
    listener(event);
    return event.defaultPrevented;
  };
  assert.equal(click({ href: `#m/folder-review/${PUB}` }), true);
  assert.equal(click({ href: "#home" }), false);
  assert.equal(click({ href: `#m/review/${PROP}` }, { metaKey: true }), false);
  assert.equal(click(null), false);
  assert.deepEqual(opened, [{ kind: "folder", id: PUB }]);
  stop();
  assert.equal(listener, null);
  delete globalThis.Element;
});

// ── Words and arithmetic ──────────────────────────────────────────────────────────────────

test("the audience line counts views and people with their plurals", () => {
  assert.equal(
    model.audienceText(1, 143, 38),
    "v1 was viewed 143 times · 38 people in the last 30 days",
  );
  assert.equal(
    model.audienceText(3, 1, 1),
    "v3 was viewed 1 time · 1 person in the last 30 days",
  );
});

test("a diff's added and removed lines exclude its file lines", () => {
  const diff = [
    "--- a/diagram.yaml",
    "+++ b/diagram.yaml",
    "@@ -1,3 +1,3 @@",
    " title: A",
    "-node: old",
    "+node: new",
    "+edge: e",
  ].join("\n");
  const counts = model.diffLineCounts(diff);
  assert.deepEqual(counts, { added: 2, removed: 1 });
  assert.equal(model.lineCountText(counts), "+2 / −1");
  assert.deepEqual(model.diffLineCounts(""), { added: 0, removed: 0 });
});

test("DG-362: a changed line that reads like a file line still counts", () => {
  const diff = [
    "--- before.md",
    "+++ after.md",
    "@@ -1,3 +1,3 @@",
    " # Notes",
    "--- an aside",
    "+++ a new aside",
    " end",
    "",
  ].join("\n");
  assert.deepEqual(model.diffLineCounts(diff), { added: 1, removed: 1 });
});

test("a search matches every word in a proposal's title, author, note or destination", () => {
  const proposal = {
    submittedTitle: "Payments platform",
    author: { displayName: "Ada Lovelace" },
    summary: "Q4 refresh",
    targetFolderPath: ["Public", "Finance"],
  };
  const terms = (text) => model.searchTerms(text);
  assert.deepEqual(terms("  PAY  ada "), ["pay", "ada"]);
  assert.ok(model.proposalMatches(proposal, terms("pay ada")));
  assert.ok(model.proposalMatches(proposal, terms("finance q4")));
  assert.ok(model.proposalMatches(proposal, []));
  assert.ok(!model.proposalMatches(proposal, terms("pay ben")));
  // DG-327: Reviews writes a trail "Public › Finance"; any separator the reader types finds it.
  for (const typed of [
    "Public / Finance",
    "Public › Finance",
    "public/finance",
    "Public > Finance",
  ])
    assert.ok(model.proposalMatches(proposal, terms(typed)), typed);
  assert.ok(!model.proposalMatches(proposal, terms("Public / Sales")));
  assert.equal(model.folderTrail(["Design", "Themes"]), "Design › Themes");
  assert.ok(
    model.folderMatches({ name: "Team docs", summary: "" }, terms("team")),
  );
  assert.ok(
    !model.folderMatches({ name: "Team docs", summary: null }, terms("q4")),
  );
});

test("a filter's count says when more may follow; lists merge newest first without repeats", () => {
  assert.equal(model.filterCountLabel(5, false), "5");
  assert.equal(model.filterCountLabel(50, true), "50+");
  const rows = [
    { id: "a", createdAt: "2026-10-01T00:00:00Z" },
    { id: "b", createdAt: "2026-10-03T00:00:00Z" },
    { id: "a", createdAt: "2026-10-01T00:00:00Z" },
    { id: "c", createdAt: "2026-10-03T00:00:00Z" },
  ];
  assert.deepEqual(
    model.newestFirst(model.uniqueById(rows)).map((r) => r.id),
    ["b", "c", "a"],
  );
  assert.deepEqual(model.DONE_STATUSES, [
    "approved",
    "changes-requested",
    "rejected",
  ]);
});

// ── Decision choices ──────────────────────────────────────────────────────────────────────

const proposal = (extra = {}) => ({
  id: PROP,
  status: "submitted",
  baseStatus: "current",
  author: { id: ADA, displayName: "Ada" },
  targetFolderPath: null,
  ...extra,
});
const access = (refused = []) => ({
  capabilities: Object.fromEntries(
    refused.map((name) => [name, { allowed: false }]),
  ),
});
const values = (choices) => choices.map((c) => c.value);

test("a reviewer may approve, request changes or reject a waiting proposal; its author may withdraw", () => {
  const review = { proposal: proposal(), access: access() };
  assert.deepEqual(values(decision.proposalChoices(review, BEN, 0)), [
    "approve",
    "request-changes",
    "reject",
  ]);
  assert.deepEqual(values(decision.proposalChoices(review, ADA, 0)), [
    "approve",
    "request-changes",
    "reject",
    "withdraw",
  ]);
  assert.deepEqual(
    values(
      decision.proposalChoices(
        { proposal: proposal(), access: access(["publication.approve"]) },
        BEN,
        0,
      ),
    ),
    ["request-changes", "reject"],
  );
  assert.deepEqual(
    values(
      decision.proposalChoices(
        {
          proposal: proposal(),
          access: access(["publication.approve", "proposal.decide"]),
        },
        ADA,
        0,
      ),
    ),
    ["withdraw"],
  );
  for (const status of [
    "approved",
    "changes-requested",
    "rejected",
    "withdrawn",
  ])
    assert.deepEqual(
      decision.proposalChoices(
        { proposal: proposal({ status }), access: access() },
        ADA,
        0,
      ),
      [],
    );
});

test("an out-of-date proposal's approval is offered but disabled; open threads are named", () => {
  const stale = decision.proposalChoices(
    { proposal: proposal({ baseStatus: "stale" }), access: access() },
    BEN,
    3,
  );
  assert.equal(stale[0].value, "approve");
  assert.equal(stale[0].disabled, true);
  assert.equal(stale[1].label, "Request changes (sends the 3 threads back)");
  // What the server answers: only an approver is told `stale-base`, and only a redraw is approved
  // as the merged text on screen.
  const offered = (reason, extra) =>
    values(
      decision.proposalChoices(
        {
          proposal: proposal({
            baseStatus: "stale",
            targetFolderId: null,
            ...extra,
          }),
          access: {
            capabilities: { "publication.approve": { allowed: false, reason } },
          },
        },
        BEN,
        0,
      ),
    );
  const redraw = { redrawDesign: "public-style" };
  const others = ["request-changes", "reject"];
  assert.deepEqual(offered("stale-base", redraw), ["approve", ...others]);
  assert.deepEqual(offered("forbidden", redraw), others);
  assert.deepEqual(offered("stale-base", {}), others);
  assert.deepEqual(
    offered("stale-base", { ...redraw, targetFolderId: "f" }),
    others,
  );
  const text = decision.proposalDecisionText("approve", proposal(), 3);
  assert.match(
    text.description,
    /3 threads stay open on the published document\.$/,
  );
  assert.doesNotMatch(
    decision.proposalDecisionText("approve", proposal(), 0).description,
    /stay open/,
  );
  assert.match(
    decision.proposalDecisionText(
      "approve",
      proposal({ targetFolderPath: ["Public", "Team"] }),
      null,
    ).description,
    /Public › Team/,
  );
  assert.equal(
    decision.proposalDecisionText("reject", proposal(), 3).title,
    "Reject this proposal?",
  );
});

test("a folder publication offers approve and reject to a reviewer, withdraw to its requester", () => {
  const waiting = { status: "submitted", requesterId: ADA };
  assert.deepEqual(values(decision.folderChoices(waiting, BEN)), [
    "approve",
    "reject",
  ]);
  assert.deepEqual(values(decision.folderChoices(waiting, ADA)), ["withdraw"]);
  assert.deepEqual(
    decision.folderChoices({ status: "approved", requesterId: ADA }, BEN),
    [],
  );
});

test("the Decision block shows the choices, the note and the chosen action's button", () => {
  const review = { proposal: proposal(), access: access() };
  const element = h(decision.ProposalDecisionBlock, {
    review,
    etag: '"e"',
    subjectId: BEN,
    openThreads: 2,
    onDone() {},
    onStale() {},
  });
  const html = renderToStaticMarkup(element);
  assert.match(html, /data-slot="reviews-decision"/);
  assert.match(html, />Approve and publish</);
  assert.match(html, />Request changes \(sends the 2 threads back\)</);
  assert.match(html, />Reject</);
  assert.doesNotMatch(html, />Withdraw</);
  assert.match(html, /id="managed-decision-comment"/);
  assert.match(html, /placeholder="Note to the author \(optional\)"/);
  assert.match(html, />Approve and publish…</);
  assert.match(
    html,
    /Approving with open threads is allowed; they stay open on the published documents\./,
  );
  // With no thread open there is nothing to allow.
  assert.doesNotMatch(
    renderToStaticMarkup(
      h(decision.ProposalDecisionBlock, {
        review,
        etag: '"e"',
        subjectId: BEN,
        openThreads: 0,
        onDone() {},
        onStale() {},
      }),
    ),
    /Approving with open threads is allowed/,
  );
  const stale = renderToStaticMarkup(
    h(decision.ProposalDecisionBlock, {
      review: { proposal: proposal({ baseStatus: "stale" }), access: access() },
      etag: '"e"',
      subjectId: BEN,
      openThreads: 0,
      onDone() {},
      onStale() {},
    }),
  );
  assert.doesNotMatch(stale, />Approve and publish…</);
  // A radio the person cannot pick reads as one, in either scheme.
  assert.match(stale, /text-muted-foreground[^>]*>Approve and publish</);
  assert.match(stale, />Request changes…</);
  assert.equal(
    renderToStaticMarkup(
      h(decision.ProposalDecisionBlock, {
        review: {
          proposal: proposal({ status: "approved" }),
          access: access(),
        },
        etag: '"e"',
        subjectId: BEN,
        openThreads: 0,
        onDone() {},
        onStale() {},
      }),
    ),
    "",
  );
});

test(
  "a search's read of every page waits for a page already in flight instead of stopping",
  { timeout: 5000 },
  async () => {
    // Three pages of one item each; every answer waits until the test releases it.
    const asked = [];
    const answers = [];
    const pager = createPager((cursor) => {
      asked.push(cursor);
      return new Promise((resolve) => answers.push(resolve));
    });
    const page = (n, next) => ({ items: [{ id: `p${n}` }], nextCursor: next });
    // Hands out the next answer; without a request to answer (the read stopped early), it fails.
    const release = async (value) => {
      for (let wait = 0; answers.length === 0; wait += 1) {
        assert.ok(wait < 200, `no request for ${JSON.stringify(value)}`);
        await new Promise((r) => setTimeout(r, 0));
      }
      answers.shift()(value);
    };
    // The opening's first page is still loading when the search starts.
    const first = pager.load();
    const everything = model.loadEveryPage(pager);
    await release(page(1, "c2"));
    await first;
    await release(page(2, "c3"));
    await release(page(3, null));
    await everything;
    assert.deepEqual(asked, [null, "c2", "c3"]);
    assert.deepEqual(
      pager.store.get().items.map((item) => item.id),
      ["p1", "p2", "p3"],
    );
    assert.equal(pager.store.get().cursor, null);
  },
);

test("a search's read of every page starts an idle list and stops at an error", async () => {
  let calls = 0;
  const pager = createPager(async (cursor) => {
    calls += 1;
    if (cursor === "bad") throw new Error("refused");
    return { items: [{ id: "a" }], nextCursor: "bad" };
  });
  await model.loadEveryPage(pager);
  assert.equal(calls, 2);
  assert.equal(pager.store.get().status, "error");
  assert.deepEqual(
    pager.store.get().items.map((item) => item.id),
    ["a"],
  );
});

test("a search's read of every page starts over when the server refuses its cursor, pausing longer each time, and gives up after the last pause", async () => {
  // The policy moved between pages once: the second page's cursor is refused, then all pages read.
  const refused = () =>
    new ManagedApiError(
      400,
      "invalid-cursor",
      "The cursor is no longer valid.",
    );
  const paused = [];
  const pause = async (ms) => {
    paused.push(ms);
  };
  let refusals = 1;
  const asked = [];
  const pager = createPager(async (cursor) => {
    asked.push(cursor);
    if (cursor === null) return { items: [{ id: "a" }], nextCursor: "c2" };
    if (refusals > 0) {
      refusals -= 1;
      throw refused();
    }
    return { items: [{ id: "b" }], nextCursor: null };
  });
  await model.loadEveryPage(pager, pause);
  assert.deepEqual(asked, [null, "c2", null, "c2"]);
  assert.deepEqual(paused, [500]);
  assert.equal(pager.store.get().status, "ready");
  assert.deepEqual(
    pager.store.get().items.map((item) => item.id),
    ["a", "b"],
  );
  // A cursor refused every time: one restart per pause, then the list's own error and Retry.
  paused.length = 0;
  const calls = [];
  const stubborn = createPager(async (cursor) => {
    calls.push(cursor);
    if (cursor === null) return { items: [{ id: "a" }], nextCursor: "c2" };
    throw refused();
  });
  await model.loadEveryPage(stubborn, pause);
  assert.deepEqual(model.EVERY_PAGE_RESTART_WAITS_MS, [500, 1000, 2000, 4000]);
  assert.deepEqual(paused, [500, 1000, 2000, 4000]);
  assert.equal(calls.length, 10);
  assert.equal(stubborn.store.get().status, "error");
  // Any other refusal of a next page keeps what was read and stops at once.
  paused.length = 0;
  const failing = createPager(async (cursor) => {
    if (cursor === null) return { items: [{ id: "a" }], nextCursor: "c2" };
    throw new ManagedApiError(503, "service-unavailable", "Try again.");
  });
  await model.loadEveryPage(failing, pause);
  assert.deepEqual(paused, []);
  assert.equal(failing.store.get().status, "error");
  assert.deepEqual(
    failing.store.get().items.map((item) => item.id),
    ["a"],
  );
});

test("DG-327: a design proposal's document row names its Design section, never Public", () => {
  const tag = (kind, folderPath, changed = true) =>
    model.proposalItemTag(
      {
        kind,
        targetFolderId: folderPath ? DOC : null,
        targetFolderPath: folderPath,
      },
      changed,
    );
  // A new theme goes into Design › Themes (the walk saw "New in Public").
  assert.equal(tag("theme", ["Design", "Themes"]), "New in Design › Themes");
  // A theme's, a story design's and a document design's draft update their published design.
  assert.equal(tag("theme", null), "Updated in Design › Themes");
  assert.equal(
    tag("story-template", null),
    "Updated in Design › Story designs",
  );
  assert.equal(
    tag("document-design", null),
    "Updated in Design › Document designs",
  );
  assert.equal(tag("theme", null, false), "Unchanged");
  // Public keeps its words.
  assert.equal(tag("diagram", ["Public", "Diagrams"]), "New in Public");
  assert.equal(tag("doc", null), "Updated in Public");
  assert.equal(tag("doc", null, false), "Unchanged");
});
