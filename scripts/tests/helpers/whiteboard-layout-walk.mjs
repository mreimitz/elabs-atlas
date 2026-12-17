/**
 * DG-538: hosted proof of whiteboard layouts (acceptance L2 to L5, L8 and L9): the Layout menu and
 * what fills a cell with the mouse in Light, the same board with the keyboard alone in Dark, a
 * connector bound to a cell, the track handles, a conflict, a lost answer, and a Reader at a desk
 * and on a phone.
 *
 * Every box the page draws is compared with the cells of the stored text, from the one calculation
 * the product has (`layoutCells`); that calculation has its own proof in
 * `whiteboard-layout-cells.test.mjs`.
 *
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `whiteboardLayoutWalk`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { parse } from "yaml";
import { layoutCells } from "../../../src/spec/whiteboard-layout.mjs";
import { normalizeWhiteboard } from "../../../src/spec/whiteboard-source.mjs";
import { noisePng } from "./whiteboard-media-walk.mjs";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
/** A diagram to place in a cell. */
const DIAGRAM =
  'diagram: "1"\ntitle: Layout tile\nnodes:\n  - { id: a, title: Gateway }\n  - { id: b, title: Store }\n';

/** The words people read, from the item. */
const WORDS = {
  grid: "Grid",
  bento: "Bento grid",
  card: "Card",
  "card-grid": "Card grid",
  gap: "Gap",
  full: "This cell already has content.",
  remove: "Remove layout",
  ask: "Remove layout and keep its content?",
  keep: "Keep content",
  everything: "Remove everything",
};

const EDITOR = '[data-slot="whiteboard-editor"]';
const VIEW = '[data-slot="whiteboard-view"]';
const SELECTION = '[data-slot="whiteboard-selection"]';
const MENU = '[data-slot="whiteboard-layout-menu"]';
const ADD = '[data-slot="whiteboard-cell-add"]';
const CELL_MENU = '[data-slot="whiteboard-cell-menu"]';
const CELL = '[data-slot="whiteboard-cell"]';
const FIELD = '[data-slot="whiteboard-text-field"]';
const STATUS = '[data-slot="whiteboard-status"]';
const PROPERTIES = '[data-slot="whiteboard-properties"]';
const PICKER = '[data-slot="reference-picker"]';
const SEARCH = '[data-slot="search-modal"][data-search-mode="reference"]';
const OUTLINE_TOGGLE = '[data-slot="whiteboard-outline-toggle"]';
const ASK = '[data-slot="whiteboard-remove-layout"]';
const SAVE_STATUS = '[data-slot="managed-save-status"]';
const CONFLICT = '[data-slot="managed-conflict"]';
const PROBLEM = '[data-slot="managed-save-problem"]';
const DESK = { width: 1440, height: 1000 };
const PHONE = { width: 390, height: 844 };

const savesOf = (id) => `**/api/v1/documents/${id}/revisions`;
const goesTo = (id, request) =>
  request.method() === "POST" &&
  new URL(request.url()).pathname === `/api/v1/documents/${id}/revisions`;
const objects = (yaml) => parse(yaml).objects;
const objectIn = (yaml, id) => objects(yaml).find((item) => item.id === id);
const layouts = (yaml) =>
  normalizeWhiteboard(parse(yaml)).objects.filter(
    ({ type }) => type === "layout",
  );
const cellIds = (yaml) =>
  layouts(yaml).map(({ cells }) => cells.map(({ id }) => id));
/** Every cell of the board with its box in board units, by ID. */
const cellsOf = (yaml) =>
  Object.fromEntries(
    layouts(yaml)
      .flatMap((layout) => layoutCells(layout))
      .map(({ id, box }) => [id, box]),
  );
const centre = ({ x, y, w, h }) => [x + w / 2, y + h / 2];
/** Two decimals, as board units have. */
const round = (value) => Math.round(value * 100) / 100;
/** A point in an empty cell beside the plus in its middle. */
const beside = ({ x, y, w, h }) => [x + w / 5, y + h / 5];
const holds = (box, [x, y]) =>
  x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h;

/** The cells as the page draws them, by ID. */
const drawnCells = (page, root) =>
  page.locator(`${root} [data-cell]`).evaluateAll((rects) =>
    Object.fromEntries(
      rects.map((rect) => [
        rect.getAttribute("data-cell"),
        {
          x: Number(rect.getAttribute("x")),
          y: Number(rect.getAttribute("y")),
          w: Number(rect.getAttribute("width")),
          h: Number(rect.getAttribute("height")),
        },
      ]),
    ),
  );

const camera = async (page, root) =>
  /^translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)$/
    .exec(
      await page
        .locator(`${root} [data-slot="whiteboard-camera"]`)
        .getAttribute("data-transform"),
    )
    .slice(1)
    .map(Number);

/** A board point as a point of the page, for the camera of this moment. */
async function screen(page, [x, y]) {
  const canvas = await page.locator(EDITOR).boundingBox();
  const [dx, dy, zoom] = await camera(page, EDITOR);
  return [canvas.x + dx + x * zoom, canvas.y + dy + y * zoom];
}

/** Zooms with the wheel until the whole fixture and the room under it are in view. */
async function zoomTo(page, desired) {
  const editor = page.locator(EDITOR);
  const canvas = await editor.boundingBox();
  for (let i = 0; i < 24; i += 1) {
    const [, , zoom] = await camera(page, EDITOR);
    if (Math.abs(zoom - desired) < 0.001) return;
    await editor.dispatchEvent("wheel", {
      ctrlKey: true,
      deltaY: Math.max(-100, Math.min(100, Math.log(zoom / desired) / 0.002)),
      clientX: canvas.x + canvas.width / 2,
      clientY: canvas.y + canvas.height / 3,
      bubbles: true,
      cancelable: true,
    });
  }
}

/** Presses at one board point and lets go at another; `rest` runs while the button is down. */
async function drag(page, from, to, rest) {
  const start = await screen(page, from);
  const end = await screen(page, to);
  await page.mouse.move(...start);
  await page.mouse.down();
  await page.mouse.move((start[0] + end[0]) / 2, (start[1] + end[1]) / 2, {
    steps: 3,
  });
  await page.mouse.move(...end, { steps: 3 });
  await rest?.();
  await page.mouse.up();
}

const clickAt = async (page, at) =>
  page.mouse.click(...(await screen(page, at)));

/**
 * Presses `key` until `done` answers true; a failure names what each press reached. The focus moves
 * a moment after the key (a menu moves it in a timeout), so each press waits for it, as a person
 * does, and a busy machine skips nothing.
 */
async function pressUntil(page, key, done, limit = 40) {
  const reached = [];
  for (let i = 0; i < limit; i += 1) {
    if (await done()) return;
    const before = await page.evaluateHandle(() => document.activeElement);
    await page.keyboard.press(key);
    await page
      .waitForFunction((at) => document.activeElement !== at, before, {
        timeout: 2000,
      })
      .catch(() => {}); // A key that moves nothing: `done` or the limit decides.
    await before.dispose();
    reached.push(
      await page.evaluate(() => {
        const at = document.activeElement;
        return at?.textContent?.trim().slice(0, 12) || at?.tagName;
      }),
    );
  }
  expect(
    await done(),
    `${key} reached what it looked for (${reached.join(", ")})`,
  ).toBe(true);
}

const focusIsOn = (page, selector) =>
  page.evaluate(
    (wanted) => document.activeElement?.matches(wanted) ?? false,
    selector,
  );

/** Chooses `preset` in the Layout menu with the mouse. */
async function choose(page, preset) {
  await page.locator('[data-tool="layout"]').click();
  const entry = page.locator(`${MENU} [data-layout="${preset}"]`);
  await expect(entry).toHaveText(WORDS[preset]);
  await entry.click();
  await expect(page.locator(MENU)).toHaveCount(0);
}

/** Opens the plus of the empty cell `box` with the mouse and chooses `what` there. */
async function plus(page, box, what) {
  await page.mouse.move(...(await screen(page, centre(box))));
  await page.locator(ADD).click();
  await page.locator(`${CELL_MENU} [data-cell-add="${what}"]`).click();
}

async function type(page, text) {
  await expect(page.locator(FIELD)).toBeVisible();
  await page.keyboard.type(text);
  await page.keyboard.press("Escape");
  await expect(page.locator(FIELD)).toHaveCount(0);
}

export async function whiteboardLayoutWalk(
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
    "Layout actors are available",
    Boolean(self?.objectId && colleague?.objectId && observer?.objectId),
  );
  const folder = await api(admin, "POST", "/api/v1/folders", {
    parentId: root,
    name: `WB layouts ${stamp}`,
    accessMode: "restricted",
    owners: [self],
    grants: [
      { principal: self, role: "folder-owner" },
      { principal: colleague, role: "contributor" },
      { principal: observer, role: "reader" },
    ],
  });
  check(
    "Layout folder is shared",
    folder.status === 201,
    String(folder.status),
  );

  const store = async (kind, title, yaml) => {
    const response = await api(admin, "POST", "/api/v1/documents", {
      folderId: folder.body.id,
      title,
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    check(
      `Stored "${title}"`,
      response.status === 201 && !!response.body?.id,
      `${response.status} ${JSON.stringify(response.body)?.slice(0, 200)}`,
    );
    return response.body.id;
  };
  const board = (label, yaml = SMALL) =>
    store("whiteboard", `WB layouts ${label} ${stamp}`, yaml);
  const read = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator(VIEW)).toBeVisible({ timeout: 30000 });
  };
  const edit = async (page, id) => {
    await read(page, id);
    const button = page.locator('[data-slot="managed-document-edit"]');
    await expect(button).toHaveAccessibleName("Edit", { timeout: 30000 });
    await expect(
      page.locator("header[data-asset-bar]").filter({ has: button }),
    ).not.toHaveAttribute("inert", /.*/);
    await button.click();
    await expect(
      page.locator(`${EDITOR} [data-slot="whiteboard-camera"]`),
    ).toHaveAttribute("data-transform", /scale\(/);
    await expect(page.locator(`${EDITOR} [data-object]`).first()).toBeVisible();
    await zoomTo(page, 0.7);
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
    );
    return yaml;
  };
  const undo = (page) => page.keyboard.press("ControlOrMeta+z");
  /** The page's cells are the stored text's cells. */
  const sameCells = async (page, yaml, where = EDITOR) =>
    expect.poll(() => drawnCells(page, where)).toEqual(cellsOf(yaml));
  const withLayouts = (count) => (yaml) => layouts(yaml).length === count;

  /** A board with one layout of `preset`, drawn with the mouse from `from` to `to`. */
  const drawn = async (page, id, preset, from, to, count = 1) => {
    await choose(page, preset);
    await drag(page, from, to);
    return stored(page, id, withLayouts(count));
  };

  try {
    await author.setViewportSize(DESK);
    const diagramTitle = `Layout tile ${stamp}`;
    const diagram = await store("diagram", diagramTitle, DIAGRAM);

    // ── L2: every preset and every kind of content, with the mouse, in Light ─────────────
    await wearTheme(author, origin, light);
    const filled = await board("L2");
    let arranged = SMALL;
    await verify(
      "L2: each preset of the Layout menu makes one layout with its cells",
      async () => {
        await edit(author, filled);
        await author.locator('[data-tool="layout"]').click();
        await expect(author.locator(MENU)).toBeVisible();
        await shot(author, "whiteboard-layout-menu-light");
        await author.keyboard.press("Escape");
        for (const [n, [preset, from, to, cells]] of [
          ["grid", [-200, 480], [160, 740], 6],
          ["bento", [200, 480], [600, 740], 5],
          ["card", [640, 480], [800, 740], 1],
          ["card-grid", [840, 480], [1160, 740], 3],
        ].entries()) {
          arranged = await drawn(author, filled, preset, from, to, n + 1);
          const made = layouts(arranged).at(-1);
          expect(made.layout).toBe(preset);
          expect(made.cells).toHaveLength(cells);
          await sameCells(author, arranged);
        }
        const ids = cellIds(arranged).flat();
        expect(new Set(ids).size).toBe(15);
      },
    );
    const [gridCells] = cellIds(arranged);
    const fill = async (n, act) => {
      await plus(author, cellsOf(arranged)[gridCells[n]], act[0]);
      await act[1]();
      const full = (yaml) =>
        layouts(yaml)[0].cells[n].members.length === 1 &&
        (act[2]?.(yaml, layouts(yaml)[0].cells[n].members[0]) ?? true);
      arranged = await stored(author, filled, full);
      const [member] = layouts(arranged)[0].cells[n].members;
      expect(
        holds(
          cellsOf(arranged)[gridCells[n]],
          centre(objectIn(arranged, member).box),
        ),
      ).toBe(true);
      return objectIn(arranged, member);
    };
    await verify(
      "L2: a text, a sticky, an image and an Atlas asset each fill the cell whose plus was used",
      async () => {
        const reads = (words) => (yaml, id) =>
          objectIn(yaml, id)?.text === words;
        const text = await fill(0, [
          "text",
          () => type(author, "Retries stay with the caller."),
          reads("Retries stay with the caller."),
        ]);
        expect(text.type).toBe("text");
        const sticky = await fill(1, [
          "sticky",
          () => type(author, "Ask operations"),
          reads("Ask operations"),
        ]);
        expect(sticky.type).toBe("sticky");
        const chooser = author.waitForEvent("filechooser", { timeout: 15000 });
        const image = await fill(2, [
          "image",
          async () =>
            (await chooser).setFiles({
              name: "rack.png",
              mimeType: "image/png",
              buffer: noisePng(160, 120),
            }),
        ]);
        expect(image.type).toBe("image");
        const placed = await fill(3, [
          "asset",
          async () => {
            await expect(author.locator(PICKER)).toBeVisible({
              timeout: 30000,
            });
            await author
              .locator(`${PICKER} [data-slot="reference-search"]`)
              .fill(diagramTitle);
            const row = author
              .locator(
                `${SEARCH} [data-search-row="reference"][data-search-id="${diagram}"]`,
              )
              .first();
            await expect(row).toBeVisible({ timeout: 60000 });
            await row.click();
            await expect(author.locator(SEARCH)).toHaveCount(0);
            const place = author.locator(
              `${PICKER} [data-slot="reference-choose"]`,
            );
            await expect(place).toBeEnabled({ timeout: 30000 });
            await place.click();
            await expect(author.locator(PICKER)).toHaveCount(0);
          },
        ]);
        expect(placed).toMatchObject({ type: "placement", asset: diagram });
      },
    );
    await verify(
      "L2: the content goes with a layout that moves and is resized, and the cells keep their IDs",
      async () => {
        const id = layouts(arranged)[0].id;
        const contents = (yaml) =>
          layouts(yaml)[0].cells.flatMap(({ members }) => members);
        const boxes = (yaml) =>
          contents(yaml).map((member) => objectIn(yaml, member).box);
        await author.keyboard.press("Escape");
        await author.keyboard.press("Escape");
        // The press is on an empty cell, beside its plus: it takes the layout.
        const before = arranged;
        const free = beside(cellsOf(before)[gridCells[4]]);
        await drag(author, free, [free[0] - 24, free[1] - 16]);
        const moved = await stored(author, filled, (yaml) => yaml !== before);
        const [was, is] = [before, moved].map((yaml) => objectIn(yaml, id).box);
        const by = [is.x - was.x, is.y - was.y];
        expect(Math.hypot(...by)).toBeGreaterThan(4);
        expect(boxes(moved)).toEqual(
          boxes(before).map((box) => ({
            ...box,
            x: round(box.x + by[0]),
            y: round(box.y + by[1]),
          })),
        );
        await expect(author.locator(SELECTION)).toHaveAttribute(
          "data-count",
          "1",
        );
        const corner = [is.x + is.w, is.y + is.h];
        await drag(author, corner, [corner[0] + 12, corner[1] + 60], () =>
          shot(author, "whiteboard-layout-resizing-light"),
        );
        const sized = await stored(author, filled, (yaml) => yaml !== moved);
        const after = objectIn(sized, id).box;
        expect(after.h).toBeGreaterThan(is.h + 40);
        expect(cellIds(sized)).toEqual(cellIds(before));
        expect(contents(sized)).toEqual(contents(before));
        const cells = cellsOf(sized);
        for (const { id: cell, members } of layouts(sized)[0].cells)
          for (const member of members)
            expect(
              holds(cells[cell], centre(objectIn(sized, member).box)),
              `${member} is in ${cell}`,
            ).toBe(true);
        await sameCells(author, sized);
        await shot(author, "whiteboard-layouts-light");
        await author.reload({ waitUntil: "domcontentloaded" });
        await expect(author.locator(VIEW)).toBeVisible({ timeout: 30000 });
        await sameCells(author, sized, VIEW);
        expect((await headOf(author, filled)).yaml).toBe(sized);
        await shot(author, "whiteboard-layouts-read-light");
        arranged = sized;
      },
    );

    // ── L3: the keyboard alone, in Dark ──────────────────────────────────────────────────
    await wearTheme(author, origin, dark);
    {
      const id = await board("L3");
      let text = SMALL;
      await verify(
        "L3: G and Enter place a Bento grid, the arrows go from cell to cell, and a sticky fills one",
        async () => {
          await edit(author, id);
          await author.locator(EDITOR).focus();
          await author.keyboard.press("g");
          await expect(author.locator(MENU)).toBeVisible();
          await expect(author.locator(`${MENU}:focus-within`)).toBeVisible();
          await pressUntil(author, "ArrowDown", () =>
            focusIsOn(author, '[data-layout="bento"]'),
          );
          await shot(author, "whiteboard-layout-menu-dark");
          await author.keyboard.press("Enter");
          await expect(author.locator(MENU)).toHaveCount(0);
          await author.keyboard.press("Enter");
          text = await stored(author, id, withLayouts(1));
          const [layout] = layouts(text);
          expect(layout.layout).toBe("bento");
          await author.keyboard.press("Enter");
          await expect(author.locator(STATUS)).toContainText("Cell 1 of 5");
          await author.keyboard.press("ArrowRight");
          await expect(author.locator(STATUS)).toContainText("Cell 2 of 5");
          await author.keyboard.press("ArrowDown");
          await expect(author.locator(STATUS)).toContainText("Cell 4 of 5");
          await expect(author.locator(CELL)).toBeVisible();
          await shot(author, "whiteboard-layout-cell-dark");
          await author.keyboard.press("Enter");
          await expect(
            author.locator(`${CELL_MENU}:focus-within`),
          ).toBeVisible();
          await pressUntil(author, "ArrowDown", () =>
            focusIsOn(author, '[data-cell-add="sticky"]'),
          );
          await shot(author, "whiteboard-cell-menu-dark");
          await author.keyboard.press("Enter");
          await type(author, "Who signs this?");
          text = await stored(author, id, (yaml) =>
            yaml.includes("Who signs this?"),
          );
          const [member] = layouts(text)[0].cells[3].members;
          const { type: kind, box } = objectIn(text, member);
          expect(kind).toBe("sticky");
          expect(holds(cellsOf(text)[layout.cells[3].id], centre(box))).toBe(
            true,
          );
        },
      );
      await verify(
        "L3: Properties changes the gap, and the cells and their content follow",
        async () => {
          const toggle = author.locator(OUTLINE_TOGGLE);
          if ((await toggle.getAttribute("aria-pressed")) !== "true") {
            await toggle.focus();
            await author.keyboard.press("Enter");
          }
          await author.locator(EDITOR).focus();
          const gap = author.locator(`${PROPERTIES} [data-geometry-field=gap]`);
          // The sticky is selected, and its layout is the object before it.
          await pressUntil(
            author,
            "Shift+Tab",
            async () => (await gap.count()) === 1,
          );
          await expect(
            author.locator(PROPERTIES).getByText(WORDS.bento, { exact: true }),
          ).toBeVisible();
          await expect(
            author.locator(PROPERTIES).getByLabel(WORDS.gap, { exact: true }),
          ).toBeVisible();
          await gap.focus();
          await author.keyboard.press("ControlOrMeta+a");
          await author.keyboard.type("40");
          await author.keyboard.press("Enter");
          text = await stored(
            author,
            id,
            (yaml) => layouts(yaml)[0].gap === 40,
          );
          await sameCells(author, text);
          const { id: cell, members } = layouts(text)[0].cells[3];
          expect(
            holds(cellsOf(text)[cell], centre(objectIn(text, members[0]).box)),
          ).toBe(true);
          await shot(author, "whiteboard-layout-properties-dark");
        },
      );
      await verify(
        `L3: "${WORDS.remove}" asks, and "${WORDS.keep}" leaves the sticky where it was`,
        async () => {
          const sticky = layouts(text)[0].cells[3].members[0];
          const { box } = objectIn(text, sticky);
          await author
            .locator('[data-slot="whiteboard-remove-layout-button"]')
            .focus();
          await author.keyboard.press("Enter");
          const ask = author.locator(ASK);
          await expect(ask).toContainText(WORDS.ask);
          await expect(ask).toContainText(WORDS.everything);
          await shot(author, "whiteboard-remove-layout-dark");
          await pressUntil(author, "Tab", () =>
            focusIsOn(author, '[data-slot="whiteboard-keep-content"]'),
          );
          await author.keyboard.press("Enter");
          await expect(ask).toHaveCount(0);
          const kept = await stored(author, id, withLayouts(0));
          expect(objectIn(kept, sticky).box).toEqual(box);
          expect(objects(kept)).toHaveLength(objects(SMALL).length + 1);
          await author.locator(EDITOR).focus();
          await undo(author);
          expect(await stored(author, id, withLayouts(1))).toBe(text);
        },
      );
    }
    await verify("L2: the filled layouts in the dark theme", async () => {
      await edit(author, filled);
      await sameCells(author, arranged);
      await clickAt(author, beside(cellsOf(arranged)[cellIds(arranged)[1][0]]));
      await expect(author.locator(SELECTION)).toHaveAttribute(
        "data-count",
        "1",
      );
      await shot(author, "whiteboard-layouts-dark");
    });

    // ── L4: a connector ends at a cell and stays on its edge ─────────────────────────────
    await wearTheme(author, origin, light);
    {
      const id = await board("L4");
      await verify(
        "L4: a connector drawn to a cell stays on that cell's edge through a resize, and undo is exact",
        async () => {
          await edit(author, id);
          const made = await drawn(
            author,
            id,
            "card-grid",
            [200, 480],
            [600, 740],
          );
          const { id: layout, cells } = layouts(made)[0];
          const target = cells[1].id;
          const box = cellsOf(made)[target];
          await author.locator(EDITOR).focus();
          await author.keyboard.press("c");
          await drag(author, [180, 100], [box.x + box.w / 2, box.y + 12]);
          const joined = await stored(author, id, (yaml) =>
            objects(yaml).some(
              ({ type: kind, to }) =>
                kind === "connector" && to?.object === target,
            ),
          );
          const line = objects(joined).find(({ to }) => to?.object === target);
          const tip = async () =>
            (
              await author
                .locator(
                  `${EDITOR} [data-whiteboard-item="connector"][data-id="${line.id}"] polygon`,
                )
                .first()
                .getAttribute("points")
            )
              .split(" ")[0]
              .split(",")
              .map(Number);
          const onEdge = ([x, y], { x: left, y: top, w, h }) =>
            ({
              top: [left + w / 2, top],
              right: [left + w, top + h / 2],
              bottom: [left + w / 2, top + h],
              left: [left, top + h / 2],
            })[line.to.anchor].every(
              (value, axis) => Math.abs(value - [x, y][axis]) < 0.02,
            );
          const ended = async (yaml) =>
            expect
              .poll(async () => onEdge(await tip(), cellsOf(yaml)[target]))
              .toBe(true);
          await ended(joined);
          await author.keyboard.press("Escape");
          const gutter = objectIn(joined, layout).box;
          await clickAt(author, beside(cellsOf(joined)[cells[0].id]));
          await expect(author.locator(SELECTION)).toHaveAttribute(
            "data-count",
            "1",
          );
          const corner = [gutter.x + gutter.w, gutter.y + gutter.h];
          await drag(author, corner, [corner[0] + 120, corner[1] - 40]);
          const sized = await stored(author, id, (yaml) => yaml !== joined);
          expect(cellsOf(sized)[target]).not.toEqual(cellsOf(joined)[target]);
          expect(objectIn(sized, line.id).to).toEqual(line.to);
          await ended(sized);
          await shot(author, "whiteboard-layout-connector-light");
          await undo(author);
          expect(await stored(author, id, (yaml) => yaml === joined)).toBe(
            joined,
          );
          await sameCells(author, joined);
          await ended(joined);
        },
      );
    }

    // ── L5: the smallest track, and a cell that already has content ──────────────────────
    {
      const id = await board("L5");
      let text = SMALL;
      await verify(
        "L5: a track handle dragged far past its neighbour stops at 48 units, and undo is exact",
        async () => {
          await edit(author, id);
          const made = await drawn(author, id, "grid", [200, 480], [600, 740]);
          const [one, two] = layouts(made)[0].cells.map(
            (cell) => cellsOf(made)[cell.id],
          );
          const handle = author.locator(`${EDITOR} [data-track="columns:0"]`);
          await expect(handle).toBeVisible();
          const at = [(one.x + one.w + two.x) / 2, one.y + one.h / 2];
          await drag(author, at, [at[0] - 400, at[1]], async () => {
            await expect(
              author.locator('[data-slot="whiteboard-track-sizes"]'),
            ).toHaveText(/^48 · /);
            await shot(author, "whiteboard-layout-track-light");
          });
          text = await stored(author, id, (yaml) => yaml !== made);
          const [first, second] = layouts(text)[0].columns;
          expect(first).toBe(48);
          expect(second).toBeCloseTo(one.w + two.w - 48, 1);
          await sameCells(author, text);
          await undo(author);
          text = await stored(author, id, (yaml) => yaml === made);
        },
      );
      await verify(
        "L5: an object dropped on an empty cell fills it, and a second one goes back with the reason",
        async () => {
          const [, , cell] = layouts(text)[0].cells;
          const to = centre(cellsOf(text)[cell.id]);
          const pick = (yaml, item) => {
            const { x, y } = objectIn(yaml, item).box;
            return [x + 12, y + 12];
          };
          await author.keyboard.press("Escape");
          await drag(author, pick(text, "n1"), to, () =>
            shot(author, "whiteboard-cell-target-light"),
          );
          text = await stored(author, id, (yaml) =>
            layouts(yaml)[0].cells[2].members.includes("n1"),
          );
          await author.keyboard.press("Escape");
          await drag(author, pick(text, "n2"), to);
          await expect(author.locator(STATUS)).toContainText(WORDS.full);
          await shot(author, "whiteboard-cell-full-light");
          await expect
            .poll(() =>
              author
                .locator(
                  `${EDITOR} [data-whiteboard-item="sticky"][data-id="n2"] rect`,
                )
                .first()
                .getAttribute("y"),
            )
            .toBe(String(objectIn(SMALL, "n2").box.y));
          await expect(author.locator(SAVE_STATUS)).toHaveAttribute(
            "data-status",
            "saved",
          );
          expect((await headOf(author, id)).yaml).toBe(text);
        },
      );
    }

    // ── L8: an answer is lost; another page saved first ──────────────────────────────────
    {
      const id = await board("L8 lost");
      const sent = [];
      let first = null;
      const lose = async (route) => {
        if (!goesTo(id, route.request())) return route.fallback();
        sent.push(route.request().postDataJSON().yaml);
        if (sent.length > 1) return route.continue();
        // The save is stored; its answer never reaches the page.
        first = (await route.fetch()).status();
        return route.abort("failed");
      };
      await author.route(savesOf(id), lose);
      try {
        await verify(
          "L8: a layout whose save lost its answer is one layout after the retry and a reload",
          async () => {
            await edit(author, id);
            await choose(author, "bento");
            await drag(author, [200, 480], [600, 740]);
            await expect.poll(() => first, { timeout: 30000 }).toBe(201);
            const text = await stored(author, id, withLayouts(1));
            expect(text).toBe(sent[0]);
            await expect(author.locator(CONFLICT)).toHaveCount(0);
            await expect(author.locator(PROBLEM)).toHaveCount(0);
            await author.reload({ waitUntil: "domcontentloaded" });
            await expect(author.locator(VIEW)).toBeVisible({ timeout: 30000 });
            await expect(
              author.locator(`${VIEW} [data-whiteboard-item="layout"]`),
            ).toHaveCount(1);
            await sameCells(author, text, VIEW);
            expect((await headOf(author, id)).yaml).toBe(text);
          },
        );
      } finally {
        await author.unroute(savesOf(id), lose);
      }
    }
    {
      const id = await board("L8 conflict");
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
          "L8: another page saved a layout first, and Keep mine stores this page's one layout",
          async () => {
            await other.setViewportSize(DESK);
            await edit(author, id);
            await edit(other, id);
            await choose(author, "grid");
            await drag(author, [200, 480], [600, 740]);
            await expect.poll(() => attempts.length).toBe(1);
            await other.bringToFront();
            await drawn(other, id, "card", [640, 480], [800, 740]);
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
            const kept = await stored(
              author,
              id,
              (yaml) => layouts(yaml)[0]?.layout === "grid",
            );
            expect(kept).toBe(attempts[0]);
            expect(layouts(kept)).toHaveLength(1);
            await expect(
              author.locator(`${EDITOR} [data-whiteboard-item="layout"]`),
            ).toHaveCount(1);
            await sameCells(author, kept);
          },
        );
      } finally {
        release();
        await author.unroute(savesOf(id), hold);
        await other.close();
      }
    }

    // ── L9: a Reader sees the same cells and no handles, at a desk and on a phone ────────
    for (const [name, size] of [
      ["desk", DESK],
      ["phone", PHONE],
    ])
      await verify(
        `L9: a Reader's ${name} draws the same cells without handles, and the layout fits on request`,
        async () => {
          await reader.setViewportSize(size);
          await read(reader, filled);
          await sameCells(reader, arranged, VIEW);
          for (const none of [
            "[data-track]",
            "[data-handle]",
            ADD,
            '[data-tool="layout"]',
            '[data-slot="whiteboard-empty-cell"]',
          ])
            await expect(reader.locator(none)).toHaveCount(0);
          const { id: layout } = layouts(arranged)[0];
          const entry = reader.locator(
            `[data-outline-id="${layout}"] [data-slot="whiteboard-outline-entry"]`,
          );
          if ((await entry.count()) === 0)
            await reader.locator(OUTLINE_TOGGLE).click();
          await entry.first().click();
          if (name === "phone" && (await entry.count()) > 0)
            await reader.keyboard.press("Escape");
          const drawnLayout = reader.locator(
            `${VIEW} [data-whiteboard-item="layout"][data-id="${layout}"]`,
          );
          await expect(async () => {
            const [canvas, box] = await Promise.all([
              reader.locator('[data-slot="whiteboard-canvas"]').boundingBox(),
              drawnLayout.boundingBox(),
            ]);
            expect(box.x).toBeGreaterThanOrEqual(canvas.x - 1);
            expect(box.y).toBeGreaterThanOrEqual(canvas.y - 1);
            expect(box.x + box.width).toBeLessThanOrEqual(
              canvas.x + canvas.width + 1,
            );
            expect(box.y + box.height).toBeLessThanOrEqual(
              canvas.y + canvas.height + 1,
            );
          }).toPass({ timeout: 10000 });
          await shot(reader, `whiteboard-layout-reader-${name}`);
        },
      );
  } finally {
    if (viewport) await author.setViewportSize(viewport);
    if (readerViewport) await reader.setViewportSize(readerViewport);
    await restoreTheme(author, previousTheme);
  }
}
