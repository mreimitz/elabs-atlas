// DG-293, the owner's map review of 2026-11-07, in a real browser on the studio harnesses
// (tests/story-player/studio-harness/map.html and chooser.html) served by a throwaway Vite
// server (port 5314 + the local testPortOffset, ATLAS_STORY_MAP_IX_PORT).
//
// - No toolbar Add scene. A + shows when the pointer is on the line between two stops, clear of
//   every pill, and adds a scene there; the cards after it glide to their new places.
// - An empty story shows a card-sized "Add first stop" placeholder, centred at the 0.8 floor,
//   that opens the chooser.
// - Dragging a stop over a route slot marks the slot and opens a gap (its neighbours step
//   aside); the drop writes at once, its message offers Undo, and Undo restores the exact source.
//   Every line between two stops stays a labelled Continue from the right port after the drop
//   (critic round 2, finding 6): the main line's continues follow the new order.
// - No line passes through another line's label pill (finding 15).
// - A detail scene's port shows on hover, without selecting the card; a line drawn from it is a
//   labelled Continue edge. No line is drawn back on its own.
// - The map draws the dot paper (DotGround, no plain background).
// - Reduced motion: nothing glides.
// - No page or console error. ATLAS_STORY_STUDIO_SHOTS=<dir> saves the review set (light and
//   dark at 1280, and 390 wide).
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { watchMessageGo } from "./helpers/story-message-watch.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_MAP_IX_PORT ?? testPort(5314));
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
    entries: [
      "tests/story-player/studio-harness/map.html",
      "tests/story-player/studio-harness/chooser.html",
      "tests/story-player/studio-harness/groups.html",
    ],
  },
});
await server.listen();
const { applyStoryOperations } = await server.ssrLoadModule(
  "/src/spec/story-ops/story-ops.ts",
);
const base = `http://127.0.0.1:${port}/tests/story-player/studio-harness`;
const browser = await chromium.launch();
let failed = false;

async function open({
  harness = "map",
  width = 1280,
  height = 800,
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
  // The first load waits for Vite's cold dependency optimisation.
  await page.goto(`${base}/${harness}.html?${query}`, { timeout: 120_000 });
  await page.waitForSelector("html[data-harness=ready]");
  if (query.includes("phone=1")) {
    await page.waitForSelector('[data-slot="story-studio"]');
    await page
      .locator('[data-slot="studio-phone-tab"][data-tab="map"]')
      .click();
  }
  await page.waitForSelector('[data-slot="studio-map"] .react-flow__node');
  await page.waitForTimeout(400);
  return { page, errors, context };
}

// ATLAS_STORY_MAP_IX_ONLY=<words>: run only the checks whose name holds them (debugging).
const only = process.env.ATLAS_STORY_MAP_IX_ONLY;

async function check(name, run) {
  if (only && !name.includes(only)) return;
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

const node = (page, id) => page.locator(`.react-flow__node[data-id="${id}"]`);
const edits = (page) => page.evaluate(() => window.harness.edits);
const status = (page) =>
  page.locator('[data-slot="studio-status"]').textContent();
const centreOf = async (locator) => {
  const b = await locator.boundingBox();
  assert.ok(b, "drawn");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const overlaps = (a, b) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;
/** Every card's place on screen, rounded. */
const boxes = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll(".react-flow__node-studio-card")].map(
        (n) => {
          const r = n.getBoundingClientRect();
          return [n.dataset.id, [Math.round(r.x), Math.round(r.y)]];
        },
      ),
    ),
  );
/**
 * Records every card's place on each animation frame for `ms`, in the page, and resolves to the
 * number of distinct frames: 1 or 2 is a jump, more is a glide.
 */
const recordFrames = (page, ms) =>
  page.evaluate(
    (ms) =>
      new Promise((done) => {
        const seen = new Set();
        const start = performance.now();
        const step = () => {
          seen.add(
            [...document.querySelectorAll(".react-flow__node-studio-card")]
              .map((n) => `${n.dataset.id}:${n.style.transform}`)
              .join("|"),
          );
          if (performance.now() - start < ms) requestAnimationFrame(step);
          else done(seen.size);
        };
        step();
      }),
    ms,
  );
/**
 * For each two consecutive stops, the line between them: its kind, its pill's text, and whether
 * it leaves the first card's right side and enters the second's left (finding 6). Lines are
 * matched by where they start and end on screen, not by id.
 */
const mainLine = (page, stops) =>
  page.evaluate((stops) => {
    const card = (id) =>
      document
        .querySelector(`.react-flow__node[data-id="${id}"]`)
        .getBoundingClientRect();
    const screen = (path, at) => {
      const p = path.getPointAtLength(at);
      const m = path.getScreenCTM();
      return { x: p.x * m.a + p.y * m.c + m.e, y: p.x * m.b + p.y * m.d + m.f };
    };
    const near = (p, x, y) =>
      Math.abs(p.x - x) <= 10 && Math.abs(p.y - y) <= 10;
    const edges = [...document.querySelectorAll(".react-flow__edge")].map(
      (edge) => {
        const path = edge.querySelector("path.react-flow__edge-path");
        const length = path.getTotalLength();
        const id = edge.getAttribute("data-id");
        const pill = document.querySelector(
          `[data-slot="studio-edge-label"][data-edge-id="${CSS.escape(id)}"]`,
        );
        return {
          kind: path.getAttribute("data-edge-kind"),
          dash: getComputedStyle(path).strokeDasharray,
          label: pill?.getAttribute("aria-label") ?? null,
          start: screen(path, 0),
          end: screen(path, length),
        };
      },
    );
    return stops.slice(1).map((to, i) => {
      const a = card(stops[i]);
      const b = card(to);
      const line = edges.find(
        (e) =>
          near(e.start, a.right, a.y + a.height / 2) &&
          near(e.end, b.x, b.y + b.height / 2),
      );
      return line
        ? {
            kind: line.kind,
            dash: line.dash,
            label: line.label,
            sides: "right to left",
          }
        : { kind: null, sides: "no straight line from the right port" };
    });
  }, stops);

/** Every point of a line that lies inside another line's label pill (finding 15). */
const linesThroughPills = (page) =>
  page.evaluate(() => {
    const pills = [
      ...document.querySelectorAll('[data-slot="studio-edge-label"]'),
    ].map((pill) => ({
      id: pill.dataset.edgeId,
      box: pill.getBoundingClientRect(),
    }));
    const hits = [];
    for (const edge of document.querySelectorAll(".react-flow__edge")) {
      const id = edge.getAttribute("data-id");
      const path = edge.querySelector("path.react-flow__edge-path");
      const m = path.getScreenCTM();
      const length = path.getTotalLength();
      for (let at = 0; at <= length; at += 2) {
        const p = path.getPointAtLength(at);
        const x = p.x * m.a + p.y * m.c + m.e;
        const y = p.x * m.b + p.y * m.d + m.f;
        for (const pill of pills) {
          if (pill.id === id) continue;
          const b = pill.box;
          if (
            x > b.left + 1 &&
            x < b.right - 1 &&
            y > b.top + 1 &&
            y < b.bottom - 1
          ) {
            hits.push(`${id} through the pill of ${pill.id}`);
            break;
          }
        }
      }
    }
    return [...new Set(hits)];
  });

/** The + on the line after the scene titled `title`. */
const plusOf = (page, title = "The architecture") =>
  page.locator(
    `[data-slot="studio-edge-insert"][aria-label="Add a stop after ${title}"]`,
  );

/** Moves the pointer onto the middle of edge `id`: its pill, or its line where it has none. */
async function hoverLine(page, id = "cn-demo", title = "The architecture") {
  const at = await page
    .locator(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`)
    .evaluate((path) => {
      const p = path.getPointAtLength(path.getTotalLength() * 0.5);
      const m = path.getScreenCTM();
      return { x: p.x * m.a + p.y * m.c + m.e, y: p.x * m.b + p.y * m.d + m.f };
    });
  await page.mouse.move(at.x - 30, at.y - 30);
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await page.waitForTimeout(250);
  const plus = plusOf(page, title);
  assert.equal(await plus.count(), 1, `one + after ${title}`);
  return plus;
}

/** Starts dragging card `id` by its head onto route slot `slot`; the caller drops. */
async function dragToSlot(page, id, slot) {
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
  const target = await centreOf(marker);
  await page.mouse.move(target.x, target.y - (box.height / 2 - 16), {
    steps: 12,
  });
  await page.waitForTimeout(350);
  return marker;
}

// Critic round 2, finding 10: a held card lifts off the paper. Its variants named the node by
// `.react-flow__node`, whose underscores Tailwind reads as spaces, so they matched nothing and the
// pointer's hover shadow passed for the lift.
for (const theme of ["light", "dark"])
  for (const selected of [false, true])
    await check(
      `${theme}: a held ${selected ? "selected" : "plain"} card has the floating shadow, and the grabbing cursor over all of it`,
      async () => {
        const { page, errors, context } = await open({
          query: `fixture=mixed&theme=${theme}`,
        });
        const card = node(page, "sc-demo").locator(
          '[data-slot="studio-scene-card"]',
        );
        if (selected) {
          await node(page, "sc-demo").click({ position: { x: 100, y: 16 } });
          await page.mouse.move(1, 1);
        }
        const shadow = () =>
          card.evaluate(async (el) => {
            await Promise.all(el.getAnimations().map((a) => a.finished));
            const paint = getComputedStyle(el).boxShadow;
            return paint
              .split(/,(?![^(]*\))/)
              .map((layer) => layer.trim())
              .filter((layer) => !layer.endsWith("0px 0px 0px 0px"));
          });
        const rest = await shadow();
        const box = await node(page, "sc-demo").boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + 16);
        const hover = await shadow();
        const rung = await page.evaluate(() => {
          const probe = document.body.appendChild(
            document.createElement("div"),
          );
          probe.className = "shadow-lg";
          const paint = getComputedStyle(probe).boxShadow;
          probe.remove();
          return paint
            .split(/,(?![^(]*\))/)
            .map((layer) => layer.trim())
            .filter((layer) => !layer.endsWith("0px 0px 0px 0px"));
        });
        assert.ok(rung.length > 0, "the floating rung is a shadow");
        await dragToSlot(page, "sc-demo", 1);
        const held = await shadow();
        assert.notDeepEqual(held, rest, "held: not the resting shadow");
        assert.notDeepEqual(held, hover, "held: not the hover shadow");
        assert.deepEqual(
          rung.filter((layer) => !held.includes(layer)),
          [],
          `held: the floating rung, in ${held.join(" | ")}`,
        );
        const cursors = await node(page, "sc-demo").evaluate((el) => {
          const r = el.getBoundingClientRect();
          const under = (y) => {
            const top = document.elementFromPoint(r.left + r.width / 2, y);
            return {
              inCard: el.contains(top),
              slot: top?.dataset.slot ?? top?.tagName,
              cursor: top ? getComputedStyle(top).cursor : null,
            };
          };
          const first = el.firstElementChild;
          return {
            card: getComputedStyle(first).cursor,
            head: under(r.top + 16),
            body: under(r.top + r.height / 2),
          };
        });
        assert.equal(cursors.card, "grabbing", "held: the card's cursor");
        for (const place of ["head", "body"]) {
          assert.equal(
            cursors[place].inCard,
            true,
            `${place} is under the pointer`,
          );
          assert.equal(
            cursors[place].cursor,
            "grabbing",
            `held: the cursor over the ${place} (${cursors[place].slot})`,
          );
        }
        await page.mouse.up();
        await page.mouse.move(1, 1);
        await page.waitForTimeout(600);
        assert.notDeepEqual(
          await shadow(),
          held,
          "dropped: the card lies on the paper again",
        );
        assert.deepEqual(errors, []);
        await context.close();
      },
    );

// Critic r8, polish 5: a held card's green port stood beside the line passing under it, which
// claimed a connection it does not have.
for (const selected of [false, true])
  await check(
    `a held ${selected ? "selected" : "plain"} card draws its ports in`,
    async () => {
      const { page, errors, context } = await open({ query: "fixture=mixed" });
      const ports = () =>
        node(page, "sc-demo")
          .locator('[data-slot="studio-port"]')
          .evaluateAll(async (els) => {
            await Promise.all(
              els.flatMap((el) => el.getAnimations().map((a) => a.finished)),
            );
            return els.map((el) => Number(getComputedStyle(el).opacity));
          });
      if (selected) {
        await node(page, "sc-demo").click({ position: { x: 60, y: 14 } });
        await page.waitForTimeout(200);
        await page.mouse.move(5, 5);
        assert.deepEqual(await ports(), [1, 1], "selected: its ports stand");
      }
      await dragToSlot(page, "sc-demo", 1);
      assert.deepEqual(await ports(), [0, 0], "held: no port");
      await page.mouse.up();
      await page.mouse.move(5, 5);
      await page.waitForTimeout(400);
      if (selected)
        assert.deepEqual(await ports(), [1, 1], "dropped: its ports again");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

// Held in a block, the line between two picked cards still has its start: no port, so its dot.
await check(
  "a line inside a held block keeps its start dot, the port being drawn in",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    await node(page, "sc-arch").click({ position: { x: 60, y: 14 } });
    await node(page, "sc-demo").click({
      position: { x: 60, y: 14 },
      modifiers: ["Shift"],
    });
    await page.waitForTimeout(300);
    // Held by the line's own card: the hover must not take its dot either.
    const box = await node(page, "sc-arch").boundingBox();
    const grab = { x: box.x + box.width / 2, y: box.y + 16 };
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x + 30, grab.y + 80, { steps: 8 });
    await page.waitForTimeout(300);
    const seen = await page.evaluate(() => {
      const raised = [
        ...document.querySelectorAll(
          '[data-slot="studio-edge-label"][data-held="raised"]',
        ),
      ].map((pill) => pill.dataset.edgeId);
      const lines = [...document.querySelectorAll(".react-flow__edge")].filter(
        (g) => {
          const dot = g.querySelector('[data-slot="flow-source-dot"]');
          return (
            dot?.closest("[data-start-dot]")?.dataset.startDot === "sc-arch" &&
            Number(getComputedStyle(dot.parentElement).opacity) === 1
          );
        },
      );
      return { raised, lines: lines.map((g) => g.dataset.id) };
    });
    console.log(`# held block: ${JSON.stringify(seen)}`);
    assert.ok(seen.lines.length, "the line leaving a held card has a dot");
    await page.mouse.up();
    assert.deepEqual(errors, []);
    await context.close();
  },
);

// Reviewer, round 10: a dot only took the mark when the pointer arrived, and a selected card has no
// dot, so deselecting it with the pointer still on it left the dot over the port.
const startDotOf = (page, id) =>
  page.evaluate((id) => {
    const dot = document.querySelector(`[data-start-dot="${id}"]`);
    if (!dot) return null;
    const { opacity } = getComputedStyle(dot);
    return {
      opacity: Number(opacity),
      hover: dot.hasAttribute("data-port-hover"),
      focus: dot.hasAttribute("data-port-focus"),
    };
  }, id);
const deselect = async (page) => {
  for (let i = 0; i < 3; i++) {
    if (!(await page.locator(".react-flow__node.selected").count())) return;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
  }
  assert.equal(await page.locator(".react-flow__node.selected").count(), 0);
};

await check(
  "a start dot that mounts when its card is deselected makes way for the port the pointer still shows",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    const card = node(page, "sc-arch");
    const box = await card.boundingBox();
    await page.mouse.move(box.x + 60, box.y + 14);
    await page.waitForTimeout(350);
    assert.deepEqual(
      await startDotOf(page, "sc-arch"),
      { opacity: 0, hover: true, focus: false },
      "the pointer on the card takes its dot, once it has faded",
    );
    await card.click({ position: { x: 60, y: 14 } });
    await page.waitForTimeout(250);
    assert.equal(
      await startDotOf(page, "sc-arch"),
      null,
      "a selected card shows its port, no dot",
    );
    await deselect(page);
    assert.deepEqual(
      await startDotOf(page, "sc-arch"),
      { opacity: 0, hover: true, focus: false },
      "deselected with the pointer on it: the new dot is under the port from its first paint",
    );
    await page.mouse.move(5, 5);
    await page.waitForTimeout(350);
    assert.deepEqual(
      await startDotOf(page, "sc-arch"),
      { opacity: 1, hover: false, focus: false },
      "the pointer gone, the dot is back",
    );

    assert.deepEqual(errors, []);
    await context.close();
  },
);

for (const theme of ["light", "dark"]) {
  const name = (state) => `1280-${theme}-${state}`;
  const query = `fixture=mixed&theme=${theme}`;

  // Critic r9, finding 2: after an Undo not on the message itself, the message stayed up, saying
  // the card still stood where it no longer did and offering an Undo with nothing left to undo.
  await check(
    `${theme}: a card dropped and undone by the toolbar or Cmd+Z takes its message with it, and the message's own Undo still works`,
    async () => {
      const { page, errors, context } = await open({ query });
      const drop = async () => {
        await dragToSlot(page, "sc-demo", 1);
        await page.mouse.up();
        await page.locator("[data-sonner-toast]").waitFor();
        await page.waitForTimeout(500);
      };
      const words = "Moved";
      for (const [way, press] of [
        ["toolbar", () => page.locator('[data-slot="studio-undo"]').click()],
        ["Cmd+Z", () => page.keyboard.press("ControlOrMeta+z")],
      ]) {
        await drop();
        const go = await watchMessageGo(page, press, words);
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
        assert.equal((await edits(page)).at(-1), mixed, `${way} undid it`);
        await page.waitForTimeout(400);
      }
      await drop();
      const message = page.locator("[data-sonner-toast]");
      await message.getByRole("button", { name: "Undo" }).click();
      await page.waitForTimeout(600);
      assert.equal(await message.count(), 0, "its own Undo closes it");
      assert.equal((await edits(page)).at(-1), mixed, "its own Undo undid it");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    `${theme}: no toolbar Add scene; the + on a line shows on hover, clear of every pill, and adds a scene there with a glide`,
    async () => {
      const { page, errors, context } = await open({ query });
      assert.equal(await page.locator('[data-slot="studio-add"]').count(), 0);
      const plus = plusOf(page);
      assert.equal(
        await plus.getAttribute("data-shown"),
        null,
        "hidden until the pointer is on the line",
      );
      await hoverLine(page);
      assert.equal(
        await plus.getAttribute("data-shown"),
        "true",
        "the pointer on the edge's pill shows it",
      );
      assert.equal(
        await plus.evaluate((el) => getComputedStyle(el).opacity),
        "1",
      );
      const box = await plus.boundingBox();
      const pills = await page
        .locator(".react-flow__edgelabel-renderer > *")
        .evaluateAll((all) =>
          all
            .filter(
              (el) => !el.querySelector('[data-slot="studio-edge-insert"]'),
            )
            .map((el) => {
              const r = el.getBoundingClientRect();
              return { x: r.x, y: r.y, width: r.width, height: r.height };
            })
            .filter((r) => r.width > 0),
        );
      for (const pill of pills)
        assert.ok(!overlaps(box, pill), "the + is clear of every pill");
      await shot(page, name("edge-plus"));
      // Leaving the line, the + stays long enough for the pointer to reach it, then goes.
      await page.mouse.move(box.x + box.width / 2, box.y - 60);
      await page.waitForTimeout(1000);
      assert.equal(await plus.getAttribute("data-shown"), null);
      // An edge without a pill (the plain Continue to the ending): the line itself shows it.
      // At 1280 that line runs off the right edge: a wider window shows it.
      await page.setViewportSize({ width: 1600, height: 800 });
      await page.waitForTimeout(300);
      const plain = await hoverLine(page, "cn-end", "The live app");
      assert.equal(await plain.getAttribute("data-shown"), "true");
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(300);
      await hoverLine(page);
      await plus.hover();
      const glide = recordFrames(page, 450);
      await plus.click();
      assert.ok(
        (await glide) > 2,
        "the cards after the new scene glide, not jump",
      );
      await page.waitForTimeout(200);
      const [added] = await edits(page);
      assert.match(
        added,
        /stops: \[s-open, sc-arch, s-[a-z0-9-]+, sc-demo, s-end\]/,
        "the new scene is the stop after the architecture",
      );
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    `${theme}: a stop dragged over a slot marks it and opens a gap; the drop writes at once and its Undo restores the exact source`,
    async () => {
      const { page, errors, context } = await open({ query });
      const before = await boxes(page);
      const lineBefore = await mainLine(page, [
        "s-open",
        "sc-arch",
        "sc-demo",
        "s-end",
      ]);
      assert.deepEqual(
        lineBefore.map((l) => [l.kind, l.sides]),
        [
          ["continue", "right to left"],
          ["continue", "right to left"],
          ["continue", "right to left"],
        ],
        JSON.stringify(lineBefore),
      );
      const marker = await dragToSlot(page, "sc-demo", 1);
      assert.equal(await marker.getAttribute("data-active"), "true");
      // Findings 8 to 10: a card-sized dashed ghost in the gap, one short line above it, the
      // dragged card lifted with the elevated shadow.
      const ghost = await marker.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return {
          ghost: el.dataset.ghost,
          width: Math.round(r.width),
          height: Math.round(r.height),
          border: s.borderStyle,
          radius: s.borderRadius,
          top: r.top,
        };
      });
      assert.equal(ghost.ghost, "true");
      assert.ok(Math.abs(ghost.width - 292 * 0.8) <= 2, JSON.stringify(ghost));
      assert.ok(Math.abs(ghost.height - 286 * 0.8) <= 2, JSON.stringify(ghost));
      assert.equal(ghost.border, "dashed");
      const radius = await node(page, "sc-arch")
        .locator('[data-slot="studio-scene-card"]')
        .evaluate((el) => getComputedStyle(el).borderRadius);
      assert.equal(ghost.radius, radius, "the card's radius");
      const hint = page.locator('[data-slot="studio-slot-hint"]');
      assert.equal(await hint.count(), 1, "one hint");
      const hintBox = await hint.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return {
          top: r.top,
          bottom: r.bottom,
          height: r.height,
          line: parseFloat(getComputedStyle(el).lineHeight),
          text: el.textContent,
        };
      });
      // On the ghost's top edge as its legend, clear of every line (critic r8: it grazed the go-to
      // line above and read as that line's label).
      assert.ok(
        Math.abs((hintBox.top + hintBox.bottom) / 2 - ghost.top) < 1,
        `on the ghost's top edge: ${hintBox.top} to ${hintBox.bottom} over ${ghost.top}`,
      );
      const hintClearance = await hint.evaluate((el) => {
        const r = el.getBoundingClientRect();
        let nearest = Infinity;
        for (const path of document.querySelectorAll(
          ".react-flow__edge path.react-flow__edge-path",
        )) {
          const m = path.getScreenCTM();
          const total = path.getTotalLength();
          for (let at = 0; at <= total; at += 2) {
            const p = path.getPointAtLength(at);
            const { x, y } = new DOMPoint(p.x, p.y).matrixTransform(m);
            const dx = Math.max(r.left - x, 0, x - r.right);
            const dy = Math.max(r.top - y, 0, y - r.bottom);
            nearest = Math.min(nearest, Math.hypot(dx, dy));
          }
        }
        return nearest;
      });
      console.log(
        `# the hint stands ${hintClearance.toFixed(1)} px off the nearest line`,
      );
      assert.ok(
        hintClearance >= 12,
        `clear of every line: ${hintClearance} px`,
      );
      assert.ok(hintBox.height < hintBox.line * 2, "one line");
      assert.equal(hintBox.text, "Drop here · stop 2 of 4");
      const shadow = (id) =>
        node(page, id)
          .locator('[data-slot="studio-scene-card"]')
          .evaluate((el) => getComputedStyle(el).boxShadow);
      const lifted = await shadow("sc-demo");
      assert.notEqual(lifted, "none", "the dragged card is lifted");
      assert.notEqual(lifted, await shadow("s-end"), "above a resting card");
      const during = await boxes(page);
      assert.ok(
        during["s-open"][0] < before["s-open"][0],
        "the stop before the slot steps left",
      );
      assert.ok(
        during["sc-arch"][0] > before["sc-arch"][0],
        "the stop after the slot steps right",
      );
      assert.deepEqual(
        during["s-end"],
        before["s-end"],
        "a card away from the slot stays",
      );
      await shot(page, name("drag-gap"));
      await page.mouse.up();
      await page.waitForTimeout(400);
      const writes = await edits(page);
      assert.equal(writes.length, 1, "written at once");
      // The move, and the main line's continues following it (finding 6).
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
      assert.equal(writes[0], moved.text);
      // The same look after the drop: each line a solid Continue from the right port, and the
      // labels follow the scene they lead to.
      const lineAfter = await mainLine(page, [
        "s-open",
        "sc-demo",
        "sc-arch",
        "s-end",
      ]);
      assert.deepEqual(
        lineAfter.map((l) => [l.kind, l.dash, l.sides]),
        lineBefore.map((l) => [l.kind, l.dash, l.sides]),
        JSON.stringify(lineAfter),
      );
      assert.deepEqual(
        lineAfter.map((l) => l.label),
        [lineBefore[1].label, lineBefore[0].label, lineBefore[2].label],
      );
      assert.deepEqual(await linesThroughPills(page), []);
      const toast = page.locator("[data-sonner-toast]");
      await toast.waitFor();
      assert.ok(
        ((await toast.textContent()) ?? "").includes(await status(page)),
        "the message is the announcement",
      );
      const controls = await page
        .locator('[data-slot="studio-map"] .react-flow__panel')
        .filter({ has: page.getByRole("button", { name: "Fit view" }) })
        .boundingBox();
      assert.ok(controls, "the zoom controls are drawn");
      assert.ok(
        !overlaps(await toast.boundingBox(), controls),
        "the message stays clear of the zoom controls",
      );
      await shot(page, name("undo-message"));
      await toast.getByRole("button", { name: "Undo" }).click();
      await page.waitForTimeout(400);
      const all = await edits(page);
      assert.equal(all.length, 2);
      assert.equal(all[1], mixed, "Undo restores the exact previous source");
      assert.deepEqual(await boxes(page), before, "and every card's place");
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    `${theme}: a detail scene's port shows on hover; a line from it is a labelled Continue edge, and nothing is drawn back`,
    async () => {
      const { page, errors, context } = await open({ query });
      const detail = node(page, "sc-detail");
      const right = detail.locator('[data-port="right"]');
      const opacity = () =>
        right.evaluate((el) => Number(getComputedStyle(el).opacity));
      assert.equal(await opacity(), 0, "unselected and away, no port");
      await detail.hover();
      await page.waitForTimeout(250);
      assert.equal(await opacity(), 1, "the pointer on the card shows it");
      assert.equal(
        await detail.evaluate((el) => el.classList.contains("selected")),
        false,
        "without selecting the card",
      );
      // Finding 14: named, with a tooltip saying what it does.
      assert.equal(
        await right.getAttribute("aria-label"),
        "Draw a link to another stop",
      );
      const port = await centreOf(right);
      // The whole visible port is on top: its centre, which straddles the card's edge over the
      // picture band, hits the port and not the card beneath (both themes run this check).
      assert.equal(
        await page.evaluate(
          ({ x, y }) =>
            !!document.elementFromPoint(x, y)?.closest('[data-port="right"]'),
          port,
        ),
        true,
        "the port's centre hits the port",
      );
      await page.mouse.move(port.x, port.y, { steps: 4 });
      const tip = page.getByRole("tooltip");
      await tip.waitFor();
      assert.equal(
        ((await tip.textContent()) ?? "").trim(),
        "Draw a link to another stop",
      );
      await shot(page, name("onward-port"));
      const from = await centreOf(right);
      const to = await node(page, "sc-demo").boundingBox();
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 10, from.y + 10, { steps: 4 });
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
        steps: 14,
      });
      await page.mouse.up();
      await page.waitForTimeout(250);
      assert.equal(
        await page
          .locator('[data-slot="studio-pending-preview"]')
          .textContent(),
        "New Continue from “Detail: lineage” to “The live app”.",
      );
      await page.locator('[data-slot="studio-confirm"]').click();
      await page.waitForTimeout(400);
      const [linked] = await edits(page);
      assert.match(
        linked,
        /- id: cn-new\n {6}from: sc-detail\n {6}to: sc-demo\n {6}meaning: continue\n/,
      );
      const edge = page.locator('.react-flow__edge[data-id="cn-new"]');
      await edge.waitFor();
      const pills = await page
        .locator(".react-flow__edgelabel-renderer")
        .textContent();
      assert.match(pills ?? "", /Continue/, "the onward link is labelled");
      // It names where it leads, as the route's pills do (critic 2026-11-08).
      assert.equal(
        await page
          .locator(
            '[data-slot="studio-edge-label"][data-edge-id="cn-new"] [data-slot="studio-edge-text"]',
          )
          .textContent(),
        "· The live app",
      );
      await page.waitForTimeout(300);
      assert.deepEqual(
        await linesThroughPills(page),
        [],
        "the onward line joins no pill, and no line crosses one",
      );
      assert.equal(
        await page
          .locator(
            '.react-flow__edge[data-id^="route:"][data-id$=">sc-detail"]',
          )
          .count(),
        0,
        "no return line is drawn on its own",
      );
      await page.mouse.click(5, 400);
      await page.waitForTimeout(200);
      await shot(page, name("detail-onward"));
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    `${theme}: the map draws the dot paper, not a plain background`,
    async () => {
      const { page, errors, context } = await open({ query });
      const ground = page.locator('[data-slot="studio-map"] .dot-ground');
      assert.equal(await ground.count(), 1, "one dot ground");
      assert.equal(
        await page
          .locator('[data-slot="studio-map"] .react-flow__background')
          .evaluateAll(
            (all) => all.filter((b) => !b.matches(".dot-ground")).length,
          ),
        0,
        "no plain background under it",
      );
      // Finding 16: the first view shows every row top to bottom, the detail scene among
      // them, with even margins above and below.
      const view = await page.evaluate(() => {
        const pane = document
          .querySelector('[data-slot="studio-map"]')
          .getBoundingClientRect();
        const items = [
          ...document.querySelectorAll(
            '.react-flow__node-studio-card, [data-slot="studio-edge-label"]',
          ),
        ].map((el) => el.getBoundingClientRect());
        return {
          above: Math.min(...items.map((r) => r.top)) - pane.top,
          below: pane.bottom - Math.max(...items.map((r) => r.bottom)),
        };
      });
      assert.ok(view.above >= 24 && view.below >= 24, JSON.stringify(view));
      assert.ok(Math.abs(view.above - view.below) <= 12, JSON.stringify(view));
      // Finding 17: a label that fits between its cards shows whole; the go-to's has its lane;
      // a longer one is cut at rest with its full text as the tooltip.
      const cut = (id) =>
        page
          .locator(`[data-slot="studio-edge-label"][data-edge-id="${id}"]`)
          .evaluate((el) => {
            const text = el.querySelector('[data-slot="studio-edge-text"]');
            return {
              cut: text.scrollWidth > text.clientWidth,
              title: el.getAttribute("title"),
            };
          });
      assert.deepEqual(await cut("cn-demo"), {
        cut: false,
        title: "Continue · See it live",
      });
      assert.equal((await cut("cn-short")).cut, false);
      assert.equal((await cut("cn-arch")).title, "Continue · The architecture");
      await shot(page, name("dot-paper"));
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    `${theme}: an empty story shows Add first scene, card-sized and centred at 0.8, and it opens the chooser`,
    async () => {
      const { page, errors, context } = await open({
        harness: "chooser",
        query: `fixture=empty&theme=${theme}`,
      });
      const first = page.locator('[data-slot="studio-add-first"]');
      const box = await first.boundingBox();
      const pane = await page
        .locator('[data-slot="studio-map"] .react-flow')
        .boundingBox();
      assert.ok(Math.abs(box.width - 292 * 0.8) <= 2, `width ${box.width}`);
      assert.ok(Math.abs(box.height - 286 * 0.8) <= 2, `height ${box.height}`);
      assert.ok(
        Math.abs(box.x + box.width / 2 - (pane.x + pane.width / 2)) <= 2 &&
          Math.abs(box.y + box.height / 2 - (pane.y + pane.height / 2)) <= 2,
        "centred in the map",
      );
      assert.equal(
        await page
          .locator('[data-slot="studio-empty"] [data-slot="flow-port"]')
          .count(),
        0,
        "nothing connects to the placeholder: no port drawn",
      );
      // Findings 11 to 13: the outline's words, in the foreground colour at medium weight with
      // a +, named by its action.
      assert.equal(await first.getAttribute("aria-label"), "Add first stop");
      assert.ok(
        ((await first.textContent()) ?? "").includes(
          "This story has no stops yet",
        ),
      );
      const label = first.getByText("Add first stop", { exact: true });
      const look = await label.evaluate((el) => {
        const probe = document.createElement("span");
        probe.className = "text-foreground";
        el.parentElement.appendChild(probe);
        const fg = getComputedStyle(probe).color;
        probe.remove();
        const s = getComputedStyle(el);
        return { color: s.color === fg, weight: s.fontWeight };
      });
      assert.deepEqual(look, { color: true, weight: "500" });
      assert.equal(await first.locator("svg").count(), 1, "a + glyph");
      // Critic r8: the caption drifted from its title, as far as the icon stood from it.
      const gaps = await label.evaluate((el) => {
        const title = el.getBoundingClientRect();
        const icon = el
          .closest("button")
          .querySelector('[aria-hidden="true"]')
          .getBoundingClientRect();
        const caption = el.nextElementSibling.getBoundingClientRect();
        return {
          icon: title.top - icon.bottom,
          caption: caption.top - title.bottom,
        };
      });
      assert.ok(
        gaps.caption >= 0 && gaps.caption < gaps.icon,
        `the caption stays with its title: ${JSON.stringify(gaps)}`,
      );
      // One primary action: the placeholder. The outline's Add first scene is there, quiet
      // (critic 2026-11-08): no button on the page is filled with the primary colour.
      assert.equal(
        await page.locator('[data-slot="studio-outline-add-first"]').count(),
        1,
      );
      const filled = await page.evaluate(() => {
        const probe = document.createElement("span");
        probe.className = "bg-primary";
        document.body.appendChild(probe);
        const primary = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return [...document.querySelectorAll("button, a")]
          .filter((el) => getComputedStyle(el).backgroundColor === primary)
          .map((el) => el.dataset.slot ?? el.textContent);
      });
      assert.deepEqual(filled, [], "no filled primary button");
      await shot(page, name("empty-placeholder"));
      await first.click();
      await page.locator('[data-slot="studio-chooser"]').waitFor();
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

await check(
  "keyboard: Tab into the map, the arrow keys to a line, Tab to its +, Enter adds the scene there and the new card takes focus",
  async () => {
    const { page, errors, context } = await open({ query: "fixture=mixed" });
    const known = await page.evaluate(() =>
      [...document.querySelectorAll(".react-flow__node-studio-card")].map(
        (n) => n.dataset.id,
      ),
    );
    // The real key path: Tab into the map (one Tab stop), the arrow keys along the roving
    // order (a card, then the lines that leave it) to the line after "The architecture", then
    // Tab to its +.
    const at = () =>
      page.evaluate(() => ({
        map: Boolean(
          document.activeElement?.closest('[data-slot="studio-map"]'),
        ),
        id: document.activeElement?.getAttribute("data-id") ?? null,
      }));
    let tabs = 0;
    while (!(await at()).map && tabs < 40) {
      await page.keyboard.press("Tab");
      tabs += 1;
    }
    assert.ok((await at()).map, "Tab reaches the map");
    let arrows = 0;
    while ((await at()).id !== "cn-demo" && arrows < 20) {
      await page.keyboard.press("ArrowRight");
      arrows += 1;
    }
    assert.equal((await at()).id, "cn-demo", "the arrow keys reach the line");
    await page.waitForTimeout(150);
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => ({
      slot: document.activeElement?.getAttribute("data-slot"),
      name: document.activeElement?.getAttribute("aria-label"),
    }));
    assert.deepEqual(focused, {
      slot: "studio-edge-insert",
      name: "Add a stop after The architecture",
    });
    assert.equal(await plusOf(page).getAttribute("data-shown"), "true");
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      (n) =>
        document.querySelectorAll(".react-flow__node-studio-card").length > n,
      known.length,
    );
    await page.waitForTimeout(400);
    const fresh = await page.evaluate(
      () => document.activeElement?.closest(".react-flow__node")?.dataset.id,
    );
    assert.ok(
      fresh && !known.includes(fresh),
      `the new card has focus: ${fresh}`,
    );
    assert.match(
      (await edits(page))[0],
      /stops: \[s-open, sc-arch, s-[a-z0-9-]+, sc-demo, s-end\]/,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

await check(
  "reduced motion: the cards jump to their places, nothing glides",
  async () => {
    const { page, errors, context } = await open({
      query: "fixture=mixed",
      reducedMotion: "reduce",
    });
    const plus = await hoverLine(page);
    // The page's reduced-motion rule leaves a token 0.01 ms; the + itself names no transition.
    assert.ok(
      parseFloat(
        await plus.evaluate((el) => getComputedStyle(el).transitionDuration),
      ) < 0.001,
    );
    await plus.hover();
    const frames = recordFrames(page, 450);
    await plus.click();
    assert.ok((await frames) <= 2, "one jump");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

for (const theme of ["light", "dark"]) {
  await check(`390 ${theme}: the phone map and empty story`, async () => {
    const name = (state) => `390-${theme}-${state}`;
    {
      const { page, errors, context } = await open({
        width: 390,
        height: 844,
        query: `fixture=mixed&phone=1&theme=${theme}`,
      });
      assert.equal(
        await page.locator('[data-slot="studio-edge-insert"]').count(),
        0,
        "the phone map is read-only: no +",
      );
      assert.equal(
        await page.locator('[data-slot="studio-map"] .dot-ground').count(),
        1,
      );
      await shot(page, name("map-dot-paper"));
      assert.deepEqual(errors, []);
      await context.close();
    }
    {
      const { page, errors, context } = await open({
        harness: "chooser",
        width: 390,
        height: 844,
        query: `fixture=empty&phone=1&theme=${theme}`,
      });
      await shot(page, name("empty-placeholder"));
      assert.deepEqual(errors, []);
      await context.close();
    }
  });
}

// Map fix round 3 (critic f6 C6, C7; groups review B1, B3; map leftovers M3).

/** Every line's sampled points on screen, by line id. */
const linePoints = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".react-flow__edge")].map((edge) => {
      const path = edge.querySelector("path.react-flow__edge-path");
      const kind = path.getAttribute("data-edge-kind");
      const m = path.getScreenCTM();
      const length = path.getTotalLength();
      const points = [];
      for (let at = 0; at <= length; at += 4) {
        const p = path.getPointAtLength(at);
        points.push({
          x: p.x * m.a + p.y * m.c + m.e,
          y: p.x * m.b + p.y * m.d + m.f,
        });
      }
      return { id: edge.getAttribute("data-id"), kind, points };
    }),
  );
const frameOf = (page, id) =>
  page.locator(`[data-slot="studio-section-frame"][data-section-id="${id}"]`);
const ghostBox = (page) =>
  page.locator('[data-slot="studio-route-slot"][data-ghost]').boundingBox();
/** The drawn (scaled) card inside a map node: the element a lift draws in. */
const liftedBox = (page, id) =>
  page.evaluate((id) => {
    const nodeEl = document.querySelector(`.react-flow__node[data-id="${id}"]`);
    const card = [...nodeEl.querySelectorAll("*")].find(
      (el) => getComputedStyle(el).scale !== "none",
    );
    const r = (card ?? nodeEl).getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, scaled: !!card };
  }, id);

/** Holds the open group frame by its handle so its first card's centre sits at slot 0. */
/**
 * What a held drag draws that it should not (critic 2026-11-08, mid-drag artifacts): a resting
 * drop caret seen over a card, a line or pill of a held card still drawn (it peeks from under the
 * card), and a line inside the held group that the dragged frame's fill covers. Per line: is it
 * drawn, is its pill, is the pill the topmost thing at its centre, and is the line the topmost
 * thing a quarter and three quarters along.
 */
async function dragArtifacts(page, dragged = null) {
  return page.evaluate((dragged) => {
    const seen = (el) => {
      for (let e = el; e; e = e.parentElement)
        if (parseFloat(getComputedStyle(e).opacity) < 0.01) return false;
      return true;
    };
    // A caret takes no pointer, so its paint order is read from the node layers; the hint stands
    // in its own layer over them (critic r6).
    const layer = (el) =>
      Number(getComputedStyle(el.closest(".react-flow__node") ?? el).zIndex) ||
      0;
    const cards = [
      ...document.querySelectorAll(".react-flow__node-studio-card"),
    ].map((n) => ({
      id: n.dataset.id,
      r: n.getBoundingClientRect(),
      z: layer(n),
    }));
    const overlaps = (a, b) =>
      a.left < b.right &&
      b.left < a.right &&
      a.top < b.bottom &&
      b.top < a.bottom;
    // A pill lies in the edge label layer, under every node with a z-index of 0 or more.
    const pills = [
      ...document.querySelectorAll('[data-slot="studio-edge-label"]'),
    ]
      .filter(seen)
      .map((el) => ({ id: el.dataset.edgeId, r: el.getBoundingClientRect() }));
    const carets = [];
    // Every caret but the ghost (the place the card lands, under it): a resting one, the
    // own-place one, and any hint shown (critic 2026-11-08 r2).
    for (const el of document.querySelectorAll(
      '[data-slot="studio-route-slot"]:not([data-ghost]), [data-slot="studio-slot-hint"]',
    )) {
      if (!seen(el)) continue;
      const r = el.getBoundingClientRect();
      const what =
        el.dataset.slot === "studio-slot-hint"
          ? `hint "${el.textContent}"`
          : el.dataset.slotIndex;
      const hint = el.dataset.slot === "studio-slot-hint";
      for (const card of cards)
        if (
          overlaps(r, card.r) &&
          layer(el) >= card.z &&
          !(hint && card.id === dragged)
        )
          carets.push(`${what} over ${card.id}`);
      if (el.dataset.slot === "studio-route-slot")
        for (const pill of pills)
          if (overlaps(r, pill.r) && layer(el) >= 0)
            carets.push(`${what} through the ${pill.id} pill`);
    }
    // The hint's seat on the ghost's top edge is over the rim of the card in hand, which is why that
    // one card, by its id, alone is let off the rule above. In its place: the hint covers nothing a person
    // reads on the card or frame in hand, each word and icon by its own rect.
    const inkOf = (root) => {
      const ink = [];
      for (const icon of root.querySelectorAll("svg"))
        if (seen(icon))
          ink.push({
            what: `icon ${icon.getAttribute("class") ?? ""}`,
            r: icon.getBoundingClientRect(),
          });
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const text = walk.currentNode.textContent.trim();
        if (!text || !seen(walk.currentNode.parentElement)) continue;
        const range = document.createRange();
        range.selectNodeContents(walk.currentNode);
        for (const r of range.getClientRects())
          ink.push({ what: `"${text}"`, r });
      }
      return ink.filter(({ r }) => r.width > 0 && r.height > 0);
    };
    const hints = [
      ...document.querySelectorAll('[data-slot="studio-slot-hint"]'),
    ].filter(seen);
    const inHand = [
      ...document.querySelectorAll(
        ".react-flow__node.studio-lifted, .react-flow__node.studio-frame-node",
      ),
    ].flatMap(inkOf);
    const hintOver = hints.flatMap((el) =>
      inHand
        .filter(({ r }) => overlaps(el.getBoundingClientRect(), r))
        .map(({ what }) => what),
    );
    const hintGap = hints.length
      ? Math.min(
          ...inHand.map(({ r }) => {
            const box = hints[0].getBoundingClientRect();
            return Math.hypot(
              Math.max(box.left - r.right, 0, r.left - box.right),
              Math.max(box.top - r.bottom, 0, r.top - box.bottom),
            );
          }),
        )
      : null;
    const shown = [];
    for (const g of document.querySelectorAll(".react-flow__edge")) {
      const id = g.dataset.id;
      const pill = document.querySelector(
        `[data-slot="studio-edge-label"][data-edge-id="${id}"]`,
      );
      const path = g.querySelector("path.react-flow__edge-path, path");
      if (!path) continue;
      const total = path.getTotalLength();
      const m = path.getScreenCTM();
      const at = (f) => {
        const p = path.getPointAtLength(total * f);
        return new DOMPoint(p.x, p.y).matrixTransform(m);
      };
      const pillSeen = pill && seen(pill);
      const pr = pill?.getBoundingClientRect();
      const pillTop = pr
        ? pill.contains(
            document.elementFromPoint(
              pr.left + pr.width / 2,
              pr.top + pr.height / 2,
            ),
          )
        : null;
      shown.push({
        id,
        line: seen(g),
        pill: pill ? pillSeen : null,
        pillTop,
        hits: [0.25, 0.75].map((f) => {
          const p = at(f);
          const top = document.elementFromPoint(p.x, p.y);
          return Boolean(top && (g.contains(top) || pill?.contains(top)));
        }),
      });
    }
    return {
      carets,
      edges: shown,
      hints: hints.length,
      hintOver,
      hintGap,
      inHand: inHand.map(({ what }) => what),
    };
  }, dragged);
}

async function holdFrameAtFirstSlot(page) {
  await page
    .locator(
      '[data-slot="studio-section-card"][data-section-id="se-group"] [data-slot="studio-section-expand"]',
    )
    .click();
  await frameOf(page, "se-group").waitFor();
  await page.waitForTimeout(700);
  const handle = await frameOf(page, "se-group")
    .locator('[data-slot="studio-section-frame-handle"]')
    .boundingBox();
  const box = await frameOf(page, "se-group").boundingBox();
  const zoom = await page.evaluate(
    () =>
      new DOMMatrix(
        getComputedStyle(document.querySelector(".react-flow__viewport"))
          .transform,
      ).a,
  );
  const first = await node(page, "s-open").boundingBox();
  // The frame's drag point: its first card's centre (FRAME.pad + CARD.width / 2 in, FRAME.top
  // + CARD.height / 2 down).
  const hot = { x: box.x + 166 * zoom, y: box.y + 191 * zoom };
  const target = { x: first.x - 30 * zoom, y: first.y + first.height / 2 };
  const grab = {
    x: handle.x + handle.width * 0.4,
    y: handle.y + handle.height / 2,
  };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 8, grab.y + 8, { steps: 3 });
  await page.mouse.move(grab.x + target.x - hot.x, grab.y + target.y - hot.y, {
    steps: 16,
  });
  await page.waitForTimeout(450);
}

for (const theme of ["light", "dark"]) {
  const name = (state) => `1280-${theme}-${state}`;

  await check(
    `${theme}: C6 a dragged group frame opens a gap its own width: the stop it displaces stands clear of it, the ghost is the frame's size`,
    async () => {
      const { page, errors, context } = await open({
        harness: "groups",
        query: `fixture=grouped&theme=${theme}`,
      });
      await holdFrameAtFirstSlot(page);
      const frame = await frameOf(page, "se-group").boundingBox();
      const ghost = await ghostBox(page);
      assert.ok(ghost, "the gap shows its ghost");
      assert.ok(
        Math.abs(ghost.width - frame.width) <= 4 &&
          Math.abs(ghost.height - frame.height) <= 4,
        `ghost ${Math.round(ghost.width)}x${Math.round(ghost.height)} is the frame's ${Math.round(frame.width)}x${Math.round(frame.height)}`,
      );
      for (const id of ["s-open", "s-end"]) {
        const card = await node(page, id).boundingBox();
        assert.ok(
          !overlaps(frame, card),
          `${id} (${Math.round(card.x)}) stands clear of the dragged frame (${Math.round(frame.x)} to ${Math.round(frame.x + frame.width)})`,
        );
      }
      await shot(page, name("frame-drag-gap"));
      await page.mouse.up();
      await page.waitForTimeout(900);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    `${theme}: mid-drag the drop caret stands over no card, a held card's lines and pills are not drawn, and a held group's inner line stays above its frame`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      await dragToSlot(page, "sc-demo", 1);
      const card = await dragArtifacts(page, "sc-demo");
      assert.deepEqual(card.carets, [], "the gap is the cue");
      assert.equal(card.hints, 1, "the hint shows");
      for (const part of ['"Web demo"', "lucide-grip-vertical"])
        assert.ok(
          card.inHand.some((what) => what.includes(part)),
          `${part} is read on the card in hand: ${card.inHand.join(", ")}`,
        );
      assert.deepEqual(
        card.hintOver,
        [],
        "the hint covers none of the card's words or icons",
      );
      console.log(
        `# the hint stands ${card.hintGap.toFixed(1)} px off the held card's words and icons`,
      );
      for (const id of ["cn-demo", "cn-end"]) {
        const line = card.edges.find((e) => e.id === id);
        assert.ok(line, `${id} is in the map`);
        assert.equal(line.line, false, `${id} (a held end) is not drawn`);
        assert.notEqual(line.pill, true, `${id}'s pill is not drawn`);
      }
      await shot(page, name("drag-gap-clean"));
      await page.mouse.up();
      await page.waitForTimeout(900);
      const after = await dragArtifacts(page);
      for (const id of ["cn-demo", "cn-end"])
        assert.equal(
          after.edges.find((e) => e.id === id)?.line,
          true,
          `${id} is drawn again after the drop`,
        );
      await context.close();

      const grouped = await open({
        harness: "groups",
        query: `fixture=grouped&theme=${theme}`,
      });
      await holdFrameAtFirstSlot(grouped.page);
      const frame = await dragArtifacts(grouped.page);
      assert.deepEqual(frame.carets, [], "no caret over the dragged frame");
      assert.equal(frame.hints, 1, "the hint shows");
      assert.ok(
        frame.inHand.some((what) => what.includes("Collapse section")),
        `the frame's header is read: ${frame.inHand.join(", ")}`,
      );
      assert.deepEqual(
        frame.hintOver,
        [],
        "the hint covers none of the frame's words or icons",
      );
      console.log(
        `# the hint stands ${frame.hintGap.toFixed(1)} px off the held frame's words and icons`,
      );
      const inner = frame.edges.find((e) => e.id === "cn-demo");
      assert.ok(inner, "the group's inner line is in the map");
      assert.equal(inner.line, true, "the inner line moves with its frame");
      assert.equal(inner.pill, true, "with its pill");
      assert.equal(
        inner.pillTop,
        true,
        "its pill is drawn above the frame's fill, not faded under it",
      );
      assert.deepEqual(
        inner.hits,
        [true, true],
        "the inner line is drawn above the frame's fill",
      );
      for (const id of ["cn-arch", "cn-end"])
        assert.equal(
          frame.edges.find((e) => e.id === id)?.line,
          false,
          `${id} (one held end) is not drawn`,
        );
      await shot(grouped.page, name("frame-drag-clean"));
      await grouped.page.mouse.up();
      await grouped.page.waitForTimeout(900);
      assert.deepEqual([...errors, ...grouped.errors], []);
      await grouped.context.close();
    },
  );

  await check(
    `${theme}: held over its own place, no caret draws over the held card or through a pill and no hint shows (the sentence is still said); Escape does not end a pointer drag, the release and a cancelled touch bring the held card's lines back`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      const box = await node(page, "sc-demo").boundingBox();
      const grab = { x: box.x + box.width / 2, y: box.y + 16 };
      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x + 12, grab.y + 12, { steps: 4 });
      await page.waitForTimeout(350);
      const held = await dragArtifacts(page);
      assert.deepEqual(held.carets, [], "carets and hints lie under");
      assert.equal(
        held.edges.find((e) => e.id === "cn-demo")?.line,
        false,
        "the drag holds the card (its lines are not drawn)",
      );
      await shot(page, name("drag-held"));
      // Over its own place the caret lies under the held card. The held card would cover a
      // hint line above it (review 2026-11-08 r3: dead UI), so none shows; the sentence is
      // still the caret's description and said by the sr-only line.
      const own = await node(page, "slot:2").boundingBox();
      await page.mouse.move(
        own.x + own.width / 2,
        own.y + own.height / 2 - (box.height / 2 - 16),
        { steps: 12 },
      );
      await page.waitForTimeout(350);
      const caret = page.locator(
        '.react-flow__node[data-id="slot:2"] [data-slot="studio-route-slot"]',
      );
      assert.equal(await caret.getAttribute("data-active"), "true");
      assert.equal(
        await page.locator('[data-slot="studio-slot-hint"]').count(),
        0,
        "no hint line over its own place",
      );
      const sentence = await page
        .locator(
          '.react-flow__node[data-id="slot:2"] [data-slot="studio-slot-sentence"]',
        )
        .textContent();
      assert.ok(sentence?.trim(), "the own place's sentence is there to say");
      assert.equal(await caret.getAttribute("aria-description"), sentence);
      const stays = await dragArtifacts(page);
      assert.deepEqual(stays.carets, [], "the own-place caret lies under");
      await shot(page, name("drag-own-place"));
      // Escape does not end a pointer drag (React Flow has no Escape cancel and the map adds
      // none): the card stays held, its lines hidden, until the release.
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      const escaped = await dragArtifacts(page);
      for (const id of ["cn-demo", "cn-end"])
        assert.equal(
          escaped.edges.find((e) => e.id === id)?.line,
          false,
          `${id} is still not drawn after Escape, before the release`,
        );
      await page.mouse.up();
      await page.waitForTimeout(900);
      const back = await dragArtifacts(page);
      for (const id of ["cn-demo", "cn-end"]) {
        const line = back.edges.find((e) => e.id === id);
        assert.equal(line?.line, true, `${id} is drawn after the release`);
        assert.notEqual(
          line?.pill,
          false,
          `${id}'s pill (if it has one) is drawn after the release`,
        );
      }
      await context.close();

      const touch = await open({
        query: `fixture=mixed&theme=${theme}`,
        hasTouch: true,
      });
      const cdp = await touch.context.newCDPSession(touch.page);
      const tbox = await node(touch.page, "sc-demo").boundingBox();
      const at = (dx) => [
        { x: tbox.x + tbox.width / 2 + dx, y: tbox.y + 16 + dx, id: 1 },
      ];
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: at(0),
      });
      for (const dx of [4, 8, 12, 16, 20, 24])
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: at(dx),
        });
      await touch.page.waitForTimeout(350);
      assert.equal(
        (await dragArtifacts(touch.page)).edges.find((e) => e.id === "cn-demo")
          ?.line,
        false,
        "the touch drag holds the card",
      );
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchCancel",
        touchPoints: [],
      });
      await touch.page.waitForTimeout(900);
      const after = await dragArtifacts(touch.page);
      for (const id of ["cn-demo", "cn-end"])
        assert.equal(
          after.edges.find((e) => e.id === id)?.line,
          true,
          `${id} is drawn after a cancelled touch`,
        );
      assert.deepEqual([...errors, ...touch.errors], []);
      await touch.context.close();
    },
  );

  await check(
    `${theme}: C7 after a group moves along the route its lines re-route cleanly: the main line continues, no jog on a row, nothing under the message or off the map`,
    async () => {
      const { page, errors, context } = await open({
        harness: "groups",
        query: `fixture=grouped&theme=${theme}`,
      });
      await holdFrameAtFirstSlot(page);
      await page.mouse.up();
      // The frame's glide and its cards' settle, then the lines are read at rest.
      await page.waitForTimeout(1200);
      const lines = await mainLine(page, ["sc-demo", "s-open", "s-end"]);
      for (const line of lines)
        assert.equal(line.kind, "continue", JSON.stringify(lines));
      const toast = await page
        .locator("[data-sonner-toast]")
        .first()
        .boundingBox();
      assert.ok(toast, "the move says what it did, with Undo");
      const drawn = await page.evaluate(() =>
        [...document.querySelectorAll(".react-flow__node")]
          .filter((n) => !n.dataset.id.startsWith("slot:"))
          .map((n) => n.getBoundingClientRect()),
      );
      const extent = {
        left: Math.min(...drawn.map((r) => r.left)) - 64,
        right: Math.max(...drawn.map((r) => r.right)) + 64,
        top: Math.min(...drawn.map((r) => r.top)) - 96,
        bottom: Math.max(...drawn.map((r) => r.bottom)) + 96,
      };
      for (const { id, kind, points } of await linePoints(page)) {
        const ys = points.map((p) => p.y);
        const rise = Math.abs(points.at(-1).y - points[0].y);
        // A main-line link (continue or route) between two stops on a row runs straight across.
        if (rise < 24 && (kind === "continue" || kind === "route"))
          assert.ok(
            Math.max(...ys) - Math.min(...ys) <= 1.5 || rise >= 24,
            `${id} runs level along its row (a ${Math.round(Math.max(...ys) - Math.min(...ys))} px jog)`,
          );
        for (const p of points) {
          assert.ok(
            !(
              p.x > toast.x &&
              p.x < toast.x + toast.width &&
              p.y > toast.y &&
              p.y < toast.y + toast.height
            ),
            `${id} runs under the message at ${Math.round(p.x)},${Math.round(p.y)}`,
          );
          assert.ok(
            p.x >= extent.left &&
              p.x <= extent.right &&
              p.y >= extent.top &&
              p.y <= extent.bottom,
            `${id} runs off the map at ${Math.round(p.x)},${Math.round(p.y)}`,
          );
        }
      }
      await shot(page, name("frame-moved-lines"));
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    `${theme}: B1 picked cards drag as one block: the gap is the block's width, the drop is one reorder with one Undo`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      await node(page, "sc-arch").click({ position: { x: 60, y: 14 } });
      await node(page, "sc-demo").click({
        position: { x: 60, y: 14 },
        modifiers: ["Shift"],
      });
      await page.waitForTimeout(300);
      const before = await edits(page);
      const arch0 = await node(page, "sc-arch").boundingBox();
      const demo0 = await node(page, "sc-demo").boundingBox();
      // Slot 0's point: 30 map units before the first stop, on its middle (routeSlots).
      const zoom = await page.evaluate(
        () =>
          new DOMMatrix(
            getComputedStyle(document.querySelector(".react-flow__viewport"))
              .transform,
          ).a,
      );
      const first0 = await node(page, "s-open").boundingBox();
      const slot = {
        x: first0.x - 30 * zoom,
        y: first0.y + first0.height / 2,
      };
      const grab = { x: demo0.x + demo0.width / 2, y: demo0.y + 16 };
      // The block's first card (sc-arch) brought onto the first slot.
      const dx = slot.x - (arch0.x + arch0.width / 2);
      const dy = slot.y - (arch0.y + arch0.height / 2);
      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x - 12, grab.y + 4, { steps: 4 });
      await page.mouse.move(grab.x + dx, grab.y + dy, { steps: 16 });
      await page.waitForTimeout(450);
      const arch = await node(page, "sc-arch").boundingBox();
      const demo = await node(page, "sc-demo").boundingBox();
      assert.ok(
        Math.abs(demo.x - arch.x - (demo0.x - arch0.x)) <= 2,
        "the block keeps its shape while dragged",
      );
      const ghost = await ghostBox(page);
      assert.ok(ghost, "the gap shows its ghost");
      const blockWidth = demo.x + demo.width - arch.x;
      assert.ok(
        Math.abs(ghost.width - blockWidth) <= 4,
        `ghost ${Math.round(ghost.width)} is the block's ${Math.round(blockWidth)}`,
      );
      const first = await node(page, "s-open").boundingBox();
      for (const card of [arch, demo])
        assert.ok(!overlaps(card, first), "the displaced stop stands clear");
      assert.equal(
        await page.locator('[data-slot="studio-group-bar"]').count(),
        0,
        "the Group bar waits while the picks are dragged",
      );
      await shot(page, name("block-drag"));
      await page.mouse.up();
      await page.waitForTimeout(900);
      const after = await edits(page);
      assert.equal(after.length, before.length + 1, "one change");
      assert.match(await status(page), /Moved 2 stops to stops 1 to 2/);
      const toasts = page.locator("[data-sonner-toast]");
      assert.equal(await toasts.count(), 1);
      assert.equal(
        await toasts.getByRole("button", { name: "Undo" }).count(),
        1,
      );
      const lines = await mainLine(page, [
        "sc-arch",
        "sc-demo",
        "s-open",
        "s-end",
      ]);
      for (const line of lines)
        assert.equal(line.kind, "continue", JSON.stringify(lines));
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await check(
    `${theme}: M3 and B3 the lifted card draws in so the ghost shows round it; at the first slot the hint stays in view and the map holds still`,
    async () => {
      const { page, errors, context } = await open({
        query: `fixture=mixed&theme=${theme}`,
      });
      const pane = await page
        .locator('[data-slot="studio-map"] .react-flow')
        .boundingBox();
      const open0 = await node(page, "s-open").boundingBox();
      await dragToSlot(page, "sc-demo", 0);
      const ghost = await ghostBox(page);
      assert.ok(ghost, "the gap shows its ghost");
      const lifted = await liftedBox(page, "sc-demo");
      assert.ok(lifted.scaled, "the lifted card draws in");
      // At the slot the card sits on its ghost, drawn in so the dashed band shows round it.
      assert.ok(
        lifted.width <= ghost.width - 10,
        `the lifted card (${Math.round(lifted.width)}) is narrower than its ghost (${Math.round(ghost.width)})`,
      );
      const hint = await page
        .locator('[data-slot="studio-slot-hint"]')
        .boundingBox();
      assert.ok(hint, "the hint shows");
      assert.ok(
        hint.x >= pane.x + 4 && hint.x + hint.width <= pane.x + pane.width - 4,
        `the hint (${Math.round(hint.x)}) stays inside the map (${Math.round(pane.x)})`,
      );
      const open1 = await node(page, "s-open").boundingBox();
      assert.ok(
        Math.abs(open1.x - open0.x) < 240,
        `the map holds still over the slot (s-open ${Math.round(open0.x)} to ${Math.round(open1.x)})`,
      );
      await shot(page, name("left-slot-hint"));
      await page.mouse.up();
      await page.waitForTimeout(600);
      assert.deepEqual(errors, []);
      await context.close();
    },
  );
}

await browser.close();
await server.close();
if (failed) process.exitCode = 1;
