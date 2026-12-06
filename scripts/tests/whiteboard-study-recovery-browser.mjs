/**
 * DG-532 S6 browser check: the whiteboard editor study keeps every edit through four failures,
 * saving through the hosted whiteboard kind (DG-533). It starts its own throwaway hosted Atlas
 * (`pnpm dev:managed --ephemeral --port 0 --json`; never port 6181, never `--db-port`), signs in,
 * stores a fresh `wb-small` board per case through the API, and opens the study on it
 * (`?wb-study=wb-small&wb-board=<id>&wb-media=<id>`).
 *
 *   node scripts/tests/whiteboard-study-recovery-browser.mjs [--cases upload,save,stale,lost]
 *     [--out <dir>]
 *
 * Cases (each on its own board):
 *   upload  the picture upload is routed to a 500 (marked `x-atlas-walk-routed`): the bar says
 *           "Couldn't upload the image. Try again." with Try again and Cancel; nothing is placed
 *           or saved; Try again files and places it once.
 *   save    the save is routed to a 500 with the `x-atlas-walk-routed` header: "Couldn't save
 *           your changes. Try again."; the server holds no new revision; Try again saves once.
 *   stale   a second tab saves first; the first tab's save is refused (412 or 409): "Someone else
 *           saved this board. Your changes are kept; reload to combine them." with "Reload and
 *           keep my changes" and "Discard my changes". Keeping re-applies the first tab's edit on
 *           the second tab's revision (both stickies, each once, the same new ID made unique);
 *           then the second tab, now stale, discards and shows the head.
 *   lost    the save reaches the server and its response is aborted: "Couldn't confirm that your
 *           changes were saved. Try again."; Try again finds the landed revision and adopts it
 *           without a second save.
 * After each recovery the page is reloaded and the board read back from the server: every edit
 * is there exactly once, and the revision count is the number of edits saved (no duplicate).
 *
 * Exit 0 when every assertion holds, 1 otherwise; the failing lines are printed with `FAIL`.
 */
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { WB_SMALL } from "../../src/whiteboard-study/sample-board.ts";
import { RECOVERY_LABELS } from "../../src/whiteboard-study/hosted-board.ts";
import { whiteboardYaml } from "./fixtures/whiteboard-boards.mjs";
import {
  CANVAS_NAME,
  firstDocumentId,
  frames,
  launchBrowser,
  nodeCentre,
  openContext,
  signIn,
  startStudyServer,
  waitSelectReady,
} from "./helpers/whiteboard-study-host.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { values } = parseArgs({
  options: {
    cases: { type: "string", default: "upload,save,stale,lost" },
    out: { type: "string", default: join(root, ".local/evidence/DG-532") },
  },
});
const cases = values.cases.split(",");
const ROUTED = "x-atlas-walk-routed";

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures += 1;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`,
  );
};

/** A 1x1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

/** A JSON API call as the page's person (CSRF token for writes), answered `{ status, body }`. */
async function api(page, method, path, body) {
  return page.evaluate(
    async ({ method, path, body }) => {
      const csrf =
        method === "GET"
          ? null
          : (
              await (
                await fetch("/api/auth/csrf", { cache: "no-store" })
              ).json()
            ).token;
      const response = await fetch(path, {
        method,
        cache: "no-store",
        headers: {
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      let parsed = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      return { status: response.status, body: parsed };
    },
    { method, path, body },
  );
}

/** The board's head as the server holds it: revision ID, parsed board, revision count. */
async function serverHead(page, boardId) {
  const doc = await api(page, "GET", `/api/v1/documents/${boardId}`);
  const headId = doc.body?.headRevisionId;
  const revision = await api(
    page,
    "GET",
    `/api/v1/documents/${boardId}/revisions/${headId}`,
  );
  const list = await api(
    page,
    "GET",
    `/api/v1/documents/${boardId}/revisions?limit=50`,
  );
  const loaded = loadWhiteboard(revision.body?.yaml ?? "");
  return {
    revisionId: headId,
    board: loaded.board,
    diagnostics: loaded.diagnostics.length,
    revisions: list.body?.items?.length ?? -1,
  };
}

const idsOf = (board) => board?.objects.map((o) => o.id) ?? [];
const added = (before, after) => {
  const had = new Set(idsOf(before));
  return idsOf(after).filter((id) => !had.has(id));
};
const unique = (board) => new Set(idsOf(board)).size === idsOf(board).length;

async function main() {
  const server = await startStudyServer({
    logFile: join(values.out, "study-recovery-server.log"),
  });
  const browser = await launchBrowser();
  try {
    const setup = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const person = server.users.find((u) => u.key === "bea") ?? server.users[0];
    const home = await signIn(setup, server.origin, person.displayName);
    const hostDocId = await firstDocumentId(home);
    const rootId = (await api(home, "GET", "/api/v1/personal")).body?.root?.id;
    check("Setup: the Personal root is read", typeof rootId === "string");
    const media = await api(home, "POST", "/api/v1/documents", {
      folderId: rootId,
      title: `Study pictures ${Date.now()}`,
      kind: "doc",
      yaml: "# Study pictures\n",
      schemaVersion: "1",
      dependencySelections: [],
    });
    check(
      "Setup: the pictures document is stored",
      media.status === 201,
      `${media.status} ${media.body?.code ?? ""}`,
    );
    const storageState = await setup.storageState();

    const newBoard = async (name) => {
      const made = await api(home, "POST", "/api/v1/documents", {
        folderId: rootId,
        title: `wb-small ${name} ${Date.now()}`,
        kind: "whiteboard",
        yaml: whiteboardYaml(WB_SMALL),
        schemaVersion: "1",
        dependencySelections: [],
      });
      check(
        `${name}: the wb-small board is stored as a hosted whiteboard`,
        made.status === 201 && typeof made.body?.id === "string",
        `${made.status} ${made.body?.code ?? ""}`,
      );
      return made.body.id;
    };
    const url = (boardId) =>
      `${server.origin}/?${new URLSearchParams({
        "wb-study": "wb-small",
        "wb-board": boardId,
        "wb-media": media.body.id,
      })}#m/doc/${hostDocId}`;
    const context = await openContext(browser, storageState, {
      theme: "light",
    });
    const open = async (boardId) => {
      const page = await context.newPage();
      page.on("pageerror", (error) =>
        console.log(`page error: ${error.message.split("\n")[0]}`),
      );
      await page.goto(url(boardId));
      await waitSelectReady(page);
      await frames(page, 5);
      return page;
    };
    const ctx = { home, open, newBoard, context };

    if (cases.includes("upload")) await caseUpload(ctx);
    if (cases.includes("save")) await caseSave(ctx);
    if (cases.includes("stale")) await caseStale(ctx);
    if (cases.includes("lost")) await caseLost(ctx);
    await setup.close();
  } finally {
    await browser.close();
    await server.stop();
  }
  console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILED`);
  process.exitCode = failures === 0 ? 0 : 1;
}

// ---- helpers on the study page ----------------------------------------------------------------

async function waitSaveState(page, state, timeout = 30000) {
  await page.waitForFunction(
    ({ name, state }) =>
      document
        .querySelector(`[aria-label="${name}"]`)
        ?.getAttribute("data-wb-save") === state,
    { name: CANVAS_NAME, state },
    { timeout },
  );
}

/**
 * The status of the board's next save as the page sees it (a routed answer included). Armed
 * before the action that saves, so a save that starts and ends quickly is not missed.
 */
const nextSave = (page, boardId) =>
  page
    .waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          `/api/v1/documents/${boardId}/revisions`,
      { timeout: 30000 },
    )
    .then((response) => response.status());

const stickyCount = (page) =>
  page.evaluate(
    () => document.querySelectorAll('.react-flow__node[data-id^="n"]').length,
  );

/** One keyboard sticky: N, Enter, then back to Select. Checks that the sticky was drawn. */
async function addSticky(page, label) {
  const before = await stickyCount(page);
  const canvas = page.getByRole("application", { name: CANVAS_NAME });
  await canvas.focus();
  await page.keyboard.press("n");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
  await frames(page, 3);
  const after = await stickyCount(page);
  check(
    `${label}: N then Enter draws one sticky`,
    after === before + 1,
    `${before} -> ${after}`,
  );
}

/** The recovery bar: its message and button names, or null when none is shown. */
async function recovery(page, timeout = 30000) {
  const bar = page.locator('[data-slot="whiteboard-recovery"]');
  try {
    await bar.waitFor({ state: "visible", timeout });
  } catch {
    return null;
  }
  return {
    role: await bar.getAttribute("role"),
    text: (await bar.locator("span").first().textContent())?.trim(),
    buttons: await bar
      .getByRole("button")
      .evaluateAll((list) => list.map((b) => b.textContent.trim())),
  };
}

const sameList = (a, b) =>
  JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...b].sort());

/** Reloads the study and checks the board read back holds each of `ids` exactly once. */
async function reloadAndCount(page, boardId, ids, label) {
  await page.reload();
  await waitSelectReady(page);
  await frames(page, 5);
  const head = await serverHead(page, boardId);
  const counts = ids.map(
    (id) => idsOf(head.board).filter((x) => x === id).length,
  );
  const drawn = await page.evaluate(
    (ids) =>
      ids.map(
        (id) =>
          document.querySelectorAll(
            `.react-flow__node[data-id="${CSS.escape(id)}"]`,
          ).length,
      ),
    ids,
  );
  check(
    `${label}: after reload the server's board holds each edit exactly once`,
    ids.length > 0 && counts.every((n) => n === 1) && unique(head.board),
    `${ids.join(",")} -> ${counts.join(",")}`,
  );
  check(
    `${label}: after reload the study draws each edit once`,
    drawn.every((n) => n === 1),
    drawn.join(","),
  );
  return head;
}

const routedFailure = (route) =>
  route.fulfill({
    status: 500,
    headers: { [ROUTED]: "1", "content-type": "application/json" },
    body: JSON.stringify({
      error: "Routed failure",
      code: "internal",
      requestId: "routed",
    }),
  });

// ---- cases ------------------------------------------------------------------------------------

async function caseUpload({ open, newBoard, home }) {
  const label = "S6 upload";
  const boardId = await newBoard(label);
  const page = await open(boardId);
  const before = await serverHead(home, boardId);
  const uploads = "**/api/v1/documents/*/media/items";
  await page.route(uploads, routedFailure);
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
  const bar = await recovery(page);
  check(
    `${label}: the failure is announced with its message`,
    bar?.role === "alert" && bar.text === RECOVERY_LABELS.uploadFailed,
    JSON.stringify(bar),
  );
  check(
    `${label}: the recovery offers Try again and Cancel`,
    sameList(bar?.buttons, [
      RECOVERY_LABELS.tryAgain,
      RECOVERY_LABELS.cancelUpload,
    ]),
    JSON.stringify(bar?.buttons),
  );
  const imagesNow = await page
    .locator('.react-flow__node[data-id^="img"]')
    .count();
  check(`${label}: nothing is placed while the upload failed`, imagesNow === 0);
  await page.unroute(uploads);
  const placed = nextSave(page, boardId);
  await page.getByRole("button", { name: RECOVERY_LABELS.tryAgain }).click();
  await page
    .locator('[data-slot="whiteboard-recovery"]')
    .waitFor({ state: "hidden", timeout: 30000 });
  check(`${label}: the placed picture is saved`, (await placed) === 201);
  await waitSaveState(page, "saved");
  const after = await serverHead(home, boardId);
  const newIds = added(before.board, after.board);
  check(
    `${label}: Try again places and saves the picture once`,
    newIds.length === 1 &&
      after.board.objects.find((o) => o.id === newIds[0])?.type === "image" &&
      after.revisions === before.revisions + 1,
    `${newIds.join(",")}; revisions ${before.revisions} -> ${after.revisions}`,
  );
  const head = await reloadAndCount(page, boardId, newIds, label);
  check(
    `${label}: one revision per saved edit`,
    head.revisions === before.revisions + 1,
    `${head.revisions}`,
  );
  await page.close();
}

async function caseSave({ open, newBoard, home }) {
  const label = "S6 save";
  const boardId = await newBoard(label);
  const page = await open(boardId);
  const before = await serverHead(home, boardId);
  const saves = `**/api/v1/documents/${boardId}/revisions`;
  let routed = 0;
  await page.route(saves, (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    routed += 1;
    return routedFailure(route);
  });
  await addSticky(page, label);
  const bar = await recovery(page);
  check(
    `${label}: the failure is announced with its message`,
    bar?.role === "alert" && bar.text === RECOVERY_LABELS.failed,
    JSON.stringify(bar),
  );
  check(
    `${label}: the recovery offers Try again`,
    sameList(bar?.buttons, [RECOVERY_LABELS.tryAgain]),
    JSON.stringify(bar?.buttons),
  );
  const during = await serverHead(home, boardId);
  check(
    `${label}: the routed 500 wrote nothing`,
    routed === 1 &&
      during.revisionId === before.revisionId &&
      during.revisions === before.revisions,
    `routed ${routed}; revisions ${during.revisions}`,
  );
  await page.unroute(saves);
  const retried = nextSave(page, boardId);
  await page.getByRole("button", { name: RECOVERY_LABELS.tryAgain }).click();
  check(`${label}: Try again saves`, (await retried) === 201);
  await waitSaveState(page, "saved");
  const after = await serverHead(home, boardId);
  const newIds = added(before.board, after.board);
  check(
    `${label}: Try again saves the sticky once`,
    newIds.length === 1 && after.revisions === before.revisions + 1,
    `${newIds.join(",")}; revisions ${before.revisions} -> ${after.revisions}`,
  );
  check(
    `${label}: the bar is gone after the save`,
    (await recovery(page, 2000)) === null,
  );
  const head = await reloadAndCount(page, boardId, newIds, label);
  check(
    `${label}: one revision per saved edit`,
    head.revisions === before.revisions + 1,
    `${head.revisions}`,
  );
  await page.close();
}

async function caseStale({ open, newBoard, home }) {
  const label = "S6 stale";
  const boardId = await newBoard(label);
  const first = await open(boardId);
  const second = await open(boardId);
  const before = await serverHead(home, boardId);
  // The second tab saves first.
  const theirSave = nextSave(second, boardId);
  await addSticky(second, label);
  check(`${label}: the second tab saves`, (await theirSave) === 201);
  await waitSaveState(second, "saved");
  const theirs = await serverHead(home, boardId);
  const theirIds = added(before.board, theirs.board);
  check(
    `${label}: the second tab's sticky is saved`,
    theirIds.length === 1 && theirs.revisions === before.revisions + 1,
    theirIds.join(","),
  );
  // The first tab's save names the old revision: the server refuses it.
  const refusals = [];
  first.on("response", (response) => {
    if (
      response.request().method() === "POST" &&
      response.url().endsWith(`/documents/${boardId}/revisions`)
    )
      refusals.push(response.status());
  });
  await addSticky(first, label);
  const bar = await recovery(first);
  check(
    `${label}: the server refuses the stale save with 412 or 409`,
    refusals.length === 1 && [412, 409].includes(refusals[0]),
    refusals.join(","),
  );
  check(
    `${label}: the refusal is announced with its message`,
    bar?.role === "alert" && bar.text === RECOVERY_LABELS.stale,
    JSON.stringify(bar),
  );
  check(
    `${label}: the recovery offers keep and discard`,
    sameList(bar?.buttons, [
      RECOVERY_LABELS.keepMine,
      RECOVERY_LABELS.discardMine,
    ]),
    JSON.stringify(bar?.buttons),
  );
  const during = await serverHead(home, boardId);
  check(
    `${label}: nothing is overwritten while the choice is open`,
    during.revisionId === theirs.revisionId,
  );
  const combined = nextSave(first, boardId);
  await first.getByRole("button", { name: RECOVERY_LABELS.keepMine }).click();
  check(`${label}: keeping my changes saves`, (await combined) === 201);
  await waitSaveState(first, "saved");
  const after = await serverHead(home, boardId);
  const allNew = added(before.board, after.board);
  const myIds = allNew.filter((id) => !theirIds.includes(id));
  const stickies = allNew.map(
    (id) => after.board.objects.find((o) => o.id === id)?.type,
  );
  check(
    `${label}: keeping my changes holds both stickies, each once`,
    allNew.length === 2 &&
      myIds.length === 1 &&
      stickies.every((t) => t === "sticky") &&
      unique(after.board) &&
      after.revisions === before.revisions + 2,
    `${allNew.join(",")}; revisions ${before.revisions} -> ${after.revisions}`,
  );
  check(
    `${label}: the combined save is on the second tab's revision`,
    after.diagnostics === 0 && after.revisionId !== theirs.revisionId,
  );
  await reloadAndCount(first, boardId, allNew, `${label} keep`);

  // The second tab's base is now old: its next edit (removing n1) is refused as stale; it
  // discards, and the head comes back with n1 and both stickies.
  const headNow = await serverHead(home, boardId);
  const n1 = await nodeCentre(second, "n1");
  await second.mouse.click(n1.x, n1.y);
  await second.keyboard.press("Delete");
  await frames(second, 3);
  check(
    `${label}: the second tab removes n1`,
    (await nodeCentre(second, "n1")) === null,
  );
  const bar2 = await recovery(second);
  check(
    `${label}: the second tab's next save is refused too`,
    bar2?.text === RECOVERY_LABELS.stale,
    JSON.stringify(bar2),
  );
  await second
    .getByRole("button", { name: RECOVERY_LABELS.discardMine })
    .click();
  await waitSaveState(second, "saved");
  await frames(second, 5);
  const afterDiscard = await serverHead(home, boardId);
  // Object nodes only: helper nodes (a connector's free end, `pt:<id>:to`) have a colon.
  const drawn = await second.evaluate(() =>
    [...document.querySelectorAll(".react-flow__node[data-id]")]
      .map((n) => n.getAttribute("data-id"))
      .filter((id) => !id.includes(":")),
  );
  check(
    `${label}: discarding writes nothing`,
    afterDiscard.revisionId === headNow.revisionId &&
      afterDiscard.revisions === headNow.revisions,
  );
  check(
    `${label}: discarding shows the head's objects`,
    [...allNew, "n1"].every(
      (id) => drawn.filter((d) => d === id).length === 1,
    ) &&
      drawn.every((id) =>
        [
          ...idsOf(headNow.board),
          ...(headNow.board?.areas ?? []).map((a) => a.id),
        ].includes(id),
      ),
    `drawn ${drawn.join(",")}; head ${[...idsOf(headNow.board), ...(headNow.board?.areas ?? []).map((a) => a.id)].join(",")}`,
  );
  await first.close();
  await second.close();
}

async function caseLost({ open, newBoard, home }) {
  const label = "S6 lost";
  const boardId = await newBoard(label);
  const page = await open(boardId);
  const before = await serverHead(home, boardId);
  const saves = `**/api/v1/documents/${boardId}/revisions`;
  let reached = 0;
  await page.route(saves, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    // The request reaches the server; its answer never reaches the page.
    const answer = await route.fetch();
    reached = answer.status();
    await route.abort("failed");
  });
  await addSticky(page, label);
  const bar = await recovery(page);
  check(
    `${label}: the save reached the server and landed`,
    reached === 201,
    `${reached}`,
  );
  check(
    `${label}: the missing answer is announced with its message`,
    bar?.role === "alert" && bar.text === RECOVERY_LABELS.lost,
    JSON.stringify(bar),
  );
  check(
    `${label}: the recovery offers Try again`,
    sameList(bar?.buttons, [RECOVERY_LABELS.tryAgain]),
    JSON.stringify(bar?.buttons),
  );
  const landed = await serverHead(home, boardId);
  await page.unroute(saves);
  let posts = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith(`/documents/${boardId}/revisions`)
    )
      posts += 1;
  });
  await page.getByRole("button", { name: RECOVERY_LABELS.tryAgain }).click();
  await waitSaveState(page, "saved");
  await frames(page, 10);
  const after = await serverHead(home, boardId);
  const newIds = added(before.board, after.board);
  check(
    `${label}: Try again adopts the landed save without a second one`,
    posts === 0 &&
      after.revisionId === landed.revisionId &&
      after.revisions === before.revisions + 1 &&
      newIds.length === 1,
    `posts ${posts}; revisions ${before.revisions} -> ${after.revisions}`,
  );
  // A later edit saves on the adopted revision (the etag was taken from the head).
  const laterSave = nextSave(page, boardId);
  await addSticky(page, label);
  check(`${label}: the later edit saves`, (await laterSave) === 201);
  await waitSaveState(page, "saved");
  const later = await serverHead(home, boardId);
  const laterIds = added(before.board, later.board);
  check(
    `${label}: the next edit saves on the adopted revision`,
    laterIds.length === 2 && later.revisions === before.revisions + 2,
    `${laterIds.join(",")}; revisions ${later.revisions}`,
  );
  const head = await reloadAndCount(page, boardId, laterIds, label);
  check(
    `${label}: one revision per saved edit`,
    head.revisions === before.revisions + 2,
    `${head.revisions}`,
  );
  await page.close();
}

await main();
