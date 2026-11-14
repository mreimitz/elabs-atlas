/**
 * DG-308 — the React-free half of user feedback: the marks model (add, comment, remove,
 * discard, undo, renumbering, the 30-mark limit), the geometry that draws marks onto the PNG at
 * the capture's resolution, the context a submission carries, and the client's request shapes
 * (CSRF token and its one retry, the idempotency key, the multipart body, If-Match, and the
 * write-only token: absent keeps it, `null` clears it, a string replaces it).
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const fb = (
  await runnerImport(`${root}/scripts/tests/helpers/feedback-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const box = (id, a = [10, 10], b = [110, 60]) => ({
  id,
  shape: "box",
  points: [
    { x: a[0], y: a[1] },
    { x: b[0], y: b[1] },
  ],
  comment: "",
});

test("marks: add, comment, remove and undo, numbered in drawing order", () => {
  let state = fb.EMPTY_MARKS;
  state = fb.addMark(state, box("a"));
  state = fb.addMark(state, { ...box("b"), shape: "arrow" });
  state = fb.setComment(state, "b", "  The button is cut off ");
  assert.deepEqual(
    state.marks.map((m) => m.id),
    ["a", "b"],
  );
  assert.equal(fb.markNumber(state.marks, "b"), 2);
  assert.deepEqual(fb.submittedMarks(state.marks), [
    { number: 1, shape: "box", comment: "" },
    { number: 2, shape: "arrow", comment: "The button is cut off" },
  ]);
  // Removing the first renumbers the second.
  state = fb.removeMark(state, "a");
  assert.equal(fb.markNumber(state.marks, "b"), 1);
  // Undo walks back one step at a time: the removal, then the comment.
  state = fb.undo(state);
  assert.deepEqual(
    state.marks.map((m) => m.id),
    ["a", "b"],
  );
  state = fb.undo(state);
  assert.equal(state.marks[1].comment, "");
  // An unchanged comment and an unknown id add no undo step.
  assert.equal(fb.setComment(state, "b", ""), state);
  assert.equal(fb.removeMark(state, "zzz"), state);
  assert.equal(fb.undo(fb.EMPTY_MARKS), fb.EMPTY_MARKS);
});

test("marks: a new mark abandoned without a comment leaves no undo step behind", () => {
  let state = fb.addMark(fb.EMPTY_MARKS, box("a"));
  state = fb.addMark(state, box("b"));
  const before = state.past.length;
  state = fb.discardMark(state, "b");
  assert.deepEqual(
    state.marks.map((m) => m.id),
    ["a"],
  );
  assert.equal(state.past.length, before - 1);
  // Undo now removes "a", it never brings "b" back.
  assert.deepEqual(fb.undo(state).marks, []);
});

test("marks: at most 30, the server's limit", () => {
  let state = fb.EMPTY_MARKS;
  for (let i = 0; i < 35; i++) state = fb.addMark(state, box(`m${i}`));
  assert.equal(fb.MAX_MARKS, 30);
  assert.equal(fb.FEEDBACK_LIMITS.marks, fb.MAX_MARKS);
  assert.equal(state.marks.length, 30);
});

test("marks: a stray click is no mark; a pen stroke is thinned", () => {
  assert.equal(fb.isMeaningful(box("a", [0, 0], [4, 40])), false);
  assert.equal(fb.isMeaningful(box("a", [0, 0], [20, 20])), true);
  const arrow = (dx) => ({
    shape: "arrow",
    points: [
      { x: 0, y: 0 },
      { x: dx, y: 0 },
    ],
  });
  assert.equal(fb.isMeaningful(arrow(10)), false);
  assert.equal(fb.isMeaningful(arrow(30)), true);
  assert.equal(
    fb.isMeaningful({ shape: "pen", points: [{ x: 0, y: 0 }] }),
    false,
  );
  const stroke = Array.from({ length: 21 }, (_, i) => ({ x: i, y: 0 }));
  const thin = fb.simplify(stroke, 3);
  assert.deepEqual(thin[0], stroke[0]);
  assert.deepEqual(thin.at(-1), stroke.at(-1));
  assert.ok(thin.length < stroke.length);
});

test("marks: paths are stable per mark, badges and chips stay inside the viewport", () => {
  const mark = box("stable", [5, 5], [200, 80]);
  assert.deepEqual(fb.feedbackMarkPaths(mark), fb.feedbackMarkPaths(mark));
  assert.equal(fb.feedbackMarkPaths(mark).length, 2);
  const viewport = { width: 300, height: 200 };
  assert.deepEqual(fb.badgeCenter(mark, viewport), { x: 14, y: 14 });
  assert.deepEqual(fb.badgeCenter(box("c", [250, 150], [400, 400]), viewport), {
    x: 250,
    y: 150,
  });
  // Right of the mark when it fits, else to its left, always inside.
  const chip = { width: 80, height: 20 };
  assert.deepEqual(
    fb.chipPosition(box("r", [10, 10], [50, 50]), viewport, chip),
    {
      x: 62,
      y: 20,
    },
  );
  const left = fb.chipPosition(box("l", [200, 10], [260, 50]), viewport, chip);
  assert.equal(left.x, 200 - 12 - 80);
  const corner = fb.chipPosition(
    box("x", [0, 190], [290, 200]),
    viewport,
    chip,
  );
  assert.ok(corner.x >= 0 && corner.x + chip.width <= viewport.width);
  assert.ok(corner.y >= 0 && corner.y + chip.height <= viewport.height);
});

/** A 2D context double that records what was drawn. */
function recorder() {
  const calls = [];
  const context = {
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    font: "",
    textAlign: "start",
    textBaseline: "alphabetic",
  };
  for (const name of [
    "drawImage",
    "save",
    "restore",
    "scale",
    "beginPath",
    "arc",
    "fill",
    "stroke",
    "fillText",
  ])
    context[name] = (...args) =>
      calls.push({
        name,
        args,
        strokeStyle: context.strokeStyle,
        fillStyle: context.fillStyle,
        lineWidth: context.lineWidth,
      });
  return { context, calls };
}

test("flatten: marks land where they were drawn, at the picture's device pixel ratio", () => {
  assert.deepEqual(
    fb.flattenScale(
      { width: 2560, height: 1600 },
      { width: 1280, height: 800 },
    ),
    { x: 2, y: 2 },
  );
  assert.deepEqual(
    fb.flattenScale({ width: 10, height: 10 }, { width: 0, height: 0 }),
    { x: 1, y: 1 },
  );
  const { context, calls } = recorder();
  const marks = [
    box("a", [100, 100], [300, 200]),
    { ...box("b"), shape: "arrow" },
  ];
  const picture = { tag: "picture" };
  fb.drawFlattened(context, picture, { width: 2560, height: 1600 }, marks, {
    viewport: { width: 1280, height: 800 },
    ink: "rgb(1, 2, 3)",
    onInk: "rgb(255, 255, 255)",
    path: (d) => ({ d }),
  });
  // The picture first, at its full size; then one scale by the pixel ratio.
  assert.deepEqual(calls[0].args, [picture, 0, 0, 2560, 1600]);
  assert.deepEqual(calls.find((c) => c.name === "scale").args, [2, 2]);
  // Box: two passes; arrow: one; all in the ink, the overlay's own paths.
  const strokes = calls.filter((c) => c.name === "stroke");
  assert.equal(strokes.length, 3);
  assert.ok(strokes.every((c) => c.strokeStyle === "rgb(1, 2, 3)"));
  assert.deepEqual(
    strokes.map((c) => c.args[0].d),
    [...fb.feedbackMarkPaths(marks[0]), ...fb.feedbackMarkPaths(marks[1])],
  );
  assert.deepEqual(
    strokes.map((c) => c.lineWidth),
    [fb.PEN_WIDTH[0], fb.PEN_WIDTH[1], fb.PEN_WIDTH[0]],
  );
  // Each number in a badge at the mark's anchor, in viewport pixels (the scale does the rest).
  const badges = calls.filter((c) => c.name === "arc");
  assert.deepEqual(badges[0].args.slice(0, 3), [100, 100, fb.BADGE.radius]);
  const numbers = calls.filter((c) => c.name === "fillText");
  assert.deepEqual(
    numbers.map((c) => c.args[0]),
    ["1", "2"],
  );
  assert.ok(numbers.every((c) => c.fillStyle === "rgb(255, 255, 255)"));
  assert.equal(calls.at(-1).name, "restore");
});

test("context: page, document, viewport, browser, theme and release", async () => {
  const view = (hash, title, theme) => ({
    location: { href: `https://atlas.example.test/${hash}`, hash },
    document: {
      title,
      documentElement: { dataset: theme ? { theme } : {} },
    },
    navigator: { userAgent: "UA/1" },
  });
  const capture = {
    viewport: { width: 1280.4, height: 799.6 },
    devicePixelRatio: 2,
  };
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.deepEqual(
    fb.feedbackContext(
      view(`#m/doc/${id.toUpperCase()}/yaml`, "Atlas · Payments", "dark"),
      capture,
      "2026.11.01",
    ),
    {
      url: `https://atlas.example.test/#m/doc/${id.toUpperCase()}/yaml`,
      route: `#m/doc/${id.toUpperCase()}/yaml`,
      documentId: id,
      documentTitle: "Payments",
      viewport: { width: 1280, height: 800 },
      devicePixelRatio: 2,
      userAgent: "UA/1",
      theme: "dark",
      releaseVersion: "2026.11.01",
    },
  );
  const home = fb.feedbackContext(view("#home", "Atlas", null), capture, null);
  assert.equal(home.documentId, null);
  assert.equal(home.documentTitle, null);
  assert.equal(home.theme, "");
  // The release from /api/version, or null when it cannot be read.
  assert.equal(
    await fb.readReleaseVersion(
      async () => new Response("{}", { status: 500 }),
    ),
    null,
  );
  assert.equal(
    await fb.readReleaseVersion(async () => {
      throw new TypeError("offline");
    }),
    null,
  );
});

const TOKEN = "t".repeat(40);
const NEXT_TOKEN = "u".repeat(40);
const SUBMITTER = { id: "subject-1", displayName: "Bea Author" };
const feedback = (extra = {}) => ({
  id: "fb-1",
  kind: "bug",
  title: "Cut-off button",
  status: "filed",
  issueNumber: 12,
  issueUrl: "https://github.com/example-org/atlas-feedback/issues/12",
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:00:01.000Z",
  submitter: SUBMITTER,
  page: { url: "https://atlas.example.test/#home", documentTitle: null },
  marks: [{ number: 1, shape: "box", comment: "here" }],
  lastError: null,
  ...extra,
});

/** A scripted server: one answer per request, every request recorded. */
function scripted(answers) {
  const requests = [];
  const fetcher = async (url, init = {}) => {
    requests.push({ url, ...init, headers: { ...(init.headers ?? {}) } });
    const next = answers.shift();
    if (!next) throw new Error(`unexpected request ${url}`);
    const { status = 200, body, headers = {} } = next(url, init);
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", ...headers },
    });
  };
  return { requests, fetcher };
}
const csrf =
  (token = TOKEN) =>
  (url) => {
    assert.equal(url, "/api/auth/csrf");
    return { body: { token } };
  };

test("client: submit is one multipart POST with the CSRF token and an idempotency key", async () => {
  const { requests, fetcher } = scripted([
    csrf(),
    () => ({
      status: 201,
      body: feedback({ status: "saved", issueNumber: null, issueUrl: null }),
    }),
  ]);
  const client = fb.createFeedbackClient(fetcher, () => "key-1");
  const submission = {
    kind: "bug",
    title: "Cut-off button",
    marks: [{ number: 1, shape: "box", comment: "here" }],
    context: { url: "https://atlas.example.test/#home" },
  };
  const result = await client.submit(
    submission,
    new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
  );
  assert.equal(result.status, "saved");
  const post = requests[1];
  assert.equal(post.url, "/api/v1/feedback");
  assert.equal(post.method, "POST");
  assert.equal(post.headers["X-CSRF-Token"], TOKEN);
  assert.equal(post.headers["Idempotency-Key"], "key-1");
  // The browser sets the multipart boundary itself.
  assert.equal(post.headers["Content-Type"], undefined);
  assert.equal(post.credentials, "same-origin");
  assert.ok(post.body instanceof FormData);
  // A plain text field, never a file part: the server refuses a filename on it.
  const part = post.body.get("feedback");
  assert.equal(typeof part, "string");
  assert.deepEqual(JSON.parse(part), submission);
  const screenshot = post.body.get("screenshot");
  assert.equal(screenshot.type, "image/png");
  assert.equal(screenshot.name, "screenshot.png");
});

test("client: a refused CSRF token is fetched again once, with the same idempotency key", async () => {
  let keys = 0;
  const { requests, fetcher } = scripted([
    csrf(),
    () => ({
      status: 403,
      body: { error: "stale", code: "csrf-invalid", requestId: "r1" },
    }),
    csrf(NEXT_TOKEN),
    () => ({ status: 201, body: feedback() }),
  ]);
  const client = fb.createFeedbackClient(fetcher, () => `key-${++keys}`);
  await client.submit(
    { kind: "feature", title: "x", marks: [], context: {} },
    new Blob(["png"], { type: "image/png" }),
  );
  const posts = requests.filter((r) => r.url === "/api/v1/feedback");
  assert.equal(posts.length, 2);
  assert.deepEqual(
    posts.map((r) => r.headers["Idempotency-Key"]),
    ["key-1", "key-1"],
  );
  assert.deepEqual(
    posts.map((r) => r.headers["X-CSRF-Token"]),
    [TOKEN, NEXT_TOKEN],
  );
});

test("client: lists, resend and a server refusal", async () => {
  const { requests, fetcher } = scripted([
    () => ({ body: { items: [feedback()] } }),
    () => ({
      body: {
        items: [
          feedback({ status: "failed", lastError: "401 Bad credentials" }),
        ],
        nextCursor: "c2",
      },
    }),
    csrf(),
    () => ({ body: feedback() }),
    () => ({
      status: 404,
      body: { error: "Not found.", code: "not-found", requestId: "r2" },
    }),
  ]);
  const client = fb.createFeedbackClient(fetcher, () => "k");
  const mine = await client.mine();
  assert.equal(requests[0].url, "/api/v1/feedback/mine");
  assert.equal(mine[0].submitter.displayName, "Bea Author");
  const page = await client.adminList({ cursor: "c1", limit: 50 });
  assert.equal(requests[1].url, "/api/v1/admin/feedback?cursor=c1&limit=50");
  assert.equal(page.nextCursor, "c2");
  assert.equal(page.items[0].lastError, "401 Bad credentials");
  await client.resend("fb/1");
  assert.equal(requests[3].url, "/api/v1/admin/feedback/fb%2F1/resend");
  assert.equal(requests[3].method, "POST");
  assert.equal(requests[3].headers["X-CSRF-Token"], TOKEN);
  await assert.rejects(client.mine(), (error) => {
    assert.equal(error.status, 404);
    assert.equal(error.code, "not-found");
    return true;
  });
  assert.equal(
    fb.feedbackScreenshotUrl("a b"),
    "/api/v1/feedback/a%20b/screenshot",
  );
});

test("client: an issue link that is not GitHub over https is refused", async () => {
  for (const issueUrl of [
    "http://github.com/a/b/issues/1",
    "https://evil.example/a/b/issues/1",
    "https://user:pw@github.com/a/b/issues/1",
    "javascript:alert(1)",
  ]) {
    const { fetcher } = scripted([
      () => ({ body: { items: [feedback({ issueUrl })] } }),
    ]);
    await assert.rejects(fb.createFeedbackClient(fetcher).mine(), /unexpected/);
  }
});

test("client: settings use the ETag; the token is write-only", async () => {
  const settings = {
    repository: "example-org/atlas-feedback",
    tokenSet: true,
    tokenHint: "…abcd",
    updatedAt: "2026-11-01T09:00:00.000Z",
    updatedBy: { id: "admin-1", displayName: "Alex Admin" },
  };
  const { requests, fetcher } = scripted([
    () => ({ body: settings, headers: { ETag: '"v1"' } }),
    csrf(),
    () => ({ body: settings, headers: { ETag: '"v2"' } }),
    () => ({
      body: { ...settings, tokenSet: false, tokenHint: null },
      headers: { ETag: '"v3"' },
    }),
    () => ({ body: settings, headers: { ETag: '"v4"' } }),
    () => ({
      body: {
        ok: false,
        problem: "Bad credentials",
        canWriteIssues: false,
        canWriteContents: false,
      },
    }),
    () => ({ body: { ...settings, token: "ghp_leak" } }),
  ]);
  const client = fb.createFeedbackClient(fetcher);
  const read = await client.settings();
  assert.equal(read.etag, '"v1"');
  assert.equal(read.settings.tokenHint, "…abcd");
  assert.equal(
    fb.FEEDBACK_LIST_LABELS.tokenSet(read.settings.tokenHint),
    "Token set (…abcd)",
  );
  // Keep: no token key at all.
  let saved = await client.saveSettings(
    { repository: "example-org/atlas-feedback" },
    read.etag,
  );
  assert.equal(saved.etag, '"v2"');
  assert.equal(requests[2].method, "PUT");
  assert.equal(requests[2].url, "/api/v1/admin/feedback-settings");
  assert.equal(requests[2].headers["If-Match"], '"v1"');
  assert.equal(requests[2].headers["X-CSRF-Token"], TOKEN);
  assert.deepEqual(JSON.parse(requests[2].body), {
    repository: "example-org/atlas-feedback",
  });
  // Clear: token null.
  saved = await client.saveSettings(
    { repository: "example-org/atlas-feedback", token: null },
    saved.etag,
  );
  assert.deepEqual(JSON.parse(requests[3].body), {
    repository: "example-org/atlas-feedback",
    token: null,
  });
  assert.equal(requests[3].headers["If-Match"], '"v2"');
  assert.equal(saved.settings.tokenSet, false);
  // Replace: the new token, once.
  await client.saveSettings(
    { repository: "example-org/atlas-feedback", token: "github_pat_new" },
    saved.etag,
  );
  assert.deepEqual(JSON.parse(requests[4].body), {
    repository: "example-org/atlas-feedback",
    token: "github_pat_new",
  });
  const tested = await client.testSettings();
  assert.equal(requests[5].url, "/api/v1/admin/feedback-settings/test");
  assert.equal(requests[5].method, "POST");
  // The route takes no body: any body, even "{}", answers 400.
  assert.equal(requests[5].body, undefined);
  assert.equal(requests[5].headers["Content-Type"], undefined);
  assert.deepEqual(tested, {
    ok: false,
    problem: "Bad credentials",
    canWriteIssues: false,
    canWriteContents: false,
  });
  // A response that carries the token is refused, never shown.
  await assert.rejects(client.settings(), /unexpected/);
});

test("client: description is optional for older feedback responses and preserved when present", () => {
  assert.equal(fb.parseFeedback(feedback()).description, "");
  const description = "Expected a confirmation.\nReceived an error.";
  assert.equal(
    fb.parseFeedback(feedback({ description })).description,
    description,
  );
});
