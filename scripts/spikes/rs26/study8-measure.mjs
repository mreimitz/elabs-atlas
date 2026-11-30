#!/usr/bin/env node
// RS-26 study 8: measures the synthetic story in Chromium. Serves <site> on port 5294.
//   node scripts/spikes/rs26/study8-measure.mjs <site> <results.json> [runs]
// Per run: a fresh browser context (empty cache), the load average recorded first. Samples are
// pooled across runs; the note reports median, worst and range.
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { loadavg, cpus, totalmem } from "node:os";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const site = process.argv[2] ?? at("../../../.local/review/story/study-8/site");
const outFile =
  process.argv[3] ?? at("../../../.local/review/story/study-8/results.json");
const RUNS = Number(process.argv[4] ?? 7);
const PORT = 5294;
const types = { ".html": "text/html", ".png": "image/png" };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  try {
    const body = await readFile(
      `${site}${path === "/" ? "/inline.html" : path}`,
    );
    res.writeHead(200, {
      "content-type": types[extname(path)] ?? "text/html",
      "cache-control":
        path.endsWith(".html") && !path.startsWith("/scenes")
          ? "no-cache"
          : "private, max-age=3600",
    });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(PORT, "127.0.0.1");

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const stat = (a) =>
  a.length
    ? {
        n: a.length,
        median: +median(a).toFixed(1),
        worst: +Math.max(...a).toFixed(1),
        min: +Math.min(...a).toFixed(1),
      }
    : null;

const browser = await chromium.launch();
const version = browser.version();
const samples = {};
const push = (key, value) => (samples[key] ??= []).push(value);
const loads = [];

// Patches the player so every key-driven action reports keydown-to-second-frame time.
const instrument = () => {
  window.__log = [];
  const api = window.story;
  for (const name of ["next", "prev", "openMap"]) {
    const orig = api[name].bind(api);
    api[name] = async (...args) => {
      const t0 = window.__keyAt ?? performance.now();
      const from = api.pos;
      const result = await orig(...args);
      window.__log.push({
        name,
        ms: performance.now() - t0,
        syncMs: (window.__syncAt ?? performance.now()) - t0,
        from,
        to: api.pos,
        result: typeof result === "string" ? result : "",
      });
      window.__keyAt = undefined;
      return result;
    };
  }
  addEventListener("keydown", (e) => (window.__keyAt = e.timeStamp), true);
};

async function press(page, key) {
  const n = await page.evaluate(() => window.__log.length);
  await page.keyboard.press(key);
  await page.waitForFunction((count) => window.__log.length > count, n);
  return page.evaluate(() => window.__log.at(-1));
}

async function walk(page, label) {
  // one pass over the full route with real ArrowRight key presses; classify each transition
  await page.evaluate(() => window.story.go(0));
  const total = await page.evaluate(() => window.story.length);
  for (;;) {
    const before = await page.evaluate(() => window.story.pos);
    if (before === total - 1) {
      // the last scene: still step through its beats, then stop
      const beats = await page.evaluate(() => window.story.beatsLeft?.() ?? 0);
      if (!beats) break;
    }
    const entry = await press(page, "ArrowRight");
    const [fromType, toType] = await page.evaluate(
      ([a, b]) => [window.story.typeAt(a), window.story.typeAt(b)],
      [entry.from, entry.to],
    );
    push(`${label} sync (script+layout), all actions`, entry.syncMs);
    if (entry.result === "beat") push(`${label} beat on ${fromType}`, entry.ms);
    else {
      push(`${label} scene switch ${fromType} to ${toType}`, entry.ms);
      push(`${label} scene switch (all)`, entry.ms);
      if (["image", "video"].includes(toType))
        push(`${label} scene switch to ${toType} (decode)`, entry.ms);
    }
  }
}

async function oneRun(mode) {
  loads.push(loadavg()[0]);
  const ctx = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`http://127.0.0.1:${PORT}/${mode}.html`);
  await page.waitForFunction(() => window.__ready);
  push(`shell open cold ${mode}`, await page.evaluate(() => window.__ready));
  await page.evaluate(instrument);
  await walk(page, `${mode} cold`);
  await walk(page, `${mode} warm`);
  for (const id of ["executive", "technical", "full"]) {
    const ms = await page.evaluate(async (route) => {
      const t = performance.now();
      await window.story.route(route);
      return performance.now() - t;
    }, id);
    push(`${mode} route switch`, ms);
  }
  for (let i = 0; i < 3; i += 1) {
    const entry = await press(page, "m");
    push(`${mode} ${i ? "map warm" : "map cold"}`, entry.ms);
    push(`${mode} map sync (script+layout)`, entry.syncMs);
    await page.keyboard.press("m");
  }
  await page.reload();
  await page.waitForFunction(() => window.__ready);
  push(`shell open warm ${mode}`, await page.evaluate(() => window.__ready));
  push(
    `js heap MB ${mode}`,
    (await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0)) / 1e6,
  );
  if (errors.length) push("console errors", errors.length);
  await ctx.close();
}

async function phoneRun(label, throttle) {
  loads.push(loadavg()[0]);
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  if (throttle)
    await (
      await ctx.newCDPSession(page)
    ).send("Emulation.setCPUThrottlingRate", { rate: throttle });
  await page.goto(`http://127.0.0.1:${PORT}/fetch.html`);
  await page.waitForFunction(() => window.__ready);
  push(`${label} shell open`, await page.evaluate(() => window.__ready));
  await page.evaluate(instrument);
  await page.evaluate(() => window.story.go(0));
  for (let i = 0; i < 12; i += 1) {
    const e = await press(page, "ArrowRight");
    push(`${label} ${e.result === "beat" ? "beat" : "scene switch"}`, e.ms);
  }
  const map = await press(page, "m");
  push(`${label} map`, map.ms);
  await ctx.close();
}

for (let run = 0; run < RUNS; run += 1) {
  for (const mode of ["fetch", "inline"]) await oneRun(mode);
  await phoneRun("phone 390x844", 0);
  await phoneRun("phone 390x844 cpu x4", 4);
}
const result = {
  machine: {
    cpu: cpus()[0].model,
    cores: cpus().length,
    memGB: Math.round(totalmem() / 2 ** 30),
  },
  chromium: version,
  runs: RUNS,
  loadAverage1m: {
    values: loads.map((l) => +l.toFixed(1)),
    median: +median(loads).toFixed(1),
    max: +Math.max(...loads).toFixed(1),
  },
  stats: Object.fromEntries(
    Object.entries(samples).map(([k, v]) => [k, stat(v)]),
  ),
};
await writeFile(outFile, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 1));
await browser.close();
server.close();
