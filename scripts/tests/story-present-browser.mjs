/**
 * DG-291 browser test: Present over two pages of one browser, the presenter tab and the audience
 * window, on the two-page harness (tests/story-player/present-harness/) served by a throwaway
 * Vite server on port 5192 + the local testPortOffset. The pages mount Present through its public API
 * (src/story-player/present/index.ts) with test stand-in adapters that expose the DG-290 state
 * (camera, step, playing) the assertions read.
 *
 * Acceptance criteria of planning/Roadmap/DG-291-present-mode/item.md checked here: 1 (two
 * windows follow), 2 (Explore and Return with the diagram camera and step restored), 3 (Go-to,
 * Back, a deep link starts without Back), 4 (no search or notes in the audience DOM; Show to
 * audience), 5 (B blanks and pauses the video), 6 in the harness only (a revoked scene becomes
 * the placeholder on both windows; the database part is the managed `story-manifest` suite),
 * 7 (a demo that refuses to load shows its fallback on both), 8 (close and reopen the audience
 * window), 9 and 13 (request log: GETs of the page's own files only), 10 (PageDown, PageUp,
 * Escape in search), 11 (light and dark, 1280 and 390, against committed baselines, no control
 * clipped), 12 (presenter key to audience scene, and the channel transport, against the RS-26
 * budgets).
 *
 * Run: node scripts/tests/story-present-browser.mjs
 * Screenshots go to ATLAS_EVIDENCE (default .local/review/story/DG-291/); with
 * ATLAS_UPDATE_BASELINES=1 the baselines in tests/fixtures/story-player/present-baselines/ are
 * written.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_PRESENT_PORT ?? testPort(5192));
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.local/review/story/DG-291/", import.meta.url))
).replace(/\/+$/, "")}/`;
const baselines = `${root}tests/fixtures/story-player/present-baselines/`;
const update = process.env.ATLAS_UPDATE_BASELINES === "1";
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await mkdir(baselines, { recursive: true });

const concept = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/stories/nav/concept.manifest.json`,
    "utf8",
  ),
);
/** The start of every scene's notes: none may reach the audience window or the channel. */
const NOTES = [
  ...concept.scenes.filter((s) => s.notes).map((s) => s.notes.slice(0, 32)),
  "Open with the customer's own question",
];
const FALLBACK = "The demo site is shown as a picture here.";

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
      "tests/story-player/present-harness/presenter.html",
      "tests/story-player/present-harness/audience.html",
    ],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const base = `${origin}/tests/story-player/present-harness/`;
const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);

/**
 * Every page of the context records the channel's state frames as posted (presenter) and as
 * heard (audience), on one clock (`timeOrigin + now`), for the transport budget and the
 * notes check.
 */
const INIT = () => {
  const at = () => performance.timeOrigin + performance.now();
  const rec = (window.__present = { posts: [], heard: [], keys: [] });
  const post = BroadcastChannel.prototype.postMessage;
  BroadcastChannel.prototype.postMessage = function (message) {
    rec.posts.push({ at: at(), message: JSON.parse(JSON.stringify(message)) });
    return post.call(this, message);
  };
  addEventListener("keydown", () => rec.keys.push(at()), { capture: true });
  if (location.pathname.endsWith("/audience.html")) {
    // The channel belongs to one presentation session: the one the audience URL names.
    const session = new URLSearchParams(location.search).get("session");
    const ear = new BroadcastChannel(`atlas.story.present:concept:${session}`);
    ear.onmessage = (event) => {
      if (event.data?.type === "state")
        rec.heard.push({ at: at(), seq: event.data.seq });
    };
  }
};

async function context({ width = 1280, height = 800 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript(INIT);
  const log = { requests: [], errors: [] };
  const watch = (page) => {
    page.on("pageerror", (e) => log.errors.push(`${page.url()}: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") log.errors.push(`${page.url()}: ${m.text()}`);
    });
    page.on("request", (r) =>
      log.requests.push({
        url: r.url(),
        method: r.method(),
        type: r.resourceType(),
      }),
    );
  };
  ctx.on("page", watch);
  return { ctx, log };
}

const query = (q = {}) => new URLSearchParams({ theme: "light", ...q });
async function presenterPage(ctx, q = {}, hash = "#story/concept") {
  const page = await ctx.newPage();
  await page.goto(`${base}presenter.html?${query(q)}${hash}`);
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 60000 });
  await idle(page);
  return page;
}
/**
 * An audience window joins one presentation session (a UUID; any other id is refused): the
 * presenter's own, read from its harness, or, with no presenter, a new one nobody presents.
 */
async function audiencePage(ctx, q = {}, presenter = null) {
  const session = presenter
    ? await presenter.evaluate(() => window.presentHarness.sessionId)
    : randomUUID();
  const page = await ctx.newPage();
  await page.goto(`${base}audience.html?${query({ ...q, session })}`);
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 60000 });
  return page;
}

const idle = (page) => page.evaluate(() => window.presentHarness.idle());
const snap = (page) => page.evaluate(() => window.presentHarness.snapshot());
const stand = (page, id) =>
  page.evaluate((id) => window.presentHarness.stand(id), id);
const control = (page, op) => page.locator(`[data-present-control="${op}"]`);

/** Clicks a presenter control and waits until both windows show `scene` at `beat`. */
async function act(presenter, audience, op, scene, beat = 0) {
  if (typeof op === "string") await control(presenter, op).click();
  else await op();
  await idle(presenter);
  return both(presenter, audience, scene, beat);
}
async function both(presenter, audience, scene, beat = 0) {
  const p = await snap(presenter);
  assert.equal(p.scene, scene, "presenter scene");
  assert.equal(p.beat, beat, "presenter beat");
  if (!audience) return p;
  await audience.waitForFunction(
    ([scene, beat]) => {
      const s = window.presentHarness.snapshot();
      return s.scene === scene && s.beat === beat;
    },
    [scene, beat],
    { timeout: 5000 },
  );
  await idle(audience);
  await audienceClean(audience);
  return p;
}
const press = async (presenter, key) => {
  await presenter.keyboard.press(key);
  await idle(presenter);
};
const stageText = (page, scope) =>
  page.evaluate(
    (scope) =>
      document.querySelector(
        `${scope} [data-story-stage]:not([hidden]):not([data-stage-layer="leave"]):not([inert])`,
      )?.textContent ?? "",
    scope,
  );

/** The audience window never holds the presenter's search, notes or controls (criterion 4). */
async function audienceClean(audience) {
  const leaks = await audience.evaluate((notes) => {
    const found = [];
    if (document.querySelector('[data-slot^="present-"]'))
      found.push("a presenter element");
    if (document.querySelector('[role="dialog"], input[type="search"]'))
      found.push("a search dialog");
    const html = document.documentElement.outerHTML;
    for (const n of notes) if (html.includes(n)) found.push(`notes "${n}"`);
    return found;
  }, NOTES);
  assert.deepEqual(leaks, [], "the audience window shows no presenter content");
}

/** Only GETs of the harness's own files: no fetch, no XHR, no POST or PUT (S16). */
function serverTrace(log) {
  return log.requests.filter(
    (r) =>
      r.method !== "GET" ||
      r.type === "fetch" ||
      r.type === "xhr" ||
      !r.url.startsWith(origin),
  );
}

/** Every visible control lies inside the viewport, uncut and uncovered; nothing scrolls sideways. */
const layoutProblems = (page) =>
  page.evaluate(() => {
    const problems = [];
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    if (document.documentElement.scrollWidth > vw + 1)
      problems.push("the page scrolls sideways");
    for (const el of document.querySelectorAll(
      '[data-present-control], [data-slot="present-timer"], [data-slot="present-audience-status"], [data-slot="audience-window"]',
    )) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const name =
        el.getAttribute("data-present-control") ?? el.getAttribute("data-slot");
      if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5)
        problems.push(`${name} off the viewport`);
      if (el.scrollWidth > el.clientWidth + 1 && el.tagName === "BUTTON")
        problems.push(`${name} overflows its own box`);
      if (r.bottom <= vh && el.tagName === "BUTTON") {
        const hit = document.elementFromPoint(
          Math.min(Math.max(r.left + r.width / 2, 0), vw - 1),
          Math.min(Math.max(r.top + r.height / 2, 0), vh - 1),
        );
        if (!hit || !(hit === el || el.contains(hit)))
          problems.push(`${name} covered`);
      }
    }
    return problems;
  });

/** Pixel comparison in the browser (no image library in the repository). */
const compare = (page, a, b) =>
  page.evaluate(
    async ([a, b]) => {
      const load = (b64) =>
        new Promise((done, fail) => {
          const img = new Image();
          img.onload = () => done(img);
          img.onerror = fail;
          img.src = `data:image/png;base64,${b64}`;
        });
      const [x, y] = await Promise.all([load(a), load(b)]);
      if (x.width !== y.width || x.height !== y.height)
        return { size: `${x.width}x${x.height} vs ${y.width}x${y.height}` };
      const pixels = (img) => {
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, img.width, img.height).data;
      };
      const p = pixels(x);
      const q = pixels(y);
      let off = 0;
      for (let i = 0; i < p.length; i += 4)
        if (
          Math.max(
            Math.abs(p[i] - q[i]),
            Math.abs(p[i + 1] - q[i + 1]),
            Math.abs(p[i + 2] - q[i + 2]),
          ) > 48
        )
          off++;
      return { size: null, ratio: off / (p.length / 4) };
    },
    [a, b],
  );

/** The alert's icon is drawn in `text-warning-text` as computed in this theme (N6). */
async function iconInk(alert, theme) {
  const { icon, warning, text } = await alert.evaluate((node) => {
    const probe = document.createElement("span");
    probe.className = "text-warning-text";
    node.parentElement.append(probe);
    const warning = getComputedStyle(probe).color;
    probe.remove();
    return {
      icon: getComputedStyle(node.querySelector(":scope > svg")).color,
      warning,
      text: getComputedStyle(node).color,
    };
  });
  assert.notEqual(warning, text, `${theme}: the probe differs from the text`);
  assert.equal(icon, warning, `${theme}: the icon's ink is the warning's`);
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

try {
  // An empty required area: the presenter's controls say so, the audience's screen does not.
  {
    const { ctx } = await context();
    const held = await presenterPage(ctx, { unfinished: "1" });
    const warned = held.locator('[data-slot="present-unfinished"]');
    assert.match(await warned.innerText(), /content area is empty/i);
    // P5, N6: its triangle is drawn in the warning ink (3:1 on the note), not the text's own
    // colour that brand-ui's Alert gives every icon: compared as computed, against a probe.
    await iconInk(warned, "light");
    assert.equal(
      await held
        .locator('[data-slot="present-stage"] [data-slot="present-unfinished"]')
        .count(),
      0,
      "the note is in the controls, not on the stage",
    );
    const heldAudience = await audiencePage(ctx, { unfinished: "1" }, held);
    assert.doesNotMatch(
      await heldAudience.locator("body").innerText(),
      /is empty|not finished/i,
      "the audience's screen stays clean",
    );
    await ctx.close();
    // A phone presents from its own controls: the note stands above the notes, in the view.
    for (const theme of ["light", "dark"]) {
      const { ctx: phone } = await context({ width: 390, height: 844 });
      const page = await presenterPage(phone, { unfinished: "1", theme });
      const box = await page
        .locator('[data-slot="present-unfinished"]')
        .boundingBox();
      assert.ok(
        box &&
          box.x >= 0 &&
          box.x + box.width <= 390 &&
          box.y + box.height <= 844,
        `the phone shows the note in the view: ${JSON.stringify(box)}`,
      );
      await iconInk(page.locator('[data-slot="present-unfinished"]'), theme);
      await page.screenshot({
        path: `${out}present-note-phone-${theme}.png`,
      });
      await phone.close();
    }
    note(
      "the note on an empty slide is the presenter's; the audience's screen stays clean",
    );
  }

  // ── Criteria 1, 2, 3, 4, 5, 7, 8, 9, 10: one presenter, one audience window ───────────
  {
    const { ctx, log } = await context();
    const presenter = await presenterPage(ctx);
    await both(presenter, null, "s-open");
    assert.match(
      await presenter
        .locator('[data-slot="present-audience-status"]')
        .innerText(),
      /No audience window/,
    );
    // 1. "Open audience window" opens a second same-origin window with `noopener`.
    const [audience] = await Promise.all([
      ctx.waitForEvent("page"),
      control(presenter, "open-audience").click(),
    ]);
    await audience.waitForSelector('html[data-harness="ready"]', {
      timeout: 60000,
    });
    assert.ok(audience.url().startsWith(`${base}audience.html`));
    assert.equal(
      await audience.evaluate(() => window.opener),
      null,
      "opened with noopener",
    );
    await both(presenter, audience, "s-open");
    await presenter.waitForFunction(() =>
      /Audience window open/.test(
        document.querySelector('[data-slot="present-audience-status"]')
          ?.textContent ?? "",
      ),
    );
    assert.match(
      await presenter.locator('[data-slot="present-notes"]').innerText(),
      new RegExp(NOTES[0].slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      "the presenter sees the notes",
    );
    await act(presenter, audience, "continue", "s-overview");
    note(
      "1: the audience window opens (noopener, same origin) and follows Continue, without notes",
    );

    // 2. Explore into the diagram and step it; Return comes back to the route on both. Since
    //    DG-412 the presenter offers detours only at their route scene, never from inside a
    //    detour, so there is no second, nested detour here. A diagram on the route keeping its
    //    step and panned camera over a detour is the walk step presentInterruptionsWalk
    //    (scripts/tests/managed-e2e-browser.mjs), on a real drawing in both windows.
    await act(
      presenter,
      audience,
      () => presenter.locator('[data-edge="cn-arch"]').click(),
      "s-arch",
    );
    assert.equal(
      await presenter.locator('[data-present-control="explore"]').count(),
      0,
      "no detour is offered from inside a detour",
    );
    await act(presenter, audience, "continue", "s-arch", 1);
    await act(presenter, audience, "return", "s-overview");
    note(
      "2: Explore enters the detour on both, no detour is offered inside it; Return comes back to the route on both",
    );

    // 3 and 10. PageDown/PageUp step beats; Go-to records history and Back undoes it.
    await act(presenter, audience, "continue", "s-value");
    await act(
      presenter,
      audience,
      () => press(presenter, "PageDown"),
      "s-value",
      1,
    );
    // Since DG-412 Back (Left, PageUp) first steps back through the scene's builds, then
    // through the story's history: PageUp goes to the first build, PageUp again to the scene before.
    await act(presenter, audience, () => press(presenter, "PageUp"), "s-value");
    await act(
      presenter,
      audience,
      () => press(presenter, "PageUp"),
      "s-overview",
    );
    await act(
      presenter,
      audience,
      () => press(presenter, "PageDown"),
      "s-value",
    );
    // Since DG-412 a go-to is the scene's link: the pad's link button or J.
    await act(presenter, audience, () => press(presenter, "j"), "s-query");
    await act(presenter, audience, "back", "s-value");
    note(
      "3, 10: Go-to and Back on both windows; PageDown steps the beats, PageUp goes back",
    );

    // 4 and 10. Search: never mirrored; Escape closes it, not the story; Show to audience moves both.
    await press(presenter, "s");
    const dialog = presenter.getByRole("dialog");
    await dialog.waitFor();
    await audienceClean(audience);
    await presenter.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await idle(presenter);
    let p = await both(presenter, audience, "s-value");
    assert.equal(p.ended, false, "Escape closed the search, not the story");
    await press(presenter, "s");
    await dialog.waitFor();
    await dialog.getByRole("combobox").fill("How a query");
    // Arrow keys and Enter choose a scene (Command list), no pointer needed.
    await presenter.keyboard.press("ArrowDown");
    await presenter.keyboard.press("ArrowUp");
    await presenter.keyboard.press("Enter");
    assert.equal(
      await dialog
        .locator('[data-scene-choice="s-query"]')
        .getAttribute("aria-selected"),
      "true",
      "the keyboard chose the scene",
    );
    await audienceClean(audience);
    await act(
      presenter,
      audience,
      () => dialog.getByRole("button", { name: "Show to audience" }).click(),
      "s-query",
    );
    await act(presenter, audience, "back", "s-value");
    note(
      "4, 10: the search is never in the audience window; Escape closes it; Show to audience moves both",
    );

    // 7. A demo that refuses to load shows its fallback on both; the story continues.
    await act(
      presenter,
      audience,
      () => press(presenter, "PageDown"),
      "s-value",
      1,
    );
    await act(
      presenter,
      audience,
      () => press(presenter, "PageDown"),
      "s-value",
      2,
    );
    await act(
      presenter,
      audience,
      () => press(presenter, "PageDown"),
      "s-demo",
    );
    assert.ok(
      (await stageText(presenter, '[data-slot="present-stage"]')).includes(
        FALLBACK,
      ),
    );
    assert.ok(
      (await stageText(audience, '[data-slot="audience-window"]')).includes(
        FALLBACK,
      ),
    );
    await act(presenter, audience, "continue", "s-evidence");
    note(
      "7: the refused demo shows its fallback on both windows and Continue goes on",
    );

    // 5. Waiting pauses media and stays on until explicitly resumed, including private navigation.
    await audience.evaluate(() => window.presentHarness.play("s-evidence"));
    assert.equal((await stand(audience, "s-evidence")).playing, true);
    await press(presenter, "b");
    await audience.waitForFunction(
      () => window.presentHarness.snapshot().blank,
    );
    assert.ok(
      await audience.locator('[data-slot="audience-blank"]').isVisible(),
    );
    assert.equal(
      (await stand(audience, "s-evidence")).playing,
      false,
      "the video paused",
    );
    // DG-412: a state is shown once. The waiting screen is said on the stage's overlay
    // (checked below), no longer also in a notice line above the columns.
    assert.match(
      await presenter
        .locator('[data-slot="present-waiting-overlay"]')
        .innerText(),
      /Audience is seeing the waiting screen\./,
    );
    assert.equal(
      await presenter.locator('[data-slot="present-notice"]').count(),
      0,
      "the waiting screen is not said twice",
    );
    await act(
      presenter,
      audience,
      () => press(presenter, "ArrowRight"),
      "s-next",
    );
    assert.equal((await snap(presenter)).blank, true);
    assert.ok(
      await audience.locator('[data-slot="audience-blank"]').isVisible(),
    );
    const overlay = presenter.locator('[data-slot="present-waiting-overlay"]');
    assert.ok(await overlay.isVisible());
    assert.match(
      await overlay.innerText(),
      /Audience is seeing the waiting screen\./,
    );
    assert.equal(
      await control(presenter, "blank").getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      await control(presenter, "blank").getAttribute("aria-label"),
      "Resume presentation",
    );
    assert.ok(
      await presenter
        .locator('[data-slot="present-stage"]')
        .evaluate((el) => el.inert),
    );
    const buttonColour = await control(presenter, "blank").evaluate((el) => {
      const probe = document.createElement("canvas").getContext("2d");
      probe.fillStyle = getComputedStyle(el).backgroundColor;
      probe.fillRect(0, 0, 1, 1);
      return [...probe.getImageData(0, 0, 1, 1).data];
    });
    // DG-412 (.claude/rules/ui-controls.md, three button kinds): the pressed waiting icon sits
    // on the gray plate, not a red fill: an opaque, neutral background.
    assert.ok(
      buttonColour[3] > 0 &&
        Math.abs(buttonColour[0] - buttonColour[1]) < 30 &&
        Math.abs(buttonColour[0] - buttonColour[2]) < 30,
      `active waiting button sits on the gray plate (${buttonColour})`,
    );
    await press(presenter, "b");
    await audience.waitForFunction(
      () => !window.presentHarness.snapshot().blank,
    );
    assert.equal(await overlay.count(), 0);
    assert.equal(
      await control(presenter, "blank").getAttribute("aria-pressed"),
      "false",
    );
    assert.equal(
      await audience.locator('[data-slot="audience-blank"]').count(),
      0,
    );
    note(
      "5: waiting pauses media, covers private navigation, and resumes only explicitly with a red control and presenter overlay",
    );

    // 8. Closing the audience window: "No audience window"; presenting goes on; reopening re-attaches.
    await audience.close({ runBeforeUnload: true });
    await presenter.waitForFunction(
      () =>
        /No audience window/.test(
          document.querySelector('[data-slot="present-audience-status"]')
            ?.textContent ?? "",
        ),
      null,
      { timeout: 3000 },
    );
    await act(presenter, null, "back", "s-evidence");
    const [again] = await Promise.all([
      ctx.waitForEvent("page"),
      control(presenter, "open-audience").click(),
    ]);
    await again.waitForSelector('html[data-harness="ready"]', {
      timeout: 60000,
    });
    await both(presenter, again, "s-evidence");
    note(
      "8: closing the audience window says so and presenting goes on; reopening shows the same scene",
    );

    // End story: the audience shows the ending card.
    await control(presenter, "end").click();
    await again.waitForSelector('[data-slot="audience-ending"]');
    assert.equal(
      await presenter.evaluate(() => document.documentElement.dataset.ended),
      "1",
    );

    // 9. Nothing reached the server; no frame carried notes.
    assert.deepEqual(serverTrace(log), [], "only GETs of the page's own files");
    for (const page of [presenter, again]) {
      const posts = await page.evaluate(() => window.__present.posts);
      const text = JSON.stringify(posts);
      for (const n of NOTES)
        assert.ok(!text.includes(n), "no notes on the channel");
    }
    assert.deepEqual(log.errors, []);
    note(
      `9: no request but GETs of the page's files (${log.requests.length}), no notes on the channel`,
    );
    await ctx.close();
  }

  // ── Criteria 3 (deep link), 6 (harness): start mid-story; a scene revoked mid-session ──
  {
    const { ctx, log } = await context();
    const presenter = await presenterPage(
      ctx,
      {},
      "#story/concept/s-value&present",
    );
    const audience = await audiencePage(ctx, {}, presenter);
    await both(presenter, audience, "s-value");
    // Since DG-412 the pad always shows Back, and with no history Back goes along the route to
    // the scene before: a deep link starts with no history, so Back leads there, on both windows.
    await act(presenter, audience, "back", "s-overview");
    await act(presenter, audience, "continue", "s-value");
    note(
      "3: a deep link with &present starts mid-story with no history; Back goes along the route",
    );

    await presenter.evaluate(() =>
      localStorage.setItem(
        "present-harness:revoked",
        JSON.stringify(["s-demo"]),
      ),
    );
    await act(presenter, audience, "continue", "s-value", 1);
    await act(presenter, audience, "continue", "s-value", 2);
    await act(presenter, audience, "continue", "s-demo");
    for (const page of [presenter, audience])
      await page.waitForSelector(
        '[data-story-stage]:not([hidden]):not([data-stage-layer="leave"]):not([inert]) [data-slot="story-stage-placeholder"]',
        { timeout: 5000 },
      );
    await presenter.waitForFunction(() =>
      /was removed/.test(
        document.querySelector('[data-slot="present-notice"]')?.textContent ??
          "",
      ),
    );
    for (const page of [presenter, audience])
      assert.ok(
        !(await stageText(page, "body")).includes(FALLBACK),
        "the revoked scene is the placeholder, not the demo's fallback",
      );
    await act(presenter, audience, "continue", "s-evidence");
    assert.deepEqual(serverTrace(log), []);
    assert.deepEqual(log.errors, []);
    note(
      "6 (harness): a scene revoked mid-session is the placeholder on both, with the notice; Continue goes on",
    );

    // The presenter loses the story: both windows say so.
    // A second presenter page starts a session of its own (a copied URL never joins one), so
    // its audience is the one it opens.
    const lost = await presenterPage(ctx, { lost: "1" });
    const lostAudience = await audiencePage(ctx, {}, lost);
    await both(lost, lostAudience, "s-open");
    await control(lost, "continue").click();
    await lost.getByText("This story is no longer available to you").waitFor();
    await lostAudience
      .getByText("This story is no longer available to you")
      .waitFor();
    note("the presenter losing the story ends it on both windows");
    await ctx.close();
  }

  // ── Criterion 13: Rehearse walks the route with the same keys, no window, no trace ────
  {
    const { ctx, log } = await context();
    const page = await presenterPage(ctx, { rehearse: "1" });
    assert.equal(await control(page, "open-audience").count(), 0);
    assert.ok(await page.locator('[data-slot="present-stage"]').isVisible());
    for (let i = 0; i < 7; i++) await press(page, "PageDown");
    assert.equal((await snap(page)).scene, "s-next");
    assert.equal(ctx.pages().length, 1, "no audience window");
    assert.deepEqual(
      await page.evaluate(() => window.__present.posts),
      [],
      "no channel in Rehearse",
    );
    assert.deepEqual(serverTrace(log), []);
    assert.deepEqual(log.errors, []);
    note(
      "13: Rehearse shows the stage inline, walks the route with PageDown, opens nothing, posts nothing",
    );
    await ctx.close();
  }

  // ── Criterion 12: presenter key to audience scene, and the transport, against RS-26 ───
  {
    const { ctx } = await context();
    const presenter = await presenterPage(
      ctx,
      {},
      "#story/concept/s-overview&present",
    );
    const audience = await audiencePage(ctx, {}, presenter);
    await both(presenter, audience, "s-overview");
    await audience.evaluate(() => {
      window.__applied = [];
      new MutationObserver(() =>
        window.__applied.push(performance.timeOrigin + performance.now()),
      ).observe(document.querySelector('[data-slot="audience-window"]'), {
        attributes: true,
        attributeFilter: ["data-scene", "data-beat"],
      });
    });
    const scene = [];
    const beat = [];
    const transport = [];
    const measure = async (key, to, beatTo, into) => {
      const keysBefore = await presenter.evaluate(
        () => window.__present.keys.length,
      );
      const appliedBefore = await audience.evaluate(
        () => window.__applied.length,
      );
      await press(presenter, key);
      await both(presenter, audience, to, beatTo);
      const pressed = await presenter.evaluate(
        (n) => window.__present.keys[n],
        keysBefore,
      );
      const shown = await audience.evaluate(
        (n) => window.__applied[n],
        appliedBefore,
      );
      into.push(shown - pressed);
    };
    for (let round = 0; round < 7; round++) {
      await measure("PageDown", "s-value", 0, scene);
      await measure("PageDown", "s-value", 1, beat);
      await measure("PageDown", "s-value", 2, beat);
      // Since DG-412 Back (PageUp) steps back through the scene's builds before the history.
      await measure("PageUp", "s-value", 1, beat);
      await measure("PageUp", "s-value", 0, beat);
      await measure("PageUp", "s-overview", 0, scene);
    }
    const posts = await presenter.evaluate(() =>
      window.__present.posts.filter((p) => p.message.type === "state"),
    );
    const heard = await audience.evaluate(() => window.__present.heard);
    for (const h of heard) {
      const p = posts.find((x) => x.message.seq === h.seq);
      if (p) transport.push(h.at - p.at);
    }
    const ms = (v) => `${v.toFixed(1)} ms`;
    const result = {
      scene: median(scene),
      beat: median(beat),
      transport: median(transport),
    };
    await writeFile(
      `${out}timing.json`,
      JSON.stringify({ result, scene, beat, transport }, null, 2),
    );
    assert.ok(
      result.transport <= 5,
      `transport ${ms(result.transport)} > 5 ms`,
    );
    assert.ok(
      result.scene <= 45 + 5,
      `scene switch ${ms(result.scene)} > 50 ms`,
    );
    assert.ok(result.beat <= 45 + 5, `beat ${ms(result.beat)} > 50 ms`);
    note(
      `12: key to audience, median of ${scene.length}: scene ${ms(result.scene)}, beat ${ms(result.beat)}; transport ${ms(result.transport)} (${transport.length} frames)`,
    );
    await ctx.close();
  }

  // ── Rescore 1, fix 7: the audience's waiting and unavailable states are plain cards, as the
  //    ending is: a bordered card surface centred on the stage, a status line over the story
  //    title; the lost story says "Content unavailable" and names no title ──
  {
    /** The card's box, surface and text, read from the page. */
    const cardOf = (page, slot) =>
      page.evaluate((slot) => {
        const el = document.querySelector(`[data-slot="${slot}"]`);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const page = getComputedStyle(
          document.querySelector('[data-slot="audience-window"]'),
        ).backgroundColor;
        const vw = document.documentElement.clientWidth;
        const vh = document.documentElement.clientHeight;
        return {
          text: el.innerText,
          heading: el.querySelector("h1")?.textContent ?? null,
          role: el.getAttribute("role"),
          border: parseFloat(cs.borderTopWidth),
          style: cs.borderTopStyle,
          radius: parseFloat(cs.borderTopLeftRadius),
          surface: cs.backgroundColor !== page,
          inside: r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh,
          centred:
            Math.abs(r.left + r.width / 2 - vw / 2) <= 1 &&
            Math.abs(r.top + r.height / 2 - vh / 2) <= 1,
          width: r.width,
        };
      }, slot);
    const title = concept.title;
    for (const theme of ["light", "dark"])
      for (const [width, height] of [
        [1280, 800],
        [390, 844],
      ]) {
        const { ctx, log } = await context({ width, height });
        const at = `${theme} ${width}`;
        const waiting = await audiencePage(ctx, { theme });
        const w = await cardOf(waiting, "audience-waiting");
        assert.ok(w, `${at}: the waiting state is a card`);
        assert.equal(w.role, "status");
        assert.equal(w.heading, title, `${at}: the card names the story`);
        assert.match(w.text, /^Waiting for the presenter…\s+/);
        assert.ok(w.border >= 1 && w.style === "solid", `${at}: bordered`);
        assert.ok(w.radius > 0 && w.surface, `${at}: a card surface`);
        assert.ok(w.inside && w.centred, `${at}: centred, inside the screen`);
        assert.ok(w.width >= Math.min(width - 32, 400), `${at}: not a chip`);
        await waiting.screenshot({
          path: `${out}audience-waiting-${width}-${theme}.png`,
          animations: "disabled",
        });
        const lost = await audiencePage(ctx, { theme, lost: "1" });
        const u = await cardOf(lost, "audience-unavailable");
        assert.ok(u, `${at}: the lost story is a card`);
        assert.equal(u.role, "alert");
        assert.equal(u.heading, "Content unavailable");
        assert.match(u.text, /This story is no longer available to you/);
        assert.ok(!u.text.includes(title.slice(0, 20)), `${at}: no title`);
        assert.ok(u.border >= 1 && u.style === "dashed", `${at}: dashed`);
        assert.ok(u.radius > 0 && u.surface, `${at}: a card surface`);
        assert.ok(u.inside && u.centred, `${at}: centred, inside the screen`);
        await lost.screenshot({
          path: `${out}audience-unavailable-${width}-${theme}.png`,
          animations: "disabled",
        });
        // The ending is the same card.
        const presenter = await presenterPage(ctx, { theme });
        const audience = await audiencePage(ctx, { theme }, presenter);
        await both(presenter, audience, "s-open");
        await control(presenter, "end").click();
        await audience.waitForSelector('[data-slot="audience-ending"]');
        const e = await cardOf(audience, "audience-ending");
        assert.equal(e.heading, title);
        assert.ok(e.border >= 1 && e.style === "solid" && e.surface);
        assert.ok(e.inside && e.centred, `${at}: the ending card is centred`);
        assert.deepEqual(log.errors, []);
        await ctx.close();
      }
    note(
      "fix 7: waiting, the end and the lost story are one plain card; the lost story says Content unavailable without its title",
    );

    // Rescore 2, fix 2: the audience screen is a projector. At 1280x720 and 1920x1080 the card
    // is at least half the screen wide, its title is display-scale (48 px and up) and its status
    // and text are 20 px and up, in light and dark, inside the screen.
    const typeOf = (page, slot) =>
      page.evaluate((slot) => {
        const el = document.querySelector(`[data-slot="${slot}"]`);
        const px = (node) =>
          node ? parseFloat(getComputedStyle(node).fontSize) : 0;
        const r = el.getBoundingClientRect();
        return {
          width: r.width,
          bottom: r.bottom,
          title: px(el.querySelector("h1")),
          lines: [...el.querySelectorAll("p")].map(px),
        };
      }, slot);
    for (const theme of ["light", "dark"])
      for (const [width, height] of [
        [1280, 720],
        [1920, 1080],
      ]) {
        const { ctx, log } = await context({ width, height });
        const at = `${theme} ${width}x${height}`;
        const waiting = await audiencePage(ctx, { theme });
        const lost = await audiencePage(ctx, { theme, lost: "1" });
        for (const [page, slot] of [
          [waiting, "audience-waiting"],
          [lost, "audience-unavailable"],
        ]) {
          const t = await typeOf(page, slot);
          assert.ok(t.width >= width / 2, `${at} ${slot}: ${t.width} px wide`);
          assert.ok(t.title >= 48, `${at} ${slot}: title ${t.title} px`);
          assert.ok(
            t.lines.length > 0 && t.lines.every((px) => px >= 20),
            `${at} ${slot}: status and text ${t.lines.join(", ")} px`,
          );
          assert.ok(t.bottom <= height, `${at} ${slot}: inside the screen`);
        }
        await waiting.screenshot({
          path: `${out}audience-waiting-${width}x${height}-${theme}.png`,
          animations: "disabled",
        });
        assert.deepEqual(log.errors, []);
        await ctx.close();
      }
    note(
      "rescore 2 fix 2: at 1280x720 and 1920x1080 the audience card is half the screen or wider, its title 48 px and up, its lines 20 px and up",
    );
  }

  // ── Rescore 1, fix 10 (lead decision): at phone width the presenter sees a small read-only
  //    thumbnail of the scene with its stop number, at the top; Continue stays on the screen ──
  {
    const thumb = (page) =>
      page.evaluate(() => {
        const frame = document.querySelector(
          '[data-slot="present-stage-frame"]',
        );
        const box = (el) => {
          if (!el || !el.checkVisibility()) return null;
          const r = el.getBoundingClientRect();
          return { x: r.left, y: r.top, w: r.width, h: r.height, b: r.bottom };
        };
        const badge = document.querySelector(
          '[data-slot="present-stop-number"]',
        );
        const scene = frame?.querySelector(
          '[data-story-stage]:not([hidden]):not([data-stage-layer="leave"]):not([inert])',
        );
        const go = document.querySelector('[data-present-control="continue"]');
        return {
          frame: box(frame),
          inert: Boolean(
            frame?.querySelector('[data-slot="present-stage"]')?.inert,
          ),
          badge: box(badge),
          stop: badge?.checkVisibility() ? badge.textContent : null,
          scene: box(scene),
          drawn: (scene?.textContent ?? "").trim().length > 0,
          title: box(
            document.querySelector('[data-slot="present-scene-title"]'),
          ),
          go: box(go),
          vh: document.documentElement.clientHeight,
          vw: document.documentElement.clientWidth,
        };
      });
    for (const theme of ["light", "dark"]) {
      const { ctx, log } = await context({ width: 390, height: 844 });
      const at = `${theme} 390`;
      const presenter = await presenterPage(ctx, { theme, long: "1" });
      const audience = await audiencePage(ctx, { theme, long: "1" }, presenter);
      await both(presenter, audience, "s-open");
      let t = await thumb(presenter);
      assert.ok(t.frame, `${at}: the phone shows the scene thumbnail`);
      assert.ok(
        Math.abs(t.frame.w - 160) <= 1 && Math.abs(t.frame.h - 90) <= 1,
        `${at}: a small 16:9 thumbnail (${t.frame.w}×${t.frame.h})`,
      );
      assert.ok(t.frame.y < 160, `${at}: at the top (y ${t.frame.y})`);
      assert.ok(t.inert, `${at}: read-only (inert)`);
      assert.ok(t.drawn && t.scene, `${at}: the scene is drawn inside it`);
      assert.ok(
        t.scene.w <= t.frame.w + 1 && t.scene.h <= t.frame.h + 1,
        `${at}: the scene is scaled into the thumbnail`,
      );
      assert.equal(t.stop, "1", `${at}: the stop number`);
      assert.ok(
        t.badge.x >= t.frame.x &&
          t.badge.y >= t.frame.y &&
          t.badge.x + t.badge.w <= t.frame.x + t.frame.w &&
          t.badge.b <= t.frame.b,
        `${at}: the stop number sits on the thumbnail`,
      );
      assert.ok(
        t.title && t.title.x >= t.frame.x + t.frame.w,
        `${at}: the scene title beside the thumbnail`,
      );
      assert.ok(t.go && t.go.b <= t.vh, `${at}: Continue within 844 px`);
      await presenter.screenshot({
        path: `${out}presenter-thumbnail-390-${theme}.png`,
        animations: "disabled",
        mask: [presenter.locator('[data-slot="present-timer"]')],
      });
      await act(presenter, audience, "continue", "s-overview");
      t = await thumb(presenter);
      assert.equal(t.stop, "2", `${at}: the stop number follows the scene`);
      // Off the route (a detour): no stop number, the thumbnail stays.
      await presenter.evaluate(() => window.presentHarness.explore("cn-arch"));
      await idle(presenter);
      await both(presenter, audience, "s-arch");
      t = await thumb(presenter);
      assert.ok(t.frame && t.stop === null, `${at}: no number off the route`);
      assert.deepEqual(log.errors, []);
      await ctx.close();
    }
    // The wide presenter keeps the live stage: no badge, not inert.
    const { ctx } = await context({ width: 1280, height: 800 });
    const wide = await presenterPage(ctx);
    const w = await thumb(wide);
    assert.ok(w.frame.w > 400 && !w.inert && w.stop === null, "wide stage");
    await ctx.close();
    note(
      "fix 10: the phone presenter shows a read-only 160×90 scene thumbnail with its stop number at the top; Continue stays within 844 px",
    );
  }

  // ── The ended state as the hosted page shows it (with Close): "End of story", then the
  //    story title, visible on a wide screen; the phone's ending sheet says "End of story" ──
  {
    for (const theme of ["light", "dark"])
      for (const [width, height] of [
        [1280, 800],
        [390, 844],
      ]) {
        const { ctx, log } = await context({ width, height });
        const q = { theme, long: "1", many: "1", close: "1" };
        const presenter = await presenterPage(ctx, q, "#story/concept/s-next");
        const audience = await audiencePage(ctx, q, presenter);
        await both(presenter, audience, "s-next");
        await control(presenter, "end").click();
        await presenter.waitForSelector(
          '[data-present-control="end"][data-ended]',
        );
        await audience.waitForSelector('[data-slot="audience-ending"]');
        // Rescore 1: no dead control stays once the story has ended (a disabled "Continue"
        // above "End of story"); the ending takes over, with the focus on its end control.
        // DG-412: the story controls are the pad now.
        assert.equal(
          await presenter.locator('[data-slot="story-pad"]').count(),
          0,
          `${theme} ${width}: no story controls after the end`,
        );
        assert.equal(
          await presenter.getByRole("button", { name: /^Continue/ }).count(),
          0,
          `${theme} ${width}: no Continue after the end`,
        );
        // Rescore 2: the header's audience window, Blank and Search go too (not left disabled).
        assert.equal(
          await presenter
            .locator(
              '[data-present-control="open-audience"], [data-present-control="blank"], [data-present-control="search"]',
            )
            .count(),
          0,
          `${theme} ${width}: no audience window, Blank or Search after the end`,
        );
        const seen = await presenter.evaluate(() => {
          const shown = (el) =>
            Boolean(el) &&
            el.checkVisibility({
              checkOpacity: true,
              checkVisibilityCSS: true,
            }) &&
            el.getBoundingClientRect().width > 1 &&
            el.getBoundingClientRect().height > 1;
          const title = document.querySelector(
            '[data-slot="presenter-view"] header h1',
          ).title;
          const all = [...document.querySelectorAll("p, h1, h2")].filter(shown);
          const ending = all.find((el) => el.textContent === "End of story");
          const under = all.find(
            (el) =>
              el !== ending &&
              el.textContent === title &&
              ending &&
              el.getBoundingClientRect().top >=
                ending.getBoundingClientRect().bottom - 0.5 &&
              ending.parentElement.contains(el),
          );
          const vw = document.documentElement.clientWidth;
          const vh = document.documentElement.clientHeight;
          const inside = (el) => {
            const r = el.getBoundingClientRect();
            return (
              r.left >= -0.5 &&
              r.top >= -0.5 &&
              r.right <= vw + 0.5 &&
              r.bottom <= vh + 0.5
            );
          };
          return {
            ending: Boolean(ending) && inside(ending),
            under: Boolean(under) && inside(under),
            title,
          };
        });
        assert.ok(seen.ending, `${theme} ${width}: "End of story" is visible`);
        if (width > 600)
          assert.ok(
            seen.under,
            `${theme} ${width}: the story title shows under "End of story"`,
          );
        assert.match(
          await audience.locator('[data-slot="audience-ending"]').innerText(),
          new RegExp(
            `End of story\\s+${seen.title.slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
          ),
        );
        // (The layout check's "covered" test does not apply here: the ended state's disabled
        // controls take no pointer, so a point on them hits their parent.)
        for (const [page, name] of [
          [presenter, "presenter-ended"],
          [audience, "audience-ending"],
        ])
          await page.screenshot({
            path: `${out}${name}-close-${width}-${theme}.png`,
            animations: "disabled",
            caret: "hide",
          });
        assert.deepEqual(log.errors, []);
        await ctx.close();
      }
    note(
      'ending: with Close, the wide presenter view shows "End of story" with the story title under it; the phone sheet says "End of story"; the audience card shows both',
    );
  }

  // ── Criterion 11: light and dark, 1280 and 390, long titles and 46 scenes ─────────────
  {
    const shots = [];
    for (const theme of ["light", "dark"])
      for (const [width, height] of [
        [1280, 800],
        [390, 844],
      ]) {
        const { ctx, log } = await context({ width, height });
        const q = { theme, long: "1", many: "1" };
        const presenter = await presenterPage(ctx, q);
        const audience = await audiencePage(ctx, q, presenter);
        await both(presenter, audience, "s-open");
        const shoot = async (page, name) => {
          const problems = await layoutProblems(page);
          assert.deepEqual(
            problems,
            [],
            `${name} ${theme} ${width}: ${problems}`,
          );
          const full = `${name}-${width}-${theme}`;
          const shot = await page.screenshot({
            animations: "disabled",
            caret: "hide",
            mask: [page.locator('[data-slot="present-timer"]')],
          });
          // The evidence copy shows the running timer; the baseline masks it (it moves).
          await page.screenshot({
            path: `${out}${full}.png`,
            animations: "disabled",
            caret: "hide",
          });
          const file = `${baselines}${full}.png`;
          if (update || !existsSync(file)) {
            assert.ok(
              update,
              `baseline ${full}.png is missing (ATLAS_UPDATE_BASELINES=1 writes it)`,
            );
            await writeFile(file, shot);
          } else {
            const r = await compare(
              page,
              (await readFile(file)).toString("base64"),
              shot.toString("base64"),
            );
            assert.ok(
              !r.size && r.ratio < 0.01,
              `${full} differs from its baseline: ${r.size ?? `${(r.ratio * 100).toFixed(2)}% of pixels`}`,
            );
          }
          shots.push(full);
        };
        await shoot(presenter, "presenter-populated");
        await shoot(audience, "audience-scene");
        await act(presenter, audience, "continue", "s-overview");
        await act(
          presenter,
          audience,
          () =>
            width > 600
              ? presenter.locator('[data-edge="cn-arch"]').click()
              : presenter.evaluate(() =>
                  window.presentHarness.explore("cn-arch"),
                ),
          "s-arch",
        );
        await shoot(presenter, "presenter-detour");
        if (theme === "light" && width === 1280) {
          // The check catches a control pushed off the viewport.
          await control(presenter, "end").evaluate((el) => {
            el.style.position = "relative";
            el.style.left = "2000px";
          });
          const caught = await layoutProblems(presenter);
          assert.ok(
            caught.includes("end off the viewport"),
            `caught: ${caught}`,
          );
          await control(presenter, "end").evaluate((el) => {
            el.style.position = "";
            el.style.left = "";
          });
        }
        await act(presenter, audience, "return", "s-overview");
        await presenter.evaluate(() =>
          localStorage.setItem(
            "present-harness:revoked",
            JSON.stringify(["s-demo"]),
          ),
        );
        await act(presenter, audience, "continue", "s-value");
        await act(
          presenter,
          audience,
          () => press(presenter, "PageDown"),
          "s-value",
          1,
        );
        await act(
          presenter,
          audience,
          () => press(presenter, "PageDown"),
          "s-value",
          2,
        );
        await act(
          presenter,
          audience,
          () => press(presenter, "PageDown"),
          "s-demo",
        );
        for (const page of [presenter, audience])
          await page.waitForSelector(
            '[data-story-stage]:not([hidden]):not([data-stage-layer="leave"]):not([inert]) [data-slot="story-stage-placeholder"]',
            { timeout: 5000, state: "attached" },
          );
        await presenter.waitForFunction(() =>
          /was removed/.test(
            document.querySelector('[data-slot="present-notice"]')
              ?.textContent ?? "",
          ),
        );
        await shoot(presenter, "presenter-restricted");
        await shoot(audience, "audience-placeholder");
        await act(presenter, audience, "continue", "s-evidence");
        await press(presenter, "b");
        await audience.waitForFunction(
          () => window.presentHarness.snapshot().blank,
        );
        await shoot(presenter, "presenter-blank");
        await shoot(audience, "audience-blank");
        await act(
          presenter,
          audience,
          () => press(presenter, "PageDown"),
          "s-next",
        );
        await shoot(presenter, "presenter-empty-notes");
        await control(presenter, "end").click();
        await audience.waitForSelector('[data-slot="audience-ending"]');
        await shoot(audience, "audience-ending");
        assert.deepEqual(log.errors, []);
        await ctx.close();
      }
    note(
      `11: ${shots.length} screenshots match their baselines, nothing clipped or off the viewport${update ? " (baselines written)" : ""}`,
    );
  }
} finally {
  await browser.close();
  await server.close();
}
