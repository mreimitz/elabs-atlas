/**
 * DG-532 browser checks of the whiteboard editor study: S4 (snapping is exact) and S7 (the whole
 * edit loop works with the keyboard alone, and focus is always visible). It starts its own
 * throwaway hosted Atlas (`pnpm dev:managed --ephemeral --port 0 --json`; never port 6181, never
 * `--db-port`), signs in, and opens the study on a hosted document.
 *
 *   node scripts/tests/whiteboard-study-browser.mjs [--modes s4,s7] [--plant snap-offset|busy100]
 *     [--out <dir>]
 *
 * S4 (`wb-small`): drags the free sticky `n3` to an edge, a centre and an equal-gap target, on the
 * negative side and the positive side of the origin, at 25%, 100% and 400% zoom (18 drags). The
 * subject is first typed 60 screen px beside its target (so every zoom starts in view), then
 * dragged to 1 px beside the target, held, and released. It asserts, for each drag:
 *   1. while held, a guide is displayed for the target (`data-guide` of the guide overlay);
 *   2. the released box (the Properties fields after release) puts the subject exactly on the
 *      target: its X equals the target's X, and the displayed line guide is at the released edge
 *      or centre, or the displayed gap equals the gap the released box really has;
 *   3. typing the released X, Y, Width and Height into the same fields gives the same geometry
 *      (the same node transform and size in the DOM).
 * The planted regression `--plant snap-offset` (a 1-board-unit offset in the resolver) turns 2 red.
 *
 * S7 (`representative-v2`, keyboard only, after the first focus): tool by letter and Enter creates a
 * sticky, Tab selects an object, arrows move (8; Shift 1), Mod+arrows resize, the connector tool
 * with Tab and Enter connects, Delete removes, Mod+Z undoes. At every step the focused element
 * shows a focus ring (a computed outline or box-shadow) and the effect is asserted from the DOM.
 *
 * Exit 0 when every assertion holds, 1 otherwise; the failing lines are printed with `FAIL`.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { WB_SMALL } from "../../src/whiteboard-study/sample-board.ts";
import {
  CANVAS_NAME,
  canvasRect,
  firstDocumentId,
  frames,
  launchBrowser,
  nodeCentre,
  openContext,
  signIn,
  startStudyServer,
  studyUrl,
  viewport,
  wheelZoom,
  waitSelectReady,
} from "./helpers/whiteboard-study-host.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { values } = parseArgs({
  options: {
    modes: { type: "string", default: "s4,s7" },
    plant: { type: "string" },
    zoom: { type: "string" },
    kind: { type: "string" },
    debug: { type: "boolean", default: false },
    out: { type: "string", default: join(root, ".local/evidence/DG-532") },
  },
});
const modes = values.modes.split(",");
await mkdir(values.out, { recursive: true });

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
};

const box = (id) => WB_SMALL.objects.find((o) => o.id === id).box;
const centreX = (b) => b.x + b.w / 2;

/** The 18 S4 scenarios: where the subject `n3` (160 wide) must land, by kind and side. */
const f1 = box("f1");
const f2 = box("f2");
const scenarios = [
  // Negative side of the origin.
  {
    side: "x<0",
    kind: "edge",
    x: box("n2").x,
    anchor: "start",
    note: "left edge on n2's left edge",
  },
  {
    side: "x<0",
    kind: "centre",
    // n1's right end (-288) lies 8 units right of the target, so its hold would shadow it.
    pastFirst: true,
    x: centreX(f1) - 80,
    anchor: "centre",
    note: "centre on frame f1's centre",
  },
  {
    side: "x<0",
    kind: "gap",
    // n1 and n2 are 48 apart; n3 (120 wide, so its edges meet no other box) goes right of n2
    // with the same 48. Left of n1 would put n3's end on frame f1's edge, an object target.
    x: box("n2").x + box("n2").w + 48,
    w: 120,
    gap: box("n2").x - (box("n1").x + box("n1").w),
    note: "an equal gap right of n2",
  },
  // Positive side.
  {
    side: "x>0",
    kind: "edge",
    x: box("s3").x,
    anchor: "start",
    note: "left edge on s3's left edge",
  },
  {
    side: "x>0",
    kind: "centre",
    x: centreX(f2) - 80,
    anchor: "centre",
    note: "centre on frame f2's centre",
  },
  {
    side: "x>0",
    kind: "gap",
    // s2 and s3 are 112 apart; n3 goes right of s3 with the same 112.
    x: box("s3").x + box("s3").w + 112,
    gap: box("s3").x - (box("s2").x + box("s2").w),
    note: "an equal gap right of s3",
  },
];

async function main() {
  const server = await startStudyServer({
    logFile: join(values.out, "study-browser-server.log"),
  });
  const browser = await launchBrowser();
  try {
    const setup = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const person = server.users.find((u) => u.key === "bea") ?? server.users[0];
    const home = await signIn(setup, server.origin, person.displayName);
    const docId = await firstDocumentId(home);
    const storageState = await setup.storageState();
    await setup.close();

    const open = async (board) => {
      const context = await openContext(browser, storageState, {
        theme: "light",
      });
      const page = await context.newPage();
      await page.goto(
        studyUrl(server.origin, docId, {
          board,
          plant: values.plant ?? undefined,
        }),
      );
      await waitSelectReady(page);
      await frames(page, 5);
      return { context, page };
    };

    if (modes.includes("s4")) await s4(await open("wb-small"));
    if (modes.includes("s7")) await s7(await open("representative-v2"));
  } finally {
    await browser.close();
    await server.stop();
  }
  console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILED`);
  process.exitCode = failures === 0 ? 0 : 1;
}

// ---- S4 ---------------------------------------------------------------------------------------

/** X, Y, Width, Height as the Properties fields show them. */
const fields = (page) =>
  page.evaluate(() => {
    const read = (label) =>
      Number(document.getElementById(`wb-geometry-${label}`)?.value);
    return {
      x: read("X"),
      y: read("Y"),
      w: read("Width"),
      h: read("Height"),
    };
  });

/** Types a number into a Properties field (Enter commits). */
async function type(page, label, value) {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(String(value));
  await input.press("Enter");
  await frames(page, 2);
}

const nodeGeometry = (page, id) =>
  page.evaluate((id) => {
    const el = document.querySelector(`.react-flow__node[data-id="${id}"]`);
    return `${el.style.transform}|${el.style.width}|${el.style.height}`;
  }, id);

const guides = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-guide]")].map((g) =>
      g.getAttribute("data-guide"),
    ),
  );

async function s4({ context, page }) {
  const canvas = page.getByRole("application", { name: CANVAS_NAME });
  const outline = () =>
    page.getByRole("button", { name: /Sticky: Open question/ }).first();
  for (const zoom of values.zoom ? [Number(values.zoom)] : [0.25, 1, 4])
    for (const scenario of scenarios) {
      if (values.kind && scenario.kind !== values.kind) continue;
      const name = `S4 ${scenario.kind} ${scenario.side} at ${zoom * 100}%`;
      try {
        // Start 60 screen px right of the target: typed in board units, which depend on the zoom.
        await outline().click();
        const startX = Math.round((scenario.x + 60 / zoom) * 100) / 100;
        await type(page, "X", startX);
        await type(page, "Y", box("n3").y);
        await type(page, "Width", scenario.w ?? 160);
        // 100% view, then the outline centres the (possibly off-screen) subject.
        await canvas.focus();
        await page.keyboard.press("Control+1");
        await frames(page, 3);
        await outline().click();
        await frames(page, 4);
        if (zoom !== 1) {
          const mid = await canvasRect(page);
          const scaleNow = () =>
            page.evaluate(() => {
              const m = /scale\(([-\d.e]+)\)/.exec(
                document.querySelector(".react-flow__viewport")?.style
                  .transform ?? "",
              );
              return m ? Number(m[1]) : 0;
            });
          // The wheel delta scales the zoom exponentially, so the first wheel (from 100%) is
          // measured and each retry wheels the remaining ratio (a repeat of the same delta
          // compounded and overshot to 10%).
          let delta = zoom === 0.25 ? 100 : -200;
          let perUnit = 0;
          for (let attempt = 0; attempt < 3; attempt++) {
            const before = await scaleNow();
            await wheelZoom(
              page,
              { x: mid.x + mid.w / 2, y: mid.y + mid.h / 2 },
              delta,
            );
            await frames(page, 6);
            const after = await scaleNow();
            if (Math.abs(after - zoom) < 0.005 * zoom) break;
            if (before > 0 && after > 0 && after !== before && delta !== 0)
              perUnit = Math.log(after / before) / -delta;
            if (perUnit > 0) delta = Math.log(after / zoom) / perUnit;
          }
          await frames(page, 3);
        }
        const rect = await canvasRect(page);
        // Scroll-pan until the subject sits in the middle third of the canvas (60 px of drag
        // room to its left or right), so neither the pointer nor the target leaves the canvas.
        let centre = await nodeCentre(page, "n3");
        for (let i = 0; i < 8; i++) {
          const dx = centre.x - (rect.x + rect.w / 2);
          if (Math.abs(dx) < rect.w / 6) break;
          await page.mouse.move(rect.x + rect.w / 2, rect.y + rect.h - 40);
          await page.mouse.wheel(dx, 0);
          await frames(page, 4);
          centre = await nodeCentre(page, "n3");
        }
        // Grab the lower part of the subject: its centre can lie under a neighbour. A connector
        // can cross the subject, so take the first point (lower part first) whose topmost element
        // is the subject itself and not a connector line.
        const wanted = {
          x: centre.x,
          y: Math.max(
            rect.y + 40,
            Math.min(centre.y + centre.h * 0.3, rect.y + rect.h - 90),
          ),
        };
        const at = await page.evaluate(
          ([want, c, r]) => {
            const owns = (x, y) => {
              const e = document.elementFromPoint(x, y);
              return (
                e?.closest(".react-flow__node")?.getAttribute("data-id") ===
                  "n3" && !e.closest("svg")
              );
            };
            const ys = [];
            for (let f = 0.3; f <= 0.46; f += 0.02) ys.push(c.y + c.h * f);
            for (let f = 0.28; f >= -0.1; f -= 0.02) ys.push(c.y + c.h * f);
            const xs = [0, -0.1, 0.1, -0.2, 0.2].map((f) => c.x + c.w * f);
            for (const y of [want.y, ...ys])
              for (const x of xs)
                if (
                  y >= r.y + 40 &&
                  y <= r.y + r.h - 90 &&
                  Math.abs(x - c.x) < 120 &&
                  owns(x, y)
                )
                  return { x, y };
            return want;
          },
          [wanted, centre, rect],
        );
        if (
          at.x - 80 < rect.x ||
          at.x + 80 > rect.x + rect.w ||
          at.y < rect.y ||
          at.y > rect.y + rect.h
        )
          throw new Error(`the subject is not in view at ${at.x},${at.y}`);
        await page.mouse.move(at.x, at.y);
        if (values.debug)
          console.log(
            "DEBUG at",
            JSON.stringify(at),
            JSON.stringify(rect),
            await page.evaluate(
              ([x, y]) => {
                const e = document.elementFromPoint(x, y);
                return `${e?.tagName}.${e?.className} in ${e?.closest("[data-id]")?.getAttribute("data-id")}`;
              },
              [at.x, at.y],
            ),
          );
        await page.mouse.down();
        // Walk to 1 px beside the target. The Properties X follows the drag live, so close the
        // distance from it (the drag has a start threshold, so a fixed distance would be off).
        // The canvas starts a node drag after 4 px (`nodeDragThreshold`), measured from the
        // pointer position of the move that crosses it; that move is the drag's origin and is
        // not applied. So the first move is a fixed 6 px, and the pointer then travels from
        // there to 1 px beside the target, in steps of at most 12 px. It does not steer from the
        // live X: snap holds (capture 8 px, release 12 px) make it jump between other objects'
        // positions, which sent a steered pointer back and forth.
        const startLive = (await fields(page)).x;
        const dir = Math.sign(scenario.x - startLive) || 1;
        let px = at.x + dir * 6;
        await page.mouse.move(px, at.y);
        await frames(page, 2);
        const goal = px + (scenario.x + 1 / zoom - startLive) * zoom;
        // A held object target stays until the pointer is 12 px away (by design), so the pointer
        // that comes from afar may still hold another object's line when it reaches the target.
        // Where a line of another object lies between the start and the target within 12 px of
        // it (`pastFirst`), the pointer goes 24 px past the target first, which releases that
        // hold, and returns from there. Elsewhere that overshoot would meet a nearer line first.
        for (const via of scenario.pastFirst ? [goal + dir * 24, goal] : [goal])
          for (let step = 0; step < 80 && Math.abs(via - px) > 0.01; step++) {
            // At most 12 px per frame, so the pointer arrives as a drag and not a jump.
            px += Math.max(-12, Math.min(12, via - px));
            await page.mouse.move(px, at.y);
            await frames(page, 2);
          }
        await frames(page, 3);
        const shown = await guides(page);
        if (values.debug)
          console.log(
            "DEBUG",
            await page.evaluate(() =>
              [...document.querySelectorAll("[data-guide]")].map((g) =>
                g.outerHTML.slice(0, 220),
              ),
            ),
            JSON.stringify(await fields(page)),
            JSON.stringify(await nodeCentre(page, "n3")),
          );
        await page.mouse.up();
        await frames(page, 3);
        const released = await fields(page);
        const geometry = await nodeGeometry(page, "n3");

        // 1. A guide was displayed while held.
        check(
          `${name}: a guide is displayed while held`,
          shown.length > 0,
          shown.join(" "),
        );
        // 2. Released box equals the displayed target exactly.
        check(
          `${name}: released X equals the target X (${scenario.x}, ${scenario.note})`,
          released.x === scenario.x,
          `released ${released.x}`,
        );
        if (scenario.kind === "gap") {
          const gapShown = shown
            .filter((g) => g.startsWith("gap:"))
            .map((g) => Number(g.slice(4)));
          const left =
            scenario.side === "x<0"
              ? released.x - (box("n2").x + box("n2").w)
              : released.x - (box("s3").x + box("s3").w);
          check(
            `${name}: displayed gap equals the released gap`,
            gapShown.length > 0 &&
              gapShown.every((g) => g === left && g === scenario.gap),
            `shown ${gapShown.join(",")} released ${left} expected ${scenario.gap}`,
          );
        } else {
          const lines = shown
            .filter((g) => /^(start|centre|end):/.test(g))
            .map((g) => {
              const [anchor, at] = g.split(":");
              return { anchor, at: Number(at) };
            });
          const edge = {
            start: released.x,
            centre: released.x + released.w / 2,
            end: released.x + released.w,
          };
          // Each displayed x-axis line must sit on the released box's matching anchor.
          const onX = lines.filter(
            (l) =>
              [scenario.x, scenario.x + 80, scenario.x + 160].includes(l.at) ||
              l.at === edge[l.anchor],
          );
          check(
            `${name}: a displayed line guide is on the released ${scenario.anchor}`,
            onX.some(
              (l) =>
                l.anchor === scenario.anchor && l.at === edge[scenario.anchor],
            ),
            `guides ${shown.join(" ")} released ${JSON.stringify(released)}`,
          );
        }
        // 3. Typing the same numbers gives the same geometry.
        await type(page, "X", scenario.x - 500);
        await type(page, "Y", released.y - 100);
        for (const [label, key] of [
          ["X", "x"],
          ["Y", "y"],
          ["Width", "w"],
          ["Height", "h"],
        ])
          await type(page, label, released[key]);
        const typed = await fields(page);
        const typedGeometry = await nodeGeometry(page, "n3");
        check(
          `${name}: typing the released numbers gives the same geometry`,
          JSON.stringify(typed) === JSON.stringify(released) &&
            typedGeometry === geometry,
          `${JSON.stringify(typed)} ${typedGeometry} vs ${JSON.stringify(released)} ${geometry}`,
        );
        void canvas;
      } catch (error) {
        check(name, false, error.message.split("\n")[0]);
        await page.mouse.up().catch(() => {});
      }
    }
  await context.close();
}

// ---- S7 ---------------------------------------------------------------------------------------

/** Whether the focused element draws a focus ring (a computed outline or box-shadow). */
const focusRing = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body)
      return { ok: false, what: "nothing is focused" };
    const s = getComputedStyle(el);
    const outline = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0;
    const shadow = s.boxShadow
      .split(/,(?![^(]*\))/)
      .some(
        (part) =>
          !/^\s*rgba\(0, 0, 0, 0\)/.test(part) && part.trim() !== "none",
      );
    const label =
      el.getAttribute("aria-label") ||
      el.textContent?.trim().slice(0, 30) ||
      el.tagName;
    return {
      ok: outline || shadow,
      what: `${el.tagName.toLowerCase()} "${label}" outline=${s.outlineStyle} ${s.outlineWidth} shadow=${shadow}`,
    };
  });

async function s7({ context, page }) {
  const count = (type) =>
    page.evaluate(
      (type) =>
        [
          ...document.querySelectorAll(
            '[data-slot="whiteboard-panel"] li button',
          ),
        ].filter(
          (b) =>
            b.textContent.startsWith(`${type}:`) ||
            b.textContent.startsWith(`${type} `),
        ).length,
      type,
    );
  const step = async (name, action, assertion) => {
    try {
      await action();
      await frames(page, 4);
      const ring = await focusRing(page);
      check(`S7 ${name}: focus is visible`, ring.ok, ring.what);
      const [ok, detail] = await assertion();
      check(`S7 ${name}`, ok, detail);
    } catch (error) {
      check(`S7 ${name}`, false, error.message.split("\n")[0]);
    }
  };
  const key = (k) => page.keyboard.press(k);
  const box7 = () => fields(page);

  // First focus by keyboard alone: Tab from the document start until the canvas has it.
  let reached = false;
  await page.evaluate(() => document.body.focus());
  for (let i = 0; i < 80 && !reached; i++) {
    await key("Tab");
    reached = await page.evaluate(
      () =>
        document.activeElement?.getAttribute("aria-label") ===
        "Whiteboard canvas",
    );
  }
  check("S7 Tab reaches the canvas", reached);
  const ring0 = await focusRing(page);
  check("S7 Tab reaches the canvas: focus is visible", ring0.ok, ring0.what);

  const stickies = await count("Sticky");
  await step(
    "create: N then Enter makes a sticky",
    async () => {
      await key("n");
      await key("Enter");
      await key("Escape");
    },
    async () => {
      const now = await count("Sticky");
      return [now === stickies + 1, `${stickies} -> ${now} stickies`];
    },
  );

  // Select by keyboard: the new sticky is selected; Tab moves the selection to the next object.
  await step(
    "select: V then Tab selects an object",
    async () => {
      await key("Escape");
      await key("v");
      await key("Tab");
    },
    async () => {
      const selected = await page.evaluate(
        () =>
          document.querySelectorAll(
            '[data-slot="whiteboard-panel"] li button[aria-current]',
          ).length,
      );
      const fieldsShown = await page.evaluate(
        () => !!document.getElementById("wb-geometry-X"),
      );
      return [
        selected === 1 && fieldsShown,
        `${selected} selected, fields ${fieldsShown}`,
      ];
    },
  );

  const before = await box7();
  await step(
    "move: ArrowRight twice moves 16 units",
    async () => {
      await key("ArrowRight");
      await key("ArrowRight");
    },
    async () => {
      const after = await box7();
      return [after.x === before.x + 16, `x ${before.x} -> ${after.x}`];
    },
  );
  const afterMove = await box7();
  await step(
    "move: Shift+ArrowDown moves 1 unit",
    () => key("Shift+ArrowDown"),
    async () => {
      const after = await box7();
      return [after.y === afterMove.y + 1, `y ${afterMove.y} -> ${after.y}`];
    },
  );
  await step(
    "resize: Control+ArrowRight and Control+ArrowDown add 8 to width and height",
    async () => {
      await key("Control+ArrowRight");
      await key("Control+ArrowDown");
    },
    async () => {
      const after = await box7();
      return [
        after.w === afterMove.w + 8 && after.h === afterMove.h + 8,
        `${afterMove.w}x${afterMove.h} -> ${after.w}x${after.h}`,
      ];
    },
  );

  const connectors = await count("Connector");
  await step(
    "connect: C, Tab to a target, Enter makes a connector",
    async () => {
      await key("c");
      await key("Tab");
      await key("Enter");
    },
    async () => {
      const now = await count("Connector");
      return [now === connectors + 1, `${connectors} -> ${now} connectors`];
    },
  );

  const total = await page.evaluate(
    () =>
      document.querySelectorAll('[data-slot="whiteboard-panel"] li button')
        .length,
  );
  await step(
    "delete: Delete removes the selection",
    async () => {
      await key("Escape");
      await key("v");
      await key("Tab");
      await key("Delete");
    },
    async () => {
      const now = await page.evaluate(
        () =>
          document.querySelectorAll('[data-slot="whiteboard-panel"] li button')
            .length,
      );
      return [now < total, `${total} -> ${now} objects`];
    },
  );
  const afterDelete = await page.evaluate(
    () =>
      document.querySelectorAll('[data-slot="whiteboard-panel"] li button')
        .length,
  );
  await step(
    "undo: Control+Z restores the deleted object",
    () => key("Control+z"),
    async () => {
      const now = await page.evaluate(
        () =>
          document.querySelectorAll('[data-slot="whiteboard-panel"] li button')
            .length,
      );
      return [now === afterDelete + 1, `${afterDelete} -> ${now} objects`];
    },
  );
  void viewport;
  await context.close();
}

await main();
