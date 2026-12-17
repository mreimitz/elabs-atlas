/**
 * DG-537: Atlas assets on a whiteboard in a real browser: placed from the picker, by a drag from the
 * side bar and by keyboard, and what each person then sees of them.
 *
 * Chris places on boards in his own Personal area (the parts "A1" to "A11"). For the parts about
 * access, Alex owns a board and its sources and Chris reads them ("A3" to "A14").
 *
 * - A1 (Light, pointer): the same diagram from "Add Atlas asset", by a drag to a point and from its
 *   pasted link; the three placements store the same fields except ID and box, the dragged one's
 *   centre is the drop point.
 *   While it is dragged, the outline has the tile's size and name. A drag ended with Escape and a
 *   dragged folder place nothing.
 * - Chart: a drag places it live, whole and at its own size.
 * - Another board: from the picker's search, from its list without a search, and from its pasted
 *   link; each way stores one live placement of the whole board.
 * - Reader: a published document of Alex's, which Chris may not move: no folder takes its row, his
 *   board does, and it stays where it is.
 * - Scene: the picker places one scene of a story. A dragged story shows "Choose scene…" without
 *   another click; the chosen scene becomes the same placement's part, and one undo brings the
 *   whole story back.
 * - A2 (Dark, keyboard only): Tab to "Edit" and to the canvas, its menu, the search, "Place on
 *   board", then Enter opens it.
 * - A11: page 2 saves while page 1 places an asset: the conflict banner; "Keep mine" stores one.
 * - A3: the board is used while every source is held back; a tile's box is the same once it loads.
 * - A4: a source placed twice is read once, also when one of the two shows only a part.
 * - Boards on boards: a board that stands on itself, and two that stand on each other, as Alex
 *   edits them and as Chris reads their approved versions. Each placed board is one named card,
 *   never its own content, and the requests stop: a save asks again once, not for ever.
 * - A5: of two placements of one approved diagram, one takes "Use approved version" from its menu.
 *   Once a newer version is saved and not approved, the other shows it and this one does not.
 * - A6: a source Chris may not read: a placeholder, and no title, search hit, kind or content.
 * - A8: access withdrawn while the board is open takes the preview away.
 * - A9: a source in the trash: the sentence, the kept box, and "Remove".
 * - A10: "Open asset" opens the source; a tile whose source is withheld has no such action.
 * - A14 (phone, touch): a tap offers "Open asset"; the placeholder, too small there for words, shows only its lock.
 *
 * The parts from A3 on read the tile drawing's own attributes (`data-tile-state`,
 * `whiteboard-tile-open`). Every part has its own board and runs to its end even when an earlier
 * one failed; every failure fails the step.
 *
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `whiteboardPlacementWalk`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { parse, parseDocument } from "yaml";
import { CHART_STARTERS } from "../../../src/spec/chart-starters.mjs";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

const WORDS = {
  add: "Add Atlas asset",
  place: "Place on board",
  scene: "Choose scene…",
  open: "Open asset",
  remove: "Remove",
  useApproved: "Use approved version",
  approved: "Approved version",
  restricted: "You do not have access to this item.",
  missing: "This item is no longer available.",
  conflict: "Someone else saved this whiteboard while you were editing",
  keepMine: "Keep mine",
};

const EDITOR = '[data-slot="whiteboard-editor"]';
const CAMERA = `${EDITOR} [data-slot="whiteboard-camera"]`;
const OBJECTS = `${EDITOR} g[data-object]`;
const SELECTION = '[data-slot="whiteboard-selection"]';
const FIELD = '[data-slot="whiteboard-text-field"]';
const MENU = '[data-slot="whiteboard-context-menu"]';
const ADD = '[data-slot="whiteboard-add-asset"]';
const SCENE = '[data-slot="whiteboard-choose-scene"]';
const OUTLINE = '[data-slot="whiteboard-drop-tile"]';
const CONFLICT = '[data-slot="managed-conflict"]';
const SAVE_STATUS = '[data-slot="managed-save-status"]';
const PICKER = '[data-slot="reference-picker"]';
const SEARCH = '[data-slot="search-modal"][data-search-mode="reference"]';

/** A placement's stored fields without its ID and box. */
const sharedFields = (object) =>
  JSON.stringify(
    Object.entries(object ?? {})
      .filter(([key]) => key !== "id" && key !== "box")
      .sort(([a], [b]) => a.localeCompare(b)),
  );

/**
 * In the page: the colours of the picture at `url`, each with its share of the coloured pixels. Grays
 * are left out (text, lines, paper). `paper` goes behind a transparent picture; the answer's own
 * `paper` is the picture's most frequent colour. `ink` is how much lighter (above 0) or darker than
 * the paper its strongest gray is: series colours are the same in both themes, the text is not.
 */
async function coloursOf({ url, paper }) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (paper) {
    context.fillStyle = `rgb(${paper.join(" ")})`;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const counts = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const found = [...counts]
    .sort(([, a], [, b]) => b - a)
    .map(([key, count]) => ({
      rgb: [key >> 16, (key >> 8) & 255, key & 255],
      count,
    }));
  const coloured = found.filter(
    ({ rgb }) => Math.max(...rgb) - Math.min(...rgb) > 40,
  );
  const all = coloured.reduce((sum, { count }) => sum + count, 0);
  const light = (rgb) => (rgb[0] + rgb[1] + rgb[2]) / 3;
  const ground = light(paper ?? found[0].rgb);
  const ink = found
    .filter(
      ({ rgb, count }) =>
        Math.max(...rgb) - Math.min(...rgb) <= 40 &&
        count >= (canvas.width * canvas.height) / 20000,
    )
    .map(({ rgb }) => light(rgb) - ground)
    .reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
  return {
    paper: found[0].rgb,
    ink: Math.round(ink),
    colours: coloured
      .map(({ rgb, count }) => ({ rgb, share: count / all }))
      .filter(({ share }) => share >= 0.002),
  };
}

/** In the page: every pixel of the picture at `url`, as text two equal pictures share. */
async function pixelsOf(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d").drawImage(image, 0, 0);
  return canvas.toDataURL();
}

/** The main colours of `one` (5% of its coloured pixels or more) that `other` does not have. */
const coloursMissing = (one, other) =>
  one
    .filter(({ share }) => share >= 0.05)
    .filter(
      ({ rgb }) =>
        !other.some((its) =>
          its.rgb.every((v, i) => Math.abs(v - rgb[i]) <= 6),
        ),
    )
    .map(({ rgb }) => rgb.join(" "));

export async function whiteboardPlacementWalk(
  origin,
  {
    author,
    authorName,
    admin,
    adminName,
    api,
    check,
    verify,
    shot,
    wearTheme,
    keepTheme,
    restoreTheme,
    revealSidebarFolder,
    folderPrincipal,
    ownPrincipal,
    headOf,
    personalRootId,
    light,
    dark,
    phone,
  },
) {
  const who = authorName.split(" ")[0];
  const owner = adminName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);

  /** The ID of what `answer` created; anything else than 201 ends the walk. */
  const madeId = (what, answer) => {
    check(
      `Setup: ${what}`,
      answer.status === 201 && typeof answer.body?.id === "string",
      `${answer.status} ${answer.body?.code ?? ""}`,
    );
    return answer.body.id;
  };
  const store = async (page, folderId, kind, title, yaml) =>
    madeId(
      `a ${kind} "${title}"`,
      await api(page, "POST", "/api/v1/documents", {
        folderId,
        title,
        kind,
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      }),
    );
  const diagramText = (title) =>
    `diagram: "1"\ntitle: ${title}\nnodes:\n  - { id: a, title: Gateway }\n  - { id: b, title: Store }\n`;

  const isSave = (id) => (request) =>
    request.method() === "POST" &&
    new URL(request.url()).pathname === `/api/v1/documents/${id}/revisions`;

  /**
   * Every save POST of board `id` on `page`, and its answer. `seen`: how many of them an earlier
   * `settled` has waited for.
   */
  const watchSaves = (page, id) => {
    const sent = [];
    const answered = [];
    const onRequest = (request) => {
      if (isSave(id)(request)) sent.push(request.postDataJSON()?.yaml);
    };
    const onResponse = (response) => {
      if (isSave(id)(response.request())) answered.push(response.status());
    };
    page.on("request", onRequest);
    page.on("response", onResponse);
    return {
      sent,
      answered,
      seen: 0,
      stop: () => {
        page.off("request", onRequest);
        page.off("response", onResponse);
      },
    };
  };

  const storedObjects = async (page, id) =>
    parse((await headOf(page, id)).yaml).objects;

  /**
   * After a change to board `id`: waits until it is sent, answered and stored; the stored board's
   * objects. Without a change since the last call there is nothing to wait for, and it fails.
   */
  const settled = async (page, id, saves) => {
    await expect
      .poll(() => saves.sent.length, { timeout: 30000 })
      .toBeGreaterThan(saves.seen);
    await expect(page.locator(SAVE_STATUS)).toHaveAttribute(
      "data-status",
      "saved",
      { timeout: 30000 },
    );
    await expect
      .poll(() => saves.answered.length, { timeout: 30000 })
      .toBe(saves.sent.length);
    expect(saves.answered.every((status) => status === 201)).toBe(true);
    const { yaml } = await headOf(page, id);
    expect(yaml).toBe(saves.sent.at(-1));
    saves.seen = saves.sent.length;
    return parse(yaml).objects;
  };

  const openBoard = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(
      page.locator('[data-slot="whiteboard-canvas"]').first(),
    ).toBeVisible({ timeout: 60000 });
  };
  const openEditor = async (page, id, how = (edit) => edit.click()) => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    const edit = page.locator('[data-slot="managed-document-edit"]');
    await expect(edit).toHaveAccessibleName("Edit", { timeout: 60000 });
    // While the document loads its bar is inert: a key or click there does nothing.
    await expect(
      page.locator("header[data-asset-bar]").filter({ has: edit }),
    ).not.toHaveAttribute("inert", /.*/, { timeout: 60000 });
    await how(edit);
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 30000 });
    await expect(page.locator(OBJECTS).first()).toBeVisible();
  };
  /** Presses Tab until `target` has the focus. The side bar's rows come first, so it may take many. */
  const tabTo = async (page, target) => {
    const hasFocus = () =>
      target.evaluate((node) => node === node.ownerDocument.activeElement);
    for (let n = 0; n < 500 && !(await hasFocus()); n += 1)
      await page.keyboard.press("Tab");
    await expect(target).toBeFocused();
  };
  const wears = (page, tag, theme) =>
    verify(`${tag}: the open editor wears ${theme}`, () =>
      expect(page.locator("html")).toHaveAttribute("data-theme", theme),
    );

  /** The editor's camera at rest (opening and Fit glide): two reads 100 ms apart agree. */
  const camera = async (page) => {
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
    const m = /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/.exec(value);
    return { x: +m[1], y: +m[2], k: +m[3] };
  };
  /** A place of the canvas, given as shares of its width and height: on screen and on the board. */
  const spot = async (page, fx, fy) => {
    const t = await camera(page);
    const box = await page.locator(EDITOR).boundingBox();
    const screen = { x: box.x + box.width * fx, y: box.y + box.height * fy };
    return {
      screen,
      board: {
        x: (screen.x - box.x - t.x) / t.k,
        y: (screen.y - box.y - t.y) / t.k,
      },
      // One screen pixel in board units: a pointer is no finer.
      pixel: 1 / t.k,
      scale: t.k,
    };
  };
  const centredOn = (box, { board, pixel }) =>
    Math.abs(box.x + box.w / 2 - board.x) <= pixel &&
    Math.abs(box.y + box.h / 2 - board.y) <= pixel;

  /** The objects of `after` that `before` does not have. */
  const fresh = (before, after) => {
    const known = new Set(before.map((object) => object.id));
    return after.filter((object) => !known.has(object.id));
  };
  const small = parse(SMALL).objects;

  const sidebarRow = (page, documentId) =>
    page
      .locator(
        `[data-sidebar="sidebar"] a[data-managed-document="${documentId}"]`,
      )
      .first();
  /** The side bar open, with the row of `documentId` in `folderId` on screen. */
  const showRow = async (page, folderId, documentId) => {
    await revealSidebarFolder(page, folderId);
    const toggle = page
      .locator(
        `[data-sidebar="sidebar"] [data-managed-folder-toggle="${folderId}"]`,
      )
      .first();
    if ((await toggle.getAttribute("aria-expanded")) !== "true")
      await toggle.click();
    const row = sidebarRow(page, documentId);
    await expect(row).toBeVisible({ timeout: 30000 });
    await row.scrollIntoViewIfNeeded();
  };
  const folderRow = (page, id) =>
    page
      .locator(`[data-sidebar="sidebar"] [data-managed-folder="${id}"]`)
      .first();
  /** What the drag in progress is over: the board or a folder's ID, and whether that takes it. */
  const dragOver = (page) => page.evaluate(() => window.atlasWalkDrag ?? null);
  const isOver = async (page, where, taken) => {
    let seen = null;
    try {
      await expect
        .poll(async () => (seen = await dragOver(page)), { timeout: 10000 })
        .toEqual({ where, taken });
    } catch {
      // On one line: a failed check shows only the first.
      const carried = await page.evaluate(() => window.atlasWalkCarried);
      throw new Error(
        `the drag is over ${JSON.stringify(seen)}, not ${JSON.stringify({ where, taken })}; it carries ${carried}`,
      );
    }
  };
  const recordDrag = (page) =>
    page.evaluate((editor) => {
      const recording = "atlasWalkDrag" in window;
      window.atlasWalkDrag = null;
      window.atlasWalkCarried = null;
      if (recording) return;
      window.addEventListener("dragstart", (event) => {
        window.atlasWalkCarried = event.dataTransfer.getData(
          "application/x-atlas-managed-resource",
        );
      });
      // Captured, because the board stops the event; read once every listener has run.
      window.addEventListener(
        "dragover",
        (event) => {
          const { target } = event;
          setTimeout(() => {
            window.atlasWalkDrag = {
              where: target.closest(editor)
                ? "board"
                : (target
                    .closest("[data-managed-folder]")
                    ?.getAttribute("data-managed-folder") ?? null),
              taken: event.defaultPrevented,
            };
          });
        },
        true,
      );
    }, EDITOR);
  /**
   * Drags `row` to `to` by hand (`dragTo` scrolls): a screen point, or a row, which is scrolled into
   * view once the drag has begun. `over` runs before the drop.
   */
  const drag = async (page, row, to, over) => {
    await recordDrag(page);
    const box = await row.boundingBox();
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    try {
      await page.mouse.move(from.x + 20, from.y + 4, { steps: 4 });
      let at = to;
      if (typeof to.boundingBox === "function") {
        await to.evaluate((node) => node.scrollIntoView({ block: "center" }));
        const target = await to.boundingBox();
        at = {
          x: target.x + target.width / 2,
          y: target.y + target.height / 2,
        };
      }
      // The move that reaches an element sends it `dragenter` alone; only the next one is a
      // `dragover`. So one pixel beside the target first, then the exact point.
      await page.mouse.move(at.x - 1, at.y, { steps: 8 });
      await page.mouse.move(at.x, at.y);
      await over?.();
    } finally {
      await page.mouse.up();
    }
  };
  const dragRow = (page, documentId, to, over) =>
    drag(page, sidebarRow(page, documentId), to, over);

  /**
   * Finds `title` in the open picker by typing and takes the found document; it is then the choice,
   * not yet placed. `how` is the pointer's or the keyboard's way. Answers the "Place on board" button.
   */
  const find = async (page, title, documentId, how) => {
    await expect(page.locator(PICKER)).toBeVisible({ timeout: 30000 });
    await how.type(
      page.locator(`${PICKER} [data-slot="reference-search"]`),
      title,
    );
    const row = page
      .locator(
        `${SEARCH} [data-search-row="reference"][data-search-id="${documentId}"]`,
      )
      .first();
    await expect(row).toBeVisible({ timeout: 60000 });
    await how.take(row);
    await expect(page.locator(SEARCH)).toHaveCount(0, { timeout: 30000 });
    const place = page.locator(`${PICKER} [data-slot="reference-choose"]`);
    await expect(place).toHaveText(WORDS.place);
    await expect(place).toBeEnabled({ timeout: 30000 });
    return place;
  };
  const byPointer = {
    type: (field, title) => field.fill(title),
    take: (row) => row.click(),
  };
  /**
   * Opens the folders `path` in the picker's "Personal" list, without a search, and takes the
   * document there. Answers the "Place on board" button.
   */
  const browse = async (page, path, documentId) => {
    const row = (id) =>
      page.locator(
        `${PICKER} [data-slot="reference-tree"] [data-tree-id="${id}"]`,
      );
    for (const id of [
      "section:personal",
      ...path.map((folder) => `personal/folder:${folder}`),
    ]) {
      await expect(row(id)).toBeVisible({ timeout: 60000 });
      if ((await row(id).getAttribute("aria-expanded")) !== "true")
        await row(id).click();
    }
    await row(`personal/ws:${documentId}`).click({ timeout: 30000 });
    const place = page.locator(`${PICKER} [data-slot="reference-choose"]`);
    await expect(place).toHaveText(WORDS.place);
    await expect(place).toBeEnabled({ timeout: 30000 });
    return place;
  };
  /** Pastes the document's link on the canvas. */
  const pasteLink = async (page, documentId) => {
    const canvas = page.locator(EDITOR);
    await canvas.focus();
    // Pasted without the machine's clipboard, which belongs to whoever sits there.
    await canvas.evaluate((element, link) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", link);
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData,
        }),
      );
    }, `${origin}/#m/doc/${documentId}`);
  };
  const pickScene = async (page, title) => {
    await page.locator(`${PICKER} [data-slot="choose-scene"]`).click();
    await page.getByRole("option").filter({ hasText: title }).click();
  };

  const errors = [];
  const onError = (error) => errors.push(error.message);
  const failures = [];
  const part = async (name, page, run) => {
    try {
      await run();
    } catch (error) {
      // The first line, and the element an expectation waited for.
      const lines = String(error?.message ?? error).split("\n");
      const waited = lines.find((line) => /Locator:|waiting for/.test(line));
      failures.push(
        `${name}: ${lines[0]}${waited ? ` [${waited.trim()}]` : ""}`,
      );
      await shot(
        page,
        `whiteboard-placement-failed-${name.replace(/\W+/g, "-").toLowerCase()}`,
      ).catch(() => {});
    }
  };
  /** A part that edits board `id` on `page`, with its saves watched. */
  const withSaves = async (page, id, run) => {
    const saves = watchSaves(page, id);
    try {
      await run(saves);
    } finally {
      saves.stop();
    }
  };

  // Setup: Chris's folder with a diagram, a chart and a story.
  const folderId = madeId(
    `${who}'s folder`,
    await api(author, "POST", "/api/v1/folders", {
      parentId: await personalRootId(author),
      name: `WB assets ${stamp}`,
      accessMode: "inherited",
      grants: [],
    }),
  );
  const diagramTitle = `Srcdiagram ${stamp}`;
  const diagram = await store(
    author,
    folderId,
    "diagram",
    diagramTitle,
    diagramText(diagramTitle),
  );
  const chart = await store(
    author,
    folderId,
    "chart",
    `Srcchart ${stamp}`,
    CHART_STARTERS["chart-only"],
  );
  const storyTitle = `Srcstory ${stamp}`;
  const sceneTitle = "Where the events go";
  const story = madeId(
    `a story "${storyTitle}"`,
    await api(author, "POST", "/api/v1/stories", {
      folderId,
      title: storyTitle,
      yaml: [
        "---",
        "kind: customer-pitch",
        "template: corporate",
        `title: "${storyTitle}"`,
        'customer: ""',
        "story:",
        "  routes:",
        "    - id: rt-main",
        "      title: Main",
        "      default: true",
        "      stops: [s-open, s-events]",
        "---",
        "",
        "--- {#s-open layout=cover}",
        `# ${storyTitle}`,
        "",
        "--- {#s-events layout=title-content}",
        `# ${sceneTitle}`,
        "Every event is stored once.",
        "",
      ].join("\n"),
    }),
  );
  const board = (label) =>
    store(author, folderId, "whiteboard", `wb ${label} ${stamp}`, SMALL);

  const keptAuthor = await keepTheme(author);
  const keptAdmin = await keepTheme(admin);
  author.on("pageerror", onError);
  admin.on("pageerror", onError);
  try {
    await wearTheme(author, origin, light);

    await part("A1 picker, drag and link", author, async () => {
      const tag = `${who} (A1, ${light}, pointer)`;
      const id = await board("A1");
      await withSaves(author, id, async (saves) => {
        await openEditor(author, id);
        await wears(author, tag, light);
        const drawn = await author.locator(OBJECTS).count();
        const add = author.locator(ADD);
        await expect(add).toHaveAccessibleName(WORDS.add);
        await add.click();
        const place = await find(author, diagramTitle, diagram, byPointer);
        check(
          `${tag}: the search alone placed nothing`,
          saves.sent.length === 0 &&
            (await author.locator(OBJECTS).count()) === drawn,
        );
        await shot(author, "whiteboard-asset-picker-light");
        await place.click();
        await expect(author.locator(PICKER)).toHaveCount(0);
        const once = await settled(author, id, saves);
        const [picked, ...others] = fresh(small, once);
        check(
          `${tag}: "${WORDS.place}" stores one live placement of the whole diagram`,
          others.length === 0 &&
            picked?.type === "placement" &&
            picked.asset === diagram &&
            picked.resolution === "live" &&
            (picked.part ?? null) === null,
          JSON.stringify(picked),
        );

        await showRow(author, folderId, diagram);
        const to = await spot(author, 0.7, 0.7);
        const outline = author.locator(OUTLINE);
        const sent = saves.sent.length;
        const count = await author.locator(OBJECTS).count();
        await dragRow(author, diagram, to.screen, async () => {
          await expect(outline).toHaveCount(1);
          await author.keyboard.press("Escape");
          await verify(`${tag}: Escape ends the drag and its outline`, () =>
            expect(outline).toHaveCount(0),
          );
        });
        const folder = folderRow(author, folderId);
        await folder.scrollIntoViewIfNeeded();
        await drag(author, folder, to.screen, () =>
          verify(
            `${tag}: the board does not take a dragged folder and shows no outline`,
            async () => {
              await isOver(author, "board", false);
              await expect(outline).toHaveCount(0);
            },
          ),
        );
        check(
          `${tag}: neither the ended drag nor the folder placed anything`,
          saves.sent.length === sent &&
            (await author.locator(OBJECTS).count()) === count,
        );

        // The next save would also hold anything those two had placed.
        await sidebarRow(author, diagram).scrollIntoViewIfNeeded();
        await dragRow(author, diagram, to.screen, () =>
          verify(
            `${tag}: the dragged row shows one dashed outline, named and as large as its tile`,
            async () => {
              await isOver(author, "board", true);
              await expect(outline).toHaveCount(1);
              await expect(outline).toHaveText(diagramTitle);
              const box = await outline.boundingBox();
              // Both edges are on whole pixels, so up to one pixel off.
              expect(Math.abs(box.width - 480 * to.scale)).toBeLessThan(1.01);
              expect(Math.abs(box.height - 320 * to.scale)).toBeLessThan(1.01);
            },
          ),
        );
        await verify(`${tag}: the outline goes with the drop`, () =>
          expect(author.locator(OUTLINE)).toHaveCount(0),
        );
        const twice = await settled(author, id, saves);
        const [dragged, ...more] = fresh(once, twice);
        check(
          `${tag}: the dragged placement stores the picked one's fields, except ID and box`,
          dragged !== undefined &&
            more.length === 0 &&
            sharedFields(dragged) === sharedFields(picked),
          JSON.stringify(dragged),
        );
        check(
          `${tag}: it is 480 by 320 and its centre is the drop point`,
          dragged.box.w === 480 &&
            dragged.box.h === 320 &&
            centredOn(dragged.box, to),
          `${JSON.stringify(dragged.box)} at ${JSON.stringify(to.board)}`,
        );
        const where = await api(author, "GET", `/api/v1/documents/${diagram}`);
        check(
          `${tag}: the diagram itself stayed in its folder`,
          where.body?.folderId === folderId,
          where.body?.folderId,
        );
        await shot(author, "whiteboard-asset-dragged-light");

        await pasteLink(author, diagram);
        const [linked, ...besides] = fresh(
          twice,
          await settled(author, id, saves),
        );
        check(
          `${tag}: the pasted link stores the picked one's fields, except ID and box, at the same size`,
          linked !== undefined &&
            besides.length === 0 &&
            sharedFields(linked) === sharedFields(picked) &&
            linked.box.w === 480 &&
            linked.box.h === 320,
          JSON.stringify(linked),
        );
        await shot(author, "whiteboard-asset-linked-light");
      });
    });

    await part("Chart by drag", author, async () => {
      const tag = `${who} (chart, ${light})`;
      const id = await board("chart");
      await withSaves(author, id, async (saves) => {
        await openEditor(author, id);
        await showRow(author, folderId, chart);
        const to = await spot(author, 0.5, 0.6);
        await dragRow(author, chart, to.screen);
        const [placed, ...others] = fresh(
          small,
          await settled(author, id, saves),
        );
        check(
          `${tag}: one live, whole placement of the chart, 720 by 480, where it was dropped`,
          others.length === 0 &&
            placed?.asset === chart &&
            placed.resolution === "live" &&
            (placed.part ?? null) === null &&
            placed.box.w === 720 &&
            placed.box.h === 480 &&
            centredOn(placed.box, to),
          JSON.stringify(placed),
        );
      });
    });

    const otherTitle = `Srcboard ${stamp}`;
    const other = await store(
      author,
      folderId,
      "whiteboard",
      otherTitle,
      SMALL,
    );
    for (const [way, choose] of [
      ["search", () => find(author, otherTitle, other, byPointer)],
      ["list", () => browse(author, [folderId], other)],
      ["link", null],
    ])
      await part(`Another board, ${way}`, author, async () => {
        const id = await board(`other ${way}`);
        await withSaves(author, id, async (saves) => {
          await openEditor(author, id);
          if (choose) {
            await author.locator(ADD).click();
            const place = await choose();
            await shot(author, `whiteboard-other-board-${way}`);
            await place.click();
            await expect(author.locator(PICKER)).toHaveCount(0);
          } else await pasteLink(author, other);
          const [placed, ...others] = fresh(
            small,
            await settled(author, id, saves),
          );
          check(
            `${who} (another board, ${way}): one live placement of the whole board`,
            others.length === 0 &&
              placed?.type === "placement" &&
              placed.asset === other &&
              placed.resolution === "live" &&
              (placed.part ?? null) === null,
            JSON.stringify(placed),
          );
        });
      });

    await part("Chart colours", author, async () => {
      const charts = [
        ["p-line", chart, "a line chart"],
        [
          "p-two",
          await store(
            author,
            folderId,
            "chart",
            `Srctwo ${stamp}`,
            CHART_STARTERS["two-charts"],
          ),
          "a combined chart",
        ],
      ];
      const text = parseDocument(SMALL);
      // They name objects this board does not have.
      text.delete("areas");
      text.delete("steps");
      text.set(
        "objects",
        charts.map(([object, asset], n) => ({
          id: object,
          type: "placement",
          asset,
          resolution: "live",
          box: { x: n * 760, y: 0, w: 720, h: 480 },
        })),
      );
      const id = await store(
        author,
        folderId,
        "whiteboard",
        `wb-colours ${stamp}`,
        String(text),
      );
      for (const theme of [light, dark]) {
        await wearTheme(author, origin, theme);
        const pages = new Map();
        for (const [object, asset] of charts) {
          await author.goto(`${origin}/#m/doc/${asset}`, {
            waitUntil: "domcontentloaded",
          });
          const sheet = author.locator(
            '[data-slot="chart-asset-view"][data-state="ready"] [data-part="chart-sheet"]',
          );
          await expect(sheet).toBeVisible({ timeout: 60000 });
          await expect(sheet.locator('[data-part$="-loading"]')).toHaveCount(0);
          // Its marks grow in: two pictures 300 ms apart agree.
          let picture = null;
          await expect
            .poll(
              async () => {
                const before = picture;
                await author.waitForTimeout(300);
                picture = (
                  await sheet.screenshot({ animations: "disabled" })
                ).toString("base64");
                return picture === before;
              },
              { timeout: 20000 },
            )
            .toBe(true);
          pages.set(
            object,
            await author.evaluate(coloursOf, {
              url: `data:image/png;base64,${picture}`,
            }),
          );
        }
        await openBoard(author, id);
        for (const [object, , what] of charts) {
          const placed = author.locator(
            `[data-whiteboard-item="tile"][data-id="${object}"]`,
          );
          await expect(placed).toHaveAttribute("data-tile-state", "ready", {
            timeout: 60000,
          });
          const ground = await placed.evaluate((tile) =>
            [...tile.querySelectorAll("rect")].map((rect) => {
              const { fill, stroke } = getComputedStyle(rect);
              return `${fill} ${stroke}`;
            }),
          );
          check(
            `${who} (chart colours, ${theme}): ${what} stands on the board itself, without a card or an outline`,
            ground.length === 1 && ground[0] === "rgba(0, 0, 0, 0) none",
            ground.join("; "),
          );
          const onPage = pages.get(object);
          const onTile = await author.evaluate(coloursOf, {
            url: await placed
              .locator("image[data-tile-preview]")
              .getAttribute("href"),
            paper: onPage.paper,
          });
          const lost = coloursMissing(onPage.colours, onTile.colours);
          const foreign = coloursMissing(onTile.colours, onPage.colours);
          check(
            `${who} (chart colours, ${theme}): ${what} has its page's colours on a board`,
            onPage.colours.some(({ share }) => share >= 0.05) &&
              onTile.colours.some(({ share }) => share >= 0.05) &&
              lost.length === 0 &&
              foreign.length === 0,
            `only on its page: ${lost.join(", ") || "none"}; only on the board: ${foreign.join(", ") || "none"}`,
          );
          check(
            `${who} (chart colours, ${theme}): ${what} has its page's text colour on a board`,
            Math.abs(onPage.ink) >= 60 && onTile.ink / onPage.ink >= 0.6,
            `against the paper: ${onPage.ink} on its page, ${onTile.ink} on the board`,
          );
        }
        await shot(author, `whiteboard-chart-colours-${theme}`);
      }
      await wearTheme(author, origin, light);
    });

    await part("A reader's published row", author, async () => {
      const tag = `${who} (reader, ${light})`;
      const area = await api(admin, "GET", "/api/v1/public?limit=50");
      const assets = area.body?.children?.items?.find(
        (folder) => folder.slot === "public-assets",
      )?.id;
      const self = await ownPrincipal(admin, await personalRootId(admin));
      const shelf = madeId(
        `${owner}'s folder in Public › Assets`,
        await api(admin, "POST", "/api/v1/folders", {
          parentId: assets,
          name: `WB public ${stamp}`,
          accessMode: "inherited",
          owners: [self],
          grants: [{ principal: self, role: "folder-owner" }],
        }),
      );
      const title = `Published ${stamp}`;
      const source = await store(
        admin,
        shelf,
        "diagram",
        title,
        diagramText(title),
      );
      const read = (page) => api(page, "GET", `/api/v1/documents/${source}`);
      // In Public a save publishes its revision, soon after it has answered.
      await expect
        .poll(async () => (await read(admin)).body?.publicationId ?? null, {
          timeout: 30000,
        })
        .not.toBeNull();
      const other = madeId(
        `${who}'s second folder`,
        await api(author, "POST", "/api/v1/folders", {
          parentId: await personalRootId(author),
          name: `WB other ${stamp}`,
          accessMode: "inherited",
          grants: [],
        }),
      );
      const id = await board("reader");
      const moves = [];
      const onRequest = (request) => {
        const { pathname } = new URL(request.url());
        if (/\/move(-preview)?$/.test(pathname)) moves.push(pathname);
      };
      // Loaded again, so the side bar lists what was just made.
      await wearTheme(author, origin, light);
      author.on("request", onRequest);
      try {
        await withSaves(author, id, async (saves) => {
          await openEditor(author, id);
          const target = folderRow(author, other);
          await showRow(author, folderId, diagram);
          await expect(target).toBeVisible({ timeout: 30000 });
          // First a row Chris may move: the folder does take one.
          await dragRow(author, diagram, target, async () => {
            await verify(`${tag}: a folder of his takes his own diagram`, () =>
              isOver(author, other, true),
            );
            await author.keyboard.press("Escape");
          });
          // The side bar has loaded Public before its folders are opened.
          await expect(folderRow(author, assets)).toBeVisible({
            timeout: 30000,
          });
          await showRow(author, shelf, source);
          await dragRow(author, source, target, () =>
            verify(`${tag}: the same folder refuses the published row`, () =>
              isOver(author, other, false),
            ),
          );
          await sidebarRow(author, source).scrollIntoViewIfNeeded();
          const to = await spot(author, 0.5, 0.6);
          await dragRow(author, source, to.screen, () =>
            verify(`${tag}: his board takes it, with its outline`, async () => {
              await isOver(author, "board", true);
              await expect(author.locator(OUTLINE)).toHaveText(title);
            }),
          );
          const [placed, ...others] = fresh(
            small,
            await settled(author, id, saves),
          );
          check(
            `${tag}: one live, whole placement of it where it was dropped`,
            others.length === 0 &&
              placed?.asset === source &&
              placed.resolution === "live" &&
              (placed.part ?? null) === null &&
              centredOn(placed.box, to),
            JSON.stringify(placed),
          );
          const where = (await read(admin)).body?.folderId;
          check(
            `${tag}: no move was asked for, and the document is where it was`,
            moves.length === 0 && where === shelf,
            `${moves.join(" ")} ${where}`,
          );
          await shot(author, "whiteboard-reader-row-dragged");
        });
      } finally {
        author.off("request", onRequest);
      }
    });

    await part("One scene from the picker", author, async () => {
      const tag = `${who} (scene, ${light})`;
      const id = await board("scene");
      await withSaves(author, id, async (saves) => {
        await openEditor(author, id);
        await author.locator(ADD).click();
        const place = await find(author, storyTitle, story, byPointer);
        await pickScene(author, sceneTitle);
        await place.click();
        const [placed, ...others] = fresh(
          small,
          await settled(author, id, saves),
        );
        check(
          `${tag}: one placement of the story with the scene's key as its part`,
          others.length === 0 &&
            placed?.asset === story &&
            placed.part === "s-events" &&
            placed.resolution === "live",
          JSON.stringify(placed),
        );
      });
    });

    await part("A dragged story's scene", author, async () => {
      const tag = `${who} (story drag, ${light})`;
      const id = await board("story drag");
      await withSaves(author, id, async (saves) => {
        await openEditor(author, id);
        await showRow(author, folderId, story);
        const to = await spot(author, 0.5, 0.45);
        await dragRow(author, story, to.screen);
        const button = author.locator(SCENE);
        await verify(
          `${tag}: "${WORDS.scene}" shows at the dropped story without another click`,
          async () => {
            await expect(button).toBeVisible();
            await expect(button).toHaveText(WORDS.scene);
            await expect(author.locator(SELECTION)).toHaveAttribute(
              "data-count",
              "1",
            );
          },
        );
        await shot(author, "whiteboard-story-choose-scene");
        const placed = fresh(small, await settled(author, id, saves));
        const whole = placed[0];
        check(
          `${tag}: the story is placed once and whole`,
          placed.length === 1 &&
            whole.asset === story &&
            (whole.part ?? null) === null,
          JSON.stringify(placed),
        );
        await button.click();
        await expect(author.locator(PICKER)).toBeVisible({ timeout: 30000 });
        await pickScene(author, sceneTitle);
        await author
          .locator(`${PICKER} [data-slot="reference-choose"]`)
          .click();
        await expect(author.locator(PICKER)).toHaveCount(0);
        const chosen = fresh(small, await settled(author, id, saves));
        check(
          `${tag}: the same placement now has the scene as its part, in the same box`,
          chosen.length === 1 &&
            chosen[0].id === whole.id &&
            chosen[0].asset === story &&
            chosen[0].part === "s-events" &&
            JSON.stringify(chosen[0].box) === JSON.stringify(whole.box),
          JSON.stringify(chosen),
        );
        await verify(
          `${tag}: the button stays, to change the scene, and the canvas has the focus`,
          async () => {
            await expect(button).toBeVisible();
            await expect(author.locator(EDITOR)).toBeFocused();
          },
        );
        await author.keyboard.press("ControlOrMeta+Z");
        const undone = fresh(small, await settled(author, id, saves));
        check(
          `${tag}: one undo brings the whole story back`,
          JSON.stringify(undone) === JSON.stringify([whole]),
          JSON.stringify(undone),
        );
      });
    });

    await part("A11 two pages", author, async () => {
      const tag = `${who} (A11, ${light})`;
      const id = await board("A11");
      const second = await author.context().newPage();
      second.on("pageerror", onError);
      const savesOf = (url) =>
        url.pathname === `/api/v1/documents/${id}/revisions`;
      const nextSave = (page) =>
        page.waitForResponse((response) => isSave(id)(response.request()), {
          timeout: 30000,
        });
      let release;
      const held = new Promise((resolve) => (release = resolve));
      let holding = 0;
      const hold = async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        holding += 1;
        await held;
        await route.continue();
      };
      await author.route(savesOf, hold);
      try {
        await openEditor(author, id);
        await openEditor(second, id);
        // Page 1's save waits on its way while page 2's is stored, so page 1 is behind.
        await author.bringToFront();
        await author.locator(ADD).click();
        await (await find(author, diagramTitle, diagram, byPointer)).click();
        await expect.poll(() => holding, { timeout: 30000 }).toBe(1);
        const theirs = nextSave(second);
        await second.locator(EDITOR).focus();
        await second.keyboard.press("ControlOrMeta+A");
        await second.keyboard.press("ArrowDown");
        const stored = (await theirs).status();
        check(`${tag}: page 2's save is stored (201)`, stored === 201, stored);
        const refused = nextSave(author);
        release();
        const stale = (await refused).status();
        check(
          `${tag}: page 1's save is refused as stale`,
          stale === 409 || stale === 412,
          stale,
        );
        const banner = author.locator(CONFLICT);
        await verify(`${tag}: page 1 shows the conflict banner`, async () => {
          await expect(banner).toBeVisible({ timeout: 30000 });
          await expect(banner.getByText(WORDS.conflict)).toBeVisible();
        });
        const kept = nextSave(author);
        await banner
          .getByRole("button", { name: WORDS.keepMine, exact: true })
          .click();
        const answer = (await kept).status();
        check(
          `${tag}: "${WORDS.keepMine}" is stored (201)`,
          answer === 201,
          answer,
        );
        await expect(banner).toHaveCount(0, { timeout: 30000 });
        const placed = fresh(small, await storedObjects(author, id));
        check(
          `${tag}: the board stores exactly one new placement`,
          placed.length === 1 && placed[0].asset === diagram,
          JSON.stringify(placed),
        );
      } finally {
        release();
        await author.unroute(savesOf, hold);
        await second.close();
      }
    });

    await part("A2 keyboard only", author, async () => {
      const tag = `${who} (A2, ${dark}, keyboard)`;
      const id = await board("A2");
      await wearTheme(author, origin, dark);
      await withSaves(author, id, async (saves) => {
        await openEditor(author, id, async (edit) => {
          await tabTo(author, edit);
          await author.keyboard.press("Enter");
        });
        await wears(author, tag, dark);
        const canvas = author.locator(EDITOR);
        await tabTo(author, canvas);
        const centre = await spot(author, 0.5, 0.5);
        await author.keyboard.press("Shift+F10");
        const entry = author.locator(
          `${MENU} [data-menu-entry="board-add-asset"]`,
        );
        await expect(entry).toContainText(WORDS.add);
        const isActive = () =>
          entry.evaluate((node) => node === node.ownerDocument.activeElement);
        // The menu moves its highlight in a task of its own: a key before that is lost.
        const on = () =>
          author
            .locator(`${MENU} [data-highlighted]`)
            .evaluateAll((rows) => rows.map((row) => row.textContent).join());
        await expect.poll(on).not.toBe("");
        for (let n = 0; n < 12 && !(await isActive()); n += 1) {
          const was = await on();
          await author.keyboard.press("ArrowDown");
          await expect.poll(on).not.toBe(was);
        }
        await expect(entry).toBeFocused();
        await author.keyboard.press("Enter");
        const place = await find(author, diagramTitle, diagram, {
          type: async (field, title) => {
            await expect(field).toBeFocused();
            await author.keyboard.type(title);
          },
          take: () => author.keyboard.press("Enter"),
        });
        await verify(`${tag}: "${WORDS.place}" has the focus`, () =>
          expect(place).toBeFocused(),
        );
        await shot(author, "whiteboard-asset-picker-dark");
        await author.keyboard.press("Enter");
        const [placed, ...others] = fresh(
          small,
          await settled(author, id, saves),
        );
        check(
          `${tag}: one placement of the diagram at the view's centre`,
          others.length === 0 &&
            placed?.asset === diagram &&
            centredOn(placed.box, centre),
          `${JSON.stringify(placed)} at ${JSON.stringify(centre.board)}`,
        );
        await verify(
          `${tag}: the canvas has the focus and the tile is selected`,
          async () => {
            await expect(canvas).toBeFocused();
            await expect(author.locator(SELECTION)).toHaveAttribute(
              "data-count",
              "1",
            );
          },
        );
        await author.keyboard.press("Enter");
        await verify(`${tag}: Enter on the tile opens the diagram`, () =>
          expect(author).toHaveURL(new RegExp(`#m/doc/${diagram}`), {
            timeout: 30000,
          }),
        );
      });
    });

    await accessParts();

    for (const failure of failures) console.log(`FAILED PART ${failure}`);
    check(
      `${who}: every part of the placement walk passed`,
      failures.length === 0,
      failures.join(" | "),
    );
    check(`${who}: no page error`, errors.length === 0, errors.join(" | "));
  } finally {
    author.off("pageerror", onError);
    admin.off("pageerror", onError);
    await restoreTheme(author, keptAuthor);
    await restoreTheme(admin, keptAdmin);
  }

  /** A3 to A14: Alex's boards and sources, and what Chris sees of them. */
  async function accessParts() {
    const rootId = await personalRootId(admin);
    const self = await ownPrincipal(admin, rootId);
    const colleague = await folderPrincipal(admin, rootId, authorName);
    check(
      `Setup: ${owner} finds both people as grant principals`,
      Boolean(self?.objectId && colleague?.objectId),
    );
    const ownerOnly = {
      accessMode: "restricted",
      owners: [self],
      grants: [{ principal: self, role: "folder-owner" }],
    };
    const folder = async (name, role) =>
      madeId(
        `${owner}'s folder "${name}"${role ? `, ${who} as ${role}` : ""}`,
        await api(admin, "POST", "/api/v1/folders", {
          ...ownerOnly,
          parentId: rootId,
          name: `${name} ${stamp}`,
          grants: role
            ? [...ownerOnly.grants, { principal: colleague, role }]
            : ownerOnly.grants,
        }),
      );
    const boards = await folder("WB placed", "contributor");
    const readable = await folder("WB sources", "reader");
    const withdrawn = await folder("WB withdrawn", "reader");
    const hidden = await folder("WB hidden", null);
    const source = (inFolder, title) =>
      store(admin, inFolder, "diagram", title, diagramText(title));
    const secretTitle = `Secretsource ${stamp}`;
    const open = await source(readable, `Readable ${stamp}`);
    // A4's own source, which no other board reads. Made here: the event of its creation reaches an
    // open page up to a second later, and a board that shows it by then rightly reads it again.
    const both = await source(readable, `Whole and part ${stamp}`);
    const gone = await source(readable, `Trashed ${stamp}`);
    const lost = await source(withdrawn, `Withdrawn ${stamp}`);
    const secret = await source(hidden, secretTitle);

    /** `wb-small` with `[object ID, asset, part?]` placements in a row below its objects. */
    const placedBoard = (label, placements) => {
      const text = parseDocument(SMALL);
      placements.forEach(([id, asset, shown], n) =>
        text.addIn(["objects"], {
          id,
          type: "placement",
          asset,
          ...(shown ? { part: shown } : {}),
          resolution: "live",
          box: { x: -200 + n * 520, y: 480, w: 480, h: 320 },
        }),
      );
      return store(
        admin,
        boards,
        "whiteboard",
        `wb-placed ${label} ${stamp}`,
        String(text),
      );
    };
    const tile = (page, id) =>
      page.locator(`[data-whiteboard-item="tile"][data-id="${id}"]`);
    const inState = (page, id, state, timeout = 60000) =>
      expect(tile(page, id)).toHaveAttribute("data-tile-state", state, {
        timeout,
      });
    /** The tile's sentence; its lines are elements of their own, without the spaces between them. */
    const says = (page, id, sentence) =>
      expect
        .poll(async () =>
          (
            await tile(page, id)
              .locator("[data-tile-message] tspan")
              .allTextContents()
          ).join(" "),
        )
        .toBe(sentence);
    const actionOf = (page, id, name) =>
      page.locator(
        `[data-slot="whiteboard-tile-actions"][data-tile-id="${id}"] [data-slot="whiteboard-tile-${name}"]:visible`,
      );
    const surface = (page, id) =>
      tile(page, id).locator("[data-tile-surface]").first().boundingBox();
    const middle = async (page, id) => {
      const box = await surface(page, id);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const saysNothingElse = (page, id) =>
      expect(
        tile(page, id).locator(
          "[data-tile-title], [data-tile-text], [data-tile-preview]",
        ),
      ).toHaveCount(0);
    /** `small`: a tile too small on screen for words shows the lock on its hatching, nothing else. */
    const keepsSecret = (page, tag, { small = false } = {}) =>
      verify(
        `${tag}: the placeholder says nothing about its source, nor does the page`,
        async () => {
          await inState(page, "p-secret", "restricted");
          if (small) {
            const placeholder = tile(page, "p-secret");
            await expect(placeholder).toHaveAttribute(
              "data-tile-size",
              "small",
            );
            await expect(placeholder.locator("[data-tile-hatch]")).toHaveCount(
              1,
            );
            await expect(placeholder.locator("text")).toHaveCount(0);
            await expect(placeholder.locator("svg")).toHaveCount(1);
            await expect(placeholder.locator("svg.lucide-lock")).toHaveCount(1);
          } else await says(page, "p-secret", WORDS.restricted);
          await expect(tile(page, "p-secret")).not.toHaveAttribute(
            "data-tile-kind",
            /.*/,
          );
          await saysNothingElse(page, "p-secret");
          expect(await page.content()).not.toContain(secretTitle);
        },
      );
    const opened = (page, tag) =>
      verify(`${tag}: "${WORDS.open}" opens the source`, () =>
        expect(page).toHaveURL(new RegExp(`#m/doc/${open}`), {
          timeout: 30000,
        }),
      );

    await wearTheme(author, origin, light);
    await wearTheme(admin, origin, light);

    await part("A3 held previews", author, async () => {
      const tag = `${who} (A3, ${light})`;
      const placements = [
        ["p-one", open],
        ["p-two", lost],
        ["p-three", gone],
      ];
      const id = await placedBoard("A3", placements);
      const gates = new Map();
      for (const [, asset] of placements) {
        let go;
        const free = new Promise((resolve) => (go = resolve));
        gates.set(asset, { free, go, waiting: 0 });
      }
      const gateOf = (url) =>
        gates.get(/^\/api\/v1\/documents\/([^/]+)/.exec(url.pathname)?.[1]);
      const isSource = (url) => Boolean(gateOf(url));
      const hold = async (route) => {
        const gate = gateOf(new URL(route.request().url()));
        gate.waiting += 1;
        await gate.free;
        await route.continue();
      };
      await author.route(isSource, hold);
      try {
        for (const theme of [dark, light]) {
          await wearTheme(author, origin, theme);
          await openBoard(author, id);
          for (const [object] of placements)
            await inState(author, object, "loading");
          await shot(author, `whiteboard-tiles-loading-${theme}`);
        }
        // The editor has to ask for every source itself.
        await wearTheme(author, origin, light);
        for (const gate of gates.values()) gate.waiting = 0;
        await withSaves(author, id, async (saves) => {
          await openEditor(author, id);
          for (const [object, asset] of placements) {
            await expect
              .poll(() => gates.get(asset).waiting, { timeout: 30000 })
              .toBeGreaterThan(0);
            await inState(author, object, "loading");
          }
          const note = small.find((object) => object.id === "n1");
          const t = await camera(author);
          const canvas = await author.locator(EDITOR).boundingBox();
          const at = {
            x: canvas.x + t.x + (note.box.x + note.box.w / 2) * t.k,
            y: canvas.y + t.y + (note.box.y + note.box.h / 2) * t.k,
          };
          await author.mouse.click(at.x, at.y);
          await expect(author.locator(SELECTION)).toHaveAttribute(
            "data-count",
            "1",
          );
          await author.keyboard.press("Enter");
          await expect(author.locator(FIELD)).toBeFocused();
          await author.keyboard.press("ControlOrMeta+A");
          await author.keyboard.type("Typed while loading");
          await author.keyboard.press("Escape");
          await settled(author, id, saves);
          await author.mouse.move(at.x, at.y);
          await author.mouse.down();
          await author.mouse.move(at.x + 40, at.y + 30, { steps: 6 });
          await author.mouse.up();
          const edited = (await settled(author, id, saves)).find(
            (object) => object.id === "n1",
          );
          check(
            `${tag}: with every source held, a note is selected, typed in and dragged`,
            edited.text === "Typed while loading" &&
              edited.box.x > note.box.x &&
              edited.box.y > note.box.y,
            JSON.stringify(edited),
          );
          await camera(author);
          const boxes = async () =>
            JSON.stringify(
              await Promise.all(
                placements.map(([object]) => surface(author, object)),
              ),
            );
          const before = await boxes();
          for (const [object, asset] of placements) {
            gates.get(asset).go();
            await inState(author, object, "ready");
            const now = await boxes();
            check(
              `${tag}: "${object}" has loaded and every tile's box is as before`,
              now === before,
              `${before} then ${now}`,
            );
          }
        });
      } finally {
        for (const gate of gates.values()) gate.go();
        await author.unroute(isSource, hold);
      }
    });

    await part("A4 one read per source", author, async () => {
      const tag = `${who} (A4, ${light})`;
      const readOnce = async (label, how, asset, placements) => {
        const id = await placedBoard(label, placements);
        // The development page mounts everything twice (React's StrictMode), and the first mount
        // cancels its read of the document, before any read of its content. So one cancelled read of
        // the document is the page's, not the board's, if an answered one follows it.
        const reads = [];
        const cancelled = [];
        const address = (request) => {
          const { pathname, search } = new URL(request.url());
          return pathname + search;
        };
        const onRequest = (request) => {
          if (address(request).startsWith(`/api/v1/documents/${asset}`))
            reads.push(request);
        };
        const onFailed = (request) => {
          const at = reads.indexOf(request);
          if (at < 0 || request.failure()?.errorText !== "net::ERR_ABORTED")
            return;
          reads.splice(at, 1);
          cancelled.push(address(request));
        };
        author.on("request", onRequest);
        author.on("requestfailed", onFailed);
        try {
          await openBoard(author, id);
          for (const [object] of placements)
            await inState(author, object, "ready");
          const asked = reads.map(address);
          const once = (list) => new Set(list).size === list.length;
          check(
            `${tag}: each address of the source placed ${how} is read once`,
            asked.length > 0 &&
              once(asked) &&
              once(cancelled) &&
              cancelled.every(
                (read) =>
                  read === `/api/v1/documents/${asset}` && asked.includes(read),
              ),
            `${asked.join(" ")}; cancelled: ${cancelled.join(" ") || "none"}`,
          );
        } finally {
          author.off("request", onRequest);
          author.off("requestfailed", onFailed);
        }
      };
      await readOnce("A4", "twice", open, [
        ["p-first", open],
        ["p-again", open],
      ]);
      await readOnce("A4 part", "whole and with a part", both, [
        ["p-whole", both],
        ["p-part", both, "a"],
      ]);
    });

    /** Alex approves the latest version of `asset`, never approved before; the document after it. */
    const approve = async (asset, whose) => {
      const read = () => api(admin, "GET", `/api/v1/documents/${asset}`);
      const revision = (await read()).body.headRevisionId;
      const proposal = await api(admin, "POST", "/api/v1/proposals", {
        targetDocumentId: asset,
        submittedDocumentId: asset,
        submittedRevisionId: revision,
        expectedPublicationId: null,
        summary: "Placed on a whiteboard (end-to-end proof).",
      });
      const review = await api(
        admin,
        "GET",
        `/api/v1/proposals/${proposal.body?.id}`,
      );
      const approval = await api(
        admin,
        "POST",
        `/api/v1/proposals/${proposal.body?.id}/approve`,
        {
          expectedPublicationId: null,
          submittedRevisionId: revision,
          comment: "Approved by its author (end-to-end proof).",
        },
        { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
      );
      const approved = await read();
      check(
        `Setup: ${whose} first version is approved`,
        approval.status < 300 && Boolean(approved.body?.publicationId),
        `${proposal.status}/${approval.status} ${approval.body?.code ?? ""}`,
      );
      return approved;
    };

    /**
     * New boards, one for each entry of `on`, which lists the boards placed on it by their place in
     * `on`. Saved with their placements and approved. Answers their IDs and titles.
     */
    const boardsOnBoards = async (label, on) => {
      const made = [];
      for (const [n] of on.entries()) {
        // A card may cut its name, so the names differ from their first letter.
        const title = `${n + 1} ${label} ring ${stamp}`;
        made.push({
          title,
          id: await store(admin, readable, "whiteboard", title, SMALL),
        });
      }
      for (const [n, placed] of on.entries()) {
        const head = await api(admin, "GET", `/api/v1/documents/${made[n].id}`);
        const text = parseDocument(SMALL);
        placed.forEach((at, k) =>
          text.addIn(["objects"], {
            id: `p-board-${k}`,
            type: "placement",
            asset: made[at].id,
            resolution: "live",
            box: { x: -200 + k * 520, y: 480, w: 480, h: 320 },
          }),
        );
        const saved = await api(
          admin,
          "POST",
          `/api/v1/documents/${made[n].id}/revisions`,
          {
            expectedRevisionId: head.body.headRevisionId,
            yaml: String(text),
            schemaVersion: "1",
            dependencySelections: [],
            summary: "Boards placed on boards.",
          },
          { "If-Match": head.etag },
        );
        check(
          `Setup: "${made[n].title}" is saved with its placed boards`,
          saved.status === 201,
          `${saved.status} ${saved.body?.code ?? ""}`,
        );
      }
      for (const { id, title } of made) await approve(id, `"${title}", its`);
      return made;
    };
    /** Every API request of `page` that names one of `boards`, as "METHOD address". */
    const watchBoards = (page, boards) => {
      const asked = [];
      const onRequest = (request) => {
        const { pathname, search } = new URL(request.url());
        if (
          pathname.startsWith("/api/") &&
          boards.some(({ id }) => pathname.includes(id) || search.includes(id))
        )
          asked.push(`${request.method()} ${pathname}${search}`);
      };
      page.on("request", onRequest);
      return { asked, stop: () => page.off("request", onRequest) };
    };
    const BOARD_QUIET_MS = 5_000;
    /** Waits until `watched` has asked nothing for a while; more than `most` requests fail at once. */
    const quiet = async (page, watched, most) => {
      let before = -1;
      for (let n = 0; n < 6 && watched.asked.length !== before; n += 1) {
        before = watched.asked.length;
        await page.waitForTimeout(BOARD_QUIET_MS);
      }
      const { length } = watched.asked;
      if (length !== before || length > most)
        throw new Error(
          `${length} requests, ${length === before ? `more than ${most}` : "and still asking"}: ${watched.asked.slice(-12).join(", ")}`,
        );
      return length;
    };

    for (const [label, what, on] of [
      ["self", "a board placed on itself", [[0]]],
      ["pair", "two boards placed on each other", [[1], [0]]],
    ])
      await part(`Boards on boards, ${label}`, admin, async () => {
        const made = await boardsOnBoards(label, on);
        const [first] = made;
        const onFirst = on[0].map((at) => made[at]);
        /** One card for each placed board, with its name, and nothing of what stands on that board. */
        const cards = (page, tag) =>
          verify(
            `${tag}: each placed board is one card with its name`,
            async () => {
              const tiles = page.locator('[data-whiteboard-item="tile"]');
              // `wb-small` has a placement of its own.
              await expect(tiles).toHaveCount(
                onFirst.length +
                  small.filter(({ type }) => type === "placement").length,
                { timeout: 60000 },
              );
              for (const [k, { title }] of onFirst.entries()) {
                await inState(page, `p-board-${k}`, "ready");
                const card = tile(page, `p-board-${k}`);
                await expect(card).toHaveAttribute(
                  "data-tile-kind",
                  "whiteboard",
                );
                await expect(card.locator("[data-tile-title]")).toHaveCount(1);
                await expect(
                  card.locator("[data-whiteboard-item], [data-tile-preview]"),
                ).toHaveCount(0);
                expect(
                  (
                    await card.locator("[data-tile-title]").textContent()
                  ).startsWith(title.slice(0, 4)),
                ).toBe(true);
              }
            },
          );
        for (const [page, name, edits] of [
          [author, who, false],
          [admin, owner, true],
        ]) {
          const tag = `${name} (${what}, ${edits ? "editing" : "reading"})`;
          const watched = watchBoards(page, made);
          try {
            if (edits) await openEditor(page, first.id);
            else await openBoard(page, first.id);
            await cards(page, tag);
            let opened = 0;
            await verify(`${tag}: the requests stop`, async () => {
              opened = await quiet(page, watched, 40);
            });
            if (edits)
              await withSaves(page, first.id, async (saves) => {
                await page.locator(EDITOR).focus();
                await page.keyboard.press("ControlOrMeta+A");
                await page.keyboard.press("ArrowDown");
                await settled(page, first.id, saves);
                await quiet(page, watched, opened + 20);
                check(
                  `${tag}: the board is edited, saved once, and the requests stop again`,
                  saves.sent.length === 1,
                  `${saves.sent.length} saves, ${watched.asked.length - opened} requests`,
                );
              });
            await cards(page, `${tag}, at the end`);
            await shot(
              page,
              `whiteboard-on-board-${label}-${edits ? "edit" : "read"}`,
            );
          } finally {
            watched.stop();
          }
        }
      });

    await part("A5 approved and latest", admin, async () => {
      const tag = `${owner} (A5, ${light})`;
      const title = `Approved once ${stamp}`;
      const asset = await source(readable, title);
      const read = () => api(admin, "GET", `/api/v1/documents/${asset}`);
      const revision = (await read()).body.headRevisionId;
      const approved = await approve(asset, "the source's");

      const placed = ["p-latest", "p-approved"];
      const id = await placedBoard(
        "A5",
        placed.map((object) => [object, asset]),
      );
      const start = await storedObjects(admin, id);
      const mark = admin.locator(
        '[data-slot="whiteboard-tile-actions"][data-tile-id="p-approved"] [data-slot="whiteboard-tile-approved"]',
      );
      await withSaves(admin, id, async (saves) => {
        await openEditor(admin, id);
        for (const object of placed) await inState(admin, object, "ready");
        await camera(admin);
        const at = await middle(admin, "p-approved");
        await admin.mouse.click(at.x, at.y);
        await admin.mouse.click(at.x, at.y, { button: "right" });
        const entry = admin.locator(
          `${MENU} [data-menu-entry="board-use-approved"]`,
        );
        await expect(entry).toContainText(WORDS.useApproved);
        await entry.click();
        const stored = await settled(admin, id, saves);
        check(
          `${tag}: "${WORDS.useApproved}" changes the resolution of that placement, nothing else`,
          JSON.stringify(stored) ===
            JSON.stringify(
              start.map((object) =>
                object.id === "p-approved"
                  ? { ...object, resolution: "approved" }
                  : object,
              ),
            ),
          JSON.stringify(stored.filter(({ type }) => type === "placement")),
        );
        await inState(admin, "p-approved", "ready");
        await verify(
          `${tag}: the selected tile has the mark "${WORDS.approved}"`,
          async () => {
            await expect(mark).toHaveText(WORDS.approved);
            await expect(mark).toBeVisible();
          },
        );
        await shot(admin, "whiteboard-tile-approved-light");
      });

      const pictures = async () => {
        const [latest, sealed] = await Promise.all(
          placed.map(async (object) => {
            await inState(admin, object, "ready");
            return admin.evaluate(
              pixelsOf,
              await tile(admin, object)
                .locator("image[data-tile-preview]")
                .getAttribute("href"),
            );
          }),
        );
        return { latest, sealed };
      };
      // The board's address is the editor's too, so only "Done" leaves the editor.
      const edit = admin.locator('[data-slot="managed-document-edit"]');
      await expect(edit).toHaveAccessibleName("Done");
      await edit.click();
      const reads = () =>
        verify(`${tag}: the board is read, not edited`, async () => {
          await expect(admin.locator(EDITOR)).toHaveCount(0, {
            timeout: 30000,
          });
          await expect(edit).toHaveAccessibleName("Edit", { timeout: 60000 });
        });
      await reads();
      const before = await pictures();
      check(
        `${tag}: while the approved version is the latest, both tiles show the same picture`,
        before.latest === before.sealed,
      );
      await admin.mouse.move(1, 1);
      await verify(`${tag}: no mark stands over content nobody points at`, () =>
        expect(mark).toBeHidden(),
      );

      const saved = await api(
        admin,
        "POST",
        `/api/v1/documents/${asset}/revisions`,
        {
          expectedRevisionId: revision,
          yaml: `${diagramText(title)}  - { id: c, title: Not approved }\n`,
          schemaVersion: "1",
          dependencySelections: [],
          summary: "A newer version, not approved.",
          reviewBasePublicationId: approved.body.publicationId,
        },
        { "If-Match": approved.etag },
      );
      check(
        `${tag}: a newer version is saved and not approved`,
        saved.status === 201 &&
          (await read()).body?.publicationId === approved.body.publicationId,
        `${saved.status} ${saved.body?.code ?? ""}`,
      );
      const apart = async (when) => {
        let now = null;
        await verify(`${tag}: ${when}, the latest tile shows it`, () =>
          expect(async () => {
            now = await pictures();
            expect(now.latest === before.latest).toBe(false);
          }).toPass({ timeout: 120000 }),
        );
        check(
          `${tag}: ${when}, the approved tile still shows the approved version`,
          now?.sealed === before.sealed,
        );
      };
      await apart("on the open board");
      await admin.reload({ waitUntil: "domcontentloaded" });
      await reads();
      await apart("after a reload");
      await shot(admin, "whiteboard-approved-and-latest-light");
    });

    await part("A6 and A10 withheld source", author, async () => {
      const tag = `${who} (A6, ${light})`;
      const id = await placedBoard("A6", [
        ["p-open", open],
        ["p-secret", secret],
      ]);
      await openBoard(author, id);
      await inState(author, "p-open", "ready");
      await keepsSecret(author, tag);
      for (const theme of [dark, light]) {
        await wearTheme(author, origin, theme);
        await openBoard(author, id);
        await inState(author, "p-open", "ready");
        await inState(author, "p-secret", "restricted");
        await shot(author, `whiteboard-restricted-tile-${theme}`);
      }
      const states = await api(
        author,
        "GET",
        `/api/v1/documents/${id}/placements`,
      );
      const answer = states.body?.placements?.find(
        (placement) => placement.id === "p-secret",
      );
      check(
        `${tag}: the server says of the placement only that it is restricted`,
        states.status === 200 &&
          Object.keys(answer ?? {})
            .sort()
            .join() === "access,id" &&
          answer.access === "restricted",
        `${states.status} ${JSON.stringify(answer)}`,
      );
      const read = await api(author, "GET", `/api/v1/documents/${secret}`);
      check(
        `${tag}: the source's own address answers not found`,
        read.status === 404,
        read.status,
      );
      const finds = async (page) => {
        const found = await api(
          page,
          "GET",
          `/api/v1/search?objective=reference&typing=true&query=${encodeURIComponent(secretTitle)}`,
        );
        return found.status === 200
          ? JSON.stringify(found.body).includes(secret)
          : `status ${found.status}`;
      };
      // Alex finds it first: it is indexed, so an answer without it for Chris means something.
      await expect.poll(() => finds(admin), { timeout: 60000 }).toBe(true);
      const found = await finds(author);
      check(`${tag}: a search does not find it`, found === false, found);

      const a10 = `${who} (A10, ${light})`;
      const there = await middle(author, "p-open");
      await author.mouse.move(there.x, there.y);
      const button = actionOf(author, "p-open", "open");
      await verify(`${a10}: the readable tile offers "${WORDS.open}"`, () =>
        expect(button).toHaveText(WORDS.open),
      );
      const over = await middle(author, "p-secret");
      await author.mouse.move(over.x, over.y, { steps: 4 });
      // The other tile's button has gone, so the pointer has arrived on this one.
      await expect(button).toHaveCount(0);
      await verify(`${a10}: the withheld tile does not`, () =>
        expect(actionOf(author, "p-secret", "open")).toHaveCount(0),
      );
      await author.mouse.move(there.x, there.y, { steps: 4 });
      await button.click();
      await opened(author, a10);

      // The same in the editor, from its context menu.
      await openEditor(author, id);
      await inState(author, "p-open", "ready");
      await inState(author, "p-secret", "restricted");
      await camera(author);
      for (const [object, count] of [
        ["p-open", 1],
        ["p-secret", 0],
      ]) {
        const at = await middle(author, object);
        await author.mouse.click(at.x, at.y);
        await verify(
          `${a10}: the editor's menu ${count ? "offers" : "does not offer"} "${WORDS.open}" on "${object}"`,
          // Opened again until the source's own read, asked for by the selection, has answered.
          () =>
            expect(async () => {
              await author.mouse.click(at.x, at.y, { button: "right" });
              await expect(author.locator(MENU)).toBeVisible();
              const offered = await author
                .locator(`${MENU} [data-menu-entry="board-open-asset"]`)
                .count();
              await author.keyboard.press("Escape");
              await expect(author.locator(MENU)).toHaveCount(0);
              expect(offered).toBe(count);
            }).toPass({ timeout: 30000 }),
        );
      }
    });

    await part("A9 source in the trash", admin, async () => {
      const tag = `${owner} (A9, ${light})`;
      const id = await placedBoard("A9", [["p-gone", gone]]);
      const start = await storedObjects(admin, id);
      const current = await api(admin, "GET", `/api/v1/documents/${gone}`);
      const trashed = await api(
        admin,
        "DELETE",
        `/api/v1/documents/${gone}`,
        undefined,
        { "If-Match": current.etag },
      );
      check(
        `${tag}: the source goes to the trash`,
        trashed.status >= 200 && trashed.status < 300,
        trashed.status,
      );
      await withSaves(admin, id, async (saves) => {
        await openEditor(admin, id);
        await verify(`${tag}: the tile says so`, async () => {
          await inState(admin, "p-gone", "missing");
          await says(admin, "p-gone", WORDS.missing);
        });
        check(
          `${tag}: the placement and its box are stored as before`,
          JSON.stringify(await storedObjects(admin, id)) ===
            JSON.stringify(start),
        );
        await camera(admin);
        // Selected, so the button shows also where the tile is small on screen.
        const at = await middle(admin, "p-gone");
        await admin.mouse.click(at.x, at.y);
        const remove = actionOf(admin, "p-gone", "remove");
        await expect(remove).toHaveText(WORDS.remove);
        await remove.click();
        check(
          `${tag}: "${WORDS.remove}" deletes that placement and nothing else`,
          JSON.stringify(await settled(admin, id, saves)) ===
            JSON.stringify(start.filter((object) => object.id !== "p-gone")),
        );
      });
    });

    await part("A14 phone", author, async () => {
      const tag = `${who} (A14, touch ${phone.width}x${phone.height})`;
      const id = await placedBoard("A14", [
        ["p-open", open],
        ["p-secret", secret],
      ]);
      const context = await author
        .context()
        .browser()
        .newContext({
          viewport: phone,
          hasTouch: true,
          storageState: await author.context().storageState(),
        });
      const page = await context.newPage();
      page.on("pageerror", onError);
      try {
        await openBoard(page, id);
        await inState(page, "p-open", "ready");
        await keepsSecret(page, tag, { small: true });
        const tap = async (object) => {
          const at = await middle(page, object);
          await page.touchscreen.tap(at.x, at.y);
        };
        await tap("p-open");
        const button = actionOf(page, "p-open", "open");
        await verify(`${tag}: a tap offers "${WORDS.open}"`, () =>
          expect(button).toHaveText(WORDS.open),
        );
        await shot(page, "whiteboard-tiles-phone");
        await tap("p-secret");
        await verify(
          `${tag}: a tap on the placeholder offers nothing`,
          async () => {
            await expect(button).toHaveCount(0);
            await expect(actionOf(page, "p-secret", "open")).toHaveCount(0);
          },
        );
        await tap("p-open");
        await button.tap();
        await opened(page, tag);
      } catch (error) {
        // The phone's page, before its context closes.
        await shot(page, "whiteboard-placement-failed-phone-page").catch(
          () => {},
        );
        throw error;
      } finally {
        await context.close();
      }
    });

    // Last: it takes away Chris's access to a source an earlier part uses.
    await part("A8 access withdrawn", author, async () => {
      const tag = `${who} (A8, ${light})`;
      const id = await placedBoard("A8", [["p-lost", lost]]);
      await openBoard(author, id);
      await inState(author, "p-lost", "ready");
      const grants = await api(
        admin,
        "GET",
        `/api/v1/folders/${withdrawn}/grants`,
      );
      const removed = await api(
        admin,
        "PUT",
        `/api/v1/folders/${withdrawn}/grants`,
        { ...ownerOnly, acknowledgeLockout: true },
        { "If-Match": grants.etag },
      );
      check(
        `${tag}: ${owner} removes ${who}'s access to the source (200)`,
        removed.status === 200,
        `${removed.status} ${removed.body?.code ?? ""}`,
      );
      await verify(
        `${tag}: without a reload the tile becomes the placeholder and its preview goes`,
        async () => {
          // A tile in view asks for its source again about every minute.
          await inState(author, "p-lost", "restricted", 120000);
          await says(author, "p-lost", WORDS.restricted);
          await saysNothingElse(author, "p-lost");
        },
      );
    });
  }
}
