/**
 * DG-543: "Merge into another whiteboard…", in the browser.
 *
 * Alex (the author) keeps two wb-small boards and a small target board in a folder of their
 * Personal area that Chris may read. A document of Alex's shows the first board; a document in
 * Chris's own Personal area shows it too, so Alex cannot open every place that uses it.
 *
 * - J12: Chris, who may only read the board, finds no merge entry in its More menu.
 * - J2: Alex chooses More / "Merge into another whiteboard…", picks the target and reads the
 *   preview: the twelve items that move, Alex's document under "Will be updated", the one place
 *   Alex cannot open under "Needs attention", and "Merge and wait"; nothing is written yet.
 * - J8: "Merge and wait" moves the content and waits at Check; both boards show the banner.
 *   Chris removes the board from their document; Resume on the banner retires the original,
 *   the toast says so and the target opens.
 * - J4: the target holds the moved items.
 * - J6: an old link to the original's frame "Ingest path" opens the target at the moved frame.
 * - J16: the second board, merged with the keyboard alone in Dark: the focus goes to the stage
 *   that needs attention, Escape closes the status, and "Stop merging" keeps the original.
 *
 * A merge held by an approval request, two starts as one merge, a failed stage and the audit
 * entries are proven on PostgreSQL (scripts/integration/managed-whiteboard-merge.test.mjs).
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { parse } from "yaml";
import {
  SMALL,
  VIEW,
  openBoard,
  sharedBoards,
} from "./whiteboard-walk-boards.mjs";

const ENTRY = "Merge into another whiteboard…";
const PICKER = '[data-slot="reference-picker"]';
const SEARCH = '[data-slot="search-modal"][data-search-mode="reference"]';
const PREVIEW = '[data-slot="whiteboard-merge-preview"]';
const PROGRESS = '[data-slot="whiteboard-merge-progress"]';
const BANNER = '[data-slot="whiteboard-merge-banner"]';
const FILE_MENU = '[data-slot="document-file-menu"]:visible';
const TARGET = `title: Merge target
whiteboard: 1
objects:
  - id: k1
    type: sticky
    box: { x: 0, y: 0, w: 160, h: 160 }
    text: Already here
`;
const SMALL_COUNT = parse(SMALL).objects.length;

export async function runWhiteboardMergeWalk(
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
    wearTheme,
    keepTheme,
    restoreTheme,
    dark,
    chooseByKeyboard,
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
    `Whiteboard merge ${stamp}`,
    [{ name: readerName, role: "reader" }],
  );
  const sourceTitle = `Merge source ${stamp}`;
  const targetTitle = `Merge target ${stamp}`;
  const secondTitle = `Merge second ${stamp}`;
  const sourceId = await boards.board(sourceTitle);
  const targetId = await boards.board(targetTitle, TARGET);
  const secondId = await boards.board(secondTitle);
  const embed = (board) => `::whiteboard{ref="ws/${board}"}`;
  const consumerTitle = `Merge notes ${stamp}`;
  const consumer = await api(author, "POST", "/api/v1/documents", {
    folderId: boards.folderId,
    title: consumerTitle,
    kind: "doc",
    yaml: `# ${consumerTitle}\n\n${embed(sourceId)}\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  // Chris's own documents: Alex may not open them, so they count as places Alex cannot open.
  const chrisRoot = await personalRootId(reader);
  const hidden = async (title, board) =>
    api(reader, "POST", "/api/v1/documents", {
      folderId: chrisRoot,
      title,
      kind: "doc",
      yaml: `# ${title}\n\n${embed(board)}\n`,
      schemaVersion: "1",
      dependencySelections: [],
    });
  const hiddenFirst = await hidden(`Private notes ${stamp}`, sourceId);
  const hiddenSecond = await hidden(`Private second ${stamp}`, secondId);
  check(
    `Setup: ${who}'s document and two of ${other}'s own documents show the boards`,
    consumer.status === 201 &&
      hiddenFirst.status === 201 &&
      hiddenSecond.status === 201,
    `${consumer.status} ${hiddenFirst.status} ${hiddenSecond.status} ${hiddenFirst.body?.code ?? ""}`,
  );
  const objectsOf = async (id) => {
    const head = await headOf(author, id);
    return {
      revision: head.document?.headRevisionId ?? null,
      objects: parse(head.yaml ?? "objects: []").objects ?? [],
    };
  };
  const trash = async (page, id) => {
    const current = await api(page, "GET", `/api/v1/documents/${id}`);
    return api(page, "DELETE", `/api/v1/documents/${id}`, undefined, {
      "If-Match": current.etag,
    });
  };
  const openMenu = async (page) => {
    await expect(page.getByRole("menu")).toHaveCount(0, { timeout: 10000 });
    await page.locator(FILE_MENU).first().click();
    await expect(page.getByRole("menu")).toBeVisible({ timeout: 10000 });
  };

  // J12: a reader is not offered the merge.
  await openBoard(reader, origin, sourceId);
  await openMenu(reader);
  await verify(
    `${other} (J12): a board ${other} may only read offers no "${ENTRY}"`,
    () =>
      expect(
        reader.getByRole("menuitem", { name: ENTRY, exact: true }),
      ).toHaveCount(0),
  );
  await reader.keyboard.press("Escape");

  // J2: the entry, the picker and the preview.
  const targetBefore = await objectsOf(targetId);
  await openBoard(author, origin, sourceId);
  await openMenu(author);
  await author.getByRole("menuitem", { name: ENTRY, exact: true }).click();
  await expect(author.locator(PICKER)).toBeVisible({ timeout: 30000 });
  await author
    .locator(`${PICKER} [data-slot="reference-search"]`)
    .fill(targetTitle);
  const row = author
    .locator(
      `${SEARCH} [data-search-row="reference"][data-search-id="${targetId}"]`,
    )
    .first();
  await expect(row).toBeVisible({ timeout: 60000 });
  await row.click();
  await expect(author.locator(SEARCH)).toHaveCount(0, { timeout: 30000 });
  const next = author.locator(`${PICKER} [data-slot="reference-choose"]`);
  await expect(next).toHaveText("Next");
  await expect(next).toBeEnabled({ timeout: 30000 });
  await next.click();
  const preview = author.locator(PREVIEW);
  await verify(
    `${who} (J2): the preview says ${SMALL_COUNT} items move into "${targetTitle}"`,
    async () => {
      await expect(preview).toHaveAttribute("data-state", "ready", {
        timeout: 30000,
      });
      await expect(preview).toContainText(
        `${SMALL_COUNT} items will move into ${targetTitle}.`,
      );
    },
  );
  await verify(
    `${who} (J2): "${consumerTitle}" will be updated; one place ${who} cannot open needs attention`,
    async () => {
      await expect(
        preview.locator('[data-slot="whiteboard-merge-updates"]'),
      ).toContainText(consumerTitle);
      await expect(
        preview.locator(
          '[data-slot="whiteboard-merge-blockers"] [data-blocker="unreadable"]',
        ),
      ).toContainText("1 place you cannot open");
      await expect(preview).not.toContainText(`Private notes ${stamp}`);
    },
  );
  const start = preview.locator('[data-slot="whiteboard-merge-start"]');
  await verify(`${who} (J2): the preview's action is "Merge and wait"`, () =>
    expect(start).toHaveText("Merge and wait"),
  );
  const unwritten = await objectsOf(targetId);
  check(
    `${who} (J2): the preview writes nothing to the target`,
    unwritten.revision === targetBefore.revision,
    `${targetBefore.revision} → ${unwritten.revision}`,
  );
  await shot(author, "whiteboard-merge-preview");

  // J8: the merge waits at Check.
  await start.click();
  const progress = author.locator(PROGRESS);
  await verify(
    `${who} (J8): the merge moves the content and waits at Check`,
    async () => {
      await expect(progress).toHaveAttribute("data-state", "waiting", {
        timeout: 60000,
      });
      for (const stage of ["transfer", "references"])
        await expect(
          progress.locator(`[data-stage="${stage}"]`),
        ).toHaveAttribute("data-state", "done");
      await expect(progress.locator('[data-stage="check"]')).toHaveAttribute(
        "data-state",
        "attention",
      );
      await expect(progress).toContainText(
        "The original whiteboard stays until everything is resolved.",
      );
    },
  );
  await shot(author, "whiteboard-merge-waiting");
  await author.keyboard.press("Escape");
  await expect(progress).toHaveCount(0, { timeout: 10000 });
  const banner = author.locator(BANNER);
  await verify(
    `${who} (J8): the original's banner says it is being merged into "${targetTitle}"`,
    async () => {
      await expect(banner).toHaveAttribute("data-side", "source", {
        timeout: 30000,
      });
      await expect(banner).toContainText(
        `This whiteboard is being merged into ${targetTitle}.`,
      );
    },
  );
  await shot(author, "whiteboard-merge-banner-source");
  // J4: the target already holds the moved items.
  const moved = await objectsOf(targetId);
  check(
    `${who} (J4): the target holds its own sticky and the ${SMALL_COUNT} moved items`,
    moved.objects.length >= targetBefore.objects.length + SMALL_COUNT &&
      moved.objects.some((object) => object.id === "k1"),
    `${targetBefore.objects.length} → ${moved.objects.length}`,
  );
  await openBoard(author, origin, targetId);
  await verify(
    `${who} (J8): the target's banner names the original, not yet retired`,
    async () => {
      await expect(banner).toHaveAttribute("data-side", "target", {
        timeout: 30000,
      });
      await expect(banner).toContainText(
        `Content from ${sourceTitle} was merged in. The original is not retired yet.`,
      );
    },
  );
  await shot(author, "whiteboard-merge-banner-target");

  // J8: Chris's document no longer shows the board; Resume retires the original.
  const removed = await trash(reader, hiddenFirst.body?.id);
  check(
    `Setup: ${other} moves their document to the trash`,
    removed.status === 200 || removed.status === 204,
    `${removed.status} ${removed.body?.code ?? ""}`,
  );
  await openBoard(author, origin, sourceId);
  await expect(banner).toHaveAttribute("data-side", "source", {
    timeout: 30000,
  });
  await banner.locator('[data-slot="whiteboard-merge-resume"]').click();
  await verify(
    `${who} (J8): Resume retires the original, says so and opens the target`,
    async () => {
      await expect(
        author.getByText(
          `Merge complete. ${sourceTitle} was moved to the trash.`,
        ),
      ).toBeVisible({ timeout: 60000 });
      await expect(author).toHaveURL(new RegExp(`#m/doc/${targetId}`), {
        timeout: 30000,
      });
      await expect(author.locator(VIEW)).toHaveAttribute(
        "data-state",
        "ready",
        { timeout: 60000 },
      );
      await expect(banner).toHaveCount(0);
    },
  );

  // J6: an old link to the original's frame.
  const merged = await objectsOf(targetId);
  await author.goto(`${origin}/#m/doc/${sourceId}&frame=f-ingest`, {
    waitUntil: "domcontentloaded",
  });
  await verify(
    `${who} (J6): the old link to "Ingest path" opens the target at the moved frame, in its one tab`,
    async () => {
      await expect(author).toHaveURL(new RegExp(`#m/doc/${targetId}&frame=`), {
        timeout: 30000,
      });
      await expect(author.locator(VIEW)).toHaveAttribute(
        "data-state",
        "ready",
        { timeout: 60000 },
      );
      const frame = new URL(author.url()).hash.match(/&frame=([^&]+)/)?.[1];
      const found = merged.objects.find(
        (object) => object.id === decodeURIComponent(frame ?? ""),
      );
      expect(found?.type).toBe("frame");
      // The old address leaves no tab of its own: the target's tab is the only one.
      await expect(
        author
          .locator('[data-slot="document-tab"]')
          .filter({ hasText: targetTitle }),
      ).toHaveCount(1);
      expect(found?.title ?? found?.text ?? "").toContain("Ingest");
    },
  );
  await shot(author, "whiteboard-merge-done");

  // J16: the second board, by keyboard, in Dark; then Stop merging keeps it.
  const kept = await keepTheme(author);
  try {
    await wearTheme(author, origin, dark);
    await openBoard(author, origin, secondId);
    await expect(author.getByRole("menu")).toHaveCount(0, { timeout: 10000 });
    await author.locator(FILE_MENU).first().focus();
    await author.keyboard.press("Enter");
    await expect(author.getByRole("menu")).toBeVisible({ timeout: 10000 });
    // Radix moves focus a moment after each key: the shared helper waits for every step.
    const reached = await chooseByKeyboard(author, ENTRY);
    check(`${who} (J16): the arrow keys reach "${ENTRY}"`, reached);
    const field = author.locator(`${PICKER} [data-slot="reference-search"]`);
    await expect(field).toBeFocused({ timeout: 30000 });
    await author.keyboard.type(targetTitle);
    await expect(
      author
        .locator(
          `${SEARCH} [data-search-row="reference"][data-search-id="${targetId}"]`,
        )
        .first(),
    ).toBeVisible({ timeout: 60000 });
    await author.keyboard.press("Enter");
    await verify(
      `${who} (J16): "Next" has the focus once the board is found`,
      () => expect(next).toBeFocused({ timeout: 30000 }),
    );
    await author.keyboard.press("Enter");
    await expect(preview).toHaveAttribute("data-state", "ready", {
      timeout: 30000,
    });
    let onStart = false;
    for (let step = 0; step < 20 && !onStart; step += 1) {
      onStart = await author.evaluate(
        () =>
          document.activeElement?.getAttribute("data-slot") ===
          "whiteboard-merge-start",
      );
      if (!onStart) await author.keyboard.press("Tab");
    }
    check(`${who} (J16): Tab reaches "Merge and wait"`, onStart);
    await shot(author, "whiteboard-merge-preview-dark");
    await author.keyboard.press("Enter");
    await verify(
      `${who} (J16): the merge waits and the focus is on the stage that needs attention`,
      async () => {
        await expect(progress).toHaveAttribute("data-state", "waiting", {
          timeout: 60000,
        });
        await expect(progress.locator('[data-stage="check"]')).toBeFocused({
          timeout: 10000,
        });
      },
    );
    await shot(author, "whiteboard-merge-waiting-dark");
    await author.keyboard.press("Escape");
    await expect(progress).toHaveCount(0, { timeout: 10000 });
    const stop = banner.locator('[data-slot="whiteboard-merge-stop"]');
    await expect(stop).toBeVisible({ timeout: 30000 });
    await shot(author, "whiteboard-merge-banner-source-dark");
    await stop.focus();
    await author.keyboard.press("Enter");
    const confirm = author
      .getByRole("alertdialog")
      .getByRole("button", { name: "Stop merging", exact: true });
    await expect(confirm).toBeVisible({ timeout: 10000 });
    await shot(author, "whiteboard-merge-stop-dark");
    await confirm.focus();
    await author.keyboard.press("Enter");
    await verify(
      `${who} (J16): Stop merging keeps the original and takes the banner away`,
      async () => {
        await expect(
          author.getByText("Merging stopped. The original whiteboard is kept."),
        ).toBeVisible({ timeout: 30000 });
        await expect(banner).toHaveCount(0, { timeout: 30000 });
      },
    );
    const still = await api(author, "GET", `/api/v1/documents/${secondId}`);
    check(
      `${who} (J16): the stopped merge's original still opens as itself`,
      still.status === 200 && still.body?.id === secondId,
      `${still.status} ${still.body?.id ?? ""}`,
    );
  } finally {
    await restoreTheme(author, kept);
  }
  await trash(reader, hiddenSecond.body?.id);
}
