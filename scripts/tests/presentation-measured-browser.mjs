/**
 * DG-223c browser runner of the measured lint stage (RS-18 template contract §8, L-201..L-203):
 * every fixture of `MEASURED_RUNNER_FIXTURES` (helpers/presentation-measured.mjs) is compiled
 * under the corporate template and drawn by `SlideView` in Chromium, on its static harness
 * (tests/story-player/slide-harness/measure.html) served by a throwaway Vite server on port 5297 + the local testPortOffset
 * (override with ATLAS_MEASURE_PORT). Needs no database and no `pnpm dev`; writes nothing.
 *
 * Determinism: a 1920 × 1080 viewport at device scale 1 (the canvas at scale 1), render mode
 * (no motion), the template's font family loaded in every weight before the first slide.
 *
 * Each fixture must report exactly its expected.json entries (the matching rules of
 * test-kit/presentation-fixtures.mjs, static and measured alike): the three measured fixtures
 * their one code with `stage: "measured"`, the controls (the pilot included) nothing at all.
 *
 * Run: node scripts/tests/presentation-measured-browser.mjs
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  MEASURED_STAGE,
  compare,
  describe,
  expected,
  fixtures,
} from "../../test-kit/presentation-fixtures.mjs";
import { MEASURED_RUNNER_FIXTURES } from "./helpers/presentation-measured.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_MEASURE_PORT ?? testPort(5297));

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    hmr: false,
    // A worktree may link its node_modules from another checkout; the fonts are served from there.
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/story-player/slide-harness/measure.html"],
  },
});
await server.listen();
const browser = await chromium.launch();
let failed = 0;
try {
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(
    `http://127.0.0.1:${port}/tests/story-player/slide-harness/measure.html`,
  );
  await page
    .waitForSelector('html[data-harness="ready"]', {
      state: "attached",
      timeout: 60000,
    })
    .catch((error) => {
      throw new Error(`the harness did not start: ${errors.join("; ")}`, {
        cause: error,
      });
    });

  for (const file of MEASURED_RUNNER_FIXTURES) {
    const entries = expected[file];
    const text = await readFile(`${fixtures}${file}`, "utf8");
    const { slides, diagnostics } = await page.evaluate(
      (source) => window.measure(source),
      text,
    );
    const measured = diagnostics.filter((d) => d.stage === MEASURED_STAGE);
    try {
      assert.ok(entries, `${file} has no expected.json entry`);
      assert.ok(slides.length > 0, `${file} drew no slide`);
      const { missing, extra } = compare(entries, diagnostics);
      assert.deepEqual(
        { missing, extra },
        { missing: [], extra: [] },
        `reported:\n${describe(diagnostics)}`,
      );
      // Exactly the expected codes: no second measured code, and nothing at all for a control.
      assert.deepEqual(
        [...new Set(measured.map((d) => `${d.code} ${d.severity}`))].sort(),
        [
          ...new Set(
            entries
              .filter((e) => e.stage === MEASURED_STAGE)
              .map((e) => `${e.code} ${e.severity}`),
          ),
        ].sort(),
        describe(measured),
      );
      if (!entries.length) assert.deepEqual(diagnostics, []);
      assert.deepEqual(errors, [], "the page logged errors");
      const beats = slides.reduce((n, s) => n + Math.max(1, s.beats), 0);
      console.log(
        `ok - ${file}: ${slides.length} slide(s), ${beats} beat(s) measured; ${
          measured.length
            ? measured
                .map((d) => `${d.code} ${d.severity} ${d.stage} ${d.slide}`)
                .join(", ")
            : "no measured diagnostic"
        }`,
      );
      for (const d of measured) console.log(`    ${describe([d])}`);
    } catch (error) {
      failed++;
      console.log(`not ok - ${file}\n${error.message}`);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
if (failed) {
  console.log(`${failed} fixture(s) failed`);
  process.exit(1);
}
console.log(`${MEASURED_RUNNER_FIXTURES.length} fixtures passed`);
