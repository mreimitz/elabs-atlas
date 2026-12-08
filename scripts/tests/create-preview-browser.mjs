/**
 * DG-580 browser test: the Create window's five live previews draw an asset that does not exist
 * yet, from the text Create would send, on the harness tests/create-preview/ (a throwaway Vite
 * server, port 5348 + the local testPortOffset). Every built-in start of every type draws, takes
 * no focus and is a picture; changing documents quickly, or leaving while one is laid out, leaves
 * no style and no print surface in the page. Each document's layout time is printed.
 *
 * The tiles' drawings are photographed at their real size, light and dark.
 *
 * Run: node scripts/tests/create-preview-browser.mjs [type|gallery]
 * Screenshots go to ATLAS_EVIDENCE (default .local/review/create-window/previews/).
 */
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { testPort } from "../../server/local-settings.mjs";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = testPort(5348);
const only = process.argv[2] ?? null;
const out = `${(process.env.ATLAS_EVIDENCE ?? `${root}.local/review/create-window/previews`).replace(/\/+$/, "")}/`;
await mkdir(out, { recursive: true });

const { manifest } = parseTemplate(
  readFileSync(
    `${loadOrganizationPack().files["starters.folder"]}/templates/corporate.story-template.yaml`,
    "utf8",
  ),
);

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
    entries: ["tests/create-preview/index.html"],
    // Found only once a preview loads its renderer; a second build then would give the page
    // two copies of React.
    include: [
      "@elabs-ai/components-ui/lib/cn",
      "@elabs-ai/components-editor/markdown",
      "@milkdown/kit/prose/transform",
      "modern-screenshot",
      "monaco-editor",
    ],
  },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 520, height: 520 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    // The harness has no server: a refused read is expected, anything else is not.
    if (
      message.type() === "error" &&
      !/Failed to load resource/.test(message.text())
    )
      errors.push(message.text());
  });
  await page.route("**/api/v1/**", (route) =>
    route.request().url().includes("/story-contract?")
      ? route.fulfill({
          json: {
            template: new URL(route.request().url()).searchParams.get(
              "template",
            ),
            version: "1",
            publicationId: "p1",
            documentId: "d1",
            contract: contractFromManifest(manifest),
          },
        })
      : route.fulfill({ status: 404, json: {} }),
  );
  const load = async (query) => {
    await page.goto(`http://127.0.0.1:${port}/tests/create-preview/${query}`);
    await page
      .locator('html[data-harness="ready"]')
      .waitFor({ state: "attached", timeout: 60_000 });
  };
  const pageStyleCount = () =>
    page.evaluate(
      () =>
        document.querySelectorAll("style[data-pagedjs-inserted-styles]").length,
    );

  await load("");
  const starts = (await page.evaluate(() => window.__starts)).filter(
    ({ type }) => !only || type === only,
  );
  assert.ok(
    only === "gallery" || starts.length > 0,
    "the harness lists the built-in starts",
  );

  if (!only || only === "gallery") {
    const viewport = page.viewportSize();
    for (const size of ["3", "2", "phone"])
      for (const theme of ["light", "dark"]) {
        await page.setViewportSize({
          width: size === "phone" ? 800 : 2600,
          height: 1000,
        });
        await load(`?gallery=${size}&theme=${theme}`);
        const galleries = page.locator('[data-slot="harness-galleries"]');
        assert.equal(
          await galleries.locator("[data-tile] svg").count(),
          await galleries.locator("[data-tile]").count(),
          "every tile has its drawing",
        );
        await galleries.screenshot({
          path: `${out}gallery-${size}-${theme}.png`,
        });
      }
    await page.setViewportSize(viewport);
    assert.deepEqual(errors, []);
    console.log("ok - every tile draws in both themes and three sizes");
  }

  for (const { type, start } of starts) {
    await load(`?type=${type}&start=${encodeURIComponent(start)}`);
    const picture = page.locator(
      `[data-slot="create-preview-picture"][data-type="${type}"]`,
    );
    await page
      .locator(`[data-type="${type}"][data-settled]`)
      .waitFor({ timeout: 30_000 })
      .catch((error) => {
        throw new Error(
          `${type}/${start} settles: ${errors.join("; ") || error.message}`,
        );
      });
    assert.ok(
      (await picture.boundingBox()).height > 100,
      `${type}/${start} draws`,
    );
    assert.ok(
      await picture.evaluate((element) => element.inert),
      `${type}/${start} is inert`,
    );
    await page.keyboard.press("Tab");
    assert.equal(
      await picture.locator(":focus").count(),
      0,
      `${type}/${start} takes no focus`,
    );
    assert.equal(
      await picture.getAttribute("data-failed"),
      null,
      `${type}/${start} is drawn`,
    );
    if (type === "document") {
      // A cover can carry its title at the foot of the page, so the whole page is shown.
      const [box, sheet, title] = await Promise.all([
        picture.boundingBox(),
        picture.locator(".pagedjs_page").boundingBox(),
        picture.getByText("Your title", { exact: true }).first().boundingBox(),
      ]);
      for (const inner of [sheet, title])
        assert.ok(
          inner.y >= box.y - 1 &&
            inner.y + inner.height <= box.y + box.height + 1,
          `${type}/${start} shows its whole first page, title included`,
        );
    }
    if (type === "chart") {
      assert.doesNotMatch(
        await picture.innerText(),
        /not drawn yet|can.t be displayed/i,
        `${type}/${start} is a form the sheet draws`,
      );
      // Photographed when its marks have stopped growing.
      await page.waitForTimeout(1_500);
    }
    const ms = await page.evaluate(() => Math.round(window.__settledMs));
    assert.ok(Number.isFinite(ms), `${type}/${start} reports its time`);
    await page.screenshot({
      path: `${out}${type}-${start.replaceAll("/", "-")}.png`,
    });
    assert.deepEqual(errors, [], `${type}/${start} logs no error`);
    console.log(`ok - ${type}/${start} draws in ${ms} ms`);
  }

  if (!only || only === "story") {
    await load("?type=story&start=walkthrough-with-detours");
    await page.locator('[data-type="story"][data-settled]').waitFor();
    assert.equal(
      await page.locator('[data-slot="create-preview-stop"]').count(),
      6,
    );
    assert.equal(
      await page.locator('[data-slot="create-preview-detour"]').count(),
      1,
    );
    const outside = await page.evaluate(() => {
      const picture = document
        .querySelector('[data-type="story"]')
        .getBoundingClientRect();
      return [
        ...document.querySelectorAll(
          '[data-slot="create-preview-stop"], [data-slot="create-preview-detour"]',
        ),
      ]
        .map((node) => node.getBoundingClientRect())
        .filter(
          (box) =>
            box.left < picture.left + 8 ||
            box.right > picture.right - 8 ||
            box.bottom > picture.bottom,
        ).length;
    });
    assert.equal(outside, 0, "every stop stands whole inside the sheet");
    console.log(
      "ok - the walkthrough's strip shows its six stops and its detour",
    );
  }

  if (!only || only === "document") {
    await load("");
    const before = await pageStyleCount();
    const documents = (await page.evaluate(() => window.__starts))
      .filter(({ type }) => type === "document")
      .slice(0, 5);
    for (const shown of documents) {
      await page.evaluate((next) => window.__preview(next), shown);
      await page.waitForTimeout(50);
    }
    await page.evaluate(() => window.__preview(null));
    // A layout that was already running takes itself down when it ends.
    await page.waitForTimeout(4_000);
    assert.equal(await pageStyleCount(), before, "no page style stays");
    assert.equal(
      await page.locator('[data-slot="document-print-surface"]').count(),
      0,
    );

    // A finished preview leaves the page's own styles alone while it is shown.
    await page.evaluate((next) => window.__preview(next), documents[0]);
    await page
      .locator('[data-type="document"][data-settled]')
      .waitFor({ timeout: 30_000 });
    assert.equal(
      await pageStyleCount(),
      before,
      "a shown page styles nothing outside itself",
    );
    // The old page stays until the next one is ready.
    const drawnPages = page.locator('[data-type="document"] .pagedjs_page');
    assert.equal(await drawnPages.count(), 1, "the first page only");
    await page.evaluate((next) => window.__preview(next), documents[1]);
    assert.equal(
      await drawnPages.count(),
      1,
      "the last page stays while the next is laid out",
    );
    await page.evaluate(() => window.__preview(null));
    await page.waitForTimeout(4_000);
    assert.equal(await pageStyleCount(), before);
    assert.equal(
      await page.locator('[data-slot="document-print-surface"]').count(),
      0,
    );
    assert.deepEqual(errors, []);
    console.log(
      "ok - fast document changes and leaving early leave nothing in the page",
    );

    // A preview can start while a Pages view, or a preview that was left, is still laid out.
    await load("");
    const alone = await page.evaluate(() => window.__pageLabels(false));
    assert.ok(
      alone.every((labels) => labels.length > 2),
      "each text has several pages",
    );
    assert.notDeepEqual(alone[0], alone[1], "the designs count differently");
    assert.deepEqual(
      await page.evaluate(() => window.__pageLabels(true)),
      alone,
      "each layout keeps its own design",
    );
    assert.deepEqual(errors, []);
    console.log("ok - two layouts at the same time each keep their design");

    // A Pages view that is open behind the window stands still, in every frame of a layout.
    for (const [open, previewed] of [
      ["product-description", "blank"],
      ["solution-design", "product-description"],
    ]) {
      await load("");
      await page.evaluate((start) => window.__openPages(start), open);
      const behind = page.locator('[data-slot="harness-pages"]');
      await behind.waitFor();
      await page.waitForTimeout(500);
      const still = await behind.screenshot();
      await page.evaluate(() => {
        const pages = document.querySelector('[data-slot="harness-pages"]');
        const look = () =>
          JSON.stringify(
            Array.from(pages.querySelectorAll("*"), (element) => {
              const { x, y, width, height } = element.getBoundingClientRect();
              const { color, backgroundColor, fontSize, backgroundImage } =
                getComputedStyle(element);
              const before = getComputedStyle(element, "::after").content;
              return [x, y, width, height, color, backgroundColor, fontSize]
                .concat(backgroundImage, before)
                .join(" ");
            }),
          );
        const first = look();
        window.__frames = { seen: 0, moved: 0 };
        const frame = () => {
          window.__frames.seen += 1;
          if (look() !== first) window.__frames.moved += 1;
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
      await page.evaluate(
        (start) => window.__preview({ type: "document", start }),
        previewed,
      );
      await page
        .locator('[data-type="document"][data-settled]')
        .waitFor({ timeout: 30_000 });
      const { seen, moved } = await page.evaluate(() => window.__frames);
      assert.ok(seen > 5, `the pages were watched (${seen} frames)`);
      assert.equal(moved, 0, `${open} moved behind ${previewed}`);
      assert.ok(
        still.equals(await behind.screenshot()),
        `${open} looks the same after ${previewed}`,
      );
      console.log(
        `ok - an open Pages view (${open}) stands still in ${seen} frames`,
      );
    }
  }
} catch (error) {
  // Said before the server closes: a close during its first build can end the process.
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server.close();
}
