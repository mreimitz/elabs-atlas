#!/usr/bin/env node
// RS-26 study 4: presenter/audience synchronization spike. Serves this folder on port 5294 and
// drives a presenter page and an audience window in Chromium for each channel (bc, pm, st).
//   node scripts/spikes/rs26/study4/run.mjs [results.json] [runs]
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { loadavg, cpus, totalmem } from "node:os";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const here = fileURLToPath(new URL(".", import.meta.url));
const outFile =
  process.argv[2] ??
  `${here}/../../../../.local/review/story/study-4/results.json`;
const RUNS = Number(process.argv[3] ?? 5);
const PORT = 5294;
const mime = { ".html": "text/html", ".js": "text/javascript" };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  try {
    const body = await readFile(`${here}${path}`);
    res
      .writeHead(200, {
        "content-type": mime[extname(path)] ?? "text/plain",
        "cache-control": "no-store",
      })
      .end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(PORT, "127.0.0.1");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sorted = (a) => [...a].sort((x, y) => x - y);
const pct = (a, p) =>
  sorted(a)[Math.min(a.length - 1, Math.ceil((p / 100) * a.length) - 1)];
const stat = (a) =>
  a.length
    ? {
        n: a.length,
        median: +pct(a, 50).toFixed(2),
        p95: +pct(a, 95).toFixed(2),
        max: +Math.max(...a).toFixed(2),
      }
    : null;
const DEADLINE = Number(process.env.S4_DEADLINE_MS ?? 170000);
setTimeout(() => {
  console.error(`DEADLINE ${DEADLINE} ms reached, exiting`);
  process.exit(3);
}, DEADLINE).unref();
const browser = await chromium.launch();
const BASE = `http://127.0.0.1:${PORT}`;
const results = {};
const put = (ch, key, v) => {
  console.error(`  ${ch} ${key}: ${v}`);
  return ((results[ch] ??= {})[key] ??= []).push(v);
};
const loads = [];

const closeCtx = (c) => Promise.race([c.close().catch(() => {}), sleep(3000)]);

async function openAudience(presenter, ctx, ch) {
  const popup = ctx.waitForEvent("page");
  await presenter.click("#openbtn");
  const page = await popup;
  await page.waitForLoadState("domcontentloaded");
  return page;
}
const applied = (page) => page.evaluate(() => window.__applied.length);
const waitApplied = (page, n, timeout = 6000) =>
  page.waitForFunction((count) => window.__applied.length > count, n, {
    timeout,
  });
const nowIn = (page) =>
  page.evaluate(() => performance.timeOrigin + performance.now());
const eventAfter = async (page, name, t0, timeout = 6000) => {
  await page.waitForFunction(
    ([n, t]) => window.__events.some((e) => e.name === n && e.at >= t),
    [name, t0],
    { timeout },
  );
  return page.evaluate(
    ([n, t]) => window.__events.find((e) => e.name === n && e.at >= t).at,
    [name, t0],
  );
};

async function scenario(ch) {
  loads.push(loadavg()[0]);
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const presenter = await ctx.newPage();
  await presenter.goto(`${BASE}/presenter.html?ch=${ch}`);
  let audience = await openAudience(presenter, ctx, ch);
  await waitApplied(audience, 0);
  put(
    ch,
    "focus after open (presenter.hasFocus,audience.hasFocus)",
    [
      await presenter.evaluate(() => document.hasFocus()),
      await audience.evaluate(() => document.hasFocus()),
    ].join(","),
  );

  // A1: 20 beat steps from the presenter keyboard
  await presenter.bringToFront();
  const n0 = await applied(audience);
  for (let i = 0; i < 20; i += 1) {
    await presenter.keyboard.press("ArrowRight");
    await sleep(60);
  }
  await sleep(200);
  const rows = await audience.evaluate((n) => window.__applied.slice(n), n0);
  rows.forEach((r) => {
    put(ch, "A1 step latency ms (send to applied)", r.lat);
    if (r.paintLat)
      put(ch, "A1 step latency ms (send to next frame)", r.paintLat);
  });
  put(ch, "A1 frames applied of 20", rows.length);
  put(
    ch,
    "A1 audience scene.beat equals presenter",
    (await audience.evaluate(
      () =>
        `${document.getElementById("scene").textContent}.${document.getElementById("beat").textContent}`,
    )) ===
      (await presenter.evaluate(
        () =>
          `${document.getElementById("scene").textContent}.${document.getElementById("beat").textContent}`,
      )),
  );

  // A2: camera drag, 60 updates at 16 ms
  const c0 = await applied(audience);
  const sent0 = await presenter.evaluate(() => window.__sent.length);
  await presenter.evaluate(async () => {
    for (let i = 1; i <= 60; i += 1) {
      window.__camera(i * 3);
      await new Promise((r) => setTimeout(r, 16));
    }
  });
  await sleep(300);
  const camRows = await audience.evaluate((n) => window.__applied.slice(n), c0);
  const sentCam =
    (await presenter.evaluate(() => window.__sent.length)) - sent0;
  camRows.forEach((r) => put(ch, "A2 camera latency ms", r.lat));
  put(ch, "A2 camera frames sent / applied", `${sentCam}/${camRows.length}`);
  put(
    ch,
    "A2 final camera matches",
    (await audience.evaluate(
      () => document.getElementById("cam").textContent,
    )) ===
      (await presenter.evaluate(
        () => document.getElementById("cam").textContent,
      )),
  );
  put(
    ch,
    "A2 out-of-order dropped",
    (await audience.evaluate(() => window.__stats())).outOfOrder,
  );

  // K: keyboard. K2 a key pressed in the audience window steps the presenter once
  const sc = () =>
    presenter.evaluate(
      () =>
        `${document.getElementById("scene").textContent}.${document.getElementById("beat").textContent}`,
    );
  const before = await sc();
  const k0 = await applied(audience);
  await audience.bringToFront();
  await audience.focus("#btn");
  const kt = await nowIn(audience);
  await audience.keyboard.press("ArrowRight");
  await waitApplied(audience, k0);
  const kRow = await audience.evaluate((n) => window.__applied[n], k0);
  put(ch, "K2 audience key to applied ms", kRow.at - kt);
  await sleep(200);
  const [bs, bb] = before.split(".").map(Number);
  const expected = bb < 3 ? `${bs}.${bb + 1}` : `${bs + 1}.0`;
  put(
    ch,
    "K2 audience key stepped presenter exactly once",
    (await sc()) === expected,
  );
  // K3: typing in the presenter notes box does not step
  await presenter.bringToFront();
  await presenter.focus("#notes");
  const s3 = await sc();
  await presenter.keyboard.type("note");
  await presenter.keyboard.press("ArrowRight");
  await presenter.keyboard.press("ArrowLeft");
  await sleep(150);
  put(ch, "K3 typing in notes leaves the scene alone", (await sc()) === s3);
  // K4: frames arriving from the audience's key does not move presenter focus
  await audience.bringToFront();
  for (let i = 0; i < 3; i += 1) {
    await audience.keyboard.press("ArrowRight");
    await sleep(80);
  }
  put(
    ch,
    "K4 presenter notes box still focused after 3 remote frames",
    await presenter.evaluate(() => document.activeElement?.id === "notes"),
  );

  // A6: audience reload, time to current frame
  const expectedScene = await sc();
  const r0 = await nowIn(presenter);
  await audience.reload();
  await audience.waitForFunction(() => window.__applied.length > 0, null, {
    timeout: 6000,
  });
  const first = await audience.evaluate(() => window.__applied[0]);
  put(ch, "A6 audience reload to current frame ms", first.at - r0);
  put(
    ch,
    "A6 reloaded audience shows the presenter's frame",
    `${first.scene}.${first.beat}` === expectedScene,
  );

  // A3: audience closes (page.close, pagehide fires)
  await presenter.bringToFront();
  await presenter.evaluate(() => document.activeElement?.blur());
  await eventAfter(presenter, "audience-connected", 0);
  const c3 = await nowIn(presenter);
  await audience.close();
  try {
    put(
      ch,
      "A3 presenter notices closed audience ms",
      (await eventAfter(presenter, "audience-none", c3)) - c3,
    );
  } catch {
    put(ch, "A3 presenter notices closed audience ms", "never (6 s)");
  }

  // A5: reopen: time from click to the current frame
  const t5 = await nowIn(presenter);
  audience = await openAudience(presenter, ctx, ch);
  await audience.waitForFunction(() => window.__applied.length > 0, null, {
    timeout: 6000,
  });
  const f5 = await audience.evaluate(() => window.__applied[0]);
  put(ch, "A5 reopened audience: click to current frame ms", f5.at - t5);
  put(
    ch,
    "A5 reopened audience shows the presenter's frame",
    `${f5.scene}.${f5.beat}` === (await sc()),
  );

  await eventAfter(presenter, "audience-connected", t5);

  // A7: presenter reload; audience must not move by itself and must get the same frame back
  const before7 = await sc();
  const sceneBefore = await audience.evaluate(
    () =>
      `${document.getElementById("scene").textContent}.${document.getElementById("beat").textContent}`,
  );
  const t7 = await nowIn(presenter);
  const n7 = await applied(audience);
  await presenter.reload();
  await waitApplied(audience, n7, 8000);
  const f7 = await audience.evaluate((n) => window.__applied[n], n7);
  put(ch, "A7 presenter reload to frame on audience ms", f7.at - t7);
  put(
    ch,
    "A7 audience state after reload equals before",
    `${f7.scene}.${f7.beat}` === before7 && sceneBefore === before7,
  );
  put(
    ch,
    "A7 audience showed Reconnecting",
    await audience.evaluate(() =>
      window.__events.some((e) => e.name === "Reconnecting"),
    ),
  );

  // A8: a second presenter tab for the same story
  const p2 = await ctx.newPage();
  const t8 = await nowIn(presenter);
  await p2.goto(`${BASE}/presenter.html?ch=${ch}`);
  try {
    put(
      ch,
      "A8 first presenter told it was displaced ms",
      (await eventAfter(presenter, "displaced", t8, 3000)) - t8,
    );
  } catch {
    put(ch, "A8 first presenter told it was displaced ms", "never (3 s)");
  }
  await presenter.bringToFront();
  const a8 = await applied(audience);
  await presenter.keyboard.press("ArrowRight");
  await sleep(300);
  put(
    ch,
    "A8 key on the displaced presenter reaches the audience",
    (await applied(audience)) > a8,
  );
  await p2.bringToFront();
  const b8 = await applied(audience);
  await p2.keyboard.press("ArrowRight");
  await sleep(300).catch(() => {});
  put(
    ch,
    "A8 key on the second presenter reaches the audience",
    (await applied(audience)) > b8,
  );
  await p2.close();

  // A9: audience opened on another origin (localhost instead of 127.0.0.1)
  const other = await ctx.newPage();
  await other.goto(`http://localhost:${PORT}/audience.html?ch=${ch}`);
  await sleep(2200);
  put(
    ch,
    "A9 other-origin audience frames applied in 2.2 s",
    await applied(other),
  );
  put(
    ch,
    "A9 other-origin audience status",
    await other.evaluate(() => document.getElementById("st").textContent),
  );
  await other.close();
  await closeCtx(ctx);

  // A10: a second browser profile on the same machine
  const ctx2 = await browser.newContext();
  const pres2 = await ctx.browser().newContext();
  const presenterA = await pres2.newPage();
  await presenterA.goto(`${BASE}/presenter.html?ch=${ch}`);
  const audB = await ctx2.newPage();
  await audB.goto(`${BASE}/audience.html?ch=${ch}`);
  await sleep(1500);
  put(
    ch,
    "A10 audience in another profile: frames in 1.5 s",
    await applied(audB),
  );
  await closeCtx(pres2);
  await closeCtx(ctx2);
}

async function crashScenario(ch) {
  // A4: audience renderer crash (alone, because an opener-linked popup can share the presenter's process)
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const presenter = await ctx.newPage();
  await presenter.goto(`${BASE}/presenter.html?ch=${ch}`);
  const audience = await openAudience(presenter, ctx, ch);
  await waitApplied(audience, 0);
  await eventAfter(presenter, "audience-connected", 0);
  const crash = await ctx.newCDPSession(audience);
  const c4 = await nowIn(presenter);
  let presenterCrashed = false;
  presenter.on("crash", () => (presenterCrashed = true));
  crash.send("Page.crash").catch(() => {}); // never awaited: it can hang when the process is shared
  await sleep(1500);
  put(
    ch,
    "A4 presenter page survived the audience crash",
    !presenterCrashed && !presenter.isClosed(),
  );
  if (presenterCrashed) {
    put(
      ch,
      "A4 presenter notices crashed audience ms",
      "n/a (presenter crashed too: shared process)",
    );
  } else {
    try {
      put(
        ch,
        "A4 presenter notices crashed audience ms",
        (await eventAfter(presenter, "audience-none", c4)) - c4,
      );
    } catch {
      put(ch, "A4 presenter notices crashed audience ms", "never (6 s)");
    }
  }
  await closeCtx(ctx);
}

for (let run = 0; run < RUNS; run += 1)
  for (const ch of ["bc", "pm", "st"]) {
    console.error(`run ${run + 1}/${RUNS} ${ch}`);
    await scenario(ch);
    console.error(`  ${ch} scenario done`);
    await crashScenario(ch);
    console.error(`  ${ch} crash scenario done`);
  }

const summary = {};
for (const [ch, rows] of Object.entries(results)) {
  summary[ch] = {};
  for (const [key, values] of Object.entries(rows)) {
    summary[ch][key] = values.every((v) => typeof v === "number")
      ? stat(values)
      : [...new Set(values.map(String))]
          .map((v) => `${v} x${values.filter((x) => String(x) === v).length}`)
          .join("; ");
  }
}
const out = {
  machine: {
    cpu: cpus()[0].model,
    cores: cpus().length,
    memGB: Math.round(totalmem() / 2 ** 30),
  },
  chromium: browser.version(),
  runs: RUNS,
  loadAverage1m: {
    values: loads.map((l) => +l.toFixed(1)),
    max: +Math.max(...loads).toFixed(1),
  },
  summary,
};
await writeFile(outFile, `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify(out, null, 1));
await browser.close();
server.close();
