/**
 * DG-535: hosted proof of whiteboard ink (acceptance I3 to I9): the pen, the eraser, Smart assist,
 * a pen's pressure, the keyboard, a Reader, a phone, a lost answer and a conflict.
 *
 * The pen and the finger are Chromium's own input events (DevTools `Input`), not a real device.
 * The strokes of `strokes-v1.json` are generated; here the browser's mouse draws them.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { parse } from "yaml";

const fixture = (name) =>
  readFileSync(
    new URL(`../fixtures/whiteboards/${name}`, import.meta.url),
    "utf8",
  );
const SMALL = fixture("wb-small.yaml");
const { strokes: STROKES } = JSON.parse(fixture("strokes-v1.json"));

const EDITOR = '[data-slot="whiteboard-editor"]';
const CAMERA = `${EDITOR} [data-slot="whiteboard-camera"]`;
const BAR = '[data-slot="whiteboard-ink-bar"]';
const LIVE = '[data-slot="whiteboard-live-ink"]';
const CHIP = '[data-slot="whiteboard-ink-chip"]';
const OFFER = '[data-slot="whiteboard-ink-offer"]';
const SAVE_STATUS = '[data-slot="managed-save-status"]';
const CONFLICT = '[data-slot="managed-conflict"]';
const PROBLEM = '[data-slot="managed-save-problem"]';
const TOOLS = '[data-tool="pen"], [data-tool="eraser"]';
const PHONE = { width: 390, height: 844 };

const savesOf = (id) => `**/api/v1/documents/${id}/revisions`;
const goesTo = (id, request) =>
  request.method() === "POST" &&
  new URL(request.url()).pathname === `/api/v1/documents/${id}/revisions`;
const objects = (yaml) => parse(yaml).objects;
const inks = (yaml) => objects(yaml).filter(({ type }) => type === "ink");
/** The one object `after` has and `before` has not. */
const added = (before, after) => {
  const known = new Set(objects(before).map(({ id }) => id));
  const fresh = objects(after).filter(({ id }) => !known.has(id));
  expect(fresh).toHaveLength(1);
  return fresh[0];
};
/** A wave from `x`, `y`, in board units. */
const wave = (x, y, w = 160) =>
  Array.from({ length: 17 }, (_, n) => [
    x + (w * n) / 16,
    y + 10 * Math.sin(n / 2),
  ]);
/** A stroke of the fixture with the middle of its box at `x`, `y`. */
const placed = (stroke, x, y) => {
  const xs = stroke.points.map(([px]) => px);
  const ys = stroke.points.map(([, py]) => py);
  const dx = x - (Math.min(...xs) + Math.max(...xs)) / 2;
  const dy = y - (Math.min(...ys) + Math.max(...ys)) / 2;
  return stroke.points.map(([px, py]) => [px + dx, py + dy]);
};

/** Board units to page pixels, for the camera of this moment. */
async function projection(page) {
  const canvas = await page.locator(EDITOR).boundingBox();
  const [, dx, dy, zoom] =
    /^translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)$/.exec(
      await page.locator(CAMERA).getAttribute("data-transform"),
    );
  return ([x, y]) => [
    canvas.x + Number(dx) + x * Number(zoom),
    canvas.y + Number(dy) + y * Number(zoom),
  ];
}

/** Draws with the mouse; `rest` runs while the button is still down at the last point. */
async function draw(page, points, rest) {
  const [first, ...others] = points.map(await projection(page));
  await page.mouse.move(...first);
  await page.mouse.down();
  for (const at of others) await page.mouse.move(...at);
  await rest?.();
  await page.mouse.up();
}

const tool = (page, key) => async () => {
  await page.locator(EDITOR).focus();
  await page.keyboard.press(key);
};

async function takePen(page) {
  const pen = page.locator('[data-tool="pen"]');
  if ((await page.locator(`${BAR}[data-open]`).count()) === 0)
    await pen.click();
  await expect(page.locator(`${BAR}[data-open]`)).toBeVisible();
}

async function setAssist(page, on) {
  const box = page
    .locator(BAR)
    .getByRole("checkbox", { name: "Smart assist", exact: true });
  if ((await box.getAttribute("aria-checked")) !== String(on))
    await box.click();
  await expect(box).toHaveAttribute("aria-checked", String(on));
}

export async function whiteboardInkWalk(
  origin,
  {
    author,
    authorName,
    admin,
    reader,
    readerName,
    api,
    check,
    verify,
    shot,
    wearTheme,
    keepTheme,
    restoreTheme,
    folderPrincipal,
    ownPrincipal,
    headOf,
    personalRootId,
    light,
    dark,
  },
) {
  const previousTheme = await keepTheme(author);
  const viewport = author.viewportSize();
  const readerViewport = reader.viewportSize();
  const stamp = randomUUID().slice(0, 8);
  const root = await personalRootId(admin);
  const self = await ownPrincipal(admin, root);
  const colleague = await folderPrincipal(admin, root, authorName);
  const observer = await folderPrincipal(admin, root, readerName);
  check(
    "Ink actors are available",
    Boolean(self?.objectId && colleague?.objectId && observer?.objectId),
  );
  const folder = await api(admin, "POST", "/api/v1/folders", {
    parentId: root,
    name: `WB ink ${stamp}`,
    accessMode: "restricted",
    owners: [self],
    grants: [
      { principal: self, role: "folder-owner" },
      { principal: colleague, role: "contributor" },
      { principal: observer, role: "reader" },
    ],
  });
  check("Ink folder is shared", folder.status === 201, String(folder.status));

  const board = async (label) => {
    const response = await api(admin, "POST", "/api/v1/documents", {
      folderId: folder.body.id,
      title: `WB ink ${label} ${stamp}`,
      kind: "whiteboard",
      yaml: SMALL,
      schemaVersion: "1",
      dependencySelections: [],
    });
    check(
      `Stored the ink fixture for ${label}`,
      response.status === 201 && !!response.body?.id,
      String(response.status),
    );
    return response.body.id;
  };
  const read = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator('[data-slot="whiteboard-view"]')).toBeVisible({
      timeout: 30000,
    });
  };
  const edit = async (page, id) => {
    await read(page, id);
    const button = page.locator('[data-slot="managed-document-edit"]');
    await expect(button).toHaveAccessibleName("Edit", { timeout: 30000 });
    await expect(
      page.locator("header[data-asset-bar]").filter({ has: button }),
    ).not.toHaveAttribute("inert", /.*/);
    await button.click();
    await expect(page.locator(CAMERA)).toHaveAttribute(
      "data-transform",
      /scale\(/,
    );
    await expect(page.locator(`${EDITOR} [data-object]`).first()).toBeVisible();
  };
  const saved = async (page, id, change) => {
    const response = page.waitForResponse(
      (answer) => goesTo(id, answer.request()),
      { timeout: 30000 },
    );
    await change();
    expect((await response).status()).toBe(201);
    await expect(page.locator(SAVE_STATUS)).toHaveAttribute(
      "data-status",
      "saved",
    );
    return (await headOf(page, id)).yaml;
  };
  const undo = (page) => page.keyboard.press("ControlOrMeta+z");
  const strokeOf = (page, id) =>
    page.locator(`${EDITOR} [data-whiteboard-item="ink"][data-id="${id}"]`);

  try {
    await author.setViewportSize({ width: 1440, height: 1000 });

    // ── I3: three brushes, width, colour, both ways to erase; each undo is exact ─────────
    /** Each theme's fill of the same colour role. */
    const fills = {};
    for (const theme of [light, dark]) {
      await wearTheme(author, origin, theme);
      const id = await board(`I3 ${theme}`);
      await edit(author, id);
      fills[theme] = {};
      let text = SMALL;
      for (const [n, [brush, name, width, color]] of [
        ["pen", "Fine pen", 1, "ink-1"],
        ["marker", "Marker", 6, "accent-2"],
        ["highlighter", "Highlighter", 12, "caution"],
      ].entries()) {
        const line = wave(120, 300 + 40 * n, 300);
        await verify(
          `I3 ${theme}: the ${brush} draws in its width and the theme's colour, and undo is exact`,
          async () => {
            await takePen(author);
            await setBrush(author, name);
            await author.locator(`${BAR} [data-ink-width="${width}"]`).click();
            await author.locator(`${BAR} [data-ink-color="${color}"]`).click();
            const before = text;
            const store = () =>
              saved(author, id, () =>
                draw(author, line, () =>
                  expect(author.locator(LIVE)).toHaveCount(1),
                ),
              );
            const drawn = await store();
            expect(added(before, drawn)).toMatchObject({
              type: "ink",
              brush,
              width,
              color,
            });
            expect(await saved(author, id, () => undo(author))).toBe(before);
            text = await store();
            const stroke = added(before, text);
            // A mouse has no pressure, and none is made up for it.
            expect(stroke.points.every((point) => point.length === 2)).toBe(
              true,
            );
            const fill = await strokeOf(author, stroke.id).evaluate(
              (path) => getComputedStyle(path).fill,
            );
            const role = await author.evaluate(
              (token) => {
                const probe = document.createElement("i");
                probe.style.color = `var(${token})`;
                document.body.append(probe);
                const value = getComputedStyle(probe).color;
                probe.remove();
                return value;
              },
              {
                "ink-1": "--foreground-1",
                "accent-2": "--chart-2",
                caution: "--warning",
              }[color],
            );
            expect(fill).toBe(role);
            fills[theme][color] = fill;
          },
        );
      }
      await verify(`I3 ${theme}: the ink bar and the strokes`, async () => {
        await expect(author.locator(LIVE)).toHaveCount(0);
        await shot(author, `whiteboard-ink-bar-${theme}`);
      });
      const [, , marker] = inks(text);
      const across = [
        [270, 300],
        [270, 380],
      ];
      await verify(
        `I3 ${theme}: the eraser takes whole strokes in one drag, and undo is exact`,
        async () => {
          await tool(author, "x")();
          const erased = await saved(author, id, () =>
            draw(
              author,
              [across[0], [270, 320], [270, 340], [270, 360], across[1]],
              () => shot(author, `whiteboard-ink-erasing-${theme}`),
            ),
          );
          expect(inks(erased).map((ink) => ink.id)).toEqual(["i-mark"]);
          expect(await saved(author, id, () => undo(author))).toBe(text);
        },
      );
      await verify(
        `I3 ${theme}: select and Delete remove one stroke, and undo is exact`,
        async () => {
          await tool(author, "v")();
          const at = (await projection(author))([
            marker.at.x + marker.points[0][0] + 1,
            marker.at.y + marker.points[0][1],
          ]);
          await author.mouse.click(...at);
          await expect(
            author.locator('[data-slot="whiteboard-selection"]'),
          ).toHaveAttribute("data-count", "1");
          const gone = await saved(author, id, () =>
            author.keyboard.press("Delete"),
          );
          expect(inks(gone).some((ink) => ink.id === marker.id)).toBe(false);
          expect(inks(gone)).toHaveLength(inks(text).length - 1);
          expect(await saved(author, id, () => undo(author))).toBe(text);
        },
      );
    }
    check(
      "I3: the ink of a stroke follows the theme",
      fills[light]["ink-1"] !== fills[dark]["ink-1"],
      JSON.stringify(fills),
    );

    // ── I4: a pen's pressure is stored; a finger beside the pen does nothing ─────────────
    {
      const id = await board("I4");
      const context = await author
        .context()
        .browser()
        .newContext({
          viewport: { width: 1440, height: 1000 },
          hasTouch: true,
          storageState: await author.context().storageState(),
        });
      const page = await context.newPage();
      try {
        await verify(
          "I4: pen pressure is stored, and a finger or a rejected palm beside the pen changes nothing",
          async () => {
            await edit(page, id);
            await takePen(page);
            const cdp = await context.newCDPSession(page);
            const project = await projection(page);
            const points = wave(120, 320, 300).map(project);
            const pen = (type, [x, y], force) =>
              cdp.send("Input.dispatchMouseEvent", {
                type,
                x,
                y,
                force,
                pointerType: "pen",
                button: "left",
                buttons: type === "mouseReleased" ? 0 : 1,
                clickCount: 1,
              });
            const finger = (type, at) =>
              cdp.send("Input.dispatchTouchEvent", {
                type,
                touchPoints: at ? [{ x: at[0], y: at[1], id: 7 }] : [],
              });
            const force = (n) => 0.2 + (0.7 * n) / (points.length - 1);
            const camera = await page
              .locator(CAMERA)
              .getAttribute("data-transform");
            const stored = await saved(page, id, async () => {
              await pen("mousePressed", points[0], force(0));
              for (let n = 1; n < points.length; n += 1) {
                await pen("mouseMoved", points[n], force(n));
                if (n === 6) await finger("touchStart", project([500, 200]));
                if (n > 6 && n < 11)
                  await finger("touchMove", project([500 + 15 * n, 200]));
                if (n === 11) await finger("touchEnd");
                // A palm the system rejects is taken back while the pen draws on.
                if (n === 13) await finger("touchStart", project([500, 240]));
                if (n === 15) await finger("touchCancel");
              }
              await expect(page.locator(LIVE)).toHaveCount(1);
              await pen("mouseReleased", points.at(-1), 0);
            });
            const stroke = added(SMALL, stored);
            expect(stroke.type).toBe("ink");
            const pressure = stroke.points.map((point) => point[2]);
            expect(pressure.every((value) => typeof value === "number")).toBe(
              true,
            );
            expect(pressure[0]).toBeCloseTo(0.2, 1);
            expect(Math.max(...pressure)).toBeGreaterThan(0.8);
            expect(Math.max(...pressure)).toBeLessThanOrEqual(0.91);
            // The stroke is the pen's whole wave, not a piece cut off by the finger.
            expect(
              stroke.points.at(-1)[0] - stroke.points[0][0],
            ).toBeGreaterThan(290);
            expect(
              await page.locator(CAMERA).getAttribute("data-transform"),
            ).toBe(camera);
            await shot(page, "whiteboard-ink-pressure");
          },
        );
      } finally {
        await context.close();
      }
    }

    // ── I5: Smart assist previews, fits on release, and gives the stroke back ────────────
    const rough = STROKES.find(({ id }) => id === "rectangle-1");
    for (const theme of [light, dark]) {
      await wearTheme(author, origin, theme);
      const id = await board(`I5 ${theme}`);
      await edit(author, id);
      const offered = async (kind) => {
        await expect(author.locator(CHIP)).toHaveText(
          `${kind} preview · release to accept`,
        );
        await expect(author.locator(OFFER)).toHaveCount(1);
      };
      const points = placed(rough, 380, 340);
      await verify(
        `I5 ${theme}: the preview shows before release, release stores the shape, one undo is the stroke`,
        async () => {
          await takePen(author);
          await setBrush(author, "Fine pen");
          await setAssist(author, true);
          const fitted = await saved(author, id, () =>
            draw(author, points, async () => {
              await offered("Shape");
              await shot(author, `whiteboard-ink-preview-${theme}`);
            }),
          );
          const shape = added(SMALL, fitted);
          expect(shape).toMatchObject({ type: "shape", shape: "rect" });
          expect(Math.abs(shape.box.w - rough.expected.box.w)).toBeLessThan(3);
          expect(Math.abs(shape.box.h - rough.expected.box.h)).toBeLessThan(3);
          const raw = await saved(author, id, () => undo(author));
          expect(added(SMALL, raw).type).toBe("ink");
          expect(await saved(author, id, () => undo(author))).toBe(SMALL);
        },
      );
      await verify(
        `I5 ${theme}: "Keep my stroke" stores the stroke in place of the shape`,
        async () => {
          const fitted = await saved(author, id, () =>
            draw(author, points, () => offered("Shape")),
          );
          expect(added(SMALL, fitted).type).toBe("shape");
          await shot(author, `whiteboard-ink-keep-${theme}`);
          const kept = await saved(author, id, () =>
            author
              .getByRole("button", { name: "Keep my stroke", exact: true })
              .click(),
          );
          expect(added(SMALL, kept).type).toBe("ink");
        },
      );
      if (theme === dark)
        await verify(
          "I1/I5: the browser's mouse draws all 20 strokes; 15 are offered as their shape, 5 are not",
          async () => {
            const seen = {};
            for (const stroke of STROKES) {
              let kind = null;
              await draw(author, placed(stroke, 380, 250), async () => {
                // The rest is 400 ms; an offer that is not there after 700 ms does not come.
                await author.waitForTimeout(700);
                kind =
                  (await author.locator(OFFER).count()) === 0
                    ? null
                    : await author.locator(OFFER).getAttribute("data-offer");
              });
              seen[stroke.id] = kind;
            }
            expect(seen).toEqual(
              Object.fromEntries(
                STROKES.map(({ id: name, expected }) => [
                  name,
                  expected === null
                    ? null
                    : ["line", "arrow"].includes(expected.type)
                      ? "line"
                      : "shape",
                ]),
              ),
            );
          },
        );
      await setAssist(author, false);
    }

    // ── I6: the same with the keyboard alone ─────────────────────────────────────────────
    for (const theme of [light, dark]) {
      await wearTheme(author, origin, theme);
      const id = await board(`I6 ${theme}`);
      await edit(author, id);
      /** Lists and menus move their focus just after an arrow key, not with it. */
      const press = async (key) => {
        await author.keyboard.press(key);
        await author.waitForTimeout(50);
      };
      /** The focused control's `data-ink-…` value. */
      const reach = async (selector) => {
        for (let n = 0; n < 12; n += 1) {
          if (
            await author.evaluate(
              (wanted) => document.activeElement?.matches(wanted) ?? false,
              selector,
            )
          )
            return;
          await press("Tab");
        }
        throw new Error(`Tab does not reach ${selector}`);
      };
      /** Tab walks the objects in the Outline's order, until the selection is the stroke. */
      const pick = async () => {
        await author.locator(EDITOR).focus();
        await press("Escape");
        for (let n = 0; n < objects(SMALL).length; n += 1) {
          await press("Tab");
          const [box, stroke] = await Promise.all(
            [
              '[data-slot="whiteboard-selection"]',
              '[data-whiteboard-item="ink"]',
            ].map((selector) => author.locator(selector).boundingBox()),
          );
          const off = (side, size) =>
            Math.abs(
              box[side] + box[size] / 2 - stroke[side] - stroke[size] / 2,
            );
          if (box && off("x", "width") < 4 && off("y", "height") < 4) return;
        }
        throw new Error("Tab does not reach the stroke");
      };
      const openStyle = async () => {
        await pick();
        await press("Shift+F10");
        const entry = author.locator('[data-menu-entry="board-line-style"]');
        await expect(entry).toBeVisible();
        for (let n = 0; n < 30; n += 1) {
          if (await entry.evaluate((item) => item === document.activeElement))
            break;
          await press("ArrowDown");
        }
        await expect(entry).toBeFocused();
        await press("Enter");
        await expect(
          author.locator('[data-slot="whiteboard-selected-ink"]'),
        ).toBeVisible();
      };
      const mark = (yaml) => objects(yaml).find((item) => item.id === "i-mark");
      await verify(
        `I6 ${theme}: the keyboard alone selects a stroke, changes width and colour, fits it and deletes it`,
        async () => {
          await openStyle();
          await reach("[data-ink-width]");
          const wide = await saved(author, id, async () => {
            // The stored stroke has no width of its own, so no width is chosen yet.
            await press("ArrowRight");
            await press("Enter");
          });
          expect([1, 3, 6, 12]).toContain(mark(wide).width);
          await reach("[data-ink-color]");
          const coloured = await saved(author, id, async () => {
            await press("ArrowRight");
            await press("Enter");
          });
          expect(mark(coloured).color).toBe("accent-2");
          await shot(author, `whiteboard-ink-selected-${theme}`);
          const [panel, drawn] = await Promise.all(
            [
              '[role="dialog"]:has([data-slot="whiteboard-selected-ink"])',
              '[data-whiteboard-item="ink"]',
            ].map((selector) => author.locator(selector).boundingBox()),
          );
          // The choices stand beside the stroke, so each change is seen on it.
          expect(
            panel.x + panel.width <= drawn.x ||
              drawn.x + drawn.width <= panel.x ||
              panel.y + panel.height <= drawn.y ||
              drawn.y + drawn.height <= panel.y,
          ).toBe(true);
          await reach("[data-ink-fit]");
          const line = await saved(author, id, () => press("Enter"));
          expect(mark(line)?.type).not.toBe("ink");
          expect(objects(line)).toHaveLength(objects(SMALL).length);
          if (await author.locator("[data-ink-fit]").count())
            await press("Escape");
          await author.locator(EDITOR).focus();
          expect(await saved(author, id, () => undo(author))).toBe(coloured);
          await pick();
          const gone = await saved(author, id, () => press("Delete"));
          expect(mark(gone)).toBe(undefined);
          expect(objects(gone)).toHaveLength(objects(SMALL).length - 1);
        },
      );
    }

    // ── I7: a Reader and a phone have no ink tools; a forced write stores nothing ────────
    {
      const id = await board("I7");
      await verify(
        "I7: a Reader sees the stroke, has no ink tools, and a forced write stores nothing",
        async () => {
          const before = await headOf(admin, id);
          for (const size of [{ width: 1440, height: 1000 }, PHONE]) {
            await reader.setViewportSize(size);
            await read(reader, id);
            await expect(
              reader.locator('[data-whiteboard-item="ink"]').first(),
            ).toBeAttached();
            await expect(reader.locator(TOOLS)).toHaveCount(0);
            await expect(reader.locator(BAR)).toHaveCount(0);
          }
          const head = await api(reader, "GET", `/api/v1/documents/${id}`);
          const forced = await api(
            reader,
            "POST",
            `/api/v1/documents/${id}/revisions`,
            {
              expectedRevisionId: before.document.headRevisionId,
              yaml: SMALL.replace("brush: marker", "brush: pen"),
              schemaVersion: "1",
              summary: "A reader's stroke.",
            },
            { "If-Match": head.etag },
          );
          expect([403, 404]).toContain(forced.status);
          const after = await headOf(admin, id);
          expect(after.yaml).toBe(before.yaml);
          expect(after.yaml).toBe(SMALL);
        },
      );
      await verify("I7: an author's phone has no ink tools", async () => {
        await author.setViewportSize(PHONE);
        try {
          await read(author, id);
          await expect(
            author.locator('[data-whiteboard-item="ink"]').first(),
          ).toBeAttached();
          await expect(author.locator(TOOLS)).toHaveCount(0);
          await expect(author.locator(BAR)).toHaveCount(0);
          await shot(author, "whiteboard-ink-phone");
        } finally {
          await author.setViewportSize({ width: 1440, height: 1000 });
        }
      });
    }

    // ── I8: three strokes while the save is held, then its answer is lost ────────────────
    {
      const id = await board("I8");
      const sent = [];
      let stored = null;
      let release = () => {};
      const drawnOn = new Promise((resolve) => {
        release = resolve;
      });
      const loseFirst = async (route) => {
        if (!goesTo(id, route.request())) return route.fallback();
        sent.push(route.request().postDataJSON()?.yaml);
        if (sent.length > 1) return route.continue();
        // The save is stored; its answer never reaches the page.
        const response = await route.fetch();
        stored = response.status();
        await drawnOn;
        await route.abort("failed");
      };
      await author.route(savesOf(id), loseFirst);
      try {
        await verify(
          "I8: three strokes drawn through a held save and a lost answer are three after reload",
          async () => {
            await edit(author, id);
            await takePen(author);
            await draw(author, wave(120, 300));
            await expect.poll(() => stored, { timeout: 30000 }).toBe(201);
            await draw(author, wave(120, 340));
            await draw(author, wave(120, 380));
            const count = author.locator(
              `${EDITOR} [data-whiteboard-item="ink"]`,
            );
            await expect(count).toHaveCount(4);
            expect(inks(sent[0])).toHaveLength(2);
            release();
            await expect
              .poll(async () => inks((await headOf(author, id)).yaml).length, {
                timeout: 30000,
              })
              .toBe(4);
            await expect(author.locator(SAVE_STATUS)).toHaveAttribute(
              "data-status",
              "saved",
            );
            await expect(author.locator(CONFLICT)).toHaveCount(0);
            await expect(author.locator(PROBLEM)).toHaveCount(0);
            await author.reload({ waitUntil: "domcontentloaded" });
            await expect(
              author.locator(
                '[data-slot="whiteboard-view"] [data-whiteboard-item="ink"]',
              ),
            ).toHaveCount(4, { timeout: 30000 });
            const ids = objects((await headOf(author, id)).yaml).map(
              (item) => item.id,
            );
            expect(new Set(ids).size).toBe(ids.length);
            expect(ids).toHaveLength(objects(SMALL).length + 3);
          },
        );
      } finally {
        release();
        await author.unroute(savesOf(id), loseFirst);
      }
    }

    // ── I9: another page saved first; "Keep mine" keeps the stroke once ──────────────────
    {
      const id = await board("I9");
      const other = await author.context().newPage();
      const attempts = [];
      let release = () => {};
      const held = new Promise((resolve) => {
        release = resolve;
      });
      const hold = async (route) => {
        if (!goesTo(id, route.request())) return route.fallback();
        attempts.push(route.request().postDataJSON().yaml);
        await held;
        await route.continue();
      };
      await author.route(savesOf(id), hold);
      try {
        await verify(
          "I9: page 2 saves first, page 1 sees the conflict, and Keep mine keeps its stroke once",
          async () => {
            await edit(author, id);
            await edit(other, id);
            await takePen(author);
            await draw(author, wave(120, 320));
            await expect.poll(() => attempts.length).toBe(1);
            await saved(other, id, async () => {
              await other.locator(EDITOR).focus();
              await other.keyboard.press("Tab");
              await other.keyboard.press("ArrowDown");
            });
            const rejected = author.waitForResponse((answer) =>
              goesTo(id, answer.request()),
            );
            release();
            expect([409, 412]).toContain((await rejected).status());
            await expect(author.locator(CONFLICT)).toBeVisible();
            await expect(
              author.locator(`${EDITOR} [data-whiteboard-item="ink"]`),
            ).toHaveCount(2);
            await shot(author, `whiteboard-ink-conflict-${dark}`);
            const kept = await saved(author, id, () =>
              author
                .locator(CONFLICT)
                .getByRole("button", { name: "Keep mine" })
                .click(),
            );
            expect(kept).toBe(attempts[0]);
            expect(inks(kept)).toHaveLength(2);
          },
        );
      } finally {
        release();
        await author.unroute(savesOf(id), hold);
        await other.close();
      }
    }
  } finally {
    if (viewport) await author.setViewportSize(viewport);
    if (readerViewport) await reader.setViewportSize(readerViewport);
    await restoreTheme(author, previousTheme);
  }
}

/** The bar's brush, by its name in the list. */
async function setBrush(page, name) {
  await page.locator(`${BAR} [data-ink-brush]`).click();
  await page.getByRole("option", { name, exact: true }).click();
  await expect(page.locator(`${BAR} [data-ink-brush]`)).toHaveText(name);
  // An open list takes every press on the page; it lets go a moment after the choice.
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveCSS("pointer-events", "none");
}
