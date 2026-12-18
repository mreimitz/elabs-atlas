/**
 * DG-541 R9 to R11: a board's unsaved edits outlive the page, in a real browser.
 *
 * Every case runs in a browser profile of its own, which starts with the author's session, so the
 * unsaved edits on the device are this walk's alone and the shared pages stay as they were. Every
 * failing save is the walk's own 500 (marked with the routed-failure header).
 *
 * - R9 (reload in Light; the tab closed and opened again in Dark): every save fails, the page
 *   ends, and the next page offers the edits with their time. "Restore my changes" puts every
 *   edit back, one revision holds them, and the board offers nothing the next time.
 * - R10 (Light): another author signs in on the same browser profile and sees no trace of them.
 *   The first author still does (so they were there all the time), and once that author may only
 *   read the board, only "Download a copy" and "Discard" are offered.
 * - R11 (Dark): the edits were made on revision 3 and the board is at revision 5. The offer says
 *   so, Compare shows the edits beside the head, and "Restore my changes" ends in the ordinary
 *   conflict question: nothing is stored until it is answered.
 *
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `whiteboardDurableRecoveryWalk`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import {
  EDITOR,
  openBoard,
  openBoardEditor,
  ownProfile,
  sharedBoards,
  SMALL,
} from "./whiteboard-walk-boards.mjs";

const OFFER = '[data-slot="whiteboard-recovery"]';
const PROBLEM = '[data-slot="managed-save-problem"]';
const CONFLICT = '[data-slot="managed-conflict"]';
const COMPARE = '[data-slot="whiteboard-recovery-compare"]';
/** "You have unsaved changes from 14:32." */
const OFFERED = /^You have unsaved changes from .*\d.*\./;
const MOVED = "This whiteboard has changed since then.";
const NO_ACCESS = "You can no longer edit this whiteboard.";

export async function runWhiteboardDurableRecoveryWalk(
  origin,
  {
    author,
    authorName,
    second,
    secondName,
    admin,
    api,
    check,
    verify,
    shot,
    wearTheme,
    folderPrincipal,
    ownPrincipal,
    headOf,
    personalRootId,
    light,
    dark,
    routedFailureHeader,
  },
) {
  const who = authorName.split(" ")[0];
  const other = secondName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const both = [
    { name: authorName, role: "contributor" },
    { name: secondName, role: "contributor" },
  ];
  const boards = await sharedBoards(
    { admin, api, check, folderPrincipal, ownPrincipal, personalRootId },
    `WB unsaved ${stamp}`,
    both,
  );
  const { revisionsOf } = boards;

  const savesOf = (id) => `**/api/v1/documents/${id}/revisions`;
  const isSave = (id) => (response) =>
    response.request().method() === "POST" &&
    new URL(response.url()).pathname === `/api/v1/documents/${id}/revisions`;
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });

  const errors = [];
  /** A page in `profile`, in `theme`, whose uncaught errors count. */
  const open = async (profile, theme) => {
    const page = await profile.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    // A new page is blank, and a blank page has no storage: the theme is stored at Atlas's origin.
    await page.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
    await wearTheme(page, origin, theme);
    return page;
  };
  /** Answers every save of board `id` in `profile` with a 500; returns the undo. */
  const failSaves = async (profile, id) => {
    const fail = async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        headers: { [routedFailureHeader]: "1" },
        body: JSON.stringify({
          code: "service-unavailable",
          message: "Service unavailable.",
        }),
      });
    };
    await profile.route(savesOf(id), fail);
    return () => profile.unroute(savesOf(id), fail);
  };
  const downloaded = async (page, scope) => {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30000 }),
      button(scope, "Download a copy").click(),
    ]);
    return readFileSync(await download.path(), "utf8");
  };
  /** The texts of every board this device keeps unsaved edits for. */
  const onDevice = (page) =>
    page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open("atlas-whiteboard-edits");
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const all = db
              .transaction("edits", "readonly")
              .objectStore("edits")
              .getAll();
            all.onerror = () => reject(all.error);
            all.onsuccess = () => {
              db.close();
              resolve(all.result.map((record) => record.text));
            };
          };
        }),
    );
  /**
   * Edits board `id` while no save succeeds: everything one step right, then one step down once
   * the saves have failed. Returns the text a person would lose, as "Download a copy" gives it.
   */
  const editInVain = async (page, id, tag) => {
    await openBoardEditor(page, origin, id);
    const before = (await headOf(admin, id)).yaml;
    await page.locator(EDITOR).focus();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("ArrowRight");
    const problem = page.locator(PROBLEM);
    await expect(problem).toHaveAttribute("data-status", "failed", {
      timeout: 30000,
    });
    const first = await downloaded(page, problem);
    await page.locator(EDITOR).focus();
    await page.keyboard.press("ArrowDown");
    let edited = first;
    await expect(async () => {
      await expect(problem).toHaveAttribute("data-status", "failed");
      edited = await downloaded(page, problem);
      expect(edited).not.toBe(first);
    }).toPass({ timeout: 30000 });
    await verify(`${tag}: the device keeps the newest edits`, () =>
      expect
        .poll(async () => (await onDevice(page)).includes(edited), {
          timeout: 10000,
        })
        .toBe(true),
    );
    check(
      `${tag}: nothing of them is stored on the server`,
      edited !== before && (await headOf(admin, id)).yaml === before,
    );
    return edited;
  };
  /** The board is drawn and, after the time a look at the device takes, offers nothing. */
  const offersNothing = async (page, tag) => {
    await verify(tag, async () => {
      await expect(page.locator('[data-slot="whiteboard-view"]')).toHaveCount(
        1,
      );
      await page.waitForTimeout(2000);
      await expect(page.locator(OFFER)).toHaveCount(0);
      await expect(page.getByText(/unsaved changes/i)).toHaveCount(0);
    });
  };

  // ── R9: the page ends, the next one offers the edits ───────────────────────────────────
  for (const round of [
    { theme: light, how: "reload" },
    { theme: dark, how: "close the tab" },
  ]) {
    const tag = `${who} (R9 ${round.how}, ${round.theme})`;
    const id = await boards.board(`wb-small R9 ${round.how} ${stamp}`);
    const profile = await ownProfile(author);
    try {
      let page = await open(profile, round.theme);
      const heal = await failSaves(profile, id);
      const edited = await editInVain(page, id, tag);
      if (round.how === "reload") {
        await page.reload({ waitUntil: "domcontentloaded" });
      } else {
        await page.close();
        page = await open(profile, round.theme);
        await openBoard(page, origin, id);
      }
      const offer = page.locator(OFFER);
      await verify(
        `${tag}: the board offers the unsaved changes with their time`,
        async () => {
          await expect(offer).toBeVisible({ timeout: 60000 });
          await expect(offer.getByRole("status")).toHaveText(OFFERED);
          await expect(offer).not.toHaveAttribute("data-moved", /.*/);
          for (const name of ["Restore my changes", "Compare", "Discard"])
            await expect(button(offer, name)).toBeVisible();
          await expect(button(offer, "Download a copy")).toHaveCount(0);
        },
      );
      check(
        `${tag}: an offer alone stores nothing`,
        (await revisionsOf(id)).length === 1,
      );
      await shot(page, `whiteboard-recovery-offer-${round.theme}`);
      await heal();
      const stored = page.waitForResponse(isSave(id), { timeout: 30000 });
      await button(offer, "Restore my changes").click();
      const answer = await stored;
      check(
        `${tag}: "Restore my changes" is saved (201)`,
        answer.status() === 201,
        answer.status(),
      );
      await verify(
        `${tag}: the editor is open and the offer is gone`,
        async () => {
          await expect(page.locator(EDITOR)).toBeVisible();
          await expect(offer).toHaveCount(0);
          await expect(page.locator(PROBLEM)).toHaveCount(0);
        },
      );
      await page.waitForTimeout(1500);
      const revisions = await revisionsOf(id);
      check(
        `${tag}: one revision holds every edit`,
        revisions.length === 2 && (await headOf(admin, id)).yaml === edited,
        `${revisions.length} revisions`,
      );
      check(
        `${tag}: the device keeps nothing any more`,
        (await onDevice(page)).length === 0,
      );
      await page.reload({ waitUntil: "domcontentloaded" });
      await offersNothing(page, `${tag}: the next time nothing is offered`);
    } finally {
      await profile.close();
    }
  }

  // ── R10: another account on the same browser, and the same one without edit access ──────
  {
    const tag = `(R10, ${light})`;
    const id = await boards.board(`wb-small R10 ${stamp}`);
    const profile = await ownProfile(author);
    try {
      let page = await open(profile, light);
      await failSaves(profile, id);
      const edited = await editInVain(page, id, `${who} ${tag}`);
      await page.close();

      const own = await profile.cookies();
      await profile.clearCookies();
      await profile.addCookies((await second.context().storageState()).cookies);
      page = await open(profile, light);
      await openBoard(page, origin, id);
      const session = await api(page, "GET", "/api/session");
      check(
        `${other} ${tag}: the same browser is signed in as ${other}`,
        session.body?.subject?.displayName === secondName,
        session.body?.subject?.displayName,
      );
      await expect(
        page.locator('[data-slot="managed-document-edit"]'),
      ).toHaveAccessibleName("Edit", { timeout: 60000 });
      await offersNothing(
        page,
        `${other} ${tag}: may edit the board and sees no trace of ${who}'s edits`,
      );
      await page.close();

      await profile.clearCookies();
      await profile.addCookies(own);
      await boards.share([
        { name: authorName, role: "reader" },
        { name: secondName, role: "contributor" },
      ]);
      page = await open(profile, light);
      await openBoard(page, origin, id);
      const offer = page.locator(OFFER);
      await verify(
        `${who} ${tag}: without edit access only a copy or discarding is offered`,
        async () => {
          await expect(offer).toBeVisible({ timeout: 60000 });
          await expect(offer.getByRole("status")).toHaveText(OFFERED);
          await expect(offer).toContainText(NO_ACCESS);
          await expect(offer.getByRole("button")).toHaveText([
            "Download a copy",
            "Discard",
          ]);
        },
      );
      check(
        `${who} ${tag}: the copy holds every edit`,
        (await downloaded(page, offer)) === edited,
      );
      await shot(page, `whiteboard-recovery-no-access-${light}`);
      await button(offer, "Discard").click();
      const asked = page.getByRole("alertdialog", {
        name: "Discard your unsaved changes?",
      });
      await expect(asked).toBeVisible();
      await button(asked, "Keep them").click();
      await verify(`${who} ${tag}: "Keep them" keeps the offer`, async () => {
        await expect(asked).toBeHidden();
        await expect(offer).toBeVisible();
      });
      await button(offer, "Discard").click();
      await button(asked, "Discard").click();
      await verify(`${who} ${tag}: discarded, the offer goes`, () =>
        expect(offer).toHaveCount(0),
      );
      await page.reload({ waitUntil: "domcontentloaded" });
      await offersNothing(page, `${who} ${tag}: and it does not come back`);
      check(
        `${who} ${tag}: no revision was stored`,
        (await revisionsOf(id)).length === 1,
      );
    } finally {
      await profile.close();
      await boards.share(both);
    }
  }

  // ── R11: the board moved on while the edits waited ──────────────────────────────────────
  {
    const tag = `${who} (R11, ${dark})`;
    const id = await boards.board(`wb-small R11 ${stamp}`);
    const retained = (days) =>
      SMALL.replace("Retention 30 days", `Retention ${days} days`);
    await boards.save(id, retained(40));
    await boards.save(id, retained(50));
    const profile = await ownProfile(author);
    try {
      let page = await open(profile, dark);
      const heal = await failSaves(profile, id);
      const edited = await editInVain(page, id, tag);
      await page.close();
      // A closed page keeps its draft lock until it expires, and a lock refuses anyone else's save.
      await api(author, "DELETE", `/api/v1/documents/${id}/lock`);
      await boards.save(id, retained(60));
      const head = retained(70);
      await boards.save(id, head);
      check(
        `${tag}: the edits are on version 3 and the board is at version 5`,
        edited.includes("Retention 50 days") &&
          (await revisionsOf(id)).length === 5,
      );
      await heal();

      page = await open(profile, dark);
      await openBoard(page, origin, id);
      const offer = page.locator(OFFER);
      await verify(
        `${tag}: the offer says that the board has changed since`,
        async () => {
          await expect(offer).toBeVisible({ timeout: 60000 });
          await expect(offer).toHaveAttribute("data-moved", "true");
          await expect(offer.getByRole("status")).toContainText(MOVED);
        },
      );
      await shot(page, `whiteboard-recovery-moved-${dark}`);

      await button(offer, "Compare").click();
      const compare = page.locator(COMPARE);
      await verify(
        `${tag}: Compare shows the saved version beside the unsaved changes`,
        async () => {
          await expect(compare).toBeVisible();
          for (const [side, text] of [
            ["left", "Retention 70 days"],
            ["right", "Retention 50 days"],
          ])
            await expect(
              compare.locator(
                `[data-slot="board-compare-pane"][data-side="${side}"]`,
              ),
            ).toContainText(text, { timeout: 30000 });
          await expect(
            compare.locator('[data-change-item][data-element-id="n3"]'),
          ).toHaveAttribute("data-change", "changed");
          // "Restore selected" belongs to the history: the offer has its own button.
          await expect(
            compare.locator('[data-slot="board-compare-restore"]'),
          ).toHaveCount(0);
        },
      );
      await shot(page, `whiteboard-recovery-compare-${dark}`);
      await page.keyboard.press("Escape");
      await expect(compare).toBeHidden();

      await button(offer, "Restore my changes").click();
      const conflict = page.locator(CONFLICT);
      await verify(
        `${tag}: "Restore my changes" asks which version to keep`,
        async () => {
          await expect(conflict).toBeVisible({ timeout: 30000 });
          for (const name of ["Compare…", "Keep mine", "Use theirs"])
            await expect(button(conflict, name)).toBeVisible();
        },
      );
      // Longer than the autosave delay: nothing is overwritten without an answer.
      await page.waitForTimeout(2500);
      check(
        `${tag}: nothing is overwritten before that is answered`,
        (await revisionsOf(id)).length === 5 &&
          (await headOf(admin, id)).yaml === head,
      );
      const stored = page.waitForResponse(isSave(id), { timeout: 30000 });
      await button(conflict, "Keep mine").click();
      const answer = await stored;
      await verify(`${tag}: the question goes once it is answered`, () =>
        expect(conflict).toHaveCount(0, { timeout: 30000 }),
      );
      const revisions = await revisionsOf(id);
      check(
        `${tag}: "Keep mine" stores the edits as version 6, and version 5 stays`,
        answer.status() === 201 &&
          revisions.length === 6 &&
          (await headOf(admin, id)).yaml === edited,
        `${answer.status()}, ${revisions.length} revisions`,
      );
      await page.reload({ waitUntil: "domcontentloaded" });
      await offersNothing(page, `${tag}: the next time nothing is offered`);
    } finally {
      await profile.close();
    }
  }
  check(`${who}: no page error`, errors.length === 0, errors.join(" | "));
}
