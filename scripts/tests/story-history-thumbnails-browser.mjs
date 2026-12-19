// DG-226 milestone 5 (history and compare): story scene thumbnails in a real browser, on the
// harness tests/story-player/history-harness/index.html served by a throwaway Vite server (port
// 5353 + the local testPortOffset, ATLAS_STORY_HISTORY_PORT). The thumbnail route is answered here (`page.route`).
//
// - The Versions tab: an expanded story entry shows its four route scenes as pictures, in route
//   order, each asked for exactly its revision, its scene and no-store; never more than two at
//   once.
// - Compare: the Visual tab pairs the two revisions' scenes by key, left the older and right the
//   newer; the added, removed and changed rows carry their badge and mark, the side a scene is
//   missing from says so, and J/K stepping finds the changed rows in order.
// - Fallback: a 503 (no render service) shows each scene's sketch card; a restricted scene's
//   placeholder PNG is shown as the picture it is.
// - Loading: a render still running shows the skeleton.
// - DG-387: a click or Enter on a changed pair opens both versions at full size (960 wide), side
//   by side or overlaid with a draggable divider; J and K step through the changed scenes inside
//   it, Escape returns to the pair; a restricted scene is the placeholder at full size too; every
//   sketch card says it is one (503: pictures unavailable on this deployment).
// - Round 2 (design review): titles clamp to two lines; a long story shows six scenes and "Show
//   all N scenes"; a run of unchanged compare rows folds into one row (J/K step only the changed
//   ones); the current row's tiles get the thicker outline and no ring; the 503 sketch is the
//   map's band scaled whole into the tile; "changed" is amber, apart from added green and removed
//   red, in a story and a diagram compare, light and dark, each badge's text at 4.5:1 or more.
// - No page or console error. ATLAS_STORY_HISTORY_SHOTS=<dir> saves the review set (light and
//   dark, 1440 and 390 wide).
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_HISTORY_PORT ?? testPort(5353));
const shots = process.env.ATLAS_STORY_HISTORY_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });

const DOC = "33333333-3333-4333-8333-333333333333";
const HISTORY_REV = "44444444-4444-4444-8444-444444444444";
const BEFORE_REV = "11111111-1111-4111-8111-111111111111";
const AFTER_REV = "22222222-2222-4222-8222-222222222222";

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
    entries: ["tests/story-player/history-harness/index.html"],
    // Reached only through lazy imports: found late, they re-optimise and reload a page mid-load.
    include: ["@elabs-ai/components-ui/lib/cn", "modern-screenshot"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/story-player/history-harness/index.html`;
const browser = await chromium.launch();
let failed = false;

/** A PNG naming the scene and revision, drawn in the page (no image files in the repo). */
async function pictureFor(page, label, hue) {
  const data = await page.evaluate(
    ([text, h]) => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 270;
      const g = canvas.getContext("2d");
      g.fillStyle = `hsl(${h} 45% 40%)`;
      g.fillRect(0, 0, 480, 270);
      g.fillStyle = "#fff";
      g.font = "bold 28px sans-serif";
      g.fillText(text, 24, 140);
      return canvas.toDataURL("image/png").split(",")[1];
    },
    [label, hue],
  );
  return Buffer.from(data, "base64");
}

/**
 * Answers the thumbnail route. `mode`: "picture" (a PNG per scene), "503" (no render service),
 * "hang" (never answers), or a function `(scene, revision) => "picture" | "placeholder" | status`
 * (an HTTP failure: 503 is no render service, any other a failed render).
 */
async function stubThumbnails(page, mode) {
  const asked = [];
  let running = 0;
  let peak = 0;
  await page.route("**/api/v1/stories/*/thumbnail*", async (route) => {
    const url = new URL(route.request().url());
    const scene = url.searchParams.get("scene");
    const revision = url.searchParams.get("revision");
    asked.push({
      path: url.pathname,
      scene,
      revision,
      width: url.searchParams.get("width"),
    });
    running += 1;
    peak = Math.max(peak, running);
    const answer = typeof mode === "function" ? mode(scene, revision) : mode;
    if (answer === "hang") return; // never settles: the tile keeps its skeleton
    // A render takes a moment, so the queue's cap is visible.
    await new Promise((resolve) => setTimeout(resolve, 60));
    running -= 1;
    if (typeof answer === "number")
      return route.fulfill({
        status: answer,
        contentType: "application/json",
        body: '{"error":"render-unavailable"}',
      });
    const label =
      answer === "placeholder"
        ? "Content unavailable"
        : `${scene} @ ${revision.slice(0, 4)}`;
    let body;
    try {
      body = await pictureFor(
        page,
        label,
        answer === "placeholder" ? 0 : revision.startsWith("1") ? 210 : 140,
      );
    } catch (error) {
      // A check that closed its page while this render was in flight: nothing to answer.
      if (page.isClosed()) return;
      throw error;
    }
    return route.fulfill({
      status: 200,
      contentType: "image/png",
      headers: { "Cache-Control": "no-store" },
      body,
    });
  });
  return { asked, peak: () => peak };
}

async function open({
  width = 1440,
  height = 900,
  view = "history",
  theme = "light",
  thumbnails = "picture",
  data = "mixed",
  current = -1,
} = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const route = await stubThumbnails(page, thumbnails);
  // DG-229: the tiles ask for the story's comments for their counts; this story has none.
  await page.route("**/api/v1/documents/*/comments*", (answer) =>
    answer.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ threads: [], truncated: false, people: [] }),
    }),
  );
  // The first load waits for Vite's cold dependency optimisation.
  await page.goto(
    `${harness}?view=${view}&theme=${theme}&data=${data}&current=${current}`,
    {
      timeout: 120_000,
    },
  );
  await page.waitForSelector("html[data-harness=ready]");
  return { page, errors, context, route };
}

async function check(name, run) {
  try {
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed = true;
    console.log(`not ok - ${name}\n  ${error?.stack ?? error}`);
  }
}

const tiles = (scope) =>
  scope
    .locator('[data-slot="story-scene-tile"]')
    .evaluateAll((nodes) =>
      nodes.map((n) => [n.dataset.scene, n.dataset.thumbnail]),
    );
/** Waits until no tile is still loading. */
const settled = (page) =>
  page.waitForFunction(
    () =>
      document.querySelectorAll('[data-slot="story-scene-tile"]').length > 0 &&
      !document.querySelector(
        '[data-slot="story-scene-tile"][data-thumbnail="loading"]',
      ),
  );
/** Scrolls every tile into view once (they load lazily). */
async function scrollThrough(page) {
  const count = await page.locator('[data-slot="story-scene-tile"]').count();
  for (let i = 0; i < count; i += 1)
    await page
      .locator('[data-slot="story-scene-tile"]')
      .nth(i)
      .scrollIntoViewIfNeeded();
}
const shot = async (page, name) => {
  if (!shots) return;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};

const TITLES = [
  "1. A minimal mixed story",
  "2. The architecture",
  "3. The live app",
  "4. Thank you",
];

/** Opens every folded run of unchanged scenes in the compare. */
async function openFolds(page) {
  const closed = page.locator(
    '[data-slot="story-scene-fold"] button[aria-expanded="false"]',
  );
  while ((await closed.count()) > 0) await closed.first().click();
}

/** What has focus: the toggle named `name`, or the tag that has it instead. */
const focused = (page) =>
  page.evaluate(() =>
    document.activeElement?.tagName === "BUTTON"
      ? document.activeElement.textContent.trim()
      : document.activeElement?.tagName,
  );

/** Each title wraps to at most two lines and is never cut off sideways. */
const titleFits = (scope) =>
  scope.locator('[data-slot="story-scene-title"]').evaluateAll((nodes) =>
    nodes.map((n) => ({
      text: n.textContent,
      clamp: getComputedStyle(n).webkitLineClamp,
      cut: n.scrollWidth > n.clientWidth + 1,
    })),
  );

/** Each sketch's band lies wholly inside its tile's picture box. */
const sketchesFit = (scope) =>
  scope.locator('[data-slot="story-scene-sketch"]').evaluateAll((nodes) =>
    nodes.map((n) => {
      const box = n.getBoundingClientRect();
      const band = n
        .querySelector('[data-slot="story-scene-sketch-band"]')
        ?.getBoundingClientRect();
      return band
        ? band.left >= box.left - 1 &&
            band.right <= box.right + 1 &&
            band.top >= box.top - 1 &&
            band.bottom <= box.bottom + 1 &&
            band.width >= box.width - 2
        : false;
    }),
  );

/** A colour as sRGB bytes, through a canvas (the theme speaks oklch). */
const RGB = `(color) => {
  const g = document.createElement("canvas").getContext("2d");
  g.fillStyle = color;
  g.fillRect(0, 0, 1, 1);
  return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
}`;
/**
 * The outline colour of the first `data-compare-mark=<change>`, and the fill and ink of its badge
 * (`badge` is a selector with `{change}` in it).
 */
const markColours = (page, badge) =>
  page.evaluate(
    ([rgbSource, badgeSelector]) => {
      const rgb = (0, eval)(rgbSource);
      const out = {};
      for (const change of ["added", "changed", "removed"]) {
        const marked = document.querySelector(`[data-compare-mark=${change}]`);
        const label = document.querySelector(
          badgeSelector.replaceAll("{change}", change),
        );
        out[change] = {
          outline: marked ? rgb(getComputedStyle(marked).outlineColor) : null,
          fill: label ? rgb(getComputedStyle(label).backgroundColor) : null,
          ink: label ? rgb(getComputedStyle(label).color) : null,
        };
      }
      return out;
    },
    [RGB, badge],
  );
function contrast(a, b) {
  const lum = ([r, g, bl]) => {
    const c = [r, g, bl].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

await check(
  "the Versions tab shows a story revision's scenes as pictures, in route order",
  async () => {
    const { page, errors, context, route } = await open();
    await page.waitForSelector(
      '[data-slot="story-revision-scenes"][data-status="ready"]',
    );
    await scrollThrough(page);
    await settled(page);
    const region = page.locator('[data-slot="story-revision-scenes"]');
    assert.deepEqual(await tiles(region), [
      ["s-open", "picture"],
      ["sc-arch", "picture"],
      ["sc-demo", "picture"],
      ["s-end", "picture"],
    ]);
    assert.deepEqual(
      await region.locator('[data-slot="story-scene-title"]').allTextContents(),
      TITLES,
    );
    // Each picture is exactly this revision's scene, asked once, never more than two at once.
    assert.deepEqual(
      route.asked.map((a) => [a.path, a.scene, a.revision, a.width]).sort(),
      ["s-open", "sc-arch", "sc-demo", "s-end"]
        .map((s) => [`/api/v1/stories/${DOC}/thumbnail`, s, HISTORY_REV, "320"])
        .sort(),
    );
    assert.ok(route.peak() <= 2, `at most two at once, saw ${route.peak()}`);
    const sources = await region
      .locator('[data-slot="story-scene-picture"]')
      .evaluateAll((imgs) => imgs.map((i) => [i.src, i.naturalWidth]));
    assert.equal(sources.length, 4);
    for (const [src, natural] of sources) {
      assert.ok(src.startsWith("blob:"), src);
      assert.ok(natural > 0, "the picture decoded");
    }
    // Four scenes: all shown, no "Show all".
    assert.equal(
      await page.locator('[data-slot="story-scenes-show-all"]').count(),
      0,
    );
    // The expanded entry keeps its author's avatar.
    assert.ok(
      await page.locator('[data-slot="person-avatar"]').first().isVisible(),
      "the author keeps the shared avatar",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a scene title wraps to two lines, clamped, never cut off sideways",
  async () => {
    for (const data of ["mixed", "long"]) {
      const { page, errors, context } = await open({ data });
      await page.waitForSelector(
        '[data-slot="story-revision-scenes"][data-status="ready"]',
      );
      const fits = await titleFits(
        page.locator('[data-slot="story-revision-scenes"]'),
      );
      assert.ok(fits.length >= 4);
      for (const title of fits) {
        assert.equal(title.clamp, "2", `${title.text} is clamped to two lines`);
        assert.equal(title.cut, false, `${title.text} is not cut sideways`);
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  },
);

await check(
  "a long story shows six scenes, then Show all N scenes; the entry's actions stay in view",
  async () => {
    for (const [data, total] of [
      ["long", 8],
      ["many", 30],
    ]) {
      const { page, errors, context, route } = await open({
        data,
        width: 390,
        height: 844,
      });
      await page.waitForSelector(
        '[data-slot="story-revision-scenes"][data-status="ready"]',
      );
      const region = page.locator('[data-slot="story-revision-scenes"]');
      assert.equal(
        await region.locator('[data-slot="story-scene-tile"]').count(),
        6,
      );
      const more = page.locator('[data-slot="story-scenes-show-all"]');
      assert.equal(await more.innerText(), `Show all (${total})`);
      assert.equal(await more.getAttribute("aria-expanded"), "false");
      // The change rows and the actions are reachable without scrolling past every tile.
      const actions = await page
        .locator('[data-slot="history-entry-actions"]')
        .boundingBox();
      assert.ok(
        actions && actions.y + actions.height <= 844,
        `actions at ${actions?.y} within the first screen`,
      );
      await page.waitForTimeout(300);
      assert.ok(route.asked.length <= 6, "no picture for a scene not shown");
      await more.click();
      assert.equal(
        await region.locator('[data-slot="story-scene-tile"]').count(),
        total,
      );
      // The same button stays, now to take the list back; focus stays on it.
      assert.equal(await more.innerText(), "Show fewer");
      assert.equal(await more.getAttribute("aria-expanded"), "true");
      assert.equal(await focused(page), "Show fewer");
      assert.deepEqual((await tiles(region)).map(([key]) => key).slice(0, 4), [
        "s-open",
        "sc-arch",
        "sc-demo",
        "sc-x1",
      ]);
      // Cards in one row end together, whatever their titles' length.
      const bottoms = await region
        .locator('[data-slot="story-scene-tile"]')
        .evaluateAll((nodes) =>
          nodes.map((n) => {
            const box = n.getBoundingClientRect();
            return [Math.round(box.top), Math.round(box.bottom)];
          }),
        );
      for (let i = 0; i + 1 < bottoms.length; i += 2)
        assert.deepEqual(bottoms[i], bottoms[i + 1], `row ${i / 2 + 1}`);
      await more.click();
      assert.equal(
        await region.locator('[data-slot="story-scene-tile"]').count(),
        6,
      );
      assert.equal(await more.innerText(), `Show all (${total})`);
      assert.equal(await more.getAttribute("aria-expanded"), "false");
      assert.equal(await focused(page), `Show all (${total})`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  },
);

await check(
  "compare pairs the scenes by key: older left, newer right, changes marked, unchanged runs folded",
  async () => {
    const { page, errors, context, route } = await open({ view: "compare" });
    await page.waitForSelector('[data-slot="story-compare-scenes"]');
    // A single unchanged scene shows as it is: nothing to fold here.
    const folded = await page
      .locator('[data-slot="story-compare-scenes"] > ol > li')
      .evaluateAll((nodes) =>
        nodes.map((n) =>
          n.dataset.slot === "story-scene-fold"
            ? ["fold", n.dataset.scenes, n.innerText.trim()]
            : [n.dataset.change, n.dataset.scene],
        ),
      );
    assert.deepEqual(folded, [
      ["none", "s-open"],
      ["added", "sc-detail"],
      ["none", "sc-arch"],
      ["removed", "sc-demo"],
      ["changed", "s-end"],
    ]);
    await scrollThrough(page);
    await settled(page);
    const rows = await page
      .locator('[data-slot="story-scene-pair"]')
      .evaluateAll((nodes) =>
        nodes.map((row) => {
          const cells = [...row.querySelector(".grid").children];
          const side = (cell) =>
            cell.dataset.slot === "story-scene-tile"
              ? [cell.dataset.scene, cell.dataset.compareMark ?? null]
              : cell.dataset.slot;
          return [
            row.dataset.scene,
            row.dataset.change,
            row.querySelector('[data-slot="story-scene-change"]')
              ?.textContent ?? null,
            side(cells[0]),
            side(cells[1]),
          ];
        }),
      );
    assert.deepEqual(rows, [
      ["s-open", "none", null, ["s-open", null], ["s-open", null]],
      [
        "sc-detail",
        "added",
        "Added",
        "story-scene-absent",
        ["sc-detail", "added"],
      ],
      ["sc-arch", "none", null, ["sc-arch", null], ["sc-arch", null]],
      [
        "sc-demo",
        "removed",
        "Removed",
        ["sc-demo", "removed"],
        "story-scene-absent",
      ],
      [
        "s-end",
        "changed",
        "Changed",
        ["s-end", "changed"],
        ["s-end", "changed"],
      ],
    ]);
    // Left is the older revision's picture, right the newer's.
    const asked = new Set(route.asked.map((a) => `${a.revision}:${a.scene}`));
    for (const key of ["s-open", "sc-arch", "sc-demo", "s-end"])
      assert.ok(asked.has(`${BEFORE_REV}:${key}`), `older ${key}`);
    for (const key of ["s-open", "sc-detail", "sc-arch", "s-end"])
      assert.ok(asked.has(`${AFTER_REV}:${key}`), `newer ${key}`);
    assert.ok(!asked.has(`${AFTER_REV}:sc-demo`));
    assert.ok(!asked.has(`${BEFORE_REV}:sc-detail`));
    assert.ok(route.peak() <= 2, `at most two at once, saw ${route.peak()}`);
    // J and K step through the changed rows only, in order.
    assert.deepEqual(
      await page
        .locator("[data-change-item]")
        .evaluateAll((nodes) => nodes.map((n) => n.dataset.scene)),
      ["sc-detail", "sc-demo", "s-end"],
    );
    assert.equal(
      await page
        .locator('[data-slot="story-scene-absent"]')
        .first()
        .innerText(),
      "Not in this version",
    );
    assert.deepEqual(errors, []);
    await context.close();

    // A longer story: a run of three unchanged scenes is one row, asked for no picture until
    // opened; its button stays at the run's top to fold it again, and keeps focus.
    const long = await open({ view: "compare", data: "long" });
    await long.page.waitForSelector('[data-slot="story-compare-scenes"]');
    const order = () =>
      long.page
        .locator('[data-slot="story-compare-scenes"] > ol > li')
        .evaluateAll((nodes) =>
          nodes.map((n) =>
            n.dataset.slot === "story-scene-fold"
              ? `fold ${n.dataset.scenes}`
              : n.dataset.scene,
          ),
        );
    assert.deepEqual(await order(), [
      "s-open",
      "sc-detail",
      "sc-arch",
      "sc-demo",
      "fold sc-x1 sc-x2 sc-x3",
      "sc-x4",
      "s-end",
    ]);
    const fold = long.page.locator('[data-slot="story-scene-fold"] button');
    assert.equal(await fold.innerText(), "3 unchanged scenes");
    assert.equal(await fold.getAttribute("aria-expanded"), "false");
    assert.equal(await fold.locator("svg").count(), 1, "a chevron");
    await scrollThrough(long.page);
    await settled(long.page);
    assert.ok(
      !long.route.asked.some((a) => /^sc-x[123]$/.test(a.scene)),
      "a folded scene's pictures are not asked for",
    );
    await fold.click();
    assert.deepEqual(await order(), [
      "s-open",
      "sc-detail",
      "sc-arch",
      "sc-demo",
      "fold sc-x1 sc-x2 sc-x3",
      "sc-x1",
      "sc-x2",
      "sc-x3",
      "sc-x4",
      "s-end",
    ]);
    assert.equal(await fold.innerText(), "Hide 3 unchanged scenes");
    assert.equal(await fold.getAttribute("aria-expanded"), "true");
    assert.equal(await focused(long.page), "Hide 3 unchanged scenes");
    await fold.click();
    assert.equal(await fold.innerText(), "3 unchanged scenes");
    assert.equal(await fold.getAttribute("aria-expanded"), "false");
    assert.equal(await focused(long.page), "3 unchanged scenes");
    assert.equal(
      await long.page
        .locator(
          '[data-slot="story-scene-pair"][data-scene^="sc-x"][data-change="none"]',
        )
        .count(),
      0,
    );
    assert.deepEqual(
      await long.page
        .locator("[data-change-item]")
        .evaluateAll((nodes) => nodes.map((n) => n.dataset.scene)),
      ["sc-detail", "sc-demo", "sc-x4", "s-end"],
    );
    assert.deepEqual(long.errors, []);
    await long.context.close();
  },
);

await check(
  "the current row's tiles get the thicker outline, with no second frame around the row",
  async () => {
    const { page, errors, context } = await open({
      view: "compare",
      current: 2,
    });
    await page.waitForSelector('[data-slot="story-compare-scenes"]');
    await openFolds(page);
    const widths = await page
      .locator("[data-compare-mark]")
      .evaluateAll((nodes) =>
        nodes.map((n) => [
          n.dataset.scene,
          n.hasAttribute("data-compare-current"),
          getComputedStyle(n).outlineWidth,
        ]),
      );
    assert.deepEqual(widths, [
      ["sc-detail", false, "2px"],
      ["sc-demo", false, "2px"],
      ["s-end", true, "4px"],
      ["s-end", true, "4px"],
    ]);
    const row = page.locator(
      '[data-slot="story-scene-pair"][data-current="true"]',
    );
    assert.equal(await row.getAttribute("data-scene"), "s-end");
    assert.equal(
      await row.evaluate((n) => getComputedStyle(n).boxShadow),
      "none",
      "no ring frame around the current row",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a marked flow's drawn line takes the mark's colour, thin and alone, in light and dark",
  async () => {
    for (const theme of ["light", "dark"]) {
      const { page, errors, context } = await open({
        view: "diagram",
        theme,
        current: 1,
      });
      await page.waitForSelector(
        '[data-slot="preview-frame"] .react-flow__edge[data-compare-mark]',
        { timeout: 60_000 },
      );
      await page.waitForTimeout(500);
      const seen = await page.evaluate((rgbSource) => {
        const rgb = (0, eval)(rgbSource);
        const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
        const out = {};
        for (const [change, token] of [
          ["added", "success"],
          ["changed", "warning"],
          ["removed", "destructive"],
        ]) {
          const edge = document.querySelector(
            `.react-flow__edge[data-compare-mark=${change}]`,
          );
          const line = edge?.querySelector("path.react-flow__edge-path");
          const style = line ? getComputedStyle(line) : null;
          const colourOf = (token) => {
            const probe = document.createElement("span");
            probe.style.color = `var(--${token})`;
            document.body.append(probe);
            const value = rgb(getComputedStyle(probe).color);
            probe.remove();
            return value;
          };
          // The hidden focus layers keep --foreground and --ring; the hit area stays invisible.
          const layers = edge
            ? [
                ["flow-edge-focus-contour", "foreground"],
                ["flow-edge-focus-ring", "ring"],
              ].map(([slot, token]) => ({
                slot,
                kept:
                  distance(
                    rgb(
                      getComputedStyle(
                        edge.querySelector(`[data-slot="${slot}"]`),
                      ).stroke,
                    ),
                    colourOf(token),
                  ) < 4,
              }))
            : [];
          const hit = edge?.querySelector(".react-flow__edge-interaction");
          const want = colourOf(token);
          out[change] = {
            id: edge?.getAttribute("data-id") ?? null,
            stroke: style ? rgb(style.stroke) : null,
            width: style ? Number.parseFloat(style.strokeWidth) : null,
            want,
            layers,
            hitOpacity: hit ? getComputedStyle(hit).strokeOpacity : null,
          };
        }
        return out;
      }, RGB);
      for (const [change, got] of Object.entries(seen)) {
        assert.ok(got.stroke, `${theme}: a marked ${change} flow is drawn`);
        assert.ok(
          distance(got.stroke, got.want) < 4,
          `${theme}: ${change} flow ${got.id} stroke ${got.stroke} is the token ${got.want}`,
        );
        assert.ok(got.width <= 3, `${theme}: ${change} line stays thin`);
        // The hidden focus layers and the hit area keep their own paint.
        for (const layer of got.layers)
          assert.ok(
            layer.kept,
            `${theme}: ${change} ${layer.slot} keeps its paint`,
          );
        assert.equal(
          got.hitOpacity,
          "0",
          `${theme}: ${change} hit area invisible`,
        );
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  },
);

await check(
  "changed is amber, apart from added green and removed red, in story and diagram compare, light and dark",
  async () => {
    for (const theme of ["light", "dark"]) {
      const story = await open({ view: "compare", theme });
      await story.page.waitForSelector('[data-slot="story-compare-scenes"]');
      const tile = await markColours(
        story.page,
        '[data-slot="story-scene-pair"][data-change={change}] [data-slot="story-scene-change"]',
      );
      const diagram = await open({ view: "diagram", theme, current: 1 });
      await diagram.page.waitForSelector(
        '[data-slot="preview-frame"] [data-compare-mark=changed]',
        { timeout: 60_000 },
      );
      const drawn = await markColours(
        diagram.page,
        '[data-slot="compare-visual"] li[data-change={change}] > *',
      );
      const ring = await diagram.page.evaluate((rgbSource) => {
        const rgb = (0, eval)(rgbSource);
        const li = document.querySelector(
          '[data-slot="compare-visual"] li[data-current="true"]',
        );
        const probe = document.createElement("span");
        probe.className = "text-foreground";
        document.body.append(probe);
        const foreground = rgb(getComputedStyle(probe).color);
        probe.remove();
        // Tailwind composes five shadow layers; the drawn ones have a spread.
        const layers = getComputedStyle(li)
          .boxShadow.split(/,(?![^(]*\))/)
          .map((layer) => ({
            color: layer.match(/^\s*(\S+\([^)]*\))/)?.[1],
            spread: Number(layer.match(/(-?[\d.]+)px\s*$/)?.[1] ?? 0),
          }))
          .filter((layer) => layer.spread > 0)
          .sort((x, y) => x.spread - y.spread);
        return {
          layers: layers.length,
          ring: layers.length ? rgb(layers.at(-1).color) : null,
          foreground,
        };
      }, RGB);
      assert.equal(ring.layers, 2, `${theme}: a ring outside its offset`);
      assert.ok(
        distance(ring.ring, ring.foreground) < 4,
        `${theme}: legend ring ${ring.ring} is the foreground ${ring.foreground}`,
      );
      for (const [where, colours] of [
        ["story", tile],
        ["diagram", drawn],
      ]) {
        const { added, changed, removed } = colours;
        for (const [name, value] of Object.entries(colours))
          for (const key of ["outline", "fill", "ink"])
            assert.ok(value[key], `${where} ${theme}: ${name} ${key} drawn`);
        assert.ok(
          distance(changed.outline, added.outline) > 60,
          `${where} ${theme}: changed outline ${changed.outline} apart from added ${added.outline}`,
        );
        assert.ok(
          distance(changed.outline, removed.outline) > 60,
          `${where} ${theme}: changed outline apart from removed`,
        );
        assert.ok(
          distance(changed.fill, added.fill) > 60,
          `${where} ${theme}: changed badge ${changed.fill} apart from added ${added.fill}`,
        );
        // Amber: red and green high, blue low.
        const [r, g, b] = changed.outline;
        assert.ok(r > 150 && g > 90 && b < r - 60, `amber: ${changed.outline}`);
        for (const [name, value] of Object.entries(colours))
          assert.ok(
            contrast(value.ink, value.fill) >= 4.5,
            `${where} ${theme}: ${name} badge text contrast ${contrast(value.ink, value.fill).toFixed(2)}`,
          );
      }
      assert.deepEqual(story.errors, []);
      assert.deepEqual(diagram.errors, []);
      await story.context.close();
      await diagram.context.close();
    }
  },
);

await check(
  "a 503 shows each scene's sketch card, whole in its tile; a restricted scene shows the server's placeholder",
  async () => {
    const { page, errors, context } = await open({ thumbnails: 503 });
    await page.waitForSelector(
      '[data-slot="story-revision-scenes"][data-status="ready"]',
    );
    await scrollThrough(page);
    await settled(page);
    const region = page.locator('[data-slot="story-revision-scenes"]');
    assert.deepEqual(await tiles(region), [
      ["s-open", "sketch"],
      ["sc-arch", "sketch"],
      ["sc-demo", "sketch"],
      ["s-end", "sketch"],
    ]);
    assert.equal(await region.locator("img").count(), 0);
    assert.deepEqual(
      await region.locator('[data-slot="story-scene-title"]').allTextContents(),
      TITLES,
    );
    // The map's 292×134 band, scaled whole into the 16:9 picture box (not cut at its edge).
    assert.deepEqual(await sketchesFit(region), [true, true, true, true]);
    // The 503 is the service's own answer, so the console's network line is expected; nothing
    // else may fail.
    assert.deepEqual(
      errors.filter((e) => !e.includes("503")),
      [],
    );
    await context.close();

    const compare = await open({ view: "compare", thumbnails: 503 });
    await compare.page.waitForSelector('[data-slot="story-compare-scenes"]');
    await openFolds(compare.page);
    await scrollThrough(compare.page);
    await settled(compare.page);
    const fits = await sketchesFit(compare.page.locator("body"));
    assert.equal(fits.length, 8);
    assert.ok(fits.every(Boolean), "every compare sketch whole");
    await compare.context.close();

    const restricted = await open({
      thumbnails: (scene) => (scene === "sc-arch" ? "placeholder" : "picture"),
    });
    await restricted.page.waitForSelector(
      '[data-slot="story-revision-scenes"][data-status="ready"]',
    );
    await scrollThrough(restricted.page);
    await settled(restricted.page);
    assert.deepEqual(
      await tiles(
        restricted.page.locator('[data-slot="story-revision-scenes"]'),
      ),
      [
        ["s-open", "picture"],
        ["sc-arch", "picture"],
        ["sc-demo", "picture"],
        ["s-end", "picture"],
      ],
    );
    assert.deepEqual(restricted.errors, []);
    await restricted.context.close();
  },
);

const lightbox = (page) => page.locator('[data-slot="scene-lightbox"]');
/** The full-size view's state: its scene, layout, position line and each side. */
const lightboxState = (page) =>
  lightbox(page).evaluate((box) => ({
    scene: box.dataset.scene,
    layout: box.dataset.layout,
    position: box.querySelector('[data-slot="scene-lightbox-position"]')
      ?.textContent,
    sides: [...box.querySelectorAll('[data-slot="scene-lightbox-side"]')].map(
      (side) => {
        const picture = side.querySelector(
          '[data-slot="scene-lightbox-picture"]',
        );
        return picture
          ? [picture.dataset.scene, picture.dataset.thumbnail]
          : side.querySelector('[data-slot="scene-lightbox-absent"]')
            ? "absent"
            : null;
      },
    ),
  }));
const lightboxSettled = (page) =>
  page.waitForFunction(
    () =>
      !document.querySelector(
        '[data-slot="scene-lightbox"] [data-thumbnail="loading"]',
      ),
  );

await check(
  "DG-387: a click or Enter on a changed scene opens both versions at full size; J and K step inside; Escape returns to the pair",
  async () => {
    const { page, errors, context, route } = await open({ view: "compare" });
    await page.waitForSelector('[data-slot="story-compare-scenes"]');
    await scrollThrough(page);
    await settled(page);
    const tileWidth = await page
      .locator('[data-slot="story-scene-pair"][data-scene="s-end"] img')
      .first()
      .evaluate((img) => img.getBoundingClientRect().width);

    await page
      .locator('[data-slot="story-scene-pair"][data-scene="s-end"]')
      .click();
    await lightbox(page).waitFor();
    await lightboxSettled(page);
    assert.deepEqual(await lightboxState(page), {
      scene: "s-end",
      layout: "side",
      position:
        "Changed scene 3 of 3. J and K step through the changed scenes.",
      sides: [
        ["s-end", "picture"],
        ["s-end", "picture"],
      ],
    });
    assert.match(
      (await lightbox(page).locator("h2").textContent()) ?? "",
      /^Changed: /,
    );
    // Each version is the thumbnail service's largest picture of exactly its revision.
    const full = route.asked.filter(
      (a) => a.scene === "s-end" && a.width === "960",
    );
    assert.deepEqual(full.map((a) => a.revision).sort(), [
      BEFORE_REV,
      AFTER_REV,
    ]);
    // Full size: each picture is larger than its tile and fills its half of the view, its
    // whole width or its whole height (the frame keeps 16:9).
    const frames = await lightbox(page)
      .locator('[data-slot="scene-lightbox-picture"]')
      .evaluateAll((nodes) =>
        nodes.map((n) => {
          const own = n.getBoundingClientRect();
          const box = n.parentElement.getBoundingClientRect();
          return {
            width: own.width,
            fills:
              Math.abs(own.width - box.width) < 2 ||
              Math.abs(own.height - box.height) < 2,
          };
        }),
      );
    assert.equal(frames.length, 2);
    assert.ok(
      frames.every((f) => f.fills && f.width > tileWidth * 1.25),
      `frames ${JSON.stringify(frames)}, tile ${tileWidth}px`,
    );
    await shot(page, "lightbox-side-light-1440");

    // The switch lays the right version over the left one, split by a divider.
    await lightbox(page).getByRole("radio", { name: "Overlay" }).click();
    assert.equal((await lightboxState(page)).layout, "overlay");
    const divider = lightbox(page).getByRole("slider", {
      name: "Divider between the two versions",
    });
    assert.equal(await divider.getAttribute("aria-valuenow"), "50");
    await divider.focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await divider.getAttribute("aria-valuenow"), "52");
    const frame = await lightbox(page)
      .locator('[data-slot="scene-lightbox-overlay"]')
      .boundingBox();
    await page.mouse.move(frame.x + frame.width * 0.5, frame.y + 20);
    await page.mouse.down();
    await page.mouse.move(frame.x + frame.width * 0.25, frame.y + 20, {
      steps: 4,
    });
    await page.mouse.up();
    const at = Number(await divider.getAttribute("aria-valuenow"));
    assert.ok(Math.abs(at - 25) <= 1, `divider at ${at}`);
    const clip = await lightbox(page)
      .locator('[data-slot="scene-lightbox-overlay-right"]')
      .evaluate((n) => n.style.clipPath);
    assert.match(clip, /^inset\(0(px)? 0(px)? 0(px)? 2[45]/);
    assert.equal(
      await lightbox(page)
        .locator('[data-slot="scene-lightbox-overlay"] img')
        .count(),
      2,
    );
    await shot(page, "lightbox-overlay-light-1440");

    // K steps back to the removed scene: one version only, so side by side, the switch's
    // Overlay off, the missing side saying so.
    await page.keyboard.press("k");
    await lightboxSettled(page);
    assert.deepEqual(await lightboxState(page), {
      scene: "sc-demo",
      layout: "side",
      position:
        "Changed scene 2 of 3. J and K step through the changed scenes.",
      sides: [["sc-demo", "picture"], "absent"],
    });
    assert.equal(
      await lightbox(page).getByRole("radio", { name: "Overlay" }).isDisabled(),
      true,
    );
    await page.keyboard.press("k");
    assert.equal((await lightboxState(page)).scene, "sc-detail");
    assert.deepEqual((await lightboxState(page)).sides[0], "absent");
    // The first changed scene is the end: K stays.
    await page.keyboard.press("k");
    assert.equal((await lightboxState(page)).scene, "sc-detail");
    await page.keyboard.press("j");
    assert.equal((await lightboxState(page)).scene, "sc-demo");
    await shot(page, "lightbox-removed-light-1440");

    // Escape returns to the pair the view showed last, which is now the review's current row.
    await page.keyboard.press("Escape");
    await lightbox(page).waitFor({ state: "detached" });
    const focused = await page.evaluate(() => [
      document.activeElement?.dataset.slot,
      document.activeElement?.dataset.scene,
      document.activeElement?.dataset.current,
    ]);
    assert.deepEqual(focused, ["story-scene-pair", "sc-demo", "true"]);
    // Enter on that pair opens it again.
    await page.keyboard.press("Enter");
    await lightbox(page).waitFor();
    assert.equal((await lightboxState(page)).scene, "sc-demo");
    await page.keyboard.press("Escape");
    await lightbox(page).waitFor({ state: "detached" });
    // An unchanged pair opens nothing.
    await page
      .locator('[data-slot="story-scene-pair"][data-scene="sc-arch"]')
      .click();
    await page.waitForTimeout(200);
    assert.equal(await lightbox(page).count(), 0);
    assert.deepEqual(errors, []);
    await context.close();

    // Phone width: the two versions stack, each still whole.
    const phone = await open({ view: "compare", width: 390, height: 844 });
    await phone.page.waitForSelector('[data-slot="story-compare-scenes"]');
    await phone.page
      .locator('[data-slot="story-scene-pair"][data-scene="s-end"]')
      .click();
    await lightbox(phone.page).waitFor();
    await lightboxSettled(phone.page);
    const boxes = await lightbox(phone.page)
      .locator('[data-slot="scene-lightbox-picture"]')
      .evaluateAll((nodes) =>
        nodes.map((n) => {
          const r = n.getBoundingClientRect();
          return [Math.round(r.top), Math.round(r.bottom), r.width > 200];
        }),
      );
    assert.equal(boxes.length, 2);
    assert.ok(boxes[0][1] <= boxes[1][0], JSON.stringify(boxes));
    assert.ok(
      boxes.every(([, , wide]) => wide),
      JSON.stringify(boxes),
    );
    await shot(phone.page, "lightbox-side-light-390");
    assert.deepEqual(phone.errors, []);
    await phone.context.close();
  },
);

await check(
  "DG-387: a scene the reader may not read shows the server's placeholder at full size too",
  async () => {
    const { page, errors, context, route } = await open({
      view: "compare",
      thumbnails: (scene) => (scene === "s-end" ? "placeholder" : "picture"),
    });
    await page.waitForSelector('[data-slot="story-compare-scenes"]');
    await page
      .locator('[data-slot="story-scene-pair"][data-scene="s-end"]')
      .click();
    await lightbox(page).waitFor();
    await lightboxSettled(page);
    assert.deepEqual((await lightboxState(page)).sides, [
      ["s-end", "picture"],
      ["s-end", "picture"],
    ]);
    assert.equal(
      route.asked.filter((a) => a.scene === "s-end" && a.width === "960")
        .length,
      2,
    );
    assert.equal(
      await lightbox(page)
        .locator('[data-slot="story-scene-sketch-note"]')
        .count(),
      0,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "DG-387: without pictures every sketch card says so, in the tiles and at full size",
  async () => {
    const { page, errors, context } = await open({
      view: "compare",
      thumbnails: 503,
    });
    await page.waitForSelector('[data-slot="story-compare-scenes"]');
    await openFolds(page);
    await scrollThrough(page);
    await settled(page);
    const notes = await page
      .locator('[data-slot="story-scene-tile"]')
      .evaluateAll((nodes) =>
        nodes.map(
          (n) =>
            n.querySelector('[data-slot="story-scene-sketch-note"]')
              ?.textContent ?? null,
        ),
      );
    assert.equal(notes.length, 8);
    assert.ok(
      notes.every(
        (note) =>
          note === "Sketch: pictures are unavailable on this deployment",
      ),
      JSON.stringify(notes),
    );
    await page
      .locator('[data-slot="story-scene-pair"][data-scene="s-end"]')
      .click();
    await lightbox(page).waitFor();
    await lightboxSettled(page);
    assert.deepEqual((await lightboxState(page)).sides, [
      ["s-end", "sketch"],
      ["s-end", "sketch"],
    ]);
    assert.deepEqual(
      await lightbox(page)
        .locator('[data-slot="story-scene-sketch-note"]')
        .allTextContents(),
      [
        "Sketch: pictures are unavailable on this deployment",
        "Sketch: pictures are unavailable on this deployment",
      ],
    );
    await shot(page, "lightbox-sketch-light-1440");
    assert.deepEqual(
      errors.filter((e) => !e.includes("503")),
      [],
    );
    await context.close();

    // Any other failure is this one scene's, and says that instead.
    const one = await open({
      view: "compare",
      thumbnails: (scene) => (scene === "s-end" ? 500 : "picture"),
    });
    await one.page.waitForSelector('[data-slot="story-compare-scenes"]');
    await scrollThrough(one.page);
    await settled(one.page);
    assert.deepEqual(
      await one.page
        .locator(
          '[data-slot="story-scene-pair"][data-scene="s-end"] [data-slot="story-scene-sketch-note"]',
        )
        .allTextContents(),
      [
        "Sketch: the picture of this scene could not be made",
        "Sketch: the picture of this scene could not be made",
      ],
    );
    assert.equal(
      await one.page
        .locator(
          '[data-slot="story-scene-pair"][data-scene="sc-demo"] [data-slot="story-scene-sketch-note"]',
        )
        .count(),
      0,
    );
    await one.context.close();
  },
);

await check("a render still running shows the skeleton", async () => {
  const { page, errors, context, route } = await open({ thumbnails: "hang" });
  await page.waitForSelector(
    '[data-slot="story-revision-scenes"][data-status="ready"]',
  );
  await scrollThrough(page);
  await page.waitForFunction(
    () =>
      document.querySelectorAll('[data-slot="story-scene-skeleton"]').length ===
      4,
  );
  const region = page.locator('[data-slot="story-revision-scenes"]');
  assert.deepEqual(
    (await tiles(region)).map(([, shown]) => shown),
    ["loading", "loading", "loading", "loading"],
  );
  // Two renders hang; the other two wait their turn and are never asked.
  await page.waitForTimeout(300);
  assert.equal(route.asked.length, 2);
  assert.deepEqual(errors, []);
  await context.close();
});

/** Every other scene has no render (503): pictures and sketches side by side. */
const MIX = (scene) =>
  ["sc-arch", "s-end", "sc-x2", "sc-x4", "sc-detail"].includes(scene)
    ? 503
    : "picture";

if (shots) {
  await check("review shots", async () => {
    const sets = [
      ["preview", { view: "history" }],
      ["preview-long", { view: "history", data: "long" }],
      ["preview-many", { view: "history", data: "many" }],
      ["preview-many-all", { view: "history", data: "many", all: true }],
      ["mix", { view: "history", data: "long", thumbnails: MIX }],
      ["fallback", { view: "history", thumbnails: 503 }],
      ["loading", { view: "history", thumbnails: "hang" }],
      ["compare-folded", { view: "compare" }],
      ["compare-open", { view: "compare", open: true }],
      ["compare-long", { view: "compare", data: "long" }],
      ["compare-current", { view: "compare", current: 2, open: true }],
      [
        "compare-mix",
        { view: "compare", data: "long", thumbnails: MIX, open: true },
      ],
      ["diagram-compare", { view: "diagram", current: 1 }],
    ];
    for (const theme of ["light", "dark"])
      for (const [label, width, height] of [
        ["desktop", 1440, 900],
        ["phone", 390, 844],
      ])
        for (const [name, options] of sets) {
          const { page, context } = await open({
            width,
            height,
            theme,
            ...options,
          });
          if (options.view === "diagram")
            await page.waitForSelector(
              '[data-slot="preview-frame"] [data-compare-mark]',
              { timeout: 60_000 },
            );
          else {
            await page.waitForSelector(
              '[data-slot="story-scene-tile"], [data-slot="story-scene-fold"]',
            );
            if (options.all)
              await page.locator('[data-slot="story-scenes-show-all"]').click();
            if (options.open) await openFolds(page);
            await scrollThrough(page);
            if (options.thumbnails !== "hang") await settled(page);
          }
          await page.waitForTimeout(300);
          await shot(page, `${name}-${theme}-${label}`);
          await context.close();
        }
  });
}

await browser.close();
await server.close();
if (failed) process.exitCode = 1;
