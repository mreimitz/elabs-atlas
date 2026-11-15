/**
 * DG-296 browser test: "Review follow-up" on the Present presenter view and on the Explore route
 * ending, on the harness tests/story-player/follow-up-harness/ served by a throwaway Vite server
 * on port 5196 + the local testPortOffset. The harness mounts Present and Explore through their public mount APIs over the
 * pilot shape (eleven route stops, a shared section from another story, a three-scene detour)
 * and replaces the hosted `POST /documents` with a recorder (`refuse=1`: a 403 until allowed; `refuse=busy`: a 503 until allowed).
 *
 * Checked here (planning/Roadmap/DG-296-story-follow-up/item.md): criterion 1 in the browser (fourteen entries,
 * the detour nested and labelled, no notes), criterion 2 (two deep links of the draft open
 * Explore at their scene), criterion 7 (a refused creation keeps the draft in a dialog with Copy
 * and Retry, the session stays; Retry creates), criterion 9 (the Explore ending gives the same
 * draft for the same path), and the UI states: no scene covered (disabled, "No scenes covered
 * yet"), keyboard (Tab reaches the action, Enter creates), phone width 390 (nothing clipped),
 * reduced motion (no running animation), and nothing stored or sent before the action.
 *
 * Run: node scripts/tests/story-follow-up-browser.mjs
 * Screenshots (light, dark, 1280, 390) go to ATLAS_EVIDENCE (default .review/story/DG-296/).
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_FOLLOW_UP_PORT ?? testPort(5196));
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.review/story/DG-296/", import.meta.url))
).replace(/\/+$/, "")}/`;
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const STORY = "00000000-0000-4000-8000-0000000000a1";
const SOURCE = "00000000-0000-4000-8000-0000000000b2";
const PATH = [
  "s-01",
  "s-02",
  "s-03",
  "s-04",
  "d-1",
  "d-2",
  "d-3",
  "s-05",
  "s-06",
  "s-07",
  "s-08",
  "s-09",
  "in-sec/s-sec",
  "s-11",
];
const FORBIDDEN =
  "Your account can't create documents. Copy the follow-up and share it yourself.";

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
    entries: ["tests/story-player/follow-up-harness/index.html"],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const base = `${origin}/tests/story-player/follow-up-harness/index.html`;
const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);

async function open(query, { width = 1280, height = 800, reduced, hash } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    ...(reduced ? { reducedMotion: "reduce" } : {}),
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin,
  });
  const page = await context.newPage();
  const requests = [];
  page.on("request", (r) =>
    requests.push({ method: r.method(), url: r.url() }),
  );
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}?${query}${hash ?? ""}`);
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 20000 });
  return { context, page, requests, errors };
}

const coverage = (page) =>
  page.evaluate(() => window.followUpHarness.coverage().map((e) => e.node));

/** Present: s-01..s-04, the detour d-1..d-3, Return, then on to s-11. */
async function presentPath(page) {
  await page.evaluate(async () => {
    const { session } = window.followUpHarness;
    for (let i = 0; i < 3; i++) await session.continue();
    await session.explore("c-detour");
    await session.continue();
    await session.continue();
    await session.return();
    for (let i = 0; i < 7; i++) await session.continue();
    await session.idle();
  });
}

/** Explore: the same path through the reading view's operations. */
async function explorePath(page) {
  await page.evaluate(async () => {
    const { session } = window.followUpHarness;
    await session.start("rt-main");
    await session.idle();
    const go = async (op, choice) => {
      await session.run({ op }, choice);
      await session.idle();
    };
    for (let i = 0; i < 3; i++) await go("continue");
    await go("explore", {
      edgeId: "c-detour",
      label: "Security deep dive",
      unavailable: false,
    });
    await go("continue");
    await go("continue");
    await go("return");
    for (let i = 0; i < 7; i++) await go("continue");
  });
}

/** Presses Tab until the action has focus (at most 40 times); returns the presses needed. */
async function tabTo(page, selector) {
  for (let n = 1; n <= 40; n++) {
    await page.keyboard.press("Tab");
    if (
      await page.evaluate((s) => document.activeElement?.matches(s), selector)
    )
      return n;
  }
  return -1;
}

const REVIEW = '[data-story-follow-up="review"]';
const storedText = (page) =>
  page.evaluate(() => {
    const all = [];
    for (const store of [localStorage, sessionStorage])
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        all.push(`${key}=${store.getItem(key)}`);
      }
    return all.join("\n");
  });

function checkDraft(markdown) {
  const headings = markdown.split("\n").filter((l) => /^#{3,6} /.test(l));
  assert.equal(headings[0], "### Main story");
  const entries = headings.filter((l) => /^#{4,5} /.test(l));
  assert.equal(entries.length, PATH.length, "one entry per covered scene");
  assert.deepEqual(
    entries.slice(4, 7),
    ["##### Detour: Scene 5", "##### Detour: Scene 6", "##### Detour: Scene 7"],
    `detour nested and labelled: ${entries.slice(3, 8).join(" | ")}`,
  );
  // Criterion 6: the draft types no scene title; its entries are numbered.
  assert.ok(
    !/Detour \d|Security baseline/.test(markdown),
    "no scene title typed into the draft",
  );
  assert.ok(!/Presenter note/.test(markdown), "no presenter notes");
  assert.ok(!/revisited/.test(markdown), "Return is not a revisit");
  assert.ok(
    markdown.includes(`::scene{ref=ws/${SOURCE} scene=s-sec}`),
    "the shared section's scene points at its source story",
  );
  const links = [...markdown.matchAll(/\]\((#story\/[^)]+)\)/g)].map(
    (m) => m[1],
  );
  assert.equal(links.length, PATH.length, "one deep link per entry");
  return links;
}

try {
  // Empty state: before the first scene is entered nothing is covered.
  {
    const { context, page } = await open("mode=present&start=0");
    const button = page.locator(REVIEW);
    await button.waitFor();
    assert.equal(
      await button.isDisabled(),
      true,
      "disabled with nothing covered",
    );
    const hint = page.locator('[data-story-follow-up="empty"]');
    assert.equal(await hint.textContent(), "No scenes covered yet");
    const described = await button.getAttribute("aria-describedby");
    assert.equal(
      await hint.getAttribute("id"),
      described,
      "hint describes the action",
    );
    note(
      "empty: disabled, 'No scenes covered yet' beside it and described by it",
    );
    await context.close();
  }

  // Criteria 1, 2 and the keyboard path on Present; nothing stored or sent before the action.
  let presentDraft;
  {
    const { context, page, requests, errors } = await open("mode=present");
    await presentPath(page);
    assert.deepEqual(await coverage(page), PATH, "the session's coverage list");
    const stored = await storedText(page);
    for (const key of ["d-1", "d-2", "s-04", "rt-main"])
      assert.ok(
        !stored.includes(key),
        `nothing stored about ${key}: ${stored}`,
      );
    const sent = requests.filter(
      (r) => r.method !== "GET" || !r.url.startsWith(origin),
    );
    assert.deepEqual(sent, [], "no request but the page's own files");
    await page.evaluate(() => document.activeElement?.blur());
    const presses = await tabTo(page, REVIEW);
    assert.ok(presses > 0, "Tab reaches Review follow-up");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.followUpHarness.opened() !== null);
    const created = await page.evaluate(() => window.followUpHarness.created());
    assert.equal(created.length, 1, "one document created");
    // The composed title; the save names the document without its Markdown escapes.
    assert.match(
      created[0].title,
      /^Follow-up: Contoso\\: AI analysis — \d{4}-\d{2}-\d{2}$/,
    );
    presentDraft = created[0].markdown;
    const links = checkDraft(presentDraft);
    note(
      `present: Tab x${presses} then Enter creates one draft of fourteen entries`,
    );
    note(
      "criterion 1: detour nested under s-04 and labelled, no notes, no revisit",
    );
    assert.deepEqual(errors, []);
    await context.close();

    // Criterion 2: two links of the draft open Explore at their scene.
    for (const [index, key] of [
      [4, "d-1"],
      [12, "in-sec/s-sec"],
    ]) {
      const link = links[index];
      const target = await open("mode=explore", { hash: link });
      const at = await target.page.evaluate(async () => {
        await window.followUpHarness.idle();
        const snap = window.followUpHarness.session.snapshot();
        return { view: snap.view, node: snap.state?.node ?? null };
      });
      assert.deepEqual(
        at,
        { view: "scene", node: key },
        `${link} opens ${key}`,
      );
      assert.ok(
        link.startsWith(`#story/${STORY}/`),
        "link carries the story id",
      );
      await target.context.close();
      note(`criterion 2: ${link} opens Explore at ${key}`);
    }
  }

  // Criterion 7: a refused creation keeps the draft and the session. A permission refusal
  // (403) cannot pass on a second try: no Retry, Copy is the primary action, under
  // "Couldn't save the follow-up" (rescore 1, 2026-11-07). A busy service (503) can: Retry.
  {
    const { context, page } = await open("mode=present&refuse=1", {
      reduced: true,
    });
    await presentPath(page);
    await page.locator(REVIEW).click();
    const dialog = page.locator('[data-slot="story-follow-up-failed"]');
    await dialog.waitFor();
    assert.ok(
      (await dialog.textContent()).includes(FORBIDDEN),
      "403 message shown",
    );
    const draft = await page
      .locator('[data-story-follow-up="draft"]')
      .inputValue();
    checkDraft(draft);
    const running = await page.evaluate(
      () =>
        document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === "running" && a.effect?.getTiming().duration > 0,
          ).length,
    );
    assert.equal(running, 0, "reduced motion: no running animation");
    await page.locator('[data-slot="story-follow-up-copy"]').click();
    await page.waitForFunction(() =>
      document
        .querySelector('[data-slot="story-follow-up-copy"]')
        ?.textContent?.includes("Copied"),
    );
    assert.equal(
      await page.evaluate(() => navigator.clipboard.readText()),
      draft,
      "Copy puts the draft on the clipboard",
    );
    assert.ok(
      await page.locator('[data-present-control="end"]').isVisible(),
      "the presenter view stays",
    );
    assert.deepEqual(
      await page.evaluate(() => window.followUpHarness.created()),
      [],
    );
    assert.equal(
      (await dialog.getByRole("heading").first().textContent())?.trim(),
      "Couldn't save the follow-up",
      "the title names the failure",
    );
    assert.equal(
      await page.locator('[data-slot="story-follow-up-retry"]').count(),
      0,
      "a permission refusal offers no Retry",
    );
    assert.equal(
      await dialog.getAttribute("data-savable"),
      null,
      "the refusal is marked not savable",
    );
    const copyClass = await page
      .locator('[data-slot="story-follow-up-copy"]')
      .getAttribute("class");
    assert.match(copyClass, /\bbg-primary\b/, "Copy is the primary action");
    assert.equal(
      await page.locator('[data-slot="story-follow-up-copy"]').count(),
      1,
      "one Copy",
    );
    await page.screenshot({ path: `${out}present-refused-1280-light.png` });
    await context.close();
  }
  {
    const { context, page } = await open("mode=present&refuse=busy", {
      reduced: true,
    });
    await presentPath(page);
    await page.locator(REVIEW).click();
    const dialog = page.locator('[data-slot="story-follow-up-failed"]');
    await dialog.waitFor();
    assert.equal(
      (await dialog.getByRole("heading").first().textContent())?.trim(),
      "Couldn't save the follow-up",
    );
    assert.notEqual(
      await dialog.getAttribute("data-savable"),
      null,
      "a busy service is savable",
    );
    const draft = await page
      .locator('[data-story-follow-up="draft"]')
      .inputValue();
    checkDraft(draft);
    assert.equal(
      await page.locator('[data-slot="story-follow-up-copy"]').count(),
      1,
      "Copy stays next to Retry",
    );
    await page.screenshot({ path: `${out}present-busy-1280-light.png` });
    await page.evaluate(() => window.followUpHarness.allow());
    await page.locator('[data-slot="story-follow-up-retry"]').click();
    await page.waitForFunction(() => window.followUpHarness.opened() !== null);
    const created = await page.evaluate(() => window.followUpHarness.created());
    assert.equal(created.length, 1);
    assert.equal(created[0].markdown, draft, "Retry saves the kept draft");
    assert.equal(await dialog.count(), 0, "dialog closes after Retry");
    note(
      "criterion 7: 403 keeps the draft with Copy as primary and no Retry; 503 offers Retry, which creates it",
    );
    await context.close();
  }

  // Criterion 9 and the screenshots: the Explore route ending gives the same draft.
  for (const theme of ["light", "dark"])
    for (const width of [1280, 390]) {
      const { context, page, errors } = await open(
        `mode=explore&theme=${theme}`,
        { width, height: width === 390 ? 844 : 800 },
      );
      await explorePath(page);
      assert.deepEqual(await coverage(page), PATH, "explore coverage");
      const button = page.locator(REVIEW);
      await button.scrollIntoViewIfNeeded();
      await button.waitFor({ state: "visible" });
      const box = await button.boundingBox();
      assert.ok(
        box && box.x >= 0 && box.x + box.width <= width,
        `action inside ${width}`,
      );
      const clipped = await button.evaluate(
        (el) => el.scrollWidth > el.clientWidth + 1,
      );
      assert.equal(clipped, false, "label not clipped");
      await page.screenshot({
        path: `${out}explore-ending-${width}-${theme}.png`,
      });
      await button.click();
      await page.waitForFunction(
        () => window.followUpHarness.opened() !== null,
      );
      const created = await page.evaluate(() =>
        window.followUpHarness.created(),
      );
      assert.equal(created.length, 1);
      assert.equal(
        created[0].markdown,
        presentDraft,
        "Explore and Present give the same draft for the same path",
      );
      assert.deepEqual(errors, []);
      await context.close();

      const present = await open(`mode=present&theme=${theme}`, {
        width,
        height: width === 390 ? 844 : 800,
      });
      await presentPath(present.page);
      const action = present.page.locator(REVIEW);
      await action.waitFor({ state: "visible" });
      const pbox = await action.boundingBox();
      assert.ok(
        pbox && pbox.x >= 0 && pbox.x + pbox.width <= width,
        `present action inside ${width}`,
      );
      await present.page.screenshot({
        path: `${out}present-header-${width}-${theme}.png`,
      });
      await present.context.close();
      note(
        `criterion 9 and ${width} ${theme}: same draft from the Explore ending`,
      );
    }
  console.log(`screenshots: ${out}`);
} finally {
  await browser.close();
  await server.close();
}
