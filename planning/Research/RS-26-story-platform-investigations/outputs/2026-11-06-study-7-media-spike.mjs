/**
 * RS-26 study 7 spike (research evidence; run by hand, not part of `pnpm check`): what does a
 * story scene need to show an outside https video and a live demo page in a sandboxed frame
 * under Atlas's shipped Content Security Policies, and do the demo-frame rules hold in a browser?
 *
 * One Node https server on 127.0.0.1 (port RS26_PROBE_PORT, default 5293, self-signed
 * certificate made at run time with openssl) answers on two origins:
 *   https://localhost:<port>   the Atlas side (host page, host script, "uploaded" video)
 *   https://127.0.0.1:<port>   the outside side (video, poster, demo page)
 * The host page carries the CSP read from `server/managed/http.mjs` (shipped), the same policy
 * with one added `media-src 'self' https:` (candidate), or, for the static slide render, the
 * policy read from `server/managed/presentation-render.mjs` (slide). The video is a short webm
 * recorded at run time by Playwright, so no binary is committed.
 *
 * The host script is a minimal demo adapter: the frame does not exist until a deliberate Start;
 * it is created with the link preview's sandbox (`FRAME_SANDBOX`) and no referrer; a page that
 * has not fired `load` after FALLBACK_MS (default 10000, the link preview's FRAME_TIMEOUT_MS) is
 * replaced by the static capture; Exit removes the frame and empties the video.
 *
 * Writes `results.json` and screenshots to RS26_PROBE_OUT (default the system temp folder).
 *   node planning/Research/RS-26-story-platform-investigations/outputs/2026-11-06-study-7-media-spike.mjs
 */
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { createServer, request as httpsRequest } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { frameableFrom } from "../../../../server/managed/link-info.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const port = Number(process.env.RS26_PROBE_PORT ?? 5293);
const out = process.env.RS26_PROBE_OUT ?? join(tmpdir(), "rs26-study-7");
await mkdir(out, { recursive: true });
const ATLAS = `https://localhost:${port}`;
const OUTSIDE = `https://127.0.0.1:${port}`;
const FALLBACK_MS = 10_000;

// --- Policies, read from the shipped source so the spike cannot drift from it -------------
const httpSource = await readFile(
  join(root, "server/managed/http.mjs"),
  "utf8",
);
const slideSource = await readFile(
  join(root, "server/managed/presentation-render.mjs"),
  "utf8",
);
const linkSource = await readFile(
  join(root, "src/links/link-preview-dialog.tsx"),
  "utf8",
);
const SHIPPED = /"Content-Security-Policy":\s*"([^"]+)"/.exec(httpSource)?.[1];
const SLIDE = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(
  slideSource,
)?.[1];
const SANDBOX = /FRAME_SANDBOX =\s*"([^"]+)"/.exec(linkSource)?.[1];
const TIMEOUT = Number(
  /FRAME_TIMEOUT_MS = ([\d_]+)/.exec(linkSource)?.[1].replaceAll("_", ""),
);
if (!SHIPPED || !SLIDE || !SANDBOX || TIMEOUT !== FALLBACK_MS) {
  throw new Error(
    "could not read the shipped CSP, slide CSP, sandbox or frame timeout",
  );
}
const CANDIDATE = SHIPPED.replace(
  "frame-src",
  "media-src 'self' https:; frame-src",
);
const POLICY = { shipped: SHIPPED, candidate: CANDIDATE };

// --- Run-time fixtures --------------------------------------------------------------------
const work = await mkdtemp(join(tmpdir(), "rs26-study-7-"));
execFileSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=localhost",
    "-addext",
    "subjectAltName=DNS:localhost,IP:127.0.0.1",
    "-keyout",
    join(work, "key.pem"),
    "-out",
    join(work, "cert.pem"),
  ],
  { stdio: "ignore" },
);

async function recordClip() {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 320, height: 180 },
    recordVideo: { dir: work, size: { width: 320, height: 180 } },
  });
  const page = await context.newPage();
  await page.setContent(
    `<body style="margin:0;background:#0b3d2e"><div id="b" style="width:60px;height:60px;background:#7fd1ae"></div>
     <script>let x=0;setInterval(()=>{x=(x+8)%260;b.style.transform='translateX('+x+'px)'},40)</script></body>`,
  );
  const shot = await page.screenshot({ type: "png" });
  await page.waitForTimeout(3000);
  await context.close();
  await browser.close();
  const file = (await readdir(work)).find((name) => name.endsWith(".webm"));
  return { clip: await readFile(join(work, file)), poster: shot };
}
// The poster and the demo's static capture: a screenshot of the clip's first frame.
const { clip, poster } = await recordClip();

const hostScript = String.raw`
const params = new URLSearchParams(location.search);
const FALLBACK_MS = Number(params.get("fallback") ?? ${FALLBACK_MS});
const SANDBOX = ${JSON.stringify(SANDBOX)};
const t0 = performance.now();
const log = (window.__log = []);
const mark = (event, detail = {}) => log.push({ event, t: Math.round(performance.now() - t0), ...detail });
document.addEventListener("securitypolicyviolation", (e) =>
  mark("csp-violation", { directive: e.effectiveDirective, blocked: e.blockedURI }));
window.addEventListener("keydown", (e) => mark("host-key", { key: e.key }));
const stage = document.getElementById("stage");
const video = document.getElementById("video");
let frame = null, timer = null, startedAt = 0;
const state = (s, detail) => { stage.dataset.demo = s; mark("demo:" + s, detail); };
state("idle");
video.addEventListener("error", () => mark("video-error", { code: video.error && video.error.code }));
video.addEventListener("playing", () => mark("video-playing"));
function disposeFrame() {
  clearTimeout(timer); timer = null;
  if (frame) { frame.remove(); frame = null; }
}
window.__adapter = {
  startDemo() {
    if (frame) return;
    startedAt = performance.now();
    frame = document.createElement("iframe");
    frame.setAttribute("sandbox", SANDBOX);
    frame.referrerPolicy = "no-referrer";
    frame.title = "Live demo";
    frame.addEventListener("load", () => {
      if (stage.dataset.demo !== "loading") return;
      clearTimeout(timer);
      state("live", { after: Math.round(performance.now() - startedAt) });
    });
    timer = setTimeout(() => {
      if (stage.dataset.demo !== "loading") return;
      disposeFrame();
      state("fallback", { after: Math.round(performance.now() - startedAt) });
    }, FALLBACK_MS);
    frame.src = params.get("demo");
    document.getElementById("frame-host").append(frame);
    state("loading");
  },
  startVideo() {
    video.src = params.get("video");
    video.play().then(() => mark("video-play-resolved"), (e) => mark("video-play-rejected", { name: e.name }));
  },
  exitScene() {
    disposeFrame();
    video.pause();
    video.removeAttribute("src");
    video.load();
    state("disposed");
  },
};
`;

function hostPage() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Scene host</title>
<style>
body{margin:0;font:14px system-ui;background:#fff}
#stage{width:1280px;height:720px;position:relative;display:grid;grid-template-columns:1fr 1fr;gap:16px;padding:16px;box-sizing:border-box}
#frame-host iframe{width:100%;height:600px;border:1px solid #ccc}
#capture{display:none;width:100%;height:600px;image-rendering:pixelated}
#stage[data-demo=idle] #capture,#stage[data-demo=fallback] #capture{display:block}
video{width:100%}
</style></head><body>
<main id="stage" data-slot="spike-stage">
  <section><video id="video" muted playsinline preload="none" poster="${OUTSIDE}/media/poster.png"></video>
  <img id="poster-img" alt="" src="${OUTSIDE}/media/poster.png" width="64" height="64"></section>
  <section><div id="frame-host"></div><img id="capture" alt="Demo capture" src="${OUTSIDE}/media/poster.png"></section>
</main>
<script src="/host.js"></script></body></html>`;
}

function slidePage() {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${SLIDE}"><title>Slide</title></head><body>
<img id="poster-img" alt="" src="${OUTSIDE}/media/poster.png" width="64" height="64">
<video id="video" muted autoplay playsinline src="${OUTSIDE}/media/clip.webm" poster="${OUTSIDE}/media/poster.png"></video>
<iframe id="frame" src="${OUTSIDE}/demo?for=slide" title="Demo"></iframe>
</body></html>`;
}

const demoPage = `<!doctype html><html><head><meta charset="utf-8"><title>Demo</title></head>
<body style="margin:0;height:100vh;background:#eef;font:20px system-ui"><p>Live demo</p>
<script>
const id = Math.random().toString(36).slice(2);
setInterval(() => fetch("/demo/beat?id=" + id).catch(() => {}), 200);
window.addEventListener("keydown", (e) => fetch("/demo/key?k=" + encodeURIComponent(e.key)).catch(() => {}));
</script></body></html>`;

// --- Server ----------------------------------------------------------------------------------
const requests = [];
const server = createServer({
  key: await readFile(join(work, "key.pem")),
  cert: await readFile(join(work, "cert.pem")),
});
server.on("request", (req, res) => {
  const url = new URL(req.url, `https://${req.headers.host}`);
  const entry = {
    origin: `https://${req.headers.host}`,
    path: url.pathname,
    query: url.search,
    referer: req.headers.referer ?? null,
    at: Date.now(),
    aborted: false,
    sent: 0,
    closedAt: null,
  };
  requests.push(entry);
  res.on("close", () => {
    entry.aborted = !res.writableFinished;
    entry.closedAt = Date.now();
  });
  const send = (type, body, extra = {}) => {
    res.writeHead(200, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      ...extra,
    });
    res.end(body);
  };
  if (url.pathname === "/host") {
    return send("text/html", hostPage(), {
      "Content-Security-Policy": POLICY[url.searchParams.get("csp")],
      "Referrer-Policy": "no-referrer",
    });
  }
  if (url.pathname === "/slide") return send("text/html", slidePage());
  if (url.pathname === "/host.js") return send("text/javascript", hostScript);
  if (url.pathname === "/media/poster.png") return send("image/png", poster);
  if (url.pathname === "/media/clip.webm") {
    if (url.searchParams.get("slow") !== "1") return send("video/webm", clip);
    // Trickle the file so a dispose that does not cut the download would show as completed.
    res.writeHead(200, {
      "Content-Type": "video/webm",
      "Cache-Control": "no-store",
    });
    let offset = 0;
    const tick = setInterval(() => {
      if (res.destroyed) return clearInterval(tick);
      const next = Math.min(offset + Math.ceil(clip.length / 200), clip.length);
      res.write(clip.subarray(offset, next));
      offset = next;
      entry.sent = offset;
      if (offset >= clip.length) {
        clearInterval(tick);
        res.end();
      }
    }, 150);
    return undefined;
  }
  if (url.pathname === "/demo") {
    const extra =
      url.searchParams.get("xfo") === "deny"
        ? { "X-Frame-Options": "DENY" }
        : {};
    const delay = Number(url.searchParams.get("delay") ?? 0);
    const timer = setTimeout(() => {
      if (!res.destroyed) send("text/html", demoPage, extra);
    }, delay);
    res.on("close", () => clearTimeout(timer));
    return undefined;
  }
  if (url.pathname === "/demo/beat" || url.pathname === "/demo/key")
    return send("text/plain", "ok");
  res.writeHead(404).end();
  return undefined;
});
await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));

const count = (predicate) => requests.filter(predicate).length;
const beats = () => count((r) => r.path === "/demo/beat");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const browser = await chromium.launch();
const results = {
  policies: { shipped: SHIPPED, candidate: CANDIDATE, slide: SLIDE },
  sandbox: SANDBOX,
  clipBytes: clip.length,
};

async function open(path) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 1280, height: 720 },
  });
  const page = await context.newPage();
  const consoleLines = [];
  page.on("console", (m) => consoleLines.push(m.text()));
  page.on("pageerror", (e) => consoleLines.push(`pageerror: ${e.message}`));
  await page.goto(`${ATLAS}${path}`);
  return { context, page, consoleLines };
}
const log = (page) => page.evaluate(() => window.__log);
const videoState = (page) =>
  page.evaluate(() => {
    const v = document.getElementById("video");
    const img = document.getElementById("poster-img");
    return {
      currentTime: v.currentTime,
      paused: v.paused,
      readyState: v.readyState,
      networkState: v.networkState,
      error: v.error && v.error.code,
      posterImgLoaded: img.complete && img.naturalWidth > 0,
    };
  });

// 1. Video under each policy: outside https video, and an Atlas-served ("uploaded") video.
for (const [name, csp, source] of [
  ["shipped-outside", "shipped", `${OUTSIDE}/media/clip.webm`],
  ["shipped-uploaded", "shipped", `${ATLAS}/media/clip.webm`],
  ["candidate-outside", "candidate", `${OUTSIDE}/media/clip.webm`],
]) {
  const before = requests.length;
  const { context, page, consoleLines } = await open(
    `/host?csp=${csp}&video=${encodeURIComponent(source)}`,
  );
  await page.waitForFunction(
    () => document.getElementById("poster-img").complete,
  );
  await page.evaluate(() => window.__adapter.startVideo());
  await page.waitForTimeout(2500);
  results[`video:${name}`] = {
    state: await videoState(page),
    log: await log(page),
    clipRequests: requests
      .slice(before)
      .filter((r) => r.path === "/media/clip.webm").length,
    posterRequests: requests
      .slice(before)
      .filter((r) => r.path === "/media/poster.png").length,
    console: consoleLines.filter((l) =>
      /Content Security Policy|pageerror/.test(l),
    ),
  };
  await page.screenshot({ path: join(out, `video-${name}.png`) });
  await context.close();
}

// 2. Video dispose on scene exit: trickled outside video under the candidate policy, exited
//    while the download is still running.
{
  const source = `${OUTSIDE}/media/clip.webm?slow=1`;
  const { context, page } = await open(
    `/host?csp=candidate&video=${encodeURIComponent(source)}`,
  );
  await page.evaluate(() => window.__adapter.startVideo());
  // Exit mid-download: once a quarter of the trickled file has gone out.
  while ((requests.findLast((r) => r.query.includes("slow"))?.sent ?? 0) < clip.length / 4) {
    await wait(100);
  }
  const playingAt = await videoState(page);
  const sentAtExit = requests.findLast((r) => r.query.includes("slow"))?.sent ?? null;
  const exitedAt = Date.now();
  await page.evaluate(() => window.__adapter.exitScene());
  await wait(300);
  const afterExit = await videoState(page);
  await wait(1500);
  const slow = requests.filter((r) => r.path === "/media/clip.webm" && r.query.includes("slow"));
  results["video:dispose"] = {
    playingAt,
    afterExit,
    clipBytes: clip.length,
    sentAtExit,
    downloads: slow.map((r) => ({
      aborted: r.aborted,
      sent: r.sent,
      closedMsAfterExit: r.closedAt === null ? null : r.closedAt - exitedAt,
    })),
    requestsAfterExit: slow.filter((r) => r.at > exitedAt).length,
  };
  await context.close();
}

// 3. Static slide render: no script, so the page is read from outside.
{
  const before = requests.length;
  const { context, page, consoleLines } = await open("/slide");
  await page.waitForTimeout(2000);
  const seen = requests.slice(before);
  results["slide"] = {
    posterImgLoaded: await page.evaluate(() => {
      const img = document.getElementById("poster-img");
      return img.complete && img.naturalWidth > 0;
    }),
    video: await page.evaluate(() => {
      const v = document.getElementById("video");
      return {
        readyState: v.readyState,
        networkState: v.networkState,
        currentTime: v.currentTime,
      };
    }),
    clipRequests: seen.filter((r) => r.path === "/media/clip.webm").length,
    demoRequests: seen.filter((r) => r.path === "/demo").length,
    console: consoleLines.filter((l) => /Content Security Policy/.test(l)),
  };
  await page.screenshot({ path: join(out, "slide.png") });
  await context.close();
}

// 4. Demo frame lifecycle under the shipped policy.
async function demo(name, query, act) {
  const demoUrl = `${OUTSIDE}/demo?${query}`;
  const { context, page, consoleLines } = await open(
    `/host?csp=shipped&demo=${encodeURIComponent(demoUrl)}`,
  );
  await page.waitForTimeout(1000);
  const beforeStart = {
    frames: await page.locator("iframe").count(),
    demoRequests: count((r) => r.path === "/demo" && r.query === `?${query}`),
  };
  const startedAt = Date.now();
  await page.evaluate(() => window.__adapter.startDemo());
  const record = { beforeStart, ...(await act(page, startedAt)) };
  record.log = await log(page);
  record.console = consoleLines.filter((l) =>
    /Content Security Policy|pageerror|Refused/.test(l),
  );
  results[`demo:${name}`] = record;
  await context.close();
}

await demo("normal", "case=normal", async (page) => {
  await page.waitForFunction(
    () => document.getElementById("stage").dataset.demo === "live",
  );
  const frame = page.locator("iframe");
  const attrs = {
    sandbox: await frame.getAttribute("sandbox"),
    referrerpolicy: await frame.getAttribute("referrerpolicy"),
  };
  const demoRequest = requests.findLast(
    (r) => r.path === "/demo" && r.query === "?case=normal",
  );
  await page.waitForTimeout(1200);
  const beatsLive = beats();
  // Keys: with focus on the host, and after the presenter clicks into the live page.
  await page.keyboard.press("ArrowRight");
  const keysBefore = count((r) => r.path === "/demo/key");
  await page.frameLocator("iframe").locator("body").click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("PageDown");
  await page.waitForTimeout(500);
  const keysToFrame = count((r) => r.path === "/demo/key") - keysBefore;
  const hostKeys = (await log(page))
    .filter((e) => e.event === "host-key")
    .map((e) => e.key);
  await page.screenshot({ path: join(out, "demo-live.png") });
  await page.evaluate(() => window.__adapter.exitScene());
  const beatsAtExit = beats();
  await page.waitForTimeout(1500);
  return {
    attrs,
    refererSent: demoRequest?.referer ?? null,
    beatsWhileLive: beatsLive,
    hostKeys,
    keysToFrame,
    framesAfterExit: await page.locator("iframe").count(),
    beatsAfterExit: beats() - beatsAtExit,
  };
});

await demo("slow", "case=slow&delay=13000", async (page, startedAt) => {
  await page.waitForFunction(
    () => document.getElementById("stage").dataset.demo !== "loading",
    null,
    {
      timeout: 15_000,
    },
  );
  const fellBackAfter = Date.now() - startedAt;
  await page.screenshot({ path: join(out, "demo-fallback.png") });
  await page.waitForTimeout(4000);
  return {
    stage: await page.evaluate(
      () => document.getElementById("stage").dataset.demo,
    ),
    fellBackAfterMs: fellBackAfter,
    framesAfterFallback: await page.locator("iframe").count(),
    captureVisible: await page.locator("#capture").isVisible(),
    slowRequestAborted:
      requests.findLast((r) => r.query.includes("case=slow"))?.aborted ?? null,
    beatsAfterFallback: count(
      (r) => r.path === "/demo/beat" && r.at > startedAt,
    ),
  };
});

await demo("refused", "case=refused&xfo=deny", async (page, startedAt) => {
  await page.waitForTimeout(FALLBACK_MS + 1500);
  await page.screenshot({ path: join(out, "demo-refused.png") });
  return {
    stage: await page.evaluate(
      () => document.getElementById("stage").dataset.demo,
    ),
    framesStillShown: await page.locator("iframe").count(),
    beatsFromRefusedPage: count(
      (r) => r.path === "/demo/beat" && r.at > startedAt,
    ),
  };
});

// 5. What the link preview's server-side check predicts for the two demo pages.
const headersOf = (url) =>
  new Promise((resolve, reject) => {
    httpsRequest(url, { rejectUnauthorized: false }, (res) => {
      res.resume();
      resolve(res.headersDistinct);
    })
      .on("error", reject)
      .end();
  });
results.frameablePrediction = {
  normal: frameableFrom(await headersOf(`${OUTSIDE}/demo?case=predict`)),
  refused: frameableFrom(await headersOf(`${OUTSIDE}/demo?case=predict&xfo=deny`)),
};

await browser.close();
server.close();
await writeFile(join(out, "results.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
