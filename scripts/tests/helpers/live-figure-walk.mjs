/**
 * DG-474 milestone 7: the hosted browser proof of live figures. A figure model (`atlas-figure/1`)
 * is drawn live by the reference engine over its still, on the canvas and in a published page.
 * Everything is made in this step, through hosted MCP as the signed-in person, with a personal
 * key made for it and revoked after it:
 *
 * 1. the three line fixtures (`src/illustration/figure/models/line-*.figure.yaml`) saved as
 *    illustration files (retitled, bytes otherwise as in the repository), and one plain
 *    architecture diagram (the dialect guide's example) as the page without a figure;
 * 2. the page without a figure: its canvas and its Interactive HTML publish request neither the
 *    live figure code (`/viewer.live.json`) nor any module or chunk carrying it (the runtime, the
 *    reference engine, three); the published file carries none of it and, opened offline, asks
 *    the network for nothing;
 * 3. each fixture on the canvas (light, 1440 px): the figure draws live over its still (the
 *    still hidden from sight and assistive technology); it is one Tab stop; pointer (hover and
 *    click on the hero, a drag that turns it), keyboard (Home, End and arrows walk the parts and
 *    announce their titles, Enter on the hero, Escape) and a Ctrl+wheel that zooms the figure and
 *    not the canvas (while the same Ctrl+wheel on empty canvas does zoom the canvas) each draw
 *    frames, and frames stop when nothing moves;
 * 4. touch emulation (a touch context at phone width), each fixture: the phone-width canvas
 *    draws the figure live; a tap on the hero and a one-finger drag on the figure draw frames
 *    and leave the canvas where it was, and frames stop;
 * 5. reduced motion, each fixture: the figure settles at once (its first drawn frame is its
 *    last), where the same figure without reduced motion is still in its intro when first drawn;
 * 6. dark theme draws the figure live;
 * 7. print and the SVG export show the still: under print media the engine's canvas is not
 *    shown and the still is; the exported SVG is the still, with no canvas, and reads as a
 *    picture (no focus stop, no live group, the still not hidden from assistive technology);
 * 8. WebGL unavailable (getContext answers null for every WebGL kind): the still stays, with no
 *    page error and nothing shown as an error;
 * 9. the published page with a figure: its publish fetches `/viewer.live.json`; opened offline it
 *    asks the network for nothing, reports no CSP violation and draws the figure live;
 * 10. frame time on this machine (headless Chromium, its software GPU): while turning one figure
 *    on the canvas and in the published page, and six figures in the published page (the
 *    authored one and five more started on the page's own runtime, each turned in turn), with
 *    frames grouped per animation frame from WebGL draw calls; frames happen while turning and
 *    stop when nothing moves. No speed is asserted: the numbers are a record of this machine. A
 *    measurement on a named phone is the owner's step (DG-456).
 *
 * Called from managed-e2e-browser.mjs with the walk's own helpers in `deps`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { parse as parseYaml } from "yaml";
import { DIALECT_EXAMPLE } from "../../../server/managed/mcp/dialect-guide.mjs";
import { ENGINE, THREE } from "../../check-live-build.mjs";

const FIXTURES = ["line-compute-store", "line-crate", "line-gauge"];
const FIXTURE_DIR = new URL(
  "../../../src/illustration/figure/models/",
  import.meta.url,
);
const VIEWPORT = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
/** The figure node's host element; `data-live` is the runtime's state on it. */
const HOST = '[data-slot="illustration-figure"]';
const DRAWN = `${HOST}[data-live="drawn"]`;
const STILL = "svg[data-atlas-illustration]";
/** How long nothing may be drawn for frames to count as stopped. */
const QUIET_MS = 2000;

/**
 * Requests that carry live figure code: the live code a publish fetches, the runtime's and the
 * engine's modules (a development server serves them by source path; `host-load.mjs`, the
 * one-line dynamic import every canvas page has, and `hint.mjs`, the two strings a picture copy
 * of a live figure takes off again, are not live code), and three.
 */
const LIVE_URL =
  /\/viewer\.live\.json|\/illustration\/live\/(?!(?:host-load|hint)\.mjs)|\/deps\/three(?:[._/-]|$)/;

/**
 * Init script: counts WebGL draw calls and groups them by animation frame. `__liveFrames.ticks`
 * holds one `[time, draws, span]` per animation frame (span: ms from the frame's first draw call
 * to its last), `draws` the running total.
 */
function frameCounter() {
  const lf = { draws: 0, ticks: [], first: 0, last: 0, seen: 0 };
  Object.defineProperty(window, "__liveFrames", { value: lf });
  const names = [
    "drawArrays",
    "drawElements",
    "drawArraysInstanced",
    "drawElementsInstanced",
    "drawRangeElements",
  ];
  for (const ctor of [
    window.WebGLRenderingContext,
    window.WebGL2RenderingContext,
  ]) {
    const proto = ctor?.prototype;
    if (!proto) continue;
    for (const name of names) {
      const original = proto[name];
      if (typeof original !== "function") continue;
      proto[name] = function (...args) {
        const now = performance.now();
        if (lf.draws === lf.seen) lf.first = now;
        lf.last = now;
        lf.draws += 1;
        return original.apply(this, args);
      };
    }
  }
  const tick = (time) => {
    const drawn = lf.draws - lf.seen;
    lf.ticks.push([time, drawn, drawn ? lf.last - lf.first : 0]);
    lf.seen = lf.draws;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Init script: no WebGL of any kind (a GPU blocklisted or turned off). */
function noWebGl() {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    if (/webgl/i.test(String(kind))) return null;
    return original.call(this, kind, ...rest);
  };
}

/** Init script: CSP violations the page reports. */
function cspWatch() {
  window.__cspViolations = [];
  document.addEventListener("securitypolicyviolation", (event) =>
    window.__cspViolations.push(
      `${event.violatedDirective} ${event.blockedURI}`,
    ),
  );
}

const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  ];
};
const round = (n) => (n === null ? null : Math.round(n * 10) / 10);

/**
 * Frame statistics of `ticks` (animation frames): frames that drew, the interval between two
 * consecutive animation frames that both drew (the frame time while something moves), and the
 * draw-call span inside a frame.
 */
function frameStats(ticks) {
  const drew = ticks.filter((t) => t[1] > 0);
  const intervals = [];
  for (let i = 1; i < ticks.length; i += 1)
    if (ticks[i][1] > 0 && ticks[i - 1][1] > 0)
      intervals.push(ticks[i][0] - ticks[i - 1][0]);
  const spans = drew.map((t) => t[2]);
  const seconds =
    ticks.length > 1 ? (ticks[ticks.length - 1][0] - ticks[0][0]) / 1000 : 0;
  return {
    frames: ticks.length,
    drawnFrames: drew.length,
    drawCalls: drew.reduce((sum, t) => sum + t[1], 0),
    seconds: round(seconds),
    drawnPerSecond: seconds ? round(drew.length / seconds) : null,
    frameMsP50: round(percentile(intervals, 50)),
    frameMsP90: round(percentile(intervals, 90)),
    drawSpanMsP50: round(percentile(spans, 50)),
    drawSpanMsP90: round(percentile(spans, 90)),
  };
}

const tickCount = (page) =>
  page.evaluate(() => window.__liveFrames.ticks.length);
const ticksFrom = (page, from) =>
  page.evaluate((at) => window.__liveFrames.ticks.slice(at), from);
const drawCount = (page) => page.evaluate(() => window.__liveFrames.draws);

/** Runs `action`, waits `ms`, and answers the draw calls made meanwhile. */
async function drawsDuring(page, action, ms = 1200) {
  const before = await drawCount(page);
  await action();
  await page.waitForTimeout(ms);
  return (await drawCount(page)) - before;
}

/**
 * Waits (up to `limit` ms) until no draw call happens for `QUIET_MS`; answers the draw count over
 * that last quiet window (0 when frames stopped) and how long it took.
 */
async function quiet(page, limit = 20000) {
  const start = Date.now();
  let changed = null;
  while (Date.now() - start < limit) {
    const before = await drawCount(page);
    await page.waitForTimeout(QUIET_MS);
    changed = (await drawCount(page)) - before;
    if (changed === 0) break;
  }
  return { drawsInQuietWindow: changed, afterMs: Date.now() - start };
}

/** Drags from the point (x, y) for `ms`, swinging left and right, as a person turns a figure. */
async function turn(page, x, y, ms = 1500) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  const start = Date.now();
  let step = 0;
  while (Date.now() - start < ms) {
    step += 1;
    const dx = Math.sin(step / 8) * 60;
    const dy = Math.cos(step / 11) * 25;
    await page.mouse.move(x + dx, y + dy);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
}

/** In the page: facts of the live figure host `selector` (the first). */
function hostFacts(selector) {
  const host = document.querySelector(selector);
  if (!host) return { found: false };
  const still = host.querySelector("svg[data-atlas-illustration]");
  const canvases = [...host.querySelectorAll("canvas")];
  const status = host.querySelector("[data-live-figure-status]");
  const focusable = [
    ...host.querySelectorAll(
      'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((el) => !el.closest("[inert]"));
  const box = host.getBoundingClientRect();
  return {
    found: true,
    live: host.dataset.live ?? null,
    tabindex: host.getAttribute("tabindex"),
    role: host.getAttribute("role"),
    label: host.getAttribute("aria-label"),
    size: [Math.round(host.offsetWidth), Math.round(host.offsetHeight)],
    box: [
      Math.round(box.left),
      Math.round(box.top),
      Math.round(box.width),
      Math.round(box.height),
    ],
    stillOpacity: still ? getComputedStyle(still).opacity : null,
    stillHidden: still?.getAttribute("aria-hidden") === "true",
    stillInert: still?.hasAttribute("inert") ?? false,
    canvases: canvases.length,
    canvasDrawn: canvases.some((c) => c.hasAttribute("data-drawn")),
    canvasShown: canvases.some(
      (c) =>
        getComputedStyle(c).display !== "none" && c.width > 0 && c.height > 0,
    ),
    status: status?.textContent ?? null,
    focusableInside: focusable.length,
    active: document.activeElement === host,
  };
}

/** In the page: the centre of the still's part `part` inside the host `selector`. */
function partCentre([selector, part]) {
  const host = document.querySelector(selector);
  const el = host?.querySelector(
    `svg[data-atlas-illustration] [data-part="${part}"]`,
  );
  const box = (el ?? host)?.getBoundingClientRect();
  return box
    ? { x: box.left + box.width / 2, y: box.top + box.height / 2, part: !!el }
    : null;
}

export async function runLiveFigureWalk(origin, { admin, adminName }, deps) {
  const {
    api,
    check,
    verify,
    shot,
    mcpClient,
    preferTheme,
    keepTheme,
    restoreTheme,
    appliedTheme,
    LIGHT,
    DARK,
    browser,
    report,
    out,
  } = deps;
  const who = `${adminName}: live figures (DG-474)`;
  const suffix = randomUUID().slice(0, 8);
  const themeBefore = await keepTheme(admin);
  const context = admin.context();
  const opened = [];
  const contexts = [];
  /** A page of the admin's session (or `ctx`) with its own errors and requests recorded. */
  const openPage = async ({ ctx = context, init = [frameCounter] } = {}) => {
    const page = await ctx.newPage();
    opened.push(page);
    page.liveErrors = [];
    page.liveServerErrors = [];
    page.liveRequests = [];
    page.on("pageerror", (error) => page.liveErrors.push(error.message));
    page.on("request", (request) => page.liveRequests.push(request.url()));
    page.on("response", (response) => {
      if (response.status() >= 500 && response.url().includes("/api/"))
        page.liveServerErrors.push(`${response.status()} ${response.url()}`);
    });
    for (const script of init) await page.addInitScript(script);
    await page.setViewportSize(ctx === context ? VIEWPORT : PHONE);
    return page;
  };
  const noErrors = (page, where) => {
    check(
      `${who} (${where}): no page error`,
      page.liveErrors.length === 0,
      page.liveErrors.join(" | "),
    );
    check(
      `${who} (${where}): no server error (5xx)`,
      page.liveServerErrors.length === 0,
      page.liveServerErrors.join(", "),
    );
  };
  const measurements = {};
  const measure = (label, value) => {
    measurements[label] = value;
    report.measurements.push({ label: `live figure ${label}`, ...value });
  };

  const key = await api(admin, "POST", "/api/v1/me/api-keys", {
    name: `Live figures ${suffix}`,
    validity: "7d",
  });
  check(
    `Setup: ${who}: a personal key for MCP is made`,
    key.status === 201 && typeof key.body?.secret === "string",
    String(key.status),
  );
  try {
    const mcp = mcpClient(origin, key.body.secret);
    await mcp.initialize();
    await mcp.initialized();

    // 1. The three fixtures and the page without a figure.
    const figures = [];
    for (const name of FIXTURES) {
      const source = readFileSync(new URL(`${name}.figure.yaml`, FIXTURE_DIR), {
        encoding: "utf8",
      });
      const parsed = parseYaml(source);
      const title = `${parsed.title} ${suffix}`;
      const yaml = source.replace(/^title: .*$/m, `title: ${title}`);
      const created = await mcp.call("diagram_create", {
        title,
        yaml,
        schemaVersion: "2",
      });
      const id = created.value?.document?.id;
      check(
        `Setup: ${who}: the fixture ${name} is saved as an illustration file whose body is a figure model`,
        !created.isError &&
          Boolean(id) &&
          parsed.figure?.model === "atlas-figure/1" &&
          !(created.value.diagnostics ?? []).some(
            (one) => one.severity === "error",
          ),
        JSON.stringify(created.value).slice(0, 300),
      );
      const ids = parsed.figure.parts.map((part) => part.id);
      const spoken = (id) => {
        const t = parsed.parts?.[id];
        const title = typeof t === "string" ? t : t?.title;
        return title?.trim() || id.replace(/[-_]+/g, " ");
      };
      figures.push({
        name,
        id,
        title,
        model: parsed.figure,
        hero: parsed.figure.hero,
        first: spoken(ids[0]),
        second: spoken(ids[1]),
        last: spoken(ids[ids.length - 1]),
        heroName: spoken(parsed.figure.hero),
      });
    }
    const plainTitle = `E2E no figure ${suffix}`;
    const plain = await mcp.call("diagram_create", {
      title: plainTitle,
      yaml: DIALECT_EXAMPLE,
      schemaVersion: "1",
    });
    const plainId = plain.value?.document?.id;
    check(
      `Setup: ${who}: a diagram without a figure is saved`,
      !plain.isError && Boolean(plainId),
      JSON.stringify(plain.value).slice(0, 300),
    );

    const openCanvas = async (page, id, state = "drawn") => {
      await page.goto(`${origin}/#m/doc/${id}`, {
        waitUntil: "domcontentloaded",
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator(`${HOST}[data-live="${state}"]`)).toHaveCount(
        1,
        { timeout: 120000 },
      );
    };
    /** The toolbar's Export menu, then the item `name`; answers the download. */
    const exportAs = async (page, name) => {
      const toolbar = page.locator('[data-slot="diagram-toolbar"]');
      await expect(toolbar).toHaveAttribute("aria-busy", "false", {
        timeout: 60000,
      });
      const wide = toolbar.getByRole("button", { name: "Export", exact: true });
      await expect(wide).toBeVisible({ timeout: 30000 });
      await expect(wide).toBeEnabled({ timeout: 60000 });
      await wide.click();
      const item = page.getByRole("menuitem", { name, exact: true });
      await expect(item).toBeEnabled({ timeout: 60000 });
      const downloaded = page
        .waitForEvent("download", { timeout: 120000 })
        .then(
          (download) => ({ download }),
          (error) => ({ error }),
        );
      await item.click();
      const outcome = await downloaded;
      if (outcome.error) throw outcome.error;
      return outcome.download;
    };
    /** Opens a published file offline; answers the page and what it asked the network for. */
    const openOffline = async (file, viewport = VIEWPORT) => {
      const offline = await browser().newContext({ offline: true, viewport });
      contexts.push(offline);
      const view = await offline.newPage();
      view.liveErrors = [];
      view.network = [];
      view.consoleCsp = [];
      view.on("pageerror", (error) => view.liveErrors.push(error.message));
      view.on("request", (request) => {
        if (!/^(file|data|blob):/.test(request.url()))
          view.network.push(request.url());
      });
      view.on("console", (message) => {
        if (/content security policy|refused to/i.test(message.text()))
          view.consoleCsp.push(message.text());
      });
      await view.addInitScript(cspWatch);
      await view.addInitScript(frameCounter);
      await view.goto(pathToFileURL(file).href);
      return view;
    };

    // 2. The page without a figure: canvas and publish load no live code.
    const bare = await openPage();
    await bare.goto(`${origin}/#m/doc/${plainId}`, {
      waitUntil: "domcontentloaded",
    });
    await bare.reload({ waitUntil: "domcontentloaded" });
    await verify(`${who} (no figure): the diagram draws`, () =>
      expect(bare.locator(".react-flow__node").first()).toBeVisible({
        timeout: 120000,
      }),
    );
    const scriptsOf = (page) =>
      page.liveRequests.filter((url) => /\.(m?js|ts|tsx|json)(\?|$)/.test(url));
    const bareFile = join(out, "live-figure-no-figure.atlas.html");
    await (await exportAs(bare, "Interactive HTML")).saveAs(bareFile);
    const bareLive = bare.liveRequests.filter((url) => LIVE_URL.test(url));
    measure("no-figure requests", {
      requests: bare.liveRequests.length,
      scripts: scriptsOf(bare).length,
      live: bareLive,
    });
    check(
      `${who} (no figure): neither the canvas nor its Interactive HTML publish requests /viewer.live.json or any live figure module (runtime, reference engine, three)`,
      bareLive.length === 0 &&
        bare.liveRequests.some((url) => url.includes("/viewer.template.json")),
      `${bare.liveRequests.length} requests; live: ${bareLive.join(", ") || "none"}; template fetched: ${bare.liveRequests.some((url) => url.includes("/viewer.template.json"))}`,
    );
    const bareHtml = readFileSync(bareFile, "utf8");
    // The viewer names the global the live code would define (`AtlasLiveFigures`) in every page;
    // the live code itself (runtime, reference engine and three, one script) is recognised by
    // the text the production build check uses (`scripts/check-live-build.mjs`).
    check(
      `${who} (no figure): the published file carries neither three nor the reference engine (the live code)`,
      !bareHtml.includes(THREE) && !bareHtml.includes(ENGINE),
      `${bareHtml.length} B`,
    );
    const bareView = await openOffline(bareFile);
    await verify(`${who} (no figure, published): the page draws offline`, () =>
      expect(bareView.locator(".react-flow__node").first()).toBeVisible({
        timeout: 60000,
      }),
    );
    await bareView.waitForTimeout(1500);
    const bareCsp = await bareView.evaluate(() => window.__cspViolations);
    check(
      `${who} (no figure, published): offline it asks the network for nothing, has no CSP violation and no page error`,
      bareView.network.length === 0 &&
        bareCsp.length === 0 &&
        bareView.consoleCsp.length === 0 &&
        bareView.liveErrors.length === 0,
      JSON.stringify({
        network: bareView.network.slice(0, 5),
        csp: bareCsp,
        console: bareView.consoleCsp.slice(0, 3),
        errors: bareView.liveErrors,
      }),
    );
    noErrors(bare, "no figure");

    // 3. Each fixture on the canvas: live over its still, pointer, keyboard, Ctrl+wheel, idle.
    const page = await openPage();
    await preferTheme(admin, LIGHT);
    for (const fig of figures) {
      const where = `canvas, ${fig.name}`;
      await verify(
        `${who} (${where}): the figure draws live over its still`,
        () => openCanvas(page, fig.id),
      );
      const facts = await page.evaluate(hostFacts, HOST);
      check(
        `${who} (${where}): the live figure is one focus stop (tabindex 0, a named group) and its still is hidden from sight, focus and assistive technology, the engine's canvas drawn`,
        facts.live === "drawn" &&
          facts.tabindex === "0" &&
          facts.role === "group" &&
          String(facts.label).startsWith(fig.title) &&
          facts.stillOpacity === "0" &&
          facts.stillHidden &&
          facts.stillInert &&
          facts.canvasDrawn &&
          facts.canvasShown &&
          facts.focusableInside === 0,
        JSON.stringify(facts),
      );
      if (fig === figures[0]) await shot(page, "live-figure-canvas-light");
      const intro = await quiet(page);
      check(
        `${who} (${where}): after the intro, frames stop (no draw call for ${QUIET_MS} ms)`,
        intro.drawsInQuietWindow === 0,
        JSON.stringify(intro),
      );

      // Pointer: hover and click on the hero, then away; a drag turns the figure.
      const hero = await page.evaluate(partCentre, [HOST, fig.hero]);
      const hovered = await drawsDuring(page, () =>
        page.mouse.move(hero.x, hero.y, { steps: 4 }),
      );
      const clicked = await drawsDuring(page, () =>
        page.mouse.click(hero.x, hero.y),
      );
      const away = await drawsDuring(page, () => page.mouse.move(4, 450));
      check(
        `${who} (${where}): pointer: hover, click and leave on the hero (${fig.hero}) each draw frames`,
        hero.part && hovered > 0 && clicked > 0 && away > 0,
        JSON.stringify({ hero, hovered, clicked, away }),
      );
      await quiet(page);
      const box = (await page.evaluate(hostFacts, HOST)).box;
      const centre = { x: box[0] + box[2] / 2, y: box[1] + box[3] / 2 };
      const from = await tickCount(page);
      await turn(page, centre.x, centre.y, 1500);
      const turning = frameStats(await ticksFrom(page, from));
      await page.mouse.move(4, 450);
      const afterTurn = await quiet(page);
      if (fig === figures[0]) measure("canvas, one figure turning", turning);
      check(
        `${who} (${where}): a drag turns the figure (frames drawn while turning) and, once it has sprung back, frames stop`,
        turning.drawnFrames > 0 && afterTurn.drawsInQuietWindow === 0,
        JSON.stringify({ turning, afterTurn }),
      );

      // Keyboard: one Tab stop; the part walk; Enter on the hero; Escape.
      await page.locator(DRAWN).focus();
      await page.keyboard.press("Tab");
      const leftAfterTab = await page.evaluate(
        (selector) =>
          !document.querySelector(selector)?.contains(document.activeElement),
        HOST,
      );
      await page.keyboard.press("Shift+Tab");
      const back = await page.evaluate(hostFacts, HOST);
      check(
        `${who} (${where}): Tab leaves the live figure after its one stop and Shift+Tab comes back to it`,
        leftAfterTab && back.active,
        JSON.stringify({ leftAfterTab, active: back.active }),
      );
      const status = async () => (await page.evaluate(hostFacts, HOST)).status;
      await page.keyboard.press("ArrowRight");
      const s1 = await status();
      await page.keyboard.press("ArrowRight");
      const s2 = await status();
      await page.keyboard.press("Home");
      const sHome = await status();
      const toHero = await drawsDuring(page, () => page.keyboard.press("End"));
      const sEnd = await status();
      check(
        `${who} (${where}): arrows, Home and End walk the parts in model order and announce their titles; End reaches the hero, which takes its hover state`,
        s1?.toLowerCase() === fig.first.toLowerCase() &&
          s2?.toLowerCase() === fig.second.toLowerCase() &&
          sHome?.toLowerCase() === fig.first.toLowerCase() &&
          sEnd?.toLowerCase() === fig.heroName.toLowerCase() &&
          fig.last === fig.heroName &&
          toHero > 0,
        JSON.stringify({ s1, s2, sHome, sEnd, toHero, fig: fig.first }),
      );
      const entered = await drawsDuring(
        page,
        () => page.keyboard.press("Enter"),
        400,
      );
      await quiet(page);
      const spaced = await drawsDuring(
        page,
        () => page.keyboard.press("Space"),
        400,
      );
      const escaped = await drawsDuring(page, () =>
        page.keyboard.press("Escape"),
      );
      const afterKeys = await page.evaluate(hostFacts, HOST);
      check(
        `${who} (${where}): Enter and Space click the hero (frames drawn), Escape puts it back to rest and keeps the focus on the figure`,
        entered > 0 && spaced > 0 && escaped > 0 && afterKeys.active,
        JSON.stringify({ entered, spaced, escaped, active: afterKeys.active }),
      );
      const afterKeysQuiet = await quiet(page);
      check(
        `${who} (${where}): after the keys, frames stop`,
        afterKeysQuiet.drawsInQuietWindow === 0,
        JSON.stringify(afterKeysQuiet),
      );

      // Ctrl+wheel on the figure zooms the figure, not the canvas.
      const viewportOf = () =>
        page.evaluate(
          () =>
            document.querySelector(".react-flow__viewport")?.style.transform ??
            null,
        );
      const canvasBefore = await viewportOf();
      await page.mouse.move(centre.x, centre.y);
      const zoomed = await drawsDuring(page, async () => {
        await page.keyboard.down("Control");
        await page.mouse.wheel(0, -240);
        await page.keyboard.up("Control");
      });
      const canvasAfter = await viewportOf();
      // The control: the same Ctrl+wheel on empty canvas, left of the figure, zooms the canvas.
      const empty = { x: box[0] - 40, y: box[1] + box[3] - 20 };
      await page.mouse.move(empty.x, empty.y);
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, -240);
      await page.keyboard.up("Control");
      await expect
        .poll(viewportOf, { timeout: 5000 })
        .not.toBe(canvasAfter)
        .catch(() => {});
      const canvasZoomed = await viewportOf();
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, 240);
      await page.keyboard.up("Control");
      check(
        `${who} (${where}): Ctrl+wheel on the figure zooms the figure (frames drawn) and leaves the canvas's zoom as it was, while on empty canvas it zooms the canvas`,
        zoomed > 0 &&
          canvasBefore !== null &&
          canvasAfter === canvasBefore &&
          canvasZoomed !== null &&
          canvasZoomed !== canvasAfter,
        JSON.stringify({
          zoomed,
          canvasBefore,
          canvasAfter,
          emptyAt: empty,
          canvasZoomed,
        }),
      );
      await page.locator(DRAWN).focus();
      await page.keyboard.press("Escape");
      await page.mouse.move(4, 450);
      const afterZoom = await quiet(page);
      check(
        `${who} (${where}): after the zoom is put back, frames stop`,
        afterZoom.drawsInQuietWindow === 0,
        JSON.stringify(afterZoom),
      );
    }

    // 5. Reduced motion: settles at once (first drawn frame = last), against the intro without.
    const firstAndSettled = async (target, id) => {
      await openCanvas(target, id);
      const host = target.locator(DRAWN);
      const first = await host.screenshot();
      await quiet(target);
      const settled = await host.screenshot();
      return first.equals(settled);
    };
    for (const fig of figures) {
      const introSame = await firstAndSettled(page, fig.id);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const reducedSame = await firstAndSettled(page, fig.id);
      if (fig === figures[1])
        await shot(page, "live-figure-canvas-reduced-motion");
      await page.emulateMedia({ reducedMotion: null });
      check(
        `${who} (canvas, ${fig.name}, reduced motion): the figure's first drawn frame is already its settled frame (no intro), while without reduced motion it is first drawn mid-intro`,
        reducedSame === true && introSame === false,
        JSON.stringify({ reducedSame, introSame }),
      );
    }

    // 7. Print and the SVG export show the still.
    await openCanvas(page, figures[1].id);
    await page.emulateMedia({ media: "print" });
    const printed = await page.evaluate(hostFacts, HOST);
    await page.emulateMedia({ media: null });
    check(
      `${who} (canvas, print): under print media the engine's canvas is not shown and the still is`,
      printed.canvases > 0 &&
        !printed.canvasShown &&
        printed.stillOpacity === "1",
      JSON.stringify(printed),
    );
    const svgFile = join(out, "live-figure-export.svg");
    await (await exportAs(page, "SVG")).saveAs(svgFile);
    const svgText = readFileSync(svgFile, "utf8");
    const stillTag =
      svgText.match(/<svg\b[^>]*\bdata-atlas-illustration\b[^>]*>/)?.[0] ?? "";
    check(
      `${who} (canvas, export): the exported SVG shows the still (its parts drawn, the hero ${figures[1].hero} among them, not made transparent) with no live canvas and no status line`,
      stillTag !== "" &&
        !/opacity:\s*0(?![.\d])/.test(stillTag) &&
        svgText.includes(`data-part="${figures[1].hero}"`) &&
        !/<canvas/i.test(svgText) &&
        !svgText.includes("data-live-figure-status"),
      `${svgText.length} B; ${stillTag.slice(0, 200)}`,
    );
    // The figure's container in the export: the element just before the still's tag.
    const before = svgText.slice(0, svgText.indexOf(stillTag));
    const containerTag =
      before.match(
        /<div\b[^>]*\bdata-slot="illustration-figure"[^>]*>(?![\s\S]*<div\b[^>]*\bdata-slot="illustration-figure")/,
      )?.[0] ?? "";
    check(
      `${who} (canvas, export): the exported figure reads as a picture: its still is neither inert nor hidden from assistive technology, and its container is no focus stop, no live group and not marked live`,
      stillTag !== "" &&
        containerTag !== "" &&
        !/\sinert(?:[\s=>]|$)/.test(stillTag) &&
        !/\saria-hidden=/.test(stillTag) &&
        !/\stabindex=/.test(containerTag) &&
        !/\srole="group"/.test(containerTag) &&
        !/\sdata-live=/.test(containerTag),
      JSON.stringify({ stillTag: stillTag.slice(0, 400), containerTag }),
    );

    // 6. Dark theme draws live.
    await preferTheme(admin, DARK);
    await verify(`${who} (canvas, dark): the figure draws live`, () =>
      openCanvas(page, figures[0].id),
    );
    check(
      `${who} (canvas, dark): the page applies the theme ${DARK}`,
      (await appliedTheme(page)) === DARK,
      await appliedTheme(page),
    );
    await quiet(page);
    await shot(page, "live-figure-canvas-dark");
    await preferTheme(admin, LIGHT);

    // 9 and 10. The published page with a figure.
    await openCanvas(page, figures[1].id);
    const beforePublish = page.liveRequests.length;
    const figureFile = join(out, "live-figure-published.atlas.html");
    await (await exportAs(page, "Interactive HTML")).saveAs(figureFile);
    const publishRequests = page.liveRequests.slice(beforePublish);
    check(
      `${who} (published): the publish of a page with a figure fetches the live figure code`,
      publishRequests.some((url) => url.includes("/viewer.live.json")),
      publishRequests.filter((url) => /viewer\./.test(url)).join(", "),
    );
    const canvasLive = page.liveRequests.filter((url) => LIVE_URL.test(url));
    check(
      `${who} (canvas): the page with a figure did load the live figure modules (the request check above can see them)`,
      canvasLive.some((url) => /\/illustration\/live\//.test(url)),
      canvasLive.slice(0, 6).join(", "),
    );
    const figureHtml = readFileSync(figureFile, "utf8");
    const view = await openOffline(figureFile);
    await verify(
      `${who} (published, offline): the figure draws live in the published page`,
      () =>
        expect(view.locator(DRAWN)).toHaveCount(1, {
          timeout: 120000,
        }),
    );
    const viewQuiet = await quiet(view);
    const viewCsp = await view.evaluate(() => window.__cspViolations);
    check(
      `${who} (published, offline): it carries the live code, asks the network for nothing, reports no CSP violation and no page error, and its frames stop`,
      figureHtml.includes(THREE) &&
        figureHtml.includes(ENGINE) &&
        view.network.length === 0 &&
        viewCsp.length === 0 &&
        view.consoleCsp.length === 0 &&
        view.liveErrors.length === 0 &&
        viewQuiet.drawsInQuietWindow === 0,
      JSON.stringify({
        bytes: figureHtml.length,
        network: view.network.slice(0, 5),
        csp: viewCsp,
        console: view.consoleCsp.slice(0, 3),
        errors: view.liveErrors,
        viewQuiet,
      }),
    );
    measure("published page CSP", {
      violations: viewCsp.length + view.consoleCsp.length,
      network: view.network.length,
    });
    await shot(view, "live-figure-published");
    const viewFacts = await view.evaluate(hostFacts, HOST);
    const vCentre = {
      x: viewFacts.box[0] + viewFacts.box[2] / 2,
      y: viewFacts.box[1] + viewFacts.box[3] / 2,
    };
    let from = await tickCount(view);
    await turn(view, vCentre.x, vCentre.y, 3000);
    const oneTurning = frameStats(await ticksFrom(view, from));
    await view.mouse.move(4, 4);
    const oneIdle = await quiet(view);
    measure("published, one figure turning", oneTurning);
    check(
      `${who} (published): turning one figure draws frames and, once it has sprung back, frames stop`,
      oneTurning.drawnFrames > 0 && oneIdle.drawsInQuietWindow === 0,
      JSON.stringify({ oneTurning, oneIdle }),
    );

    // Six figures on one page: the authored one and five more on the page's own runtime.
    const added = await view.evaluate(
      async ([selector, model]) => {
        const runtime = window.AtlasLiveFigures;
        const source = document.querySelector(selector);
        const still = source?.querySelector("svg[data-atlas-illustration]");
        if (!runtime?.startLiveFigure || !still) return { ok: false };
        const panel = document.createElement("div");
        panel.setAttribute("data-e2e-six", "");
        panel.style.cssText =
          "position:fixed;display:grid;grid-template-columns:repeat(2,150px);gap:8px;z-index:50;background:transparent";
        // In a page corner clear of the authored figure (2 x 3 plates of 150 x 120, 5:4), the
        // lower ones first (the page header and the details card sit at the top).
        const box = source.getBoundingClientRect();
        const [pw, ph] = [2 * 150 + 8, 3 * 120 + 2 * 8];
        const corners = [
          [8, innerHeight - ph - 8],
          [innerWidth - pw - 8, innerHeight - ph - 8],
          [8, 8],
          [innerWidth - pw - 8, 8],
        ];
        const clear =
          corners.find(
            ([x, y]) =>
              x + pw <= box.left ||
              box.right <= x ||
              y + ph <= box.top ||
              box.bottom <= y,
          ) ?? corners[0];
        panel.style.left = `${clear[0]}px`;
        panel.style.top = `${clear[1]}px`;
        document.body.appendChild(panel);
        // The page's illustration tokens, as the canvas reads them off its still.
        const tokens = {};
        const style = getComputedStyle(still);
        for (const property of style) {
          if (!property.startsWith("--")) continue;
          const value = style.getPropertyValue(property).trim();
          if (value) tokens[property.slice(2)] = value;
        }
        const fallbacks = [];
        const handles = [];
        for (let n = 0; n < 5; n += 1) {
          const host = document.createElement("div");
          host.setAttribute("data-e2e-live", String(n));
          host.style.cssText = "position:relative;width:150px;height:120px";
          const copy = still.cloneNode(true);
          copy.removeAttribute("inert");
          copy.removeAttribute("aria-hidden");
          copy.style.opacity = "";
          copy.style.width = "100%";
          copy.style.height = "100%";
          host.appendChild(copy);
          panel.appendChild(host);
          handles.push(
            runtime.startLiveFigure(host, model, {
              tokens,
              theme: "light",
              still: copy,
              name: `Copy ${n + 1}`,
              onFallback: (reason, detail) =>
                fallbacks.push(
                  `${reason}: ${String(detail?.message ?? detail).slice(0, 200)}`,
                ),
            }).ready,
          );
        }
        const states = await Promise.all(handles);
        const a = panel.getBoundingClientRect();
        const b = source.getBoundingClientRect();
        const overlaps =
          a.left < b.right &&
          b.left < a.right &&
          a.top < b.bottom &&
          b.top < a.bottom;
        return {
          ok: true,
          states,
          overlaps,
          tokens: Object.keys(tokens).length,
          fallbacks,
        };
      },
      [HOST, figures[1].model],
    );
    check(
      `Setup: ${who} (published): five more figures start on the page's own runtime, clear of the authored one`,
      added.ok &&
        added.states.every((s) => s === "live") &&
        added.overlaps === false,
      JSON.stringify(added),
    );
    await verify(
      `${who} (published): six figures on one page all draw live`,
      () =>
        expect(view.locator('[data-e2e-live][data-live="drawn"]')).toHaveCount(
          5,
          { timeout: 60000 },
        ),
    );
    await quiet(view);
    await shot(view, "live-figure-published-six");
    const sixCentres = await view.evaluate((selector) => {
      const hosts = [
        document.querySelector(selector),
        ...document.querySelectorAll("[data-e2e-live]"),
      ];
      return hosts.map((host) => {
        const r = host.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
    }, HOST);
    from = await tickCount(view);
    for (let round = 0; round < 2; round += 1)
      for (const c of sixCentres) await turn(view, c.x, c.y, 250);
    const sixTurning = frameStats(await ticksFrom(view, from));
    await view.mouse.move(4, 4);
    const sixIdle = await quiet(view, 30000);
    measure("published, six figures turning", sixTurning);
    measure("idle after six", sixIdle);
    check(
      `${who} (published): turning six figures in turn draws frames and, once all have sprung back, frames stop`,
      sixTurning.drawnFrames > 0 && sixIdle.drawsInQuietWindow === 0,
      JSON.stringify({ sixTurning, sixIdle }),
    );
    console.log(
      `live figure frame time: this machine (${report.browser ?? "Chromium"}, headless, software WebGL); ` +
        `canvas one figure p50 ${measurements["canvas, one figure turning"].frameMsP50} ms p90 ${measurements["canvas, one figure turning"].frameMsP90} ms; ` +
        `published one figure p50 ${oneTurning.frameMsP50} ms p90 ${oneTurning.frameMsP90} ms; ` +
        `six figures p50 ${sixTurning.frameMsP50} ms p90 ${sixTurning.frameMsP90} ms; ` +
        `idle: ${sixIdle.drawsInQuietWindow} draw calls in ${QUIET_MS} ms`,
    );

    // 4. Touch emulation at phone width.
    const touch = await browser().newContext({
      viewport: PHONE,
      hasTouch: true,
      storageState: await context.storageState(),
    });
    contexts.push(touch);
    const phone = await openPage({ ctx: touch });
    const cdp = await touch.newCDPSession(phone);
    const viewportOn = (target) =>
      target.evaluate(
        () =>
          document.querySelector(".react-flow__viewport")?.style.transform ??
          null,
      );
    for (const fig of figures) {
      const where = `touch, phone ${PHONE.width}, ${fig.name}`;
      await verify(`${who} (${where}): the figure draws live`, () =>
        openCanvas(phone, fig.id),
      );
      await quiet(phone);
      if (fig === figures[2]) await shot(phone, "live-figure-canvas-phone");
      const tapHero = await phone.evaluate(partCentre, [HOST, fig.hero]);
      const tapped = await drawsDuring(phone, () =>
        phone.touchscreen.tap(tapHero.x, tapHero.y),
      );
      const pfacts = await phone.evaluate(hostFacts, HOST);
      const pc = {
        x: pfacts.box[0] + pfacts.box[2] / 2,
        y: pfacts.box[1] + pfacts.box[3] / 2,
      };
      await quiet(phone);
      const viewportBeforeDrag = await viewportOn(phone);
      const dragged = await drawsDuring(phone, async () => {
        const point = (x, y) => [{ x, y, id: 1 }];
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: point(pc.x, pc.y),
        });
        for (let n = 1; n <= 20; n += 1) {
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: point(pc.x + n * 3, pc.y + n),
          });
          await phone.waitForTimeout(16);
        }
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
      });
      const viewportAfterDrag = await viewportOn(phone);
      const touchIdle = await quiet(phone);
      check(
        `${who} (${where}): a tap on the hero (${fig.hero}) and a one-finger drag on the figure draw frames, and frames stop`,
        tapHero.part &&
          tapped > 0 &&
          dragged > 0 &&
          touchIdle.drawsInQuietWindow === 0,
        JSON.stringify({ tapped, dragged, touchIdle }),
      );
      check(
        `${who} (${where}): the one-finger drag on the figure turns the figure and leaves the canvas where it was`,
        viewportBeforeDrag !== null && viewportAfterDrag === viewportBeforeDrag,
        JSON.stringify({ viewportBeforeDrag, viewportAfterDrag }),
      );
    }
    noErrors(phone, "touch");

    // 8. WebGL unavailable: the still stays, no error.
    const noGl = await openPage({ init: [noWebGl] });
    await verify(`${who} (no WebGL): the figure falls back to its still`, () =>
      openCanvas(noGl, figures[0].id, "still"),
    );
    await noGl.waitForTimeout(1000);
    const fallback = await noGl.evaluate((selector) => {
      const host = document.querySelector(selector);
      const still = host?.querySelector("svg[data-atlas-illustration]");
      return {
        live: host?.dataset.live,
        canvases: host?.querySelectorAll("canvas").length,
        stillOpacity: still ? getComputedStyle(still).opacity : null,
        stillHidden: still?.getAttribute("aria-hidden") === "true",
        stillParts: still?.querySelectorAll("[data-part]").length ?? 0,
        alerts: [...document.querySelectorAll('[role="alert"]')]
          .filter((el) => el.offsetParent !== null)
          .map((el) => el.textContent.trim())
          .filter(Boolean),
        errorText: /error|failed|could not/i.test(host?.innerText ?? ""),
      };
    }, HOST);
    check(
      `${who} (no WebGL): the still shows as before, with no live canvas, no alert and no error text`,
      fallback.live === "still" &&
        fallback.canvases === 0 &&
        fallback.stillOpacity === "1" &&
        !fallback.stillHidden &&
        fallback.stillParts > 0 &&
        fallback.alerts.length === 0 &&
        !fallback.errorText,
      JSON.stringify(fallback),
    );
    await shot(noGl, "live-figure-fallback");
    noErrors(noGl, "no WebGL");
    noErrors(page, "canvas");
  } finally {
    for (const one of opened) await one.close().catch(() => undefined);
    for (const one of contexts) await one.close().catch(() => undefined);
    await restoreTheme(admin, themeBefore);
    if (key.body?.key?.id)
      await api(admin, "DELETE", `/api/v1/me/api-keys/${key.body.key.id}`);
  }
}
