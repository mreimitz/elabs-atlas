import test from "node:test";
import assert from "node:assert/strict";
import { toolError, toolFailure } from "../../server/managed/mcp/errors.mjs";
import { TOOL_ERROR_CODES } from "../../server/managed/mcp/facades.mjs";
import { imageCreateError } from "../../server/managed/mcp/image-tools.mjs";
import { ImageFetchError } from "../../server/managed/image-fetch.mjs";
import { StoreError, withBudget } from "../../server/managed/store-errors.mjs";
import { ManagedReadError } from "../../server/managed/read-services.mjs";
import { TransportError } from "../../server/managed/routes/transport.mjs";
import { domainError } from "../../server/managed/routes/domain.mjs";
import { createServer } from "node:http";
import { renderError } from "../../server/managed/mcp/story-tools.mjs";
import { renderReadError } from "../../server/managed/render-jobs.mjs";
import {
  createRenderServiceClient,
  renderServiceConfigFrom,
} from "../../server/managed/render-service-client.mjs";
import { IllustrationBuildError } from "../../server/managed/illustration-build-services.mjs";

/**
 * DG-332: three different refusals answered one code (RS-29 finding 5), so
 * clients retried into the same failure. A tool's read budget is now
 * `read-budget`, image_create's download limits `image-download-limited`,
 * and `capacity-exceeded` is left to the endpoint limiter (HTTP 429 with
 * Retry-After before any tool runs).
 */
const body = (result) => JSON.parse(result.content[0].text);

test("a tool never answers capacity-exceeded: a service's budget refusal is read-budget", () => {
  const cases = [
    new StoreError("capacity-exceeded"),
    new StoreError("read-budget-exceeded"),
    new ManagedReadError("capacity-exceeded"),
    new TransportError(429, "capacity-exceeded", "Request limit was exceeded."),
    // A refusal the services wrapped (cause kept) is still the budget.
    new StoreError("capacity-exceeded", {
      cause: new StoreError("read-budget-exceeded"),
    }),
  ];
  for (const error of cases) {
    const failure = toolFailure(error);
    assert.equal(failure.code, "read-budget", String(error?.code));
    // The HTTP route keeps its answer: only the tool code changes.
    assert.equal(failure.status, 429);
    assert.equal(domainError(error).code, "capacity-exceeded");
    const result = toolError(error, { requestId: "r-1" });
    assert.equal(result.isError, true);
    const value = body(result);
    assert.equal(value.code, "read-budget");
    assert.equal(value.error, "The call would read more than one call may.");
    assert.match(value.hint, /Retrying the same call fails the same way/);
    assert.doesNotMatch(value.hint, /Retry later/);
  }
  assert.ok(TOOL_ERROR_CODES.includes("read-budget"));
  assert.ok(TOOL_ERROR_CODES.includes("image-download-limited"));
});

test("a folder-chain refusal names the folder chain, never its counts", () => {
  // As the ancestry walk (read-models.mjs) and facts.mjs mark it.
  const walk = withBudget(new StoreError("read-budget-exceeded"), {
    walkFolders: 7,
    walkMembers: 1234,
    walkLimit: 1000,
  });
  const facts = withBudget(new StoreError("read-budget-exceeded"), {
    limit: 1000,
    charged: 987,
    folders: 41,
  });
  const wrapped = new StoreError("unavailable", { cause: walk });
  // A read-budget refusal without folder counts keeps the general advice.
  const plain = body(
    toolError(new StoreError("read-budget-exceeded"), { requestId: "r-3" }),
  );
  assert.equal(plain.code, "read-budget");
  assert.match(plain.hint, /narrow it/);
  assert.doesNotMatch(plain.hint, /folder chain/);
  for (const error of [walk, facts]) {
    const value = body(toolError(error, { requestId: "r-2" }));
    assert.equal(value.code, "read-budget");
    assert.match(value.hint, /folder chain/);
    assert.notEqual(value.hint, plain.hint);
    // Who else the folders are shared with is not the reader's to know.
    assert.doesNotMatch(JSON.stringify(value), /1234|987|41\b|\b7\b|1000/);
    assert.deepEqual(Object.keys(value).sort(), [
      "code",
      "error",
      "hint",
      "requestId",
    ]);
  }
  // A cause that is no budget refusal keeps its own code.
  assert.equal(
    body(toolError(wrapped, { requestId: "r" })).code,
    "service-unavailable",
  );
});

test("a limit that is no read budget is limit-reached and never says to narrow the call", () => {
  // As move-services, comment-services, read-slots and the directory search
  // throw them: each limit clears by waiting or by another action, never by
  // a narrower call.
  const cases = [
    ["move-previews", /expires/],
    ["thread-full", /new thread/],
    ["unused-pictures", /uses one of them/],
    ["busy", /Wait a few seconds/],
  ];
  for (const [reason, advice] of cases) {
    for (const error of [
      new StoreError("capacity-exceeded", { reason }),
      // A refusal the services wrapped keeps its reason.
      new StoreError("capacity-exceeded", {
        cause: new StoreError("capacity-exceeded", { reason }),
      }),
    ]) {
      // The HTTP route keeps its answer.
      assert.equal(domainError(error).code, "capacity-exceeded");
      const failure = toolFailure(error);
      assert.deepEqual(
        { status: failure.status, code: failure.code },
        { status: 429, code: "limit-reached" },
        reason,
      );
      const value = body(toolError(error, { requestId: "r-5" }));
      assert.equal(value.code, "limit-reached", reason);
      assert.match(value.hint, advice, reason);
      assert.doesNotMatch(value.hint, /narrow it|smaller limit/, reason);
    }
  }
  assert.ok(TOOL_ERROR_CODES.includes("limit-reached"));
  // An unknown reason is no limit: the read budget stays.
  assert.equal(
    toolFailure(new StoreError("capacity-exceeded", { reason: "other" })).code,
    "read-budget",
  );
});

test("image_create's download limits answer image-download-limited, not capacity-exceeded", () => {
  for (const error of [
    new ImageFetchError("rate-limited", { retryAfterSeconds: 30 }),
    new ImageFetchError("busy", { retryAfterSeconds: 1 }),
  ]) {
    const failure = toolFailure(error, imageCreateError);
    assert.deepEqual(
      { status: failure.status, code: failure.code },
      { status: 429, code: "image-download-limited" },
    );
    const value = body(
      toolError(error, {
        mapError: imageCreateError,
        requestId: "r-4",
        extra: { retryAfterSeconds: error.retryAfterSeconds },
      }),
    );
    assert.equal(value.code, "image-download-limited");
    assert.equal(value.retryAfterSeconds, error.retryAfterSeconds);
    assert.match(value.hint, /as data/);
  }
  // A too large picture keeps its size refusal.
  assert.equal(
    toolFailure(new ImageFetchError("too-large"), imageCreateError).code,
    "request-too-large",
  );
});

test("a busy renderer is limit-reached with retry advice; a manifest past its read budget stays read-budget", async (t) => {
  // The render service answers 429: the real client's refusal, as
  // story verb render maps it (RenderJobError, then the route's TransportError).
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(429, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "busy", code: "busy" }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  const render = createRenderServiceClient({
    config: renderServiceConfigFrom({
      url: `http://127.0.0.1:${server.address().port}`,
      token: "t".repeat(24) + "-render-token-0123456789",
    }),
    logger: () => {},
  });
  const busy = await render
    .run({
      jobId: "00000000-0000-4000-8000-000000000001",
      kind: "pdf",
      origin: "https://atlas.example.test",
      pageUrl: "/print/story/00000000-0000-4000-8000-000000000002?job=1",
      grant: "G".repeat(300),
      width: 960,
      deadlineMs: 5000,
    })
    .then(
      () => assert.fail("rendered"),
      (e) => e,
    );
  assert.equal(busy.code, "capacity-exceeded");
  // The HTTP route keeps its 429 capacity-exceeded.
  assert.equal(renderError(busy).code, "capacity-exceeded");
  const value = body(
    toolError(busy, { mapError: renderError, requestId: "r-6" }),
  );
  assert.equal(value.code, "limit-reached");
  assert.match(value.hint, /renderer is busy/);
  assert.match(value.hint, /call story with verb render again/);
  assert.doesNotMatch(value.hint, /narrow it|fails the same way/);
  // A story manifest read past its budget is a read budget.
  const manifest = renderReadError(new StoreError("read-budget-exceeded"));
  const read = body(
    toolError(manifest, { mapError: renderError, requestId: "r-7" }),
  );
  assert.equal(read.code, "read-budget");
  assert.match(read.hint, /narrow it/);
});

test("only a limit reason Atlas set counts: an error's own reason property is no limit", () => {
  // Every illustration build worker taken: a limit waiting clears.
  const builder = body(
    toolError(new IllustrationBuildError("busy"), { requestId: "r-8" }),
  );
  assert.equal(builder.code, "limit-reached");
  assert.match(builder.hint, /illustration builder is busy/);
  // A property that merely happens to be called reason is not a limit
  // reason, whatever its value.
  for (const reason of ["busy", "move-previews"]) {
    const error = Object.assign(new StoreError("capacity-exceeded"), {
      reason,
    });
    assert.equal(toolFailure(error).code, "read-budget", reason);
  }
});

/**
 * DG-343: TOOL_ERROR_CODES (and so every facade's error list, which
 * facadeProblems checks against it) matches the codes the tools answer.
 * The probe: every store code the routes and services name, with and without
 * each limit reason, through every mapper a tool or facade verb uses.
 */
test("TOOL_ERROR_CODES holds every code a tool's mapper answers, and not the endpoint's capacity-exceeded", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { LIMIT_REASONS } =
    await import("../../server/managed/store-errors.mjs");
  const { createManagedTools } =
    await import("../../server/managed/mcp/tools.mjs");
  const root = new URL("../../server/managed/", import.meta.url);
  const codes = new Set();
  for (const dir of ["routes/", "mcp/", ""])
    for (const file of readdirSync(new URL(dir, root)))
      if (file.endsWith(".mjs"))
        for (const [, a, b, c] of readFileSync(
          new URL(dir + file, root),
          "utf8",
        ).matchAll(
          /code === "([a-z][a-z0-9-]+)"|case "([a-z][a-z0-9-]+)"|StoreError\("([a-z][a-z0-9-]+)"/g,
        ))
          codes.add(a ?? b ?? c);
  assert.ok(codes.size > 100, "the store codes are read");
  // Every optional adapter, so every tool and its mapper is built.
  const stub = {};
  const tools = createManagedTools(
    Object.fromEntries(
      [
        "reads",
        "writes",
        "history",
        "deletions",
        "proposals",
        "moves",
        "folderPublications",
        "admin",
        "homeFeatured",
        "validation",
        "catalog",
        "components",
        "references",
        "views",
        "comments",
        "locks",
        "inbox",
        "historyTimeline",
        "design",
        "projects",
        "products",
        "sharedArrangement",
        "images",
        "copies",
        "tags",
        "blocks",
      ]
        .map((name) => [name, stub])
        .concat([
          ["personal", { catalogArea() {} }],
          ["sessions", { read() {} }],
          ["layout", { guide: async () => ({ text: "" }) }],
          ["stories", { contract() {}, manifest() {}, createStory() {} }],
          [
            "flow",
            {
              fromDirection() {},
              placeholders() {},
              fillPlaceholder() {},
              outline() {},
              blankDocument() {},
            },
          ],
        ]),
    ),
  );
  const mappers = new Set();
  for (const entry of tools) {
    mappers.add(entry.mapError);
    for (const verb of Object.keys(entry.facade?.verbs ?? {}))
      mappers.add(entry.mapErrorFor({ verb }));
  }
  mappers.delete(undefined);
  assert.ok(mappers.size > 10, "the mappers are read");
  const answered = new Set();
  for (const mapError of mappers)
    for (const code of codes)
      for (const reason of [undefined, ...LIMIT_REASONS])
        answered.add(
          toolFailure(new StoreError(code, { reason }), mapError).code,
        );
  assert.deepEqual(
    [...answered].filter((code) => !TOOL_ERROR_CODES.includes(code)).sort(),
    [],
  );
  // The endpoint's limiter answers capacity-exceeded (HTTP 429) before any
  // tool runs; no tool answers it, so no tool may list it.
  assert.equal(answered.has("capacity-exceeded"), false);
  assert.equal(TOOL_ERROR_CODES.includes("capacity-exceeded"), false);
  for (const entry of tools)
    for (const [verb, spec] of Object.entries(entry.facade?.verbs ?? {}))
      assert.equal(
        new Set(spec.errors).size,
        spec.errors.length,
        `${entry.name} ${verb}: a code twice`,
      );
});
