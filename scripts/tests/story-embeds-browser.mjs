/**
 * DG-224b in a real browser (chromium): every embed mode of a diagram on a slide, drawn by the
 * figure pipeline from fixture diagrams (tests/story-player/embed-harness), and the picker's
 * "How it appears" step. Writes a screenshot of each mode at 1280 and of the wizard (light and
 * dark, and the wizard at phone width) to ATLAS_EVIDENCE (default `.local/review/story/DG-224b/`).
 * Needs no database and no `pnpm dev`. Each screenshot is compared with its baseline in
 * tests/fixtures/story-player/embed-baselines/ (at most 1% of pixels may differ);
 * ATLAS_UPDATE_BASELINES=1 writes the baselines instead.
 * Run: node scripts/tests/story-embeds-browser.mjs
 *
 * - figure: s-paths shows the drawn diagram (an SVG picture of real size) in its region;
 * - live: the same region holds the real canvas (`LiveCanvas`, interactive), which pans and
 *   zooms by the wheel and a drag, keys do nothing; its picture stays underneath for print;
 * - scene: `::scene` of another story draws a diagram scene as its figure, a demo scene as its
 *   tile, and an unreadable scene or story as the renderer's placeholder (also at 390 px);
 * - stepping: s-missing at beats 0..3 shows the whole diagram, then one step frame at a time;
 * - expand: the deck gains s-missing--1..3, each drawing its step;
 * - wizard: four options, arrow keys move between them, the directive follows the choice.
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
const port = Number(process.env.ATLAS_EMBED_PORT ?? testPort(5301));
const out =
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.local/review/story/DG-224b/", import.meta.url));
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
const dir = out.endsWith("/") ? out : `${out}/`;
const baselines = `${root}tests/fixtures/story-player/embed-baselines/`;
const update = process.env.ATLAS_UPDATE_BASELINES === "1";
/** The story author's fallback for the harness's restricted scene (`embed-harness/main.tsx`). */
const DETAIL_FALLBACK =
  "Ask the data team for this view; they share where every figure on the forecast comes from, on request, usually within a day.";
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
    // A worktree's node_modules may be a link to another checkout's (the token fonts).
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/embed-harness/index.html"],
  },
});
await server.listen();
const url = `http://127.0.0.1:${port}/tests/story-player/embed-harness/index.html`;
const browser = await chromium.launch();
const ok = (line) => console.log(`ok - ${line}`);

async function open({ width = 1280, height = 720, theme = "light" } = {}) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto(`${url}?theme=${theme}`);
  await page.waitForSelector('html[data-harness="ready"]', { timeout: 120000 });
  return { page, errors };
}
const inShadow = (page, fn, arg) =>
  page.evaluate(
    ([source, arg]) => {
      const shadow = document.querySelector("#stage section").shadowRoot;
      return new Function("shadow", "arg", `return (${source})(shadow, arg);`)(
        shadow,
        arg,
      );
    },
    [fn.toString(), arg],
  );
const go = async (page, deck, id, beat = 0) => {
  const index = await page.evaluate(
    ([deck, id]) => window.harness.decks[deck].findIndex((d) => d.id === id),
    [deck, id],
  );
  assert.ok(index >= 0, `${deck} presents ${id}`);
  await page.evaluate(
    ([deck, index, beat]) => window.harness.go(deck, index, beat),
    [deck, index, beat],
  );
  // Let the entrance settle, then wait for the pictures to decode.
  await inShadow(page, (shadow) => {
    for (const a of shadow.getAnimations()) a.finish();
  });
  await page.waitForFunction(() =>
    Array.from(
      document
        .querySelector("#stage section")
        .shadowRoot.querySelectorAll(
          ".sv-layer:not([data-phase='leave']) [data-embed-mode] img",
        ),
    ).every((img) => img.complete && img.naturalWidth > 0),
  );
};
/** The current slide's embed: mode, and each picture's role, step and computed visibility. */
const embedState = (page) =>
  inShadow(page, (shadow) => {
    const fig = shadow.querySelector(
      ".sv-layer:not([data-phase='leave']) [data-embed-mode]",
    );
    if (!fig) return null;
    return {
      mode: fig.getAttribute("data-embed-mode"),
      position: fig.getAttribute("data-sv-position"),
      shown: fig.getAttribute("data-story-step-shown"),
      zoom:
        fig
          .querySelector("[data-part='viewport']")
          ?.getAttribute("data-zoom") ?? null,
      pictures: Array.from(fig.querySelectorAll("img")).map((img) => ({
        role: img.getAttribute("data-story-role"),
        step: img.getAttribute("data-story-step"),
        visible:
          getComputedStyle(img).visibility !== "hidden" &&
          img.getBoundingClientRect().width > 50,
        natural: img.naturalWidth,
      })),
    };
  });
/** Pixel comparison in the browser, as story-chrome-browser.mjs (no image library here). */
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
const shots = [];
/** Writes `name` to the evidence folder and checks it against (or writes) its baseline. */
async function shot(page, name, target = page.locator("#stage section")) {
  const picture = await target.screenshot({ animations: "disabled" });
  await writeFile(`${dir}${name}.png`, picture);
  const file = `${baselines}${name}.png`;
  if (update || !existsSync(file)) {
    assert.ok(
      update,
      `baseline ${name}.png is missing (ATLAS_UPDATE_BASELINES=1 writes it)`,
    );
    await writeFile(file, picture);
  } else {
    const result = await compare(
      page,
      (await readFile(file)).toString("base64"),
      picture.toString("base64"),
    );
    assert.ok(
      !result.size && result.ratio < 0.01,
      `${name} differs from its baseline: ${result.size ?? `${(result.ratio * 100).toFixed(2)}% of pixels`}`,
    );
  }
  shots.push(name);
}
/** The text of the current slide's first embed picture (an SVG object URL). */
const pictureText = (page) =>
  page.evaluate(async () => {
    const img = document
      .querySelector("#stage section")
      .shadowRoot.querySelector(
        ".sv-layer:not([data-phase='leave']) [data-embed-mode] img",
      );
    return (await fetch(img.src)).text();
  });

let failed = false;
try {
  for (const theme of ["light", "dark"]) {
    const { page, errors } = await open({ theme });
    const h = await page.evaluate(() => ({
      errors: window.harness.errors,
      slides: window.harness.slides,
      counts: window.harness.counts,
    }));
    // The harness compiles with the catalog's icons of the template's sets, so no
    // diagnostic is filtered: every error fails.
    for (const [deck, codes] of Object.entries(h.errors))
      assert.deepEqual(codes, [], `${deck} compiles without an error`);
    assert.equal(h.counts["ws/fixture-til-layers"], 3);

    // Milestone 1: figure.
    await go(page, "paths", "s-paths");
    let state = await embedState(page);
    assert.equal(state?.mode, "figure", JSON.stringify(state));
    assert.ok(state.pictures[0].visible && state.pictures[0].natural > 100);
    // The pilot's s-paths names ws/fixture-two-paths: its nodes, not the other fixture's.
    const svg = await pictureText(page);
    assert.match(svg, /API gateway/, "s-paths draws Two paths into the engine");
    assert.doesNotMatch(svg, /Data pipeline/, "s-paths draws not TIL layers");
    await shot(page, `figure-${theme}-1280`);
    ok(`${theme}: s-paths draws the fixture diagram as a figure`);

    // Milestone 1: live, the real canvas in the region, pan and zoom inside it.
    await go(page, "live", "s-paths");
    state = await embedState(page);
    assert.equal(state?.mode, "live");
    assert.match(await pictureText(page), /API gateway/);
    await page.waitForSelector(
      '#stage section > [data-slot="slide-live-canvas"][data-state="ready"]',
      { timeout: 30000 },
    );
    /** The live canvas: its React Flow transform, nodes, box and the picture's state. */
    const canvas = () =>
      page.evaluate(() => {
        const box = document.querySelector(
          '#stage section > [data-slot="slide-live-canvas"]',
        );
        const vp = document
          .querySelector("#stage section")
          .shadowRoot.querySelector(
            ".sv-layer:not([data-phase='leave']) [data-part='viewport']",
          );
        const flow = box.querySelector(".react-flow__viewport");
        const r = box.getBoundingClientRect();
        const v = vp.getBoundingClientRect();
        return {
          slotted: box.assignedSlot?.parentElement === vp,
          transform: flow.style.transform,
          zoom: Number(/scale\(([^)]+)\)/.exec(flow.style.transform)?.[1]),
          nodes: Array.from(box.querySelectorAll(".react-flow__node")).map(
            (n) => n.textContent,
          ),
          box: [r.x, r.y, r.width, r.height].map(Math.round),
          region: [v.x, v.y, v.width, v.height].map(Math.round),
          picture: getComputedStyle(vp.querySelector("[data-part='picture']"))
            .visibility,
          focusable: box.querySelectorAll("[tabindex]:not([tabindex='-1'])")
            .length,
        };
      });
    let live = await canvas();
    assert.ok(live.slotted, "the canvas is slotted into the embed's viewport");
    assert.ok(
      live.nodes.some((t) => /API gateway/.test(t)),
      `the canvas draws s-paths' diagram (${live.nodes.join(" | ")})`,
    );
    // The canvas covers the region on screen (scaled back from the slide's scale).
    for (const i of [0, 1, 2, 3])
      assert.ok(
        Math.abs(live.box[i] - live.region[i]) <= 2,
        `the canvas covers the region (${live.box} vs ${live.region})`,
      );
    assert.equal(live.picture, "hidden", "the picture hides under the canvas");
    assert.equal(live.focusable, 0, "nothing in the canvas takes Tab");
    // The live viewport fills its region as the figure does (prints as the figure).
    const fill = await inShadow(page, (shadow) => {
      const layer = shadow.querySelector(".sv-layer:not([data-phase='leave'])");
      const vp = layer
        .querySelector("[data-part='viewport']")
        .getBoundingClientRect();
      const fig = layer
        .querySelector("[data-embed-mode]")
        .getBoundingClientRect();
      return { vp: vp.width * vp.height, fig: fig.width * fig.height };
    });
    assert.ok(
      fill.vp > 0.8 * fill.fig,
      `the live viewport fills its region (${JSON.stringify(fill)})`,
    );
    await shot(page, `live-${theme}-1280`);
    const fitted = live.zoom;
    const box = {
      x: live.region[0] + live.region[2] / 2,
      y: live.region[1] + live.region[3] / 2,
    };
    await page.mouse.move(box.x, box.y);
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(300);
    live = await canvas();
    const zoomed = live.zoom;
    assert.ok(zoomed > fitted * 1.2, `wheel zooms (${fitted} -> ${zoomed})`);
    const before = live.transform;
    await page.mouse.down();
    await page.mouse.move(box.x - 120, box.y - 60, { steps: 4 });
    await page.mouse.up();
    live = await canvas();
    assert.notEqual(live.transform, before, "a drag pans");
    await page.keyboard.press("Minus");
    await page.waitForTimeout(100);
    assert.equal((await canvas()).zoom, zoomed, "keys do not zoom");
    // Print shows the picture, not the canvas.
    await page.emulateMedia({ media: "print" });
    const printed = await page.evaluate(() => {
      const vp = document
        .querySelector("#stage section")
        .shadowRoot.querySelector(
          ".sv-layer:not([data-phase='leave']) [data-part='viewport']",
        );
      const box = document.querySelector(
        '#stage section > [data-slot="slide-live-canvas"]',
      );
      return {
        canvas: box.getBoundingClientRect().width,
        picture: getComputedStyle(vp.querySelector("[data-part='picture']"))
          .visibility,
      };
    });
    await page.emulateMedia({ media: "screen" });
    assert.deepEqual(printed, { canvas: 0, picture: "visible" });
    await shot(page, `live-${theme}-1280-zoomed`);
    ok(
      `${theme}: live s-paths is the real canvas, zooms by wheel (${fitted.toFixed(2)} -> ${zoomed.toFixed(2)}) and pans by drag, prints the picture`,
    );

    // S23: `::scene` of another story on a slide.
    await go(page, "scenes", "s-paths");
    const scene = () =>
      inShadow(page, (shadow) => {
        const layer = shadow.querySelector(
          ".sv-layer:not([data-phase='leave'])",
        );
        const fig = layer.querySelector("[data-embed]");
        const img = fig?.querySelector("img");
        return {
          embed: fig?.getAttribute("data-embed") ?? null,
          type: fig?.getAttribute("data-scene-type") ?? null,
          picture: img ? img.naturalWidth : 0,
          label: fig?.querySelector("[data-part='tile-label']")?.textContent,
          title: fig?.querySelector("[data-part='tile-title']")?.textContent,
          card: fig?.querySelector(":scope > .story-placeholder")
            ? {
                heading: fig.querySelector(".story-placeholder-title")
                  ?.textContent,
                fallback:
                  fig.querySelector(".story-placeholder-text")?.textContent ??
                  null,
                label: fig
                  .querySelector(".story-placeholder")
                  .getAttribute("aria-label"),
                fills:
                  fig
                    .querySelector(".story-placeholder")
                    .getBoundingClientRect().height >
                  fig.getBoundingClientRect().height * 0.5,
              }
            : null,
          text: fig?.textContent ?? "",
        };
      });
    let drawnScene = await scene();
    assert.equal(drawnScene.type, "diagram", JSON.stringify(drawnScene));
    assert.ok(drawnScene.picture > 100, "the diagram scene is drawn");
    assert.match(await pictureText(page), /Data pipeline/);
    await shot(page, `scene-${theme}-1280-diagram`);
    await go(page, "scenes", "s-paths-demo");
    drawnScene = await scene();
    assert.equal(drawnScene.type, "demo");
    assert.equal(drawnScene.label, "Demo");
    assert.match(drawnScene.title, /^The live app, with every sheet/);
    await shot(page, `scene-${theme}-1280-tile`);
    for (const id of ["s-paths-detail", "s-paths-closed"]) {
      await go(page, "scenes", id);
      drawnScene = await scene();
      assert.equal(drawnScene.type, null, `${id}: nothing of the scene`);
      assert.doesNotMatch(drawnScene.text, /Lineage|architecture/i);
      // The DG-288 placeholder card, as the stage draws it: the heading and the author's fallback.
      const fallback = id === "s-paths-detail" ? DETAIL_FALLBACK : null;
      assert.deepEqual(
        drawnScene.card,
        {
          heading: "Content unavailable",
          fallback,
          label: fallback
            ? `Content unavailable. ${fallback}`
            : "Content unavailable",
          fills: true,
        },
        id,
      );
      await shot(page, `scene-${theme}-1280-${id.slice("s-paths-".length)}`);
    }
    ok(
      `${theme}: ::scene draws a diagram scene, a demo tile and the placeholder for unreadable ones`,
    );

    // DG-224: `::slide` of another story draws that slide's scene, exactly as `::scene` does.
    await go(page, "scenes", "s-paths-slide");
    drawnScene = await scene();
    const slideN = await inShadow(page, (shadow) =>
      shadow
        .querySelector(".sv-layer:not([data-phase='leave']) [data-embed]")
        ?.getAttribute("data-n"),
    );
    assert.equal(drawnScene.embed, "slide", JSON.stringify(drawnScene));
    assert.equal(slideN, "2");
    assert.equal(drawnScene.type, "slide", JSON.stringify(drawnScene));
    assert.equal(drawnScene.card, null, "slide 2 is readable: no placeholder");
    assert.match(
      drawnScene.title ?? "",
      /Thank you/,
      JSON.stringify(drawnScene),
    );
    ok(
      `${theme}: ::slide n=2 draws slide s-end of the other story as its tile`,
    );

    // Milestone 2: stepping, beats 0..3.
    const pictures = [];
    for (const beat of [0, 1, 2, 3]) {
      await go(page, "pilot", "s-missing", beat);
      state = await embedState(page);
      assert.equal(state?.mode, "stepping");
      if (beat === 0) assert.match(await pictureText(page), /Data pipeline/);
      pictures.push(
        state.pictures
          .filter((p) => p.visible)
          .map((p) => p.role + (p.step ? p.step : ""))
          .join(","),
      );
      await shot(page, `stepping-${theme}-1280-beat${beat}`);
    }
    assert.deepEqual(pictures, ["whole", "frame1", "frame2", "frame3"]);
    ok(
      `${theme}: s-missing shows the whole diagram, then step 1, 2, 3 (one per beat)`,
    );

    // Milestone 2: expand.
    const expanded = h.slides.expand;
    const at = expanded.indexOf("s-missing");
    assert.deepEqual(expanded.slice(at, at + 4), [
      "s-missing",
      "s-missing--1",
      "s-missing--2",
      "s-missing--3",
    ]);
    assert.equal(expanded.length, h.slides.pilot.length + 3);
    for (const id of [
      "s-missing",
      "s-missing--1",
      "s-missing--2",
      "s-missing--3",
    ]) {
      await go(page, "expand", id);
      state = await embedState(page);
      const step = id.split("--")[1] ?? null;
      assert.equal(
        state?.shown ?? null,
        step,
        `${id} draws ${step ?? "the whole"}`,
      );
      assert.ok(state.pictures[0].visible);
      await shot(page, `expand-${theme}-1280-${id}`);
    }
    ok(`${theme}: mode=expand adds s-missing--1..3, each drawing its step`);

    // Milestone 4: the wizard step.
    const wizard = page.locator('[data-slot="wizard"]');
    await page.waitForSelector('[data-slot="slide-appearance-badge"]');
    const options = await page
      .locator("[data-appearance]")
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-appearance")),
      );
    assert.deepEqual(options, ["figure", "stepping", "expand", "live"]);
    const badges = await page
      .locator('[data-slot="slide-appearance-badge"]')
      .allTextContents();
    assert.deepEqual(badges, ["1 / 3", "+3 slides"]);
    await shot(page, `wizard-${theme}-1280`, wizard);
    await page.locator('[data-appearance="figure"] [role="radio"]').focus();
    // Radix moves focus on a timer after the keydown and chooses the focused option only
    // while the arrow is still down (a person's key press; Playwright's `press` releases it at
    // once): hold the key until the choice follows, or two seconds.
    const press = async (key) => {
      const before = await page.evaluate(() => window.harness.directive());
      await page.keyboard.down(key);
      await page
        .waitForFunction((b) => window.harness.directive() !== b, before, {
          timeout: 2000,
        })
        .catch(() => undefined);
      await page.keyboard.up(key);
      return page.evaluate(() => window.harness.directive());
    };
    let line = await press("ArrowDown");
    assert.equal(
      line,
      '::story{ref="ws/fixture-til-layers" step="all" mode="stepping" lens="visual"}',
    );
    await shot(page, `wizard-${theme}-1280-stepping`, wizard);
    await press("ArrowDown");
    line = await press("ArrowDown");
    assert.equal(
      line,
      '::diagram{ref="ws/fixture-til-layers" mode="live" lens="visual"}',
    );
    ok(
      `${theme}: the wizard offers four options by keyboard and records ${line}`,
    );
    assert.deepEqual(errors, [], "no page error");
    await page.close();
  }
  // The wizard at phone width.
  const { page } = await open({ width: 390, height: 844 });
  await page.waitForSelector('[data-slot="slide-appearance-badge"]');
  const columns = await page
    .locator("[data-appearance]")
    .evaluateAll(
      (els) => new Set(els.map((el) => el.getBoundingClientRect().x)).size,
    );
  assert.equal(columns, 1, "phone: one column");
  await shot(page, "wizard-light-390", page.locator('[data-slot="wizard"]'));
  ok("phone: the wizard's four options stack in one column");
  // Phone: the live canvas and the scenes at 390 px, light and dark.
  for (const theme of ["light", "dark"]) {
    const phone = await open({ width: 390, height: 844, theme });
    await go(phone.page, "live", "s-paths");
    await phone.page.waitForSelector(
      '#stage section > [data-slot="slide-live-canvas"][data-state="ready"]',
      { timeout: 30000 },
    );
    const sized = await phone.page.evaluate(() => {
      const box = document
        .querySelector('#stage section > [data-slot="slide-live-canvas"]')
        .getBoundingClientRect();
      const vp = document
        .querySelector("#stage section")
        .shadowRoot.querySelector(
          ".sv-layer:not([data-phase='leave']) [data-part='viewport']",
        )
        .getBoundingClientRect();
      return Math.abs(box.width - vp.width) <= 2 && box.width > 0;
    });
    assert.ok(sized, "phone: the live canvas covers its region");
    await shot(phone.page, `live-${theme}-390`);
    await go(phone.page, "scenes", "s-paths");
    await shot(phone.page, `scene-${theme}-390-diagram`);
    await go(phone.page, "scenes", "s-paths-demo");
    await shot(phone.page, `scene-${theme}-390-tile`);
    await go(phone.page, "scenes", "s-paths-detail");
    await shot(phone.page, `scene-${theme}-390-detail`);
    assert.deepEqual(phone.errors, [], "phone: no page error");
    await phone.page.close();
  }
  ok("phone: the live canvas and the scenes at 390 px, light and dark");
  // The live canvas follows the window: 1280 px, then 390 px, it is fitted to its region again.
  {
    const wide = await open({ width: 1280, height: 800 });
    await go(wide.page, "live", "s-paths");
    await wide.page.waitForSelector(
      '#stage section > [data-slot="slide-live-canvas"][data-state="ready"]',
      { timeout: 30000 },
    );
    /** The drawing's nodes against the embed's region: inside it, and filling a fair share. */
    const fitted = (page) =>
      page.evaluate(() => {
        const region = document
          .querySelector("#stage section")
          .shadowRoot.querySelector(
            ".sv-layer:not([data-phase='leave']) [data-part='viewport']",
          )
          .getBoundingClientRect();
        const rects = [
          ...document.querySelectorAll(
            '#stage section > [data-slot="slide-live-canvas"] .react-flow__node',
          ),
        ].map((n) => n.getBoundingClientRect());
        const left = Math.min(...rects.map((r) => r.left));
        const right = Math.max(...rects.map((r) => r.right));
        const top = Math.min(...rects.map((r) => r.top));
        const bottom = Math.max(...rects.map((r) => r.bottom));
        return {
          inside:
            left >= region.left - 2 &&
            right <= region.right + 2 &&
            top >= region.top - 2 &&
            bottom <= region.bottom + 2,
          share: Math.max(
            (right - left) / region.width,
            (bottom - top) / region.height,
          ),
        };
      });
    const before = await fitted(wide.page);
    assert.ok(before.inside && before.share > 0.5, JSON.stringify(before));
    // The same canvas must refit (not a new one mounted by the resize).
    await wide.page.evaluate(() => {
      document.querySelector(
        '#stage section > [data-slot="slide-live-canvas"]',
      ).dataset.probe = "before-resize";
    });
    await wide.page.setViewportSize({ width: 390, height: 844 });
    await wide.page.waitForFunction(() => {
      const box = document.querySelector(
        '#stage section > [data-slot="slide-live-canvas"]',
      );
      return box && box.getBoundingClientRect().width < 390;
    });
    await wide.page.waitForTimeout(300);
    const after = await fitted(wide.page);
    assert.equal(
      await wide.page.evaluate(
        () =>
          document.querySelector(
            '#stage section > [data-slot="slide-live-canvas"]',
          )?.dataset.probe ?? null,
      ),
      "before-resize",
      "resize: the same canvas",
    );
    // Fitted as a canvas opened at 390 px is: inside its region, the same share of it.
    const narrow = await open({ width: 390, height: 844 });
    await go(narrow.page, "live", "s-paths");
    await narrow.page.waitForSelector(
      '#stage section > [data-slot="slide-live-canvas"][data-state="ready"]',
      { timeout: 30000 },
    );
    const fresh = await fitted(narrow.page);
    await narrow.page.close();
    assert.ok(fresh.inside, JSON.stringify(fresh));
    assert.ok(
      after.inside && Math.abs(after.share - fresh.share) < 0.05,
      JSON.stringify({ after, fresh }),
    );
    assert.deepEqual(wide.errors, [], "resize: no page error");
    await wide.page.close();
    ok(
      `resize: the live canvas refits its region from 1280 to 390 px (share ${before.share.toFixed(2)} -> ${after.share.toFixed(2)}, opened at 390: ${fresh.share.toFixed(2)})`,
    );
  }
  // Reduced motion: no frame animation runs.
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    reducedMotion: "reduce",
  });
  const reduced = await ctx.newPage();
  await reduced.goto(`${url}?theme=light`);
  await reduced.waitForSelector('html[data-harness="ready"]', {
    timeout: 120000,
  });
  await go(reduced, "pilot", "s-missing", 0);
  await reduced.evaluate(() =>
    window.harness.go(
      "pilot",
      window.harness.decks.pilot.findIndex((d) => d.id === "s-missing"),
      1,
    ),
  );
  const running = await inShadow(reduced, (shadow) =>
    shadow.getAnimations().map((a) => a.animationName),
  );
  assert.deepEqual(running, [], "reduced motion: nothing animates");
  await reduced.waitForFunction(() =>
    Array.from(
      document
        .querySelector("#stage section")
        .shadowRoot.querySelectorAll("[data-embed-mode] img"),
    ).every((img) => img.complete),
  );
  await shot(reduced, "stepping-light-1280-beat1-reduced-motion");
  ok("reduced motion: stepping to a frame plays no animation");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await browser.close();
  await server.close();
}
console.log(
  `evidence: ${dir} (${shots.length} screenshots${update ? ", baselines written" : ", baselines matched"})`,
);
process.exit(failed ? 1 : 0);
