/**
 * DG-536: hosted proof of the whiteboard's quick menu, its two pastes, the image from a link and the
 * crop (acceptance M4 to M8 and M11; image files have their own walk, `whiteboard-media-walk.mjs`).
 *
 * - M4 (Dark): Mod+Shift+V with ten lines shows "10 notes"; Escape leaves the board alone; Place
 *   writes ten stickies in order at the pointer, and one undo takes all ten away.
 * - M5 (Light, the clipboard kept shut): the menu's "Paste" opens "Paste here"; an image pasted into
 *   its field goes where the menu was opened, and the status says "1 image placed".
 * - Crop: that image is cropped with the keys and with a handle; one undo shows it whole again, the
 *   stored picture never changes, and the reading view draws the stored crop.
 * - M6: the link dialog. A loopback address is refused under the field by the server itself; a
 *   fetched picture goes to the menu's point; Cancel stops a fetch and nothing arrives. The walk
 *   asks no outside address, so the one download is answered here (the fetch's own proof is in the
 *   DB suite `managed-whiteboard-media`).
 * - M7 (keyboard alone): each insert of the quick menu gives the object the tool row gives.
 * - M8 (touch): the same from a long-press, and "Image" and "Paste" in the bar.
 * - M11: another page saved first, "Place" was pressed twice, and "Keep mine" stores ten notes.
 *
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `whiteboardPasteWalk`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { parse } from "yaml";
import { noisePng } from "./whiteboard-media-walk.mjs";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const TEN = Array.from({ length: 10 }, (_, n) => `Finding ${n + 1}`);

/** The words people read, from the item. */
const WORDS = {
  count: "10 notes",
  pasteHere: "Paste here",
  imagePlaced: "1 image placed",
  textPlaced: "Text placed",
  crop: "Crop image",
  linkTitle: "Add image from link",
  notPublic: "This link is not a public image link.",
};

const EDITOR = '[data-slot="whiteboard-editor"]';
const VIEW = '[data-slot="whiteboard-view"]';
const CAMERA = `${EDITOR} [data-slot="whiteboard-camera"]`;
const SELECTION = '[data-slot="whiteboard-selection"]';
const FIELD = '[data-slot="whiteboard-text-field"]';
const STATUS = '[data-slot="whiteboard-status"]';
const MENU = '[data-slot="whiteboard-context-menu"]';
const PICKER = '[data-slot="reference-picker"]';
const UPLOAD = '[data-slot="whiteboard-upload"]';
const BAR = '[data-slot="whiteboard-pending-bar"]';
const GHOSTS = '[data-slot="whiteboard-pending"] [data-ghost]';
const CANCEL = '[data-slot="whiteboard-pending-cancel"]';
const PLACE = '[data-slot="whiteboard-pending-place"]';
const CROP = '[data-slot="whiteboard-crop"]';
const PASTE_DIALOG = '[data-slot="whiteboard-paste-dialog"]';
const PASTE_FIELD = '[data-slot="whiteboard-paste-field"]';
const LINK_DIALOG = '[data-slot="whiteboard-image-link-dialog"]';
const LINK_FIELD = '[data-slot="whiteboard-image-link"]';
const SAVE_STATUS = '[data-slot="managed-save-status"]';
const CONFLICT = '[data-slot="managed-conflict"]';
const DESK = { width: 1440, height: 1000 };
/** Empty canvas below the frames of `wb-small`, as shares of the canvas: its menu inserts and pastes. */
const EMPTY = [0.45, 0.86];
const TABLET = { width: 1024, height: 768 };

const entry = (id) => `[role="menu"] [data-menu-entry="${id}"]`;
const savesOf = (id) => `**/api/v1/documents/${id}/revisions`;
const linksOf = (id) => `**/api/v1/documents/${id}/media/items/from-link`;
const goesTo = (id, request) =>
  request.method() === "POST" &&
  new URL(request.url()).pathname === `/api/v1/documents/${id}/revisions`;

const KNOWN = new Set(parse(SMALL).objects.map(({ id }) => id));
/** The objects of a stored text that `wb-small` does not have. */
const added = (yaml) => parse(yaml).objects.filter(({ id }) => !KNOWN.has(id));
const centre = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });
/** The centre of everything in `objects`. */
const middle = (objects) => {
  const boxes = objects.map(({ box }) => box);
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return centre({
    x,
    y,
    w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
    h: Math.max(...boxes.map((box) => box.y + box.h)) - y,
  });
};
/** `objects` as they are read: row by row, left to right. */
const inOrder = (objects) =>
  objects.toSorted((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
const near = (a, b, by) =>
  Math.abs(a.x - b.x) <= by && Math.abs(a.y - b.y) <= by;
/** What an insert decides about an object: all but its ID, its place and its size's position. */
const kindOf = ({ type, shape, text, title, label, style, box }) =>
  JSON.stringify({
    type,
    shape,
    text,
    title,
    label,
    style,
    w: box.w,
    h: box.h,
  });

export async function whiteboardPasteWalk(
  origin,
  {
    author,
    authorName,
    api,
    check,
    verify,
    shot,
    wearTheme,
    keepTheme,
    restoreTheme,
    headOf,
    personalRootId,
    routedFailureHeader,
    light,
    dark,
  },
) {
  const who = authorName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const errors = [];
  const onError = (error) => errors.push(error.message);

  const board = async (folderId, label) => {
    const answer = await api(author, "POST", "/api/v1/documents", {
      folderId,
      title: `wb paste ${label} ${stamp}`,
      kind: "whiteboard",
      yaml: SMALL,
      schemaVersion: "1",
      dependencySelections: [],
    });
    check(
      `Setup: a whiteboard for ${label}`,
      answer.status === 201,
      `${answer.status} ${answer.body?.code ?? ""}`,
    );
    return answer.body.id;
  };
  const edit = async (page, id, press = "click") => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    const button = page.locator('[data-slot="managed-document-edit"]');
    await expect(button).toHaveAccessibleName("Edit", { timeout: 60000 });
    await expect(
      page.locator("header[data-asset-bar]").filter({ has: button }),
    ).not.toHaveAttribute("inert", /.*/, { timeout: 60000 });
    await button[press]();
    await expect(page.locator(`${EDITOR} [data-object]`).first()).toBeVisible({
      timeout: 30000,
    });
    await camera(page);
  };
  /** The stored text once `done` accepts it and nothing is left to save. */
  const stored = async (page, id, done) => {
    let yaml = "";
    await expect(async () => {
      yaml = (await headOf(page, id)).yaml;
      expect(done(yaml)).toBe(true);
    }).toPass({ timeout: 30000 });
    await expect(page.locator(SAVE_STATUS)).toHaveAttribute(
      "data-status",
      "saved",
      { timeout: 30000 },
    );
    return yaml;
  };
  const withAdded = (count) => (yaml) => added(yaml).length === count;

  /** The editor's camera at rest: two reads 100 ms apart agree. */
  async function camera(page) {
    let value = null;
    await expect
      .poll(
        async () => {
          const before = value;
          await page.waitForTimeout(100);
          value = await page.locator(CAMERA).getAttribute("data-transform");
          return value !== null && value === before;
        },
        { timeout: 15000 },
      )
      .toBe(true);
    const [x, y, k] = /\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/
      .exec(value)
      .slice(1)
      .map(Number);
    return { x, y, k };
  }
  /** A place of the canvas, given as shares of its width and height: on screen and on the board. */
  const spot = async (page, fx, fy) => {
    const t = await camera(page);
    const box = await page.locator(EDITOR).boundingBox();
    const screen = {
      x: Math.round(box.x + box.width * fx),
      y: Math.round(box.y + box.height * fy),
    };
    return {
      screen,
      board: {
        x: (screen.x - box.x - t.x) / t.k,
        y: (screen.y - box.y - t.y) / t.k,
      },
      // Two screen pixels in board units: a pointer is no finer.
      slack: 2 / t.k,
    };
  };
  /** The middle of object `id` on the screen. */
  const at = async (page, id) => {
    const box = await page
      .locator(`${EDITOR} [data-object="${id}"]`)
      .first()
      .boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const copyText = (page, text) =>
    page.evaluate((words) => navigator.clipboard.writeText(words), text);
  /** A paste of `png` or `text` into the focused field, as the device's own Paste sends it. */
  const pasteInto = (page, { png, text }) =>
    page.locator(PASTE_FIELD).evaluate(
      (field, { bytes, words }) => {
        const data = new DataTransfer();
        if (words) data.setData("text/plain", words);
        if (bytes)
          data.items.add(
            new File(
              [Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))],
              "rack.png",
              { type: "image/png" },
            ),
          );
        field.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: data,
          }),
        );
      },
      { bytes: png?.toString("base64"), words: text },
    );
  const undo = (page) => page.keyboard.press("ControlOrMeta+z");
  /** The board is as it was made. */
  const untouched = (yaml) => yaml === SMALL;

  /**
   * Highlights the entry `id` of the open menu with the arrow keys alone. The highlight moves a
   * moment after the key, so each press waits for it, as a person does.
   */
  const arrowTo = async (page, id) => {
    const on = () =>
      page
        .locator('[role="menu"] [data-highlighted]')
        .evaluateAll((rows) => rows.at(-1)?.dataset.menuEntry ?? null);
    for (let n = 0; n < 24; n += 1) {
      const was = await on();
      if (was === id) return;
      await page.keyboard.press("ArrowDown");
      await expect.poll(on, { timeout: 5000 }).not.toBe(was);
    }
    expect(await on(), "the arrows reach the entry").toBe(id);
  };
  /** Runs the entry `id` (in the submenu `inside`) from the keyboard. */
  const byKeys = async (page, id, inside) => {
    // A menu or window that has just closed gives the keys back a moment later.
    await expect(page.locator(EDITOR)).toBeFocused();
    await page.keyboard.press("Shift+F10");
    await expect(page.locator(MENU)).toBeVisible();
    if (inside) {
      await arrowTo(page, inside);
      await page.keyboard.press("ArrowRight");
      await expect(page.locator(entry(id))).toBeVisible();
      await expect(
        page.locator(`[data-menu-submenu="${inside}"] [data-highlighted]`),
      ).toHaveCount(1);
    }
    await arrowTo(page, id);
    await page.keyboard.press("Enter");
    await expect(page.locator(MENU)).toHaveCount(0);
  };
  /** Ends the insert of `tool`: types its words, then lets go of it. */
  const finish = async (page, tool) => {
    if (tool !== "shape") {
      await expect(page.locator(FIELD)).toBeFocused();
      await page.keyboard.type(`A ${tool}`);
      await page.keyboard.press("Escape");
      await expect(page.locator(FIELD)).toHaveCount(0);
    }
    // A closing menu gives the focus back last; an Escape before that is the page's.
    await expect(page.locator(EDITOR)).toBeFocused();
    if ((await page.locator(SELECTION).getAttribute("data-count")) !== "0")
      await page.keyboard.press("Escape");
    await expect(page.locator(SELECTION)).toHaveAttribute("data-count", "0");
  };
  const INSERTS = [
    ["sticky", "board-add-sticky", null],
    ["text", "board-add-text", null],
    ["shape", "board-add-shape-rect", "board-shape"],
    ["frame", "board-add-frame", null],
  ];

  const keptTheme = await keepTheme(author);
  const viewport = author.viewportSize();
  author.on("pageerror", onError);
  /** A page of the same person in a browser window that has no say over the clipboard. */
  const own = async (options) => {
    const context = await author
      .context()
      .browser()
      .newContext({
        storageState: await author.context().storageState(),
        ...options,
      });
    await context.clearCookies({ name: "sidebar_state" });
    const page = await context.newPage();
    page.on("pageerror", onError);
    // Whatever the browser's default is: here the person said no.
    const cdp = await context.newCDPSession(page);
    const { targetInfo } = await cdp.send("Target.getTargetInfo");
    const root = await author.context().browser().newBrowserCDPSession();
    await root.send("Browser.setPermission", {
      permission: { name: "clipboard-read" },
      setting: "denied",
      origin,
      browserContextId: targetInfo.browserContextId,
    });
    await root.detach();
    return { context, page, cdp };
  };

  try {
    await author.setViewportSize(DESK);
    const folder = await api(author, "POST", "/api/v1/folders", {
      parentId: await personalRootId(author),
      name: `WB paste ${stamp}`,
      accessMode: "inherited",
      grants: [],
    });
    check("Setup: a folder", folder.status === 201, String(folder.status));
    const folderId = folder.body.id;

    // ── M4: ten lines as sticky notes, Dark ──────────────────────────────────────────────
    await wearTheme(author, origin, dark);
    await author
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    {
      const id = await board(folderId, "M4");
      await verify(
        `${who} (M4, ${dark}): Mod+Shift+V shows "${WORDS.count}" pale on the board; Escape leaves nothing`,
        async () => {
          await edit(author, id);
          await expect(author.locator("html")).toHaveAttribute(
            "data-theme",
            dark,
          );
          await copyText(author, TEN.join("\n"));
          const to = await spot(author, 0.5, 0.72);
          await author.locator(EDITOR).focus();
          await author.mouse.move(to.screen.x, to.screen.y, { steps: 4 });
          await author.keyboard.press("ControlOrMeta+Shift+v");
          await expect(author.locator(BAR)).toContainText(WORDS.count);
          await expect(author.locator(GHOSTS)).toHaveCount(10);
          await shot(author, "whiteboard-stickies-preview-dark");
          await author.keyboard.press("Escape");
          await expect(author.locator(BAR)).toHaveCount(0);
          await expect(author.locator(GHOSTS)).toHaveCount(0);
          expect(untouched((await headOf(author, id)).yaml)).toBe(true);
        },
      );
      await verify(
        `${who} (M4, ${dark}): Place writes the ten notes in order at the pointer, and one undo takes them away`,
        async () => {
          const to = await spot(author, 0.5, 0.72);
          await author.mouse.move(to.screen.x, to.screen.y, { steps: 4 });
          await author.keyboard.press("ControlOrMeta+Shift+v");
          await expect(author.locator(BAR)).toContainText(WORDS.count);
          await author.locator(PLACE).click();
          await expect(author.locator(BAR)).toHaveCount(0);
          const notes = added(await stored(author, id, withAdded(10)));
          expect(notes.every(({ type }) => type === "sticky")).toBe(true);
          expect(inOrder(notes).map(({ text }) => text)).toEqual(TEN);
          // The notes stand around the pointer, also where something already stands.
          const placed = middle(notes);
          expect(
            near(placed, to.board, to.slack),
            `${JSON.stringify(placed)} near ${JSON.stringify(to.board)}`,
          ).toBe(true);
          await shot(author, "whiteboard-stickies-placed-dark");
          await author.locator(EDITOR).focus();
          await undo(author);
          await stored(author, id, untouched);
        },
      );
    }

    await wearTheme(author, origin, light);

    // ── M5 and the crop, in a window whose clipboard is shut ─────────────────────────────
    {
      const id = await board(folderId, "M5");
      const { context, page } = await own({ viewport: DESK });
      const media = async () => {
        const { status, body } = await api(
          page,
          "GET",
          `/api/v1/documents/${id}/media`,
        );
        expect(status).toBe(200);
        return JSON.stringify(body.items);
      };
      const IMAGE = `${EDITOR} [data-tile-type="image"]`;
      let image;
      let whole = "";
      let pictures = "";
      try {
        await verify(
          `${who} (M5, clipboard denied): Paste asks "${WORDS.pasteHere}", and the image goes where the menu was opened`,
          async () => {
            await edit(page, id);
            const to = await spot(page, ...EMPTY);
            await page.mouse.click(to.screen.x, to.screen.y, {
              button: "right",
            });
            await expect(page.locator(MENU)).toBeVisible();
            await shot(page, "whiteboard-quick-menu-light");
            await page.locator(entry("board-paste")).click();
            const dialog = page.locator(PASTE_DIALOG);
            await expect(dialog).toHaveAccessibleName(WORDS.pasteHere);
            await expect(page.locator(PASTE_FIELD)).toBeFocused();
            await shot(page, "whiteboard-paste-here-light");
            await pasteInto(page, { png: noisePng(240, 160) });
            await expect(dialog).toHaveCount(0);
            await expect(page.locator(STATUS)).toContainText(
              WORDS.imagePlaced,
              { timeout: 30000 },
            );
            await expect(page.locator(EDITOR)).toBeFocused();
            whole = await stored(page, id, withAdded(1));
            [image] = added(whole);
            expect(image.type).toBe("image");
            expect(near(centre(image.box), to.board, to.slack)).toBe(true);
            pictures = await media();
          },
        );
        /** Opens the crop of the image from its own menu. */
        const crop = async () => {
          const [x, y] = await at(page, image.id);
          await page.mouse.click(x, y, { button: "right" });
          await page.locator(entry("board-crop")).click();
          await expect(page.locator(BAR)).toContainText(WORDS.crop);
          await expect(page.locator(CROP)).toHaveCount(1);
          // The keys are the canvas's again once the menu has closed.
          await expect(page.locator(MENU)).toHaveCount(0);
          await expect(page.locator(EDITOR)).toBeFocused();
        };
        const cropped = (yaml) => added(yaml)[0]?.crop !== undefined;
        await verify(
          `${who} (crop): the keys size and move the window, Enter keeps it as one step, the stored picture stays`,
          async () => {
            await expect(page.locator(IMAGE)).toHaveAttribute(
              "data-tile-state",
              "ready",
              { timeout: 60000 },
            );
            await crop();
            for (let n = 0; n < 4; n += 1)
              await page.keyboard.press("ControlOrMeta+ArrowLeft");
            for (let n = 0; n < 2; n += 1)
              await page.keyboard.press("ArrowRight");
            await shot(page, "whiteboard-crop-light");
            await page.keyboard.press("Enter");
            await expect(page.locator(BAR)).toHaveCount(0);
            const text = await stored(page, id, cropped);
            const [{ box, crop: window }] = added(text);
            expect(box.w).toBeLessThan(image.box.w);
            expect(box.x).toBeGreaterThan(image.box.x);
            expect(box.h).toBe(image.box.h);
            // The window in the picture is the box on the board: nothing is squeezed.
            expect(window.w).toBeCloseTo(box.w / image.box.w, 2);
            expect(window.x).toBeCloseTo(
              (box.x - image.box.x) / image.box.w,
              2,
            );
            expect(await media()).toBe(pictures);
            await undo(page);
            await stored(page, id, (yaml) => yaml === whole);
          },
        );
        await verify(
          `${who} (crop): a handle sizes the window, Cancel forgets it, Apply keeps it, and the reading view draws it`,
          async () => {
            const pull = async () => {
              const handle = page.locator(`${SELECTION} [data-handle="e"]`);
              const box = await handle.boundingBox();
              const x = box.x + box.width / 2;
              const y = box.y + box.height / 2;
              await page.mouse.move(x, y);
              await page.mouse.down();
              await page.mouse.move(x - 40, y, { steps: 5 });
              await page.mouse.up();
            };
            await crop();
            await pull();
            await page.locator(CANCEL).click();
            await expect(page.locator(BAR)).toHaveCount(0);
            await expect(page.locator(`${IMAGE} [data-tile-crop]`)).toHaveCount(
              0,
            );
            await crop();
            await pull();
            await page.locator(PLACE).click();
            const text = await stored(page, id, cropped);
            const [{ box }] = added(text);
            expect(box.x).toBe(image.box.x);
            expect(box.w).toBeLessThan(image.box.w);
            await page.goto(`${origin}/#m/doc/${id}`);
            await page.reload({ waitUntil: "domcontentloaded" });
            const drawn = page.locator(`${VIEW} [data-tile-crop]`);
            await expect(drawn).toHaveCount(1, { timeout: 60000 });
            expect(Number(await drawn.getAttribute("width"))).toBeCloseTo(
              box.w,
              0,
            );
          },
        );
        await verify(
          `${who} (M5, ${dark}): the menu, "${WORDS.pasteHere}" and the crop bar open in the ${dark} theme too`,
          async () => {
            await wearTheme(page, origin, dark);
            await edit(page, id);
            const to = await spot(page, 0.15, 0.86);
            await page.mouse.click(to.screen.x, to.screen.y, {
              button: "right",
            });
            await page.locator(entry("board-shape")).click();
            await expect(
              page.locator(entry("board-add-shape-rect")),
            ).toBeVisible();
            await shot(page, "whiteboard-quick-menu-dark");
            await page.locator(entry("board-paste")).click();
            await expect(page.locator(PASTE_FIELD)).toBeFocused();
            await shot(page, "whiteboard-paste-here-dark");
            await page.keyboard.press("Escape");
            await expect(page.locator(PASTE_DIALOG)).toHaveCount(0);
            await expect(page.locator(EDITOR)).toBeFocused();
            await expect(page.locator(IMAGE)).toHaveAttribute(
              "data-tile-state",
              "ready",
              { timeout: 60000 },
            );
            await crop();
            await shot(page, "whiteboard-crop-dark");
            await page.locator(CANCEL).click();
            await expect(page.locator(BAR)).toHaveCount(0);
          },
        );
      } catch (error) {
        await shot(page, "whiteboard-paste-failed-window").catch(() => {});
        throw error;
      } finally {
        await context.close();
      }
    }

    // ── M6: the link dialog ──────────────────────────────────────────────────────────────
    {
      const id = await board(folderId, "M6");
      const dialog = author.locator(LINK_DIALOG);
      const field = author.locator(LINK_FIELD);
      let to;
      const open = async () => {
        to = await spot(author, ...EMPTY);
        await author.mouse.click(to.screen.x, to.screen.y, { button: "right" });
        await author.locator(entry("board-image")).click();
        await author.locator(entry("board-add-image-link")).click();
        await expect(dialog).toHaveAccessibleName(WORDS.linkTitle);
        await expect(field).toBeFocused();
      };
      await verify(
        `${who} (M6): an address of this machine is refused under the field, with the link still there`,
        async () => {
          await edit(author, id);
          await open();
          await field.fill("https://127.0.0.1/rack.png");
          await field.press("Enter");
          await expect(dialog.getByRole("alert")).toHaveText(WORDS.notPublic);
          await expect(field).toHaveValue("https://127.0.0.1/rack.png");
          await shot(author, "whiteboard-image-link-refused-light");
        },
      );
      let release = () => {};
      let held = new Promise((resolve) => {
        release = resolve;
      });
      let asked = 0;
      /** The server's answer to a download, from an upload of the same picture. */
      const download = async (route) => {
        asked += 1;
        await held;
        const answer = await author.evaluate(
          async ({ path, bytes }) => {
            const { token } = await (
              await fetch("/api/auth/csrf", { cache: "no-store" })
            ).json();
            const form = new FormData();
            form.append("contentType", "image/png");
            form.append("name", "Rack");
            form.append(
              "file",
              new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], {
                type: "image/png",
              }),
            );
            const sent = await fetch(path, {
              method: "POST",
              headers: { "X-CSRF-Token": token },
              body: form,
            });
            return {
              status: sent.status,
              headers: Object.fromEntries(sent.headers),
              body: await sent.text(),
            };
          },
          {
            path: `/api/v1/documents/${id}/media/items`,
            bytes: noisePng(200, 120).toString("base64"),
          },
        );
        delete answer.headers["content-length"];
        // Aborted meanwhile (Cancel): nobody waits for the answer.
        await route.fulfill(answer).catch(() => {});
      };
      await author.route(linksOf(id), download);
      try {
        await verify(
          `${who} (M6): Cancel stops a download, and nothing arrives`,
          async () => {
            await field.fill("https://pictures.example/rack.png");
            await field.press("Enter");
            await expect.poll(() => asked).toBe(1);
            await dialog.getByRole("button", { name: "Cancel" }).click();
            await expect(dialog).toHaveCount(0);
            release();
            // Longer than the autosave delay: a late image would have been saved by now.
            await author.waitForTimeout(2000);
            expect(untouched((await headOf(author, id)).yaml)).toBe(true);
          },
        );
        await verify(
          `${who} (M6): a downloaded picture goes where the menu was opened, with a name from its address`,
          async () => {
            held = Promise.resolve();
            await open();
            await field.fill("https://pictures.example/floor-plan.png");
            await field.press("Enter");
            await expect(dialog).toHaveCount(0, { timeout: 30000 });
            const [image] = added(await stored(author, id, withAdded(1)));
            expect(image.type).toBe("image");
            expect(image.alt).toMatch(/floor.plan/i);
            expect(near(centre(image.box), to.board, to.slack)).toBe(true);
            await expect(author.locator(EDITOR)).toBeFocused();
            await undo(author);
            await stored(author, id, untouched);
          },
        );
      } finally {
        release();
        await author.unroute(linksOf(id), download);
      }
    }

    // ── M7: the quick menu by keyboard gives what the tool row gives ─────────────────────
    /** What each tool of the row makes: the measure for the menu's inserts. */
    const fromTools = {};
    {
      const id = await board(folderId, "M7");
      await verify(
        `${who} (M7, keyboard): sticky, text, shape and frame from the menu are the tool row's objects`,
        async () => {
          await edit(author, id);
          await author.locator(EDITOR).focus();
          let before = [];
          /** The object the insert of `tool` made: the one the board did not have (a frame goes to the back). */
          const made = async (tool) => {
            await finish(author, tool);
            const now = added(
              await stored(author, id, withAdded(before.length + 1)),
            );
            const [object] = now.filter(({ id: one }) => !before.includes(one));
            before = now.map(({ id: one }) => one);
            return kindOf(object);
          };
          for (const [tool] of INSERTS) {
            await author
              .locator(EDITOR)
              .press({ sticky: "n", text: "t", shape: "r", frame: "f" }[tool]);
            const to = await spot(author, 0.8, 0.8);
            await author.mouse.click(to.screen.x, to.screen.y);
            fromTools[tool] = await made(tool);
            await undo(author);
            if (tool !== "shape") await undo(author);
            await stored(author, id, untouched);
            before = [];
          }
          await author.mouse.move(2, 2);
          for (const [tool, command, inside] of INSERTS) {
            await byKeys(author, command, inside);
            expect(await made(tool), tool).toBe(fromTools[tool]);
          }
          await shot(author, "whiteboard-quick-menu-inserted-light");
        },
      );
      await verify(
        `${who} (M7, keyboard): "Add Atlas asset" opens the picker, and "From file…" places an image`,
        async () => {
          await byKeys(author, "board-add-asset");
          await expect(author.locator(PICKER)).toBeVisible({ timeout: 30000 });
          await author.keyboard.press("Escape");
          await expect(author.locator(PICKER)).toHaveCount(0);
          const chooser = author.waitForEvent("filechooser", {
            timeout: 15000,
          });
          await byKeys(author, "board-add-image", "board-image");
          await (
            await chooser
          ).setFiles({
            name: "floor.png",
            mimeType: "image/png",
            buffer: noisePng(200, 120),
          });
          await expect(author.locator(UPLOAD)).toHaveCount(0, {
            timeout: 30000,
          });
          const yaml = await stored(author, id, withAdded(5));
          expect(added(yaml).some(({ type }) => type === "image")).toBe(true);
        },
      );
    }

    // ── M8: the same with a finger ───────────────────────────────────────────────────────
    {
      const id = await board(folderId, "M8");
      const { context, page, cdp } = await own({
        viewport: TABLET,
        hasTouch: true,
      });
      const tag = `${who} (M8, touch ${TABLET.width}x${TABLET.height})`;
      const touch = (type, points) =>
        cdp.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: points.map(({ x, y }) => ({ x, y, id: 1 })),
        });
      /** Holds a finger on empty canvas until the menu is there, and taps the entry. */
      const held = async (command, inside) => {
        const to = await spot(page, 0.85, 0.85);
        await touch("touchStart", [to.screen]);
        await page.waitForTimeout(700);
        await touch("touchEnd", []);
        await expect(page.locator(MENU)).toBeVisible();
        if (inside) {
          await page.locator(entry(inside)).tap();
          await expect(page.locator(entry(command))).toBeVisible();
          await shot(page, "whiteboard-quick-menu-touch");
        }
        await page.locator(entry(command)).tap();
        await expect(page.locator(MENU)).toHaveCount(0);
        return to;
      };
      try {
        await verify(
          `${tag}: each insert from a long-press is the tool row's object, where the finger was`,
          async () => {
            await edit(page, id, "tap");
            for (const [tool, command, inside] of INSERTS) {
              const to = await held(command, inside);
              await finish(page, tool);
              const [object] = added(await stored(page, id, withAdded(1)));
              expect(kindOf(object), tool).toBe(fromTools[tool]);
              const { x, y, w, h } = object.box;
              expect(
                to.board.x >= x - to.slack &&
                  to.board.x <= x + w + to.slack &&
                  to.board.y >= y - to.slack &&
                  to.board.y <= y + h + to.slack,
                `${tool} at ${JSON.stringify(object.box)}, finger at ${JSON.stringify(to.board)}`,
              ).toBe(true);
              for (let n = tool === "shape" ? 1 : 2; n > 0; n -= 1)
                await page.locator('[data-slot="whiteboard-undo"]').tap();
              await stored(page, id, untouched);
            }
          },
        );
        await verify(
          `${tag}: the bar's Image takes a file, and its Paste asks "${WORDS.pasteHere}"; both are 44 px`,
          async () => {
            const image = page.locator('[data-slot="whiteboard-touch-image"]');
            const paste = page.locator('[data-slot="whiteboard-touch-paste"]');
            for (const button of [image, paste]) {
              const box = await button.boundingBox();
              expect(box.width).toBeGreaterThanOrEqual(44);
              expect(box.height).toBeGreaterThanOrEqual(44);
            }
            const chooser = page.waitForEvent("filechooser", {
              timeout: 15000,
            });
            await image.tap();
            await (
              await chooser
            ).setFiles({
              name: "site.png",
              mimeType: "image/png",
              buffer: noisePng(160, 120),
            });
            const yaml = await stored(page, id, withAdded(1));
            expect(added(yaml)[0].type).toBe("image");
            await paste.tap();
            await expect(page.locator(PASTE_DIALOG)).toContainText(
              "in the middle of the view",
            );
            await shot(page, "whiteboard-paste-here-touch");
            await pasteInto(page, { text: "From the tablet" });
            await expect(page.locator(STATUS)).toContainText(WORDS.textPlaced);
            const both = await stored(page, id, withAdded(2));
            expect(added(both).map(({ text }) => text)).toContain(
              "From the tablet",
            );
          },
        );
        await verify(
          `${tag}: a failed image keeps its tile, and both of its buttons are 44 px high`,
          async () => {
            const pattern = `**/api/v1/documents/${id}/media/items`;
            await page.route(
              pattern,
              (route) =>
                route.fulfill({
                  status: 500,
                  headers: { [routedFailureHeader]: "1" },
                  contentType: "application/json",
                  body: JSON.stringify({
                    code: "internal",
                    message: "The walk's own failure",
                    correlationId: randomUUID(),
                  }),
                }),
              { times: 1 },
            );
            const chooser = page.waitForEvent("filechooser", {
              timeout: 15000,
            });
            await page.locator('[data-slot="whiteboard-touch-image"]').tap();
            await (
              await chooser
            ).setFiles({
              name: "rack.png",
              mimeType: "image/png",
              buffer: noisePng(400, 300),
            });
            const upload = page.locator(UPLOAD);
            await expect(upload).toHaveAttribute("data-state", "failed", {
              timeout: 30000,
            });
            const buttons = upload.getByRole("button");
            await expect(buttons).toHaveCount(2);
            for (const button of await buttons.all())
              expect(
                (await button.boundingBox()).height,
              ).toBeGreaterThanOrEqual(44);
            await shot(page, "whiteboard-image-failed-touch");
            await buttons.last().tap();
            await expect(upload).toHaveCount(0);
          },
        );
      } catch (error) {
        await shot(page, "whiteboard-paste-failed-touch").catch(() => {});
        throw error;
      } finally {
        await context.close();
      }
    }

    // ── M11: another page saved first ────────────────────────────────────────────────────
    {
      const id = await board(folderId, "M11");
      const other = await author.context().newPage();
      const attempts = [];
      let release = () => {};
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const hold = async (route) => {
        if (!goesTo(id, route.request())) return route.fallback();
        attempts.push(route.request().postDataJSON().yaml);
        await gate;
        await route.continue();
      };
      await author.route(savesOf(id), hold);
      try {
        await verify(
          `${who} (M11): after a conflict, "Keep mine" stores the ten pasted notes, not twenty`,
          async () => {
            await other.setViewportSize(DESK);
            await edit(other, id);
            await author.bringToFront();
            await edit(author, id);
            await copyText(author, TEN.join("\n"));
            const to = await spot(author, 0.5, 0.72);
            await author.locator(EDITOR).focus();
            await author.mouse.move(to.screen.x, to.screen.y, { steps: 4 });
            await author.keyboard.press("ControlOrMeta+Shift+v");
            await expect(author.locator(BAR)).toContainText(WORDS.count);
            // By the mouse: the button goes with the first of the two clicks.
            const button = await author.locator(PLACE).boundingBox();
            await author.mouse.dblclick(
              button.x + button.width / 2,
              button.y + button.height / 2,
            );
            await expect.poll(() => attempts.length).toBe(1);

            await other.bringToFront();
            await other.locator(EDITOR).focus();
            await other.keyboard.press("n");
            const beside = await spot(other, 0.8, 0.8);
            await other.mouse.click(beside.screen.x, beside.screen.y);
            await other.keyboard.type("From the other page");
            await other.keyboard.press("Escape");
            await stored(other, id, withAdded(1));

            await author.bringToFront();
            const rejected = author.waitForResponse((answer) =>
              goesTo(id, answer.request()),
            );
            release();
            expect([409, 412]).toContain((await rejected).status());
            await expect(author.locator(CONFLICT)).toBeVisible();
            await author
              .locator(CONFLICT)
              .getByRole("button", { name: "Keep mine" })
              .click();
            const kept = await stored(author, id, (yaml) =>
              yaml.includes(TEN[9]),
            );
            const notes = added(kept).filter(({ type }) => type === "sticky");
            expect(inOrder(notes).map(({ text }) => text)).toEqual(TEN);
            await expect(
              author.locator(`${EDITOR} [data-object]`, {
                hasText: "Finding",
              }),
            ).toHaveCount(10);
          },
        );
      } finally {
        release();
        await author.unroute(savesOf(id), hold);
        await other.close();
      }
    }
    check(`${who}: no page error`, errors.length === 0, errors.join(" | "));
  } finally {
    author.off("pageerror", onError);
    if (viewport) await author.setViewportSize(viewport);
    await restoreTheme(author, keptTheme);
  }
}
