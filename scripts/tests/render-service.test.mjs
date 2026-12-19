import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import dgram from "node:dgram";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { chromium } from "@playwright/test";
import {
  CHROMIUM_ARGS,
  createRenderService,
  forwardedRequestId,
  GRANT_HEADER,
  MAX_PNG_PAGES,
  parseJob,
  pdfPageCount,
  REQUEST_ID_PATTERN,
  startRenderServer,
} from "../../services/render/service.mjs";
import { REQUEST_ID_PATTERN as SERVER_REQUEST_ID_PATTERN } from "../../server/managed/request-id.mjs";

/**
 * DG-226 render service (protocol v1) against two local fixture servers on 127.0.0.1: the job
 * origin (port 5341) and a foreign origin (port 5342, plus a UDP listener on 5343 for STUN) that
 * must never receive anything.
 */
const ORIGIN_PORT = 5341;
const FOREIGN_PORT = 5342;
const UDP_PORT = 5343;
const ORIGIN = `http://127.0.0.1:${ORIGIN_PORT}`;
const FOREIGN = `http://127.0.0.1:${FOREIGN_PORT}`;
const TOKEN = "render-service-test-token-0123456789abcdef";
const GRANT = "grant.v1.opaque-test-value_0123456789";

const originRequests = [];
const foreignRequests = [];
let udpPackets = 0;
let udpServer;
const logs = [];
const launched = [];
// When set, the before() launch waits on it, so a test decides when a relaunch finishes.
let relaunchGate = null;
let originServer;
let foreignServer;
let running;

function fixturePage({
  pages = 2,
  state = "ready",
  delayMs = 0,
  measure = true,
  probes = false,
  noScene = false,
  figureNotes = "",
}) {
  const sections = Array.from(
    { length: pages },
    (_, i) =>
      `<section data-render-page="${i}"${noScene && i === pages - 1 ? "" : ` data-scene="s-${i}"`} data-render-kind="slide">` +
      `${i % 2 === 0 ? `<h1>Section ${i}</h1>` : ""}<h2>Scene ${i}</h2><p>Body ${i}</p></section>`,
  ).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>fixture</title>
<style>
@page { size: 960px 540px; margin: 0 }
html, body { margin: 0 }
[data-render-page] { width: 960px; height: 540px; box-sizing: border-box; padding: 40px;
  break-after: page; overflow: hidden; background: #fff; font-family: sans-serif }
</style>${
    probes
      ? `<script type="speculationrules">${JSON.stringify({
          prefetch: [{ source: "list", urls: [`${FOREIGN}/spec-prefetch`] }],
          prerender: [{ source: "list", urls: ["/prerendered"] }],
        })}</script>`
      : ""
  }</head><body>${sections}
<script>
(async () => {
  ${
    measure === "throw"
      ? `window.__atlasRender = { measure: async () => { throw new Error("no layout"); } };`
      : measure
        ? `window.__atlasRender = { measure: async () => ({ diagnostics: [{ code: "L-201", scene: "s-0",
    pages: document.querySelectorAll("[data-render-page]").length }] }) };`
        : ""
  }
  ${
    probes
      ? `const foreign = ${JSON.stringify(FOREIGN)};
  const img = new Image();
  const imgDone = new Promise((r) => { img.onload = img.onerror = r; });
  img.src = foreign + "/pixel.png";
  document.body.append(img);
  await Promise.allSettled([
    fetch(foreign + "/steal?x=1"),
    fetch(foreign + "/no-cors", { mode: "no-cors" }),
    fetch("/api/data"),
    fetch("/redirect-out"),
    fetch("/api/write", { method: "POST", body: "x" }),
    navigator.sendBeacon ? Promise.resolve(navigator.sendBeacon(foreign + "/beacon", "x")) : null,
    new Promise((r) => { const ws = new WebSocket("ws://127.0.0.1:${FOREIGN_PORT}/ws"); ws.onerror = ws.onclose = r; setTimeout(r, 2000); }),
    new Promise((r) => { const ws = new WebSocket("ws://127.0.0.1:${ORIGIN_PORT}/ws"); ws.onerror = ws.onclose = r; setTimeout(r, 2000); }),
    (async () => {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${UDP_PORT}" }] });
      pc.createDataChannel("probe");
      const gathered = new Promise((r) => {
        pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === "complete") r(); };
        setTimeout(r, 2500);
      });
      await pc.setLocalDescription(await pc.createOffer());
      await gathered;
      pc.close();
    })(),
    new Promise((r) => setTimeout(r, 2500)),
    imgDone,
  ]);
  alert("dialog");`
      : ""
  }
  await document.fonts.ready;
  setTimeout(() => {
    ${state === "failed" ? `document.documentElement.dataset.renderError = "scene-load-failed";` : ""}
    ${figureNotes ? `document.documentElement.dataset.renderFigureNotes = ${JSON.stringify(figureNotes)};` : ""}
    ${state === "never" ? "" : `document.documentElement.dataset.renderState = ${JSON.stringify(state)};`}
  }, ${delayMs});
})();
</script></body></html>`;
}

function record(list, req) {
  list.push({
    method: req.method,
    url: req.url,
    headers: { ...req.headers },
  });
}

before(async () => {
  originServer = createServer((req, res) => {
    record(originRequests, req);
    const url = new URL(req.url, ORIGIN);
    if (url.pathname === "/redirect-out") {
      res.writeHead(302, { location: `${FOREIGN}/redirected` });
      return res.end();
    }
    if (url.pathname === "/api/data") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end("{}");
    }
    if (url.pathname === "/missing") {
      res.writeHead(404);
      return res.end();
    }
    if (url.pathname === "/page") {
      const html = fixturePage({
        pages: Number(url.searchParams.get("pages") ?? 2),
        state: url.searchParams.get("state") ?? "ready",
        delayMs: Number(url.searchParams.get("delay") ?? 0),
        measure:
          url.searchParams.get("measure") === "throw"
            ? "throw"
            : url.searchParams.get("measure") !== "0",
        probes: url.searchParams.get("probes") === "1",
        noScene: url.searchParams.get("noscene") === "1",
        figureNotes: url.searchParams.get("notes") ?? "",
      });
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(html);
    }
    res.writeHead(404);
    res.end();
  });
  foreignServer = createServer((req, res) => {
    record(foreignRequests, req);
    res.writeHead(200, { "access-control-allow-origin": "*" });
    res.end("leak");
  });
  originServer.on("upgrade", (req, socket) => {
    record(originRequests, req);
    socket.destroy();
  });
  foreignServer.on("upgrade", (req, socket) => {
    record(foreignRequests, req);
    socket.destroy();
  });
  await new Promise((r) => originServer.listen(ORIGIN_PORT, "127.0.0.1", r));
  await new Promise((r) => foreignServer.listen(FOREIGN_PORT, "127.0.0.1", r));
  udpServer = dgram.createSocket("udp4");
  udpServer.on("message", () => {
    udpPackets += 1;
  });
  await new Promise((r) => udpServer.bind(UDP_PORT, "127.0.0.1", r));
  running = await startRenderServer({
    port: 0,
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    concurrency: 2,
    waitForBrowser: true,
    relaunchDelaysMs: [100],
    logger: (entry) => logs.push(entry),
    launch: async () => {
      if (relaunchGate) await relaunchGate;
      const browser = await chromium.launch({
        headless: true,
        args: [...CHROMIUM_ARGS],
      });
      launched.push(browser);
      return browser;
    },
  });
});

after(async () => {
  await running?.close();
  await new Promise((r) => originServer?.close(r));
  await new Promise((r) => foreignServer?.close(r));
  await new Promise((r) => (udpServer ? udpServer.close(r) : r()));
});

function job(overrides = {}) {
  return {
    contractVersion: 1,
    jobId: randomUUID(),
    kind: "png",
    origin: ORIGIN,
    pageUrl: "/page?pages=2",
    grant: GRANT,
    width: 960,
    deadlineMs: 20_000,
    ...overrides,
  };
}

async function post(
  body,
  { token = TOKEN, raw = null, type, server = running, requestId } = {},
) {
  const headers = {
    "content-type": type ?? "application/json",
  };
  if (requestId !== undefined) headers["x-request-id"] = requestId;
  if (token !== null) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${server.url}/v1/jobs`, {
    method: "POST",
    headers,
    body: raw ?? JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

function assertNoOpenContext() {
  assert.equal(running.service.status().openContexts, 0, "context closed");
  assert.equal(running.service.status().active, 0);
}

test("healthz answers ready with the renderer version and nothing else", async () => {
  const response = await fetch(`${running.url}/healthz`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), [
    "ok",
    "ready",
    "rendererVersion",
  ]);
  assert.equal(body.ok, true);
  assert.equal(body.ready, true);
  assert.match(body.rendererVersion, /^atlas-render\/1 chromium\/\d+\./);
});

test("the service keeps idle connections open longer than any client does", () => {
  // Node's 5 s default closes a socket the client (undici, 4 s idle) may be reusing under a
  // stalled event loop, which surfaces as `fetch failed` / ECONNRESET on the next job.
  assert.ok(running.server.keepAliveTimeout >= 60_000);
});

test("jobs without the bearer token, or with a wrong one, are 401", async () => {
  for (const token of [null, "wrong", `${TOKEN}x`, TOKEN.slice(0, -1)]) {
    const { status, body } = await post(job(), { token });
    assert.equal(status, 401);
    assert.deepEqual(body, {
      error: "A valid bearer token is required.",
      code: "unauthorized",
      retryable: false,
    });
  }
  assert.equal(originRequests.length, 0, "no page was loaded");
});

test("bad pageUrl, origin and fields are 400 before any page loads", async () => {
  const before = originRequests.length;
  for (const pageUrl of [
    "//127.0.0.1:5342/page",
    "http://127.0.0.1:5342/page",
    "page",
    "/\\127.0.0.1:5342/page",
    "/page\nx",
    "/page x",
    "",
    "/" + "a".repeat(2100),
  ]) {
    const { status, body } = await post(job({ pageUrl }));
    assert.equal(status, 400, pageUrl);
    assert.equal(body.code, "invalid-request");
  }
  for (const origin of [FOREIGN, `${ORIGIN}/`, "file:///etc", "javascript:x"]) {
    const { status } = await post(job({ origin }));
    assert.equal(status, 400, origin);
  }
  for (const overrides of [
    { kind: "thumbnail" },
    { jobId: "x" },
    { width: 100 },
    { width: 960.5 },
    { deadlineMs: 999_999 },
    { grant: "" },
    { grant: "a b" },
    { grant: "a\r\nx-other: 1" },
    { extra: true },
  ]) {
    const { status } = await post(job(overrides));
    assert.equal(status, 400, JSON.stringify(overrides));
  }
  const version = await post(job({ contractVersion: 2 }));
  assert.equal(version.status, 400);
  assert.equal(version.body.code, "unsupported-contract-version");
  const notJson = await post(null, { raw: "{" });
  assert.equal(notJson.body.code, "invalid-json");
  const wrongType = await post(job(), { type: "text/plain" });
  assert.equal(wrongType.status, 400);
  assert.equal(originRequests.length, before, "no page was loaded");
});

test("a body over 64 KiB is 413", async () => {
  const { status, body } = await post(null, {
    raw: JSON.stringify({ ...job(), pad: "x".repeat(70 * 1024) }),
  });
  assert.equal(status, 413);
  assert.equal(body.code, "body-too-large");
});

test("other methods and paths are refused", async () => {
  assert.equal((await fetch(`${running.url}/v1/jobs`)).status, 405);
  assert.equal(
    (await fetch(`${running.url}/healthz`, { method: "POST" })).status,
    405,
  );
  assert.equal((await fetch(`${running.url}/`)).status, 404);
});

test("only the job origin gets requests, each with the grant; other origins, redirects out, writes, sockets, speculation rules and STUN never leave", async () => {
  originRequests.length = 0;
  foreignRequests.length = 0;
  udpPackets = 0;
  const { status, body } = await post(
    job({ pageUrl: "/page?pages=1&probes=1" }),
  );
  assert.equal(status, 200, JSON.stringify(body));
  // Let a late speculation-rules prefetch or prerender land before checking.
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(foreignRequests, [], "the foreign origin saw nothing");
  assert.equal(udpPackets, 0, "no STUN packet left the browser");
  const paths = originRequests.map((r) => `${r.method} ${r.url}`);
  assert.ok(paths.includes("GET /page?pages=1&probes=1"), paths.join());
  assert.ok(paths.includes("GET /api/data"), paths.join());
  assert.ok(paths.includes("GET /redirect-out"), paths.join());
  assert.ok(
    !paths.includes("GET /ws"),
    "WebSockets are closed, also same-origin ones",
  );
  assert.ok(
    !paths.some((p) => p.startsWith("POST")),
    "unsafe methods never reach the origin",
  );
  for (const request of originRequests)
    assert.equal(request.headers[GRANT_HEADER], GRANT, request.url);
  assertNoOpenContext();
});

test("png: one picture per [data-render-page] at the job width", async () => {
  const { status, body } = await post(job({ pageUrl: "/page?pages=3" }));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.contractVersion, 1);
  assert.match(body.rendererVersion, /^atlas-render\/1 chromium\//);
  assert.equal(body.pages.length, 3);
  body.pages.forEach((page, i) => {
    assert.equal(page.index, i);
    assert.equal(page.scene, `s-${i}`);
    assert.equal(page.kind, "slide");
    assert.equal(page.width, 960);
    assert.equal(page.height, 540);
    const png = Buffer.from(page.pngBase64, "base64");
    assert.equal(png.subarray(1, 4).toString("latin1"), "PNG");
    assert.equal(png.readUInt32BE(16), 960);
  });
  for (const key of ["navigateMs", "readyMs", "renderMs", "totalMs"])
    assert.equal(typeof body.timings[key], "number", key);
  assertNoOpenContext();
});

test("pdf: one page per [data-render-page], tagged, with an outline", async () => {
  const jobId = randomUUID();
  const { status, body } = await post(
    job({ jobId, kind: "pdf", pageUrl: "/page?pages=3" }),
  );
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.jobId, jobId);
  const pdf = Buffer.from(body.pdfBase64, "base64");
  assert.equal(pdf.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.equal(body.pageCount, 3);
  assert.equal(pdfPageCount(pdf), 3);
  const text = pdf.toString("latin1");
  assert.match(text, /\/StructTreeRoot/, "tagged PDF");
  assert.match(text, /\/Outlines/, "document outline (bookmarks)");
  assertNoOpenContext();
});

test("measure: answers what window.__atlasRender.measure() returns", async () => {
  const { status, body } = await post(
    job({ kind: "measure", pageUrl: "/page?pages=3" }),
  );
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.diagnostics, [
    { code: "L-201", scene: "s-0", pages: 3 },
  ]);
  const missing = await post(
    job({ kind: "measure", pageUrl: "/page?pages=1&measure=0" }),
  );
  assert.equal(missing.status, 422);
  assert.equal(missing.body.code, "measure-unavailable");
  assertNoOpenContext();
});

test("a page that reports failed is 422 with its reason", async () => {
  const { status, body } = await post(job({ pageUrl: "/page?state=failed" }));
  assert.equal(status, 422);
  assert.deepEqual(body, {
    error: "The page reported: scene-load-failed",
    code: "page-failed",
    retryable: false,
  });
  const notFound = await post(job({ pageUrl: "/missing" }));
  assert.equal(notFound.status, 422);
  assert.equal(notFound.body.code, "page-load-failed");
  assertNoOpenContext();
});

test("png: no render pages is 422 no-pages, more than the cap is 422 too-many-pages", async () => {
  assert.equal(MAX_PNG_PAGES, 30, "the job contract's MAX_RENDER_PAGES");
  const none = await post(job({ pageUrl: "/page?pages=0" }));
  assert.equal(none.status, 422);
  assert.deepEqual(none.body, {
    error: "The page has no [data-render-page] element.",
    code: "no-pages",
    retryable: false,
  });
  const many = await post(job({ pageUrl: `/page?pages=${MAX_PNG_PAGES + 1}` }));
  assert.equal(many.status, 422);
  assert.equal(many.body.code, "too-many-pages");
  const atCap = await post(job({ pageUrl: `/page?pages=${MAX_PNG_PAGES}` }));
  assert.equal(atCap.status, 200);
  assert.equal(atCap.body.pages.length, MAX_PNG_PAGES);
  assertNoOpenContext();
});

test("png: a render page without data-scene is 422 page-failed", async () => {
  const { status, body } = await post(
    job({ pageUrl: "/page?pages=2&noscene=1" }),
  );
  assert.equal(status, 422);
  assert.deepEqual(body, {
    error:
      "A render page lacks a valid data-render-page, data-scene or data-render-kind.",
    code: "page-failed",
    retryable: false,
  });
  assertNoOpenContext();
});

test("a main document redirected off the origin is 422 page-load-failed, not a retryable 500", async () => {
  foreignRequests.length = 0;
  const { status, body } = await post(job({ pageUrl: "/redirect-out" }));
  assert.equal(status, 422);
  assert.deepEqual(body, {
    error: "The page did not load.",
    code: "page-load-failed",
    retryable: false,
  });
  assert.deepEqual(foreignRequests, [], "the redirect target saw nothing");
  assertNoOpenContext();
});

test("a measure() that throws is 422 measure-unavailable, not a retryable 500", async () => {
  const { status, body } = await post(
    job({ kind: "measure", pageUrl: "/page?pages=1&measure=throw" }),
  );
  assert.equal(status, 422);
  assert.equal(body.code, "measure-unavailable");
  assert.equal(body.retryable, false);
  assertNoOpenContext();
});

test("an answer over the size cap is 422 too-large", async () => {
  const small = await startRenderServer({
    port: 0,
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    waitForBrowser: true,
    maxAnswerBytes: 4 * 1024,
    logger: () => {},
    launch: () => chromium.launch({ headless: true, args: [...CHROMIUM_ARGS] }),
  });
  try {
    for (const kind of ["png", "pdf"]) {
      const { status, body } = await post(
        job({ kind, pageUrl: "/page?pages=20" }),
        { server: small },
      );
      assert.equal(status, 422, kind);
      assert.equal(body.code, "too-large", kind);
      assert.equal(body.retryable, false, kind);
    }
    const fits = await post(job({ kind: "measure" }), { server: small });
    assert.equal(fits.status, 200);
    assert.equal(small.service.status().openContexts, 0);
  } finally {
    await small.close();
  }
});

test("a client that hangs up mid-render frees its slot and closes its context", async () => {
  const jobId = randomUUID();
  const controller = new AbortController();
  const call = fetch(`${running.url}/v1/jobs`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(job({ jobId, pageUrl: "/page?state=never" })),
    signal: controller.signal,
  }).catch((error) => error);
  let deadline = Date.now() + 5_000;
  while (running.service.status().openContexts < 1 && Date.now() < deadline)
    await new Promise((r) => setTimeout(r, 20));
  assert.equal(running.service.status().active, 1);
  controller.abort();
  assert.equal((await call).name, "AbortError");
  deadline = Date.now() + 5_000;
  while (
    (running.service.status().active > 0 ||
      running.service.status().openContexts > 0) &&
    Date.now() < deadline
  )
    await new Promise((r) => setTimeout(r, 20));
  assertNoOpenContext();
  const entry = logs.find((e) => e.event === "render-job" && e.jobId === jobId);
  assert.equal(entry?.status, 499);
  assert.equal(entry?.code, "client-closed");
});

test("DG-476: one log line per figure whose style frame failed, known words only", async () => {
  const notes = JSON.stringify([
    {
      figure: "doc-1",
      style: "pencil",
      reason: "draw-failed",
      text: "page text",
    },
    { figure: "doc-2", style: "walls", reason: "over-50MB" },
    { figure: "doc 3", style: "dots", reason: "draw-failed" },
  ]);
  const body = job({
    pageUrl: `/page?pages=1&notes=${encodeURIComponent(notes)}`,
  });
  const { status } = await post(body);
  assert.equal(status, 200);
  const logged = logs.filter(
    (e) => e.event === "figure-style-note" && e.jobId === body.jobId,
  );
  assert.deepEqual(logged, [
    {
      event: "figure-style-note",
      jobId: body.jobId,
      figure: "doc-1",
      style: "pencil",
      reason: "draw-failed",
    },
    {
      event: "figure-style-note",
      jobId: body.jobId,
      figure: "doc-2",
      style: "walls",
      reason: "over-50MB",
    },
  ]);
  assertNoOpenContext();
});

test("a page that never gets ready is 504 at the deadline", async () => {
  const started = Date.now();
  const { status, body } = await post(
    job({ pageUrl: "/page?state=never", deadlineMs: 1_500 }),
  );
  assert.equal(status, 504);
  assert.deepEqual(body, {
    error: "The job passed its deadline.",
    code: "render-timeout",
    retryable: true,
  });
  assert.ok(Date.now() - started < 5_000);
  assertNoOpenContext();
});

test("beyond the fixed concurrency a job is 429 busy", async () => {
  const slow = () => post(job({ pageUrl: "/page?pages=1&delay=1500" }));
  const first = slow();
  const second = slow();
  const deadline = Date.now() + 5_000;
  while (running.service.status().active < 2 && Date.now() < deadline)
    await new Promise((r) => setTimeout(r, 20));
  assert.equal(running.service.status().active, 2);
  const third = await post(job());
  assert.equal(third.status, 429);
  assert.deepEqual(third.body, {
    error: "The render service is busy.",
    code: "busy",
    retryable: true,
  });
  assert.equal((await first).status, 200);
  assert.equal((await second).status, 200);
  assertNoOpenContext();
});

test("logs carry jobId, kind, status and ms, never the grant, page URL or content", () => {
  const jobs = logs.filter((entry) => entry.event === "render-job");
  assert.ok(jobs.length > 10);
  for (const entry of jobs)
    for (const key of Object.keys(entry))
      assert.ok(
        [
          "event",
          "jobId",
          "kind",
          "status",
          "code",
          "requestId",
          "ms",
        ].includes(key),
        key,
      );
  const text = JSON.stringify(logs);
  assert.ok(!text.includes(GRANT));
  assert.ok(!text.includes("/page"));
  assert.ok(!text.includes(TOKEN));
  assert.ok(!text.includes("scene-load-failed"));
});

test("the job line logs a forwarded X-Request-Id that matches the pattern and drops any other", async () => {
  // DG-81 step 1: one request is followed from the app into the render service by its ID.
  const valid = `req-${randomUUID()}`;
  const validJob = job();
  assert.equal(
    (await post(validJob, { token: "wrong", requestId: valid })).status,
    401,
  );
  const logged = logs.find(
    (e) => e.event === "render-job" && e.requestId === valid,
  );
  assert.equal(logged?.status, 401);
  for (const bad of ["-starts-with-dash", "x".repeat(65), "has space", "a/b"]) {
    const before = logs.length;
    assert.equal(
      (await post(job(), { token: "wrong", requestId: bad })).status,
      401,
    );
    const entry = logs.slice(before).find((e) => e.event === "render-job");
    assert.ok(entry, bad);
    assert.ok(!("requestId" in entry), bad);
    assert.ok(!JSON.stringify(logs).includes(bad), bad);
  }
  const before = logs.length;
  await post(job(), { token: "wrong" });
  const without = logs.slice(before).find((e) => e.event === "render-job");
  assert.ok(without && !("requestId" in without));
});

test("a crashed browser makes healthz 503 and jobs 503 until it is relaunched", async () => {
  const first = launched.at(-1);
  let releaseRelaunch;
  relaunchGate = new Promise((resolve) => {
    releaseRelaunch = resolve;
  });
  try {
    await first.close();
    const down = await fetch(`${running.url}/healthz`);
    assert.equal(down.status, 503);
    assert.deepEqual(await down.json(), {
      ok: false,
      ready: false,
      rendererVersion: running.service.rendererVersion(),
    });
    const refused = await post(job());
    assert.equal(refused.status, 503);
    assert.equal(refused.body.code, "browser-unavailable");
    assert.equal(refused.body.retryable, true);
  } finally {
    relaunchGate = null;
    releaseRelaunch();
  }
  const deadline = Date.now() + 15_000;
  while (!running.service.status().ready && Date.now() < deadline)
    await new Promise((r) => setTimeout(r, 50));
  assert.notEqual(launched.at(-1), first, "a new browser was launched");
  assert.equal((await fetch(`${running.url}/healthz`)).status, 200);
  const { status } = await post(job());
  assert.equal(status, 200);
  assertNoOpenContext();
});

test("parseJob keeps only origin + pageUrl as the target", () => {
  const origins = new Set([ORIGIN]);
  const parsed = parseJob(
    job({ pageUrl: "/#story/abc&print-pdf&render" }),
    origins,
  );
  assert.equal(parsed.target, `${ORIGIN}/#story/abc&print-pdf&render`);
  assert.equal(parsed.width, 960);
  const defaults = job();
  delete defaults.width;
  delete defaults.deadlineMs;
  const withDefaults = parseJob(defaults, origins);
  assert.equal(withDefaults.width, 960);
  assert.equal(withDefaults.deadlineMs, 60_000);
});

test("the request ID pattern is the web server's, copied", () => {
  // The service imports nothing from the Atlas server, so the pattern is a copy: keep it equal.
  assert.equal(REQUEST_ID_PATTERN.source, SERVER_REQUEST_ID_PATTERN.source);
  assert.equal(REQUEST_ID_PATTERN.flags, SERVER_REQUEST_ID_PATTERN.flags);
  assert.equal(forwardedRequestId("abc-1.2_3"), "abc-1.2_3");
  assert.equal(forwardedRequestId("a".repeat(64)), "a".repeat(64));
  for (const bad of [undefined, "", "a".repeat(65), ".x", "a b", ["a"], "ä"])
    assert.equal(forwardedRequestId(bad), null, String(bad));
});

test("the service takes the web server's token rule: 32 to 512 visible ASCII characters", () => {
  // DG-226 F8: the web server refuses ATLAS_RENDER_SERVICE_TOKEN outside this rule
  // (render-service-client.mjs); the service used to take any string of 32 characters or more.
  const service = (token) =>
    createRenderService({
      token,
      allowedOrigins: [ORIGIN],
      launch: () => Promise.reject(new Error("not launched")),
      logger: () => {},
    });
  for (const token of ["a".repeat(32), "~".repeat(512), "!".repeat(64)])
    assert.equal(
      typeof service(token).handle,
      "function",
      `${token.length} accepted`,
    );
  for (const [why, token] of [
    ["31 characters", "a".repeat(31)],
    ["513 characters", "a".repeat(513)],
    ["a space", `${"a".repeat(32)} b`],
    ["a tab", `${"a".repeat(32)}\tb`],
    ["a newline", `${"a".repeat(32)}\n`],
    ["non-ASCII", `${"a".repeat(32)}é`],
    ["not a string", 1e32],
  ])
    assert.throws(() => service(token), /token/, why);
});
