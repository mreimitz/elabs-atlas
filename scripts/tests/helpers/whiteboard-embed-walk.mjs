/**
 * DG-540: a board placed in a document with `::whiteboard`.
 *
 * An author saves the wb-small board (three walkthrough steps, st-1 to st-3, and the area "Hot
 * path") and a document of two paragraphs. In the visual editor, Insert / Reference opens the
 * picker; its Whiteboards view lists the board, and the configure pane offers Show in document:
 * the author chooses Walkthrough excerpt, ticks the third step beside the first and inserts. The
 * document autosaves `::whiteboard{ref scope="steps:st-1,st-3"}` after the first paragraph and
 * pins the board's head revision. The reading view draws the excerpt's picture with its two
 * steps numbered and their captions; a scope the board does not have says the part was removed.
 *
 * The placed board's block menu offers Open whiteboard (a link to the board) and Edit reference…,
 * the picker's configure pane with Save: choosing Selected area saves `scope="area:Hot path"` in
 * the same line. In the reading view a click opens the lightbox with the same picture; on a phone
 * (390 by 844) the figure fits the width, and a two-finger spread zooms the lightbox's picture
 * without zooming the page. On paper (Export / PDF) the figure is drawn with its previews settled.
 *
 * Who may not read the board, and a board in the trash, are proven on PostgreSQL by
 * scripts/integration/managed-whiteboard-embeds.test.mjs, not repeated here.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const FIRST_CAPTION = "The ingest API takes every write.";
const THIRD_CAPTION = "Storage keeps events for 30 days.";
const PHONE = { width: 390, height: 844 };

/** The line of `text` that places board `id`, or "" when there is none. */
const placedLine = (text, id) =>
  text
    .split("\n")
    .find((line) => line.startsWith("::whiteboard{") && line.includes(id)) ??
  "";

export async function runWhiteboardEmbedWalk(
  origin,
  {
    admin: author,
    adminName: authorName,
    api,
    check,
    verify,
    shot,
    personalRootId,
    openDocumentEditor,
    openBlockMenu,
    headOf,
  },
) {
  const who = authorName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const rootId = await personalRootId(author);
  const folder = await api(author, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: `Whiteboard embed ${stamp}`,
    accessMode: "inherited",
    grants: [],
  });
  const board = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Ingest board ${stamp}`,
    kind: "whiteboard",
    yaml: SMALL,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const boardId = board.body?.id;
  const intro = `The board goes after this ${stamp}.`;
  const outro = `After the board ${stamp}.`;
  const doc = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Board report ${stamp}`,
    kind: "doc",
    yaml: `# Board report ${stamp}\n\n${intro}\n\n${outro}\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const gone = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Board part gone ${stamp}`,
    kind: "doc",
    yaml: `# Board part gone ${stamp}\n\n::whiteboard{ref=ws/${boardId} scope="area:Gone"}\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const docId = doc.body?.id;
  check(
    `Setup: ${who} saves the wb-small board and two documents`,
    typeof rootId === "string" &&
      folder.status === 201 &&
      board.status === 201 &&
      doc.status === 201 &&
      gone.status === 201,
    `${folder.status} ${board.status} ${doc.status} ${gone.status} ${gone.body?.code ?? ""} ${gone.body?.message ?? ""}`,
  );

  // 1. Insert / Reference: the Whiteboards view, Show in document, an excerpt of two steps.
  const visual = author.locator('[data-slot="markdown-visual"]');
  const openVisual = async () => {
    await author.goto(`${origin}/#m/doc/${docId}`, {
      waitUntil: "domcontentloaded",
    });
    await author.reload({ waitUntil: "domcontentloaded" });
    await openDocumentEditor(author);
    const choice = author
      .locator('[data-slot="document-view-controls"] [data-editor="visual"]')
      .first();
    await expect(choice).toBeVisible({ timeout: 60000 });
    if ((await choice.getAttribute("aria-checked")) !== "true")
      await choice.click();
    await expect(visual.locator(".ProseMirror")).toBeVisible({
      timeout: 60000,
    });
  };
  await openVisual();
  await visual.locator(".ProseMirror").getByText(intro).click();
  await author.locator('[data-tool="insert"]:visible').first().click();
  await author.locator('[data-tool-choice="reference"]').first().click();
  const picker = author.locator('[data-slot="reference-picker"]');
  await expect(picker).toBeVisible({ timeout: 30000 });
  await picker.locator('[data-filter="whiteboard"]').click();
  await picker
    .locator(`[data-slot="reference-results"] [data-tree-id="ws:${boardId}"]`)
    .click({ timeout: 30000 });
  const scope = picker.locator('[data-slot="whiteboard-scope"]');
  await verify(
    `${who}: the picker's Whiteboards view lists the board, and its configure pane offers Show in document`,
    async () => {
      await expect(scope).toBeVisible({ timeout: 60000 });
      await expect(scope).toContainText("Show in document");
      await expect(scope.locator("[data-scope-mode]")).toHaveCount(3);
      await expect(
        picker.locator('[data-slot="whiteboard-scope-preview"]'),
      ).toBeVisible();
    },
  );
  await scope.locator('[data-scope-mode="steps"]').click();
  const steps = scope.locator('[data-slot="whiteboard-scope-steps"]');
  await expect(steps.locator("[data-step]")).toHaveCount(3, {
    timeout: 10000,
  });
  await steps.locator('[data-step="st-3"]').click();
  await verify(
    `${who}: Walkthrough excerpt ticks the first step; the third joins it`,
    async () => {
      await expect(steps.locator('[data-step="st-1"]')).toHaveAttribute(
        "data-state",
        "checked",
      );
      await expect(steps.locator('[data-step="st-3"]')).toHaveAttribute(
        "data-state",
        "checked",
      );
    },
  );
  await shot(author, "whiteboard-embed-picker");
  await picker.locator('[data-slot="reference-insert"]').click();
  await expect(picker).toBeHidden({ timeout: 30000 });
  const settings = author.locator('[data-slot="media-editor"]');
  if (await settings.isVisible().catch(() => false)) {
    await author.keyboard.press("Escape");
    await expect(settings).toBeHidden({ timeout: 30000 });
  }

  let saved = "";
  await verify(
    `${who}: the document autosaves ::whiteboard with scope="steps:st-1,st-3" after the caret's paragraph`,
    () =>
      expect
        .poll(
          async () => {
            saved = (await headOf(author, docId)).yaml ?? "";
            const line = placedLine(saved, boardId);
            const at = saved.indexOf(line);
            return (
              /\bscope="?steps:st-1,st-3"?/.test(line) &&
              at > saved.indexOf(intro) &&
              at < saved.indexOf(outro)
            );
          },
          { timeout: 60000 },
        )
        .toBe(true),
  );
  const docNow = await api(author, "GET", `/api/v1/documents/${docId}`);
  const pinned = await api(
    author,
    "GET",
    `/api/v1/documents/${docId}/revisions/${docNow.body?.headRevisionId}/references?view=pinned`,
  );
  const embed = (pinned.body?.embeds ?? []).find(
    (entry) => entry.name === "whiteboard",
  );
  check(
    `${who}: the saved document pins the board's head revision`,
    pinned.status === 200 &&
      embed?.target?.documentId === boardId &&
      embed?.target?.revisionId === board.body?.headRevisionId,
    `${pinned.status} ${JSON.stringify(embed ?? null)}`,
  );

  // 2. The block menu: Open whiteboard, and Edit reference… saving another scope in place.
  const leaf = visual.locator(
    '[data-slot="atlas-directive-leaf"][data-directive="whiteboard"]',
  );
  await expect(leaf).toHaveCount(1, { timeout: 30000 });
  let menu = await openBlockMenu(author, leaf, "Whiteboard");
  await verify(
    `${who}: the placed board's menu offers Open whiteboard, a link to the board, and Edit reference…`,
    async () => {
      const open = menu.locator('[data-slot="whiteboard-open"]');
      await expect(open).toHaveText("Open whiteboard");
      expect(await open.getAttribute("href")).toContain(boardId);
      await expect(
        menu.locator('[data-slot="whiteboard-edit-reference"]'),
      ).toHaveText("Edit reference…");
    },
  );
  await menu.locator('[data-slot="whiteboard-edit-reference"]').click();
  const edit = author.locator(
    '[data-slot="reference-picker"][data-mode="edit"]',
  );
  const editScope = edit.locator('[data-slot="whiteboard-scope"]');
  await verify(
    `${who}: Edit reference… opens the configure pane on the saved excerpt, with Save`,
    async () => {
      await expect(edit).toBeVisible({ timeout: 30000 });
      await expect(
        edit.getByRole("heading", { name: "Edit reference", exact: true }),
      ).toBeVisible();
      await expect(editScope).toBeVisible({ timeout: 60000 });
      await expect(
        editScope.locator('[data-scope-mode="steps"]'),
      ).toHaveAttribute("data-state", "checked");
      await expect(
        editScope.locator(
          '[data-slot="whiteboard-scope-steps"] [data-step="st-3"]',
        ),
      ).toHaveAttribute("data-state", "checked");
      await expect(edit.locator('[data-slot="reference-save"]')).toBeEnabled();
      await expect(edit.locator('[data-slot="reference-insert"]')).toHaveCount(
        0,
      );
    },
  );
  await editScope.locator('[data-scope-mode="area"]').click();
  const areaPane = editScope.locator('[data-slot="whiteboard-scope-area"]');
  await expect(areaPane).toBeVisible({ timeout: 10000 });
  // The chooser lists the board's frames first, then its named areas.
  await areaPane.getByRole("combobox").click();
  await author.getByRole("option", { name: "Hot path", exact: true }).click();
  await expect(areaPane.getByRole("combobox")).toContainText("Hot path");
  await shot(author, "whiteboard-embed-edit-reference");
  await edit.locator('[data-slot="reference-save"]').click();
  await expect(edit).toBeHidden({ timeout: 30000 });
  await verify(
    `${who}: Save writes scope="area:Hot path" into the same line, between the same paragraphs`,
    () =>
      expect
        .poll(
          async () => {
            saved = (await headOf(author, docId)).yaml ?? "";
            const line = placedLine(saved, boardId);
            const at = saved.indexOf(line);
            return (
              /\bscope="area:Hot path"/.test(line) &&
              (saved.match(/::whiteboard\{/g) ?? []).length === 1 &&
              at > saved.indexOf(intro) &&
              at < saved.indexOf(outro)
            );
          },
          { timeout: 60000 },
        )
        .toBe(true),
  );
  // Back to the excerpt, for the reading view's numbered steps.
  menu = await openBlockMenu(author, leaf, "Whiteboard");
  await menu.locator('[data-slot="whiteboard-edit-reference"]').click();
  await expect(editScope).toBeVisible({ timeout: 60000 });
  await editScope.locator('[data-scope-mode="steps"]').click();
  await editScope
    .locator('[data-slot="whiteboard-scope-steps"] [data-step="st-3"]')
    .click();
  await edit.locator('[data-slot="reference-save"]').click();
  await expect(edit).toBeHidden({ timeout: 30000 });
  await expect
    .poll(
      async () =>
        /\bscope="?steps:st-1,st-3"?/.test(
          placedLine((await headOf(author, docId)).yaml ?? "", boardId),
        ),
      { timeout: 60000 },
    )
    .toBe(true);

  // 3. The reading view: the excerpt's picture, its two steps numbered, and the lightbox.
  const figure = author.locator(
    'figure[data-slot="document-embed"][data-figure="whiteboard"]',
  );
  const picture = figure.locator('[data-slot="board-crop-picture"]');
  // The board's own drawing, known by its frame title: a placed preview the board
  // cannot load draws an icon svg of its own inside it.
  const boardDrawing = (crop) =>
    crop.locator("svg").filter({ hasText: "Ingest path" }).first();
  const read = async (id) => {
    await author.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await author.reload({ waitUntil: "domcontentloaded" });
  };
  const drawn = (when) =>
    verify(
      `${who}: ${when} the reading view draws the excerpt with its two steps numbered`,
      async () => {
        await expect(figure).toHaveCount(1, { timeout: 60000 });
        await expect(boardDrawing(picture)).toBeVisible({ timeout: 60000 });
        const listed = figure.locator(
          'ol[data-slot="whiteboard-figure-steps"] li',
        );
        await expect(listed).toHaveCount(2);
        await expect(listed.nth(0)).toContainText(FIRST_CAPTION);
        await expect(listed.nth(1)).toContainText(THIRD_CAPTION);
      },
    );
  await read(docId);
  await drawn("on a desktop,");
  await shot(author, "whiteboard-embed-document");
  const lightbox = author.locator(
    '[role="dialog"][data-slot="figure-lightbox"]',
  );
  await picture.click();
  await verify(
    `${who}: a click on the placed board opens the lightbox with its picture`,
    async () => {
      await expect(lightbox).toBeVisible({ timeout: 30000 });
      await expect(
        boardDrawing(lightbox.locator('[data-slot="board-crop-picture"]')),
      ).toBeVisible({ timeout: 60000 });
    },
  );
  await shot(author, "whiteboard-embed-lightbox");
  await author.keyboard.press("Escape");
  await expect(lightbox).toHaveCount(0, { timeout: 10000 });

  await read(gone.body?.id);
  await verify(
    `${who}: a scope the board does not have says the part was removed`,
    () =>
      expect(figure.locator('[data-slot="whiteboard-figure-note"]')).toHaveText(
        "This part of the whiteboard was removed.",
        { timeout: 60000 },
      ),
  );

  // 4. A phone: the figure fits the width; a two-finger spread zooms the lightbox's picture.
  const viewport = author.viewportSize();
  await author.setViewportSize(PHONE);
  await read(docId);
  await drawn("on a phone,");
  await verify(
    `${who}: on a phone the placed board fits the width`,
    async () => {
      const box = await picture.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThan(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
        PHONE.width + 1,
      );
      expect(
        await author.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
      ).toBe(true);
    },
  );
  await shot(author, "whiteboard-embed-phone");
  await picture.click();
  await expect(lightbox).toBeVisible({ timeout: 30000 });
  const zoom = lightbox.locator('[data-slot="figure-lightbox-zoom"]').first();
  await expect(
    boardDrawing(lightbox.locator('[data-slot="board-crop-picture"]')),
  ).toBeVisible({ timeout: 60000 });
  await lightbox.evaluate(async (dialog) => {
    const frame = dialog.querySelector('[data-slot="figure-lightbox-zoom"]');
    const box = frame.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const send = (type, pointerId, clientX) =>
      frame.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId,
          pointerType: "touch",
          isPrimary: pointerId === 201,
          clientX,
          clientY: y,
        }),
      );
    send("pointerdown", 201, x - 20);
    send("pointerdown", 202, x + 20);
    send("pointermove", 201, x - 60);
    send("pointermove", 202, x + 60);
    send("pointerup", 201, x - 60);
    send("pointerup", 202, x + 60);
    await new Promise((done) => setTimeout(done, 150));
  });
  await verify(
    `${who}: on a phone a two-finger spread zooms the board in the lightbox, not the page`,
    async () => {
      await expect
        .poll(async () => Number(await zoom.getAttribute("data-zoom")), {
          timeout: 10000,
        })
        .toBeGreaterThan(1);
      expect(
        await author.evaluate(() => window.visualViewport?.scale ?? 1),
      ).toBe(1);
    },
  );
  await shot(author, "whiteboard-embed-phone-zoom");
  await author.keyboard.press("Escape");
  await expect(lightbox).toHaveCount(0, { timeout: 10000 });
  if (viewport) await author.setViewportSize(viewport);

  // 5. Paper: Export / PDF lays the figure out with its previews settled.
  await read(docId);
  await expect(boardDrawing(picture)).toBeVisible({ timeout: 60000 });
  await author.evaluate(() => {
    window.__e2eBoardPrint = { before: window.print, asked: false };
    window.print = () => {
      window.__e2eBoardPrint.asked = true;
    };
  });
  await author
    .locator('[data-slot="diagram-toolbar"]')
    .getByRole("button", { name: "Export", exact: true })
    .click();
  await author.getByRole("menuitem", { name: "PDF", exact: true }).click();
  await author.waitForFunction(() => window.__e2eBoardPrint.asked, null, {
    timeout: 120000,
  });
  await author.emulateMedia({ media: "print" });
  await verify(
    `${who}: on paper the placed board is drawn with its two steps, and no preview still loading`,
    async () => {
      const paper = author.locator(
        '[data-slot="document-print-surface"] figure[data-figure="whiteboard"]',
      );
      await expect(paper).toHaveCount(1, { timeout: 60000 });
      await expect(
        boardDrawing(paper.locator('[data-slot="board-crop-picture"]')),
      ).toBeVisible();
      await expect(
        paper.locator('[data-slot="whiteboard-figure-steps"] li'),
      ).toHaveCount(2);
      await expect(paper.locator('[data-tile-state="loading"]')).toHaveCount(0);
    },
  );
  await shot(author, "whiteboard-embed-paper");
  await author.emulateMedia({ media: null });
  await author.evaluate(() => {
    window.print = window.__e2eBoardPrint.before;
    window.dispatchEvent(new Event("afterprint"));
  });
}
