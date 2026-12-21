/**
 * DG-540, the closing rows of a board placed in a document (`::whiteboard`), after
 * `whiteboard-embed-walk.mjs` proved the excerpt insert, Edit reference…, the lightbox, the phone
 * and paper.
 *
 * - D4: a reader opens a document of six placed boards (whole, a frame, one step, two steps, a named
 *   area, a rectangle), each with its own caption, in Web, in Pages and on paper (Export / PDF):
 *   the same six crops in all three, and the PDF's text holds the six captions in order.
 * - D8, its reload half: the author takes the reader off the board's folder; the reader reloads and
 *   every figure is the restricted placeholder, with no board title. An export already running when
 *   access goes is proven on PostgreSQL only, in its D8 test
 *   (scripts/integration/managed-whiteboard-embeds.test.mjs).
 * - D11: a second page of the author saves the document while the first page's reads are held; the
 *   first page then inserts a board, its save is refused (412) and the document's own conflict
 *   banner shows. Separately, an insert whose save answer is lost (the save is stored, its answer
 *   aborted) ends with one placed board and one new revision, not two.
 * - D9: Used in on the board's editor, the server's real answer: frame f-ingest and step st-1 each
 *   name the six-figure document, once; step st-2, which no document places, has no Used in line.
 * - D3, in Dark, with the keyboard: Insert / Reference, Selected area, X, Y, Width and Height typed
 *   (a width of 0 is refused first), Insert; the typed rectangle is stored exactly. Then Tab from
 *   the second figure reaches its block menu, Edit reference… changes its scope to the named area,
 *   and only that line changes. The area picker is captured in Dark here and in Light after.
 * - D5, the pin: a document saved with a step of the board pins the board's head; the board gets
 *   a new revision (the step renamed); the document bar says the embed changed, with Update pins;
 *   Update pins saves one new document revision that pins the board's new head, and the notice
 *   goes.
 *
 * Moving the focus between controls is the walk's (`focus()`), and the caret is put into a
 * paragraph by a click; each control is then worked with keys only (Enter, Space, the arrows,
 * typing). Tab order across the dialog is not measured here. The walk keys at a person's pace:
 * it waits for the toolbar to show a clicked caret (the editor takes it a moment later) and,
 * in a menu, for the focus to move after each arrow (the menu moves it on a timer).
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { pdfText } from "./pdf-text.mjs";
import {
  EDITOR,
  openBoardEditor,
  sharedBoards,
} from "./whiteboard-walk-boards.mjs";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const RESTRICTED = "You do not have access to this whiteboard.";
const CONFLICT = '[data-slot="managed-conflict"]';
const FIGURE = 'figure[data-slot="document-embed"][data-figure="whiteboard"]';
const PICTURE = '[data-slot="board-crop-picture"]';
// The six placements of `doc-embeds`, in reading order.
const SIX = [
  "",
  "frame:f-ingest",
  "steps:st-3",
  "steps:st-1,st-3",
  "area:Hot path",
  "rect:-160,-40,440,200",
];
const TYPED = { x: "-160", y: "-40", w: "440", h: "200" };
const TYPED_SCOPE = "rect:-160,-40,440,200";
const PROPERTIES = '[data-slot="whiteboard-properties"]';
const USED_IN = '[data-slot="whiteboard-used-in"]';
// Frame f-ingest of `wb-small`, taken by its title band, in board units.
const FRAME_BAND = { x: 300, y: -92 };

/** The `::whiteboard` lines of `text` that place board `id`, in order. */
const placedLines = (text, id) =>
  text
    .split("\n")
    .filter((line) => line.startsWith("::whiteboard{") && line.includes(id));

/** White space out, as `pdfSays` compares: Chromium writes most letters on their own. */
const squeeze = (text) => text.replace(/\s+/g, "");

export async function runWhiteboardEmbedClosingWalk(
  origin,
  {
    admin: author,
    adminName: authorName,
    reader,
    readerName,
    api,
    check,
    verify,
    shot,
    folderPrincipal,
    ownPrincipal,
    personalRootId,
    openDocumentEditor,
    headOf,
    evidence,
    wearTheme,
    keepTheme,
    restoreTheme,
    light,
    dark,
  },
) {
  const who = authorName.split(" ")[0];
  const other = readerName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const setup = {
    admin: author,
    api,
    check,
    folderPrincipal,
    ownPrincipal,
    personalRootId,
  };
  // The board in a folder of its own, so the reader's access to it can go while the document stays.
  const boards = await sharedBoards(setup, `Embed board ${stamp}`, [
    { name: readerName, role: "reader" },
  ]);
  const docs = await sharedBoards(setup, `Embed documents ${stamp}`, [
    { name: readerName, role: "reader" },
  ]);
  const boardId = await boards.board(`Ingest board ${stamp}`, SMALL);
  const ref = `ws/${boardId}`;
  const makeDoc = async (title, body) => {
    const made = await api(author, "POST", "/api/v1/documents", {
      folderId: docs.folderId,
      title,
      kind: "doc",
      yaml: `# ${title}\n\n${body}\n`,
      schemaVersion: "1",
      dependencySelections: [],
    });
    check(
      `Setup: ${who} saves the document "${title}"`,
      made.status === 201 && typeof made.body?.id === "string",
      `${made.status} ${made.body?.code ?? ""} ${made.body?.message ?? ""}`,
    );
    return made.body?.id;
  };
  const read = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await page.reload({ waitUntil: "domcontentloaded" });
  };
  const visual = author.locator('[data-slot="markdown-visual"]');
  const prose = visual.locator(".ProseMirror");
  const openVisual = async (id) => {
    await read(author, id);
    await openDocumentEditor(author);
    const choice = author
      .locator('[data-slot="document-view-controls"] [data-editor="visual"]')
      .first();
    await expect(choice).toBeVisible({ timeout: 60000 });
    if ((await choice.getAttribute("aria-checked")) !== "true")
      await choice.click();
    await expect(prose).toBeVisible({ timeout: 60000 });
  };
  const picker = author.locator('[data-slot="reference-picker"]');
  /**
   * How much of the picker's picture is below its preview's fold, in pixels (0: the whole board
   * is in view, so every part of it can be dragged over), with the sizes for the check's detail.
   */
  const previewFold = (dialog) =>
    dialog.locator('[data-slot="whiteboard-scope-preview"]').evaluate((box) => {
      const picture = box.querySelector('[data-slot="board-crop-picture"]');
      if (!picture) return { hidden: Infinity, detail: "no picture" };
      const room = box.getBoundingClientRect();
      const drawn = picture.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(box).paddingBottom) || 0;
      const hidden = Math.max(
        box.scrollHeight - box.clientHeight,
        Math.round(drawn.bottom - (room.bottom - pad)),
        0,
      );
      return {
        hidden,
        detail: `picture ${Math.round(drawn.width)}x${Math.round(drawn.height)} in preview ${Math.round(room.width)}x${Math.round(room.height)}, ${hidden}px hidden`,
      };
    });
  const fits = async (label, dialog) => {
    let last = { hidden: Infinity, detail: "not measured" };
    const ok = await expect
      .poll(
        async () => {
          last = await previewFold(dialog);
          return last.hidden;
        },
        { timeout: 10000 },
      )
      .toBeLessThanOrEqual(1)
      .then(
        () => true,
        () => false,
      );
    check(label, ok, last.detail);
  };
  // The fixture's placement p-schema names `doc-7f3a91`, no hosted document's ID: its tile
  // cannot load anywhere, so the picker must draw it as the board does.
  const SCHEMA_TILE = '[data-whiteboard-item="tile"][data-id="p-schema"]';
  const FAILED = "This preview could not be loaded.";
  const tileSays = async (scope) => {
    const tile = scope.locator(SCHEMA_TILE).first();
    let said = "";
    const ok = await expect
      .poll(
        async () => {
          said = `${await tile.getAttribute("data-tile-state").catch(() => null)}: ${(
            await tile
              .locator("[data-tile-message] tspan")
              .allTextContents()
              .catch(() => [])
          ).join(" ")}`;
          return said;
        },
        { timeout: 30000 },
      )
      .toBe(`error: ${FAILED}`)
      .then(
        () => true,
        () => false,
      );
    return { ok, said };
  };
  /** Insert / Reference, the Whiteboards view, the board found by its title: with the pointer. */
  const pickBoard = async () => {
    await author.locator('[data-tool="insert"]:visible').first().click();
    await author.locator('[data-tool-choice="reference"]').first().click();
    await expect(picker).toBeVisible({ timeout: 30000 });
    await picker.locator('[data-filter="whiteboard"]').click();
    // With nothing typed the view offers only the person's lists, which stop after a few pages;
    // after a full walk the author holds more documents than that and the board can be on none
    // of them. Typing hands the question to the search window, which finds it by its title.
    await picker
      .locator('[data-slot="reference-search"]')
      .fill(`Ingest board ${stamp}`);
    const search = author.locator(
      '[data-slot="search-modal"][data-search-mode="reference"]',
    );
    await search
      .locator(`[data-search-row="reference"][data-search-id="${boardId}"]`)
      .first()
      .click({ timeout: 60000 });
    await expect(search).toHaveCount(0, { timeout: 30000 });
    await expect(picker.locator('[data-slot="whiteboard-scope"]')).toBeVisible({
      timeout: 60000,
    });
  };
  const closeSettings = async () => {
    const settings = author.locator('[data-slot="media-editor"]');
    if (await settings.isVisible().catch(() => false)) {
      await author.keyboard.press("Escape");
      await expect(settings).toBeHidden({ timeout: 30000 });
    }
  };
  /**
   * Moves the focus down an open menu or list until the focused element is (or holds) `selector`,
   * with `text` in it when given; false when it never is.
   */
  let trail = [];
  const arrowTo = async (page, selector, text = "", most = 20) => {
    trail = [];
    for (let step = 0; step <= most; step++) {
      const [ok, seen] = await page.evaluate(
        ([wanted, words]) => {
          const at = document.activeElement;
          const hit = at?.matches(wanted) ? at : at?.querySelector(wanted);
          return [
            Boolean(hit) && (hit.textContent ?? "").includes(words),
            `${at?.tagName}.${at?.getAttribute("data-slot") ?? ""}:${(at?.textContent ?? "").slice(0, 14)}`,
          ];
        },
        [selector, text],
      );
      trail.push(seen);
      if (ok) return true;
      await page.evaluate(() => {
        window.__atlasArrowFrom = document.activeElement;
      });
      await page.keyboard.press("ArrowDown");
      // A menu moves its focus on a timer after the key: wait for it, as a person would, so the
      // next press starts from the new item (at walk speed the presses outran the timers).
      await page
        .waitForFunction(
          () => document.activeElement !== window.__atlasArrowFrom,
          null,
          { timeout: 3000 },
        )
        .catch(() => {});
    }
    return false;
  };
  /**
   * In a searchable list the focus stays in its search box and the arrows move the highlight
   * (`data-selected`): presses ArrowDown until `selector` is highlighted; false when it never is.
   */
  const highlightTo = async (page, selector, most = 40) => {
    const wanted = page.locator(`${selector}[data-selected="true"]`);
    for (let step = 0; step <= most; step++) {
      if ((await wanted.count()) > 0) return true;
      await page.keyboard.press("ArrowDown");
    }
    return false;
  };
  const savedLines = async (id) =>
    placedLines((await headOf(author, id)).yaml ?? "", boardId);

  // ── D4: Web, Pages and paper show the same six crops; the PDF holds the captions in order ──
  const captions = SIX.map((_, at) => `Embed caption ${at + 1} ${stamp}.`);
  const sixId = await makeDoc(
    `Board embeds ${stamp}`,
    SIX.map(
      (scope, at) =>
        `Before figure ${at + 1}.\n\n::whiteboard{ref="${ref}"${scope ? ` scope="${scope}"` : ""} caption="${captions[at]}"}`,
    ).join("\n\n"),
  );
  /**
   * Each placed board inside `root`, in reading order: whether its picture is drawn, its crop
   * (`data-box`; none for the whole board, which has no home view here) and its words.
   */
  const figuresIn = (page, root) =>
    page.evaluate(
      ({ root, figure, picture }) =>
        Array.from(
          (root ? document.querySelector(root) : document)?.querySelectorAll(
            figure,
          ) ?? [],
        ).map((each) => ({
          drawn: Boolean(each.querySelector(picture)),
          box: each.querySelector(picture)?.getAttribute("data-box") ?? null,
          text: each.textContent ?? "",
        })),
      { root, figure: FIGURE, picture: PICTURE },
    );
  /**
   * Waits for six drawn pictures inside `root`. A placed board reads its part only once its block
   * is in view, so each poll scrolls the first one not yet drawn into view, as a reader would.
   */
  const sixDrawn = async (page, root) => {
    await expect
      .poll(
        async () => {
          await page.evaluate(
            ({ root, figure, picture }) =>
              Array.from(
                (root
                  ? document.querySelector(root)
                  : document
                )?.querySelectorAll(figure) ?? [],
              )
                .find((each) => !each.querySelector(picture))
                ?.scrollIntoView({ block: "center" }),
            { root, figure: FIGURE, picture: PICTURE },
          );
          return (await figuresIn(page, root)).filter((each) => each.drawn)
            .length;
        },
        { timeout: 90000 },
      )
      .toBe(6);
    return figuresIn(page, root);
  };
  /** Which caption each figure holds (its index, -1 for none), in reading order. */
  const inOrder = (figures) =>
    figures.map((each) =>
      captions.findIndex((caption) => each.text.includes(caption)),
    );
  const ORDER = [0, 1, 2, 3, 4, 5];
  await read(reader, sixId);
  let web = [];
  await verify(
    `${other} (D4): Web draws six placed boards, each with its caption, in order`,
    async () => {
      web = await sixDrawn(reader, null);
      expect(inOrder(web)).toEqual(ORDER);
    },
  );
  await shot(reader, "whiteboard-embed-six-web");
  const boxes = (figures) => figures.map((each) => each.box);
  await reader.getByRole("radio", { name: "Pages" }).click();
  const paged = reader.locator('[data-slot="paged-view"]');
  await verify(
    `${other} (D4): Pages draws the same six crops, captions in order`,
    async () => {
      await expect(paged).toHaveAttribute("data-status", "ready", {
        timeout: 90000,
      });
      const pages = await sixDrawn(reader, '[data-slot="paged-view"]');
      expect(boxes(pages)).toEqual(boxes(web));
      expect(inOrder(pages)).toEqual(ORDER);
    },
  );
  await shot(reader, "whiteboard-embed-six-pages");
  await reader.getByRole("radio", { name: "Web" }).click();
  await expect(paged).toHaveCount(0, { timeout: 30000 });
  await reader.evaluate(() => {
    window.__e2eSixPrint = { before: window.print, asked: false };
    window.print = () => {
      window.__e2eSixPrint.asked = true;
    };
  });
  try {
    await reader
      .locator('[data-slot="diagram-toolbar"]')
      .getByRole("button", { name: "Export", exact: true })
      .click();
    await reader.getByRole("menuitem", { name: "PDF", exact: true }).click();
    await reader.waitForFunction(() => window.__e2eSixPrint.asked, null, {
      timeout: 120000,
    });
    await verify(
      `${other} (D4): on paper the same six crops, none still loading`,
      async () => {
        const paper = await sixDrawn(
          reader,
          '[data-slot="document-print-surface"]',
        );
        expect(boxes(paper)).toEqual(boxes(web));
        await expect(
          reader.locator(
            '[data-slot="document-print-surface"] [data-tile-state="loading"]',
          ),
        ).toHaveCount(0);
      },
    );
    const pdf = await reader.pdf({
      preferCSSPageSize: true,
      printBackground: true,
    });
    writeFileSync(join(evidence, "whiteboard-embed-six.pdf"), pdf);
    const words = squeeze(pdfText(pdf).pages.join("\n"));
    const at = captions.map((caption) => words.indexOf(squeeze(caption)));
    check(
      `${other} (D4): the PDF's text holds the six captions in order`,
      at.every((place, n) => place >= 0 && (n === 0 || place > at[n - 1])),
      `${JSON.stringify(at)} ${words.slice(0, 300)}`,
    );
  } finally {
    await reader.evaluate(() => {
      window.print = window.__e2eSixPrint.before;
      window.dispatchEvent(new Event("afterprint"));
    });
  }

  // ── D8, the reload: the reader loses the board; every figure is the placeholder ──
  await boards.share([]);
  await read(reader, sixId);
  await verify(
    `${other} (D8): after the board's folder is no longer shared, a reload shows six restricted placeholders and no board title`,
    async () => {
      const notes = reader.locator(`${FIGURE}[aria-label="${RESTRICTED}"]`);
      await expect(notes).toHaveCount(6, { timeout: 60000 });
      await expect(reader.locator(`${FIGURE} ${PICTURE}`)).toHaveCount(0);
      await expect(reader.getByText(`Ingest board ${stamp}`)).toHaveCount(0);
      await expect(reader.getByText("Ingest path")).toHaveCount(0);
    },
  );
  await shot(reader, "whiteboard-embed-six-restricted");
  await boards.share([{ name: readerName, role: "reader" }]);

  // ── D9: Used in, the server's own answer, names the six-figure document ──
  // Only "Board embeds" places parts of the board so far: frame f-ingest, and steps st-3 and
  // st-1 (a whole-board placement writes no part edge). Step st-2 is placed nowhere.
  const sixTitle = `Board embeds ${stamp}`;
  await openBoardEditor(author, origin, boardId);
  const camera = await author
    .locator(`${EDITOR} [data-slot="whiteboard-camera"]`)
    .first()
    .getAttribute("data-transform");
  const t = /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/.exec(
    camera ?? "",
  );
  const canvasBox = await author.locator(EDITOR).boundingBox();
  check(
    `${who} (D9): the board's editor is drawn, with its camera`,
    Boolean(t && canvasBox),
    camera,
  );
  await author.mouse.click(
    canvasBox.x + +t[1] + FRAME_BAND.x * +t[3],
    canvasBox.y + +t[2] + FRAME_BAND.y * +t[3],
  );
  const outline = author.locator('[data-slot="whiteboard-outline-toggle"]');
  if ((await outline.getAttribute("aria-pressed")) !== "true")
    await outline.click();
  /** The Used in line `line` says one place, and its list links the six-figure document only. */
  const namesSix = async (tag, line) => {
    await verify(`${who} (D9): ${tag} says "Used in 1 place"`, () =>
      expect(line).toHaveText("Used in 1 place", { timeout: 30000 }),
    );
    await line.click();
    const list = author.getByRole("list", { name: "Places that show it" });
    await verify(
      `${who} (D9): ${tag} lists the document "${sixTitle}"`,
      async () => {
        await expect(list.getByRole("link", { name: sixTitle })).toBeVisible({
          timeout: 15000,
        });
        await expect(list.getByRole("link")).toHaveCount(1);
      },
    );
    await author.keyboard.press("Escape");
    await expect(list).toHaveCount(0, { timeout: 10000 });
  };
  await namesSix(
    "frame f-ingest, in Properties,",
    author.locator(`${PROPERTIES} ${USED_IN}`),
  );
  await shot(author, "whiteboard-embed-used-in-frame");
  await author.locator('[data-slot="whiteboard-walkthrough-tab"]').click();
  const stepForm = author.locator('[data-slot="whiteboard-step-form"]');
  await author.locator('[data-step-card="st-1"]').click();
  await namesSix("step st-1, in its form,", stepForm.locator(USED_IN));
  // st-2's own answer is awaited, so a missing line is the server's "nowhere", not a slow read.
  const st2 = author
    .waitForResponse(
      (response) =>
        response.url().includes("/used-in?") &&
        new URL(response.url()).searchParams.get("part") === "step:st-2",
      { timeout: 30000 },
    )
    .catch(() => null);
  await author.locator('[data-step-card="st-2"]').click();
  const st2Answer = await st2;
  await verify(
    `${who} (D9): step st-2, placed by no document, has no Used in line`,
    async () => {
      await expect(author.locator('[data-step-card="st-2"]')).toHaveAttribute(
        "aria-current",
        "step",
      );
      expect(st2Answer?.status() ?? "no answer").toBe(200);
      await expect(stepForm.locator(USED_IN)).toHaveCount(0);
    },
  );

  // ── D11 a: a save from a second page; the first page's insert meets the conflict banner ──
  const sharedId = await makeDoc(
    `Board conflict ${stamp}`,
    `The board goes here ${stamp}.`,
  );
  await openVisual(sharedId);
  const documentPath = `/api/v1/documents/${sharedId}`;
  const savePath = `${documentPath}/revisions`;
  const held = [];
  let holding = true;
  // The open page follows its head; held reads make its save go out stale, as when it beats the read.
  const holdReads = (route) =>
    holding && route.request().method() === "GET"
      ? held.push(route)
      : route.fallback();
  const isDocument = (url) => url.pathname === documentPath;
  const second = await author.context().newPage();
  try {
    await author.route(isDocument, holdReads);
    await second.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
    const now = await api(second, "GET", documentPath);
    const theirs = `${(await api(second, "GET", `${documentPath}/revisions/${now.body?.headRevisionId}`)).body?.yaml ?? ""}\nTheir paragraph ${stamp}.\n`;
    const saved = await api(
      second,
      "POST",
      savePath,
      {
        expectedRevisionId: now.body?.headRevisionId,
        yaml: theirs,
        schemaVersion: "1",
        summary: "A save from the second page.",
        dependencySelections: [],
      },
      { "If-Match": now.etag, "Idempotency-Key": randomUUID() },
    );
    check(
      `${who} (D11, second page): the second page's save lands first (201)`,
      saved.status === 201,
      `${saved.status} ${saved.body?.code ?? ""}`,
    );
    await prose.getByText(`The board goes here ${stamp}.`).click();
    const stale = author.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === savePath,
      { timeout: 60000 },
    );
    await pickBoard();
    await picker.locator('[data-slot="reference-insert"]').click();
    await expect(picker).toBeHidden({ timeout: 30000 });
    await closeSettings();
    const refused = await stale;
    holding = false;
    for (const route of held.splice(0)) await route.fallback().catch(() => {});
    check(
      `${who} (D11): the first page's insert is refused (412), never overwriting the second page's save`,
      refused.status() === 412,
      refused.status(),
    );
    const banner = author.locator(CONFLICT);
    await verify(
      `${who} (D11): the document's own conflict banner shows, with Keep mine and Use theirs`,
      async () => {
        await expect(banner).toBeVisible({ timeout: 30000 });
        await expect(
          banner.getByRole("button", { name: "Keep mine" }),
        ).toBeVisible();
        await expect(
          banner.getByRole("button", { name: "Use theirs" }),
        ).toBeVisible();
      },
    );
    await shot(author, "whiteboard-embed-conflict");
    const head = await headOf(author, sharedId);
    check(
      `${who} (D11): the stored head is still the second page's, without the board`,
      head.yaml === theirs,
      `${placedLines(head.yaml ?? "", boardId).length} placed`,
    );
    await banner.getByRole("button", { name: "Keep mine" }).click();
    await verify(`${who} (D11): Keep mine stores the one placed board`, () =>
      expect
        .poll(async () => (await savedLines(sharedId)).length, {
          timeout: 60000,
        })
        .toBe(1),
    );
  } finally {
    holding = false;
    for (const route of held.splice(0)) await route.fallback().catch(() => {});
    await author.unroute(isDocument, holdReads);
    await second.close();
  }

  // ── D11 b: the save's answer is lost; one placed board, one new revision ──
  const lostId = await makeDoc(
    `Board lost answer ${stamp}`,
    `The board goes here too ${stamp}.`,
  );
  const lostSaves = `**/api/v1/documents/${lostId}/revisions`;
  const reached = [];
  const loseFirst = async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    if (reached.length > 0) return route.fallback();
    // The save reaches the server and is stored; its answer never reaches the page.
    const response = await route.fetch();
    reached.push(response.status());
    await route.abort("failed");
  };
  const before = (await docs.revisionsOf(lostId)).length;
  await openVisual(lostId);
  await author.route(lostSaves, loseFirst);
  try {
    await prose.getByText(`The board goes here too ${stamp}.`).click();
    await pickBoard();
    await picker.locator('[data-slot="reference-insert"]').click();
    await expect(picker).toBeHidden({ timeout: 30000 });
    await closeSettings();
    await expect.poll(() => reached.length, { timeout: 60000 }).toBe(1);
    await verify(
      `${who} (D11): after the lost answer the document settles with one placed board, and no conflict`,
      async () => {
        await expect
          .poll(async () => (await savedLines(lostId)).length, {
            timeout: 60000,
          })
          .toBe(1);
        await expect(author.locator(CONFLICT)).toHaveCount(0, {
          timeout: 30000,
        });
        await expect(
          visual.locator(
            '[data-slot="atlas-directive-leaf"][data-directive="whiteboard"]',
          ),
        ).toHaveCount(1);
      },
    );
    // Longer than the autosave delay, so a second save would have gone out.
    await author.waitForTimeout(2500);
    const after = await docs.revisionsOf(lostId);
    check(
      `${who} (D11): the lost save was stored once: one new revision, one placed board`,
      reached[0] === 201 &&
        after.length === before + 1 &&
        (await savedLines(lostId)).length === 1,
      `${JSON.stringify(reached)} ${before} -> ${after.length}`,
    );
  } finally {
    await author.unroute(lostSaves, loseFirst);
  }

  // ── D3, Dark, keys: typed bounds stored exactly; only the second figure's scope changes ──
  const kept = await keepTheme(author);
  try {
    await wearTheme(author, origin, dark);
    const keysId = await makeDoc(
      `Board keys ${stamp}`,
      [
        `First paragraph ${stamp}.`,
        `::whiteboard{ref="${ref}"}`,
        `Second paragraph ${stamp}.`,
        `::whiteboard{ref="${ref}" scope="steps:st-1"}`,
        `Third paragraph ${stamp}.`,
      ].join("\n\n"),
    );
    await openVisual(keysId);
    const start = await savedLines(keysId);
    // The caret goes into a paragraph by pointer, and the pointer then leaves for a corner:
    // the editor takes a clicked caret a moment later (39 ms in the walk's browser), so the keys
    // wait for the toolbar to show it; and an open menu follows a pointer resting over it, which
    // would hold its highlight against the arrows.
    const caretInto = async (text) => {
      await prose.getByText(text).click();
      await author.mouse.move(1, 1);
      await expect(
        author.locator('[data-tool="block-style"]:visible').first(),
      ).toHaveText(/Paragraph/, { timeout: 10000 });
    };
    await caretInto(`Third paragraph ${stamp}.`);
    const press = async (selector, key = "Enter") => {
      await author.locator(selector).first().focus();
      await author.keyboard.press(key);
    };
    await press('[data-tool="insert"]:visible');
    check(
      `${who} (D3): the arrows reach Reference in the Insert menu`,
      await highlightTo(author, '[data-tool-choice="reference"]'),
    );
    await author.keyboard.press("Enter");
    await expect(picker).toBeVisible({ timeout: 30000 });
    await press('[data-slot="reference-picker"] [data-filter="whiteboard"]');
    const row = picker.locator(
      `[data-slot="reference-results"] [data-tree-id="ws:${boardId}"]`,
    );
    await expect(row).toBeVisible({ timeout: 30000 });
    await row.focus();
    await author.keyboard.press("Enter");
    const scope = picker.locator('[data-slot="whiteboard-scope"]');
    if (!(await scope.isVisible().catch(() => false))) {
      await row.focus();
      await author.keyboard.press(" ");
    }
    await verify(
      `${who} (D3): Enter on the board opens its configure pane`,
      () => expect(scope).toBeVisible({ timeout: 60000 }),
    );
    await press('[data-scope-mode="area"]', " ");
    const area = scope.locator('[data-slot="whiteboard-scope-area"]');
    await expect(area).toBeVisible({ timeout: 10000 });
    const type = async (key, value) => {
      const field = area.locator(`[data-bound="${key}"]`);
      await field.focus();
      await author.keyboard.press("ControlOrMeta+a");
      await author.keyboard.type(value);
    };
    await type("w", "0");
    await verify(
      `${who} (D3): a width of 0 says what to enter, and Insert waits`,
      async () => {
        await expect(
          area.locator('[data-slot="whiteboard-scope-problem"]'),
        ).toHaveText("Enter a width and height greater than 0.");
        await expect(
          picker.locator('[data-slot="reference-insert"]'),
        ).toBeDisabled();
      },
    );
    for (const key of ["x", "y", "w", "h"]) await type(key, TYPED[key]);
    await verify(
      `${who} (D3): the typed bounds draw the selected area, and Insert is ready`,
      async () => {
        await expect(
          area.locator('[data-slot="whiteboard-scope-problem"]'),
        ).toHaveCount(0);
        await expect(
          picker.locator('[data-slot="whiteboard-scope-rect"]'),
        ).toHaveAttribute("data-rect", "-160,-40,440,200");
        await expect(area.getByRole("combobox")).toContainText(
          "Custom rectangle",
        );
        await expect(
          picker.locator('[data-slot="reference-insert"]'),
        ).toBeEnabled();
      },
    );
    await fits(
      `${who} (D3, Dark): Insert's preview holds the whole board, nothing below its fold`,
      picker,
    );
    const inPicker = await tileSays(picker);
    check(
      `${who} (D3, Dark): the preview draws the placement p-schema as its tile, "${FAILED}"`,
      inPicker.ok,
      inPicker.said,
    );
    await shot(author, "whiteboard-embed-area-picker-dark");
    await press(
      '[data-slot="reference-picker"] [data-slot="reference-insert"]',
    );
    await expect(picker).toBeHidden({ timeout: 30000 });
    await closeSettings();
    let typed = [];
    await verify(
      `${who} (D3): the typed rectangle is stored exactly, after the two placed boards`,
      () =>
        expect
          .poll(
            async () => {
              typed = await savedLines(keysId);
              return typed;
            },
            { timeout: 60000 },
          )
          .toEqual([
            start[0],
            start[1],
            expect.stringMatching(new RegExp(`\\bscope="?${TYPED_SCOPE}"?`)),
          ]),
    );

    // The second figure: the arrows select it, Tab reaches its block menu, Edit reference… changes it.
    await caretInto(`First paragraph ${stamp}.`);
    const leaves = visual.locator(
      '[data-slot="atlas-directive-leaf"][data-directive="whiteboard"]',
    );
    let found = false;
    for (let step = 0; step < 20 && !found; step++) {
      await author.keyboard.press("ArrowDown");
      found = await leaves
        .nth(1)
        .evaluate((leaf) => leaf.getAttribute("data-selected") === "true");
    }
    check(`${who} (D3): the arrows select the second placed board`, found);
    await author.keyboard.press("Tab");
    const menuButton = author.locator('[data-slot="atlas-block-menu-button"]');
    await verify(
      `${who} (D3): Tab from the selected board focuses its block menu`,
      async () => {
        await expect(menuButton).toBeFocused({ timeout: 10000 });
        await expect(menuButton).toHaveAttribute(
          "aria-label",
          "Whiteboard: actions",
        );
      },
    );
    await author.keyboard.press("Enter");
    await expect(author.locator('[data-slot="atlas-block-menu"]')).toBeVisible({
      timeout: 10000,
    });
    check(
      `${who} (D3): the arrows reach Edit reference… in the block menu`,
      await arrowTo(author, '[data-slot="whiteboard-edit-reference"]'),
      trail.join(" | "),
    );
    await author.keyboard.press("Enter");
    const edit = author.locator(
      '[data-slot="reference-picker"][data-mode="edit"]',
    );
    const editScope = edit.locator('[data-slot="whiteboard-scope"]');
    await expect(editScope).toBeVisible({ timeout: 60000 });
    await editScope.locator('[data-scope-mode="area"]').focus();
    await author.keyboard.press(" ");
    const editArea = editScope.locator('[data-slot="whiteboard-scope-area"]');
    await expect(editArea).toBeVisible({ timeout: 10000 });
    await editArea.getByRole("combobox").focus();
    await author.keyboard.press("Enter");
    await expect(author.getByRole("listbox")).toBeVisible({ timeout: 10000 });
    check(
      `${who} (D3): the arrows reach the named area Hot path`,
      await arrowTo(author, '[role="option"]', "Hot path"),
    );
    await author.keyboard.press("Enter");
    await expect(editArea.getByRole("combobox")).toContainText("Hot path");
    await edit.locator('[data-slot="reference-save"]').focus();
    await author.keyboard.press("Enter");
    await expect(edit).toBeHidden({ timeout: 30000 });
    await verify(
      `${who} (D3): Save changes only the second placed board, to scope="area:Hot path"`,
      () =>
        expect
          .poll(
            async () => {
              const now = await savedLines(keysId);
              return (
                now.length === 3 &&
                now[0] === typed[0] &&
                now[2] === typed[2] &&
                /\bscope="area:Hot path"/.test(now[1])
              );
            },
            { timeout: 60000 },
          )
          .toBe(true),
    );
    await shot(author, "whiteboard-embed-keys-dark");

    // Light: the typed rectangle reads back into the area picker, for the craft review.
    await wearTheme(author, origin, light);
    await openVisual(keysId);
    const third = visual
      .locator(
        '[data-slot="atlas-directive-leaf"][data-directive="whiteboard"]',
      )
      .nth(2);
    await third.scrollIntoViewIfNeeded();
    await third.hover({ force: true });
    const bar = author.locator('[data-slot="atlas-block-handle-bar"]');
    await expect
      .poll(
        async () => {
          await third.hover({ force: true }).catch(() => {});
          await author.waitForTimeout(400);
          await bar
            .locator('[data-slot="atlas-block-handle"]')
            .hover({ force: true, timeout: 3000 })
            .catch(() => {});
          return (await menuButton.getAttribute("aria-label")) ?? "";
        },
        { timeout: 30000 },
      )
      .toBe("Whiteboard: actions");
    await menuButton.click();
    await author.locator('[data-slot="whiteboard-edit-reference"]').click();
    await verify(
      `${who} (D3, Light): Edit reference… reads the typed rectangle back as Custom rectangle with its bounds`,
      async () => {
        await expect(editArea).toBeVisible({ timeout: 60000 });
        await expect(editArea.getByRole("combobox")).toContainText(
          "Custom rectangle",
        );
        for (const key of ["x", "y", "w", "h"])
          await expect(editArea.locator(`[data-bound="${key}"]`)).toHaveValue(
            TYPED[key],
          );
      },
    );
    await fits(
      `${who} (D3, Light): Edit reference…'s wider preview holds the whole board, nothing below its fold`,
      edit,
    );
    await shot(author, "whiteboard-embed-area-picker-light");
    await author.keyboard.press("Escape");
    await expect(edit).toBeHidden({ timeout: 30000 });

    // The board itself draws p-schema as the picker did: its asset is no hosted document.
    const asked = await api(author, "GET", "/api/v1/documents/doc-7f3a91");
    await author.goto(`${origin}/#m/doc/${boardId}`, {
      waitUntil: "domcontentloaded",
    });
    const canvas = author.locator('[data-slot="whiteboard-canvas"]').first();
    await expect(canvas).toBeVisible({ timeout: 60000 });
    const onBoard = await tileSays(canvas);
    check(
      `${who} (D3): the board draws p-schema as the picker does (its asset doc-7f3a91 is answered ${asked.status} ${asked.body?.code ?? ""})`,
      onBoard.ok && asked.status >= 400,
      onBoard.said,
    );
    await shot(author, "whiteboard-embed-board-failed-tile-light");
  } finally {
    await restoreTheme(author, kept);
  }

  // ── D5, the pin: a new board revision makes the figure stale; Update pins pins it ──
  const pinsId = await makeDoc(
    `Board pins ${stamp}`,
    `Before the pinned board ${stamp}.\n\n::whiteboard{ref="${ref}" scope="steps:st-1" caption="Pinned caption ${stamp}."}`,
  );
  const pinnedBoard = async (revisionId) =>
    (
      (
        await api(
          author,
          "GET",
          `/api/v1/documents/${pinsId}/revisions/${revisionId}/references?view=pinned`,
        )
      ).body?.embeds ?? []
    ).find((entry) => entry.name === "whiteboard")?.target?.revisionId;
  const pinsDoc = await api(author, "GET", `/api/v1/documents/${pinsId}`);
  const boardBefore = await api(author, "GET", `/api/v1/documents/${boardId}`);
  const firstPin = await pinnedBoard(pinsDoc.body?.headRevisionId);
  check(
    `${who} (D5): the saved document pins the board's head revision`,
    typeof firstPin === "string" &&
      firstPin === boardBefore.body?.headRevisionId,
    `${firstPin} ${boardBefore.body?.headRevisionId}`,
  );
  const boardText = (await headOf(author, boardId)).yaml ?? "";
  const RENAMED = "title: Where writes enter";
  const renamedText = boardText.replace("title: Where requests enter", RENAMED);
  check(
    `Setup: ${who} renames step st-1 in the board's text`,
    renamedText.includes(RENAMED),
  );
  const boardAfter = await boards.save(boardId, renamedText);
  await read(author, pinsId);
  const notice = author.locator('[data-slot="stale-pins"]');
  const update = author.locator('[data-slot="update-pins"]');
  await verify(
    `${who} (D5): the document bar says once that the placed board changed, with Update pins`,
    async () => {
      await expect(notice).toHaveCount(1, { timeout: 60000 });
      await expect(notice).toHaveText(
        "1 embed changed since this revision pinned it",
      );
      await expect(update).toHaveCount(1);
      await expect(update).toHaveText("Update pins");
    },
  );
  await shot(author, "whiteboard-embed-stale-pin");
  await update.click();
  await verify(
    `${who} (D5): after Update pins the notice is gone`,
    async () => {
      await expect(notice).toHaveCount(0, { timeout: 60000 });
      await expect(update).toHaveCount(0);
    },
  );
  const pinsAfter = await api(author, "GET", `/api/v1/documents/${pinsId}`);
  const newPin = await pinnedBoard(pinsAfter.body?.headRevisionId);
  check(
    `${who} (D5): Update pins saved a new document revision that pins the board's new head`,
    pinsAfter.body?.headRevisionId !== pinsDoc.body?.headRevisionId &&
      typeof boardAfter === "string" &&
      newPin === boardAfter &&
      newPin !== firstPin,
    `${pinsDoc.body?.headRevisionId} -> ${pinsAfter.body?.headRevisionId}; pin ${firstPin} -> ${newPin}, board head ${boardAfter}`,
  );
}
