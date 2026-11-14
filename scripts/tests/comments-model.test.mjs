import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const model = await load("src/comments/model.ts");
const { createCommentClient, commentErrorMessage } = await load(
  "src/comments/client.ts",
);
const deepLink = await load("src/comments/deep-link.ts");

const DOC = "11111111-1111-4111-8111-111111111111";
const T1 = "22222222-2222-4222-8222-222222222222";
const ADA = "33333333-3333-4333-8333-333333333333";
const BEN = "44444444-4444-4444-8444-444444444444";

export function thread(extra = {}) {
  return {
    id: T1,
    documentId: DOC,
    anchor: { kind: "element", elementId: "api" },
    anchorLabel: "API",
    revisionId: DOC,
    publicationId: null,
    publicationNumber: null,
    proposalId: null,
    mode: "comment",
    status: "open",
    createdBy: ADA,
    author: { id: ADA, displayName: "Ada", markerColor: 2 },
    createdAt: "2026-10-25T10:00:00.000Z",
    resolvedBy: null,
    resolvedAt: null,
    resolvedNote: null,
    resolvedRevisionId: null,
    orphaned: false,
    orphanedRevisionId: null,
    firstEntry: {
      id: "e1",
      threadId: T1,
      authorId: ADA,
      author: { id: ADA, displayName: "Ada", markerColor: 2 },
      body: "\nIs this the prod endpoint?\nsecond line",
      mentions: [BEN],
      mentionGroups: [],
      pictureId: null,
      createdAt: "2026-10-25T10:00:00.000Z",
      editedAt: null,
      deletedAt: null,
    },
    entryCount: 1,
    lastReadAt: null,
    muted: false,
    ...extra,
  };
}

test("the thread list reader keeps contract threads and skips anchor kinds it cannot draw", () => {
  const list = model.parseThreadList({
    threads: [
      thread(),
      // A kind a later item adds (DG-208's text anchors are now read: below).
      thread({ id: "x", anchor: { kind: "range", block: "#a" } }),
    ],
    truncated: false,
    people: [{ id: ADA, displayName: "Ada", markerColor: 9 }],
  });
  assert.equal(list.threads.length, 1);
  assert.equal(list.threads[0].firstEntry.mentions[0], BEN);
  // An ink outside 0..5 is not a colour.
  assert.equal(list.people[0].markerColor, null);
  assert.throws(
    () => model.parseThreadList({ threads: [thread({ status: "gone" })] }),
    model.CommentPayloadError,
  );
  assert.throws(
    () =>
      model.parseThreadList({
        threads: [thread({ anchor: { kind: "rect", x: 2, y: 0, w: 1, h: 1 } })],
        truncated: false,
        people: [],
      }),
    model.CommentPayloadError,
  );
});

test("DG-273: a listed thread carries who wrote in it, at most five named", () => {
  const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
  const [read] = model.parseThreadList({
    threads: [thread({ participantIds: ids, participantCount: 6 })],
    truncated: false,
    people: [],
  }).threads;
  assert.deepEqual(read.participantIds, ids.slice(0, 5));
  assert.equal(read.participantCount, 6);
  const [older] = model.parseThreadList({
    threads: [thread()],
    truncated: false,
    people: [],
  }).threads;
  assert.deepEqual(older.participantIds, []);
  assert.equal(older.participantCount, 0);
  assert.throws(
    () =>
      model.parseThreadList({
        threads: [thread({ participantIds: [7] })],
        truncated: false,
        people: [],
      }),
    model.CommentPayloadError,
  );
  // From a thread's entries: by first entry, each person once.
  const entry = (authorId) => ({ authorId });
  assert.deepEqual(
    model.participantsOf(["a", "b", "a", "c", "d", "e", "f", "b"].map(entry)),
    { participantIds: ["a", "b", "c", "d", "e"], participantCount: 6 },
  );
});

test("DG-208: document anchors are read with exactly the fields the server sent", () => {
  const read = (anchor) =>
    model.parseThreadList({
      threads: [thread({ anchor })],
      truncated: false,
      people: [],
    }).threads[0].anchor;
  assert.deepEqual(
    read({ kind: "text", blockId: "intro", quote: "two lenses" }),
    { kind: "text", blockId: "intro", quote: "two lenses" },
  );
  assert.deepEqual(
    read({
      kind: "text",
      blockId: "intro",
      quote: "two",
      prefix: "in ",
      suffix: " lenses",
    }),
    {
      kind: "text",
      blockId: "intro",
      quote: "two",
      prefix: "in ",
      suffix: " lenses",
    },
  );
  assert.deepEqual(read({ kind: "block", blockId: "intro", quote: "old" }), {
    kind: "block",
    blockId: "intro",
    quote: "old",
  });
  assert.deepEqual(
    read({
      kind: "chart",
      blockId: "data",
      series: "Sales",
      category: "North",
    }),
    { kind: "chart", blockId: "data", series: "Sales", category: "North" },
  );
  // DG-268: the chart's hidden name, or its place in the block.
  assert.deepEqual(
    read({ kind: "chart", blockId: "data", chartId: "chart-aa", series: "S" }),
    { kind: "chart", blockId: "data", chartId: "chart-aa", series: "S" },
  );
  assert.deepEqual(read({ kind: "chart", blockId: "data", chartIndex: 2 }), {
    kind: "chart",
    blockId: "data",
    chartIndex: 2,
  });
  const ref = "ws/0b3a8a52-6a43-4c55-9a0b-1fb8e0b2e7a1";
  assert.deepEqual(read({ kind: "embed", blockId: "data", ref }), {
    kind: "embed",
    blockId: "data",
    ref,
  });
  assert.ok(model.isDocumentAnchor({ kind: "chart", blockId: "data" }));
  assert.ok(!model.isDocumentAnchor({ kind: "element", elementId: "api" }));
  // A malformed document anchor is a broken payload, not a skipped kind.
  for (const anchor of [
    { kind: "text", block: "#a" },
    { kind: "text", blockId: "intro" },
    { kind: "embed", blockId: "data" },
    { kind: "chart", blockId: "data", chartIndex: 0 },
    { kind: "chart", blockId: "data", chartIndex: "2" },
    { kind: "chart", blockId: "data", chartId: 7 },
  ])
    assert.throws(
      () =>
        model.parseThreadList({
          threads: [thread({ anchor })],
          truncated: false,
          people: [],
        }),
      model.CommentPayloadError,
    );
});

test("filters: open, resolved, all; mine and mentions; orphaned threads are listed apart", () => {
  const open = thread({ id: "a" });
  const resolved = thread({ id: "b", status: "resolved", createdBy: BEN });
  const orphan = thread({ id: "c", orphaned: true });
  const all = [open, resolved, orphan];
  const ids = (list) => list.map((t) => t.id);
  assert.deepEqual(
    ids(model.filterThreads(all, { status: "open", people: "everyone" }, ADA)),
    ["a"],
  );
  assert.deepEqual(
    ids(
      model.filterThreads(all, { status: "resolved", people: "everyone" }, ADA),
    ),
    ["b"],
  );
  assert.deepEqual(
    ids(model.filterThreads(all, { status: "all", people: "mine" }, BEN)),
    ["b"],
  );
  assert.deepEqual(
    ids(model.filterThreads(all, { status: "all", people: "mentions" }, BEN)),
    ["a", "b"],
  );
  assert.deepEqual(ids(model.orphanedThreads(all)), ["c"]);
});

test("numbers follow creation order and survive resolution; sort by recent or position", () => {
  const a = thread({ id: "a", createdAt: "2026-10-25T10:00:00Z" });
  const b = thread({
    id: "b",
    createdAt: "2026-10-25T09:00:00Z",
    status: "resolved",
  });
  const c = thread({ id: "c", createdAt: "2026-10-25T11:00:00Z" });
  const numbers = model.threadNumbers([a, b, c]);
  assert.deepEqual(
    [numbers.get("b"), numbers.get("a"), numbers.get("c")],
    [1, 2, 3],
  );
  assert.deepEqual(
    model.sortThreads([a, b, c], "recent", numbers).map((t) => t.id),
    ["c", "a", "b"],
  );
  assert.deepEqual(
    model.sortThreads([a, b, c], "position", numbers).map((t) => t.id),
    ["b", "a", "c"],
  );
  const at = { a: { x: 0, y: 50 }, c: { x: 0, y: 10 } };
  // A surface that knows no positions falls back to the numbers.
  assert.deepEqual(
    model
      .sortThreads([a, b, c], "position", numbers, () => null)
      .map((t) => t.id),
    ["b", "a", "c"],
  );
  const byId = (list) =>
    model.sortThreads(
      list,
      "position",
      numbers,
      (anchor) => at[anchor.elementId] ?? null,
    );
  const placed = [
    thread({ id: "a", anchor: { kind: "element", elementId: "a" } }),
    thread({ id: "b", anchor: { kind: "element", elementId: "b" } }),
    thread({ id: "c", anchor: { kind: "element", elementId: "c" } }),
  ];
  assert.deepEqual(
    byId(placed).map((t) => t.id),
    ["c", "a", "b"],
  );
});

test("Resolve is the author's or a moderator's; a Question resolves as Answered", () => {
  const t = thread();
  assert.equal(model.canResolve(t, { subjectId: ADA, moderate: false }), true);
  assert.equal(model.canResolve(t, { subjectId: BEN, moderate: false }), false);
  assert.equal(model.canResolve(t, { subjectId: BEN, moderate: true }), true);
  assert.equal(
    model.canResolve(t, { subjectId: null, moderate: false }),
    false,
  );
  assert.equal(model.resolveLabel("question"), "Answered");
  assert.equal(model.resolveLabel("comment"), "Resolve");
  assert.equal(model.COMMENT_MODE_LABELS.question, "Question");
  const entry = t.firstEntry;
  const at = Date.parse(entry.createdAt);
  assert.equal(
    model.canEditEntry(entry, { subjectId: ADA, moderate: false }, at + 60_000),
    true,
  );
  assert.equal(
    model.canEditEntry(
      entry,
      { subjectId: ADA, moderate: false },
      at + 16 * 60_000,
    ),
    false,
  );
  assert.equal(
    model.canDeleteEntry(entry, { subjectId: BEN, moderate: false }),
    false,
  );
});

test("the publication pill names the publication a thread was made on, when another is shown", () => {
  assert.equal(model.publicationPill({ publicationNumber: 1 }, 2), "on v1");
  assert.equal(model.publicationPill({ publicationNumber: 2 }, 2), null);
  // The draft shows every thread made on a publication with its pill.
  assert.equal(model.publicationPill({ publicationNumber: 1 }, null), "on v1");
  assert.equal(model.publicationPill({ publicationNumber: null }, null), null);
});

test("a marked area becomes sheet fractions and back; outside parts are cut off", () => {
  const sheet = { x: 100, y: 50, width: 400, height: 200 };
  const anchor = model.rectAnchorOf(
    { x: 200, y: 100, width: 100, height: 50 },
    sheet,
  );
  assert.deepEqual(anchor, {
    kind: "rect",
    x: 0.25,
    y: 0.25,
    w: 0.25,
    h: 0.25,
  });
  assert.deepEqual(model.areaOfRectAnchor(anchor, sheet), {
    x: 200,
    y: 100,
    width: 100,
    height: 50,
  });
  const cut = model.rectAnchorOf(
    { x: 400, y: 0, width: 300, height: 400 },
    sheet,
  );
  assert.equal(cut.x + cut.w <= 1, true);
  assert.equal(cut.y, 0);
  assert.equal(cut.h, 1);
  assert.equal(
    model.rectAnchorOf({ x: 0, y: 0, width: 10, height: 10 }, sheet),
    null,
  );
  assert.equal(
    model.rectAnchorOf(
      { x: 0, y: 0, width: 10, height: 10 },
      { ...sheet, width: 0 },
    ),
    null,
  );
});

test("the canvas draws open threads, resolved ones only under their filter, story ones on their step", () => {
  const all = [
    thread({ id: "a" }),
    thread({ id: "b", status: "resolved" }),
    thread({ id: "c", orphaned: true }),
    thread({ id: "d", anchor: { kind: "story", stepIndex: 1 } }),
  ];
  const numbers = model.threadNumbers(all);
  const ids = (status, step) =>
    model.markThreads(all, status, step, numbers).map((t) => t.id);
  assert.deepEqual(ids("open", null), ["a"]);
  assert.deepEqual(ids("open", 1), ["a", "d"]);
  assert.deepEqual(ids("all", 0), ["a", "b"]);
  const [mark] = model.markThreads(all, "open", null, numbers);
  assert.equal(mark.firstLine, "Is this the prod endpoint?");
  assert.equal(mark.authorName, "Ada");
  // Owner decision 2026-10-29: a mark's colour is its author's id, never the stored ink (2).
  assert.equal("authorInk" in mark, false);
  assert.equal(mark.authorId, ADA);
  assert.equal(typeof mark.number, "number");
});

test("DG-209: an open suggestion's mark carries its new words; a resolved one and a comment carry none", () => {
  const patch = {
    blockId: "intro",
    quote: "four regions",
    replacement: "five regions",
  };
  const anchor = { kind: "text", blockId: "intro", quote: "four regions" };
  const all = [
    thread({ id: "s", mode: "suggestion", anchor, patch }),
    thread({ id: "r", mode: "suggestion", anchor, patch, status: "resolved" }),
    thread({ id: "c", anchor }),
  ];
  const numbers = model.threadNumbers(all);
  const marks = model.markThreads(all, "all", null, numbers);
  const by = (id) => marks.find((mark) => mark.id === id);
  assert.equal(by("s").replacement, "five regions");
  assert.equal(by("r").replacement, undefined, "an accepted or rejected one");
  assert.equal(by("c").replacement, undefined);
});

test("mention ids split into people and groups, deduped", () => {
  assert.deepEqual(
    model.mentionPayload([ADA, "group:owners", ADA, "group:nope", BEN]),
    {
      mentions: [ADA, BEN],
      mentionGroups: ["owners"],
    },
  );
});

test("a comment link adds &comment= to the asset's hash and is read back", () => {
  const hash = deepLink.withComment("#m/doc/abc&step=2", T1);
  assert.equal(hash, `#m/doc/abc&step=2&comment=${T1}`);
  assert.equal(deepLink.commentFromHash(hash), T1);
  assert.equal(deepLink.withoutComment(hash), "#m/doc/abc&step=2");
  assert.equal(
    deepLink.commentFromHash("#m/doc/abc&comment=not-a-thread"),
    null,
  );
  assert.equal(deepLink.commentFromHash("#m/doc/abc"), null);
  assert.equal(
    deepLink.commentUrl(
      { origin: "https://a.test", pathname: "/" },
      "#m/doc/abc",
      T1,
    ),
    `https://a.test/#m/doc/abc&comment=${T1}`,
  );
});

// ── The client ─────────────────────────────────────────────────────────────────────────

const TOKEN = "t".repeat(40);
const reply = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });
function fakeFetch(handler) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, ...init });
    if (url === "/api/auth/csrf") return reply(200, { token: TOKEN });
    return handler(url, init, calls);
  };
  return { fetcher, calls };
}
const viewBody = (extra = {}) => {
  const {
    firstEntry,
    entryCount: _c,
    lastReadAt: _r,
    muted: _m,
    ...bare
  } = thread();
  return {
    thread: { ...bare, ...extra },
    entries: [firstEntry],
    truncated: false,
    lastReadAt: null,
    muted: false,
    people: [],
  };
};

test("the client lists every status and reads people with a query", async () => {
  const { fetcher, calls } = fakeFetch((url) =>
    url.includes("/people")
      ? reply(200, {
          people: [
            {
              id: BEN,
              displayName: "Ben",
              markerColor: 1,
              access: "confirmed",
            },
          ],
          groups: ["owners"],
        })
      : reply(200, { threads: [thread()], truncated: false, people: [] }),
  );
  const client = createCommentClient(fetcher);
  const list = await client.list(DOC);
  assert.equal(list.threads.length, 1);
  assert.equal(calls[0].url, `/api/v1/documents/${DOC}/comments?status=all`);
  assert.equal(calls[0].credentials, "same-origin");
  const people = await client.people(DOC, " be ");
  assert.equal(people.people[0].access, "confirmed");
  assert.equal(calls[1].url, `/api/v1/documents/${DOC}/people?q=be`);
});

test("a write sends the CSRF token and JSON, never If-Match; csrf-invalid fetches a new token once", async () => {
  let refused = false;
  const { fetcher, calls } = fakeFetch(() => {
    if (!refused) {
      refused = true;
      return reply(403, {
        error: "csrf",
        code: "csrf-invalid",
        requestId: "r",
      });
    }
    return reply(201, viewBody());
  });
  const client = createCommentClient(fetcher);
  const view = await client.create(DOC, {
    anchor: { kind: "element", elementId: "api" },
    anchorLabel: "API",
    mode: "question",
    body: "Is this the prod endpoint?",
    mentions: [BEN],
  });
  assert.equal(view.thread.id, T1);
  const posts = calls.filter((c) => c.method === "POST");
  assert.equal(posts.length, 2);
  assert.equal(calls.filter((c) => c.url === "/api/auth/csrf").length, 2);
  const sent = posts[1];
  assert.equal(sent.headers["X-CSRF-Token"], TOKEN);
  assert.equal(sent.headers["Content-Type"], "application/json");
  assert.equal(sent.headers["If-Match"], undefined);
  assert.deepEqual(JSON.parse(sent.body), {
    anchor: { kind: "element", elementId: "api" },
    anchorLabel: "API",
    mode: "question",
    body: "Is this the prod endpoint?",
    mentions: [BEN],
  });
});

test("resolve, reopen, re-attach and mute send their bodies; a refusal carries the contract code", async () => {
  const { fetcher, calls } = fakeFetch((url, init) => {
    if (url.endsWith("/mute")) return reply(200, { muted: true });
    const body = JSON.parse(init.body);
    if (body.status === "open")
      return reply(403, { error: "No", code: "forbidden", requestId: "r" });
    return reply(200, viewBody({ status: body.status ?? "open" }));
  });
  const client = createCommentClient(fetcher);
  const resolved = await client.resolve(T1, "done");
  assert.equal(resolved.thread.status, "resolved");
  await client.reattach(T1, { kind: "element", elementId: "db" }, "DB");
  assert.equal(await client.mute(T1, true), true);
  await assert.rejects(client.reopen(T1), (error) => {
    assert.equal(error.code, "forbidden");
    assert.equal(error.status, 403);
    assert.match(commentErrorMessage(error), /may not/);
    return true;
  });
  const patches = calls
    .filter((c) => c.method === "PATCH")
    .map((c) => JSON.parse(c.body));
  assert.deepEqual(patches, [
    { status: "resolved", note: "done" },
    { anchor: { kind: "element", elementId: "db" }, anchorLabel: "DB" },
    { status: "open" },
  ]);
});

test("a body that is not the contract's is invalid-response; a picture goes as raw bytes", async () => {
  const { fetcher, calls } = fakeFetch((url) =>
    url.endsWith("/comment-pictures")
      ? reply(201, { pictureId: T1, contentType: "image/png", byteLength: 3 })
      : reply(200, { thread: {} }),
  );
  const client = createCommentClient(fetcher);
  await assert.rejects(
    client.get(T1),
    (error) => error.code === "invalid-response",
  );
  const picture = await client.uploadPicture(
    DOC,
    new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
  );
  assert.equal(picture.pictureId, T1);
  const upload = calls.find((c) => c.url.endsWith("/comment-pictures"));
  assert.equal(upload.headers["Content-Type"], "image/png");
  assert.equal(client.pictureUrl("e1"), "/api/v1/comment-entries/e1/picture");
});

test("DG-218: an entry anchor is read, named by its label or key, and never drawn", () => {
  const entryThread = thread({
    id: "e",
    anchor: { kind: "entry", key: "lambda" },
    anchorLabel: "",
  });
  const list = model.parseThreadList({
    threads: [thread(), entryThread],
    truncated: false,
    people: [],
  });
  assert.deepEqual(
    list.threads.map((t) => t.anchor),
    [
      { kind: "element", elementId: "api" },
      { kind: "entry", key: "lambda" },
    ],
  );
  assert.equal(model.anchorWords(list.threads[1]), "lambda");
  assert.equal(
    model.anchorWords({ ...list.threads[1], anchorLabel: "Lambda" }),
    "Lambda",
  );
  assert.throws(
    () => model.parseAnchor({ kind: "entry", key: 7 }),
    model.CommentPayloadError,
  );
  const numbers = model.threadNumbers(list.threads);
  assert.deepEqual(
    model.markThreads(list.threads, "all", null, numbers).map((t) => t.id),
    [list.threads[0].id],
    "a catalog entry is listed in the panel only (plan §2.6)",
  );
});
