/**
 * DG-534 E3, E4, E5, E6 and E16: editing a whiteboard in a real browser, by pointer, keyboard and
 * touch, with undo and redo, under reduced motion, and the board's context menu.
 *
 * Chris (an author with Contributor on a folder in Alex's Personal area) edits fresh copies of
 * the `wb-small` board; Alex (the administrator) owns the folder. Each part has its own board and
 * runs to its end even when an earlier part failed (every failure still fails the step).
 *
 * - E3 (Light, pointer): one of each object from the tool row (sticky, text, the six shapes, a
 *   connector bound at both ends, a frame), a text edited, two objects grouped, the frame named,
 *   one shape brought to front; after the saves and a reload the stored YAML and the drawn objects
 *   equal the edited board object for object, each drawn where it was. The Outline panel then lists every object of that
 *   board by its name, members under their frame or group; choosing one that is off screen
 *   selects it, brings it into view and focuses the canvas.
 * - Words (Light and Dark): a double-click on the drawn words of each kind (note, text, shape,
 *   frame title, connector label) opens that object, and the field's lines have the drawn lines'
 *   words and places, at the fitted zoom and zoomed out, and a list also zoomed in. Words drawn cut
 *   (a shape with too many lines, a title longer than its frame) stay put too, also while typing.
 *   Enter ends a title.
 * - Context menu (Light): a right-click on an object and on empty canvas opens the board menu
 *   with that target's entries; Shift+F10 and the ContextMenu key open the selection's, or the
 *   board's when nothing is selected; Escape closes it.
 * - E4 (Dark, keyboard only, no pointer event): Tab reaches the Edit button, the tool row and the canvas in order;
 *   the tool letters; a sticky and a text from the board menu; Enter with each creation tool
 *   places one object at the view's centre (a connector also from the one selected object, and
 *   between two in the order they were selected; a frame also around the selection). Shift+Enter
 *   in the Outline picks the pairs E3 picks by pointer, to connect, frame and group them. Then
 *   Enter or F2 text editing, arrows, Mod+arrows, ] and [ with and without Mod, Mod+A with Mod+G,
 *   Mod+Z and Mod+Shift+Z; visible focus after every step; each result read from the saved
 *   board; reload equals the edited board, and its Outline lists it and finds an object off screen.
 * - E5 (touch, 1024x768): tap selects, a drag on an object moves it, a pinch zooms, two fingers
 *   pan, a 500 ms press opens the menu; each gesture ten times, and each does only its own action.
 *   The board's tools, Undo, Redo and the Outline button fit the bar at that size at 44 px, the zoom
 *   control's buttons are as large, and each resize handle takes a finger on 44 px.
 * - E6: twelve commands, twelve undos (the source equals the start byte for byte; a thirteenth
 *   says "Nothing to undo."), twelve redos, reload (equals the edited state). Then a delete that
 *   is saved, and its undo, which is saved too: the object is back under its ID. The bar's Undo and
 *   Redo buttons step the same history, and the zoom control works while reading and editing.
 * - E16 (reduced motion): create, delete, open the context menu and the Shape menu; no transition
 *   or animation over 1 ms on the board's canvas or its menus. The same steps with motion allowed
 *   come first, to show that the probe sees motion.
 *
 * Every part opens in its own theme through `wearTheme` (a reload: a hash change applies no theme).
 *
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `whiteboardEditWalk`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { parse } from "yaml";
import { selectAll } from "../../../src/spec/whiteboard-geometry.mjs";
import { loadWhiteboard } from "../../../src/spec/whiteboard-source.mjs";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

/**
 * The same board with words that wrap or do not fit: letter pairs, a hyphen, a word longer than its
 * note, indented lines, dashes, a no-break space, a double space, more lines than a shape shows and
 * a title longer than its frame.
 */
const WORDY = [
  [
    "text: Latency budget is 200 ms",
    'text: "Steps:\\n  - 🎉🎉 first item\\n  - second item"',
  ],
  [
    "text: Who owns retries?",
    'text: "Strecke Berlin–München und Köln–Bonn in 200\\u00a0ms"',
  ],
  ["label: writes", 'label: "writes  twice"'],
  [
    "label: Event store",
    `label: "${Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\\n")}"`,
  ],
  [
    "title: Storage",
    "title: Storage of every event, its schema and its retention rules, with the owners of each",
  ],
  [
    "text: Retention 30 days",
    "text: Raw events stay for thirty days, WAVE AVATAR pairs and one Donaudampfschifffahrtsgesellschaft",
  ],
  [
    "label: Ingest API",
    "label: Ingest API that takes every write from the well-known clients",
  ],
  [
    "text: Every write passes the API.",
    "text: Every write passes the API, and nothing reads the store directly or around it.",
  ],
].reduce((yaml, [from, to]) => {
  if (!yaml.includes(from)) throw new Error(`wb-small no longer has "${from}"`);
  return yaml.replace(from, to);
}, SMALL);

/** A new object's size when it is placed, not drawn (the item's default sizes). */
const DEFAULT_SIZE = {
  sticky: { w: 160, h: 160 },
  text: { w: 240, h: 48 },
  shape: { w: 200, h: 120 },
  connector: { w: 160, h: 0 },
  frame: { w: 480, h: 320 },
};

/** The editor's words (`EDITOR_LABELS`, `BOARD_MENU`). */
const WORDS = {
  toolbar: "Whiteboard tools",
  tools: {
    select: "Select",
    hand: "Hand",
    sticky: "Sticky note",
    text: "Text",
    shape: "Shape",
    connector: "Connector",
    layout: "Layout",
    pen: "Pen",
    eraser: "Eraser",
  },
  shapes: {
    rect: "Rectangle",
    rounded: "Rounded rectangle",
    ellipse: "Ellipse",
    diamond: "Diamond",
    triangle: "Triangle",
    cylinder: "Cylinder",
  },
  menuCanvas: "Whiteboard",
  nothingToUndo: "Nothing to undo.",
  nothingToRedo: "Nothing to redo.",
  outline: "Outline",
  touchMarquee: "Drag to select",
  touchImage: "Image",
  touchPaste: "Paste",
  addAsset: "Add Atlas asset",
  undo: "Undo",
  redo: "Redo",
  zoom: "Zoom",
  /** The outline's kinds, for an object without words of its own. */
  kinds: {
    sticky: "Sticky note",
    text: "Text",
    connector: "Connector",
    ink: "Drawing",
    image: "Image",
    placement: "Placement",
    frame: "Frame",
    group: "Group",
    layout: "Layout",
  },
};

/** The tool letters of the keyboard map, in the tool row's order; F presses the Layout tool. */
const LETTERS = [
  ["V", "select"],
  ["H", "hand"],
  ["N", "sticky"],
  ["T", "text"],
  ["R", "shape"],
  ["C", "connector"],
  ["F", "layout"],
  ["D", "pen"],
  ["X", "eraser"],
];

/** The board menu's entries for one unlocked object with a text, and for empty canvas. */
const OBJECT_ENTRIES = [
  "board-edit-text",
  "board-use-as-value",
  "board-copy",
  "board-export",
  "board-duplicate",
  "board-delete",
  "board-forward",
  "board-backward",
  "board-front",
  "board-back",
  "board-lock",
  "board-paste",
  "board-paste-stickies",
  // DG-541: comment on the place, on an area, and copy the place's link.
  "board-comment",
  "board-comment-area",
  "board-copy-link",
];
const CANVAS_ENTRIES = [
  "board-paste",
  "board-paste-stickies",
  "board-add-sticky",
  "board-add-text",
  "board-shape",
  "board-add-frame",
  "board-add-asset",
  "board-image",
  "board-select-all",
  "board-fit",
  "board-comment",
  "board-comment-area",
  "board-copy-link",
];

const EDITOR = '[data-slot="whiteboard-editor"]';
const CAMERA = `${EDITOR} [data-slot="whiteboard-camera"]`;
const OBJECTS = `${EDITOR} g[data-object]`;
const FIELD = '[data-slot="whiteboard-text-field"]';
const SELECTION = '[data-slot="whiteboard-selection"]';
const STATUS = '[data-slot="whiteboard-status"]';
const MENU = '[data-slot="whiteboard-context-menu"]';
const MENU_HEADER = '[data-slot="whiteboard-context-header"]';
const SAVE_STATUS = '[data-slot="managed-save-status"]';

const TABLET = { width: 1024, height: 768 };

const objectsOf = (yaml) => parse(yaml)?.objects ?? [];
/** The field that holds an object's words, by type. */
const WORDS_FIELD = {
  sticky: "text",
  text: "text",
  shape: "label",
  connector: "label",
  frame: "title",
  layout: "title",
};
/** The outline's name of an object: the first line of its words, else its kind and ID. */
const outlineName = (o) => {
  const line = String(o[WORDS_FIELD[o.type]] ?? "")
    .split("\n")
    .map((words) => words.replace(/\s+/g, " ").trim())
    .find(Boolean);
  const kind = o.type === "shape" ? WORDS.shapes[o.shape] : WORDS.kinds[o.type];
  return line ?? `${kind} ${o.id}`;
};
const byId = (yaml) => new Map(objectsOf(yaml).map((o) => [o.id, o]));

/** What Mod+A selects on this board, by the app's own rule (`selectAll`: no locked unit, a group for its members). */
export const selectAllIds = (yaml) => selectAll(loadWhiteboard(yaml).board).ids;

/**
 * The z-order (IDs, bottom first) after `id`, an object without members, is arranged: to the end
 * or the start, or past its nearest neighbour that draws (a group does not).
 */
export function reordered(objects, id, to) {
  const list = objects.filter((o) => o.id !== id);
  const at = objects.findIndex((o) => o.id === id);
  const draws = (o) => o.type !== "group";
  let place = at;
  if (to === "front") place = list.length;
  else if (to === "back") place = 0;
  else if (to === "forward") {
    const next = list.findIndex((o, n) => n >= at && draws(o));
    if (next >= 0) place = next + 1;
  } else {
    const before = list.findLastIndex((o, n) => n < at && draws(o));
    if (before >= 0) place = before;
  }
  return list.toSpliced(place, 0, { id }).map((o) => o.id);
}

/**
 * Each object's holder in the Outline (null at the top): its group; else the frame or layout that
 * lists it or, for a group, that lists one of its members.
 */
export function outlineParents(objects) {
  const parents = Object.fromEntries(objects.map((o) => [o.id, null]));
  for (const o of objects)
    if (o.type === "group") for (const one of o.members) parents[one] = o.id;
  const holders = objects.flatMap((o) => {
    if (o.type === "frame") return [[o.id, o.members ?? []]];
    if (o.type === "layout")
      return [[o.id, o.cells.flatMap((cell) => cell.members ?? [])]];
    return [];
  });
  const grouped = { ...parents };
  for (const [holder, members] of holders)
    for (let one of members) {
      // Groups that hold each other end the climb instead of looping.
      for (
        const seen = new Set([one]);
        grouped[one] && !seen.has(grouped[one]);
        seen.add(one)
      )
        one = grouped[one];
      parents[one] ??= holder;
    }
  return parents;
}

/**
 * In the page: reads every duration over 1 ms, declared or running, on the elements under `roots`
 * in each frame, until `window.__walkMotion.stop()` returns them.
 */
export function watchMotion(roots) {
  const ms = (value) =>
    Math.max(
      0,
      ...value
        .split(",")
        .map((part) => part.trim())
        .map((part) =>
          part.endsWith("ms") ? parseFloat(part) : parseFloat(part) * 1000,
        ),
    );
  const name = (el) =>
    `${el.tagName.toLowerCase()}${el.dataset?.slot ? `[${el.dataset.slot}]` : ""}`;
  const long = new Set();
  const read = () => {
    const elements = roots.flatMap((s) => [...document.querySelectorAll(s)]);
    for (const root of elements)
      for (const el of [root, ...root.querySelectorAll("*")]) {
        const style = getComputedStyle(el);
        if (
          style.transitionProperty !== "none" &&
          ms(style.transitionDuration) > 1
        )
          long.add(`${name(el)} transition ${style.transitionDuration}`);
        if (style.animationName !== "none" && ms(style.animationDuration) > 1)
          long.add(`${name(el)} animation ${style.animationDuration}`);
      }
    for (const animation of document.getAnimations()) {
      const target = animation.effect?.target;
      if (!target || !elements.some((root) => root.contains(target))) continue;
      const duration = Number(animation.effect.getComputedTiming().duration);
      if (duration > 1) long.add(`${name(target)} running ${duration} ms`);
    }
  };
  let frame = 0;
  const each = () => {
    read();
    frame = requestAnimationFrame(each);
  };
  each();
  window.__walkMotion = {
    stop: () => {
      cancelAnimationFrame(frame);
      read();
      return [...long];
    },
  };
}

/**
 * In the page: the size of each visible resize handle's hit area, found as the editor finds the
 * handle under a finger (the element at the point, then `closest("[data-handle]")`): from the
 * handle's centre outwards, in quarter pixels.
 */
export function handleTargets(selection) {
  const STEP = 0.25;
  return [...document.querySelectorAll(`${selection} [data-handle]`)].map(
    (handle) => {
      const r = handle.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const reach = (dx, dy) => {
        let n = 0;
        while (
          n < 400 &&
          document
            .elementFromPoint(x + dx * n * STEP, y + dy * n * STEP)
            ?.closest("[data-handle]") === handle
        )
          n += 1;
        return Math.max(0, n - 1) * STEP;
      };
      return {
        handle: handle.dataset.handle,
        w: reach(-1, 0) + reach(1, 0),
        h: reach(0, -1) + reach(0, 1),
      };
    },
  );
}

/**
 * In the page: each drawn object, in board units (the camera does not count). `marks` is the exact
 * geometry and words of everything it draws; `box` its extent as the browser lays it out.
 */
export function readDrawing(nodes) {
  const GEOMETRY =
    "x y width height cx cy r rx ry x1 y1 x2 y2 dx dy d points transform font-size".split(
      " ",
    );
  return Object.fromEntries(
    nodes.map((node) => {
      const marks = [node, ...node.querySelectorAll("*")].map((el) => [
        el.tagName,
        ...GEOMETRY.filter((name) => el.hasAttribute(name)).map(
          (name) => `${name}=${el.getAttribute(name)}`,
        ),
      ]);
      const b = node.getBBox();
      return [
        node.getAttribute("data-object"),
        {
          marks: JSON.stringify([marks, node.textContent]),
          box: [b.x, b.y, b.width, b.height],
        },
      ];
    }),
  );
}

/**
 * What differs between two drawings (`readDrawing`), object by object, without `except`. The
 * geometry must be equal. The extent may differ by 2 units: the browser lays the same text out
 * slightly taller or wider at another zoom (up to 1.3 units on wb-small from 0.5 to 1.8).
 */
export function drawingChanges(before, after, except = null) {
  const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
  ids.delete(except);
  return [...ids].flatMap((id) => {
    const was = before[id];
    const now = after[id];
    if (!was || !now) return [`${id} ${was ? "is gone" : "is new"}`];
    if (was.marks !== now.marks)
      return [`${id} drawn ${now.marks}, before ${was.marks}`];
    return was.box.some((v, n) => Math.abs(v - now.box[n]) > 2)
      ? [`${id} takes ${now.box.join()}, before ${was.box.join()}`]
      : [];
  });
}

export async function whiteboardEditWalk(
  origin,
  {
    author,
    authorName,
    admin,
    adminName,
    api,
    check,
    record,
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
  const who = authorName.split(" ")[0];
  const owner = adminName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);

  // Setup: Alex shares a Personal folder with Chris as Contributor (as the recovery walk does).
  const rootId = await personalRootId(admin);
  const self = await ownPrincipal(admin, rootId);
  const colleague = await folderPrincipal(admin, rootId, authorName);
  check(
    `Setup: ${owner} finds both people as grant principals`,
    Boolean(self?.objectId && colleague?.objectId),
  );
  const folder = await api(admin, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: `WB edit ${stamp}`,
    accessMode: "restricted",
    owners: [self],
    grants: [
      { principal: self, role: "folder-owner" },
      { principal: colleague, role: "contributor" },
    ],
  });
  check(
    `Setup: ${owner} shares a folder with ${who} as Contributor`,
    folder.status === 201 && typeof folder.body?.id === "string",
    `${folder.status} ${folder.body?.code ?? ""}`,
  );

  /** A fresh copy of `wb-small` in the shared folder; its ID. */
  const board = async (label, yaml = SMALL) => {
    const made = await api(admin, "POST", "/api/v1/documents", {
      folderId: folder.body.id,
      title: `wb-small ${label} ${stamp}`,
      kind: "whiteboard",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    check(
      `Setup: ${owner} stores a wb-small board for ${label}`,
      made.status === 201 && typeof made.body?.id === "string",
      `${made.status} ${made.body?.code ?? ""}`,
    );
    return made.body.id;
  };

  const isSave = (id) => (request) =>
    request.method() === "POST" &&
    new URL(request.url()).pathname === `/api/v1/documents/${id}/revisions`;

  /** Every save POST of board `id` on `page`, and its answer. */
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
      stop: () => {
        page.off("request", onRequest);
        page.off("response", onResponse);
      },
    };
  };

  /** Waits until every save of `id` is answered and stored; the stored head's text. */
  const settled = async (page, id, saves) => {
    // Longer than the autosave delay (800 ms), so the last change has been sent.
    await page.waitForTimeout(1200);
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
    if (saves.sent.length > 0) expect(yaml).toBe(saves.sent.at(-1));
    return yaml;
  };

  /** Opens board `id` on `page` and switches to its editor: by click, by tap, or as `how(edit)` does. */
  const openEditor = async (page, id, how = "click") => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    const edit = page.locator('[data-slot="managed-document-edit"]');
    await expect(edit).toHaveAccessibleName("Edit", { timeout: 60000 });
    // While the document loads its bar is inert: a key or click there does nothing.
    await expect(
      page.locator("header[data-asset-bar]").filter({ has: edit }),
    ).not.toHaveAttribute("inert", /.*/, { timeout: 60000 });
    if (typeof how === "function") await how(edit);
    else if (how === "tap") await edit.tap();
    else await edit.click();
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 30000 });
    await expect(page.locator(OBJECTS).first()).toBeVisible();
  };
  /** The theme the page wears while the editor is open. */
  const inTheme = (page, tag, theme) =>
    verify(`${tag}: the open editor wears ${theme}`, async () => {
      await expect(page.locator(EDITOR)).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    });

  const toolRow = (page) =>
    page.getByRole("group", { name: WORDS.toolbar, exact: true });
  const toolButton = (page, tool) =>
    toolRow(page).getByRole("button", {
      name: WORDS.tools[tool],
      exact: true,
    });

  /**
   * The board's zoom control by mouse, reading or editing: it says the camera's zoom, goes to 100%,
   * one step in and out, and Fit shows the whole board again.
   */
  const zoomControlWorks = async (page, tag) => {
    const control = page.getByRole("group", { name: WORDS.zoom, exact: true });
    const button = (name) =>
      control.locator(`[data-slot="whiteboard-zoom-${name}"]`);
    const scale = async () =>
      Number(
        /scale\(([\d.]+)\)/.exec(
          await page
            .locator('[data-slot="whiteboard-camera"]')
            .getAttribute("data-transform"),
        )?.[1],
      );
    const says = (k) =>
      expect(button("percent")).toHaveText(`${Math.round(k * 100)}%`);
    const reaches = (k) =>
      expect
        .poll(async () => Math.abs((await scale()) - k))
        .toBeLessThan(0.005);
    await button("fit").click();
    // Fit glides: the zoom has arrived when two reads 100 ms apart agree.
    let fitted = -1;
    await expect
      .poll(async () => {
        const before = fitted;
        fitted = await scale();
        return fitted === before;
      })
      .toBe(true);
    await verify(`${tag}: the zoom control says the fitted zoom`, () =>
      says(fitted),
    );
    await verify(`${tag}: 100% is one press away`, async () => {
      await button("percent").click();
      await reaches(1);
      await says(1);
    });
    await verify(`${tag}: plus and minus zoom one step`, async () => {
      await button("in").click();
      await reaches(1.25);
      await says(1.25);
      await button("out").click();
      await reaches(1);
    });
    await verify(`${tag}: Fit shows the whole board again`, async () => {
      await button("fit").click();
      await reaches(fitted);
      await says(fitted);
    });
  };

  /** The camera as the editor draws it: `{ x, y, k }`. */
  const camera = async (page) => {
    const value = await page.locator(CAMERA).getAttribute("data-transform");
    const m = /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/.exec(
      value ?? "",
    );
    return m ? { x: +m[1], y: +m[2], k: +m[3] } : null;
  };
  const canvasBox = (page) => page.locator(EDITOR).boundingBox();

  /** A board point on screen (client pixels). */
  const screenOf = async (page, point) => {
    const [t, box] = await Promise.all([camera(page), canvasBox(page)]);
    return { x: box.x + t.x + point.x * t.k, y: box.y + t.y + point.y * t.k };
  };

  /** The view's centre, in board units. */
  const viewCentre = async (page) => {
    const [t, box] = await Promise.all([camera(page), canvasBox(page)]);
    return { x: (box.width / 2 - t.x) / t.k, y: (box.height / 2 - t.y) / t.k };
  };

  /** The IDs of the drawn objects, in drawing order. */
  const drawnIds = (page) =>
    page
      .locator(OBJECTS)
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-object")));

  const drawn = (page) => page.locator(OBJECTS).evaluateAll(readDrawing);

  /** The one ID in `after` that is not in `before`. */
  const added = (before, after) => {
    const fresh = after.filter((id) => !before.includes(id));
    return fresh.length === 1 ? fresh[0] : null;
  };

  /** Zooms (Mod+wheel) and pans (wheel) with the mouse until `region` (board units) is on screen. */
  const showRegion = async (page, region) => {
    const box = await canvasBox(page);
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const fits = (t) =>
      region.w * t.k <= box.width - 80 && region.h * t.k <= box.height - 80;
    await page.mouse.move(centre.x, centre.y);
    for (let n = 0; n < 30 && !fits(await camera(page)); n += 1) {
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, 120);
      await page.keyboard.up("Control");
    }
    const mid = await screenOf(page, {
      x: region.x + region.w / 2,
      y: region.y + region.h / 2,
    });
    await page.mouse.wheel(mid.x - centre.x, mid.y - centre.y);
    await expect
      .poll(async () => {
        const [a, b] = await Promise.all([
          screenOf(page, region),
          screenOf(page, { x: region.x + region.w, y: region.y + region.h }),
        ]);
        return (
          a.x >= box.x &&
          a.y >= box.y &&
          b.x <= box.x + box.width &&
          b.y <= box.y + box.height
        );
      })
      .toBe(true);
  };

  /** Clicks the board at a board point, with `hold` (a key) held: `mouse.click` takes no modifier. */
  const clickAt = async (page, point, { hold, ...options } = {}) => {
    const at = await screenOf(page, point);
    if (hold) await page.keyboard.down(hold);
    await page.mouse.click(at.x, at.y, options);
    if (hold) await page.keyboard.up(hold);
  };

  /** The drawn lines of an object's words, on screen: text, left edge, middle, width. */
  const drawnLines = (page, id) =>
    page.locator(`${OBJECTS}[data-object="${id}"] text`).evaluate((text) => {
      const spans = [...text.querySelectorAll("tspan")];
      return (spans.length ? spans : [text]).map((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const b = range.getBoundingClientRect();
        return {
          text: node.textContent,
          x: b.x,
          y: b.y + b.height / 2,
          w: b.width,
        };
      });
    });

  /**
   * The open field's lines, on screen. A textarea does not tell where it breaks, so a hidden block
   * with its value, its type, its scale and its scroll is laid over it and read character by
   * character.
   */
  const fieldLines = (page) =>
    page.locator(FIELD).evaluate((field) => {
      const style = getComputedStyle(field);
      const at = field.getBoundingClientRect();
      const copy = document.createElement("div");
      for (const name of [
        "boxSizing",
        "width",
        "padding",
        "fontFamily",
        "fontSize",
        "fontWeight",
        "fontKerning",
        "fontFeatureSettings",
        "letterSpacing",
        "lineHeight",
        "textAlign",
        "textRendering",
        "whiteSpace",
        "overflowWrap",
        "wordBreak",
        "tabSize",
      ])
        copy.style[name] = style[name];
      const scale = at.width / field.offsetWidth;
      Object.assign(copy.style, {
        position: "fixed",
        left: `${at.x - field.scrollLeft * scale}px`,
        top: `${at.y - field.scrollTop * scale}px`,
        visibility: "hidden",
        transformOrigin: "0 0",
        transform: `scale(${scale})`,
      });
      copy.textContent = field.value;
      document.body.append(copy);
      const range = document.createRange();
      const lines = [];
      for (let i = 0; i < field.value.length; i += 1) {
        range.setStart(copy.firstChild, i);
        range.setEnd(copy.firstChild, i + 1);
        const b = range.getClientRects()[0];
        if (!b) continue;
        const y = b.y + b.height / 2;
        if (!lines.length || Math.abs(lines.at(-1).y - y) > b.height / 2)
          lines.push({ text: "", x: b.x, y, right: b.right });
        lines.at(-1).text += field.value[i];
        // Spaces may hang past a line's end; the drawing has them not.
        if (field.value[i].trim()) lines.at(-1).right = b.right;
      }
      copy.remove();
      return lines.map((line) => ({ ...line, text: line.text.trimEnd() }));
    });

  /** The entries of the open board menu, in order; and its header. */
  const menuEntries = (page) =>
    page
      .locator(`${MENU} [data-menu-entry]`)
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.menuEntry));
  const menuHeader = (page) => page.locator(MENU_HEADER).innerText();
  /** The menu's entries are `expected`; a failure names the entries it found. */
  const offers = async (page, expected) => {
    const entries = await menuEntries(page);
    expect(entries, `the menu offers ${entries.join(", ")}`).toEqual(expected);
  };

  /** The selection box on screen, or null when nothing is selected. */
  const selectionBox = async (page) => {
    const overlay = page.locator(SELECTION);
    if ((await overlay.getAttribute("data-count")) === "0") return null;
    return overlay.boundingBox();
  };
  /** A sticky's body on screen. */
  const bodyBox = (page, id) =>
    page.locator(`${EDITOR} g[data-object="${id}"] rect`).first().boundingBox();
  const near = (a, b, px = 4) =>
    !!a &&
    !!b &&
    Math.abs(a.x - b.x) <= px &&
    Math.abs(a.y - b.y) <= px &&
    Math.abs(a.width - b.width) <= px &&
    Math.abs(a.height - b.height) <= px;

  /** A canvas point (client pixels) clear of every drawn object by 24 px. */
  const emptyPoint = async (page) => {
    const box = await canvasBox(page);
    const taken = await page
      .locator(OBJECTS)
      .evaluateAll((nodes) =>
        nodes.map((n) => n.getBoundingClientRect().toJSON()),
      );
    // From the bottom: fitted, wb-small fills the canvas's width and leaves a free strip below.
    for (let fy = 0.95; fy >= 0.15; fy -= 0.05)
      for (let fx = 0.9; fx >= 0.1; fx -= 0.05) {
        const x = box.x + box.width * fx;
        const y = box.y + box.height * fy;
        const clear = taken.every(
          (r) =>
            x < r.left - 24 ||
            x > r.right + 24 ||
            y < r.top - 24 ||
            y > r.bottom + 24,
        );
        const onCanvas =
          clear &&
          (await page.evaluate(
            ([px, py, editor]) =>
              document.elementFromPoint(px, py)?.closest(editor) != null,
            [x, y, EDITOR],
          ));
        if (onCanvas) return { x, y };
      }
    throw new Error("no empty canvas point on screen");
  };

  /**
   * Whether the focused element shows its focus by a ring it does not have at rest: a visible
   * outline, or a box-shadow part with a colour and a spread (which a resting drop shadow is not).
   * At rest is the same element as read after an earlier step, while it did not have focus; one
   * never read (it mounted with focus) is compared with an unfocused copy of itself, in and out of
   * the page within this one call. Nothing here moves the focus.
   *
   * Two elements show it otherwise. A menu's row may do so by its highlight: a background that is
   * not transparent and differs from that of every row of the same menu that is not highlighted.
   * The board's text field exists only while it has focus, so its outline is never there at rest.
   *
   * Every call also reads all the elements without focus, for the next one.
   */
  const focusRing = (page) =>
    page.evaluate(async (field) => {
      const rest = (window.__walkRest ??= new WeakMap());
      const clear = (color) =>
        color === "transparent" || /^rgba\(.*,\s*0\)$|\/\s*0\)$/.test(color);
      const rings = (node) => {
        const style = getComputedStyle(node);
        const found = [];
        if (
          style.outlineStyle !== "none" &&
          parseFloat(style.outlineWidth) > 0 &&
          !clear(style.outlineColor)
        )
          found.push(
            `outline ${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
          );
        const parts =
          style.boxShadow === "none"
            ? []
            : style.boxShadow.split(/,(?![^(]*\))/).map((part) => part.trim());
        for (const part of parts) {
          const color = /^(\w+\([^)]*\)|transparent)/.exec(part)?.[1] ?? "";
          const lengths = part
            .slice(color.length)
            .replace("inset", "")
            .trim()
            .split(/\s+/)
            .map(parseFloat);
          if (!clear(color) && (lengths[3] ?? 0) > 0)
            found.push(`shadow ${part}`);
        }
        return found;
      };
      const copyAtRest = (node) => {
        const copy = node.cloneNode(false);
        copy.removeAttribute("autofocus");
        node.after(copy);
        const found = rings(copy);
        copy.remove();
        return found;
      };
      const readRest = () => {
        const active = document.activeElement;
        for (const node of document.querySelectorAll(
          "a[href], button, input, textarea, select, [tabindex], [contenteditable]",
        ))
          if (!node.contains(active)) rest.set(node, rings(node));
      };

      // A style still on its way is not read halfway.
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((motion) => motion instanceof CSSTransition)
          .map((motion) => motion.finished),
      );
      const element = document.activeElement;
      if (!element || element === document.body) {
        readRest();
        return { none: true };
      }
      const ROW =
        '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]';
      const menu = element.matches(ROW)
        ? element.closest('[role="menu"]')
        : null;
      const others = menu
        ? [...menu.querySelectorAll(ROW)].filter(
            (row) =>
              row !== element &&
              row.closest('[role="menu"]') === menu &&
              !row.hasAttribute("data-highlighted"),
          )
        : [];
      const now = rings(element);
      const before = element.matches(field)
        ? []
        : (rest.get(element) ?? copyAtRest(element));
      let ok = now.some((ring) => !before.includes(ring));
      let rows = "";
      if (menu) {
        const ground = (row) => getComputedStyle(row).backgroundColor;
        const own = ground(element);
        const theirs = [...new Set(others.map(ground))];
        ok ||= !clear(own) && theirs.length > 0 && !theirs.includes(own);
        rows = `; row ${own}, other rows ${theirs.join(" and ") || "none"}`;
      }
      readRest();
      return {
        what: `${element.getAttribute("role") ?? element.tagName.toLowerCase()} "${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40)}"`,
        ok,
        detail: `with focus: ${now.join(" and ") || "no ring"}; at rest: ${before.join(" and ") || "no ring"}${rows}`,
      };
    }, FIELD);
  const focusSeen = (seen) =>
    seen.none ? "nothing has focus" : `${seen.what}; ${seen.detail}`;
  const ringed = async (page, tag, step) => {
    const seen = await focusRing(page);
    return record(
      `${tag}: focus is visible after ${step}`,
      !seen.none && seen.ok,
      focusSeen(seen),
    );
  };
  /** An expectation as a named check that does not stop the part (the step still fails). */
  const holds = async (name, assertion) => {
    try {
      await assertion();
    } catch (error) {
      return record(
        name,
        false,
        String(error?.message ?? error).split("\n")[0],
      );
    }
    return record(name, true);
  };
  const focusedName = (page) =>
    page.evaluate(() => {
      const element = document.activeElement;
      if (element?.matches('[data-slot="whiteboard-editor"]')) return "canvas";
      return element?.getAttribute("aria-label") ?? "";
    });

  const errors = [];
  const onError = (error) => errors.push(error.message);
  const failures = [];
  /** One part; a failure is reported and the next part still runs. */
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
        `whiteboard-edit-failed-${name.replace(/\W+/g, "-").toLowerCase()}`,
      ).catch(() => {});
    }
  };

  const kept = await keepTheme(author);
  author.on("pageerror", onError);
  /** E3's board, its edited text and the IDs made, read by the outline part. */
  let e3 = null;
  try {
    await author.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });

    // ── E3: every object by pointer, edited, grouped, named, reordered; reload ──────────────
    await part("E3", author, async () => {
      await wearTheme(author, origin, light);
      const id = await board("E3");
      const tag = `${who} (E3, ${light}, pointer)`;
      const saves = watchSaves(author, id);
      try {
        await openEditor(author, id);
        await inTheme(author, tag, light);
        // Room below the fixture for two rows of new objects.
        await showRegion(author, { x: -240, y: -120, w: 1440, h: 1100 });
        const made = {};
        /** Picks a tool by pointer (`choice` from its menu) and clicks or drags on the board. */
        const create = async (key, tool, at, to = null, choice = null) => {
          const before = await drawnIds(author);
          await toolButton(author, tool).click();
          if (choice)
            await author
              .getByRole("menuitemradio", { name: choice, exact: true })
              .click();
          await verify(`${tag}: the ${key} tool is pressed`, () =>
            expect(toolButton(author, tool)).toHaveAttribute(
              "aria-pressed",
              "true",
            ),
          );
          if (to) {
            const a = await screenOf(author, at);
            const b = await screenOf(author, to);
            await author.mouse.move(a.x, a.y);
            await author.mouse.down();
            await author.mouse.move(b.x, b.y, { steps: 10 });
            await author.mouse.up();
          } else await clickAt(author, at);
          await expect
            .poll(async () => added(before, await drawnIds(author)))
            .not.toBeNull();
          made[key] = added(before, await drawnIds(author));
          await verify(
            `${tag}: the ${key} is drawn, and the tool goes back to Select`,
            () =>
              expect(toolButton(author, "select")).toHaveAttribute(
                "aria-pressed",
                "true",
              ),
          );
        };
        /** Types into the open text field and leaves it with Escape. */
        const type = async (key, words) => {
          const field = author.locator(FIELD);
          await verify(`${tag}: the ${key} opens for typing`, () =>
            expect(field).toBeFocused(),
          );
          await author.keyboard.press("ControlOrMeta+A");
          await author.keyboard.type(words);
          await author.keyboard.press("Escape");
          await expect(field).toHaveCount(0);
        };

        await create("sticky", "sticky", { x: -100, y: 640 });
        await type("sticky", "Edit walk sticky");
        await create("text", "text", { x: 160, y: 640 });
        await type("text", "Edit walk text");
        const row = {
          rect: { x: 440, y: 640 },
          rounded: { x: -100, y: 860 },
          ellipse: { x: 160, y: 860 },
          diamond: { x: 420, y: 860 },
          triangle: { x: 680, y: 860 },
          cylinder: { x: 940, y: 860 },
        };
        for (const [kind, at] of Object.entries(row))
          await create(kind, "shape", at, null, WORDS.shapes[kind]);
        // A connector dragged from the rectangle to the ellipse binds both ends.
        await create("connector", "connector", row.rect, row.ellipse);
        // A frame dragged around the triangle and the cylinder takes them in; it opens for its name.
        await create(
          "frame",
          "layout",
          { x: 560, y: 780 },
          { x: 1080, y: 940 },
          /^Frame/,
        );
        await type("frame", "Edit walk frame");
        // A text edited in place: a double-click on the fixture's text.
        await author.mouse.dblclick(
          ...Object.values(await screenOf(author, { x: 260, y: 250 })),
        );
        await type("existing text", "Every write passes the API, edited.");
        // Group: click the sticky, Shift+click the text, Group from the board menu.
        await clickAt(author, { x: -100, y: 640 });
        await verify(`${tag}: a click selects the new sticky`, async () => {
          await expect(author.locator(SELECTION)).toHaveAttribute(
            "data-count",
            "1",
          );
          await expect
            .poll(async () =>
              near(
                await selectionBox(author),
                await bodyBox(author, made.sticky),
              ),
            )
            .toBe(true);
        });
        await clickAt(author, { x: 160, y: 640 }, { hold: "Shift" });
        await verify(`${tag}: Shift+click adds the text to the selection`, () =>
          expect(author.locator(SELECTION)).toHaveAttribute("data-count", "2"),
        );
        await clickAt(author, { x: -100, y: 640 }, { button: "right" });
        const menu = author.locator(MENU);
        await verify(
          `${tag}: the menu of the two-object selection opens`,
          async () => {
            await expect(menu).toBeVisible();
            await expect(author.locator(MENU_HEADER)).toHaveText("2 selected");
          },
        );
        await menu.getByRole("menuitem", { name: /^Group/ }).click();
        await expect(menu).toHaveCount(0);
        // Reorder: the rounded rectangle to the front, from its menu.
        await clickAt(author, row.rounded, { button: "right" });
        await expect(menu).toBeVisible();
        await menu.getByRole("menuitem", { name: /^Bring to front/ }).click();
        await expect(menu).toHaveCount(0);
        await shot(author, `whiteboard-edit-pointer-${light}`);

        const edited = await settled(author, id, saves);
        const objects = objectsOf(edited);
        const of = byId(edited);
        const kinds = [
          "rect",
          "rounded",
          "ellipse",
          "diamond",
          "triangle",
          "cylinder",
        ];
        const group = objects.find(
          (o) =>
            o.type === "group" &&
            [...(o.members ?? [])].sort().join() ===
              [made.sticky, made.text].sort().join(),
        );
        const frame = of.get(made.frame);
        const connector = of.get(made.connector);
        check(
          `${tag}: the stored board holds every object made, as made`,
          of.get(made.sticky)?.type === "sticky" &&
            of.get(made.sticky)?.text === "Edit walk sticky" &&
            of.get(made.text)?.type === "text" &&
            of.get(made.text)?.text === "Edit walk text" &&
            kinds.every(
              (kind) =>
                of.get(made[kind])?.type === "shape" &&
                of.get(made[kind])?.shape === kind,
            ),
          JSON.stringify(made),
        );
        check(
          `${tag}: the connector is bound at both ends (rectangle to ellipse)`,
          connector?.type === "connector" &&
            connector.from?.object === made.rect &&
            connector.to?.object === made.ellipse,
          JSON.stringify(connector),
        );
        check(
          `${tag}: the frame is named and holds the triangle and the cylinder`,
          frame?.type === "frame" &&
            frame.title === "Edit walk frame" &&
            frame.members?.includes(made.triangle) &&
            frame.members?.includes(made.cylinder),
          JSON.stringify(frame),
        );
        check(
          `${tag}: the fixture's text is edited`,
          of.get("t-note")?.text === "Every write passes the API, edited.",
        );
        check(
          `${tag}: the sticky and the text are one group`,
          Boolean(group),
          JSON.stringify(objects.filter((o) => o.type === "group")),
        );
        check(
          `${tag}: Bring to front puts the rounded rectangle last in the z-order`,
          objects.at(-1)?.id === made.rounded,
          objects.map((o) => o.id).join(","),
        );
        const orderBefore = await drawnIds(author);
        const drawingBefore = await drawn(author);

        await author.reload({ waitUntil: "domcontentloaded" });
        await openEditor(author, id);
        await inTheme(author, `${tag}, after a reload`, light);
        const { yaml } = await headOf(author, id);
        check(
          `${tag}: after a reload the stored board equals the edited one byte for byte`,
          yaml === edited,
        );
        await verify(
          `${tag}: after a reload the board equals the edited one object for object`,
          async () => {
            expect(objectsOf(yaml)).toEqual(objects);
            const shown = await drawnIds(author);
            expect([...shown].sort()).toEqual(
              objects
                .filter((o) => o.type !== "group")
                .map((o) => o.id)
                .sort(),
            );
            expect(shown).toEqual(orderBefore);
          },
        );
        await verify(
          `${tag}: after a reload every object is drawn where it was, at its size`,
          () =>
            expect
              .poll(async () =>
                drawingChanges(drawingBefore, await drawn(author)),
              )
              .toEqual([]),
        );
        e3 = { id, edited, made, group };
      } finally {
        saves.stop();
      }
    });

    // ── E3 outline: lists every object; choosing one selects it and focuses the canvas ─────
    // It always runs: on E3's edited board, or on a fresh wb-small when E3 failed before its end.
    await part("E3 outline", author, async () => {
      await wearTheme(author, origin, light);
      const subject = e3 ?? { id: await board("outline"), edited: SMALL };
      const tag = `${who} (E3 outline, ${light})`;
      await openEditor(author, subject.id);
      await inTheme(author, tag, light);
      await outlineFindsAndFocuses(author, tag, subject);
    });

    // ── Words: the field's lines lie on the drawn ones ──────────────────────────────────────
    for (const theme of [light, dark])
      await part(`Words ${theme}`, author, async () => {
        await wearTheme(author, origin, theme);
        const id = await board(`words ${theme}`, WORDY);
        const tag = `${who} (words, ${theme})`;
        const saves = watchSaves(author, id);
        try {
          await openEditor(author, id);
          await inTheme(author, tag, theme);
          const field = author.locator(FIELD);
          const zooms = [];
          /** Opens `object` by its drawn words and compares the field's lines with them. */
          const opensInPlace = async (kind, object, zoom) => {
            const lines = await drawnLines(author, object);
            // What is too long is drawn cut: its last line holds an ellipsis the field has not.
            const cut = lines.at(-1).text.endsWith("…");
            const on = lines[Math.floor(lines.length / 2)];
            await author.mouse.dblclick(on.x + on.w / 2, on.y);
            await verify(
              `${tag}: a double-click on the ${kind}'s words opens it (${zoom})`,
              () => expect(field).toHaveAttribute("data-object", object),
            );
            const typed = await fieldLines(author);
            check(
              `${tag}: the ${kind}'s ${lines.length} line(s) break the same and stay within 1 px in the field (${zoom})`,
              (cut
                ? typed.length >= lines.length
                : typed.length === lines.length) &&
                lines.every(({ text, x, y, w }, i) => {
                  const same =
                    cut && i === lines.length - 1
                      ? typed[i].text.startsWith(text.slice(0, -1))
                      : typed[i].text === text.trimEnd() &&
                        Math.abs(typed[i].right - (x + w)) <= 1;
                  return (
                    same &&
                    Math.abs(typed[i].x - x) <= 1 &&
                    Math.abs(typed[i].y - y) <= 1
                  );
                }),
              JSON.stringify({ drawn: lines, field: typed }),
            );
            return { cut, typed };
          };
          const close = async () => {
            await author.keyboard.press("Escape");
            await expect(field).toHaveCount(0);
          };
          for (const zoom of ["fitted", "zoomed out"]) {
            if (zoom === "zoomed out")
              await showRegion(author, { x: -800, y: -600, w: 2600, h: 1600 });
            zooms.push((await camera(author)).k);
            for (const [kind, object, long] of [
              ["note", "n3"],
              ["list", "n1"],
              ["note with dashes", "n2"],
              ["text", "t-note"],
              ["shape", "s-api"],
              ["overfull shape", "s-db", true],
              ["frame title", "f-ingest"],
              ["cut frame title", "f-store", true],
              ["connector label", "c-calls"],
            ]) {
              const { cut, typed } = await opensInPlace(kind, object, zoom);
              if (long)
                check(`${tag}: the ${kind} is drawn cut (${zoom})`, cut);
              if (object === "n3")
                await shot(
                  author,
                  `whiteboard-edit-words-${theme}-${zoom.replace(" ", "-")}`,
                );
              if (long && zoom === "fitted") {
                const from = await screenOf(author, { x: 0, y: 0 });
                await author.keyboard.type("!");
                // The long title ends past the window: the camera follows the caret, and the canvas
                // itself stays unscrolled, so a click still finds what it points at.
                await verify(
                  `${tag}: typing at the end of the ${kind} keeps the caret in view`,
                  () =>
                    expect
                      .poll(async () => {
                        const [lines, canvas, scrolled] = await Promise.all([
                          fieldLines(author),
                          canvasBox(author),
                          author
                            .locator(EDITOR)
                            .evaluate((e) => [e.scrollLeft, e.scrollTop]),
                        ]);
                        return {
                          scrolled,
                          inView:
                            lines.at(-1).right <= canvas.x + canvas.width + 1,
                        };
                      })
                      .toEqual({ scrolled: [0, 0], inView: true }),
                );
                const to = await screenOf(author, { x: 0, y: 0 });
                const after = await fieldLines(author);
                check(
                  `${tag}: a letter typed at the end of the ${kind} moves none of its words on the board`,
                  after.at(-1).text.endsWith("!") &&
                    Math.abs(after[0].x - to.x - (typed[0].x - from.x)) <= 1 &&
                    Math.abs(after[0].y - to.y - (typed[0].y - from.y)) <= 1,
                  JSON.stringify({
                    from,
                    before: typed[0],
                    to,
                    after: after[0],
                  }),
                );
              }
              await close();
            }
          }
          check(
            `${tag}: the two zooms differ`,
            zooms[1] < zooms[0] * 0.8,
            zooms.join(", "),
          );
          const [start] = await drawnLines(author, "n1");
          await author.mouse.move(start.x + start.w / 2, start.y);
          await author.keyboard.down("Control");
          for (let n = 0; n < 30 && (await camera(author)).k < 2; n += 1)
            await author.mouse.wheel(0, -120);
          await author.keyboard.up("Control");
          await verify(`${tag}: zoomed in past 200%`, () =>
            expect
              .poll(async () => (await camera(author)).k)
              .toBeGreaterThan(2),
          );
          await opensInPlace("list", "n1", "zoomed in");
          await close();
          await showRegion(author, { x: -200, y: -100, w: 1360, h: 520 });
          // A click on the title selects the frame; Enter opens it, and Enter ends it.
          const [title] = await drawnLines(author, "f-ingest");
          await author.mouse.click(title.x + title.w / 2, title.y);
          await author.keyboard.press("Enter");
          await verify(`${tag}: the clicked title opens with Enter`, () =>
            expect(field).toHaveAttribute("data-object", "f-ingest"),
          );
          await author.keyboard.press("ControlOrMeta+A");
          await author.keyboard.type("Named with Enter");
          // Pasted without the machine's clipboard, which belongs to whoever sits there.
          await field.evaluate((element) => {
            const clipboardData = new DataTransfer();
            clipboardData.setData("text/plain", "\n, pasted\n  lines\n");
            element.dispatchEvent(
              new ClipboardEvent("paste", {
                bubbles: true,
                cancelable: true,
                clipboardData,
              }),
            );
          });
          await verify(`${tag}: lines pasted into a title go in as one`, () =>
            expect(field).toHaveValue("Named with Enter, pasted lines"),
          );
          await author.keyboard.press("ControlOrMeta+Z");
          await verify(`${tag}: undo in the field takes the paste back`, () =>
            expect(field).toHaveValue("Named with Enter"),
          );
          await author.keyboard.press("ControlOrMeta+Shift+Z");
          await verify(`${tag}: redo in the field brings the paste again`, () =>
            expect(field).toHaveValue("Named with Enter, pasted lines"),
          );
          await author.keyboard.press("ControlOrMeta+Z");
          await verify(`${tag}: the paste is undone once more`, () =>
            expect(field).toHaveValue("Named with Enter"),
          );
          await author.keyboard.press("Enter");
          await verify(`${tag}: Enter ends typing in a title`, () =>
            expect(field).toHaveCount(0),
          );
          const of = byId(await settled(author, id, saves));
          check(
            `${tag}: the stored title is the one typed, on one line`,
            of.get("f-ingest")?.title === "Named with Enter",
            JSON.stringify(of.get("f-ingest")?.title),
          );
        } finally {
          saves.stop();
        }
      });

    // ── Context menu: right-click on an object and on canvas, Shift+F10, Escape ─────────────
    await part("Context menu", author, async () => {
      await wearTheme(author, origin, light);
      const id = await board("menu");
      const tag = `${who} (board menu, ${light})`;
      await openEditor(author, id);
      await inTheme(author, tag, light);
      const menu = author.locator(MENU);
      const n2 = await bodyBox(author, "n2");
      const centre = (b) => [b.x + b.width / 2, b.y + b.height / 2];
      await author.mouse.click(...centre(n2), { button: "right" });
      await verify(
        `${tag}: a right-click on a sticky opens its menu with the object's entries`,
        async () => {
          await expect(menu).toBeVisible();
          await expect(menu).toHaveAttribute(
            "data-target-kind",
            "board-object",
          );
          expect(await menuHeader(author)).toBe("Who owns retries?");
          await offers(author, OBJECT_ENTRIES);
        },
      );
      await author.keyboard.press("Escape");
      await verify(
        `${tag}: Escape closes it, focus back on the canvas`,
        async () => {
          await expect(menu).toHaveCount(0);
          await expect(author.locator(EDITOR)).toBeFocused();
        },
      );
      const empty = await emptyPoint(author);
      await author.mouse.click(empty.x, empty.y, { button: "right" });
      await verify(
        `${tag}: a right-click on empty canvas opens the board's menu`,
        async () => {
          await expect(menu).toBeVisible();
          await expect(menu).toHaveAttribute(
            "data-target-kind",
            "board-canvas",
          );
          expect(await menuHeader(author)).toBe(WORDS.menuCanvas);
          await offers(author, CANVAS_ENTRIES);
        },
      );
      await author.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      for (const key of ["Shift+F10", "ContextMenu"]) {
        await author.mouse.click(...centre(n2));
        await author.keyboard.press(key);
        await verify(`${tag}: ${key} opens the selection's menu`, async () => {
          await expect(menu).toBeVisible();
          expect(await menuHeader(author)).toBe("Who owns retries?");
          await offers(author, OBJECT_ENTRIES);
        });
        if (key === "Shift+F10")
          await shot(author, `whiteboard-board-menu-${light}`);
        await author.keyboard.press("Escape");
        await verify(
          `${tag}: Escape closes it (${key}), the sticky still selected`,
          async () => {
            await expect(menu).toHaveCount(0);
            await expect(author.locator(EDITOR)).toBeFocused();
            expect(
              near(await selectionBox(author), await bodyBox(author, "n2")),
            ).toBe(true);
          },
        );
        await author.keyboard.press("Escape");
        await author.keyboard.press(key);
        await verify(
          `${tag}: ${key} with nothing selected opens the board's menu`,
          async () => {
            await expect(menu).toBeVisible();
            await offers(author, CANVAS_ENTRIES);
          },
        );
        await author.keyboard.press("Escape");
        await expect(menu).toHaveCount(0);
      }
      const { yaml } = await headOf(author, id);
      check(
        `${tag}: opening and closing menus changes nothing`,
        yaml === SMALL,
      );
    });

    // ── E4: keyboard only, Dark ─────────────────────────────────────────────────────────────
    await part("E4", author, async () => {
      await wearTheme(author, origin, dark);
      const id = await board("E4");
      const tag = `${who} (E4, ${dark}, keyboard)`;
      const saves = watchSaves(author, id);
      try {
        const press = async (keys, step) => {
          await author.keyboard.press(keys);
          await ringed(author, tag, step);
        };
        /** Presses `keys`; what is wrong with the focus after it, if anything (a list). */
        const pressLost = async (keys) => {
          await author.keyboard.press(keys);
          const seen = await focusRing(author);
          return !seen.none && seen.ok ? [] : [`${keys}: ${focusSeen(seen)}`];
        };
        /** One result for a run of `pressLost`. */
        const seenAllAlong = (step, lost) =>
          record(
            `${tag}: focus is visible after every key of ${step}`,
            lost.length === 0,
            `${lost.length} without: ${lost.slice(0, 3).join(" | ")}`,
          );
        const focused = (locator) =>
          locator.evaluate((node) => node === document.activeElement);
        /** Presses `keys` until `there` holds (at most `most` times); the names focus visited. */
        const pressUntil = async (keys, there, where, most = 40) => {
          const visited = [];
          for (let n = 0; n < most && !(await there()); n += 1) {
            await author.keyboard.press(keys);
            visited.push(await focusedName(author));
            await ringed(
              author,
              tag,
              `${keys} to ${visited.at(-1) || "(unnamed)"}`,
            );
          }
          check(
            `${tag}: ${keys} reaches ${where}`,
            await there(),
            visited.join(" > "),
          );
          return visited;
        };
        /**
         * To the Edit button by keys, then Enter. The way past the Library is the skip link: the
         * tree has two to four Tab stops a row, so Tab through it depends on what the library
         * holds. From here on every pointer event is a failure: E4 uses none. (A click the
         * keyboard makes has detail 0.)
         */
        const byKeys = async (edit) => {
          await author.evaluate(() => {
            window.__walkPointer = [];
            for (const type of [
              "pointerdown",
              "mousedown",
              "click",
              "touchstart",
            ])
              window.addEventListener(
                type,
                (event) => {
                  if (
                    event.isTrusted &&
                    (type !== "click" || event.detail !== 0)
                  )
                    window.__walkPointer.push(type);
                },
                true,
              );
          });
          // Every control as it looks at rest, before the keys reach it.
          await focusRing(author);
          const skip = author.getByRole("link", {
            name: "Skip to diagram",
            exact: true,
          });
          await pressUntil("Tab", () => focused(skip), "the skip link", 1);
          await press("Enter", "Enter on the skip link");
          await verify(`${tag}: the skip link moves focus to the board`, () =>
            expect(author.locator("#diagram-workspace")).toBeFocused(),
          );
          // The board's bar stands right before the board.
          await pressUntil("Shift+Tab", () => focused(edit), "the Edit button");
          await author.keyboard.press("Enter");
        };
        const noPointer = async (when) => {
          const pointer = await author.evaluate(
            () => window.__walkPointer ?? null,
          );
          check(
            `${tag}: no step used a pointer (${when})`,
            Array.isArray(pointer) && pointer.length === 0,
            pointer ? pointer.join(",") : "the pointer watch was lost",
          );
        };
        await openEditor(author, id, byKeys);
        await verify(`${tag}: the editor opens with focus on the canvas`, () =>
          expect(author.locator(EDITOR)).toBeFocused(),
        );
        await ringed(author, tag, "Enter on the Edit button");
        await inTheme(author, tag, dark);
        const onCanvas = async () => (await focusedName(author)) === "canvas";
        const onTool = (tool) => () => focused(toolButton(author, tool));
        // Tab order: the canvas, back to the first tool, then every tool left to right and, after
        // the bar's other actions, the canvas again.
        await pressUntil("Tab", onCanvas, "the canvas");
        await pressUntil("Shift+Tab", onTool("select"), "the Select tool");
        const order = [
          ...Object.values(WORDS.tools),
          WORDS.addAsset,
          WORDS.undo,
          WORDS.redo,
        ];
        const visited = await pressUntil("Tab", onCanvas, "the canvas again");
        check(
          `${tag}: Tab visits the tools, "${WORDS.addAsset}", Undo and Redo left to right, then the canvas`,
          visited.slice(0, order.length - 1).join() === order.slice(1).join() &&
            visited.at(-1) === "canvas",
          visited.join(" > "),
        );
        // The tool letters press their tools; Escape gives back Select.
        for (const [key, tool] of LETTERS) {
          await press(key, `${key}`);
          await verify(
            `${tag}: ${key} picks the ${WORDS.tools[tool]} tool`,
            () =>
              expect(toolButton(author, tool)).toHaveAttribute(
                "aria-pressed",
                "true",
              ),
          );
        }
        await press("Escape", "Escape");
        await verify(`${tag}: Escape gives back the Select tool`, () =>
          expect(toolButton(author, "select")).toHaveAttribute(
            "aria-pressed",
            "true",
          ),
        );
        // Nothing is picked, open or selected now: one more Escape has nothing to put down.
        await press("Escape", "Escape with nothing to put down");
        // The mode would end in the same task; half a second is ample.
        await author.waitForTimeout(500);
        check(
          `${tag}: Escape with nothing to put down keeps the editor open`,
          (await author.locator(EDITOR).count()) === 1,
        );

        /**
         * ArrowDown in an open menu, then waits for the highlight to move: the menu moves it in a
         * task of its own, and keys without a pause between them (no person types so) are lost.
         */
        const menuDown = async (step) => {
          const on = () =>
            author
              .locator('[role="menu"] [data-highlighted]')
              .evaluateAll((rows) => rows.map((row) => row.textContent).join());
          const was = await on();
          await author.keyboard.press("ArrowDown");
          await verify(`${tag}: the highlight moves by ${step}`, () =>
            expect.poll(on).not.toBe(was),
          );
          await ringed(author, tag, step);
        };
        /** Opens the board menu with Shift+F10 and runs `entry` with the arrows and Enter. */
        const menuRun = async (entry) => {
          const menu = author.locator(MENU);
          const row = author.locator(`${MENU} [data-highlighted]`);
          await author.keyboard.press("Shift+F10");
          await expect(menu).toBeVisible();
          // The menu focuses a row a moment after it opens; if it does not, the next line says so.
          await expect(row)
            .toHaveCount(1)
            .catch(() => {});
          await ringed(author, tag, "Shift+F10");
          for (let n = 0; n < 20; n += 1) {
            const on = await row.evaluateAll(
              (nodes) => nodes[0]?.dataset.menuEntry ?? null,
            );
            if (on === entry) break;
            await menuDown(`ArrowDown towards ${entry}`);
          }
          // What Enter opens is measured where it has focus (`typeIn`).
          await author.keyboard.press("Enter");
          await expect(menu).toHaveCount(0);
        };
        /** Types into the open text field; Escape leaves it with the words written. */
        const typeIn = async (key, words) => {
          await verify(`${tag}: the ${key} opens for typing`, () =>
            expect(author.locator(FIELD)).toBeFocused(),
          );
          await ringed(author, tag, `the ${key} opening for typing`);
          await press("ControlOrMeta+A", `Mod+A in the ${key}`);
          await author.keyboard.type(words);
          await ringed(author, tag, `typing into the ${key}`);
          await press("Escape", `Escape from the ${key}`);
          await expect(author.locator(FIELD)).toHaveCount(0);
        };

        /** Escape until nothing is open, picked or selected: the field, the tool, the selection. */
        const rest = async () => {
          if (await author.locator(FIELD).count())
            await press("Escape", "leaving the text field");
          const select = toolButton(author, "select");
          if ((await select.getAttribute("aria-pressed")) !== "true")
            await press("Escape", "giving back Select");
          const overlay = author.locator(SELECTION);
          if ((await overlay.getAttribute("data-count")) !== "0")
            await press("Escape", "clearing the selection");
          await expect(overlay).toHaveAttribute("data-count", "0");
        };
        /** Where the arrows took each object, by ID: its box's corner. */
        const placed = new Map();
        /** Moves the selected `object` by arrows (8 units each) until its centre is nearest `to`. */
        const arrowTo = async (object, to) => {
          const { x, y, w, h } = object.box;
          const right = Math.round((to.x - x - w / 2) / 8);
          const down = Math.round((to.y - y - h / 2) / 8);
          const lost = [];
          for (let n = 0; n < Math.abs(right); n += 1)
            lost.push(
              ...(await pressLost(right > 0 ? "ArrowRight" : "ArrowLeft")),
            );
          for (let n = 0; n < Math.abs(down); n += 1)
            lost.push(...(await pressLost(down > 0 ? "ArrowDown" : "ArrowUp")));
          seenAllAlong(`moving ${object.id} by the arrows`, lost);
          placed.set(object.id, { x: x + right * 8, y: y + down * 8 });
        };
        // Room below the fixture, so that a frame around one pair takes in only that pair, and the
        // view's centre is free for the next object (one on another's corner is shifted).
        const slots = {
          sticky: { x: 240, y: 548 },
          text: { x: 480, y: 548 },
          triangle: { x: 720, y: 548 },
          cylinder: { x: 960, y: 548 },
          rect: { x: 240, y: 740 },
          ellipse: { x: 480, y: 740 },
          rounded: { x: 720, y: 740 },
          diamond: { x: 960, y: 740 },
        };

        // Creation from the board menu at the view's centre: a sticky and a text.
        const made = {};
        for (const [key, entry, words] of [
          ["sticky", "board-add-sticky", "Keyboard sticky"],
          ["text", "board-add-text", "Keyboard text"],
        ]) {
          const before = await drawnIds(author);
          await menuRun(entry);
          await typeIn(key, words);
          made[key] = added(before, await drawnIds(author));
          check(`${tag}: the menu adds a ${key}`, Boolean(made[key]));
          const stored = byId(await settled(author, id, saves));
          await arrowTo(stored.get(made[key]), slots[key]);
          await rest();
        }

        /**
         * Enter with the creation tool `keys` picked: one new `type` is drawn, Select is back, and
         * a type with `words` opens for typing. The new object as saved (still selected) and the
         * view's centre at the time; null when none was made, which is recorded.
         */
        const enterPlaces = async (what, keys, type, words = null) => {
          const stored = byId(await settled(author, id, saves));
          const before = await drawnIds(author);
          const centre = await viewCentre(author);
          await press("Enter", `${keys}, Enter (${what})`);
          const drew = await holds(
            `${tag}: ${keys}, then Enter, places one object (${what})`,
            () =>
              expect
                .poll(async () => added(before, await drawnIds(author)))
                .not.toBeNull(),
          );
          if (!drew) {
            await rest();
            return null;
          }
          const drawnId = added(before, await drawnIds(author));
          await holds(`${tag}: ${what} hands back the Select tool`, () =>
            expect(toolButton(author, "select")).toHaveAttribute(
              "aria-pressed",
              "true",
            ),
          );
          if (words !== null) await typeIn(type, words);
          const now = byId(await settled(author, id, saves));
          const fresh = [...now.keys()].filter((one) => !stored.has(one));
          const object = now.get(drawnId);
          const saved = record(
            `${tag}: the saved board holds exactly that one more (${what})`,
            fresh.join() === drawnId &&
              object?.type === type &&
              (words === null || object[WORDS_FIELD[type]] === words),
            JSON.stringify(fresh.map((one) => now.get(one))),
          );
          return saved ? { object, centre, board: now } : null;
        };
        /** The saved box has the type's default size, centred on the view (to 2 board units). */
        const atCentre = (what, { object, centre }) => {
          const { x, y, w, h } = object.box;
          const size = DEFAULT_SIZE[object.type];
          return record(
            `${tag}: ${what} is saved at the view's centre, at its default size`,
            w === size.w &&
              h === size.h &&
              Math.abs(x + w / 2 - centre.x) <= 2 &&
              Math.abs(y + h / 2 - centre.y) <= 2,
            `${JSON.stringify(object.box)}, centre ${JSON.stringify(centre)}`,
          );
        };

        // The six shapes: the Shape menu (reached by Shift+Tab), then Enter on the canvas.
        for (const [kind, name] of Object.entries(WORDS.shapes)) {
          await pressUntil("Shift+Tab", onTool("shape"), "the Shape button");
          await author.keyboard.press("Enter");
          const item = author.getByRole("menuitemradio", { name, exact: true });
          await expect(item).toBeVisible();
          // The menu focuses a row a moment after it opens.
          await expect(
            author.locator('[role="menuitemradio"][data-highlighted]'),
          ).toHaveCount(1);
          await ringed(author, tag, "opening the Shape menu");
          for (let n = 0; n < 8; n += 1) {
            if ((await item.getAttribute("data-highlighted")) !== null) break;
            await menuDown(`ArrowDown towards ${name}`);
          }
          await author.keyboard.press("Enter");
          await verify(
            `${tag}: choosing ${name} gives focus back to the canvas`,
            () => expect(author.locator(EDITOR)).toBeFocused(),
          );
          await ringed(author, tag, `choosing ${name}`);
          const shape = await enterPlaces(name, "the Shape menu", "shape");
          if (!shape) continue;
          made[kind] = shape.object.id;
          record(
            `${tag}: the saved shape is the one chosen (${name})`,
            shape.object.shape === kind,
            shape.object.shape,
          );
          atCentre(name, shape);
          if (slots[kind]) await arrowTo(shape.object, slots[kind]);
          if (kind === "diamond") {
            // The new diamond is the one selected object: C, Enter starts a line at it.
            await press("C", "C with the diamond selected");
            const line = await enterPlaces(
              "a connector from the one selected object",
              "C",
              "connector",
            );
            if (line)
              record(
                `${tag}: with one object selected the saved line starts bound to it`,
                line.object.from?.object === made.diamond,
                JSON.stringify(line.object),
              );
          }
          await rest();
        }

        // Nothing selected: N, T, F and C, each then Enter.
        for (const [key, type, words] of [
          ["N", "sticky", "Sticky by N"],
          ["T", "text", "Text by T"],
          ["F", "frame", "Frame by F"],
        ]) {
          await press(key, `${key} with nothing selected`);
          const what = `a ${type} with nothing selected`;
          const one = await enterPlaces(what, key, type, words);
          if (one) atCentre(what, one);
          await rest();
        }
        await press("C", "C with nothing selected");
        const free = await enterPlaces("a free connector", "C", "connector");
        if (free) {
          const from = free.object.from?.point;
          const to = free.object.to?.point;
          record(
            `${tag}: with nothing selected the saved line is free at both ends, through the view's centre, at its default length`,
            Boolean(from && to) &&
              Math.abs(
                Math.hypot(to.x - from.x, to.y - from.y) -
                  DEFAULT_SIZE.connector.w,
              ) <= 0.1 &&
              Math.abs(from.y - free.centre.y) <= 2 &&
              Math.abs(to.y - free.centre.y) <= 2 &&
              Math.min(from.x, to.x) <= free.centre.x + 2 &&
              Math.max(from.x, to.x) >= free.centre.x - 2,
            `${JSON.stringify(free.object)}, centre ${JSON.stringify(free.centre)}`,
          );
        }
        await rest();

        // The Outline, opened from the bar: Shift+Enter picks two particular objects.
        const toggle = author.getByRole("button", {
          name: WORDS.outline,
          exact: true,
        });
        const region = author.getByRole("complementary", {
          name: WORDS.outline,
          exact: true,
        });
        await pressUntil(
          "Shift+Tab",
          () => focused(toggle),
          "the Outline toggle",
        );
        await press("Enter", "opening the Outline");
        await verify(`${tag}: Enter on the toggle opens the Outline`, () =>
          expect(region).toBeVisible(),
        );
        await pressUntil("Tab", onCanvas, "the canvas from the toggle");
        const entry = (one) =>
          region.locator(`li[data-outline-id="${one}"] > button`);
        /** The IDs the Outline shows as selected. */
        const current = () =>
          region
            .locator('button[aria-current="true"]')
            .evaluateAll((nodes) =>
              nodes.map((n) => n.parentElement.dataset.outlineId),
            );
        /** Tab or Shift+Tab, whichever leads there, to the entry of `one`; then Shift+Enter. */
        const shiftEnter = async (one, adds) => {
          const target = entry(one);
          const lost = [];
          for (let n = 0; n < 60 && !(await focused(target)); n += 1) {
            const ahead = await target.evaluate(
              (node) =>
                (document.activeElement.compareDocumentPosition(node) &
                  Node.DOCUMENT_POSITION_FOLLOWING) !==
                0,
            );
            lost.push(...(await pressLost(ahead ? "Tab" : "Shift+Tab")));
          }
          check(
            `${tag}: Tab reaches the Outline entry of ${one}`,
            await focused(target),
          );
          seenAllAlong(`Tab to the Outline entry of ${one}`, lost);
          const before = await current();
          await press("Shift+Enter", `Shift+Enter on the entry of ${one}`);
          const wanted = adds
            ? [...before, one]
            : before.filter((was) => was !== one);
          return holds(
            `${tag}: Shift+Enter on the entry of ${one} ${adds ? "adds it to" : "takes it out of"} the selection, and focus stays there`,
            async () => {
              await expect
                .poll(async () => (await current()).sort().join())
                .toBe(wanted.sort().join());
              await expect(target).toBeFocused();
            },
          );
        };
        /**
         * From the canvas: Tab past its last object into the Outline, Shift+Enter on each of
         * `ids` in that order, Escape back to the canvas, where exactly they are selected.
         */
        const pickInOutline = async (what, ids) => {
          const ready = record(
            `${tag}: there are two objects to pick (${what})`,
            ids.every(Boolean),
            JSON.stringify(ids),
          );
          if (!ready) return false;
          await pressUntil(
            "Tab",
            () =>
              region.evaluate((node) => node.contains(document.activeElement)),
            "the Outline",
          );
          // Tab left the canvas with its last object selected: Shift+Enter takes that out.
          let picked = true;
          for (const one of await current())
            picked = picked && (await shiftEnter(one, false));
          for (const one of ids)
            picked = picked && (await shiftEnter(one, true));
          if (!(await onCanvas())) await press("Escape", "leaving the Outline");
          await verify(`${tag}: focus is back on the canvas (${what})`, () =>
            expect(author.locator(EDITOR)).toBeFocused(),
          );
          if (picked)
            picked = await holds(
              `${tag}: the canvas keeps exactly the two picked (${what})`,
              async () => {
                await expect(author.locator(SELECTION)).toHaveAttribute(
                  "data-count",
                  "2",
                );
                expect((await current()).sort()).toEqual([...ids].sort());
              },
            );
          if (!picked) await rest();
          return picked;
        };

        // Connect: the ellipse is picked first though the rectangle comes first on the board, so
        // the line's direction shows the order of selection.
        if (await pickInOutline("connect", [made.ellipse, made.rect])) {
          await press("C", "C with two objects selected");
          const line = await enterPlaces(
            "a connector between the two selected objects",
            "C",
            "connector",
          );
          if (line)
            record(
              `${tag}: the saved line runs from the first selected to the second, bound at both ends`,
              line.object.from?.object === made.ellipse &&
                line.object.to?.object === made.rect,
              JSON.stringify(line.object),
            );
          await rest();
        }
        // Frame: around the triangle and the cylinder.
        if (await pickInOutline("frame", [made.triangle, made.cylinder])) {
          await press("F", "F with two objects selected");
          const frame = await enterPlaces(
            "a frame around the selection",
            "F",
            "frame",
            "Keyboard frame",
          );
          if (frame) {
            const { box, members = [] } = frame.object;
            const pair = [made.triangle, made.cylinder];
            record(
              `${tag}: the saved frame goes around the selection and takes in exactly it`,
              [...members].sort().join() === [...pair].sort().join() &&
                pair.every((one) => {
                  const inner = frame.board.get(one).box;
                  return (
                    inner.x >= box.x &&
                    inner.y >= box.y &&
                    inner.x + inner.w <= box.x + box.w &&
                    inner.y + inner.h <= box.y + box.h
                  );
                }),
              JSON.stringify(frame.object),
            );
          }
          await rest();
        }
        // Group: the sticky and the text.
        if (await pickInOutline("group", [made.sticky, made.text])) {
          await press("ControlOrMeta+G", "Mod+G with two objects selected");
          await holds(`${tag}: Mod+G makes the two picked one group`, () =>
            expect(author.locator(SELECTION)).toHaveAttribute(
              "data-count",
              "1",
            ),
          );
          await rest();
        }

        /** Tab to object `target` (Enter opens its text to tell which one it is); the field stays open. */
        const tabToText = async (target) => {
          await press("Escape", `Escape before Tab to ${target}`);
          for (let n = 0; n < 40; n += 1) {
            await press("Tab", `Tab towards ${target}`);
            await press("Enter", `Enter towards ${target}`);
            const field = author.locator(FIELD);
            if (await field.count()) {
              if ((await field.getAttribute("data-object")) === target) return;
              await press("Escape", `Escape towards ${target}`);
            }
          }
          throw new Error(`Tab never reached ${target}`);
        };
        // Name a frame and edit a sticky's text: Tab, Enter or F2, type, Escape.
        await tabToText("f-ingest");
        await typeIn("frame title", "Ingest path, renamed");
        await tabToText("n1");
        await press("Escape", "Escape from the sticky's text");
        await press("F2", "F2 on the sticky");
        await typeIn("sticky", "Latency budget is 150 ms");
        // Move by arrows, resize by Mod+arrows.
        const n1Before = byId(SMALL).get("n1").box;
        await press("ArrowRight", "ArrowRight");
        await press("Shift+ArrowDown", "Shift+ArrowDown");
        await press("ControlOrMeta+ArrowRight", "Mod+ArrowRight");
        // Z-order: each key changes n1's place, to exactly the order expected.
        let was = objectsOf(await settled(author, id, saves));
        const orders = [was.map((o) => o.id).join()];
        for (const [key, name, to] of [
          ["]", "]", "forward"],
          ["ControlOrMeta+]", "Mod+]", "front"],
          ["[", "[", "backward"],
          ["ControlOrMeta+[", "Mod+[", "back"],
        ]) {
          const wanted = reordered(was, "n1", to).join();
          await press(key, name);
          was = objectsOf(await settled(author, id, saves));
          const now = was.map((o) => o.id).join();
          record(
            `${tag}: ${name} moves n1 ${to} in the saved order, and nothing else`,
            now !== orders.at(-1) && now === wanted,
            `before ${orders.at(-1)}; after ${now}; expected ${wanted}`,
          );
          orders.push(now);
        }
        for (const [key, name, says, order] of [
          ["ControlOrMeta+Z", "Mod+Z", "Undid", orders.at(-2)],
          ["ControlOrMeta+Shift+Z", "Mod+Shift+Z", "Redid", orders.at(-1)],
        ]) {
          await press(key, name);
          await verify(`${tag}: ${name} says "${says}: Send to back"`, () =>
            expect(author.locator(STATUS)).toHaveText(`${says}: Send to back`),
          );
          const now = objectsOf(await settled(author, id, saves))
            .map((o) => o.id)
            .join();
          record(
            `${tag}: ${name} saves the order from ${says === "Undid" ? "before" : "after"} Mod+[`,
            now === order,
            `${now}; expected ${order}`,
          );
        }
        // Select all, then Mod+G: one group around every unit; Mod+Z takes exactly that back.
        await rest();
        const ungrouped = await settled(author, id, saves);
        await press("ControlOrMeta+A", "Mod+A");
        await press("ControlOrMeta+G", "Mod+G");
        await verify(`${tag}: Mod+G groups the selection into one`, () =>
          expect(author.locator(SELECTION)).toHaveAttribute("data-count", "1"),
        );
        const together = objectsOf(await settled(author, id, saves));
        const alone = objectsOf(ungrouped);
        const wanted = selectAllIds(ungrouped);
        // Also without the app's rule: nothing on this board is locked, so select-all takes every
        // object that is not a group's member.
        const inGroups = new Set(
          alone.flatMap((o) => (o.type === "group" ? o.members : [])),
        );
        const loose = alone.filter((o) => !inGroups.has(o.id)).map((o) => o.id);
        check(
          `${tag}: select-all takes every object outside a group`,
          [...wanted].sort().join() === loose.sort().join(),
          `${wanted.join()}; expected ${loose.join()}`,
        );
        const whole = together.filter(
          (o) => o.type === "group" && !alone.some((was) => was.id === o.id),
        );
        check(
          `${tag}: Mod+A, then Mod+G, saved one group of exactly what select-all takes`,
          whole.length === 1 &&
            wanted.length > 1 &&
            [...whole[0].members].sort().join() === [...wanted].sort().join(),
          `${JSON.stringify(whole)}; expected ${wanted.join()}`,
        );
        await press("ControlOrMeta+Z", "Mod+Z after Mod+G");
        await shot(author, `whiteboard-edit-keyboard-${dark}`);

        const edited = await settled(author, id, saves);
        check(
          `${tag}: Mod+Z takes back that group and nothing else`,
          edited === ungrouped,
        );
        const objects = objectsOf(edited);
        const of = byId(edited);
        check(
          `${tag}: the stored board holds the keyboard's edits`,
          of.get("f-ingest")?.title === "Ingest path, renamed" &&
            of.get("n1")?.text === "Latency budget is 150 ms" &&
            of.get(made.sticky)?.text === "Keyboard sticky" &&
            of.get(made.text)?.text === "Keyboard text",
          JSON.stringify([of.get("f-ingest")?.title, of.get("n1")?.text]),
        );
        const box = of.get("n1")?.box;
        check(
          `${tag}: n1 moved by 8 right and 1 down, and grew by 8 to the right`,
          box?.x === n1Before.x + 8 &&
            box?.y === n1Before.y + 1 &&
            box?.w === n1Before.w + 8 &&
            box?.h === n1Before.h,
          JSON.stringify(box),
        );
        record(
          `${tag}: the only group saved is the sticky and the text, grouped by keyboard`,
          objects
            .filter((o) => o.type === "group")
            .map((o) => [...o.members].sort().join())
            .join(" and ") === [made.sticky, made.text].sort().join(),
          JSON.stringify(objects.filter((o) => o.type === "group")),
        );
        check(
          `${tag}: every object moved by the arrows is saved where they took it`,
          [...placed].every(([one, at]) => {
            const now = of.get(one)?.box;
            return (
              Math.abs(now?.x - at.x) <= 0.1 && Math.abs(now?.y - at.y) <= 0.1
            );
          }),
          JSON.stringify([...placed].map(([one]) => [one, of.get(one)?.box])),
        );
        // Read before the reload, which clears it.
        await noPointer("before the reload");
        const drawingBefore = await drawn(author);
        await author.reload({ waitUntil: "domcontentloaded" });
        await openEditor(author, id, byKeys);
        await ringed(author, tag, "Enter on Edit after the reload");
        await inTheme(author, `${tag}, after a reload`, dark);
        const { yaml } = await headOf(author, id);
        check(
          `${tag}: after a reload the board equals the edited one`,
          yaml === edited,
        );
        await verify(
          `${tag}: after a reload it draws the same objects`,
          async () =>
            expect([...(await drawnIds(author))].sort()).toEqual(
              objects
                .filter((o) => o.type !== "group")
                .map((o) => o.id)
                .sort(),
            ),
        );
        await verify(
          `${tag}: after a reload every object is drawn where it was, at its size`,
          () =>
            expect
              .poll(async () =>
                drawingChanges(drawingBefore, await drawn(author)),
              )
              .toEqual([]),
        );

        // The Outline on the reloaded board, as E3 uses it by pointer.
        await pressUntil("Tab", onCanvas, "the canvas after the reload");
        await pressUntil(
          "Shift+Tab",
          () => focused(toggle),
          "the Outline toggle after the reload",
        );
        await press("Enter", "opening the Outline after the reload");
        await outlineListsTheBoard(author, tag, edited);
        await pressUntil("Tab", onCanvas, "the canvas from the toggle");
        // Zooming in about the centre leaves n2 outside the view.
        for (let n = 0; n < 16 && !(await offScreen(author, "n2")); n += 1) {
          await press("ControlOrMeta+=", "Mod+=");
          await author.waitForTimeout(400);
        }
        await pressUntil(
          "Tab",
          () =>
            region.evaluate((node) => node.contains(document.activeElement)),
          "the Outline after the reload",
        );
        await pressUntil(
          "Tab",
          () => focused(entry("n2")),
          "the entry of n2",
          60,
        );
        check(
          `${tag}: n2 is off screen while its entry has focus`,
          await offScreen(author, "n2"),
        );
        await author.keyboard.press("Enter");
        await n2IsChosen(author, tag);
        await ringed(author, tag, "Enter on the entry of n2");
        await shot(author, `whiteboard-outline-keyboard-${dark}`);
        await noPointer("after the reload");
      } finally {
        saves.stop();
      }
    });

    // ── E6: twelve commands, twelve undos, twelve redos, reload ─────────────────────────────
    await part("E6", author, async () => {
      await wearTheme(author, origin, light);
      const id = await board("E6");
      const tag = `${who} (E6)`;
      const saves = watchSaves(author, id);
      try {
        await openEditor(author, id);
        await inTheme(author, tag, light);
        await author.mouse.click(
          ...(await bodyBox(author, "n1").then((b) => [
            b.x + b.width / 2,
            b.y + b.height / 2,
          ])),
        );
        const commands = [
          ["ArrowRight", "Move 1 object"],
          ["ArrowRight", "Move 1 object"],
          ["ArrowRight", "Move 1 object"],
          ["ArrowDown", "Move 1 object"],
          ["ArrowDown", "Move 1 object"],
          ["Shift+ArrowLeft", "Move 1 object"],
          ["ControlOrMeta+ArrowRight", "Resize 1 object"],
          ["]", "Bring forward"],
          ["ControlOrMeta+[", "Send to back"],
          ["text", "Edit text"],
          ["ControlOrMeta+D", "Duplicate 1 object"],
          ["Delete", "Delete 1 object"],
        ];
        for (const [key] of commands) {
          if (key === "text") {
            await author.keyboard.press("Enter");
            await expect(author.locator(FIELD)).toBeFocused();
            await author.keyboard.press("ControlOrMeta+A");
            await author.keyboard.type("Twelve steps");
            await author.keyboard.press("Escape");
            await expect(author.locator(FIELD)).toHaveCount(0);
          } else await author.keyboard.press(key);
        }
        const edited = await settled(author, id, saves);
        check(
          `${tag}: twelve commands change the board`,
          edited !== SMALL && byId(edited).get("n1")?.text === "Twelve steps",
        );
        const status = author.locator(STATUS);
        for (const [, label] of [...commands].reverse()) {
          await author.keyboard.press("ControlOrMeta+Z");
          await verify(`${tag}: one undo undoes "${label}"`, () =>
            expect(status).toHaveText(`Undid: ${label}`),
          );
        }
        await author.keyboard.press("ControlOrMeta+Z");
        await verify(`${tag}: a thirteenth undo has nothing left`, () =>
          expect(status).toHaveText(WORDS.nothingToUndo),
        );
        const undone = await settled(author, id, saves);
        check(
          `${tag}: after twelve undos the source equals the start byte for byte`,
          undone === SMALL,
        );
        for (const [, label] of commands) {
          await author.keyboard.press("ControlOrMeta+Shift+Z");
          await verify(`${tag}: one redo redoes "${label}"`, () =>
            expect(status).toHaveText(`Redid: ${label}`),
          );
        }
        await author.keyboard.press("ControlOrMeta+Shift+Z");
        await verify(`${tag}: a thirteenth redo has nothing left`, () =>
          expect(status).toHaveText(WORDS.nothingToRedo),
        );
        const redone = await settled(author, id, saves);
        check(
          `${tag}: after twelve redos the source equals the edited state`,
          redone === edited,
        );
        await author.reload({ waitUntil: "domcontentloaded" });
        await openEditor(author, id, async (edit) => {
          await zoomControlWorks(author, `${tag}, reading`);
          await edit.click();
        });
        await inTheme(author, `${tag}, after a reload`, light);
        await zoomControlWorks(author, `${tag}, editing`);
        await verify(`${tag}: a click on the zoom control keeps the keys`, () =>
          expect(author.locator(EDITOR)).toBeFocused(),
        );
        check(
          `${tag}: after a reload the board equals the edited state`,
          (await headOf(author, id)).yaml === edited,
        );
        // Delete, save, undo, save: `settled` fails on a refused save.
        const gone = await bodyBox(author, "n1");
        await author.mouse.click(
          gone.x + gone.width / 2,
          gone.y + gone.height / 2,
        );
        await author.keyboard.press("Delete");
        const without = await settled(author, id, saves);
        check(
          `${tag}: the delete of n1 is saved`,
          !byId(without).has("n1") && without !== edited,
        );
        await author.keyboard.press("ControlOrMeta+Z");
        await verify(`${tag}: the saved delete is undone`, () =>
          expect(status).toHaveText("Undid: Delete 1 object"),
        );
        const returned = await settled(author, id, saves);
        check(
          `${tag}: the undo of a saved delete is saved, n1 under its ID`,
          returned === edited,
        );
        // The bar's buttons step the same history, and each says when it has nothing to do.
        const historyButton = (name) =>
          toolRow(author).getByRole("button", { name, exact: true });
        const undo = historyButton(WORDS.undo);
        const redo = historyButton(WORDS.redo);
        await verify(`${tag}: after that undo only Redo is on`, async () => {
          await expect(undo).toHaveAttribute("aria-disabled", "true");
          await expect(redo).toHaveAttribute("aria-disabled", "false");
        });
        await redo.click();
        await verify(`${tag}: the Redo button deletes n1 again`, async () => {
          await expect(status).toHaveText("Redid: Delete 1 object");
          expect(await drawnIds(author)).not.toContain("n1");
          await expect(redo).toHaveAttribute("aria-disabled", "true");
          await expect(author.locator(EDITOR)).toBeFocused();
        });
        await undo.click();
        await verify(`${tag}: the Undo button brings n1 back`, async () => {
          await expect(status).toHaveText("Undid: Delete 1 object");
          expect(await drawnIds(author)).toContain("n1");
          await expect(undo).toHaveAttribute("aria-disabled", "true");
        });
        check(
          `${tag}: after both buttons the saved board is the edited one`,
          (await settled(author, id, saves)) === edited,
        );
      } finally {
        saves.stop();
      }
    });

    // ── E16: reduced motion; create, delete, open menus ─────────────────────────────────────
    await part("E16", author, async () => {
      await wearTheme(author, origin, light);
      const tag = `${who} (E16, reduced motion)`;
      try {
        const id = await board("E16");
        await openEditor(author, id);
        await inTheme(author, tag, light);
        /**
         * Runs `action` and returns each duration over 1 ms seen on the canvas and the board's
         * menus, declared or running, read in every frame until 150 ms after it.
         */
        const motionDuring = async (action) => {
          await author.evaluate(watchMotion, [EDITOR, MENU, '[role="menu"]']);
          await action();
          await author.waitForTimeout(150);
          return author.evaluate(() => window.__walkMotion.stop());
        };
        /** The four actions; `seen(step, durations)` judges each. */
        const fourActions = async (label, seen) => {
          const before = await drawnIds(author);
          await toolButton(author, "sticky").click();
          const empty = await emptyPoint(author);
          await seen(
            "creating a sticky",
            await motionDuring(() => author.mouse.click(empty.x, empty.y)),
          );
          await author.keyboard.press("Escape");
          const sticky = added(before, await drawnIds(author));
          check(`${label}: the sticky is made`, Boolean(sticky));
          await seen(
            "deleting it",
            await motionDuring(async () => {
              await author.keyboard.press("Delete");
              await expect(
                author.locator(`${EDITOR} g[data-object="${sticky}"]`),
              ).toHaveCount(0);
            }),
          );
          const n2 = await bodyBox(author, "n2");
          await seen(
            "opening the board menu",
            await motionDuring(async () => {
              await author.mouse.click(
                n2.x + n2.width / 2,
                n2.y + n2.height / 2,
                { button: "right" },
              );
              await expect(author.locator(MENU)).toBeVisible();
            }),
          );
          await author.keyboard.press("Escape");
          await expect(author.locator(MENU)).toHaveCount(0);
          const rect = author.locator('[data-shape="rect"]');
          await seen(
            "opening the Shape menu",
            await motionDuring(async () => {
              await toolButton(author, "shape").click();
              await expect(rect).toBeVisible();
            }),
          );
          await author.keyboard.press("Escape");
          await expect(rect).toHaveCount(0);
        };
        // First with motion allowed: the probe has to see the new sticky fade in, or its silence
        // under reduced motion would prove nothing. What it sees of the rest is only printed.
        await author.emulateMedia({ reducedMotion: "no-preference" });
        const allowed = `${who} (E16, motion allowed)`;
        await fourActions(allowed, (step, durations) => {
          const seen = durations.slice(0, 6).join("; ") || "nothing";
          if (step === "creating a sticky")
            record(
              `${allowed}: the probe sees motion over 1 ms while ${step}`,
              durations.some((one) => one.includes(" running ")),
              seen,
            );
          else console.log(`  motion allowed, ${step}: ${seen}`);
        });
        await author.keyboard.press("Escape");
        await author.emulateMedia({ reducedMotion: "reduce" });
        await fourActions(tag, (step, durations) =>
          record(
            `${tag}: no transition or animation over 1 ms while ${step}`,
            durations.length === 0,
            durations.slice(0, 6).join("; "),
          ),
        );
      } finally {
        await author.emulateMedia({ reducedMotion: null });
      }
    });

    // ── E5: touch, 1024x768; ten of each gesture ────────────────────────────────────────────
    await part("E5", author, async () => {
      await wearTheme(author, origin, light);
      const id = await board("E5");
      const tag = `${who} (E5, touch ${TABLET.width}x${TABLET.height})`;
      const context = await author
        .context()
        .browser()
        .newContext({
          viewport: TABLET,
          hasTouch: true,
          storageState: await author.context().storageState(),
        });
      // A sidebar left open by an earlier step would shrink the board under the handle check.
      await context.clearCookies({ name: "sidebar_state" });
      const page = await context.newPage();
      page.on("pageerror", onError);
      const saves = watchSaves(page, id);
      try {
        await openEditor(page, id, "tap");
        await verify(`${tag}: the page wears ${light}`, () =>
          expect(page.locator("html")).toHaveAttribute("data-theme", light),
        );
        const cdp = await context.newCDPSession(page);
        const touch = (type, points) =>
          cdp.send("Input.dispatchTouchEvent", {
            type,
            touchPoints: points.map(([x, y], n) => ({ x, y, id: n + 1 })),
          });
        /** Fingers from `from` to `to` (one list of points each) in eight moves. */
        const gesture = async (from, to, hold = 0) => {
          await touch("touchStart", from);
          if (hold) await page.waitForTimeout(hold);
          for (let n = 1; n <= 8; n += 1) {
            await touch(
              "touchMove",
              from.map(([x, y], i) => [
                x + ((to[i][0] - x) * n) / 8,
                y + ((to[i][1] - y) * n) / 8,
              ]),
            );
            await page.waitForTimeout(16);
          }
          await touch("touchEnd", []);
          await page.waitForTimeout(60);
        };
        const centreOf = async (sticky) => {
          const b = await bodyBox(page, sticky);
          return [
            Math.round(b.x + b.width / 2),
            Math.round(b.y + b.height / 2),
          ];
        };
        const menu = page.locator(MENU);
        const state = async () => ({
          camera: await camera(page),
          drawn: await drawn(page),
          count: await page.locator(SELECTION).getAttribute("data-count"),
          menu: await menu.count(),
        });
        const box = await canvasBox(page);
        const mid = [
          Math.round(box.x + box.width / 2),
          Math.round(box.y + box.height / 2),
        ];

        for (let n = 1; n <= 10; n += 1) {
          // Tap: n1 and n2 in turn; only the selection changes.
          const target = n % 2 ? "n1" : "n2";
          const before = await state();
          const at = await centreOf(target);
          await touch("touchStart", [at]);
          await touch("touchEnd", []);
          await page.waitForTimeout(60);
          const after = await state();
          record(
            `${tag}: tap ${n} selects ${target} and does nothing else`,
            near(await selectionBox(page), await bodyBox(page, target)) &&
              after.count === "1" &&
              JSON.stringify(after.camera) === JSON.stringify(before.camera) &&
              drawingChanges(before.drawn, after.drawn).length === 0 &&
              after.menu === 0,
          );
        }
        await toolsFitTheBar(page, tag);
        const targets = await page.evaluate(handleTargets, SELECTION);
        record(
          `${tag}: each of n2's eight resize handles takes a finger on 44 px or more each way`,
          targets.length === 8 &&
            targets.every(({ w, h }) => w >= 44 && h >= 44),
          targets.map(({ handle, w, h }) => `${handle} ${w}x${h}`).join(", "),
        );
        const n2X = () =>
          page
            .locator(`${EDITOR} g[data-object="n2"] rect`)
            .first()
            .getAttribute("x")
            .then(Number);
        // Snap lands a drag on the grid (the precision walk's subject). Off, with a tap, the note
        // follows the finger exactly.
        const snap = page.locator('[data-slot="whiteboard-zoom-snap"]');
        await snap.tap();
        await verify(`${tag}: a tap on Snap turns it off`, () =>
          expect(snap).toHaveAttribute("aria-pressed", "false"),
        );
        const n2Start = await n2X();
        for (let n = 1; n <= 10; n += 1) {
          // Drag: n2 right by 64 px, then left by 60; only n2 moves. The ten do not cancel out:
          // a board back at its start text has nothing to save.
          const before = await state();
          const rect = page
            .locator(`${EDITOR} g[data-object="n2"] rect`)
            .first();
          const x0 = Number(await rect.getAttribute("x"));
          const at = await centreOf("n2");
          const dx = n % 2 ? 64 : -60;
          await gesture([at], [[at[0] + dx, at[1]]]);
          await expect
            .poll(() => rect.getAttribute("x").then(Number))
            .not.toBe(x0);
          const after = await state();
          const moved = Number(await rect.getAttribute("x")) - x0;
          record(
            `${tag}: drag ${n} moves n2 by ${dx} px and nothing else`,
            Math.abs(moved * before.camera.k - dx) <= 2 &&
              JSON.stringify(after.camera) === JSON.stringify(before.camera) &&
              drawingChanges(before.drawn, after.drawn, "n2").length === 0 &&
              after.menu === 0,
            `${moved} units at ${before.camera.k}`,
          );
        }
        const movedText = await settled(page, id, saves);
        const savesAfterDrags = saves.sent.length;
        const n2Moved = (await n2X()) - n2Start;
        const n2Stored =
          byId(movedText).get("n2").box.x - byId(SMALL).get("n2").box.x;
        check(
          `${tag}: the drags are saved, n2 stored where it is drawn`,
          savesAfterDrags > 0 &&
            n2Stored > 0 &&
            Math.abs(n2Stored - n2Moved) <= 0.01,
          `${savesAfterDrags} saves; stored ${n2Stored}, drawn ${n2Moved}`,
        );
        for (let n = 1; n <= 10; n += 1) {
          // Pinch: out, then in; only the scale (and the translation it implies) changes.
          const before = await state();
          const out = n % 2 === 1;
          const inner = [
            [mid[0] - 40, mid[1]],
            [mid[0] + 40, mid[1]],
          ];
          const outer = [
            [mid[0] - 100, mid[1]],
            [mid[0] + 100, mid[1]],
          ];
          await gesture(out ? inner : outer, out ? outer : inner);
          const after = await state();
          record(
            `${tag}: pinch ${n} zooms ${out ? "in" : "out"} and does nothing else`,
            (out
              ? after.camera.k > before.camera.k
              : after.camera.k < before.camera.k) &&
              drawingChanges(before.drawn, after.drawn).length === 0 &&
              after.count === before.count &&
              after.menu === 0,
            `${before.camera.k} to ${after.camera.k}; ${drawingChanges(before.drawn, after.drawn).join(" | ").slice(0, 300) || "drawn the same"}`,
          );
        }
        for (let n = 1; n <= 10; n += 1) {
          // Two-finger pan: both fingers 60 px right and 30 down, then back.
          const before = await state();
          const sign = n % 2 ? 1 : -1;
          const from = [
            [mid[0] - 40, mid[1]],
            [mid[0] + 40, mid[1]],
          ];
          await gesture(
            from,
            from.map(([x, y]) => [x + 60 * sign, y + 30 * sign]),
          );
          const after = await state();
          record(
            `${tag}: two-finger pan ${n} pans and does nothing else`,
            Math.abs(after.camera.x - before.camera.x - 60 * sign) <= 1 &&
              Math.abs(after.camera.y - before.camera.y - 30 * sign) <= 1 &&
              Math.abs(after.camera.k - before.camera.k) < 0.001 &&
              drawingChanges(before.drawn, after.drawn).length === 0 &&
              after.count === before.count &&
              after.menu === 0,
            JSON.stringify([before.camera, after.camera]),
          );
        }
        for (let n = 1; n <= 10; n += 1) {
          // Long-press: 700 ms on n2 opens its menu; nothing else changes.
          const before = await state();
          const at = await centreOf("n2");
          await touch("touchStart", [at]);
          await page.waitForTimeout(700);
          await touch("touchEnd", []);
          await verify(
            `${tag}: long-press ${n} opens the board menu`,
            async () => {
              await expect(menu).toBeVisible();
              expect(await menuHeader(page)).toBe("Who owns retries?");
            },
          );
          const after = await state();
          record(
            `${tag}: long-press ${n} does nothing else`,
            JSON.stringify(after.camera) === JSON.stringify(before.camera) &&
              drawingChanges(before.drawn, after.drawn).length === 0,
          );
          if (n === 1) await shot(page, "whiteboard-touch-menu");
          await page.keyboard.press("Escape");
          await expect(menu).toHaveCount(0);
        }
        await page.waitForTimeout(1200);
        check(
          `${tag}: taps, pinches, pans and long-presses save nothing`,
          saves.sent.length === savesAfterDrags,
          `${saves.sent.length - savesAfterDrags} saves`,
        );
      } catch (error) {
        // The touch page, before its context closes.
        await shot(page, "whiteboard-edit-failed-touch-page").catch(() => {});
        throw error;
      } finally {
        saves.stop();
        await context.close();
      }
    });

    for (const failure of failures) console.log(`FAILED PART ${failure}`);
    check(
      `${who}: every part of the edit walk passed`,
      failures.length === 0,
      failures.join(" | "),
    );
    check(`${who}: no page error`, errors.length === 0, errors.join(" | "));
  } finally {
    author.off("pageerror", onError);
    await author.emulateMedia({ reducedMotion: null }).catch(() => {});
    await restoreTheme(author, kept);
  }

  /**
   * E5, the bar at the touch size: every tool, the "Drag to select" toggle, Image, Paste, Undo,
   * Redo and the bar's other controls lie inside the bar and the window, 44 px tools and Outline button, the
   * three slots side by side, the breadcrumb inside its own width, nothing over a tool and nothing to scroll. The zoom control's buttons
   * are 44 px, inside the canvas.
   */
  async function toolsFitTheBar(page, tag) {
    for (const name of [
      ...Object.values(WORDS.tools),
      WORDS.touchMarquee,
      WORDS.touchImage,
      WORDS.touchPaste,
      WORDS.undo,
      WORDS.redo,
    ])
      await verify(`${tag}: the bar shows ${name}`, () =>
        expect(
          toolRow(page).getByRole("button", { name, exact: true }),
        ).toBeVisible(),
      );
    const bar = page.locator("header[data-asset-bar]").filter({
      has: page.getByRole("group", { name: WORDS.toolbar, exact: true }),
    });
    const wrong = await bar.evaluate((header, toolbar) => {
      const out = [];
      const outer = header.getBoundingClientRect();
      const label = (el) =>
        el.getAttribute("aria-label") || el.textContent.trim().slice(0, 30);
      const row = header.querySelector(
        `[role="group"][aria-label="${toolbar}"]`,
      );
      const tools = [...row.querySelectorAll("button")];
      for (const el of header.querySelectorAll("button, a[href]")) {
        const r = el.getBoundingClientRect();
        // Kept for screen readers only, or folded away; a tool is never either.
        if (!tools.includes(el) && (r.width <= 1 || r.height <= 1)) continue;
        if (
          r.left < Math.max(0, outer.left) - 0.5 ||
          r.right > Math.min(window.innerWidth, outer.right) + 0.5 ||
          r.top < outer.top - 0.5 ||
          r.bottom > outer.bottom + 0.5
        )
          out.push(`${label(el)} leaves the bar`);
        if (!tools.includes(el)) continue;
        if (r.width < 44 || r.height < 44)
          out.push(`${label(el)} is ${r.width}x${r.height}`);
        for (const at of [0.1, 0.5, 0.9]) {
          const hit = document.elementFromPoint(
            r.left + r.width * at,
            r.top + r.height / 2,
          );
          if (!el.contains(hit)) out.push(`${label(el)} is covered at ${at}`);
        }
      }
      const slotOf = (slot) => header.querySelector(`[data-slot="${slot}"]`);
      const slots = [
        "diagram-toolbar-location",
        "diagram-view-controls",
        "diagram-toolbar-actions",
      ].map((slot) => [slot, slotOf(slot).getBoundingClientRect()]);
      for (let n = 1; n < slots.length; n += 1)
        if (slots[n - 1][1].right > slots[n][1].left + 0.5)
          out.push(`${slots[n - 1][0]} runs into ${slots[n][0]}`);
      // The breadcrumb shortens its text; none of it runs on under the marks beside it.
      const nav = slotOf("diagram-toolbar-location").querySelector("nav");
      const end = nav.getBoundingClientRect().right;
      for (const el of nav.querySelectorAll("*"))
        if (
          !el.closest("[data-crumb-hidden]") &&
          el.getBoundingClientRect().right > end + 0.5
        )
          out.push(`"${label(el)}" runs out of the breadcrumb`);
      for (const [what, el] of [
        ["bar", header],
        ["page", document.documentElement],
      ])
        if (el.scrollWidth > el.clientWidth)
          out.push(`the ${what} is ${el.scrollWidth} in ${el.clientWidth}`);
      return out;
    }, WORDS.toolbar);
    wrong.push(
      ...(await page.evaluate((editor) => {
        const board = document.querySelector(editor).getBoundingClientRect();
        const zoom = [
          ...document.querySelectorAll('[data-slot="whiteboard-zoom"] button'),
        ];
        const outline = document.querySelector(
          '[data-slot="whiteboard-outline-toggle"]',
        );
        // Snap, Fit, zoom out, the scale and zoom in.
        const out = zoom.length === 5 ? [] : [`${zoom.length} zoom buttons`];
        for (const el of [...zoom, outline]) {
          const r = el.getBoundingClientRect();
          const name = el.getAttribute("aria-label");
          if (r.width < 44 || r.height < 44)
            out.push(`${name} is ${r.width}x${r.height}`);
          if (
            el !== outline &&
            (r.left < board.left ||
              r.right > board.right ||
              r.bottom > board.bottom)
          )
            out.push(`${name} leaves the canvas`);
        }
        return out;
      }, EDITOR)),
    );
    await shot(page, "whiteboard-touch-bar");
    record(
      `${tag}: the board's tools fit the bar without overflow`,
      wrong.length === 0,
      wrong.join("; "),
    );
  }

  /** Object `id` lies wholly inside the canvas; or wholly outside it. */
  async function inView(page, id) {
    const [b, box] = await Promise.all([bodyBox(page, id), canvasBox(page)]);
    return (
      b.x >= box.x &&
      b.y >= box.y &&
      b.x + b.width <= box.x + box.width &&
      b.y + b.height <= box.y + box.height
    );
  }
  async function offScreen(page, id) {
    const [b, box] = await Promise.all([bodyBox(page, id), canvasBox(page)]);
    return (
      b.x >= box.x + box.width ||
      b.y >= box.y + box.height ||
      b.x + b.width <= box.x ||
      b.y + b.height <= box.y
    );
  }

  /** The open Outline lists every object of `edited` once, by its name, under its frame or group. */
  async function outlineListsTheBoard(page, tag, edited) {
    const region = page.getByRole("complementary", {
      name: WORDS.outline,
      exact: true,
    });
    const items = region.getByRole("listitem");
    const objects = objectsOf(edited);
    const named = (pairs) => pairs.map(([id, name]) => `${id}: ${name}`).sort();
    await verify(
      `${tag}: the outline lists every object once, by its name`,
      async () => {
        await expect(region).toBeVisible();
        await expect(items).toHaveCount(objects.length);
        const listed = await items.evaluateAll((nodes) =>
          nodes.map((n) => [
            n.dataset.outlineId,
            n.querySelector(":scope > button")?.textContent ?? null,
          ]),
        );
        expect(named(listed)).toEqual(
          named(objects.map((o) => [o.id, outlineName(o)])),
        );
      },
      `${objects.length} objects`,
    );
    const parents = await items.evaluateAll((nodes) =>
      Object.fromEntries(
        nodes.map((n) => [
          n.dataset.outlineId,
          n.parentElement.closest("[data-outline-id]")?.dataset.outlineId ??
            null,
        ]),
      ),
    );
    await verify(`${tag}: each object sits under its frame or group`, () =>
      expect(parents).toEqual(outlineParents(objects)),
    );
  }

  /** The sticky n2, just chosen in the Outline, is selected and in view, and the canvas has focus. */
  async function n2IsChosen(page, tag) {
    const region = page.getByRole("complementary", {
      name: WORDS.outline,
      exact: true,
    });
    const entry = region.getByRole("button", {
      name: "Who owns retries?",
      exact: true,
    });
    await verify(
      `${tag}: choosing a sticky off screen selects it, shows it and focuses the canvas`,
      async () => {
        await expect(page.locator(EDITOR)).toBeFocused();
        await expect(page.locator(SELECTION)).toHaveAttribute(
          "data-count",
          "1",
        );
        await expect(entry).toHaveAttribute("aria-current", "true");
        // The camera glides there.
        await expect.poll(() => inView(page, "n2")).toBe(true);
        await expect
          .poll(async () =>
            near(await selectionBox(page), await bodyBox(page, "n2")),
          )
          .toBe(true);
      },
    );
  }

  /**
   * E3, the outline: the bar's "Outline" toggle opens a complementary region "Outline" listing one
   * button per object, named by the object's words or its kind and ID, members nested; choosing
   * one selects it (a grouped object: its group), brings it into view and focuses the canvas.
   */
  async function outlineFindsAndFocuses(page, tag, { edited, made, group }) {
    const toggle = page.getByRole("button", {
      name: WORDS.outline,
      exact: true,
    });
    await toggle.click();
    await verify(`${tag}: Outline is pressed`, () =>
      expect(toggle).toHaveAttribute("aria-pressed", "true"),
    );
    const region = page.getByRole("complementary", {
      name: WORDS.outline,
      exact: true,
    });
    const items = region.getByRole("listitem");
    await outlineListsTheBoard(page, tag, edited);
    const entry = (name) => region.getByRole("button", { name, exact: true });
    // n2 is panned out of view first, so the pick has to bring it back.
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(4000, 0);
    await expect.poll(() => offScreen(page, "n2")).toBe(true);
    await entry("Who owns retries?").click();
    await n2IsChosen(page, tag);
    await shot(page, "whiteboard-outline");
    if (group) {
      await entry("Edit walk sticky").click();
      await verify(
        `${tag}: choosing a grouped sticky selects its group and shows it`,
        async () => {
          await expect(page.locator(EDITOR)).toBeFocused();
          await expect(page.locator(SELECTION)).toHaveAttribute(
            "data-count",
            "1",
          );
          await expect(entry(outlineName(group))).toHaveAttribute(
            "aria-current",
            "true",
          );
          await expect.poll(() => inView(page, made.sticky)).toBe(true);
        },
      );
    }
    await toggle.click();
    await verify(`${tag}: the toggle closes the outline`, async () => {
      await expect(toggle).toHaveAttribute("aria-pressed", "false");
      await expect(items).toHaveCount(0);
    });
  }
}
