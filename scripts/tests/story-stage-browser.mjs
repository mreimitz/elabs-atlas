/** Real audience stage geometry and motion; fixtures are read only. */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
const THEME_NAMES = ORGANIZATION_PACK.manifest.theme.schemes;
const root = fileURLToPath(new URL("../../", import.meta.url));
const evidence = `${root}.local/evidence/story-audience/runtime`;
await mkdir(evidence, { recursive: true });
const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [
    atlasPack(),
    tailwindcss(),
    {
      name: "stage-page",
      configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          if (req.url?.startsWith("/__story-stage")) {
            res.setHeader("Content-Type", "text/html");
            res.end(
              '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="root"></div><script type="module" src="/scripts/tests/helpers/story-stage-entry.tsx"></script></body></html>',
            );
          } else if (req.url === "/__stage-image.svg") {
            res.setHeader("Content-Type", "image/svg+xml");
            res.end(
              '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#103c48"/><circle cx="50" cy="50" r="35" fill="#185462"/></svg>',
            );
          } else if (req.url === "/__stage-missing.svg") {
            res.statusCode = 404;
            res.end();
          } else next();
        });
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port: 0,
    hmr: false,
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["scripts/tests/helpers/story-stage-entry.tsx"],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch();
const geometryOnly = process.argv.includes("--geometry-only");
// The scene shown: never the inert layer still leaving during a transition (DG-367).
const active =
  '[data-slot="audience-stage-host"] > section:not([hidden]):not([data-stage-layer="leave"])';
const scene = (page, id) =>
  page.waitForFunction(
    (key) =>
      document
        .querySelector('[data-slot="audience-window"]')
        ?.getAttribute("data-scene") === key,
    id,
  );
/**
 * Scene motion in the audience window: what animates a stage layer (DG-367, motion contract §3
 * option B: the stage animates the scene containers, whatever is drawn in them) or the slide
 * surface itself (which nothing should animate any more). `layer` is the target's
 * `data-stage-layer` ("enter", "leave"), else "slide".
 */
const animations = (page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) =>
        a.effect?.target?.matches?.(
          '[data-slot="audience-stage-host"] > [data-stage-layer], [aria-roledescription="slide"]',
        ),
      )
      .map((a) => ({
        layer: a.effect.target.getAttribute("data-stage-layer") ?? "slide",
        state: a.playState,
        frames: a.effect.getKeyframes(),
      })),
  );
const onLayer = (list, layer) => list.filter((a) => a.layer === layer);
const note = (name) => console.log(`ok - ${name}`);
async function pair(query = "", reducedMotion = "no-preference") {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion,
  });
  const presenter = await context.newPage();
  const audience = await context.newPage();
  await presenter.goto(`${origin}/__story-stage?view=presenter&${query}`);
  await presenter.waitForSelector("html[data-stage-ready]");
  await audience.goto(`${origin}/__story-stage?${query}`);
  await scene(audience, "s-cover");
  return { context, presenter, audience };
}
try {
  if (!process.argv.includes("--extra-only")) {
    const { context, presenter, audience } = await pair();
    const geometry = async () =>
      audience
        .locator(`${active} [data-slot="slide-scene-stage"]`)
        .evaluate((stage) => {
          const slide = stage.querySelector('[aria-roledescription="slide"]');
          const a = stage.getBoundingClientRect(),
            b = slide.getBoundingClientRect();
          return {
            background: getComputedStyle(stage).backgroundColor,
            shadow: getComputedStyle(slide).boxShadow,
            margins: [
              b.left - a.left,
              a.right - b.right,
              b.top - a.top,
              a.bottom - b.bottom,
            ],
            ratio: b.width / b.height,
            overflow: document.documentElement.scrollWidth > innerWidth,
          };
        });
    const first = await geometry();
    assert.notEqual(first.background, "rgba(0, 0, 0, 0)");
    assert.notEqual(first.background, "rgb(255, 255, 255)");
    assert.notEqual(first.shadow, "none");
    assert.ok(
      first.margins.every((n) => n >= 11),
      JSON.stringify(first),
    );
    assert.ok(Math.abs(first.ratio - 16 / 9) < 0.001);
    assert.equal(first.overflow, false);
    await audience.screenshot({ path: `${evidence}/light-desktop.png` });
    note("default background, all-side margin, shadow and canvas ratio");
    if (!geometryOnly) {
      await presenter.evaluate(() => window.stageHarness.jump("s-value"));
      await scene(audience, "s-value");
      const change = await animations(audience);
      assert.ok(
        onLayer(change, "enter").length > 0,
        "audience slide change animates the scene entered",
      );
      assert.ok(onLayer(change, "leave").length > 0, "and the scene left");
      assert.equal(
        onLayer(change, "slide").length,
        0,
        "the stage moves the layers, not the slide surface",
      );
      await audience.waitForFunction(
        () => document.getAnimations().length === 0,
      );
      await presenter.evaluate(() => window.stageHarness.next());
      await audience.waitForFunction(
        () => window.stageHarness.snapshot().beat === 1,
      );
      assert.equal(
        (await animations(audience)).length,
        0,
        "beat changes do not animate the slide surface",
      );
      note("scene fade and no repeated scene transition on builds");
      await presenter.evaluate(async () => {
        await window.stageHarness.jump("s-missing");
        await window.stageHarness.jump("s-layer");
        await window.stageHarness.jump("s-yours");
      });
      await scene(audience, "s-yours");
      const rapid = await animations(audience);
      assert.ok(
        onLayer(rapid, "enter").length <= 1,
        "rapid changes keep at most one scene entrance",
      );
      assert.ok(
        onLayer(rapid, "leave").length <= 1,
        "and at most one scene leaving",
      );
      assert.equal(onLayer(rapid, "slide").length, 0);
      assert.ok(
        (await audience
          .locator(
            '[data-slot="audience-stage-host"] > [data-stage-layer="leave"]',
          )
          .count()) <= 1,
        "never more than one leave layer",
      );
      await presenter.evaluate(() => window.stageHarness.blank());
      await audience.waitForSelector('[data-slot="audience-blank"]');
      assert.equal((await animations(audience)).length, 0);
      await presenter.evaluate(() => window.stageHarness.blank());
      await audience.waitForSelector('[data-slot="audience-blank"]', {
        state: "detached",
      });
      note("rapid steps and blank cancel stale motion");
    }
    await audience.setViewportSize({ width: 390, height: 844 });
    await audience.evaluate((dark) => {
      document.documentElement.dataset.theme = dark;
      document.documentElement.dataset.colorScheme = "dark";
    }, THEME_NAMES.dark);
    const small = await geometry();
    assert.ok(small.margins.every((n) => n >= 11));
    assert.ok(Math.abs(small.ratio - 16 / 9) < 0.001);
    assert.equal(small.overflow, false);
    await audience.screenshot({ path: `${evidence}/dark-phone.png` });
    note("phone and dark-theme stage stays contained");
    await context.close();
    if (!geometryOnly) {
      for (const [query, reduced] of [
        ["transition=none", "no-preference"],
        ["", "reduce"],
        ["override=none", "no-preference"],
      ]) {
        const p = await pair(query, reduced);
        await p.presenter.evaluate(() => window.stageHarness.jump("s-missing"));
        await scene(p.audience, "s-missing");
        assert.equal(
          (await animations(p.audience)).length,
          0,
          `no motion for ${query || reduced}`,
        );
        await p.context.close();
      }
      note("design none, authored none and reduced motion are instant");
      for (const background of ["gradient", "image", "missing-image"]) {
        const p = await pair(`background=${background}`);
        const style = await p.audience
          .locator(`${active} [data-slot="slide-scene-stage"]`)
          .evaluate((el) => ({
            image: getComputedStyle(el).backgroundImage,
            colour: getComputedStyle(el).backgroundColor,
          }));
        assert.match(
          style.image,
          background === "gradient"
            ? /linear-gradient/
            : /__stage-(?:missing|image)\.svg/,
        );
        assert.notEqual(style.colour, "rgba(0, 0, 0, 0)");
        await p.audience.screenshot({ path: `${evidence}/${background}.png` });
        await p.context.close();
      }
      note("gradient, resolved image and failed image colour fallback");
      const capture = await pair("render=1");
      assert.equal(
        await capture.audience.locator("[data-stage-framed]").count(),
        0,
      );
      assert.equal(
        await capture.audience
          .locator(`${active} [aria-roledescription="slide"]`)
          .evaluate((el) => getComputedStyle(el).boxShadow),
        "none",
      );
      await capture.context.close();
      note("render/print canvas remains unframed");
    }
  }
  if (!geometryOnly) {
    for (const transition of ["slide", "zoom"]) {
      const p = await pair(`transition=${transition}&reordered=1`);
      await p.presenter.evaluate(() => window.stageHarness.jump("s-value"));
      await scene(p.audience, "s-value");
      // Motion contract §4: slide enters from the right and pushes the scene left out;
      // zoom enters from 0.8 and leaves to 1.2.
      const forward = await animations(p.audience);
      assert.equal(forward.length, 2, JSON.stringify(forward));
      assert.equal(onLayer(forward, "enter").length, 1);
      assert.equal(onLayer(forward, "leave").length, 1);
      assert.equal(
        onLayer(forward, "enter")[0].frames[0].transform,
        transition === "slide" ? "translateX(100%)" : "scale(0.8)",
      );
      assert.equal(
        onLayer(forward, "leave")[0].frames.at(-1).transform,
        transition === "slide" ? "translateX(-100%)" : "scale(1.2)",
      );
      await p.audience.waitForFunction(
        () => document.getAnimations().length === 0,
      );
      await p.presenter.evaluate(() => window.stageHarness.back());
      await scene(p.audience, "s-cover");
      // Back mirrors the step (§4): the scene comes back from the left, or from 1.2.
      const back = await animations(p.audience);
      assert.equal(back.length, 2, JSON.stringify(back));
      assert.equal(onLayer(back, "enter").length, 1);
      assert.equal(onLayer(back, "leave").length, 1);
      assert.equal(
        onLayer(back, "enter")[0].frames[0].transform,
        transition === "slide" ? "translateX(-100%)" : "scale(1.2)",
      );
      assert.equal(
        onLayer(back, "leave")[0].frames.at(-1).transform,
        transition === "slide" ? "translateX(100%)" : "scale(0.8)",
      );
      await p.context.close();
    }
    note(
      "configured slide/zoom entrances are consistent through Back and reordered scenes",
    );
    const reduced = await pair();
    await reduced.audience.evaluate(() => {
      document.documentElement.dataset.motionPref = "reduced";
    });
    await reduced.presenter.evaluate(() => window.stageHarness.jump("s-value"));
    await scene(reduced.audience, "s-value");
    assert.equal((await animations(reduced.audience)).length, 0);
    await reduced.context.close();
    note("Atlas reduced-motion setting disables scene motion");
    const revoked = await pair();
    await revoked.audience.evaluate(() =>
      window.stageHarness.revoke("s-value"),
    );
    await revoked.presenter.evaluate(() => window.stageHarness.jump("s-value"));
    await revoked.audience.waitForSelector(
      `${active} [data-slot="story-stage-placeholder"]`,
    );
    assert.equal((await animations(revoked.audience)).length, 0);
    assert.equal(
      await revoked.audience
        .locator(`${active} [aria-roledescription="slide"]`)
        .count(),
      0,
    );
    await revoked.context.close();
    note("revocation removes the incoming slide and cancels its animation");
    const themed = await pair("background=gradient&custom=1");
    const custom = await themed.audience
      .locator(`${active} [data-slot="slide-scene-stage"]`)
      .evaluate((el) => ({
        image: getComputedStyle(el).backgroundImage,
        colour: getComputedStyle(el).backgroundColor,
        slideRole: getComputedStyle(
          el
            .querySelector('[aria-roledescription="slide"]')
            .shadowRoot.querySelector(".pr-slide"),
        )
          .getPropertyValue("--pr-surface-dark-deep")
          .trim(),
      }));
    assert.equal(custom.colour, "rgb(18, 52, 86)");
    assert.match(custom.image, /rgb\(18, 52, 86\).*rgb\(69, 103, 137\)/);
    assert.equal(custom.slideRole.toLowerCase(), "#123456");
    await themed.context.close();
    note("custom background roles match the rendered slide token set");
  }
} finally {
  await browser.close();
  await server.close();
}
