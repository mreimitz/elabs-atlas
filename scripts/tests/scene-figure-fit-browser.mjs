/**
 * DG-411 fix round 1 in a real browser: a diagram scene's picture on the story board fits whole
 * inside its 16:9 frame (the board cropped a diagram's sheet header and its largest nodes).
 *
 * Over tests/story-player/scene-figure-fit-harness/ (the board's `.sb-frame` around the real
 * `ScenePreview`, pictures from the real `presenterScenePicture` figure path over a stand-in
 * renderer), at two frame widths, for a portrait, a wide and a 4:3 picture, light and dark:
 * every picture's box sits inside its frame, so `object-contain` shows the whole figure.
 *
 * Writes nothing; needs no database.
 *
 * Run: node scripts/tests/scene-figure-fit-browser.mjs
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_FIGURE_FIT_PORT ?? testPort(5412));
const entry = "tests/story-player/scene-figure-fit-harness/index.html";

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
  optimizeDeps: { noDiscovery: false, entries: [entry] },
});
await server.listen();
const browser = await chromium.launch();
let failures = 0;

async function check(theme) {
  const context = await browser.newContext({
    viewport: { width: 1024, height: 1400 },
    reducedMotion: "reduce",
  });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(
      `http://127.0.0.1:${port}/${entry}${theme === "dark" ? "?theme=dark" : ""}`,
    );
    await page.waitForFunction(
      () => document.documentElement.dataset.harness === "ready",
      null,
      { timeout: 30_000 },
    );
    const boxes = await page.$$eval("[data-fit-frame]", (frames) =>
      frames.map((frame) => {
        const f = frame.getBoundingClientRect();
        const img = frame.querySelector('img[data-slot="studio-card-picture"]');
        const i = img?.getBoundingClientRect();
        return {
          name: frame.getAttribute("data-fit-frame"),
          frame: { top: f.top, left: f.left, bottom: f.bottom, right: f.right },
          picture: i
            ? { top: i.top, left: i.left, bottom: i.bottom, right: i.right }
            : null,
        };
      }),
    );
    assert.equal(boxes.length, 6, "six frames");
    for (const { name, frame, picture } of boxes) {
      assert.ok(picture, `${name}: the picture is drawn`);
      const inside =
        picture.top >= frame.top - 0.5 &&
        picture.left >= frame.left - 0.5 &&
        picture.bottom <= frame.bottom + 0.5 &&
        picture.right <= frame.right + 0.5;
      assert.ok(
        inside,
        `${name} (${theme}): the picture ${JSON.stringify(picture)} fits inside its frame ${JSON.stringify(frame)}`,
      );
    }
    assert.deepEqual(errors, [], "no page errors");
    console.log(
      `ok - ${theme}: every figure fits whole inside its board frame`,
    );
  } catch (error) {
    failures += 1;
    console.error(`not ok - ${theme}: ${error.message}`);
  } finally {
    await context.close();
  }
}

try {
  await check("light");
  await check("dark");
} finally {
  await browser.close();
  await server.close();
}
if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("scene figure fit: 2 passed");
