/**
 * DG-370 slide links in a real browser (RS-32 plan 3.8, operations contract linkElement).
 *
 * Over the links harness (tests/story-player/links-harness/: the reader with the real slide
 * adapter on the corporate design), it proves in Chromium:
 * - a click on a slide's linked box, and Enter on its linked words, lands on the target scene as
 *   a go-to that keeps the way back (one frame, the derived connection named), with no page jump;
 * - Return comes back to the source scene and the beat the link left (the second beat);
 * - the storyline draws the link under its slide as a link chip, apart from the slide's detour,
 *   with the target's number on the route, and the legend names links.
 *
 * Over the slot harness (tests/story-player/slot-harness/: the real slot layer), it proves the
 * slot editor's words Link button: select words, pick a scene by its plain label, and the slot's
 * line becomes `[words](#scene)` with every other byte unchanged.
 *
 * Screenshots (light and dark) of the storyline with a link and of the Link control go to
 * ATLAS_EVIDENCE (default .evidence/DG-370/). Writes nothing else; needs no database.
 *
 * Run: node scripts/tests/story-links-browser.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_LINKS_PORT ?? testPort(5370));
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.evidence/DG-370/", import.meta.url))
).replace(/\/+$/, "")}/`;
await mkdir(out, { recursive: true });
const STORY = readFileSync(
  `${root}tests/story-player/links-harness/links-story.md`,
  "utf8",
);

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
    entries: [
      "tests/story-player/links-harness/index.html",
      "tests/story-player/slot-harness/index.html",
    ],
  },
});
await server.listen();
const base = `http://127.0.0.1:${port}/tests/story-player`;
const browser = await chromium.launch();
let failures = 0;

async function open(harness, ready, { theme = "light", query = "" } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: "reduce",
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
  await page.goto(`${base}/${harness}/index.html?${params}`, {
    waitUntil: "domcontentloaded",
    timeout: 90_000,
  });
  await page.waitForFunction(
    () => document.documentElement.dataset.harness === "ready",
    null,
    { timeout: 60_000 },
  );
  if (ready) await page.evaluate(ready);
  return { page, context, errors };
}

const openReader = (options) =>
  open("links-harness", () => window.linksHarness.idle(), options);
const idle = (page) => page.evaluate(() => window.linksHarness.idle());
const state = (page) => page.evaluate(() => window.linksHarness.state());

async function check(name, run) {
  try {
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`not ok - ${name}\n  ${error?.stack ?? error}`);
  }
}

/** Waits until the reader shows `node` (the session settled). */
async function landed(page, node) {
  await page.waitForFunction(
    (want) => window.linksHarness.state()?.node === want,
    node,
    { timeout: 10_000 },
  );
  await idle(page);
}

/** The shown slide's element matching `selector`, inside the slide's shadow root. */
function inSlide(page, selector) {
  return page
    .locator("[data-explore='stage'] [data-story-stage]:not([hidden])")
    .locator(selector);
}

const LINK = "link:s-open:s-detail";

async function startReading(page) {
  await page.locator("[data-explore='start']").click();
  await landed(page, "s-open");
  await page.locator("[data-slot='explore-scene']").waitFor();
}

/** Return, as the reader offers it: its own control, or Continue when the two name one place. */
async function pressReturn(page) {
  const control = page.locator(
    "[data-story-control='return'], [data-story-control='continue'][aria-label^='Return']",
  );
  await control.first().click();
}

for (const how of ["click on the linked box", "Enter on the linked words"]) {
  await check(
    `reader: a ${how} is a go-to; Return comes back to the scene and beat`,
    async () => {
      const { page, context, errors } = await openReader();
      try {
        await startReading(page);
        // The agenda's second beat: the link must bring the reader back to it.
        await page.keyboard.press("ArrowRight");
        await page.waitForFunction(
          () => window.linksHarness.state()?.beat === 1,
        );
        await idle(page);
        const page0 = await page.evaluate(
          () => location.pathname + location.search,
        );
        if (how.startsWith("click")) {
          const box = inSlide(page, "[data-id='b-go'][data-link-scene]");
          assert.equal(await box.getAttribute("data-link-scene"), "s-detail");
          assert.equal(await box.getAttribute("role"), "link");
          await box.click();
        } else {
          const words = inSlide(page, "a[data-link-scene='s-detail']");
          assert.equal(await words.textContent(), "the detail");
          await words.focus();
          await page.keyboard.press("Enter");
        }
        await landed(page, "s-detail");
        const at = await state(page);
        assert.deepEqual(
          at,
          {
            node: "s-detail",
            beat: 0,
            stack: [{ origin: "s-open", beat: 1, via: LINK }],
          },
          "a go-to that keeps the way back through the derived link",
        );
        // The page did not follow the anchor: same document, and the hash is the session's
        // position (`#story/<id>/<scene>`), never the slide's `#s-detail`.
        const where = await page.evaluate(() => ({
          page: location.pathname + location.search,
          hash: location.hash,
        }));
        assert.equal(where.page, page0, "the page did not navigate");
        assert.equal(
          where.hash,
          "#story/links/s-detail",
          "the session's own hash",
        );
        await pressReturn(page);
        await landed(page, "s-open");
        assert.deepEqual(
          await state(page),
          { node: "s-open", beat: 1, stack: [] },
          "Return comes back to the agenda's second beat",
        );
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    },
  );
}

for (const theme of ["light", "dark"]) {
  await check(
    `storyline (${theme}): the link is a chip apart from the detour`,
    async () => {
      const { page, context, errors } = await openReader({ theme });
      try {
        const strip = page
          .locator(
            "[data-explore='storyline-strip'], [data-slot='storyline-strip']",
          )
          .first();
        const link = page.locator(
          `[data-explore='link'][data-connection='${LINK}']`,
        );
        await link.waitFor();
        assert.equal(await link.getAttribute("data-scene"), "s-detail");
        const shown = (
          await link.locator("[aria-hidden='true']:not(svg)").innerText()
        )
          .replace(/\s+/g, " ")
          .trim();
        assert.equal(shown, "3 Detail", "the target's route number and title");
        assert.equal(
          await link.locator(".sr-only").textContent(),
          "Links to 3 Detail",
        );
        // Not a control: the reading page's control budget stays as it is.
        assert.equal(
          await link.evaluate((el) => el.closest("button, a, [role='button']")),
          null,
        );
        // Apart from the detour of the same slide.
        const detour = page
          .locator(
            "[data-explore='detour'][data-connection='cn-aside'], [data-connection='cn-aside']",
          )
          .first();
        await detour.waitFor();
        assert.notEqual(
          await detour.getAttribute("data-explore"),
          "link",
          "the detour is not drawn as a link",
        );
        await page.locator("[data-explore='legend-link']").waitFor();
        // One detour and one link under the agenda: the row holds both whole, with no scroll box
        // a mouse alone could scroll, and its label names links too.
        const fit = await link.evaluate((el) => {
          const row = el.closest("[data-explore='chip-row']");
          const box = el.getBoundingClientRect();
          const area = row.getBoundingClientRect();
          return {
            chips: row.querySelectorAll(
              "[data-explore='detour'], [data-explore='link']",
            ).length,
            inside:
              box.top >= area.top - 0.5 &&
              box.bottom <= area.bottom + 0.5 &&
              box.left >= area.left - 0.5 &&
              box.right <= area.right + 0.5,
            scrolls: row.scrollHeight > row.clientHeight + 0.5,
            label: document
              .querySelector("[data-explore='chip-row-label']")
              ?.textContent.trim(),
          };
        });
        assert.deepEqual(
          fit,
          {
            chips: 2,
            inside: true,
            scrolls: false,
            label: "Detours and links",
          },
          "the link chip lies whole inside its row, beside the detour",
        );
        void strip;
        await page.screenshot({ path: `${out}storyline-link-${theme}.png` });
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    },
  );
}

/** Selects the words `text` inside the open slot editor. */
async function selectWords(page, text) {
  await page.evaluate((words) => {
    const editor = document.querySelector(
      "[data-slot='story-slot-editor-text'] .ProseMirror",
    );
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent.indexOf(words);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + words.length);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    throw new Error(`no words ${words}`);
  }, text);
}

for (const theme of ["light", "dark"]) {
  await check(
    `slot editor (${theme}): the words Link button writes a scene link`,
    async () => {
      const { page, context, errors } = await open("slot-harness", null, {
        theme,
      });
      try {
        await page.evaluate(
          (text) => window.slotHarness.setSource(text),
          STORY,
        );
        await page.evaluate(() => window.slotHarness.go("s-next"));
        const target = page
          .locator(
            "[data-slot-target]:not([data-slot-target='title']):not([data-slot-target='subtitle'])",
          )
          .first();
        await target.click();
        await page
          .locator("[data-slot='story-slot-editor-text'] .ProseMirror")
          .waitFor();
        const button = page.locator("[data-slot='story-words-link']");
        await button.waitFor();
        assert.equal(await button.isDisabled(), true, "no words selected yet");
        await selectWords(page, "Plain words");
        await page.waitForFunction(
          () =>
            !document.querySelector("[data-slot='story-words-link']")?.disabled,
        );
        // The button covers no other slot target (the subtitle above the body among them).
        const covered = await button.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const editor = el
            .closest("[data-slot='story-slot-editor']")
            .getBoundingClientRect();
          const hit = (a, b) =>
            a.left < b.right &&
            b.left < a.right &&
            a.top < b.bottom &&
            b.top < a.bottom;
          return [...document.querySelectorAll("[data-slot-target]")]
            .filter((t) => !hit(t.getBoundingClientRect(), editor))
            .filter((t) => hit(t.getBoundingClientRect(), box))
            .map((t) => t.dataset.slotTarget);
        });
        assert.deepEqual(covered, [], "the Link button covers no other slot");
        const selected = await page.evaluate(() => {
          const r = window.getSelection().getRangeAt(0).getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        });
        assert.ok(selected.right > selected.left, "the words are selected");
        await button.click();
        const popover = page.locator("[data-slot='story-words-link-popover']");
        await popover.waitFor();
        // The popover is placed in a frame after it opens: read its box after two frames.
        await page.evaluate(
          () =>
            new Promise((done) =>
              requestAnimationFrame(() => requestAnimationFrame(done)),
            ),
        );
        const pop = await popover.boundingBox();
        assert.ok(
          pop.x >= selected.right ||
            pop.x + pop.width <= selected.left ||
            pop.y >= selected.bottom ||
            pop.y + pop.height <= selected.top,
          `the popover ${JSON.stringify(pop)} covers none of the selected words ${JSON.stringify(selected)}`,
        );
        assert.equal(
          await popover
            .locator("[data-slot='story-link-current']")
            .textContent(),
          "No link",
        );
        await popover.locator("[data-slot='story-link-scene']").click();
        const choices = page.locator("[data-link-choice]");
        await choices.first().waitFor();
        assert.deepEqual(
          await choices.evaluateAll((els) =>
            els.map((el) => [el.dataset.linkChoice, el.textContent.trim()]),
          ),
          [
            ["s-open", "Agenda"],
            ["s-next", "Next steps"],
            ["s-detail", "Detail"],
            ["s-aside", "Aside"],
          ],
          "every scene, by its plain title",
        );
        await page.screenshot({ path: `${out}link-control-${theme}.png` });
        await page.locator("[data-link-choice='s-detail']").click();
        await page.keyboard.press("Escape");
        await page.waitForFunction(
          () => window.slotHarness.source().includes("](#s-detail) to link."),
          null,
          { timeout: 5_000 },
        );
        const after = await page.evaluate(() => window.slotHarness.source());
        assert.equal(
          after,
          STORY.replace(
            "Plain words to link.",
            "[Plain words](#s-detail) to link.",
          ),
          "only the words' line changed",
        );
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    },
  );
}

await browser.close();
await server.close();
if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
