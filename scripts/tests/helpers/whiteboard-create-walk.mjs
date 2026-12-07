/**
 * DG-533 K14 and K15: creating a whiteboard and reading one.
 *
 * K14: an author creates a whiteboard into an empty Personal folder from the Create dialog,
 * by pointer in Light and by keyboard alone in Dark. The kind toggle offers Whiteboard right
 * after Story with the whiteboard icon; the starters show as cards, blank first. In the pointer
 * round a held create shows the button's pending state, and a refused one keeps the dialog open
 * with the inline sentence and focus on the button. The board opens empty in its editor shell,
 * is the same after a reload, and search lists it by its title with the whiteboard icon. The
 * reference picker is not opened: a whiteboard is not pickable in DG-533 (DG-540 owns that).
 * DG-534: on the desktop the author's bar offers Edit; Edit opens the board's editor with its
 * empty-board hint, and Done returns to the view.
 *
 * K15: a reader opens the `wb-small` board's link on a 390 by 844 touch phone. The board draws
 * read only with no edit control and the quiet "View only" plate; a one-finger drag pans and a
 * two-finger pinch zooms, each changing the camera's transform. DG-534 E11: the author, on the
 * same phone, gets "View only" too, its reason the phone's ("edited on a larger screen").
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const EMPTY = "This whiteboard is empty.";
/** The editor's hint on an empty board (`WHITEBOARD_EMPTY_HINT`). */
const EMPTY_HINT = "Double-click to add a note, or pick a tool.";
/** Why a phone shows a whiteboard read only (`WHITEBOARD_LABELS.phoneViewOnly`). */
const PHONE_VIEW_ONLY = "Whiteboards are edited on a larger screen.";
const CREATE_FAILED = "The whiteboard was not created. Try again.";
const SUBMIT = "Create whiteboard and open";
/** The whiteboard icon (lucide Shapes) as the toggle and the search row draw it. */
const ICON = "svg.lucide-shapes";
/** The document view switch's words (`DOCUMENT_VIEW_LABELS.web` and `.paged`). */
const VIEW_SWITCH = ["Web", "Pages"];

/** DG-533: a whiteboard has no Web or Pages presentation, so its bar offers no such switch. */
async function expectNoViewSwitch(page) {
  // The bar is drawn first, so the absence is read from a drawn bar.
  await expect(
    page.locator('[data-slot="diagram-toolbar"]').first(),
  ).toBeVisible({
    timeout: 30000,
  });
  await expect(
    page.locator('[data-slot="document-view-controls"]'),
  ).toHaveCount(0);
  for (const name of VIEW_SWITCH)
    for (const role of ["radio", "button"])
      await expect(page.getByRole(role, { name, exact: true })).toHaveCount(0);
}

export async function runWhiteboardCreateWalk(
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
    preferTheme,
    keepTheme,
    restoreTheme,
    appliedTheme,
    homeActions,
    expandSidebar,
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
  const stamp = randomUUID().slice(0, 8);
  const rootId = await personalRootId(author);
  check(`Setup: ${who} reads the Personal root`, typeof rootId === "string");
  const kept = await keepTheme(author);
  try {
    for (const round of [
      { theme: light, by: "pointer" },
      { theme: dark, by: "keyboard" },
    ]) {
      const tag = `${who} (${round.theme}, ${round.by})`;
      const folderName = `WB create ${round.by} ${stamp}`;
      const folder = await api(author, "POST", "/api/v1/folders", {
        parentId: rootId,
        name: folderName,
        accessMode: "inherited",
        grants: [],
      });
      check(
        `Setup: ${tag} has an empty Personal folder`,
        folder.status === 201 && typeof folder.body?.id === "string",
        `${folder.status} ${folder.body?.code ?? ""}`,
      );
      const title = `Board ${round.by} ${stamp}`;
      await preferTheme(author, round.theme);
      const band = await homeActions(author, origin, authorName);
      await expect
        .poll(() => appliedTheme(author), { timeout: 15000 })
        .toBe(round.theme);
      const newAsset = band.getByRole("button", {
        name: "New asset",
        exact: true,
      });
      if (round.by === "pointer") await newAsset.click();
      else {
        await newAsset.focus();
        await author.keyboard.press("Enter");
      }
      const create = author.getByRole("dialog", {
        name: "Create",
        exact: true,
      });
      await expect(create).toBeVisible({ timeout: 30000 });
      // The kind toggle is a single-choice toggle group: a radiogroup named by its eyebrow.
      const kinds = create
        .getByRole("radiogroup", { name: "What are you making", exact: true })
        .getByRole("radio");
      await verify(
        `${tag}: the kind toggle offers Whiteboard right after Story, with the whiteboard icon`,
        async () => {
          await expect(kinds.first()).toBeVisible({ timeout: 30000 });
          const names = (await kinds.allInnerTexts()).map((s) => s.trim());
          expect(names.indexOf("Whiteboard")).toBe(names.indexOf("Story") + 1);
          await expect(
            create
              .getByRole("radio", { name: "Whiteboard", exact: true })
              .locator(ICON),
          ).toHaveCount(1);
        },
      );
      const whiteboardKind = create.getByRole("radio", {
        name: "Whiteboard",
        exact: true,
      });
      if (round.by === "pointer") await whiteboardKind.click();
      else {
        // Arrow keys move between kinds; Enter confirms.
        await create.getByRole("radio", { name: "Story", exact: true }).focus();
        await author.keyboard.press("ArrowRight");
        await expect(whiteboardKind).toBeFocused();
        await author.keyboard.press("Enter");
      }
      await verify(
        `${tag}: Whiteboard is chosen and the starters show as cards, blank first`,
        async () => {
          await expect(whiteboardKind).toHaveAttribute("aria-checked", "true");
          const starters = create.locator("[data-whiteboard-starter]");
          await expect(starters.first()).toHaveAttribute(
            "data-whiteboard-starter",
            "blank",
          );
          await expect(starters.first()).toHaveAttribute(
            "aria-checked",
            "true",
          );
          expect(await starters.count()).toBeGreaterThanOrEqual(3);
        },
      );
      const name = create.getByRole("textbox", { name: /^Name/ });
      if (round.by === "pointer") await name.fill(title);
      else {
        await name.focus();
        await author.keyboard.type(title);
      }
      const picker = create.locator('[data-slot="folder-picker"]');
      const tree = author.getByRole("tree");
      const target = tree
        .getByRole("treeitem", { name: new RegExp(`^${folderName}`) })
        .first();
      if (round.by === "pointer") {
        await picker.click();
        await target.click();
      } else {
        await picker.focus();
        await author.keyboard.press("Enter");
        await expect(target).toBeVisible({ timeout: 30000 });
        await target.focus();
        await author.keyboard.press("Enter");
      }
      await verify(`${tag}: the empty folder is the destination`, () =>
        expect(picker).toContainText(folderName, { timeout: 30000 }),
      );
      const submit = create.getByRole("button", { name: SUBMIT });
      if (round.by === "pointer") {
        // A held create shows the pending state; a refused one keeps the dialog open.
        let release;
        const held = new Promise((resolve) => (release = resolve));
        const refuse = async (route) => {
          if (route.request().method() !== "POST") return route.fallback();
          await held;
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
        await author.route("**/api/v1/documents", refuse);
        try {
          await submit.click();
          await verify(
            `${tag}: creating shows the button's pending state`,
            () =>
              expect(submit).toHaveAttribute("aria-busy", "true", {
                timeout: 10000,
              }),
          );
          release();
          await verify(
            `${tag}: a failed create keeps the dialog open with the inline sentence, focus on the button`,
            async () => {
              await expect(create.getByText(CREATE_FAILED)).toBeVisible({
                timeout: 30000,
              });
              await expect(create).toBeVisible();
              await expect(submit).toBeFocused();
            },
          );
        } finally {
          release();
          await author.unroute("**/api/v1/documents", refuse);
        }
        await submit.click();
      } else {
        await submit.focus();
        await author.keyboard.press("Enter");
      }
      await expect(create).toBeHidden({ timeout: 30000 });
      const page = author.locator('[data-slot="managed-document"]');
      await expect(page).toBeVisible({ timeout: 60000 });
      const id = await page.getAttribute("data-managed-document-id");
      const stored = await api(author, "GET", `/api/v1/documents/${id}`);
      check(
        `${tag}: the server holds a whiteboard named "${title}" in the empty folder`,
        stored.status === 200 &&
          stored.body?.kind === "whiteboard" &&
          stored.body?.title === title &&
          stored.body?.folderId === folder.body.id,
        `${stored.status} ${JSON.stringify({
          kind: stored.body?.kind,
          title: stored.body?.title,
        })}`,
      );
      const opensEmpty = async (when) =>
        verify(
          `${tag}: ${when} the board opens empty in its editor shell`,
          async () => {
            const board = author.locator('[data-slot="whiteboard-view"]');
            await expect(board).toHaveAttribute("data-state", "empty", {
              timeout: 60000,
            });
            await expect(
              author.locator('[data-slot="whiteboard-empty"]'),
            ).toHaveText(EMPTY);
            await expect(
              author.locator('[data-slot="diagram-toolbar"]').first(),
            ).toBeVisible();
            // DG-534: the author edits a whiteboard on the desktop.
            await expect(
              author.locator('[data-slot="managed-document-edit"]'),
            ).toHaveAccessibleName("Edit");
          },
        );
      await opensEmpty("after Create");
      const edit = author.locator('[data-slot="managed-document-edit"]');
      if (round.by === "pointer") await edit.click();
      else {
        await edit.focus();
        await author.keyboard.press("Enter");
      }
      const editor = author.locator('[data-slot="whiteboard-editor"]');
      await verify(
        `${tag}: Edit opens the board's editor with its empty-board hint`,
        async () => {
          await expect(editor).toBeVisible({ timeout: 30000 });
          await expect(
            editor.locator('[data-slot="whiteboard-empty"]'),
          ).toHaveText(EMPTY_HINT);
          await expect(edit).toHaveAccessibleName("Done");
        },
      );
      if (round.by === "pointer") await edit.click();
      else {
        await edit.focus();
        await author.keyboard.press("Enter");
      }
      await verify(`${tag}: Done returns to the board's view`, async () => {
        await expect(editor).toHaveCount(0, { timeout: 30000 });
        await expect(
          author.locator('[data-slot="whiteboard-view"]'),
        ).toHaveAttribute("data-state", "empty");
      });
      if (round.theme === light)
        await verify(
          `${tag}: the board's bar offers no Web or Pages switch`,
          () => expectNoViewSwitch(author),
        );
      await shot(author, `whiteboard-create-empty-${round.theme}`);
      await author.reload({ waitUntil: "domcontentloaded" });
      await opensEmpty("after a reload");

      // Search lists the board by its title with the whiteboard icon.
      await expandSidebar(author);
      const input = author.getByPlaceholder("Search workspace…");
      await expect(input).toBeVisible({ timeout: 30000 });
      if (round.by === "pointer") await input.fill(title);
      else {
        await input.focus();
        await author.keyboard.type(title);
      }
      const palette = author.getByRole("dialog", { name: "Search Atlas" });
      const row = palette.locator(`[data-search-id="${id}"]`);
      await verify(
        `${tag}: search lists the board by its title with the whiteboard icon`,
        async () => {
          await expect(row).toBeVisible({ timeout: 60000 });
          await expect(row.locator("[data-search-title]")).toHaveText(title);
          await expect(row.locator(ICON)).toHaveCount(1);
        },
      );
      // Escape order (DG-186): the first Escape clears the field, the second closes the window.
      await author.keyboard.press("Escape");
      await expect(palette.locator("[cmdk-input]")).toHaveValue("");
      await author.keyboard.press("Escape");
      await expect(palette).toBeHidden({ timeout: 30000 });
    }
  } finally {
    await restoreTheme(author, kept);
  }

  // K15: a reader on a touch phone opens the wb-small board's link.
  const readerWho = readerName.split(" ")[0];
  const self = await ownPrincipal(author, rootId);
  const second = await folderPrincipal(author, rootId, readerName);
  check(
    `Setup: ${who} finds both people as grant principals`,
    Boolean(self?.objectId && second?.objectId),
  );
  // Shared from the author's Personal area: a reader there reads the unpublished board (owner
  // decision 2026-10-24, docs/managed-policy.md); a team root shows a reader published ones only.
  const shared = await api(author, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: `WB read ${stamp}`,
    accessMode: "restricted",
    owners: [self],
    grants: [
      { principal: self, role: "folder-owner" },
      { principal: second, role: "reader" },
    ],
  });
  check(
    `Setup: ${who} shares a folder with ${readerWho} to read`,
    shared.status === 201 && typeof shared.body?.id === "string",
    `${shared.status} ${shared.body?.code ?? ""}`,
  );
  const board = await api(author, "POST", "/api/v1/documents", {
    folderId: shared.body.id,
    title: `wb-small ${stamp}`,
    kind: "whiteboard",
    yaml: SMALL,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} stores the wb-small board in it`,
    board.status === 201 && typeof board.body?.id === "string",
    `${board.status} ${board.body?.code ?? ""}`,
  );
  const context = await reader
    .context()
    .browser()
    .newContext({
      viewport: phone,
      hasTouch: true,
      isMobile: true,
      storageState: await reader.context().storageState(),
    });
  const touch = await context.newPage();
  const errors = [];
  touch.on("pageerror", (error) => errors.push(error.message));
  try {
    await touch.goto(`${origin}/#m/doc/${board.body.id}`, {
      waitUntil: "domcontentloaded",
    });
    const tag = `${readerWho} (${phone.width}px, touch)`;
    const view = touch.locator('[data-slot="whiteboard-view"]');
    const camera = touch.locator('[data-slot="whiteboard-camera"]');
    await verify(
      `${tag}: the board draws read only, with no edit control`,
      async () => {
        await expect(view).toHaveAttribute("data-state", "ready", {
          timeout: 60000,
        });
        expect(
          await touch.locator("[data-whiteboard-item]").count(),
        ).toBeGreaterThan(0);
        await expect(
          touch.locator('[data-slot="managed-document-edit"]'),
        ).toHaveCount(0);
        await expect(touch.getByRole("button", { name: /^Edit$/ })).toHaveCount(
          0,
        );
        // DG-534 E11: no editor, so no tool row and no handles; the quiet View only plate.
        await expect(
          touch.locator('[data-slot="whiteboard-editor"]'),
        ).toHaveCount(0);
        await expect(touch.locator('[data-slot="view-only"]')).toBeVisible();
      },
    );
    await verify(`${tag}: the board's bar offers no Web or Pages switch`, () =>
      expectNoViewSwitch(touch),
    );
    await shot(touch, "whiteboard-read-phone");
    const box = await view.boundingBox();
    const cx = Math.round(box.x + box.width / 2);
    const cy = Math.round(box.y + box.height / 2);
    const cdp = await context.newCDPSession(touch);
    const transform = () => camera.getAttribute("data-transform");
    const before = await transform();
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: cx, y: cy, id: 1 }],
    });
    for (let n = 1; n <= 8; n += 1) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: cx + n * 10, y: cy + n * 6, id: 1 }],
      });
      await touch.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await verify(`${tag}: a one-finger drag pans the board`, () =>
      expect.poll(transform, { timeout: 10000 }).not.toBe(before),
    );
    const panned = await transform();
    const scaleOf = (value) =>
      Number(/scale\(([^)]+)\)/.exec(value ?? "")?.[1]);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: cx - 30, y: cy, id: 1 },
        { x: cx + 30, y: cy, id: 2 },
      ],
    });
    for (let n = 1; n <= 8; n += 1) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [
          { x: cx - 30 - n * 10, y: cy, id: 1 },
          { x: cx + 30 + n * 10, y: cy, id: 2 },
        ],
      });
      await touch.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await verify(`${tag}: a two-finger pinch outwards zooms the board in`, () =>
      expect
        .poll(async () => scaleOf(await transform()), { timeout: 10000 })
        .toBeGreaterThan(scaleOf(panned)),
    );
    await verify(`${tag}: the source is unchanged by reading it`, async () => {
      const { yaml, statuses } = await headOf(author, board.body.id);
      expect(statuses).toBe("200/200");
      expect(yaml).toBe(SMALL);
    });
    check(`${tag}: no page error`, errors.length === 0, errors.join(" | "));
  } finally {
    await context.close();
  }

  // DG-534 E11: the author on the same phone reads too; the plate gives the phone's reason.
  const authorPhone = await author
    .context()
    .browser()
    .newContext({
      viewport: phone,
      hasTouch: true,
      isMobile: true,
      storageState: await author.context().storageState(),
    });
  const own = await authorPhone.newPage();
  try {
    await own.goto(`${origin}/#m/doc/${board.body.id}`, {
      waitUntil: "domcontentloaded",
    });
    const tag = `${who} (${phone.width}px, touch)`;
    await verify(
      `${tag}: the author's phone reads the board, "View only" for the phone's reason`,
      async () => {
        await expect(
          own.locator('[data-slot="whiteboard-view"]'),
        ).toHaveAttribute("data-state", "ready", { timeout: 60000 });
        await expect(
          own.locator('[data-slot="whiteboard-editor"]'),
        ).toHaveCount(0);
        const plate = own.locator('[data-slot="view-only"]');
        await expect(plate).toBeVisible();
        await expect(plate).toHaveAccessibleDescription(PHONE_VIEW_ONLY);
      },
    );
    await shot(own, "whiteboard-author-phone");
  } finally {
    await authorPhone.close();
  }
}
