/** Focused waiting-screen browser proof, read-only fixtures and real static slide renderer. */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const out = `${root}.local/evidence/waiting-screen/browser`;
await mkdir(out, { recursive: true });
const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [
    atlasPack(),
    tailwindcss(),
    {
      name: "waiting-page",
      configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          if (req.url?.startsWith("/__waiting")) {
            res.setHeader("Content-Type", "text/html");
            res.end(
              '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="root"></div><script type="module" src="/scripts/tests/helpers/story-waiting-entry.tsx"></script></body></html>',
            );
          } else if (req.url === "/__wait-art.svg") {
            res.setHeader("Content-Type", "image/svg+xml");
            res.end(
              '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="40" fill="#00a99c"/></svg>',
            );
          } else if (req.url === "/__missing-wait-art.svg") {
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
    entries: ["scripts/tests/helpers/story-waiting-entry.tsx"],
  },
});
await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch();
const errors = [];
async function pair(query = "", width = 1280) {
  const session = randomUUID();
  const context = await browser.newContext({
    viewport: { width, height: 800 },
  });
  context.on("page", (p) =>
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    }),
  );
  const presenter = await context.newPage();
  await presenter.goto(
    `${origin}/__waiting?view=presenter&session=${session}&${query}`,
  );
  await presenter.waitForSelector("html[data-waiting-ready]");
  const audience = await context.newPage();
  await audience.goto(`${origin}/__waiting?session=${session}&${query}`);
  await audience.waitForSelector(
    '[data-slot="audience-window"][data-scene="s-cover"]',
  );
  return { context, presenter, audience };
}
try {
  if (!process.argv.includes("--image-only")) {
    for (const theme of ["light", "dark"])
      for (const width of [1280, 390]) {
        const { context, presenter, audience } = await pair(
          `theme=${theme}`,
          width,
        );
        await presenter
          .getByRole("button", { name: "Show waiting screen", exact: true })
          .click();
        const waiting = audience.locator('[data-slot="audience-blank"]');
        await audience.waitForSelector('[data-waiting-state="designed"]');
        await waiting
          .getByText("Shared waiting screen", { exact: true })
          .waitFor();
        assert.equal(
          await waiting.locator('[data-zone="page-number"]').innerText(),
          "",
        );
        if (width === 1280) {
          await presenter
            // DG-412 (RS-32 v2 target-24): the top bar's icon is "Find a scene".
            .getByRole("button", { name: "Find a scene", exact: true })
            .click();
          assert.ok(
            await presenter
              .getByRole("button", { name: "Prepare slide", exact: true })
              .isVisible(),
          );
          await presenter.keyboard.press("Escape");
        }
        assert.ok(
          await audience
            .locator('[data-slot="waiting-slide-static"]')
            .evaluate((el) => el.inert),
        );
        assert.ok(
          await audience
            .locator('[data-slot="audience-stage-host"]')
            .evaluate((el) => el.hidden),
        );
        const control = presenter.getByRole("button", {
          name: "Resume presentation",
          exact: true,
        });
        assert.equal(await control.getAttribute("aria-pressed"), "true");
        const rgb = await control.evaluate((el) => {
          const paint = document.createElement("canvas").getContext("2d");
          paint.fillStyle = getComputedStyle(el).backgroundColor;
          paint.fillRect(0, 0, 1, 1);
          return [...paint.getImageData(0, 0, 1, 1).data];
        });
        assert.ok(
          rgb[0] > rgb[1] && rgb[0] > rgb[2],
          "waiting control uses red in both themes",
        );
        assert.match(
          await presenter
            .locator('[data-slot="present-waiting-overlay"]')
            .innerText(),
          /Audience is seeing the waiting screen/,
        );
        await presenter.evaluate(() => window.waitingHarness.show("s-missing"));
        await audience.waitForSelector(
          '[data-slot="audience-window"][data-scene="s-missing"]',
        );
        await audience.waitForSelector('[data-waiting-state="designed"]');
        assert.ok(await waiting.isVisible());
        assert.ok(
          await audience
            .locator('[data-slot="audience-stage-host"]')
            .evaluate((el) => el.hidden),
        );
        assert.equal(
          await audience.evaluate(
            () =>
              document
                .getAnimations()
                .filter(
                  (a) =>
                    a.effect?.target?.getAttribute("aria-roledescription") ===
                    "slide",
                ).length,
          ),
          0,
        );
        for (const page of [presenter, audience])
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
        await presenter.screenshot({
          path: `${out}/presenter-${theme}-${width}.png`,
        });
        await audience.screenshot({
          path: `${out}/audience-${theme}-${width}.png`,
        });
        await control.click();
        await audience.waitForFunction(
          () => !document.querySelector('[data-slot="audience-blank"]'),
        );
        assert.equal(
          await presenter
            .locator('[data-slot="present-waiting-overlay"]')
            .count(),
          0,
        );
        await context.close();
        console.log(
          `ok - shared waiting screen, red active control, private navigation and explicit resume: ${theme} ${width}`,
        );
      }
    {
      const { context, presenter, audience } = await pair("override=1");
      await presenter.evaluate(() => window.waitingHarness.toggle());
      await audience.waitForSelector('[data-waiting-state="designed"]');
      await audience
        .locator('[data-slot="audience-blank"]')
        .getByText("Story-specific waiting screen", { exact: true })
        .waitFor();
      await audience.evaluate(() => window.waitingHarness.refuse());
      await presenter.evaluate(() => window.waitingHarness.show("s-missing"));
      await audience.waitForSelector(
        '[data-slot="audience-window"][data-scene="s-missing"]',
      );
      await audience.waitForSelector('[data-waiting-state="fallback"]');
      assert.match(
        await audience.locator('[data-slot="audience-blank"]').innerText(),
        /We’ll be right back/,
      );
      assert.ok(
        await audience
          .locator('[data-slot="audience-stage-host"]')
          .evaluate((el) => el.hidden),
      );
      assert.ok(
        (await audience.evaluate(() => window.waitingHarness.counts()))
          .released > 0,
      );
      await context.close();
      console.log(
        "ok - story override rendered; revoked waiting source drops to fallback and releases content",
      );
    }
    {
      const { context, presenter, audience } = await pair("hold=1");
      await presenter.evaluate(() => window.waitingHarness.toggle());
      await audience.waitForSelector('[data-waiting-state="fallback"]');
      assert.ok(
        await audience
          .locator('[data-slot="audience-stage-host"]')
          .evaluate((el) => el.hidden),
      );
      await audience.evaluate(() => window.waitingHarness.release());
      await audience.waitForSelector('[data-waiting-state="designed"]');
      await context.close();
      console.log("ok - loading stays covered by the built-in waiting screen");
    }
    for (const theme of ["light", "dark"]) {
      const { context, presenter, audience } = await pair(
        `fail=1&theme=${theme}`,
      );
      await presenter.evaluate(() => window.waitingHarness.toggle());
      await audience.waitForSelector('[data-waiting-state="fallback"]');
      assert.match(
        await audience.locator('[data-slot="audience-blank"]').innerText(),
        /We’ll be right back/,
      );
      assert.ok(
        await audience
          .locator('[data-slot="audience-stage-host"]')
          .evaluate((el) => el.hidden),
      );
      await audience.screenshot({ path: `${out}/fallback-${theme}.png` });
      await context.close();
      console.log(
        `ok - built-in fallback covers failed source in ${theme} theme`,
      );
    }
  }
  {
    const { context, presenter, audience } = await pair("missing-artwork=1");
    const failedImage = audience.waitForResponse(
      (response) =>
        response.url().endsWith("/__missing-wait-art.svg") &&
        response.status() === 404,
    );
    await presenter.evaluate(() => window.waitingHarness.toggle());
    await failedImage;
    await audience.waitForFunction(
      () => window.waitingHarness.counts().loaded > 0,
    );
    await audience.waitForSelector('[data-waiting-state="fallback"]', {
      timeout: 5000,
    });
    assert.match(
      await audience.locator('[data-slot="audience-blank"]').innerText(),
      /We’ll be right back/,
    );
    assert.ok(
      await audience
        .locator('[data-slot="audience-stage-host"]')
        .evaluate((el) => el.hidden),
    );
    await audience.screenshot({ path: `${out}/fallback-missing-artwork.png` });
    await context.close();
    console.log(
      "ok - failed image used by the waiting slide falls back without exposing the private scene",
    );
  }
  assert.deepEqual(errors, []);
  console.log(`Waiting browser proof passed. Screenshots: ${out}`);
} finally {
  await browser.close();
  await server.close();
}
