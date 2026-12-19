/**
 * DG-544 G5 and G7: the whiteboard launch journey in the browser, end to end, with two readers at
 * every stop.
 *
 * The Author (Chris) makes a new board from New asset, draws a grid and fills four of its cells
 * through their plus with Atlas assets (a diagram, a document, an image, and a document in a
 * folder the Reader may not open), adds a sticky note, draws a frame around the grid, and adds
 * three walkthrough steps (the frame, the sticky note, a drawn area). The stored board has the
 * journey's shape (`whiteboard-journey-shape.mjs`), the same one the MCP suite
 * (`scripts/integration/managed-mcp-whiteboard-journey.test.mjs`) asserts. The Author then places
 * the frame in a Document through the reference picker, adds the board to a Story from the story
 * map, copies a review link to the frame, comments on it, and the Document goes to PDF.
 *
 * At every stop (the board, the Document, the Story, the review link, the PDF) two people read:
 * the Reader (Dana), who may not read the closed document, sees its placeholder, and its title and
 * words are nowhere in the page; the second reader (the administrator, who owns the closed folder)
 * sees its words.
 *
 * G7: the closed document then gains a revision nobody approved. The board's live placement shows
 * it to its owner only; the Author, who reads its publication, still sees the approved words, and
 * the Reader the placeholder. The approved route (the Document's figure, the Story's approved
 * view) shows the approved words to the owner too.
 *
 * Fixtures and access are set up through the API; the journey's actions are the browser's.
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `whiteboardJourneyWalk`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { parse } from "yaml";
import { layoutCells } from "../../../src/spec/whiteboard-layout.mjs";
import {
  loadWhiteboard,
  normalizeWhiteboard,
} from "../../../src/spec/whiteboard-source.mjs";
import { createWindow } from "./create-window.mjs";
import { pdfText } from "./pdf-text.mjs";
import {
  EDITOR,
  VIEW,
  openBoard,
  sharedBoards,
} from "./whiteboard-walk-boards.mjs";
import {
  JOURNEY_FRAME_TITLE,
  JOURNEY_SHAPE,
  journeyShape,
} from "./whiteboard-journey-shape.mjs";

const DESK = { width: 1440, height: 1000 };
const CAMERA = '[data-slot="whiteboard-camera"]';
const MENU = '[data-slot="whiteboard-layout-menu"]';
const ADD_IN_CELL = '[data-slot="whiteboard-cell-add"]';
const CELL_MENU = '[data-slot="whiteboard-cell-menu"]';
const FIELD = '[data-slot="whiteboard-text-field"]';
const PICKER = '[data-slot="reference-picker"]';
const SEARCH = '[data-slot="search-modal"][data-search-mode="reference"]';
const SAVE_STATUS = '[data-slot="managed-save-status"]';
const EDIT = '[data-slot="managed-document-edit"]';
const OUTLINE = '[data-slot="whiteboard-outline"]';
const WALKTHROUGH_TAB = '[data-slot="whiteboard-walkthrough-tab"]';
const STEP_ADD = '[data-slot="whiteboard-step-add"]';
const STEP_DRAW = '[data-slot="whiteboard-step-draw"]';
const STEP_CARDS = '[data-slot="whiteboard-step-card"]';
const CONTEXT_MENU = '[data-slot="whiteboard-context-menu"]';
const HIGHLIGHT = '[data-slot="whiteboard-place-highlight"]';
const FIGURE = 'figure[data-slot="document-embed"][data-figure="whiteboard"]';
const PRINT = '[data-slot="document-print-surface"]';
const EXPORT = '[data-slot="board-export"]:visible';
const EXPORT_DIALOG = '[data-slot="board-export-dialog"]';

/** The closed document's title and words: the Reader must never meet them. */
const SECRET_TITLE = "Sablewick ledger";
const SECRET_V1 = "Quorrelmoss";
/** The closed document's revision nobody approved (G7). */
const SECRET_V2 = "Thistlebrand";
/** `TILE_LABELS.restricted`, white space left out (the tile wraps it across lines). */
const PLACEHOLDER = "Youdonothaveaccesstothisitem.";

/** Board points of the journey, in board units; the panel of steps covers the right side. */
const GRID_FROM = [-480, -320];
const GRID_TO = [480, 320];
const STICKY_AT = [-720, 0];
const FRAME_FROM = [-520, -380];
const FRAME_TO = [520, 360];
const AREA_FROM = [-360, -220];
const AREA_TO = [40, 200];
/** The middle of everything the journey draws. */
const MIDDLE = [-140, -10];
const ZOOM = 0.6;

const squeeze = (text) => String(text ?? "").replace(/\s+/g, "");
const layoutsOf = (yaml) =>
  normalizeWhiteboard(parse(yaml)).objects.filter(
    ({ type }) => type === "layout",
  );
const objectsOf = (yaml) => parse(yaml)?.objects ?? [];
const centre = ({ x, y, w, h }) => [x + w / 2, y + h / 2];

export async function runWhiteboardJourneyWalk(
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
    verify,
    shot,
    folderPrincipal,
    ownPrincipal,
    personalRootId,
    headOf,
    openDocumentEditor,
    openStoryMap,
    storyHead,
    saveSettles,
    productImageAsset,
    solidPng,
    homeActions,
    openSidebarFolderMenu,
    renderService,
    skip,
    evidence,
  },
) {
  const stamp = randomUUID().slice(0, 8);
  const who = `${authorName.split(" ")[0]} (journey)`;
  const readerWho = readerName.split(" ")[0];
  const ownerWho = adminName.split(" ")[0];
  const people = [author, reader, admin];
  const viewports = people.map((page) => page.viewportSize());
  const errors = [];
  const listen = (error) => errors.push(error.message);
  for (const page of people) page.on("pageerror", listen);

  // ── Browser helpers ─────────────────────────────────────────────────────────────────────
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
  const screen = async (page, [x, y], scope = EDITOR) => {
    const [t, box] = await Promise.all([
      camera(page, scope),
      page.locator(scope).boundingBox(),
    ]);
    return [box.x + t.x + x * t.k, box.y + t.y + y * t.k];
  };
  const clickAt = async (page, point, scope = EDITOR, options = {}) =>
    page.mouse.click(...(await screen(page, point, scope)), options);
  const drag = async (page, from, to) => {
    const start = await screen(page, from);
    const end = await screen(page, to);
    await page.mouse.move(...start);
    await page.mouse.down();
    await page.mouse.move((start[0] + end[0]) / 2, (start[1] + end[1]) / 2, {
      steps: 4,
    });
    await page.mouse.move(...end, { steps: 4 });
    await page.mouse.up();
  };
  /** Zooms with Mod+wheel to `ZOOM`, then pans with the wheel until `MIDDLE` is in the middle. */
  const frameTheJourney = async (page) => {
    const canvas = page.locator(EDITOR);
    const box = await canvas.boundingBox();
    for (let i = 0; i < 30; i += 1) {
      const { k } = await camera(page, EDITOR);
      if (Math.abs(k - ZOOM) < 0.001) break;
      await canvas.dispatchEvent("wheel", {
        ctrlKey: true,
        deltaY: Math.max(-100, Math.min(100, Math.log(k / ZOOM) / 0.002)),
        clientX: box.x + box.width / 2,
        clientY: box.y + box.height / 2,
        bubbles: true,
        cancelable: true,
      });
    }
    const mid = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(...mid);
    const at = await screen(page, MIDDLE);
    await page.mouse.wheel(at[0] - mid[0], at[1] - mid[1]);
    await expect
      .poll(async () => {
        const [a, b] = await Promise.all([
          screen(page, [-800, -400]),
          screen(page, [540, 380]),
        ]);
        return (
          a[0] >= box.x &&
          a[1] >= box.y &&
          b[0] <= box.x + box.width &&
          b[1] <= box.y + box.height
        );
      })
      .toBe(true);
  };
  const toolButton = (page, name) =>
    page
      .getByRole("group", { name: "Whiteboard tools", exact: true })
      .getByRole("button", { name, exact: true });
  /** Types into the open text field and leaves it with Escape. */
  const type = async (page, words) => {
    await expect(page.locator(FIELD)).toBeFocused({ timeout: 10000 });
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(words);
    await page.keyboard.press("Escape");
    await expect(page.locator(FIELD)).toHaveCount(0);
  };
  /** The stored text once `done` accepts it and nothing is left to save. */
  const stored = async (page, id, done) => {
    let yaml = "";
    await expect(async () => {
      yaml = (await headOf(page, id)).yaml ?? "";
      expect(done(yaml)).toBe(true);
    }).toPass({ timeout: 60000 });
    await page.waitForTimeout(1200);
    await expect(page.locator(SAVE_STATUS)).toHaveAttribute(
      "data-status",
      "saved",
      { timeout: 30000 },
    );
    return (await headOf(page, id)).yaml ?? "";
  };
  const tile = (page, scope, id) =>
    page
      .locator(`${scope} [data-whiteboard-item="tile"][data-id="${id}"]`)
      .first();
  /** What a tile says, white space left out. */
  const tileWords = async (page, scope, id) =>
    squeeze(await tile(page, scope, id).textContent());
  const pageHtml = (page) =>
    page.evaluate(() => document.documentElement.outerHTML);

  /** The Reader: the closed placement is the placeholder; its title and words are nowhere. */
  const readerSees = async (page, scope, where, others = true) => {
    await verify(
      `${readerWho} (${where}): the closed document's placement is the placeholder`,
      async () => {
        await expect(tile(page, scope, placed.restricted)).toHaveAttribute(
          "data-tile-state",
          "restricted",
          { timeout: 60000 },
        );
        await expect
          .poll(() => tileWords(page, scope, placed.restricted), {
            timeout: 30000,
          })
          .toContain(PLACEHOLDER);
      },
    );
    if (others)
      await verify(
        `${readerWho} (${where}): the diagram, the document and the image open`,
        async () => {
          for (const role of ["diagram", "document", "image"])
            await expect(tile(page, scope, placed[role])).toHaveAttribute(
              "data-tile-state",
              "ready",
              { timeout: 60000 },
            );
        },
      );
    const html = await pageHtml(page);
    check(
      `${readerWho} (${where}): the page holds neither the closed document's title nor its words`,
      !html.includes(SECRET_TITLE) &&
        !html.includes(SECRET_V1) &&
        !html.includes(SECRET_V2),
      [SECRET_TITLE, SECRET_V1, SECRET_V2]
        .filter((word) => html.includes(word))
        .join(", "),
    );
  };
  /** A reader of the closed document: the placement shows `words`, never `not`. */
  const ownerSees = async (page, scope, where, words, not, name = ownerWho) => {
    const what = `${name} (${where}): the closed document's placement shows "${words}"${not ? `, not "${not}"` : ""}`;
    const placement = tile(page, scope, placed.restricted);
    await verify(`${what} (the placement is ready)`, () =>
      expect(placement).toHaveAttribute("data-tile-state", "ready", {
        timeout: 60000,
      }),
    );
    let seen = "";
    await expect
      .poll(
        async () => {
          seen = await tileWords(page, scope, placed.restricted);
          return seen.includes(words);
        },
        { timeout: 60000 },
      )
      .toBe(true)
      .catch(() => {});
    check(
      what,
      seen.includes(words) && !(not && seen.includes(not)),
      seen.slice(0, 200),
    );
  };

  // ── API helpers (setup only) ────────────────────────────────────────────────────────────
  const store = async (page, folderId, kind, title, yaml) => {
    const made = await api(page, "POST", "/api/v1/documents", {
      folderId,
      title,
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    check(
      `Setup: "${title}" is stored`,
      made.status === 201 && typeof made.body?.id === "string",
      `${made.status} ${made.body?.code ?? ""}`,
    );
    return made.body.id;
  };
  /** The owner proposes the head of `id` and approves it. */
  const approve = async (page, id, label) => {
    const now = await api(page, "GET", `/api/v1/documents/${id}`);
    const expected = now.body?.publicationId ?? null;
    const proposal = await api(page, "POST", "/api/v1/proposals", {
      targetDocumentId: id,
      submittedDocumentId: id,
      submittedRevisionId: now.body?.headRevisionId,
      expectedPublicationId: expected,
      summary: "Published by its owner (journey walk).",
    });
    const review = await api(
      page,
      "GET",
      `/api/v1/proposals/${proposal.body?.id}`,
    );
    const approval = await api(
      page,
      "POST",
      `/api/v1/proposals/${proposal.body?.id}/approve`,
      {
        expectedPublicationId: expected,
        submittedRevisionId: now.body?.headRevisionId,
        comment: "Approved (journey walk).",
      },
      { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
    );
    check(
      `Setup: ${label} is approved`,
      proposal.status === 201 && approval.status === 201,
      `${proposal.status} ${proposal.body?.code ?? ""} ${approval.status} ${approval.body?.code ?? ""}`,
    );
  };
  const publishedIfNot = async (page, id, label) => {
    const now = await api(page, "GET", `/api/v1/documents/${id}`);
    if (!now.body?.publicationId) await approve(page, id, label);
  };

  /** The placement ID of each role on the board. */
  const placed = {};
  try {
    for (const page of people) await page.setViewportSize(DESK);
    // ── Setup: two folders, the sources, all approved ──────────────────────────────────────
    const journeyName = `Journey ${stamp}`;
    // Both folders are team folders (top level, made by the administrator): a reader there
    // reads approved versions only. In a Personal area a reader reads drafts too (owner decision
    // 2026-10-24, `readsPersonalDrafts` in server/managed/policy.mjs).
    const journey = await sharedBoards(
      { admin, api, check, folderPrincipal, ownPrincipal, personalRootId },
      journeyName,
      [
        { name: authorName, role: "folder-owner" },
        { name: readerName, role: "reader" },
      ],
      { parentId: null },
    );
    const closed = await sharedBoards(
      { admin, api, check, folderPrincipal, ownPrincipal, personalRootId },
      `Journey closed ${stamp}`,
      [{ name: authorName, role: "reader" }],
      { parentId: null },
    );
    const titles = {
      diagram: `Journey diagram ${stamp}`,
      document: `Journey brief ${stamp}`,
      image: `Journey image ${stamp}`,
      restricted: `${SECRET_TITLE} ${stamp}`,
    };
    const sources = {
      diagram: await store(
        author,
        journey.folderId,
        "diagram",
        titles.diagram,
        `diagram: "1"\ntitle: Journey diagram\nnodes:\n  - { id: a, title: Gateway }\n  - { id: b, title: Store }\n`,
      ),
      document: await store(
        author,
        journey.folderId,
        "doc",
        titles.document,
        `# ${titles.document}\n\nThe launch brief names who owns each step.\n`,
      ),
      restricted: await store(
        admin,
        closed.folderId,
        "doc",
        titles.restricted,
        `# ${titles.restricted}\n\n${SECRET_V1} keeps the launch ledger.\n`,
      ),
    };
    const image = await productImageAsset(
      author,
      journey.folderId,
      titles.image,
      { bytes: solidPng(160, 120, [40, 120, 200]), contentType: "image/png" },
    );
    check("Setup: the image asset is stored", image.ok, image.status);
    sources.image = image.id;
    for (const role of ["diagram", "document", "image"])
      await publishedIfNot(author, sources[role], titles[role]);
    await approve(admin, sources.restricted, "the closed document");
    for (const [role, id] of Object.entries(sources)) {
      const as = role === "restricted" ? admin : author;
      const now = await api(as, "GET", `/api/v1/documents/${id}`);
      check(
        `Setup: the ${role} source is published`,
        typeof now.body?.publicationId === "string",
        `${now.status} ${now.body?.publicationId}`,
      );
    }
    const roles = Object.fromEntries(
      Object.entries(sources).map(([role, id]) => [id.toLowerCase(), role]),
    );
    const notesIntro = `The launch plan, ${stamp}.`;
    const notes = await store(
      author,
      journey.folderId,
      "doc",
      `Journey notes ${stamp}`,
      `# Journey notes ${stamp}\n\n${notesIntro}\n\nAfter the board.\n`,
    );
    const storyTitle = `Journey story ${stamp}`;
    const madeStory = await api(author, "POST", "/api/v1/stories", {
      folderId: journey.folderId,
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
        "      stops: [s-open, s-end]",
        "  connections:",
        "    - { id: cn-1, from: s-open, to: s-end, meaning: continue }",
        "---",
        "",
        "--- {#s-open layout=cover}",
        `# ${storyTitle}`,
        "",
        "--- {#s-end layout=cover}",
        "# Thank you",
        "",
      ].join("\n"),
    });
    check(
      "Setup: the story is stored",
      madeStory.status === 201 && typeof madeStory.body?.id === "string",
      `${madeStory.status} ${JSON.stringify(madeStory.body ?? "").slice(0, 300)}`,
    );
    const story = madeStory.body.id;

    // ── G5 1: a new board from the journey folder's New asset… ──────────────────────────────
    // Home's New asset offers the Personal area only; a team folder's own menu starts the same
    // window with that folder chosen.
    const boardTitle = `Journey board ${stamp}`;
    await homeActions(author, origin, authorName);
    await openSidebarFolderMenu(author, journey.folderId);
    // The folder menu groups its create items under New (a submenu).
    await author.getByRole("menuitem", { name: "New", exact: true }).click();
    const newAsset = author.getByRole("menuitem", {
      name: "New asset…",
      exact: true,
    });
    await verify(
      `${who}: the journey folder's New menu offers New asset…`,
      () => expect(newAsset).toBeVisible({ timeout: 10000 }),
    );
    await newAsset.click();
    const window = createWindow(author);
    const create = await window.opened();
    await window.typeButton("whiteboard").click();
    await window.nameField.fill(boardTitle);
    await expect(window.picker).toContainText(journeyName, { timeout: 30000 });
    await window.submit.click();
    await expect(create).toBeHidden({ timeout: 30000 });
    const shown = author.locator('[data-slot="managed-document"]');
    await expect(shown).toBeVisible({ timeout: 60000 });
    const board = await shown.getAttribute("data-managed-document-id");
    const madeBoard = await api(author, "GET", `/api/v1/documents/${board}`);
    check(
      `${who}: New asset makes an empty whiteboard in the journey folder`,
      madeBoard.body?.kind === "whiteboard" &&
        madeBoard.body?.folderId === journey.folderId,
      `${madeBoard.status} ${madeBoard.body?.kind} ${madeBoard.body?.folderId}`,
    );
    await expect(author.locator(VIEW)).toHaveAttribute("data-state", "empty", {
      timeout: 60000,
    });
    await author.locator(EDIT).click();
    await expect(author.locator(EDITOR)).toBeVisible({ timeout: 30000 });
    await expect(author.locator(`${EDITOR} ${CAMERA}`)).toHaveAttribute(
      "data-transform",
      /scale\(/,
    );
    await frameTheJourney(author);

    // ── G5 2: a grid, and four cells filled through their plus ─────────────────────────────
    await toolButton(author, "Layout").click();
    await author.locator(`${MENU} [data-layout="grid"]`).click();
    await expect(author.locator(MENU)).toHaveCount(0);
    await drag(author, GRID_FROM, GRID_TO);
    let yaml = await stored(
      author,
      board,
      (text) => layoutsOf(text).length === 1,
    );
    const [grid] = layoutsOf(yaml);
    const cells = layoutCells(grid);
    check(
      `${who}: the grid is stored with six cells`,
      grid.layout === "grid" && cells.length === 6,
      `${grid.layout} ${cells.length}`,
    );
    for (const [n, role] of [
      "diagram",
      "document",
      "image",
      "restricted",
    ].entries()) {
      await verify(
        `${who}: the plus of cell ${n + 1} places the ${role} from the reference picker`,
        async () => {
          await author.mouse.move(
            ...(await screen(author, centre(cells[n].box))),
          );
          await author.locator(ADD_IN_CELL).click();
          await author.locator(`${CELL_MENU} [data-cell-add="asset"]`).click();
          await expect(author.locator(PICKER)).toBeVisible({ timeout: 30000 });
          await author
            .locator(`${PICKER} [data-slot="reference-search"]`)
            .fill(titles[role]);
          const row = author
            .locator(
              `${SEARCH} [data-search-row="reference"][data-search-id="${sources[role]}"]`,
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
          yaml = await stored(
            author,
            board,
            (text) =>
              (layoutsOf(text)[0]?.cells[n]?.members ?? []).length === 1,
          );
          const [member] = layoutsOf(yaml)[0].cells[n].members;
          const object = objectsOf(yaml).find((item) => item.id === member);
          expect(object).toMatchObject({
            type: "placement",
            asset: sources[role],
          });
          placed[role] = member;
        },
      );
    }

    // ── G5 3: a sticky note and a frame around the grid ───────────────────────────────────
    await author.keyboard.press("Escape");
    await toolButton(author, "Sticky note").click();
    await clickAt(author, STICKY_AT);
    await type(author, "Launch owners");
    yaml = await stored(author, board, (text) =>
      objectsOf(text).some(
        (o) => o.type === "sticky" && o.text === "Launch owners",
      ),
    );
    await toolButton(author, "Layout").click();
    await author.getByRole("menuitemradio", { name: /^Frame/ }).click();
    await drag(author, FRAME_FROM, FRAME_TO);
    await type(author, JOURNEY_FRAME_TITLE);
    yaml = await stored(author, board, (text) =>
      objectsOf(text).some(
        (o) => o.type === "frame" && o.title === JOURNEY_FRAME_TITLE,
      ),
    );
    const frame = objectsOf(yaml).find((o) => o.type === "frame");
    const sticky = objectsOf(yaml).find((o) => o.type === "sticky");
    const band16 = [frame.box.x + 60, frame.box.y + 16];

    // ── G5 4: three walkthrough steps ─────────────────────────────────────────────────────
    const outline = author.locator(OUTLINE);
    if ((await outline.getAttribute("data-state")) !== "open")
      await author.locator('[data-slot="whiteboard-outline-toggle"]').click();
    await expect(outline).toHaveAttribute("data-state", "open");
    await author.locator(WALKTHROUGH_TAB).click();
    await expect(author.locator(WALKTHROUGH_TAB)).toHaveAttribute(
      "data-state",
      "active",
    );
    await clickAt(author, band16);
    await expect(author.locator(STEP_ADD)).not.toHaveAttribute(
      "aria-disabled",
      /.*/,
    );
    await author.locator(STEP_ADD).click();
    await expect(author.locator(STEP_CARDS)).toHaveCount(1);
    await author
      .locator('[data-slot="whiteboard-step-form"] [data-step-title]')
      .fill("The launch frame");
    await author.locator('[data-slot="whiteboard-step-save"]').click();
    await clickAt(author, centre(sticky.box));
    await author.locator(STEP_ADD).click();
    await expect(author.locator(STEP_CARDS)).toHaveCount(2);
    await author.locator(STEP_DRAW).click();
    await expect(author.locator(STEP_DRAW)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await drag(author, AREA_FROM, AREA_TO);
    await verify(
      `${who}: the walkthrough has three cards, the last an area`,
      async () => {
        await expect(author.locator(STEP_CARDS)).toHaveCount(3);
        await expect(author.locator(STEP_CARDS).nth(2)).toContainText("Area");
      },
    );
    yaml = await stored(
      author,
      board,
      (text) => (loadWhiteboard(text).board?.steps ?? []).length === 3,
    );
    await shot(author, "whiteboard-journey-editor");
    const shape = journeyShape(loadWhiteboard(yaml).board, roles);
    check(
      `${who}: the stored board has the journey's shape (as over MCP)`,
      JSON.stringify(shape) === JSON.stringify(JOURNEY_SHAPE),
      JSON.stringify(shape),
    );

    // ── Stop 1: the board ──────────────────────────────────────────────────────────────────
    await ownerSees(author, EDITOR, "editor", SECRET_V1, null, who);
    await author.locator(EDIT).click();
    await expect(author.locator(EDITOR)).toHaveCount(0, { timeout: 30000 });
    await approve(author, board, "the board");
    await openBoard(reader, origin, board);
    await readerSees(reader, VIEW, "board");
    await shot(reader, "whiteboard-journey-board-reader");
    await openBoard(admin, origin, board);
    await ownerSees(admin, VIEW, "board", SECRET_V1, null);

    // ── Stop 2: the frame in a Document ─────────────────────────────────────────────────────
    await author.goto(`${origin}/#m/doc/${notes}`, {
      waitUntil: "domcontentloaded",
    });
    await author.reload({ waitUntil: "domcontentloaded" });
    await openDocumentEditor(author);
    const visualChoice = author
      .locator('[data-slot="document-view-controls"] [data-editor="visual"]')
      .first();
    await expect(visualChoice).toBeVisible({ timeout: 60000 });
    if ((await visualChoice.getAttribute("aria-checked")) !== "true")
      await visualChoice.click();
    const prose = author.locator('[data-slot="markdown-visual"] .ProseMirror');
    await expect(prose).toBeVisible({ timeout: 60000 });
    await prose.getByText(notesIntro).click();
    await author.locator('[data-tool="insert"]:visible').first().click();
    await author.locator('[data-tool-choice="reference"]').first().click();
    const picker = author.locator(PICKER);
    await expect(picker).toBeVisible({ timeout: 30000 });
    await picker.locator('[data-filter="whiteboard"]').click();
    await picker
      .locator(`[data-slot="reference-results"] [data-tree-id="ws:${board}"]`)
      .click({ timeout: 60000 });
    const scope = picker.locator('[data-slot="whiteboard-scope"]');
    await expect(scope).toBeVisible({ timeout: 60000 });
    await scope.locator('[data-scope-mode="area"]').click();
    const areaPane = scope.locator('[data-slot="whiteboard-scope-area"]');
    await areaPane.getByRole("combobox").click();
    await author
      .getByRole("option", { name: JOURNEY_FRAME_TITLE, exact: true })
      .click();
    await picker.locator('[data-slot="reference-insert"]').click();
    await expect(picker).toBeHidden({ timeout: 30000 });
    const settings = author.locator('[data-slot="media-editor"]');
    if (await settings.isVisible().catch(() => false)) {
      await author.keyboard.press("Escape");
      await expect(settings).toBeHidden({ timeout: 30000 });
    }
    // The one `::whiteboard` line of the Document, whatever quoting the writer chose.
    const placedLine = (text) =>
      text
        .split("\n")
        .filter((line) => line.startsWith("::whiteboard{"))
        .join("\n");
    const framed = new RegExp(
      `^::whiteboard\\{ref="?ws/${board}"?\\s.*\\bscope="?frame:${frame.id}"?[\\s}]`,
    );
    let notesText = "";
    await expect
      .poll(
        async () => {
          notesText = (await headOf(author, notes)).yaml ?? "";
          return framed.test(placedLine(notesText));
        },
        { timeout: 60000 },
      )
      .toBe(true)
      .catch(() => {});
    check(
      `${who}: the Document stores the frame as one ::whiteboard line with scope frame:${frame.id}`,
      framed.test(placedLine(notesText)),
      placedLine(notesText) || notesText.slice(0, 300),
    );
    await saveSettles(author);
    await author.locator(EDIT).click();
    await approve(author, notes, "the Document");
    const readDocument = async (page) => {
      await page.goto(`${origin}/#m/doc/${notes}`, {
        waitUntil: "domcontentloaded",
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator(FIGURE)).toHaveCount(1, { timeout: 60000 });
    };
    await readDocument(reader);
    await readerSees(reader, FIGURE, "Document");
    await shot(reader, "whiteboard-journey-document-reader");
    await readDocument(admin);
    await ownerSees(admin, FIGURE, "Document", SECRET_V1, null);

    // ── Stop 3: the board in a Story ────────────────────────────────────────────────────────
    await openStoryMap(author, origin, story);
    const card = author.locator('.react-flow__node[data-id="s-open"]');
    await expect(card).toBeVisible({ timeout: 60000 });
    await card.hover();
    await card
      .locator('[data-slot="studio-card-add-after"]')
      .click({ timeout: 30000 });
    const chooser = author.locator('[data-slot="studio-chooser"]');
    await expect(chooser).toBeVisible({ timeout: 15000 });
    await chooser.locator('[data-kind="asset"]').click();
    await chooser.locator('input[data-slot="chooser-search"]').fill(boardTitle);
    const row = chooser
      .locator('[data-slot="chooser-assets"] [role="treeitem"]')
      .filter({ hasText: boardTitle });
    await expect(row).toHaveCount(1, { timeout: 30000 });
    await row.click();
    await chooser.locator('[data-slot="chooser-add"]').click();
    await expect(chooser).toBeHidden();
    await expect
      .poll(async () => (await storyHead(author, story)).yaml, {
        timeout: 30000,
      })
      .toContain("type: whiteboard");
    await saveSettles(author);
    const storyText = (await storyHead(author, story)).yaml;
    const scene = /type: whiteboard\n\s+id: (\S+)/.exec(storyText)?.[1];
    check(
      `${who}: the Story holds one whiteboard scene that names the board`,
      storyText.match(/type: whiteboard/g)?.length === 1 &&
        storyText.includes(`ref: ws/${board}`) &&
        typeof scene === "string",
      storyText.slice(0, 600),
    );
    await author.locator(EDIT).click();
    await approve(author, story, "the Story");
    const stage = `[data-story-stage][data-scene="${scene}"]:not([hidden]):not([data-stage-layer="leave"]):not([inert])`;
    const present = async (page, view = "") => {
      await page.goto(`${origin}/#story/${story}/${scene}&present${view}`, {
        waitUntil: "domcontentloaded",
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(
        page.locator('[data-slot="presenter-view"]'),
      ).toHaveAttribute("data-scene", scene, { timeout: 60000 });
      await expect(
        page.locator(`${stage} [data-slot="whiteboard-scene"]`).first(),
      ).toBeVisible({ timeout: 60000 });
    };
    await present(reader);
    await readerSees(reader, stage, "Story");
    await shot(reader, "whiteboard-journey-story-reader");
    await present(admin);
    await ownerSees(admin, stage, "Story", SECRET_V1, null);

    // ── Stop 4: a review link to the frame, and a comment on it ───────────────────────────
    await author
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"], {
        origin,
      });
    await openBoard(author, origin, board);
    const boardMenu = async (name) => {
      await clickAt(author, band16, VIEW, { button: "right" });
      await expect(author.locator(CONTEXT_MENU)).toBeVisible();
      await author
        .locator(CONTEXT_MENU)
        .getByRole("menuitem", { name, exact: true })
        .click();
    };
    await boardMenu("Copy link here");
    await expect(
      author.getByText("Link copied", { exact: true }).last(),
    ).toBeVisible();
    const link = await author.evaluate(() => navigator.clipboard.readText());
    check(
      `${who}: "Copy link here" on the frame copies the frame's review link`,
      link === `${origin}/#m/doc/${board}&frame=${frame.id}`,
      link,
    );
    const follow = async (page, name) => {
      await page.goto(link, { waitUntil: "domcontentloaded" });
      await verify(`${name} (review link): the frame is outlined`, () =>
        expect(page.locator(HIGHLIGHT)).toBeVisible({ timeout: 60000 }),
      );
    };
    await follow(reader, readerWho);
    await readerSees(reader, VIEW, "review link");
    await follow(admin, ownerWho);
    await ownerSees(admin, VIEW, "review link", SECRET_V1, null);
    await openBoard(author, origin, board);
    await boardMenu("Add comment here");
    const field = author.locator('[data-slot="comments-new"] textarea');
    await expect(field).toBeVisible();
    const remark = `Who signs off the launch frame? ${stamp}`;
    await field.fill(remark);
    const answered = author.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          `/api/v1/documents/${board}/comments`,
      { timeout: 30000 },
    );
    await field.press("ControlOrMeta+Enter");
    const comment = await answered;
    const threads = await api(
      author,
      "GET",
      `/api/v1/documents/${board}/comments?status=all`,
    );
    check(
      `${who}: the comment on the frame is stored`,
      comment.status() === 201 &&
        JSON.stringify(threads.body?.threads ?? []).includes(remark),
      `${comment.status()} ${threads.status}`,
    );

    // ── Stop 5: the PDFs ───────────────────────────────────────────────────────────────────
    const printDocument = async (page, name) => {
      await readDocument(page);
      await expect(tile(page, FIGURE, placed.restricted)).not.toHaveAttribute(
        "data-tile-state",
        "loading",
        { timeout: 60000 },
      );
      await page.evaluate(() => {
        window.__e2eJourneyPrint = { before: window.print, asked: false };
        window.print = () => {
          window.__e2eJourneyPrint.asked = true;
        };
      });
      try {
        await page
          .locator('[data-slot="diagram-toolbar"]')
          .getByRole("button", { name: "Export", exact: true })
          .click();
        await page.getByRole("menuitem", { name: "PDF", exact: true }).click();
        await page.waitForFunction(() => window.__e2eJourneyPrint.asked, null, {
          timeout: 120000,
        });
        await expect(page.locator(PRINT)).toBeVisible();
        await expect(
          page.locator(`${PRINT} [data-tile-state="loading"]`),
        ).toHaveCount(0, { timeout: 60000 });
        const pdf = await page.pdf({
          preferCSSPageSize: true,
          printBackground: true,
        });
        writeFileSync(join(evidence, `whiteboard-journey-${name}.pdf`), pdf);
        return squeeze(pdfText(pdf).pages.join("\n"));
      } finally {
        await page.evaluate(() => {
          window.print = window.__e2eJourneyPrint.before;
          window.dispatchEvent(new Event("afterprint"));
        });
      }
    };
    const readerPdf = await printDocument(reader, "document-reader");
    check(
      `${readerWho} (Document PDF): the PDF holds neither the closed document's title nor its words`,
      readerPdf.length > 0 &&
        !readerPdf.includes(squeeze(SECRET_TITLE)) &&
        !readerPdf.includes(SECRET_V1),
      readerPdf.slice(0, 300),
    );
    const ownerPdf = await printDocument(admin, "document-owner");
    check(
      `${ownerWho} (Document PDF): the PDF holds the closed document's words`,
      ownerPdf.includes(SECRET_V1),
      ownerPdf.slice(0, 300),
    );
    if (renderService) {
      const exportPdf = async (page, name) => {
        await openBoard(page, origin, board);
        await page.locator(EXPORT).first().click();
        const dialog = page.locator(EXPORT_DIALOG);
        await expect(dialog).toBeVisible({ timeout: 10000 });
        await dialog
          .locator('[data-slot="board-export-format"]')
          .getByRole("radio", { name: "PDF document", exact: true })
          .click();
        const choice = dialog.locator(
          '[data-slot="board-export-page-choice"][data-page="f0"] [role="checkbox"]',
        );
        if ((await choice.getAttribute("aria-checked")) !== "true")
          await choice.click();
        const [saved] = await Promise.all([
          page.waitForEvent("download", { timeout: 180000 }),
          dialog.locator('[data-slot="board-export-confirm"]').click(),
        ]);
        const path = join(evidence, `whiteboard-journey-board-${name}.pdf`);
        await saved.saveAs(path);
        await page.keyboard.press("Escape");
        return squeeze(pdfText(readFileSync(path)).pages.join("\n"));
      };
      const readerBoardPdf = await exportPdf(reader, "reader");
      check(
        `${readerWho} (board PDF): the exported frame holds neither the closed document's title nor its words`,
        readerBoardPdf.includes(squeeze(JOURNEY_FRAME_TITLE)) &&
          !readerBoardPdf.includes(squeeze(SECRET_TITLE)) &&
          !readerBoardPdf.includes(SECRET_V1),
        readerBoardPdf.slice(0, 300),
      );
      // DG-542: an export reads nothing but the board's own version; every placement stands as
      // its neutral placeholder for every reader (src/whiteboard/export/board-export-picture.tsx),
      // so the second reader's PDF holds the frame and no placed source's words either.
      const ownerBoardPdf = await exportPdf(admin, "owner");
      check(
        `${ownerWho} (board PDF): the exported frame draws the placements as neutral placeholders, as for the reader`,
        ownerBoardPdf.includes(squeeze(JOURNEY_FRAME_TITLE)) &&
          !ownerBoardPdf.includes(squeeze(SECRET_TITLE)) &&
          !ownerBoardPdf.includes(SECRET_V1) &&
          ownerBoardPdf === readerBoardPdf,
        ownerBoardPdf.slice(0, 300),
      );
    } else
      skip(
        "The journey's board PDF from the Export dialog (G5): the walk's server has no render service, so the journey's PDF was proven through the Document's print only",
      );

    // ── G7: a revision nobody approved ─────────────────────────────────────────────────────
    await closed.save(
      sources.restricted,
      `# ${titles.restricted}\n\n${SECRET_V2} replaces the launch ledger.\n`,
    );
    // A fresh load: each page has had the board open, and a hash change alone keeps its tiles.
    const reopen = async (page) => {
      await openBoard(page, origin, board);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator(VIEW)).toHaveAttribute("data-state", "ready", {
        timeout: 60000,
      });
    };
    await reopen(admin);
    await ownerSees(admin, VIEW, "G7, live board", SECRET_V2, SECRET_V1);
    await reopen(author);
    await ownerSees(author, VIEW, "G7, live board", SECRET_V1, SECRET_V2, who);
    await reopen(reader);
    await readerSees(reader, VIEW, "G7, live board");
    await readDocument(admin);
    await ownerSees(
      admin,
      FIGURE,
      "G7, approved Document",
      SECRET_V1,
      SECRET_V2,
    );
    await present(admin, "&view=publication-approved");
    await ownerSees(admin, stage, "G7, approved Story", SECRET_V1, SECRET_V2);
    await shot(admin, "whiteboard-journey-story-approved");

    check(
      `${who}: no page error on the journey`,
      errors.length === 0,
      errors.slice(0, 3).join(" | "),
    );
  } finally {
    for (const page of people) page.off("pageerror", listen);
    for (const [n, page] of people.entries())
      if (viewports[n]) await page.setViewportSize(viewports[n]);
  }
}
