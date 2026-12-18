/**
 * DG-541 R1 to R5, R8, R12 and R16: links to a place on a board, comments on it, what a removal
 * leaves elsewhere, and bringing deleted objects back, in a real browser.
 *
 * - R1 (Light): "Copy link here" on an object, a frame and an area writes the address of each, and
 *   each opened in a new page brings its place to the middle of the view, outlined for two seconds.
 * - R2: the copied link's toast opens Access, headed by who can open this.
 * - R3: a person without access and a signed-out one open the same link and learn nothing of the
 *   board: no title, no text, no frame name, in the page or in the server's answer.
 * - R4 (Dark, 390 by 844, a finger): a Reader opens the link, holds on the object, adds a comment.
 * - R5 (Light): the commented object moves and its pin with it; the commented frame is deleted and
 *   the thread stays listed, with a dashed pin where the frame was, also after a reload.
 * - R8 (Dark): deleting a frame two documents show names both and says how many more there are. The
 *   "Used in" answer is the walk's own; what the server counts is proven in the database suite
 *   `managed-whiteboard-used-in`.
 * - R12 (Light, keyboard alone): a deleted group comes back from History's comparison with its
 *   IDs, next to what another person added since, as one version; "Undo" removes it again.
 * - R16: a comment is on its way while the access is taken away: refused, nothing is stored, and
 *   the composer keeps the text and says why.
 *
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `whiteboardReviewWalk`.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { removeObjects } from "../../../src/spec/whiteboard-edit.mjs";
import { loadWhiteboard } from "../../../src/spec/whiteboard-source.mjs";
import {
  EDITOR,
  openBoard,
  openBoardEditor,
  ownProfile,
  sharedBoards,
  VIEW,
} from "./whiteboard-walk-boards.mjs";

const CAMERA = '[data-slot="whiteboard-camera"]';
const MENU = '[data-slot="whiteboard-context-menu"]';
const HIGHLIGHT = '[data-slot="whiteboard-place-highlight"]';
const PINS = '[data-slot="whiteboard-comment-pins"]';
const NEW_COMMENT = '[data-slot="comments-new"]';
const PROPERTIES = '[data-slot="whiteboard-properties"]';
const REMOVE = '[data-slot="whiteboard-remove-used"]';
const REVIEW = '[data-slot="compare-review"]';
const NO_ACCESS = "You no longer have access to this whiteboard.";

/** Places on `wb-small`, in board units; a frame is taken by its title band. */
const PLACES = {
  object: {
    at: { x: 180, y: 130 },
    box: { x: 80, y: 40, w: 200, h: 120 },
    scope: "&object=s-api",
  },
  frame: {
    at: { x: 300, y: -92 },
    box: { x: -200, y: -100, w: 760, h: 520 },
    scope: "&frame=f-ingest",
  },
  area: {
    at: { x: 600, y: -20 },
    box: { x: -200, y: -100, w: 1360, h: 300 },
    scope: "&area=Hot%20path",
  },
};

/** R12: a group of three shapes with the two connectors between them. */
const GROUP_IDS = ["a", "b", "c", "ab", "bc", "g"];
const GROUPED = `whiteboard: 1
title: Release plan
objects:
  - { id: a, type: shape, shape: rect, box: { x: 0, y: 0, w: 160, h: 80 }, label: Build }
  - { id: b, type: shape, shape: rect, box: { x: 260, y: 0, w: 160, h: 80 }, label: Test }
  - { id: c, type: shape, shape: rect, box: { x: 520, y: 0, w: 160, h: 80 }, label: Publish }
  - { id: ab, type: connector, from: { object: a, anchor: right }, to: { object: b, anchor: left } }
  - { id: bc, type: connector, from: { object: b, anchor: right }, to: { object: c, anchor: left } }
  - { id: g, type: group, members: [a, b, c] }
  - { id: floor, type: shape, shape: rect, box: { x: 0, y: 240, w: 680, h: 60 }, label: Operations }
`;
const STICKY =
  "  - { id: later, type: sticky, box: { x: 760, y: 0, w: 160, h: 160 }, text: Added by a colleague }\n";

const objectsOf = (yaml) => {
  const { board } = loadWhiteboard(yaml);
  return new Map((board?.objects ?? []).map((object) => [object.id, object]));
};

export async function runWhiteboardReviewWalk(
  origin,
  {
    author,
    authorName,
    reader,
    readerName,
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
    phone,
    routedFailureHeader,
  },
) {
  const who = authorName.split(" ")[0];
  const other = readerName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const writes = { name: authorName, role: "contributor" };
  const reads = { name: readerName, role: "reader" };
  const boards = await sharedBoards(
    { admin, api, check, folderPrincipal, ownPrincipal, personalRootId },
    `WB review ${stamp}`,
    [writes],
  );
  const errors = [];
  const profiles = [];
  const profileOf = async (page, options) => {
    const profile = await ownProfile(page, options);
    profiles.push(profile);
    return profile;
  };
  const pageIn = async (profile, theme) => {
    const page = await profile.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    // A new page is blank, and a blank page has no storage: the theme is stored at Atlas's origin.
    if (theme) {
      await page.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
      await wearTheme(page, origin, theme);
    }
    return page;
  };
  const menuItem = (page, name) =>
    page.locator(MENU).getByRole("menuitem", { name, exact: true });
  const comments = (page) => page.getByRole("region", { name: "Comments" });
  const pin = (page, thread) =>
    page.locator(`${PINS} [data-thread="${thread}"]`);

  const camera = async (page) => {
    const value = await page
      .locator(CAMERA)
      .first()
      .getAttribute("data-transform");
    const m = /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/.exec(
      value ?? "",
    );
    if (!m) throw new Error(`no camera: ${value}`);
    return { x: +m[1], y: +m[2], k: +m[3] };
  };
  /** A board point in client pixels; `canvas` is the view or the editor. */
  const screenOf = async (page, point, canvas = VIEW) => {
    const [t, box] = await Promise.all([
      camera(page),
      page.locator(canvas).boundingBox(),
    ]);
    return { x: box.x + t.x + point.x * t.k, y: box.y + t.y + point.y * t.k };
  };
  const rightClick = async (page, point, canvas) => {
    const at = await screenOf(page, point, canvas);
    await page.mouse.click(at.x, at.y, { button: "right" });
    await expect(page.locator(MENU)).toBeVisible();
  };
  /** How far the pin of `thread` is from the top right corner of `box`, in pixels. */
  const pinOff = async (page, thread, box, canvas) => {
    const corner = await screenOf(page, { x: box.x + box.w, y: box.y }, canvas);
    const drawn = await pin(page, thread).boundingBox();
    if (!drawn) return Infinity;
    return Math.hypot(drawn.x - corner.x, drawn.y + drawn.height - corner.y);
  };
  /** Sends the text in the open composer; the thread the server stored. */
  const post = async (page, id, text) => {
    const field = page.locator(`${NEW_COMMENT} textarea`);
    await expect(field).toBeVisible();
    await field.fill(text);
    const stored = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === `/api/v1/documents/${id}/comments`,
      { timeout: 30000 },
    );
    await field.press("ControlOrMeta+Enter");
    const answer = await stored;
    return { status: answer.status(), body: await answer.json() };
  };
  const threadsOf = async (id) => {
    const answer = await api(
      admin,
      "GET",
      `/api/v1/documents/${id}/comments?status=all`,
    );
    return answer.body?.threads ?? [];
  };

  try {
    const desk = await profileOf(author);
    await desk.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin,
    });
    const title = `wb-small review ${stamp}`;
    const id = await boards.board(title);

    // ── R1: each copied link opens at its place ──────────────────────────────────────────
    const links = {};
    {
      const page = await pageIn(desk, light);
      await openBoard(page, origin, id);
      for (const [name, place] of Object.entries(PLACES)) {
        const tag = `${who} (R1 ${name}, ${light})`;
        await rightClick(page, place.at);
        if (name === "object")
          await shot(page, `whiteboard-place-menu-${light}`);
        await menuItem(page, "Copy link here").click();
        const toast = page.getByText("Link copied", { exact: true }).last();
        await expect(toast).toBeVisible();
        links[name] = await page.evaluate(() => navigator.clipboard.readText());
        check(
          `${tag}: the link is the address of the board and the place`,
          links[name] === `${origin}/#m/doc/${id}${place.scope}`,
          links[name],
        );
        const opened = await pageIn(desk);
        await opened.goto(links[name], { waitUntil: "domcontentloaded" });
        const highlight = opened.locator(HIGHLIGHT);
        await verify(
          `${tag}: opened in a new page, the place is outlined`,
          () => expect(highlight).toBeVisible({ timeout: 60000 }),
        );
        if (name === "frame")
          await shot(opened, `whiteboard-place-highlight-${light}`);
        await verify(`${tag}: the outline goes after two seconds`, () =>
          expect(highlight).toHaveCount(0, { timeout: 6000 }),
        );
        const { box } = place;
        const middle = await screenOf(opened, {
          x: box.x + box.w / 2,
          y: box.y + box.h / 2,
        });
        const view = await opened.locator(VIEW).boundingBox();
        const off = Math.max(
          Math.abs(middle.x - (view.x + view.width / 2)),
          Math.abs(middle.y - (view.y + view.height / 2)),
        );
        check(
          `${tag}: the place is in the middle of the view`,
          off <= 2,
          `${off} px`,
        );
        await opened.close();
      }

      // ── R2: who can open this ──────────────────────────────────────────────────────────
      await openBoard(page, origin, id);
      await rightClick(page, PLACES.frame.at);
      await menuItem(page, "Copy link here").click();
      await page
        .getByRole("button", { name: "Who can open this", exact: true })
        .last()
        .click();
      const access = page.locator('[data-slot="managed-access"]');
      await verify(
        `${who} (R2, ${light}): the link's toast opens Access, headed by who can open this`,
        async () => {
          await expect(
            access.getByRole("heading", { name: "Who can open this" }),
          ).toBeVisible({ timeout: 30000 });
          await expect(access).toContainText(
            "People without access to this whiteboard will not see it.",
          );
        },
      );
      await shot(page, `whiteboard-place-audience-${light}`);
      await page.close();
    }

    // ── R3: no access, and not signed in ─────────────────────────────────────────────────
    const secrets = [title, "Ingest path", "Latency budget", "Hot path"];
    const tells = async (page) => {
      const text = `${await page.title()}\n${await page.content()}`;
      return secrets.filter((secret) => text.includes(secret));
    };
    {
      const profile = await profileOf(reader);
      const page = await pageIn(profile, light);
      const answers = [];
      page.on("response", (response) => {
        if (new URL(response.url()).pathname.includes(id))
          answers.push(
            response.text().then(
              (text) => ({ status: response.status(), text }),
              () => ({ status: response.status(), text: "" }),
            ),
          );
      });
      await page.goto(links.frame, { waitUntil: "domcontentloaded" });
      await verify(
        `${other} (R3, no access): the link opens the not-found page`,
        () =>
          expect(
            page.locator(
              '[data-slot="open-failure"][data-open-failure="missing"]',
            ),
          ).toBeVisible({ timeout: 60000 }),
      );
      const told = await tells(page);
      check(
        `${other} (R3, no access): the page and its title say nothing of the board`,
        told.length === 0,
        told.join(", "),
      );
      const heard = await Promise.all(answers);
      check(
        `${other} (R3, no access): no answer of the server does either`,
        heard.length > 0 &&
          heard.every(
            ({ status, text }) =>
              status === 404 &&
              !secrets.some((secret) => text.includes(secret)),
          ),
        heard.map(({ status }) => status).join(", "),
      );
    }
    {
      const profile = await author.context().browser().newContext();
      profiles.push(profile);
      const page = await pageIn(profile);
      await page.goto(links.frame, { waitUntil: "domcontentloaded" });
      await verify(
        "Signed out (R3): the link asks for the sign-in and shows no board",
        async () => {
          await expect(
            page.getByRole("button", { name: /sign in/i }).first(),
          ).toBeVisible({ timeout: 60000 });
          await expect(page.locator(VIEW)).toHaveCount(0);
        },
      );
      const told = await tells(page);
      check(
        "Signed out (R3): the page and its title say nothing of the board",
        told.length === 0,
        told.join(", "),
      );
    }

    // ── R4: a Reader comments with a finger ──────────────────────────────────────────────
    await boards.share([writes, reads]);
    let onObject;
    {
      const tag = `${other} (R4, ${phone.width}x${phone.height}, ${dark})`;
      const profile = await profileOf(reader, {
        viewport: phone,
        hasTouch: true,
        isMobile: true,
      });
      const page = await pageIn(profile, dark);
      await page.goto(links.object, { waitUntil: "domcontentloaded" });
      await expect(page.locator(HIGHLIGHT)).toBeVisible({ timeout: 60000 });
      await verify(`${tag}: the link lands on the object`, async () => {
        const at = await screenOf(page, PLACES.object.at);
        expect(at.x > 0 && at.x < phone.width).toBe(true);
        expect(at.y > 0 && at.y < phone.height).toBe(true);
      });
      await expect(page.locator(HIGHLIGHT)).toHaveCount(0, { timeout: 6000 });
      const at = await screenOf(page, PLACES.object.at);
      const cdp = await profile.newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: Math.round(at.x), y: Math.round(at.y), id: 1 }],
      });
      await expect(page.locator(MENU)).toBeVisible({ timeout: 5000 });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await verify(
        `${tag}: the menu stays after the finger lifts, its entries at least 44 px high`,
        async () => {
          await page.waitForTimeout(400);
          await expect(page.locator(MENU)).toBeVisible();
          const box = await menuItem(page, "Add comment here").boundingBox();
          expect(box.height).toBeGreaterThanOrEqual(44);
        },
      );
      await shot(page, `whiteboard-comment-menu-phone-${dark}`);
      await menuItem(page, "Add comment here").tap();
      const said = `Is 200 ms enough? ${stamp}`;
      const answer = await post(page, id, said);
      onObject = answer.body?.id ?? answer.body?.thread?.id;
      check(
        `${tag}: the comment is stored`,
        answer.status === 201 && typeof onObject === "string",
        `${answer.status} ${answer.body?.code ?? ""}`,
      );
      await verify(`${tag}: the comment is listed`, () =>
        expect(comments(page).getByText(said).first()).toBeVisible(),
      );
      await shot(page, `whiteboard-comment-phone-${dark}`);
      const stored = (await threadsOf(id)).find((t) => t.id === onObject);
      check(
        `${tag}: it is on the object, with the object's place`,
        stored?.anchor?.kind === "whiteboard" &&
          stored.anchor.object === "s-api" &&
          stored.anchor.box?.x === PLACES.object.box.x,
        JSON.stringify(stored?.anchor),
      );
      await verify(`${tag}: its pin is at the object's corner`, () =>
        expect
          .poll(() => pinOff(page, onObject, PLACES.object.box), {
            timeout: 10000,
          })
          .toBeLessThan(24),
      );
      await verify(`${tag}: nothing offers to edit the board`, () =>
        expect(page.locator('[data-slot="managed-document-edit"]')).toHaveCount(
          0,
        ),
      );
    }

    // ── R5: the target moves, then goes ──────────────────────────────────────────────────
    {
      const tag = `${who} (R5, ${light})`;
      const page = await pageIn(desk, light);
      await openBoardEditor(page, origin, id);
      await rightClick(page, { x: 800, y: -92 }, EDITOR);
      await menuItem(page, "Add comment here").click();
      const answer = await post(page, id, `Do we need this frame? ${stamp}`);
      const onFrame = answer.body?.id ?? answer.body?.thread?.id;
      check(
        `${tag}: a comment on a frame is stored`,
        answer.status === 201 && typeof onFrame === "string",
        `${answer.status} ${answer.body?.code ?? ""}`,
      );
      // Opening the thread brought the frame into view; the object is off screen until Fit.
      await page.locator('[data-slot="whiteboard-zoom-fit"]').click();
      let rest = "";
      await expect
        .poll(async () => {
          const before = rest;
          rest = JSON.stringify(await camera(page));
          return rest === before;
        })
        .toBe(true);
      const isSave = (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          `/api/v1/documents/${id}/revisions`;

      const from = await screenOf(page, PLACES.object.at, EDITOR);
      await page.mouse.click(from.x, from.y);
      let saved = page.waitForResponse(isSave, { timeout: 30000 });
      await page.locator(EDITOR).focus();
      for (let n = 0; n < 4; n += 1)
        await page.keyboard.press("Shift+ArrowDown");
      await saved.catch(async (error) => {
        await shot(page, `whiteboard-move-unsaved-${light}`);
        throw error;
      });
      let moved;
      await expect
        .poll(
          async () => {
            moved = objectsOf((await headOf(admin, id)).yaml).get("s-api")?.box;
            return moved?.y > PLACES.object.box.y;
          },
          { timeout: 30000 },
        )
        .toBe(true);
      await verify(`${tag}: the pin moves with its object`, () =>
        expect
          .poll(() => pinOff(page, onObject, moved, EDITOR), { timeout: 10000 })
          .toBeLessThan(24),
      );

      const store = { x: 640, y: -100, w: 520, h: 520 };
      const band = await screenOf(page, { x: 800, y: -92 }, EDITOR);
      await page.mouse.click(band.x, band.y);
      saved = page.waitForResponse(isSave, { timeout: 30000 });
      await page.locator(EDITOR).focus();
      await page.keyboard.press("Delete");
      await saved;
      const listsIt = async (canvas, when) => {
        if (!(await comments(page).isVisible()))
          await page.locator('[data-slot="comments-toggle"]').click();
        await verify(
          `${tag}: ${when}, the thread is listed as one whose target is gone`,
          () =>
            expect(
              comments(page).locator(
                `[data-slot="comments-orphaned"] [data-thread="${onFrame}"]`,
              ),
            ).toBeVisible({ timeout: 30000 }),
        );
        await verify(
          `${tag}: ${when}, a dashed pin says so where the frame was`,
          async () => {
            await expect(pin(page, onFrame)).toHaveAttribute("data-gone", "");
            await expect(pin(page, onFrame)).toHaveAccessibleName(
              /The commented item was removed\./,
            );
            await expect
              .poll(() => pinOff(page, onFrame, store, canvas), {
                timeout: 10000,
              })
              .toBeLessThan(24);
          },
        );
      };
      await listsIt(EDITOR, "after the frame is deleted");
      await shot(page, `whiteboard-comment-removed-${light}`);
      // The editor's address is the board's: going there again is no navigation. Done leaves it.
      const edit = page.locator('[data-slot="managed-document-edit"]');
      await edit.click();
      await expect(edit).toHaveAccessibleName("Edit", { timeout: 30000 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator(VIEW)).toHaveAttribute("data-state", "ready", {
        timeout: 60000,
      });
      await listsIt(VIEW, "after a reload");
      await page.close();
    }

    // ── R8: a frame other documents show ─────────────────────────────────────────────────
    {
      const tag = `${who} (R8, ${dark})`;
      const used = await boards.board(`wb-small R8 ${stamp}`);
      const places = [
        { title: "Platform handbook", kind: "doc" },
        { title: "Quarterly review", kind: "story" },
      ].map((entry) => ({
        ...entry,
        documentId: randomUUID(),
        latest: true,
        published: false,
      }));
      const page = await pageIn(desk, dark);
      await page.route(
        (url) => url.pathname === `/api/v1/documents/${used}/used-in`,
        async (route) => {
          const part = new URL(route.request().url()).searchParams.get("part");
          const shown = part === "frame:f-ingest";
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: { [routedFailureHeader]: "1" },
            body: JSON.stringify({
              items: shown ? places : [],
              nextCursor: null,
              unreadableCount: shown ? 1 : 0,
            }),
          });
        },
      );
      await openBoardEditor(page, origin, used);
      const band = await screenOf(page, PLACES.frame.at, EDITOR);
      await page.mouse.click(band.x, band.y);
      // Properties is the outline panel's footer: the panel opens closed.
      const outline = page.locator('[data-slot="whiteboard-outline-toggle"]');
      if ((await outline.getAttribute("aria-pressed")) !== "true")
        await outline.click();
      const line = page.locator(
        `${PROPERTIES} [data-slot="whiteboard-used-in"]`,
      );
      await verify(
        `${tag}: Properties says how many places show the frame`,
        () =>
          expect(line)
            .toHaveText("Used in 3 places", { timeout: 15000 })
            .catch(async (error) => {
              await shot(page, `whiteboard-used-in-missing-${dark}`);
              throw error;
            }),
      );
      await line.click();
      const list = page.getByRole("list", { name: "Places that show it" });
      await verify(
        `${tag}: the list names the two and counts the one that cannot be opened`,
        async () => {
          for (const { title: name } of places)
            await expect(list.getByRole("link", { name })).toBeVisible();
          await expect(list).toContainText("1 more that you cannot open");
        },
      );
      await shot(page, `whiteboard-used-in-${dark}`);
      await page.keyboard.press("Escape");
      await page.locator(EDITOR).focus();
      await page.keyboard.press("Delete");
      const ask = page.locator(REMOVE);
      await verify(
        `${tag}: deleting the frame asks first and names the two`,
        async () => {
          await expect(ask).toBeVisible();
          await expect(ask).toContainText("Delete this frame?");
          await expect(ask).toContainText("This frame is shown in 3 places.");
          for (const { title: name } of places)
            await expect(ask).toContainText(name);
        },
      );
      await shot(page, `whiteboard-remove-used-${dark}`);
      await page.keyboard.press("Escape");
      await verify(`${tag}: Escape keeps the frame`, async () => {
        await expect(ask).toHaveCount(0);
        await expect(
          page.locator(`${EDITOR} [data-object="f-ingest"]`),
        ).toHaveCount(1);
      });
      await page.keyboard.press("Delete");
      await page
        .locator('[data-slot="whiteboard-remove-used-confirm"]')
        .click();
      await verify(`${tag}: "Delete anyway" deletes it`, async () => {
        await expect(
          page.locator(`${EDITOR} [data-object="f-ingest"]`),
        ).toHaveCount(0);
        await expect
          .poll(
            async () =>
              objectsOf((await headOf(admin, used)).yaml).has("f-ingest"),
            { timeout: 30000 },
          )
          .toBe(false);
      });
      await page.close();
    }

    // ── R12: a deleted group comes back ──────────────────────────────────────────────────
    {
      const tag = `${who} (R12, keyboard, ${light})`;
      const plan = await boards.board(`Release plan ${stamp}`, GROUPED);
      const first = (await headOf(admin, plan)).document.headRevisionId;
      const gone = removeObjects(GROUPED, ["g"]);
      if (!gone.ok) throw new Error(`setup: ${JSON.stringify(gone)}`);
      await boards.save(plan, gone.text);
      const head = await boards.save(plan, gone.text.trimEnd() + "\n" + STICKY);
      const before = objectsOf((await headOf(admin, plan)).yaml);
      check(
        `${tag}: set up: the group is deleted and a colleague's sticky is there`,
        before.has("later") && !GROUP_IDS.some((part) => before.has(part)),
        [...before.keys()].join(", "),
      );
      const page = await pageIn(desk, light);
      const errorsBefore = errors.length;
      await page.goto(`${origin}/#m/doc/${plan}&history=${head}`, {
        waitUntil: "domcontentloaded",
      });
      const tick = (revision) => page.locator(`[id="revision-${revision}"]`);
      await expect(tick(first)).toBeVisible({ timeout: 60000 });
      for (const revision of [first, head]) {
        await tick(revision).focus();
        await page.keyboard.press("Space");
        await expect(tick(revision)).toBeChecked();
      }
      await page.locator('[data-slot="history-compare"]').focus();
      await page.keyboard.press("Enter");
      const review = page.locator(REVIEW);
      const group = review.locator(
        '[data-slot="board-compare-pane"][data-side="left"] button[data-mark-id]',
      );
      await verify(
        `${tag}: the comparison shows the group as removed and the sticky as added`,
        async () => {
          await expect(group.first()).toBeVisible({ timeout: 60000 });
          await expect(
            review.locator(
              '[data-change-item][data-change="added"][data-element-id="later"]',
            ),
          ).toHaveCount(1);
        },
      );
      const restore = review.locator('[data-slot="board-compare-restore"]');
      await verify(`${tag}: nothing picked, nothing to restore`, () =>
        expect(restore).toBeDisabled(),
      );
      // Tab reaches the removed group from the dialog's start, Space picks it.
      const picked = review.locator('button[data-mark-id="g"]');
      let reached = false;
      for (let n = 0; n < 40 && !reached; n += 1) {
        await page.keyboard.press("Tab");
        reached = await picked.evaluate(
          (node) => node === document.activeElement,
        );
      }
      check(`${tag}: Tab reaches the removed group`, reached);
      await page.keyboard.press("Space");
      await verify(`${tag}: Space picks it`, async () => {
        await expect(picked).toHaveAttribute("aria-pressed", "true");
        await expect(restore).toHaveText("Restore selected (1)");
      });
      await shot(page, `whiteboard-compare-restore-${light}`);
      const count = (await boards.revisionsOf(plan)).length;
      await restore.focus();
      await page.keyboard.press("Enter");
      await verify(`${tag}: the comparison closes and says so`, async () => {
        await expect(review).toHaveCount(0, { timeout: 30000 });
        await expect(
          page.getByText(/^\d+ items? restored$/).last(),
        ).toBeVisible();
      });
      const after = objectsOf((await headOf(admin, plan)).yaml);
      const original = objectsOf(GROUPED);
      check(
        `${tag}: every part is back with its ID, and the sticky stays`,
        GROUP_IDS.every(
          (part) =>
            JSON.stringify(after.get(part)) ===
            JSON.stringify(original.get(part)),
        ) && after.has("later"),
        [...after.keys()].join(", "),
      );
      check(
        `${tag}: one new version holds them`,
        (await boards.revisionsOf(plan)).length === count + 1,
      );
      await page
        .getByRole("button", { name: "Undo", exact: true })
        .last()
        .click();
      await verify(
        `${tag}: "Undo" takes them off again and leaves the sticky`,
        () =>
          expect
            .poll(
              async () => {
                const now = objectsOf((await headOf(admin, plan)).yaml);
                return (
                  now.has("later") && !GROUP_IDS.some((part) => now.has(part))
                );
              },
              { timeout: 30000 },
            )
            .toBe(true),
      );
      check(
        `${tag}: no uncaught error`,
        errors.length === errorsBefore,
        errors.slice(errorsBefore).join(" | "),
      );
      await page.close();
    }

    // ── R16: the access goes while a comment is on its way ───────────────────────────────
    {
      const tag = `${other} (R16, ${light})`;
      const held = await boards.board(`wb-small R16 ${stamp}`);
      const profile = await profileOf(reader);
      const page = await pageIn(profile, light);
      await openBoard(page, origin, held);
      await rightClick(page, PLACES.object.at);
      await menuItem(page, "Add comment here").click();
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      let caught;
      const waiting = new Promise((resolve) => {
        caught = resolve;
      });
      await page.route(
        (url) => url.pathname === `/api/v1/documents/${held}/comments`,
        async (route) => {
          if (route.request().method() !== "POST") return route.fallback();
          caught();
          await gate;
          await route.continue();
        },
      );
      const text = `This must not be lost ${stamp}`;
      const field = page.locator(`${NEW_COMMENT} textarea`);
      await field.fill(text);
      const answered = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname ===
            `/api/v1/documents/${held}/comments`,
        { timeout: 60000 },
      );
      await field.press("ControlOrMeta+Enter");
      await waiting;
      await boards.share([writes]);
      release();
      const answer = await answered;
      check(
        `${tag}: the server refuses the comment`,
        answer.status() === 404 || answer.status() === 403,
        answer.status(),
      );
      await verify(
        `${tag}: the composer keeps the text and says why`,
        async () => {
          await expect(
            comments(page).getByText(NO_ACCESS, { exact: true }),
          ).toBeVisible();
          await expect(field).toHaveValue(text);
          // The craft review: an alert, and Post stays off while it stands.
          await expect(
            comments(page).locator('[data-slot="comments-access-lost"]'),
          ).toHaveAttribute("role", "alert");
          await expect(
            page.locator(NEW_COMMENT).getByRole("button", {
              name: "Post",
              exact: true,
            }),
          ).toBeDisabled();
        },
      );
      await shot(page, `whiteboard-comment-no-access-${light}`);
      check(
        `${tag}: no thread is stored`,
        (await threadsOf(held)).length === 0,
      );
    }
    check(
      "Whiteboard review: no uncaught error in any page",
      errors.length === 0,
      errors.join(" | "),
    );
  } finally {
    for (const profile of profiles) await profile.close();
  }
}
