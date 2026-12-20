// DG-295: the readiness list in a real browser, on the harness
// tests/story-player/studio-harness/readiness.html served by a throwaway Vite server (port 5347 + the local testPortOffset,
// ATLAS_STORY_READINESS_PORT), with the readiness endpoint stubbed by the harness.
//
// - Criterion 1 (UI): one row per problem class on the route that holds it, each naming its
//   place, class and fix; a clean route and a clean report say "Ready on this device: N scenes
//   on M routes checked just now", never more.
// - Criterion 2 (UI): one group per route, the default route first, rows in route order, a scene
//   with two problems listed twice, a problem only under its own route.
// - Criterion 5 (UI): Source changed is informational, with Open source and Preview my story.
// - Criterion 6 (UI part): "Switch to a new tab" is a named button that applies the real
//   operation (DG-622: setSceneEntry open tab) through the studio context, waits for the save
//   and checks again; the second report has no demo row.
// - States: light and dark, desktop panel in the studio shell and the 360 px phone sheet (whose
//   route fix opens the outline), keyboard (rows focusable, Enter opens the scene), Restricted
//   rows without a title, failure with Retry, reduced motion (no running animation, focus on the
//   first row).
// - ATLAS_STORY_READINESS_SHOTS=<dir> saves the review set.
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
const port = Number(process.env.ATLAS_STORY_READINESS_PORT ?? testPort(5347));
const shots = process.env.ATLAS_STORY_READINESS_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });

const SOURCE_ID = "2b4d6f80-9a1c-4e3f-8b5d-7c9e1f2a3b4c";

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
    entries: ["tests/story-player/studio-harness/readiness.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/story-player/studio-harness/readiness.html`;
const browser = await chromium.launch();
let failed = false;

async function open({ width, height = 900, query = "", reducedMotion }) {
  const context = await browser.newContext({
    viewport: { width, height },
    ...(reducedMotion ? { reducedMotion } : {}),
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    // The stubbed 503 is the failure state under test, not a page error.
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${harness}?${query}`, { timeout: 120_000 });
  await page.waitForSelector("html[data-harness=ready]");
  await page.waitForTimeout(300);
  return { page, errors, context };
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

const noSideways = (page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth,
  );

const list = (page) => page.locator('[data-slot="readiness-list"]');
const settled = (page) =>
  page.waitForSelector(
    '[data-slot="readiness-list"]:is([data-state=ready],[data-state=failed])',
  );

/** What the list shows, route by route. */
const readList = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-readiness-route]")].map((group) => ({
      route: group.getAttribute("data-readiness-route"),
      name: group.querySelector("h3")?.textContent,
      // P3: the verdict and its detail, each with its own weight and ink.
      ready: (() => {
        const line = group.querySelector('[data-slot="readiness-route-ready"]');
        if (!line) return null;
        return [...line.children]
          .map((part) => {
            const style = getComputedStyle(part);
            const muted = part.classList.contains("text-muted-foreground");
            return `${part.textContent} [${Number(style.fontWeight) >= 500 ? "strong" : "plain"}${muted ? " muted" : ""}]`;
          })
          .join(" / ");
      })(),
      rows: [...group.querySelectorAll("[data-readiness-row]")].map((row) => ({
        class: row.getAttribute("data-class"),
        badge: row.querySelector('[data-slot="readiness-class"]')?.textContent,
        place: row.querySelector('[data-slot="readiness-place"]')?.textContent,
        title:
          row.querySelector('[data-slot="readiness-row-title"]')?.textContent ??
          "",
        fix: row.querySelector("p")?.textContent,
        actions: [...row.querySelectorAll("[data-action]")].map((a) =>
          a.getAttribute("data-action"),
        ),
        text: row.textContent,
      })),
    })),
  );

/**
 * How much room the focused element's ring has inside the nearest box that clips it (px; a
 * negative side is cut off). The focus ring's outer edge is its outline: offset plus width.
 */
const ringRoom = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const style = getComputedStyle(el);
    const reach =
      parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    let clip = el.parentElement;
    while (clip) {
      const c = getComputedStyle(clip);
      if (/auto|scroll|hidden|clip/.test(`${c.overflowX} ${c.overflowY}`))
        break;
      clip = clip.parentElement;
    }
    const r = el.getBoundingClientRect();
    const c = clip.getBoundingClientRect();
    return {
      shadow: style.boxShadow,
      left: r.left - reach - c.left,
      right: c.right - (r.right + reach),
    };
  });

const assertRingRoom = async (page) => {
  const room = await ringRoom(page);
  assert.notEqual(room.shadow, "none", "the focused row draws its ring");
  assert.ok(
    room.left >= 0 && room.right >= 0,
    `the focus ring is not clipped at the sides (${JSON.stringify(room)})`,
  );
};

const focusedRow = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el?.hasAttribute("data-readiness-row")
      ? `${el.getAttribute("data-class")}@${el.getAttribute("data-stop")}`
      : (el?.getAttribute("data-slot") ?? el?.tagName ?? null);
  });

for (const theme of ["light", "dark"]) {
  const tag = `${theme}-1280`;
  await check(
    `desktop ${tag}: every class, route order, informational source change, new-tab fix and re-check`,
    async () => {
      const { page, errors, context } = await open({
        width: 1280,
        query: `theme=${theme}&report=every,after`,
      });
      const tab = page.getByRole("tab", { name: "Readiness" });
      assert.equal(await tab.getAttribute("data-state"), "active");
      if (shots && theme === "light")
        await page.screenshot({ path: `${shots}/idle-${tag}.png` });
      await page.getByRole("button", { name: "Check readiness" }).click();
      await settled(page);
      // Focus moves to the first row of the default route.
      assert.equal(await focusedRow(page), "unavailable@1");

      const groups = await readList(page);
      // Criterion 2: one group per route, the default route first (the server listed it second).
      assert.deepEqual(
        groups.map((g) => g.route),
        ["rt-main", "rt-side", "rt-clean"],
      );
      assert.deepEqual(
        groups.map((g) => g.name),
        ["Main", "Side", "Clean"],
      );
      const [main, side, clean] = groups;
      // Rows in route order; the video with two problems has two rows.
      assert.deepEqual(
        main.rows.map((r) => [r.class, r.place]),
        [
          ["unavailable", "Stop 1"],
          ["restricted", "Stop 2"],
          ["demo-unframeable", "Stop 3"],
          ["media-missing", "Stop 4"],
          ["media-missing", "Stop 4"],
          ["source-changed", "Stop 5"],
          ["over-budget", "Stop 6"],
        ],
      );
      // Criterion 1: every class named, each row with a fix; Unreachable only on its route.
      assert.deepEqual(
        main.rows.map((r) => r.badge),
        [
          "Unavailable",
          "Restricted",
          "Demo cannot be framed",
          "Media missing",
          "Media missing",
          "Source changed",
          "Over budget",
        ],
      );
      assert.deepEqual(
        side.rows.map((r) => [r.class, r.place, r.badge, r.title]),
        [["unreachable", "Stop 2", "Unreachable stop", "Nothing yet"]],
      );
      for (const row of [...main.rows, ...side.rows])
        assert.ok(row.fix && row.fix.length > 20, `${row.class} names a fix`);
      assert.equal(clean.rows.length, 0);
      assert.equal(
        clean.ready,
        // The detail is muted meta type, which the tokens set at weight 500, as in the
        // report's own summary line.
        "Ready on this device [strong] / 2 stops on 1 route, checked just now [strong muted]",
      );
      assert.deepEqual(
        main.rows.map((r) => r.title),
        [
          "Gone",
          "",
          "Live app",
          "Walkthrough",
          "Walkthrough",
          "Governance",
          "Governance again",
        ],
      );
      // Restricted: place and class only, no title, no actions.
      const restricted = main.rows[1];
      assert.equal(restricted.title, "");
      assert.doesNotMatch(restricted.text, /Secret/);
      assert.deepEqual(restricted.actions, []);
      // Criterion 5: informational, with Open source and Preview my story.
      const changed = main.rows[5];
      assert.deepEqual(changed.actions, ["open", "open-source", "preview"]);
      const source = page.locator(
        '[data-class="source-changed"] [data-action="open-source"]',
      );
      assert.equal(await source.getAttribute("href"), `/stories/${SOURCE_ID}`);
      assert.equal(await source.getAttribute("target"), "_blank");
      assert.equal(
        await page
          .locator(
            '[data-class="source-changed"] [data-slot="readiness-class"]',
          )
          .getAttribute("class")
          .then((c) => /warning/.test(c)),
        false,
        "source changed is not drawn as a blocking problem",
      );
      await page
        .locator('[data-class="source-changed"]')
        .getByRole("button", { name: "Preview my story" })
        .click();
      assert.equal(
        (await page.evaluate(() => window.harness.previews)).length,
        1,
      );
      assert.match(
        await page.locator('[data-slot="readiness-not-checked"]').textContent(),
        /^Not checked: network reach, a second screen and the audience's devices\.$/,
      );
      assert.doesNotMatch(
        await list(page).textContent(),
        /everything works|Ready everywhere/i,
      );
      if (shots) {
        // Tall enough for the whole report in one picture.
        await page.setViewportSize({ width: 1280, height: 1900 });
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${shots}/populated-${tag}.png` });
        await page.screenshot({
          path: `${shots}/populated-panel-${tag}.png`,
          clip: await page.locator('[data-slot="studio-panel"]').boundingBox(),
        });
        await page.setViewportSize({ width: 1280, height: 900 });
      }
      // Criterion 6: the named fix applies through the context and checks again.
      const fix = page
        .locator('[data-class="demo-unframeable"]')
        .getByRole("button", { name: "Switch to a new tab" });
      await fix.click();
      await settled(page);
      await page.waitForFunction(() => window.harness.checks === 2);
      await page.waitForSelector(
        '[data-slot="readiness-list"][data-state=ready]',
      );
      assert.deepEqual(await page.evaluate(() => window.harness.applied), [
        { op: "setSceneEntry", id: "sc-demo", open: "tab" },
      ]);
      // DG-622: the operation wrote open: tab, and the re-check ran only after the save.
      assert.match(
        await page.evaluate(() => window.harness.text()),
        /id: sc-demo[\s\S]*?\n\s+open: tab\n/,
      );
      assert.deepEqual(
        (await page.evaluate(() => window.harness.events)).slice(-2),
        ["saved", "check"],
      );
      assert.equal(
        await page.locator('[data-class="demo-unframeable"]').count(),
        0,
        "the re-check cleared the demo row",
      );
      assert.ok(await noSideways(page), "no sideways scroll");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

await check(
  "desktop keyboard: rows focusable, Enter opens the scene, the route fix opens Routes",
  async () => {
    const { page, errors, context } = await open({
      width: 1280,
      query: "theme=light&report=every",
    });
    await page.getByRole("button", { name: "Check readiness" }).click();
    await settled(page);
    // Tab walks the first row's own buttons, then the next row.
    assert.equal(await focusedRow(page), "unavailable@1");
    await page.keyboard.press("Tab");
    assert.equal(
      await page.evaluate(() =>
        document.activeElement?.getAttribute("aria-label"),
      ),
      "Open stop 1",
    );
    // P1: the way on looks like the row's other actions, not a ghost set in from the text.
    const edge = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return { width: style.borderTopWidth, colour: style.borderTopColor };
    });
    assert.notEqual(edge.width, "0px", "an outlined button");
    assert.notEqual(edge.colour, "rgba(0, 0, 0, 0)", "an outlined button");
    await page.keyboard.press("Tab");
    assert.equal(await focusedRow(page), "restricted@2");
    // A row reached with the keyboard draws the focus indicator.
    assert.notEqual(
      await page.evaluate(
        () => getComputedStyle(document.activeElement).boxShadow,
      ),
      "none",
      "the focused row draws the focus ring",
    );
    // A Restricted row opens nothing.
    await page.keyboard.press("Enter");
    assert.equal(
      await page
        .getByRole("tab", { name: "Readiness" })
        .getAttribute("data-state"),
      "active",
    );
    await page.keyboard.press("Tab");
    assert.equal(await focusedRow(page), "demo-unframeable@3");
    if (shots)
      await page.screenshot({
        path: `${shots}/keyboard-focus-light-1280.png`,
        clip: await page.locator('[data-slot="studio-panel"]').boundingBox(),
      });
    await page.keyboard.press("Enter");
    await page.waitForSelector('[data-tab="scene"][data-state=active]');
    assert.match(
      await page
        .locator('[data-slot="studio-panel-content"]')
        .first()
        .textContent(),
      /Live app/,
    );
    // Back to Readiness: the Unreachable stop's fix shows the stop on the map with its Scene tab
    // (DG-413 milestone 7: the route editor tab is gone; routes are built on the map).
    await page.getByRole("tab", { name: "Readiness" }).click();
    await page.getByRole("button", { name: "Check readiness" }).click();
    await settled(page);
    await page
      .locator('[data-class="unreachable"]')
      .getByRole("button", { name: "Fix the route" })
      .click();
    await page.waitForSelector('[data-tab="scene"][data-state=active]');
    assert.equal(await page.locator('[data-tab="routes"]').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

for (const theme of ["light", "dark"]) {
  await check(
    `clean report ${theme}: Ready on this device, focus on the summary`,
    async () => {
      const { page, errors, context } = await open({
        width: 1280,
        query: `theme=${theme}&report=clean`,
      });
      await page.getByRole("button", { name: "Check readiness" }).click();
      await settled(page);
      const ready = page.locator('[data-slot="readiness-ready"]');
      assert.equal(
        await ready.innerText(),
        "Ready on this device\n8 stops on 3 routes, checked just now",
      );
      assert.equal(await focusedRow(page), "readiness-ready");
      // The sentence takes the panel's width, not a sliver beside the button.
      const fit = await page.evaluate(() => {
        const p = document.querySelector('[data-slot="readiness-ready"]');
        const l = document.querySelector('[data-slot="readiness-list"]');
        const box = p.getBoundingClientRect();
        return {
          width: box.width,
          list: l.getBoundingClientRect().width,
          lines: Math.round(
            box.height / parseFloat(getComputedStyle(p).lineHeight),
          ),
        };
      });
      assert.ok(
        fit.width >= fit.list - 1,
        `the sentence spans the list (${JSON.stringify(fit)})`,
      );
      assert.ok(fit.lines <= 3, `at most three lines (${JSON.stringify(fit)})`);
      assert.equal(await page.locator("[data-readiness-row]").count(), 0);
      assert.doesNotMatch(
        await list(page).textContent(),
        /everywhere|everything/i,
      );
      if (shots)
        await page.screenshot({
          path: `${shots}/clean-${theme}-1280.png`,
          clip: await page.locator('[data-slot="studio-panel"]').boundingBox(),
        });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

await check("restricted report: place and class only", async () => {
  const { page, errors, context } = await open({
    width: 1280,
    query: "theme=light&report=restricted",
  });
  await page.getByRole("button", { name: "Check readiness" }).click();
  await settled(page);
  const [main] = await readList(page);
  assert.equal(main.rows.length, 1);
  const [row] = main.rows;
  assert.deepEqual(
    [row.class, row.place, row.badge, row.title],
    ["restricted", "Stop 2", "Restricted", ""],
  );
  assert.doesNotMatch(await list(page).textContent(), /Secret|sc-secret/);
  assert.deepEqual(row.actions, []);
  if (shots)
    await page.screenshot({
      path: `${shots}/restricted-light-1280.png`,
      clip: await page.locator('[data-slot="studio-panel"]').boundingBox(),
    });
  assert.deepEqual(errors, []);
  await context.close();
});

for (const theme of ["light", "dark"]) {
  await check(
    `failure ${theme}: could not be checked, Retry runs it again`,
    async () => {
      const { page, context } = await open({
        width: 1280,
        query: `theme=${theme}&report=fail,every`,
      });
      await page.getByRole("button", { name: "Check readiness" }).click();
      await settled(page);
      const alert = page.getByRole("alert");
      assert.match(await alert.textContent(), /Readiness could not be checked/);
      assert.match(await alert.textContent(), /The story stays openable/);
      assert.equal(await focusedRow(page), "readiness-retry");
      if (shots)
        await page.screenshot({
          path: `${shots}/failure-${theme}-1280.png`,
          clip: await page.locator('[data-slot="studio-panel"]').boundingBox(),
        });
      // P5: one label, "Try again", and no eyebrow over the title.
      assert.equal(
        await alert
          .locator('[data-slot="state-panel-eyebrow"], .uppercase')
          .count(),
        0,
      );
      await page.getByRole("button", { name: "Try again" }).click();
      await page.waitForSelector(
        '[data-slot="readiness-list"][data-state=ready]',
      );
      assert.equal(await focusedRow(page), "unavailable@1");
      await context.close();
    },
  );
}

await check(
  "reduced motion: the result appears without animation, focus on the first row",
  async () => {
    const { page, errors, context } = await open({
      width: 1280,
      query: "theme=light&report=every",
      reducedMotion: "reduce",
    });
    await page.getByRole("button", { name: "Check readiness" }).click();
    await settled(page);
    const running = await page.evaluate(
      () =>
        document.getAnimations().filter((a) => {
          const el = a.effect?.target;
          return (
            el?.closest?.('[data-slot="readiness-list"]') &&
            Number(a.effect.getComputedTiming().duration) > 1
          );
        }).length,
    );
    assert.equal(running, 0);
    assert.equal(await focusedRow(page), "unavailable@1");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

for (const theme of ["light", "dark"]) {
  const tag = `${theme}-360`;
  await check(
    `phone ${tag}: sheet below the header, route fix opens the outline, Enter opens`,
    async () => {
      const { page, errors, context } = await open({
        width: 360,
        height: 760,
        query: `theme=${theme}&phone=1&report=every`,
      });
      const sheet = page.locator('[data-slot="readiness-sheet"]');
      await sheet.waitFor();
      await settled(page);
      await page.waitForTimeout(400);
      const box = await sheet.boundingBox();
      // P2: the sheet rises to below the studio's header, which keeps the way back.
      assert.equal(Math.round(box.height), 704, "the sheet leaves the header");
      assert.equal(Math.round(box.y + box.height), 760);
      assert.equal(Math.round(box.width), 360);
      assert.equal(await focusedRow(page), "unavailable@1");
      await assertRingRoom(page);
      const groups = await readList(page);
      assert.deepEqual(
        groups.map((g) => g.route),
        ["rt-main", "rt-side", "rt-clean"],
      );
      // Nothing in the sheet sticks out sideways.
      const wide = await page.evaluate(() => {
        const s = document.querySelector('[data-slot="readiness-sheet"]');
        return [...s.querySelectorAll("*")].filter(
          (el) => el.getBoundingClientRect().right > window.innerWidth + 0.5,
        ).length;
      });
      assert.equal(wide, 0);
      if (shots)
        await page.screenshot({ path: `${shots}/phone-sheet-${tag}.png` });
      await page.keyboard.press("Enter");
      assert.deepEqual(await page.evaluate(() => window.harness.opened), [
        "sc-gone",
      ]);
      await sheet.waitFor({ state: "detached" });
      assert.ok(await noSideways(page), "no sideways scroll");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

await check(
  "phone: Fix the route opens the outline instead of the map",
  async () => {
    const { page, errors, context } = await open({
      width: 360,
      height: 760,
      query: "theme=light&phone=1&report=every",
    });
    await settled(page);
    await page
      .locator('[data-class="unreachable"]')
      .getByRole("button", { name: "Fix the route" })
      .click();
    assert.equal(await page.evaluate(() => window.harness.outline), 1);
    await page
      .locator('[data-slot="readiness-sheet"]')
      .waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "desktop panel: every tab is fully inside the tab list, the focus ring has room",
  async () => {
    const { page, errors, context } = await open({
      width: 1280,
      query: "theme=light&report=every",
    });
    const tabs = await page.evaluate(() => {
      const list = document.querySelector(
        '[data-slot="studio-panel"] [role="tablist"]',
      );
      const box = list.getBoundingClientRect();
      return {
        overflow: list.scrollWidth - list.clientWidth,
        tabs: [...list.querySelectorAll('[role="tab"]')].map((tab) => {
          const r = tab.getBoundingClientRect();
          return {
            tab: tab.textContent,
            inside:
              r.left >= box.left - 0.5 &&
              r.right <= box.right + 0.5 &&
              r.top >= box.top - 0.5 &&
              r.bottom <= box.bottom + 0.5,
            cut: tab.scrollWidth > tab.clientWidth,
          };
        }),
      };
    });
    assert.deepEqual(
      tabs.tabs.map((t) => t.tab),
      // DG-413 milestone 7 removed the Routes tab; routes are built on the map.
      ["Stop", "Validation", "Readiness"],
    );
    assert.equal(tabs.overflow, 0, "the tab list does not scroll sideways");
    for (const tab of tabs.tabs) {
      assert.ok(tab.inside, `${tab.tab} is fully inside the tab list`);
      assert.ok(!tab.cut, `${tab.tab}'s label is not cut`);
    }
    await page.getByRole("button", { name: "Check readiness" }).click();
    await settled(page);
    await page.locator("[data-readiness-row]").first().focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await focusedRow(page), "unavailable@1");
    await assertRingRoom(page);
    if (shots)
      await page.screenshot({
        path: `${shots}/tabs-light-1280.png`,
        clip: await page.locator('[data-slot="studio-panel"]').boundingBox(),
      });
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "checking: the list says it is checking while the check runs",
  async () => {
    const { page, errors, context } = await open({
      width: 1280,
      query: "theme=light&report=every&delay=4000",
    });
    await page.getByRole("button", { name: "Check readiness" }).click();
    const region = list(page);
    await page.waitForSelector(
      '[data-slot="readiness-list"][data-state=checking]',
    );
    assert.equal(await region.getAttribute("aria-busy"), "true");
    assert.match(await region.textContent(), /Checking readiness…/);
    if (shots)
      await page.screenshot({
        path: `${shots}/checking-light-1280.png`,
        clip: await page.locator('[data-slot="studio-panel"]').boundingBox(),
      });
    await settled(page);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

for (const [width, height, query, tag] of [
  [1280, 1900, "", "light-1280"],
  [360, 760, "&phone=1", "light-360"],
]) {
  await check(
    `many routes ${tag}: the default route first, long names wrap inside`,
    async () => {
      const { page, errors, context } = await open({
        width,
        height,
        query: `theme=light&report=many${query}`,
      });
      if (!query)
        await page.getByRole("button", { name: "Check readiness" }).click();
      await settled(page);
      const groups = await readList(page);
      assert.equal(groups.length, 7);
      assert.equal(groups[0].route, "rt-main");
      assert.equal(
        groups[1].name,
        "Regional sales leadership walkthrough for the quarterly business review",
      );
      const sticking = await page.evaluate(() => {
        const l = document.querySelector('[data-slot="readiness-list"]');
        const right = l.getBoundingClientRect().right;
        return [...l.querySelectorAll("*")]
          .filter(
            (el) =>
              el.getBoundingClientRect().right > right + 0.5 ||
              el.scrollWidth > el.clientWidth + 0.5,
          )
          .map((el) => el.getAttribute("data-slot") ?? el.tagName);
      });
      assert.deepEqual(sticking, [], "nothing sticks out of the list");
      if (shots)
        await page.screenshot({
          path: `${shots}/many-routes-${tag}.png`,
          ...(query
            ? {}
            : {
                clip: await page
                  .locator('[data-slot="studio-panel"]')
                  .boundingBox(),
              }),
        });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

await browser.close();
await server.close();
if (failed) process.exitCode = 1;
