/**
 * DG-542 slice A: copying across whiteboards, and a whole board's own copy.
 *
 * Alex (the author) keeps the wb-small board and a small target board in a folder of their
 * Personal area that Chris may read.
 *
 * - C2: on the source board, More / Copy to Personal (the board is in a shared folder, so not
 *   "Make a copy") makes the board's own copy at once: it opens, its
 *   toast names it "… (copy)", it sits at the top of Alex's Personal area with every object of the
 *   source, and deleting a frame in the copy leaves the source as it was.
 * - C4: in the editor, Tab selects the frame "Ingest path" and ⌘C copies it; on the target board
 *   ⌘V stores the frame and its five members under new IDs, the members rebound to the new frame
 *   and the connector that ran to "Event store" (not copied) given a free end; nothing was left out,
 *   so no notice shows. Then "Event store" alone: its paste says "1 item was not copied." and its
 *   Details name the connector to something outside the selection.
 * - C5: the same clip pasted on the board while it is read (not edited) writes nothing: Alex is
 *   told to choose Edit, Chris (who may only read) that they can only view the whiteboard.
 *
 * - C7: the Export dialog, opened from the board bar while the board is read, takes the frame
 *   "Ingest path" as a PNG at 2× in Dark: the preview says 1520 × 1040 pixels, the request names the
 *   frame, and the file downloaded is that size. The dialog is captured in Light and in Dark; Escape
 *   gives the focus back to Export.
 * - C8: a PDF of both frames and the first step, reordered by dragging a sheet and by Alt+↑: the
 *   request and the downloaded PDF's page titles follow the order shown, and the move is announced.
 *   The connector's label "writes" is read once on its page (M29: it was written twice).
 * - M29, the craft review's Light captures: a PNG preview with the frame chosen, the PDF tab with
 *   its sheets, and the same PNG and PDF produced in Light.
 * - C10, C15: a refusal while the board was being exported keeps the dialog open with its sentence
 *   ("…your access changed.", "Export is not available on this server."), the latter disabling
 *   Export. These answers are fulfilled by the walk (page.route); the server's own refusals are
 *   proven elsewhere: a changed access on PostgreSQL (scripts/integration/managed-whiteboard.test.mjs),
 *   no render service in scripts/tests/managed-whiteboard-export.test.mjs.
 *
 * Without a render service (ATLAS_RENDER_SERVICE_URL unset) C7 and C8 prove only the
 * documented "not available" sentence, and say so as a skip.
 *
 * Read rights on a copied board and its charts and pictures, and the copy of a board's pictures
 * and charts, are proven on PostgreSQL (scripts/integration/managed-owned-charts.test.mjs,
 * scripts/integration/managed-whiteboard-media.test.mjs), not repeated here.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { parse } from "yaml";
import { pdfPageCount } from "../../../services/render/service.mjs";
import { pdfSays, pdfText } from "./pdf-text.mjs";
import {
  EDITOR,
  SMALL,
  VIEW,
  openBoard,
  sharedBoards,
} from "./whiteboard-walk-boards.mjs";

const SAVE_STATUS = '[data-slot="managed-save-status"]';
const SELECTION = '[data-slot="whiteboard-selection"]';
const NOTICE = '[data-slot="whiteboard-clip-notice"]';
const REFUSED = '[data-slot="whiteboard-paste-refused"]';
const TARGET = `title: Paste target
whiteboard: 1
objects:
  - id: k1
    type: sticky
    box: { x: 0, y: 0, w: 160, h: 160 }
    text: Already here
`;
const EXPORT = '[data-slot="board-export"]:visible';
const DIALOG = '[data-slot="board-export-dialog"]';
const SOURCE_IDS = parse(SMALL).objects.map((object) => object.id);

export async function runWhiteboardCopyExportWalk(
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
    headOf,
    renderService,
    skip,
    evidence,
    wearTheme,
    keepTheme,
    restoreTheme,
    light,
    dark,
    routedFailureHeader,
  },
) {
  const who = authorName.split(" ")[0];
  const other = readerName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const boards = await sharedBoards(
    {
      admin: author,
      api,
      check,
      folderPrincipal,
      ownPrincipal,
      personalRootId,
    },
    `Whiteboard copy ${stamp}`,
    [{ name: readerName, role: "reader" }],
  );
  const sourceTitle = `Copy source ${stamp}`;
  const sourceId = await boards.board(sourceTitle);
  const targetId = await boards.board(`Paste target ${stamp}`, TARGET);
  const rootId = await personalRootId(author);
  const objectsOf = async (id) => {
    const head = await headOf(author, id);
    return {
      revision: head.document?.headRevisionId ?? null,
      objects: parse(head.yaml ?? "objects: []").objects ?? [],
    };
  };
  /** Waits until the open board's last change is stored; the stored objects of `id`. */
  const settled = async (page, id) => {
    // Longer than the autosave delay (800 ms), so the last change has been sent.
    await page.waitForTimeout(1200);
    await expect(page.locator(SAVE_STATUS)).toHaveAttribute(
      "data-status",
      "saved",
      { timeout: 30000 },
    );
    return objectsOf(id);
  };
  /**
   * Board `id` in its editor. A board edited before in this tab opens in edit mode again (its
   * button already says Done); otherwise Edit is pressed.
   */
  const openEditor = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    const edit = page.locator('[data-slot="managed-document-edit"]');
    await expect(edit).toHaveAccessibleName(/^(Edit|Done)$/, {
      timeout: 60000,
    });
    const name = await edit.evaluate(
      (button) =>
        button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "",
    );
    if (name !== "Done") await edit.click();
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 30000 });
    await expect(page.locator(`${EDITOR} [data-object]`).first()).toBeVisible();
  };
  const grant = (page) =>
    page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"], { origin });

  // C2: More / Copy to Personal, the board's own copy.
  await openBoard(author, origin, sourceId);
  const sourceBefore = await objectsOf(sourceId);
  const copied = author.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/api/v1/documents/${sourceId}/copy`,
    { timeout: 30000 },
  );
  await expect(author.getByRole("menu")).toHaveCount(0, { timeout: 10000 });
  await author
    .locator('[data-slot="document-file-menu"]:visible')
    .first()
    .click();
  await author
    .getByRole("menuitem", { name: "Copy to Personal", exact: true })
    .click();
  const answer = await copied;
  const copyId = (await answer.json().catch(() => ({})))?.id;
  check(
    `${who} (C2): Copy to Personal on the board is accepted (201)`,
    answer.status() === 201 && typeof copyId === "string",
    answer.status(),
  );
  await verify(
    `${who} (C2): the copy opens at once, and its toast names it "${sourceTitle} (copy)"`,
    async () => {
      await expect(author).toHaveURL(new RegExp(`#m/doc/${copyId}`), {
        timeout: 30000,
      });
      await expect(
        author.getByText(`Copy made: ${sourceTitle} (copy)`),
      ).toBeVisible({ timeout: 30000 });
      await expect(author.locator(VIEW)).toHaveAttribute(
        "data-state",
        "ready",
        { timeout: 60000 },
      );
    },
  );
  await shot(author, "whiteboard-copy-made");
  const copyHead = await headOf(author, copyId);
  const copyObjects = parse(copyHead.yaml ?? "objects: []").objects ?? [];
  check(
    `${who} (C2): the copy sits at the top of their Personal area with every object of the source`,
    copyId !== sourceId &&
      rootId !== null &&
      copyHead.document?.folderId === rootId &&
      copyHead.document?.title === `${sourceTitle} (copy)` &&
      copyObjects.map((object) => object.id).join() === SOURCE_IDS.join(),
    `${copyHead.document?.folderId} vs ${rootId}, "${copyHead.document?.title}", ${copyObjects.length} objects`,
  );
  await openEditor(author, copyId);
  await author.locator(EDITOR).focus();
  await author.keyboard.press("Tab");
  await expect(author.locator(SELECTION)).toHaveAttribute("data-count", "1", {
    timeout: 10000,
  });
  await author.keyboard.press("Delete");
  const copyAfter = await settled(author, copyId);
  const sourceAfter = await objectsOf(sourceId);
  check(
    `${who} (C2): deleting the frame in the copy leaves the source board as it was`,
    !copyAfter.objects.some((object) => object.id === "f-ingest") &&
      sourceAfter.revision === sourceBefore.revision &&
      sourceAfter.objects.some((object) => object.id === "f-ingest"),
    `copy ${copyAfter.objects.map((object) => object.id).join()}; source ${sourceAfter.revision} vs ${sourceBefore.revision}`,
  );

  // C4: a frame copied with ⌘C, pasted on another board with ⌘V.
  await grant(author);
  await openEditor(author, sourceId);
  // The HTML form of each copy, for Chris's paste below (C5).
  await author.evaluate(() => {
    document.addEventListener("copy", (event) => {
      window.__walkClip = event.clipboardData?.getData("text/html") ?? "";
    });
  });
  await author.locator(EDITOR).focus();
  await author.keyboard.press("Tab");
  await expect(author.locator(SELECTION)).toHaveAttribute("data-count", "1", {
    timeout: 10000,
  });
  await author.keyboard.press("ControlOrMeta+c");
  await verify(
    `${who} (C4): ⌘C on the frame says how many objects it copied`,
    () =>
      expect(author.locator('[data-slot="whiteboard-status"]')).toHaveText(
        "6 objects copied",
        { timeout: 10000 },
      ),
  );
  const frameClip = await author.evaluate(() => window.__walkClip ?? "");

  const pasteOn = async (id) => {
    await openEditor(author, id);
    await author.locator(EDITOR).focus();
    await author.keyboard.press("ControlOrMeta+v");
    return settled(author, id);
  };
  const first = await pasteOn(targetId);
  const pasted = first.objects.filter((object) => object.id !== "k1");
  const frame = pasted.find((object) => object.type === "frame");
  const byId = new Map(pasted.map((object) => [object.id, object]));
  const ingest = pasted.find((object) => object.label === "Ingest API");
  const line = pasted.find((object) => object.type === "connector");
  check(
    `${who} (C4): the paste stores the frame and its five members under new IDs, rebound to the new frame`,
    pasted.length === 6 &&
      frame?.title === "Ingest path" &&
      // The target board gives the new IDs: unique there, the frame no longer "f-ingest".
      new Set(pasted.map((object) => object.id)).size === 6 &&
      frame.id !== "f-ingest" &&
      (frame?.members ?? []).length === 5 &&
      frame.members.every((member) => byId.has(member)),
    pasted.map((object) => `${object.id}:${object.type}`).join(),
  );
  check(
    `${who} (C4): the copied connector starts at the pasted "Ingest API" and its end that ran outside is free`,
    line?.from?.object === ingest?.id &&
      typeof line?.to?.object !== "string" &&
      typeof line?.to?.point?.x === "number",
    JSON.stringify(line),
  );
  check(
    `${who} (C4): nothing was left out, so no notice shows`,
    (await author.locator(NOTICE).count()) === 0,
  );
  await shot(author, "whiteboard-frame-pasted");

  // "Event store" alone: its connector to "Ingest API" stays behind, and the notice says so.
  await openEditor(author, sourceId);
  // The canvas takes the pointer, not the drawn group: click the shape's centre on screen.
  const db = await author
    .locator(`${EDITOR} g[data-object="s-db"]`)
    .first()
    .boundingBox();
  await author.mouse.click(db.x + db.width / 2, db.y + db.height / 2);
  await expect(author.locator(SELECTION)).toHaveAttribute("data-count", "1", {
    timeout: 10000,
  });
  await author.locator(EDITOR).focus();
  await author.keyboard.press("ControlOrMeta+c");
  await verify(`${who} (C4): ⌘C on "Event store" copies one object`, () =>
    expect(author.locator('[data-slot="whiteboard-status"]')).toHaveText(
      "1 object copied",
      { timeout: 10000 },
    ),
  );
  const second = await pasteOn(targetId);
  const added = second.objects.filter(
    (object) => !first.objects.some((known) => known.id === object.id),
  );
  check(
    `${who} (C4): "Event store" pasted alone is stored without its connector`,
    added.length === 1 &&
      added[0].label === "Event store" &&
      added[0].id !== "s-db",
    added.map((object) => `${object.id}:${object.type}`).join(),
  );
  const notice = author.locator(NOTICE);
  await verify(
    `${who} (C4): the notice says "1 item was not copied." and its Details name the connector`,
    async () => {
      await expect(notice).toContainText("1 item was not copied.", {
        timeout: 10000,
      });
      await notice
        .locator('[data-slot="whiteboard-clip-notice-details"]')
        .click();
      await expect(notice).toContainText(
        "A connector to something outside the selection",
      );
    },
  );
  await shot(author, "whiteboard-paste-notice");
  await notice.locator('[data-slot="whiteboard-clip-notice-close"]').click();
  await verify(`${who} (C4): Close takes the notice away`, () =>
    expect(notice).toHaveCount(0),
  );

  // C5: the same clip on the board while it is read writes nothing.
  const before = await objectsOf(targetId);
  // The target is still open in its editor: Done gives back the board as it is read.
  const done = author.locator('[data-slot="managed-document-edit"]');
  await expect(done).toHaveAccessibleName("Done");
  await done.click();
  await expect(author.locator(VIEW)).toHaveAttribute("data-state", "ready", {
    timeout: 60000,
  });
  await author.locator(VIEW).click({ position: { x: 20, y: 20 } });
  await author.keyboard.press("ControlOrMeta+v");
  await verify(
    `${who} (C5): a paste on the board they read says "Choose Edit to paste on this whiteboard."`,
    () =>
      expect(author.locator(REFUSED)).toHaveText(
        "Choose Edit to paste on this whiteboard.",
        { timeout: 10000 },
      ),
  );
  await grant(reader);
  await openBoard(reader, origin, targetId);
  await reader.evaluate(async (html) => {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
      }),
    ]);
  }, frameClip);
  await reader.locator(VIEW).click({ position: { x: 20, y: 20 } });
  await reader.keyboard.press("ControlOrMeta+v");
  await verify(
    `${other} (C5): a paste on a board they may only read says "You can only view this whiteboard."`,
    () =>
      expect(reader.locator(REFUSED)).toHaveText(
        "You can only view this whiteboard.",
        { timeout: 10000 },
      ),
  );
  await shot(reader, "whiteboard-paste-refused");
  // Longer than the autosave delay, so a write would have been sent.
  await reader.waitForTimeout(1500);
  const after = await objectsOf(targetId);
  check(
    `${who} and ${other} (C5): neither paste on the read board wrote anything`,
    frameClip.includes("data-") &&
      after.revision === before.revision &&
      after.objects.length === before.objects.length,
    `${before.revision} → ${after.revision}, clip ${frameClip.length} chars`,
  );

  // C7, C8, C10, C15: the Export dialog, opened from the bar of the board as it is read.
  const keptTheme = await keepTheme(author);
  try {
    await exportDialogChecks();
  } finally {
    await restoreTheme(author, keptTheme);
  }

  async function exportDialogChecks() {
    const dialog = author.locator(DIALOG);
    const status = dialog.locator('[data-slot="board-export-status"]');
    const confirm = dialog.locator('[data-slot="board-export-confirm"]');
    const exportPath = `/api/v1/documents/${sourceId}/whiteboard-export`;
    const openDialog = async () => {
      await author.locator(EXPORT).first().click();
      await expect(dialog).toBeVisible({ timeout: 10000 });
    };
    const toggle = (slot, name) =>
      dialog
        .locator(`[data-slot="${slot}"]`)
        .getByRole("radio", { name, exact: true })
        .click();
    const tick = async (tokens) => {
      for (const token of tokens)
        await dialog
          .locator(
            `[data-slot="board-export-page-choice"][data-page="${token}"] [role="checkbox"]`,
          )
          .click();
    };
    /** How often a page's text says `words`, white space left out (see pdfSays). */
    const times = (text, words) =>
      text.replace(/\s+/g, "").split(words.replace(/\s+/g, "")).length - 1;

    for (const [scheme, tag] of [
      [light, "light"],
      [dark, "dark"],
    ]) {
      await wearTheme(author, origin, scheme);
      await openBoard(author, origin, sourceId);
      await openDialog();
      await verify(
        `${who} (C7, ${tag}): the dialog offers the board's frames and draws its preview`,
        async () => {
          await expect(dialog).toContainText("Export whiteboard");
          await expect(
            dialog.locator('[data-slot="board-export-png-preview"]'),
          ).toBeVisible();
        },
      );
      await shot(author, `whiteboard-export-dialog-${tag}`);
      if (tag === "light") {
        // M29: the Light captures the craft review asked for, a PNG preview with a frame chosen
        // and the PDF tab with its sheets.
        await dialog.locator('[data-slot="board-export-target"]').click();
        await author
          .getByRole("option", { name: "Ingest path", exact: true })
          .click();
        await verify(
          `${who} (C7, light): with the frame "Ingest path" chosen the preview says 1520 × 1040 pixels`,
          () =>
            expect(
              dialog.locator('[data-slot="board-export-size"]'),
            ).toHaveText("1520 × 1040 pixels"),
        );
        await shot(author, "whiteboard-export-png-frame-light");
        await toggle("board-export-format", "PDF document");
        await tick(["f0", "f1", "s0"]);
        await verify(
          `${who} (C8, light): the PDF tab draws one sheet for each chosen page`,
          () =>
            expect(
              dialog.locator('[data-slot="board-export-sheet-preview"]'),
            ).toHaveCount(3),
        );
        await shot(author, "whiteboard-export-pdf-pages-light");
      }
      await author.keyboard.press("Escape");
      await verify(
        `${who} (C7, ${tag}): Escape closes the dialog and gives the focus back to Export`,
        async () => {
          await expect(dialog).toHaveCount(0);
          await expect(author.locator(EXPORT).first()).toBeFocused();
        },
      );
    }

    // C7: the frame "Ingest path" as a PNG at 2×, Dark (the app wears Dark now).
    await openDialog();
    await dialog.locator('[data-slot="board-export-target"]').click();
    await author
      .getByRole("option", { name: "Ingest path", exact: true })
      .click();
    await toggle("board-export-scale", "2×");
    await toggle("board-export-theme", "Dark");
    await verify(`${who} (C7): the preview says 1520 × 1040 pixels`, () =>
      expect(dialog.locator('[data-slot="board-export-size"]')).toHaveText(
        "1520 × 1040 pixels",
      ),
    );
    const sent = author.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).pathname === exportPath,
      { timeout: 30000 },
    );
    if (!renderService) {
      await confirm.click();
      const body = (await sent).postDataJSON();
      check(
        `${who} (C7): the request names the frame, 2× and Dark`,
        body?.format === "png" &&
          body?.scope?.type === "frame" &&
          body?.scope?.id === "f-ingest" &&
          body?.scale === 2 &&
          body?.theme === "dark",
        JSON.stringify(body),
      );
      await verify(
        `${who} (C7): without a render service the dialog says "Export is not available on this server." and stays open`,
        async () => {
          await expect(status).toHaveText(
            "Export is not available on this server.",
            { timeout: 30000 },
          );
          await expect(confirm).toBeDisabled();
        },
      );
      await author.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      // The tab now remembers that this server cannot export; a new page load forgets it, so the
      // refusals below meet an Export that is offered again.
      await author.reload({ waitUntil: "domcontentloaded" });
      skip(
        "A whiteboard's PNG and PDF from the Export dialog (C7, C8): the walk's server has no render service (ATLAS_RENDER_SERVICE_URL and ATLAS_RENDER_SERVICE_TOKEN unset), so only the documented sentence was proven",
      );
    } else {
      const [saved] = await Promise.all([
        author.waitForEvent("download", { timeout: 120000 }),
        confirm.click(),
      ]);
      const body = (await sent).postDataJSON();
      const path = join(
        evidence,
        `whiteboard-export-${saved.suggestedFilename()}`,
      );
      await saved.saveAs(path);
      const png = readFileSync(path);
      const size =
        png.length > 24 ? [png.readUInt32BE(16), png.readUInt32BE(20)] : [];
      check(
        `${who} (C7): the request names the frame, 2× and Dark, and the PNG is 1520 × 1040`,
        body?.scope?.type === "frame" &&
          body?.scope?.id === "f-ingest" &&
          body?.scale === 2 &&
          body?.theme === "dark" &&
          saved.suggestedFilename().endsWith(".png") &&
          size.join("x") === "1520x1040",
        `${JSON.stringify(body)} ${saved.suggestedFilename()} ${size.join("x")}`,
      );
      await verify(
        `${who} (C7): the dialog closes and says "Export ready"`,
        async () => {
          await expect(dialog).toHaveCount(0);
          await expect(author.getByText("Export ready")).toBeVisible({
            timeout: 10000,
          });
        },
      );

      // C8: both frames and the first step as a PDF, reordered.
      await openDialog();
      await toggle("board-export-format", "PDF document");
      await tick(["f0", "f1", "s0"]);
      const sheet = (token) =>
        dialog.locator(
          `[data-slot="board-export-sheet-preview"][data-page="${token}"]`,
        );
      await sheet("f1").dragTo(sheet("f0"));
      await sheet("s0").focus();
      await author.keyboard.press("Alt+ArrowUp");
      const order = () =>
        dialog
          .locator('[data-slot="board-export-sheet-preview"]')
          .evaluateAll((items) => items.map((item) => item.dataset.page));
      await verify(
        `${who} (C8): a drag and Alt+↑ give the order Storage, Where requests enter, Ingest path, and the move is announced`,
        async () => {
          await expect.poll(order).toEqual(["f1", "s0", "f0"]);
          await expect(sheet("s0")).toBeFocused();
          await expect(
            dialog.locator('[data-slot="board-export-announce"]'),
          ).toHaveText("Where requests enter moved to page 2 of 3.");
        },
      );
      await shot(author, "whiteboard-export-pdf-pages-dark");
      const pdfSent = author.waitForRequest(
        (request) =>
          request.method() === "POST" &&
          new URL(request.url()).pathname === exportPath,
        { timeout: 30000 },
      );
      const [pdfSaved] = await Promise.all([
        author.waitForEvent("download", { timeout: 180000 }),
        confirm.click(),
      ]);
      const pdfBody = (await pdfSent).postDataJSON();
      const pdfPath = join(
        evidence,
        `whiteboard-export-${pdfSaved.suggestedFilename()}`,
      );
      await pdfSaved.saveAs(pdfPath);
      const pdf = readFileSync(pdfPath);
      const pages = pdfText(pdf).pages;
      check(
        `${who} (C8): the request and the PDF follow the order shown`,
        JSON.stringify(pdfBody?.pages) ===
          JSON.stringify([
            { frame: "f-store" },
            { step: "st-1" },
            { frame: "f-ingest" },
          ]) &&
          pdfPageCount(pdf) === 3 &&
          pdfSays(pages[0] ?? "", "Storage") &&
          pdfSays(pages[1] ?? "", "Where requests enter") &&
          pdfSays(pages[2] ?? "", "Ingest path"),
        `${JSON.stringify(pdfBody?.pages)}; ${pages.map((page) => page.slice(0, 60)).join(" | ")}`,
      );
      // M29: Chromium wrote a label drawn with an outline twice ("writeswrites"), so copy and
      // search found it twice.
      check(
        `${who} (M29): the PDF page of "Ingest path" says the connector's label "writes" once`,
        times(pages[2] ?? "", "writes") === 1,
        (pages[2] ?? "").replace(/\s+/g, "").slice(0, 120),
      );

      // M29: the same PNG and PDF in Light, for the craft review.
      const produce = async (name, choose, timeout) => {
        await openDialog();
        await choose();
        await toggle("board-export-theme", "Light");
        const request = author.waitForRequest(
          (r) =>
            r.method() === "POST" && new URL(r.url()).pathname === exportPath,
          { timeout: 30000 },
        );
        const [file] = await Promise.all([
          author.waitForEvent("download", { timeout }),
          confirm.click(),
        ]);
        const sentBody = (await request).postDataJSON();
        const filePath = join(evidence, `whiteboard-export-light-${name}`);
        await file.saveAs(filePath);
        await expect(dialog).toHaveCount(0);
        return { body: sentBody, bytes: readFileSync(filePath) };
      };
      const lightPng = await produce(
        "ingest-path.png",
        async () => {
          await dialog.locator('[data-slot="board-export-target"]').click();
          await author
            .getByRole("option", { name: "Ingest path", exact: true })
            .click();
        },
        120000,
      );
      const lightSize = [
        lightPng.bytes.readUInt32BE(16),
        lightPng.bytes.readUInt32BE(20),
      ];
      check(
        `${who} (C7, light): the frame "Ingest path" as a PNG in Light is 1520 × 1040`,
        lightPng.body?.theme === "light" &&
          lightPng.body?.scope?.id === "f-ingest" &&
          lightSize.join("x") === "1520x1040",
        `${JSON.stringify(lightPng.body)} ${lightSize.join("x")}`,
      );
      const lightPdf = await produce(
        "pages.pdf",
        async () => {
          await toggle("board-export-format", "PDF document");
          await tick(["f0", "f1", "s0"]);
        },
        180000,
      );
      const lightPages = pdfText(lightPdf.bytes).pages;
      check(
        `${who} (C8, light): the PDF in Light has its three pages, and "Ingest path" says "writes" once`,
        lightPdf.body?.theme === "light" &&
          pdfPageCount(lightPdf.bytes) === 3 &&
          pdfSays(lightPages[0] ?? "", "Ingest path") &&
          times(lightPages[0] ?? "", "writes") === 1,
        `${JSON.stringify(lightPdf.body)}; ${lightPages.map((page) => page.replace(/\s+/g, "").slice(0, 60)).join(" | ")}`,
      );
    }

    // C10, C15: refusals answered by the walk; the dialog keeps the choice and says why.
    await openBoard(author, origin, sourceId);
    const refuse = (status, code, error) => (route) =>
      route.fulfill({
        status,
        contentType: "application/json",
        // The walk's own answer: the page-wide check for server errors leaves it out.
        headers: { [routedFailureHeader]: "1" },
        body: JSON.stringify({ code, error, requestId: "walk" }),
      });
    const pattern = `**${exportPath}`;
    const changed = refuse(409, "export-access-changed", "Access changed.");
    await author.route(pattern, changed);
    try {
      await openDialog();
      await confirm.click();
      await verify(
        `${who} (C10): a changed access keeps the dialog open and says "This export was stopped because your access changed."`,
        async () => {
          await expect(status).toHaveText(
            "This export was stopped because your access changed.",
            { timeout: 10000 },
          );
          await expect(status).toHaveAttribute("role", "alert");
          await expect(dialog).toBeVisible();
          await expect(confirm).toBeEnabled();
          await expect(confirm).toHaveText("Try again");
        },
      );
    } finally {
      await author.unroute(pattern, changed);
    }
    const missing = refuse(503, "render-unavailable", "No render service.");
    await author.route(pattern, missing);
    try {
      await confirm.click();
      await verify(
        `${who} (C15): no render service says "Export is not available on this server." and disables Export`,
        async () => {
          await expect(status).toHaveText(
            "Export is not available on this server.",
            { timeout: 10000 },
          );
          await expect(confirm).toBeDisabled();
        },
      );
      await shot(author, "whiteboard-export-unavailable-dark");
    } finally {
      await author.unroute(pattern, missing);
    }
    await author.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
}
