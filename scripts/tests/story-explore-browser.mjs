/**
 * DG-292 Explore mode, in a real browser over the explore harness
 * (tests/story-player/explore-harness/): opening, linear path, nested detail and Return, Back
 * after Go to, deep link, explanations without presenter notes, the map, route endings, phone
 * layout and the full-screen viewer, keyboard-only reading, fallbacks, revocation and the RS-26
 * study 8 timing budgets on the 40-scene story. Screenshots (opening, scene with choices, map,
 * ending; light and dark; 1280 and 390) and the keyboard recording go to `ATLAS_EVIDENCE`.
 *
 * Run: node scripts/tests/story-explore-browser.mjs   (port ATLAS_STORY_EXPLORE_PORT, 5193 + the local testPortOffset)
 * One test: ATLAS_STORY_EXPLORE_ONLY="study 8" node scripts/tests/story-explore-browser.mjs
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_EXPLORE_PORT ?? testPort(5193));
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.review/story/DG-292/", import.meta.url))
).replace(/\/+$/, "")}/`;
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const NOTE_MARK = "PRESENTER-NOTE";
const MAIN_ORDER = [
  "s-open",
  "s-overview",
  "in-gov/s-why",
  "in-gov/s-how",
  "s-demo",
  "s-video",
  "s-locked",
  "s-gone",
  "s-next",
];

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
    entries: ["tests/story-player/explore-harness/index.html"],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const harness = `${origin}/tests/story-player/explore-harness/index.html`;

const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);
let failures = 0;

/** A tab on the harness; outside requests (the demo's site) are refused, errors recorded. */
async function open({
  width = 1280,
  height = 800,
  theme = "light",
  query = "",
  hash = "",
  video = false,
  touch = false,
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    ...(touch ? { hasTouch: true } : {}),
    reducedMotion: "reduce",
    ...(video
      ? { recordVideo: { dir: `${out}video/`, size: { width, height } } }
      : {}),
  });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text()))
      errors.push(m.text());
  });
  const params = new URLSearchParams(query);
  if (theme === "dark") params.set("theme", "dark");
  await page.goto(`${harness}?${params}${hash}`);
  await page.waitForFunction(
    () => document.documentElement.dataset.harness === "ready",
  );
  await page.evaluate(() => window.exploreHarness.idle());
  return { page, context, errors };
}

const view = (page) => page.evaluate(() => window.exploreHarness.view());
const idle = (page) => page.evaluate(() => window.exploreHarness.idle());
const control = (page, slot) =>
  page
    .locator(`[data-slot='story-control-strip'] [data-story-control='${slot}']`)
    .first();
const panel = (page) => page.locator("[data-explore='panel']");
async function press(page, slot) {
  await control(page, slot).click();
  await idle(page);
}
/** Choose a route on the story page (desktop: its radio) and start reading it. */
async function startRoute(page, routeId) {
  await page
    .locator(
      `[data-explore='route-choice'][data-route='${routeId}'] [role='radio']`,
    )
    .click();
  await page.locator(`[data-explore='start'][data-route='${routeId}']`).click();
  await idle(page);
}
const shot = (page, name) => page.screenshot({ path: `${out}${name}.png` });

async function noHorizontalScroll(page, what) {
  const over = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  assert.ok(over <= 0, `${what}: page scrolls sideways by ${over}px`);
}

// ATLAS_STORY_EXPLORE_ONLY=<text>: run only the tests whose name contains it.
const only = process.env.ATLAS_STORY_EXPLORE_ONLY ?? "";
async function test(name, fn) {
  if (only && !name.includes(only)) return;
  try {
    await fn();
    note(name);
  } catch (error) {
    failures++;
    console.log(
      `not ok - ${name}\n  ${String(error?.stack ?? error)
        .split("\n")
        .slice(0, 6)
        .join("\n  ")}`,
    );
  }
}

// 1. The story page (DG-361) and the empty state.
await test("opening: title, promise, audience, scene counts, route choices and the section stop", async () => {
  const { page, context, errors } = await open();
  assert.equal((await view(page)).view, "opening");
  assert.equal(
    await page.locator("[data-slot='story-header'] h1").textContent(),
    "From data to decisions",
  );
  assert.match(
    await page.locator("[data-explore='promise']").textContent(),
    /In ten minutes/,
  );
  // Scene counts, not minutes (owner 2026-11-19).
  assert.equal(
    await page.locator("[data-explore='story-eyebrow']").textContent(),
    "Story · 2 routes · 14 scenes",
  );
  // The chosen route's audience, beside Start and on its choice.
  assert.equal(
    await page.locator("[data-explore='story-length']").textContent(),
    "9 scenes · for business leads",
  );
  assert.match(
    await page
      .locator("[data-explore='route-choice'][data-route='rt-main']")
      .innerText(),
    /For business leads/,
  );
  assert.deepEqual(
    await page
      .locator("[data-explore='route-choice']")
      .evaluateAll((els) => els.map((e) => e.dataset.route)),
    ["rt-main", "rt-tech"],
  );
  assert.equal(
    await page
      .locator(
        "[data-explore='route-choice'][data-route='rt-main'] [role='radio']",
      )
      .getAttribute("aria-checked"),
    "true",
  );
  assert.equal(
    await page.locator("[data-explore='start']").textContent(),
    "Start Main story",
  );
  // The linked section is one stop on the map, named with its scene count.
  assert.match(
    await page
      .locator("[data-explore='map-column'][data-scene='in-gov']")
      .innerText(),
    /Governance essentials[\s\S]*2 scenes/,
  );
  assert.equal(
    await page.locator("[data-explore='open-in-studio']").count(),
    0,
  );
  assert.deepEqual(errors, []);
  await context.close();

  const empty = await open({ query: "story=empty" });
  assert.match(
    await empty.page.locator("[data-slot='explore-opening']").innerText(),
    /This story has no route yet/,
  );
  assert.equal(
    await empty.page
      .locator("[data-explore='open-in-studio']")
      .getAttribute("href"),
    "/studio/pilot",
  );
  assert.equal(await empty.page.locator("[data-explore='start']").count(), 0);
  await empty.context.close();
});

// The story page's anatomy (DG-361; was rescore fix 6's opening cards): a 16:9 cover of the
// route's first scene beside the title (below Start on a phone), the route choices, and one
// bordered picture card per scene of the chosen route, in light and dark, desktop and phone.
await test("opening anatomy: a cover beside the title, route choices, one picture card per scene on the route", async () => {
  for (const theme of ["light", "dark"])
    for (const width of [1280, 390]) {
      const at = `${theme} ${width}`;
      const { page, context, errors } = await open({
        width,
        height: width === 390 ? 844 : 800,
        theme,
      });
      await page.locator("[data-explore='scene']").first().waitFor();
      const m = await page.evaluate(() => {
        const box = (el) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        };
        const shown = (el) => Boolean(el && el.getBoundingClientRect().width);
        const cover = document.querySelector("[data-slot='explore-cover']");
        return {
          title: box(document.querySelector("[data-slot='story-header'] h1")),
          start: box(document.querySelector("[data-explore='start']")),
          cover: box(cover),
          coverScene: cover?.dataset.scene,
          coverStage: cover?.dataset.stage,
          coverBand: box(
            cover?.querySelector("[data-slot='explore-scene-preview']"),
          ),
          caption: cover
            ?.querySelector("[data-explore='stage-caption']")
            ?.textContent.trim(),
          choices: [
            ...document.querySelectorAll("[data-explore='route-choice']"),
          ]
            .filter(shown)
            .map((e) => e.dataset.route),
          segments: [
            ...document.querySelectorAll("[data-explore='route-segment']"),
          ]
            .filter(shown)
            .map((e) => e.dataset.route),
          page: getComputedStyle(document.body).backgroundColor,
          cards: [
            ...document.querySelectorAll("[data-slot='storyline-scene']"),
          ].map((card) => {
            const style = getComputedStyle(card);
            return {
              scene: card.dataset.scene,
              box: box(card),
              band: box(
                card.querySelector("[data-slot='explore-scene-preview']"),
              ),
              text: card.innerText,
              border: parseFloat(style.borderTopWidth),
              surface: style.backgroundColor,
            };
          }),
        };
      });
      assert.ok(m.cover, `${at}: the page shows a cover`);
      assert.equal(m.coverScene, "s-open", `${at}: cover scene`);
      assert.equal(m.coverStage, "cover", `${at}: cover stage`);
      assert.match(
        m.caption,
        /^01 \/ 09.*Why decisions wait for data.*Story cover$/,
        `${at}: cover caption`,
      );
      assert.ok(
        Math.abs(m.coverBand.w / m.coverBand.h - 16 / 9) < 0.02,
        `${at}: the cover is 16:9`,
      );
      if (width === 1280) {
        assert.ok(
          m.cover.x >= m.title.x + m.title.w - 1 && m.cover.w >= 400,
          `${at}: the cover sits beside the title`,
        );
        assert.deepEqual(m.choices, ["rt-main", "rt-tech"], `${at}: choices`);
        assert.deepEqual(m.segments, [], `${at}: no phone segments`);
      } else {
        assert.ok(
          m.cover.y >= m.start.y + m.start.h - 1 && m.cover.w >= 340,
          `${at}: the cover sits below Start`,
        );
        assert.deepEqual(m.segments, ["rt-main", "rt-tech"], `${at}: segments`);
        assert.deepEqual(m.choices, [], `${at}: no desktop list`);
      }
      assert.deepEqual(
        m.cards.map((c) => c.scene),
        MAIN_ORDER,
        `${at}: one card per scene of the main route, in order`,
      );
      for (const [index, c] of m.cards.entries()) {
        const what = `${at} ${c.scene}`;
        assert.ok(
          Math.abs(c.band.w / c.band.h - 16 / 9) < 0.02,
          `${what}: a 16:9 picture band`,
        );
        assert.ok(c.band.w >= c.box.w - 2, `${what}: the band fills the card`);
        assert.ok(c.border > 0, `${what}: a bordered card`);
        assert.notEqual(c.surface, m.page, `${what}: a card surface`);
        assert.match(
          c.text,
          new RegExp(`${String(index + 1).padStart(2, "0")} · `),
          `${what}: its number and kind`,
        );
      }
      if (width === 390)
        assert.ok(
          m.cards.every((c) => Math.abs(c.box.w - m.cards[0].box.w) < 1) &&
            m.cards[1].box.y > m.cards[0].box.y,
          `${at}: one card per row`,
        );
      else
        assert.ok(
          m.cards[1].box.y === m.cards[0].box.y,
          `${at}: cards share a row`,
        );
      await noHorizontalScroll(page, at);
      await shot(page, `opening-${width}-${theme}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  // With a picture source (hosted: the thumbnail service) the picture fills the cover and each
  // card it is drawn in (cards load their picture when they near the viewport).
  const { page, context, errors } = await open({ query: "picture=1" });
  await page.locator("[data-explore='scene']").first().scrollIntoViewIfNeeded();
  await page
    .locator("[data-explore='scene'] img[data-harness-picture]")
    .first()
    .waitFor();
  await idle(page);
  const pictures = await page.evaluate(() =>
    [...document.querySelectorAll("img[data-harness-picture]")].map((img) => {
      const holder = img.closest("[data-slot='explore-scene-preview']");
      const r = img.getBoundingClientRect();
      const h = holder.getBoundingClientRect();
      return [
        img.closest("[data-slot='explore-cover']")
          ? "cover"
          : img.closest("[data-slot='storyline-scene']").dataset.scene,
        img.dataset.harnessPicture,
        Math.abs(r.width - h.width) < 2 && Math.abs(r.height - h.height) < 2,
      ];
    }),
  );
  assert.deepEqual(
    pictures[0],
    ["cover", "s-open", true],
    JSON.stringify(pictures),
  );
  assert.ok(
    pictures.length >= 2,
    `cards draw pictures: ${JSON.stringify(pictures)}`,
  );
  for (const [where, key, fills] of pictures.slice(1)) {
    assert.equal(where, key, `card ${where} shows its own scene`);
    assert.ok(fills, `card ${where}: the picture fills its band`);
  }
  await shot(page, "opening-1280-light-picture");
  assert.deepEqual(errors, []);
  await context.close();
});

// 2, 8, 11. The default route with Continue only; fallbacks; the route ending.
await test("linear path: Continue only walks the default route, fallbacks hold, ending shows takeaway and next action", async () => {
  const { page, context, errors } = await open();
  await page.locator("[data-explore='start']").click();
  await idle(page);
  const seen = [];
  const unreadablePanels = {};
  for (let n = 0; n < 20; n++) {
    const v = await view(page);
    seen.push(v.scene);
    assert.equal(v.stack, 0, `Continue pushed a detour at ${v.scene}`);
    if (v.scene === "s-demo") {
      // The unframeable demo: its authored fallback and Open externally after Start demo.
      const stage = page.locator("[data-story-stage][data-scene='s-demo']");
      const startDemo = stage.getByRole("button", { name: /Start demo/i });
      if (await startDemo.count()) {
        await startDemo.click();
        await page.waitForTimeout(50);
      }
      await stage
        .getByText("The portal lists every open request with its owner.")
        .waitFor();
      assert.ok(
        await stage.getByRole("link", { name: /new tab/i }).count(),
        "demo offers Open in a new tab",
      );
    }
    if (v.scene === "s-video") {
      const stage = page.locator("[data-story-stage][data-scene='s-video']");
      assert.match(
        await stage.innerText(),
        /The walkthrough shows the checkout in three steps\./,
      );
      assert.match(
        await panel(page).innerText(),
        /A short walkthrough of the checkout\./,
      );
    }
    if (v.scene === "s-locked" || v.scene === "s-gone") {
      assert.equal(
        await page.locator("[data-explore='scene-title']").textContent(),
        "Content unavailable",
      );
      assert.equal(
        await page.locator("[data-explore='unavailable']").textContent(),
        "The pricing details are shared in the meeting.",
      );
      // The panel without its route position ("6 of 9", "7 of 9"), markup included.
      unreadablePanels[v.scene] = await page.evaluate(() => {
        const copy = document
          .querySelector("[data-explore='panel']")
          .cloneNode(true);
        copy.querySelector("[data-explore='route-position']")?.remove();
        return copy.innerHTML;
      });
    }
    if (v.scene !== "s-next" && MAIN_ORDER.includes(v.scene)) {
      const index = MAIN_ORDER.indexOf(v.scene);
      assert.equal(
        await page.locator("[data-explore='route-position']").textContent(),
        `${index + 1} of ${MAIN_ORDER.length} on this route`,
      );
    }
    if (await page.locator("[data-slot='explore-ending']").count()) break;
    await press(page, "continue");
  }
  assert.deepEqual(seen, MAIN_ORDER);
  // DG-288: a restricted and a withdrawn scene are indistinguishable to the reader.
  assert.equal(
    unreadablePanels["s-locked"],
    unreadablePanels["s-gone"],
    "restricted and withdrawn panels are identical",
  );
  assert.doesNotMatch(
    unreadablePanels["s-locked"],
    /restricted|withdrawn|no longer/i,
  );
  const ending = page.locator("[data-slot='explore-ending']");
  assert.equal(
    await ending.locator("[data-explore='takeaway']").textContent(),
    "Decisions wait on data handling, not on analysis.",
  );
  assert.equal(
    await ending.locator("[data-explore='next-action']").getAttribute("href"),
    "/help/data-review",
  );
  assert.deepEqual(
    await ending
      .locator("[data-explore-topic]")
      .evaluateAll((els) => els.map((e) => e.dataset.exploreTopic)),
    ["s-arch", "s-engine", "in-gov/s-audit"],
  );
  // A topic is a way in; Back to the opening returns there.
  await ending.locator("[data-explore-topic='s-engine']").click();
  await idle(page);
  assert.equal((await view(page)).scene, "s-engine");
  assert.deepEqual(errors, []);
  await context.close();
});

await test("ending: the second named route ends with its own takeaway; a detail branch offers Return to its origin", async () => {
  const { page, context } = await open();
  await startRoute(page, "rt-tech");
  for (
    let n = 0;
    n < 6 && !(await page.locator("[data-slot='explore-ending']").count());
    n++
  )
    await press(page, "continue");
  const v = await view(page);
  assert.equal(v.scene, "s-next");
  assert.equal(v.route, "rt-tech");
  assert.equal(
    await page.locator("[data-explore='takeaway']").textContent(),
    "One governed engine serves every app.",
  );
  assert.equal(
    await page.locator("[data-explore='next-action']").textContent(),
    "Read the architecture guide",
  );

  // A detail branch: no ending; Return names its origin.
  await page.locator("[data-explore='back-to-opening']").click();
  await idle(page);
  await startRoute(page, "rt-main");
  await press(page, "continue");
  await control(page, "explore").click();
  await page.getByRole("menuitem", { name: "How the engine works" }).click();
  await idle(page);
  assert.equal((await view(page)).scene, "s-engine");
  assert.equal(await page.locator("[data-slot='explore-ending']").count(), 0);
  // At a branch end Continue is the Return ("Return to <origin>"), shown once (DG-289 chrome).
  assert.match(
    await control(page, "continue").innerText(),
    /Return to Platform overview/,
  );
  assert.equal(
    await page.locator("[data-explore='route-position']").textContent(),
    // DG-361: off the route the position names the stop the detour left from.
    "Optional detail · Detour from Platform overview",
  );
  await context.close();
});

// 3, 4. Nested detail and Return; Back after Go to.
await test("nested detail: overview > architecture > security, Return twice restores scene and adapter state; Back after Go to", async () => {
  const { page, context, errors } = await open();
  await page.locator("[data-explore='start']").click();
  await idle(page);
  await press(page, "continue");
  assert.equal((await view(page)).scene, "s-overview");
  await page.evaluate(() =>
    window.exploreHarness.setCapture("s-overview", { zoom: 2 }),
  );
  await control(page, "explore").click();
  await page
    .getByRole("menuitem", { name: "Explore the architecture" })
    .click();
  await idle(page);
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-arch", 1],
  );
  await page.evaluate(() =>
    window.exploreHarness.setCapture("s-arch", { zoom: 3 }),
  );
  await press(page, "explore");
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-security", 2],
  );
  await shot(page, "scene-with-choices-detail");

  // 4. Go to the appendix, then Back: the actual previous scene and its detour context.
  await press(page, "goto");
  assert.equal((await view(page)).scene, "s-appendix");
  await press(page, "back");
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-security", 2],
  );

  assert.match(
    await control(page, "continue").innerText(),
    /Return to Architecture/,
  );
  await press(page, "continue");
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-arch", 1],
  );
  assert.ok(
    (await page.evaluate(() => window.exploreHarness.calls("s-arch"))).includes(
      'restore({"zoom":3})',
    ),
    "architecture's adapter state restored",
  );
  assert.match(
    await control(page, "continue").innerText(),
    /Return to Platform overview/,
  );
  await press(page, "continue");
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-overview", 0],
  );
  assert.ok(
    (
      await page.evaluate(() => window.exploreHarness.calls("s-overview"))
    ).includes('restore({"zoom":2})'),
    "overview's adapter state restored",
  );
  assert.deepEqual(errors, []);
  await context.close();
});

// 5. Deep link to a detail.
await test("deep link: a detail opens with its section context, no Back, Story overview leads to the opening", async () => {
  const { page, context } = await open({ hash: "#story/pilot/in-gov/s-audit" });
  const v = await view(page);
  assert.deepEqual(
    [v.view, v.scene, v.entry, v.history],
    ["scene", "in-gov/s-audit", "deep-link", 0],
  );
  assert.match(
    await page.locator("[data-explore='section-title']").textContent(),
    /Governance essentials/,
  );
  assert.equal(await control(page, "back").count(), 0, "no fabricated Back");
  await press(page, "overview");
  assert.equal((await view(page)).view, "opening");
  assert.equal((await view(page)).hash, "#story/pilot");
  await context.close();
});

// 6, 7, 12. Explanations without notes, the map, revocation.
await test("explanations shown, no presenter notes anywhere; map marks; revocation leaves no title", async () => {
  const { page, context, errors } = await open();
  assert.equal(
    await page.evaluate(() => window.exploreHarness.manifestHasNotes()),
    false,
  );
  await startRoute(page, "rt-tech");
  assert.equal(
    await page.locator("[data-explore='explanation']").textContent(),
    "Sources feed one engine; apps read from it. Two optional detours explain the parts.",
  );
  await press(page, "continue");
  assert.equal((await view(page)).scene, "s-arch");
  assert.equal(
    await page.locator("[data-explore='explanation']").textContent(),
    "The engine sits between the sources and every app.",
  );

  await page.keyboard.press("m");
  await page.locator("[data-slot='explore-map']").waitFor();
  const map = page.locator("[data-slot='explore-map']");
  const row = (key) => map.locator(`[data-map-scene='${key}']`).first();
  assert.equal(await row("s-arch").getAttribute("data-mark"), "current");
  assert.match(
    await row("s-arch").locator("[data-map-go]").first().innerText(),
    /Current/,
  );
  assert.equal(await row("s-overview").getAttribute("data-mark"), "visited");
  assert.match(
    await row("s-overview").locator("[data-map-go]").first().innerText(),
    /Visited/,
  );
  assert.equal(await row("s-next").getAttribute("data-mark"), "not-visited");
  assert.match(
    await row("s-next").locator("[data-map-go]").first().innerText(),
    /Not visited/,
  );
  assert.match(await row("s-locked").innerText(), /Content unavailable/);
  assert.match(
    await map.locator("[data-explore='map-help']").innerText(),
    /not a secret/,
  );
  await page.keyboard.press("Escape");
  await idle(page);
  assert.equal((await view(page)).map, false);

  // 12. Revoke the architecture diagram while it is on screen.
  await page.evaluate(() => window.exploreHarness.revoke());
  await idle(page);
  assert.equal(
    await page.locator("[data-explore='scene-title']").textContent(),
    "Content unavailable",
  );
  const stage = await page
    .locator("[data-story-stage][data-scene='s-arch']")
    .innerText();
  assert.doesNotMatch(stage, /Architecture/);
  await page.keyboard.press("m");
  await map.waitFor();
  assert.match(await row("s-arch").innerText(), /Content unavailable/);
  assert.doesNotMatch(await map.innerText(), /\bArchitecture\b/);
  await page.keyboard.press("Escape");
  await press(page, "continue");
  assert.equal(
    (await view(page)).scene,
    "s-security",
    "the route continues after a revocation",
  );

  const html = await page.content();
  assert.ok(!html.includes(NOTE_MARK), "no presenter note reached the DOM");
  assert.deepEqual(errors, []);
  await context.close();
});

// 9. Phone, both themes.
for (const theme of ["light", "dark"])
  await test(`phone 360 x 740 (${theme}): no sideways scroll, controls in reach, full-screen viewer opens and closes`, async () => {
    const { page, context, errors } = await open({
      width: 360,
      height: 740,
      theme,
      touch: true,
    });
    await noHorizontalScroll(page, "opening");
    await page.locator("[data-explore='start']").tap();
    assert.notEqual((await view(page)).view, "opening", "a tap starts reading");
    await idle(page);
    await noHorizontalScroll(page, "scene");
    await press(page, "continue");
    assert.equal((await view(page)).scene, "s-overview");
    const opener = page.locator("[data-explore='viewer-open']");
    await opener.click();
    await idle(page);
    assert.equal((await view(page)).viewer, true);
    const box = await page.locator("[data-explore='viewer']").boundingBox();
    assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 360, 740]);
    await page.locator("[data-explore='viewer-close']").click();
    await idle(page);
    assert.equal((await view(page)).viewer, false);
    assert.equal(
      await page.evaluate(() => document.activeElement?.dataset.explore),
      "viewer-open",
    );
    // Every visible control lies inside the viewport width and is at least 24 px tall.
    const outside = await page.evaluate(() =>
      [...document.querySelectorAll("button, a[href]")]
        .filter(
          (el) =>
            el.getClientRects().length &&
            getComputedStyle(el).visibility !== "hidden",
        )
        .map((el) => ({
          el: el.textContent?.trim() || el.getAttribute("aria-label"),
          r: el.getBoundingClientRect(),
        }))
        .filter(
          ({ r }) =>
            r.width > 0 && (r.left < 0 || r.right > 360 || r.height < 24),
        )
        .map(
          ({ el, r }) =>
            `${el} ${Math.round(r.left)}-${Math.round(r.right)} h${Math.round(r.height)}`,
        ),
    );
    assert.deepEqual(outside, []);
    await page.keyboard.press("m");
    await page.locator("[data-slot='explore-map']").waitFor();
    await noHorizontalScroll(page, "map");
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    await context.close();
  });

// 10. Keyboard only, recorded.
await test("keyboard only: default route, one detail and Return, map by key, Escape order and focus return", async () => {
  const { page, context, errors } = await open({
    video: true,
    width: 1280,
    height: 720,
  });
  // Tab reaches Start from the top of the page.
  let focused = null;
  for (let n = 0; n < 12 && focused !== "start"; n++) {
    await page.keyboard.press("Tab");
    focused = await page.evaluate(
      () => document.activeElement?.dataset.explore ?? null,
    );
  }
  assert.equal(focused, "start");
  await page.keyboard.press("Enter");
  await idle(page);
  assert.equal((await view(page)).scene, "s-open");
  assert.match((await view(page)).spoken, /1 of 9 on this route/);
  await page.keyboard.press("ArrowRight");
  await idle(page);
  assert.equal((await view(page)).scene, "s-overview");
  // One detail: ArrowDown opens the branch menu (two choices), Enter picks, ArrowUp returns.
  await page.keyboard.press("ArrowDown");
  await page.getByRole("menu").waitFor();
  await page.keyboard.press("Enter");
  await idle(page);
  assert.equal((await view(page)).stack, 1);
  await page.keyboard.press("ArrowUp");
  await idle(page);
  assert.deepEqual(
    [(await view(page)).scene, (await view(page)).stack],
    ["s-overview", 0],
  );
  // The map by key; Escape closes it.
  await page.keyboard.press("m");
  await page.locator("[data-slot='explore-map']").waitFor();
  await page.keyboard.press("Escape");
  await idle(page);
  assert.equal((await view(page)).map, false);
  // The Map control reached by Tab opens it; Escape closes it and focus returns to the control.
  let onMap = false;
  for (let n = 0; n < 20 && !onMap; n++) {
    await page.keyboard.press("Tab");
    onMap = await page.evaluate(
      () => document.activeElement?.dataset.storyControl === "map",
    );
  }
  assert.ok(onMap, "Tab reaches the Map control");
  await page.keyboard.press("Enter");
  await page.locator("[data-slot='explore-map']").waitFor();
  assert.ok(
    await page.evaluate(() =>
      Boolean(document.activeElement?.closest("[data-slot='explore-map']")),
    ),
    "focus moves into the map",
  );
  await page.keyboard.press("Escape");
  await idle(page);
  assert.equal((await view(page)).map, false);
  assert.equal(
    await page.evaluate(() => document.activeElement?.dataset.storyControl),
    "map",
    "focus returns to the Map control",
  );
  for (let n = 0; n < 12; n++) {
    if (await page.locator("[data-slot='explore-ending']").count()) break;
    await page
      .locator("body")
      .focus()
      .catch(() => undefined);
    await page.keyboard.press("ArrowRight");
    await idle(page);
  }
  assert.equal((await view(page)).scene, "s-next");
  assert.ok(await page.locator("[data-slot='explore-ending']").count());
  // Home leads back to the opening.
  await page.keyboard.press("Home");
  await idle(page);
  assert.equal((await view(page)).view, "opening");
  assert.deepEqual(errors, []);
  const video = page.video();
  await context.close();
  if (video) await rename(await video.path(), `${out}keyboard-only.webm`);
  await rm(`${out}video/`, { recursive: true, force: true });
});

// 13. Timing on the 40-scene story.
await test("map on a long story: the current scene, or the section holding it, is in view when the map opens", async () => {
  // 12 steps end inside a (collapsed) section of the stress story, 20 on a plain route scene.
  for (const [width, height, steps] of [
    [1280, 800, 12],
    [1280, 800, 20],
    [390, 844, 12],
    [390, 844, 20],
  ]) {
    const tag = `${width} after ${steps}`;
    const { page, context, errors } = await open({
      width,
      height,
      query: "story=stress&long=1",
    });
    await page.locator("[data-explore='start']").click();
    await idle(page);
    for (let n = 0; n < steps; n++) await press(page, "continue");
    const scene = (await view(page)).scene;
    await page.keyboard.press("m");
    await page.locator("[data-slot='explore-map']").waitFor();
    await idle(page);
    const seen = await page.evaluate(() => {
      const map = document.querySelector("[data-slot='explore-map']");
      const row =
        map.querySelector("[aria-current='location']") ??
        map.querySelector("[data-holds-current]");
      if (!row) return { found: false };
      let box = row.parentElement;
      while (box && box.scrollHeight <= box.clientHeight)
        box = box.parentElement;
      const r = row.getBoundingClientRect();
      const b = (box ?? document.documentElement).getBoundingClientRect();
      return {
        found: true,
        scene: row.getAttribute("data-map-go"),
        section: row.getAttribute("data-map-section"),
        scrolled: Boolean(box && box.scrollTop > 0),
        inside: r.top >= b.top && r.bottom <= b.bottom,
      };
    });
    assert.ok(seen.found, `${tag}: the map marks the current scene`);
    if (steps === 12)
      assert.ok(
        seen.section && scene.startsWith(seen.section),
        `${tag}: the current scene ${scene} sits in a collapsed section (${seen.section})`,
      );
    else
      assert.equal(seen.scene, scene, `${tag}: the current row is the scene`);
    assert.ok(seen.scrolled, `${tag}: the list is scrolled`);
    assert.ok(seen.inside, `${tag}: the current row is in view`);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

await test("timing: study 8 budgets on the 40-scene story", async () => {
  const results = {};
  for (const [label, width, height, shellBudget] of [
    ["desktop", 1280, 800, 55],
    ["phone", 390, 844, 60],
  ]) {
    const { page, context, errors } = await open({
      width,
      height,
      query: "story=stress",
    });
    const shell = await page.evaluate(() => window.exploreHarness.shellMs());
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    const work = async () => {
      const { metrics } = await cdp.send("Performance.getMetrics");
      const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
      return (m.ScriptDuration + m.LayoutDuration) * 1000;
    };
    const timed = (fn) =>
      page.evaluate(async (body) => {
        const started = performance.now();
        await new Function(`return (${body})()`)();
        await window.exploreHarness.idle();
        return performance.now() - started;
      }, fn.toString());
    // DG-361: choosing a route redraws the chooser, the line map and the cards; Start then
    // opens the route's first scene.
    const routeSwitch = await timed(() =>
      document
        .querySelector(
          "[data-explore='route-choice'][data-route='technical'] [role='radio']",
        )
        .click(),
    );
    // A desktop draws the wide map (its chosen lane); a phone only the chosen route's stop list.
    assert.equal(
      await page
        .locator(
          label === "desktop"
            ? "[data-explore='map-lane'][aria-pressed='true']"
            : "[data-explore='route-stops']",
        )
        .getAttribute("data-route"),
      "technical",
      "the page follows the chosen route",
    );
    const routeStart = await timed(() =>
      document.querySelector("[data-explore='start']").click(),
    );
    // Study 8 defines the 5 ms budget over warm actions ("script and layout of any action,
    // warm"). The first Continue in a tab also mounts the phone strip's "More" menu for the
    // first time (cold code, paid once per page): warm up with one Continue and Back, keep
    // that cold cost as information, and assert the budget on the warm loop.
    const coldBefore = await work();
    await timed(() =>
      document
        .querySelector(
          "[data-slot='story-control-strip'] [data-story-control='continue']",
        )
        .click(),
    );
    const coldAction = (await work()) - coldBefore;
    await timed(() =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
      ),
    );
    const switches = [];
    const actions = [];
    for (let n = 0; n < 8; n++) {
      const before = await work();
      switches.push(
        await timed(() =>
          document
            .querySelector(
              "[data-slot='story-control-strip'] [data-story-control='continue']",
            )
            .click(),
        ),
      );
      actions.push((await work()) - before);
    }
    const mapRender = await timed(() =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "m", bubbles: true }),
      ),
    );
    assert.ok(
      await page.locator("[data-slot='explore-map']").count(),
      "map opened",
    );
    // `idle()` waits two frames (about 33 ms) after the step: subtract them from every timing.
    const frame = await page.evaluate(async () => {
      const t = performance.now();
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
      return performance.now() - t;
    });
    const less = (ms) => Math.max(0, ms - frame);
    results[label] = {
      shell: Math.round(shell),
      routeSwitch: Math.round(less(routeSwitch)),
      routeStart: Math.round(less(routeStart)),
      sceneSwitchMax: Math.round(less(Math.max(...switches))),
      mapRender: Math.round(less(mapRender)),
      actionWorkMax: Number(Math.max(...actions).toFixed(1)),
      coldFirstAction: Number(coldAction.toFixed(1)),
      idleFrames: Math.round(frame),
    };
    assert.ok(shell <= shellBudget, `${label} shell ${shell} ms`);
    assert.ok(
      less(routeSwitch) <= 45,
      `${label} route switch ${routeSwitch} ms`,
    );
    assert.ok(less(routeStart) <= 45, `${label} route start ${routeStart} ms`);
    assert.ok(
      less(Math.max(...switches)) <= 45,
      `${label} scene switch ${switches}`,
    );
    assert.ok(less(mapRender) <= 45, `${label} map render ${mapRender} ms`);
    assert.ok(
      Math.max(...actions) <= 5,
      `${label} script and layout ${actions}`,
    );
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(`# timing ${JSON.stringify(results)}`);
});

// Screenshots: opening, scene with choices, map, ending; light and dark; 1280 and 390.
await test("screenshots", async () => {
  for (const theme of ["light", "dark"])
    for (const [width, height] of [
      [1280, 800],
      [390, 844],
    ]) {
      const tag = `${theme}-${width}`;
      const { page, context } = await open({ width, height, theme });
      await shot(page, `opening-${tag}`);
      await page.locator("[data-explore='start']").click();
      await idle(page);
      await press(page, "continue");
      await shot(page, `scene-choices-${tag}`);
      await page.keyboard.press("m");
      await page.locator("[data-slot='explore-map']").waitFor();
      await idle(page);
      await shot(page, `map-${tag}`);
      await page.keyboard.press("Escape");
      for (
        let n = 0;
        n < 10 && !(await page.locator("[data-slot='explore-ending']").count());
        n++
      )
        await press(page, "continue");
      await page
        .locator("[data-slot='explore-ending']")
        .scrollIntoViewIfNeeded();
      await shot(page, `ending-${tag}`);
      await context.close();

      const stress = await open({
        width,
        height,
        theme,
        query: "story=stress&long=1",
      });
      await noHorizontalScroll(stress.page, `stress opening ${tag}`);
      await shot(stress.page, `stress-opening-${tag}`);
      await stress.page.locator("[data-explore='start']").click();
      await idle(stress.page);
      for (let n = 0; n < 12; n++) await press(stress.page, "continue");
      await noHorizontalScroll(stress.page, `stress scene ${tag}`);
      await shot(stress.page, `stress-scene-${tag}`);
      await stress.page.keyboard.press("m");
      await stress.page.locator("[data-slot='explore-map']").waitFor();
      await idle(stress.page);
      await noHorizontalScroll(stress.page, `stress map ${tag}`);
      await shot(stress.page, `stress-map-${tag}`);
      await stress.context.close();
    }
  note(`screenshots in ${out}: ${(await readdir(out)).length} files`);
});

await browser.close();
await server.close();
if (failures) {
  console.log(`# ${failures} failed`);
  process.exit(1);
}
console.log("# all passed");
