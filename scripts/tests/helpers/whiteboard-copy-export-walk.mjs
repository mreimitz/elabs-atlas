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
 * Read rights on a copied board and its charts and pictures, and the copy of a board's pictures
 * and charts, are proven on PostgreSQL (scripts/integration/managed-owned-charts.test.mjs,
 * scripts/integration/managed-whiteboard-media.test.mjs), not repeated here.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { parse } from "yaml";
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
}
