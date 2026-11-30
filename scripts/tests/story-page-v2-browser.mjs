/**
 * DG-411 the story page v2 in reading (RS-32 v2 README, reading rules 1 to 11) in a real browser.
 *
 * Over the v2 harness (tests/story-player/story-page-v2-harness/: the reader over the design
 * target's story), it proves in Chromium:
 * - every route is one row whose header and line never wrap, at 1440, 1024 and 375 wide;
 * - one accent control on the page (Play on the main route), every icon names itself in a tooltip;
 * - the Routes and Scenes tabs, kept in the address, with arrow keys between them;
 * - the find field above 5 routes or 8 scenes, its no-match line and Show all;
 * - the pager's range and its moves, arrow keys between frames, a short line without a pager;
 * - a detour toggle that opens in place, its frames unreachable while closed;
 * - a frame plays its route from that scene, `P` plays the main route, a scene card opens alone;
 * - a title still holding a template token falls back to the document name.
 *
 * In Edit (`mode=edit`, deliverable C, targets 06 to 08): a 320 inspector beside lines that keep
 * their place, no accent on the page, scene and story views, drag along and across routes, "+",
 * Add scene and new route, names edited in place, the Scenes tab's route checklist.
 *
 * Screenshots (light and dark, three widths, both tabs) go to ATLAS_EVIDENCE (default
 * .local/evidence/DG-411/). Writes nothing else; needs no database.
 *
 * Run: node scripts/tests/story-page-v2-browser.mjs
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_BOARD_PORT ?? testPort(5411));
const out = `${(
  process.env.ATLAS_EVIDENCE ??
  fileURLToPath(new URL("../../.local/evidence/DG-411/", import.meta.url))
).replace(/\/+$/, "")}/`;
await mkdir(out, { recursive: true });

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
    entries: ["tests/story-player/story-page-v2-harness/index.html"],
  },
});
await server.listen();
const base = `http://127.0.0.1:${port}/tests/story-player/story-page-v2-harness/index.html`;
const browser = await chromium.launch();
let failures = 0;

async function open({
  theme = "light",
  width = 1440,
  height = 900,
  query = "",
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text()))
      errors.push(m.text());
  });
  const params = new URLSearchParams(query);
  if (theme === "dark") params.set("theme", "dark");
  await page.goto(`${base}?${params}`, {
    waitUntil: "domcontentloaded",
    timeout: 90_000,
  });
  await page.waitForFunction(
    () => document.documentElement.dataset.harness === "ready",
    null,
    {
      timeout: 60_000,
    },
  );
  await page.evaluate(() => window.boardHarness.idle());
  await page.locator("[data-board='v2']").waitFor();
  return { page, context, errors };
}

async function check(name, run) {
  try {
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`not ok - ${name}\n  ${error?.stack ?? error}`);
  }
}

const landed = (page, node) =>
  page.waitForFunction(
    (want) => window.boardHarness.state()?.node === want,
    node,
    {
      timeout: 10_000,
    },
  );

/** Every row's header is one line and every line's frames share one top: nothing wraps. */
const layout = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-board-route]")].map((row) => {
      const tops = [...row.querySelectorAll("[data-board-cell]")].map(
        (cell) => cell.getBoundingClientRect().top,
      );
      const rh = row.querySelector(".sb-rh");
      return {
        id: row.getAttribute("data-board-route"),
        oneLine: new Set(tops.map(Math.round)).size <= 1,
        header: rh.getBoundingClientRect().height,
        cells: tops.length,
      };
    }),
  );

/** Visible accent-filled controls: the brand Button's default variant fills with the primary. */
const accents = (page) =>
  page.evaluate(() => {
    const probe = document.createElement("span");
    probe.className = "bg-primary";
    document.body.append(probe);
    const fill = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll("button, a")]
      .filter(
        (el) =>
          el.getClientRects().length &&
          getComputedStyle(el).backgroundColor === fill,
      )
      .map((el) => el.getAttribute("aria-label") ?? el.textContent);
  });

for (const theme of ["light", "dark"]) {
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [375, 812],
  ]) {
    await check(
      `${theme} ${width}: rows never wrap, one accent, screenshots`,
      async () => {
        const { page, context, errors } = await open({ theme, width, height });
        try {
          const rows = await layout(page);
          assert.equal(rows.length, 8, "eight routes, eight rows");
          for (const row of rows) {
            assert.ok(row.oneLine, `${row.id}: its frames stay on one line`);
            if (width > 720)
              assert.ok(
                row.header <= 34,
                `${row.id}: header one line (${row.header})`,
              );
          }
          assert.deepEqual(
            await accents(page),
            ["Play Full walkthrough"],
            "one accent control",
          );
          const overflow = await page.evaluate(
            () => document.scrollingElement.scrollWidth - window.innerWidth,
          );
          assert.ok(
            overflow <= 0,
            `the page itself never scrolls sideways (${overflow})`,
          );
          const pager = page.locator(
            "[data-board-route='full'] [data-board-pager]",
          );
          if (width <= 720) {
            assert.equal(
              await pager.isVisible(),
              false,
              "phone hides the pager",
            );
            const facts = await page
              .locator("[data-board='facts'] > div:visible")
              .count();
            assert.equal(facts, 2, "phone title block: By and Updated only");
          }
          assert.doesNotMatch(
            await page.locator("body").innerText(),
            /\{\{/,
            "no raw token",
          );
          await page.screenshot({ path: `${out}routes-${width}-${theme}.png` });
          await page.locator("[data-board-tab='scenes']").click();
          await page.locator("[data-board-view='scenes']").waitFor();
          await page.screenshot({ path: `${out}scenes-${width}-${theme}.png` });
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      },
    );
  }
}

await check(
  "tabs: Routes and Scenes, in the address, arrow keys between them",
  async () => {
    const { page, context, errors } = await open();
    try {
      const tabs = page.getByRole("tab");
      assert.deepEqual(
        await tabs.allTextContents(),
        ["Routes8", "Scenes13"],
        "tab names and counts",
      );
      assert.equal(
        await page.getByRole("tab", { selected: true }).textContent(),
        "Routes8",
      );
      await page.locator("[data-board-tab='scenes']").click();
      await page.locator("[data-board-view='scenes']").waitFor();
      assert.match(
        page.url(),
        /tab=scenes/,
        "the Scenes tab is in the address",
      );
      await page.keyboard.press("ArrowLeft");
      await page.locator("[data-board-view='routes']").waitFor();
      assert.doesNotMatch(
        page.url(),
        /tab=scenes/,
        "Routes leaves the address plain",
      );
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  },
);

await check("find: shown above 5 routes, no match, Show all", async () => {
  const { page, context, errors } = await open();
  try {
    const find = page.locator("[data-board-find='routes']");
    await find.fill("finance");
    assert.equal(await page.locator("[data-board-route]").count(), 1);
    await find.fill("zzz");
    assert.equal(await page.locator("[data-board-route]").count(), 0);
    assert.match(
      await page.locator("[data-board='no-match']").innerText(),
      /No route matches “zzz”\./,
    );
    await page.getByRole("button", { name: "Show all routes" }).click();
    assert.equal(
      await page.locator("[data-board-route]").count(),
      8,
      "Show all brings every route back",
    );
    assert.equal(await find.inputValue(), "");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
  const few = await open({ query: "routes=5" });
  try {
    assert.equal(
      await few.page.locator("[data-board-find]").count(),
      0,
      "5 routes: no find field",
    );
    await few.page.locator("[data-board-tab='scenes']").click();
    assert.equal(
      await few.page.locator("[data-board-find='scenes']").count(),
      1,
      "13 scenes: the Scenes tab has one",
    );
    await few.page.locator("[data-board-find='scenes']").fill("glossary");
    assert.deepEqual(
      await few.page
        .locator("[data-board-card]")
        .evaluateAll((els) => els.map((e) => e.dataset.boardCard)),
      ["b1"],
    );
  } finally {
    await few.context.close();
  }
});

await check(
  "pager: range, Later, arrows between frames, none on a short line",
  async () => {
    const { page, context, errors } = await open();
    try {
      const row = page.locator("[data-board-route='full']");
      const range = row.locator("[data-board-range]");
      assert.equal(await range.innerText(), "1–4 of 9");
      assert.ok(
        await row.locator("[data-board-page='-1']").isDisabled(),
        "Earlier disabled at the start",
      );
      await row.locator("[data-board-page='1']").click();
      await page.waitForFunction(() =>
        /^5–8 of 9$/.test(
          document.querySelector("[data-board-route='full'] [data-board-range]")
            .textContent,
        ),
      );
      assert.equal(
        await page
          .locator("[data-board-route='fin'] [data-board-pager]")
          .isVisible(),
        false,
      );
      await row.locator("[data-board-frame]").nth(4).focus();
      await page.keyboard.press("ArrowRight");
      assert.equal(
        await page.evaluate(() =>
          document.activeElement?.getAttribute("data-scene"),
        ),
        "s6",
        "ArrowRight moves to the next frame",
      );
      await page.keyboard.press("Home");
      assert.equal(
        await page.evaluate(() =>
          document.activeElement?.getAttribute("data-scene"),
        ),
        "s1",
      );
      assert.equal(
        await row.locator("[data-board-frame][tabindex='0']").count(),
        1,
        "one tab stop per line",
      );
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  },
);

await check(
  "detours open in place, closed ones cannot be reached",
  async () => {
    const { page, context, errors } = await open();
    try {
      const toggle = page.locator("[data-board-detours='full:s4']");
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      assert.equal(await toggle.getAttribute("aria-label"), "2 detours");
      const detour = page.locator(
        "[data-board-route='full'] [data-board-detour='d1']",
      );
      const hidden = () =>
        detour.evaluate((el) => getComputedStyle(el).visibility);
      assert.equal(await hidden(), "hidden", "a closed detour is not tabbable");
      const before = await page
        .locator("[data-board-route='exec']")
        .boundingBox();
      await toggle.click();
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      assert.equal(await hidden(), "visible");
      const after = await page
        .locator("[data-board-route='exec']")
        .boundingBox();
      assert.ok(
        after.y > before.y,
        "the open detour hangs under its scene, pushing the next row down",
      );
      await page.screenshot({ path: `${out}detour-open-1440-light.png` });
      await detour.click();
      await landed(page, "d1");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  },
);

await check(
  "tooltips: hover a frame shows Play from here; Play's names its shortcut",
  async () => {
    const { page, context } = await open();
    try {
      const tip = (text) =>
        page.waitForFunction(
          (want) =>
            [...document.querySelectorAll("[role='tooltip']")].some((t) =>
              t.textContent.replace(/\s+/g, " ").includes(want),
            ),
          text,
          { timeout: 5_000 },
        );
      await page
        .locator("[data-board-route='exec'] [data-board-frame]")
        .first()
        .hover();
      await tip("Play from here");
      await page.screenshot({ path: `${out}play-from-here-1440-light.png` });
      // Focus shows it too: the keyboard reader gets the same name.
      await page
        .locator("[data-board-route='full'] [data-board-action='play']")
        .focus();
      await tip("Play Full walkthrough P");
      await page
        .locator("[data-board-route='full'] [data-board-page='1']")
        .focus();
      await tip("Later scenes");
      // This reader offers no route actions beyond Play, so More holds nothing and is inert.
      const more = page.locator(
        "[data-board-route='full'] [data-board-action='more']",
      );
      assert.equal(
        await more.getAttribute("aria-label"),
        "More for Full walkthrough",
      );
      assert.ok(await more.isDisabled());
    } finally {
      await context.close();
    }
  },
);

await check("a frame plays its route from that scene", async () => {
  const { page, context, errors } = await open();
  try {
    await page
      .locator("[data-board-route='exec'] [data-board-frame][data-scene='s4']")
      .click();
    await landed(page, "s4");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

await check(
  "P plays the main route; not while typing in the find field",
  async () => {
    const { page, context, errors } = await open();
    try {
      await page.locator("[data-board-find='routes']").fill("p");
      await page.keyboard.press("p");
      assert.equal(
        await page.evaluate(() => window.boardHarness.state()),
        null,
        "typing p is typing",
      );
      await page.locator("h1").click();
      await page.keyboard.press("p");
      await landed(page, "s1");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  },
);

await check(
  "Scenes: groups by section, Not on any route last, use lines, card opens alone",
  async () => {
    const { page, context, errors } = await open();
    try {
      await page.locator("[data-board-tab='scenes']").click();
      assert.deepEqual(
        await page
          .locator("[data-board-group]")
          .evaluateAll((els) => els.map((e) => e.dataset.boardGroup)),
        ["The problem", "The target", "The decision", "Not on any route"],
      );
      assert.equal(
        await page
          .locator("[data-board-group='Not on any route']")
          .getAttribute("data-unused"),
        "",
      );
      const use = (key) =>
        page.locator(`[data-board-card='${key}'] .sb-use`).innerText();
      assert.equal(await use("s1"), "On 7 of 8 routes");
      assert.equal(await use("s2"), "On 3 of 8 routes");
      assert.equal(await use("d1"), "Detour of “Target: one event backbone”");
      assert.equal(await use("b1"), "On no route");
      assert.equal(
        await page
          .locator("[data-board-group='Not on any route'] .sb-meta")
          .innerText(),
        "1 scene · readers never reach it",
      );
      await page
        .locator("[data-board-card='b1'] [data-explore='scene']")
        .click();
      await landed(page, "b1");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  },
);

await check(
  "a title still holding a template token reads as the document name",
  async () => {
    const { page, context, errors } = await open({ query: "title=token" });
    try {
      assert.equal(await page.locator("h1").innerText(), "Streaming migration");
      assert.doesNotMatch(await page.locator("body").innerText(), /\{\{/);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  },
);

// ---- Edit (deliverable C): target-06/07/08 -------------------------------------------------

const frameIn = (page, route, key) =>
  page.locator(
    `[data-board-route='${route}'] [data-board-cell='${key}'] [data-board-frame]`,
  );
const calls = (page) => page.evaluate(() => window.boardHarness.calls());
const stopsOf = (page, route) =>
  page.evaluate((r) => window.boardHarness.stops(r), route);
const inspector = (page) => page.locator("[data-board='inspector']");

for (const theme of ["light", "dark"]) {
  await check(
    `${theme} edit: lines stay, a 320 inspector, no accent, no Arrange, screenshots of target-06/07/08`,
    async () => {
      const { page, context, errors } = await open({
        theme,
        query: "mode=edit",
      });
      try {
        await page.locator("[data-board='edit']").waitFor();
        const box = await inspector(page).boundingBox();
        assert.ok(Math.abs(box.width - 320) <= 1, `inspector ${box.width}`);
        assert.equal(
          await inspector(page).getAttribute("data-inspecting"),
          "story",
        );
        assert.equal(
          await inspector(page).locator("[data-board-jump]").count(),
          8,
        );
        assert.equal(
          await inspector(page)
            .locator("[data-board-field='story-transition']")
            .count(),
          1,
        );
        assert.deepEqual(await accents(page), []);
        assert.doesNotMatch(await page.locator("body").innerText(), /Arrange/);
        assert.equal(
          await page.locator("[data-slot='story-page-edit-bar']").count(),
          0,
        );
        const frame = await frameIn(page, "full", "s1").boundingBox();
        assert.ok(
          frame.width >= 270 && frame.width <= 300,
          `frame ${frame.width}`,
        );
        await page.screenshot({ path: `${out}edit-routes-none-${theme}.png` });

        await frameIn(page, "full", "s4").click();
        assert.equal(
          await inspector(page).getAttribute("data-inspecting"),
          "scene",
        );
        const first = inspector(page)
          .locator("button, input, textarea, [role='combobox']")
          .filter({ hasNotText: /^$/ })
          .first();
        assert.equal((await first.innerText()).trim(), "Edit diagram");
        assert.match(
          await inspector(page).locator("[data-board='shared']").innerText(),
          /7 routes/,
        );
        await page
          .locator("[data-board='visibility'] [data-board-state='optional']")
          .click();
        assert.ok(
          (await calls(page)).some(
            (c) =>
              c[0] === "visibility" &&
              c[1] === "s4" &&
              c[2] === "full" &&
              c[3] === "optional",
          ),
        );
        // The chosen segment is a gray plate, never the accent.
        assert.ok(
          await page.evaluate(() => {
            const on = document.querySelector(
              "[data-board='visibility'] [data-state='on']",
            );
            const probe = document.createElement("i");
            probe.style.background = "var(--primary)";
            document.body.append(probe);
            const accent = getComputedStyle(probe).backgroundColor;
            probe.remove();
            return getComputedStyle(on).backgroundColor !== accent;
          }),
        );
        assert.equal(
          await inspector(page)
            .locator("[data-board-field='scene-transition']")
            .count(),
          1,
        );
        await page.mouse.move(10, 10);
        await page.screenshot({
          path: `${out}edit-routes-selected-${theme}.png`,
        });
        await page.keyboard.press("Escape");
        assert.equal(
          await inspector(page).getAttribute("data-inspecting"),
          "story",
        );

        await page.locator("[data-board-tab='scenes']").click();
        await page
          .locator("[data-board-card='s5'] [data-explore='scene']")
          .click();
        assert.equal(
          await inspector(page).locator("[data-board-check]").count(),
          8,
        );
        const box16 = await inspector(page)
          .locator("[data-board-check] [role='checkbox']")
          .first()
          .boundingBox();
        assert.ok(
          box16.width >= 14 && box16.height >= 14,
          JSON.stringify(box16),
        );
        await page.mouse.move(10, 10);
        await page.screenshot({
          path: `${out}edit-scenes-selected-${theme}.png`,
        });
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    },
  );
}

await check(
  "edit arranges on the page: drag along a line, onto another route, + inserts, Add scene, new route",
  async () => {
    const { page, context, errors } = await open({ query: "mode=edit" });
    try {
      await page.locator("[data-board='edit']").waitFor();
      // Along its line: s1 dropped on the right half of s4 lands before s8.
      const s4 = frameIn(page, "exec", "s4");
      const b4 = await s4.boundingBox();
      await frameIn(page, "exec", "s1").dragTo(s4, {
        targetPosition: { x: b4.width - 10, y: b4.height / 2 },
      });
      assert.deepEqual(await stopsOf(page, "exec"), [
        "s2",
        "s4",
        "s1",
        "s8",
        "s9",
      ]);
      assert.ok((await calls(page)).some((c) => c[0] === "moves"));
      // Onto another route: s3 from the main route onto the left half of s4 on Executive brief
      // adds it there, before s4; the main route keeps it.
      await frameIn(page, "full", "s3").dragTo(frameIn(page, "exec", "s4"), {
        targetPosition: { x: 10, y: 20 },
      });
      assert.deepEqual(
        await stopsOf(page, "exec"),
        ["s2", "s3", "s4", "s1", "s8", "s9"],
        JSON.stringify(await calls(page)),
      );
      assert.deepEqual(await stopsOf(page, "full"), [
        "s1",
        "s2",
        "s3",
        "s4",
        "s5",
        "s6",
        "s7",
        "s8",
        "s9",
      ]);
      // "+" on the line, the dashed Add scene tile, the dashed new-route bar.
      await page
        .locator(
          "[data-board-route='ops'] [data-board-action='insert'][data-after='s1']",
        )
        .click({ force: true });
      await page
        .locator("[data-board-route='ops'] [data-board-action='add-scene']")
        .click();
      const inserts = (await calls(page)).filter((c) => c[0] === "insert");
      assert.equal(inserts.length, 2);
      assert.ok(
        inserts.every((c) => c[2] === "ops"),
        JSON.stringify(inserts),
      );
      assert.ok(inserts[1][1] > inserts[0][1]);
      await page.locator("[data-board-action='new-route']").click();
      assert.ok((await calls(page)).some((c) => c[0] === "newRoute"));
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  },
);

await check(
  "edit in place: route name and audience, a token title shows a prompt, never the token",
  async () => {
    const { page, context, errors } = await open({
      query: "mode=edit&title=token",
    });
    try {
      await page.locator("[data-board='edit']").waitFor();
      assert.doesNotMatch(await page.locator("body").innerText(), /\{\{/);
      assert.ok((await page.locator("[data-board-prompt]").count()) >= 1);
      await page.locator("[data-board-edit='route-name:exec']").click();
      const name = page.locator("[data-board-field='route-name:exec']");
      await name.fill("Executive summary");
      await name.press("Enter");
      assert.match(
        await page.locator("[data-board-route='exec'] h3").innerText(),
        /Executive summary/,
      );
      await page.locator("[data-board-edit='route-audience:exec']").click();
      const who = page.locator("[data-board-field='route-audience:exec']");
      await who.fill("The board");
      await who.press("Enter");
      const all = await calls(page);
      assert.ok(
        all.some(
          (c) => c[0] === "renameRoute" && c.includes("Executive summary"),
        ),
      );
      assert.ok(
        all.some((c) => c[0] === "routeAudience" && c.includes("The board")),
      );
      // Icon buttons name themselves (tooltips carry the name).
      for (const b of await page
        .locator("[data-board='edit'] button:not(:has-text(' '))")
        .all())
        if (!(await b.innerText()).trim())
          assert.ok(
            await b.getAttribute("aria-label"),
            await b.evaluate((e) => e.outerHTML.slice(0, 120)),
          );
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  },
);

await check(
  "edit Scenes tab: a route checklist ticks and unticks, a detour shows its parent",
  async () => {
    const { page, context, errors } = await open({
      query: "mode=edit&tab=scenes",
    });
    try {
      await page.locator("[data-board='edit']").waitFor();
      if (!(await page.locator("[data-board-card='s4']").count()))
        await page.locator("[data-board-tab='scenes']").click();
      await page
        .locator("[data-board-card='s4'] [data-explore='scene']")
        .click();
      await page.locator("[data-board-check='exec']").click();
      assert.ok(!(await stopsOf(page, "exec")).includes("s4"));
      await page.locator("[data-board-check='fin']").click();
      assert.deepEqual(await stopsOf(page, "fin"), ["s1", "s8", "s9", "s4"]);
      await page
        .locator("[data-board-card='d1'] [data-explore='scene']")
        .click();
      assert.match(
        await inspector(page).locator("[data-board='detour-of']").innerText(),
        /Target: one event backbone/,
      );
      assert.equal(
        await inspector(page).locator("[data-board-check]").count(),
        0,
      );
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  },
);

// DG-411 D2 (one entry per action; the board's one shared tooltip; detour pictures on opening).
await check(
  "D2: a frame's More has no plain Duplicate (the inspector has it), one shared tooltip, detour pictures once opened",
  async () => {
    const { page, context, errors } = await open({ query: "mode=edit" });
    try {
      await page.locator("[data-board='edit']").waitFor();
      // s2 is a slide: its More also offers the animated copy, which is not plain Duplicate.
      await frameIn(page, "full", "s2").click();
      await page
        .locator(
          "[data-board-route='full'] [data-board-cell='s2'] [data-board-action='frame-more']",
        )
        .click();
      const menu = page.locator("[role='menu']");
      await menu.waitFor();
      assert.equal(
        await menu.locator("[data-board-menu='duplicate']").count(),
        0,
      );
      assert.equal(
        await menu.locator("[data-board-menu='duplicate-animate']").count(),
        1,
      );
      assert.equal(
        await page.locator("[data-board-action='duplicate']").count(),
        1,
        "Duplicate is the inspector header's icon",
      );
      await page.screenshot({ path: `${out}d2-frame-more-light.png` });
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });

      // One tooltip for the board: hover shows the control's name, leaving and Escape close it.
      const tips = () =>
        page.evaluate(() =>
          [...document.querySelectorAll("[role='tooltip']")].map((t) =>
            t.textContent.replace(/\s+/g, " ").trim(),
          ),
        );
      const edit = page.locator(
        "[data-board-route='full'] [data-board-cell='s2'] [data-board-action='frame-edit']",
      );
      await edit.hover();
      await page.waitForFunction(
        () => document.querySelectorAll("[role='tooltip']").length === 1,
        null,
        { timeout: 5_000 },
      );
      assert.equal(
        (await tips())[0],
        await edit.getAttribute("aria-label"),
        "the tooltip names the control under the pointer",
      );
      const anchor = await page
        .locator("[data-board-tip-anchor]")
        .boundingBox();
      const control = await edit.boundingBox();
      assert.ok(
        Math.abs(anchor.x - control.x) <= 1 &&
          Math.abs(anchor.y - control.y) <= 1,
        "the tooltip sits on the control",
      );
      await page.mouse.move(5, 5);
      await page.waitForFunction(
        () => document.querySelectorAll("[role='tooltip']").length === 0,
        null,
        { timeout: 5_000 },
      );
      await edit.focus();
      await page.waitForFunction(
        () => document.querySelectorAll("[role='tooltip']").length === 1,
        null,
        { timeout: 5_000 },
      );
      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () => document.querySelectorAll("[role='tooltip']").length === 0,
        null,
        { timeout: 5_000 },
      );
      assert.equal(
        await page.evaluate(() =>
          document.activeElement?.getAttribute("data-board-action"),
        ),
        "frame-edit",
        "Escape on a tooltip leaves focus where it was",
      );
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }

    const read = await open();
    try {
      const pictures = () =>
        read.page
          .locator(
            "[data-board-route='full'] [data-board-cell='s4'] .sb-branch [data-slot='explore-scene-preview']:not(.sb-unpictured)",
          )
          .count();
      assert.equal(await pictures(), 0, "closed detours draw no picture");
      await read.page.locator("[data-board-detours='full:s4']").click();
      assert.equal(await pictures(), 2, "opened, both detours draw");
      await read.page.locator("[data-board-detours='full:s4']").click();
      assert.equal(await pictures(), 2, "closing keeps them drawn");
      assert.deepEqual(read.errors, []);
    } finally {
      await read.context.close();
    }
  },
);

await check(
  "edit Scenes tab (DG-411): an owned section's group ends in an add tile, New section follows the last group",
  async () => {
    const { page, context, errors } = await open({
      query: "mode=edit&tab=scenes",
    });
    try {
      await page.locator("[data-board='edit']").waitFor();
      if (!(await page.locator("[data-board-card='s4']").count()))
        await page.locator("[data-board-tab='scenes']").click();
      const tile = (group) =>
        page.locator(
          `[data-board-group="${group}"] [data-board-action='add-scene-to-group']`,
        );
      // Owned sections take a tile, as the last item of their group; a shared section and the
      // off-route group take none.
      assert.equal(await tile("The problem").count(), 1);
      assert.equal(await tile("The target").count(), 1);
      assert.equal(await tile("The decision").count(), 0);
      assert.equal(await tile("Not on any route").count(), 0);
      assert.equal(
        await page
          .locator("[data-board-group='The problem'] .sb-pool > li")
          .last()
          .locator("[data-board-action='add-scene-to-group']")
          .count(),
        1,
      );
      assert.equal(
        await tile("The problem").getAttribute("aria-label"),
        "Add a scene to The problem",
      );
      // The tile is the dashed frame a route row's add tile is, the size of a scene's frame.
      const look = await tile("The problem").evaluate((el) => {
        const frame = document.querySelector(
          "[data-board-card='s1'] .sb-frame",
        );
        const a = el.getBoundingClientRect();
        const b = frame.getBoundingClientRect();
        return {
          style: getComputedStyle(el).borderTopStyle,
          width: Math.round(a.width - b.width),
          height: Math.round(a.height - b.height),
          top: Math.round(a.top - b.top),
        };
      });
      assert.deepEqual(look, { style: "dashed", width: 0, height: 0, top: 0 });
      // The last group is followed by New section, after every group.
      const last = await page.evaluate(() => {
        const board = document.querySelector("[data-board-view='scenes']");
        const bar = board.querySelector("[data-board-action='new-section']");
        const groups = board.querySelectorAll("[data-board-group]");
        return (
          bar !== null &&
          groups[groups.length - 1].compareDocumentPosition(bar) ===
            Node.DOCUMENT_POSITION_FOLLOWING
        );
      });
      assert.ok(last);
      await page.screenshot({
        path: `${out}edit-scenes-sections-1440-light.png`,
      });
      // A click asks for a scene in that section, and the page redraws with it in the group.
      await tile("The problem").click();
      assert.deepEqual((await calls(page)).at(-1), [
        "addSceneToSection",
        "se-problem",
      ]);
      await page
        .locator("[data-board-group='The problem'] [data-board-card='n1']")
        .waitFor();
      assert.equal(
        await page
          .locator("[data-board-group='The problem'] .sb-pool > li")
          .last()
          .locator("[data-board-action='add-scene-to-group']")
          .count(),
        1,
      );
      await page.locator("[data-board-action='new-section']").click();
      assert.deepEqual((await calls(page)).at(-1), ["newSection"]);
      await page
        .locator("[data-board-group='New section'] [data-board-card='n2']")
        .waitFor();
      // Finding a scene hides the tiles and the bar: they add to whole groups, not to a match.
      const find = page.locator("[data-board-view='scenes']").locator("..");
      const input = page.locator(".sb-find input");
      await input.fill("backbone");
      await page.locator("[data-board-card='s4']").waitFor();
      assert.equal(
        await find.locator("[data-board-action='add-scene-to-group']").count(),
        0,
      );
      assert.equal(
        await find.locator("[data-board-action='new-section']").count(),
        0,
      );
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  },
);

await check(
  "edit Scenes tab (DG-411, target-07): “+” in the tab bar adds a scene, where the Routes tab's New route sits; none in reading or while finding",
  async () => {
    const plus = "[data-board-action='tab-add-scene']";
    const reading = await open({ query: "tab=scenes" });
    try {
      if (!(await reading.page.locator("[data-board-card='s4']").count()))
        await reading.page.locator("[data-board-tab='scenes']").click();
      await reading.page.locator("[data-board-card='s4']").waitFor();
      assert.equal(await reading.page.locator(plus).count(), 0, "reading");
      assert.deepEqual(reading.errors, []);
    } finally {
      await reading.context.close();
    }
    const { page, context, errors } = await open({ query: "mode=edit" });
    try {
      await page.locator("[data-board='edit']").waitFor();
      await page.locator("[data-board-tab='routes']").click();
      const newRoute = page.locator("[data-board-action='tab-new-route']");
      await newRoute.waitFor();
      assert.equal(await page.locator(plus).count(), 0, "Routes tab");
      const box = async (locator) => {
        const b = await locator.boundingBox();
        return [b.x, b.y, b.width, b.height].map(Math.round);
      };
      const routesPlace = await box(newRoute);
      await page.locator("[data-board-tab='scenes']").click();
      await page.locator("[data-board-card='s4']").waitFor();
      const add = page.locator(plus);
      assert.equal(await add.count(), 1);
      assert.equal(await newRoute.count(), 0, "one + per tab");
      assert.equal(await add.getAttribute("aria-label"), "Add scene");
      assert.deepEqual(await box(add), routesPlace, "the same place");
      // A bare icon: no border, no fill, the Routes tab's button kind.
      const look = await add.evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          border: s.borderTopStyle === "none" || s.borderTopWidth === "0px",
          fill: s.backgroundColor,
        };
      });
      assert.deepEqual(look, { border: true, fill: "rgba(0, 0, 0, 0)" });
      await add.hover();
      await page
        .getByRole("tooltip")
        .filter({ hasText: "Add scene" })
        .first()
        .waitFor();
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `${out}edit-scenes-plus-1440-light.png` });
      await add.click();
      assert.deepEqual((await calls(page)).at(-1), ["addScene"]);
      // Keyboard: Tab reaches it and Enter adds, as a click.
      await add.focus();
      await page.keyboard.press("Enter");
      assert.deepEqual(
        (await calls(page)).filter(([name]) => name === "addScene").length,
        2,
      );
      // Finding a scene hides it, as the group tiles.
      await page.locator(".sb-find input").fill("backbone");
      await page.locator("[data-board-card='s4']").waitFor();
      assert.equal(await page.locator(plus).count(), 0, "while finding");
      await page.locator(".sb-find input").fill("");
      await add.waitFor();
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
    // Dark: the same one "+", inside the page's width. Edit at 375 is left out: there the
    // 320 inspector leaves the board about 55px (an open gap of Edit on a phone, not of "+").
    for (const size of [{ theme: "dark", width: 1440, height: 900 }]) {
      const small = await open({ ...size, query: "mode=edit" });
      try {
        await small.page.locator("[data-board='edit']").waitFor();
        await small.page.locator("[data-board-tab='scenes']").click();
        await small.page.locator("[data-board-card='s4']").waitFor();
        const add = small.page.locator(plus);
        assert.equal(await add.count(), 1);
        const b = await add.boundingBox();
        assert.ok(b.x >= 0 && b.x + b.width <= size.width, "inside the page");
        await small.page.screenshot({
          path: `${out}edit-scenes-plus-${size.width}-${size.theme}.png`,
        });
        assert.deepEqual(small.errors, []);
      } finally {
        await small.context.close();
      }
    }
  },
);

await browser.close();
await server.close();
if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
