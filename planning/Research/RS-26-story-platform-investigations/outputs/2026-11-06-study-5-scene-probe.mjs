/**
 * RS-26 study 5 spike (research evidence; run by hand, not part of `pnpm check`): is the shipped
 * diagram walkthrough (`story.steps`, `src/story/`) usable as the beats of a diagram scene, with
 * an outside story controller owning Next and Previous?
 *
 * Serves `2026-11-06-study-5-scene-probe-entry.tsx` from a Vite dev server on 127.0.0.1
 * (port RS26_PROBE_PORT, default 5293), mounts the shipped `CanvasPane` in a 1280x720 stage with
 * `tests/fixtures/stories/scene-walkthrough.yaml`, drives `storyActions.go(i)` from outside and
 * records per beat: the store index, the camera (viewport transform), lit and dimmed nodes,
 * callout pins, the pane's own story bar, every history write and hash change, who owns
 * ArrowRight, what a scene-id write to the URL does, and what a lens switch on a beat does.
 *
 * Scenarios: the story's own route (`#m/doc/<story>`) with `presenting` and with `canvasOnly`;
 * the diagram's own route (`#m/doc/<diagram>`) with `presenting`, for contrast.
 * Writes `results.json` and screenshots to RS26_PROBE_OUT (default the system temp folder).
 *   node planning/Research/RS-26-story-platform-investigations/outputs/2026-11-06-study-5-scene-probe.mjs
 */
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const port = Number(process.env.RS26_PROBE_PORT ?? 5293);
const out = process.env.RS26_PROBE_OUT ?? join(tmpdir(), "rs26-study-5");
await mkdir(out, { recursive: true });
const STORY_ID = "7d1e9f40-2b3c-4d5e-8f60-718293a4b5c6";
const DIAGRAM_ID = "0b6a3c2e-5d1f-4a8e-9c7b-2f4e6d8a1c30";
const ENTRY =
  "/planning/Research/RS-26-story-platform-investigations/outputs/2026-11-06-study-5-scene-probe-entry.tsx";

// Installed before any app module runs: every history write, hash change and the bubbling
// keydown an outside controller listening on window would see.
const PAGE = `<!doctype html>
<html lang="en" data-theme="org-light">
  <head><meta charset="UTF-8" /><link rel="icon" href="data:," /><title>RS-26 study 5</title>
  <script>
    window.__writes = []; window.__hashchanges = []; window.__keys = [];
    for (const name of ["replaceState", "pushState"]) {
      const original = history[name].bind(history);
      history[name] = (state, title, url) => { window.__writes.push({ name, url: String(url) }); return original(state, title, url); };
    }
    addEventListener("hashchange", () => window.__hashchanges.push(location.hash));
    addEventListener("keydown", (e) => window.__keys.push({ key: e.key, defaultPrevented: e.defaultPrevented }));
  </script></head>
  <body><div id="app"></div><script type="module" src="${ENTRY}"></script></body>
</html>`;

const server = await createServer({
  root,
  configFile: false,
  logLevel: "warn",
  cacheDir: join(out, "vite-cache"),
  esbuild: { jsx: "automatic" },
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  plugins: [
    tailwindcss(),
    {
      name: "rs26-study-5-page",
      configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/scene.html")) return next();
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(await vite.transformIndexHtml("/scene.html", PAGE));
        });
      },
    },
  ],
});
await server.listen();

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const browser = await chromium.launch();
const results = {};
try {
  for (const scenario of [
    { name: "story-route-presenting", variant: "presenting", doc: STORY_ID },
    { name: "story-route-canvasOnly", variant: "canvasOnly", doc: STORY_ID },
    { name: "diagram-route-presenting", variant: "presenting", doc: DIAGRAM_ID },
  ]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto(
      `http://127.0.0.1:${port}/scene.html?variant=${scenario.variant}#m/doc/${scenario.doc}`,
      { timeout: 120_000 },
    );
    await page
      .waitForSelector("body[data-probe-ready]", { state: "attached", timeout: 120_000 })
      .catch((error) => {
        throw new Error(`${error.message}\npage errors: ${errors.join("\n")}`);
      });
    await page.waitForFunction(() => document.querySelectorAll(".react-flow__node").length >= 6, null, { timeout: 60_000 });
    await wait(1500);
    const probe = () =>
      page.evaluate(() => {
        // The walkthrough dims by `data-dimmed` on the node wrapper (use-canvas-interaction.ts).
        const nodes = [...document.querySelectorAll(".react-flow__node")].map((el) => ({
          id: el.getAttribute("data-id"),
          dimmed: el.hasAttribute("data-dimmed") || Boolean(el.querySelector(":scope > [data-dimmed]")),
        }));
        const bar = document.querySelector('[data-slot="story-bar"]');
        return {
          state: window.__scene.state(),
          viewport: document.querySelector(".react-flow__viewport")?.getAttribute("style")?.match(/transform:[^;]*/)?.[0] ?? null,
          dimmed: nodes.filter((n) => n.dimmed).map((n) => n.id),
          lit: nodes.filter((n) => !n.dimmed).map((n) => n.id),
          callouts: [...document.querySelectorAll('[data-slot="story-callout-pin"]')].map((el) => el.textContent?.trim()),
          storyBar: bar ? bar.textContent?.replace(/\s+/g, " ").trim().slice(0, 120) : null,
          stepPlayer: Boolean(document.querySelector('[data-slot="step-player"]')),
          legend: Boolean([...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Legend")),
          hash: location.hash,
          writes: window.__writes.length,
        };
      });
    const record = { steps: await page.evaluate(() => window.__scene.steps()), mount: await probe(), beats: [] };
    for (let i = 0; i < record.steps.length; i++) {
      await page.evaluate((index) => window.__scene.go(index), i);
      await wait(1400);
      record.beats.push(await probe());
      if (scenario.name === "story-route-presenting" || scenario.name === "story-route-canvasOnly")
        await page.screenshot({ path: join(out, `${scenario.name}-beat-${i + 1}.png`) });
    }
    // Key ownership: an outside controller listening on window for ArrowRight while on beat 2.
    await page.evaluate(() => window.__scene.go(1));
    await wait(600);
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
    await page.keyboard.press("ArrowRight");
    await wait(400);
    record.arrowRight = {
      indexAfter: (await page.evaluate(() => window.__scene.state())).index,
      seenByOutsideListener: await page.evaluate(() => window.__keys.at(-1)),
    };
    // The controller writes its own scene id into the URL while a beat is showing.
    await page.evaluate(() => window.__scene.go(2));
    await wait(600);
    await page.evaluate((id) => { location.hash = `#m/doc/${id}&scene=sc-diagram&beat=3`; }, scenario.doc);
    await wait(600);
    record.sceneHashWrite = { indexAfter: (await page.evaluate(() => window.__scene.state())).index };
    // Lens switch while on a beat.
    await page.evaluate(() => window.__scene.go(1));
    await wait(600);
    await page.evaluate(() => window.__scene.lens("visual"));
    await wait(1800);
    const onVisual = await page.evaluate(() => ({ ...window.__scene.state(), lens: window.__scene.lensState() }));
    await page.evaluate(() => window.__scene.lens("technical"));
    await wait(1800);
    const backTechnical = await page.evaluate(() => ({ ...window.__scene.state(), lens: window.__scene.lensState() }));
    record.lensSwitch = { onVisual, backTechnical };
    await page.evaluate(() => window.__scene.end());
    await wait(300);
    record.history = await page.evaluate(() => ({ writes: window.__writes, hashchanges: window.__hashchanges }));
    record.errors = errors;
    results[scenario.name] = record;
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
await writeFile(join(out, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
console.log(`results and screenshots: ${out}`);
