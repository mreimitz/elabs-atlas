/**
 * DG-289b browser proof of the story chrome, on its harness (tests/story-player/chrome-harness/:
 * the real navigation controller, scene runtime, control strip, chrome keys and tab-only state,
 * with the recording stub adapter on the stage), served by a throwaway Vite server on port 5297
 * (override with ATLAS_STORY_CHROME_PORT). No hosted story page exists yet (DG-291 builds it);
 * the hosted walk step is `storyNavigationWalk`. Needs no database and no `pnpm dev`. Writes only
 * its evidence folder (default `.local/review/story/DG-289b`, override with ATLAS_EVIDENCE) and, with
 * ATLAS_UPDATE_BASELINES=1, the baselines in tests/fixtures/story-player/chrome-baselines/.
 *
 * It proves, in Chromium:
 * - acceptance 8: the state round-trips through the URL and the tab's sessionStorage under the
 *   account prefix (a reload restores scene, stack and history); a second account in the same
 *   tab reads nothing (a deep link, no Back); sign-out clears it; a new tab starts fresh; a
 *   corrupt entry opens the scene as a deep link with a one-line notice; the controller makes no
 *   request (every request is logged: none while navigating, only GETs of the page's own files);
 * - acceptance 9: Right, Down (the branch list), Up, Left, M, Escape and Home on the stub
 *   adapter; keys stop in a text field and inside a frame; "Leave frame" gets out; a focused
 *   control shows a focus ring; under reduced motion the destinations are the same and the scene
 *   change is instant;
 * - acceptance 11: the strip in light and dark at 1280 and 390 px, with long titles, matches the
 *   committed baselines; no control is clipped, covered or off the viewport (and the check is
 *   shown to catch a control pushed off the viewport).
 *
 * Run: node scripts/tests/story-chrome-browser.mjs
 */
import assert from "node:assert/strict";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_CHROME_PORT ?? testPort(5299));
// DG-289: `ATLAS_STORY_HARNESS=page` runs the same checks on the story page itself
// (tests/story-player/page-harness/), with its own baselines and evidence folder.
const page = process.env.ATLAS_STORY_HARNESS === "page";
const harnessDir = page ? "page-harness" : "chrome-harness";
// Always ends in "/": screenshots are written as `${out}name.png`.
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(
    new URL(
      page
        ? "../../.local/review/story/DG-289/"
        : "../../.local/review/story/DG-289b/",
      import.meta.url,
    ),
  )
).replace(/\/+$/, "")}/`;
const baselines = `${root}tests/fixtures/story-player/${page ? "page" : "chrome"}-baselines/`;
const update = process.env.ATLAS_UPDATE_BASELINES === "1";
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await mkdir(baselines, { recursive: true });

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
    // A worktree's node_modules may be a link to another checkout's (the fonts live there).
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: [`tests/story-player/${harnessDir}/index.html`],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${port}`;
const harness = `${origin}/tests/story-player/${harnessDir}/index.html`;
const STORY = "concept";
const KEY_A = `atlas.managed.story.${STORY}.v1:tenant-1:a`;

const browser = await chromium.launch();
const note = (line) => console.log(`ok - ${line}`);

/** A tab on the harness with its errors and every request recorded. */
async function open({
  width = 1280,
  height = 720,
  theme = "light",
  account = "a",
  long = false,
  reducedMotion = "no-preference",
  hash = "",
  context,
  init,
} = {}) {
  const ctx =
    context ??
    (await browser.newContext({
      viewport: { width, height },
      reducedMotion,
    }));
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  const errors = [];
  const requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("request", (request) =>
    requests.push({
      url: request.url(),
      method: request.method(),
      type: request.resourceType(),
    }),
  );
  const tab = { page, errors, requests, ctx };
  await goto(tab, { theme, account, long, hash });
  return tab;
}

async function goto(tab, { theme = "light", account = "a", long, hash = "" }) {
  const query = new URLSearchParams({ theme, account });
  if (long) query.set("long", "1");
  await tab.page.goto(`${harness}?${query}${hash}`);
  await ready(tab.page);
}

async function ready(page) {
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 60000 });
  await page.evaluate(() => window.storyHarness.idle());
}

const view = (page) => page.evaluate(() => window.storyHarness.view());
const idle = (page) => page.evaluate(() => window.storyHarness.idle());
const press = async (page, key) => {
  await page.keyboard.press(key);
  await idle(page);
  return view(page);
};
const strip = (page) => page.locator('[data-slot="story-control-strip"]');
const control = (page, slot) =>
  strip(page).locator(`[data-story-control="${slot}"]`);
/**
 * Puts focus on the scene's own container (where the adapter's `focus` puts it): the scene
 * shown, never the inert layer still leaving during a transition (DG-367).
 */
const focusStage = (page) =>
  page.evaluate(() =>
    document
      .querySelector(
        '[data-story-stage]:not([hidden]):not([data-stage-layer="leave"]):not([inert])',
      )
      ?.focus({ preventScroll: true }),
  );
const chooseBranch = async (page, name) => {
  await page.getByRole("menuitem", { name, exact: true }).click();
  await idle(page);
  return view(page);
};

/** Every visible control lies inside the viewport and the strip, uncut and uncovered. */
const layoutProblems = (page) =>
  page.evaluate(() => {
    const problems = [];
    const bar = document
      .querySelector('[data-slot="story-control-strip"]')
      .getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    for (const el of document.querySelectorAll(
      '[data-slot="story-control-strip"] [data-story-control]',
    )) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const name = el.getAttribute("data-story-control");
      if (r.left < 0 || r.top < 0 || r.right > vw + 0.5 || r.bottom > vh + 0.5)
        problems.push(`${name} off the viewport`);
      if (
        r.left < bar.left - 0.5 ||
        r.right > bar.right + 0.5 ||
        r.top < bar.top - 0.5 ||
        r.bottom > bar.bottom + 0.5
      )
        problems.push(`${name} outside the strip`);
      if (el.scrollWidth > el.clientWidth + 1)
        problems.push(`${name} overflows its own box`);
      const cx = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1);
      const cy = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
      const hit = document.elementFromPoint(cx, cy);
      if (!hit || !(hit === el || el.contains(hit)))
        problems.push(`${name} covered`);
      if (!el.getAttribute("aria-label")?.trim())
        problems.push(`${name} has no accessible name`);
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
        return {
          size: `${x.width}x${x.height} vs ${y.width}x${y.height}`,
          ratio: 1,
        };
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
      for (let i = 0; i < p.length; i += 4) {
        const d = Math.max(
          Math.abs(p[i] - q[i]),
          Math.abs(p[i + 1] - q[i + 1]),
          Math.abs(p[i + 2] - q[i + 2]),
        );
        if (d > 48) off++;
      }
      return { size: null, ratio: off / (p.length / 4) };
    },
    [a, b],
  );

try {
  // ── Acceptance 9: the keyboard map on the stub adapter ────────────────────────────────
  {
    const tab = await open({ long: false });
    const { page, requests, errors } = tab;
    const loaded = requests.length;
    let v = await view(page);
    assert.equal(v.scene, "s-open");
    assert.equal(v.entry, "start");
    assert.equal(v.hash, `#story/${STORY}/s-open`);
    await focusStage(page);

    v = await press(page, "ArrowRight");
    assert.equal(v.scene, "s-overview", "Right continues");
    assert.ok(v.entrance > 0, `the scene fades in (${v.entrance} ms)`);
    v = await press(page, "ArrowDown");
    assert.equal(v.exploreOpen, true, "Down opens the branch list (two)");
    await page.getByRole("menu").waitFor();
    assert.deepEqual(await page.getByRole("menuitem").allTextContents(), [
      "Explore the architecture",
      "How the engine works",
    ]);
    // Arrows inside the open list move the list, never the story.
    await page.keyboard.press("ArrowDown");
    v = await view(page);
    assert.equal(v.scene, "s-overview", "arrows in the list stay in the list");
    v = await chooseBranch(page, "Explore the architecture");
    assert.equal(v.scene, "s-arch");
    assert.equal(v.stack, 1);
    await focusStage(page);
    v = await press(page, "ArrowUp");
    assert.equal(v.scene, "s-overview", "Up returns");
    assert.equal(v.stack, 0);
    v = await press(page, "ArrowLeft");
    assert.equal(v.scene, "s-arch", "Left goes back over actual history");
    assert.equal(v.stack, 1, "Back restores the detour context");
    v = await press(page, "m");
    assert.equal(v.map, true, "M opens the map");
    assert.equal(
      await control(page, "map").getAttribute("aria-pressed"),
      "true",
    );
    v = await press(page, "M");
    assert.equal(v.map, false, "M closes the map");
    await press(page, "m");
    v = await press(page, "Escape");
    assert.equal(v.map, false, "Escape closes the map");
    v = await press(page, "Home");
    assert.equal(v.overviews, 1, "Home asks for the story overview");
    v = await press(page, "Escape");
    assert.equal(v.scene, "s-arch", "Escape outside a frame does nothing");
    note("Right, Down (list), Up, Left, M, Escape and Home drive the story");

    // A text field keeps its keys.
    const field = page
      .locator(
        '[data-story-stage]:not([hidden]):not([data-stage-layer="leave"]):not([inert])',
      )
      .getByRole("textbox", { name: "Scene note" });
    await field.focus();
    v = await press(page, "ArrowRight");
    await page.keyboard.type("m ");
    await idle(page);
    v = await view(page);
    assert.equal(v.scene, "s-arch", "Right in a text field stays there");
    assert.equal(v.map, false, "M in a text field types");
    assert.equal(await field.inputValue(), "m ");
    note("keys stop in a text field");

    // A focused strip button keeps Space; the story's arrows still work from it.
    await control(page, "back").focus();
    assert.notEqual(
      await control(page, "back").evaluate(
        (el) =>
          getComputedStyle(el).boxShadow + getComputedStyle(el).outlineStyle,
      ),
      "nonenone",
    );
    await page.keyboard.press("Tab");
    const ring = await page.evaluate(() => {
      const el = document.activeElement;
      const s = getComputedStyle(el);
      return {
        slot: el.getAttribute("data-story-control"),
        visible: el.matches(":focus-visible"),
        ring: s.boxShadow !== "none" || s.outlineStyle !== "none",
      };
    });
    assert.ok(ring.slot && ring.visible && ring.ring, JSON.stringify(ring));
    note(`a focused control shows its focus ring (${ring.slot})`);

    // Into the frame scene: "See the demo" from the architecture detail.
    await focusStage(page);
    await press(page, "ArrowDown");
    v = await chooseBranch(page, "See the demo");
    assert.equal(v.scene, "s-demo");
    assert.equal(v.stack, 2);
    await control(page, "leave-frame").waitFor();
    const inside = page.frameLocator("iframe").getByRole("button", {
      name: "Inside the demo",
    });
    await inside.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Escape");
    await idle(page);
    v = await view(page);
    assert.equal(v.scene, "s-demo", "keys inside the frame stay in the frame");
    assert.equal(v.stack, 2);
    await control(page, "leave-frame").click();
    v = await view(page);
    assert.equal(v.focused, "continue", "Leave frame gives the strip focus");
    v = await press(page, "ArrowUp");
    assert.equal(v.scene, "s-arch", "from the strip, Up returns");
    note('keys stop inside a frame; "Leave frame" gets out');

    assert.deepEqual(requests.slice(loaded), [], "no request while navigating");
    assert.deepEqual(errors, []);
    await page.screenshot({ path: `${out}keys-1280-light.png` });
    await tab.ctx.close();
    note("no request while navigating, no page error");
  }

  // ── Reduced motion: same destinations, instant change ─────────────────────────────────
  {
    // `tab-size` is set once, on the root (preflight), and only inherited below it: a transition
    // of it anywhere is the stylesheet's arrival cascading down the tree one frame per level,
    // which left the deepest controls transitioning when the scene changed (DG-289,
    // src/index.css). Recorded from the page's first style on.
    const tab = await open({
      reducedMotion: "reduce",
      init: () => {
        window.__inherited = [];
        addEventListener(
          "transitionrun",
          (event) => {
            if (event.propertyName === "tab-size")
              window.__inherited.push(event.target.nodeName.toLowerCase());
          },
          true,
        );
      },
    });
    const { page } = tab;
    assert.deepEqual(
      await page.evaluate(() => window.__inherited),
      [],
      "no tab-size transition while the page loads under reduced motion",
    );
    await focusStage(page);
    let v = await press(page, "ArrowRight");
    assert.equal(v.scene, "s-overview");
    assert.equal(v.entrance, 0, "no entrance animation under reduced motion");
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    await press(page, "ArrowDown");
    v = await chooseBranch(page, "Explore the architecture");
    assert.equal(v.scene, "s-arch");
    await focusStage(page);
    v = await press(page, "ArrowUp");
    assert.equal(v.scene, "s-overview");
    assert.equal(v.entrance, 0);
    await tab.ctx.close();
    note("reduced motion: same destinations, instant scene changes");
  }

  // ── Acceptance 8: tab-only state ──────────────────────────────────────────────────────
  {
    const tab = await open();
    const { page, requests, errors } = tab;
    await focusStage(page);
    await press(page, "ArrowRight");
    await press(page, "ArrowDown");
    await chooseBranch(page, "Explore the architecture");
    await focusStage(page);
    await press(page, "ArrowDown");
    let v = await chooseBranch(page, "Security detail");
    assert.equal(v.scene, "s-security");
    assert.equal(v.stack, 2);
    const before = v;
    assert.equal(
      v.hash,
      `#story/${STORY}/s-security`,
      "the URL carries the scene",
    );
    const keys = await page.evaluate(() => window.storyHarness.sessionKeys());
    assert.deepEqual(keys, [KEY_A], "one tab entry, under the account prefix");
    const stored = JSON.parse(
      await page.evaluate((k) => sessionStorage.getItem(k), KEY_A),
    );
    assert.equal(stored.stack.length, 2);
    assert.equal(
      await page.evaluate(() => localStorage.length),
      0,
      "nothing in localStorage",
    );

    await page.reload();
    await ready(page);
    v = await view(page);
    assert.equal(v.scene, "s-security", "a reload restores the scene");
    assert.equal(v.stack, 2, "and the return stack");
    assert.equal(v.history, before.history, "and the history");
    assert.equal(v.entry, "start");
    await focusStage(page);
    v = await press(page, "ArrowUp");
    assert.equal(v.scene, "s-arch");
    v = await press(page, "ArrowDown");
    await page.keyboard.press("Escape");
    await focusStage(page);
    v = await press(page, "ArrowUp");
    assert.equal(v.scene, "s-overview", "both returns work after the reload");
    note("a reload restores scene, stack and history from the tab");

    // Back into the detour, then a second account in the same tab reads nothing.
    await press(page, "ArrowLeft");
    await goto(tab, { account: "b", hash: `#story/${STORY}/s-arch` });
    v = await view(page);
    assert.equal(v.scene, "s-arch");
    assert.equal(v.entry, "deep-link", "account b: a deep link");
    assert.equal(v.stack, 0);
    assert.equal(v.history, 0);
    assert.equal(await control(page, "back").count(), 0, "no Back");
    assert.equal(await control(page, "return").count(), 0, "no Return");
    await control(page, "overview").waitFor();
    await control(page, "start-main-route").waitFor();
    note("a second account in the same tab reads nothing (deep link, no Back)");

    await goto(tab, { account: "a", hash: `#story/${STORY}/s-arch` });
    v = await view(page);
    assert.equal(v.entry, "start", "account a's session is still there");
    assert.equal(v.stack, 1);

    // Sign-out clears every stored story entry of the tab.
    await page.evaluate(() => window.storyHarness.signOut());
    assert.deepEqual(
      await page.evaluate(() =>
        Object.keys(sessionStorage).filter((k) =>
          k.startsWith("atlas.managed."),
        ),
      ),
      [],
      "sign-out clears the tab's story state",
    );
    await page.reload();
    await ready(page);
    v = await view(page);
    assert.equal(v.entry, "deep-link", "after sign-out: a deep link");
    assert.equal(v.history, 0);
    note("sign-out clears it");

    // A corrupt entry: discarded, a one-line notice, a deep link.
    await page.evaluate((k) => sessionStorage.setItem(k, "{oops"), KEY_A);
    await page.reload();
    await ready(page);
    v = await view(page);
    assert.equal(v.entry, "deep-link");
    assert.match(v.notice ?? "", /could not be restored/);
    await strip(page).getByRole("status").waitFor();
    // The corrupt text is gone; the tab now holds the fresh deep-link session.
    const rewritten = JSON.parse(
      await page.evaluate((k) => sessionStorage.getItem(k), KEY_A),
    );
    assert.equal(rewritten.entry, "deep-link");
    assert.deepEqual(rewritten.history, []);
    note("a corrupt entry opens the scene as a deep link with a notice");

    // Closing the tab ends the session: a new tab at the same address starts fresh.
    await focusStage(page);
    await press(page, "ArrowRight");
    const url = page.url();
    const fresh = await tab.ctx.newPage();
    const freshRequests = [];
    fresh.on("request", (r) =>
      freshRequests.push({ method: r.method(), type: r.resourceType() }),
    );
    await fresh.goto(url);
    await ready(fresh);
    v = await view(fresh);
    assert.equal(v.entry, "deep-link", "a new tab has no session");
    assert.equal(v.history, 0);
    note("a new tab starts without the old tab's session");

    const all = [...requests, ...freshRequests];
    const bad = all.filter(
      (r) =>
        r.method !== "GET" ||
        r.type === "fetch" ||
        r.type === "xhr" ||
        (r.url && !r.url.startsWith(origin)),
    );
    assert.deepEqual(bad, [], "only GETs of the page's own files");
    assert.deepEqual(errors, []);
    await tab.ctx.close();
    note(
      `no request from the controller (${all.length} requests, all GETs of the page's files)`,
    );
  }

  // ── Acceptance 11: the strip in light and dark, 1280 and 390, long titles ─────────────
  {
    const shots = [];
    for (const theme of ["light", "dark"])
      for (const [width, height] of [
        [1280, 720],
        [390, 844],
      ]) {
        const tab = await open({ theme, width, height, long: true });
        const { page, errors } = tab;
        // Two detours deep (Return, Back, Continue main story, the branch list): the most controls.
        await focusStage(page);
        await press(page, "ArrowRight");
        await press(page, "ArrowDown");
        await page.getByRole("menu").waitFor();
        await page.screenshot({
          path: `${out}branches-${width}-${theme}.png`,
          animations: "disabled",
        });
        await page
          .getByRole("menuitem", { name: /^Explore the architecture/ })
          .click();
        await idle(page);
        const v = await view(page);
        assert.equal(v.scene, "s-arch");
        await page.mouse.move(0, height - 1);
        // The closed menu hands focus back to its trigger; the shot is taken with the stage focused.
        await page.getByRole("menu").waitFor({ state: "detached" });
        await idle(page);
        await focusStage(page);
        await idle(page);
        assert.equal((await view(page)).focused, "s-arch");
        const problems = await layoutProblems(page);
        assert.deepEqual(problems, [], `${theme} ${width}: ${problems}`);
        const name = `strip-${width}-${theme}`;
        const shot = await strip(page).screenshot({ animations: "disabled" });
        await page.screenshot({ path: `${out}${name}-page.png` });
        await writeFile(`${out}${name}.png`, shot);
        const file = `${baselines}${name}.png`;
        if (update || !existsSync(file)) {
          assert.ok(
            update,
            `baseline ${name}.png is missing (ATLAS_UPDATE_BASELINES=1 writes it)`,
          );
          await writeFile(file, shot);
        } else {
          const result = await compare(
            page,
            (await readFile(file)).toString("base64"),
            shot.toString("base64"),
          );
          assert.ok(
            !result.size && result.ratio < 0.01,
            `${name} differs from its baseline: ${result.size ?? `${(result.ratio * 100).toFixed(2)}% of pixels`}`,
          );
        }
        shots.push(name);
        // The check catches a control pushed off the viewport.
        if (theme === "light" && width === 1280) {
          await control(page, "map").evaluate((el) => {
            el.style.position = "relative";
            el.style.left = "2000px";
          });
          const caught = await layoutProblems(page);
          assert.ok(
            caught.includes("map off the viewport"),
            `the layout check catches it: ${caught}`,
          );
        }
        assert.deepEqual(errors, []);
        await tab.ctx.close();
      }
    note(
      `the strip matches its baselines and no control is clipped: ${shots.join(", ")}${update ? " (baselines written)" : ""}`,
    );
  }
} finally {
  await browser.close();
  await server.close();
}
