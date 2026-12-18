import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { SUPPORTED_SCHEMA_VERSION } from "../../server/managed/schema-version.mjs";
import { parseCursorKeyring } from "../../server/managed/cursors.mjs";
import { fixNoticeEmail } from "../../server/managed/atlas-email.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { MAX_JSON_DEPTH } from "../../server/managed/routes/body.mjs";
import { createMail } from "../../server/managed/mail.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  createFeedbackTokenSeal,
  createTokenSeal,
  FEEDBACK_TOKEN_SEAL_INFO,
  TOKEN_SEAL_INFO,
} from "../../server/managed/token-seal.mjs";
import {
  createGitHubClient,
  FEEDBACK_BRANCH,
  githubApiBase,
  GITHUB_API_BASE,
  GitHubError,
} from "../../server/managed/feedback-github.mjs";
import {
  createFeedbackServices,
  createFeedbackWorker,
  feedbackSettingsEtag,
  FEEDBACK_LIMITS,
  isPng,
  issueBody,
  issueMarker,
  issueTitle,
  neutralizeMentions,
  nextAttempt,
  parseSubmission,
  screenshotPath,
} from "../../server/managed/feedback-services.mjs";

// DG-308 user feedback filed as GitHub issues: the pure parts, the GitHub
// client against a fake GitHub, the filing worker over an in-memory store
// and the submit path's checks. The routes, permissions and SQL are in the
// DB suite (scripts/integration/managed-feedback.test.mjs).

const tenantId = "11111111-1111-4111-8111-111111111111";
const alice = "22222222-2222-4222-8222-222222222222";
const repository = "example-org/atlas-feedback";
const TOKEN = "github_pat_SECRET-token-text-1234";
const ring = () =>
  parseCursorKeyring(`k1:${randomBytes(32).toString("base64url")}`);

/** A minimal valid PNG: signature, IHDR 1x1, IEND. */
function png(extra = 0) {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write("IHDR", 4, "latin1");
  ihdr.writeUInt32BE(1, 8);
  ihdr.writeUInt32BE(1, 12);
  ihdr[16] = 8;
  ihdr[17] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    ihdr,
    Buffer.alloc(12 + extra),
    Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]),
  ]);
}

function submission(overrides = {}) {
  return {
    kind: "bug",
    title: "Save button does nothing",
    marks: [
      { number: 1, shape: "box", comment: "This one, @octocat" },
      { number: 2, shape: "arrow", comment: "line one\nline two" },
    ],
    context: {
      url: "https://atlas.example.test/d/abc",
      route: "/d/abc",
      documentId: null,
      documentTitle: "Payments @team",
      viewport: { width: 1440, height: 900 },
      devicePixelRatio: 2,
      userAgent: "Mozilla/5.0 Test",
      theme: "light",
      releaseVersion: "1.4.0",
    },
    ...overrides,
  };
}

function row(overrides = {}) {
  const input = submission();
  return {
    id: "33333333-3333-4333-8333-333333333333",
    tenantId,
    submitterId: alice,
    submitterName: "Alice @admin",
    kind: input.kind,
    title: input.title,
    context: input.context,
    marks: input.marks,
    status: "saved",
    screenshotPath: null,
    repository: null,
    issueRequestedAt: null,
    issueNumber: null,
    issueUrl: null,
    attempts: 1,
    nextAttemptAt: null,
    lastError: null,
    githubCheckedAt: null,
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
    fingerprint: "0".repeat(64),
    ...overrides,
  };
}

/**
 * A fake GitHub REST API as a fetch function. `fail` maps "METHOD /path"
 * prefixes to a status to answer once (or every time with `always`).
 */
function fakeGitHub({ branchExists = true, labels = [] } = {}) {
  const state = {
    refs: new Map([["main", "a".repeat(40)]]),
    contents: new Map(),
    labels: new Set(labels),
    issues: [],
    calls: [],
    fail: [],
    hangIssue: false,
  };
  if (branchExists) state.refs.set(FEEDBACK_BRANCH, "b".repeat(40));
  const reply = (status, data) =>
    new Response(data === undefined ? "" : JSON.stringify(data), {
      status,
      headers: { "content-type": "application/json" },
    });
  async function fetch(url, init = {}) {
    const target = new URL(url);
    const method = init.method ?? "GET";
    const path = decodeURIComponent(target.pathname);
    const key = `${method} ${path}`;
    state.calls.push({ key, init });
    assert.equal(init.redirect, "error");
    assert.ok(init.signal, "every call has a timeout");
    if (init.headers.Authorization !== `Bearer ${TOKEN}`)
      return reply(401, { message: "Bad credentials" });
    const failure = state.fail.find((f) => key.startsWith(f.prefix));
    if (failure) {
      if (!failure.always) state.fail.splice(state.fail.indexOf(failure), 1);
      if (failure.lose) {
        // The request takes effect, but its answer is lost.
        await handle(method, path, target, init);
        throw new TypeError("fetch failed");
      }
      return reply(failure.status, { message: "nope" });
    }
    return handle(method, path, target, init);
  }
  async function handle(method, path, target, init) {
    const base = `/repos/${repository}`;
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (method === "GET" && path === base)
      return reply(200, { default_branch: "main", has_issues: true });
    if (path.startsWith(`${base}/git/ref/heads/`)) {
      const sha = state.refs.get(path.slice(`${base}/git/ref/heads/`.length));
      return sha ? reply(200, { object: { sha } }) : reply(404, {});
    }
    if (method === "POST" && path === `${base}/git/refs`) {
      const name = body.ref.replace("refs/heads/", "");
      if (state.refs.has(name)) return reply(422, {});
      state.refs.set(name, body.sha);
      return reply(201, {});
    }
    if (path.startsWith(`${base}/contents/`)) {
      const file = path.slice(`${base}/contents/`.length);
      if (method === "GET")
        return state.contents.has(file) ? reply(200, {}) : reply(404, {});
      if (!body.message) return reply(422, {});
      if (!state.refs.has(body.branch)) return reply(404, {});
      if (state.contents.has(file)) return reply(422, {});
      state.contents.set(file, Buffer.from(body.content, "base64"));
      return reply(201, {});
    }
    if (path.startsWith(`${base}/labels/`))
      return state.labels.has(path.slice(`${base}/labels/`.length))
        ? reply(200, {})
        : reply(404, {});
    if (method === "POST" && path === `${base}/labels`) {
      if (!body.name) return reply(422, {});
      state.labels.add(body.name);
      return reply(201, {});
    }
    if (method === "POST" && path === `${base}/issues`) {
      const number = state.issues.length + 1;
      state.issues.push({
        number,
        html_url: `https://github.com/${repository}/issues/${number}`,
        state: "open",
        ...body,
      });
      return reply(201, state.issues.at(-1));
    }
    if (method === "GET" && path === `${base}/issues`) {
      assert.equal(target.searchParams.get("labels"), "atlas-feedback");
      return reply(200, state.issues);
    }
    const issue = /\/issues\/(\d+)$/.exec(path);
    if (method === "GET" && issue) {
      const found = state.issues[Number(issue[1]) - 1];
      return found ? reply(200, found) : reply(404, {});
    }
    return reply(404, {});
  }
  return { fetch, state };
}

/** An in-memory store holding feedback rows, screenshots and settings. */
function memoryStore({ settings = null } = {}) {
  const rows = new Map();
  const bytes = new Map();
  const audit = [];
  const state = { settings, rows, bytes, audit };
  const update = (id, patch) => {
    const current = rows.get(id);
    if (current && current.issueNumber === null)
      rows.set(id, { ...current, ...patch });
  };
  const tx = {
    policyEpoch: 1,
    audit: { append: async (entry) => audit.push(entry) },
    feedbackSettings: { get: async () => state.settings },
    feedback: {
      lockSubmitter: async () => {},
      findByKey: async ({ submitterId, idempotencyKey }) =>
        [...rows.values()].find(
          (r) =>
            r.submitterId === submitterId &&
            r.idempotencyKey === idempotencyKey,
        ) ?? null,
      countSince: async ({ submitterId, since }) =>
        [...rows.values()].filter(
          (r) =>
            r.submitterId === submitterId && Date.parse(r.createdAt) >= +since,
        ).length,
      insert: async (input) => {
        const value = row({
          ...input,
          submitterName: "Alice",
          status: "saved",
          attempts: 0,
          createdAt: input.now.toISOString(),
          updatedAt: input.now.toISOString(),
          nextAttemptAt: input.now.toISOString(),
        });
        delete value.bytes;
        delete value.now;
        rows.set(input.id, value);
        bytes.set(input.id, input.bytes);
        return value;
      },
      listMine: async ({ submitterId }) =>
        [...rows.values()].filter((r) => r.submitterId === submitterId),
      claimDue: async ({ now, leaseUntil, limit }) => {
        const due = [...rows.values()]
          .filter(
            (r) =>
              ["saved", "failed"].includes(r.status) &&
              r.nextAttemptAt !== null &&
              Date.parse(r.nextAttemptAt) <= +now,
          )
          .slice(0, limit);
        for (const r of due)
          rows.set(r.id, {
            ...r,
            attempts: r.attempts + 1,
            nextAttemptAt: leaseUntil.toISOString(),
          });
        return due.map((r) => rows.get(r.id));
      },
      screenshotBytes: async ({ id }) => bytes.get(id) ?? null,
      recordScreenshot: async ({ id, repository: repo, path }) =>
        update(id, {
          screenshotPath: path,
          repository: repo,
          issueRequestedAt: null,
        }),
      recordIssueRequested: async ({ id, at }) =>
        update(id, { issueRequestedAt: at.toISOString() }),
      recordIssue: async ({ id, number, url, now }) =>
        update(id, {
          status: "filed",
          issueNumber: number,
          issueUrl: url,
          lastError: null,
          nextAttemptAt: null,
          githubCheckedAt: now.toISOString(),
        }),
      recordFailure: async ({ id, error, nextAttemptAt }) =>
        update(id, {
          status: "failed",
          lastError: error,
          nextAttemptAt: nextAttemptAt?.toISOString() ?? null,
        }),
      releaseClaim: async ({ id, attempts }) =>
        update(id, { attempts, nextAttemptAt: rows.get(id).createdAt }),
      recordState: async ({ id, state: issueState, now }) => {
        const current = rows.get(id);
        rows.set(id, {
          ...current,
          status: issueState === "closed" ? "closed" : "filed",
          githubCheckedAt: now.toISOString(),
        });
      },
    },
  };
  return {
    state,
    // The schema part of /health/ready (DG-531); a test sets state.servable
    // to false.
    schemaServableNow: async () => state.servable !== false,
    read: async (fn) => fn(tx),
    transaction: async (fn) => fn(tx),
  };
}

function settingsWith(keys, token = TOKEN) {
  return {
    repository,
    sealedToken: createFeedbackTokenSeal(keys).seal({ tenantId, token }),
    tokenHint: token.slice(-4),
    version: "1",
  };
}

function worker({ store, github, keys, clock, logs = [] }) {
  const seal = createFeedbackTokenSeal(keys);
  return createFeedbackWorker({
    store,
    tenantId,
    clock,
    github,
    logger: (event) => logs.push(event),
    open: (settings) =>
      settings?.repository && settings.sealedToken
        ? {
            repository: settings.repository,
            token: seal.open({ tenantId, sealed: settings.sealedToken }),
          }
        : null,
  });
}

test("mentions are neutralized and user text is quoted in the issue", () => {
  assert.equal(
    neutralizeMentions("hi @bob and @@x"),
    "hi @\u200bbob and @\u200b@\u200bx",
  );
  const value = row({ title: "Broken @everyone\nsecond line" });
  const path = screenshotPath(value);
  assert.equal(path, `feedback/2026/11/${value.id}.png`);
  const body = issueBody(value, { repository, path });
  assert.ok(body.startsWith(issueMarker(value.id)));
  // No @ is followed by anything but the zero-width space.
  assert.doesNotMatch(body, /@(?!\u200b)/u);
  assert.match(body, /\*\*Bug\*\* sent from Atlas by `Alice @\u200badmin`/u);
  assert.match(body, /^> Broken @\u200beveryone\n> second line$/mu);
  assert.ok(
    body.includes(
      `![Screenshot](https://github.com/${repository}/blob/atlas-feedback/${path}?raw=true)`,
    ),
  );
  assert.match(body, /\*\*1\. Box\*\*\n\n> This one, @\u200boctocat/u);
  assert.match(body, /\*\*2\. Arrow\*\*\n\n> line one\n> line two/u);
  assert.match(body, /- Page: `https:\/\/atlas\.example\.test\/d\/abc`/);
  assert.match(body, /- Document: `Payments @\u200bteam`/u);
  assert.match(body, /- Atlas version: `1\.4\.0`/);
  assert.match(body, /- Browser: `Mozilla\/5\.0 Test`/);
  assert.match(body, /- Viewport: `1440 x 900 at 2x`/);
  // No e-mail address and no submitter ID in the body.
  assert.doesNotMatch(body, new RegExp(alice));
  assert.equal(issueTitle(value), "Broken @\u200beveryone second line");
  // A backtick cannot close a code span early.
  const tricky = issueBody(
    row({ context: { ...row().context, userAgent: "x` [link](http://e)" } }),
    { repository, path },
  );
  assert.match(tricky, /- Browser: `x' \[link\]\(http:\/\/e\)`/);
  // A huge submission stays under GitHub's body limit.
  const big = issueBody(
    row({
      marks: Array.from({ length: 30 }, (_, i) => ({
        number: i + 1,
        shape: "pen",
        comment: "@".repeat(4000),
      })),
    }),
    { repository, path },
  );
  assert.ok(big.length <= FEEDBACK_LIMITS.bodyChars, String(big.length));
});

test("PNG validation: signature, IHDR, IEND trailer", () => {
  assert.equal(isPng(png()), true);
  assert.equal(isPng(Buffer.from("GIF89a....")), false);
  const noEnd = png().subarray(0, png().length - 1);
  assert.equal(isPng(noEnd), false);
  const zeroWidth = Buffer.from(png());
  zeroWidth.writeUInt32BE(0, 16);
  assert.equal(isPng(zeroWidth), false);
  const badSignature = Buffer.from(png());
  badSignature[1] = 0;
  assert.equal(isPng(badSignature), false);
  assert.equal(isPng("not a buffer"), false);
});

test("submission parsing refuses what the schema cannot see", () => {
  const ok = parseSubmission(JSON.stringify(submission()));
  assert.equal(ok.marks.length, 2);
  for (const bad of [
    "{",
    JSON.stringify({ ...submission(), extra: 1 }),
    JSON.stringify(submission({ title: "" })),
    JSON.stringify(submission({ title: "tab\tin title" })),
    JSON.stringify(
      submission({ marks: [{ number: 2, shape: "box", comment: "x" }] }),
    ),
    JSON.stringify(
      submission({ marks: [{ number: 1, shape: "box", comment: "a\u0000b" }] }),
    ),
    JSON.stringify(
      submission({
        marks: [{ number: 1, shape: "box", comment: "x".repeat(4001) }],
      }),
    ),
    JSON.stringify(
      submission({
        context: { ...submission().context, url: "javascript:alert(1)" },
      }),
    ),
    JSON.stringify(
      submission({ context: { ...submission().context, documentId: "nope" } }),
    ),
    JSON.stringify(
      submission({
        marks: Array.from({ length: 31 }, (_, i) => ({
          number: i + 1,
          shape: "box",
          comment: "x",
        })),
      }),
    ),
  ])
    assert.throws(() => parseSubmission(bad), { code: "invalid-input" }, bad);
});

test("submission parsing refuses a field nested deeper than the API limit before JSON.parse", () => {
  const nest = (levels) =>
    JSON.stringify(submission()).replace(
      /}$/,
      `,"deep":${"[".repeat(levels)}${"]".repeat(levels)}}`,
    );
  const parse = JSON.parse;
  const parsed = [];
  JSON.parse = function (value, ...rest) {
    parsed.push(value);
    return parse.call(this, value, ...rest);
  };
  try {
    // The submission object is level 1, so `deep` reaches MAX_JSON_DEPTH + 1
    // and, far past it, the 500,000 levels a 1 MiB field can carry.
    for (const deep of [nest(MAX_JSON_DEPTH), nest(500_000)]) {
      assert.throws(() => parseSubmission(deep), { code: "invalid-input" });
      assert.ok(
        !parsed.includes(deep),
        "the deep field never reaches JSON.parse",
      );
    }
    // At the limit the text is parsed (and refused by the schema: `deep` is
    // not a submission field), so the depth check alone refused the above.
    const atLimit = nest(MAX_JSON_DEPTH - 1);
    assert.throws(() => parseSubmission(atLimit), { code: "invalid-input" });
    assert.ok(parsed.includes(atLimit));
  } finally {
    JSON.parse = parse;
  }
});

test("the feedback seal is domain-separated from the held directory token seal", () => {
  assert.notEqual(FEEDBACK_TOKEN_SEAL_INFO, TOKEN_SEAL_INFO);
  const keys = ring();
  const feedback = createFeedbackTokenSeal(keys);
  const held = createTokenSeal(keys);
  const sealed = feedback.seal({ tenantId, token: TOKEN });
  assert.ok(!sealed.includes(TOKEN));
  assert.ok(
    !Buffer.from(sealed, "base64url").toString("latin1").includes(TOKEN),
  );
  assert.equal(feedback.open({ tenantId, sealed }), TOKEN);
  assert.equal(
    feedback.open({ tenantId: tenantId.toUpperCase(), sealed }),
    TOKEN,
  );
  // Another tenant, another keyring and the other seal kind never open it.
  assert.equal(
    feedback.open({ tenantId: "44444444-4444-4444-8444-444444444444", sealed }),
    null,
  );
  assert.equal(
    createFeedbackTokenSeal(ring()).open({ tenantId, sealed }),
    null,
  );
  assert.equal(held.open({ tenantId, objectId: tenantId, sealed }), null);
  const heldSealed = held.seal({ tenantId, objectId: alice, token: TOKEN });
  assert.equal(feedback.open({ tenantId, sealed: heldSealed }), null);
  assert.equal(
    held.open({ tenantId, objectId: alice, sealed: heldSealed }),
    TOKEN,
  );
  // Tampering fails closed.
  const flipped = Buffer.from(sealed, "base64url");
  flipped[flipped.length - 1] ^= 1;
  assert.equal(
    feedback.open({ tenantId, sealed: flipped.toString("base64url") }),
    null,
  );
});

test("the GitHub API base is the default or a loopback test server only", () => {
  assert.equal(githubApiBase(undefined), GITHUB_API_BASE);
  assert.equal(githubApiBase("https://api.github.com/"), GITHUB_API_BASE);
  assert.equal(githubApiBase("http://127.0.0.1:4010"), "http://127.0.0.1:4010");
  for (const bad of [
    "https://evil.example",
    "http://api.github.com",
    "http://127.0.0.1:4010/path",
    "http://user:pw@127.0.0.1",
    "https://127.0.0.1",
    "nonsense",
  ])
    assert.throws(() => githubApiBase(bad), bad);
});

test("filing creates the missing branch and labels, commits the PNG, then one issue", async () => {
  const keys = ring();
  const github = fakeGitHub({ branchExists: false });
  const store = memoryStore({ settings: settingsWith(keys) });
  const value = row({ attempts: 0, nextAttemptAt: "2026-11-01T10:00:00.000Z" });
  store.state.rows.set(value.id, value);
  store.state.bytes.set(value.id, png());
  const clock = () => Date.parse("2026-11-01T10:01:00.000Z");
  const w = worker({
    store,
    github: createGitHubClient({ fetch: github.fetch }),
    keys,
    clock,
  });
  assert.deepEqual(await w.runOnce(), { filed: 1, configured: true });
  assert.equal(github.state.refs.get(FEEDBACK_BRANCH), "a".repeat(40));
  const path = `feedback/2026/11/${value.id}.png`;
  assert.deepEqual(github.state.contents.get(path), png());
  assert.ok(
    github.state.labels.has("bug") && github.state.labels.has("atlas-feedback"),
  );
  assert.equal(github.state.issues.length, 1);
  assert.deepEqual(github.state.issues[0].labels, ["bug", "atlas-feedback"]);
  const filed = store.state.rows.get(value.id);
  assert.equal(filed.status, "filed");
  assert.equal(filed.issueNumber, 1);
  assert.equal(filed.screenshotPath, path);
  // Nothing more is due.
  assert.deepEqual(await w.runOnce(), { filed: 0, configured: true });
  assert.equal(github.state.issues.length, 1);
});

// DG-531: a replica that an upgrade's fence missed, on a schema its build
// cannot serve, claims and writes nothing.
test("the filing worker writes nothing while the schema is not servable", async () => {
  const keys = ring();
  const github = fakeGitHub({ branchExists: false });
  const store = memoryStore({ settings: settingsWith(keys) });
  const value = row({ attempts: 0, nextAttemptAt: "2026-11-01T10:00:00.000Z" });
  store.state.rows.set(value.id, value);
  store.state.bytes.set(value.id, png());
  store.state.servable = false;
  const logs = [];
  const w = worker({
    store,
    github: createGitHubClient({ fetch: github.fetch }),
    keys,
    clock: () => Date.parse("2026-11-01T10:01:00.000Z"),
    logs,
  });
  assert.deepEqual(await w.runOnce(), { filed: 0, ready: false });
  assert.deepEqual(store.state.rows.get(value.id), value);
  assert.equal(github.state.issues.length, 0);
  assert.deepEqual(logs, [
    { event: "feedback-worker-skipped", code: "schema-not-servable" },
  ]);
  store.state.servable = true;
  assert.deepEqual(await w.runOnce(), { filed: 1, configured: true });
});

// DG-531: the real store's check, on a database migrated past this build by
// a migration that is not add-only, stops the worker; it sends one statement
// and none of ready()'s table scans.
test("an old build on a newer schema that is not add-only files nothing", async (t) => {
  const statements = [];
  let schema = {
    known: SUPPORTED_SCHEMA_VERSION,
    newest: SUPPORTED_SCHEMA_VERSION + 1,
    unsafe: 1,
  };
  t.mock.method(pg.Pool.prototype, "query", async (sql) => {
    statements.push(typeof sql === "string" ? sql : sql.text);
    return { rows: [schema], rowCount: 1 };
  });
  const postgres = createPostgresStore({
    connectionString: "postgres://atlas@127.0.0.1:1/atlas",
    ssl: false,
  });
  t.after(() => postgres.close?.());
  const keys = ring();
  const github = fakeGitHub({ branchExists: false });
  const store = memoryStore({ settings: settingsWith(keys) });
  store.schemaServableNow = postgres.schemaServableNow;
  const value = row({ attempts: 0, nextAttemptAt: "2026-11-01T10:00:00.000Z" });
  store.state.rows.set(value.id, value);
  store.state.bytes.set(value.id, png());
  const w = worker({
    store,
    github: createGitHubClient({ fetch: github.fetch }),
    keys,
    clock: () => Date.parse("2026-11-01T10:01:00.000Z"),
    logs: [],
  });
  assert.deepEqual(await w.runOnce(), { filed: 0, ready: false });
  assert.deepEqual(store.state.rows.get(value.id), value);
  assert.equal(github.state.issues.length, 0);
  assert.equal(statements.length, 1);
  assert.match(statements[0], /FROM schema_migrations/);
  assert.doesNotMatch(statements[0], /manifest_seals|has_table_privilege/);
  // The same newer schema, every newer migration add-only: it files.
  schema = { ...schema, unsafe: 0 };
  assert.deepEqual(await w.runOnce(), { filed: 1, configured: true });
});

test("a feature request is labelled enhancement", async () => {
  const keys = ring();
  const github = fakeGitHub({ labels: ["enhancement", "atlas-feedback"] });
  const store = memoryStore({ settings: settingsWith(keys) });
  const value = row({
    kind: "feature",
    nextAttemptAt: "2026-11-01T10:00:00.000Z",
  });
  store.state.rows.set(value.id, value);
  store.state.bytes.set(value.id, png());
  await worker({
    store,
    github: createGitHubClient({ fetch: github.fetch }),
    keys,
    clock: () => Date.parse("2026-11-01T10:01:00.000Z"),
  }).runOnce();
  assert.deepEqual(github.state.issues[0].labels, [
    "enhancement",
    "atlas-feedback",
  ]);
  assert.match(github.state.issues[0].body, /\*\*Feature request\*\*/);
});

test("a partial failure is retried later without a second commit or issue", async () => {
  const keys = ring();
  const github = fakeGitHub();
  const store = memoryStore({ settings: settingsWith(keys) });
  const value = row({ attempts: 0, nextAttemptAt: "2026-11-01T10:00:00.000Z" });
  store.state.rows.set(value.id, value);
  store.state.bytes.set(value.id, png());
  let now = Date.parse("2026-11-01T10:01:00.000Z");
  const logs = [];
  const w = worker({
    store,
    github: createGitHubClient({ fetch: github.fetch }),
    keys,
    clock: () => now,
    logs,
  });
  // The screenshot commits, then the issue POST fails with a 502.
  github.state.fail.push({
    prefix: "POST /repos/example-org/atlas-feedback/issues",
    status: 502,
  });
  await w.runOnce();
  let current = store.state.rows.get(value.id);
  assert.equal(current.status, "failed");
  assert.equal(current.lastError, "GitHub is unavailable.");
  assert.equal(current.screenshotPath, `feedback/2026/11/${value.id}.png`);
  assert.equal(Date.parse(current.nextAttemptAt), now + 60_000);
  assert.equal(github.state.issues.length, 0);
  // Not due yet.
  await w.runOnce();
  assert.equal(github.state.issues.length, 0);
  // Next attempt: the issue is created but its answer is lost.
  now += 61_000;
  github.state.fail.push({
    prefix: "POST /repos/example-org/atlas-feedback/issues",
    lose: true,
  });
  await w.runOnce();
  current = store.state.rows.get(value.id);
  assert.equal(current.status, "failed");
  assert.equal(current.lastError, "GitHub could not be reached.");
  assert.equal(github.state.issues.length, 1);
  assert.equal(Date.parse(current.nextAttemptAt), now + 120_000);
  // The retry finds that issue by its marker instead of creating another.
  now += 121_000;
  const puts = github.state.calls.filter((c) =>
    c.key.startsWith("PUT "),
  ).length;
  await w.runOnce();
  current = store.state.rows.get(value.id);
  assert.equal(current.status, "filed");
  assert.equal(current.issueNumber, 1);
  assert.equal(github.state.issues.length, 1);
  assert.equal(
    github.state.calls.filter((c) => c.key.startsWith("PUT ")).length,
    puts,
    "the screenshot is not committed again",
  );
  // Logs carry codes and IDs, never the token.
  assert.ok(
    logs.some(
      (e) => e.event === "feedback-filing-failed" && e.code === "unavailable",
    ),
  );
  assert.ok(!JSON.stringify(logs).includes(TOKEN));
});

test("a commit whose answer was lost counts as committed", async () => {
  const keys = ring();
  const github = fakeGitHub();
  const store = memoryStore({ settings: settingsWith(keys) });
  const value = row({ nextAttemptAt: "2026-11-01T10:00:00.000Z" });
  store.state.rows.set(value.id, value);
  store.state.bytes.set(value.id, png());
  let now = Date.parse("2026-11-01T10:01:00.000Z");
  const w = worker({
    store,
    github: createGitHubClient({ fetch: github.fetch }),
    keys,
    clock: () => now,
  });
  github.state.fail.push({ prefix: "PUT /repos/", lose: true });
  await w.runOnce();
  assert.equal(store.state.rows.get(value.id).status, "failed");
  assert.equal(github.state.contents.size, 1);
  now += 10 * 60_000;
  await w.runOnce();
  assert.equal(store.state.rows.get(value.id).status, "filed");
  assert.equal(github.state.contents.size, 1);
  assert.equal(github.state.issues.length, 1);
});

test("unconfigured: nothing is claimed; rows are filed once settings appear", async () => {
  const keys = ring();
  const github = fakeGitHub();
  const store = memoryStore();
  const value = row({ attempts: 0, nextAttemptAt: "2026-11-01T10:00:00.000Z" });
  store.state.rows.set(value.id, value);
  store.state.bytes.set(value.id, png());
  const w = worker({
    store,
    github: createGitHubClient({ fetch: github.fetch }),
    keys,
    clock: () => Date.parse("2026-11-01T10:01:00.000Z"),
  });
  assert.deepEqual(await w.runOnce(), { filed: 0, configured: false });
  assert.equal(store.state.rows.get(value.id).attempts, 0);
  assert.equal(github.state.calls.length, 0);
  store.state.settings = settingsWith(keys);
  assert.deepEqual(await w.runOnce(), { filed: 1, configured: true });
});

test("a wrong token never appears in errors, logs or the stored row", async () => {
  const keys = ring();
  const github = fakeGitHub();
  const wrong = "github_pat_WRONG-secret-value-9876";
  const store = memoryStore({ settings: settingsWith(keys, wrong) });
  const value = row({ nextAttemptAt: "2026-11-01T10:00:00.000Z" });
  store.state.rows.set(value.id, value);
  store.state.bytes.set(value.id, png());
  const logs = [];
  await worker({
    store,
    github: createGitHubClient({ fetch: github.fetch }),
    keys,
    clock: () => Date.parse("2026-11-01T10:01:00.000Z"),
    logs,
  }).runOnce();
  const failed = store.state.rows.get(value.id);
  assert.equal(failed.status, "failed");
  assert.equal(failed.lastError, "GitHub refused the token.");
  for (const text of [JSON.stringify(logs), JSON.stringify(failed)])
    assert.ok(!text.includes(wrong) && !text.includes("WRONG"), text);
  // A GitHubError carries a fixed message only.
  const client = createGitHubClient({ fetch: github.fetch });
  const error = await client
    .createIssue({
      repository,
      token: wrong,
      title: "t",
      body: "b",
      labels: [],
    })
    .catch((e) => e);
  assert.ok(error instanceof GitHubError);
  assert.ok(
    !`${error.message} ${error.stack} ${JSON.stringify(error)}`.includes(wrong),
  );
  // The settings test reports a problem, never the token.
  const result = await client.test({ repository, token: wrong });
  assert.equal(result.ok, false);
  assert.ok(!JSON.stringify(result).includes(wrong));
});

test("the settings test probes write access without writing", async () => {
  const github = fakeGitHub();
  const client = createGitHubClient({ fetch: github.fetch });
  assert.deepEqual(await client.test({ repository, token: TOKEN }), {
    ok: true,
    problem: null,
    canWriteIssues: true,
    canWriteContents: true,
  });
  assert.equal(github.state.labels.size, 0);
  assert.equal(github.state.contents.size, 0);
  github.state.fail.push({ prefix: "PUT /repos/", status: 403 });
  const denied = await client.test({ repository, token: TOKEN });
  assert.equal(denied.ok, false);
  assert.equal(denied.canWriteIssues, true);
  assert.equal(denied.canWriteContents, false);
});

test("backoff doubles from a minute, caps at six hours and ends after 12 attempts", () => {
  const now = 0;
  assert.equal(+nextAttempt(now, 1), 60_000);
  assert.equal(+nextAttempt(now, 2), 120_000);
  assert.equal(+nextAttempt(now, 11), 6 * 60 * 60 * 1000);
  assert.equal(nextAttempt(now, 12), null);
});

test("the settings ETag is strong, tenant- and version-bound", () => {
  const a = feedbackSettingsEtag({ tenantId, version: "0" });
  assert.match(a, /^"[A-Za-z0-9_-]{43}"$/);
  assert.notEqual(a, feedbackSettingsEtag({ tenantId, version: "1" }));
  assert.throws(() => feedbackSettingsEtag({ tenantId, version: "01" }));
});

/** The submit path over the in-memory store with an injected context. */
function services({
  store,
  now = () => Date.parse("2026-11-01T10:00:00.000Z"),
}) {
  return createFeedbackServices({
    keys: ring(),
    github: null,
    context: {
      store,
      settings: { tenantId },
      clock: now,
      authenticate: async () => ({ now: now(), readBudget: {} }),
    },
  });
}

test("submit: idempotent per key, conflicting reuse refused, PNG checked", async () => {
  const store = memoryStore();
  const feedback = services({ store });
  const actor = { id: alice };
  const key = randomUUID();
  const text = JSON.stringify(submission());
  const first = await feedback.submit({
    actor,
    idempotencyKey: key,
    submission: text,
    bytes: png(),
    requestId: "r1",
  });
  assert.equal(first.created, true);
  assert.equal(first.value.status, "saved");
  assert.equal(first.value.lastError, null);
  const again = await feedback.submit({
    actor,
    idempotencyKey: key,
    submission: text,
    bytes: png(),
    requestId: "r2",
  });
  assert.equal(again.created, false);
  assert.equal(again.value.id, first.value.id);
  await assert.rejects(
    feedback.submit({
      actor,
      idempotencyKey: key,
      submission: JSON.stringify(submission({ title: "Other" })),
      bytes: png(),
      requestId: "r3",
    }),
    { code: "conflict" },
  );
  assert.equal(store.state.rows.size, 1);
  assert.deepEqual(
    store.state.audit.map((e) => e.action),
    ["feedback.submit"],
  );
  for (const bytes of [Buffer.from("GIF89a"), png(FEEDBACK_LIMITS.pngBytes)])
    await assert.rejects(
      feedback.submit({
        actor,
        idempotencyKey: randomUUID(),
        submission: text,
        bytes,
        requestId: "r4",
      }),
      { code: "invalid-input" },
    );
});

test("submit: at most 10 per person per rolling hour", async () => {
  const store = memoryStore();
  let now = Date.parse("2026-11-01T10:00:00.000Z");
  const feedback = services({ store, now: () => now });
  const send = (actor = { id: alice }) =>
    feedback.submit({
      actor,
      idempotencyKey: randomUUID(),
      submission: JSON.stringify(submission()),
      bytes: png(),
      requestId: "r",
    });
  for (let i = 0; i < 10; i++) {
    await send();
    now += 60_000;
  }
  await assert.rejects(send(), { code: "capacity-exceeded" });
  // Someone else is not limited by Alice.
  await send({ id: "55555555-5555-4555-8555-555555555555" });
  // An hour after the first, one slot is free again.
  now = Date.parse("2026-11-01T11:00:00.001Z");
  await send();
  await assert.rejects(send(), { code: "capacity-exceeded" });
});

test("mine refreshes filed issues best effort and never fails on GitHub", async () => {
  const keys = ring();
  const github = fakeGitHub();
  github.state.issues.push({ number: 1, html_url: "x", state: "closed" });
  const store = memoryStore({ settings: settingsWith(keys) });
  const filed = row({
    status: "filed",
    issueNumber: 1,
    issueUrl: `https://github.com/${repository}/issues/1`,
    repository,
    githubCheckedAt: "2026-11-01T09:00:00.000Z",
  });
  store.state.rows.set(filed.id, filed);
  const context = {
    store,
    settings: { tenantId },
    clock: () => Date.parse("2026-11-01T10:00:00.000Z"),
    authenticate: async () => ({ now: Date.parse("2026-11-01T10:00:00.000Z") }),
  };
  const make = (fetch) =>
    createFeedbackServices({
      keys,
      github: createGitHubClient({ fetch }),
      context,
      worker: { timers: { setInterval: () => null, clearInterval: () => {} } },
    });
  const refreshed = await make(github.fetch).mine({ actor: { id: alice } });
  assert.equal(refreshed.items[0].status, "closed");
  assert.equal(store.state.rows.get(filed.id).status, "closed");
  // GitHub down: the list still answers, unchanged.
  store.state.rows.set(filed.id, filed);
  const down = await make(async () => {
    throw new TypeError("fetch failed");
  }).mine({ actor: { id: alice } });
  assert.equal(down.items[0].status, "filed");
});

// ── DG-309: fixes announced ─────────────────────────────────────────────────

const ADMIN = "66666666-6666-4666-8666-666666666666";
const ADMIN_OBJECT = "77777777-7777-4777-8777-777777777777";
const FIX_NOW = Date.parse("2026-11-01T12:00:00.000Z");
const VERSION = "1.261101.120000";
const person = (n) =>
  `${n}${n}${n}${n}${n}${n}${n}${n}-0000-4000-8000-00000000000${n}`;
const adminActor = {
  id: ADMIN,
  tenantId,
  objectId: ADMIN_OBJECT,
  eligible: true,
  complete: true,
  identityVersion: "1",
  sessionVersion: "1",
  groupIds: [],
  verifiedAt: FIX_NOW - 1000,
  expiresAt: FIX_NOW + 3_600_000,
};

/**
 * An in-memory store for the DG-309 paths: fixed rows with their email
 * claims, the administrator's subject, the audit and the SQL the inbox
 * writer sends (its own statements are covered by the DB suite).
 */
function fixStore(rows) {
  const audit = [];
  const queries = [];
  const subjects = new Map([
    [
      ADMIN,
      {
        id: ADMIN,
        tenantId,
        objectId: ADMIN_OBJECT,
        displayName: "Alex Admin",
        atlasAdministrator: true,
        suspendedAt: null,
      },
    ],
  ]);
  const pendingOf = (r) => r.fixedInVersion !== null && r.fixEmailedAt === null;
  // DG-339: the change notices the transactions enqueue.
  const events = [];
  const tx = {
    policyEpoch: 1,
    canWrite() {
      return true;
    },
    write() {},
    query: async (text, values) => {
      queries.push({ text, values });
      // The inbox insert returns the recipients it wrote (every one here).
      const inbox = text.includes("INSERT INTO public.notification_entries");
      return {
        rowCount: inbox ? values[1].length : 0,
        rows: inbox ? values[1].map((id) => ({ recipient_id: id })) : [],
      };
    },
    outbox: { enqueue: (event) => events.push(event) },
    audit: { append: async (entry) => audit.push(entry) },
    subjects: { get: async (id) => subjects.get(id) ?? null },
    readModels: {
      subjects: { get: async ({ id }) => subjects.get(id) ?? null },
      withMetadataBudget: () => ({
        subjects: { get: async ({ id }) => subjects.get(id) ?? null },
        metadataConsumption: () => ({ total: "0", headers: "0" }),
      }),
    },
    feedback: {
      markFixed: async ({ ids, version, now }) => {
        const marked = [];
        for (const r of rows)
          if (ids.includes(r.id) && r.fixedInVersion === null) {
            r.fixedInVersion = version;
            r.fixedAt = now.toISOString();
            marked.push({ id: r.id, submitterId: r.submitterId });
          }
        return marked;
      },
      pendingFixNotices: async () => {
        const byVersion = new Map();
        for (const r of rows.filter(pendingOf)) {
          const entry = byVersion.get(r.fixedInVersion) ?? {
            version: r.fixedInVersion,
            people: new Set(),
            items: 0,
          };
          entry.people.add(r.submitterId);
          entry.items += 1;
          byVersion.set(r.fixedInVersion, entry);
        }
        return [...byVersion.values()].map((e) => ({
          version: e.version,
          people: e.people.size,
          items: e.items,
        }));
      },
      fixNoticeRecipients: async ({ version, limit }) => {
        const out = new Map();
        for (const r of rows.filter(
          (x) => pendingOf(x) && x.fixedInVersion === version,
        )) {
          if (!out.has(r.submitterId)) {
            if (out.size >= limit) continue;
            out.set(r.submitterId, {
              subjectId: r.submitterId,
              objectId: r.objectId,
              displayName: r.submitterName,
              suspended: r.suspended === true,
              items: [],
            });
          }
          out
            .get(r.submitterId)
            .items.push({ id: r.id, kind: r.kind, title: r.title });
        }
        return [...out.values()];
      },
      claimFixEmail: async ({ ids, actorId, at }) => {
        const claimed = [];
        for (const r of rows)
          if (ids.includes(r.id) && pendingOf(r)) {
            r.fixEmailedAt = at.toISOString();
            r.fixEmailedBy = actorId;
            claimed.push(r.id);
          }
        return claimed;
      },
      releaseFixEmail: async ({ ids, actorId, at }) => {
        for (const r of rows)
          if (
            ids.includes(r.id) &&
            r.fixEmailedBy === actorId &&
            r.fixEmailedAt === at.toISOString()
          ) {
            r.fixEmailedAt = null;
            r.fixEmailedBy = null;
          }
      },
    },
  };
  return {
    rows,
    audit,
    queries,
    events,
    read: async (fn) => fn(tx),
    transaction: async (fn) => fn(tx),
  };
}

function fixed(n, over = {}) {
  return {
    id: randomUUID(),
    kind: "bug",
    title: `Fixed thing ${n}`,
    submitterId: person(n),
    submitterName: `Person ${n}`,
    objectId: randomUUID(),
    suspended: false,
    fixedInVersion: VERSION,
    fixedAt: "2026-11-01T11:00:00.000Z",
    fixEmailedAt: null,
    fixEmailedBy: null,
    ...over,
  };
}

function fixServicesWith(
  store,
  { sendMail, emailLimit, origin = "https://atlas.example", mail } = {},
) {
  return createFeedbackServices({
    keys: ring(),
    github: null,
    context: {
      store,
      settings: { tenantId },
      clock: () => FIX_NOW,
      authenticate: async () => ({
        now: FIX_NOW,
        readBudget: { metadataBytes: 1_000_000 },
      }),
    },
    directory: sendMail ? { sendMail } : undefined,
    ...(mail ? { mail } : {}),
    origin,
    ...(emailLimit ? { emailLimit } : {}),
  });
}

test("DG-403 B2 fix notices with email off (ATLAS_MAIL none): 200 with email off, nothing claimed, limited or audited", async () => {
  const rows = [fixed(1), fixed(2)];
  const store = fixStore(rows);
  const off = createMail({ identityKind: "development" });
  assert.equal(off.adapter, "none");
  const result = await fixServicesWith(store, {
    mail: off,
    emailLimit: { reserve: () => assert.fail("no limit is taken") },
  }).sendFixNotices({
    actor: adminActor,
    input: { version: VERSION },
    requestId: "r",
  });
  assert.deepEqual(result, {
    version: VERSION,
    sent: 0,
    skipped: 0,
    remaining: 2,
    email: "off",
  });
  assert.equal(validateManagedModel("FeedbackFixNoticeResult", result), result);
  assert.ok(rows.every((row) => row.fixEmailedAt === null));
  assert.deepEqual(store.audit, []);
  // A request that does not validate is still refused first.
  await assert.rejects(
    fixServicesWith(store, { mail: off }).sendFixNotices({
      actor: adminActor,
      input: { version: "1.0 beta" },
      requestId: "r",
    }),
    { code: "invalid-input" },
  );
});

test("DG-309 fix notice email: names the release and the titles as text, links About", () => {
  const message = fixNoticeEmail({
    senderName: "Alex <Admin>",
    version: VERSION,
    titles: ["Save <b>does</b> nothing", "Dark theme"],
    origin: "https://atlas.example",
  });
  assert.equal(message.subject, `Fixed in Atlas ${VERSION}: your feedback`);
  assert.match(message.html, /Save &lt;b&gt;does&lt;\/b&gt; nothing/);
  assert.doesNotMatch(message.html, /<b>does<\/b>/);
  assert.match(message.html, /Alex &lt;Admin&gt;/);
  assert.match(
    message.html,
    new RegExp(
      `https://atlas\\.example/#settings&amp;release=${VERSION.replaceAll(".", "\\.")}`,
    ),
  );
  for (const bad of [
    { version: "1.0 beta" },
    { titles: [] },
    { senderName: "" },
  ])
    assert.throws(() =>
      fixNoticeEmail({
        senderName: "Alex",
        version: VERSION,
        titles: ["x"],
        origin: "https://atlas.example",
        ...bad,
      }),
    );
});

test("DG-309 announce: marks the named rows once and writes one inbox entry per submitter", async () => {
  const rows = [
    fixed(1, { fixedInVersion: null }),
    fixed(1, { fixedInVersion: null }),
    fixed(2, { fixedInVersion: null }),
    fixed(3, { fixedInVersion: "1.0.0" }),
  ];
  const store = fixStore(rows);
  const feedback = fixServicesWith(store);
  const ids = rows.map((r) => r.id);
  const first = await feedback.announceRelease({
    version: VERSION,
    ids: [...ids, randomUUID()],
  });
  assert.deepEqual(first, { marked: 3, notified: 2 });
  assert.deepEqual(
    rows.map((r) => r.fixedInVersion),
    [VERSION, VERSION, VERSION, "1.0.0"],
  );
  const insert = store.queries.find((q) =>
    q.text.includes("INSERT INTO public.notification_entries"),
  );
  assert.deepEqual(insert.values[1], [person(1), person(2)]);
  assert.equal(insert.values[2], VERSION);
  // DG-339: one inbox.changed per submitter, naming only that person.
  assert.deepEqual(
    store.events.map((e) => [e.type, e.resourceId]),
    [
      ["inbox.changed", person(1)],
      ["inbox.changed", person(2)],
    ],
  );
  assert.match(store.events[0].requestId, /^inbox-/);
  // The second start of the same release marks and notifies nobody.
  const again = await feedback.announceRelease({ version: VERSION, ids });
  assert.deepEqual(again, { marked: 0, notified: 0 });
  assert.equal(store.events.length, 2);
  assert.deepEqual(
    await feedback.announceRelease({ version: VERSION, ids: [] }),
    {
      marked: 0,
      notified: 0,
    },
  );
  for (const input of [
    { version: "1.0 beta", ids },
    { version: VERSION, ids: ["not-a-uuid"] },
    { version: VERSION, ids: Array.from({ length: 1001 }, randomUUID) },
  ])
    await assert.rejects(feedback.announceRelease(input), {
      code: "invalid-input",
    });
});

test("DG-309 send: one email per person, never twice; skips and stops are counted and audited", async () => {
  const rows = [
    fixed(1),
    fixed(1, { title: "Second of one" }),
    fixed(2),
    fixed(3, { suspended: true }),
    fixed(4),
  ];
  const store = fixStore(rows);
  const mail = [];
  const outcomes = new Map([[rows[4].objectId, "no-address"]]);
  const feedback = fixServicesWith(store, {
    sendMail: async (input) => {
      mail.push(input);
      return { status: outcomes.get(input.objectId) ?? "sent" };
    },
  });
  const listed = await feedback.fixNotices({ actor: adminActor });
  assert.deepEqual(listed, {
    releases: [{ version: VERSION, people: 4, items: 5 }],
  });
  const result = await feedback.sendFixNotices({
    actor: adminActor,
    input: { version: VERSION },
    requestId: "req-1",
  });
  // Person 1 and 2 emailed; 3 suspended and 4 without address skipped;
  // 4 is still to send (a later press tries again), 3 too.
  assert.deepEqual(result, {
    version: VERSION,
    sent: 2,
    skipped: 2,
    remaining: 2,
  });
  assert.equal(mail.length, 3);
  assert.equal(mail[0].objectId, rows[0].objectId);
  assert.match(mail[0].html, /Fixed thing 1/);
  assert.match(mail[0].html, /Second of one/);
  assert.match(mail[0].subject, /your feedback/);
  assert.deepEqual(
    rows.map((r) => r.fixEmailedBy),
    [ADMIN, ADMIN, ADMIN, null, null],
  );
  assert.deepEqual(
    store.audit.map((e) => [e.action, e.details]),
    [["admin.feedback.fix-notices", { version: VERSION, sent: 2, skipped: 2 }]],
  );
  // A second press emails nobody already emailed.
  mail.length = 0;
  const second = await feedback.sendFixNotices({
    actor: adminActor,
    input: { version: VERSION },
    requestId: "req-2",
  });
  assert.equal(second.sent, 0);
  assert.ok(!mail.some((m) => m.objectId === rows[0].objectId));
  assert.ok(!mail.some((m) => m.objectId === rows[2].objectId));
  assert.equal(store.audit.length, 1, "nothing sent: no audit");
});

test("DG-309 send: consent or a lost sign-in before any email is the error; after one it stops", async () => {
  for (const code of ["consent-required", "directory-sign-in-required"]) {
    const rows = [fixed(1), fixed(2)];
    const store = fixStore(rows);
    let calls = 0;
    const refuse = () => new IdentityError(code);
    const first = fixServicesWith(store, {
      sendMail: async () => {
        calls += 1;
        throw refuse();
      },
    });
    await assert.rejects(
      first.sendFixNotices({
        actor: adminActor,
        input: { version: VERSION },
        requestId: "r",
      }),
      { code },
    );
    assert.equal(calls, 1);
    assert.deepEqual(
      rows.map((r) => r.fixEmailedAt),
      [null, null],
      "the claim is given back",
    );
    // After one email went: the press stops and reports.
    calls = 0;
    const later = fixServicesWith(store, {
      sendMail: async () => {
        calls += 1;
        if (calls === 1) return { status: "sent" };
        throw refuse();
      },
    });
    const result = await later.sendFixNotices({
      actor: adminActor,
      input: { version: VERSION },
      requestId: "r",
    });
    assert.deepEqual(result, {
      version: VERSION,
      sent: 1,
      skipped: 0,
      remaining: 1,
    });
    assert.equal(rows[1].fixEmailedAt, null);
  }
});

test("DG-309 send: an uncertain email keeps its claim and stops; the hourly limit stops; no mail service is unavailable", async () => {
  const rows = [fixed(1), fixed(2)];
  const store = fixStore(rows);
  let calls = 0;
  const uncertain = fixServicesWith(store, {
    sendMail: async () => {
      calls += 1;
      return { status: "uncertain" };
    },
  });
  const result = await uncertain.sendFixNotices({
    actor: adminActor,
    input: { version: VERSION },
    requestId: "r",
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, {
    version: VERSION,
    sent: 0,
    skipped: 1,
    remaining: 1,
  });
  assert.equal(rows[0].fixEmailedBy, ADMIN, "never sent twice");
  assert.equal(rows[1].fixEmailedAt, null);

  // The shared invitation email limit refuses: nothing is claimed or sent.
  const limited = fixStore([fixed(1)]);
  const none = fixServicesWith(limited, {
    sendMail: async () => assert.fail("no email past the limit"),
    emailLimit: { reserve: () => null },
  });
  assert.deepEqual(
    await none.sendFixNotices({
      actor: adminActor,
      input: { version: VERSION },
      requestId: "r",
    }),
    { version: VERSION, sent: 0, skipped: 0, remaining: 1 },
  );
  assert.equal(limited.rows[0].fixEmailedAt, null);

  // No mail service here: 503, nothing claimed.
  const off = fixStore([fixed(1)]);
  await assert.rejects(
    fixServicesWith(off).sendFixNotices({
      actor: adminActor,
      input: { version: VERSION },
      requestId: "r",
    }),
    { code: "unavailable" },
  );
  assert.equal(off.rows[0].fixEmailedAt, null);
  await assert.rejects(
    fixServicesWith(off, {
      sendMail: async () => ({ status: "sent" }),
    }).sendFixNotices({
      actor: adminActor,
      input: { version: "1.0 beta" },
      requestId: "r",
    }),
    { code: "invalid-input" },
  );
});

test("description: optional multiline details survive submit/read without screenshot marks", async () => {
  const description =
    "Steps:\n1. Open the library\n2. Press Save\nExpected a confirmation.";
  const store = memoryStore();
  const feedback = services({ store });
  const input = submission({ description, marks: [] });
  const result = await feedback.submit({
    actor: { id: alice },
    idempotencyKey: randomUUID(),
    submission: JSON.stringify(input),
    bytes: png(),
    requestId: "description",
  });
  assert.equal(result.value.description, description);
  assert.deepEqual(result.value.marks, []);
  const saved = [...store.state.rows.values()][0];
  assert.equal(saved.context.feedbackDescription, description);
  const legacy = await feedback.submit({
    actor: { id: alice },
    idempotencyKey: randomUUID(),
    submission: JSON.stringify(submission()),
    bytes: png(),
    requestId: "legacy",
  });
  assert.equal(legacy.value.description, "");
});

test("description: reject controls and oversize text while preserving plain multiline content", () => {
  for (const description of [
    "x".repeat(4001),
    "bad\u0000text",
    "bad\ud800text",
  ])
    assert.throws(
      () => parseSubmission(JSON.stringify(submission({ description }))),
      { code: "invalid-input" },
    );
  const description = "<script>alert(1)</script>\n@team\n# plain text";
  assert.equal(
    parseSubmission(JSON.stringify(submission({ description }))).description,
    description,
  );
  const body = issueBody(
    row({
      context: { ...submission().context, feedbackDescription: description },
    }),
    { repository, path: "feedback/test.png" },
  );
  assert.ok(body.includes("### Description"));
  assert.ok(
    body.includes("> <script>alert(1)</script>"),
    "user content stays quoted",
  );
  assert.ok(!body.includes("@team"), body);
});
