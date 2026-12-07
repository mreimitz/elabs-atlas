/** DG-545: hosted proof of exact snaps, reusable rulers, keyboard geometry, Tidy and Sketch. */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { parse, stringify } from "yaml";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const EDITOR = '[data-slot="whiteboard-editor"]';
const CAMERA = '[data-slot="whiteboard-camera"]';
const SAVE_STATUS = '[data-slot="managed-save-status"]';
const CONFLICT = '[data-slot="managed-conflict"]';
const GUIDE_LIST = '[data-slot="whiteboard-guide-list"]';
const SKETCH = '[data-slot="whiteboard-sketch-path"]';
const GHOST = '[data-slot="whiteboard-tidy-ghost"]';

const box = (x, y, w = 40, h = 40) => ({ x, y, w, h });
const shape = (id, rect) => ({ id, type: "shape", shape: "rect", box: rect });
const source = (objects) =>
  stringify({ whiteboard: 1, title: "Precision", objects });
const object = (yaml, id) => parse(yaml).objects.find((item) => item.id === id);
const geometry = (yaml) =>
  parse(yaml).objects.map(({ id, box, from, to }) => ({ id, box, from, to }));
const goesTo = (id, request) =>
  request.method() === "POST" &&
  new URL(request.url()).pathname === `/api/v1/documents/${id}/revisions`;

async function screenAt(page, x, y) {
  const canvas = await page.locator(EDITOR).boundingBox();
  const value = await page
    .locator(`${EDITOR} ${CAMERA}`)
    .getAttribute("data-transform");
  const [, dx, dy, zoom] =
    /^translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)$/.exec(value);
  return {
    x: canvas.x + Number(dx) + x * Number(zoom),
    y: canvas.y + Number(dy) + y * Number(zoom),
  };
}

async function clickBox(page, rect, options) {
  const at = await screenAt(page, rect.x + rect.w / 2, rect.y + rect.h / 2);
  await page.mouse.click(at.x, at.y, options);
}

async function scaleTo(page, desired) {
  const editor = page.locator(EDITOR);
  const read = async () =>
    Number(
      /scale\(([\d.]+)\)/.exec(
        await editor.locator(CAMERA).getAttribute("data-transform"),
      )[1],
    );
  const canvas = await editor.boundingBox();
  for (let i = 0; i < 24; i += 1) {
    const current = await read();
    if (Math.abs(current - desired) < 0.001) break;
    const deltaY = Math.max(
      -100,
      Math.min(100, Math.log(current / desired) / 0.002),
    );
    await editor.dispatchEvent("wheel", {
      ctrlKey: true,
      deltaY,
      clientX: canvas.x + canvas.width / 2,
      clientY: canvas.y + canvas.height / 2,
      bubbles: true,
      cancelable: true,
    });
  }
  expect(await read()).toBeCloseTo(desired, 3);
}

const guide = (page, axis) =>
  page.locator(`[data-slot="whiteboard-snap-guides"] [data-axis="${axis}"]`);
const field = (page, key) => page.locator(`[data-geometry-field="${key}"]`);

async function showOutline(page) {
  const toggle = page.locator('[data-slot="whiteboard-outline-toggle"]');
  if ((await toggle.getAttribute("aria-pressed")) !== "true")
    await toggle.click();
  await expect(
    page.locator('[data-slot="whiteboard-properties"]'),
  ).toBeVisible();
}

export async function whiteboardPrecisionWalk(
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
  const stamp = randomUUID().slice(0, 8);
  const root = await personalRootId(admin);
  const self = await ownPrincipal(admin, root);
  const colleague = await folderPrincipal(admin, root, authorName);
  const observer = await folderPrincipal(admin, root, readerName);
  check(
    "Precision actors are available",
    Boolean(self?.objectId && colleague?.objectId && observer?.objectId),
  );
  const folder = await api(admin, "POST", "/api/v1/folders", {
    parentId: root,
    name: `WB precision ${stamp}`,
    accessMode: "restricted",
    owners: [self],
    grants: [
      { principal: self, role: "folder-owner" },
      { principal: colleague, role: "contributor" },
      { principal: observer, role: "reader" },
    ],
  });
  check(
    "Precision folder is shared",
    folder.status === 201,
    String(folder.status),
  );

  const board = async (label, yaml) => {
    const response = await api(admin, "POST", "/api/v1/documents", {
      folderId: folder.body.id,
      title: `WB precision ${label} ${stamp}`,
      kind: "whiteboard",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    check(
      `Stored the precision fixture for ${label}`,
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
    await expect(page.locator(`${EDITOR} ${CAMERA}`)).toHaveAttribute(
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

  try {
    await author.setViewportSize({ width: 1440, height: 1000 });
    const wear = (theme) => wearTheme(author, origin, theme);
    // The small fixture's three isolated snap arrangements omit competing objects.
    // Each theme pictures its guides on one side of the origin.
    for (const [origin, theme] of [
      [-200, light],
      [200, dark],
    ]) {
      await wear(theme);
      for (const mode of ["edge", "centre", "gap"]) {
        const moving = shape("s-move", box(origin - 35, 0));
        const targets =
          mode === "gap"
            ? [
                shape("s-left", box(origin - 110, 0, 60)),
                shape("s-right", box(origin + 100, 0, 60)),
              ]
            : [
                shape(
                  "s-target",
                  mode === "edge"
                    ? box(origin + 40, 0, 60)
                    : box(origin, 0, 100),
                ),
              ];
        const targetX =
          origin + (mode === "gap" ? 5 : mode === "centre" ? 30 : 0);
        const guideX =
          targetX + (mode === "edge" ? 40 : mode === "centre" ? 20 : 0);
        const yaml = source([...targets, moving]);
        const id = await board(`${mode} ${origin}`, yaml);
        await edit(author, id);
        let pointerText;
        for (const zoom of [0.25, 1, 4]) {
          await verify(
            `P2 ${mode} at ${origin}, ${zoom * 100}%: release stores the exact visible guide`,
            async () => {
              await scaleTo(author, zoom);
              const from = await screenAt(author, moving.box.x + 20, 20);
              const to = await screenAt(author, targetX + 20, 20);
              await author.mouse.move(from.x, from.y);
              await author.mouse.down();
              await author.mouse.move(to.x + 2, to.y);
              await expect(guide(author, "x")).toHaveAttribute(
                "data-kind",
                mode === "gap" ? "gap" : "line",
              );
              await expect(guide(author, "x")).toHaveAttribute(
                "data-at",
                String(guideX),
              );
              if (zoom === 1)
                await shot(author, `whiteboard-precision-${mode}-${theme}`);
              const placed = await saved(author, id, () => author.mouse.up());
              expect(object(placed, "s-move").box).toEqual({
                ...moving.box,
                x: targetX,
              });
              pointerText = placed;
              expect(await saved(author, id, () => undo(author))).toBe(yaml);
              await author.keyboard.press("Escape");
            },
          );
        }
        if (mode === "edge" && origin > 0) {
          await verify(
            "P3 Properties commits on Tab and the arrow moves by its exact units",
            async () => {
              await showOutline(author);
              await author.locator(EDITOR).focus();
              await author.keyboard.press("Tab");
              await author.keyboard.press("Tab");
              await expect(field(author, "x")).toHaveValue(
                String(moving.box.x),
              );
              await field(author, "x").fill(String(targetX));
              const typed = await saved(author, id, () =>
                author.keyboard.press("Tab"),
              );
              expect(typed).toBe(pointerText);
              for (const [axis, value] of [
                ["y", -35],
                ["w", 46.25],
                ["h", 36.5],
              ]) {
                await field(author, axis).fill(String(value));
                const edited = await saved(author, id, () =>
                  author.keyboard.press("Tab"),
                );
                expect(object(edited, "s-move").box[axis]).toBe(value);
              }
              await author.locator(EDITOR).focus();
              const moved = await saved(author, id, () =>
                author.keyboard.press("ArrowRight"),
              );
              expect(object(moved, "s-move").box).toEqual(
                box(targetX + 8, -35, 46.25, 36.5),
              );
            },
          );
        }
      }
    }

    await wear(light);
    const guideShape = shape("s-first", box(0, 0, 60));
    const guideSecond = shape("s-second", box(140, 100, 60));
    const rulers = await board("rulers", source([guideShape, guideSecond]));
    await edit(author, rulers);
    await verify(
      "P4 a ruler drag adds a reusable line and removing it keeps both boxes",
      async () => {
        const bounds = await author.locator(EDITOR).boundingBox();
        const target = await screenAt(author, 275, 30);
        const withGuide = await saved(author, rulers, async () => {
          await author.mouse.move(bounds.x + 12, target.y);
          await author.mouse.down();
          await author.mouse.move(target.x, target.y, { steps: 5 });
          await expect(author.locator("[data-ruler-draft]")).toHaveAttribute(
            "x1",
            /\d/,
          );
          await author.mouse.up();
        });
        const [created] = parse(withGuide).guides;
        expect(created.axis).toBe("x");
        for (const item of [guideShape, guideSecond]) {
          const at = await screenAt(author, item.box.x + 30, item.box.y + 20);
          const to = await screenAt(author, created.at + 30, item.box.y + 20);
          await author.mouse.move(at.x, at.y);
          await author.mouse.down();
          await author.mouse.move(to.x + 2, to.y);
          await expect(guide(author, "x")).toHaveAttribute(
            "data-kind",
            "reusable",
          );
          const next = await saved(author, rulers, () => author.mouse.up());
          expect(object(next, item.id).box.x).toBe(created.at);
        }
        await read(reader, rulers);
        const outlineToggle = reader.locator(
          '[data-slot="whiteboard-outline-toggle"]',
        );
        if ((await outlineToggle.getAttribute("aria-pressed")) !== "true")
          await outlineToggle.click();
        await reader
          .locator(
            '[data-outline-id="s-first"] [data-slot="whiteboard-outline-entry"]',
          )
          .click();
        await expect(
          reader.locator('[data-slot="whiteboard-view-selection"]'),
        ).toBeVisible();
        await expect(
          reader.locator(
            '[data-ruler], [data-ruler-line], [data-tidy-layout], [data-slot="whiteboard-tidy-trigger"], [data-stroke-line]',
          ),
        ).toHaveCount(0);
        await expect(
          reader.getByRole("button", { name: "Line style", exact: true }),
        ).toHaveCount(0);
        await expect(
          reader.getByRole("button", { name: "Edit", exact: true }),
        ).toHaveCount(0);
        const before = (await headOf(author, rulers)).yaml;
        await author.keyboard.press("Escape");
        await showOutline(author);
        const remove = author
          .locator(GUIDE_LIST)
          .getByRole("button", { name: `Remove guide at X ${created.at}` });
        const after = await saved(author, rulers, () => remove.click());
        expect(parse(after)).not.toHaveProperty("guides");
        expect(geometry(after)).toEqual(geometry(before));
      },
    );

    for (const theme of [light, dark]) {
      await wearTheme(author, origin, theme);
      const original = parse(SMALL);
      original.style = { line: "clean", pattern: "solid" };
      original.objects.find(({ id }) => id === "s-api").line = "clean";
      original.objects.find(({ id }) => id === "c-calls").pattern = "dotted";
      original.objects.push(shape("s-third", box(460, 300, 70, 45)));
      const id = await board(theme, stringify(original));
      await edit(author, id);
      await verify(
        `P5/P6 ${theme}: shared Sketch geometry and bindings remain exact`,
        async () => {
          await showOutline(author);
          const properties = author.locator(
            '[data-slot="whiteboard-properties"]',
          );
          const style = await saved(author, id, () =>
            properties.locator('[data-stroke-line="sketch"]').click(),
          );
          const final = await saved(author, id, () =>
            properties.locator('[data-stroke-pattern="dashed"]').click(),
          );
          expect(parse(style).style.line).toBe("sketch");
          expect(parse(final).style.pattern).toBe("dashed");
          expect(object(final, "s-api").line).toBe("clean");
          expect(object(final, "c-calls").pattern).toBe("dotted");
          for (const id of ["s-db", "c-free", "s-third"]) {
            await expect(
              author.locator(`[data-object="${id}"] ${SKETCH}`),
            ).toHaveCount(1);
          }
          await expect(
            author.locator(`[data-object="s-api"] ${SKETCH}`),
          ).toHaveCount(0);
          expect(geometry(final)).toEqual(geometry(stringify(original)));
          const path = await author
            .locator(`[data-object="s-db"] ${SKETCH}`)
            .getAttribute("d");
          expect(path).toBeTruthy();
          await shot(author, `whiteboard-precision-sketch-${theme}`);
          await read(reader, id);
          await expect(
            reader.locator(`[data-id="s-db"] ${SKETCH}`),
          ).toHaveAttribute("d", path);
        },
      );
    }

    const start = source([
      {
        id: "locked-area",
        type: "frame",
        box: box(75, 190, 100, 100),
        members: ["locked"],
      },
      guideShape,
      guideSecond,
      { id: "locked", type: "sticky", locked: true, box: box(100, 220) },
    ]);
    const arrange = await board("arrangement", start);
    await edit(author, arrange);
    await verify(
      "P7 a new connected shape has a label caret and one undo removes both items",
      async () => {
        for (const input of ["keyboard", "pointer"]) {
          await clickBox(author, guideSecond.box);
          const next = await saved(author, arrange, async () => {
            if (input === "keyboard")
              await author.keyboard.press("Alt+Shift+ArrowRight");
            else {
              const centre = await screenAt(author, 170, 120);
              await author.mouse.move(centre.x + 1, centre.y);
              const grip = await screenAt(author, 200, 120);
              expect(
                await author.evaluate(
                  ({ x, y }) =>
                    document
                      .elementFromPoint(x, y)
                      ?.getAttribute("data-handle"),
                  grip,
                ),
              ).toBe("e");
              await author
                .locator('[data-connected-direction="right"]')
                .click();
            }
            await expect(
              author.locator('[data-slot="whiteboard-text-field"]'),
            ).toBeFocused();
          });
          const result = parse(next).objects;
          expect(result).toHaveLength(6);
          expect(result.at(-1).from.object).toBe("s-second");
          expect(result.at(-1).to.object).toBe(result.at(-2).id);
          await author.keyboard.press("Escape");
          const restored = await saved(author, arrange, () => undo(author));
          expect(restored).toBe(start);
        }
      },
    );

    await verify(
      "P8/P14 Tidy matches the preview, leaves locks in place and finishes immediately with reduced motion",
      async () => {
        await author.emulateMedia({ reducedMotion: "reduce" });
        await author.locator(EDITOR).focus();
        await author.keyboard.press("ControlOrMeta+a");
        await author.keyboard.press("Shift+F10");
        await author.locator('[data-menu-entry="board-tidy"]').click();
        await expect(author.locator(GHOST)).toHaveCount(2);
        await author.getByRole("combobox", { name: "Layout" }).click();
        await author.getByRole("option", { name: "Column" }).click();
        await author.getByRole("spinbutton", { name: "Gap" }).fill("25");
        const expected = await screenAt(author, 0, 65);
        const ghost = author.locator(GHOST).last();
        // The preview follows the typed gap one drawn frame later.
        await expect
          .poll(async () =>
            Math.abs((await ghost.boundingBox()).y - expected.y),
          )
          .toBeLessThan(0.05);
        await shot(author, "whiteboard-precision-tidy-dark");
        const arranged = await saved(author, arrange, async () => {
          await author
            .getByRole("button", { name: "Apply", exact: true })
            .click();
          await expect(author.locator(GHOST)).toHaveCount(0);
          const drawn = await author
            .locator('[data-object="s-second"] rect')
            .first()
            .getAttribute("y");
          expect(Number(drawn)).toBe(65);
          await expect(
            author.locator('[data-slot="whiteboard-status"]'),
          ).toContainText("1 locked item was not moved");
        });
        expect(object(arranged, "s-second").box).toEqual(box(0, 65, 60));
        expect(object(arranged, "locked")).toEqual(object(start, "locked"));
        expect(await saved(author, arrange, () => undo(author))).toBe(start);
      },
    );

    await verify(`P8 ${light}: the Tidy preview is shown`, async () => {
      await wearTheme(author, origin, light);
      await edit(author, arrange);
      await author.locator(EDITOR).focus();
      await author.keyboard.press("ControlOrMeta+a");
      await author.keyboard.press("Shift+F10");
      await author.locator('[data-menu-entry="board-tidy"]').click();
      await expect(author.locator(GHOST)).toHaveCount(2);
      await shot(author, "whiteboard-precision-tidy-light");
    });
    await wearTheme(author, origin, dark);

    await verify(
      "P11 a stale Tidy survives the conflict and Keep mine stores one arrangement",
      async () => {
        const stale = await board("conflict", start);
        const other = await author.context().newPage();
        let release;
        const held = new Promise((resolve) => {
          release = resolve;
        });
        const attempts = [];
        const revisionRoute = `**/api/v1/documents/${stale}/revisions`;
        const hold = async (route) => {
          if (!goesTo(stale, route.request())) return route.fallback();
          attempts.push(route.request().postDataJSON().yaml);
          await held;
          await route.continue();
        };
        await author.route(revisionRoute, hold);
        try {
          await edit(author, stale);
          await edit(other, stale);
          await author.locator(EDITOR).focus();
          await author.keyboard.press("ControlOrMeta+a");
          await author.keyboard.press("Alt+Shift+T");
          await author
            .getByRole("button", { name: "Apply", exact: true })
            .click();
          await expect.poll(() => attempts.length).toBe(1);
          await saved(other, stale, async () => {
            await clickBox(other, guideSecond.box);
            await other.keyboard.press("ArrowDown");
          });
          const rejected = author.waitForResponse((answer) =>
            goesTo(stale, answer.request()),
          );
          release();
          expect([409, 412]).toContain((await rejected).status());
          await expect(author.locator(CONFLICT)).toBeVisible();
          const kept = await saved(author, stale, () =>
            author
              .locator(CONFLICT)
              .getByRole("button", { name: "Keep mine" })
              .click(),
          );
          expect(kept).toBe(attempts[0]);
          expect(attempts).toHaveLength(2);
          expect(parse(kept).objects.map(({ id }) => id)).toEqual(
            parse(start).objects.map(({ id }) => id),
          );
        } finally {
          release();
          await author.unroute(revisionRoute, hold);
          await other.close();
        }
      },
    );
  } finally {
    await author.emulateMedia({ reducedMotion: null });
    if (viewport) await author.setViewportSize(viewport);
    await restoreTheme(author, previousTheme);
  }
}
