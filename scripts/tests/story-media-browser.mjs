/**
 * DG-290b browser proof of the four media scene adapters, on their harness
 * (tests/story-player/media-harness/: the adapters hosted by the real DG-289 controller and scene
 * runtime) served by a throwaway Vite server on 127.0.0.1:5320 that sends the hosted server's
 * real response headers (`initializeResponse`, so the hosted CSP applies). The outside pages live
 * on a local https server on port 5321 + the local testPortOffset with a throwaway self-signed certificate, under two host
 * names: `localhost` is the demo site, `127.0.0.1` the video host (two origins). link-info and the
 * image's content route are answered by the test (the server's guarded fetch refuses loopback
 * addresses, RS-26 study 7). Needs no database, no `pnpm dev`; writes only its evidence folder
 * (default `.local/review/story/DG-290b`, override with ATLAS_EVIDENCE) and, with ATLAS_UPDATE_BASELINES=1,
 * the committed baselines (tests/fixtures/story-player/media-baselines/).
 *
 * In Chromium it proves:
 * - the harness page carries the hosted CSP with `media-src 'self' https:` and nothing breaks;
 * - criterion 4: the excerpt's body is the DG-147 dialog's body for the same text, Internal mark
 *   included, and no reference is resolved;
 * - criterion 5 (route half): the picture is read from its revision's authorized route; a scene
 *   without `show` draws the placeholder and reads nothing;
 * - criterion 6: no frame and no request to the demo host before Start; Start frames the page
 *   sandboxed and without a referrer; link-info's `frameable: false` shows the fallback at once
 *   without contacting the site; a page that never loads falls back after 10 s; the scene id
 *   never changes; leaving removes the frame;
 * - criterion 7: no request leaves the page's origin except to the demo host and the video host;
 * - criterion 8: leaving a playing video stops it; Return shows Resume at the kept position and
 *   does not play; Resume plays from there; the chrome's Next (outside the player) leaves;
 * - criterion 10: in light and dark at 1280 and 390, the image (loading, ready), the excerpt
 *   (loading, ready), the video (ready: poster with Play), the demo (poster; ready: after Start
 *   and the frame's load) and the placeholder match the committed baselines. Demo and video
 *   have no load phase (nothing is read before a press), so they get no loading shot. Each shot
 *   also proves nothing in it is clipped or off the viewport (plus evidence shots of the demo fallback and video Resume).
 * - DG-449: the presenter's Next press frame (the harness's `previews=1`) shows content for every
 *   native kind when the thumbnail service has no picture, and a demo there is its poster card:
 *   title, site and an Atlas poster, with nothing to press.
 *
 * Run: node scripts/tests/story-media-browser.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { IDS } from "../../tests/fixtures/story-player/media-scenes.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_MEDIA_PORT ?? testPort(5320));
const outsidePort = Number(
  process.env.ATLAS_MEDIA_OUTSIDE_PORT ?? testPort(5321),
);
const out =
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.local/review/story/DG-290b/", import.meta.url));
const baselines = fileURLToPath(
  new URL(
    "../../tests/fixtures/story-player/media-baselines/",
    import.meta.url,
  ),
);
const updateBaselines = process.env.ATLAS_UPDATE_BASELINES === "1";
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await mkdir(baselines, { recursive: true });

const origin = `http://127.0.0.1:${port}`;
const demoOrigin = `https://localhost:${outsidePort}`;
const videoOrigin = `https://127.0.0.1:${outsidePort}`;
const harnessUrl = (query = "") =>
  `${origin}/tests/story-player/media-harness/index.html?demo=${encodeURIComponent(demoOrigin)}&video=${encodeURIComponent(videoOrigin)}${query}`;

const report = [];
const note = (line) => {
  report.push(line);
  console.log(`ok - ${line}`);
};

/**
 * DG-448: the demo scene's controls (its bar and the fallback's link) as drawn: each is the gray
 * plate (a fill) with no border and no visible ring, because the bar sits inside the scene's
 * bordered frame (`.claude/rules/ui-controls.md`).
 */
const demoControls = (scope) =>
  scope
    .locator(
      '[data-slot="demo-bar"] :is(a, button), [data-slot="media-scene-fallback"] a',
    )
    .evaluateAll((controls) =>
      controls.map((control) => {
        const style = getComputedStyle(control);
        const clear = (colour) =>
          colour === "transparent" || /rgba\(.*,\s*0\)$/.test(colour);
        return {
          slot: control.getAttribute("data-slot"),
          border:
            style.borderTopStyle !== "none" &&
            parseFloat(style.borderTopWidth) > 0 &&
            !clear(style.borderTopColor),
          ring:
            style.boxShadow !== "none" &&
            (style.boxShadow.match(/rgba?\([^)]*\)/g) ?? []).some(
              (colour) => !clear(colour),
            ),
          plate: !clear(style.backgroundColor),
        };
      }),
    );
const assertQuietControls = async (scope, slots, where) => {
  const controls = await demoControls(scope);
  assert.deepEqual(
    controls.map((control) => control.slot),
    slots,
    `${where}: the controls`,
  );
  for (const control of controls)
    assert.deepEqual(
      { border: control.border, ring: control.ring, plate: control.plate },
      { border: false, ring: false, plate: true },
      `${where}: ${control.slot} is the gray plate without a border`,
    );
};

// ── Outside assets: a certificate, a picture, a clip with a visible clock ─────────────────

const work = await mkdtemp(join(tmpdir(), "atlas-dg290b-"));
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

const browser = await chromium.launch();

/** A fixed picture: three boxes in a row (the image scene and the video poster). */
async function makePicture() {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await page.setContent(
    `<body style="margin:0;display:flex;gap:24px;align-items:center;justify-content:center;height:100vh;background:#e8eef4">
      ${[0, 1, 2].map(() => '<div style="width:140px;height:140px;border:6px solid #33475b;border-radius:16px;background:#fff"></div>').join("")}
    </body>`,
  );
  const png = await page.screenshot();
  await page.close();
  return png;
}

/** A clip of about 8 s with a running clock, recorded by Chromium (webm). */
async function makeClip() {
  const context = await browser.newContext({
    viewport: { width: 640, height: 360 },
    recordVideo: { dir: work, size: { width: 640, height: 360 } },
  });
  const page = await context.newPage();
  await page.setContent(
    `<body style="margin:0;display:grid;place-items:center;height:100vh;font:64px sans-serif;background:#223">
      <span id="t" style="color:#fff">0.0</span>
      <script>const s=performance.now();(function f(){t.textContent=((performance.now()-s)/1000).toFixed(1);requestAnimationFrame(f)})()</script>
    </body>`,
  );
  await page.waitForTimeout(8000);
  const video = page.video();
  await context.close();
  return readFile(await video.path());
}

const picture = await makePicture();
const clip = await makeClip();
const captions =
  "WEBVTT\n\n00:00.000 --> 00:08.000\nThe checkout in three steps.\n";

// ── The outside server ────────────────────────────────────────────────────────────────────

/** Every request the outside server saw: host, path and the Referer it carried. */
const outsideSeen = [];
const hanging = new Set();
const outside = createServer(
  {
    key: await readFile(join(work, "key.pem")),
    cert: await readFile(join(work, "cert.pem")),
  },
  (req, res) => {
    const path = new URL(req.url, "https://x").pathname;
    outsideSeen.push({
      host: req.headers.host,
      path,
      referer: req.headers.referer ?? null,
    });
    if (path === "/never") {
      hanging.add(res);
      return;
    }
    if (path === "/demo") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        "<!doctype html><title>Demo</title><body style='font:24px sans-serif'><h1>Demo page</h1><p id='referrer'></p><script>referrer.textContent='referrer:'+document.referrer</script></body>",
      );
      return;
    }
    if (path === "/refuse") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "X-Frame-Options": "DENY",
      });
      res.end("<!doctype html><h1>Refusing page</h1>");
      return;
    }
    if (path === "/poster.png") {
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(picture);
      return;
    }
    if (path === "/captions.vtt") {
      res.writeHead(200, {
        "Content-Type": "text/vtt",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(captions);
      return;
    }
    if (path === "/clip.webm" || path === "/plain.webm") {
      // `/plain.webm` is a site that sends no CORS headers: captions cannot be read from it.
      const cors =
        path === "/clip.webm" ? { "Access-Control-Allow-Origin": "*" } : {};
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
      if (range) {
        const start = Number(range[1]);
        const end = range[2] ? Number(range[2]) : clip.length - 1;
        res.writeHead(206, {
          "Content-Type": "video/webm",
          ...cors,
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${start}-${end}/${clip.length}`,
          "Content-Length": end - start + 1,
        });
        res.end(clip.subarray(start, end + 1));
      } else {
        res.writeHead(200, {
          "Content-Type": "video/webm",
          ...cors,
          "Accept-Ranges": "bytes",
          "Content-Length": clip.length,
        });
        res.end(clip);
      }
      return;
    }
    res.writeHead(404);
    res.end();
  },
);
await new Promise((resolve) => outside.listen(outsidePort, resolve));

// ── The harness server, with the hosted response headers ──────────────────────────────────

const hostedHeaders = {
  name: "dg290b-hosted-headers",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      initializeResponse(req, res);
      next();
    });
  },
};
const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss(), hostedHeaders],
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/media-harness/index.html"],
  },
});
await server.listen();

// ── Pages ─────────────────────────────────────────────────────────────────────────────────

/**
 * A harness page with its errors and every request recorded. `hold: true` never answers the
 * picture's content route (the loading state).
 */
async function open({
  width = 1280,
  height = 720,
  theme = "light",
  hold = false,
  query = "",
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    ignoreHTTPSErrors: true,
  });
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  const linkInfoAsked = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  context.on("request", (request) =>
    requests.push({ url: request.url(), type: request.resourceType() }),
  );
  await page.route("**/api/v1/link-info?*", (route) => {
    const url = new URL(route.request().url()).searchParams.get("url");
    linkInfoAsked.push(url);
    const target = new URL(url);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        url,
        domain: target.hostname,
        title: null,
        frameable: target.pathname !== "/refuse",
      }),
    });
  });
  // No thumbnail service, as on a server without a render service (DG-449's previews).
  await page.route("**/api/v1/stories/*/thumbnail?*", (route) =>
    route.fulfill({ status: 503, body: "" }),
  );
  await page.route("**/api/v1/assets/*/content?*", (route) =>
    hold
      ? undefined
      : route.fulfill({ status: 200, contentType: "image/png", body: picture }),
  );
  const response = await page.goto(harnessUrl(`&theme=${theme}${query}`), {
    // A held picture never lets `load` fire.
    waitUntil: "domcontentloaded",
  });
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 60000 });
  return { context, page, errors, requests, linkInfoAsked, response };
}

const harness = (page, method, ...args) =>
  page.evaluate(
    ([method, args]) => window.mediaHarness[method](...args),
    [method, args],
  );
const jump = (page, key) => harness(page, "jump", key);
const sceneState = (page, key) =>
  page
    .locator(`[data-container="${key}"] [data-slot="scene-stage"]`)
    .getAttribute("data-state");

const outsideOf = (requests) =>
  requests.filter(
    (r) => !r.url.startsWith(origin) && !r.url.startsWith("data:"),
  );

// ── CSP, criterion 4 and 5 ────────────────────────────────────────────────────────────────

{
  const { context, page, errors, requests, response } = await open();
  const csp = response.headers()["content-security-policy"];
  assert.match(csp, /media-src 'self' https:/);
  assert.match(csp, /frame-src 'self' https:/);
  assert.match(csp, /script-src 'self';/);
  note("the harness runs under the hosted CSP (media-src 'self' https:)");

  // Criterion 5: the first scene is the picture, from its revision's route.
  await page.waitForSelector(
    '[data-container="picture"] [data-slot="scene-stage"][data-state="ready"]',
  );
  const imageRequests = requests.filter((r) => r.type === "image");
  assert.deepEqual(
    imageRequests.map((r) => r.url),
    [
      `${origin}/api/v1/assets/${IDS.imageAsset}/content?revisionId=${IDS.imageRevision}`,
    ],
  );
  const fit = await page
    .locator('[data-slot="image-scene-picture"]')
    .evaluate((img) => [img.naturalWidth > 0, getComputedStyle(img).objectFit]);
  assert.deepEqual(fit, [true, "contain"]);
  note("criterion 5: the picture comes from its revision's authorized route");

  const before = requests.length;
  await jump(page, "hidden");
  const hidden = page.locator('[data-container="hidden"]');
  await hidden.locator(".story-placeholder").waitFor();
  assert.equal(await hidden.textContent(), "Content unavailableAsk the owner.");
  assert.equal(requests.length, before, "a hidden scene reads nothing");
  note("scope 6: a scene without show draws the placeholder and reads nothing");

  // Criterion 4.
  await jump(page, "excerpt");
  const body = page.locator(
    '[data-container="excerpt"] [data-slot="excerpt-body"]',
  );
  await body.waitFor();
  await page.waitForTimeout(100);
  const normalize = (html) =>
    html.replace(
      /\s(id|aria-labelledby|aria-describedby|aria-controls)="[^"]*"/g,
      "",
    );
  const stageHtml = normalize(await body.innerHTML());
  const dialogHtml = normalize(await harness(page, "dialogExcerpt"));
  assert.equal(stageHtml, dialogHtml, "the excerpt is the dialog's body");
  assert.ok(stageHtml.includes('data-slot="document-internal-mark"'));
  assert.match(await body.innerText(), /Internal words about the rollout\./);
  assert.equal(
    await page
      .locator('[data-container="excerpt"] [data-slot="excerpt-attribution"]')
      .textContent(),
    "From Rollout guide",
  );
  const afterExcerpt = requests.slice(before).filter((r) => r.type === "fetch");
  assert.deepEqual(afterExcerpt, [], "no reference is resolved");
  note(
    "criterion 4: the excerpt equals the DG-147 dialog body, Internal mark kept, nothing resolved",
  );
  assert.deepEqual(outsideOf(requests), []);
  assert.deepEqual(errors, []);
  await context.close();
}

// ── Criterion 6 and 7: demo ───────────────────────────────────────────────────────────────

{
  const { context, page, errors, requests, linkInfoAsked } = await open();
  outsideSeen.length = 0;
  await jump(page, "demo");
  const demo = page.locator('[data-container="demo"]');
  await demo.locator('[data-slot="demo-start"]').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await demo.locator("iframe").count(), 0);
  assert.deepEqual(outsideOf(requests), [], "nothing before Start");
  assert.deepEqual(outsideSeen, []);
  assert.deepEqual(linkInfoAsked, []);
  note("criterion 6: no frame and no request before Start");
  await assertQuietControls(
    demo,
    ["demo-open-tab", "demo-leave"],
    "demo poster",
  );

  await demo.locator('[data-slot="demo-start"]').click();
  const frame = demo.locator('[data-slot="demo-frame"]');
  await frame.waitFor();
  assert.deepEqual(linkInfoAsked, [`${demoOrigin}/demo`]);
  assert.equal(
    await frame.getAttribute("sandbox"),
    "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox",
  );
  assert.equal(await frame.getAttribute("referrerpolicy"), "no-referrer");
  const inner = page.frameLocator('[data-slot="demo-frame"]');
  await inner.locator("h1").waitFor();
  assert.equal(await inner.locator("#referrer").textContent(), "referrer:");
  assert.deepEqual(
    outsideSeen.map((s) => [s.host, s.path, s.referer]),
    [[`localhost:${outsidePort}`, "/demo", null]],
  );
  assert.equal(await harness(page, "state").then((s) => s.node), "demo");
  note(
    "criterion 6: Start frames the page sandboxed with no referrer; the scene id stays demo",
  );
  await assertQuietControls(demo, ["demo-open-tab", "demo-leave"], "demo live");
  note(
    "DG-448: Open in a new tab and Leave demo are gray plates without a border, on the poster and while the demo runs",
  );

  // Leaving removes the frame; Leave demo goes on like Continue (owner decision 2026-11-06).
  await demo.locator('[data-slot="demo-leave"]').click();
  await page.waitForFunction(() => window.mediaHarness.state().node !== "demo");
  assert.equal(
    await harness(page, "state").then((s) => s.node),
    "demo-refused",
    "Leave demo goes to the next step",
  );
  assert.equal(await page.locator("iframe").count(), 0);
  note(
    "Leave demo goes on to the next step like Continue; the frame is removed",
  );

  outsideSeen.length = 0;
  const refused = page.locator('[data-container="demo-refused"]');
  // Its outside poster is ignored: the plain title-and-site card, nothing asked of the site.
  await refused.locator('[data-slot="demo-start"]').waitFor();
  assert.equal(await refused.locator("img").count(), 0);
  assert.equal(
    await refused.locator('[data-slot="demo-poster-site"]').textContent(),
    `localhost:${outsidePort}`,
  );
  note(
    "criterion 6: an outside demo poster is ignored; the card is the title and the site",
  );
  await refused.locator('[data-slot="demo-start"]').click();
  await refused.locator('[data-slot="media-scene-fallback"]').waitFor();
  assert.equal(await refused.locator("iframe").count(), 0);
  assert.deepEqual(outsideSeen, [], "the refusing site is never contacted");
  assert.match(await refused.innerText(), /This page cannot be shown here/);
  assert.match(
    await refused.innerText(),
    /The partner portal lists open requests\./,
  );
  assert.equal(
    await harness(page, "state").then((s) => s.node),
    "demo-refused",
  );
  // The fallback carries the one Open in a new tab; the bar keeps Leave demo.
  await assertQuietControls(
    refused,
    ["demo-leave", "demo-open-tab"],
    "demo fallback",
  );
  note(
    "criterion 6: link-info's frameable:false shows the fallback at once, the site is never contacted",
  );

  await jump(page, "demo-never");
  const never = page.locator('[data-container="demo-never"]');
  // A poster already in Atlas is shown, from Atlas's own authorized route.
  const atlasPoster = never.locator('[data-slot="demo-poster-image"]');
  await atlasPoster.waitFor();
  assert.equal(
    new URL(await atlasPoster.evaluate((img) => img.currentSrc || img.src))
      .origin,
    origin,
  );
  assert.ok(
    await atlasPoster.evaluate((img) => img.complete && img.naturalWidth > 0),
    "the Atlas poster loads",
  );
  note("criterion 6: a demo poster already in Atlas shows from Atlas's route");
  await never.locator('[data-slot="demo-start"]').click();
  await never.locator('[data-slot="demo-frame"]').waitFor();
  const started = Date.now();
  await never
    .locator('[data-slot="media-scene-fallback"]')
    .waitFor({ timeout: 15000 });
  const waited = Date.now() - started;
  assert.ok(waited >= 9000, `fell back after ${waited} ms`);
  assert.equal(await never.locator("iframe").count(), 0);
  assert.equal(await harness(page, "state").then((s) => s.node), "demo-never");
  note(
    `criterion 6: a page that never loads falls back after the 10 s timeout (${waited} ms)`,
  );

  const allowed = new Set([origin, demoOrigin]);
  const left = requests.filter((r) => !allowed.has(new URL(r.url).origin));
  assert.deepEqual(left, [], "criterion 7: only the demo host");
  note(
    "criterion 7 (demo): no request leaves the origin except to the demo host",
  );
  assert.deepEqual(
    errors.filter((e) => !/X-Frame-Options|Failed to load resource/.test(e)),
    [],
  );
  await context.close();
}

// ── Criterion 8 and 7: video ──────────────────────────────────────────────────────────────

async function videoToResume(page) {
  await jump(page, "video");
  const scene = page.locator('[data-container="video"]');
  await scene.locator('[data-slot="video-play"]').click();
  const video = scene.locator('[data-slot="video-player"]');
  await page.waitForFunction(
    () =>
      (document.querySelector('[data-slot="video-player"]')?.currentTime ?? 0) >
      2.2,
    null,
    { timeout: 20000 },
  );
  const playedTo = await video.evaluate((el) => el.currentTime);
  await harness(page, "explore", "video-detail");
  await page.waitForFunction(
    () => window.mediaHarness.state().node === "detail",
  );
  await harness(page, "back");
  await page.waitForFunction(
    () => window.mediaHarness.state().node === "video",
  );
  return { scene, playedTo };
}

{
  const { context, page, errors, requests } = await open();
  const { scene, playedTo } = await videoToResume(page);
  assert.equal(await page.locator("video").count(), 0, "the player is gone");
  const resume = scene.locator('[data-slot="video-resume"]');
  await resume.waitFor();
  const label = await resume.textContent();
  const whole = Math.floor(playedTo);
  assert.equal(label, `Resume at 0:0${whole}`);
  await page.waitForTimeout(500);
  assert.equal(await page.locator("video").count(), 0, "Return never plays");
  note(
    `criterion 8: leaving stops the video; Return shows "${label}" and does not play`,
  );

  await resume.click();
  await page.waitForFunction(
    () => !document.querySelector('[data-slot="video-player"]')?.paused,
  );
  const from = await scene
    .locator('[data-slot="video-player"]')
    .evaluate((el) => el.currentTime);
  assert.ok(from >= whole - 0.5, `Resume plays from ${from}`);
  note(`criterion 8: Resume plays from ${from.toFixed(1)} s`);

  // Captions toggle; the chrome's Next sits outside the player and leaves.
  const captions = scene.locator('[data-slot="video-captions"]');
  await captions.click();
  assert.equal(await captions.getAttribute("aria-pressed"), "true");
  await page.waitForFunction(() => {
    const track = document.querySelector('[data-slot="video-player"]')
      ?.textTracks[0];
    return track?.mode === "showing" && (track.cues?.length ?? 0) > 0;
  });
  note("criterion 8: the caption track from the video host loads and shows");
  await page.locator('[data-slot="chrome-next"]').focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => window.mediaHarness.state().node !== "video",
  );
  assert.equal(await page.locator("video").count(), 0);
  note(
    "criterion 8: the chrome's Next, outside the player, leaves the video by keyboard",
  );

  const allowed = new Set([origin, videoOrigin]);
  const left = requests.filter((r) => !allowed.has(new URL(r.url).origin));
  assert.deepEqual(left, [], "criterion 7: only the video host");
  note(
    "criterion 7 (video): no request leaves the origin except to the video host",
  );
  assert.deepEqual(errors, []);
  await context.close();
}

// ── Captions a site does not let Atlas read (owner decision 2026-11-06) ────────────────────

for (const author of [false, true]) {
  const { context, page, errors } = await open({
    query: `&plainVideo=1${author ? "&author=1" : ""}`,
  });
  await jump(page, "video");
  const scene = page.locator('[data-container="video"]');
  await scene.locator('[data-slot="video-play"]').click();
  // The CORS read fails; the video plays again without `crossorigin` and without captions.
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-slot="video-player"]');
      return (
        el &&
        !el.hasAttribute("crossorigin") &&
        !el.paused &&
        el.currentTime > 0
      );
    },
    undefined,
    { timeout: 15000 },
  );
  assert.equal(await scene.locator("track").count(), 0);
  assert.equal(await scene.locator('[data-slot="video-captions"]').count(), 0);
  const notes = scene.locator('[data-slot="video-captions-note"]');
  assert.equal(await notes.count(), author ? 1 : 0);
  if (author)
    assert.match(await notes.textContent(), /does not let Atlas read them/);
  assert.equal(
    await page.evaluate(() => window.mediaHarness.view("video")),
    "playing",
  );
  assert.deepEqual(
    errors.filter(
      (e) => !/CORS|Access-Control|Failed to load resource/.test(e),
    ),
    [],
  );
  if (author)
    await writeFile(
      join(out, "video-captions-blocked.png"),
      await page.screenshot(),
    );
  await context.close();
}
note(
  "captions: a site without CORS still plays the video, without captions; only an author sees the note",
);

// ── DG-449: the presenter's Next press frame shows every native kind ───────────────────────

/**
 * What each Next press frame shows, as drawn: whether some layer over the frame's glyph-and-title
 * layer holds visible content (text, a loaded picture, an icon), whether a layer over it has a
 * fill that hides it, and whether that glyph-and-title layer then shows. A frame shows something
 * when a covering layer does, or when no covering layer hides the glyph and title (DG-449: an
 * empty filled layer over them was the empty grey box).
 */
const previewLooks = (page) =>
  page.locator('[data-slot="present-preview-next"]').evaluateAll((frames) =>
    frames.map((frame) => {
      const clear = (colour) =>
        colour === "transparent" || /rgba\(.*,\s*0\)$/.test(colour);
      const shows = (el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return false;
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.display === "none")
          return false;
        if (el instanceof HTMLImageElement)
          return el.complete && el.naturalWidth > 0;
        if (el instanceof SVGSVGElement) return true;
        return [...el.childNodes].some(
          (node) =>
            node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== "",
        );
      };
      const content = (layer) =>
        [layer, ...layer.querySelectorAll("*")].some(shows);
      const [under, ...over] = frame.children;
      const fills = (layer) =>
        [layer, ...layer.querySelectorAll("*")].some((el) => {
          const r = el.getBoundingClientRect();
          const box = frame.getBoundingClientRect();
          return (
            !clear(getComputedStyle(el).backgroundColor) &&
            r.width >= box.width - 2 &&
            r.height >= box.height - 2
          );
        });
      const kind = frame.parentElement.dataset.kind;
      const covered = over.some(content);
      const hidden = over.some(fills);
      return {
        scene: frame.dataset.scene,
        kind,
        visible: covered || (!hidden && content(under)),
        controls: frame.querySelectorAll("a, button, iframe, video").length,
      };
    }),
  );

for (const theme of ["light", "dark"]) {
  const { context, page, errors } = await open({
    theme,
    query: "&previews=1",
  });
  await page.waitForFunction(
    () =>
      document.querySelectorAll('[data-slot="present-preview-next"]').length >
        0 &&
      !document.querySelector(
        '[data-preview-state="loading"], [data-slot="explore-scene-picture"]:not([data-thumbnail="failed"])',
      ),
    null,
    { timeout: 30000 },
  );
  await page.waitForTimeout(250);
  const looks = await previewLooks(page);
  assert.deepEqual(
    [...new Set(looks.map((look) => look.kind))].sort(),
    [
      "demo",
      "diagram",
      "document-excerpt",
      "illustration",
      "image",
      "slide",
      "video",
    ],
    `${theme}: every native kind has a Next press frame`,
  );
  for (const look of looks)
    assert.ok(
      look.visible,
      `${theme}: the Next press frame of ${look.scene} (${look.kind}) shows content, not an empty box: ${JSON.stringify(look)}`,
    );
  // A demo is its poster card: title and the site it opens, nothing to press, no frame.
  const host = new URL(demoOrigin).host;
  for (const [scene, title] of [
    ["demo", "Live dashboard"],
    ["demo-refused", "Partner portal"],
    ["demo-never", "Slow report"],
  ]) {
    const look = looks.find((candidate) => candidate.scene === scene);
    const frame = page.locator(
      `[data-slot="present-preview-next"][data-scene="${scene}"]`,
    );
    assert.equal(
      await frame.locator('[data-slot="demo-still"]').count(),
      1,
      `${theme}: ${scene}'s Next press is its poster card`,
    );
    assert.equal(
      (await frame.locator('[data-slot="demo-still"]').innerText())
        .replace(/\s+/g, " ")
        .trim(),
      `${title} ${host}`,
      `${theme}: ${scene}'s card`,
    );
    assert.equal(look.controls, 0, `${theme}: ${scene}'s card has no control`);
  }
  // The poster picture only when it is in Atlas (demo-refused's outside poster is never asked).
  const posters = await page
    .locator('[data-slot="demo-still-image"]')
    .evaluateAll((images) =>
      images.map((img) => ({
        scene: img.closest("[data-preview-of]").dataset.previewOf,
        loaded: img.complete && img.naturalWidth > 0,
      })),
    );
  assert.deepEqual(posters, [{ scene: "demo-never", loaded: true }]);
  assert.deepEqual(
    errors.filter((e) => !/Failed to load resource/.test(e)),
    [],
  );
  await writeFile(
    join(out, `next-press-previews-${theme}.png`),
    await page.screenshot({ animations: "disabled" }),
  );
  await context.close();
}
note(
  "DG-449: the presenter's Next press frame shows content for every native kind without a thumbnail service; a demo shows its poster card (title, site, an Atlas poster) with nothing to press",
);

// ── Criterion 10: screenshots against the baselines ───────────────────────────────────────

const diffPage = await browser.newPage();
/** Share of pixels that differ by more than a small step in any channel (in a canvas). */
async function difference(a, b) {
  return diffPage.evaluate(
    async ([a, b]) => {
      const load = (data) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = `data:image/png;base64,${data}`;
        });
      const [x, y] = await Promise.all([load(a), load(b)]);
      if (x.width !== y.width || x.height !== y.height) return 1;
      const pixels = (img) => {
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height).data;
      };
      const p = pixels(x);
      const q = pixels(y);
      let off = 0;
      for (let i = 0; i < p.length; i += 4)
        if (
          Math.abs(p[i] - q[i]) > 24 ||
          Math.abs(p[i + 1] - q[i + 1]) > 24 ||
          Math.abs(p[i + 2] - q[i + 2]) > 24
        )
          off++;
      return off / (p.length / 4);
    },
    [a.toString("base64"), b.toString("base64")],
  );
}

/** Every visible part of the stage and chrome lies inside the viewport and is not cut off. */
async function assertUnclipped(page, name) {
  const problems = await page.evaluate(() => {
    const out = [];
    const { innerWidth: w, innerHeight: h } = window;
    if (document.documentElement.scrollWidth > w)
      out.push("page scrolls sideways");
    const parts = document.querySelectorAll(
      'section:not([hidden]) [data-slot="scene-stage"] :is(h2, button, a, p, img, [data-slot]), #chrome button',
    );
    for (const el of parts) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.left < -1 || r.top < -1 || r.right > w + 1 || r.bottom > h + 1)
        out.push(
          `${el.tagName}[${el.getAttribute("data-slot") ?? ""}] off the viewport`,
        );
      if (
        (el.tagName === "BUTTON" ||
          el.tagName === "A" ||
          el.tagName === "H2") &&
        el.scrollWidth > el.clientWidth + 1
      )
        out.push(`${el.tagName}[${el.textContent}] clipped`);
    }
    return out;
  });
  assert.deepEqual(problems, [], `${name}: ${problems.join("; ")}`);
}

const baselineFailures = [];
async function shot(page, name, { baseline }) {
  await page.waitForTimeout(250);
  await assertUnclipped(page, name);
  const png = await page.screenshot({ animations: "disabled" });
  await writeFile(join(out, `${name}.png`), png);
  if (!baseline) return;
  const file = join(baselines, `${name}.png`);
  if (updateBaselines) {
    await writeFile(file, png);
    return;
  }
  const committed = await readFile(file).catch(() => null);
  if (!committed) {
    baselineFailures.push(`${name}: no baseline`);
    return;
  }
  const share = await difference(committed, png);
  if (share > 0.005)
    baselineFailures.push(
      `${name}: ${(share * 100).toFixed(2)}% of pixels differ`,
    );
}

for (const theme of ["light", "dark"])
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
  ]) {
    const tag = `${theme}-${width}`;
    {
      const { context, page } = await open({
        width,
        height,
        theme,
        hold: true,
        query: "&holdExcerpt=1",
      });
      await page.waitForSelector(
        '[data-slot="scene-stage"][data-state="loading"]',
      );
      await shot(page, `loading-${tag}`, { baseline: true });
      // The runtime awaits the held read, so the chrome's loading surface stays: no await here.
      await page.evaluate(() => {
        void window.mediaHarness.jump("excerpt");
      });
      await page.waitForSelector(
        '[data-container="excerpt"] [data-slot="scene-stage"][data-state="loading"]',
      );
      await shot(page, `excerpt-loading-${tag}`, { baseline: true });
      await context.close();
    }
    const { context, page, errors } = await open({ width, height, theme });
    await page.waitForSelector(
      '[data-container="picture"] [data-slot="scene-stage"][data-state="ready"]',
    );
    await shot(page, `ready-${tag}`, { baseline: true });
    await jump(page, "restricted");
    await page
      .locator('[data-container="restricted"] .story-placeholder')
      .waitFor();
    await shot(page, `placeholder-${tag}`, { baseline: true });
    await jump(page, "excerpt");
    await page
      .locator('[data-container="excerpt"] [data-slot="excerpt-body"]')
      .waitFor();
    await shot(page, `excerpt-ready-${tag}`, { baseline: true });
    await jump(page, "video");
    await page
      .locator('[data-container="video"] [data-slot="video-poster-image"]')
      .evaluate((img) => img.decode());
    await shot(page, `video-ready-${tag}`, { baseline: true });
    await jump(page, "demo");
    await page
      .locator('[data-container="demo"] [data-slot="demo-start"]')
      .waitFor();
    await shot(page, `demo-poster-${tag}`, { baseline: true });
    await page
      .locator('[data-container="demo"] [data-slot="demo-start"]')
      .click();
    await page
      .frameLocator('[data-slot="demo-frame"]')
      .locator("#referrer")
      .waitFor();
    await shot(page, `demo-ready-${tag}`, { baseline: true });
    await jump(page, "demo-refused");
    await page
      .locator('[data-container="demo-refused"] [data-slot="demo-start"]')
      .click();
    await page
      .locator(
        '[data-container="demo-refused"] [data-slot="media-scene-fallback"]',
      )
      .waitFor();
    await shot(page, `demo-fallback-${tag}`, { baseline: false });
    await videoToResume(page);
    await page
      .locator('[data-container="video"] [data-slot="video-resume"]')
      .waitFor();
    await shot(page, `video-resume-${tag}`, { baseline: false });
    assert.equal(await sceneState(page, "video"), "resume");
    assert.deepEqual(
      errors.filter((e) => !/X-Frame-Options|Failed to load resource/.test(e)),
      [],
    );
    await context.close();
  }
assert.deepEqual(baselineFailures, [], baselineFailures.join("\n"));
note(
  updateBaselines
    ? "criterion 10: baselines written (ATLAS_UPDATE_BASELINES=1)"
    : "criterion 10: image and excerpt loading and ready, video ready, demo poster and ready, and the placeholder match their baselines in light/dark at 1280/390, nothing clipped",
);

for (const res of hanging) res.destroy();
await browser.close();
await server.close();
await new Promise((resolve) => outside.close(resolve));
await rm(work, { recursive: true, force: true });
await writeFile(join(out, "report.txt"), `${report.join("\n")}\n`);
console.log(`\n${report.length} checks passed; evidence in ${out}`);
