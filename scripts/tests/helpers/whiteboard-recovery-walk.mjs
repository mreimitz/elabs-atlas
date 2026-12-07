/**
 * DG-534 E7 to E10: a whiteboard's save going wrong in a real browser, and coming back.
 *
 * Chris (an author with Contributor on a folder in Alex's Personal area) edits copies of the
 * `wb-small` board; Alex (the administrator) owns the folder. Each case has its own board, so
 * each revision count starts from one revision.
 *
 * - E7 (Light): every save POST is answered 500 by the walk (marked with the routed-failure
 *   header). After the third failure the "Not saved." banner shows the whiteboard's sentence with
 *   Try again and Download a copy; the editor stays on screen and the download holds the edits.
 *   Try again, with the route gone, stores exactly one new revision holding them.
 * - E8 (Keep mine in Light, Use theirs in Dark): Chris has the board open in two pages. Page 1
 *   moves everything right and its save is held; page 2 moves everything down and saves; then
 *   page 1's save goes on, so it reaches the server after page 2's (held, so that page 1 has
 *   unsaved changes when page 2's save is announced, and the order never races). Page 1 shows the
 *   conflict banner in the item's words; Compare… opens the comparison dialog. Keep mine stores
 *   one revision on top of page 2's, holding page 1's text; Use theirs stores nothing and page 1
 *   draws page 2's board. The history holds page 2's revision either way.
 * - E9 (Dark): the first save POST reaches the server (`route.fetch`) and its answer is aborted.
 *   The server announces the stored save, and the page's re-read of the board could settle it
 *   before the retry, so that read is held until the client has sent the save again with the same
 *   retry key. No banner shows, exactly one new revision is stored, and the editor's object count
 *   equals the edited count.
 * - E9, editing on (Dark): the save is stored, and its answer is held until Chris has moved the
 *   board again, then lost; so the second move is never part of the first save, and no retry comes
 *   before it. The stored save is Chris's own, so no conflict shows, and the second move
 *   is stored on top of it: exactly two new revisions.
 * - E10 (Dark): the save POST is held while Alex makes Chris a Reader of the folder; released,
 *   the server refuses it. "Editing stopped." shows with "Download a copy" and no Try again, the
 *   canvas turns read-only in place, no revision is stored, and the download holds the edits.
 *
 * Every case opens in its own theme through `wearTheme` (a reload: the app reads the stored theme
 * only when it loads) and checks, with the editor open, that the page wears it.
 *
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `whiteboardRecoveryWalk`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

/** The words the page shows (`SAVE_LABELS`, `WHITEBOARD_SAVE_LABELS`, `WHITEBOARD_EDITING_LABELS`). */
const WORDS = {
  notSaved: "Not saved.",
  failed: "This whiteboard could not be saved. Your changes are still here.",
  readOnly: "Editing stopped.",
  forbidden: "You no longer have edit access to this whiteboard.",
  retry: "Try again",
  download: "Download a copy",
  conflictTitle: "Someone else saved this whiteboard while you were editing",
  conflictBody:
    "Your changes are still here and are not saved. Compare the two versions, then keep yours or take theirs. Both stay in the history.",
  compare: "Compare…",
  compareTitle: "Their version and yours",
  keepMine: "Keep mine",
  useTheirs: "Use theirs",
};

const EDITOR = '[data-slot="whiteboard-editor"]';
const PROBLEM = '[data-slot="managed-save-problem"]';
const CONFLICT = '[data-slot="managed-conflict"]';

export async function runWhiteboardRecoveryWalk(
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
  const owner = adminName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);

  // Setup: Alex shares a Personal folder with Chris as Contributor. A Personal folder, so that
  // Chris still reads the unpublished board once E10 makes Chris a Reader there.
  const rootId = await personalRootId(admin);
  const self = await ownPrincipal(admin, rootId);
  const colleague = await folderPrincipal(admin, rootId, authorName);
  check(
    `Setup: ${owner} finds both people as grant principals`,
    Boolean(self?.objectId && colleague?.objectId),
  );
  const grantsWith = (role) => ({
    accessMode: "restricted",
    owners: [self],
    grants: [
      { principal: self, role: "folder-owner" },
      { principal: colleague, role },
    ],
  });
  const folder = await api(admin, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: `WB recovery ${stamp}`,
    ...grantsWith("contributor"),
  });
  check(
    `Setup: ${owner} shares a folder with ${who} as Contributor`,
    folder.status === 201 && typeof folder.body?.id === "string",
    `${folder.status} ${folder.body?.code ?? ""}`,
  );

  /** A fresh copy of `wb-small` in the shared folder; its ID. */
  const board = async (label) => {
    const made = await api(admin, "POST", "/api/v1/documents", {
      folderId: folder.body.id,
      title: `wb-small ${label} ${stamp}`,
      kind: "whiteboard",
      yaml: SMALL,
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

  /** Every revision of `id`, newest first, as the folder's owner reads them. */
  const revisionsOf = async (id) => {
    const items = [];
    let cursor = null;
    do {
      const answer = await api(
        admin,
        "GET",
        `/api/v1/documents/${id}/revisions${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      if (answer.status !== 200)
        throw new Error(`revisions of ${id}: ${answer.status}`);
      items.push(...(answer.body?.items ?? []));
      cursor = answer.body?.nextCursor ?? null;
    } while (cursor);
    return items;
  };

  const savesOf = (id) => `**/api/v1/documents/${id}/revisions`;
  const readOf = (id) => `**/api/v1/documents/${id}`;
  const isSave = (id) => (request) =>
    request.method() === "POST" &&
    new URL(request.url()).pathname === `/api/v1/documents/${id}/revisions`;

  /** Opens board `id` on `page` and switches to its editor. */
  const openEditor = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    const edit = page.locator('[data-slot="managed-document-edit"]');
    await expect(edit).toHaveAccessibleName("Edit", { timeout: 60000 });
    await edit.click();
    await expect(page.locator(EDITOR)).toBeVisible({ timeout: 30000 });
    await expect(page.locator(`${EDITOR} [data-object]`).first()).toBeVisible();
  };

  /** Checks that `page` really wears `theme`, as the app applied it to the document. */
  const inTheme = (page, tag, theme, which = "the editor") =>
    verify(`${tag}: ${which} is in the ${theme} theme`, () =>
      expect(page.locator("html")).toHaveAttribute("data-theme", theme),
    );

  /** Selects everything and nudges it with `key`: one command, one autosave. */
  const nudgeAll = async (page, key) => {
    await page.locator(EDITOR).focus();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press(key);
  };

  /** Where the editor draws sticky `n1`, as "x,y". */
  const n1 = async (page) => {
    const rect = page.locator(`${EDITOR} [data-object="n1"] rect`).first();
    return `${await rect.getAttribute("x")},${await rect.getAttribute("y")}`;
  };

  /** Clicks Download a copy in `scope` and returns the downloaded file's text. */
  const downloaded = async (page, scope) => {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30000 }),
      scope.getByRole("button", { name: WORDS.download, exact: true }).click(),
    ]);
    check(
      `${who}: the copy is saved as a .yaml file`,
      download.suggestedFilename().endsWith(".yaml"),
      download.suggestedFilename(),
    );
    return readFileSync(await download.path(), "utf8");
  };

  const kept = await keepTheme(author);
  const errors = [];
  const onError = (error) => errors.push(error.message);
  author.on("pageerror", onError);
  try {
    await author.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });

    // ── E7: three routed 500s, the banner, Try again ─────────────────────────────────────
    {
      await wearTheme(author, origin, light);
      const id = await board("E7");
      const tag = `${who} (E7, ${light})`;
      const sent = [];
      const fail = async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        sent.push(route.request().postDataJSON()?.yaml);
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          // Marks the answer as the walk's own, so the "no server error" check skips it.
          headers: { [routedFailureHeader]: "1" },
          body: JSON.stringify({
            code: "service-unavailable",
            message: "Service unavailable.",
          }),
        });
      };
      await author.route(savesOf(id), fail);
      let routed = true;
      try {
        await openEditor(author, id);
        await inTheme(author, tag, light);
        await nudgeAll(author, "ArrowRight");
        const problem = author.locator(PROBLEM);
        await verify(
          `${tag}: after the third failed save the banner shows the whiteboard's sentence`,
          async () => {
            await expect(problem).toHaveAttribute("data-status", "failed", {
              timeout: 30000,
            });
            await expect(problem.getByRole("alert")).toHaveText(
              `${WORDS.notSaved} ${WORDS.failed}`,
            );
            expect(sent.length).toBeGreaterThanOrEqual(3);
            await expect(
              problem.getByRole("button", { name: WORDS.retry, exact: true }),
            ).toBeVisible();
            await expect(
              problem.getByRole("button", {
                name: WORDS.download,
                exact: true,
              }),
            ).toBeVisible();
          },
        );
        const edited = sent.at(-1);
        check(
          `${tag}: every failed save sent the same edited text`,
          sent.every((yaml) => yaml === edited) && edited !== SMALL,
        );
        await verify(`${tag}: the edits stay on screen, editable`, () =>
          expect(author.locator(EDITOR)).toBeVisible(),
        );
        check(
          `${tag}: Download a copy holds the edits`,
          (await downloaded(author, problem)) === edited,
        );
        await shot(author, `whiteboard-save-failed-${light}`);
        await author.unroute(savesOf(id), fail);
        routed = false;
        const stored = author.waitForResponse(
          (response) => isSave(id)(response.request()),
          { timeout: 30000 },
        );
        await problem
          .getByRole("button", { name: WORDS.retry, exact: true })
          .click();
        const answer = await stored;
        check(
          `${tag}: Try again stores the save (201)`,
          answer.status() === 201,
          answer.status(),
        );
        await verify(`${tag}: the banner goes once it is saved`, () =>
          expect(problem).toHaveCount(0, { timeout: 30000 }),
        );
        const { yaml } = await headOf(author, id);
        const revisions = await revisionsOf(id);
        check(
          `${tag}: one new revision holds the edits`,
          revisions.length === 2 && yaml === edited,
          `${revisions.length} revisions`,
        );
      } finally {
        if (routed) await author.unroute(savesOf(id), fail);
      }
    }

    // ── E8: two pages; Keep mine in Light, Use theirs in Dark ────────────────────────────
    for (const round of [
      { theme: light, choice: WORDS.keepMine },
      { theme: dark, choice: WORDS.useTheirs },
    ]) {
      await wearTheme(author, origin, round.theme);
      const id = await board(`E8 ${round.choice}`);
      const tag = `${who} (E8 ${round.choice}, ${round.theme})`;
      const second = await author.context().newPage();
      second.on("pageerror", onError);
      let release;
      const held = new Promise((resolve) => (release = resolve));
      const holding = [];
      const hold = async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        holding.push(route.request().postDataJSON()?.yaml);
        await held;
        await route.continue();
      };
      await author.route(savesOf(id), hold);
      try {
        await openEditor(author, id);
        await openEditor(second, id);
        await inTheme(author, tag, round.theme, "page 1");
        await inTheme(second, tag, round.theme, "page 2");
        await nudgeAll(author, "ArrowRight");
        await expect.poll(() => holding.length, { timeout: 30000 }).toBe(1);
        const theirsSaved = second.waitForResponse(
          (response) => isSave(id)(response.request()),
          { timeout: 30000 },
        );
        await nudgeAll(second, "ArrowDown");
        const theirsAnswer = await theirsSaved;
        check(
          `${tag}: page 2's save is stored (201)`,
          theirsAnswer.status() === 201,
          theirsAnswer.status(),
        );
        const theirs = await headOf(author, id);
        const theirsAt = await n1(second);
        const mineSaved = author.waitForResponse(
          (response) => isSave(id)(response.request()),
          { timeout: 30000 },
        );
        release();
        const mineAnswer = await mineSaved;
        const mine = mineAnswer.request().postDataJSON()?.yaml;
        check(
          `${tag}: page 1's save is refused as stale`,
          mineAnswer.status() === 409 || mineAnswer.status() === 412,
          mineAnswer.status(),
        );
        const conflict = author.locator(CONFLICT);
        await verify(
          `${tag}: page 1 shows the conflict banner in the item's words`,
          async () => {
            await expect(conflict).toBeVisible({ timeout: 30000 });
            await expect(conflict.getByText(WORDS.conflictTitle)).toBeVisible();
            await expect(conflict.getByText(WORDS.conflictBody)).toBeVisible();
            for (const name of [WORDS.compare, WORDS.keepMine, WORDS.useTheirs])
              await expect(
                conflict.getByRole("button", { name, exact: true }),
              ).toBeVisible();
            await expect(author.locator(EDITOR)).toBeVisible();
            expect(await n1(author)).not.toBe(theirsAt);
          },
        );
        await conflict
          .getByRole("button", { name: WORDS.compare, exact: true })
          .click();
        const compared = author.getByRole("dialog", {
          name: WORDS.compareTitle,
        });
        await verify(`${tag}: Compare… opens the comparison`, () =>
          expect(compared).toBeVisible({ timeout: 30000 }),
        );
        await shot(author, `whiteboard-save-conflict-${round.theme}`);
        await author.keyboard.press("Escape");
        await expect(compared).toBeHidden({ timeout: 30000 });
        if (round.choice === WORDS.keepMine) {
          const keptSave = author.waitForResponse(
            (response) => isSave(id)(response.request()),
            { timeout: 30000 },
          );
          await conflict
            .getByRole("button", { name: WORDS.keepMine, exact: true })
            .click();
          const answer = await keptSave;
          check(
            `${tag}: Keep mine stores the save (201)`,
            answer.status() === 201,
            answer.status(),
          );
          await verify(`${tag}: the banner goes`, () =>
            expect(conflict).toHaveCount(0, { timeout: 30000 }),
          );
          const head = await headOf(author, id);
          const revisions = await revisionsOf(id);
          check(
            `${tag}: one revision holds mine, on top of page 2's`,
            head.yaml === mine &&
              revisions.length === 3 &&
              revisions[0]?.parentRevisionId ===
                theirs.document?.headRevisionId,
            `${revisions.length} revisions`,
          );
        } else {
          const posted = [];
          const onRequest = (request) => {
            if (isSave(id)(request)) posted.push(request);
          };
          author.on("request", onRequest);
          await conflict
            .getByRole("button", { name: WORDS.useTheirs, exact: true })
            .click();
          await verify(`${tag}: page 1 draws page 2's board`, async () => {
            await expect(conflict).toHaveCount(0, { timeout: 30000 });
            await expect.poll(() => n1(author)).toBe(theirsAt);
          });
          // Longer than the autosave delay: Use theirs sends nothing.
          await author.waitForTimeout(1500);
          author.off("request", onRequest);
          const head = await headOf(author, id);
          const revisions = await revisionsOf(id);
          check(
            `${tag}: Use theirs stores nothing; page 2's revision is the head`,
            posted.length === 0 &&
              head.yaml === theirs.yaml &&
              revisions.length === 2,
            `${posted.length} saves, ${revisions.length} revisions`,
          );
        }
        check(
          `${tag}: the history holds page 2's revision`,
          (await revisionsOf(id)).some(
            (r) => r.id === theirs.document?.headRevisionId,
          ),
        );
      } finally {
        release();
        await author.unroute(savesOf(id), hold);
        await second.close();
      }
    }

    // ── E9: the answer is lost; the retry with the same key ends saved ─────────────────
    {
      await wearTheme(author, origin, dark);
      const id = await board("E9");
      const tag = `${who} (E9, ${dark})`;
      const keys = [];
      const reached = [];
      const sent = [];
      let release = () => {};
      const resent = new Promise((resolve) => {
        release = resolve;
      });
      const loseFirst = async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        keys.push(route.request().headers()["idempotency-key"]);
        sent.push(route.request().postDataJSON()?.yaml);
        if (reached.length > 0) {
          release();
          return route.continue();
        }
        // The save reaches the server and is stored; its answer never reaches the page.
        const response = await route.fetch();
        reached.push(response.status());
        await route.abort("failed");
      };
      // The server announces the stored save, and the page's re-read would settle it first.
      const holdReread = async (route) => {
        if (keys.length > 0) await resent;
        await route.fallback();
      };
      await author.route(savesOf(id), loseFirst);
      await author.route(readOf(id), holdReread);
      try {
        await openEditor(author, id);
        await inTheme(author, tag, dark);
        const objects = author.locator(`${EDITOR} [data-object]`);
        await nudgeAll(author, "ArrowRight");
        const edited = await objects.count();
        await verify(`${tag}: the client sends the save again`, () =>
          expect.poll(() => keys.length, { timeout: 30000 }).toBe(2),
        );
        check(
          `${tag}: the lost save was stored, and the retry used the same key and text`,
          reached[0] === 201 &&
            typeof keys[0] === "string" &&
            keys[0].length > 0 &&
            keys[1] === keys[0] &&
            sent[1] === sent[0],
          `${JSON.stringify(reached)} ${JSON.stringify(keys)}`,
        );
        await verify(
          `${tag}: no conflict banner, no problem banner`,
          async () => {
            await expect
              .poll(async () => (await headOf(author, id)).yaml, {
                timeout: 30000,
              })
              .toBe(sent[0]);
            await expect(author.locator(CONFLICT)).toHaveCount(0);
            await expect(author.locator(PROBLEM)).toHaveCount(0);
          },
        );
        const head = await headOf(author, id);
        const revisions = await revisionsOf(id);
        check(
          `${tag}: exactly one new revision`,
          revisions.length === 2 && head.yaml === sent[0],
          `${revisions.length} revisions`,
        );
        check(
          `${tag}: the object count equals the edited count`,
          (await objects.count()) === edited,
        );
        await shot(author, `whiteboard-save-lost-answer-${dark}`);
      } finally {
        release();
        await author.unroute(readOf(id), holdReread);
        await author.unroute(savesOf(id), loseFirst);
      }
    }

    // ── E9, editing on: the answer is lost and the author moves the board again ──────────
    {
      const id = await board("E9 editing on");
      const tag = `${who} (E9 editing on, ${dark})`;
      const sent = [];
      let lost = null;
      let release = () => {};
      const movedOn = new Promise((resolve) => {
        release = resolve;
      });
      const loseFirst = async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        sent.push(route.request().postDataJSON()?.yaml);
        if (sent.length > 1) return route.continue();
        const response = await route.fetch();
        lost = response.status();
        await movedOn;
        await route.abort("failed");
      };
      await author.route(savesOf(id), loseFirst);
      try {
        await openEditor(author, id);
        await inTheme(author, tag, dark);
        await nudgeAll(author, "ArrowRight");
        await expect.poll(() => lost, { timeout: 30000 }).not.toBeNull();
        const before = await n1(author);
        await author.keyboard.press("ArrowDown");
        await expect.poll(() => n1(author)).not.toBe(before);
        const moved = await n1(author);
        release();
        await verify(
          `${tag}: the second move is stored, with no conflict and no problem banner`,
          async () => {
            await expect
              .poll(async () => (await revisionsOf(id)).length, {
                timeout: 30000,
              })
              .toBe(3);
            await expect(author.locator(CONFLICT)).toHaveCount(0);
            await expect(author.locator(PROBLEM)).toHaveCount(0);
          },
        );
        const head = await headOf(author, id);
        check(
          `${tag}: the lost save was stored, and the head holds the second move`,
          lost === 201 && sent.at(-1) !== sent[0] && head.yaml === sent.at(-1),
          `${lost}, ${sent.length} sends`,
        );
        check(
          `${tag}: the editor still draws the second move`,
          (await n1(author)) === moved,
        );
      } finally {
        release();
        await author.unroute(savesOf(id), loseFirst);
      }
    }

    // ── E10: edit access removed while a save is on its way ──────────────────────────────
    {
      await wearTheme(author, origin, dark);
      const id = await board("E10");
      const tag = `${who} (E10, ${dark})`;
      let release;
      const held = new Promise((resolve) => (release = resolve));
      const holding = [];
      const hold = async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        holding.push(route.request().postDataJSON()?.yaml);
        await held;
        await route.continue();
      };
      await author.route(savesOf(id), hold);
      try {
        await openEditor(author, id);
        await inTheme(author, tag, dark);
        await nudgeAll(author, "ArrowRight");
        await expect.poll(() => holding.length, { timeout: 30000 }).toBe(1);
        const edited = holding[0];
        const now = await api(
          admin,
          "GET",
          `/api/v1/folders/${folder.body.id}`,
        );
        const demoted = await api(
          admin,
          "PUT",
          `/api/v1/folders/${folder.body.id}/grants`,
          grantsWith("reader"),
          { "If-Match": now.etag },
        );
        check(
          `Setup: ${owner} makes ${who} a Reader of the folder while the save is held (200)`,
          demoted.status === 200,
          `${demoted.status} ${demoted.body?.code ?? ""}`,
        );
        const refused = author.waitForResponse(
          (response) => isSave(id)(response.request()),
          { timeout: 30000 },
        );
        release();
        const answer = await refused;
        // The server refuses it: 403, or the sanitized 404 a Reader's write gets (seen on the
        // dev server on 2026-12-06). The page must still say why in the whiteboard's words.
        check(
          `${tag}: the server refuses the released save`,
          answer.status() === 403 || answer.status() === 404,
          answer.status(),
        );
        const problem = author.locator(PROBLEM);
        await verify(
          `${tag}: "Editing stopped." with Download a copy, and no Try again`,
          async () => {
            await expect(problem).toHaveAttribute("data-status", "read-only", {
              timeout: 30000,
            });
            await expect(problem.getByRole("alert")).toHaveText(
              `${WORDS.readOnly} ${WORDS.forbidden}`,
            );
            await expect(
              problem.getByRole("button", { name: WORDS.retry, exact: true }),
            ).toHaveCount(0);
            await expect(
              problem.getByRole("button", {
                name: WORDS.download,
                exact: true,
              }),
            ).toBeVisible();
          },
        );
        await verify(
          `${tag}: the canvas turns read-only in place, with no handles`,
          async () => {
            await expect(author.locator(EDITOR)).toHaveCount(0);
            await expect(
              author.locator('[data-slot="whiteboard-selection"]'),
            ).toHaveCount(0);
            await expect(
              author.locator('[data-slot="whiteboard-view"]'),
            ).toHaveAttribute("data-state", "ready");
            expect(
              await author.locator("[data-whiteboard-item]").count(),
            ).toBeGreaterThan(0);
          },
        );
        check(
          `${tag}: Download a copy holds the edits`,
          (await downloaded(author, problem)) === edited && edited !== SMALL,
        );
        await shot(author, `whiteboard-save-stopped-${dark}`);
        const head = await headOf(admin, id);
        const revisions = await revisionsOf(id);
        check(
          `${tag}: no revision is stored`,
          revisions.length === 1 && head.yaml === SMALL,
          `${revisions.length} revisions`,
        );
      } finally {
        release();
        await author.unroute(savesOf(id), hold);
      }
    }
    check(`${who}: no page error`, errors.length === 0, errors.join(" | "));
  } finally {
    author.off("pageerror", onError);
    await restoreTheme(author, kept);
  }
}
