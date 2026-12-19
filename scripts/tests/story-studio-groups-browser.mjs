// DG-293 grouping scenes on the story map (owner decision 2026-11-07, "a group is a section"), in
// a real browser, on the harness tests/story-player/studio-harness/groups.html served by a
// throwaway Vite server (port 5343 + the local testPortOffset, ATLAS_STORY_GROUPS_PORT). The text store is a page variable;
// nothing is written to workspace/ or catalog/.
//
// - Group: two cards picked (click, Shift click) show the floating Group button; Group writes the
//   shared fixture's bytes (section-group.after.md, its id se-new), the frame animates in with its
//   name open; the message's Undo gives the exact source back.
// - Collapse and expand animate (the frame closes, then the stacked card shows); nothing is
//   written.
// - Drag: the frame dragged by its header over the slot before the first stop lights the slot and
//   moves the whole group at once, with an Undo message whose Undo restores the exact source;
//   dropped elsewhere it moves the frame and its cards on the map only; dropped beside itself
//   nothing changes and the map says so.
// - Ungroup in the frame's menu restores the scenes (minimal-mixed.md's bytes); Undo.
// - Outline: Cmd/Ctrl+G on a row groups it with the next scene and opens its name there.
// - Reduced motion: no animation, no wait. Phone 390: the map has no Group, the outline row has.
// - ATLAS_STORY_GROUPS_SHOTS=<dir> saves the review set (light, dark, phone).
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import {
  detailOf,
  differenceFrom,
  paintedFrames,
} from "./helpers/painted-frames.mjs";
import { watchMessageGo } from "./helpers/story-message-watch.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
const THEME_NAMES = ORGANIZATION_PACK.manifest.theme.schemes;

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_GROUPS_PORT ?? testPort(5343));
const shots = process.env.ATLAS_STORY_GROUPS_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
const MIXED = await readFile(
  `${root}tests/fixtures/stories/minimal-mixed.md`,
  "utf8",
);
const GROUPED = await readFile(
  `${root}tests/fixtures/story-ops/section-group.after.md`,
  "utf8",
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
    entries: ["tests/story-player/studio-harness/groups.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/story-player/studio-harness/groups.html`;
const browser = await chromium.launch();
let failed = false;

async function open({
  width = 1440,
  height = 900,
  query = "",
  reducedMotion = "no-preference",
  hasTouch = false,
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion,
    hasTouch,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${harness}?${query}`, { timeout: 120_000 });
  await page.waitForSelector("html[data-harness=ready]");
  await page.waitForSelector('[data-slot="story-studio"]');
  if (!query.includes("phone=1"))
    await page.waitForSelector(".react-flow__node");
  await page.waitForTimeout(500);
  return { page, errors, context };
}

const only = process.env.ATLAS_STORY_GROUPS_ONLY;
async function check(name, run) {
  if (only && !only.split("|").some((part) => name.includes(part))) return;
  try {
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed = true;
    console.log(`not ok - ${name}\n  ${error?.stack ?? error}`);
  }
}

async function shot(page, name) {
  if (!shots) return;
  await page.screenshot({ path: `${shots}/${name}.png` });
}

const text = (page) => page.evaluate(() => window.harness.text());
const edits = (page) => page.evaluate(() => window.harness.edits.length);
const node = (page, id) => page.locator(`.react-flow__node[data-id="${id}"]`);
const frame = (page, id) =>
  page.locator(`[data-slot="studio-section-frame"][data-section-id="${id}"]`);
const status = (page) => page.locator('[data-slot="studio-status"]');
const toastWith = (page, words) =>
  page.locator("[data-sonner-toast]").filter({ hasText: words });
const stopsOf = (source) => source.match(/stops: \[([^\]]*)\]/)[1].split(", ");

/** Picks two cards on the map: a click, then a Shift click. */
async function pickTwo(page, a, b) {
  await node(page, a).click({ position: { x: 60, y: 14 } });
  await node(page, b).click({
    position: { x: 60, y: 14 },
    modifiers: ["Shift"],
  });
}

/** Expands a collapsed section from its stacked card. */
async function expand(page, id) {
  await page
    .locator(
      `[data-slot="studio-section-card"][data-section-id="${id}"] [data-slot="studio-section-expand"]`,
    )
    .click();
  await frame(page, id).waitFor();
  await page.waitForTimeout(700);
}

/** Drags the frame by its header so its first card's place lands at a screen point. */
async function dragFrame(page, id, target, { hold = null } = {}) {
  const handle = frame(page, id).locator(
    '[data-slot="studio-section-frame-handle"]',
  );
  const head = await handle.boundingBox();
  const box = await frame(page, id).boundingBox();
  const zoom = await page.evaluate(() => {
    const t = getComputedStyle(
      document.querySelector(".react-flow__viewport"),
    ).transform;
    return new DOMMatrix(t).a;
  });
  // The point that finds a slot: the frame's first card centre (FRAME.pad 20, FRAME.top 48,
  // a card 292 by 286).
  const hot = {
    x: box.x + (20 + 146) * zoom,
    y: box.y + (48 + 143) * zoom,
  };
  // Held in the header's empty middle, so the pointer stays clear of the map's edges (auto-pan).
  const grab = { x: head.x + head.width * 0.4, y: head.y + head.height / 2 };
  const to = {
    x: grab.x + (target.x - hot.x),
    y: grab.y + (target.y - hot.y),
  };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 8, grab.y + 8, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 16 });
  if (hold) await hold(to);
  await page.mouse.up();
  await page.waitForTimeout(300);
}

for (const theme of ["light", "dark"]) {
  await check(
    `${theme}: two picked cards show Group; Group writes the fixture's bytes, the frame animates in named, Undo is exact`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      await pickTwo(page, "sc-arch", "sc-demo");
      const bar = page.locator('[data-slot="studio-group"]');
      await bar.waitFor();
      assert.equal((await bar.innerText()).trim(), "Group 2 stops");
      await page.waitForTimeout(300);
      assert.equal(await page.locator(".react-flow__node.selected").count(), 2);
      // On screen at the first view the button stands 12 px or more clear of the row's go-to
      // line (critic 2026-11-08 measured 9).
      const clear = await page.evaluate(() => {
        const button = document
          .querySelector('[data-slot="studio-group"]')
          .getBoundingClientRect();
        const lane = document
          .querySelector('.react-flow__edge[data-id="cn-short"] path')
          .getBoundingClientRect();
        return lane.top - button.bottom;
      });
      assert.ok(clear >= 12, `the Group button is ${clear} px above the line`);
      await shot(page, `${theme}-1-selection-group`);
      await bar.click();
      await frame(page, "se-new").waitFor();
      assert.equal(
        await frame(page, "se-new").getAttribute("data-motion"),
        "enter",
      );
      assert.equal(await text(page), GROUPED.replaceAll("se-group", "se-new"));
      const field = page.locator('[data-slot="studio-section-rename"]');
      await field.waitFor();
      assert.equal(
        await field.evaluate((el) => el === document.activeElement),
        true,
      );
      assert.equal(await field.inputValue(), "Section 1");
      await toastWith(page, "Grouped 2 stops into “Section 1”.").waitFor();
      // Critic r7: Sonner's own system font; a toast is in the product's, as the page is.
      const fonts = await toastWith(page, "Grouped 2 stops").evaluate((el) => ({
        toast: getComputedStyle(el.querySelector("[data-title]") ?? el)
          .fontFamily,
        page: getComputedStyle(document.body).fontFamily,
      }));
      assert.equal(fonts.toast, fonts.page);
      assert.match(fonts.toast, /Source Sans 3/);
      // Critic r8: Sonner's own dark toast is pure black; a toast is the product's overlay.
      await page.waitForTimeout(400);
      const paint = await toastWith(page, "Grouped 2 stops").evaluate((el) => {
        const probe = (property, name) => {
          const sample = document.createElement("div");
          sample.style[property] = `var(${name})`;
          document.body.append(sample);
          const colour = getComputedStyle(sample)[property];
          sample.remove();
          return colour;
        };
        const channels = (colour) => {
          const paper = document.createElement("canvas").getContext("2d", {
            willReadFrequently: true,
          });
          paper.fillStyle = colour;
          paper.fillRect(0, 0, 1, 1);
          return [...paper.getImageData(0, 0, 1, 1).data].slice(0, 3);
        };
        const luminance = (colour) => {
          const [r, g, b] = channels(colour).map((c) => {
            const v = c / 255;
            return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const style = getComputedStyle(el);
        const undo = getComputedStyle(el.querySelector("[data-button]"));
        const [hi, lo] = [
          luminance(undo.color),
          luminance(undo.backgroundColor),
        ].sort((x, y) => y - x);
        return {
          fill: style.backgroundColor,
          edge: style.borderTopColor,
          text: style.color,
          popover: probe("backgroundColor", "--popover"),
          border: probe("borderTopColor", "--border"),
          foreground: probe("color", "--popover-foreground"),
          undoContrast: (hi + 0.05) / (lo + 0.05),
        };
      });
      assert.equal(paint.fill, paint.popover, "the fill");
      assert.equal(paint.edge, paint.border, "the edge");
      assert.equal(paint.text, paint.foreground, "the text");
      assert.ok(paint.undoContrast >= 4.5, `Undo reads: ${paint.undoContrast}`);
      await page.waitForTimeout(400);
      await shot(page, `${theme}-2-fresh-frame`);
      // Escape leaves the name; the message's Undo gives the exact source back.
      await field.press("Escape");
      assert.equal(await field.count(), 0);
      await toastWith(page, "Grouped 2 stops")
        .getByRole("button", { name: "Undo" })
        .click();
      await page.waitForTimeout(200);
      assert.equal(await text(page), MIXED);
      assert.equal(await frame(page, "se-new").count(), 0);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

await check(
  "the name field renames the new section; refused groups are said",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    // Apart: s-open and sc-demo have sc-arch between them.
    await pickTwo(page, "s-open", "sc-demo");
    await page.locator('[data-slot="studio-group"]').click();
    await toastWith(page, "Only stops that follow one another").waitFor();
    assert.equal(await edits(page), 0);
    await pickTwo(page, "sc-arch", "sc-demo");
    await page.locator('[data-slot="studio-group"]').click();
    const field = page.locator('[data-slot="studio-section-rename"]');
    await field.waitFor();
    await field.fill("Why it matters");
    await field.press("Enter");
    await page.waitForTimeout(200);
    assert.match(await text(page), /title: "?Why it matters"?/);
    assert.equal(
      (
        await frame(page, "se-new")
          .locator('[data-slot="studio-section-frame-title"]')
          .innerText()
      ).trim(),
      "Why it matters",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic FIX 2026-11-08: the groups' messages stand bottom centre like the map's reorder message,
// clear of the zoom controls, and their Undo after a later change undoes nothing (it said Undo
// and reverted the later step).
await check(
  "group messages stand bottom centre clear of the zoom controls; Undo after a later change undoes nothing",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await pickTwo(page, "sc-arch", "sc-demo");
    await page.locator('[data-slot="studio-group"]').click();
    const field = page.locator('[data-slot="studio-section-rename"]');
    await field.waitFor();
    const message = toastWith(page, "Grouped 2 stops into “Section 1”.");
    await message.waitFor();
    await page.waitForTimeout(400);
    assert.equal(await message.getAttribute("data-x-position"), "center");
    assert.equal(await message.getAttribute("data-y-position"), "bottom");
    const box = await message.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(
      Math.abs(box.x + box.width / 2 - viewport.width / 2) < 2,
      `centred: ${box.x + box.width / 2} vs ${viewport.width / 2}`,
    );
    const controls = await page
      .locator('[data-slot="zoom-controls"]')
      .boundingBox();
    assert.ok(controls, "the map has its zoom controls");
    assert.ok(
      box.x + box.width <= controls.x ||
        box.y + box.height <= controls.y ||
        box.x >= controls.x + controls.width,
      "clear of the zoom controls",
    );
    // A later change: the new section renamed.
    await field.fill("Why it matters");
    await field.press("Enter");
    await page.waitForTimeout(200);
    const renamed = await text(page);
    assert.match(renamed, /title: "?Why it matters"?/);
    const before = await edits(page);
    // What holds focus before the message is reached: focus goes back there afterwards.
    const held = await page.evaluate(() => {
      window.heldBefore = document.activeElement;
      return document.activeElement?.getAttribute("data-slot");
    });
    assert.ok(held && held !== "studio-undo", `something held focus: ${held}`);
    await message.getByRole("button", { name: "Undo" }).click();
    const gone = toastWith(page, "so it was not undone");
    await gone.waitFor();
    // Critic round 5, FIX 1: Sonner closes a message on its action's click; this one stays to
    // say why, without an Undo. Critic round 6, FIX 1: focus leaves the removed action for
    // where the author was, not the toolbar's Undo.
    await page.waitForTimeout(1000);
    assert.ok(
      await gone.isVisible(),
      "the gone sentence still stands a second after the click",
    );
    assert.equal(await gone.getByRole("button").count(), 0, "no Undo left");
    assert.ok(
      await page.evaluate(() => document.activeElement === window.heldBefore),
      `focus is back on ${held}`,
    );
    assert.equal(await text(page), renamed);
    assert.equal(await edits(page), before);
    assert.match(
      await status(page).innerText(),
      /The story changed since that grouping, so it was not undone\./,
    );
    // The refused message stands there too.
    const fresh = await open({ query: "fixture=mixed" });
    await pickTwo(fresh.page, "s-open", "sc-demo");
    await fresh.page.locator('[data-slot="studio-group"]').click();
    const refused = toastWith(fresh.page, "Only stops that follow one another");
    await refused.waitFor();
    assert.equal(await refused.getAttribute("data-x-position"), "center");
    assert.deepEqual(fresh.errors, []);
    await fresh.context.close();
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic round 6, FIX 1: a keyboard author presses Enter on a stale Undo, then Enter again (or
// holds it). The first undoes nothing and says so; focus goes back to where the author was, so
// the second cannot reach the toolbar's Undo and revert the later change.
await check(
  "Enter twice on an Undo after a later change never undoes the later change",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await pickTwo(page, "sc-arch", "sc-demo");
    await page.locator('[data-slot="studio-group"]').click();
    const field = page.locator('[data-slot="studio-section-rename"]');
    await field.waitFor();
    const message = toastWith(page, "Grouped 2 stops into “Section 1”.");
    await message.waitFor();
    await message.hover();
    await field.fill("Why it matters");
    await field.press("Enter");
    await page.waitForTimeout(300);
    const renamed = await text(page);
    assert.match(renamed, /title: "?Why it matters"?/);
    const before = await edits(page);
    const held = await page.evaluate(() => {
      window.heldBefore = document.activeElement;
      return document.activeElement?.getAttribute("data-slot");
    });
    assert.ok(held && held !== "studio-undo", `something held focus: ${held}`);
    // Reached by keyboard: focus moves onto the message's Undo, and Enter presses it.
    await message.getByRole("button", { name: "Undo" }).focus();
    await page.keyboard.press("Enter");
    await toastWith(page, "so it was not undone").waitFor();
    await page.waitForTimeout(100);
    const back = await page.evaluate(
      () => document.activeElement === window.heldBefore,
    );
    // The second Enter lands where the author was, not on the toolbar's Undo.
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    assert.equal(await text(page), renamed, "the later change is kept");
    assert.equal(await edits(page), before, "nothing was undone");
    assert.ok(back, `focus went back to ${held} after the first Enter`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// The message's own Undo, still the last change, but the story changed outside the studio: the
// undo is refused as stale and the message goes. Focus left on its action would fall to the page
// as it goes; it goes back to where the author was.
await check(
  "a message's Undo refused as stale leaves focus where the author was, not on the page",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await pickTwo(page, "sc-arch", "sc-demo");
    await page.locator('[data-slot="studio-group"]').click();
    const field = page.locator('[data-slot="studio-section-rename"]');
    await field.waitFor();
    const message = toastWith(page, "Grouped 2 stops into “Section 1”.");
    await message.waitFor();
    await message.hover();
    await field.press("Enter");
    await page.waitForTimeout(300);
    const held = await page.evaluate(() => {
      window.heldBefore = document.activeElement;
      return document.activeElement?.getAttribute("data-slot");
    });
    assert.ok(held && held !== "studio-undo", `something held focus: ${held}`);
    await page.evaluate(() =>
      window.harness.source(`${window.harness.text()}\n# edited elsewhere\n`),
    );
    await page.waitForTimeout(200);
    const outside = await text(page);
    await message.getByRole("button", { name: "Undo" }).click();
    await page.waitForTimeout(1000);
    assert.equal(await text(page), outside, "nothing was undone");
    const focus = await page.evaluate(() => ({
      back: document.activeElement === window.heldBefore,
      on:
        document.activeElement === document.body
          ? "the page"
          : document.activeElement?.getAttribute("data-slot"),
    }));
    assert.ok(focus.back, `focus is back on ${held}, not ${focus.on}`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

/** The map's drawn edges, by id. */
const drawnEdges = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".react-flow__edge")]
      .map((e) => e.getAttribute("data-id"))
      .sort(),
  );

// Critic BLOCK 2026-11-08: a section grouped in this session, then collapsed, kept only the line
// that does not touch it (cn-short) until reload; the stack must draw its in and out lines as a
// fixture-loaded section's does.
await check(
  "a section grouped in this session keeps its in and out lines once collapsed",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await pickTwo(page, "sc-arch", "sc-demo");
    await page.locator('[data-slot="studio-group"]').click();
    const field = page.locator('[data-slot="studio-section-rename"]');
    await field.waitFor();
    await field.press("Enter");
    await page.waitForTimeout(700);
    await frame(page, "se-new")
      .locator('[data-slot="studio-section-collapse"]')
      .click();
    await page
      .locator('[data-slot="studio-section-card"][data-section-id="se-new"]')
      .waitFor();
    await page.waitForTimeout(1500);
    // In from the opening, out to the end, and the explore line to the detail.
    assert.deepEqual(await drawnEdges(page), [
      "cn-arch",
      "cn-detail",
      "cn-end",
      "cn-short",
    ]);
    for (const id of ["cn-arch", "cn-end", "cn-detail"]) {
      const box = await page
        .locator(`.react-flow__edge[data-id="${id}"] path`)
        .first()
        .boundingBox();
      assert.ok(box && box.width + box.height > 20, `${id} is drawn`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic FIX 2026-11-08: collapse had an empty beat (cards gone while their lines and pills
// floated in the open frame, then neither frame nor stack). Sampled every frame: a frame or the
// stack is always drawn, and the line between the members never outlasts the cards. Round 2: the
// lines that cross the section's edge stay drawn throughout and land on the stack (they blinked
// out with the cards, leaving a bare box).
await check(
  "collapse morphs the frame into the stack: no frame without frame or stack, the inner line leaves with its cards, the crossing lines stay",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await expand(page, "se-group");
    const samples = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const members = ["sc-arch", "sc-demo"];
          const lines = ["cn-demo"];
          const crossing = ["cn-arch", "cn-detail", "cn-end"];
          // The opacity an element is drawn at: its own times its ancestors' (none if hidden).
          const shown = (el) => {
            if (getComputedStyle(el).visibility === "hidden") return 0;
            let o = 1;
            for (let at = el; at && at !== document.body; at = at.parentElement)
              o *= Number(getComputedStyle(at).opacity);
            return o;
          };
          const max = (els) => Math.max(0, ...els.map(shown));
          const drawn = (id) =>
            [
              ...document.querySelectorAll(
                `.react-flow__edge[data-id="${id}"] path.react-flow__edge-path, [data-slot="studio-edge-label"][data-edge-id="${id}"]`,
              ),
            ].map(shown);
          const out = [];
          const start = performance.now();
          const sample = () => {
            const frame = document.querySelector(
              '[data-slot="studio-section-frame"][data-section-id="se-group"]',
            );
            const stack = document.querySelector(
              '.react-flow__node[data-id="se-group"]',
            );
            out.push({
              t: Math.round(performance.now() - start),
              frame: frame ? shown(frame) : 0,
              stack: stack ? shown(stack) : 0,
              cards: max(
                members.flatMap((id) => [
                  ...document.querySelectorAll(
                    `.react-flow__node[data-id="${id}"] > *`,
                  ),
                ]),
              ),
              // Once the frame is gone the section's inner line is gone; until then (the stack
              // fading in) it is measured.
              lines:
                frame && shown(frame) > 0
                  ? max(
                      lines.flatMap((id) => [
                        ...document.querySelectorAll(
                          `.react-flow__edge[data-id="${id}"] path, [data-slot="studio-edge-label"][data-edge-id="${id}"]`,
                        ),
                      ]),
                    )
                  : 0,
              crossing: Object.fromEntries(
                crossing.map((id) => [id, drawn(id)]),
              ),
            });
            if (performance.now() - start < 900) requestAnimationFrame(sample);
            else resolve(out);
          };
          document
            .querySelector(
              '[data-slot="studio-section-frame"][data-section-id="se-group"] [data-slot="studio-section-collapse"]',
            )
            .click();
          requestAnimationFrame(sample);
        }),
    );
    assert.ok(samples.length > 10, `${samples.length} frames sampled`);
    for (const s of samples) {
      assert.ok(
        s.frame > 0.5 || s.stack > 0.5,
        `frame or stack at ${s.t} ms: ${JSON.stringify(s)}`,
      );
      assert.ok(
        s.lines <= s.cards + 0.1,
        `lines outlast their cards at ${s.t} ms: ${JSON.stringify(s)}`,
      );
      for (const [id, parts] of Object.entries(s.crossing))
        assert.ok(
          parts.length > 0 && parts.every((o) => o > 0.9),
          `${id} crosses the section's edge and stays drawn at ${s.t} ms: ${JSON.stringify(s)}; ${id} over time: ${samples.map((x) => `${x.t}:${x.crossing[id].map((o) => o.toFixed(2)).join("/") || "-"}`).join(" ")}`,
        );
    }
    assert.ok(samples.at(-1).stack > 0.99, "the stack stands at the end");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

/**
 * Samples where a line starts on screen (its path's first point, `line` a selector for the
 * path): once before `selector` is clicked (t -1), then every frame for `ms`.
 */
function sampleLineStart(page, line, selector, ms = 700) {
  return page.evaluate(
    ({ line, selector, ms }) =>
      new Promise((resolve) => {
        const out = [];
        const start = performance.now();
        const at = () => {
          const path = document.querySelector(line);
          if (!path) return null;
          const p = path.getPointAtLength(0);
          const s = new DOMPoint(p.x, p.y).matrixTransform(path.getScreenCTM());
          return { x: Math.round(s.x), y: Math.round(s.y) };
        };
        const sample = () => {
          out.push({ t: Math.round(performance.now() - start), at: at() });
          if (performance.now() - start < ms) requestAnimationFrame(sample);
          else resolve(out);
        };
        out.push({ t: -1, at: at() });
        document.querySelector(selector).click();
        requestAnimationFrame(sample);
      }),
    { line, selector, ms },
  );
}
const lineOf = (id) =>
  `.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`;
/** The trip a sampled line end made: its whole way, and its largest step from one frame to the next. */
function trip(samples) {
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const ats = samples.map((s) => s.at);
  const steps = ats.slice(1).map((a, i) => dist(a, ats[i]));
  return {
    way: dist(ats[0], ats.at(-1)),
    step: Math.max(...steps),
    timeline: samples.map((s) => `${s.t}:${s.at.x},${s.at.y}`).join(" "),
  };
}
/**
 * What is wrong with a sampled line end's trip between a section's cards and its stack: a frame
 * it is not drawn in; a way of 100 px or less; fewer than three frames on its way (more than 5%
 * from both ends); a step of three quarters of the way in one frame (the curve's largest step at
 * 60 fps is about a third; a jump is all of it); or a first frame after the click already more
 * than 40% of the way along (a partial snap, review r4: the clock started before the first frame).
 */
function glideFaults(name, line, samples) {
  const faults = [];
  if (samples.length <= 10)
    faults.push(`${name}: ${samples.length} frames sampled`);
  const blank = samples.filter((s) => !s.at).map((s) => s.t);
  if (blank.length)
    faults.push(`${name}: ${line} not drawn at ${blank.join(", ")} ms`);
  const drawn = samples.filter((s) => s.at);
  if (drawn.length < 2 || drawn[0].t !== -1)
    return [...faults, `${name}: ${line} not drawn before the click`];
  const { way, step, timeline } = trip(drawn);
  if (!(way > 100))
    faults.push(`${name}: ${line}'s start moves only ${way} px`);
  const from = drawn[0].at;
  const to = drawn.at(-1).at;
  const off = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const along = drawn.filter(
    (s) => off(s.at, from) > way * 0.05 && off(s.at, to) > way * 0.05,
  ).length;
  if (!(along >= 3 && step < way * 0.75))
    faults.push(
      `${name}: ${line}'s start shows on its way in ${along} frames and steps ${Math.round(step)} px in one frame of its ${Math.round(way)} px way: ${timeline}`,
    );
  const first = drawn[1];
  if (off(first.at, from) > way * 0.4)
    faults.push(
      `${name}: ${line}'s start is ${Math.round(off(first.at, from))} px of its ${Math.round(way)} px way along in the first frame after the click (${first.t} ms): ${timeline}`,
    );
  return faults;
}
const COLLAPSE_BUTTON =
  '[data-slot="studio-section-frame"][data-section-id="se-group"] [data-slot="studio-section-collapse"]';
const EXPAND_BUTTON =
  '[data-slot="studio-section-card"][data-section-id="se-group"] [data-slot="studio-section-expand"]';

// Review 2026-11-08 r3: a line that crosses the section's edge ended on its member card's port
// while the card faded, then jumped about 209 px to the stack's port in one frame at the
// hand-over. Its end now travels with the morph, on the tokens' base rung and curve, and back on
// expand (glideFaults).
await check(
  "collapse and expand: a line that crosses the section's edge travels to the stack's port and back, with no jump",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const opening = await sampleLineStart(
      page,
      lineOf("cn-end"),
      EXPAND_BUTTON,
    );
    await page.waitForTimeout(500);
    const closing = await sampleLineStart(
      page,
      lineOf("cn-end"),
      COLLAPSE_BUTTON,
    );
    // Both ways are judged before the check fails, so a failure names each.
    assert.deepEqual(
      [
        ...glideFaults("expand", "cn-end", opening),
        ...glideFaults("collapse", "cn-end", closing),
      ],
      [],
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Review 2026-11-08 r4 (R1): a line only the route draws from the section to the next stop (no
// connection joins them) is a new line once the section opens (route:se-group>s-next becomes
// route:sc-demo>s-next), so it was drawn afresh at the cards' port: a jump. It travels as a
// connection's line does, both ways.
await check(
  "collapse and expand: a line only the route draws out of the section travels to the stack's port and back, with no jump",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=routed" });
    const line =
      '.react-flow__edge[data-id^="route:"][data-id$=">s-next"] path.react-flow__edge-path';
    const opening = await sampleLineStart(page, line, EXPAND_BUTTON);
    await page.waitForTimeout(500);
    const closing = await sampleLineStart(page, line, COLLAPSE_BUTTON);
    assert.deepEqual(
      [
        ...glideFaults("expand", "the route's line to s-next", opening),
        ...glideFaults("collapse", "the route's line to s-next", closing),
      ],
      [],
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

/**
 * Samples s-next and the se-group section through a click on the section's Expand, frame by
 * frame as painted: once before the click (t -1), then for 700 ms each frame's s-next x and the
 * most the section's frame or member cards are drawn at (its own opacity times its ancestors').
 */
function sampleNeighbour(page) {
  return page.evaluate(
    (selector) =>
      new Promise((resolve) => {
        const shown = (el) => {
          if (getComputedStyle(el).visibility === "hidden") return 0;
          let o = 1;
          for (let at = el; at && at !== document.body; at = at.parentElement)
            o *= Number(getComputedStyle(at).opacity);
          return o;
        };
        const take = (t) => {
          const next = document.querySelector(
            '.react-flow__node[data-id="s-next"]',
          );
          const frame = document.querySelector(
            '[data-slot="studio-section-frame"][data-section-id="se-group"]',
          );
          const cards = ["sc-arch", "sc-demo"].flatMap((id) => [
            ...document.querySelectorAll(
              `.react-flow__node[data-id="${id}"] > *`,
            ),
          ]);
          return {
            t,
            x: next ? next.getBoundingClientRect().x : null,
            open: Math.max(frame ? shown(frame) : 0, ...cards.map(shown)),
          };
        };
        const out = [take(-1)];
        const start = performance.now();
        // Each frame is read as it was painted: from a task posted in its animation frame,
        // which runs after that frame's other callbacks and its paint (the map's glide renders
        // in a callback after this one).
        const sample = () => {
          const t = Math.round(performance.now() - start);
          const done = performance.now() - start >= 700;
          const painted = new MessageChannel();
          painted.port1.onmessage = () => {
            out.push(take(t));
            if (done) resolve(out);
          };
          painted.port2.postMessage(null);
          if (!done) requestAnimationFrame(sample);
        };
        document.querySelector(selector).click();
        requestAnimationFrame(sample);
      }),
    EXPAND_BUTTON,
  );
}
const timelineOf = (samples) =>
  samples
    .map(
      (s) =>
        `${s.t}:${s.x === null ? "-" : s.x.toFixed(1)}/${s.open.toPrecision(2)}`,
    )
    .join(" ");

/** A CSS `cubic-bezier(x1, y1, x2, y2)` as a function of time (0..1). */
function bezier(css) {
  const m = /^cubic-bezier\(([^)]*)\)$/.exec(css.trim());
  assert.ok(m, `the standard curve is a cubic-bezier: ${css}`);
  const [x1, y1, x2, y2] = m[1].split(",").map(Number);
  const at = (a, b, u) =>
    3 * (1 - u) ** 2 * u * a + 3 * (1 - u) * u * u * b + u ** 3;
  return (x) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 60; i++) {
      const u = (lo + hi) / 2;
      if (at(x1, x2, u) < x) lo = u;
      else hi = u;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}

/**
 * The largest share of its way a glide over `ms` on `ease` covers in one frame at a perfect
 * 60 fps, over every phase of its start against the frames (0.1 ms apart).
 */
function curveFloor(ease, ms) {
  const F = 1000 / 60;
  let most = 0;
  for (let phase = 0; phase < F; phase += 0.1) {
    let before = 0;
    for (let at = phase; at < ms + F; at += F) {
      const now = ease(Math.min(1, at / ms));
      most = Math.max(most, now - before);
      before = now;
    }
  }
  return most;
}

/** The base rung (ms) and the standard curve, read from the page's tokens. */
async function motionTokens(page) {
  const tokens = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return {
      base: style.getPropertyValue("--duration-base").trim(),
      fast: style.getPropertyValue("--duration-fast").trim(),
      ease: style.getPropertyValue("--ease-standard").trim(),
    };
  });
  const inMs = (value) =>
    Number.parseFloat(value) * (/[^m]s$/.test(value) ? 1000 : 1);
  const ms = inMs(tokens.base);
  const fast = inMs(tokens.fast);
  assert.ok(ms > 0, `the base rung reads as a duration: ${tokens.base}`);
  assert.ok(fast > 0, `the fast rung reads as a duration: ${tokens.fast}`);
  return { tokens, ms, fast };
}

// Review 2026-11-08 r5: as the section opened, the cards after it stood still for about 50 ms and
// then s-next covered about 66% of its way in one frame: its glide's clock started at the render
// that saw its new place, and mounting and measuring the opened section held the frames back. Its
// clock now starts at the first frame after that render and moves on at most one nominal frame
// per frame, so no frame steps further than the curve itself does at 60 fps (plus 5 points).
await check(
  "expand: the card after the section starts moving as the section shows and glides there with no jump",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=routed" });
    const { tokens, ms } = await motionTokens(page);
    const floor = curveFloor(bezier(tokens.ease), ms);
    const samples = await sampleNeighbour(page);
    const timeline = timelineOf(samples);
    assert.ok(samples.length > 10, `${samples.length} frames sampled`);
    assert.ok(
      samples.every((s) => s.x !== null),
      `s-next drawn every frame: ${timeline}`,
    );
    assert.ok(samples[0].open === 0, `the section is closed before the click`);
    const from = samples[0].x;
    const way = Math.abs(samples.at(-1).x - from);
    assert.ok(way > 100, `s-next travels ${Math.round(way)} px: ${timeline}`);
    // Moving: more than 2% of its way from where it stood (a settling measure shifts it below 1 px).
    const moves = samples.findIndex((s) => Math.abs(s.x - from) > way * 0.02);
    const shows = samples.findIndex((s) => s.open > 0);
    assert.ok(shows > 0, `the section shows: ${timeline}`);
    const steps = samples.slice(1).map((s, i) => Math.abs(s.x - samples[i].x));
    const step = Math.max(...steps) / way;
    const bound = floor + 0.05;
    console.log(
      `# s-next on ${tokens.base} ${tokens.ease}: largest step ${(step * 100).toFixed(1)}% of ${Math.round(way)} px, bound ${(bound * 100).toFixed(1)}% (the curve's ${(floor * 100).toFixed(1)}% + 5); moves at ${samples[moves]?.t} ms, the section shows at ${samples[shows].t} ms`,
    );
    if (process.env.ATLAS_STORY_GROUPS_TIMELINE)
      console.log(`# s-next x / section shown: ${timeline}`);
    // Both are judged before the check fails, so a failure names each.
    const faults = [
      Math.abs(moves - shows) <= 1
        ? null
        : `s-next first moves at ${samples[moves]?.t} ms, more than a frame apart from the section showing at ${samples[shows].t} ms`,
      step <= bound
        ? null
        : `s-next steps ${(step * 100).toFixed(1)}% of its ${Math.round(way)} px way in one frame, more than the curve's ${(floor * 100).toFixed(1)}% at 60 fps + 5`,
    ].filter(Boolean);
    assert.ok(
      faults.length === 0,
      `${faults.join("; ")}; s-next x / section shown, ms after the click: ${timeline}`,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Review 2026-11-08 r5 (critic bar): the opened section's first visible frame stood at 0.52,
// a third of its fade skipped, as the frame its fade started in ran long. Its fade now starts on
// the first frame painted after it mounts and moves on at most one nominal frame per frame, so its
// first visible frame is no further along than the curve's first step at 60 fps (plus 5 points).
await check(
  "expand: the section fades in from its first painted frame",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=routed" });
    const { tokens, ms } = await motionTokens(page);
    const first = bezier(tokens.ease)(Math.min(1, 1000 / 60 / ms));
    const bound = first + 0.05;
    const samples = await sampleNeighbour(page);
    const timeline = timelineOf(samples);
    const shows = samples.find((s) => s.open > 0);
    assert.ok(shows, `the section shows: ${timeline}`);
    const frames = samples
      .slice(2)
      .map((s, i) => s.t - samples[i + 1].t)
      .join(",");
    console.log(
      `# section on ${tokens.base} ${tokens.ease}: first visible at ${shows.t} ms, ${(shows.open * 100).toFixed(1)}% shown, bound ${(bound * 100).toFixed(1)}% (the curve's first step ${(first * 100).toFixed(1)}% + 5); frames ${frames} ms`,
    );
    assert.ok(
      shows.open <= bound,
      `the section's first visible frame (${shows.t} ms) is ${(shows.open * 100).toFixed(1)}% shown, more than the curve's first step at 60 fps + 5 (${(bound * 100).toFixed(1)}%): ${timeline}`,
    );
    assert.ok(samples.at(-1).open > 0.99, `the section stands: ${timeline}`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Under reduced motion the card after the section does not glide: it stands at its new place
// in the first frame it moves in.
await check(
  "reduced motion: expand moves the card after the section at once",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=routed",
      reducedMotion: "reduce",
    });
    const samples = await sampleNeighbour(page);
    const timeline = timelineOf(samples);
    const to = samples.at(-1).x;
    const way = Math.abs(to - samples[0].x);
    assert.ok(way > 100, `s-next travels ${Math.round(way)} px: ${timeline}`);
    const between = samples.filter(
      (s) => Math.abs(s.x - samples[0].x) > 1 && Math.abs(s.x - to) > 1,
    );
    assert.deepEqual(
      between.map((s) => s.t),
      [],
      `s-next shows between its places: ${timeline}`,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

/**
 * Samples the se-group section through a click on `selector`: once before it (t -1), then every
 * frame for `ms`. Each sample has the opacity the frame, the stack and each member card are drawn
 * at (its own times its ancestors', none when hidden), the inner line's (cn-demo, its path and
 * pill), and for each line that crosses the section's edge its parts' opacities and where it
 * starts on screen. `first` clicks another button `gap` ms before (once `selector` exists), its
 * time on the first sample's `gap`. `painted` reads each frame after its animation frame callbacks
 * ran, just before it paints (a ResizeObserver delivers there): what the frame shows, with no
 * callback of the page's still to run; a read in an animation frame may come before them.
 */
function sampleSection(
  page,
  selector,
  ms = 700,
  { first = null, painted = false } = {},
) {
  return page.evaluate(
    ({ selector, ms, first, painted }) =>
      new Promise((resolve, reject) => {
        const shown = (el) => {
          if (getComputedStyle(el).visibility === "hidden") return 0;
          let o = 1;
          for (let at = el; at && at !== document.body; at = at.parentElement)
            o *= Number(getComputedStyle(at).opacity);
          return o;
        };
        const max = (els) => Math.max(0, ...els.map(shown));
        const card = (id) =>
          max([
            ...document.querySelectorAll(
              `.react-flow__node[data-id="${id}"] > *`,
            ),
          ]);
        const line = (id) => {
          const path = document.querySelector(
            `.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`,
          );
          const parts = [
            ...document.querySelectorAll(
              `.react-flow__edge[data-id="${id}"] path.react-flow__edge-path, [data-slot="studio-edge-label"][data-edge-id="${id}"]`,
            ),
          ].map(shown);
          if (!path) return { parts, at: null };
          const p = path.getPointAtLength(0);
          const s = new DOMPoint(p.x, p.y).matrixTransform(path.getScreenCTM());
          return { parts, at: { x: Math.round(s.x), y: Math.round(s.y) } };
        };
        // Where the line's arrow stands from its target card's port.
        const arrowGap = (id, card, handle) => {
          const path = document.querySelector(
            `.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`,
          );
          const port = document.querySelector(
            `.react-flow__node[data-id="${card}"] [data-handleid="${handle}"]`,
          );
          if (!path || !port) return null;
          const p = path.getPointAtLength(path.getTotalLength());
          const s = new DOMPoint(p.x, p.y).matrixTransform(path.getScreenCTM());
          const box = port.getBoundingClientRect();
          return {
            x: s.x - (box.left + box.width / 2),
            y: s.y - (box.top + box.height / 2),
          };
        };
        // The height on screen of a line's lane (its path) and of its pill.
        const laneOf = (id) => {
          const path = document.querySelector(
            `.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`,
          );
          const pill = document.querySelector(
            `[data-slot="studio-edge-label"][data-edge-id="${id}"]`,
          );
          if (!path || !pill) return null;
          const y = Number(path.getAttribute("d").match(/Q \S+ (\S+)/)?.[1]);
          const s = new DOMPoint(0, y).matrixTransform(path.getScreenCTM());
          return { line: s.y, pill: pill.getBoundingClientRect().top };
        };
        // How far the stack's paper edges stand out from under it.
        const paper = () => {
          const stack = document.querySelector(
            '.react-flow__node[data-id="se-group"]',
          );
          return stack
            ? Math.hypot(
                ...getComputedStyle(stack, "::before")
                  .translate.split(" ")
                  .map(parseFloat)
                  .map((v) => v || 0),
              )
            : null;
        };
        const out = [];
        let start = performance.now();
        const take = (t) => {
          const frame = document.querySelector(
            '[data-slot="studio-section-frame"][data-section-id="se-group"]',
          );
          const stack = document.querySelector(
            '.react-flow__node[data-id="se-group"]',
          );
          out.push({
            t,
            frame: frame ? shown(frame) : 0,
            stack: stack ? shown(stack) : 0,
            neighbour:
              document
                .querySelector('.react-flow__node[data-id="s-end"]')
                ?.getBoundingClientRect().left ?? null,
            arch: card("sc-arch"),
            demo: card("sc-demo"),
            inner: max([
              ...document.querySelectorAll(
                '.react-flow__edge[data-id="cn-demo"] path, [data-slot="studio-edge-label"][data-edge-id="cn-demo"]',
              ),
            ]),
            innerParts: line("cn-demo").parts,
            stackText: max([
              ...document.querySelectorAll(
                '[data-slot="studio-section-card"][data-section-id="se-group"] > :not(.react-flow__handle)',
              ),
            ]),
            archText: max([
              ...document.querySelectorAll(
                '.react-flow__node[data-id="sc-arch"] > * > :not(.react-flow__handle)',
              ),
            ]),
            crossing: Object.fromEntries(
              ["cn-arch", "cn-detail", "cn-end"].map((id) => [id, line(id)]),
            ),
            nodes: Object.fromEntries(
              [...document.querySelectorAll(".react-flow__node")].map((n) => {
                const box = n.getBoundingClientRect();
                return [n.dataset.id, { x: box.left, y: box.top }];
              }),
            ),
            arrowGap: arrowGap("cn-end", "s-end", "left"),
            lane: laneOf("cn-short"),
            paper: paper(),
          });
        };
        // A box off the page whose size each frame changes, so its observer runs in that frame.
        const box = document.createElement("div");
        box.style.cssText = "position:fixed;left:-9px;top:-9px;height:1px";
        let size = 1;
        let observer = null;
        // A sampler that stalls fails its check; it must not hold the suite up for ever.
        const stalled = setTimeout(() => {
          observer?.disconnect();
          box.remove();
          reject(new Error(`sampling stalled after ${out.length} samples`));
        }, ms + 30_000);
        const finish = () => {
          clearTimeout(stalled);
          observer?.disconnect();
          box.remove();
          resolve(out);
        };
        const read = () => {
          take(Math.round(performance.now() - start));
          if (performance.now() - start < ms) return true;
          finish();
          return false;
        };
        const sample = () => {
          if (painted) {
            size = size === 1 ? 2 : 1;
            box.style.width = `${size}px`;
            return;
          }
          if (read()) requestAnimationFrame(sample);
        };
        const begin = (gap) => {
          take(-1);
          if (gap !== null) out[0].gap = gap;
          start = performance.now();
          document.querySelector(selector).click();
          if (painted) {
            document.body.append(box);
            // Each frame's size change, the first frame's included, is delivered once.
            observer = new ResizeObserver(() => {
              if (read()) requestAnimationFrame(sample);
            });
            observer.observe(box);
          }
          requestAnimationFrame(sample);
        };
        if (!first) {
          begin(null);
          return;
        }
        document.querySelector(first.selector).click();
        const clicked = performance.now();
        // The stack mounts long before it stands; a button there can not be hit yet.
        const canHit = () => {
          const button = document.querySelector(selector);
          if (!button) return false;
          const box = button.getBoundingClientRect();
          return button.contains(
            document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            ),
          );
        };
        const wait = () => {
          const t = performance.now() - clicked;
          if (
            t >= first.gap &&
            canHit() &&
            card("sc-arch") >= (first.arch ?? 0) &&
            paper() >= (first.paper ?? 0)
          )
            begin(Math.round(t));
          else requestAnimationFrame(wait);
        };
        requestAnimationFrame(wait);
      }),
    { selector, ms, first, painted },
  );
}
const ARROW_GAP_PX = 2;
/** One hand-over: nothing moves once the stack stands (critic r7: the card after it stopped short). */
function movedAfterStackStood(samples) {
  const stands = samples.findIndex((s) => s.stack >= 1 && s.frame === 0);
  if (stands === -1) return ["the stack does not stand"];
  const faults = [];
  for (const s of samples.slice(stands + 1))
    for (const [id, at] of Object.entries(s.nodes)) {
      const was = samples[stands].nodes[id];
      if (was && Math.hypot(at.x - was.x, at.y - was.y) > 0.5)
        faults.push(
          `${id} moved ${Math.round(at.x - was.x)} px, frame ${samples.indexOf(s)}, after the stack stood in frame ${stands}`,
        );
    }
  return faults;
}
/** How far a frame's arrow stands off its card's port, against where it stands at rest. */
const arrowOff = (samples, s) =>
  s.arrowGap
    ? Math.hypot(
        s.arrowGap.x - samples[0].arrowGap.x,
        s.arrowGap.y - samples[0].arrowGap.y,
      )
    : Infinity;
/**
 * What a section's toggle may not do to the lines around it, frame by frame (critic r7): the arrow
 * of the line to the card after the section stays on that card's port, and the go-to above the row
 * and its pill take its lane's way at no more than the curve's largest step (`bound`, a share of
 * that way). `way` is how far the lane moves on the screen between the section's two states.
 */
function linesKeptFaults(samples, way, bound) {
  const faults = [];
  for (const s of samples)
    if (arrowOff(samples, s) > ARROW_GAP_PX)
      faults.push(
        `the arrow stands ${arrowOff(samples, s)} px off its card: ${brief(s)}`,
      );
  for (const part of ["line", "pill"]) {
    const step = Math.max(
      ...samples.slice(1).map((s, i) => {
        const a = samples[i].lane?.[part];
        const b = s.lane?.[part];
        return a === undefined || b === undefined ? Infinity : Math.abs(b - a);
      }),
    );
    if (step / way > bound)
      faults.push(
        `the go-to's ${part} moved ${step.toFixed(1)} of its ${way.toFixed(1)} px in one frame, more than ${(bound * 100).toFixed(1)}%`,
      );
  }
  return faults;
}
/** Where the go-to above the row stands on the screen now (`laneOf`, as sampled). */
const laneNow = (page) =>
  page.evaluate(() => {
    const path = document.querySelector(
      '.react-flow__edge[data-id="cn-short"] path.react-flow__edge-path',
    );
    const y = Number(path.getAttribute("d").match(/Q \S+ (\S+)/)?.[1]);
    return new DOMPoint(0, y).matrixTransform(path.getScreenCTM()).y;
  });

/**
 * Takes the page's animation frames and clock in hand: each frame is one nominal frame on the page's
 * time, whatever it took on the wall, until `window.__release`. So a check about what happens at a
 * given frame sees the same frames on a loaded machine as on an idle one (the page's clock catches
 * up with the wall only when frames are long, `tickGlide`). `running`, they go on by themselves;
 * otherwise each `window.__frame` is one, and resolves when its commits have settled.
 */
const handFrames = (page, { running = false } = {}) =>
  page.evaluate((running) => {
    let time = performance.now();
    let on = true;
    let id = 0;
    let due = new Map();
    // As the browser's own: a callback cancelled by one before it in the frame does not run.
    let inFrame = new Map();
    const askFrame = window.requestAnimationFrame.bind(window);
    const dropFrame = window.cancelAnimationFrame.bind(window);
    const step = () => {
      time += 1000 / 60;
      inFrame = due;
      due = new Map();
      for (const f of inFrame.values()) f(time);
    };
    const pump = () => {
      if (!on) return;
      step();
      askFrame(pump);
    };
    performance.now = () => time;
    window.requestAnimationFrame = (f) => {
      due.set(++id, f);
      return id;
    };
    window.cancelAnimationFrame = (at) => {
      due.delete(at);
      inFrame.delete(at);
    };
    if (running) askFrame(pump);
    window.__frame = () =>
      new Promise((resolve) => {
        step();
        askFrame(() => askFrame(() => askFrame(resolve)));
      });
    window.__release = () => {
      on = false;
      delete performance.now;
      window.requestAnimationFrame = askFrame;
      window.cancelAnimationFrame = dropFrame;
      for (const f of due.values()) askFrame(f);
    };
  }, running);
const nominalFrames = (page) => handFrames(page, { running: true });
const realFrames = (page) => page.evaluate(() => window.__release());

/**
 * One hand-over's stack: no step of its strength past the curve's largest (`bound`), and its paper
 * edges (their whole way `paperWay`) take none either.
 */
function stackStepFaults(samples, bound, paperWay) {
  const faults = [];
  for (const [i, s] of samples.entries()) {
    if (i < 1) continue;
    const was = samples[i - 1];
    // The first frame is the clock's, which pins the fades.
    if (i > 1 && Math.abs(s.stack - was.stack) > bound)
      faults.push(`the stack jumps: ${brief(was)} to ${brief(s)}`);
    if (
      s.paper !== null &&
      was.paper !== null &&
      Math.abs(s.paper - was.paper) > bound * paperWay + 0.01
    )
      faults.push(
        `the paper edges jump: ${was.paper} to ${s.paper} px, frame ${i}`,
      );
  }
  return faults;
}

/** The section's state now, and every section animation still on the page. */
const sectionNow = (page) =>
  page.evaluate(() => {
    const shown = (el) => {
      if (!el || getComputedStyle(el).visibility === "hidden") return 0;
      let o = 1;
      for (let at = el; at && at !== document.body; at = at.parentElement)
        o *= Number(getComputedStyle(at).opacity);
      return o;
    };
    const card = (id) =>
      shown(document.querySelector(`.react-flow__node[data-id="${id}"] > *`));
    const place = (a) => {
      const el = a.effect?.target;
      const at = el?.closest?.("[data-id]") ?? el;
      return at?.dataset?.id ?? at?.dataset?.slot ?? at?.tagName;
    };
    return {
      stack: shown(
        document.querySelector('.react-flow__node[data-id="se-group"]'),
      ),
      frame: shown(
        document.querySelector(
          '[data-slot="studio-section-frame"][data-section-id="se-group"]',
        ),
      ),
      arch: card("sc-arch"),
      demo: card("sc-demo"),
      held: document
        .getAnimations()
        .filter((a) => a.animationName?.startsWith("studio-group-"))
        .map((a) => `${a.animationName}:${a.playState}@${place(a)}`),
    };
  });
const standsOpen = (now) =>
  now.frame > 0.99 && now.arch > 0.99 && now.demo > 0.99 && now.stack === 0;
const standsClosed = (now) =>
  now.stack > 0.99 && now.frame === 0 && now.arch === 0 && now.demo === 0;
/** Animation frames the page asks for in `ms`: none once nothing moves. */
const framesAskedFor = (page, ms) =>
  page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const real = window.requestAnimationFrame;
        let asked = 0;
        window.requestAnimationFrame = (run) => {
          asked++;
          return real.call(window, run);
        };
        setTimeout(() => {
          window.requestAnimationFrame = real;
          resolve(asked);
        }, ms);
      }),
    ms,
  );
const slowed = async (page, context, rate = 4) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  return cdp;
};
/** How far along the way from `from` to `to` a line's start is (0..1). */
const along = (at, from, to) =>
  Math.hypot(at.x - from.x, at.y - from.y) /
  Math.max(1, Math.hypot(to.x - from.x, to.y - from.y));
const brief = (s) =>
  `${s.t} ms stack ${s.stack.toFixed(2)} frame ${s.frame.toFixed(2)} arch ${s.arch.toFixed(2)} demo ${s.demo.toFixed(2)} cn-demo ${s.inner.toFixed(2)} ${Object.entries(
    s.crossing,
  )
    .map(
      ([id, l]) => `${id} ${l.parts.map((o) => o.toFixed(2)).join("/") || "-"}`,
    )
    .join(" ")}`;

// Critic 2026-11-08 r4 (C1): at the click the stack went unseen at once while the frame and the
// cards stayed at nothing for about 90 ms, so the section's place was blank, the crossing lines
// pointed at empty canvas and the inner line drew at full strength between two unseen cards. The
// stack now fades out on the curve the first card fades in on (no delay for it), the inner line
// and its pill come in with the later of its cards, and the crossing lines stay drawn.
await check(
  "expand cross-fades the stack into the cards: the section's place always shows one, the inner line never outruns its cards, the crossing lines stay",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const samples = await sampleSection(page, EXPAND_BUTTON, 900);
    assert.ok(samples.length > 10, `${samples.length} frames sampled`);
    const faults = [];
    for (const s of samples) {
      if (!(s.stack + s.arch > 0.9))
        faults.push(`the section's place is blank: ${brief(s)}`);
      if (!(s.inner <= Math.min(s.arch, s.demo) + 0.1))
        faults.push(`the inner line outruns its cards: ${brief(s)}`);
      for (const [id, l] of Object.entries(s.crossing))
        if (!(l.parts.length > 0 && l.parts.every((o) => o > 0.9)))
          faults.push(`${id} is not drawn: ${brief(s)}`);
    }
    const end = samples.at(-1);
    if (!(end.arch > 0.99 && end.demo > 0.99 && end.frame > 0.99))
      faults.push(`the frame and cards stand at the end: ${brief(end)}`);
    if (end.stack !== 0)
      faults.push(`the stack is gone at the end: ${brief(end)}`);
    assert.deepEqual(faults, []);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic 2026-11-08 r5 (BLOCK): expand then collapse within 200 ms left the stack at opacity 0 for
// good. The expand's clock wrote to and finished the stack's leave animation after the stylesheet
// had cancelled it, which revived it outside CSS's control, held at its last frame on a node that
// survives the swap. A transition's clock now drops what CSS took away and never finishes anything.
for (const gap of [40, 100, 200])
  await check(
    `expand then collapse ${gap} ms later: the stack comes back at full strength, nothing held, and the section still opens`,
    async () => {
      const { page, errors, context } = await open({
        query: "fixture=grouped",
      });
      const samples = await sampleSection(page, COLLAPSE_BUTTON, 900, {
        first: { selector: EXPAND_BUTTON, gap },
      });
      const timeline = samples.map(brief).join("\n  ");
      const now = await sectionNow(page);
      console.log(
        `# second click ${samples[0].gap} ms after the first; ${JSON.stringify(now)}`,
      );
      assert.ok(standsClosed(now), `the stack stands: ${JSON.stringify(now)}`);
      assert.deepEqual(now.held, []);
      // From the frame going on the stack is whole: never the blank a revived animation left.
      const goes = samples.findIndex((s, i) => i > 0 && s.frame === 0);
      assert.ok(goes > 0, `the frame goes: ${timeline}`);
      for (const s of samples.slice(goes))
        assert.ok(s.stack > 0.99, `the stack is whole: ${brief(s)}`);
      // The collapse really draws: no held entry fade keeps the cards up until they unmount.
      const mounted = samples.slice(1).filter((s) => s.arch > 0);
      assert.ok(
        mounted.length === 0 || Math.min(...mounted.map((s) => s.arch)) < 0.5,
        `the cards fade out: ${timeline}`,
      );
      await page.locator(EXPAND_BUTTON).click();
      await page.waitForTimeout(900);
      const again = await sectionNow(page);
      assert.ok(standsOpen(again), `it opens: ${JSON.stringify(again)}`);
      assert.deepEqual(again.held, []);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Critic r6, fix 1: a collapse arriving during an expand released the expand's animations, so cards
// jumped from .52 to 1.00 and the stack from .48 to 0, then faded the other way. It runs back from
// where it is now, on the same per-frame step, and nothing on the map jumps. As painted.
// On a slower CPU the first frames take the first 150 ms, so its collapse waits to be mid-way.
for (const { gap, cpu, arch } of [
  { gap: 40 },
  { gap: 100 },
  { gap: 150 },
  { gap: 0, cpu: 4, arch: 0.3 },
  { gap: 0, cpu: 4, arch: 0.7 },
])
  await check(
    `collapse ${cpu ? `on a ${cpu}x slower CPU with the first card at ${arch}` : `${gap} ms`} into an expand runs it back: no step past the curve's largest, nothing blank, the stack stands, nothing held`,
    async () => {
      const { page, errors, context } = await open({
        query: "fixture=grouped",
      });
      const { tokens, ms } = await motionTokens(page);
      const bound = curveFloor(bezier(tokens.ease), ms) + 0.05;
      // How far the neighbour travels between the section's two states.
      const left = () =>
        page.evaluate(
          () =>
            document
              .querySelector('.react-flow__node[data-id="s-end"]')
              .getBoundingClientRect().left,
        );
      const lineAt = () =>
        page.evaluate(() => {
          const path = document.querySelector(
            '.react-flow__edge[data-id="cn-end"] path.react-flow__edge-path',
          );
          const p = path.getPointAtLength(0);
          const s = new DOMPoint(p.x, p.y).matrixTransform(path.getScreenCTM());
          return { x: s.x, y: s.y };
        });
      const closedAt = await left();
      const lineClosed = await lineAt();
      const laneClosed = await laneNow(page);
      await page.locator(EXPAND_BUTTON).click();
      await page.waitForTimeout(900);
      const way = Math.abs((await left()) - closedAt);
      assert.ok(way > 100, `the neighbour steps aside, ${way} px`);
      const laneWay = Math.abs((await laneNow(page)) - laneClosed);
      assert.ok(laneWay > 10, `the go-to's lane moves, ${laneWay} px`);
      const lineOpen = await lineAt();
      const lineWay = Math.hypot(
        lineOpen.x - lineClosed.x,
        lineOpen.y - lineClosed.y,
      );
      assert.ok(lineWay > 100, `the line's end travels, ${lineWay} px`);
      await page.locator(COLLAPSE_BUTTON).click();
      await page.waitForTimeout(900);
      if (cpu) await slowed(page, context, cpu);
      const samples = await sampleSection(
        page,
        COLLAPSE_BUTTON,
        cpu ? 1600 : 700,
        { first: { selector: EXPAND_BUTTON, gap, arch }, painted: true },
      );
      const timeline = samples
        .map((s) => `${brief(s)} neighbour ${Math.round(s.neighbour)}`)
        .join("\n  ");
      if (process.env.ATLAS_STORY_GROUPS_TIMELINE) console.log(`# ${timeline}`);
      const steps = {};
      for (const key of ["stack", "frame", "arch", "demo"])
        steps[key] = Math.max(
          ...samples.slice(1).map((s, i) => Math.abs(s[key] - samples[i][key])),
        );
      steps.neighbour =
        Math.max(
          ...samples
            .slice(1)
            .map((s, i) => Math.abs(s.neighbour - samples[i].neighbour)),
        ) / way;
      // Rounded to the pixel, as the samples read it.
      steps.line =
        Math.max(
          ...samples.slice(1).map((s, i) => {
            const a = s.crossing["cn-end"].at;
            const b = samples[i].crossing["cn-end"].at;
            return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
          }),
        ) / lineWay;
      const gone = samples.findIndex((s) => s.frame === 0 && s.t >= 0);
      console.log(
        `# second click ${samples[0].gap} ms after the first; bound ${bound.toFixed(3)}; steps ${Object.entries(
          steps,
        )
          .map(([k, v]) => `${k} ${v.toFixed(3)}`)
          .join(
            " ",
          )}; at the click stack ${samples[0].stack.toFixed(2)} arch ${samples[0].arch.toFixed(2)}; frame gone at ${samples[gone]?.t} ms`,
      );
      const faults = [];
      for (const [key, step] of Object.entries(steps))
        if (step > bound)
          faults.push(`${key} moved ${step.toFixed(3)} in one frame`);
      for (const s of samples) {
        if (!(s.stack + s.arch > 0.9))
          faults.push(`the section's place is blank: ${brief(s)}`);
        for (const [id, l] of Object.entries(s.crossing))
          if (!(l.at && l.parts.length > 0 && l.parts.every((o) => o > 0.9)))
            faults.push(`${id} is not drawn: ${brief(s)}`);
      }
      faults.push(...linesKeptFaults(samples, laneWay, bound));
      faults.push(...movedAfterStackStood(samples));
      // It ran back from where it was, and it did not start over.
      assert.ok(gone > 0, `the frame goes: ${timeline}`);
      for (const s of samples.slice(gone))
        if (!(s.stack > 0.99))
          faults.push(`the frame gone, the stack is not whole: ${brief(s)}`);
      assert.deepEqual(faults, [], timeline);
      const now = await sectionNow(page);
      assert.ok(standsClosed(now), `the stack stands: ${JSON.stringify(now)}`);
      assert.deepEqual(now.held, []);
      if (cpu) await slowed(page, context, 1);
      assert.equal(await framesAskedFor(page, 300), 0, "the frames stop");
      await page.locator(EXPAND_BUTTON).click();
      await page.waitForTimeout(900);
      assert.ok(standsOpen(await sectionNow(page)), "it opens again");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Critic r7, fix 1. With time to settle between frames the card after the section runs back a frame
// behind the stack, and the arrival restarted a glide from there, as a second motion. A loaded
// machine's real frames hide it: it takes each frame by hand, each given time to settle.
for (const { frames, cpu } of [
  { frames: 3 },
  { frames: 6 },
  { frames: 9 },
  { frames: 6, cpu: 4 },
])
  await check(
    `a collapse ${frames} frames into an expand${cpu ? ` on a ${cpu}x slower CPU` : ""} is one motion: nothing moves after the stack stands`,
    async () => {
      const { page, errors, context } = await open({
        query: "fixture=grouped",
      });
      if (cpu) await slowed(page, context, cpu);
      await handFrames(page);
      const take = () =>
        page.evaluate(() => {
          const shown = (el) => {
            if (!el || getComputedStyle(el).visibility === "hidden") return 0;
            let o = 1;
            for (let at = el; at && at !== document.body; at = at.parentElement)
              o *= Number(getComputedStyle(at).opacity);
            return o;
          };
          return {
            stack: shown(
              document.querySelector('.react-flow__node[data-id="se-group"]'),
            ),
            frame: shown(
              document.querySelector(
                '[data-slot="studio-section-frame"][data-section-id="se-group"]',
              ),
            ),
            nodes: Object.fromEntries(
              [...document.querySelectorAll(".react-flow__node")].map((n) => {
                const box = n.getBoundingClientRect();
                return [n.dataset.id, { x: box.left, y: box.top }];
              }),
            ),
          };
        });
      const frame = () => page.evaluate(() => window.__frame());
      for (let i = 0; i < 2; i++) await frame();
      await page.evaluate(
        (b) => document.querySelector(b).click(),
        EXPAND_BUTTON,
      );
      for (let i = 0; i < frames; i++) await frame();
      await page.evaluate(
        (b) => document.querySelector(b).click(),
        COLLAPSE_BUTTON,
      );
      const samples = [];
      for (let i = 0; i < frames + 14; i++) {
        await frame();
        samples.push(await take());
      }
      const timeline = samples
        .map(
          (s) =>
            `${s.stack.toFixed(2)}/${Math.round(s.nodes["s-end"]?.x ?? -1)}`,
        )
        .join(" ");
      console.log(`# stack/next card: ${timeline}`);
      assert.deepEqual(movedAfterStackStood(samples), [], timeline);
      await realFrames(page);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// The other order. The Expand button only exists once the stack stands, so this is reachable from
// about the base rung on; the check waits for the button, and below the rung there is none to hit.
for (const gap of [200, 260, 320])
  await check(
    `collapse then expand ${gap} ms later: the section stands open, nothing held`,
    async () => {
      const { page, errors, context } = await open({
        query: "fixture=grouped",
      });
      await expand(page, "se-group");
      await page.waitForTimeout(700);
      const samples = await sampleSection(page, EXPAND_BUTTON, 900, {
        first: { selector: COLLAPSE_BUTTON, gap },
      });
      const now = await sectionNow(page);
      console.log(
        `# second click ${samples[0].gap} ms after the first; ${JSON.stringify(now)}`,
      );
      assert.ok(standsOpen(now), `it stands: ${JSON.stringify(now)}`);
      assert.deepEqual(now.held, []);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Critic r8, FIX 1: a plain collapse took the stack from nothing to full, ring included, in one frame.
// The words of the stack and of the card: at no moment do both stand above a quarter, on either
// way of the trade (critic r10).
const WORDS_TOGETHER = 0.25;
await check(
  "collapse: the stack and the first card cross-fade on one curve, their words a step apart, and the paper edges stay under it",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const { tokens, ms } = await motionTokens(page);
    const bound = curveFloor(bezier(tokens.ease), ms) + 0.05;
    const paperWay = await page.evaluate(() =>
      Math.hypot(
        ...getComputedStyle(
          document.querySelector('.react-flow__node[data-id="se-group"]'),
          "::before",
        )
          .translate.split(" ")
          .map(parseFloat)
          .map((v) => v || 0),
      ),
    );
    assert.ok(paperWay > 1, `the paper edges stand out, ${paperWay} px`);
    await expand(page, "se-group");
    await page.waitForTimeout(700);
    await nominalFrames(page);
    const samples = await sampleSection(page, COLLAPSE_BUTTON, 700);
    await realFrames(page);
    if (process.env.ATLAS_STORY_GROUPS_TIMELINE)
      console.log(
        `# ${samples.map((s) => `${brief(s)} paper ${s.paper} texts ${s.stackText.toFixed(2)}/${s.archText.toFixed(2)}`).join("\n# ")}`,
      );
    const faults = stackStepFaults(samples, bound, paperWay);
    // From the frame after the click: the clock pins the animations in the first.
    const trade = samples.slice(2).filter((s) => s.frame > 0);
    assert.ok(trade.length >= 5, `${trade.length} frames of the trade`);
    assert.ok(
      trade.some((s) => s.stack > 0.2 && s.stack < 0.8),
      "the stack passes through the middle",
    );
    for (const s of trade) {
      if (Math.abs(s.stack + s.arch - 1) > 0.05)
        faults.push(`stack and card do not add up: ${brief(s)}`);
      // At no moment do both sets stand above a quarter. Collapse's crossing is its own, about .24
      // at any clock phase; expand's is about .03. The rule here before said no stack word at all
      // while the card's stood above .1, which is what made them wait for the fade's end and snap
      // in (critic r9); the one after that passed by where the clock landed (critic r10).
      if (Math.min(s.stackText, s.archText) > WORDS_TOGETHER)
        faults.push(
          `their words stand over each other, ${s.stackText} and ${s.archText}: ${brief(s)}`,
        );
      if (s.paper > 0.01) faults.push(`the paper stands out at ${s.t} ms`);
    }
    assert.deepEqual(faults, []);
    assert.ok(samples.at(-1).stack > 0.99, brief(samples.at(-1)));
    assert.ok(
      Math.abs(samples.at(-1).paper - paperWay) < 0.01,
      `the paper edges end out, ${samples.at(-1).paper} px`,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r9, finding 1: the node-level cross-fade had cured the pop by moving it into the card's
// contents, which reached 64% of their detail in one frame after a blank beat. So what a person
// sees of the words, child opacity times node opacity, frame by frame.
const WORDS_GONE = 0.1;
function wordFaults(samples, bound, parts) {
  const faults = [];
  const trade = samples.slice(2).filter((s) => s.frame > 0);
  assert.ok(trade.length >= 5, `${trade.length} frames of the trade`);
  for (let i = 1; i < samples.length; i++)
    for (const part of parts) {
      const step = Math.abs(samples[i][part] - samples[i - 1][part]);
      if (step > bound)
        faults.push(`${part} jumps ${step.toFixed(3)}: ${brief(samples[i])}`);
    }
  const blank = samples.filter(
    (s) => Math.max(s.stackText, s.archText) < WORDS_GONE,
  );
  if (blank.length > 1)
    faults.push(
      `the words are all but gone for ${blank.length} frames, at ${blank.map((s) => s.t).join(", ")} ms`,
    );
  for (const s of trade) {
    if (Math.abs(s.stack + s.arch - 1) > 0.05)
      faults.push(`stack and card do not add up: ${brief(s)}`);
    if (Math.min(s.stackText, s.archText) > WORDS_TOGETHER)
      faults.push(
        `both words stand, ${s.stackText.toFixed(2)} and ${s.archText.toFixed(2)}: ${brief(s)}`,
      );
  }
  return faults;
}
// Critic r10, ruling B: an opening's old words clear quickly, as the next card takes off. The step
// bound (.42 on this curve) bounds arrivals only: no token could bring so quick an exit under it,
// and a longer exit would raise the overlap. So an exit has its own rule: the words only fall, and
// stand under .1 within 50 ms of their first drop.
const WORD_EXIT_MS = 50;
function wordExitFaults(samples, part) {
  const first = samples.findIndex(
    (s, i) => i > 0 && s[part] < samples[i - 1][part],
  );
  if (first < 0) return [`${part} never falls`];
  const faults = [];
  for (let i = first; i < samples.length; i++) {
    const s = samples[i];
    if (s[part] > samples[i - 1][part])
      faults.push(`${part} rises at ${s.t} ms: ${s[part].toFixed(3)}`);
    if (s.t - samples[first].t >= WORD_EXIT_MS && s[part] >= WORDS_GONE)
      faults.push(
        `${part} still stands at ${s[part].toFixed(3)}, ${(s.t - samples[first].t).toFixed(0)} ms after its first drop`,
      );
  }
  return faults;
}
const wordLine = (samples) =>
  samples
    .filter((s) => s.stack > 0 && s.stack < 1)
    .map((s) => `${s.t}:${s.stackText.toFixed(2)}/${s.archText.toFixed(2)}`)
    .join(" ");

for (const theme of ["light", "dark"]) {
  await check(
    `${theme}: collapse brings the stack's words in along the curve, with no blank beat and no words over words`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      const { tokens, ms } = await motionTokens(page);
      const bound = curveFloor(bezier(tokens.ease), ms) + 0.05;
      await expand(page, "se-group");
      await page.waitForTimeout(700);
      await nominalFrames(page);
      const samples = await sampleSection(page, COLLAPSE_BUTTON, 700);
      await realFrames(page);
      console.log(`# ${theme} collapse words: ${wordLine(samples)}`);
      assert.deepEqual(
        wordFaults(samples, bound, ["stackText", "archText"]),
        [],
      );
      assert.ok(samples.at(-1).stackText > 0.99, brief(samples.at(-1)));
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    `${theme}: expand: the stack's words clear fast and only fall, and the card's arrive along the curve`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      const { tokens, ms } = await motionTokens(page);
      const bound = curveFloor(bezier(tokens.ease), ms) + 0.05;
      await nominalFrames(page);
      const samples = await sampleSection(page, EXPAND_BUTTON, 700);
      await realFrames(page);
      console.log(`# ${theme} expand words: ${wordLine(samples)}`);
      assert.deepEqual(
        [
          ...wordFaults(samples, bound, ["archText"]),
          ...wordExitFaults(samples, "stackText"),
        ],
        [],
      );
      assert.ok(samples.at(-1).archText > 0.99, brief(samples.at(-1)));
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    `${theme}: expand during a close brings the card's words in along the curve, with no blank beat and no words over words`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      const { tokens, ms } = await motionTokens(page);
      const bound = curveFloor(bezier(tokens.ease), ms) + 0.05;
      await expand(page, "se-group");
      await page.waitForTimeout(700);
      await nominalFrames(page);
      const samples = await sampleSection(page, EXPAND_BUTTON, 700, {
        first: { selector: COLLAPSE_BUTTON, gap: 0, paper: 0 },
      });
      await realFrames(page);
      console.log(`# ${theme} expand during close words: ${wordLine(samples)}`);
      // The incoming words only: a stack cut off in its arrival leaves from wherever it had got to,
      // and a plain expand's check above bounds the exit they share.
      assert.deepEqual(wordFaults(samples, bound, ["archText"]), []);
      const out = Math.max(
        ...samples
          .slice(1)
          .map((s, i) => Math.abs(s.stackText - samples[i].stackText)),
      );
      console.log(`# ${theme} expand during close, words out: step ${out}`);
      assert.ok(samples.at(-1).archText > 0.99, brief(samples.at(-1)));
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

await check(
  "the stack's Expand can not be reached before it stands: not by the pointer, not by the keyboard",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const { ms } = await motionTokens(page);
    await expand(page, "se-group");
    await page.waitForTimeout(700);
    await nominalFrames(page);
    const seen = await page.evaluate(
      ({ COLLAPSE_BUTTON, EXPAND_BUTTON }) =>
        new Promise((resolve) => {
          document.querySelector(COLLAPSE_BUTTON).click();
          const start = performance.now();
          const out = [];
          const look = () => {
            const button = document.querySelector(EXPAND_BUTTON);
            const frame = document.querySelector(
              '[data-slot="studio-section-frame"][data-section-id="se-group"]',
            );
            if (button && frame) {
              const box = button.getBoundingClientRect();
              out.push({
                t: Math.round(performance.now() - start),
                hit: button.contains(
                  document.elementFromPoint(
                    box.left + box.width / 2,
                    box.top + box.height / 2,
                  ),
                ),
                inert: button.closest(".react-flow__node").inert,
              });
            }
            if (frame) requestAnimationFrame(look);
            else {
              const node = button?.closest(".react-flow__node");
              resolve({ out, stands: node ? !node.inert : null });
            }
          };
          requestAnimationFrame(look);
        }),
      { COLLAPSE_BUTTON, EXPAND_BUTTON },
    );
    await realFrames(page);
    assert.ok(
      seen.out.length >= Math.floor(ms / (1000 / 60)) - 3,
      `frames with both, ${seen.out.length}`,
    );
    assert.deepEqual(
      seen.out.filter((s) => s.hit || !s.inert),
      [],
    );
    assert.equal(seen.stands, true);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r8: an expand clicked during a close might pop. What can be clicked is the stack that
// stands, with its paper edges on their way out (they jumped there on the click).
for (const [when, paperAt] of [
  ["the first frame the stack stands", 0],
  ["with the paper edges half out", 0.4],
])
  await check(
    `expand clicked ${when}: nothing jumps, and the section stands open`,
    async () => {
      const { page, errors, context } = await open({
        query: "fixture=grouped",
      });
      const { tokens, ms } = await motionTokens(page);
      const bound = curveFloor(bezier(tokens.ease), ms) + 0.05;
      const paperWay = await page.evaluate(() =>
        Math.hypot(
          ...getComputedStyle(
            document.querySelector('.react-flow__node[data-id="se-group"]'),
            "::before",
          )
            .translate.split(" ")
            .map(parseFloat)
            .map((v) => v || 0),
        ),
      );
      await expand(page, "se-group");
      await page.waitForTimeout(700);
      await nominalFrames(page);
      const samples = await sampleSection(page, EXPAND_BUTTON, 700, {
        first: {
          selector: COLLAPSE_BUTTON,
          gap: 0,
          paper: paperAt * paperWay,
        },
      });
      await realFrames(page);
      if (process.env.ATLAS_STORY_GROUPS_TIMELINE)
        console.log(
          `# ${samples.map((s) => `${brief(s)} paper ${s.paper} texts ${s.stackText.toFixed(2)}/${s.archText.toFixed(2)}`).join("\n# ")}`,
        );
      assert.ok(
        samples[0].paper >= paperAt * paperWay,
        `clicked at paper ${samples[0].paper}`,
      );
      assert.deepEqual(stackStepFaults(samples, bound, paperWay), []);
      await page.waitForTimeout(600);
      const now = await sectionNow(page);
      assert.ok(standsOpen(now), JSON.stringify(now));
      assert.deepEqual(now.held, []);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Critic r7, fixes 2 and 3: on every toggle the line to the card after the section let go of that
// card (a 70 px gap), and the go-to above the row jumped its lane's way in one frame.
for (const way of ["expand", "collapse"])
  await check(
    `${way}: the line to the next card stays on its port and the go-to's lane moves along the curve`,
    async () => {
      const { page, errors, context } = await open({
        query: "fixture=grouped",
      });
      const { tokens, ms } = await motionTokens(page);
      const bound = curveFloor(bezier(tokens.ease), ms) + 0.05;
      const laneClosed = await laneNow(page);
      await expand(page, "se-group");
      const laneWay = Math.abs((await laneNow(page)) - laneClosed);
      assert.ok(laneWay > 10, `the go-to's lane moves, ${laneWay} px`);
      if (way === "expand") {
        await page.locator(COLLAPSE_BUTTON).click();
        await page.waitForTimeout(900);
      }
      const samples = await sampleSection(
        page,
        way === "expand" ? EXPAND_BUTTON : COLLAPSE_BUTTON,
        900,
        { painted: true },
      );
      const moved = samples.filter(
        (s, i) => i && s.lane?.line !== samples[i - 1].lane?.line,
      ).length;
      console.log(
        `# ${way}: lane way ${laneWay.toFixed(1)} px, ${moved} frames on it, bound ${bound.toFixed(3)}; largest arrow gap ${Math.max(...samples.map((s) => arrowOff(samples, s))).toFixed(2)} px`,
      );
      assert.deepEqual(linesKeptFaults(samples, laneWay, bound), []);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Review r7: at the turn every running glide was marked as running back, another section's too:
// the second section's stack, on its way aside as the first opens, ran backwards.
/** Each of the first section's and the second's buttons (fixture `two-sections`). */
const sectionButton = (id, part) =>
  `[data-slot="studio-section-${part === "expand" ? "card" : "frame"}"][data-section-id="${id}"] [data-slot="studio-section-${part}"]`;
/**
 * The frames from each click of `clicks` (a button and how many frames follow it), one nominal
 * frame apiece: where every node stands in each.
 */
async function framesOfClicks(page, clicks) {
  await handFrames(page);
  const out = [];
  for (const [selector, frames] of clicks) {
    const hit = await page.evaluate((b) => {
      const button = document.querySelector(b);
      button?.click();
      return Boolean(button);
    }, selector);
    assert.ok(hit, `${selector} is there`);
    for (let i = 0; i < frames; i++) {
      await page.evaluate(() => window.__frame());
      out.push(
        await page.evaluate(() =>
          Object.fromEntries(
            [...document.querySelectorAll(".react-flow__node")].map((n) => [
              n.dataset.id,
              n.getBoundingClientRect().left,
            ]),
          ),
        ),
      );
    }
  }
  await realFrames(page);
  return out;
}
/** Each node whose largest step between two frames is over `bound` of how far it travels. */
function jumps(samples, bound) {
  return Object.keys(samples[0]).flatMap((id) => {
    const xs = samples.map((s) => s[id]).filter((x) => x !== undefined);
    const way = Math.max(...xs) - Math.min(...xs);
    const step = Math.max(0, ...xs.slice(1).map((x, i) => Math.abs(x - xs[i])));
    return way > 1 && step / way > bound
      ? [
          `${id} ${step.toFixed(1)} of ${way.toFixed(1)} px in one frame: ${xs.map(Math.round).join(" ")}`,
        ]
      : [];
  });
}

// Coordinator r9, the third click: collapse, an expand clicked as the paper edges come out, and a
// collapse during that expand's way back. At the landing the stack stands again: its paper edges
// took their whole way in one frame, and the card after the section its whole way, if the expand
// was clicked before the close moved it. `stood`: frames after the stack stands; `opened`: frames
// of the expand before the third click.
for (const [stood, opened, theme] of [
  [0, 1, "light"],
  [0, 3, "dark"],
  [3, 3, "light"],
  [7, 6, "dark"],
])
  await check(
    `a collapse ${opened} frames into an expand clicked ${stood} frames after the stack stood (${theme}): nothing jumps, and the stack stands`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      const { tokens, ms } = await motionTokens(page);
      const bound = curveFloor(bezier(tokens.ease), ms) + 0.05;
      await expand(page, "se-group");
      await page.waitForTimeout(700);
      await handFrames(page);
      const read = () =>
        page.evaluate(() => {
          const shown = (el) => {
            if (!el || getComputedStyle(el).visibility === "hidden") return 0;
            let o = 1;
            for (let at = el; at && at !== document.body; at = at.parentElement)
              o *= Number(getComputedStyle(at).opacity);
            return o;
          };
          const node = (id) =>
            document.querySelector(`.react-flow__node[data-id="${id}"]`);
          const stack = node("se-group");
          return {
            stack: shown(stack),
            frame: shown(
              document.querySelector(
                '[data-slot="studio-section-frame"][data-section-id="se-group"]',
              ),
            ),
            arch: shown(node("sc-arch")?.firstElementChild),
            demo: shown(node("sc-demo")?.firstElementChild),
            inner: 0,
            crossing: {},
            paper: stack
              ? Math.hypot(
                  ...getComputedStyle(stack, "::before")
                    .translate.split(" ")
                    .map(parseFloat)
                    .map((v) => v || 0),
                )
              : null,
            lefts: Object.fromEntries(
              [...document.querySelectorAll(".react-flow__node")].map((n) => [
                n.dataset.id,
                n.getBoundingClientRect().left,
              ]),
            ),
          };
        });
      const samples = [];
      const frames = async (n, until = () => false) => {
        for (let i = 0; i < n && !(await until()); i++) {
          await page.evaluate(() => window.__frame());
          samples.push({ t: samples.length, ...(await read()) });
        }
      };
      const hit = async (selector) =>
        assert.ok(
          await page.evaluate((b) => {
            const button = document.querySelector(b);
            button?.click();
            return Boolean(button);
          }, selector),
          `${selector} is there`,
        );
      await hit(COLLAPSE_BUTTON);
      await frames(40, () =>
        page.evaluate((b) => {
          const button = document.querySelector(b);
          if (!button || button.closest("[inert]")) return false;
          const box = button.getBoundingClientRect();
          return (
            document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            ) === button
          );
        }, EXPAND_BUTTON),
      );
      await frames(stood);
      const { paper: clicked } = await read();
      await hit(EXPAND_BUTTON);
      await frames(opened);
      // Its way back is still running: the third click has that expand to turn.
      assert.ok(((opened + 1) * 1000) / 60 < ms, `${opened} frames, ${ms} ms`);
      await hit(COLLAPSE_BUTTON);
      await frames(40);
      const paperWay = samples.at(-1).paper;
      assert.ok(paperWay > 1, `the paper edges end out, ${paperWay} px`);
      assert.ok(
        clicked < paperWay - 1,
        `the expand stopped them on their way, at ${clicked} of ${paperWay} px`,
      );
      assert.deepEqual(stackStepFaults(samples, bound, paperWay), []);
      assert.deepEqual(
        jumps(
          samples.map((s) => s.lefts),
          bound,
        ),
        [],
      );
      await realFrames(page);
      await page.waitForTimeout(600);
      const now = await sectionNow(page);
      assert.ok(standsClosed(now), `the stack stands: ${JSON.stringify(now)}`);
      assert.deepEqual(now.held, []);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Review r8: `back` goes null too when another section's expand takes the `opening` slot, and that
// was taken for arrival: a node on its way back jumped to where it set out from.
await check(
  "a section running back, and another's expand clicked on the way: nothing jumps",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=two-sections",
    });
    const { tokens, ms } = await motionTokens(page);
    const bound = curveFloor(bezier(tokens.ease), ms) + 0.05;
    const samples = await framesOfClicks(page, [
      [sectionButton("se-group", "expand"), 8],
      [sectionButton("se-group", "collapse"), 3],
      [sectionButton("se-two", "expand"), 40],
    ]);
    assert.deepEqual(jumps(samples, bound), []);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Review r8: the section that lands must leave the other's reversal alone.
await check(
  "two sections running back: the first landing leaves the other's way back alone, and nothing jumps",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=two-sections",
    });
    const { tokens, ms } = await motionTokens(page);
    const bound = curveFloor(bezier(tokens.ease), ms) + 0.05;
    const samples = await framesOfClicks(page, [
      [sectionButton("se-group", "expand"), 8],
      [sectionButton("se-group", "collapse"), 3],
      [sectionButton("se-two", "expand"), 4],
      [sectionButton("se-two", "collapse"), 40],
    ]);
    assert.deepEqual(jumps(samples, bound), []);
    await page.waitForTimeout(600);
    assert.equal(
      await page.locator('[data-slot="studio-section-frame"]').count(),
      0,
      "both stand closed",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a section reversed while another section's expand moves its stack: that glide runs on",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=two-sections",
    });
    const button = (id, part) =>
      `[data-slot="studio-section-${part === "expand" ? "card" : "frame"}"][data-section-id="${id}"] [data-slot="studio-section-${part}"]`;
    const seen = await page.evaluate(
      ({ first, opens, closes }) =>
        new Promise((resolve) => {
          const xs = [];
          const x = () =>
            document
              .querySelector('.react-flow__node[data-id="se-two"]')
              ?.getBoundingClientRect().left ?? null;
          document.querySelector(first).click();
          let frames = 0;
          let closed = false;
          let opened = false;
          const wait = () => {
            frames++;
            xs.push(x());
            if (frames === 2 && !opened) {
              opened = true;
              document.querySelector(opens).click();
            }
            const close = document.querySelector(closes);
            if (frames >= 4 && !closed && close) {
              closed = true;
              close.click();
            }
            if (frames < 40) requestAnimationFrame(wait);
            else resolve({ xs, closed });
          };
          requestAnimationFrame(wait);
        }),
      {
        first: button("se-group", "expand"),
        opens: button("se-two", "expand"),
        closes: button("se-two", "collapse"),
      },
    );
    assert.ok(seen.closed, "the second section's expand was reversed");
    const present = seen.xs.filter((x) => x !== null);
    assert.ok(present.length > 30, `the stack stays: ${seen.xs.join(" ")}`);
    const way = present.at(-1) - present[0];
    assert.ok(way > 100, `the stack steps aside: ${seen.xs.join(" ")}`);
    const backwards = present
      .slice(1)
      .map((x, i) => x - present[i])
      .filter((step) => step < -0.5);
    assert.deepEqual(
      backwards,
      [],
      `the stack runs on its way: ${seen.xs.join(" ")}`,
    );
    const { tokens, ms } = await motionTokens(page);
    const bound = curveFloor(bezier(tokens.ease), ms) + 0.05;
    const step = Math.max(
      ...present.slice(1).map((x, i) => Math.abs(x - present[i])),
    );
    console.log(
      `# stack way ${Math.round(way)} px; largest step ${(step / way).toFixed(3)}, bound ${bound.toFixed(3)}`,
    );
    assert.ok(
      step / way <= bound,
      `the stack steps ${Math.round(step)} of ${Math.round(way)} px in one frame: ${seen.xs.join(" ")}`,
    );
    await page.waitForTimeout(900);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r7, polish 1: the stack's ring and ports popped on after its fade, in one frame.
await check(
  "a selected stack keeps its ring and ports through its fades",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await page.locator('.react-flow__node[data-id="se-group"]').click();
    await page.waitForTimeout(300);
    const ring = () =>
      page.evaluate(() => {
        const node = document.querySelector(
          '.react-flow__node[data-id="se-group"]',
        );
        return {
          selected: node?.classList.contains("selected") ?? null,
          port: node
            ? getComputedStyle(node.querySelector('[data-handleid="right"]'))
                .borderTopColor
            : null,
        };
      });
    const before = await ring();
    assert.equal(before.selected, true, "the stack is selected");
    const samples = await page.evaluate(
      ({ expand, collapse }) =>
        new Promise((resolve) => {
          const out = [];
          document.querySelector(expand).click();
          let frames = 0;
          const wait = () => {
            frames++;
            const node = document.querySelector(
              '.react-flow__node[data-id="se-group"]',
            );
            if (node)
              out.push({
                frames,
                selected: node.classList.contains("selected"),
                port: getComputedStyle(
                  node.querySelector('[data-handleid="right"]'),
                ).borderTopColor,
              });
            if (frames === 6) document.querySelector(collapse)?.click();
            if (frames < 40) requestAnimationFrame(wait);
            else resolve(out);
          };
          requestAnimationFrame(wait);
        }),
      { expand: EXPAND_BUTTON, collapse: COLLAPSE_BUTTON },
    );
    assert.ok(samples.length > 30, `the stack stays: ${samples.length}`);
    const plain = samples.filter((s) => !s.selected || s.port !== before.port);
    assert.deepEqual(plain, [], "ring and ports stand on every frame");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Review r8: real cards take `groups.picked` too; the closing stack took only the selection.
await check(
  "a picked stack keeps its ring through its fades, as a picked card does",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=two-sections",
    });
    await pickTwo(page, "se-group", "se-two");
    await page.waitForTimeout(300);
    const selected = () =>
      page.evaluate(
        () =>
          document
            .querySelector('.react-flow__node[data-id="se-group"]')
            ?.classList.contains("selected") ?? null,
      );
    assert.equal(await selected(), true, "the stack is picked");
    const samples = await framesOfClicks(page, [
      [sectionButton("se-group", "expand"), 6],
    ]);
    assert.ok(samples.length);
    const seen = await page.evaluate(
      ({ collapse }) =>
        new Promise((resolve) => {
          const out = [];
          let frames = 0;
          document.querySelector(collapse)?.click();
          const wait = () => {
            frames++;
            const node = document.querySelector(
              '.react-flow__node[data-id="se-group"]',
            );
            if (node) out.push(node.classList.contains("selected"));
            if (frames < 40) requestAnimationFrame(wait);
            else resolve(out);
          };
          requestAnimationFrame(wait);
        }),
      { collapse: sectionButton("se-group", "collapse") },
    );
    assert.ok(seen.length > 20, `the stack stands: ${seen.length}`);
    assert.deepEqual(
      seen.filter((selected) => !selected),
      [],
      "the ring stands on every frame",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r8, polish 6: the closed stack took the green ring, the open frame showed nothing.
for (const theme of ["light", "dark"])
  await check(
    `${theme}: a selected open section's frame has the primary border, and loses it with the selection`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      await expand(page, "se-group");
      await page.waitForTimeout(700);
      const colours = () =>
        page.evaluate(() => {
          const probe = (name) => {
            const el = document.createElement("div");
            el.style.color = `var(${name})`;
            document.body.append(el);
            const colour = getComputedStyle(el).color;
            el.remove();
            return colour;
          };
          const frame = document.querySelector(
            '[data-slot="studio-section-frame"][data-section-id="se-group"]',
          );
          const style = getComputedStyle(frame);
          return {
            frame: style.borderTopColor,
            style: style.borderTopStyle,
            primary: probe("--primary"),
            plain: probe("--flow-group-border"),
          };
        });
      await page.locator('[data-outline-id="s-open"]').click();
      await page.waitForTimeout(200);
      const before = await colours();
      assert.equal(before.frame, before.plain, "unselected: the plain edge");
      await page.locator('[data-outline-id="se-group"]').click();
      await page.waitForTimeout(200);
      const selected = await colours();
      assert.equal(selected.frame, selected.primary, "selected: the primary");
      assert.equal(selected.style, "dashed", "still a frame's dashed edge");
      await page.locator('[data-outline-id="s-open"]').click();
      await page.waitForTimeout(200);
      const after = await colours();
      assert.equal(after.frame, after.plain, "deselected: the plain edge");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Critic r7, polish 3: on a selected card the port's ring half covered the line's start dot.
await check(
  "a selected card's port stands in for the start dot of its lines; other lines keep theirs",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const dot = (id) =>
      page.locator(
        `.react-flow__edge[data-id="${id}"] [data-slot="flow-source-dot"]`,
      );
    assert.equal(await dot("cn-arch").count(), 1, "unselected: a dot");
    await page.locator('.react-flow__node[data-id="s-open"]').click();
    await page.waitForTimeout(200);
    assert.equal(await dot("cn-arch").count(), 0, "selected: its port");
    // A go-to leaves by a port that stays unseen.
    assert.equal(await dot("cn-short").count(), 1, "the go-to keeps its dot");
    // A line into the selected card keeps its source's dot.
    await page.locator('.react-flow__node[data-id="s-end"]').click();
    await page.waitForTimeout(200);
    assert.equal(await dot("cn-arch").count(), 1, "deselected: a dot again");
    assert.equal(await dot("cn-short").count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
    // Read only no port shows, so the dot stays.
    const readOnly = await open({ query: "fixture=grouped&readonly=1" });
    await readOnly.page.locator('.react-flow__node[data-id="s-open"]').click();
    await readOnly.page.waitForTimeout(200);
    assert.equal(
      await readOnly.page
        .locator(
          '.react-flow__edge[data-id="cn-arch"] [data-slot="flow-source-dot"]',
        )
        .count(),
      1,
      "read only: a dot",
    );
    assert.deepEqual(readOnly.errors, []);
    await readOnly.context.close();
  },
);

// Critic r11, finding 1: Escape on a selected card dropped focus to the page, so Cmd+Z and the
// next Tab had nowhere to go on from. React Flow's own Escape blurs the node in the next frame, the
// wait below is what lets that show. A second Escape must not select it again either, which is
// what React Flow's handler does to a focused card that is not selected.
const FOCUS_SETTLED = 250;
const focusNow = (page, selector) =>
  page.evaluate((selector) => {
    const at = document.activeElement;
    return {
      kept: at === document.querySelector(selector),
      ring: at.matches(":focus-visible"),
      inStudio: Boolean(at.closest('[data-slot="story-studio"]')),
    };
  }, selector);
const moved = async (page, id) => {
  const box = await node(page, id).boundingBox();
  await page.mouse.move(box.x + 60, box.y + 30);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 70, { steps: 8 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(FOCUS_SETTLED);
};
const escapeFrom = async (page, id, ring) => {
  const selector = `.react-flow__node[data-id="${id}"]`;
  assert.deepEqual(
    await page.evaluate(
      (selector) => document.querySelector(selector).matches(".selected"),
      selector,
    ),
    true,
    "selected before the key",
  );
  await page.mouse.move(2, 2);
  for (const press of ["first", "second"]) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.deepEqual(
      await focusNow(page, selector),
      { kept: true, ring, inStudio: true },
      `${press} Escape`,
    );
    assert.equal(
      await node(page, id).evaluate((el) => el.matches(".selected")),
      false,
      `${press} Escape: nothing selected`,
    );
  }
  assert.equal(
    await node(page, id)
      .locator('[data-handleid="right"]')
      .first()
      .evaluate((el) => Number(getComputedStyle(el).opacity)),
    ring ? 1 : 0,
    "the card's ports show for the keyboard's focus only",
  );
};
const tabGoesOn = async (page, selector) => {
  await page.keyboard.press("Tab");
  const after = await focusNow(page, selector);
  assert.deepEqual(after, { kept: false, ring: true, inStudio: true });
};
for (const theme of ["light", "dark"]) {
  await check(
    `${theme}: Escape on a card selected by the pointer deselects it, focus stays with no ring, Cmd+Z undoes and Tab goes on`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      const start = await text(page);
      await moved(page, "sc-demo");
      assert.notEqual(await text(page), start, "the drag changed the source");
      await escapeFrom(page, "sc-demo", false);
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), start, "Cmd+Z reached the studio");
      await tabGoesOn(page, '.react-flow__node[data-id="sc-demo"]');
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
  await check(
    `${theme}: Escape on a card selected by the keyboard deselects it, focus and ring stay, Cmd+Z undoes and Tab goes on`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      const start = await text(page);
      await page.locator('.react-flow__node[data-id="sc-demo"]').focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(FOCUS_SETTLED);
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.notEqual(await text(page), start, "the key moved the card");
      await escapeFrom(page, "sc-demo", true);
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), start, "Cmd+Z reached the studio");
      await tabGoesOn(page, '.react-flow__node[data-id="sc-demo"]');
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}
await check(
  "Escape on a line keeps focus on it, the ring only when the keyboard put it there, and Cmd+Z still reaches the studio",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    const selector = '.react-flow__edge[data-id="cn-demo"]';
    const start = await text(page);
    await moved(page, "sc-demo");
    // From the keyboard. Its selection is the studio's, Enter being React Flow's own way to it.
    await page.locator(selector).focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(FOCUS_SETTLED);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.deepEqual(await focusNow(page, selector), {
      kept: true,
      ring: true,
      inStudio: true,
    });
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.equal(await text(page), start, "Cmd+Z reached the studio");
    // From the pointer: on the line, away from its label.
    const at = await page.evaluate((selector) => {
      const path = document.querySelector(`${selector} path`);
      const m = path.getScreenCTM();
      for (let f = 0; f < 1; f += 0.05) {
        const point = path.getPointAtLength(path.getTotalLength() * f);
        const x = point.x * m.a + m.e;
        const y = point.y * m.d + m.f;
        if (document.elementFromPoint(x, y)?.closest(selector)) return { x, y };
      }
      return null;
    }, selector);
    assert.ok(at, "the line shows somewhere");
    // A click on what already holds the keyboard's focus keeps its ring.
    await page.evaluate(() => document.activeElement.blur());
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.deepEqual(await focusNow(page, selector), {
      kept: true,
      ring: false,
      inStudio: true,
    });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.deepEqual(await focusNow(page, selector), {
      kept: true,
      ring: false,
      inStudio: true,
    });
    assert.deepEqual(errors, []);
    await context.close();
  },
);
// Round 10 could not reach this: the dot mounts as the selected card is let go, and the card has to
// keep the keyboard's focus through that for the dot to find its mark (`seatStartDot`).
await check(
  "Escape on a card selected by the keyboard: its lines' start dots stay away under its ports; by the pointer, they show",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const { fast } = await motionTokens(page);
    const dot = () =>
      page
        .locator('.react-flow__edge[data-id="cn-arch"] [data-start-dot]')
        .evaluate((el) => Number(getComputedStyle(el).opacity));
    const dots = () =>
      page
        .locator('.react-flow__edge[data-id="cn-arch"] [data-start-dot]')
        .count();
    await page.mouse.move(5, 5);
    await page.locator('.react-flow__node[data-id="s-open"]').focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(fast + 100);
    assert.equal(await dots(), 0, "selected: its lines draw no dot");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(fast + 100);
    assert.deepEqual(
      await focusNow(page, '.react-flow__node[data-id="s-open"]'),
      { kept: true, ring: true, inStudio: true },
    );
    assert.equal(await dot(), 0, "the port stands where the dot would");
    await page.keyboard.press("Tab");
    await page.waitForTimeout(fast + 100);
    assert.equal(await dot(), 1, "focus gone: the dot again");
    await node(page, "s-open").click({ position: { x: 60, y: 30 } });
    await page.mouse.move(5, 5);
    await page.waitForTimeout(fast + 100);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(fast + 100);
    assert.deepEqual(
      await focusNow(page, '.react-flow__node[data-id="s-open"]'),
      { kept: true, ring: false, inStudio: true },
    );
    assert.equal(await dot(), 1, "no port, so the dot stands");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r11, finding 2: a focused Undo or Redo going disabled dropped focus to the page, where
// Cmd+Z reaches nothing, in the very moment someone is undoing. Each hands focus to the other.
const UNDO = '[data-slot="studio-undo"]';
const REDO = '[data-slot="studio-redo"]';
const lookOf = (page, selector) =>
  page.locator(selector).evaluate((el) => {
    const c = getComputedStyle(el);
    return `${c.opacity} ${c.color} ${c.pointerEvents}`;
  });
for (const route of ["keyboard", "pointer"]) {
  await check(
    `Undo and Redo pressed by the ${route} until they run out hand focus to each other, and the keyboard goes on from there`,
    async () => {
      const { page, errors, context } = await open({ query: "fixture=mixed" });
      const ring = route === "keyboard";
      const press = (selector) =>
        ring ? page.keyboard.press("Enter") : page.locator(selector).click();
      const start = await text(page);
      await moved(page, "sc-demo");
      const once = await text(page);
      await moved(page, "sc-demo");
      const twice = await text(page);
      assert.notEqual(once, twice, "two changes to go back through");
      const live = await lookOf(page, UNDO);
      if (ring) {
        await page.locator(UNDO).focus();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
      }
      await press(UNDO);
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.deepEqual(
        await focusNow(page, UNDO),
        { kept: true, ring, inStudio: true },
        "one left: Undo keeps it",
      );
      await press(UNDO);
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), start);
      assert.deepEqual(
        await focusNow(page, REDO),
        { kept: true, ring, inStudio: true },
        "Undo ran out: Redo has it",
      );
      assert.equal(await page.locator(UNDO).isDisabled(), true);
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), once, "Cmd+Shift+Z redid");
      // Mirror: with Redo in hand, on to where it runs out.
      await page.locator(REDO).focus();
      if (ring) {
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
      }
      await press(REDO);
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), twice);
      assert.deepEqual(
        await focusNow(page, UNDO),
        { kept: true, ring, inStudio: true },
        "Redo ran out: Undo has it",
      );
      assert.equal(await page.locator(REDO).isDisabled(), true);
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), once, "Cmd+Z undid");
      // Disabled looks as it did: the handover changes where focus goes and nothing else.
      assert.equal(await lookOf(page, UNDO), live, "live looks as before");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}
// Critic r12 ruling, round 13: a section's Expand and Collapse hand focus to each other, and a click
// on the map's empty ground leaves it on the map's surface. Sampled per painted frame: focus on the
// page in any one of them means Cmd+Z and the next Tab have nothing to go on from.
const MAP_SURFACE = '[data-slot="studio-map"] .react-flow';
const focusFrames = (page) =>
  page.evaluate(() => {
    const seen = [];
    window.__focusFrames = seen;
    const tick = () => {
      if (window.__focusFrames !== seen) return;
      const at = document.activeElement;
      seen.push(
        !at || at === document.body
          ? "BODY"
          : (at.getAttribute("data-slot") ??
              at.className?.toString().split(" ")[0]),
      );
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
const focusSeen = (page) =>
  page.evaluate(() => {
    const seen = window.__focusFrames;
    window.__focusFrames = null;
    return seen;
  });
// A keyboard's route to a button: a Tab into it, as a Tab is what lights the ring.
const reachByKey = async (page, selector) => {
  await page.locator(selector).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  assert.equal(
    await page.evaluate(
      (selector) =>
        document.activeElement === document.querySelector(selector) &&
        document.activeElement.matches(":focus-visible"),
      selector,
    ),
    true,
    "reached by the keyboard, with the ring",
  );
};
const pressBy = async (page, route, selector) => {
  if (route === "keyboard") {
    await reachByKey(page, selector);
    await page.keyboard.press("Enter");
  } else await page.locator(selector).click();
};
// What a ring would change on the control.
const ringLook = (page, selector) =>
  page.locator(selector).evaluate((el) => {
    const css = getComputedStyle(el);
    return [
      css.outlineStyle,
      css.outlineWidth,
      css.outlineColor,
      css.boxShadow,
      css.borderColor,
      css.backgroundColor,
      css.color,
    ].join(" | ");
  });
const HANDOVER_SETTLED = 900;
const handOverIn = async (page, { route, reduced, press, to }) => {
  const ring = route === "keyboard";
  const start = await text(page);
  await page.keyboard.press("ControlOrMeta+z");
  await page.waitForTimeout(FOCUS_SETTLED);
  const before = await text(page);
  assert.notEqual(before, start, "the studio has a change to go back through");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.waitForTimeout(FOCUS_SETTLED);
  assert.equal(await text(page), start);
  await focusFrames(page);
  await pressBy(page, route, press);
  // During the motion: wherever focus stands now, the studio's keys work from it.
  await page.waitForTimeout(reduced ? 0 : 60);
  await page.keyboard.press("ControlOrMeta+z");
  assert.equal(await text(page), before, "Cmd+Z during the motion");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  assert.equal(await text(page), start, "Cmd+Shift+Z during the motion");
  await page.mouse.move(2, 2);
  await page.waitForTimeout(HANDOVER_SETTLED);
  const frames = await focusSeen(page);
  assert.ok(frames.length > 10, `sampled ${frames.length} frames`);
  assert.deepEqual(
    frames.filter((at) => at === "BODY" || at === undefined),
    [],
    `focus through the motion: ${[...new Set(frames)].join(" > ")}`,
  );
  assert.deepEqual(
    await focusNow(page, to),
    { kept: true, ring, inStudio: true },
    "focus on the partner",
  );
  if (!ring) {
    const held = await ringLook(page, to);
    await page.locator(MAP_SURFACE).focus();
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.equal(
      held,
      await ringLook(page, to),
      "no ring: as when not focused",
    );
    await page.locator(to).evaluate((el) => el.focus({ focusVisible: false }));
  }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(FOCUS_SETTLED);
  assert.deepEqual(
    await focusNow(page, to),
    { kept: true, ring, inStudio: true },
    "Escape keeps it",
  );
  await page.keyboard.press("ControlOrMeta+z");
  await page.waitForTimeout(FOCUS_SETTLED);
  assert.equal(await text(page), before, "Cmd+Z from where focus landed");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.waitForTimeout(FOCUS_SETTLED);
  assert.equal(await text(page), start);
};
const motionOf = async (page, reduced) => {
  if (!reduced) return;
  await page.evaluate(() => {
    document.documentElement.dataset.motionPref = "reduced";
  });
  await page.waitForTimeout(100);
};
for (const theme of ["light", "dark"])
  for (const reduced of [false, true])
    for (const route of ["pointer", "keyboard"])
      await check(
        `${theme}${reduced ? ", reduced motion" : ""}: Expand and Collapse pressed by the ${route} hand focus to each other, never to the page, and Cmd+Z and Tab go on from there`,
        async () => {
          const { page, errors, context } = await open({
            query: `fixture=grouped&theme=${theme}`,
          });
          await motionOf(page, reduced);
          await moved(page, "s-open");
          await handOverIn(page, {
            route,
            reduced,
            press: EXPAND_BUTTON,
            to: COLLAPSE_BUTTON,
          });
          await handOverIn(page, {
            route,
            reduced,
            press: COLLAPSE_BUTTON,
            to: EXPAND_BUTTON,
          });
          // Tab moves on from the partner, with the ring a Tab brings.
          await tabGoesOn(page, EXPAND_BUTTON);
          assert.deepEqual(errors, []);
          await context.close();
        },
      );
for (const theme of ["light", "dark"])
  for (const route of ["pointer", "keyboard"])
    await check(
      `${theme}: an expand run back by Collapse pressed by the ${route} ends with focus on Expand, never on the page`,
      async () => {
        const { page, errors, context } = await open({
          query: `fixture=grouped&theme=${theme}`,
        });
        await page.locator(MAP_SURFACE).focus();
        await focusFrames(page);
        await pressBy(page, route, EXPAND_BUTTON);
        await frame(page, "se-group").waitFor();
        // On the way: the stack still leaving is what makes this the run back.
        const at = await page.locator(COLLAPSE_BUTTON).boundingBox();
        assert.equal(
          await page.locator(".studio-stack-leaving").count(),
          1,
          "the expand is still on its way",
        );
        // What the click aimed at, for a failure to name (the lead's ruling, round 19).
        let aimed = null;
        if (route === "keyboard") await page.keyboard.press("Enter");
        else {
          const x = at.x + at.width / 2;
          const y = at.y + at.height / 2;
          aimed = await page.evaluate(
            ({ x, y, collapse }) => {
              const found = document.elementFromPoint(x, y);
              return {
                tag: found?.tagName ?? null,
                slot:
                  found?.closest("[data-slot]")?.getAttribute("data-slot") ??
                  null,
                onCollapse: Boolean(found?.closest(collapse)),
              };
            },
            { x, y, collapse: COLLAPSE_BUTTON },
          );
          await page.mouse.click(x, y);
        }
        await page.mouse.move(2, 2);
        await page.waitForTimeout(HANDOVER_SETTLED);
        const frames = await focusSeen(page);
        assert.deepEqual(
          frames.filter((at) => at === "BODY" || at === undefined),
          [],
          `focus through the motion: ${[...new Set(frames)].join(" > ")}`,
        );
        const { saw, ...ended } = await page.evaluate(
          ({ collapse, expand }) => {
            const held = document.activeElement;
            return {
              kept: held === document.querySelector(expand),
              ring: held.matches(":focus-visible"),
              inStudio: Boolean(held.closest('[data-slot="story-studio"]')),
              saw: {
                slot: held.getAttribute("data-slot"),
                id: held.getAttribute("data-id"),
                collapseStood: Boolean(document.querySelector(collapse)),
                expandStood: Boolean(document.querySelector(expand)),
              },
            };
          },
          { collapse: COLLAPSE_BUTTON, expand: EXPAND_BUTTON },
        );
        const expected = {
          kept: true,
          ring: route === "keyboard",
          inStudio: true,
        };
        assert.deepEqual(
          ended,
          expected,
          `focus ended ${JSON.stringify(ended)}, expected ${JSON.stringify(expected)}, on ${JSON.stringify(saw)}; the click's box ${JSON.stringify(at)}, which found ${JSON.stringify(aimed)}`,
        );
        assert.deepEqual(errors, []);
        await context.close();
      },
    );
await check(
  "Tab during a section's motion: on the frame that leaves, focus is handed over when it goes, never to the page",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await expand(page, "se-group");
    await reachByKey(page, COLLAPSE_BUTTON);
    await focusFrames(page);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    assert.equal(
      await page.evaluate(
        () =>
          document.activeElement.closest(
            '[data-slot="studio-section-frame"]',
          ) !== null,
      ),
      true,
      "the Tab stayed on the frame",
    );
    await page.waitForTimeout(HANDOVER_SETTLED);
    const frames = await focusSeen(page);
    assert.deepEqual(
      frames.filter((at) => at === "BODY" || at === undefined),
      [],
      `focus through the motion: ${[...new Set(frames)].join(" > ")}`,
    );
    assert.deepEqual(await focusNow(page, EXPAND_BUTTON), {
      kept: true,
      ring: true,
      inStudio: true,
    });
    assert.deepEqual(errors, []);
    await context.close();
  },
);
await check(
  "focus taken elsewhere during a section's motion stays there: the handover does not take it back",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await expand(page, "se-group");
    await page.locator(COLLAPSE_BUTTON).click();
    await node(page, "s-open").focus();
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(
      await node(page, "s-open").evaluate(
        (el) => document.activeElement === el,
      ),
      true,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);
await check(
  "Undo taking the section away during its collapse: what stands holds focus, never the page",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    const start = await text(page);
    await pickTwo(page, "sc-arch", "sc-demo");
    await page.locator('[data-slot="studio-group"]').click();
    await frame(page, "se-new").waitFor();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(HANDOVER_SETTLED);
    await page.locator(MAP_SURFACE).focus();
    await focusFrames(page);
    await frame(page, "se-new")
      .locator('[data-slot="studio-section-collapse"]')
      .click();
    await page.keyboard.press("ControlOrMeta+z");
    await page.mouse.move(2, 2);
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await text(page), start, "Undo took the section away");
    const frames = await focusSeen(page);
    assert.deepEqual(
      frames.filter((at) => at === "BODY" || at === undefined),
      [],
      `focus through the motion: ${[...new Set(frames)].join(" > ")}`,
    );
    assert.equal(
      await page.evaluate(() =>
        Boolean(document.activeElement.closest('[data-slot="story-studio"]')),
      ),
      true,
    );
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.notEqual(await text(page), start, "Cmd+Shift+Z from what holds it");
    assert.deepEqual(errors, []);
    await context.close();
  },
);
// The map's empty ground, clear of its cards, lines and controls.
const groundOf = async (page) => {
  const point = await page.locator(MAP_SURFACE).evaluate((map) => {
    const box = map.getBoundingClientRect();
    for (let y = box.bottom - 12; y > box.top; y -= 24)
      for (let x = box.right - 12; x > box.left; x -= 24)
        if (document.elementFromPoint(x, y)?.matches(".react-flow__pane"))
          return { x, y };
    return null;
  });
  assert.ok(point, "the map shows empty ground");
  return point;
};
for (const theme of ["light", "dark"]) {
  await check(
    `${theme}: a click on the map's empty ground deselects, leaves focus on the map's surface with no ring, Cmd+Z undoes, Escape and Tab go on`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      const start = await text(page);
      await moved(page, "sc-demo");
      const changed = await text(page);
      assert.notEqual(changed, start);
      assert.equal(
        await node(page, "sc-demo").evaluate((el) => el.matches(".selected")),
        true,
      );
      const ground = await groundOf(page);
      await page.mouse.click(ground.x, ground.y);
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(
        await node(page, "sc-demo").evaluate((el) => el.matches(".selected")),
        false,
        "deselected",
      );
      const onSurface = () =>
        page.evaluate((surface) => {
          const at = document.activeElement;
          const css = getComputedStyle(at);
          return {
            kept: at === document.querySelector(surface),
            outline: css.outlineStyle,
            shadow: css.boxShadow,
          };
        }, MAP_SURFACE);
      const clear = { kept: true, outline: "none", shadow: "none" };
      assert.deepEqual(await onSurface(), clear, "the click");
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), start, "Cmd+Z straight after");
      assert.deepEqual(await onSurface(), clear, "after Cmd+Z");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.deepEqual(await onSurface(), clear, "Escape keeps it");
      await tabGoesOn(page, MAP_SURFACE);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
  await check(
    `${theme}: the empty ground still pans, with focus on the map's surface; Escape on a selected card still deselects after`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      const view = () =>
        page.evaluate(
          () =>
            getComputedStyle(document.querySelector(".react-flow__viewport"))
              .transform,
        );
      const was = await view();
      const ground = await groundOf(page);
      await page.mouse.move(ground.x, ground.y);
      await page.mouse.down();
      await page.mouse.move(ground.x - 80, ground.y - 60, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.notEqual(await view(), was, "panned");
      assert.equal(
        await page.evaluate(
          (surface) =>
            document.activeElement === document.querySelector(surface),
          MAP_SURFACE,
        ),
        true,
        "focus on the surface after a pan",
      );
      await node(page, "sc-demo").click({ position: { x: 60, y: 14 } });
      await escapeFrom(page, "sc-demo", false);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}
await check(
  "a stale history empties Undo and Redo at once: focus goes to the toolbar's next live control",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await moved(page, "sc-demo");
    await page.locator(UNDO).focus();
    await page.evaluate(() =>
      window.harness.source(`${window.harness.text()}\n# edited elsewhere\n`),
    );
    await page.waitForTimeout(FOCUS_SETTLED);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.equal(await page.locator(UNDO).isDisabled(), true);
    assert.equal(await page.locator(REDO).isDisabled(), true);
    assert.equal(
      await page.evaluate(() =>
        document.activeElement.getAttribute("data-slot"),
      ),
      "studio-panel-toggle",
      "the next live control after Undo and Redo",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r12, finding 2: focus handed from a spent Undo to Redo took the held key's repeats with it,
// which ran back and forth through the history at the repeat rate. Mirror for Redo.
for (const [held, partner, way] of [
  [UNDO, REDO, "Undo"],
  [REDO, UNDO, "Redo"],
])
  await check(
    `Enter held on ${way} stops where the history runs out: the repeats do not run on through its partner`,
    async () => {
      const { page, errors, context } = await open({ query: "fixture=mixed" });
      const start = await text(page);
      await moved(page, "sc-demo");
      const once = await text(page);
      await moved(page, "sc-demo");
      const twice = await text(page);
      if (way === "Redo") {
        await page.keyboard.press("ControlOrMeta+z");
        await page.waitForTimeout(FOCUS_SETTLED);
        await page.keyboard.press("ControlOrMeta+z");
        await page.waitForTimeout(FOCUS_SETTLED);
      }
      await page.locator(held).focus();
      const [end, next] = way === "Undo" ? [start, once] : [twice, once];
      // Read after every repeat: two ways round the history bring six repeats back to its far end
      // too, so the last read alone would pass either way.
      const seen = [];
      for (let down = 0; down < 6; down += 1) {
        await page.keyboard.down("Enter");
        await page.waitForTimeout(60);
        seen.push(await text(page));
      }
      await page.keyboard.up("Enter");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.deepEqual(
        seen.map((source) => [start, once, twice].indexOf(source)),
        [next, end, end, end, end, end].map((source) =>
          [start, once, twice].indexOf(source),
        ),
        "the source after each repeat, as changes kept",
      );
      assert.equal(await text(page), end, "the far end of the history");
      assert.equal(
        await page
          .locator(partner)
          .evaluate((el) => document.activeElement === el),
        true,
        "focus on its partner",
      );
      // The partner still holds both: one fresh press goes back exactly one.
      await page.keyboard.press("Enter");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), next, "one more Enter goes exactly one");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(
        await text(page),
        way === "Undo" ? twice : start,
        "it held both",
      );
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
await check(
  "390, Map tab: a stale Undo keeps the Map showing, with focus in the toolbar",
  async () => {
    const { page, errors, context } = await open({
      width: 390,
      height: 844,
      query: "fixture=mixed&phone=1",
    });
    // A phone's map is read-only: the change is the outline's.
    const row = page.locator('[data-outline-id="sc-arch"]');
    await row.click();
    await row.locator('[data-slot="studio-outline-more"]').click();
    await page
      .locator('[data-slot="studio-outline-actions"] [data-action="group"]')
      .click();
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.equal(await page.locator(UNDO).isDisabled(), false, "a change made");
    await page
      .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
      .click();
    await page.waitForSelector(".react-flow__node");
    await page.waitForTimeout(FOCUS_SETTLED);
    await page.locator(UNDO).focus();
    await page.evaluate(() =>
      window.harness.source(`${window.harness.text()}\n# edited elsewhere\n`),
    );
    await page.waitForTimeout(FOCUS_SETTLED);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.equal(await page.locator(UNDO).isDisabled(), true);
    assert.equal(await page.locator(REDO).isDisabled(), true);
    assert.equal(
      await page
        .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
        .getAttribute("aria-selected"),
      "true",
      "the Map is still what shows",
    );
    assert.equal(
      await page.evaluate(
        () =>
          !document.activeElement.disabled &&
          Boolean(
            document.activeElement.closest('[data-slot="studio-toolbar"]'),
          ),
      ),
      true,
      "focus in the toolbar",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Coordinator's ruling, round 14: the three routes round 13 left, then a handed-over control that
// lands outside the map.
const FIRST_CARD = '.react-flow__node[data-id="sc-arch"]';
const SECTION_FOCUS = '[data-slot="studio-section-focus"]';
const SECTION_MENU = '[data-slot="studio-section-menu"]';
const SECTION_UNGROUP = '[data-slot="studio-section-ungroup"]';
const STACK_LEAVING = ".studio-stack-leaving";
const noPageFocus = (frames) => {
  assert.ok(frames.length > 10, `sampled ${frames.length} frames`);
  assert.deepEqual(
    frames.filter((at) => at === "BODY" || at === undefined),
    [],
    `focus through the route: ${[...new Set(frames)].join(" > ")}`,
  );
};
const cardRings = (page) =>
  page.locator(".react-flow__node:focus-visible").count();
for (const theme of ["light", "dark"])
  for (const reduced of [false, true])
    for (const route of ["pointer", "keyboard"])
      await check(
        `${theme}${reduced ? ", reduced motion" : ""}: Focus on a frame pressed by the ${route} hands focus to its first card, never to the page, and Cmd+Z and Tab go on from there`,
        async () => {
          const ring = route === "keyboard";
          const { page, errors, context } = await open({
            query: `fixture=grouped&theme=${theme}`,
          });
          await motionOf(page, reduced);
          const start = await text(page);
          await moved(page, "s-open");
          const changed = await text(page);
          assert.notEqual(changed, start, "the studio has a change to undo");
          await expand(page, "se-group");
          await page.waitForTimeout(HANDOVER_SETTLED);
          await focusFrames(page);
          await pressBy(page, route, SECTION_FOCUS);
          await page.mouse.move(2, 2);
          await page.waitForTimeout(HANDOVER_SETTLED);
          noPageFocus(await focusSeen(page));
          assert.equal(await page.locator(SECTION_FOCUS).count(), 0);
          assert.equal(
            await page.locator('[data-slot="studio-breadcrumb"]').count(),
            1,
            "the focused view has drawn",
          );
          assert.deepEqual(await focusNow(page, FIRST_CARD), {
            kept: true,
            ring,
            inStudio: true,
          });
          assert.equal(await cardRings(page), ring ? 1 : 0);
          await page.keyboard.press("ControlOrMeta+z");
          await page.waitForTimeout(FOCUS_SETTLED);
          assert.equal(await text(page), start, "Cmd+Z from the card");
          assert.deepEqual(await focusNow(page, FIRST_CARD), {
            kept: true,
            ring,
            inStudio: true,
          });
          await tabGoesOn(page, FIRST_CARD);
          assert.deepEqual(errors, []);
          await context.close();
        },
      );
for (const theme of ["light", "dark"])
  for (const route of ["pointer", "keyboard"])
    await check(
      `${theme}: Ungroup pressed by the ${route} in the frame's menu hands focus to the group's first card, Undo and Redo keep it there, and Tab goes on`,
      async () => {
        const ring = route === "keyboard";
        const { page, errors, context } = await open({
          query: `fixture=grouped&theme=${theme}`,
        });
        await expand(page, "se-group");
        await page.waitForTimeout(HANDOVER_SETTLED);
        if (ring) {
          await reachByKey(page, SECTION_MENU);
          await page.keyboard.press("Enter");
          await page.waitForTimeout(200);
          await page.keyboard.press("ArrowDown");
          assert.equal(
            await page.evaluate(
              (item) => document.activeElement.matches(item),
              SECTION_UNGROUP,
            ),
            true,
            "the keyboard stands on Ungroup",
          );
        } else {
          await page.locator(SECTION_MENU).click();
          await page.waitForTimeout(200);
        }
        await focusFrames(page);
        if (ring) await page.keyboard.press("Enter");
        else await page.locator(SECTION_UNGROUP).click();
        await page.mouse.move(2, 2);
        await page.waitForTimeout(HANDOVER_SETTLED);
        noPageFocus(await focusSeen(page));
        assert.equal(await text(page), MIXED);
        const onCard = { kept: true, ring, inStudio: true };
        assert.deepEqual(await focusNow(page, FIRST_CARD), onCard);
        assert.equal(await cardRings(page), ring ? 1 : 0);
        await page.keyboard.press("ControlOrMeta+z");
        await page.waitForTimeout(HANDOVER_SETTLED);
        assert.equal(await text(page), GROUPED, "Undo straight after");
        assert.equal(await frame(page, "se-group").count(), 1);
        assert.deepEqual(
          await focusNow(page, FIRST_CARD),
          onCard,
          "after Undo",
        );
        await page.keyboard.press("ControlOrMeta+Shift+z");
        await page.waitForTimeout(HANDOVER_SETTLED);
        assert.equal(await text(page), MIXED, "Redo");
        assert.deepEqual(
          await focusNow(page, FIRST_CARD),
          onCard,
          "after Redo",
        );
        await tabGoesOn(page, FIRST_CARD);
        assert.deepEqual(errors, []);
        await context.close();
      },
    );
await check(
  "a pointer that opens the frame's menu and lets go on Ungroup draws no ring on the first card",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await expand(page, "se-group");
    await page.waitForTimeout(HANDOVER_SETTLED);
    const menu = await page.locator(SECTION_MENU).boundingBox();
    await page.mouse.move(menu.x + menu.width / 2, menu.y + menu.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(200);
    const item = await page.locator(SECTION_UNGROUP).boundingBox();
    await page.mouse.move(item.x + item.width / 2, item.y + item.height / 2, {
      steps: 4,
    });
    await page.waitForTimeout(100);
    await page.mouse.up();
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await text(page), MIXED);
    assert.deepEqual(await focusNow(page, FIRST_CARD), {
      kept: true,
      ring: false,
      inStudio: true,
    });
    assert.deepEqual(errors, []);
    await context.close();
  },
);
await check(
  "a Space the menu's type-ahead took, then a click on Ungroup: no ring on the first card",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await expand(page, "se-group");
    await page.waitForTimeout(HANDOVER_SETTLED);
    await reachByKey(page, SECTION_MENU);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    await page.keyboard.press("u");
    await page.keyboard.press(" ");
    assert.equal(await text(page), GROUPED, "the Space did not select");
    await page.locator(SECTION_UNGROUP).click();
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await text(page), MIXED);
    assert.deepEqual(await focusNow(page, FIRST_CARD), {
      kept: true,
      ring: false,
      inStudio: true,
    });
    assert.deepEqual(errors, []);
    await context.close();
  },
);
for (const theme of ["light", "dark"])
  await check(
    `${theme}: a Tab into the stack leaving an expand: when it goes, focus is on Collapse with the ring, never on the page, and Cmd+Z and Tab go on`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      const start = await text(page);
      await moved(page, "s-open");
      await reachByKey(page, EXPAND_BUTTON);
      await focusFrames(page);
      await page.keyboard.press("Enter");
      let inStack = false;
      for (let tabs = 0; tabs < 16 && !inStack; tabs += 1) {
        await page.keyboard.press("Tab");
        inStack = await page.evaluate(
          (stack) => Boolean(document.activeElement.closest(stack)),
          STACK_LEAVING,
        );
      }
      assert.equal(inStack, true, "a Tab reached the leaving stack");
      await page.waitForTimeout(HANDOVER_SETTLED);
      noPageFocus(await focusSeen(page));
      assert.equal(await page.locator(STACK_LEAVING).count(), 0);
      assert.deepEqual(await focusNow(page, COLLAPSE_BUTTON), {
        kept: true,
        ring: true,
        inStudio: true,
      });
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), start, "Cmd+Z from Collapse");
      await tabGoesOn(page, COLLAPSE_BUTTON);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
await check(
  "focus in the stack leaving an expand with no ring: when it goes, focus is on Collapse with no ring",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await page.locator(MAP_SURFACE).focus();
    await focusFrames(page);
    await page.locator(EXPAND_BUTTON).click();
    await page.waitForTimeout(60);
    await page.mouse.move(2, 2);
    assert.equal(
      await page.evaluate((stack) => {
        const inside = document.querySelector(`${stack} button`);
        inside?.focus({ focusVisible: false });
        return Boolean(document.activeElement.closest(stack));
      }, STACK_LEAVING),
      true,
      "focus in the leaving stack",
    );
    await page.waitForTimeout(HANDOVER_SETTLED);
    noPageFocus(await focusSeen(page));
    assert.deepEqual(await focusNow(page, COLLAPSE_BUTTON), {
      kept: true,
      ring: false,
      inStudio: true,
    });
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// A frame larger than the map: its Expand and Collapse stand far apart.
const inMap = (page, selector) =>
  page.evaluate(
    ({ selector, map }) => {
      const box = document.querySelector(selector).getBoundingClientRect();
      const pane = document.querySelector(map).getBoundingClientRect();
      return (
        box.left >= pane.left &&
        box.top >= pane.top &&
        box.right <= pane.right &&
        box.bottom <= pane.bottom
      );
    },
    { selector, map: MAP_SURFACE },
  );
const camera = (page) =>
  page
    .locator(".react-flow__viewport")
    .evaluate((viewport) => viewport.style.transform);
const cameraFrames = (page) =>
  page.evaluate(() => {
    const seen = [];
    window.__cameraFrames = seen;
    const viewport = document.querySelector(".react-flow__viewport");
    const tick = () => {
      if (window.__cameraFrames !== seen) return;
      const now = viewport.style.transform;
      if (seen.at(-1) !== now) seen.push(now);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
const cameraSeen = (page) =>
  page.evaluate(() => {
    const seen = window.__cameraFrames;
    window.__cameraFrames = null;
    return seen;
  });
const zoomedIn = async (page) => {
  const zoomIn = page
    .locator('[data-slot="studio-map"] button[aria-label*="oom in" i]')
    .first();
  for (let step = 0; step < 6; step += 1) {
    await zoomIn.click();
    await page.waitForTimeout(350);
  }
};
// Drags the map's ground until the control stands at this place in the map.
const standAt = async (page, selector, place) => {
  const box = await page.locator(selector).boundingBox();
  const pane = await page.locator(MAP_SURFACE).boundingBox();
  const ground = await groundOf(page);
  await page.mouse.move(ground.x, ground.y);
  await page.mouse.down();
  await page.mouse.move(
    ground.x + place.x(pane) - (box.x - pane.x),
    ground.y + pane.height / 2 - (box.y - pane.y),
    { steps: 6 },
  );
  await page.mouse.up();
  await page.waitForTimeout(FOCUS_SETTLED);
  assert.equal(await inMap(page, selector), true, "the control is in the map");
};
const AT_LEFT = { x: () => 80 };
const AT_RIGHT = { x: (pane) => pane.width - 220 };
for (const [theme, reduced] of [
  ["light", false],
  ["dark", false],
  ["light", true],
  ["dark", true],
])
  await check(
    `${theme}${reduced ? ", reduced motion" : ""}: on a frame larger than the map, a key's Expand and Collapse bring the control they hand focus to into view${reduced ? " in one step" : " along a glide"}`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      await motionOf(page, reduced);
      await zoomedIn(page);
      for (const [press, to, place] of [
        [EXPAND_BUTTON, COLLAPSE_BUTTON, AT_LEFT],
        [COLLAPSE_BUTTON, EXPAND_BUTTON, AT_RIGHT],
      ]) {
        await standAt(page, press, place);
        await reachByKey(page, press);
        await focusFrames(page);
        await cameraFrames(page);
        await page.keyboard.press("Enter");
        await page.waitForTimeout(HANDOVER_SETTLED);
        noPageFocus(await focusSeen(page));
        const steps = await cameraSeen(page);
        assert.deepEqual(await focusNow(page, to), {
          kept: true,
          ring: true,
          inStudio: true,
        });
        assert.equal(await inMap(page, to), true, `${to} is in the map`);
        // The first entry is where the camera stood, the rest how it got here.
        if (reduced) assert.equal(steps.length, 2, steps.join(" > "));
        else assert.ok(steps.length > 3, steps.join(" > "));
      }
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
for (const theme of ["light", "dark"])
  await check(
    `${theme}: at 1280, a key's Expand brings a Collapse the first camera clips into view`,
    async () => {
      const { page, errors, context } = await open({
        width: 1280,
        height: 800,
        query: `fixture=grouped&theme=${theme}`,
      });
      await reachByKey(page, EXPAND_BUTTON);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.deepEqual(await focusNow(page, COLLAPSE_BUTTON), {
        kept: true,
        ring: true,
        inStudio: true,
      });
      assert.equal(await inMap(page, COLLAPSE_BUTTON), true);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
for (const [what, go] of [
  [
    "Focus",
    async (page) => {
      await page.keyboard.press("Enter");
    },
  ],
  [
    "Ungroup",
    async (page) => {
      await page.keyboard.press("Enter");
      await page.waitForTimeout(200);
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
    },
  ],
])
  await check(
    `on a frame larger than the map, a key's ${what} brings the first card it hands focus to into view`,
    async () => {
      const { page, errors, context } = await open({
        query: "fixture=grouped",
      });
      await expand(page, "se-group");
      await page.waitForTimeout(HANDOVER_SETTLED);
      await zoomedIn(page);
      const press = what === "Focus" ? SECTION_FOCUS : SECTION_MENU;
      await standAt(page, press, AT_RIGHT);
      assert.equal(await inMap(page, FIRST_CARD), false, "the card is outside");
      await reachByKey(page, press);
      await go(page);
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.deepEqual(await focusNow(page, FIRST_CARD), {
        kept: true,
        ring: true,
        inStudio: true,
      });
      const shown = await page.evaluate(
        ({ card, map }) => {
          const box = document.querySelector(card).getBoundingClientRect();
          const pane = document.querySelector(map).getBoundingClientRect();
          return box.left >= pane.left && box.top >= pane.top;
        },
        { card: FIRST_CARD, map: MAP_SURFACE },
      );
      assert.equal(shown, true, "the card's start is in the map");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
await check(
  "a pointer's Expand and Collapse on a frame larger than the map leave the camera where it is",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await zoomedIn(page);
    for (const [press, to, place] of [
      [EXPAND_BUTTON, COLLAPSE_BUTTON, AT_LEFT],
      [COLLAPSE_BUTTON, EXPAND_BUTTON, AT_RIGHT],
    ]) {
      await standAt(page, press, place);
      const before = await camera(page);
      await page.locator(press).click();
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.deepEqual(await focusNow(page, to), {
        kept: true,
        ring: false,
        inStudio: true,
      });
      assert.equal(await camera(page), before, "the camera stayed");
      assert.equal(
        await inMap(page, to),
        false,
        `${to} stands outside the map`,
      );
    }
    assert.deepEqual(errors, []);
    await context.close();
  },
);
await check(
  "a key's Expand with Collapse already in view leaves the camera where it is",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const before = await camera(page);
    await reachByKey(page, EXPAND_BUTTON);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await inMap(page, COLLAPSE_BUTTON), true);
    assert.equal(await camera(page), before, "the camera stayed");
    assert.deepEqual(errors, []);
    await context.close();
  },
);
await check(
  "once a control has been brought into view, panning away holds: a later change to the map does not bring it back",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await moved(page, "s-open");
    await zoomedIn(page);
    await standAt(page, EXPAND_BUTTON, AT_LEFT);
    await reachByKey(page, EXPAND_BUTTON);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await inMap(page, COLLAPSE_BUTTON), true);
    const ground = await groundOf(page);
    const pane = await page.locator(MAP_SURFACE).boundingBox();
    await page.mouse.move(ground.x, ground.y);
    await page.mouse.down();
    await page.mouse.move(ground.x + pane.width * 0.8, ground.y, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.equal(await inMap(page, COLLAPSE_BUTTON), false, "panned away");
    const before = await camera(page);
    await page.locator(COLLAPSE_BUTTON).evaluate((el) => el.focus());
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await camera(page), before, "the camera stayed");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r12, findings 1 and 3: Escape from inside a card, where React Flow's own handler still
// hears it. A port, gone when its card is deselected, dropped focus to the page and could open its
// tooltip again; Details and After, which stay, let a further Escape select the card again.
const PORT = (id, side) =>
  `.react-flow__node[data-id="${id}"] [data-slot="studio-port"][data-port="${side}"]`;
const selected = (page, id) =>
  node(page, id).evaluate((el) => el.matches(".selected"));
const tooltips = (page) => page.locator('[role="tooltip"]').count();
// A card selected by the keyboard, then a Tab to its port.
const toPort = async (page, id, side) => {
  await node(page, id).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  // Enter selects a card; on one already selected it opens it.
  if (!(await selected(page, id))) await page.keyboard.press("Enter");
  await page.waitForTimeout(FOCUS_SETTLED);
  for (let tabs = 0; tabs < 12; tabs += 1) {
    await page.keyboard.press("Tab");
    if (
      await page.evaluate(
        (port) => document.activeElement === document.querySelector(port),
        PORT(id, side),
      )
    )
      return;
  }
  assert.fail(`a Tab reaches the ${side} port`);
};
const onCard = (page, id) =>
  page.evaluate((id) => {
    const at = document.activeElement;
    return {
      card: at.matches(`.react-flow__node[data-id="${id}"]`),
      ring: at.matches(":focus-visible"),
    };
  }, id);
for (const theme of ["light", "dark"]) {
  await check(
    `${theme}: Escape on the keyboard's right port closes its tooltip first, then deselects with focus on the card, and Cmd+Z works`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      const start = await text(page);
      await moved(page, "sc-demo");
      await page.mouse.move(2, 2);
      await toPort(page, "sc-demo", "right");
      await page.locator('[role="tooltip"]').first().waitFor({ timeout: 2000 });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await tooltips(page), 0, "the tooltip closed");
      assert.equal(await selected(page, "sc-demo"), true, "still selected");
      assert.equal(
        await page.evaluate(
          (port) => document.activeElement === document.querySelector(port),
          PORT("sc-demo", "right"),
        ),
        true,
        "focus still on the port",
      );
      await page.keyboard.press("Escape");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await selected(page, "sc-demo"), false, "deselected");
      assert.equal(await tooltips(page), 0, "no tooltip came back");
      assert.deepEqual(await onCard(page, "sc-demo"), {
        card: true,
        ring: true,
      });
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), start, "Cmd+Z reached the studio");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
  await check(
    `${theme}: Escape on the keyboard's bottom port deselects with focus on the card, and Cmd+Z works`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      const start = await text(page);
      await moved(page, "sc-demo");
      await page.mouse.move(2, 2);
      await toPort(page, "sc-demo", "bottom");
      // The right port's tooltip, passed on the way, has had its time to leave.
      await page.waitForTimeout(FOCUS_SETTLED);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await selected(page, "sc-demo"), false, "deselected");
      assert.deepEqual(await onCard(page, "sc-demo"), {
        card: true,
        ring: true,
      });
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), start, "Cmd+Z reached the studio");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
  for (const slot of ["studio-card-details", "studio-card-add-after"])
    await check(
      `${theme}: a card's ${slot} pressed by the pointer, then Escape after Escape: the card is never selected again and focus stays in the studio`,
      async () => {
        const { page, errors, context } = await open({
          query: `fixture=mixed&theme=${theme}`,
        });
        await node(page, "sc-demo").hover();
        await node(page, "sc-demo").locator(`[data-slot="${slot}"]`).click();
        await page.waitForTimeout(FOCUS_SETTLED);
        const seen = [];
        for (let press = 0; press < 4; press += 1) {
          await page.keyboard.press("Escape");
          await page.waitForTimeout(FOCUS_SETTLED);
          seen.push(await selected(page, "sc-demo"));
          assert.equal(
            await page.evaluate(() =>
              Boolean(
                document.activeElement.closest('[data-slot="story-studio"]'),
              ),
            ),
            true,
            `focus in the studio after Escape ${press + 1}`,
          );
        }
        assert.deepEqual(
          seen.slice(2),
          [false, false],
          `selected after each Escape: ${seen.join(", ")}`,
        );
        assert.deepEqual(errors, []);
        await context.close();
      },
    );
  for (const open_ of [false, true])
    await check(
      `${theme}: Escape on the right port the pointer focused, its tooltip ${open_ ? "open" : "closed"}: no tooltip comes back`,
      async () => {
        const { page, errors, context } = await open({
          query: `fixture=mixed&theme=${theme}`,
        });
        await node(page, "sc-demo").click({ position: { x: 60, y: 14 } });
        const port = page.locator(PORT("sc-demo", "right"));
        await port.click({ force: true });
        await page.mouse.move(2, 2);
        await page.waitForTimeout(FOCUS_SETTLED);
        assert.equal(
          await page.evaluate(
            (port) => document.activeElement === document.querySelector(port),
            PORT("sc-demo", "right"),
          ),
          true,
          "the click focused the port",
        );
        if (open_) {
          await port.hover({ force: true });
          await page
            .locator('[role="tooltip"]')
            .first()
            .waitFor({ timeout: 2000 });
        } else assert.equal(await tooltips(page), 0, "its tooltip closed");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(FOCUS_SETTLED);
        assert.equal(await tooltips(page), 0, "first Escape");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(FOCUS_SETTLED);
        assert.equal(await tooltips(page), 0, "second Escape");
        assert.equal(await selected(page, "sc-demo"), false, "deselected");
        assert.equal(
          await page.evaluate(() =>
            Boolean(
              document.activeElement.closest('[data-slot="story-studio"]'),
            ),
          ),
          true,
          "focus in the studio",
        );
        assert.deepEqual(errors, []);
        await context.close();
      },
    );

  // Critic r12, finding 5: Shift lit `:focus-visible` on the card that kept focus through a pick, so
  // it wore the focus ring over its picked ring. Cmd did not, so one action had two looks.
  await check(
    `${theme}: a Shift pick draws no focus ring on the card that kept focus; Cmd+Z works after it`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      const start = await text(page);
      await moved(page, "sc-demo");
      await pickTwo(page, "sc-arch", "sc-demo");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(
        await page.locator(".react-flow__node.selected").count(),
        2,
        "both picked",
      );
      assert.equal(
        await page.locator(".react-flow__node:focus-visible").count(),
        0,
      );
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await text(page), start, "Cmd+Z reached the studio");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
  await check(
    `${theme}: a card focused by the keyboard keeps its ring on Shift`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      await node(page, "sc-demo").focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.down("Shift");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.deepEqual(await onCard(page, "sc-demo"), {
        card: true,
        ring: true,
      });
      await page.keyboard.up("Shift");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

// Critic r8, polish 2: hovered, the port half covered the start dot, a crescent peeking out.
await check(
  "a hovered or keyboard-focused card's port takes over from its lines' start dots; others keep theirs",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const { fast } = await motionTokens(page);
    const dot = (id) =>
      page
        .locator(`.react-flow__edge[data-id="${id}"] [data-start-dot]`)
        .evaluate((el) => Number(getComputedStyle(el).opacity));
    const port = (card) =>
      page
        .locator(`.react-flow__node[data-id="${card}"] [data-handleid="right"]`)
        .evaluate((el) => Number(getComputedStyle(el).opacity));
    const settle = () => page.waitForTimeout(fast + 100);
    await page.mouse.move(5, 5);
    await settle();
    assert.equal(await dot("cn-arch"), 1, "at rest: the dot");
    assert.equal(await port("s-open"), 0, "at rest: no port");
    const goTo = await page
      .locator(
        '.react-flow__edge[data-id="cn-short"] [data-slot="flow-source-dot"]',
      )
      .count();
    assert.equal(goTo, 1, "a go-to has a dot");
    await page.locator('.react-flow__node[data-id="s-open"]').hover();
    await settle();
    assert.equal(await port("s-open"), 1, "hovered: the port");
    assert.equal(await dot("cn-arch"), 0, "hovered: no dot under it");
    assert.equal(
      await page
        .locator(
          '.react-flow__edge[data-id="cn-short"] [data-slot="flow-source-dot"]',
        )
        .evaluate((el) => Number(getComputedStyle(el.parentElement).opacity)),
      1,
      "a go-to leaves by a port that stays unseen: it keeps its dot",
    );
    await page.mouse.move(5, 5);
    await settle();
    assert.equal(await dot("cn-arch"), 1, "left: the dot again");
    assert.equal(await port("s-open"), 0, "left: no port");
    // From the keyboard: the same.
    await page.locator('.react-flow__node[data-id="s-open"]').focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await settle();
    const focused = await page.evaluate(() =>
      document.activeElement?.matches(".react-flow__node:focus-visible")
        ? document.activeElement.getAttribute("data-id")
        : null,
    );
    assert.equal(focused, "s-open", "the card has the keyboard's focus");
    assert.equal(await port("s-open"), 1, "focused: the port");
    assert.equal(await dot("cn-arch"), 0, "focused: no dot under it");
    await page.keyboard.press("Tab");
    await settle();
    assert.equal(await dot("cn-arch"), 1, "focus gone: the dot again");
    assert.deepEqual(errors, []);
    await context.close();
    // Read only no port shows, so the dot stays.
    const readOnly = await open({ query: "fixture=grouped&readonly=1" });
    await readOnly.page.locator('.react-flow__node[data-id="s-open"]').hover();
    await readOnly.page.waitForTimeout(fast + 100);
    assert.equal(
      await readOnly.page
        .locator('.react-flow__edge[data-id="cn-arch"] [data-start-dot]')
        .evaluate((el) => Number(getComputedStyle(el).opacity)),
      1,
      "read only: the dot",
    );
    assert.deepEqual(readOnly.errors, []);
    await readOnly.context.close();
  },
);

await check(
  "collapse: there is no Expand button to hit before the base rung is over, and a second Collapse changes nothing",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const { ms } = await motionTokens(page);
    await expand(page, "se-group");
    await page.waitForTimeout(700);
    // Frames rather than milliseconds: the clock moves at most one nominal frame per frame, so a
    // rung takes the same frames however slow they are, and a restart costs what had gone by.
    // Each frame is one nominal frame on the page's time, whatever it took on the wall: on a loaded
    // machine the clock's catch-up with the wall (review r6) would end the rung before the second
    // click, and the button would be gone (review r7: frames over about 46 ms).
    const SECOND_CLICK_FRAME = 7;
    await nominalFrames(page);
    const seen = await page.evaluate(
      ({ COLLAPSE_BUTTON, EXPAND_BUTTON, SECOND_CLICK_FRAME }) =>
        new Promise((resolve) => {
          const collapse = document.querySelector(COLLAPSE_BUTTON);
          collapse.click();
          const start = performance.now();
          let frames = 0;
          let again = false;
          const wait = () => {
            const t = performance.now() - start;
            frames++;
            if (frames >= SECOND_CLICK_FRAME && !again) {
              again = collapse.isConnected;
              if (again) collapse.click();
              else return resolve({ t, frames, again });
            }
            // The stack mounts long before it stands; a button there can not be hit.
            const button = document.querySelector(EXPAND_BUTTON);
            const box = button?.getBoundingClientRect();
            if (
              box &&
              button.contains(
                document.elementFromPoint(
                  box.left + box.width / 2,
                  box.top + box.height / 2,
                ),
              )
            )
              resolve({ t, frames, again });
            else if (t > 2000) resolve(null);
            else requestAnimationFrame(wait);
          };
          requestAnimationFrame(wait);
        }),
      { COLLAPSE_BUTTON, EXPAND_BUTTON, SECOND_CLICK_FRAME },
    );
    await realFrames(page);
    console.log(`# Expand button: ${JSON.stringify(seen)}, base rung ${ms}`);
    assert.ok(seen !== null && seen.t >= ms, `Expand: ${JSON.stringify(seen)}`);
    assert.ok(seen.again, "the second click found its button");
    // Its rung in frames and five around it for the click and the commit (12 of 15 in all, by
    // measure). A rung counted again from the second click takes SECOND_CLICK_FRAME more (18).
    const within = Math.ceil(ms / (1000 / 60)) + 5;
    assert.ok(
      seen.frames <= within,
      `Expand after ${seen.frames} frames, at most ${within}: the second Collapse restarted its time`,
    );
    await page.waitForTimeout(800);
    const now = await sectionNow(page);
    assert.ok(standsClosed(now), `the stack stands: ${JSON.stringify(now)}`);
    assert.deepEqual(now.held, []);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

/**
 * Turns reduced motion on and counts the animation frames, from the moment the page sees it, until
 * the section stands `way` with none of its animations left (`frames`; null past the cut-off).
 * Then what the page still asks for over the next frames (`asked`). The stylesheet alone puts the
 * section in its place, so the second count is what shows the transition itself ended: left to run
 * its course, it asks for one every frame.
 */
const LANDS_WITHIN = 3;
const COUNTS_ASKED_OVER = 6;
/** What a landing leaves: `afterMeasure`'s two frames. */
const ASKED_AFTER_LANDING = 2;
async function reducedLands(page, way) {
  await page.evaluate(
    ({ way, over }) => {
      const shown = (el) => {
        if (!el || getComputedStyle(el).visibility === "hidden") return 0;
        let o = 1;
        for (let at = el; at && at !== document.body; at = at.parentElement)
          o *= Number(getComputedStyle(at).opacity);
        return o;
      };
      const of = (selector) => shown(document.querySelector(selector));
      const stands = () => {
        const stack = of('.react-flow__node[data-id="se-group"]');
        const frame = of(
          '[data-slot="studio-section-frame"][data-section-id="se-group"]',
        );
        const arch = of('.react-flow__node[data-id="sc-arch"] > *');
        const demo = of('.react-flow__node[data-id="sc-demo"] > *');
        const held = document
          .getAnimations()
          .some((a) => a.animationName?.startsWith("studio-group-"));
        if (held) return false;
        return way === "open"
          ? frame > 0.99 && arch > 0.99 && demo > 0.99 && stack === 0
          : stack > 0.99 && frame === 0 && arch === 0 && demo === 0;
      };
      window.__lands = new Promise((resolve) => {
        matchMedia("(prefers-reduced-motion: reduce)").addEventListener(
          "change",
          () => {
            const real = window.requestAnimationFrame;
            let frames = 0;
            let asked = 0;
            const end = (result) => {
              window.requestAnimationFrame = real;
              resolve(result);
            };
            const after = (left) => {
              if (left === 0) end({ frames, asked });
              else real.call(window, () => after(left - 1));
            };
            const count = () => {
              if (stands()) {
                asked = 0;
                window.requestAnimationFrame = (run) => {
                  asked++;
                  return real.call(window, run);
                };
                after(over);
              } else if (++frames > 60) end({ frames: null, asked });
              else real.call(window, count);
            };
            real.call(window, count);
          },
          { once: true },
        );
      });
    },
    { way, over: COUNTS_ASKED_OVER },
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  return page.evaluate(() => window.__lands);
}
/** It landed within a few frames and the transition's own frames stopped with it. */
function assertLanded(name, { frames, asked }) {
  assert.ok(
    frames !== null && frames <= LANDS_WITHIN,
    `${name} lands within ${LANDS_WITHIN} frames, counted ${frames}`,
  );
  assert.ok(
    asked <= ASKED_AFTER_LANDING,
    `${name}: ${asked} frames asked for over ${COUNTS_ASKED_OVER} after landing, it ended`,
  );
}

// Review r6: one flag held every section's swap, so an Expand on a second section in the same few
// frames was dropped. Each section waits for its own.
await check(
  "reduced motion: two sections expanded in the same frame both open",
  async () => {
    const { page, errors, context } = await open({
      reducedMotion: "reduce",
      query: "fixture=two-sections",
    });
    const button = (id) =>
      `[data-slot="studio-section-card"][data-section-id="${id}"] [data-slot="studio-section-expand"]`;
    await page.evaluate(
      (buttons) => {
        for (const b of buttons) document.querySelector(b).click();
      },
      [button("se-group"), button("se-two")],
    );
    await page.waitForTimeout(400);
    const open_ = await page.evaluate(() =>
      [...document.querySelectorAll('[data-slot="studio-section-frame"]')].map(
        (f) => f.dataset.sectionId,
      ),
    );
    assert.deepEqual(open_.sort(), ["se-group", "se-two"]);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Review r6: a pill's entry fade, fill both, outranks the rule that hides it while one of its cards
// is held, so a drag started during an expand left it standing where the card no longer is.
await check(
  "a card picked up during an expand: the pill of its line goes with the line",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const pill = '[data-slot="studio-edge-label"][data-edge-id="cn-demo"]';
    await page.evaluate(
      ([expand, pill]) => {
        window.__pill = [];
        const look = () => {
          const el = document.querySelector(pill);
          if (el?.dataset.held === "hidden")
            window.__pill.push({
              opacity: Number(getComputedStyle(el).opacity),
              entering: el.dataset.entering ?? null,
              names: el
                .getAnimations()
                .map((a) => a.animationName)
                .join(),
            });
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
        document.querySelector(expand).click();
      },
      [EXPAND_BUTTON, pill],
    );
    const card = page.locator('.react-flow__node[data-id="sc-demo"]');
    await card.waitFor();
    const box = await card.boundingBox();
    const grab = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x + 12, grab.y + 12, { steps: 2 });
    await page.mouse.move(grab.x + 40, grab.y + 40, { steps: 2 });
    await page.waitForTimeout(300);
    const seen = await page.evaluate(() => window.__pill);
    await page.mouse.up();
    console.log(
      `# held pill over ${seen.length} frames: first ${JSON.stringify(seen[0])}`,
    );
    assert.ok(seen.length > 0, "the card was held");
    for (const s of seen)
      assert.equal(s.opacity, 0, `the pill is not shown: ${JSON.stringify(s)}`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r5: reduced motion switched on 60 ms into an expand left five finished animations held,
// the clock's comment saying it could not happen. The clock now ends everything when it comes on.
for (const [name, button, stands] of [
  ["expand", EXPAND_BUTTON, standsOpen],
  ["collapse", COLLAPSE_BUTTON, standsClosed],
])
  for (const at of [60, 120])
    await check(
      `reduced motion switched on ${at} ms into a ${name}: it lands at once, nothing held`,
      async () => {
        const { page, errors, context } = await open({
          query: "fixture=grouped",
        });
        if (name === "collapse") {
          await expand(page, "se-group");
          await page.waitForTimeout(700);
        }
        await page.evaluate((button) => {
          document.querySelector(button).click();
        }, button);
        await page.waitForTimeout(at);
        const landed = await reducedLands(
          page,
          stands === standsOpen ? "open" : "closed",
        );
        console.log(
          `# reduced on ${at} ms into a ${name}: ${JSON.stringify(landed)}`,
        );
        assertLanded(name, landed);
        const now = await sectionNow(page);
        assert.ok(stands(now), `${name} lands: ${JSON.stringify(now)}`);
        assert.deepEqual(now.held, []);
        assert.equal(await framesAskedFor(page, 200), 0, "nothing still runs");
        assert.deepEqual(errors, []);
        await context.close();
      },
    );

await check(
  "reduced motion switched on while a collapse runs an expand back: it lands closed within a few frames, nothing held",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await page.evaluate(
      ([expand, collapse]) =>
        new Promise((resolve) => {
          document.querySelector(expand).click();
          setTimeout(() => {
            document.querySelector(collapse).click();
            resolve();
          }, 160);
        }),
      [EXPAND_BUTTON, COLLAPSE_BUTTON],
    );
    const landed = await reducedLands(page, "closed");
    console.log(`# reduced on, run back: ${JSON.stringify(landed)}`);
    assertLanded("the way back", landed);
    const now = await sectionNow(page);
    assert.ok(standsClosed(now), JSON.stringify(now));
    assert.deepEqual(now.held, []);
    assert.equal(await framesAskedFor(page, 200), 0, "nothing still runs");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Every transition ends with nothing of its own left on any node, and its frame loop stopped.
await check(
  "expand and collapse each end with no section animation left and no frame asked for",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await sampleSection(page, EXPAND_BUTTON, 900);
    const opened = await sectionNow(page);
    assert.ok(standsOpen(opened), JSON.stringify(opened));
    assert.deepEqual(opened.held, []);
    assert.equal(await framesAskedFor(page, 300), 0, "after the expand");
    await sampleSection(page, COLLAPSE_BUTTON, 900);
    const closed = await sectionNow(page);
    assert.ok(standsClosed(closed), JSON.stringify(closed));
    assert.deepEqual(closed.held, []);
    assert.equal(await framesAskedFor(page, 300), 0, "after the collapse");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r5 (FIX): under load the fades ran on a clamped clock while the line's hand-over and the
// waits ran on the wall: a line left its stack while its card was unseen, a pill stood at full
// strength over a half-faded card. All of them read one clock now, and that clock stays within one
// base rung of the wall. As painted: what the frame shows after every animation frame callback ran.
// Under load this can fail on its end bound without any change to the code, base included: head 5 of
// 10 runs, base 3 of 10. The numbers are in `planning/Roadmap/completed/DG-293-story-studio/log.md`, round 15.
await check(
  "4x slower CPU: expand keeps line, pill and card in step, the stack keeps its outgoing line, and it ends within a rung of its token",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const { tokens, ms, fast } = await motionTokens(page);
    const floor = curveFloor(bezier(tokens.ease), ms);
    await slowed(page, context);
    const samples = await sampleSection(page, EXPAND_BUTTON, 1400, {
      painted: true,
    });
    const timeline = samples.map(brief).join("\n  ");
    if (process.env.ATLAS_STORY_GROUPS_TIMELINE) console.log(`# ${timeline}`);
    const from = samples[0].crossing["cn-end"].at;
    const to = samples.at(-1).crossing["cn-end"].at;
    assert.ok(Math.abs(to.x - from.x) > 100, `${from.x} to ${to.x}`);
    const frames = samples.slice(2).map((s, i) => s.t - samples[i + 1].t);
    const longest = Math.max(...frames);
    const stands = samples.find((s) => Math.min(s.arch, s.demo) > 0.99);
    // The later card's delay (studio-groups.css), its rung, the clock's slack (one rung), and the
    // frames the clock's start and its reading take.
    const bound = fast / 4 + ms + ms + 3 * longest;
    const bounds = `step bound ${(floor + 0.05).toFixed(2)}, end bound ${Math.round(bound)} ms`;
    console.log(
      `# 4x: frames up to ${longest} ms, the cards stand at ${stands?.t} ms; ${bounds}`,
    );
    const faults = [];
    if (!stands) faults.push("the cards never stand");
    else if (stands.t > bound)
      faults.push(`the cards stand at ${stands.t} ms, past ${bound}`);
    for (const s of samples) {
      if (!(s.stack + s.arch > 0.9))
        faults.push(`the section's place is blank: ${brief(s)}`);
      if (!(s.inner <= Math.min(s.arch, s.demo) + 0.1))
        faults.push(`the inner line outruns its cards: ${brief(s)}`);
      for (const [id, l] of Object.entries(s.crossing))
        if (!(l.at && l.parts.length > 0 && l.parts.every((o) => o > 0.9)))
          faults.push(`${id} is not drawn: ${brief(s)}`);
      const line = s.crossing["cn-end"].at;
      if (!line) continue;
      const done = along(line, from, to);
      if (s.demo <= 0.01 && done > 0.02)
        faults.push(
          `cn-end has left the stack, ${(done * 100).toFixed(0)}% on its way, its card unseen: ${brief(s)}`,
        );
      if (Math.abs(done - s.demo) > floor + 0.05)
        faults.push(
          `cn-end ${(done * 100).toFixed(0)}% on its way, its card at ${(s.demo * 100).toFixed(0)}%: ${brief(s)}`,
        );
    }
    assert.deepEqual(faults, []);
    const now = await sectionNow(page);
    assert.ok(standsOpen(now), JSON.stringify(now));
    assert.deepEqual(now.held, []);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "4x slower CPU: collapse keeps line, pill and card in step, the crossing lines stay, and it ends within a rung of its token",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const { tokens, ms } = await motionTokens(page);
    const floor = curveFloor(bezier(tokens.ease), ms);
    await expand(page, "se-group");
    await page.waitForTimeout(700);
    await slowed(page, context);
    const samples = await sampleSection(page, COLLAPSE_BUTTON, 1400, {
      painted: true,
    });
    const timeline = samples.map(brief).join("\n  ");
    if (process.env.ATLAS_STORY_GROUPS_TIMELINE) console.log(`# ${timeline}`);
    const from = samples[0].crossing["cn-end"].at;
    const to = samples.at(-1).crossing["cn-end"].at;
    assert.ok(Math.abs(to.x - from.x) > 100, `${from.x} to ${to.x}`);
    const frames = samples.slice(2).map((s, i) => s.t - samples[i + 1].t);
    const longest = Math.max(...frames);
    const gone = samples.findIndex((s, i) => i > 0 && s.frame === 0);
    const bound = ms + ms + 3 * longest;
    console.log(
      `# 4x: frames up to ${longest} ms, the frame is gone at ${samples[gone]?.t} ms; end bound ${Math.round(bound)} ms`,
    );
    const faults = [];
    if (gone < 0) faults.push("the frame never goes");
    else if (samples[gone].t > bound)
      faults.push(`the frame goes at ${samples[gone].t} ms, past ${bound}`);
    // The swap waits on the fades' clock: the cards have faded when the stack takes their place.
    if (gone > 0 && !(samples[gone - 1].demo <= 0.1))
      faults.push(
        `the stack replaces cards still shown: ${brief(samples[gone - 1])}`,
      );
    for (const s of samples) {
      for (const [id, l] of Object.entries(s.crossing))
        if (!(l.at && l.parts.length > 0 && l.parts.every((o) => o > 0.9)))
          faults.push(`${id} is not drawn: ${brief(s)}`);
      const shown = Math.max(s.arch, s.demo);
      if (s.frame > 0 && !(s.inner <= shown + 0.1))
        faults.push(`the inner line stays over faded cards: ${brief(s)}`);
      const line = s.crossing["cn-end"].at;
      if (!line || s.frame === 0) continue;
      const done = along(line, from, to);
      if (Math.abs(done - (1 - s.demo)) > floor + 0.05)
        faults.push(
          `cn-end ${(done * 100).toFixed(0)}% on its way, its card at ${(s.demo * 100).toFixed(0)}%: ${brief(s)}`,
        );
    }
    assert.deepEqual(faults, []);
    const now = await sectionNow(page);
    assert.ok(standsClosed(now), JSON.stringify(now));
    assert.deepEqual(now.held, []);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r5 (FIX): under reduced motion the cards and the frame stood a painted frame before the
// inner line and its pill: React Flow does not draw an edge whose cards it has not measured.
await check(
  "reduced motion: expand arrives in one frame of computed styles (not the painted picture), frame, cards, inner line and pill together",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=grouped",
      reducedMotion: "reduce",
    });
    const samples = await sampleSection(page, EXPAND_BUTTON, 400, {
      painted: true,
    });
    const faults = [];
    for (const s of samples) {
      const anything = Math.max(s.frame, s.arch, s.demo, s.inner);
      if (anything === 0) {
        if (s.stack !== 1) faults.push(`the stack is not whole: ${brief(s)}`);
        continue;
      }
      if (!(
        s.frame === 1 &&
        s.arch === 1 &&
        s.demo === 1 &&
        s.stack === 0 &&
        s.innerParts.length === 2 &&
        s.innerParts.every((o) => o === 1)
      ))
        faults.push(`arrived apart: ${brief(s)} ${s.innerParts}`);
    }
    assert.deepEqual(faults, []);
    assert.ok(standsOpen(await sectionNow(page)));
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r5 (POLISH): the stack's text and the first card's stood over each other at 0.3 to 0.7 for
// three painted frames and read as smeared type. The text now hands over quickly inside the
// surfaces' cross-fade (the blank-beat check above stays on the surfaces).
for (const theme of ["light", "dark"])
  await check(
    `${theme}: expand's two texts do not stand over each other, and the place's text is not blank for a beat`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      const { fast } = await motionTokens(page);
      const samples = await sampleSection(page, EXPAND_BUTTON, 700, {
        painted: true,
      });
      const texts = samples
        .map((s) => `${s.t}:${s.stackText.toFixed(2)}/${s.archText.toFixed(2)}`)
        .join(" ");
      console.log(`# ${theme} stack text/card text: ${texts}`);
      const over = samples.filter((s) => s.stackText > 0.2 && s.archText > 0.3);
      assert.deepEqual(over.map(brief), [], texts);
      // Neither text readable for at most the card text's delay (the fast rung's quarter) and a
      // frame or two of its start.
      let blank = 0;
      let from = null;
      for (const s of samples) {
        if (Math.max(s.stackText, s.archText) >= 0.2) from = null;
        else {
          from ??= s.t;
          blank = Math.max(blank, s.t - from);
        }
      }
      const frames = samples.slice(2).map((s, i) => s.t - samples[i + 1].t);
      const bound = fast / 4 + 2 * Math.max(...frames);
      console.log(`# ${theme} text blank ${blank} ms, bound ${bound}`);
      assert.ok(blank <= bound, `no text for ${blank} ms: ${texts}`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// The map going away during a transition: nothing it had due runs, nothing is held, and its frame
// loop stops.
await check(
  "the map unmounted during an expand and a collapse: no error, nothing held, no frame asked for",
  async () => {
    for (const way of ["expand", "collapse"]) {
      const { page, errors, context } = await open({
        query: "fixture=grouped",
      });
      if (way === "collapse") {
        await expand(page, "se-group");
        await page.waitForTimeout(700);
      }
      // Counted just after it goes, while the transition would still be running: its clock left
      // going asks each frame. Going itself asks one frame or a few, with or without a transition
      // (the dot ground's store sync as React Flow's store resets).
      const asked = await page.evaluate(
        ([button]) =>
          new Promise((resolve) => {
            document.querySelector(button).click();
            setTimeout(() => {
              window.harness.unmount();
              setTimeout(() => {
                let count = 0;
                const real = window.requestAnimationFrame;
                window.requestAnimationFrame = (run) => {
                  count++;
                  return real.call(window, run);
                };
                setTimeout(() => {
                  window.requestAnimationFrame = real;
                  resolve(count);
                }, 100);
              }, 50);
            }, 60);
          }),
        [way === "expand" ? EXPAND_BUTTON : COLLAPSE_BUTTON],
      );
      assert.equal(asked, 0, `${way}: frames asked for after it went`);
      await page.waitForTimeout(350);
      assert.deepEqual(errors, [], way);
      await context.close();
    }
  },
);

await check(
  "another story opened during an expand and a collapse: no error, nothing held, the new map's sections work",
  async () => {
    for (const way of ["expand", "collapse"]) {
      const { page, errors, context } = await open({
        query: "fixture=grouped",
      });
      const route = (to) => page.evaluate((to) => window.harness.route(to), to);
      const FIRST = "/stories/groups-harness";
      const NEXT = "/stories/groups-harness-next";
      // The other story's section stands open: its id is the same, so a transition the first map
      // left running would go on to close it.
      await route(NEXT);
      await page.waitForTimeout(400);
      await expand(page, "se-group");
      await route(FIRST);
      await page.waitForTimeout(400);
      if (way === "collapse") await expand(page, "se-group");
      await page.evaluate(
        ([button, next]) =>
          new Promise((resolve) => {
            document.querySelector(button).click();
            setTimeout(() => {
              window.harness.route(next);
              resolve();
            }, 60);
          }),
        [way === "expand" ? EXPAND_BUTTON : COLLAPSE_BUTTON, NEXT],
      );
      await page.waitForTimeout(800);
      const landed = await sectionNow(page);
      assert.deepEqual(landed.held, [], way);
      assert.ok(standsOpen(landed), `${way}: ${JSON.stringify(landed)}`);
      // Its section still answers.
      await page.locator(COLLAPSE_BUTTON).click();
      await page.waitForTimeout(900);
      const toggled = await sectionNow(page);
      assert.ok(standsClosed(toggled), `${way}: ${JSON.stringify(toggled)}`);
      assert.deepEqual(toggled.held, [], way);
      assert.deepEqual(errors, [], way);
      await context.close();
    }
  },
);

// The review set's collapse frames: cn-end on its way to the stack's port, 40, 80 and 120 ms
// into the collapse (as near as a screenshot can be taken), light and dark.
if (shots)
  for (const theme of ["light", "dark"])
    await check(`${theme}: collapse frames for the review set`, async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      for (const ms of [40, 80, 120]) {
        await expand(page, "se-group");
        await page.locator(COLLAPSE_BUTTON).click();
        await page.waitForTimeout(ms);
        await shot(page, `${theme}-collapse-${ms}ms`);
        await page.waitForTimeout(600);
      }
      assert.deepEqual(errors, []);
      await context.close();
    });

// Critic 2026-11-08 r4 (C2): under reduced motion the section swapped at once, so the stack (on
// collapse) or the cards (on expand) were new to React Flow and every line that crosses the
// section's edge went undrawn for two frames; on expand the cards stood without their frame. The
// swap now waits, unseen, until React Flow has measured what comes in. Every frame is judged: a
// line drawn, the section's place shown, no card without its frame, and no frame between the
// two places of cn-end's start.
await check(
  "reduced motion: a line that crosses the section's edge is at the stack's port at once, drawn in every frame",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=grouped",
      reducedMotion: "reduce",
    });
    const opening = await sampleSection(page, EXPAND_BUTTON, 300);
    await page.waitForTimeout(300);
    const closing = await sampleSection(page, COLLAPSE_BUTTON, 300);
    const faults = [];
    for (const [name, samples] of [
      ["expand", opening],
      ["collapse", closing],
    ]) {
      for (const s of samples) {
        for (const [id, l] of Object.entries(s.crossing))
          if (!(l.at && l.parts.length > 0 && l.parts.every((o) => o > 0.9)))
            faults.push(`${name}: ${id} is not drawn: ${brief(s)}`);
        if (!(s.stack + s.arch > 0.9))
          faults.push(`${name}: the section's place is blank: ${brief(s)}`);
        if (Math.max(s.arch, s.demo) > 0 && !(s.frame > 0.9))
          faults.push(`${name}: cards without their frame: ${brief(s)}`);
      }
      const ends = samples.filter((s) => s.crossing["cn-end"].at);
      if (ends.length < 2) continue;
      const at = (s) => s.crossing["cn-end"].at;
      const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= 2;
      const way = Math.hypot(
        at(ends[0]).x - at(ends.at(-1)).x,
        at(ends[0]).y - at(ends.at(-1)).y,
      );
      if (!(way > 100)) faults.push(`${name}: cn-end's start moves ${way} px`);
      for (const s of ends)
        if (!near(at(s), at(ends[0])) && !near(at(s), at(ends.at(-1))))
          faults.push(
            `${name}: cn-end's start between its two places at ${s.t} ms: ${at(s).x},${at(s).y}`,
          );
    }
    assert.deepEqual(faults, []);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

for (const theme of ["light", "dark"])
  await check(
    `${theme}: collapse and expand animate; the stacked card returns; nothing is written`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      const stack = page.locator(
        '[data-slot="studio-section-card"][data-section-id="se-group"]',
      );
      await stack.waitFor();
      await expand(page, "se-group");
      await page
        .locator(
          '[data-slot="studio-section-frame"][data-section-id="se-group"] [data-slot="studio-section-collapse"]',
        )
        .click();
      // The frame closes (still drawn, animating), then the stack stands in its place.
      await page.waitForTimeout(40);
      assert.equal(
        await frame(page, "se-group").getAttribute("data-motion"),
        "close",
      );
      await frame(page, "se-group").waitFor({ state: "detached" });
      await stack.waitFor();
      assert.match(
        (await node(page, "se-group").getAttribute("class")) ?? "",
        /studio-group-stack-enter/,
      );
      await page.waitForTimeout(500);
      await shot(page, `${theme}-3-collapsed-stack`);
      assert.equal(await edits(page), 0);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

/**
 * The drop hint is what stands at its own centre: nothing held paints over it (critic r6, 1.69:1
 * under a held frame). The hint and a frame's fill both let the pointer through, and
 * `elementFromPoint` skips what does, so everything takes the pointer for this one question:
 * otherwise the frame painted over the hint would never answer.
 */
async function assertHintOnTop(page, theme) {
  const top = await page.evaluate(() => {
    const hint = document.querySelector('[data-slot="studio-slot-hint"]');
    if (!hint) return { found: false };
    const r = hint.getBoundingClientRect();
    const hittable = document.createElement("style");
    hittable.textContent = "* { pointer-events: auto !important; }";
    document.head.append(hittable);
    const at = document.elementFromPoint(
      r.left + r.width / 2,
      r.top + r.height / 2,
    );
    hittable.remove();
    const style = getComputedStyle(hint);
    const slot = document.querySelector(
      '[data-slot="studio-route-slot"][data-active]',
    );
    const scale = hint.offsetHeight ? r.height / hint.offsetHeight : 1;
    return {
      found: true,
      offEdge:
        (slot.getBoundingClientRect().top - (r.top + r.bottom) / 2) / scale,
      isHint: at === hint || hint.contains(at),
      at: at?.getAttribute("data-slot") ?? String(at?.className ?? null),
      overFrame: [...document.querySelectorAll(".studio-frame-node")].some(
        (frame) => {
          const f = frame.getBoundingClientRect();
          return (
            r.left + r.width / 2 > f.left &&
            r.left + r.width / 2 < f.right &&
            r.top + r.height / 2 > f.top &&
            r.top + r.height / 2 < f.bottom
          );
        },
      ),
      background: style.backgroundColor,
      color: style.color,
      fill: getComputedStyle(document.documentElement).getPropertyValue(
        "--background",
      ),
    };
  });
  console.log(`# ${theme} hint: ${JSON.stringify(top)}`);
  assert.ok(top.found, "the hint shows");
  assert.ok(top.overFrame, "the hint stands over the held frame in this check");
  assert.ok(top.isHint, `the hint is on top, found ${top.at}`);
  // In its own layer it still stands where it stood in the slot: on the ghost's top edge.
  assert.ok(
    Math.abs(top.offEdge) < 1,
    `the hint stands on its slot's top edge, measured ${top.offEdge}`,
  );
}

for (const theme of ["light", "dark"])
  await check(
    `${theme}: the frame dragged onto the slot before the first stop moves the whole group at once; Undo is exact`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      await expand(page, "se-group");
      const first = await node(page, "s-open").boundingBox();
      const zoom = first.width / 292;
      await dragFrame(
        page,
        "se-group",
        { x: first.x - 30 * zoom, y: first.y + first.height / 2 },
        {
          hold: async (to) => {
            const slot = page.locator(
              '[data-slot="studio-route-slot"][data-slot-index="0"]',
            );
            await slot.waitFor();
            assert.equal(await slot.getAttribute("data-active"), "true");
            // The held frame rises over the slot's hint; the critic caught this in the gap's glide.
            // Held still, so the check does not race that glide.
            await page.mouse.move(to.x, to.y - 60, { steps: 4 });
            await page.waitForTimeout(400);
            assert.equal(await slot.getAttribute("data-active"), "true");
            await shot(page, `${theme}-4-mid-drag`);
            await assertHintOnTop(page, theme);
            await page.mouse.move(to.x, to.y, { steps: 4 });
          },
        },
      );
      const moved = await text(page);
      assert.deepEqual(stopsOf(moved), ["se-group", "s-open", "s-end"]);
      assert.equal(await edits(page), 1);
      const message = toastWith(page, "Section 1");
      await message.waitFor();
      await page.waitForTimeout(300);
      await shot(page, `${theme}-5-undo-message`);
      await message.getByRole("button", { name: "Undo" }).click();
      await page.waitForTimeout(200);
      assert.equal(await text(page), GROUPED);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Critic r9, finding 2: an Undo not on the message itself left the message up, contradicting the map.
for (const theme of ["light", "dark"]) {
  const ways = (page) => [
    ["toolbar", () => page.locator('[data-slot="studio-undo"]').click()],
    ["Cmd+Z", () => page.keyboard.press("ControlOrMeta+z")],
  ];
  const assertTaken = async (page, way, go) => {
    console.log(`# ${theme} ${way}: ${go.line}`);
    assert.ok(
      go.lastShown <= go.ms,
      `${way}: still shown ${go.lastShown} ms after, base ${go.ms}: ${go.line}`,
    );
    assert.equal(
      await page.locator("[data-sonner-toast]").count(),
      0,
      `${way}: no message left`,
    );
  };
  await check(
    `${theme}: a section dropped and undone by the toolbar or Cmd+Z takes its message with it`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      await expand(page, "se-group");
      for (const [way, press] of ways(page)) {
        const first = await node(page, "s-open").boundingBox();
        const zoom = first.width / 292;
        await dragFrame(page, "se-group", {
          x: first.x - 30 * zoom,
          y: first.y + first.height / 2,
        });
        await toastWith(page, "Section 1").waitFor();
        await page.waitForTimeout(500);
        assert.notEqual(await text(page), GROUPED, "the drop moved it");
        const go = await watchMessageGo(page, press, "Section 1");
        await assertTaken(page, way, go);
        assert.equal(await text(page), GROUPED, `${way} undid it`);
        await page.waitForTimeout(700);
      }
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
  await check(
    `${theme}: a group made and undone by the toolbar or Cmd+Z takes its message with it`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      const source = await text(page);
      for (const [way, press] of ways(page)) {
        await pickTwo(page, "sc-arch", "sc-demo");
        await page.locator('[data-slot="studio-group"]').click();
        const field = page.locator('[data-slot="studio-section-rename"]');
        await field.waitFor();
        await toastWith(page, "Grouped 2 stops").waitFor();
        await page.waitForTimeout(500);
        // The name is open in a text field, where Cmd+Z is the field's own.
        await field.press("Escape");
        await page.waitForTimeout(100);
        const go = await watchMessageGo(page, press, "Grouped 2 stops");
        await assertTaken(page, way, go);
        assert.equal(await text(page), source, `${way} undid it`);
        await page.waitForTimeout(700);
      }
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

// Critic r10, a note: the class is on every change message, so one that times out leaves on the
// same fast rung (the comment on the class says so), and the fade is the rung's, not Sonner's 400.
await check(
  "a change's message that times out leaves on the fast rung as well",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const { ms } = await motionTokens(page);
    await expand(page, "se-group");
    const first = await node(page, "s-open").boundingBox();
    await dragFrame(page, "se-group", {
      x: first.x - (30 * first.width) / 292,
      y: first.y + first.height / 2,
    });
    await page.waitForSelector("[data-sonner-toast]");
    const seconds = await page.evaluate(
      () =>
        new Promise((done) => {
          const read = () => {
            const removed = document.querySelector(
              '[data-sonner-toast][data-removed="true"]',
            );
            if (removed)
              return done(getComputedStyle(removed).transitionDuration);
            requestAnimationFrame(read);
          };
          read();
        }),
    );
    const fast = parseFloat(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue(
          "--duration-fast",
        ),
      ),
    );
    assert.equal(ms > fast, true, "the rungs stand apart");
    assert.equal(
      parseFloat(seconds) * (seconds.endsWith("ms") ? 1 : 1000),
      fast,
      `leaves in ${seconds}`,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Round 11: a drop applies at once, with Undo, so the keyboard's Undo works straight after one. A
// frame's header took no focus, so focus fell to the page and Cmd+Z reached nothing.
const focusOnHeader = (page, id) =>
  page.evaluate((id) => {
    const at = document.activeElement;
    return {
      header:
        at ===
        document.querySelector(
          `[data-slot="studio-section-frame"][data-section-id="${id}"] [data-slot="studio-section-frame-handle"]`,
        ),
      ring: at.matches(":focus-visible"),
      outline: getComputedStyle(at).outlineStyle,
    };
  }, id);
for (const theme of ["light", "dark"])
  await check(
    `${theme}: a frame dropped by the pointer, on the map or on a slot, takes focus on its header with no ring, and Cmd+Z undoes it`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      await expand(page, "se-group");
      const box = await frame(page, "se-group").boundingBox();
      const zoom =
        box.width > 0
          ? (await node(page, "s-open").boundingBox()).width / 292
          : 1;
      await dragFrame(page, "se-group", {
        x: box.x + (20 + 146) * zoom,
        y: box.y + (48 + 143 + 140) * zoom,
      });
      await page.waitForTimeout(200);
      assert.notEqual(await text(page), GROUPED, "the drop moved it");
      assert.deepEqual(await focusOnHeader(page, "se-group"), {
        header: true,
        ring: false,
        outline: "none",
      });
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(200);
      assert.equal(await text(page), GROUPED, "Cmd+Z undid it");
      // And on a slot: the frame's other drop, from focus nowhere near it.
      await page.evaluate(() => document.activeElement?.blur());
      const first = await node(page, "s-open").boundingBox();
      await dragFrame(page, "se-group", {
        x: first.x - 30 * zoom,
        y: first.y + first.height / 2,
      });
      await page.waitForTimeout(200);
      assert.notEqual(await text(page), GROUPED, "the slot drop moved it");
      await shot(page, `frame-dropped-on-slot-${theme}`);
      assert.deepEqual(await focusOnHeader(page, "se-group"), {
        header: true,
        ring: false,
        outline: "none",
      });
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(200);
      assert.equal(await text(page), GROUPED, "Cmd+Z undid the slot drop");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Round 11: the tokens' 0.01 ms backstop made each element inside a node hold its old `visibility`
// as the node showed: frames of an empty card, on both ways of the swap. Measured in what is
// painted, so reading fine in the computed styles cannot pass it.
const BLANK_UNDER = 0.1; // of the card's settled detail, the bar a collapse's words are held to
const inside = (box) => ({
  x: Math.round(box.x + 12),
  y: Math.round(box.y + 12),
  width: Math.round(box.width - 24),
  height: Math.round(box.height - 24),
});
/** Each frame in which a node stands shown over contents still hidden, as `act` runs. */
async function watchHiddenContents(page, id, act) {
  await page.evaluate((id) => {
    const seen = [];
    window.hiddenContents = seen;
    const t0 = performance.now();
    const read = () => {
      const at = document.querySelector(`.react-flow__node[data-id="${id}"]`);
      const head = at?.firstElementChild?.firstElementChild;
      if (
        head &&
        getComputedStyle(at).visibility === "visible" &&
        getComputedStyle(head).visibility === "hidden"
      )
        seen.push(Math.round(performance.now() - t0));
      if (performance.now() - t0 < 500) requestAnimationFrame(read);
    };
    requestAnimationFrame(read);
  }, id);
  await act();
  await page.waitForTimeout(600);
  return page.evaluate(() => window.hiddenContents);
}
async function assertNoEmptyCard({
  context,
  page,
  theme,
  way,
  button,
  id,
  rect,
}) {
  let frames = [];
  const lagging = await watchHiddenContents(page, id, async () => {
    frames = await paintedFrames(context, page, async () => {
      await page.evaluate((s) => document.querySelector(s).click(), button);
      await page.waitForTimeout(450);
    });
  });
  assert.ok(frames.length >= 2, `${theme} ${way}: frames were painted`);
  const details = await detailOf(context, frames, rect);
  const settled = details.at(-1);
  const line = details.map((d) => d.toFixed(1)).join(" ");
  console.log(`# ${theme} ${way} painted: ${line}`);
  assert.ok(
    settled > 5,
    `${theme} ${way}: the settled card has contents: ${line}`,
  );
  assert.ok(
    details.every((d) => d >= settled * BLANK_UNDER),
    `${theme} ${way}: an empty card was painted, under ${BLANK_UNDER} of ${settled.toFixed(1)}: ${line}`,
  );
  assert.deepEqual(
    lagging,
    [],
    `${theme} ${way}: contents hidden in a shown node`,
  );
}
for (const theme of ["light", "dark"])
  for (const way of ["collapse", "expand"])
    await check(
      `${theme}: reduced motion: a ${way} paints no empty card`,
      async () => {
        const { page, errors, context } = await open({
          query: `fixture=grouped&theme=${theme}`,
          reducedMotion: "reduce",
        });
        const stack = inside(await node(page, "se-group").boundingBox());
        await page.locator(EXPAND_BUTTON).click();
        await page.waitForTimeout(600);
        const card = inside(await node(page, "sc-arch").boundingBox());
        await page.locator(COLLAPSE_BUTTON).click();
        await page.waitForTimeout(600);
        for (let i = 0; i < 3; i++) {
          if (way === "collapse") {
            await page.locator(EXPAND_BUTTON).click();
            await page.waitForTimeout(600);
            await assertNoEmptyCard({
              context,
              page,
              theme,
              way,
              button: COLLAPSE_BUTTON,
              id: "se-group",
              rect: stack,
            });
          } else {
            await assertNoEmptyCard({
              context,
              page,
              theme,
              way,
              button: EXPAND_BUTTON,
              id: "sc-arch",
              rect: card,
            });
            await page.locator(COLLAPSE_BUTTON).click();
            await page.waitForTimeout(600);
          }
        }
        assert.deepEqual(errors, []);
        await context.close();
      },
    );
// Critic r10, finding 2: the stack's ring stood at once and its paper edges two frames later: a
// plain card that then gains its depth. Every frame that shows the ring shows all of the stack, in
// what is painted: its words and its paper the same as in the frame where it stands at rest.
const SAME_PICTURE = 1; // of 255, mean per pixel, for a screencast frame's rounding
for (const theme of ["light", "dark"])
  for (const way of ["collapse", "expand"])
    await check(
      `${theme}: reduced motion: a ${way} never shows the stack's ring without its words and paper`,
      async () => {
        const { page, errors, context } = await open({
          query: `fixture=grouped&theme=${theme}`,
          reducedMotion: "reduce",
        });
        const box = await node(page, "se-group").boundingBox();
        const zoom = box.width / 292;
        const right = Math.round(box.x + box.width);
        const rects = {
          ring: {
            x: Math.round(box.x + 20),
            y: Math.round(box.y) - 1,
            width: Math.round(box.width - 40),
            height: 3,
          },
          words: inside(box),
          paper: {
            x: right + 1,
            y: Math.round(box.y + box.height / 2 - 20),
            width: Math.ceil(10 * zoom),
            height: 40,
          },
        };
        // Selected, as a collapse leaves it: the ring is the green one, and neither way changes it.
        await page.locator(EXPAND_BUTTON).click();
        await page.waitForTimeout(600);
        await page.locator(COLLAPSE_BUTTON).click();
        await page.waitForTimeout(600);
        for (let i = 0; i < 3; i++) {
          if (way === "collapse") {
            await page.locator(EXPAND_BUTTON).click();
            await page.waitForTimeout(600);
          }
          // Off the map, so a hover that follows does not read as the stack still arriving.
          await page.mouse.move(2, 2);
          await page.waitForTimeout(200);
          const button = way === "collapse" ? COLLAPSE_BUTTON : EXPAND_BUTTON;
          const frames = await paintedFrames(context, page, async () => {
            await page.evaluate(
              (s) => document.querySelector(s).click(),
              button,
            );
            await page.waitForTimeout(450);
          });
          assert.ok(frames.length >= 2, `${frames.length} frames`);
          if (shots)
            frames.forEach((frame, n) =>
              writeFileSync(
                `${shots}/reduced-${way}-${theme}-${i}-${n}.png`,
                Buffer.from(frame, "base64"),
              ),
            );
          // A collapse ends in the stack at rest, an expand begins in it.
          const rest = way === "collapse" ? frames.length - 1 : 0;
          const seen = await differenceFrom(context, frames, rest, rects);
          const line = seen
            .map(
              (d) =>
                `${d.ring.toFixed(1)}/${d.words.toFixed(1)}/${d.paper.toFixed(1)}`,
            )
            .join(" ");
          console.log(`# ${theme} ${way} ring/words/paper: ${line}`);
          const stands = seen.filter((d) => d.ring < SAME_PICTURE);
          assert.ok(stands.length >= 1, `the ring shows: ${line}`);
          assert.ok(
            stands.length < seen.length,
            `the map shows something else as well: ${line}`,
          );
          for (const d of stands) {
            assert.ok(
              d.words < SAME_PICTURE,
              `the ring without its words: ${line}`,
            );
            assert.ok(
              d.paper < SAME_PICTURE,
              `the ring without its paper: ${line}`,
            );
          }
          if (way === "expand") {
            await page.locator(COLLAPSE_BUTTON).click();
            await page.waitForTimeout(600);
          }
        }
        assert.deepEqual(errors, []);
        await context.close();
      },
    );
// Critic r10 saw one amplified frame diff with the go-to's pill changing. It moves with the
// section's lane, and its place sits on a wrapper outside the node (`flow-edge-label.tsx`), where
// the tokens' reduced-motion backstop gave it a 0.01 ms transition and it landed a frame late.
for (const theme of ["light", "dark"])
  await check(
    `${theme}: reduced motion: wherever the stack has settled in a painted frame, the go-to's pill has too`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
        reducedMotion: "reduce",
      });
      const pill = page.locator('[data-slot="studio-edge-label"]', {
        hasText: "the summary",
      });
      const closed = inside({ ...(await pill.boundingBox()) });
      const stackBox = await node(page, "se-group").boundingBox();
      await page.locator(EXPAND_BUTTON).click();
      await page.waitForTimeout(600);
      const open_ = await pill.boundingBox();
      await page.locator(COLLAPSE_BUTTON).click();
      await page.waitForTimeout(600);
      const rects = {
        pillClosed: {
          x: Math.round(closed.x - 12),
          y: Math.round(closed.y - 12),
          width: closed.width + 24,
          height: closed.height + 24,
        },
        pillOpen: {
          x: Math.round(open_.x),
          y: Math.round(open_.y),
          width: Math.round(open_.width),
          height: Math.round(open_.height),
        },
        stack: inside(stackBox),
      };
      const lags = [];
      for (let i = 0; i < 3; i++) {
        for (const [way, button] of [
          ["expand", EXPAND_BUTTON],
          ["collapse", COLLAPSE_BUTTON],
        ]) {
          await page.mouse.move(2, 2);
          await page.waitForTimeout(200);
          const frames = await paintedFrames(context, page, async () => {
            await page.evaluate(
              (s) => document.querySelector(s).click(),
              button,
            );
            await page.waitForTimeout(450);
          });
          const seen = await differenceFrom(
            context,
            frames,
            frames.length - 1,
            rects,
          );
          const line = seen
            .map(
              (d) =>
                `${d.pillClosed.toFixed(1)}/${d.pillOpen.toFixed(1)}/${d.stack.toFixed(1)}`,
            )
            .join(" ");
          console.log(`# ${theme} ${way} pill shut/pill open/stack: ${line}`);
          seen.forEach((d, n) => {
            if (
              d.stack < SAME_PICTURE &&
              (d.pillClosed >= SAME_PICTURE || d.pillOpen >= SAME_PICTURE)
            )
              lags.push(
                `${way} ${i} frame ${n}: stack ${d.stack.toFixed(1)}, pill ${d.pillClosed.toFixed(1)} and ${d.pillOpen.toFixed(1)}`,
              );
          });
          if (shots && i === 0)
            frames.forEach((frame, n) =>
              writeFileSync(
                `${shots}/pill-${way}-${theme}-${n}.png`,
                Buffer.from(frame, "base64"),
              ),
            );
        }
      }
      assert.deepEqual(lags, []);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
await check(
  "reduced motion chosen in the app rather than the system paints no empty card either",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=grouped",
    });
    await page.evaluate(() => {
      document.documentElement.dataset.motionPref = "reduced";
    });
    await page.waitForTimeout(100);
    const stack = inside(await node(page, "se-group").boundingBox());
    await page.locator(EXPAND_BUTTON).click();
    await page.waitForTimeout(600);
    const card = inside(await node(page, "sc-arch").boundingBox());
    await assertNoEmptyCard({
      context,
      page,
      theme: "app",
      way: "collapse",
      button: COLLAPSE_BUTTON,
      id: "se-group",
      rect: stack,
    });
    await assertNoEmptyCard({
      context,
      page,
      theme: "app",
      way: "expand",
      button: EXPAND_BUTTON,
      id: "sc-arch",
      rect: card,
    });
    assert.deepEqual(errors, []);
    await context.close();
  },
);
await check(
  "the rule behind that stays in the map's nodes: elsewhere the backstop stands, and a user's full motion keeps every transition",
  async () => {
    const seen = (page) =>
      page.evaluate(() => {
        const read = (el) => getComputedStyle(el).transitionProperty;
        return {
          contents: read(
            document.querySelector(
              '[data-slot="studio-map"] .react-flow__node [data-slot="studio-section-expand"]',
            ),
          ),
          paper: getComputedStyle(
            document.querySelector('.react-flow__node[data-id="se-group"]'),
            "::before",
          ).transitionProperty,
          toolbar: read(document.querySelector('[data-slot="studio-undo"]')),
        };
      });
    const reduced = await open({
      query: "fixture=grouped",
      reducedMotion: "reduce",
    });
    const atReduced = await seen(reduced.page);
    assert.equal(atReduced.contents, "none", "inside a node");
    assert.equal(atReduced.paper, "none", "a node's paper edges");
    assert.notEqual(atReduced.toolbar, "none", "outside the map");
    await reduced.context.close();
    const inApp = await open({ query: "fixture=grouped" });
    await inApp.page.evaluate(() => {
      document.documentElement.dataset.motionPref = "reduced";
    });
    await inApp.page.waitForTimeout(100);
    assert.equal(
      (await seen(inApp.page)).contents,
      "none",
      "the app's own reduced motion, with no system setting",
    );
    assert.equal((await seen(inApp.page)).paper, "none", "its paper edges");
    await inApp.context.close();
    const full = await open({
      query: "fixture=grouped",
      reducedMotion: "reduce",
    });
    await full.page.evaluate(() => {
      document.documentElement.dataset.motionPref = "full";
    });
    await full.page.waitForTimeout(100);
    assert.notEqual(
      (await seen(full.page)).contents,
      "none",
      "the user's full motion over a system's reduce",
    );
    await full.context.close();
  },
);

/** The frame's screen bounds every animation frame while `act` runs, for `ms` milliseconds. */
async function sampleFrame(page, id, act, ms = 700) {
  await page.evaluate(
    ({ id, ms }) => {
      const samples = [];
      window.frameSamples = samples;
      const start = performance.now();
      const tick = () => {
        const el = document.querySelector(
          `[data-slot="studio-section-frame"][data-section-id="${id}"]`,
        );
        if (el) {
          const r = el.getBoundingClientRect();
          samples.push({ x: r.x, y: r.y, w: r.width, h: r.height });
        }
        if (performance.now() - start < ms) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    { id, ms },
  );
  await act();
  await page.waitForTimeout(ms + 150);
  return page.evaluate(() => window.frameSamples);
}
/** How far two bounds lie apart: the largest change of place or size, in pixels. */
const apart = (a, b) =>
  Math.max(
    Math.abs(a.x - b.x),
    Math.abs(a.y - b.y),
    Math.abs(a.w - b.w),
    Math.abs(a.h - b.h),
  );
const boundsOf = async (locator) => {
  const b = await locator.boundingBox();
  return { x: b.x, y: b.y, w: b.width, h: b.height };
};
/** Moves the whole group to the first stop, then returns the Undo button of its message. */
async function moveToFirst(page) {
  const first = await node(page, "s-open").boundingBox();
  const zoom = first.width / 292;
  await dragFrame(page, "se-group", {
    x: first.x - 30 * zoom,
    y: first.y + first.height / 2,
  });
  assert.deepEqual(stopsOf(await text(page)), ["se-group", "s-open", "s-end"]);
  const message = toastWith(page, "Section 1");
  await message.waitFor();
  await page.waitForTimeout(600);
  return message.getByRole("button", { name: "Undo" });
}

await check(
  "the frame glides to its new place and size when its scenes move: sampled in between, ending at the final bounds",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await expand(page, "se-group");
    const box = frame(page, "se-group");
    const home = await boundsOf(box);
    // A reorder glide: Undo puts the group back at stop 2; the frame travels there.
    const undo = await moveToFirst(page);
    const moved = await boundsOf(box);
    assert.ok(apart(moved, home) > 40, "the reorder moved the frame");
    const glide = await sampleFrame(page, "se-group", () => undo.click());
    assert.equal(await text(page), GROUPED);
    const between = glide.filter(
      (b) => apart(b, moved) > 2 && apart(b, home) > 2,
    );
    assert.ok(
      between.length >= 2,
      `the frame glides, it does not jump (${between.length} frames in between)`,
    );
    assert.ok(
      apart(glide.at(-1), home) < 1,
      "the glide ends at the final bounds",
    );
    assert.ok(apart(await boundsOf(box), home) < 1);
    // A size glide: a member card moved down; the frame grows to hold it.
    const card = await node(page, "sc-demo").boundingBox();
    const before = await boundsOf(box);
    // The drag is kept short (each pointer step is a browser round trip, about 35 ms): the
    // frame's glide (about 130 ms) then ends well inside the sampler's 700 ms window.
    const grow = await sampleFrame(page, "se-group", async () => {
      await page.mouse.move(card.x + 100, card.y + 14);
      await page.mouse.down();
      await page.mouse.move(card.x + 108, card.y + 22, { steps: 2 });
      await page.mouse.move(card.x + 100, card.y + 154, { steps: 4 });
      await page.mouse.up();
    });
    const grown = await boundsOf(box);
    assert.ok(grown.h > before.h + 60, "the frame grew to hold the card");
    const growing = grow.filter((b) => b.h > before.h + 2 && b.h < grown.h - 2);
    assert.ok(
      growing.length >= 2,
      `the frame's size glides (${growing.length} frames in between)`,
    );
    assert.ok(
      apart(grow.at(-1), grown) < 1,
      "the size glide ends at the final bounds",
    );
    // The glide reads the tokens: base rung and standard easing.
    const transition = await page
      .locator('.react-flow__node.studio-frame-node[data-id="frame:se-group"]')
      .evaluate((el) => ({
        duration: getComputedStyle(el).transitionDuration,
        ease: getComputedStyle(el).transitionTimingFunction,
        token: getComputedStyle(document.documentElement)
          .getPropertyValue("--ease-standard")
          .trim(),
      }));
    assert.notEqual(transition.duration, "0s");
    assert.equal(transition.ease, transition.token);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "reduced motion: the frame is at its new place at once, no glide",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=grouped",
      reducedMotion: "reduce",
    });
    await expand(page, "se-group");
    const box = frame(page, "se-group");
    const home = await boundsOf(box);
    const undo = await moveToFirst(page);
    const moved = await boundsOf(box);
    assert.ok(apart(moved, home) > 40, "the reorder moved the frame");
    const glide = await sampleFrame(page, "se-group", () => undo.click());
    assert.equal(await text(page), GROUPED);
    const between = glide.filter(
      (b) => apart(b, moved) > 2 && apart(b, home) > 2,
    );
    assert.deepEqual(between, [], "no frame in between");
    assert.ok(apart(glide.at(-1), home) < 1);
    assert.equal(
      await page
        .locator(
          '.react-flow__node.studio-frame-node[data-id="frame:se-group"]',
        )
        .evaluate((el) => getComputedStyle(el).transitionDuration),
      "0s",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "dropped elsewhere the frame and its cards move on the map only; beside itself nothing changes",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await expand(page, "se-group");
    const box = await frame(page, "se-group").boundingBox();
    const before = await node(page, "sc-arch").boundingBox();
    await dragFrame(page, "se-group", {
      x: box.x + 200,
      y: box.y + box.height + 220,
    });
    const after = await text(page);
    assert.deepEqual(stopsOf(after), stopsOf(GROUPED));
    assert.match(after, /layout:/);
    const layout = after.slice(after.indexOf("layout:"));
    assert.match(layout, /sc-arch/);
    assert.match(layout, /sc-demo/);
    const now = await node(page, "sc-arch").boundingBox();
    assert.ok(now.y > before.y + 100, "the card moved with its frame");
    assert.deepEqual(errors, []);
    await context.close();
    // Beside itself (the slot just before it): nothing changes, and the map says so.
    const fresh = await open({ query: "fixture=grouped" });
    await expand(fresh.page, "se-group");
    const first = await node(fresh.page, "s-open").boundingBox();
    const at = await frame(fresh.page, "se-group").boundingBox();
    await dragFrame(fresh.page, "se-group", {
      x: (first.x + first.width + at.x) / 2,
      y: first.y + first.height / 2,
    });
    assert.equal(await edits(fresh.page), 0);
    assert.equal(await text(fresh.page), GROUPED);
    assert.match(
      await status(fresh.page).innerText(),
      /stays at stop 2 of Technical; nothing changed/,
    );
    assert.deepEqual(fresh.errors, []);
    await fresh.context.close();
  },
);
await check(
  "Ungroup in the frame's menu restores the scenes byte for byte; Undo",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    await expand(page, "se-group");
    await frame(page, "se-group")
      .locator('[data-slot="studio-section-menu"]')
      .click();
    await page.locator('[data-slot="studio-section-ungroup"]').click();
    await page.waitForTimeout(200);
    assert.equal(await text(page), MIXED);
    const message = toastWith(page, "Ungrouped “Section 1”");
    await message.waitFor();
    await message.getByRole("button", { name: "Undo" }).click();
    await page.waitForTimeout(200);
    assert.equal(await text(page), GROUPED);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "outline: Cmd/Ctrl+G groups a row with the next scene and opens its name in the outline",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    const row = page.locator('[data-outline-id="sc-arch"]');
    await row.click();
    await row.press("ControlOrMeta+g");
    await page.waitForTimeout(200);
    assert.equal(await text(page), GROUPED.replaceAll("se-group", "se-new"));
    const field = page.locator('[data-slot="studio-outline-rename"]');
    await field.waitFor();
    assert.equal(
      await field.evaluate((el) => el === document.activeElement),
      true,
    );
    // Not also on the frame.
    assert.equal(
      await page.locator('[data-slot="studio-section-rename"]').count(),
      0,
    );
    await field.fill("Why");
    await field.press("Enter");
    await page.waitForTimeout(200);
    assert.match(await text(page), /title: "?Why"?\n/);
    // The new section's row, with its scenes still rows of the outline.
    await page.locator('[data-outline-id="se-new"]').waitFor();
    assert.equal(await page.locator('[data-outline-id="sc-arch"]').count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "reduced motion: expand and collapse are instant, no animation attribute",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=grouped",
      reducedMotion: "reduce",
    });
    await page
      .locator(
        '[data-slot="studio-section-card"][data-section-id="se-group"] [data-slot="studio-section-expand"]',
      )
      .click();
    await frame(page, "se-group").waitFor();
    assert.equal(
      await frame(page, "se-group").getAttribute("data-motion"),
      null,
    );
    // Counted in frames, not milliseconds: the swap waits for a timer, two frames and a commit, and
    // that wait is the product's own. An animated collapse takes the rung, 10 frames or more.
    const frames = await page.evaluate(
      ({ button, section, cutOff }) =>
        new Promise((resolve) => {
          document.querySelector(button).click();
          let count = 0;
          const tick = () => {
            count++;
            if (!document.querySelector(section)) resolve(count);
            else if (count >= cutOff) resolve(null);
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
      {
        button: COLLAPSE_BUTTON,
        section:
          '[data-slot="studio-section-frame"][data-section-id="se-group"]',
        cutOff: 60,
      },
    );
    console.log(`# reduced collapse: the frame is gone in ${frames} frames`);
    assert.ok(
      frames !== null && frames <= 5,
      `the frame goes within 5 animation frames, counted ${frames}`,
    );
    assert.equal(await frame(page, "se-group").count(), 0);
    assert.equal(
      await page
        .locator(
          '[data-slot="studio-section-card"][data-section-id="se-group"]',
        )
        .count(),
      1,
    );
    assert.doesNotMatch(
      (await node(page, "se-group").getAttribute("class")) ?? "",
      /studio-group-stack-enter/,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r10, finding 3: there is no keyboard on a phone, and there its menu is the way to edit.
const shownHints = async (page) => {
  const row = page.locator('[data-outline-id="sc-arch"]');
  await row.click();
  await row.locator('[data-slot="studio-outline-more"]').click();
  await page.locator('[data-slot="studio-outline-actions"]').waitFor();
  // The menu's own fade is over, and nothing reads as half shown.
  await page.waitForTimeout(400);
  return page.evaluate(() => {
    const hints = [
      ...document.querySelectorAll(
        '[data-slot="studio-outline-actions"] [data-slot="studio-outline-key"]',
      ),
    ];
    return {
      hints: hints.length,
      shown: hints.filter((hint) => hint.getBoundingClientRect().width > 0)
        .length,
    };
  });
};
for (const theme of ["light", "dark"])
  await check(
    `${theme}: phone 390: the outline's menu shows no keyboard hints`,
    async () => {
      const { page, errors, context } = await open({
        width: 390,
        height: 844,
        query: `fixture=mixed&phone=1&theme=${theme}`,
      });
      const { hints, shown } = await shownHints(page);
      assert.ok(hints > 2, `the menu has its hints in the document, ${hints}`);
      assert.equal(shown, 0, "hints shown at 390");
      await shot(page, `phone-outline-menu-${theme}`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
await check("1280: the outline's menu keeps its keyboard hints", async () => {
  const { page, errors, context } = await open({
    width: 1280,
    height: 800,
    query: "fixture=mixed",
  });
  const { hints, shown } = await shownHints(page);
  assert.ok(hints > 2, `the menu has its hints, ${hints}`);
  assert.equal(shown, hints, "hints shown at 1280");
  await shot(page, "desktop-outline-menu");
  assert.deepEqual(errors, []);
  await context.close();
});
await check(
  "1280 with a coarse pointer: the outline's menu shows no keyboard hints",
  async () => {
    const { page, errors, context } = await open({
      width: 1280,
      height: 800,
      query: "fixture=mixed",
      hasTouch: true,
    });
    assert.ok(
      await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
    );
    const { hints, shown } = await shownHints(page);
    assert.ok(hints > 2, `the menu has its hints in the document, ${hints}`);
    assert.equal(shown, 0, "hints shown under a coarse pointer");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "phone 390: the map has no Group; the outline row offers Group with next scene",
  async () => {
    const { page, errors, context } = await open({
      width: 390,
      height: 844,
      query: "fixture=mixed&phone=1",
    });
    const row = page.locator('[data-outline-id="sc-arch"]');
    await row.click();
    await row.locator('[data-slot="studio-outline-more"]').click();
    const item = page.locator(
      '[data-slot="studio-outline-actions"] [data-action="group"]',
    );
    await item.waitFor();
    assert.match(await item.innerText(), /Group with next stop/);
    await page.waitForTimeout(300);
    await shot(page, "phone-1-outline-group");
    await item.click();
    await page.waitForTimeout(200);
    assert.equal(await text(page), GROUPED.replaceAll("se-group", "se-new"));
    await page.waitForTimeout(300);
    await shot(page, "phone-2-grouped");
    assert.equal(await page.locator('[data-slot="studio-group"]').count(), 0);
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    assert.ok(width <= 390, `no sideways scroll (${width})`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// ---------------------------------------------------------------------------------------------
// Fix round 2 (review R1, R3, R7; critic f6 C1, C3, C4, C5, C8, C9, C10)

/** Opens the grouped fixture with its frame open. */
async function openFrame(options = {}) {
  const opened = await open({ query: "fixture=grouped", ...options });
  await expand(opened.page, "se-group");
  return opened;
}

await check(
  "frame menu Rename: the field keeps focus, typing and Enter write the title, focus returns to the menu (R1, R3)",
  async () => {
    const { page, errors, context } = await openFrame();
    const menu = frame(page, "se-group").locator(
      '[data-slot="studio-section-menu"]',
    );
    await menu.click();
    await page.locator('[data-slot="studio-section-rename-item"]').click();
    const field = page.locator('[data-slot="studio-section-rename"]');
    await field.waitFor();
    await page.waitForTimeout(300);
    assert.equal(
      await field.evaluate((el) => el === document.activeElement),
      true,
      "the name field keeps focus after the menu closes",
    );
    await page.keyboard.type("Platform tour");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(250);
    assert.match(await text(page), /title: "?Platform tour"?\n/);
    assert.equal(
      (
        await frame(page, "se-group")
          .locator('[data-slot="studio-section-frame-title"]')
          .innerText()
      ).trim(),
      "Platform tour",
    );
    assert.equal(
      await menu.evaluate((el) => el === document.activeElement),
      true,
      "Enter gives focus back to the frame's menu",
    );
    // Escape leaves the name and also gives focus back.
    await menu.click();
    await page.locator('[data-slot="studio-section-rename-item"]').click();
    await field.waitFor();
    await page.waitForTimeout(200);
    await page.keyboard.type("Not kept");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    assert.doesNotMatch(await text(page), /Not kept/);
    assert.equal(
      await menu.evaluate((el) => el === document.activeElement),
      true,
      "Escape gives focus back to the frame's menu",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "frame header carries a grip and its Stop n; the stack's out-line leaves at a card's port height (C4, C8)",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    // C8: the stack's right port sits at the same height in its node as a scene card's.
    const portY = async (id) =>
      node(page, id).evaluate((el) => {
        const port = el.querySelector(
          '.react-flow__handle[data-handlepos="right"]',
        );
        const a = el.getBoundingClientRect();
        const b = port.getBoundingClientRect();
        return b.top + b.height / 2 - a.top;
      });
    const stackPort = await portY("se-group");
    const cardPort = await portY("s-open");
    assert.ok(
      Math.abs(stackPort - cardPort) < 0.5,
      `stack port ${stackPort} vs card port ${cardPort}`,
    );
    // ... and its out-line runs level to the next stop, also once a collapse has animated
    // the stack in (it was measured mid-animation, scaled, and kept a 5 px jog).
    const level = () =>
      page
        .locator('.react-flow__edge[data-id="cn-end"] path')
        .first()
        .evaluate((path) => {
          const length = path.getTotalLength();
          return {
            from: path.getPointAtLength(0).y,
            to: path.getPointAtLength(length).y,
          };
        });
    const before = await level();
    assert.ok(Math.abs(before.from - before.to) < 0.5, JSON.stringify(before));
    await expand(page, "se-group");
    await frame(page, "se-group")
      .locator('[data-slot="studio-section-collapse"]')
      .click();
    await page.locator('[data-slot="studio-section-card"]').waitFor();
    await page.waitForTimeout(1200);
    const after = await level();
    assert.ok(Math.abs(after.from - after.to) < 0.5, JSON.stringify(after));
    await expand(page, "se-group");
    const head = frame(page, "se-group").locator(
      '[data-slot="studio-section-frame-handle"]',
    );
    assert.equal(
      await head.locator('[data-slot="studio-section-frame-grip"]').count(),
      1,
    );
    assert.equal(
      (
        await head
          .locator('[data-slot="studio-section-frame-stop"]')
          .innerText()
      ).trim(),
      "· Stop 2",
    );
    // The grip is the header's first thing drawn, left of the section glyph.
    const order = await head.evaluate((el) => {
      const grip = el
        .querySelector('[data-slot="studio-section-frame-grip"]')
        .getBoundingClientRect();
      const first = [...el.children].find(
        (c) => c.getAttribute("data-slot") !== "studio-section-frame-grip",
      );
      return { grip: grip.left, glyph: first.getBoundingClientRect().left };
    });
    assert.ok(order.grip < order.glyph, JSON.stringify(order));
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "light: the frame's body and edge read clearly against the map (C9); the stack's miniatures fill its band (C5)",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=grouped&theme=light",
    });
    // C5: each miniature's picture takes most of the band's height.
    const band = await page
      .locator(
        '[data-slot="studio-section-card"] [data-slot="studio-card-preview"]',
      )
      .boundingBox();
    const tiles = page.locator(
      '[data-slot="studio-section-card"] [data-slot="studio-miniature"] > div',
    );
    assert.ok((await tiles.count()) >= 2);
    for (const tile of await tiles.all()) {
      const box = await tile.boundingBox();
      assert.ok(
        box.height >= band.height * 0.55,
        `miniature ${box.height} of band ${band.height}`,
      );
      // The member's schematic lies whole inside its tile: nothing cut at the sides.
      const cut = await tile.evaluate((el) => {
        const outer = el.getBoundingClientRect();
        return [...el.querySelectorAll("*")].some((child) => {
          const r = child.getBoundingClientRect();
          return (
            r.width > 0 &&
            child.textContent.trim() &&
            (r.left < outer.left - 0.5 || r.right > outer.right + 0.5)
          );
        });
      });
      assert.equal(cut, false, "a miniature's labelled box is cut at a side");
    }
    await expand(page, "se-group");
    const look = await frame(page, "se-group").evaluate((el) => {
      const style = getComputedStyle(el);
      const pane = getComputedStyle(
        document.querySelector(".react-flow"),
      ).backgroundColor;
      return {
        background: style.backgroundColor,
        border: style.borderTopColor,
        pane,
      };
    });
    const alpha = (c) => {
      const m = c.match(/[\d.]+/g).map(Number);
      return c.startsWith("rgba") || c.includes("/") ? m[m.length - 1] : 1;
    };
    assert.ok(alpha(look.background) >= 0.5, `frame fill ${look.background}`);
    assert.notEqual(look.background, look.pane);
    assert.notEqual(look.border, look.background);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "outline: section scenes keep the number column, indented beyond the stops (C1)",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const glyphX = (id) =>
      page
        .locator(`[data-outline-id="${id}"] [data-slot="studio-outline-label"]`)
        .first()
        .evaluate((el) => {
          const glyph = [...el.children].find((c) => c.tagName === "svg");
          return glyph.getBoundingClientRect().left;
        });
    const stop = await glyphX("s-open");
    const child = await glyphX("sc-arch");
    assert.ok(child > stop + 8, `child glyph ${child} vs stop glyph ${stop}`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

for (const theme of ["light", "dark"])
  await check(
    `${theme}: outline multi-pick: Shift-click range, Cmd/Ctrl-click toggle, the Group bar, Cmd/Ctrl+G, the count announced (R7)`,
    async () => {
      const { page, errors, context } = await open({
        width: 1280,
        height: 800,
        query: `fixture=mixed&theme=${theme}`,
      });
      const row = (id) => page.locator(`[data-outline-id="${id}"]`);
      await row("s-open").click();
      await row("sc-demo").click({ modifiers: ["Shift"] });
      const bar = page.locator('[data-slot="studio-outline-pickbar"]');
      await bar.waitFor();
      assert.equal(
        (
          await bar
            .locator('[data-slot="studio-outline-pick-count"]')
            .innerText()
        ).trim(),
        "3 stops picked",
      );
      assert.equal(
        await page
          .locator('[data-slot="studio-outline"]')
          .getAttribute("aria-multiselectable"),
        "true",
      );
      for (const id of ["s-open", "sc-arch", "sc-demo"])
        assert.equal(await row(id).getAttribute("aria-selected"), "true", id);
      assert.match(await status(page).innerText(), /3 stops picked/);
      // The map shows the same pick.
      assert.equal(await page.locator(".react-flow__node.selected").count(), 3);
      // Cmd/Ctrl-click drops the first; two remain.
      await row("s-open").click({ modifiers: ["ControlOrMeta"] });
      await page.waitForTimeout(150);
      assert.match(
        await bar
          .locator('[data-slot="studio-outline-pick-count"]')
          .innerText(),
        /2 stops picked/,
      );
      assert.equal(await row("s-open").getAttribute("aria-selected"), "false");
      // The bar's text is whole, not cut off, in the outline's width.
      assert.equal(
        await bar
          .locator('[data-slot="studio-outline-pick-count"]')
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
        true,
      );
      await page.waitForTimeout(300);
      await shot(page, `r2-${theme}-1280-outline-pick`);
      // The Group bar's button groups them; the outline names the section.
      await bar.locator('[data-slot="studio-outline-pick-group"]').click();
      await page.waitForTimeout(250);
      assert.equal(await text(page), GROUPED.replaceAll("se-group", "se-new"));
      await page.locator('[data-slot="studio-outline-rename"]').waitFor();
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
      assert.equal(await bar.count(), 0);
      await page.waitForTimeout(400);
      await shot(page, `r2-${theme}-1280-outline-section-children`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

await check(
  "outline keyboard pick: Shift+ArrowDown extends, Cmd/Ctrl+G groups, Escape clears a pick (R7, B2)",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    const row = (id) => page.locator(`[data-outline-id="${id}"]`);
    await row("sc-arch").click();
    await page.keyboard.press("Shift+ArrowDown");
    await page.waitForTimeout(150);
    assert.equal(
      await row("sc-demo").evaluate((el) => el === document.activeElement),
      true,
    );
    assert.match(await status(page).innerText(), /2 stops picked/);
    // Escape drops the pick and keeps the focused row selected.
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    assert.equal(
      await page.locator('[data-slot="studio-outline-pickbar"]').count(),
      0,
    );
    assert.equal(await row("sc-demo").getAttribute("aria-selected"), "true");
    assert.equal(await row("sc-arch").getAttribute("aria-selected"), "false");
    // Picked again (Shift+ArrowUp) and grouped from the keyboard.
    await page.keyboard.press("Shift+ArrowUp");
    await page.waitForTimeout(150);
    assert.equal(await row("sc-arch").getAttribute("aria-selected"), "true");
    await page.keyboard.press("ControlOrMeta+g");
    await page.waitForTimeout(250);
    assert.equal(await text(page), GROUPED.replaceAll("se-group", "se-new"));
    // A range that is not one run of stops is refused in words, nothing written.
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "phone 390 (touch): no outline hover rule applies without a hovering pointer; a tapped row leaves no band (C10)",
  async () => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${harness}?fixture=grouped&phone=1`, {
      timeout: 120_000,
    });
    await page.waitForSelector('[data-slot="studio-outline"]');
    await page.waitForTimeout(400);
    // Every rule that reaches an outline row by :hover sits under @media (hover: hover).
    const loose = await page.evaluate(() => {
      const out = [];
      const walk = (rules, gated) => {
        for (const rule of rules) {
          if (rule instanceof CSSMediaRule)
            walk(
              rule.cssRules,
              gated || /hover:\s*hover/.test(rule.conditionText),
            );
          else if (rule.cssRules?.length && !(rule instanceof CSSStyleRule))
            walk(rule.cssRules, gated);
          else if (rule instanceof CSSStyleRule) {
            // A rule for rows that are not hovered (the charts package's Gantt) paints no hover.
            const text = (rule.selectorText ?? "").replace(
              /\\?:not\\?\(\\?:hover\\?\)/g,
              "",
            );
            if (
              /:hover/.test(text) &&
              /treeitem|studio-outline/.test(text) &&
              !gated
            )
              out.push(text);
            if (rule.cssRules?.length) walk(rule.cssRules, gated);
          }
        }
      };
      for (const sheet of document.styleSheets) {
        try {
          walk(sheet.cssRules, false);
        } catch {
          // a cross-origin sheet has no rules to read
        }
      }
      return out;
    });
    assert.deepEqual(loose, []);
    const a = page.locator('[data-outline-id="s-open"]');
    const b = page.locator('[data-outline-id="s-end"]');
    const plain = await page
      .locator('[data-outline-id="sc-demo"]')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    await a.tap();
    await b.tap();
    await page.waitForTimeout(300);
    assert.equal(
      await a.evaluate((el) => getComputedStyle(el).backgroundColor),
      plain,
      "the first tapped row has no band left",
    );
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        ([t, name]) => {
          document.documentElement.dataset.theme = name;
          document.documentElement.dataset.colorScheme = t;
        },
        [theme, THEME_NAMES[theme]],
      );
      await page.waitForTimeout(200);
      await shot(page, `r2-${theme}-390-outline-section-children`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "phone 390: the outline's numbers share one column and a section's scenes indent under its title, as at 1280",
  async () => {
    const measure = async (page) =>
      page.evaluate(() => {
        const row = (id) => {
          const el = document.querySelector(`[data-outline-id="${id}"]`);
          const label = el.querySelector('[data-slot="studio-outline-label"]');
          const number = label.querySelector(".tabular-nums");
          const glyph = label.querySelector("svg");
          const title = glyph.nextElementSibling;
          return {
            number: number?.getBoundingClientRect().right ?? null,
            glyph: glyph.getBoundingClientRect().left,
            title: title.getBoundingClientRect().left,
          };
        };
        return {
          open: row("s-open"),
          section: row("se-group"),
          child: row("sc-arch"),
          end: row("s-end"),
        };
      });
    const assertColumns = (m, where) => {
      const tag = `${where} ${JSON.stringify(m)}`;
      for (const id of ["section", "end"])
        assert.ok(
          Math.abs(m[id].number - m.open.number) <= 1,
          `${id}'s number in the stops' column: ${tag}`,
        );
      assert.ok(
        m.child.glyph >= m.section.glyph + 8,
        `a section's scene's icon indents right of the section's: ${tag}`,
      );
    };
    const desk = await open({ query: "fixture=grouped" });
    const wide = await measure(desk.page);
    assertColumns(wide, "1280");
    await desk.context.close();
    const { page, errors, context } = await open({
      width: 390,
      height: 844,
      query: "fixture=grouped&phone=1",
    });
    const narrow = await measure(page);
    assertColumns(narrow, "390");
    // The phone keeps the desk's columns: the same steps from the stop number to each icon.
    for (const id of ["section", "child", "end"])
      assert.ok(
        Math.abs(
          narrow[id].glyph -
            narrow.open.number -
            (wide[id].glyph - wide.open.number),
        ) <= 1,
        `${id}'s icon steps as at 1280: ${JSON.stringify({ wide, narrow })}`,
      );
    assert.ok(
      (await page.evaluate(() => document.documentElement.scrollWidth)) <= 390,
      "no sideways scroll",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a two-member stack's miniatures fill its picture band, as three do",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=grouped" });
    const band = await page
      .locator(
        '[data-slot="studio-section-card"][data-section-id="se-group"] [data-slot="studio-miniatures"]',
      )
      .evaluate((ul) => {
        const box = ul.getBoundingClientRect();
        const s = getComputedStyle(ul);
        const inner =
          box.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
        const tiles = [...ul.children].map((li) => li.getBoundingClientRect());
        return {
          tiles: tiles.length,
          filled:
            (Math.max(...tiles.map((r) => r.right)) -
              Math.min(...tiles.map((r) => r.left))) /
            inner,
        };
      });
    assert.equal(band.tiles, 2);
    assert.ok(band.filled >= 0.98, `the tiles fill ${band.filled} of the band`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// The review set at 1280 and 390 (ATLAS_STORY_GROUPS_SHOTS): the Group button over picked cards,
// the open frame's header, the rename field, the collapsed stack and the frame in each theme.
if (shots)
  for (const theme of ["light", "dark"])
    await check(`${theme}: review shots at 1280 and 390`, async () => {
      const { page, context } = await open({
        width: 1280,
        height: 800,
        query: `fixture=mixed&theme=${theme}`,
      });
      await pickTwo(page, "sc-arch", "sc-demo");
      await page.locator('[data-slot="studio-group"]').waitFor();
      await page.waitForTimeout(400);
      await shot(page, `r2-${theme}-1280-group-button`);
      await page.locator('[data-slot="studio-group"]').click();
      await page.locator('[data-slot="studio-section-rename"]').waitFor();
      await page.waitForTimeout(600);
      await shot(page, `r2-${theme}-1280-rename-field`);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(400);
      await shot(page, `r2-${theme}-1280-frame-header`);
      await frame(page, "se-new")
        .locator('[data-slot="studio-section-collapse"]')
        .click();
      await page.waitForTimeout(900);
      await shot(page, `r2-${theme}-1280-collapsed-stack`);
      await context.close();
      const phone = await open({
        width: 390,
        height: 844,
        query: `fixture=grouped&theme=${theme}&phone=1`,
      });
      const tab = phone.page.getByRole("tab", { name: "Map" });
      if (await tab.count()) {
        await tab.click();
        await phone.page.waitForTimeout(700);
        await shot(phone.page, `r2-${theme}-390-map`);
      }
      await phone.context.close();
    });

// Critic r13, finding 1: a scene dropped from an outline pick stayed the selection, its card ringed
// on the map while its row and the pick said otherwise.
for (const theme of ["light", "dark"])
  await check(
    `${theme}: a scene Cmd-clicked out of an outline pick leaves the map's selection with its row`,
    async () => {
      const { page, errors, context } = await open({
        width: 1280,
        height: 800,
        query: `fixture=mixed&theme=${theme}`,
      });
      const row = (id) => page.locator(`[data-outline-id="${id}"]`);
      const ringed = () =>
        page.evaluate(() =>
          [...document.querySelectorAll(".react-flow__node.selected")]
            .map((card) => card.dataset.id)
            .sort(),
        );
      await row("s-open").click();
      await row("sc-demo").click({ modifiers: ["Shift"] });
      await page.locator('[data-slot="studio-outline-pickbar"]').waitFor();
      assert.deepEqual(await ringed(), ["s-open", "sc-arch", "sc-demo"]);
      await row("s-open").click({ modifiers: ["ControlOrMeta"] });
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.deepEqual(await ringed(), ["sc-arch", "sc-demo"]);
      assert.equal(await row("s-open").getAttribute("aria-selected"), "false");
      // Put back, it is the selection again; the last of a pick dropped hands it to the other.
      await row("s-open").click({ modifiers: ["ControlOrMeta"] });
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.deepEqual(await ringed(), ["s-open", "sc-arch", "sc-demo"]);
      await row("sc-demo").click({ modifiers: ["ControlOrMeta"] });
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.deepEqual(await ringed(), ["s-open", "sc-arch"]);
      await shot(page, `r14-${theme}-outline-pick-dropped`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Critic r13, finding 3: the held key's stop sat on Undo and Redo only. On the control a stale history
// falls back to, the repeats ran it; and a pointer's handover left the stop armed for a later key.
await check(
  "Enter held through a stale history stops at the control focus falls back to",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await moved(page, "sc-demo");
    await page.locator(UNDO).focus();
    await page.evaluate(() =>
      window.harness.source(`${window.harness.text()}\n# edited elsewhere\n`),
    );
    await page.waitForTimeout(FOCUS_SETTLED);
    const toggle = page.locator('[data-slot="studio-panel-toggle"]');
    const open_ = () => toggle.getAttribute("aria-pressed");
    const before = await open_();
    assert.ok(before, "the toggle says its state");
    const seen = [];
    for (let down = 0; down < 6; down += 1) {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(80);
      seen.push(await open_());
    }
    await page.keyboard.up("Enter");
    assert.deepEqual(seen, Array(6).fill(before), "the panel through the hold");
    assert.equal(
      await toggle.evaluate((el) => document.activeElement === el),
      true,
    );
    // The control still works: a fresh press is the person's.
    await page.keyboard.press("Enter");
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.notEqual(await open_(), before, "a fresh Enter on it");
    assert.deepEqual(errors, []);
    await context.close();
  },
);
await check(
  "a Tab held through Redo after a pointer's Undo handed focus to it runs on: the stop is Enter's, for that press",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await moved(page, "sc-demo");
    await page.locator(UNDO).click();
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.equal(
      await page.locator(REDO).evaluate((el) => document.activeElement === el),
      true,
      "the pointer's Undo handed focus on",
    );
    await page.locator('[data-slot="studio-outline-toggle"]').focus();
    const seen = [];
    for (let down = 0; down < 3; down += 1) {
      await page.keyboard.down("Tab");
      await page.waitForTimeout(40);
      seen.push(
        await page.evaluate(() =>
          document.activeElement.getAttribute("data-slot"),
        ),
      );
    }
    await page.keyboard.up("Tab");
    assert.deepEqual(seen.slice(0, 2), ["studio-redo", "studio-panel-toggle"]);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

const focusRing = (page) =>
  page.evaluate(() => document.activeElement.matches(":focus-visible"));
// Critic r13, finding 4: Shift on a port the pointer focused took focus again to drop the ring, and
// that opened its tooltip.
for (const theme of ["light", "dark"])
  await check(
    `${theme}: Shift on the port the pointer focused opens no tooltip, and a card's Shift stays ringless`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      await node(page, "sc-demo").click({ position: { x: 60, y: 14 } });
      await page.locator(PORT("sc-demo", "right")).click({ force: true });
      await page.mouse.move(2, 2);
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await tooltips(page), 0, "its tooltip closed");
      for (let press = 0; press < 2; press += 1) {
        await page.keyboard.press("Shift");
        await page.waitForTimeout(FOCUS_SETTLED);
        assert.equal(await tooltips(page), 0, `Shift ${press + 1}`);
      }
      assert.equal(
        await page.evaluate(
          (port) => document.activeElement === document.querySelector(port),
          PORT("sc-demo", "right"),
        ),
        true,
        "the port keeps focus",
      );
      assert.equal(await focusRing(page), true, "the port shows its ring now");
      await node(page, "sc-arch").click({ position: { x: 60, y: 14 } });
      await page.mouse.move(2, 2);
      await page.keyboard.press("Shift");
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await cardRings(page), 0, "a card's Shift");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Critic r13, finding 5: Escape in the frame's name field left React Flow's no-key mark on the frame.
await check(
  "Escape in a section's name field leaves no mark on its frame",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await pickTwo(page, "sc-arch", "sc-demo");
    await page.locator('[data-slot="studio-group"]').click();
    await page.locator('[data-slot="studio-section-rename"]').waitFor();
    await page.waitForTimeout(FOCUS_SETTLED);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(FOCUS_SETTLED);
    assert.equal(
      await page.locator('[data-slot="studio-section-rename"]').count(),
      0,
    );
    assert.equal(await page.locator(".react-flow__node.nokey").count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Critic r13, finding 6: what held focus when Undo took the section mid-way showed a key nothing, and
// a later Redo pulled focus off it.
for (const theme of ["light", "dark"])
  for (const route of ["pointer", "keyboard"])
    await check(
      `${theme}: Undo taking the section during a ${route} collapse: a card outside it holds focus, ${route === "keyboard" ? "with" : "without"} a ring, and a later Redo leaves it there`,
      async () => {
        const ring = route === "keyboard";
        const { page, errors, context } = await open({
          query: `fixture=mixed&theme=${theme}`,
        });
        const start = await text(page);
        await pickTwo(page, "sc-arch", "sc-demo");
        await page.locator('[data-slot="studio-group"]').click();
        await frame(page, "se-new").waitFor();
        await page.keyboard.press("Escape");
        await page.waitForTimeout(HANDOVER_SETTLED);
        const collapse = frame(page, "se-new").locator(
          '[data-slot="studio-section-collapse"]',
        );
        await page.locator(MAP_SURFACE).focus();
        if (ring) {
          await collapse.focus();
          await page.keyboard.press("Enter");
        } else await collapse.click();
        await page.keyboard.press("ControlOrMeta+z");
        await page.mouse.move(2, 2);
        await page.waitForTimeout(HANDOVER_SETTLED);
        assert.equal(await text(page), start, "Undo took the section away");
        const holds = await page.evaluate(() => {
          const at = document.activeElement;
          return {
            card: at.matches(".react-flow__node[tabindex]"),
            ring: at.matches(":focus-visible"),
            id: at.dataset.id,
          };
        });
        assert.equal(holds.card, true, "a card holds focus");
        assert.ok(!["sc-arch", "sc-demo"].includes(holds.id), holds.id);
        assert.equal(holds.ring, ring, "its ring");
        await page.keyboard.press("ControlOrMeta+Shift+z");
        await page.waitForTimeout(HANDOVER_SETTLED);
        assert.notEqual(await text(page), start, "Cmd+Shift+Z from the card");
        assert.equal(
          await page.evaluate(() => document.activeElement.dataset.id),
          holds.id,
          "the Redo left focus where it stands",
        );
        assert.deepEqual(errors, []);
        await context.close();
      },
    );

// The other side of that hold: with the section still standing, the motion is what keeps both
// controls away, and the hand waits for the one it brings. On an expand run back, the stack comes
// back hidden for a moment. Focus is dropped by hand here, as the gap is a matter of frames.
for (const theme of ["light", "dark"])
  await check(
    `${theme}: focus falling while an expand runs back waits on the map, then goes to Expand with a key's ring`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=grouped&theme=${theme}`,
      });
      await page.locator(MAP_SURFACE).focus();
      await page.locator(EXPAND_BUTTON).click();
      await frame(page, "se-group").waitFor();
      assert.equal(
        await page.locator(".studio-stack-leaving").count(),
        1,
        "the expand is still on its way",
      );
      const expandReady = await page.evaluate((collapse) => {
        const button = document.querySelector(collapse);
        button.focus();
        button.click();
        document.activeElement.blur();
        return (
          document.querySelector(
            '.react-flow__node:not([inert], [aria-hidden="true"]) [data-slot="studio-section-expand"]',
          ) !== null
        );
      }, COLLAPSE_BUTTON);
      assert.equal(
        expandReady,
        false,
        "focus fell before Expand could take it",
      );
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.deepEqual(await focusNow(page, EXPAND_BUTTON), {
        kept: true,
        ring: true,
        inStudio: true,
      });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Critic r13, finding 8: what Group makes is what the person looks for, and at 1280 it could stand
// past the map's edge. The camera moves as a handed-over control's does: the least it takes.
const frameInMap = (page, id) =>
  page.evaluate(
    ([id, map]) => {
      const pane = document.querySelector(map).getBoundingClientRect();
      const box = document
        .querySelector(
          `[data-slot="studio-section-frame"][data-section-id="${id}"]`,
        )
        .getBoundingClientRect();
      return (
        box.left >= pane.left &&
        box.top >= pane.top &&
        box.right <= pane.right &&
        box.bottom <= pane.bottom
      );
    },
    [id, MAP_SURFACE],
  );
const groupBy = async (page, way) => {
  if (way === "map") {
    await pickTwo(page, "sc-arch", "sc-demo");
    await page.locator('[data-slot="studio-group"]').click();
    return;
  }
  await page.locator('[data-outline-id="sc-arch"]').click();
  await page
    .locator('[data-outline-id="sc-demo"]')
    .click({ modifiers: ["Shift"] });
  await page.locator('[data-slot="studio-outline-pick-group"]').click();
};
for (const theme of ["light", "dark"])
  for (const way of ["map", "outline"])
    await check(
      `${theme}: at 1280, Group from the ${way} brings its whole new frame into view, keeping the zoom`,
      async () => {
        const { page, errors, context } = await open({
          width: 1280,
          height: 800,
          query: `fixture=mixed&theme=${theme}`,
        });
        const before = await camera(page);
        await groupBy(page, way);
        await page.waitForTimeout(HANDOVER_SETTLED);
        assert.equal(
          await frameInMap(page, "se-new"),
          true,
          "the frame shows whole",
        );
        const after = await camera(page);
        const zoom = (at) => at.match(/scale\(([\d.]+)\)/)[1];
        assert.notEqual(after, before, "the camera moved");
        assert.equal(zoom(after), zoom(before), "the zoom kept");
        await shot(page, `r14-${theme}-1280-group-${way}`);
        assert.deepEqual(errors, []);
        await context.close();
      },
    );
await check(
  "reduced motion: Group brings the new frame into view at once",
  async () => {
    const { page, errors, context } = await open({
      width: 1280,
      height: 800,
      query: "fixture=mixed",
      reducedMotion: "reduce",
    });
    await cameraFrames(page);
    await groupBy(page, "map");
    await frame(page, "se-new").waitFor();
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await frameInMap(page, "se-new"), true);
    const seen = await cameraSeen(page);
    assert.equal(seen.length, 2, `the camera's places: ${seen.join(" > ")}`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);
await check(
  "Group with its frame already in view leaves the camera, and a later change does not bring it back",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    const before = await camera(page);
    await groupBy(page, "map");
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.deepEqual(await camera(page), before, "1440 has room for it");
    assert.deepEqual(errors, []);
    await context.close();
    const narrow = await open({
      width: 1280,
      height: 800,
      query: "fixture=mixed",
    });
    await groupBy(narrow.page, "map");
    await narrow.page.waitForTimeout(HANDOVER_SETTLED);
    await narrow.page.keyboard.press("Escape");
    await narrow.page.waitForTimeout(FOCUS_SETTLED);
    // Panned away by hand, a later change to the document leaves the camera there.
    const ground = await groundOf(narrow.page);
    await narrow.page.mouse.move(ground.x, ground.y);
    await narrow.page.mouse.down();
    await narrow.page.mouse.move(ground.x - 500, ground.y - 40, { steps: 5 });
    await narrow.page.mouse.up();
    await narrow.page.waitForTimeout(HANDOVER_SETTLED);
    const panned = await camera(narrow.page);
    await narrow.page.evaluate(() =>
      window.harness.source(`${window.harness.text()}
# edited elsewhere
`),
    );
    await narrow.page.waitForTimeout(HANDOVER_SETTLED);
    assert.deepEqual(await camera(narrow.page), panned);
    assert.deepEqual(narrow.errors, []);
    await narrow.context.close();
  },
);
// Critic r13, finding 8: the phone's tabs gave their icons Lucide's default size and no gap; the tab
// component leaves both to whoever puts an icon in it.
for (const theme of ["light", "dark"])
  await check(
    `${theme}, 390: the tabs' icons are a glyph's size, clear of their words`,
    async () => {
      const { page, errors, context } = await open({
        width: 390,
        height: 844,
        query: `fixture=grouped&theme=${theme}&phone=1`,
      });
      const tabs = await page.evaluate(() =>
        [...document.querySelectorAll('[data-slot="studio-phone-tab"]')].map(
          (tab) => {
            const icon = tab.querySelector("svg").getBoundingClientRect();
            const range = document.createRange();
            range.selectNode(
              [...tab.childNodes].find((child) => child.nodeType === 3),
            );
            const words = range.getBoundingClientRect();
            const box = tab.getBoundingClientRect();
            return {
              icon: icon.width,
              gap: words.left - icon.right,
              fits: words.right <= box.right,
            };
          },
        ),
      );
      assert.equal(tabs.length, 2);
      for (const tab of tabs)
        assert.deepEqual(tab, { icon: 16, gap: 8, fits: true });
      await shot(page, `r14-${theme}-390-tabs`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Round 15: Undo or Redo taking what holds focus, with no press under way, hands focus to the nearest
// thing standing. Every route here ends on a key, so each draws a ring, in both themes.
const holderOf = (page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return {
      id: at.getAttribute("data-id"),
      ring: at.matches(":focus-visible"),
    };
  });
const groupedAndNamed = async (page) => {
  await pickTwo(page, "sc-arch", "sc-demo");
  await page.locator('[data-slot="studio-group"]').click();
  await frame(page, "se-new").waitFor();
  await page.waitForTimeout(FOCUS_SETTLED);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(HANDOVER_SETTLED);
};
const collapseByKey = async (page) => {
  await frame(page, "se-new")
    .locator('[data-slot="studio-section-collapse"]')
    .focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(HANDOVER_SETTLED);
};
for (const theme of ["light", "dark"]) {
  await check(
    `${theme}: Cmd+Z on a new frame's menu hands focus to the first card it held, with a ring`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      await groupedAndNamed(page);
      assert.equal(
        await page.evaluate(() =>
          document.activeElement.getAttribute("data-slot"),
        ),
        "studio-section-menu",
        "the route starts on the frame's menu",
      );
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(await text(page), MIXED, "Undo took the section");
      assert.deepEqual(await holderOf(page), { id: "sc-arch", ring: true });
      await shot(page, `r15-${theme}-undo-frame-menu`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
  await check(
    `${theme}: Cmd+Z on a focused Expand hands focus to the first card it held, with a ring`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      await groupedAndNamed(page);
      await collapseByKey(page);
      assert.equal(
        await page.evaluate(() =>
          document.activeElement.getAttribute("data-slot"),
        ),
        "studio-section-expand",
        "the route starts on Expand",
      );
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(await text(page), MIXED, "Undo took the section");
      assert.deepEqual(await holderOf(page), { id: "sc-arch", ring: true });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
  await check(
    `${theme}: Redo folding a focused card into its collapsed section hands focus to the section, with a ring`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      await groupedAndNamed(page);
      await collapseByKey(page);
      await page.locator(MAP_SURFACE).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      await node(page, "sc-arch").focus();
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.notEqual(await text(page), MIXED, "Redo brought the section back");
      assert.equal(await node(page, "sc-arch").count(), 0, "the card folded");
      assert.deepEqual(await holderOf(page), { id: "se-new", ring: true });
      await shot(page, `r15-${theme}-redo-folds-card`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}
// A name field closing is not Undo: it hands focus on itself, and a card passed on the way would keep
// the map's Tab stop.
await check(
  "Enter in a new frame's name field passes no card on its way back to the frame",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await pickTwo(page, "sc-arch", "sc-demo");
    await page.locator('[data-slot="studio-group"]').click();
    await page.locator('[data-slot="studio-section-rename"]').waitFor();
    await page.waitForTimeout(FOCUS_SETTLED);
    await page.evaluate(() => {
      window.__landed = [];
      document.addEventListener("focusin", ({ target }) =>
        window.__landed.push(
          target.getAttribute("data-slot") ?? target.getAttribute("data-id"),
        ),
      );
    });
    await page.keyboard.type("Named");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.deepEqual(await page.evaluate(() => window.__landed), [
      "studio-section-menu",
    ]);
    assert.deepEqual(errors, []);
    await context.close();
  },
);
// `click()` from script: a Safari press leaves focus on the card, where Chromium's moves it to the
// button, so this is the pointer's route that can reach here.
await check(
  "Undo taking a pointer's Expand, with no key since: the first card holds focus, ringless, and the camera stays",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await groupedAndNamed(page);
    await frame(page, "se-new")
      .locator('[data-slot="studio-section-collapse"]')
      .click();
    await page.waitForTimeout(HANDOVER_SETTLED);
    const before = await camera(page);
    await page.evaluate(() =>
      document.querySelector('[data-slot="studio-undo"]').click(),
    );
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await text(page), MIXED, "Undo took the section");
    assert.deepEqual(await holderOf(page), { id: "sc-arch", ring: false });
    assert.equal(await camera(page), before);
    assert.deepEqual(errors, []);
    await context.close();
  },
);
await check(
  "Undo leaving what holds focus standing leaves focus there",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await groupedAndNamed(page);
    await node(page, "s-open").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await text(page), MIXED, "Undo took the section");
    assert.equal((await holderOf(page)).id, "s-open");
    // Left by the person since, it stays left: the Undo was not what took it.
    await page.evaluate(() => document.activeElement.blur());
    await page.evaluate(() =>
      window.harness.source(`${window.harness.text()}
# edited elsewhere
`),
    );
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(
      await page.evaluate(() => document.activeElement.tagName),
      "BODY",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Round 16 (critic r14, finding 1): the message's own Undo took the frame while focus stood on the
// message's button, and the button left a moment later, so focus fell to the page and Redo had no
// way in. The tests wait past the message's removal, which could undo the handover.
const messageUndo = (page) =>
  toastWith(page, "Grouped 2 stops").getByRole("button", { name: "Undo" });
const backAndForth = async (page, ring, still) => {
  await page.waitForTimeout(HANDOVER_SETTLED);
  assert.equal(await text(page), MIXED, "Undo took the section");
  assert.equal(await page.locator("[data-sonner-toast]").count(), 0, "gone");
  assert.deepEqual(await holderOf(page), { id: "sc-arch", ring });
  await shot(page, still);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.waitForTimeout(HANDOVER_SETTLED);
  assert.equal(await frame(page, "se-new").count(), 1, "Redo brought it back");
};
for (const theme of ["light", "dark"]) {
  await check(
    `${theme}: the message's Undo by pointer hands focus to the first card it held, ringless, and Redo brings the section back`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      await groupedAndNamed(page);
      await messageUndo(page).click();
      await backAndForth(page, false, `r16-${theme}-message-undo-pointer`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
  await check(
    `${theme}: the message's Undo by key hands focus to the first card it held, with a ring, and Redo brings the section back`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      await groupedAndNamed(page);
      // The message's own way in: its hotkey, then Tab to the message and on to its one control.
      await page.keyboard.press("Alt+KeyT");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      assert.equal(
        await page.evaluate(() => document.activeElement.textContent),
        "Undo",
        "the route reaches the message's Undo",
      );
      await page.keyboard.press("Enter");
      await backAndForth(page, true, `r16-${theme}-message-undo-key`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

// Round 16 (critic r14, finding 2): Undo taking a card with no section, or a line, sent focus to the
// map's first card however far off, with no pan.
const inPane = (page) =>
  page.evaluate((map) => {
    const pane = document.querySelector(map).getBoundingClientRect();
    const box = document.activeElement.getBoundingClientRect();
    return (
      box.left >= pane.left &&
      box.top >= pane.top &&
      box.right <= pane.right &&
      box.bottom <= pane.bottom
    );
  }, MAP_SURFACE);
const overZoomControls = (page) =>
  page.evaluate(() => {
    const at = document.activeElement.getBoundingClientRect();
    const controls = document
      .querySelector('[data-slot="zoom-controls"]')
      .getBoundingClientRect();
    return !(
      at.right <= controls.left ||
      at.left >= controls.right ||
      at.bottom <= controls.top ||
      at.top >= controls.bottom
    );
  });
const addedAfter = async (page, id) => {
  await node(page, id).locator('[data-slot="studio-card-add-after"]').click();
  await page.waitForTimeout(HANDOVER_SETTLED);
  assert.equal(
    await page.evaluate(() => document.activeElement.dataset.id),
    "s-new",
    "the route starts on the new card",
  );
};
for (const theme of ["light", "dark"]) {
  await check(
    `${theme}, 1000: Undo taking a scene with no section at the map's far end hands focus to the card before it, in view`,
    async () => {
      const { page, errors, context } = await open({
        width: 1000,
        height: 700,
        query: `fixture=mixed&theme=${theme}`,
      });
      const ground = await groundOf(page);
      await page.mouse.move(ground.x, ground.y);
      await page.mouse.down();
      await page.mouse.move(ground.x - 900, ground.y, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(FOCUS_SETTLED);
      await addedAfter(page, "s-end");
      assert.equal(await inPane(page), true, "the new card shows");
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(await text(page), MIXED, "Undo took the scene");
      assert.deepEqual(await holderOf(page), { id: "s-end", ring: true });
      assert.equal(await inPane(page), true, "the ring is in view");
      await shot(page, `r16-${theme}-1000-plain-card-undo`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
  await check(
    `${theme}: Undo taking a focused line hands focus to the card nearest it, in view, with a ring`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      await node(page, "sc-detail").click({ position: { x: 60, y: 14 } });
      const port = await page.locator(PORT("sc-detail", "right")).boundingBox();
      const target = await node(page, "sc-demo").boundingBox();
      await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        target.x + target.width / 2,
        target.y + target.height / 2,
        { steps: 12 },
      );
      await page.waitForTimeout(100);
      await page.mouse.up();
      // DG-365 (RS-32 D6): the line is made at once; no Confirm waits.
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(
        await page.locator('[data-slot="studio-pending"]').count(),
        0,
      );
      const linked = await page
        .locator(".react-flow__edge")
        .evaluateAll((lines) =>
          lines
            .map((line) => line.dataset.id)
            .filter(
              (id) =>
                ![
                  "cn-arch",
                  "cn-demo",
                  "cn-detail",
                  "cn-end",
                  "cn-short",
                ].includes(id),
            ),
        );
      assert.equal(linked.length, 1, `the new line: ${linked}`);
      await page.locator(`.react-flow__edge[data-id="${linked[0]}"]`).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(await text(page), MIXED, "Undo took the line");
      const holder = await holderOf(page);
      console.log(`# ${theme}, the line's neighbour: ${holder.id}`);
      assert.deepEqual(holder, { id: "sc-demo", ring: true });
      assert.equal(await inPane(page), true, "the ring is in view");
      await shot(page, `r16-${theme}-line-undo`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}
for (const theme of ["light", "dark"])
  await check(
    `${theme}: the nearest card is told on the map, whatever the camera did after focus came`,
    async () => {
      const { page, errors, context } = await open({
        width: 1000,
        height: 700,
        query: `fixture=mixed&theme=${theme}`,
      });
      await addedAfter(page, "s-open");
      // The wheel moves the camera and leaves focus where it is.
      const pane = await page.locator(MAP_SURFACE).boundingBox();
      await page.mouse.move(pane.x + 20, pane.y + 20);
      for (let turn = 0; turn < 6; turn += 1) await page.mouse.wheel(0, -400);
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(
        await page.evaluate(() => document.activeElement.dataset.id),
        "s-new",
        "the wheel left focus on the new card",
      );
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(await text(page), MIXED, "Undo took the scene");
      assert.deepEqual(await holderOf(page), { id: "sc-arch", ring: true });
      assert.equal(await inPane(page), true, "it stands inside the pane");
      assert.equal(
        await overZoomControls(page),
        false,
        "it stands clear of the zoom controls",
      );
      await shot(page, `r18-zoom-in-undo-${theme}`);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// The same route with the camera as the new card left it.
await check(
  "the nearest card told at the camera's own zoom stands inside the pane",
  async () => {
    const { page, errors, context } = await open({
      width: 1000,
      height: 700,
      query: "fixture=mixed",
    });
    await addedAfter(page, "s-open");
    const before = await camera(page);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await text(page), MIXED, "Undo took the scene");
    assert.deepEqual(await holderOf(page), { id: "sc-arch", ring: true });
    assert.equal(await inPane(page), true, "it stands inside the pane");
    assert.equal(await camera(page), before, "the card in view left no pan");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Round 18 (critic r16): focus lands on a card before it has moved, so what it noted there is a
// card's pitch from where that card comes to rest, and the next Undo measures from it.
await check(
  "the nearest card told by a second Undo is told from where the first left focus",
  async () => {
    const { page, errors, context } = await open({
      width: 1000,
      height: 700,
      query: "fixture=mixed",
    });
    const addAfter = node(page, "s-open").locator(
      '[data-slot="studio-card-add-after"]',
    );
    await addAfter.click();
    await page.waitForTimeout(HANDOVER_SETTLED);
    await addAfter.click();
    await page.waitForTimeout(HANDOVER_SETTLED);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(HANDOVER_SETTLED);
    console.log(`# after the first Undo: ${(await holderOf(page)).id}`);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await text(page), MIXED, "both Undos took their scene");
    assert.deepEqual(await holderOf(page), { id: "sc-arch", ring: true });
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Round 19 (critic r17): a card that already holds focus and glides takes no focus event, so what it
// noted before the glide is a card's pitch from where it comes to rest.
for (const theme of ["light", "dark"])
  await check(
    `${theme}: the nearest card told after a focused card glided is told from where it came to rest`,
    async () => {
      const { page, errors, context } = await open({
        width: 1000,
        height: 700,
        query: `fixture=mixed&theme=${theme}`,
      });
      const addAfter = node(page, "s-open").locator(
        '[data-slot="studio-card-add-after"]',
      );
      await addAfter.click();
      await page.waitForTimeout(HANDOVER_SETTLED);
      await addAfter.click();
      await page.waitForTimeout(HANDOVER_SETTLED);
      // A selected card's arrow keys move it: Escape first, so they move the focus, over its line.
      await page.keyboard.press("Escape");
      await page.waitForTimeout(HANDOVER_SETTLED);
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.deepEqual(await holderOf(page), { id: "cn-new-2", ring: true });
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.deepEqual(await holderOf(page), { id: "s-new", ring: true });
      assert.equal(
        await page.locator(".react-flow__node.selected").count(),
        0,
        "nothing is selected",
      );
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.deepEqual(await holderOf(page), { id: "s-new", ring: true });
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(await text(page), MIXED, "both Undos took their scene");
      assert.deepEqual(await holderOf(page), { id: "sc-arch", ring: true });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Round 20 (critic r18): a port goes with its card when that card glides, and what the port noted
// before the glide is as stale as the card's own place was.
const onPort = (page, id, side) =>
  page.evaluate(
    (port) => document.activeElement === document.querySelector(port),
    PORT(id, side),
  );
for (const theme of ["light", "dark"])
  await check(
    `${theme}: the nearest card told after a port's card glided is told from where the card came to rest`,
    async () => {
      const { page, errors, context } = await open({
        width: 1000,
        height: 700,
        query: `fixture=mixed&theme=${theme}`,
      });
      const addAfter = node(page, "s-open").locator(
        '[data-slot="studio-card-add-after"]',
      );
      await addAfter.click();
      await page.waitForTimeout(HANDOVER_SETTLED);
      await addAfter.click();
      await page.waitForTimeout(HANDOVER_SETTLED);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(HANDOVER_SETTLED);
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.deepEqual(await holderOf(page), { id: "cn-new-2", ring: true });
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.deepEqual(await holderOf(page), { id: "s-new", ring: true });
      await page.keyboard.press("Enter");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(await selected(page, "s-new"), true, "Enter selects it");
      await page.keyboard.press("Tab");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(
        await onPort(page, "s-new", "right"),
        true,
        "Tab reaches its right port",
      );
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(
        await onPort(page, "s-new", "right"),
        true,
        "the first Undo leaves focus on the port",
      );
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(await text(page), MIXED, "both Undos took their scene");
      assert.deepEqual(await holderOf(page), { id: "sc-arch", ring: true });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// The same for a line: it goes with its cards, and an SVG group is no HTML element. It stands halfway
// between them, here exactly halfway between sc-arch and sc-demo, and the card it touched wins that.
for (const theme of ["light", "dark"])
  await check(
    `${theme}: the nearest card told after a line's cards glided is told from where the line came to rest`,
    async () => {
      const { page, errors, context } = await open({
        width: 1000,
        height: 700,
        query: `fixture=mixed&theme=${theme}`,
      });
      const addAfter = node(page, "s-open").locator(
        '[data-slot="studio-card-add-after"]',
      );
      await addAfter.click();
      await page.waitForTimeout(HANDOVER_SETTLED);
      await addAfter.click();
      await page.waitForTimeout(HANDOVER_SETTLED);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(HANDOVER_SETTLED);
      for (const id of ["cn-new-2", "s-new", "cn-new"]) {
        await page.keyboard.press("ArrowRight");
        await page.waitForTimeout(HANDOVER_SETTLED);
        assert.deepEqual(await holderOf(page), { id, ring: true });
      }
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.deepEqual(await holderOf(page), { id: "cn-new", ring: true });
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(await text(page), MIXED, "both Undos took their scene");
      assert.deepEqual(await holderOf(page), { id: "sc-arch", ring: true });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Round 17 (critic r15): the box was measured from the window and the camera from the pane, an error
// of the pane's offset over the zoom: too small to flip anything zoomed in, enough zoomed far out.
// With that gone, these two rest on where the cards will stand: at the pick sc-arch has not closed
// the gap yet, and it ties s-open to within 0.0006 of a unit.
await check(
  "the nearest card is told on the map after the wheel zooms far out",
  async () => {
    const { page, errors, context } = await open({
      width: 1000,
      height: 700,
      query: "fixture=mixed",
    });
    await addedAfter(page, "s-open");
    const pane = await page.locator(MAP_SURFACE).boundingBox();
    await page.mouse.move(pane.x + 20, pane.y + 20);
    for (let turn = 0; turn < 6; turn += 1) await page.mouse.wheel(0, 400);
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(
      await page.evaluate(() => document.activeElement.dataset.id),
      "s-new",
      "the wheel left focus on the new card",
    );
    const zoom = Number((await camera(page)).match(/scale\(([^)]+)\)/)[1]);
    assert.ok(zoom < 0.45, `the camera's scale: ${zoom}`);
    const origin = await page.evaluate((map) => {
      const surface = document.querySelector(map);
      const viewport = surface.querySelector(".react-flow__viewport");
      const place = surface.getBoundingClientRect();
      const moved = viewport.getBoundingClientRect();
      const { e, f } = new DOMMatrix(viewport.style.transform);
      return {
        map: [place.left, place.top],
        camera: [moved.left - e, moved.top - f],
      };
    }, MAP_SURFACE);
    console.log(`# scale ${zoom}, ${JSON.stringify(origin)}`);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await text(page), MIXED, "Undo took the scene");
    assert.deepEqual(await holderOf(page), { id: "sc-arch", ring: true });
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Round 15: a phone's map opens with its tab, after a Group made on the outline: it ended past the
// pane (408 to 1075 of 390). It comes into view once, as the desktop's frame does.
const groupOnPhone = async (page) => {
  const row = page.locator('[data-outline-id="sc-arch"]');
  await row.click();
  await row.locator('[data-slot="studio-outline-more"]').click();
  await page
    .locator('[data-slot="studio-outline-actions"] [data-action="group"]')
    .click();
  await page.waitForTimeout(FOCUS_SETTLED);
  await page.keyboard.press("Escape");
};
const mapTab = async (page) => {
  await page.getByRole("tab", { name: "Map" }).click();
  await page.locator(MAP_SURFACE).waitFor();
};
const phoneFrameLeft = (page) =>
  page.evaluate((map) => {
    const pane = document.querySelector(map).getBoundingClientRect();
    const box = document
      .querySelector('[data-slot="studio-section-frame"]')
      .getBoundingClientRect();
    return { left: box.left - pane.left, right: box.right - pane.left };
  }, MAP_SURFACE);
for (const theme of ["light", "dark"])
  await check(
    `${theme}, 390: the Map tab opens onto a frame just made, once`,
    async () => {
      const { page, errors, context } = await open({
        width: 390,
        height: 844,
        query: `fixture=mixed&theme=${theme}&phone=1`,
      });
      await groupOnPhone(page);
      await mapTab(page);
      await page.waitForTimeout(HANDOVER_SETTLED);
      const shown = await phoneFrameLeft(page);
      assert.equal(
        Math.round(shown.left),
        16,
        "wider than the pane, its start shows",
      );
      await shot(page, `r15-${theme}-390-map-tab-frame`);
      // Moved by hand, it stays moved when the tab comes back.
      const ground = await groundOf(page);
      await page.mouse.move(ground.x, ground.y);
      await page.mouse.down();
      await page.mouse.move(ground.x + 60, ground.y + 30, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(HANDOVER_SETTLED);
      const moved = await camera(page);
      await page.getByRole("tab", { name: "Outline" }).click();
      await page.waitForTimeout(FOCUS_SETTLED);
      await mapTab(page);
      await page.waitForTimeout(HANDOVER_SETTLED);
      assert.equal(await camera(page), moved, "the camera it left");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
await check(
  "reduced motion, 390: the Map tab shows a frame just made at once",
  async () => {
    const { page, errors, context } = await open({
      width: 390,
      height: 844,
      query: "fixture=mixed&phone=1",
      reducedMotion: "reduce",
    });
    await groupOnPhone(page);
    await page.getByRole("tab", { name: "Map" }).click();
    await page.locator(".react-flow__viewport").waitFor();
    await cameraFrames(page);
    await page.waitForTimeout(HANDOVER_SETTLED);
    const shown = await phoneFrameLeft(page);
    assert.equal(Math.round(shown.left), 16, JSON.stringify(shown));
    const seen = await cameraSeen(page);
    console.log(`# reduced, the camera's places: ${seen.join(" > ")}`);
    assert.ok(seen.length <= 3, `the camera's places: ${seen.join(" > ")}`);
    assert.deepEqual(errors, []);
    await context.close();
  },
);
await check(
  "390: a Map tab seen before the Group still opens onto the frame just made",
  async () => {
    const { page, errors, context } = await open({
      width: 390,
      height: 844,
      query: "fixture=mixed&phone=1",
    });
    await mapTab(page);
    await page.waitForTimeout(HANDOVER_SETTLED);
    await page.getByRole("tab", { name: "Outline" }).click();
    await page.waitForTimeout(FOCUS_SETTLED);
    await groupOnPhone(page);
    await mapTab(page);
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(Math.round((await phoneFrameLeft(page)).left), 16);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Round 16 (critic r14, finding 3): Sonner stretches a message across a phone, over the zoom
// controls, so on the Map tab it stands above them. The Outline tab has no controls to clear.
const messageBottom = (page) =>
  page
    .locator("[data-sonner-toast]")
    .evaluate((toast) => toast.getBoundingClientRect().bottom);
for (const theme of ["light", "dark"])
  await check(
    `${theme}, 390: a message stands above the Map tab's zoom controls and stays where it was on the Outline tab`,
    async () => {
      const { page, errors, context } = await open({
        width: 390,
        height: 844,
        query: `fixture=mixed&theme=${theme}&phone=1`,
      });
      await groupOnPhone(page);
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await messageBottom(page), 828, "16 px off the phone's end");
      await shot(page, `r16-${theme}-390-outline-toast`);
      await mapTab(page);
      await page.waitForTimeout(HANDOVER_SETTLED);
      const controls = await page
        .locator('[data-slot="zoom-controls"]')
        .boundingBox();
      const bottom = await messageBottom(page);
      assert.ok(
        bottom <= controls.y,
        `the message ends at ${bottom}, the controls start at ${controls.y}`,
      );
      await shot(page, `r16-${theme}-390-map-toast`);
      await page.getByRole("tab", { name: "Outline" }).click();
      await page.waitForTimeout(FOCUS_SETTLED);
      assert.equal(await messageBottom(page), 828, "back where it was");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Round 15: the arrow keys' pan came back with every later change to the document.
await check(
  "a card the arrow keys brought into view does not take the camera back when the document changes",
  async () => {
    const { page, errors, context } = await open({
      width: 1000,
      height: 700,
      query: "fixture=mixed",
    });
    await node(page, "s-open").focus();
    const start = await camera(page);
    for (let hops = 0; hops < 6 && (await camera(page)) === start; hops += 1) {
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(HANDOVER_SETTLED);
    }
    assert.notEqual(await camera(page), start, "the arrow keys panned");
    const ground = await groundOf(page);
    await page.mouse.move(ground.x, ground.y);
    await page.mouse.down();
    await page.mouse.move(ground.x + 700, ground.y + 40, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(HANDOVER_SETTLED);
    const panned = await camera(page);
    await page.evaluate(() =>
      window.harness.source(`${window.harness.text()}
# edited elsewhere
`),
    );
    await page.waitForTimeout(HANDOVER_SETTLED);
    assert.equal(await camera(page), panned);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await browser.close();
await server.close();
if (failed) process.exitCode = 1;
