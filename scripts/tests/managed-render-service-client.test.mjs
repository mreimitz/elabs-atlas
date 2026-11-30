import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { RenderJobError } from "../../server/managed/render-jobs.mjs";
import { errorChain } from "../../server/managed/error-chain.mjs";
import {
  RENDER_UNAVAILABLE_REASONS,
  reasonForRenderStatus,
  renderReasonOf,
} from "../../server/managed/render-reasons.mjs";
import { configInput, memoryStore } from "./helpers/identity-harness.mjs";
import {
  createRenderServiceClient,
  renderServiceConfigFrom,
} from "../../server/managed/render-service-client.mjs";
import {
  setRequestId,
  withRequestIdScope,
} from "../../server/managed/request-id.mjs";

// DG-226 render service client, protocol v1, against a stub HTTP service.

const TOKEN = "t".repeat(24) + "-render-token-0123456789";
const GRANT = "G".repeat(300);
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(64, 1)]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 2),
]);

async function stub(t, handler) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      seen.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });
      handler(req, res, body);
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
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    seen,
  };
}

const send = (res, status, body) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(text);
};

function client(url, options = {}) {
  const logs = [];
  return {
    logs,
    client: createRenderServiceClient({
      config: renderServiceConfigFrom({ url, token: TOKEN }),
      logger: (entry) => logs.push(entry),
      ...options,
    }),
  };
}

const job = (kind = "pdf", extra = {}) => ({
  jobId: randomUUID(),
  kind,
  origin: "https://atlas.example.test",
  pageUrl: `/print/story/${randomUUID()}?job=1`,
  grant: GRANT,
  width: 960,
  deadlineMs: 5000,
  ...extra,
});

const success = (request, extra) => ({
  contractVersion: 1,
  jobId: request.jobId,
  rendererVersion: "atlas-render/1.0.0 chromium/130",
  timings: { totalMs: 12, loadMs: 4 },
  ...extra,
});

const failsWith = (code, status, retryable) => (error) => {
  assert.ok(error instanceof RenderJobError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.status, status);
  assert.equal(error.retryable, retryable);
  return true;
};

test("configuration: both or neither, validated, the token never serialized", () => {
  assert.equal(loadManagedConfig({}).services.renderService, null);
  assert.deepEqual(
    loadManagedConfig({
      ATLAS_RENDER_SERVICE_URL: "http://render.internal:8080",
      ATLAS_RENDER_SERVICE_TOKEN: TOKEN,
    }).services.renderService,
    { url: "http://render.internal:8080", token: TOKEN },
  );
  assert.deepEqual(
    loadManagedConfig({ ATLAS_RENDER_SERVICE_URL: "http://render.internal" })
      .services.renderService,
    { url: "http://render.internal", token: "" },
  );
  assert.equal(renderServiceConfigFrom(null).status, "unconfigured");
  for (const bad of [
    { url: "http://render.internal", token: "" },
    { url: "http://render.internal", token: "short" },
    { url: "http://render.internal", token: `${TOKEN} space` },
    { url: "ftp://render.internal", token: TOKEN },
    { url: "http://render.internal/v1", token: TOKEN },
    { url: "http://user:pw@render.internal", token: TOKEN },
    { url: "http://render.internal?x=1", token: TOKEN },
    { url: "", token: TOKEN },
  ])
    assert.equal(renderServiceConfigFrom(bad).status, "invalid", bad.url);
  const config = renderServiceConfigFrom({
    url: "http://render.internal:8080/",
    token: TOKEN,
  });
  assert.equal(config.status, "configured");
  assert.equal(config.url, "http://render.internal:8080");
  assert.equal(config.token, TOKEN);
  assert.ok(!JSON.stringify(config).includes(TOKEN));
  assert.ok(!Object.keys(config).includes("token"));
  assert.throws(() =>
    createRenderServiceClient({ config: renderServiceConfigFrom(null) }),
  );
});

test("composition: render features stay off without keys and never join readiness", () => {
  const logs = [];
  const composed = composeManagedServices({
    services: {
      renderService: { url: "http://render.internal:8080", token: TOKEN },
    },
    logger: (entry) => logs.push(entry),
  });
  assert.equal(composed.status.render, "keys-required");
  assert.equal(composed.dependencies.renderGrants, undefined);
  assert.equal(composed.dependencies.renderService, undefined);
  assert.equal(
    composeManagedServices({
      services: { renderService: { url: "nope", token: TOKEN } },
    }).status.render,
    "invalid",
  );
  // With identity, store and cursor keys: grants for the deployment's origin and the client.
  const full = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      renderService: { url: "http://render.internal:8080", token: TOKEN },
    },
    logger: (entry) => logs.push(entry),
    seams: { store: memoryStore(Date.now) },
  });
  assert.equal(full.status.render, "configured");
  assert.equal(full.dependencies.renderGrants.origin, configInput.origin);
  assert.equal(typeof full.dependencies.renderGrants.mint, "function");
  assert.equal(typeof full.dependencies.renderService.run, "function");
  // Unconfigured: the status is unchanged from before DG-226.
  assert.equal(composeManagedServices({}).status.render, undefined);
  assert.ok(!JSON.stringify(logs).includes(TOKEN));
});

test("a pdf job posts protocol v1 with the bearer token and returns checked bytes", async (t) => {
  const service = await stub(t, (req, res, body) => {
    const request = JSON.parse(body);
    send(
      res,
      200,
      success(request, {
        pdfBase64: PDF.toString("base64"),
        pageCount: 3,
      }),
    );
  });
  const { client: render, logs } = client(service.url);
  const input = job("pdf");
  const result = await render.run(input);
  assert.equal(result.kind, "pdf");
  assert.equal(result.jobId, input.jobId);
  assert.equal(result.pageCount, 3);
  assert.ok(result.pdf.equals(PDF));
  assert.deepEqual(result.timings, { totalMs: 12, loadMs: 4 });
  const [call] = service.seen;
  assert.equal(call.method, "POST");
  assert.equal(call.url, "/v1/jobs");
  assert.equal(call.headers.authorization, `Bearer ${TOKEN}`);
  assert.match(call.headers["content-type"], /^application\/json/);
  assert.deepEqual(JSON.parse(call.body), {
    contractVersion: 1,
    jobId: input.jobId,
    kind: "pdf",
    origin: input.origin,
    pageUrl: input.pageUrl,
    grant: GRANT,
    width: 960,
    deadlineMs: 5000,
  });
  // The log names the job, never the grant or the token.
  assert.equal(logs.length, 1);
  assert.equal(logs[0].event, "render-service-call");
  assert.equal(logs[0].jobId, input.jobId);
  assert.equal(logs[0].outcome, "ok");
  const logged = JSON.stringify(logs);
  assert.ok(!logged.includes(TOKEN) && !logged.includes(GRANT.slice(0, 40)));
});

test("DG-81: a job carries the current request's validated ID as X-Request-Id, never another value", async (t) => {
  const service = await stub(t, (req, res, body) =>
    send(
      res,
      200,
      success(JSON.parse(body), {
        pdfBase64: PDF.toString("base64"),
        pageCount: 1,
      }),
    ),
  );
  const { client: render } = client(service.url);
  await withRequestIdScope(async () => {
    setRequestId("req-81.render_1");
    await render.run(job("pdf"));
  });
  // A value outside the request-ID pattern never becomes the scope's ID.
  await withRequestIdScope(async () => {
    setRequestId("bad id\r\nInjected: yes");
    await render.run(job("pdf"));
  });
  // Outside a request (no scope) nothing is sent.
  await render.run(job("pdf"));
  assert.deepEqual(
    service.seen.map((call) => call.headers["x-request-id"]),
    ["req-81.render_1", undefined, undefined],
  );
  assert.equal(
    service.seen.some((call) => "injected" in call.headers),
    false,
  );
});

test("png and measure answers are checked page by page", async (t) => {
  const service = await stub(t, (req, res, body) => {
    const request = JSON.parse(body);
    if (request.kind === "png")
      return send(
        res,
        200,
        success(request, {
          pages: [
            {
              index: 0,
              scene: "intro",
              kind: "slide",
              pngBase64: PNG.toString("base64"),
              width: 960,
              height: 540,
            },
            {
              index: 1,
              scene: "gone",
              kind: "placeholder",
              pngBase64: PNG.toString("base64"),
              width: 960,
              height: 540,
            },
          ],
        }),
      );
    send(
      res,
      200,
      success(request, {
        diagnostics: [{ code: "L-201", scene: "intro" }],
      }),
    );
  });
  const { client: render } = client(service.url);
  const png = await render.run(job("png"));
  assert.equal(png.pages.length, 2);
  assert.ok(png.pages[1].png.equals(PNG));
  assert.equal(png.pages[1].kind, "placeholder");
  const measure = await render.run(job("measure"));
  assert.deepEqual(measure.diagnostics, [{ code: "L-201", scene: "intro" }]);
});

test("service statuses map to render job errors, retryable where a retry can help", async (t) => {
  let status = 200;
  let code = "x";
  const service = await stub(t, (req, res) => {
    if (req.url === "/elsewhere") return send(res, 200, {});
    if (status === 302) {
      res.writeHead(302, { location: "/elsewhere" });
      return res.end();
    }
    send(res, status, {
      error: "Service says <script>",
      code,
      retryable: true,
    });
  });
  const { client: render } = client(service.url);
  for (const [answer, code, mapped, retryable] of [
    [400, "render-failed", 500, false],
    [401, "render-unavailable", 503, false],
    [413, "render-failed", 500, false],
    [422, "render-failed", 422, false],
    [429, "capacity-exceeded", 429, true],
    [500, "render-failed", 500, true],
    [503, "render-unavailable", 503, true],
    [504, "render-timeout", 503, true],
    [302, "render-unavailable", 503, false],
    [201, "render-failed", 500, false],
  ]) {
    status = answer;
    await assert.rejects(
      render.run(job()),
      failsWith(code, mapped, retryable),
      String(answer),
    );
  }
  // The page failures the service names: neither is retried, whatever the body claims.
  status = 422;
  for (const [named, mapped] of [
    ["no-pages", "render-no-pages"],
    ["too-large", "render-too-large"],
    ["toString", "render-failed"],
    ["__proto__", "render-failed"],
  ]) {
    code = named;
    await assert.rejects(
      render.run(job()),
      failsWith(mapped, 422, false),
      named,
    );
  }
  // Only a 422 names a page failure.
  status = 500;
  code = "too-large";
  await assert.rejects(
    render.run(job()),
    failsWith("render-failed", 500, true),
  );
  // The largest grant the service takes is sent.
  status = 503;
  await assert.rejects(
    render.run(job("pdf", { grant: "g".repeat(8192) })),
    failsWith("render-unavailable", 503, true),
  );
  // The redirect was never followed: the token goes to the configured service only.
  assert.ok(!service.seen.some((call) => call.url === "/elsewhere"));
});

test("404 and 405 from the service are render-unavailable, never retried: the URL is wrong", async (t) => {
  let status = 404;
  const service = await stub(t, (req, res) =>
    send(res, status, {
      error: "Unknown path.",
      code: status === 404 ? "not-found" : "method-not-allowed",
      retryable: true,
    }),
  );
  const { client: render } = client(service.url);
  await assert.rejects(
    render.run(job()),
    failsWith("render-unavailable", 503, false),
  );
  status = 405;
  await assert.rejects(
    render.run(job()),
    failsWith("render-unavailable", 503, false),
  );
  assert.equal(service.seen.length, 2, "each job called the service once");
});

test("422 too-many-pages is render-too-many-pages, not retryable", async (t) => {
  const service = await stub(t, (req, res) =>
    send(res, 422, {
      error: "More than 30 pages.",
      code: "too-many-pages",
      retryable: true,
    }),
  );
  const { client: render } = client(service.url);
  await assert.rejects(
    render.run(job("png")),
    failsWith("render-too-many-pages", 422, false),
  );
});

test("a PNG answer of more than 30 pages is malformed; 30 are taken", async (t) => {
  let count = 31;
  const service = await stub(t, (req, res, body) => {
    const request = JSON.parse(body);
    send(
      res,
      200,
      success(request, {
        pages: Array.from({ length: count }, (_, index) => ({
          index,
          scene: `s-${index}`,
          kind: "slide",
          pngBase64: PNG.toString("base64"),
          width: 960,
          height: 540,
        })),
      }),
    );
  });
  const { client: render } = client(service.url);
  await assert.rejects(
    render.run(job("png")),
    failsWith("render-failed", 500, false),
  );
  count = 30;
  assert.equal((await render.run(job("png"))).pages.length, 30);
});

test("a socket reset before any answer is sent once more within the deadline", async (t) => {
  // The service closes the first connection as the request arrives, as a kept-alive socket
  // the service timed out at the same moment would: the job is sent again and succeeds.
  let resets = 1;
  const service = await stub(t, (req, res, body) => {
    if (resets > 0) {
      resets -= 1;
      return req.socket.destroy();
    }
    send(
      res,
      200,
      success(JSON.parse(body), {
        pdfBase64: PDF.toString("base64"),
        pageCount: 1,
      }),
    );
  });
  const { client: render } = client(service.url);
  const result = await render.run(job());
  assert.equal(result.pageCount, 1);
  assert.equal(service.seen.length, 2, "sent twice");

  // A second reset is render-unavailable (retryable), and only one resend is made.
  resets = 2;
  service.seen.length = 0;
  await assert.rejects(
    render.run(job()),
    failsWith("render-unavailable", 503, true),
  );
  assert.equal(service.seen.length, 2, "never a third send");

  // Both codes count, wherever Node puts them in the cause chain; other failures are not resent.
  for (const [code, sends] of [
    ["ECONNRESET", 2],
    ["UND_ERR_SOCKET", 2],
    ["ECONNREFUSED", 1],
    ["ENOTFOUND", 1],
  ]) {
    let calls = 0;
    const { client: fake } = client("http://127.0.0.1:9", {
      fetch: async () => {
        calls += 1;
        throw new TypeError("fetch failed", {
          cause: Object.assign(new Error("socket"), { code }),
        });
      },
    });
    await assert.rejects(
      fake.run(job()),
      failsWith("render-unavailable", 503, true),
      code,
    );
    assert.equal(calls, sends, code);
  }
});

test("malformed answers are render-failed and never partially trusted", async (t) => {
  let answer = () => "";
  const service = await stub(t, (req, res, body) =>
    send(res, 200, answer(JSON.parse(body))),
  );
  const { client: render } = client(service.url, { maxResponseBytes: 4096 });
  const pdf = (request, extra = {}) =>
    success(request, {
      pdfBase64: PDF.toString("base64"),
      pageCount: 1,
      ...extra,
    });
  for (const [name, make] of [
    ["not json", () => "<html>"],
    ["another job", (r) => pdf({ ...r, jobId: randomUUID() })],
    ["another version", (r) => ({ ...pdf(r), contractVersion: 2 })],
    ["not a pdf", (r) => pdf(r, { pdfBase64: PNG.toString("base64") })],
    ["not base64", (r) => pdf(r, { pdfBase64: "%%%%" })],
    ["no pages", (r) => pdf(r, { pageCount: 0 })],
    ["bad timings", (r) => pdf(r, { timings: { total: "x" } })],
    ["too large", (r) => pdf(r, { pdfBase64: "A".repeat(8000) })],
  ]) {
    answer = make;
    await assert.rejects(
      render.run(job()),
      failsWith("render-failed", 500, false),
      name,
    );
  }
  answer = (r) =>
    success(r, {
      pages: [
        {
          index: 1,
          scene: "s",
          kind: "slide",
          pngBase64: PNG.toString("base64"),
          width: 1,
          height: 1,
        },
      ],
    });
  await assert.rejects(
    render.run(job("png")),
    failsWith("render-failed", 500, false),
  );
});

test("the deadline, the caller's abort and an unreachable service end the call", async (t) => {
  const hung = [];
  const service = await stub(t, (req, res) => hung.push(res));
  t.after(() => hung.forEach((res) => res.destroy()));
  const { client: render, logs } = client(service.url, {
    transferMarginMs: 100,
  });
  const started = Date.now();
  await assert.rejects(
    render.run(job("pdf", { deadlineMs: 1000 })),
    failsWith("render-timeout", 503, true),
  );
  assert.ok(Date.now() - started < 4000, "cut near the deadline");

  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(
    render.run(job("pdf", { deadlineMs: 5000 }), {
      signal: controller.signal,
    }),
    failsWith("render-cancelled", 503, false),
  );

  // A port nothing listens on.
  const closed = await stub(t, () => {});
  const port = new URL(closed.url).port;
  await new Promise((resolve) => setImmediate(resolve));
  const unreachable = createRenderServiceClient({
    config: renderServiceConfigFrom({
      url: `http://127.0.0.1:${Number(port) === 1 ? 2 : 1}`,
      token: TOKEN,
    }),
  });
  await assert.rejects(
    unreachable.run(job()),
    failsWith("render-unavailable", 503, true),
  );
  assert.ok(!JSON.stringify(logs).includes(TOKEN));
});

test("an invalid job is refused before any call", async (t) => {
  const service = await stub(t, (req, res) => send(res, 500, {}));
  const { client: render } = client(service.url);
  for (const bad of [
    { jobId: "x" },
    { kind: "svg" },
    { origin: "https://atlas.example.test/path" },
    { pageUrl: "https://elsewhere.test/print" },
    { pageUrl: "//elsewhere.test/print" },
    { pageUrl: "/print\nHost: x" },
    { grant: "" },
    { grant: "a b" },
    // The service refuses a grant over 8192 characters; never sent.
    { grant: "g".repeat(8193) },
    { width: 10 },
    { deadlineMs: 600_000 },
  ])
    await assert.rejects(
      render.run(job("pdf", bad)),
      failsWith("invalid-request", 400, false),
      JSON.stringify(bad),
    );
  assert.equal(service.seen.length, 0);
});

test("health reads the service's own answer and never sends the token", async (t) => {
  let ready = true;
  const service = await stub(t, (req, res) =>
    send(res, ready ? 200 : 503, {
      ok: true,
      ready,
      rendererVersion: "atlas-render/1.0.0",
    }),
  );
  const { client: render } = client(service.url);
  assert.deepEqual(await render.health(), {
    ok: true,
    ready: true,
    rendererVersion: "atlas-render/1.0.0",
  });
  ready = false;
  assert.equal((await render.health()).ready, false);
  assert.equal(service.seen[0].url, "/healthz");
  assert.equal(service.seen[0].headers.authorization, undefined);
});

test("DG-419: every render-unavailable names the precondition that failed, never a value", async (t) => {
  let status = 503;
  const service = await stub(t, (req, res) => {
    if (status === 302) {
      res.writeHead(302, { location: "/elsewhere" });
      return res.end();
    }
    send(res, status, { error: "x", code: "x", retryable: true });
  });
  const { client: render, logs } = client(service.url);
  for (const [answer, reason] of [
    [503, "browser-unavailable"],
    [401, "token-rejected"],
    [404, "wrong-endpoint"],
    [405, "wrong-endpoint"],
    [302, "wrong-endpoint"],
  ]) {
    status = answer;
    await assert.rejects(render.run(job()), (error) => {
      assert.equal(error.code, "render-unavailable", String(answer));
      assert.equal(error.reason, reason, String(answer));
      assert.equal(renderReasonOf(error), reason);
      return true;
    });
  }
  // Failures that are not render-unavailable carry no reason.
  for (const answer of [400, 422, 429, 500, 504]) {
    status = answer;
    await assert.rejects(render.run(job()), (error) => {
      assert.equal(error.reason, undefined, String(answer));
      return true;
    });
  }
  // No answer at all (refused, unknown host, a second reset): unreachable.
  for (const code of ["ECONNREFUSED", "ENOTFOUND", "ECONNRESET"]) {
    const { client: fake } = client("http://127.0.0.1:9", {
      fetch: async () => {
        throw new TypeError("fetch failed", {
          cause: Object.assign(new Error("socket"), { code }),
        });
      },
    });
    await assert.rejects(fake.run(job()), (error) => {
      assert.equal(error.reason, "unreachable", code);
      // The request-failed log entry carries it, beside the system code.
      const chain = errorChain(error);
      assert.equal(chain[0].reason, "unreachable");
      assert.ok(chain.some((link) => link.code === code));
      return true;
    });
  }
  // The caller's abort.
  const hung = [];
  const slow = await stub(t, (req, res) => hung.push(res));
  t.after(() => hung.forEach((res) => res.destroy()));
  const { client: waiting } = client(slow.url);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(
    waiting.run(job("pdf", { deadlineMs: 5000 }), {
      signal: controller.signal,
    }),
    (error) =>
      error.code === "render-cancelled" && error.reason === "cancelled",
  );
  // A reason outside the fixed list is dropped, in the error and in the log chain.
  const forged = new RenderJobError("render-unavailable", 503, {
    reason: "http://render.internal:8080",
  });
  assert.equal(forged.reason, undefined);
  assert.equal(
    errorChain(Object.assign(new Error("x"), { reason: "secret-token" }))[0]
      .reason,
    undefined,
  );
  assert.ok(!JSON.stringify(logs).includes(TOKEN));
});

test("DG-419: composition's render status maps to the refusal's reason", () => {
  // The same statuses composition reports (see the composition test above).
  assert.equal(
    reasonForRenderStatus(composeManagedServices({}).status.render),
    "not-configured",
  );
  assert.equal(
    reasonForRenderStatus(
      composeManagedServices({
        services: {
          renderService: { url: "http://render.internal:8080", token: TOKEN },
        },
      }).status.render,
    ),
    "keys-required",
  );
  // A token read from a file with its trailing newline is invalid on the web side, while the
  // render service (services/render/start.mjs, length only) starts with it.
  assert.equal(
    reasonForRenderStatus(
      composeManagedServices({
        services: {
          renderService: {
            url: "http://render.internal:8080",
            token: `${TOKEN}\n`,
          },
        },
      }).status.render,
    ),
    "config-invalid",
  );
  assert.equal(
    reasonForRenderStatus(
      composeManagedServices({
        services: {
          renderService: {
            url: "http://render.internal:8080/v1",
            token: TOKEN,
          },
        },
      }).status.render,
    ),
    "config-invalid",
  );
  assert.ok(RENDER_UNAVAILABLE_REASONS.includes(reasonForRenderStatus("x")));
});
