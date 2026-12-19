/**
 * DG-225 D2 browser proof of slot editing and embed controls, on its static harness
 * (tests/story-player/slot-harness/) served by a throwaway Vite server on port 5302 + the local testPortOffset (override
 * with ATLAS_SLOT_PORT). Writes nothing outside its evidence folder (default
 * `.local/review/story/DG-225-slot`, override with ATLAS_EVIDENCE); needs no database, no `pnpm dev`.
 *
 * It proves, in Chromium, on the pilot story (its slides are the story's scenes):
 * - typing in the cover's title rewrites only the `#` line (a byte diff of the whole source);
 * - an edit of a region (the cover's `date`) rewrites only that region's line;
 * - Enter on a slot target opens it from the keyboard; Escape leaves it and focus returns;
 * - one live editor at a time: opening another slot closes the first;
 * - a value the source cannot hold is refused with its message and changes nothing;
 * - an embed's bubble opens on its target, its panel twin shows the same values, and a change
 *   from either rewrites only the embed's line and shows in the other;
 * - a reader gets no layer, no target and nothing editable;
 * - light and dark, 1280 and 390 px wide, and a long title, with no page error.
 *
 * Run: node scripts/tests/story-slot-edit-browser.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testFixturePath } from "./helpers/dialect-fixtures.mjs";
import { testPort } from "../../server/local-settings.mjs";
/** The pilot story the harness edits (another builder's fixture): expected lines are read from it. */
const PILOT = readFileSync(
  testFixturePath("tests/fixtures/presentations/pilot-ai-analysis.md"),
  "utf8",
);
/** A slide of `story` by id: its text up to the next slide line. */
const slideOf = (story, id) =>
  story.split(/^--- /m).find((part) => part.startsWith(`{#${id} `)) ?? "";
/** The `# ` title of slide `id` in `story`, as the fixture writes it. */
const titleOf = (story, id) => slideOf(story, id).match(/^# (.*)$/m)?.[1] ?? "";
const COVER_TITLE = titleOf(PILOT, "s-cover");
/** The last line of the cover's notes, just before the notes close. */
const COVER_NOTES_END =
  slideOf(PILOT, "s-cover").match(/::notes\n(?:.*\n)*?(.*)\n::\n/)?.[1] ?? "";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_SLOT_PORT ?? testPort(5302));
const out =
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(
    new URL("../../.local/review/story/DG-225-slot/", import.meta.url),
  );
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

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
    // A worktree's node_modules is a link to the main checkout's (the brand fonts live there).
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/slot-harness/index.html"],
  },
});
await server.listen();
const harnessUrl = `http://127.0.0.1:${port}/tests/story-player/slot-harness/index.html`;
const browser = await chromium.launch();

const note = (line) => console.log(`ok - ${line}`);

async function open({ width = 1280, height = 800, query = "" } = {}) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  // The harness signals ready itself (below); `load` waits on the cold dependency build.
  await page.goto(`${harnessUrl}?${query}`, {
    waitUntil: "domcontentloaded",
    timeout: 90_000,
  });
  await page.waitForFunction(
    () => document.documentElement.dataset.harness === "ready",
    null,
    { timeout: 60_000 },
  );
  return { page, errors };
}

const source = (page) => page.evaluate(() => window.slotHarness.source());

/**
 * The lines of `after` that differ from `before`, with every other byte equal: the common
 * prefix and suffix cover all but the changed lines.
 */
function changedLines(before, after) {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++;
  const lineStart = before.lastIndexOf("\n", start - 1) + 1;
  const beforeEnd = before.indexOf("\n", before.length - end);
  const afterEnd = after.indexOf("\n", after.length - end);
  return {
    before: before.slice(lineStart, beforeEnd < 0 ? undefined : beforeEnd),
    after: after.slice(lineStart, afterEnd < 0 ? undefined : afterEnd),
    prefix: before.slice(0, lineStart) === after.slice(0, lineStart),
    suffix:
      before.slice(beforeEnd < 0 ? before.length : beforeEnd) ===
      after.slice(afterEnd < 0 ? after.length : afterEnd),
  };
}

const editors = (page) => page.locator('[data-slot="story-slot-editor"]');
const surfaces = (page) => page.locator(".ProseMirror");
/** An opened slot: its editor drawn and holding the focus (the engine is made asynchronously). */
const opened = (page) =>
  page
    .locator('[data-slot="story-slot-editor"] .ProseMirror-focused')
    .waitFor();
const shot = (page, name) =>
  page.screenshot({ path: `${out}${name}.png`, fullPage: true });

try {
  // ── Title, region, Escape, one editor ─────────────────────────────────────────────────
  {
    const { page, errors } = await open();
    const initial = await source(page);
    await page.locator('[data-slot-target="title"]').click();
    await opened(page);
    assert.equal(await surfaces(page).count(), 1, "one live editor");
    await page.keyboard.type(" Really");
    await page.waitForFunction(
      (typed) => window.slotHarness.source().includes(typed),
      `# ${COVER_TITLE} Really`,
    );
    const titled = await source(page);
    const diff = changedLines(initial, titled);
    assert.deepEqual(
      diff,
      {
        before: `# ${COVER_TITLE}`,
        after: `# ${COVER_TITLE} Really`,
        prefix: true,
        suffix: true,
      },
      "typing in the title rewrites only the # line",
    );
    note("typing in the title rewrites only the # line (byte diff)");

    await page.keyboard.press("Escape");
    await editors(page).waitFor({ state: "detached" });
    await page.waitForFunction(
      () =>
        document.activeElement?.getAttribute("data-slot-target") === "title",
    );
    assert.equal(await surfaces(page).count(), 0);
    note("Escape leaves the slot; focus returns to its target");

    await page.locator('[data-slot-target="date"]').click();
    await opened(page);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("May 2026");
    await page.waitForFunction(() =>
      window.slotHarness.source().includes("\nMay 2026\n"),
    );
    const dated = await source(page);
    assert.deepEqual(changedLines(titled, dated), {
      before: "April 2026",
      after: "May 2026",
      prefix: true,
      suffix: true,
    });
    note("a region edit rewrites only that region's line");

    // Opening the title while the date is open leaves the date: one editor at a time.
    await page.locator('[data-slot-target="title"]').click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-slot="story-slot-editor"]').length ===
          1 &&
        document.querySelector(
          '[data-slot="story-slot-editor"] [aria-label="Title"]',
        ),
    );
    assert.equal(await surfaces(page).count(), 1, "still one live editor");
    assert.equal(await source(page), dated, "switching slots writes nothing");
    note("opening a second slot closes the first: one live editor");
    await page.keyboard.press("Escape");
    await editors(page).waitFor({ state: "detached" });

    // Keyboard: Tab reaches the target, Enter opens it, Enter on one line leaves.
    await page.locator('[data-slot-target="subtitle"]').focus();
    await page.keyboard.press("Enter");
    await opened(page);
    await page.keyboard.press("Enter");
    await editors(page).waitFor({ state: "detached" });
    assert.equal(await source(page), dated, "Enter on one line adds no line");
    note(
      "Enter opens a slot from the keyboard; Enter on a one-line slot leaves",
    );

    // A refusal: a region the source does not lay out plainly (text after its notes) is not
    // opened; its reason shows and nothing changes. (Text the editor can escape, `::notes`,
    // is written escaped, not refused.)
    const tangled = dated.replace(
      `${COVER_NOTES_END}\n::\n`,
      `${COVER_NOTES_END}\n::\nMore date text\n`,
    );
    assert.notEqual(
      tangled,
      dated,
      "the fixture's cover notes are where expected",
    );
    await page.evaluate((text) => window.slotHarness.setSource(text), tangled);
    const edits = await page.evaluate(() => window.slotHarness.edits());
    await page.locator('[data-slot-target="date"]').click();
    await page.locator('[data-slot="slot-refusal"]').waitFor();
    const refusal = await page
      .locator('[data-slot="slot-refusal"]')
      .textContent();
    assert.match(refusal ?? "", /notes/, `refusal message: ${refusal}`);
    assert.equal(
      await editors(page).count(),
      0,
      "a refused slot is not opened",
    );
    assert.equal(await source(page), tangled, "a refusal changes nothing");
    assert.equal(await page.evaluate(() => window.slotHarness.edits()), edits);
    note(`a refusal shows its message and changes nothing ("${refusal}")`);
    assert.deepEqual(errors, []);
    await page.close();
  }

  // ── Embed bubble and its panel twin ───────────────────────────────────────────────────
  {
    const { page, errors } = await open({ query: "slide=s-missing" });
    const initial = await source(page);
    await page.locator('[data-embed-target="e-til"]').click();
    const bubble = page.locator('[data-slot="atlas-floating-toolbar"]');
    await bubble.waitFor();
    const panel = page.locator('[data-slot="story-embed-settings"]');
    await panel.waitFor();
    const bubbleMode = bubble.getByRole("button", { name: /^How it appears/ });
    assert.equal(
      await bubbleMode.getAttribute("aria-label"),
      "How it appears: Stepping",
    );
    assert.equal(
      (
        await panel.locator('[data-embed-setting="mode"]').textContent()
      )?.trim(),
      "Stepping",
    );
    assert.equal(
      await bubble
        .getByRole("button", { name: /^Lens/ })
        .getAttribute("aria-label"),
      "Lens: Visual",
    );
    assert.equal(
      (
        await panel.locator('[data-embed-setting="lens"]').textContent()
      )?.trim(),
      "Visual",
    );
    note("the embed bubble opens; its panel twin shows the same values");

    await bubbleMode.click();
    await page.locator('[role^="menuitem"]', { hasText: /^Live$/ }).click();
    await page.waitForFunction(() =>
      window.slotHarness.source().includes("mode=live"),
    );
    const moded = await source(page);
    const embedLine = changedLines(initial, moded);
    assert.ok(embedLine.prefix && embedLine.suffix);
    assert.equal(
      embedLine.after,
      embedLine.before.replace("mode=stepping", "mode=live"),
    );
    assert.match(embedLine.before, /^::story\{#e-til /);
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-embed-setting="mode"]')
          ?.textContent?.trim() === "Live",
    );
    note(
      "the bubble's choice rewrites only the embed's line; the panel follows",
    );

    await panel.locator('[data-embed-setting="lens"]').click();
    await page.getByRole("option", { name: "Technical" }).click();
    await page.waitForFunction(() =>
      window.slotHarness.source().includes("lens=technical"),
    );
    const lensed = await source(page);
    const lensLine = changedLines(moded, lensed);
    assert.ok(lensLine.prefix && lensLine.suffix);
    assert.equal(
      lensLine.after,
      lensLine.before.replace("lens=visual", "lens=technical"),
    );
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-slot="atlas-floating-toolbar"]')
          ?.querySelector('[aria-label="Lens: Technical"]') !== null,
    );
    note(
      "the panel's field rewrites only the embed's line; the bubble follows",
    );
    assert.deepEqual(errors, []);
    await page.close();
  }

  // ── Opening without typing writes nothing; a setting added to an embed without it ──────
  {
    const { page, errors } = await open({ query: "slide=s-missing" });
    const initial = await source(page);
    const edits = await page.evaluate(() => window.slotHarness.edits());
    // The title holds a highlight (`==…==`): opening and leaving it writes nothing.
    await page.locator('[data-slot-target="title"]').click();
    await opened(page);
    await page.keyboard.press("Escape");
    await editors(page).waitFor({ state: "detached" });
    assert.equal(await source(page), initial);
    assert.equal(await page.evaluate(() => window.slotHarness.edits()), edits);
    note("opening and leaving a title that holds a highlight writes nothing");

    const bare = initial.replace(
      " mode=stepping lens=visual",
      " mode=stepping",
    );
    assert.notEqual(bare, initial);
    await page.evaluate((text) => window.slotHarness.setSource(text), bare);
    await page.locator('[data-embed-target="e-til"]').click();
    const panel = page.locator('[data-slot="story-embed-settings"]');
    await panel.waitFor();
    const lens = panel.locator('[data-embed-setting="lens"]');
    assert.equal((await lens.textContent())?.trim(), "Standard");
    await lens.click();
    await page.getByRole("option", { name: "Technical" }).click();
    await page.waitForFunction(() =>
      window.slotHarness.source().includes("lens=technical"),
    );
    const added = changedLines(bare, await source(page));
    assert.ok(added.prefix && added.suffix);
    assert.match(added.before, /^::story\{#e-til .*"\}$/);
    assert.equal(added.after, added.before.replace(/\}$/, " lens=technical}"));
    note("a setting the embed lacks is added inside its braces, one line");
    assert.deepEqual(errors, []);
    await page.close();
  }

  // ── Directive text typed into a slot stays text ───────────────────────────────────────
  {
    const { page, errors } = await open();
    const embeds = () =>
      page.evaluate(() =>
        [...document.querySelectorAll(".pr-slide [data-embed]")].map((figure) =>
          figure.getAttribute("data-id"),
        ),
      );
    const before = await embeds();
    let text = await source(page);
    for (const typed of ["::notes", "::diagram{ref=x}"]) {
      await page.locator('[data-slot-target="date"]').click();
      await opened(page);
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type(typed);
      await page.keyboard.press("Escape");
      await editors(page).waitFor({ state: "detached" });
      const after = await source(page);
      const line = changedLines(text, after);
      assert.ok(line.prefix && line.suffix);
      assert.equal(line.after, `\\${typed}`);
      assert.deepEqual(await embeds(), before);
      text = after;
    }
    note("`::notes` and `::diagram{…}` typed into the date stay escaped text");
    assert.deepEqual(errors, []);
    await page.close();
  }

  // ── Reader ─────────────────────────────────────────────────────────────────────────────
  {
    const reading = await open({ query: "reader=1&long=1" });
    await shot(reading.page, "reader-long-light-1280");
    await reading.page.close();
    const { page, errors } = await open({ query: "reader=1" });
    await page.waitForTimeout(300);
    assert.equal(
      await page.locator('[data-slot="story-slot-layer"]').count(),
      0,
    );
    assert.equal(await page.locator("[data-slot-target]").count(), 0);
    assert.equal(await page.locator("[data-embed-target]").count(), 0);
    assert.equal(await page.locator('[contenteditable="true"]').count(), 0);
    await shot(page, "reader-light-1280");
    note("a reader gets no layer, no target, nothing editable");
    assert.deepEqual(errors, []);
    await page.close();
  }

  // ── Light and dark, desktop and phone, a long title ───────────────────────────────────
  for (const theme of ["light", "dark"])
    for (const width of [1280, 390]) {
      const { page, errors } = await open({
        width,
        height: width === 390 ? 844 : 800,
        query: `theme=${theme}&long=1`,
      });
      // Rescore 1, fix 5: the cover title's budget is 70 characters; the long title is over it.
      // The canvas flags the slot before it opens, and the open editor shows "n / max".
      const target = page.locator('[data-slot-target="title"]');
      assert.equal(await target.getAttribute("data-budget"), "over");
      assert.equal(
        await target.getAttribute("aria-description"),
        "Over the layout's text budget",
      );
      const closedRing = await target.evaluate(
        (el) => getComputedStyle(el).boxShadow,
      );
      const slotBox = await target.boundingBox();
      await target.click();
      await opened(page);
      const chip = page.locator('[data-slot="slot-budget"]');
      assert.equal(await chip.getAttribute("data-level"), "over");
      // Rescore 2, fix 1: the chip names its unit; the open ring is the closed one (destructive,
      // never the primary green while over); the text stays inside the slot, which scrolls; the
      // Slide tab shows the slot's budget and how far past it the text is.
      assert.match(await chip.textContent(), /^1\d\d \/ 70 characters$/);
      // The editor's text box: the open slot's first child (its ring and its scroll).
      const editorText = page.locator(
        '[data-slot="story-slot-editor"] > :first-child',
      );
      assert.equal(
        await editorText.evaluate((el) => getComputedStyle(el).boxShadow),
        closedRing,
        `${theme} ${width}: the open ring is the closed slot's over-budget ring`,
      );
      const fit = await editorText.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const layer = document
          .querySelector('[data-slot="story-slot-layer"]')
          .getBoundingClientRect();
        return {
          top: r.top,
          height: r.height,
          bottom: r.bottom,
          layerBottom: layer.bottom,
          scrolls: el.scrollHeight > el.clientHeight + 1,
          overflow: getComputedStyle(el).overflowY,
        };
      });
      assert.ok(
        Math.abs(fit.height - slotBox.height) <= 1 &&
          Math.abs(fit.top - slotBox.y) <= 1,
        `${theme} ${width}: the open editor keeps the slot's box (${fit.height} vs ${slotBox.height})`,
      );
      assert.ok(
        fit.bottom <= fit.layerBottom + 1,
        `${theme} ${width}: the open editor ends inside the slide`,
      );
      assert.ok(
        fit.scrolls && fit.overflow === "auto",
        `${theme} ${width}: text past the slot scrolls inside it`,
      );
      const panel = page.locator('[data-slot="story-slide-tab-budget"]');
      assert.equal(await panel.getAttribute("data-level"), "over");
      assert.match(
        await panel.innerText(),
        /^Text budget: 70 characters\n+1\d\d characters, \d+ over$/,
      );
      assert.match(
        await chip.getAttribute("aria-label"),
        /of 70 characters, over the layout's budget$/,
      );
      const box = await chip.boundingBox();
      assert.ok(
        box && box.y >= 0 && box.x >= 0 && box.x + box.width <= width,
        `${theme} ${width}: the budget chip is in view`,
      );
      const look = await chip.evaluate((el) => {
        const style = getComputedStyle(el);
        return [style.backgroundColor, style.color];
      });
      assert.notEqual(look[0], look[1], `${theme} ${width}: chip contrast`);
      assert.notEqual(
        look[0],
        "rgba(0, 0, 0, 0)",
        `${theme} ${width}: chip fill`,
      );
      await shot(page, `title-${theme}-${width}`);
      await page.keyboard.press("Escape");
      await page.evaluate(() => window.slotHarness.go("s-missing"));
      await page.locator('[data-embed-target="e-til"]').click();
      await page.locator('[data-slot="atlas-floating-toolbar"]').waitFor();
      await shot(page, `embed-${theme}-${width}`);
      assert.deepEqual(errors, [], `${theme} ${width}`);
      await page.close();
    }
  note("light and dark at 1280 and 390 px with a long title, no page error");
  note(
    "rescore fix 5: an over-budget title is flagged on the canvas and counts n / max",
  );
  console.log(`evidence: ${out}`);
} finally {
  await browser.close();
  await server.close();
}
