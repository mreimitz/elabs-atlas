/**
 * DG-539 W2 to W4: a board's walkthrough, authored and read in the browser.
 *
 * - W2 (pointer, Light): on a board without steps the author opens the Walkthrough tab, adds a
 *   step from a selected frame, one from a selected sticky and one from a drawn area, gives the
 *   first a title and a caption, drags the last card to the top, previews the walkthrough and
 *   reloads. The board keeps three steps with the same IDs, in the new order.
 * - W3 (keyboard, Dark): the same panel by keys: Tab selects, Enter adds, typing names the step,
 *   "Draw area" and Enter take what the screen shows, Alt+Up moves a card, Delete removes one,
 *   the preview plays with the arrows and Escape ends it with the focus back on its button.
 *   Where the route between two regions of the page would be a long run of Tab presses the walk
 *   puts the focus there itself; every action is still a key.
 * - W4 (reader): the board reader plays the steps with Next, Previous and the arrows; a step's
 *   link opens it at that step; moving the camera explores, and "Back to step" or Escape returns.
 * - W10 (phone, touch): Previous, Next and Back to step are at least 44 px tall; a tap, a swipe each
 *   way and a pinch play and explore the steps.
 * - W11 (reduced motion): Next cuts the camera to the step, with no glide.
 *
 * Everything is set up through the API as `admin`; the author is `admin` too.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { loadWhiteboard } from "../../../src/spec/whiteboard-source.mjs";
import {
  EDITOR,
  SMALL,
  VIEW,
  openBoard,
  openBoardEditor,
  ownProfile,
  sharedBoards,
} from "./whiteboard-walk-boards.mjs";

const SAVE_STATUS = '[data-slot="managed-save-status"]';
const CAMERA = '[data-slot="whiteboard-camera"]';
const PANEL = '[data-slot="whiteboard-outline"]';
const TAB = '[data-slot="whiteboard-walkthrough-tab"]';
const ADD = '[data-slot="whiteboard-step-add"]';
const DRAW = '[data-slot="whiteboard-step-draw"]';
const PREVIEW = '[data-slot="whiteboard-walkthrough-preview"]';
const CARDS = '[data-slot="whiteboard-step-card"]';
const FORM = '[data-slot="whiteboard-step-form"]';
const SAVE = '[data-slot="whiteboard-step-save"]';
const INSERTION = '[data-slot="whiteboard-step-insertion"]';
const OUTLINE = '[data-slot="whiteboard-step-outline"]';
const WALK = '[data-slot="whiteboard-walk"]';
const PREVIEWING = '[data-slot="whiteboard-preview"]';
const walkPart = (part) => `${WALK} [data-slot="whiteboard-walk-${part}"]`;

/** `WALKTHROUGH_LABELS`, as a person reads them. */
const WORDS = {
  empty:
    "No steps yet. Select a frame, an object or an area and choose Add step.",
  position: (at, of) => `Step ${at} of ${of}`,
  steps: (n) => `${n} steps`,
};

/** wb-small without its walkthrough: everything after `steps:` goes. */
const NO_STEPS = (() => {
  const at = SMALL.indexOf("\nsteps:\n");
  if (at < 0) throw new Error("wb-small no longer has its steps");
  return SMALL.slice(0, at + 1);
})();

/** Board points of wb-small; a frame is taken by its title band. */
const AT = {
  frame: { x: 300, y: -92 },
  // n2, "Who owns retries?": left of the open right panel, which covers the Storage frame.
  sticky: { x: -80, y: 260 },
  drawFrom: { x: -150, y: 200 },
  drawTo: { x: 450, y: 400 },
};

const stepsOf = (yaml) => loadWhiteboard(yaml).board?.steps ?? [];
const idsOf = (yaml) => stepsOf(yaml).map(({ id }) => id);

export async function runWhiteboardWalkthroughWalk(
  origin,
  {
    admin,
    adminName,
    api,
    check,
    verify,
    shot,
    wearTheme,
    folderPrincipal,
    ownPrincipal,
    headOf,
    personalRootId,
    light,
    dark,
    phone,
  },
) {
  const who = adminName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const boards = await sharedBoards(
    { admin, api, check, folderPrincipal, ownPrincipal, personalRootId },
    `WB walkthrough ${stamp}`,
    [],
  );
  const errors = [];
  admin.on("pageerror", (error) => errors.push(error.message));

  const camera = async (page, scope) => {
    const value = await page
      .locator(`${scope} ${CAMERA}`)
      .first()
      .getAttribute("data-transform");
    const m = /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/.exec(
      value ?? "",
    );
    if (!m) throw new Error(`no camera: ${value}`);
    return { x: +m[1], y: +m[2], k: +m[3] };
  };
  /** A board point in client pixels on the canvas `scope`. */
  const screenOf = async (page, point, scope = EDITOR) => {
    const [t, box] = await Promise.all([
      camera(page, scope),
      page.locator(scope).boundingBox(),
    ]);
    return { x: box.x + t.x + point.x * t.k, y: box.y + t.y + point.y * t.k };
  };
  const clickAt = async (page, point) => {
    const at = await screenOf(page, point);
    await page.mouse.click(at.x, at.y);
  };

  /** The open editor's Walkthrough tab, with its panel open. */
  const openTab = async (page, by = "click") => {
    const panel = page.locator(PANEL);
    if ((await panel.getAttribute("data-state")) !== "open")
      await page.locator('[data-slot="whiteboard-outline-toggle"]').click();
    await expect(panel).toHaveAttribute("data-state", "open");
    if (by === "click") await page.locator(TAB).click();
    else {
      await page.locator('[data-slot="whiteboard-outline-tab"]').focus();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Enter");
    }
    await expect(page.locator(TAB)).toHaveAttribute("data-state", "active");
    await expect(
      page.locator('[data-slot="whiteboard-walkthrough"]'),
    ).toBeVisible();
  };

  /** Every change is sent and stored; the stored head's text. */
  const settled = async (page, id) => {
    // Longer than the autosave delay (800 ms), so the last change has been sent.
    await page.waitForTimeout(1200);
    await expect(page.locator(SAVE_STATUS)).toHaveAttribute(
      "data-status",
      "saved",
      { timeout: 30000 },
    );
    return (await headOf(page, id)).yaml;
  };

  const cardIds = (page) =>
    page
      .locator(CARDS)
      .evaluateAll((cards) => cards.map((card) => card.dataset.stepCard));

  // ── W2: by pointer, in Light ─────────────────────────────────────────────────────────
  let authored = null;
  {
    const tag = `${who} (W2, pointer, ${light})`;
    const id = await boards.board(`wb-small walkthrough ${stamp}`, NO_STEPS);
    await wearTheme(admin, origin, light);
    await openBoardEditor(admin, origin, id);
    await openTab(admin);
    await verify(
      `${tag}: a board without steps says how to add one, and Add step waits for a selection`,
      async () => {
        await expect(
          admin.locator('[data-slot="whiteboard-walkthrough"]'),
        ).toContainText(WORDS.empty);
        await expect(admin.locator(ADD)).toHaveAttribute(
          "aria-disabled",
          "true",
        );
        await expect(admin.locator(PREVIEW)).toHaveCount(0);
      },
    );

    // A frame: the first step, its words typed and saved.
    await clickAt(admin, AT.frame);
    await expect(admin.locator(ADD)).not.toHaveAttribute("aria-disabled", /.*/);
    await admin.locator(ADD).click();
    const title = admin.locator(`${FORM} [data-step-title]`);
    await verify(
      `${tag}: Add step on a selected frame adds a card named after it and opens its title`,
      async () => {
        await expect(admin.locator(CARDS)).toHaveCount(1);
        await expect(admin.locator(CARDS).first()).toContainText("Ingest path");
        await expect(admin.locator(FORM)).toHaveAccessibleName(
          WORDS.position(1, 1),
        );
        await expect(title).toBeFocused();
        await expect(admin.locator(OUTLINE)).toBeVisible();
      },
    );
    await title.fill("Where requests enter");
    await admin
      .locator(`${FORM} [data-step-caption]`)
      .fill("The ingest API takes every write.");
    await admin.locator(SAVE).click();
    await verify(`${tag}: Save step names the card`, () =>
      expect(admin.locator(CARDS).first()).toContainText(
        "Where requests enter",
      ),
    );

    // A sticky: the second step, after the chosen one.
    await clickAt(admin, AT.sticky);
    await admin.locator(ADD).click();
    await verify(
      `${tag}: a selected sticky becomes the second step`,
      async () => {
        await expect(admin.locator(CARDS)).toHaveCount(2);
        await expect(admin.locator(CARDS).nth(1)).toContainText(
          "Who owns retries?",
        );
      },
    );

    // A drawn area: the third.
    await admin.locator(DRAW).click();
    await expect(admin.locator(DRAW)).toHaveAttribute("aria-pressed", "true");
    const from = await screenOf(admin, AT.drawFrom);
    const to = await screenOf(admin, AT.drawTo);
    await admin.mouse.move(from.x, from.y);
    await admin.mouse.down();
    await admin.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, {
      steps: 4,
    });
    await admin.mouse.move(to.x, to.y, { steps: 4 });
    await admin.mouse.up();
    await verify(
      `${tag}: a drag after Draw area adds an area step`,
      async () => {
        await expect(admin.locator(CARDS)).toHaveCount(3);
        await expect(admin.locator(CARDS).nth(2)).toContainText("Area");
        await expect(admin.locator(DRAW)).toHaveAttribute(
          "aria-pressed",
          "false",
        );
      },
    );
    const added = await cardIds(admin);
    check(
      `${tag}: the three steps have IDs of their own`,
      added.length === 3 && new Set(added).size === 3,
      JSON.stringify(added),
    );

    // A drag puts the area step first; the line shows where it goes.
    const last = await admin.locator(CARDS).nth(2).boundingBox();
    const first = await admin.locator(CARDS).nth(0).boundingBox();
    await admin.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
    await admin.mouse.down();
    await admin.mouse.move(last.x + last.width / 2, first.y + 4, { steps: 6 });
    await verify(`${tag}: dragging a card shows the line it would go to`, () =>
      expect(admin.locator(INSERTION)).toBeVisible(),
    );
    await shot(admin, `whiteboard-walkthrough-drag-${light}`);
    await admin.mouse.up();
    const moved = [added[2], added[0], added[1]];
    await verify(`${tag}: the dragged card is now the first step`, () =>
      expect.poll(() => cardIds(admin)).toEqual(moved),
    );

    // Preview from the chosen step; Next; the close button ends it.
    await admin.locator(CARDS).nth(0).click();
    await admin.locator(PREVIEW).click();
    await verify(
      `${tag}: Preview walkthrough plays the board from the chosen step`,
      async () => {
        await expect(admin.locator(PREVIEWING)).toBeVisible();
        await expect(admin.locator(WALK)).toHaveAttribute(
          "data-step",
          moved[0],
        );
        await expect(admin.locator(walkPart("position"))).toHaveText(
          WORDS.position(1, 3),
        );
      },
    );
    await admin.locator(walkPart("next")).click();
    await verify(
      `${tag}: Next in the preview shows the second step`,
      async () => {
        await expect(admin.locator(WALK)).toHaveAttribute(
          "data-step",
          moved[1],
        );
        await expect(admin.locator(walkPart("title"))).toHaveText(
          "Where requests enter",
        );
        await expect(admin.locator(walkPart("caption"))).toContainText(
          "The ingest API takes every write.",
        );
      },
    );
    await shot(admin, `whiteboard-walkthrough-preview-${light}`);
    await admin.locator(walkPart("end")).click();
    await verify(
      `${tag}: closing the preview returns to the editor`,
      async () => {
        await expect(admin.locator(PREVIEWING)).toHaveCount(0);
        await expect(admin.locator(PREVIEW)).toBeFocused();
      },
    );

    const stored = await settled(admin, id);
    const steps = stepsOf(stored);
    check(
      `${tag}: the stored board has the three steps in the new order, the words on the frame's`,
      JSON.stringify(steps.map((s) => s.id)) === JSON.stringify(moved) &&
        steps[1]?.title === "Where requests enter" &&
        steps[1]?.caption === "The ingest API takes every write." &&
        "frame" in (steps[1]?.view ?? {}) &&
        "rect" in (steps[0]?.view ?? {}),
      JSON.stringify(steps),
    );
    await admin.reload({ waitUntil: "domcontentloaded" });
    await openBoardEditor(admin, origin, id);
    await openTab(admin);
    await verify(
      `${tag}: after a reload the steps keep their IDs and order`,
      () => expect.poll(() => cardIds(admin)).toEqual(moved),
    );
    await shot(admin, `whiteboard-walkthrough-panel-${light}`);
    authored = { id, steps: moved };
  }

  // ── W3: by keys, in Dark ─────────────────────────────────────────────────────────────
  {
    const tag = `${who} (W3, keyboard, ${dark})`;
    const id = await boards.board(`wb-small keys ${stamp}`, NO_STEPS);
    await wearTheme(admin, origin, dark);
    await openBoardEditor(admin, origin, id);
    await openTab(admin, "keys");
    const press = (key) => admin.keyboard.press(key);

    // Enter on Add step adds the selection. A board just opened has nothing selected: Tab selects the first object.
    await admin.locator(EDITOR).focus();
    await press("Tab");
    await admin.locator(ADD).focus();
    await press("Enter");
    const title = admin.locator(`${FORM} [data-step-title]`);
    await verify(
      `${tag}: Enter on Add step adds a step and opens its title`,
      async () => {
        await expect(admin.locator(CARDS)).toHaveCount(1);
        await expect(title).toBeFocused();
      },
    );
    await admin.keyboard.type("First by keys");
    await press("Tab");
    await admin.keyboard.type("Typed without a mouse.");
    // Tab to Save step, past the counter.
    for (let n = 0; n < 4; n += 1) {
      if (
        await admin
          .locator(SAVE)
          .evaluate((el) => el === document.activeElement)
      )
        break;
      await press("Tab");
    }
    await expect(admin.locator(SAVE)).toBeFocused();
    await press("Enter");
    await verify(`${tag}: Enter on Save step names the card`, () =>
      expect(admin.locator(CARDS).first()).toContainText("First by keys"),
    );

    // "Draw area" then Enter: the step shows what the screen shows.
    await admin.locator(DRAW).focus();
    await press("Enter");
    await expect(admin.locator(EDITOR)).toBeFocused();
    await press("Enter");
    await verify(`${tag}: Draw area and Enter add what the screen shows`, () =>
      expect(admin.locator(CARDS)).toHaveCount(2),
    );
    // A third, then Alt+Up moves it above the second, Delete removes the first.
    await admin.locator(DRAW).focus();
    await press("Enter");
    await press("Enter");
    await expect(admin.locator(CARDS)).toHaveCount(3);
    const added = await cardIds(admin);
    await admin.locator(CARDS).nth(2).focus();
    await press("Alt+ArrowUp");
    const reordered = [added[0], added[2], added[1]];
    await verify(
      `${tag}: Alt+Up moves the card up and keeps its focus`,
      async () => {
        await expect.poll(() => cardIds(admin)).toEqual(reordered);
        await expect(admin.locator(CARDS).nth(1)).toBeFocused();
      },
    );
    await press("Home");
    await expect(admin.locator(CARDS).nth(0)).toBeFocused();
    await press("Delete");
    const kept = reordered.slice(1);
    await verify(
      `${tag}: Delete removes the step and focuses the next`,
      async () => {
        await expect.poll(() => cardIds(admin)).toEqual(kept);
        await expect(admin.locator(CARDS).nth(0)).toBeFocused();
      },
    );

    // Preview: Enter, the arrows, Escape.
    await admin.locator(CARDS).nth(0).focus();
    await press("Enter");
    await admin.locator(PREVIEW).focus();
    await press("Enter");
    await expect(admin.locator(PREVIEWING)).toBeVisible();
    await verify(`${tag}: the preview starts at the chosen step`, () =>
      expect(admin.locator(WALK)).toHaveAttribute("data-step", kept[0]),
    );
    await press("ArrowRight");
    await verify(`${tag}: ArrowRight goes to the next step`, () =>
      expect(admin.locator(WALK)).toHaveAttribute("data-step", kept[1]),
    );
    await shot(admin, `whiteboard-walkthrough-preview-${dark}`);
    await press("Escape");
    await verify(
      `${tag}: Escape ends the preview, the focus back on its button`,
      async () => {
        await expect(admin.locator(PREVIEWING)).toHaveCount(0);
        await expect(admin.locator(PREVIEW)).toBeFocused();
      },
    );
    const stored = await settled(admin, id);
    check(
      `${tag}: the stored board has the two steps left, in order`,
      JSON.stringify(idsOf(stored)) === JSON.stringify(kept),
      JSON.stringify(idsOf(stored)),
    );
  }

  // ── W4: the reader ───────────────────────────────────────────────────────────────────
  {
    const tag = `${who} (W4, reader, ${light})`;
    const { id, steps } = authored;
    await wearTheme(admin, origin, light);
    await openBoard(admin, origin, id);
    const walk = admin.locator(WALK);
    await verify(
      `${tag}: the reader shows the walkthrough on the overview`,
      async () => {
        await expect(walk).toBeVisible();
        await expect(walk).not.toHaveAttribute("data-step", /.*/);
        await expect(admin.locator(walkPart("position"))).toHaveText(
          WORDS.steps(3),
        );
        await expect(admin.locator(walkPart("previous"))).toHaveAttribute(
          "aria-disabled",
          "true",
        );
      },
    );
    await admin.locator(walkPart("next")).click();
    await verify(`${tag}: Next goes to the first step`, () =>
      expect(walk).toHaveAttribute("data-step", steps[0]),
    );
    await admin.keyboard.press("ArrowRight");
    await verify(
      `${tag}: ArrowRight goes to the second, with its words`,
      async () => {
        await expect(walk).toHaveAttribute("data-step", steps[1]);
        await expect(admin.locator(walkPart("title"))).toHaveText(
          "Where requests enter",
        );
      },
    );
    await admin.locator(walkPart("previous")).click();
    await verify(`${tag}: Previous goes back`, () =>
      expect(walk).toHaveAttribute("data-step", steps[0]),
    );
    await admin.keyboard.press("End");
    await verify(
      `${tag}: End goes to the last step, and Next waits there`,
      async () => {
        await expect(walk).toHaveAttribute("data-step", steps[2]);
        await expect(admin.locator(walkPart("next"))).toHaveAttribute(
          "aria-disabled",
          "true",
        );
      },
    );
    await shot(admin, `whiteboard-walkthrough-reader-${light}`);

    // A step's link opens the board at that step.
    await openBoard(admin, origin, id, `&step=${steps[1]}`);
    await verify(`${tag}: the link of the second step opens at it`, () =>
      expect(admin.locator(WALK)).toHaveAttribute("data-step", steps[1]),
    );

    // Moving the camera explores; "Back to step" and Escape return.
    const view = await admin.locator(VIEW).boundingBox();
    await admin.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
    await admin.mouse.wheel(0, 240);
    await verify(
      `${tag}: moving the camera explores and offers Back to step`,
      async () => {
        await expect(admin.locator(WALK)).toHaveAttribute(
          "data-exploring",
          "true",
        );
        await expect(admin.locator(WALK)).toHaveAttribute(
          "data-step",
          steps[1],
        );
        await expect(admin.locator(walkPart("back"))).toBeVisible();
      },
    );
    await admin.locator(walkPart("back")).click();
    await verify(`${tag}: Back to step returns to the step`, async () => {
      await expect(admin.locator(WALK)).not.toHaveAttribute(
        "data-exploring",
        /.*/,
      );
      await expect(admin.locator(walkPart("back"))).toHaveCount(0);
    });
    // The press on Back to step left the pointer on the bar: the wheel goes to the board again.
    await admin.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
    await admin.mouse.wheel(0, 240);
    await expect(admin.locator(WALK)).toHaveAttribute("data-exploring", "true");
    await admin.keyboard.press("Escape");
    await verify(`${tag}: Escape returns to the step too`, () =>
      expect(admin.locator(WALK)).not.toHaveAttribute("data-exploring", /.*/),
    );
  }

  // ── W10: a phone, by touch ───────────────────────────────────────────────────────────
  {
    const tag = `${who} (W10, ${phone.width}px, touch)`;
    const { id, steps } = authored;
    const context = await ownProfile(admin, {
      viewport: phone,
      hasTouch: true,
      isMobile: true,
    });
    try {
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      await openBoard(page, origin, id);
      const walk = page.locator(WALK);
      const at = async (part) =>
        (await page.locator(walkPart(part)).boundingBox()) ?? {
          width: 0,
          height: 0,
        };
      await verify(
        `${tag}: Previous and Next are at least 44 px tall`,
        async () => {
          await expect(walk).toBeVisible();
          for (const part of ["previous", "next"]) {
            const box = await at(part);
            expect(box.height, part).toBeGreaterThanOrEqual(44);
          }
        },
      );
      await page.locator(walkPart("next")).tap();
      await verify(`${tag}: a tap on Next goes to the first step`, () =>
        expect(walk).toHaveAttribute("data-step", steps[0]),
      );
      const box = await page.locator(VIEW).boundingBox();
      const y = Math.round(box.y + box.height / 2);
      const cdp = await context.newCDPSession(page);
      /** One finger from `x0` to `x1` across the board's middle. */
      const swipe = async (x0, x1) => {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x: x0, y, id: 1 }],
        });
        for (let n = 1; n <= 8; n += 1) {
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [{ x: x0 + ((x1 - x0) * n) / 8, y, id: 1 }],
          });
          await page.waitForTimeout(16);
        }
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
      };
      const left = Math.round(box.x + box.width * 0.2);
      const right = Math.round(box.x + box.width * 0.8);
      await swipe(right, left);
      await verify(`${tag}: a swipe to the left goes to the next step`, () =>
        expect(walk).toHaveAttribute("data-step", steps[1]),
      );
      await swipe(left, right);
      await verify(`${tag}: a swipe to the right goes back`, () =>
        expect(walk).toHaveAttribute("data-step", steps[0]),
      );
      // Two fingers apart: a pinch explores, and Back to step is there at the finger's size.
      const cx = Math.round(box.x + box.width / 2);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [
          { x: cx - 20, y, id: 1 },
          { x: cx + 20, y, id: 2 },
        ],
      });
      for (let n = 1; n <= 6; n += 1) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [
            { x: cx - 20 - n * 12, y, id: 1 },
            { x: cx + 20 + n * 12, y, id: 2 },
          ],
        });
        await page.waitForTimeout(16);
      }
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await verify(
        `${tag}: a pinch explores and offers Back to step`,
        async () => {
          await expect(walk).toHaveAttribute("data-exploring", "true");
          const back = await at("back");
          expect(back.height).toBeGreaterThanOrEqual(44);
        },
      );
      await shot(page, "whiteboard-walkthrough-phone");
      await page.locator(walkPart("back")).tap();
      await verify(`${tag}: a tap on Back to step returns to it`, async () => {
        await expect(walk).not.toHaveAttribute("data-exploring", /.*/);
        await expect(walk).toHaveAttribute("data-step", steps[0]);
      });
    } finally {
      await context.close();
    }
  }

  // ── W11: reduced motion ──────────────────────────────────────────────────────────────
  {
    const tag = `${who} (W11, reduced motion)`;
    const { id, steps } = authored;
    const context = await ownProfile(admin, { reducedMotion: "reduce" });
    try {
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      await openBoard(page, origin, id);
      const transform = () =>
        page
          .locator(`${VIEW} ${CAMERA}`)
          .first()
          .getAttribute("data-transform");
      await page.locator(walkPart("next")).click();
      await expect(page.locator(WALK)).toHaveAttribute("data-step", steps[0]);
      await page.waitForTimeout(800);
      const before = await transform();
      await page.locator(walkPart("next")).click();
      // Two frames after the press the camera is where it stays: a cut, not a glide.
      const cut = await page
        .evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        )
        .then(transform);
      await page.waitForTimeout(800);
      const later = await transform();
      check(
        `${tag}: Next cuts the camera to the step, with no transition`,
        cut !== before && cut === later,
        `${before}, then ${cut}, then ${later}`,
      );
    } finally {
      await context.close();
    }
  }

  check(
    `${who}: the walkthrough pages raised no script error`,
    errors.length === 0,
    errors.join(" | "),
  );
}
