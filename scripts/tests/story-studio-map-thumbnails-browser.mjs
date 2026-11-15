// DG-226 milestone 5 (story map): the map cards' scene pictures in a real browser, on the harness
// tests/story-player/studio-harness/map.html (`thumbs=service`: the hosted provider, src/managed/
// studio-scene-thumbnail.tsx) served by a throwaway Vite server (port 5354 + the local testPortOffset, ATLAS_STORY_MAPTHUMBS_PORT).
// The thumbnail route is answered here (`page.route`).
//
// - Picture: each readable card's preview band shows the service's picture, asked for the
//   document, the head revision, its own scene key, no-store, never more than two at once.
// - Restricted: a restricted card never asks for a picture (and shows no picture).
// - Fallback: a 503 (no render service) and a 404 leave each card's sketch (the band is never
//   empty and shows no error text).
// - Loading: a render still running shows the band's skeleton.
// - No page or console error. ATLAS_STORY_MAPTHUMBS_SHOTS=<dir> saves the review set (light and
//   dark, 1280 and 390 wide; pictures, 503 sketch, loading).
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_MAPTHUMBS_PORT ?? testPort(5354));
const shots = process.env.ATLAS_STORY_MAPTHUMBS_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });

const DOC = "33333333-3333-4333-8333-333333333333";
const REV = "44444444-4444-4444-8444-444444444444";
const REV2 = "55555555-5555-4555-8555-555555555555";

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    hmr: false,
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/studio-harness/map.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/story-player/studio-harness/map.html`;
const browser = await chromium.launch();
let failed = false;

async function check(name, run) {
  try {
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed = true;
    console.log(`not ok - ${name}\n  ${error?.stack ?? error}`);
  }
}

/** A PNG drawn in the page (no image files in the repo). */
async function pictureFor(page, label, hue) {
  const data = await page.evaluate(
    ([text, h]) => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 220;
      const g = canvas.getContext("2d");
      g.fillStyle = `hsl(${h} 45% 40%)`;
      g.fillRect(0, 0, 480, 220);
      g.fillStyle = "#fff";
      g.font = "bold 28px sans-serif";
      g.fillText(text, 24, 120);
      return canvas.toDataURL("image/png").split(",")[1];
    },
    [label, hue],
  );
  return Buffer.from(data, "base64");
}

/**
 * Answers the thumbnail route: `mode` "picture", "slow" (a picture after 1.5 s), 503, 404 or
 * "hang" (never answers), or a function `(scene, revision) => mode`.
 */
async function open(mode, { width = 1280, height = 800, query = "" } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    // A 503 or 404 answer is logged by the browser itself; it is the case under test.
    if (
      message.type() === "error" &&
      !/status of (503|404)/.test(message.text())
    )
      errors.push(message.text());
  });
  const asked = [];
  let running = 0;
  let peak = 0;
  await page.route("**/api/v1/stories/*/thumbnail*", async (route) => {
    const url = new URL(route.request().url());
    asked.push({
      path: url.pathname,
      scene: url.searchParams.get("scene"),
      revision: url.searchParams.get("revision"),
      noStore: route.request().headers()["cache-control"] ?? null,
    });
    running += 1;
    peak = Math.max(peak, running);
    const answer =
      typeof mode === "function"
        ? mode(url.searchParams.get("scene"), url.searchParams.get("revision"))
        : mode;
    if (answer === "hang") return;
    await new Promise((resolve) =>
      setTimeout(resolve, answer === "slow" ? 1500 : 60),
    );
    running -= 1;
    if (answer === 503 || answer === 404)
      return route.fulfill({
        status: answer,
        contentType: "application/json",
        body: '{"error":"x"}',
      });
    let body;
    try {
      body = await pictureFor(
        page,
        url.searchParams.get("scene"),
        url.searchParams.get("revision") === REV ? 210 : 140,
      );
    } catch (error) {
      if (page.isClosed()) return;
      throw error;
    }
    return route.fulfill({
      status: 200,
      contentType: "image/png",
      headers: { "Cache-Control": "no-store" },
      body,
    });
  });
  const phone = width < 600;
  await page.goto(
    `${harness}?thumbs=service&${phone ? "phone=1&" : ""}${query}`,
    {
      timeout: 120_000,
    },
  );
  await page.waitForSelector("html[data-harness=ready]");
  if (phone) {
    await page.waitForSelector('[data-slot="story-studio"]');
    await page
      .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
      .click();
  }
  await page.waitForSelector('[data-slot="studio-map"] .react-flow__node');
  return { page, errors, context, asked, peak: () => peak };
}

const band = (page, id) =>
  page.locator(
    `.react-flow__node[data-id="${id}"] [data-slot="studio-card-preview"]`,
  );
const settle = (page, ms = 1200) => page.waitForTimeout(ms);

await check(
  "a readable card shows its scene's picture from the service",
  async () => {
    const { page, errors, context, asked, peak } = await open("picture");
    await page.waitForSelector('[data-slot="studio-card-picture"]');
    await settle(page);
    const ids = await page
      .locator(".react-flow__node-studio-card")
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.id));
    assert.ok(ids.length >= 3, "the fixture has cards");
    const scenesAsked = asked.map((a) => a.scene).sort();
    assert.ok(scenesAsked.length >= 3);
    for (const a of asked) {
      assert.equal(a.path, `/api/v1/stories/${DOC}/thumbnail`);
      assert.equal(a.revision, REV);
    }
    for (const a of asked)
      assert.ok(ids.includes(a.scene), `asked a real scene: ${a.scene}`);
    for (const id of ids) {
      if (!asked.some((a) => a.scene === id)) continue;
      const img = band(page, id).locator('[data-slot="studio-card-picture"]');
      assert.equal(await img.count(), 1, `${id} shows its picture`);
      assert.ok(
        await img.evaluate((el) => el.complete && el.naturalWidth > 0),
        `${id} picture decoded`,
      );
    }
    assert.ok(peak() <= 2, `at most 2 in flight, saw ${peak()}`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check("a restricted card never asks for a picture", async () => {
  const { page, errors, context, asked } = await open("picture", {
    query: "restricted=sc-arch",
  });
  await page.waitForSelector('[data-slot="studio-card-picture"]');
  await settle(page);
  assert.ok(asked.length >= 2);
  assert.ok(
    !asked.some((a) => a.scene === "sc-arch"),
    "no request for the restricted scene",
  );
  assert.equal(
    await band(page, "sc-arch")
      .locator('[data-slot="studio-card-thumbnail"]')
      .count(),
    0,
  );
  assert.deepEqual(errors, []);
  await context.close();
});

for (const code of [503, 404])
  await check(`a ${code} leaves each card's sketch`, async () => {
    const { page, errors, context, asked } = await open(code);
    await page.waitForSelector('[data-thumbnail="sketch"]');
    await settle(page);
    assert.ok(asked.length >= 3);
    const states = await page
      .locator('[data-slot="studio-card-thumbnail"]')
      .evaluateAll((els) => els.map((e) => e.dataset.thumbnail));
    assert.ok(states.length >= 3);
    // Every card that asked is its sketch; a card far off the screen has not asked yet (lazy).
    const sketches = states.filter((s) => s === "sketch").length;
    assert.equal(sketches, asked.length, states.join());
    assert.ok(sketches >= 3, states.join());
    assert.ok(
      states.every((s) => s === "sketch" || s === "loading"),
      states.join(),
    );
    assert.equal(
      await page.locator('[data-slot="studio-card-picture"]').count(),
      0,
    );
    assert.equal(
      await page.locator('[data-slot="studio-card-skeleton"]').count(),
      states.length - sketches,
    );
    // The band holds the sketch (an svg or drawn boxes), no text of an error.
    const text = await page
      .locator('[data-slot="studio-card-preview"]')
      .first()
      .innerText();
    assert.doesNotMatch(text, /error|unavailable|503|404|failed/i);
    // The sketch fills the whole band (the map is zoomed, so compare the two boxes).
    const box = await band(page, asked[0].scene).boundingBox();
    const inner = await band(page, asked[0].scene)
      .locator('[data-slot="studio-card-thumbnail"]')
      .boundingBox();
    assert.ok(box.height > 50);
    // (the band's bottom border is the difference)
    assert.ok(Math.abs(inner.height - box.height) <= 2);
    assert.ok(Math.abs(inner.width - box.width) <= 2);
    assert.deepEqual(errors, []);
    await context.close();
  });

await check("a render still running shows the band's skeleton", async () => {
  const { page, errors, context, asked } = await open("hang");
  await page.waitForSelector('[data-slot="studio-card-skeleton"]');
  await settle(page, 600);
  assert.ok(asked.length >= 1 && asked.length <= 2, `asked ${asked.length}`);
  assert.equal(
    await page.locator('[data-slot="studio-card-picture"]').count(),
    0,
  );
  assert.deepEqual(errors, []);
  await context.close();
});

/** Pictures shown, then an autosave moves the head revision: the cards that had one. */
async function swapCase(mode) {
  const run = await open((scene, revision) =>
    revision === REV ? "picture" : mode,
  );
  const { page } = run;
  await page.waitForSelector('[data-slot="studio-card-picture"]');
  await settle(page);
  const before = await page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll(".react-flow__node-studio-card")]
        .map((n) => [
          n.dataset.id,
          n.querySelector('[data-slot="studio-card-picture"]')?.src ?? null,
        ])
        .filter(([, src]) => src),
    ),
  );
  assert.ok(Object.keys(before).length >= 3, "cards had pictures");
  await page.evaluate((rev) => window.harness.reloadRevision(rev), REV2);
  // Watch every frame of the swap: a card that had a picture never shows a skeleton or sketch.
  const flashes = await page.evaluate(
    ([ids, ms]) =>
      new Promise((resolve) => {
        const seen = [];
        const end = performance.now() + ms;
        const tick = () => {
          for (const id of ids) {
            const node = document.querySelector(
              `.react-flow__node[data-id="${id}"]`,
            );
            const band = node?.querySelector(
              '[data-slot="studio-card-thumbnail"]',
            );
            if (
              !band ||
              band.querySelector('[data-slot="studio-card-skeleton"]') ||
              band.dataset.thumbnail === "sketch" ||
              !band.querySelector('[data-slot="studio-card-picture"]')
            )
              seen.push(id);
          }
          if (performance.now() < end) requestAnimationFrame(tick);
          else resolve(seen);
        };
        tick();
      }),
    [Object.keys(before), 1200],
  );
  assert.deepEqual(flashes, [], "no skeleton or sketch during the swap");
  return { ...run, before };
}

await check(
  "a new head revision keeps each picture until the new one is ready, then swaps",
  async () => {
    const { page, errors, context, asked, before } = await swapCase("slow");
    await page.waitForFunction(
      (b) =>
        Object.entries(b).every(
          ([id, src]) =>
            document.querySelector(
              `.react-flow__node[data-id="${id}"] [data-slot="studio-card-picture"]`,
            )?.src !== src,
        ),
      before,
      { timeout: 15_000 },
    );
    assert.ok(asked.some((a) => a.revision === REV2));
    assert.equal(
      (await page.locator('[data-slot="studio-card-skeleton"]').count()) <=
        (await page.locator(".react-flow__node-studio-card").count()) -
          Object.keys(before).length,
      true,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a new revision whose render fails keeps the old picture",
  async () => {
    const { page, errors, context, asked, before } = await swapCase(503);
    await settle(page, 1000);
    assert.ok(asked.some((a) => a.revision === REV2));
    const after = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll(".react-flow__node-studio-card")].map(
          (n) => [
            n.dataset.id,
            n.querySelector('[data-slot="studio-card-picture"]')?.src ?? null,
          ],
        ),
      ),
    );
    for (const [id, src] of Object.entries(before))
      assert.equal(after[id], src, `${id} keeps its old picture`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

/** Sketches shown (the first request failed), then a save moves the head revision. */
async function sketchCase(first, second) {
  const run = await open((scene, revision) =>
    revision === REV ? first : second,
  );
  const { page } = run;
  await page.waitForSelector('[data-thumbnail="sketch"]');
  await settle(page);
  const ids = await page.evaluate(() =>
    [...document.querySelectorAll(".react-flow__node-studio-card")]
      .filter(
        (n) =>
          n.querySelector('[data-slot="studio-card-thumbnail"]')?.dataset
            .thumbnail === "sketch",
      )
      .map((n) => n.dataset.id),
  );
  assert.ok(ids.length >= 3, "cards showed sketches");
  await page.evaluate((rev) => window.harness.reloadRevision(rev), REV2);
  const flashes = await page.evaluate(
    ([list, ms]) =>
      new Promise((resolve) => {
        const seen = [];
        const end = performance.now() + ms;
        const tick = () => {
          for (const id of list) {
            const band = document.querySelector(
              `.react-flow__node[data-id="${id}"] [data-slot="studio-card-thumbnail"]`,
            );
            if (
              !band ||
              band.querySelector('[data-slot="studio-card-skeleton"]') ||
              band.dataset.thumbnail !== "sketch"
            )
              seen.push(id);
          }
          if (performance.now() < end) requestAnimationFrame(tick);
          else resolve(seen);
        };
        tick();
      }),
    [ids, 1200],
  );
  assert.deepEqual(flashes, [], "every sketch stays through the save");
  return run;
}

for (const [first, second, name] of [
  [503, 503, "the service stays down"],
  [404, 404, "a scene not yet saved"],
  [503, "hang", "the new render never answers"],
])
  await check(`a sketch stays through a save: ${name}`, async () => {
    const { errors, context, asked } = await sketchCase(first, second);
    assert.ok(asked.some((a) => a.revision === REV2));
    assert.deepEqual(errors, []);
    await context.close();
  });

if (shots)
  for (const theme of ["light", "dark"])
    for (const [size, viewport] of [
      ["1280", { width: 1280, height: 800 }],
      ["390", { width: 390, height: 844 }],
    ])
      for (const mode of ["picture", 503, "hang"])
        await check(`shots: ${theme} ${size} ${mode}`, async () => {
          const { page, errors, context } = await open(mode, {
            ...viewport,
            query: `theme=${theme}`,
          });
          await settle(page, 1500);
          await page.screenshot({
            path: `${shots}/map-${theme}-${size}-${mode === "picture" ? "pictures" : mode === 503 ? "fallback-503" : "loading"}.png`,
          });
          assert.deepEqual(errors, []);
          await context.close();
        });

if (shots)
  for (const theme of ["light", "dark"])
    await check(`shots: ${theme} sketch after a save`, async () => {
      const { page, errors, context } = await open(503, {
        query: `theme=${theme}`,
      });
      await page.waitForSelector('[data-thumbnail="sketch"]');
      await settle(page);
      await page.evaluate((rev) => window.harness.reloadRevision(rev), REV2);
      await page.waitForTimeout(150);
      await page.screenshot({
        path: `${shots}/map-${theme}-1280-sketch-after-save.png`,
      });
      assert.deepEqual(errors, []);
      await context.close();
    });

await browser.close();
await server.close();
if (failed) process.exitCode = 1;
