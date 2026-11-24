// DG-293 S2 (map): the story map's gestures in a real browser, on the harness
// tests/story-player/studio-harness/map.html served by a throwaway Vite server (port 5311 + the local testPortOffset,
// ATLAS_STORY_STUDIO_PORT).
//
// - Gate 4, as the owner changed it on 2026-11-07: a stop dragged onto a route slot is said at
//   the slot, the drop writes only the stops line at once, a message says so with an Undo, and
//   that Undo restores the exact previous source and every card's position.
// - Gate 5 (no regression): a drag that ends away from every slot writes a layout move only.
// - Gate 10 (invalid drop): the reason at the target, the same words in the live region, no write,
//   the card back in its place, and "Move to…" leading to the outline's row (none for a card on no
//   route: DG-413 milestone 7 builds routes on the Flow tab).
// - Gate 3: expand a section, find its optional branch, focus it, collapse the section; the route
//   and source are unchanged and the nested section stays expanded underneath.
// - Connections: a line from a card's port and an edge's arrow end dragged onto another card, each
//   made at once and said (DG-365, RS-32 D6: no Confirm; Undo is the way back).
// - A go-to that leaves Main is labelled so; L-402 and L-404 show on their cards as sentences.
//   Its pill says "Go to, leaves Main" while the edge is focused or selected, and always under
//   a coarse pointer.
// - A restricted card: "Content unavailable" (also its accessible name), not opened, Remove
//   (made at once, said without its title, undone) or Keep (no write); a line drawn to it, an
//   arrow end moved onto it and its layout move's Undo never name it.
// - A restricted scene's miniature on its section's card: "Content unavailable" as its tooltip.
// - Slot 0: a stop dropped before the first stop, after the map is panned right (in the opening
//   view that slot sits at the map's left edge, and a drag that close to it pans the map).
// - The carry-over: the Route edge into a selected (taller) card stays straight.
// - The cards (owner directive 2026-11-07, the mockup is the minimum): 292×316 with a 36px
//   head and a 164px (16:9) preview band, the same size selected, focused and compact (where the
//   preview takes the card below the head and the copy and actions go, owner 2026-11-15); focus drawn
//   apart from selection; Details opens the scene panel with focus on its heading; + After focuses the new card; a
//   restricted card shows no title, preview or owner; a loading thumbnail is a skeleton.
// - No page or console error. ATLAS_STORY_STUDIO_SHOTS=<dir> saves the review set (light and
//   dark, 1280 and 390 wide).
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_STUDIO_PORT ?? testPort(5311));
const shots = process.env.ATLAS_STORY_STUDIO_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
const mixed = await readFile(
  `${root}tests/fixtures/stories/minimal-mixed.md`,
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
    entries: ["tests/story-player/studio-harness/map.html"],
  },
});
await server.listen();
const { applyStoryOperations } = await server.ssrLoadModule(
  "/src/spec/story-ops/story-ops.ts",
);
const harness = `http://127.0.0.1:${port}/tests/story-player/studio-harness/map.html`;
const browser = await chromium.launch();
let failed = false;

async function open({ width = 1440, height = 900, query = "" } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  // The first load waits for Vite's cold dependency optimisation.
  await page.goto(`${harness}?${query}`, { timeout: 120_000 });
  await page.waitForSelector("html[data-harness=ready]");
  // On a phone the outline is the first surface; the map waits behind its tab.
  await page.waitForSelector(
    query.includes("phone=1")
      ? '[data-slot="story-studio"]'
      : '[data-slot="studio-map"] .react-flow__node',
  );
  await page.waitForTimeout(400);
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

const node = (page, id) => page.locator(`.react-flow__node[data-id="${id}"]`);
const edits = (page) => page.evaluate(() => window.harness.edits);
const status = (page) =>
  page.locator('[data-slot="studio-status"]').textContent();
/** Every card's place, relative to the map (the shell's preview bar may move the whole map). */
const boxes = (page) =>
  page.evaluate(() => {
    const map = document
      .querySelector('[data-slot="studio-map"] .react-flow')
      .getBoundingClientRect();
    return Object.fromEntries(
      [...document.querySelectorAll(".react-flow__node-studio-card")].map(
        (n) => {
          const r = n.getBoundingClientRect();
          return [
            n.dataset.id,
            [Math.round(r.x - map.x), Math.round(r.y - map.y)],
          ];
        },
      ),
    );
  });
/** Fits the whole map in view, as an author would with the zoom control. */
async function fit(page) {
  await page.getByRole("button", { name: "Fit view" }).click();
  await page.waitForTimeout(500);
}
/** Drags the empty top of the map `dx` pixels to the right, as an author pans it. */
async function panRight(page, dx) {
  const map = await page
    .locator('[data-slot="studio-map"] .react-flow')
    .boundingBox();
  const from = { x: map.x + map.width / 2, y: map.y + 40 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(300);
}
/** Card and route ids, error codes: never in a sentence the author reads. */
const noIds = /\b(?:s|sc|se|cn|rt)-[a-z0-9-]+\b|\bL-\d{3}\b/;

/**
 * Drags card `id` by its top edge until its centre lies on route slot `slot` (the slots appear
 * once the drag starts), then calls `before` with the slot still showing, and drops. A slot near
 * the map's edge would make React Flow pan under the pointer, so the checks use inner slots.
 */
async function dropOnSlot(page, id, slot, before) {
  const box = await node(page, id).boundingBox();
  assert.ok(box, `${id} is drawn`);
  const grab = { x: box.x + box.width / 2, y: box.y + 16 };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 12, grab.y + 12, { steps: 4 });
  const marker = page.locator(
    `[data-slot="studio-route-slot"][data-slot-index="${slot}"]`,
  );
  await marker.waitFor();
  const target = await marker.boundingBox();
  const centre = {
    x: target.x + target.width / 2,
    y: target.y + target.height / 2,
  };
  await page.mouse.move(centre.x, centre.y - (box.height / 2 - 16), {
    steps: 12,
  });
  await page.waitForTimeout(150);
  if (before) await before();
  await page.mouse.up();
  await page.waitForTimeout(250);
}

/** Drags from a point onto the middle of card `to`. */
async function dragOnto(page, from, to) {
  const box = await node(page, to).boundingBox();
  assert.ok(box, `${to} is drawn`);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + 10, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 14,
  });
  await page.mouse.up();
  await page.waitForTimeout(250);
}

const centreOf = async (locator) => {
  const b = await locator.boundingBox();
  assert.ok(b, "drawn");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

await check(
  "gate 4 (owner decision 2026-11-07): a stop dropped on a route slot is written at once, said with an Undo, and undone byte for byte",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    const before = await boxes(page);
    const sentence =
      "Move “The live app” from stop 3 to stop 2 of Technical, between “A minimal mixed story” and “The architecture”.";
    await dropOnSlot(page, "sc-demo", 1, async () => {
      // Critic round 2, finding 9: one short line above the gap; the full sentence is its
      // tooltip and what a screen reader hears.
      const hint = page.locator('[data-slot="studio-slot-hint"]');
      assert.equal(
        await hint.textContent(),
        "Drop here · stop 2 of 4",
        "said at the slot",
      );
      assert.equal(await hint.getAttribute("title"), sentence);
      assert.equal(
        await page.locator('[data-slot="studio-slot-sentence"]').textContent(),
        sentence,
      );
    });
    assert.doesNotMatch(sentence, noIds);
    assert.equal(
      await page.locator('[data-slot="studio-pending-preview"]').count(),
      0,
      "no preview waits for Confirm",
    );
    await page.waitForTimeout(300);
    const [after, ...rest] = await edits(page);
    assert.deepEqual(rest, [], "one write");
    // Critic round 2, finding 6: the move, and the main line's continues following it.
    const moved = applyStoryOperations(mixed, [
      { op: "moveStop", stop: "sc-demo", to: 1 },
      { op: "retargetConnection", id: "cn-arch", to: "sc-demo" },
      { op: "relabelConnection", id: "cn-arch", label: "See it live" },
      { op: "retargetConnection", id: "cn-end", to: "sc-arch" },
      { op: "relabelConnection", id: "cn-end", label: "The architecture" },
      { op: "retargetConnection", id: "cn-demo", to: "s-end" },
      { op: "relabelConnection", id: "cn-demo", label: null },
    ]);
    assert.equal(moved.ok, true);
    assert.equal(
      after,
      moved.text,
      "the default route's stops and the continues along them changed",
    );
    assert.match(
      (await node(page, "sc-demo").textContent()) ?? "",
      /Stop 2/,
      "the map shows the new order",
    );
    const said = (await status(page)) ?? "";
    assert.ok(said.length > 0, "the change is announced");
    assert.doesNotMatch(said, noIds);
    const toast = page.locator("[data-sonner-toast]");
    await toast.waitFor();
    assert.ok(
      ((await toast.textContent()) ?? "").includes(said),
      "the message says what the drop did",
    );
    await toast.getByRole("button", { name: "Undo" }).click();
    await page.waitForTimeout(400);
    const all = await edits(page);
    assert.equal(all.length, 2);
    assert.equal(all[1], mixed, "Undo restores the exact previous source");
    assert.deepEqual(await boxes(page), before, "Undo restores every position");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "gate 5: a drag that ends away from every slot writes a layout move only",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    const box = await node(page, "sc-detail").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 16);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 20, box.y + 80, {
      steps: 8,
    });
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + 160, {
      steps: 8,
    });
    await page.mouse.up();
    await page.waitForTimeout(250);
    const [write, ...rest] = await edits(page);
    assert.deepEqual(rest, [], "one write");
    assert.match(
      write,
      /\n {2}layout:\n {4}sc-detail: \{x: -?\d+, y: -?\d+\}\n---\n/,
    );
    assert.equal(
      write.replace(
        /\n {2}layout:\n {4}sc-detail: \{x: -?\d+, y: -?\d+\}\n/,
        "\n",
      ),
      mixed,
      "nothing but the layout entry",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "gate 10: an invalid drop says why at the target, announces it, writes nothing, and Move to… leads on",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=branch" });
    await fit(page);
    // A card on no route: refused, and its note offers no Move to… (routes are built on Flow).
    const before = await boxes(page);
    await dropOnSlot(page, "sc-appendix", 1, async () => {
      const slot = page.locator(
        '[data-slot="studio-route-slot"][data-slot-index="1"]',
      );
      assert.equal(await slot.getAttribute("data-refused"), "true");
    });
    const reason =
      "“Appendix” is not a stop of Main. Add it to the route on the Flow tab first.";
    const note = page.locator('[data-slot="studio-drop-note"]');
    assert.equal(
      await note.locator('[data-slot="studio-drop-reason"]').textContent(),
      reason,
    );
    const slot = await page
      .locator('.react-flow__node[data-id="note:drop"]')
      .boundingBox();
    assert.ok(slot, "the note is drawn on the map, at the slot");
    assert.equal(await status(page), reason, "the live region says the same");
    assert.deepEqual(await edits(page), []);
    assert.deepEqual(
      await boxes(page),
      before,
      "the card is back in its place",
    );
    assert.equal(
      await note.locator('[data-slot="studio-drop-move-to"]').count(),
      0,
      "no Move to… for a card on no route",
    );
    await note.locator('[data-slot="studio-drop-dismiss"]').click();
    await page.waitForTimeout(300);
    assert.equal(await note.count(), 0, "the note closes");
    // A section member: refused, and Move to… focuses its section's row in the outline.
    await page
      .locator('[data-id="se-core"] [data-slot="studio-section-expand"]')
      .click();
    await page.waitForTimeout(400);
    await fit(page);
    await dropOnSlot(page, "sc-arch", 1);
    const member = await note
      .locator('[data-slot="studio-drop-reason"]')
      .textContent();
    assert.equal(
      member,
      "“The architecture” is part of the section “The core”, so it cannot be a stop of Main on its own. Move the section, or change the order inside it.",
    );
    assert.doesNotMatch(member, noIds);
    assert.equal(await status(page), member);
    assert.deepEqual(await edits(page), []);
    await note.locator('[data-slot="studio-drop-move-to"]').click();
    await page.waitForTimeout(400);
    assert.equal(
      await page.evaluate(() =>
        document.activeElement?.getAttribute("data-outline-id"),
      ),
      "se-core",
      "the section's outline row has focus (Move earlier / Move later act on it)",
    );
    assert.deepEqual(await edits(page), []);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "gate 3: expand, find the optional branch, focus it, collapse; route unchanged, nested state kept",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=branch" });
    const outline = await page
      .locator('[data-slot="studio-outline"]')
      .textContent();
    await page
      .locator('[data-id="se-core"] [data-slot="studio-section-expand"]')
      .click();
    await page.waitForTimeout(400);
    await page
      .locator('[data-id="se-inner"] [data-slot="studio-section-expand"]')
      .click();
    await page.waitForTimeout(400);
    // The optional branch of the nested section: a detail reached by Explore.
    const branch = node(page, "sc-deep");
    await branch.waitFor();
    assert.match((await branch.textContent()) ?? "", /Detail/);
    const explore = page.locator(
      '[data-slot="studio-edge-label"][data-edge-id="cn-deep"]',
    );
    assert.equal(await explore.getAttribute("data-edge-kind"), "explore");
    await branch.focus();
    assert.equal(
      await page.evaluate(
        () => document.activeElement?.closest(".react-flow__node")?.dataset.id,
      ),
      "sc-deep",
      "the branch takes keyboard focus",
    );
    await page
      .locator(
        '[data-id="frame:se-core"] [data-slot="studio-section-collapse"]',
      )
      .click();
    await page.waitForTimeout(400);
    assert.equal(await branch.count(), 0, "collapsed: the branch is inside");
    assert.equal(await node(page, "se-core").count(), 1);
    await page
      .locator('[data-id="se-core"] [data-slot="studio-section-expand"]')
      .click();
    await page.waitForTimeout(400);
    assert.equal(
      await node(page, "sc-deep").count(),
      1,
      "the nested section is still expanded underneath",
    );
    assert.deepEqual(await edits(page), [], "the source is unchanged");
    assert.equal(
      await page.locator('[data-slot="studio-outline"]').textContent(),
      outline,
      "the route in the outline is unchanged",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "connections: a line from a port and a moved arrow end, each made at once and said, no Confirm",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await node(page, "sc-detail").click();
    await page.waitForTimeout(250);
    const right = node(page, "sc-detail").locator('[data-port="right"]');
    // Critic round 2, finding 14: the onward port is named by what it does; how to use it from
    // the keyboard is its description.
    assert.equal(
      await right.getAttribute("aria-label"),
      "Draw a link to another stop",
    );
    assert.equal(
      await right.getAttribute("aria-description"),
      "Drag or press Enter to continue to another card",
    );
    await dragOnto(page, await centreOf(right), "sc-demo");
    await page.waitForTimeout(300);
    assert.equal(
      await page.locator('[data-slot="studio-pending"]').count(),
      0,
      "no Confirm waits",
    );
    assert.equal(
      await status(page),
      "Added: Continue from “Detail: lineage” to “The live app”.",
    );
    const [connected, ...more] = await edits(page);
    assert.deepEqual(more, [], "one write");
    assert.match(
      connected,
      /- id: cn-new\n {6}from: sc-detail\n {6}to: sc-demo\n {6}meaning: continue\n/,
    );
    // The explore's arrow end, moved onto another card: only its target line changes.
    await page.locator('[data-slot="studio-undo"]').click();
    await page.waitForTimeout(300);
    const end = page.locator(
      '.react-flow__edge[data-id="cn-detail"] .react-flow__edgeupdater-target',
    );
    await dragOnto(page, await centreOf(end), "sc-demo");
    await page.waitForTimeout(300);
    assert.equal(
      await status(page),
      "Explore from “The architecture” leads to “The live app” instead of “Detail: lineage”.",
    );
    const all = await edits(page);
    assert.equal(all.length, 3);
    assert.equal(
      all[2],
      mixed.replace(
        "      from: sc-arch\n      to: sc-detail\n",
        "      from: sc-arch\n      to: sc-demo\n",
      ),
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a go-to that leaves Main says so; L-402 and L-404 show on their cards as sentences",
  async () => {
    const branch = await open({ query: "fixture=branch" });
    const away = branch.page.locator(
      '[data-slot="studio-edge-label"][data-edge-id="cn-away"]',
    );
    assert.equal(await away.getAttribute("data-leaves-route"), "true");
    assert.equal(
      await away.getAttribute("aria-label"),
      "Go to, leaves Main: The appendix",
    );
    assert.deepEqual(branch.errors, []);
    await branch.context.close();
    const { page, errors, context } = await open({ query: "fixture=issues" });
    const issue = (id) =>
      node(page, id)
        .locator('[data-slot="studio-card-issue"]')
        .allTextContents();
    assert.deepEqual(await issue("sc-demo"), [
      "A connection from here leads to a stop this story does not have.",
    ]);
    assert.deepEqual(await issue("s-open"), [
      "The continue connections loop back here. Make one of them Explore or Go to.",
    ]);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a restricted card: Content unavailable, not opened, Remove is said without its title and undone, Keep",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=mixed&restricted=sc-demo",
    });
    const card = node(page, "sc-demo");
    const text = (await card.textContent()) ?? "";
    assert.match(text, /Content unavailable/);
    assert.doesNotMatch(text, /The live app/);
    // Its accessible name (what a screen reader reads for the card) carries no part of its title.
    const name = (await card.getAttribute("aria-label")) ?? "";
    assert.equal(name, "Web demo: Content unavailable");
    assert.doesNotMatch(name, /live|app/i);
    // P9: its outline row, picked (so its menu shows) in the narrowest outline, says all of
    // "Content unavailable", never "Content unav…"; the triangle follows the words.
    await page.locator('[data-outline-id="sc-demo"]').first().click();
    await page.waitForTimeout(200);
    const row = await page
      .locator('[data-outline-id="sc-demo"] [data-slot="studio-outline-title"]')
      .first()
      .evaluate((el) => {
        const issue = el.parentElement.querySelector(
          '[data-slot="studio-outline-issue"]',
        );
        return {
          text: el.textContent,
          whole: el.scrollWidth <= el.clientWidth + 1,
          after:
            !issue ||
            issue.getBoundingClientRect().left >=
              el.getBoundingClientRect().left,
        };
      });
    assert.deepEqual(row, {
      text: "Content unavailable",
      whole: true,
      after: true,
    });
    // A line drawn to it and an arrow end moved onto it: said by what the card shows, made at
    // once (DG-365: no Confirm) and undone.
    const undo = async () => {
      await page.locator('[data-slot="studio-undo"]').click();
      await page.waitForTimeout(300);
      assert.doesNotMatch((await status(page)) ?? "", /live|app/i);
    };
    await node(page, "sc-detail").click();
    await page.waitForTimeout(250);
    const right = node(page, "sc-detail").locator('[data-port="right"]');
    await dragOnto(page, await centreOf(right), "sc-demo");
    await page.waitForTimeout(300);
    assert.equal(
      await status(page),
      "Added: Continue from “Detail: lineage” to “Content unavailable”.",
    );
    await undo();
    const end = page.locator(
      '.react-flow__edge[data-id="cn-detail"] .react-flow__edgeupdater-target',
    );
    await dragOnto(page, await centreOf(end), "sc-demo");
    await page.waitForTimeout(300);
    assert.equal(
      await status(page),
      "Explore from “The architecture” leads to “Content unavailable” instead of “Detail: lineage”.",
    );
    await undo();
    await card.locator('[data-slot="studio-scene-title"]').dblclick();
    await page.waitForTimeout(250);
    assert.equal(
      await status(page),
      "Content unavailable: this stop cannot be opened with your access.",
    );
    const beforeRemove = (await edits(page)).at(-1);
    await card.locator('[data-slot="studio-restricted-remove"]').click();
    await page.waitForTimeout(300);
    assert.equal(await status(page), "Deleted the unavailable stop.");
    await undo();
    assert.equal(
      (await edits(page)).at(-1),
      beforeRemove,
      "Undo brings the unavailable stop back, byte for byte",
    );
    const written = (await edits(page)).length;
    await card.locator('[data-slot="studio-restricted-keep"]').click();
    await page.waitForTimeout(200);
    assert.equal(
      await card.locator('[data-slot="studio-restricted-choice"]').count(),
      0,
    );
    assert.equal(
      await status(page),
      "Kept the unavailable stop; it stays in the story.",
    );
    assert.equal((await edits(page)).length, written, "Keep writes nothing");
    // Moved on the map and undone: the Undo label does not name it either.
    const box = await card.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 16);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 20, box.y + 80, {
      steps: 8,
    });
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + 160, {
      steps: 8,
    });
    await page.mouse.up();
    await page.waitForTimeout(250);
    assert.equal((await edits(page)).length, written + 1, "a layout move");
    await page.locator('[data-slot="studio-undo"]').click();
    await page.waitForTimeout(250);
    assert.equal(
      await status(page),
      "Undone: Move the unavailable card on the map.",
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a restricted scene inside a section: its miniature's tooltip does not name it",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=branch&restricted=sc-demo",
    });
    await page
      .locator('[data-id="se-core"] [data-slot="studio-section-expand"]')
      .click();
    await page.waitForTimeout(400);
    const tips = await page
      .locator('[data-id="se-inner"] [data-slot="studio-miniatures"] li')
      .evaluateAll((items) => items.map((li) => li.getAttribute("title")));
    assert.ok(tips.includes("Content unavailable"), tips.join(" | "));
    for (const tip of tips) assert.doesNotMatch(tip ?? "", /live app/i);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "slot 0: a stop dropped before the first stop, after panning the map right, moves to stop 1",
  async () => {
    const { page, errors, context } = await open({
      width: 1280,
      height: 800,
      query: "fixture=mixed",
    });
    await panRight(page, 320);
    await dropOnSlot(page, "sc-arch", 0, async () => {
      const hint = page.locator('[data-slot="studio-slot-hint"]');
      assert.equal(await hint.textContent(), "Drop here · stop 1 of 4");
      assert.match(
        (await page
          .locator('[data-slot="studio-slot-sentence"]')
          .textContent()) ?? "",
        /to stop 1 of Technical/,
      );
    });
    // Owner decision 2026-11-07: the drop is written at once, with an Undo in its message.
    await page.waitForTimeout(300);
    assert.match(
      (await page.locator("[data-sonner-toast]").textContent()) ?? "",
      /Undo/,
    );
    const moved = applyStoryOperations(mixed, [
      { op: "moveStop", stop: "sc-arch", to: 0 },
      { op: "retargetConnection", id: "cn-demo", to: "s-open" },
      { op: "relabelConnection", id: "cn-demo", label: null },
      { op: "retargetConnection", id: "cn-arch", to: "sc-demo" },
      { op: "relabelConnection", id: "cn-arch", label: "See it live" },
    ]);
    assert.equal(moved.ok, true);
    assert.deepEqual(await edits(page), [moved.text]);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "carry-over: the Route edge into a selected card stays straight, and the card keeps its height",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    const resting = await node(page, "sc-arch").boundingBox();
    await node(page, "sc-arch").click();
    await page.waitForTimeout(300);
    const box = await node(page, "sc-arch").boundingBox();
    // Design review: selection no longer adds an Open row; the card keeps its height.
    assert.equal(
      box.height,
      resting.height,
      "the selected card keeps its height",
    );
    for (const id of ["cn-arch", "cn-demo"]) {
      const d = await page
        .locator(
          `.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`,
        )
        .first()
        .getAttribute("d");
      const ys = [...d.matchAll(/(-?\d+(?:\.\d+)?)[ ,](-?\d+(?:\.\d+)?)/g)].map(
        (m) => Math.round(Number(m[2])),
      );
      assert.equal(new Set(ys).size, 1, `${id} is one straight line: ${d}`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "cards: the 292×316 anatomy, the same size selected and focused; Details opens the scene panel, + After focuses the new card; restricted shows nothing; skeleton; compact at low zoom",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    /** A card's own size (CSS pixels, unscaled) and its rows' heights. */
    const anatomy = (id) =>
      page.evaluate((id) => {
        const card = document.querySelector(
          `.react-flow__node[data-id="${id}"]`,
        );
        const row = (slot) =>
          card.querySelector(`[data-slot="${slot}"]`)?.offsetHeight ?? null;
        const ring = card.querySelector('[data-slot="studio-scene-card"]');
        const look = getComputedStyle(ring);
        return {
          size: `${card.offsetWidth}x${card.offsetHeight}`,
          head: row("studio-card-head"),
          preview: row("studio-card-preview"),
          actions: row("studio-card-actions"),
          schematic:
            card.querySelector('[data-slot="studio-schematic"]')?.dataset
              .schematic ?? null,
          ring: `${look.boxShadow}|${look.outline}|${look.borderColor}`,
        };
      }, id);
    const rest = {};
    for (const id of ["s-open", "sc-arch", "sc-demo", "sc-detail"])
      rest[id] = await anatomy(id);
    console.log(
      "  card size and rows at rest:",
      JSON.stringify(Object.values(rest).map(({ ring: _, ...a }) => a)),
    );
    for (const [id, a] of Object.entries(rest)) {
      assert.equal(a.size, "292x316", `${id} is the mockup's card`);
      assert.equal(a.head, 36, `${id} head`);
      assert.equal(a.preview, 164, `${id} preview band`);
      assert.ok(a.actions >= 40, `${id} action row: ${a.actions}`);
    }
    assert.deepEqual(
      Object.values(rest).map((a) => a.schematic),
      ["slide", "diagram", "demo", "image"],
    );
    await node(page, "sc-arch")
      .locator('[data-slot="studio-card-head"]')
      .click();
    await page.waitForTimeout(300);
    const selected = await anatomy("sc-arch");
    console.log("  selected:", selected.size);
    assert.equal(selected.size, rest["sc-arch"].size, "selected: same size");
    // Focus is not selection: a focused, unselected card is drawn otherwise.
    // Keyboard modality, then the next card takes focus (as the map's arrow keys move it).
    await page.keyboard.press("Shift");
    await node(page, "sc-demo").focus();
    await page.waitForTimeout(300);
    const focused = await page.evaluate(
      () => document.activeElement?.closest(".react-flow__node")?.dataset.id,
    );
    assert.equal(focused, "sc-demo", "the next card has focus");
    const focusLook = await anatomy("sc-demo");
    assert.equal(focusLook.size, "292x316", "focused: same size");
    assert.notEqual(focusLook.ring, rest["sc-demo"].ring, "focus is drawn");
    assert.notEqual(focusLook.ring, selected.ring, "focus is not selection");
    // Details selects the card and opens its scene panel, with focus on its heading (DG-385).
    await node(page, "sc-detail")
      .locator('[data-slot="studio-card-details"]')
      .click();
    await page.waitForSelector('[data-slot="studio-scene-panel"]');
    assert.equal(
      await page.evaluate(
        () =>
          document.activeElement?.closest(
            '[data-slot="studio-scene-panel"]',
          ) !== null &&
          document.activeElement?.hasAttribute("data-panel-heading"),
      ),
      true,
      "focus is on the panel's heading",
    );
    assert.equal(
      await node(page, "sc-detail").evaluate((n) =>
        n.classList.contains("selected"),
      ),
      true,
    );
    // + After inserts after the card and focuses the new one.
    const before = await page.locator(".react-flow__node").count();
    await node(page, "s-open")
      .locator('[data-slot="studio-card-add-after"]')
      .click();
    await page.waitForFunction(
      (n) => document.querySelectorAll(".react-flow__node").length > n,
      before,
    );
    await page.waitForTimeout(400);
    const fresh = await page.evaluate(
      () => document.activeElement?.closest(".react-flow__node")?.dataset.id,
    );
    assert.ok(
      fresh &&
        !["s-open", "sc-arch", "sc-demo", "sc-detail", "s-end"].includes(fresh),
      `the new card has focus: ${fresh}`,
    );
    // Low zoom: the compact rendering, at the same card size. The preview takes the card below
    // the head; the copy and the action row go (owner 2026-11-15: the opposite of the old title
    // card).
    for (let i = 0; i < 4; i++) {
      await page.getByRole("button", { name: "Zoom out" }).click();
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(300);
    assert.ok(
      (await page.locator('[data-slot="studio-card-compact"]').count()) > 0,
      "compact cards at low zoom",
    );
    const compactArch = await anatomy("sc-arch");
    assert.equal(compactArch.size, "292x316", "compact: same size");
    assert.equal(compactArch.actions, null, "compact: no action row");
    assert.ok(
      compactArch.preview >= 316 - 36 - 2,
      `compact: the preview fills the card below the head: ${compactArch.preview}`,
    );
    assert.equal(
      await node(page, "sc-arch")
        .locator('[data-slot="studio-card-copy"]')
        .count(),
      0,
      "compact: no copy block",
    );
    assert.deepEqual(errors, []);
    await context.close();

    // A restricted card: the full geometry, no title, preview, summary or owner.
    const shut = await open({ query: "fixture=mixed&restricted=sc-demo" });
    const card = node(shut.page, "sc-demo");
    const text = await card.innerText();
    assert.doesNotMatch(text, /live app|example\.invalid|Local|Live asset/);
    assert.match(text, /Content unavailable/);
    assert.equal(
      await card.locator('[data-slot="studio-card-ownership"]').count(),
      0,
    );
    assert.equal(
      await card
        .locator('[data-slot="studio-schematic"]')
        .getAttribute("data-schematic"),
      "unavailable",
    );
    assert.equal(
      await card.evaluate((n) => `${n.offsetWidth}x${n.offsetHeight}`),
      "292x316",
    );
    assert.deepEqual(shut.errors, []);
    await shut.context.close();

    // A thumbnail still loading: a skeleton in the band, the card unchanged.
    const loading = await open({ query: "fixture=mixed&thumbs=loading" });
    assert.ok(
      (await loading.page
        .locator('[data-slot="studio-card-skeleton"]')
        .count()) >= 4,
    );
    assert.equal(
      await node(loading.page, "sc-arch").evaluate(
        (n) => `${n.offsetWidth}x${n.offsetHeight}`,
      ),
      "292x316",
    );
    assert.deepEqual(loading.errors, []);
    await loading.context.close();
  },
);

/** Every edge pill's box and every card's box, in page pixels. */
const pillsAndCards = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom };
    };
    const cards = Object.fromEntries(
      [...document.querySelectorAll(".react-flow__node-studio-card")].map(
        (n) => [n.dataset.id, box(n)],
      ),
    );
    const pills = [
      ...document.querySelectorAll('[data-slot="studio-edge-label"]'),
    ].map((pill) => {
      return {
        id: pill.dataset.edgeId,
        box: box(pill),
        name: pill.getAttribute("aria-label"),
        title: pill.getAttribute("title"),
      };
    });
    return { cards, pills, width: innerWidth, height: innerHeight };
  });
/** The labelled connections of tests/fixtures/stories/minimal-mixed.md: the cards each joins. */
const MIXED_ENDS = {
  "cn-arch": ["s-open", "sc-arch"],
  "cn-demo": ["sc-arch", "sc-demo"],
  "cn-detail": ["sc-arch", "sc-detail"],
  "cn-short": ["s-open", "s-end"],
};
const meets = (a, b) =>
  a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;

await check(
  "edge pills fit between the cards (no pill covers a card) and stay on a 390 screen; a cut label keeps its full text as name and tooltip",
  async () => {
    const wide = await open({ query: "fixture=mixed" });
    await wide.page.mouse.move(1, 1);
    const at = await pillsAndCards(wide.page);
    assert.deepEqual(
      at.pills.map((p) => p.id).sort(),
      Object.keys(MIXED_ENDS).sort(),
      "the mixed story draws a pill on each labelled connection",
    );
    for (const pill of at.pills)
      for (const card of MIXED_ENDS[pill.id] ?? [])
        assert.ok(
          !meets(pill.box, at.cards[card]),
          `the ${pill.id} pill (${Math.round(pill.box.x)}..${Math.round(pill.box.right)}) covers ${card} (${Math.round(at.cards[card].x)}..${Math.round(at.cards[card].right)})`,
        );
    const arch = at.pills.find((p) => p.id === "cn-arch");
    assert.equal(arch.name, "Continue: The architecture");
    assert.equal(arch.title, "Continue · The architecture");
    // M1: the row pill "Continue · The architecture" is shown whole and clears both its cards by
    // 12 flow pixels (the boxes are on screen, so divide by the map's zoom).
    const zoom = (at.cards["s-open"].right - at.cards["s-open"].x) / 292;
    const cut = await wide.page.evaluate(() => {
      const text = document.querySelector(
        '[data-slot="studio-edge-label"][data-edge-id="cn-arch"] [data-slot="studio-edge-text"]',
      );
      return { scroll: text.scrollWidth, client: text.clientWidth };
    });
    assert.ok(
      cut.scroll <= cut.client,
      `the architecture pill's text is cut (${cut.scroll} > ${cut.client})`,
    );
    const [from, to] = MIXED_ENDS["cn-arch"].map((id) => at.cards[id]);
    const left = Math.min(from.right, to.right) <= arch.box.x ? from : to;
    assert.ok(
      (arch.box.x - left.right) / zoom >= 12 - 0.5 &&
        (to.x - arch.box.right) / zoom >= 12 - 0.5,
      `the architecture pill clears its cards by ${Math.round((arch.box.x - from.right) / zoom)} and ${Math.round((to.x - arch.box.right) / zoom)} px (12 wanted)`,
    );
    assert.deepEqual(wide.errors, []);
    await wide.context.close();

    const phone = await open({
      width: 390,
      height: 844,
      query: "fixture=mixed&phone=1",
    });
    await phone.page
      .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
      .click();
    await phone.page.waitForSelector(
      '[data-slot="studio-map"] .react-flow__node',
    );
    await phone.page.waitForTimeout(400);
    const small = await pillsAndCards(phone.page);
    const inView = (b) =>
      b.x >= 0 &&
      b.right <= small.width &&
      b.y >= 0 &&
      b.bottom <= small.height;
    const goTo = small.pills.find((p) => p.id === "cn-short");
    assert.ok(goTo, "the go-to's pill is drawn on the phone map");
    assert.ok(
      inView(goTo.box),
      `the go-to pill stays on screen: ${Math.round(goTo.box.x)}..${Math.round(goTo.box.right)} of ${small.width}`,
    );
    // A pill beside a card the screen edge cuts may be cut with it; every pill whose cards are
    // both on screen is on screen too.
    for (const pill of small.pills) {
      const ends = (MIXED_ENDS[pill.id] ?? []).map((id) => small.cards[id]);
      if (!ends.length || !ends.every((b) => b && inView(b))) continue;
      assert.ok(inView(pill.box), `the ${pill.id} pill stays on screen`);
    }
    assert.deepEqual(phone.errors, []);
    await phone.context.close();
  },
);

await check(
  "the + on a route edge moves focus to the new card; the outline's Add after focuses its new row",
  async () => {
    const { page, errors, context } = await open();
    const before = await page.locator(".react-flow__node-studio-card").count();
    const known = await page.evaluate(() =>
      [...document.querySelectorAll(".react-flow__node-studio-card")].map(
        (n) => n.dataset.id,
      ),
    );
    // The toolbar has no Add scene (owner review 2026-11-07): the + on the line after the
    // architecture, shown when the pointer is on that line's pill.
    assert.equal(await page.locator('[data-slot="studio-add"]').count(), 0);
    const plus = page.locator(
      '[data-slot="studio-edge-insert"][aria-label="Add a stop after The architecture"]',
    );
    await page.locator('.react-flow__edge[data-id="cn-demo"]').waitFor();
    const at = await page
      .locator(
        '.react-flow__edge[data-id="cn-demo"] path.react-flow__edge-path',
      )
      .evaluate((path) => {
        const p = path.getPointAtLength(path.getTotalLength() / 2);
        const m = path.getScreenCTM();
        return {
          x: p.x * m.a + p.y * m.c + m.e,
          y: p.x * m.b + p.y * m.d + m.f,
        };
      });
    await page.mouse.move(at.x, at.y, { steps: 4 });
    await page.waitForTimeout(250);
    await plus.click();
    await page.waitForFunction(
      (n) =>
        document.querySelectorAll(".react-flow__node-studio-card").length > n,
      before,
    );
    await page.waitForTimeout(400);
    const fresh = await page.evaluate((ids) => {
      const el = document.activeElement?.closest(".react-flow__node");
      return {
        id: el?.dataset.id ?? null,
        known: ids.includes(el?.dataset.id),
      };
    }, known);
    assert.ok(
      fresh.id && !fresh.known,
      `the new card has keyboard focus ${JSON.stringify([fresh, await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))])}`,
    );
    if (shots) {
      await page.screenshot({ path: `${shots}/add-scene-focus.png` });
    }
    // The outline's Add after: its new row, not the map, takes focus.
    const rows = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('[role="treeitem"][data-tree-id]')].map(
          (r) => r.dataset.treeId,
        ),
      );
    const rowsBefore = await rows();
    await page
      .locator(`[role="treeitem"][data-tree-id="${rowsBefore[1]}"]`)
      .focus();
    await page.keyboard.press("Control+Enter");
    await page.waitForFunction(
      (n) =>
        document.querySelectorAll('[role="treeitem"][data-tree-id]').length > n,
      rowsBefore.length,
    );
    await page.waitForTimeout(400);
    const row = await page.evaluate(() => ({
      id: document.activeElement?.getAttribute("data-tree-id") ?? null,
      role: document.activeElement?.getAttribute("role"),
    }));
    assert.equal(row.role, "treeitem", "an outline row has focus");
    assert.ok(!rowsBefore.includes(row.id), "and it is the new row");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a go-to that leaves Main keeps its destination readable at rest",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=branch" });
    const parts = await page.evaluate(() => {
      const pill = document.querySelector(
        '[data-slot="studio-edge-label"][data-edge-id="cn-away"]',
      );
      const text = pill.querySelector('[data-slot="studio-edge-text"]');
      return {
        shown: pill.innerText,
        textWidth: text.clientWidth,
        truncated: text.scrollWidth > text.clientWidth,
      };
    });
    assert.match(parts.shown, /Go to/);
    assert.equal(
      parts.truncated,
      false,
      "a down edge shows its destination whole",
    );
    assert.doesNotMatch(parts.shown, /leaves/, "the clause waits for hover");
    if (shots) {
      await page.screenshot({ path: `${shots}/goto-pill-desktop.png` });
      const phone = await open({
        width: 390,
        height: 844,
        query: "fixture=branch&phone=1",
      });
      await phone.page
        .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
        .click();
      await phone.page.waitForTimeout(500);
      await phone.page.getByRole("button", { name: "Fit view" }).click();
      await phone.page.waitForTimeout(500);
      await phone.page.screenshot({ path: `${shots}/goto-pill-phone.png` });
      await phone.context.close();
    }
    assert.ok(
      parts.textWidth >= 48,
      `destination has room: ${parts.textWidth}`,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  'a go-to\'s pill says "leaves Main" while its edge is focused or selected, and always on touch; the comma follows "Go to" with no gap',
  async () => {
    const shown = (page) =>
      page
        .locator('[data-slot="studio-edge-label"][data-edge-id="cn-away"]')
        .innerText();
    for (const theme of ["light", "dark"]) {
      const { page, errors, context } = await open({
        query: `fixture=branch&theme=${theme}`,
      });
      assert.doesNotMatch(await shown(page), /leaves/, "at rest: hidden");
      // Keyboard focus on the edge (the map's stop; the pill itself is not one).
      await page.keyboard.press("Shift");
      await page.evaluate(() =>
        document.querySelector('.react-flow__edge[data-id="cn-away"]').focus(),
      );
      await page.waitForTimeout(200);
      const focused = await shown(page);
      assert.match(focused, /Go to, leaves Main/, `focused: ${focused}`);
      assert.doesNotMatch(focused, /Go to ,/, "no gap before the comma");
      const width = await page
        .locator('[data-slot="studio-edge-label"][data-edge-id="cn-away"]')
        .evaluate((n) => n.getBoundingClientRect().width);
      console.log(`  ${theme} focused go-to pill: ${Math.round(width)}px`);
      if (shots)
        await page.screenshot({
          path: `${shots}/goto-pill-focused-${theme}.png`,
        });
      // Blurred: back to rest; selected: shown again.
      await page.evaluate(() => document.activeElement.blur());
      await page.waitForTimeout(200);
      assert.doesNotMatch(await shown(page), /leaves/, "blurred: hidden");
      await page
        .locator('[data-slot="studio-edge-label"][data-edge-id="cn-away"]')
        .click();
      await page.waitForTimeout(200);
      const selected = await shown(page);
      assert.match(selected, /Go to, leaves Main/, `selected: ${selected}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
    // A coarse pointer has no hover: the clause shows at rest.
    const touch = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await touch.newPage();
    await page.goto(`${harness}?fixture=branch`, { timeout: 120_000 });
    await page.waitForSelector("html[data-harness=ready]");
    await page.waitForSelector('[data-slot="studio-map"] .react-flow__node');
    await page.waitForTimeout(400);
    assert.equal(
      await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
      true,
      "the touch context has a coarse pointer",
    );
    const coarse = await shown(page);
    assert.match(coarse, /Go to, leaves Main/, `touch: ${coarse}`);
    await touch.close();
  },
);

if (shots)
  for (const theme of ["light", "dark"])
    for (const [size, viewport, phone] of [
      ["1280", { width: 1280, height: 800 }, false],
      ["390", { width: 390, height: 844 }, true],
    ])
      await check(`shots: ${theme} ${size}`, async () => {
        const { page, errors, context } = await open({
          ...viewport,
          query: `fixture=branch&theme=${theme}${phone ? "&phone=1" : ""}&restricted=sc-appendix`,
        });
        if (phone) {
          await page
            .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
            .click();
          await page.waitForTimeout(400);
          await page.screenshot({ path: `${shots}/map-${theme}-${size}.png` });
          const wide = await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          );
          assert.equal(wide, false, "no sideways scroll");
        } else {
          await page
            .locator('[data-id="se-core"] [data-slot="studio-section-expand"]')
            .click();
          await page.waitForTimeout(400);
          await page.screenshot({
            path: `${shots}/branch-${theme}-${size}.png`,
          });
          await dropOnSlot(page, "sc-arch", 1, () =>
            page.screenshot({ path: `${shots}/refusing-${theme}-${size}.png` }),
          );
          await page.screenshot({
            path: `${shots}/refused-${theme}-${size}.png`,
          });
          await page.locator('[data-slot="studio-drop-dismiss"]').click();
          await node(page, "sc-arch").click();
          await page.waitForTimeout(300);
          await page.screenshot({
            path: `${shots}/ports-${theme}-${size}.png`,
          });
          // A restricted card as a line's target: named by what it shows, in the preview.
          const restricted = await open({
            ...viewport,
            query: `fixture=mixed&theme=${theme}&restricted=sc-demo`,
          });
          await node(restricted.page, "sc-detail").click();
          await restricted.page.waitForTimeout(250);
          await dragOnto(
            restricted.page,
            await centreOf(
              node(restricted.page, "sc-detail").locator('[data-port="right"]'),
            ),
            "sc-demo",
          );
          await restricted.page.screenshot({
            path: `${shots}/restricted-${theme}-${size}.png`,
          });
          assert.deepEqual(restricted.errors, []);
          await restricted.context.close();
        }
        assert.deepEqual(errors, []);
        await context.close();
      });

// Critic round 1 on the hosted wiring.
await check(
  "a line to a restricted card shows no authored label (F14)",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=mixed&restricted=sc-detail",
    });
    const edge = page.locator('.react-flow__edge[data-id="cn-detail"]');
    await edge.waitFor({ state: "attached" });
    const chips = await page
      .locator('[data-slot="studio-edge-label"]')
      .allInnerTexts();
    assert.ok(
      chips.every((chip) => !chip.includes("Lineage")),
      chips.join(" | "),
    );
    assert.doesNotMatch(
      (await edge.getAttribute("aria-label")) ?? "",
      /Lineage/,
    );
    await context.close();
    assert.deepEqual(errors, []);
    // The same line to a card the person may read keeps its label.
    const readable = await open({ query: "fixture=mixed" });
    const shown = await readable.page
      .locator('[data-slot="studio-edge-label"]')
      .allInnerTexts();
    assert.ok(
      shown.some((chip) => chip.includes("Lineage")),
      shown.join(" | "),
    );
    await readable.context.close();
  },
);

await check(
  "a restricted card offers Keep scene, then Remove scene (P14)",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=mixed&restricted=sc-demo",
    });
    const choice = node(page, "sc-demo").locator(
      '[data-slot="studio-restricted-choice"]',
    );
    assert.deepEqual(
      (await choice.locator("button").allInnerTexts()).map((t) => t.trim()),
      ["Keep stop", "Remove stop"],
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "a warning wears the warning colour, an error the error colour (F1)",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=mixed&warn=sc-arch",
    });
    const warning = node(page, "sc-arch").locator(
      '[data-slot="studio-card-issue"]',
    );
    await warning.waitFor();
    assert.equal(await warning.getAttribute("data-tone"), "warning");
    const colour = await warning.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    assert.match(await warning.getAttribute("class"), /bg-warning\/10/);
    assert.doesNotMatch(await warning.getAttribute("class"), /destructive/);
    assert.ok(colour, "it paints");
    await context.close();
    assert.deepEqual(errors, []);
    const broken = await open({ query: "fixture=issues" });
    const error = broken.page
      .locator('[data-slot="studio-card-issue"][data-tone="error"]')
      .first();
    await error.waitFor();
    assert.match(await error.getAttribute("class"), /bg-destructive\/10/);
    await broken.context.close();
  },
);

await browser.close();
await server.close();
if (failed) process.exitCode = 1;
