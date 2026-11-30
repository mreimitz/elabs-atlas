/**
 * DG-368 browser proof of the slide editor's Build mode and beat scrubber (milestones "Build
 * mode: click to add or remove, numbered badges, drag to reorder, with previous, effect and
 * behaviour per step, clear builds" and "Beat scrubber under the canvas; exit effects play in
 * the player"), on the shipped `SlidesPane` in its harness (tests/story-player/build-mode-harness/)
 * served by a throwaway Vite server on port 5368 + the local testPortOffset (override with
 * ATLAS_BUILD_PORT). It writes nothing outside its evidence folder (default
 * `.local/evidence/DG-368-build-mode`, override with ATLAS_EVIDENCE); needs no database, no `pnpm dev`.
 *
 * It proves, in Chromium:
 * - two clicks on the canvas write tests/fixtures/stories-rework/operations/build-order.after.md
 *   byte for byte from base.md, each one source write, with badges 1 and 2; one Undo takes back
 *   one click;
 * - the scrubber under the canvas follows the last beat, and its beats show the opening and each
 *   step (the stage's `data-sv-state`), by keyboard;
 * - drag in the list, Move later (keyboard), With previous, behaviour, effect, exit effect,
 *   speed, delay, easing each write one line through the operations; leaving at step 1 is
 *   refused with its sentence and writes nothing; the effect lists are the design's;
 * - a click on a built element removes it with all its keys; Clear builds gives base.md back;
 * - an exit effect plays in the player (`data-sv-exit`, a running animation) and not with
 *   reduced motion;
 * - a reader gets no Build toggle, no scrubber; light and dark screenshots, no page error.
 *
 * Run: node scripts/tests/story-build-mode-browser.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_BUILD_PORT ?? testPort(5368));
const out =
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(
    new URL("../../.local/evidence/DG-368-build-mode/", import.meta.url),
  );
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const read = (path) => readFileSync(`${root}${path}`, "utf8");
const base = read("tests/fixtures/stories-rework/base.md");
const orderAfter = read(
  "tests/fixtures/stories-rework/operations/build-order.after.md",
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
    entries: ["tests/story-player/build-mode-harness/index.html"],
  },
});
await server.listen();
const harnessUrl = `http://127.0.0.1:${port}/tests/story-player/build-mode-harness/index.html`;

const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);

async function open({
  width = 1280,
  height = 860,
  theme = "light",
  query = "",
  reducedMotion = "no-preference",
} = {}) {
  const page = await browser.newPage({
    viewport: { width, height },
    reducedMotion,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${harnessUrl}?theme=${theme}${query}`, {
    waitUntil: "domcontentloaded",
    timeout: 120000,
  });
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 120000 });
  await page.waitForSelector('[data-slot="story-slides"]', { timeout: 20000 });
  return { page, errors };
}

const text = (page) => page.evaluate(() => window.harness.text());
const edits = (page) => page.evaluate(() => window.harness.edits.length);
const lineOf = (source, id) =>
  source.split("\n").find((l) => l.includes(`{#${id} `));

/** One action writes the source exactly once; returns the new text. */
async function oneWrite(page, action, what) {
  const before = await edits(page);
  await action();
  await page.waitForFunction((n) => window.harness.edits.length > n, before, {
    timeout: 5000,
  });
  await page.waitForTimeout(100);
  assert.equal(await edits(page), before + 1, `${what}: one source write`);
  return text(page);
}

/** The step state the stage shows for element `id` (`data-sv-state`), or null without a build. */
const stateOf = (page, id, scope = '[data-slot="story-slide-stage"]') =>
  page.evaluate(
    ({ id, scope }) => {
      const host = document.querySelector(`${scope} [data-slide-id]`);
      const el = host?.shadowRoot?.querySelector(
        `.sv-layer .pr-slide [data-id="${id}"]`,
      );
      return el ? el.getAttribute("data-sv-state") : "missing";
    },
    { id, scope },
  );

const badges = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll("[data-build-target]")].map((t) => [
        t.getAttribute("data-build-target"),
        t.querySelector("[data-build-badge]")?.textContent ?? null,
      ]),
    ),
  );

const target = (page, id) => page.locator(`[data-build-target="${id}"]`);
const row = (page, id) => page.locator(`li[data-build-row="${id}"]`);

async function choose(page, id, setting, option) {
  await row(page, id).locator(`[data-build-setting="${setting}"]`).click();
  const listbox = page.getByRole("listbox");
  await listbox.waitFor();
  const options = await listbox.getByRole("option").allTextContents();
  await listbox.getByRole("option", { name: option, exact: true }).click();
  return options;
}

try {
  // ---- Add, badges, scrubber, undo ----
  let afterClicks;
  {
    const { page, errors } = await open();
    assert.equal(
      await page.locator('[data-slot="story-beat-scrubber"]').count(),
      0,
      "a slide without builds has one beat: no scrubber",
    );
    const toggle = page.locator('[data-slot="story-build-toggle"]');
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    await page.waitForSelector("[data-story-build-layer] [data-build-target]");
    assert.equal(await page.locator("[data-story-box-layer]").count(), 0);
    assert.equal(
      await page.locator('[data-slot="story-build-panel"]').count(),
      1,
    );
    assert.equal(await page.locator('[data-slot="story-panel"]').count(), 0);
    assert.deepEqual(await badges(page), {
      "b-sources": null,
      "b-engine": null,
    });
    note(
      "Build mode: targets for the slide's elements, the build list in the panel's place",
    );

    const once = await oneWrite(
      page,
      () => target(page, "b-sources").click(),
      "add b-sources",
    );
    assert.match(lineOf(once, "b-sources"), / reveal=1-\}$/);
    const twice = await oneWrite(
      page,
      () => target(page, "b-engine").click(),
      "add b-engine",
    );
    assert.equal(
      twice,
      orderAfter,
      "two clicks write build-order.after.md byte for byte",
    );
    assert.deepEqual(await badges(page), { "b-sources": "1", "b-engine": "2" });
    assert.equal(
      await target(page, "b-engine").getAttribute("aria-label"),
      "Remove b-engine from the build (step 2)",
    );
    note("two clicks: build-order.after.md byte for byte, badges 1 and 2");

    const scrubber = page.locator('[data-slot="story-beat-scrubber"]');
    await scrubber.waitFor();
    assert.equal(await scrubber.getAttribute("data-beat"), "2");
    assert.equal(
      await page.locator('[data-slot="story-beat-position"]').textContent(),
      "Step 2 of 2",
    );
    assert.equal(await stateOf(page, "b-engine"), "shown");
    await page.screenshot({ path: `${out}light-1280-build-mode.png` });
    const thumb = scrubber.getByRole("slider");
    await thumb.focus();
    await page.keyboard.press("Home");
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-slot="story-beat-scrubber"]')
          ?.getAttribute("data-beat") === "0",
    );
    assert.equal(await stateOf(page, "b-sources"), "hidden");
    assert.equal(await stateOf(page, "b-engine"), "hidden");
    assert.equal(
      await target(page, "b-engine").getAttribute("data-build-hidden"),
      "true",
      "a hidden element keeps its target, drawn quieter",
    );
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-slot="story-beat-scrubber"]')
          ?.getAttribute("data-beat") === "1",
    );
    assert.equal(await stateOf(page, "b-sources"), "shown");
    assert.equal(await stateOf(page, "b-engine"), "hidden");
    assert.equal(
      await page.locator('[data-slot="story-beat-position"]').textContent(),
      "Step 1 of 2",
    );
    await page.screenshot({ path: `${out}light-1280-scrubbed.png` });
    note(
      "the scrubber shows the last beat, then the opening and step 1 by keyboard",
    );

    await page.locator('[data-slot="story-undo"]').click();
    await page.waitForFunction((t) => window.harness.text() === t, once);
    note("one Undo takes back one click");
    await page.locator('[data-slot="story-redo"]').click();
    await page.waitForFunction((t) => window.harness.text() === t, orderAfter);
    afterClicks = await text(page);
    assert.deepEqual(errors, [], "no page error");
    await page.close();
  }

  // ---- Reorder, with previous, behaviour, effects, timing, remove, clear ----
  {
    const { page, errors } = await open();
    await page.evaluate((t) => window.harness.setText(t), afterClicks);
    await page.locator('[data-slot="story-build-toggle"]').click();
    await row(page, "b-engine").waitFor();
    const order = () =>
      page.$$eval("li[data-build-row]", (rows) =>
        rows.map((r) => [
          r.getAttribute("data-build-row"),
          r.getAttribute("data-build-step"),
        ]),
      );
    assert.deepEqual(await order(), [
      ["b-sources", "1"],
      ["b-engine", "2"],
    ]);

    let now = await oneWrite(
      page,
      () =>
        row(page, "b-engine")
          .locator("[data-build-grip]")
          .dragTo(row(page, "b-sources")),
      "drag b-engine before b-sources",
    );
    assert.match(lineOf(now, "b-engine"), / reveal=1-\}$/);
    assert.match(lineOf(now, "b-sources"), / reveal=2-\}$/);
    assert.deepEqual(await order(), [
      ["b-engine", "1"],
      ["b-sources", "2"],
    ]);
    note("drag in the list reorders the steps (one write)");

    now = await oneWrite(
      page,
      async () => {
        await row(page, "b-engine")
          .locator('[data-build-move="later"]')
          .focus();
        await page.keyboard.press("Enter");
      },
      "Move later by keyboard",
    );
    assert.equal(now, orderAfter);
    note("Move later by keyboard puts it back: build-order.after.md again");

    now = await oneWrite(
      page,
      () => row(page, "b-engine").locator("[data-build-with-previous]").click(),
      "with previous",
    );
    assert.match(lineOf(now, "b-engine"), / reveal=1-\}$/);
    assert.deepEqual(await badges(page), { "b-sources": "1", "b-engine": "1" });
    now = await oneWrite(
      page,
      () => row(page, "b-engine").locator("[data-build-with-previous]").click(),
      "apart again",
    );
    assert.equal(now, orderAfter);
    note("With previous joins a step (equal badges) and parts it again");

    const behaviours = await choose(
      page,
      "b-sources",
      "behaviour",
      "Appears, then leaves",
    );
    assert.deepEqual(behaviours, ["Appears", "Appears, then leaves", "Leaves"]);
    await page.waitForFunction(() =>
      / reveal=1\}$/m.test(window.harness.text()),
    );
    now = await text(page);
    assert.match(lineOf(now, "b-sources"), / reveal=1\}$/);
    const exits = await choose(page, "b-sources", "exit", "Disappear");
    assert.deepEqual(
      exits,
      ["Default", "Disappear"],
      "the exit list is the design's",
    );
    await page.waitForFunction(() =>
      /b-sources[^\n]* reveal=1 exit=disappear\}/.test(window.harness.text()),
    );
    const withExit = await text(page);
    const count = await edits(page);
    await choose(page, "b-sources", "behaviour", "Leaves");
    const refusal = page.locator('[data-slot="story-build-refusal"]');
    await refusal.waitFor();
    assert.match(await refusal.textContent(), /needs a step before it/);
    assert.equal(
      await edits(page),
      count,
      "a refused behaviour writes nothing",
    );
    assert.equal(await text(page), withExit);
    note(
      "behaviour writes the range step, exit effect from the design, leaving at step 1 is refused",
    );

    const effects = await choose(page, "b-engine", "animate", "Slide up");
    assert.deepEqual(
      effects,
      ["Default", "Appear", "Slide up", "Grow"],
      "the effect list is the design's",
    );
    await page.waitForFunction(() =>
      /animate=slide-up/.test(window.harness.text()),
    );
    await choose(page, "b-engine", "speed", "Fast (200 ms)");
    await page.waitForFunction(() => /speed=fast/.test(window.harness.text()));
    now = await oneWrite(
      page,
      async () => {
        const delay = row(page, "b-engine").locator(
          '[data-build-setting="delay"]',
        );
        await delay.fill("5");
        await delay.press("Enter");
      },
      "delay",
    );
    await choose(page, "b-engine", "easing", "Enter");
    await page.waitForFunction(() =>
      /easing=enter/.test(window.harness.text()),
    );
    now = await text(page);
    assert.equal(
      lineOf(now, "b-engine"),
      ":::box{#b-engine x=36 y=10 w=28 h=40 reveal=2- animate=slide-up speed=fast delay=5 easing=enter}",
    );
    await page.screenshot({ path: `${out}light-1280-settings.png` });
    note(
      "effect, speed, delay and easing write their keys in the contract's order",
    );

    now = await oneWrite(
      page,
      () => target(page, "b-engine").click(),
      "click removes b-engine",
    );
    assert.equal(lineOf(now, "b-engine"), lineOf(base, "b-engine"));
    note("a click on a built element removes it with all its keys");

    now = await oneWrite(
      page,
      () => page.locator('[data-slot="story-build-clear"]').click(),
      "Clear builds",
    );
    assert.equal(now, base, "Clear builds gives base.md back");
    await page.locator('[data-slot="story-build-empty"]').waitFor();
    note("Clear builds removes every build in one write");

    await page.locator('[data-slot="story-build-toggle"]').click();
    await page.waitForSelector("[data-story-box-layer]");
    assert.equal(await page.locator("[data-story-build-layer]").count(), 0);
    note("Build mode off: the slot and box layers are back");
    assert.deepEqual(errors, [], "no page error");
    await page.close();

    // ---- Exit effect plays in the player ----
    for (const reducedMotion of ["no-preference", "reduce"]) {
      const { page, errors } = await open({
        query: "&player=1",
        reducedMotion,
      });
      await page.evaluate((t) => window.harness.setText(t), withExit);
      const scope = '[data-slot="harness-player"]';
      await page.evaluate(() => window.harness.setBeat(1));
      await page.waitForFunction(
        (scope) =>
          document
            .querySelector(`${scope} [data-slide-id]`)
            ?.shadowRoot?.querySelector('.pr-slide [data-id="b-sources"]')
            ?.getAttribute("data-sv-state") === "shown",
        scope,
      );
      await page.evaluate(() => window.harness.setBeat(2));
      const played = await page.waitForFunction((scope) => {
        const el = document
          .querySelector(`${scope} [data-slide-id]`)
          ?.shadowRoot?.querySelector('.pr-slide [data-id="b-sources"]');
        if (!el || el.getAttribute("data-sv-state") !== "hidden") return null;
        return {
          exit: el.getAttribute("data-sv-exit"),
          running: el.getAnimations().length,
        };
      }, scope);
      const { exit, running } = await played.jsonValue();
      assert.equal(
        exit,
        "disappear",
        "the exit is marked on the leaving element",
      );
      if (reducedMotion === "reduce")
        assert.equal(running, 0, "reduced motion: no exit animation");
      else assert.ok(running > 0, "the exit animation runs");
      note(
        `exit effect in the player, motion ${reducedMotion}: ${running} animation(s)`,
      );
      assert.deepEqual(errors, [], "no page error");
      await page.close();
    }
  }

  // ---- Reader; dark; phone ----
  {
    const { page, errors } = await open({ query: "&reader=1" });
    await page.evaluate((t) => window.harness.setText(t), orderAfter);
    await page.waitForTimeout(200);
    assert.equal(
      await page.locator('[data-slot="story-build-toggle"]').count(),
      0,
    );
    assert.equal(
      await page.locator('[data-slot="story-beat-scrubber"]').count(),
      0,
    );
    note("a reader gets no Build toggle and no scrubber");
    assert.deepEqual(errors, [], "no page error");
    await page.close();
  }
  for (const [theme, width, height] of [
    ["dark", 1280, 860],
    ["light", 390, 844],
    ["dark", 390, 844],
  ]) {
    const { page, errors } = await open({ theme, width, height });
    await page.evaluate((t) => window.harness.setText(t), orderAfter);
    await page.locator('[data-slot="story-build-toggle"]').click();
    await page.waitForSelector('[data-build-badge="2"]');
    await page.locator('[data-slot="story-beat-scrubber"]').waitFor();
    await page.screenshot({ path: `${out}${theme}-${width}-build-mode.png` });
    note(`${theme} ${width}px: badges, list and scrubber drawn`);
    assert.deepEqual(errors, [], "no page error");
    await page.close();
  }
  console.log(`evidence: ${out}`);
} finally {
  await browser.close();
  await server.close();
}
