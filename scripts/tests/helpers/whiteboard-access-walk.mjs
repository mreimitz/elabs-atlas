/**
 * DG-544 slice S2: the whiteboard launch's access rows, G9 to G11, in a real browser.
 *
 * Alex (the administrator) shares one folder of his Personal area with Chris (Contributor) and
 * Dana (Reader), and stores the boards and sources there through the API; a second folder, shared
 * with nobody, holds the source Dana may not read. A Personal area's reader reads its drafts, so
 * nothing needs approving.
 *
 * - G9 (Chris, Dark, keyboard only, `wb-small`): from the page's first Tab on, with no pointer
 *   event at all, Chris opens the editor, creates a sticky, edits another's words, moves it and
 *   brings it to the front, connects his sticky to the Ingest API, adds a walkthrough step with a
 *   title and a caption, and exports their sticky. Each result is read from the saved board. After
 *   every key the focused element shows a ring it does not have at rest, and it lies on the
 *   screen.
 * - G10 (Dana, phone 390 x 844, touch, Light and Dark): the board with its walkthrough (`wb-walk`:
 *   wb-small, one Bento layout holding one placement of each source, three steps), the story that
 *   shows it as a scene (`story-wb`) and the document that places it six times (`doc-embeds`).
 *   Dana steps through the walkthrough by tap and swipe, explores by pinch and comes back, does the
 *   same in the story, and opens a figure's lightbox. At every stop that shows the board, every
 *   control the board draws takes a finger on 44 x 44 CSS px; at every stop the page does not
 *   scroll sideways. At every stop the shared chrome (the top bar, the story opening's tabs and
 *   Play, the story reader's bottom line and pad, a document heading's section link) takes a
 *   finger on 44 x 44 CSS px too and lies wholly on the screen, and by the end each of its
 *   listed controls has been measured (DG-616).
 * - G11 (Chris, Light, reduced motion): the motion checks of the earlier items (DG-534 E16, DG-536
 *   P14, DG-539 W11, DG-537 tiles, DG-541 place highlight), first with motion allowed to show that
 *   each probe sees motion, then under `prefers-reduced-motion: reduce`, where none may run.
 *
 * Every part runs in a browser profile of its own (`ownProfile`) and to its end even when another
 * failed; every failure still fails the step.
 *
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `whiteboardAccessWalk`.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { parse, parseDocument } from "yaml";
import {
  cellContentBox,
  layoutCells,
  presetLayout,
} from "../../../src/spec/whiteboard-layout.mjs";
import {
  drawingChanges,
  readDrawing,
  reordered,
  watchMotion,
} from "./whiteboard-edit-walk.mjs";
import {
  EDITOR,
  SMALL,
  VIEW,
  openBoard,
  ownProfile,
  sharedBoards,
} from "./whiteboard-walk-boards.mjs";

const OBJECTS = `${EDITOR} g[data-object]`;
const FIELD = '[data-slot="whiteboard-text-field"]';
const SELECTION = '[data-slot="whiteboard-selection"]';
const MENU = '[data-slot="whiteboard-context-menu"]';
const SAVE_STATUS = '[data-slot="managed-save-status"]';
const GHOST = '[data-slot="whiteboard-tidy-ghost"]';
const WALK = '[data-slot="whiteboard-walk"]';
const walkPart = (part) => `[data-slot="whiteboard-walk-${part}"]`;
const FIGURE = 'figure[data-slot="document-embed"][data-figure="whiteboard"]';
const PICTURE = '[data-slot="board-crop-picture"]';
const LIGHTBOX = '[role="dialog"][data-slot="figure-lightbox"]';
const EXPORT_DIALOG = '[data-slot="board-export-dialog"]';

/** The smallest target a finger gets (G10). */
const FINGER = 44;
/**
 * What the board draws (G10's hit-area scope, lead decision 2026-12-19): the board view and its
 * walkthrough controls, the editor, the board as a story scene, the board figure in a document
 * (its expand control included) and the figure's lightbox. The top bar, the story reader and the
 * document chrome are shared with every story and document; their hit areas are DG-616's.
 */
const BOARD_OWNED = [
  VIEW,
  WALK,
  EDITOR,
  '[data-slot="whiteboard-scene"]',
  FIGURE,
  LIGHTBOX,
].join(", ");

/**
 * DG-616's listed controls (finding 2026-12-19 "Phone hit areas of the shared chrome"): each has
 * to be seen at some G10 stop, every time 44 x 44 CSS px at least, wholly on the screen. The stop
 * dot alone keeps its 20 px look: it is counted by the finger, through the ring around it.
 */
const CHROME_LISTED = {
  "the top bar's Menu": '[data-slot="phone-menu"]',
  "the top bar's View only": '[data-slot="view-only"]',
  "the top bar's More":
    '[data-slot="diagram-toolbar-actions"] button[aria-haspopup="menu"]',
  "the story opening's view tabs": '.sb-tabs [role="tab"]',
  "the story opening's Play": '[data-board-action="play"]',
  "the story reader's Back":
    '[data-slot="diagram-toolbar"] [data-explore="back-to-story"], [data-slot="diagram-toolbar"] [data-explore="storyline"]',
  "the story reader's Presenter view": '[data-story-action="presenter-view"]',
  "the story reader's Flow": '[data-slot="reader-line"] [data-explore="flow"]',
  "the story pad's Back, Up, Down and Next":
    '[data-slot="story-pad"] [data-pad]',
  "a document heading's Copy link to section": "[data-web-heading-anchor]",
};
/**
 * What G10's finger audit counts in the shared chrome: the listed controls and the current stop's
 * dot (through its ring). Only these, not every control of the bar: the stylesheet grows only the
 * listed ones (lead decision 2026-12-19, so a tablet's view switches keep their size).
 */
const CHROME = [
  ...Object.values(CHROME_LISTED),
  '[data-slot="reader-line"] [data-explore="rail-stop"]',
].join(", ");

/** The editor's words (`EDITOR_LABELS`, `WALKTHROUGH_LABELS`, `BOARD_EXPORT_LABELS`). */
const WORDS = {
  toolbar: "Whiteboard tools",
  select: "Select",
  shape: "Shape",
  outline: "Outline",
  unavailable: "Export is not available on this server.",
  exportReady: "Export ready",
  close: "Close",
};

/** wb-walk's steps (DG-539): a frame, a layout's cell and a drawn area. */
const WALK_STEPS = ["st-frame", "st-cell", "st-rect"];
/** The roles placed on wb-walk, one in each of the Bento layout's five cells. */
const ROLES = ["diagram", "document", "image", "story", "restricted"];

/**
 * `wb-walk` (DG-539): wb-small with one Bento layout below it, each cell holding one live
 * placement (`assets` by role), and the walkthrough replaced by three steps: a frame, the
 * layout's first cell and a drawn area.
 */
function walkBoard(assets) {
  const preset = presetLayout("bento");
  const layout = {
    id: "l-bento",
    type: "layout",
    layout: "bento",
    box: { x: -200, y: 480, w: 720, h: 480 },
    columns: preset.columns,
    rows: preset.rows,
    gap: preset.gap,
    cells: preset.cells.map((cell, n) => ({
      id: `l-cell-${n + 1}`,
      ...cell,
      members: [`p-${ROLES[n]}`],
    })),
  };
  const text = parseDocument(SMALL);
  text.addIn(["objects"], layout);
  layoutCells(layout).forEach(({ box }, n) =>
    text.addIn(["objects"], {
      id: `p-${ROLES[n]}`,
      type: "placement",
      asset: assets[ROLES[n]],
      resolution: "live",
      box: cellContentBox(box),
    }),
  );
  text.setIn(
    ["steps"],
    [
      {
        id: "st-frame",
        title: "Where requests enter",
        caption: "The ingest API takes every write.",
        view: { frame: "f-ingest" },
      },
      { id: "st-cell", title: "The diagram", view: { cell: "l-cell-1" } },
      {
        id: "st-rect",
        title: "Hot corner",
        view: { rect: { x: -160, y: -40, w: 440, h: 200 } },
      },
    ],
  );
  return String(text);
}

/**
 * In the page: whether the focused element shows its focus by a ring it does not have at rest (a
 * visible outline, or a box-shadow part with a colour and a spread), as DG-534 E4 reads it, and
 * where it lies on the screen. At rest is the same element as read by an earlier call while it
 * did not have focus; one never read is compared with an unfocused copy of itself. A menu's row
 * may show its focus by its highlight instead (a background unlike every other row of its menu);
 * the board's text field exists only while focused, so it has no ring at rest.
 */
async function focusSeen(page) {
  return page.evaluate(async (field) => {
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
    const menu = element.matches(ROW) ? element.closest('[role="menu"]') : null;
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
    const r = element.getBoundingClientRect();
    const onScreen =
      r.width > 0 &&
      r.height > 0 &&
      r.right > 0 &&
      r.bottom > 0 &&
      r.left < window.innerWidth &&
      r.top < window.innerHeight;
    readRest();
    return {
      what: `${element.getAttribute("role") ?? element.tagName.toLowerCase()} "${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40)}"`,
      ok,
      onScreen,
      detail: `with focus: ${now.join(" and ") || "no ring"}; at rest: ${before.join(" and ") || "no ring"}${rows}; at ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`,
    };
  }, FIELD);
}

/**
 * In the page: every control on the screen a finger may meet (buttons, links, `role="button"`,
 * `role="link"` and inputs) inside what the board draws (`owned`), outside an inert region, drawn larger than a pixel, at least partly
 * in the viewport and not covered at its centre. One smaller than 44 x 44 CSS px still takes a
 * finger when each of the eight points of a 44 px square on its centre (corners and the middle
 * of each edge) finds it under the finger, as the browser finds it (`elementFromPoint`); a point
 * off the screen finds nothing. Also whether the page scrolls sideways.
 */
function fingerAudit([finger, owned, listed = {}]) {
  const SELECTOR =
    'button, a[href], [role="button"], [role="link"], input:not([type="hidden"])';
  const width = window.innerWidth;
  const height = window.innerHeight;
  const name = (el) =>
    (
      el.getAttribute("aria-label") ||
      el.textContent ||
      el.getAttribute("data-slot") ||
      el.tagName
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40);
  const under = (x, y, el) => {
    const hit = document.elementFromPoint(x, y);
    return Boolean(hit && (el === hit || el.contains(hit)));
  };
  const small = [];
  const clipped = [];
  let counted = 0;
  let covered = 0;
  for (const el of document.querySelectorAll(SELECTOR)) {
    if (!el.closest(owned)) continue;
    if (el.closest("[inert]")) continue;
    if (getComputedStyle(el).visibility === "hidden") continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= width || r.top >= height)
      continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (cx >= 0 && cy >= 0 && cx < width && cy < height && !under(cx, cy, el)) {
      covered += 1;
      continue;
    }
    counted += 1;
    if (r.left < 0 || r.right > width)
      clipped.push(
        `${name(el)} ${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)}`,
      );
    if (r.width >= finger && r.height >= finger) continue;
    const half = finger / 2 - 0.5;
    let hits = 0;
    for (const dx of [-half, 0, half])
      for (const dy of [-half, 0, half])
        if ((dx || dy) && under(cx + dx, cy + dy, el)) hits += 1;
    if (hits < 8)
      small.push(
        `${name(el)} ${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)} (takes ${hits} of 8 points)`,
      );
  }
  // The listed controls on the screen now, with their size (DG-616).
  const sizes = {};
  for (const [label, selector] of Object.entries(listed))
    for (const el of document.querySelectorAll(selector)) {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      if (getComputedStyle(el).visibility === "hidden") continue;
      (sizes[label] ??= []).push([
        Math.round(r.width * 10) / 10,
        Math.round(r.height * 10) / 10,
        Math.round(r.left),
        Math.round(r.right) > width,
      ]);
    }
  const root = document.documentElement;
  return {
    counted,
    covered,
    small,
    clipped,
    sizes,
    scrollWidth: root.scrollWidth,
    clientWidth: root.clientWidth,
  };
}

export async function runWhiteboardAccessWalk(
  origin,
  {
    admin,
    adminName,
    author,
    authorName,
    reader,
    readerName,
    api,
    check,
    record,
    verify,
    shot,
    folderPrincipal,
    ownPrincipal,
    personalRootId,
    headOf,
    productImageAsset,
    solidPng,
    wearTheme,
    light,
    dark,
    phone,
    renderService,
    skip,
  },
) {
  const who = authorName.split(" ")[0];
  const other = readerName.split(" ")[0];
  const owner = adminName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);

  const errors = [];
  const failures = [];
  /** One part; a failure is reported and the next part still runs. */
  const part = async (name, run) => {
    let page = null;
    try {
      await run((opened) => {
        page = opened;
        opened.on("pageerror", (error) =>
          errors.push(`${name}: ${error.message}`),
        );
      });
    } catch (error) {
      const lines = String(error?.message ?? error).split("\n");
      const waited = lines.find((line) => /Locator:|waiting for/.test(line));
      failures.push(
        `${name}: ${lines[0]}${waited ? ` [${waited.trim()}]` : ""}`,
      );
      if (page && !page.isClosed())
        await shot(
          page,
          `whiteboard-access-failed-${name.replace(/\W+/g, "-").toLowerCase()}`,
        ).catch(() => {});
    }
  };
  // ── Setup: two folders, the sources and the boards, as Alex through the API ─────────────
  const setup = {
    admin,
    api,
    check,
    folderPrincipal,
    ownPrincipal,
    personalRootId,
  };
  const shared = await sharedBoards(setup, `Access ${stamp}`, [
    { name: authorName, role: "contributor" },
    { name: readerName, role: "reader" },
  ]);
  const closed = await sharedBoards(setup, `Access closed ${stamp}`, []);
  const store = async (folderId, kind, title, yaml) => {
    const made = await api(admin, "POST", "/api/v1/documents", {
      folderId,
      title,
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    check(
      `Setup: ${owner} stores "${title}"`,
      made.status === 201 && typeof made.body?.id === "string",
      `${made.status} ${made.body?.code ?? ""}`,
    );
    return made.body.id;
  };
  const storeStory = async (title, lines) => {
    const made = await api(admin, "POST", "/api/v1/stories", {
      folderId: shared.folderId,
      title,
      yaml: lines.join("\n"),
    });
    check(
      `Setup: ${owner} stores the story "${title}"`,
      made.status === 201 && typeof made.body?.id === "string",
      `${made.status} ${JSON.stringify(made.body ?? "").slice(0, 300)}`,
    );
    return made.body.id;
  };
  const storyHeader = (title, scenes, stops) => [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    `title: "${title}"`,
    'customer: ""',
    "story:",
    ...scenes,
    "  routes:",
    "    - id: rt-main",
    "      title: Main",
    "      default: true",
    `      stops: [${stops.join(", ")}]`,
    "---",
    "",
    "--- {#s-open layout=cover}",
    `# ${title}`,
    "",
    "--- {#s-end layout=cover}",
    "# Thank you",
    "",
  ];

  const sources = {
    diagram: await store(
      shared.folderId,
      "diagram",
      `Access diagram ${stamp}`,
      `diagram: "1"\ntitle: Access diagram\nnodes:\n  - { id: a, title: Gateway }\n  - { id: b, title: Store }\nedges:\n  - { from: a, to: b }\n`,
    ),
    document: await store(
      shared.folderId,
      "doc",
      `Access brief ${stamp}`,
      `# Access brief ${stamp}\n\nThe launch brief names who owns each step.\n`,
    ),
    story: await storeStory(
      `Access source story ${stamp}`,
      storyHeader(`Access source story ${stamp}`, [], ["s-open", "s-end"]),
    ),
    restricted: await store(
      closed.folderId,
      "doc",
      `Access closed note ${stamp}`,
      `# Access closed note ${stamp}\n\nOnly its owner reads this.\n`,
    ),
  };
  const image = await productImageAsset(
    admin,
    shared.folderId,
    `Access image ${stamp}`,
    { bytes: solidPng(160, 120, [40, 120, 200]), contentType: "image/png" },
  );
  check(`Setup: ${owner} stores the image asset`, image.ok, image.status);
  sources.image = image.id;

  const wbWalk = await shared.board(`wb-walk ${stamp}`, walkBoard(sources));
  const embedded = await shared.board(`wb-small embeds ${stamp}`);
  const SIX = [
    "",
    "frame:f-ingest",
    "steps:st-3",
    "steps:st-1,st-3",
    "area:Hot path",
    "rect:-160,-40,440,200",
  ];
  const docEmbeds = await store(
    shared.folderId,
    "doc",
    `doc-embeds ${stamp}`,
    `# doc-embeds ${stamp}\n\n${SIX.map(
      (scope, at) =>
        `Before figure ${at + 1}.\n\n::whiteboard{ref="ws/${embedded}"${scope ? ` scope="${scope}"` : ""} caption="Embed caption ${at + 1} ${stamp}."}`,
    ).join("\n\n")}\n`,
  );
  const storyWb = await storeStory(
    `story-wb ${stamp}`,
    storyHeader(
      `story-wb ${stamp}`,
      [
        "  scenes:",
        "    - type: whiteboard",
        "      id: sc-board",
        "      title: Walk tour",
        `      ref: ws/${wbWalk}`,
        "      fallback: The walk board",
      ],
      ["s-open", "sc-board", "s-end"],
    ),
  );

  // ── Shared editor helpers ──────────────────────────────────────────────────────────────
  const isSave = (id) => (request) =>
    request.method() === "POST" &&
    new URL(request.url()).pathname === `/api/v1/documents/${id}/revisions`;
  /** Every save POST of board `id` on `page`, and its answer. */
  const watchSaves = (page, id) => {
    const sent = [];
    const answered = [];
    page.on("request", (request) => {
      if (isSave(id)(request)) sent.push(request.postDataJSON()?.yaml);
    });
    page.on("response", (response) => {
      if (isSave(id)(response.request())) answered.push(response.status());
    });
    return { sent, answered };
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
  const objectsOf = (yaml) => parse(yaml)?.objects ?? [];
  const byId = (yaml) => new Map(objectsOf(yaml).map((o) => [o.id, o]));
  const drawnIds = (page) =>
    page
      .locator(OBJECTS)
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-object")));
  /** The one ID in `after` that is not in `before`. */
  const added = (before, after) => {
    const fresh = after.filter((id) => !before.includes(id));
    return fresh.length === 1 ? fresh[0] : null;
  };
  const toolButton = (page, name) =>
    page
      .getByRole("group", { name: WORDS.toolbar, exact: true })
      .getByRole("button", { name, exact: true });
  /** Opens board `id` in its editor: `how(edit)` presses Edit, else a click does. */
  const openEditor = async (page, id, how = null) => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    const edit = page.locator('[data-slot="managed-document-edit"]');
    await expect(edit).toHaveAccessibleName("Edit", { timeout: 60000 });
    // While the document loads its bar is inert: a key or click there does nothing.
    await expect(
      page.locator("header[data-asset-bar]").filter({ has: edit }),
    ).not.toHaveAttribute("inert", /.*/, { timeout: 60000 });
    if (how) await how(edit);
    else await edit.click();
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 30000 });
    await expect(page.locator(OBJECTS).first()).toBeVisible();
  };
  /** The camera of the first drawn board under `root`, as `translate(x y) scale(k)`. */
  const cameraOf = (page, root) =>
    page
      .locator(`${root} [data-slot="whiteboard-camera"]`)
      .first()
      .getAttribute("data-transform");
  /** Waits (up to 3 s) until the editor's camera, if one is open, stops moving. */
  const stillCamera = async (page) => {
    const at = () =>
      page.evaluate(
        (root) =>
          document
            .querySelector(`${root} [data-slot="whiteboard-camera"]`)
            ?.getAttribute("data-transform") ?? null,
        EDITOR,
      );
    let was = await at();
    for (let n = 0; n < 20; n += 1) {
      await page.waitForTimeout(150);
      const now = await at();
      if (now === was) return;
      was = now;
    }
  };
  /** Two drawn frames from now. */
  const twoFrames = (page) =>
    page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );

  // ── G9: keyboard only, Dark ────────────────────────────────────────────────────────────
  await part("G9", async (opened) => {
    const tag = `${who} (G9, Author, ${dark}, keyboard only, whiteboard editor)`;
    const id = await shared.board(`wb-small G9 ${stamp}`);
    const context = await ownProfile(author);
    try {
      const page = await context.newPage();
      opened(page);
      await page.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
      await wearTheme(page, origin, dark);
      const saves = watchSaves(page, id);

      /** Focus is visible and on the screen after `step`; one check. */
      const ringed = async (step) => {
        // Tab brings the next object into view with a glide; focus is read where it comes to rest.
        await stillCamera(page);
        const seen = await focusSeen(page);
        return record(
          `${tag}: after ${step}, focus is visible (a ring it lacks at rest) and on the screen`,
          !seen.none && seen.ok && seen.onScreen,
          seen.none
            ? "nothing has focus"
            : `${seen.what}; ${seen.detail}${seen.onScreen ? "" : "; off the screen"}`,
        );
      };
      const press = async (keys, step = keys) => {
        await page.keyboard.press(keys);
        await ringed(step);
      };
      const typeWords = async (words, step) => {
        await page.keyboard.type(words);
        await ringed(step);
      };
      const focused = (locator) =>
        locator.evaluate((node) => node === document.activeElement);
      const focusedName = () =>
        page.evaluate(() => {
          const element = document.activeElement;
          if (element?.matches('[data-slot="whiteboard-editor"]'))
            return "canvas";
          return (
            element?.getAttribute("aria-label") ??
            element?.getAttribute("data-slot") ??
            element?.tagName.toLowerCase() ??
            ""
          );
        });
      const onCanvas = async () => (await focusedName()) === "canvas";
      /** Presses `keys` until `there` holds (at most `most` times); the names focus visited. */
      const pressUntil = async (keys, there, where, most = 40) => {
        const visited = [];
        for (let n = 0; n < most && !(await there()); n += 1) {
          await page.keyboard.press(keys);
          visited.push(await focusedName());
          await ringed(`${keys} to ${visited.at(-1) || "(unnamed)"}`);
        }
        check(
          `${tag}: ${keys} reaches ${where}`,
          await there(),
          visited.join(" > "),
        );
        return visited;
      };
      /** Types into the open text field; Escape leaves it with the words written. */
      const typeIn = async (key, words) => {
        await verify(`${tag}: the ${key} opens for typing`, () =>
          expect(page.locator(FIELD)).toBeFocused(),
        );
        await ringed(`the ${key} opening for typing`);
        await press("ControlOrMeta+A", `Mod+A in the ${key}`);
        await typeWords(words, `typing into the ${key}`);
        await press("Escape", `Escape from the ${key}`);
        await expect(page.locator(FIELD)).toHaveCount(0);
      };
      /** Escape until nothing is open, picked or selected. */
      const rest = async () => {
        if (await page.locator(FIELD).count())
          await press("Escape", "leaving the text field");
        const select = toolButton(page, WORDS.select);
        if ((await select.getAttribute("aria-pressed")) !== "true")
          await press("Escape", "giving back Select");
        const overlay = page.locator(SELECTION);
        if ((await overlay.getAttribute("data-count")) !== "0")
          await press("Escape", "clearing the selection");
        await expect(overlay).toHaveAttribute("data-count", "0");
      };
      /** Tab to object `target` (Enter opens its words to tell which one it is); the field stays open. */
      const tabToText = async (target) => {
        await press("Escape", `Escape before Tab to ${target}`);
        for (let n = 0; n < 40; n += 1) {
          await press("Tab", `Tab towards ${target}`);
          await press("Enter", `Enter towards ${target}`);
          const field = page.locator(FIELD);
          if (await field.count()) {
            if ((await field.getAttribute("data-object")) === target) return;
            await press("Escape", `Escape towards ${target}`);
          }
        }
        throw new Error(`Tab never reached ${target}`);
      };
      /** ArrowDown in an open menu, then waits for the highlight to move. */
      const menuDown = async (step) => {
        const on = () =>
          page
            .locator('[role="menu"] [data-highlighted]')
            .evaluateAll((rows) => rows.map((row) => row.textContent).join());
        const was = await on();
        await page.keyboard.press("ArrowDown");
        await expect.poll(on).not.toBe(was);
        await ringed(step);
      };
      /** Opens the board menu with Shift+F10 and runs `entry` with the arrows and Enter. */
      const menuRun = async (entry) => {
        const menu = page.locator(MENU);
        const row = page.locator(`${MENU} [data-highlighted]`);
        await page.keyboard.press("Shift+F10");
        await expect(menu).toBeVisible();
        // The menu focuses a row a moment after it opens; if it does not, the ring check says so.
        await expect(row)
          .toHaveCount(1)
          .catch(() => {});
        await ringed("Shift+F10");
        for (let n = 0; n < 30; n += 1) {
          const on = await row.evaluateAll(
            (nodes) => nodes[0]?.dataset.menuEntry ?? null,
          );
          if (on === entry) break;
          await menuDown(`ArrowDown towards ${entry}`);
        }
        check(
          `${tag}: the board menu's arrows reach "${entry}"`,
          (await row.evaluateAll(
            (nodes) => nodes[0]?.dataset.menuEntry ?? null,
          )) === entry,
        );
        await page.keyboard.press("Enter");
        await expect(menu).toHaveCount(0);
      };

      // Open: the skip link, then Shift+Tab to Edit and Enter. From here on every pointer event
      // is a failure. (A click the keyboard makes has detail 0.)
      await openEditor(page, id, async (edit) => {
        await page.evaluate(() => {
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
                if (event.isTrusted && (type !== "click" || event.detail !== 0))
                  window.__walkPointer.push(type);
              },
              true,
            );
        });
        // Every control as it looks at rest, before the keys reach it.
        await focusSeen(page);
        const skipLink = page.getByRole("link", {
          name: "Skip to diagram",
          exact: true,
        });
        await pressUntil("Tab", () => focused(skipLink), "the skip link", 1);
        await press("Enter", "Enter on the skip link");
        await pressUntil("Shift+Tab", () => focused(edit), "the Edit button");
        await page.keyboard.press("Enter");
      });
      await verify(
        `${tag}: Enter on Edit opens the editor with focus on the canvas`,
        () => expect(page.locator(EDITOR)).toBeFocused(),
      );
      await ringed("Enter on the Edit button");
      await verify(`${tag}: the editor wears ${dark}`, () =>
        expect(page.locator("html")).toHaveAttribute("data-theme", dark),
      );

      // Create: N, then Enter places a sticky at the view's centre and opens its words.
      const start = await settled(page, id, saves);
      const before = await drawnIds(page);
      await press("N", "N (the Sticky note tool)");
      await press("Enter", "Enter with the Sticky note tool");
      const madeWords = `Made by keys ${stamp}`;
      await typeIn("new sticky", madeWords);
      const made = added(before, await drawnIds(page));
      const afterCreate = byId(await settled(page, id, saves));
      check(
        `${tag}: create — N then Enter makes one sticky, saved with the words typed`,
        Boolean(made) &&
          afterCreate.get(made)?.type === "sticky" &&
          afterCreate.get(made)?.text === madeWords &&
          afterCreate.size === byId(start).size + 1,
        JSON.stringify(afterCreate.get(made) ?? null),
      );

      // Edit: Tab to n2, Enter opens its words, type, Escape.
      const edited = `Who owns retries? Keys do ${stamp}`;
      await tabToText("n2");
      await typeIn("sticky n2", edited);
      const afterEdit = await settled(page, id, saves);
      check(
        `${tag}: edit — n2 is saved with the new words`,
        byId(afterEdit).get("n2")?.text === edited,
        JSON.stringify(byId(afterEdit).get("n2")),
      );

      // Arrange: n2 (still selected) two arrow steps right, then Mod+] to the front.
      const n2Before = byId(afterEdit).get("n2").box;
      await press("ArrowRight", "ArrowRight on n2");
      await press("ArrowRight", "a second ArrowRight on n2");
      const moved = objectsOf(await settled(page, id, saves));
      const front = reordered(moved, "n2", "front").join();
      await press("ControlOrMeta+]", "Mod+] on n2");
      const arranged = objectsOf(await settled(page, id, saves));
      const n2After = arranged.find((o) => o.id === "n2")?.box;
      check(
        `${tag}: arrange — n2 is saved 16 units right, at the same height, and at the front`,
        n2After?.x === n2Before.x + 16 &&
          n2After?.y === n2Before.y &&
          arranged.map((o) => o.id).join() === front,
        `box ${JSON.stringify(n2After)} from ${JSON.stringify(n2Before)}; order ${arranged.map((o) => o.id).join()}; expected ${front}`,
      );

      // Connect: open the Outline from the bar, pick the new sticky then the Ingest API with
      // Shift+Enter, back to the canvas, C then Enter.
      await rest();
      const toggle = page.getByRole("button", {
        name: WORDS.outline,
        exact: true,
      });
      const region = page.getByRole("complementary", {
        name: WORDS.outline,
        exact: true,
      });
      await pressUntil(
        "Shift+Tab",
        () => focused(toggle),
        "the Outline toggle",
      );
      await press("Enter", "Enter on the Outline toggle");
      await verify(`${tag}: Enter on the toggle opens the Outline`, () =>
        expect(region).toBeVisible(),
      );
      await pressUntil("Tab", onCanvas, "the canvas from the toggle");
      const entry = (one) =>
        region.locator(`li[data-outline-id="${one}"] > button`);
      const current = () =>
        region
          .locator('button[aria-current="true"]')
          .evaluateAll((nodes) =>
            nodes.map((n) => n.parentElement.dataset.outlineId),
          );
      const shiftEnter = async (one, adds) => {
        const target = entry(one);
        for (let n = 0; n < 60 && !(await focused(target)); n += 1) {
          const ahead = await target.evaluate(
            (node) =>
              (document.activeElement.compareDocumentPosition(node) &
                Node.DOCUMENT_POSITION_FOLLOWING) !==
              0,
          );
          await press(
            ahead ? "Tab" : "Shift+Tab",
            `Tab towards the Outline entry of ${one}`,
          );
        }
        check(
          `${tag}: Tab reaches the Outline entry of ${one}`,
          await focused(target),
        );
        const was = await current();
        await press("Shift+Enter", `Shift+Enter on the entry of ${one}`);
        const wanted = adds ? [...was, one] : was.filter((x) => x !== one);
        await expect
          .poll(async () => (await current()).sort().join())
          .toBe(wanted.sort().join());
      };
      await pressUntil(
        "Tab",
        () => region.evaluate((node) => node.contains(document.activeElement)),
        "the Outline",
      );
      // Tab left the canvas with its last object selected: Shift+Enter takes that out.
      for (const one of await current()) await shiftEnter(one, false);
      for (const one of [made, "s-api"]) await shiftEnter(one, true);
      await press("Escape", "Escape from the Outline");
      await verify(
        `${tag}: Escape in the Outline gives focus back to the canvas, with the two picked`,
        async () => {
          await expect(page.locator(EDITOR)).toBeFocused();
          await expect(page.locator(SELECTION)).toHaveAttribute(
            "data-count",
            "2",
          );
        },
      );
      const beforeLine = byId(await settled(page, id, saves));
      await press("C", "C with two objects selected");
      await press("Enter", "Enter with the Connector tool");
      const afterLine = byId(await settled(page, id, saves));
      const lines = [...afterLine.values()].filter(
        (o) => !beforeLine.has(o.id),
      );
      check(
        `${tag}: connect — one connector is saved, from the new sticky to the Ingest API`,
        lines.length === 1 &&
          lines[0].type === "connector" &&
          lines[0].from?.object === made &&
          lines[0].to?.object === "s-api",
        JSON.stringify(lines),
      );

      // Add a step: Tab past the canvas's last unit into the panel, the Walkthrough tab, Add step,
      // the title and the caption, Save.
      await rest();
      await pressUntil(
        "Tab",
        () => region.evaluate((node) => node.contains(document.activeElement)),
        "the panel",
      );
      const walkTab = page.locator('[data-slot="whiteboard-walkthrough-tab"]');
      const outlineTab = page.locator('[data-slot="whiteboard-outline-tab"]');
      await pressUntil(
        "Shift+Tab",
        () => focused(outlineTab),
        "the panel's Outline tab",
        20,
      );
      await press("ArrowRight", "ArrowRight to the Walkthrough tab");
      if (!(await walkTab.evaluate((n) => n.dataset.state === "active")))
        await press("Enter", "Enter on the Walkthrough tab");
      await verify(
        `${tag}: the arrows and Enter open the Walkthrough tab`,
        () => expect(walkTab).toHaveAttribute("data-state", "active"),
      );
      const add = page.locator('[data-slot="whiteboard-step-add"]');
      await pressUntil("Tab", () => focused(add), "Add step");
      check(
        `${tag}: Add step is offered for the selection Tab left on the canvas`,
        (await add.getAttribute("aria-disabled")) === null,
        `selected: ${await page.locator(SELECTION).getAttribute("data-count")}`,
      );
      const beforeSteps = parse(await settled(page, id, saves))?.steps ?? [];
      await press("Enter", "Enter on Add step");
      const title = page.locator("[data-step-title]");
      await verify(`${tag}: Add step puts focus in the new step's title`, () =>
        expect(title).toBeFocused(),
      );
      const stepTitle = `Step by keys ${stamp}`;
      const stepCaption = `Added without a pointer ${stamp}.`;
      await press("ControlOrMeta+A", "Mod+A in the step title");
      await typeWords(stepTitle, "typing the step title");
      await press("Tab", "Tab to the caption");
      await verify(`${tag}: Tab goes from the title to the caption`, () =>
        expect(page.locator("[data-step-caption]")).toBeFocused(),
      );
      await typeWords(stepCaption, "typing the step caption");
      const save = page.locator('[data-slot="whiteboard-step-save"]');
      await pressUntil("Tab", () => focused(save), "Save", 4);
      await press("Enter", "Enter on Save");
      const afterSteps = parse(await settled(page, id, saves))?.steps ?? [];
      const mine = afterSteps.filter((step) => step.title === stepTitle);
      check(
        `${tag}: add a step — one more step is saved, with the title and caption typed`,
        afterSteps.length === beforeSteps.length + 1 &&
          mine.length === 1 &&
          mine[0].caption === stepCaption,
        JSON.stringify(
          afterSteps.map((s) => [s.id, s.title, s.caption, s.view]),
        ),
      );

      // Export: back to the canvas, select the new sticky, Shift+F10, Export…, the dialog's
      // primary button.
      await press("Escape", "Escape from the walkthrough panel");
      if (!(await onCanvas()))
        await press("Escape", "a second Escape from the panel");
      await verify(
        `${tag}: Escape in the panel gives focus back to the canvas`,
        () => expect(page.locator(EDITOR)).toBeFocused(),
      );
      await tabToText(made);
      await press("Escape", "Escape from the new sticky's words");
      await menuRun("board-export");
      const dialog = page.locator(EXPORT_DIALOG);
      await verify(`${tag}: Export… opens the Export whiteboard dialog`, () =>
        expect(dialog).toBeVisible({ timeout: 10000 }),
      );
      await ringed("Export… opening the dialog");
      const confirm = dialog.locator('[data-slot="board-export-confirm"]');
      await pressUntil(
        "Tab",
        () => focused(confirm),
        "the dialog's Export button",
      );
      await shot(page, "whiteboard-access-g9-export-dark");
      const sent = page.waitForRequest(
        (request) =>
          request.method() === "POST" &&
          new URL(request.url()).pathname ===
            `/api/v1/documents/${id}/whiteboard-export`,
        { timeout: 30000 },
      );
      if (renderService) {
        const [download] = await Promise.all([
          page.waitForEvent("download", { timeout: 120000 }),
          page.keyboard.press("Enter"),
        ]);
        await sent;
        await verify(
          `${tag}: export — Enter downloads the picture, the dialog closes and says "${WORDS.exportReady}"`,
          async () => {
            expect(download.suggestedFilename()).toMatch(/\.png$/);
            await expect(dialog).toHaveCount(0);
            await expect(page.getByText(WORDS.exportReady)).toBeVisible({
              timeout: 10000,
            });
          },
        );
        await ringed("the dialog closing after the export");
      } else {
        await page.keyboard.press("Enter");
        const body = (await sent).postDataJSON();
        await verify(
          `${tag}: export — Enter sends the export of the selection, and this server says "${WORDS.unavailable}"`,
          async () => {
            expect(body?.format).toBe("png");
            await expect(
              dialog.locator('[data-slot="board-export-status"]'),
            ).toHaveText(WORDS.unavailable, { timeout: 30000 });
          },
        );
        await ringed("Enter on Export (the server cannot export)");
        await press("Escape", "Escape from the Export dialog");
        await expect(dialog).toHaveCount(0);
        skip(
          "G9 export by keyboard (DG-544): the walk's server has no render service (ATLAS_RENDER_SERVICE_URL and ATLAS_RENDER_SERVICE_TOKEN unset), so the keys reached the request and the documented sentence, not a downloaded file",
        );
      }
      const pointer = await page.evaluate(() => window.__walkPointer ?? null);
      check(
        `${tag}: no step used a pointer`,
        Array.isArray(pointer) && pointer.length === 0,
        pointer ? pointer.join(",") : "the pointer watch was lost",
      );
      await verify(
        `${tag}: the closed dialog gives focus back to the canvas`,
        () => expect(page.locator(EDITOR)).toBeFocused(),
      );
    } finally {
      await context.close();
    }
  });

  // ── G10: the Reader on a phone, Light and Dark ─────────────────────────────────────────
  for (const theme of [light, dark]) {
    await part(`G10 ${theme}`, async (opened) => {
      const tag = (surface) =>
        `${other} (G10, Reader, ${theme}, phone ${phone.width}x${phone.height} touch, ${surface})`;
      const context = await ownProfile(reader, {
        viewport: phone,
        hasTouch: true,
        isMobile: true,
      });
      try {
        const page = await context.newPage();
        opened(page);
        await page.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
        await wearTheme(page, origin, theme);
        const cdp = await context.newCDPSession(page);
        /** DG-616: each listed chrome control's sizes, over every stop of this part. */
        const listedSeen = new Map();
        /**
         * Every control the board draws takes a finger, on a screen that shows the board
         * (`board`), and nothing scrolls sideways on any screen. The shared chrome takes a finger
         * at every stop it shows (`chrome`; a modal lightbox covers it), and none of it lies
         * partly off the screen (DG-616).
         */
        const audit = async (surface, where, board = true, chrome = true) => {
          // Taps, scrolls and steps settle first (the camera glides, toasts fade).
          await page.waitForTimeout(400);
          const seen = await page.evaluate(fingerAudit, [FINGER, BOARD_OWNED]);
          if (board)
            record(
              `${tag(surface)}: ${where} — every control the board draws takes a finger on ${FINGER} x ${FINGER} CSS px`,
              seen.small.length === 0 && seen.counted > 0,
              `${seen.counted} board controls, ${seen.covered} covered; too small: ${seen.small.slice(0, 12).join(" | ") || "none"}`,
            );
          const chromeSeen = await page.evaluate(fingerAudit, [
            FINGER,
            CHROME,
            CHROME_LISTED,
          ]);
          record(
            `${tag(surface)}: ${where} — every listed control of the shared chrome and the stop dot take a finger on ${FINGER} x ${FINGER} CSS px, wholly on the screen (DG-616)`,
            chromeSeen.small.length === 0 &&
              chromeSeen.clipped.length === 0 &&
              (chromeSeen.counted > 0 || !chrome),
            `${chromeSeen.counted} chrome controls, ${chromeSeen.covered} covered; too small: ${chromeSeen.small.slice(0, 12).join(" | ") || "none"}; off the screen: ${chromeSeen.clipped.join(" | ") || "none"}`,
          );
          for (const [label, sizes] of Object.entries(chromeSeen.sizes))
            listedSeen.set(label, [
              ...(listedSeen.get(label) ?? []),
              ...sizes.map((size) => [where, ...size]),
            ]);
          record(
            `${tag(surface)}: ${where} — the page does not scroll sideways`,
            seen.scrollWidth <= seen.clientWidth,
            `scrollWidth ${seen.scrollWidth}, clientWidth ${seen.clientWidth}`,
          );
        };
        /** One finger from `x0` to `x1` at height `y`. */
        const swipe = async (x0, x1, y) => {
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
        /** Two fingers spread apart around the middle of `box`. */
        const pinch = async (box) => {
          const cx = Math.round(box.x + box.width / 2);
          const y = Math.round(box.y + box.height / 2);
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
        };

        // The board: tap and swipe through the steps, pinch to explore, Back to step.
        await openBoard(page, origin, wbWalk);
        const surface = "the board wb-walk";
        const walk = page.locator(WALK).first();
        await verify(
          `${tag(surface)}: the board opens in ${theme} with its walkthrough`,
          async () => {
            await expect(page.locator("html")).toHaveAttribute(
              "data-theme",
              theme,
            );
            await expect(walk).toBeVisible({ timeout: 30000 });
          },
        );
        const tile = (role) =>
          page.locator(
            `${VIEW} [data-whiteboard-item="tile"][data-id="p-${role}"]`,
          );
        await verify(
          `${tag(surface)}: each placed source is drawn, and the one ${other} may not read is a placeholder`,
          async () => {
            for (const role of ROLES)
              await expect(tile(role)).toHaveAttribute(
                "data-tile-state",
                role === "restricted" ? "restricted" : "ready",
                { timeout: 60000 },
              );
          },
        );
        await audit(surface, "at rest");
        await page.locator(walkPart("next")).first().tap();
        await verify(
          `${tag(surface)}: a tap on Next shows the first step`,
          () => expect(walk).toHaveAttribute("data-step", WALK_STEPS[0]),
        );
        await audit(surface, "at step 1");
        const box = await page.locator(VIEW).first().boundingBox();
        const y = Math.round(box.y + box.height / 2);
        const left = Math.round(box.x + box.width * 0.2);
        const right = Math.round(box.x + box.width * 0.8);
        await swipe(right, left, y);
        await verify(
          `${tag(surface)}: a swipe to the left goes to step 2`,
          () => expect(walk).toHaveAttribute("data-step", WALK_STEPS[1]),
        );
        await swipe(left, right, y);
        await verify(
          `${tag(surface)}: a swipe to the right goes back to step 1`,
          () => expect(walk).toHaveAttribute("data-step", WALK_STEPS[0]),
        );
        for (const at of [1, 2]) {
          await page.locator(walkPart("next")).first().tap();
          await verify(
            `${tag(surface)}: a tap on Next shows step ${at + 1}`,
            () => expect(walk).toHaveAttribute("data-step", WALK_STEPS[at]),
          );
        }
        await audit(surface, "at the last step");
        await pinch(box);
        await verify(
          `${tag(surface)}: a pinch explores the board and offers Back to step`,
          async () => {
            await expect(walk).toHaveAttribute("data-exploring", "true");
            await expect(page.locator(walkPart("back")).first()).toBeVisible();
          },
        );
        await audit(surface, "while exploring");
        await shot(page, `whiteboard-access-g10-board-${theme}`);
        await page.locator(walkPart("back")).first().tap();
        await verify(
          `${tag(surface)}: a tap on Back to step ends exploring on the same step`,
          async () => {
            await expect(walk).not.toHaveAttribute("data-exploring", /.*/);
            await expect(walk).toHaveAttribute("data-step", WALK_STEPS[2]);
          },
        );

        // The story: the opening, the cover, the board's three steps as beats, a pinch, the end.
        const story = "the story story-wb";
        const at = (scene) => new RegExp(`#story/${storyWb}/${scene}(?:&.*)?$`);
        await page.goto(`${origin}/#story/${storyWb}`, {
          waitUntil: "domcontentloaded",
        });
        const opening = page.locator('[data-slot="explore-opening"]');
        await verify(`${tag(story)}: the story opens in ${theme}`, async () => {
          await expect(opening).toBeVisible({ timeout: 60000 });
          await expect(page.locator("html")).toHaveAttribute(
            "data-theme",
            theme,
          );
        });
        await audit(story, "at the opening", false);
        await opening.locator('[data-explore="start"]').tap();
        await expect(page).toHaveURL(at("s-open"), { timeout: 30000 });
        const pad = page.locator(
          '[data-slot="explore-scene"] [data-slot="story-pad"]',
        );
        await expect(pad).toBeVisible({ timeout: 30000 });
        await audit(story, "on the cover", false);
        const stage = page.locator(
          '[data-explore="stage"]:has([data-story-stage][data-scene="sc-board"])',
        );
        const sceneWalk = stage.locator(WALK).first();
        await pad.locator('[data-pad="next"]').tap();
        await verify(
          `${tag(story)}: Next enters the board scene at its first step`,
          async () => {
            await expect(page).toHaveURL(at("sc-board"), { timeout: 30000 });
            await expect(sceneWalk).toHaveAttribute(
              "data-step",
              WALK_STEPS[0],
              {
                timeout: 60000,
              },
            );
          },
        );
        await audit(story, "at the scene's step 1");
        const sceneBox = await stage
          .locator('[data-slot="whiteboard-scene"]')
          .first()
          .boundingBox();
        await pinch(sceneBox);
        const sceneBack = stage.locator(walkPart("back")).first();
        await verify(
          `${tag(story)}: a pinch explores the scene's board and offers Back to step`,
          async () => {
            await expect(sceneWalk).toHaveAttribute("data-exploring", "true");
            await expect(sceneBack).toBeVisible();
          },
        );
        await audit(story, "while exploring the scene");
        await shot(page, `whiteboard-access-g10-story-${theme}`);
        await sceneBack.tap();
        await verify(
          `${tag(story)}: a tap on Back to step ends exploring on step 1`,
          async () => {
            await expect(sceneWalk).not.toHaveAttribute("data-exploring", /.*/);
            await expect(sceneWalk).toHaveAttribute("data-step", WALK_STEPS[0]);
          },
        );
        for (const step of [1, 2]) {
          await pad.locator('[data-pad="next"]').tap();
          await verify(
            `${tag(story)}: Next shows the scene's step ${step + 1}`,
            () =>
              expect(sceneWalk).toHaveAttribute("data-step", WALK_STEPS[step]),
          );
          await audit(story, `at the scene's step ${step + 1}`);
        }
        await pad.locator('[data-pad="next"]').tap();
        await verify(
          `${tag(story)}: Next after the last step leaves the board for the end`,
          () => expect(page).toHaveURL(at("s-end"), { timeout: 30000 }),
        );
        await audit(story, "at the end", false);

        // The document: six placed boards, each scrolled to; a figure's lightbox.
        const doc = "the document doc-embeds";
        await page.goto(`${origin}/#m/doc/${docEmbeds}`, {
          waitUntil: "domcontentloaded",
        });
        await page.reload({ waitUntil: "domcontentloaded" });
        const figures = page.locator(FIGURE);
        await verify(
          `${tag(doc)}: the document opens in ${theme} with six placed boards`,
          async () => {
            await expect(figures).toHaveCount(6, { timeout: 60000 });
            await expect(page.locator("html")).toHaveAttribute(
              "data-theme",
              theme,
            );
          },
        );
        await audit(doc, "at the top", false);
        for (let n = 0; n < 6; n += 1) {
          const figure = figures.nth(n);
          await figure.scrollIntoViewIfNeeded();
          await verify(
            `${tag(doc)}: figure ${n + 1} is drawn once scrolled to`,
            () =>
              expect(figure.locator(PICTURE)).toBeVisible({ timeout: 60000 }),
          );
          await audit(doc, `at figure ${n + 1}`);
        }
        const first = figures.nth(0);
        await first.scrollIntoViewIfNeeded();
        await first.locator(PICTURE).tap();
        const lightbox = page.locator(LIGHTBOX);
        await verify(
          `${tag(doc)}: a tap on a placed board opens its lightbox`,
          () => expect(lightbox).toBeVisible({ timeout: 30000 }),
        );
        await audit(doc, "in the lightbox", true, false);
        await shot(page, `whiteboard-access-g10-lightbox-${theme}`);
        await lightbox
          .getByRole("button", { name: WORDS.close, exact: true })
          .tap();
        await verify(`${tag(doc)}: a tap on Close ends the lightbox`, () =>
          expect(lightbox).toHaveCount(0, { timeout: 10000 }),
        );

        // DG-616: every listed chrome control was met, each time 44 x 44 at least and on screen.
        for (const label of Object.keys(CHROME_LISTED)) {
          const seen = listedSeen.get(label) ?? [];
          const short = seen.filter(
            ([, w, h, left, pastRight]) =>
              w < FINGER || h < FINGER || left < 0 || pastRight,
          );
          record(
            `${tag("the shared chrome")}: ${label} is ${FINGER} x ${FINGER} CSS px at least, wholly on the screen, wherever it shows (DG-616)`,
            seen.length > 0 && short.length === 0,
            seen.length === 0
              ? "never shown at a G10 stop"
              : `${seen.length} seen; below ${FINGER} px or off the screen: ${
                  short
                    .slice(0, 6)
                    .map(
                      ([at, w, h, left, pastRight]) =>
                        `${w}x${h} at x=${left}${pastRight ? ", past the right edge" : ""} (${at})`,
                    )
                    .join(" | ") || "none"
                }`,
          );
        }
      } finally {
        await context.close();
      }
    });
  }

  // ── G11: reduced motion ────────────────────────────────────────────────────────────────
  /**
   * The motion probes of the earlier items, in one browser profile that prefers `motion`. With
   * `"no-preference"` each probe has to see motion, or its silence under `"reduce"` would prove
   * nothing; with `"reduce"` none may see any.
   */
  const motionRun = async (motion, judge) => {
    const id = await shared.board(`wb-small G11 ${motion} ${stamp}`);
    const context = await ownProfile(author, { reducedMotion: motion });
    try {
      const page = await context.newPage();
      await page.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
      await wearTheme(page, origin, light);
      const motionDuring = async (roots, action, after = 150) => {
        await page.evaluate(watchMotion, roots);
        await action();
        await page.waitForTimeout(after);
        return page.evaluate(() => window.__walkMotion.stop());
      };
      const EDITING = [EDITOR, MENU, '[role="menu"]'];

      // DG-541 and DG-537: a link to a frame of wb-walk, opened from Home: the place's highlight
      // pulses and the tiles fade in, unless motion is reduced.
      await judge(
        "a scoped link (the place highlight and the tiles' entrance)",
        await motionDuring(
          [VIEW],
          async () => {
            await page.evaluate(
              ([board]) => {
                window.location.hash = `#m/doc/${board}&frame=f-store`;
              },
              [wbWalk],
            );
            await expect(page.locator(VIEW)).toHaveAttribute(
              "data-state",
              "ready",
              {
                timeout: 60000,
              },
            );
            await expect(
              page.locator(
                `${VIEW} [data-whiteboard-item="tile"][data-id="p-diagram"]`,
              ),
            ).toHaveAttribute("data-tile-state", "ready", { timeout: 60000 });
          },
          600,
        ),
      );

      // DG-539 W11: Next moves the reader's camera to the step; reduced, a cut.
      await openBoard(page, origin, wbWalk);
      const walk = page.locator(WALK).first();
      await page.locator(walkPart("next")).first().click();
      await expect(walk).toHaveAttribute("data-step", WALK_STEPS[0]);
      await page.waitForTimeout(800);
      const camera = { before: await cameraOf(page, VIEW) };
      const glide = await motionDuring([VIEW], async () => {
        await page.locator(walkPart("next")).first().click();
        await twoFrames(page);
        camera.cut = await cameraOf(page, VIEW);
        await page.waitForTimeout(800);
        camera.later = await cameraOf(page, VIEW);
      });
      await judge("Next in the reader's walkthrough", glide, camera);

      // DG-534 E16: create, delete, the board menu and the Shape menu.
      await openEditor(page, id);
      const before = await drawnIds(page);
      await page.locator(EDITOR).focus();
      await page.keyboard.press("N");
      await judge(
        "creating a sticky",
        await motionDuring(EDITING, async () => {
          await page.keyboard.press("Enter");
          await expect(page.locator(FIELD)).toBeFocused();
        }),
      );
      await page.keyboard.press("Escape");
      await expect(page.locator(FIELD)).toHaveCount(0);
      const sticky = added(before, await drawnIds(page));
      check(`${who} (G11, ${motion}): the sticky is made`, Boolean(sticky));
      await judge(
        "deleting it",
        await motionDuring(EDITING, async () => {
          await page.keyboard.press("Delete");
          await expect(
            page.locator(`${EDITOR} g[data-object="${sticky}"]`),
          ).toHaveCount(0);
        }),
      );
      await judge(
        "opening the board menu",
        await motionDuring(EDITING, async () => {
          await page.keyboard.press("Shift+F10");
          await expect(page.locator(MENU)).toBeVisible();
        }),
      );
      await page.keyboard.press("Escape");
      await expect(page.locator(MENU)).toHaveCount(0);
      const rect = page.locator('[data-shape="rect"]');
      await judge(
        "opening the Shape menu",
        await motionDuring(EDITING, async () => {
          await toolButton(page, WORDS.shape).click();
          await expect(rect).toBeVisible();
        }),
      );
      await page.keyboard.press("Escape");
      await expect(rect).toHaveCount(0);

      // DG-536 P14: Tidy's Apply moves the objects; reduced, at once.
      await page.locator(EDITOR).focus();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Shift+F10");
      await page.locator('[data-menu-entry="board-tidy"]').click();
      await expect(page.locator(GHOST).first()).toBeVisible();
      const drawing = {};
      const tidy = await motionDuring(EDITING, async () => {
        await page.getByRole("button", { name: "Apply", exact: true }).click();
        await twoFrames(page);
        drawing.early = await page.locator(OBJECTS).evaluateAll(readDrawing);
        await expect(page.locator(GHOST)).toHaveCount(0);
        await page.waitForTimeout(800);
        drawing.later = await page.locator(OBJECTS).evaluateAll(readDrawing);
      });
      await judge("Tidy's Apply", tidy, {
        changes: drawingChanges(drawing.early, drawing.later),
      });

      // The editor's Fit (Mod+0) after a pan: the camera glides; reduced, a cut.
      const canvas = await page.locator(EDITOR).boundingBox();
      await page.mouse.move(
        canvas.x + canvas.width / 2,
        canvas.y + canvas.height / 2,
      );
      await page.mouse.wheel(0, 600);
      await page.waitForTimeout(800);
      await page.locator(EDITOR).focus();
      const fit = { before: await cameraOf(page, EDITOR) };
      const fitMotion = await motionDuring(EDITING, async () => {
        await page.keyboard.press("ControlOrMeta+0");
        await twoFrames(page);
        fit.cut = await cameraOf(page, EDITOR);
        await page.waitForTimeout(800);
        fit.later = await cameraOf(page, EDITOR);
      });
      await judge("Fit (Mod+0) in the editor", fitMotion, fit);
      await shot(page, `whiteboard-access-g11-${motion}`);
    } finally {
      await context.close();
    }
  };

  await part("G11 motion allowed", async () => {
    const tag = `${who} (G11, Author, ${light}, motion allowed, the probe's control run)`;
    await motionRun("no-preference", async (step, durations, extra) => {
      const seen = durations.slice(0, 6).join("; ") || "nothing";
      if (extra?.changes)
        record(
          `${tag}: ${step} — the objects are still moving two frames after it, so the probe can see a glide`,
          extra.changes.length > 0,
          extra.changes.slice(0, 3).join(" | ") ||
            "no object moved after two frames",
        );
      else if (extra?.before)
        record(
          `${tag}: ${step} — the camera is still on its way two frames after it, so the probe can see a glide`,
          extra.cut !== extra.before && extra.cut !== extra.later,
          `${extra.before}, then ${extra.cut}, then ${extra.later}`,
        );
      else if (step === "creating a sticky" || step.startsWith("a scoped link"))
        record(
          `${tag}: ${step} — the probe sees an animation running`,
          durations.some((one) => one.includes(" running ")),
          seen,
        );
      else console.log(`  motion allowed, ${step}: ${seen}`);
    });
  });

  await part("G11 reduced motion", async () => {
    const tag = `${who} (G11, Author, ${light}, prefers-reduced-motion: reduce)`;
    await motionRun("reduce", async (step, durations, extra) => {
      record(
        `${tag}: ${step} — no transition or animation over 1 ms on the board or its menus`,
        durations.length === 0,
        durations.slice(0, 6).join("; "),
      );
      if (extra?.changes)
        record(
          `${tag}: ${step} — every object is in its final place two frames after it`,
          extra.changes.length === 0,
          extra.changes.slice(0, 3).join(" | "),
        );
      else if (extra?.before)
        record(
          `${tag}: ${step} — the camera cuts: two frames after it, it is where it stays`,
          extra.cut !== extra.before && extra.cut === extra.later,
          `${extra.before}, then ${extra.cut}, then ${extra.later}`,
        );
    });
  });

  check(
    `${who} and ${other}: every access part (G9, G10 Light and Dark, G11) ran to its end`,
    failures.length === 0,
    failures.join(" | "),
  );
  check(
    `${who} and ${other}: the access pages raised no script error`,
    errors.length === 0,
    errors.slice(0, 5).join(" | "),
  );
}
