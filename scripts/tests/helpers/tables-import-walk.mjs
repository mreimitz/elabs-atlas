/**
 * DG-592: an Excel file from the Create window to its workbook, as one walk step
 * (`--only tablesImportWalk`). The file is scripts/tests/fixtures/budget-2027.xlsx: six sheets
 * and four tables; the prototype's "Rate history" is the table "Suppliers 2", because the file
 * holds no such words.
 *
 *  I1  Table > From a spreadsheet takes the file and asks "A workbook or a document", Workbook
 *      chosen; Next opens the import window, which reaches the plan
 *  I2  one table left out says 3 of 4, and back in says 4 of 4
 *  I3  the question and the plan fit a desktop and a phone, light and dark
 *  I4  Create workbook opens the workbook with its four tables, and their rows are stored
 *  I5  Stop while the file is read, and Stop while the workbook is to be made, leave nothing
 *  I6  Document > A file asks the same question with Document chosen
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { createWindow } from "./create-window.mjs";

const FIXTURE = fileURLToPath(
  new URL("../fixtures/budget-2027.xlsx", import.meta.url),
);
const ROWS = { Projects: 4, Orders: 8, Suppliers: 5, "Suppliers 2": 3 };
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

export async function tablesImportWalk(
  origin,
  { admin, api, check, verify, shot, personalRootId, ownPrincipal },
) {
  const slow = { timeout: 60000 };
  const tail = randomUUID().slice(0, 8);
  const rootId = await personalRootId(admin);
  const self = await ownPrincipal(admin, rootId);
  const folder = async (name) =>
    api(admin, "POST", "/api/v1/folders", {
      parentId: rootId,
      name,
      accessMode: "restricted",
      owners: [self],
      grants: [{ principal: self, role: "folder-owner" }],
    });
  const kept = `Imports ${tail}`;
  const empty = `Stopped imports ${tail}`;
  const keptFolder = await folder(kept);
  const emptyFolder = await folder(empty);
  check(
    "Setup: two empty Personal folders for imports",
    keptFolder.status === 201 && emptyFolder.status === 201,
    `${keptFolder.status} ${emptyFolder.status}`,
  );
  /** Everything a folder's page lists: private drafts, shared drafts and the library. */
  const listed = async (id) => {
    const at = encodeURIComponent(id);
    const lists = [];
    for (const path of [
      `documents?view=mine&folderId=${at}`,
      `documents?view=shared-drafts&folderId=${at}`,
      `library?folderId=${at}`,
    ])
      lists.push(await api(admin, "GET", `/api/v1/${path}`));
    expect(lists.map((list) => list.status)).toEqual([200, 200, 200]);
    return lists.flatMap((list) => list.body.items);
  };

  const createUi = createWindow(admin);
  const imports = admin.locator('[data-slot="import-window"]');
  const status = imports.locator('[data-slot="import-status"]');
  const question = createUi.cellOf("makes");
  /** Home's New asset, the type, and the folder the import goes into. */
  const openCreate = async (type, folderName) => {
    // Loaded afresh: the folder picker does not hear of folders made over the API.
    await admin.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
    await admin.reload({ waitUntil: "domcontentloaded" });
    await admin
      .locator('[data-slot="home-band"]')
      .getByRole("button", { name: "New asset", exact: true })
      .click(slow);
    await createUi.opened();
    await createUi.type(type);
    await createUi.folder(folderName);
  };
  const giveFile = async () => {
    await createUi.dialog
      .locator('[data-slot="create-own-start"] input[type="file"]')
      .setInputFiles(FIXTURE);
  };
  const tableFile = async (folderName) => {
    await openCreate("table", folderName);
    await createUi.tile("table:sheet");
    await createUi.dialog.locator('[data-cell="data"]').click();
    await admin.getByRole("option", { name: "A file" }).click();
    await giveFile();
  };
  const next = async () => {
    await expect(createUi.submit).toHaveText("Next");
    await createUi.create();
    await expect(createUi.dialog).toHaveCount(0);
    await expect(imports).toBeVisible(slow);
  };
  const planned = () =>
    expect(status).toContainText("4 of 4 tables will be brought in.", slow);
  /** No sideways scrolling in `dialog`, and `button` is on the screen. */
  const fits = async (dialog, button) => {
    await expect(button).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        dialog.evaluate((node) =>
          Math.max(
            ...[node, ...node.querySelectorAll('[role="tabpanel"]')].map(
              (each) => each.scrollWidth - each.clientWidth,
            ),
            document.documentElement.scrollWidth - window.innerWidth,
          ),
        ),
      )
      .toBeLessThanOrEqual(1);
  };
  const keptTheme = await admin.evaluate(
    () => document.documentElement.dataset.theme ?? null,
  );
  const paint = (theme) =>
    admin.evaluate((value) => {
      if (value === null) delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = value;
    }, theme);
  const before = admin.viewportSize() ?? DESKTOP;
  const everyLook = async (dialog, button, name) => {
    try {
      for (const [width, size] of [
        ["desktop", DESKTOP],
        ["phone", PHONE],
      ]) {
        await admin.setViewportSize(size);
        for (const theme of ["light", "dark"]) {
          await paint(theme);
          await fits(dialog, button);
          await shot(admin, `tables-import-${name}-${width}-${theme}`);
        }
      }
    } finally {
      await paint(keptTheme);
      await admin.setViewportSize(before);
    }
  };

  await verify(
    "I1 an Excel file for a table asks for a workbook or a document, Workbook chosen, and Next shows the plan",
    async () => {
      await tableFile(kept);
      await expect(question).toContainText("A workbook or a document");
      await expect(question).toContainText("Workbook");
      await expect(createUi.nameField).toBeDisabled();
      await everyLook(createUi.dialog, createUi.submit, "question");
      await next();
      await planned();
      await expect(
        imports.getByRole("tablist", { name: "Sheets" }).getByRole("tab"),
      ).toHaveCount(6);
    },
  );
  await verify(
    "I2 a table left out is counted, and back in again",
    async () => {
      await imports
        .getByRole("tablist", { name: "Sheets" })
        .getByRole("tab", { name: /^Suppliers/ })
        .click();
      const history = imports.getByRole("switch", {
        name: "Bring in Suppliers 2",
        exact: true,
      });
      await expect(history).toBeChecked();
      await history.click();
      await expect(status).toContainText("3 of 4 tables will be brought in.");
      await history.click();
      await planned();
    },
  );
  const createButton = imports.locator('[data-slot="import-create"]');
  await verify("I3 the plan fits a desktop and a phone, light and dark", () =>
    everyLook(imports, createButton, "plan"),
  );
  await verify(
    "I4 Create workbook opens the workbook with its four tables and their rows",
    async () => {
      await createButton.click();
      // The last page stays only when there is something to tell.
      const open = imports.locator('[data-slot="import-open"]');
      const page = admin.locator('[data-slot="managed-document"]');
      await expect(open.or(page).first()).toBeVisible(slow);
      if (await open.isVisible()) await open.click();
      await expect(imports).toHaveCount(0);
      await expect(page).toBeVisible(slow);
      const book = await page.getAttribute("data-managed-document-id");
      const strip = admin.locator('[data-slot="table-strip"]');
      for (const title of Object.keys(ROWS))
        await expect(
          strip
            .locator('[role="tab"][data-tab]')
            .filter({ hasText: new RegExp(`^\\s*${title}\\s*$`) }),
        ).toBeVisible(slow);
      const under = await api(admin, "GET", `/api/v1/documents/${book}/tables`);
      expect(under.body.tables.map((t) => t.title).sort()).toEqual(
        Object.keys(ROWS).sort(),
      );
      for (const { id, title } of under.body.tables) {
        const rows = await api(
          admin,
          "GET",
          `/api/v1/tables/${id}/rows?limit=200`,
        );
        expect(rows.body.rows, title).toHaveLength(ROWS[title]);
      }
      // The orders are connected: their project and supplier name rows of other tables.
      const orders = under.body.tables.find((t) => t.title === "Orders");
      const doc = await api(admin, "GET", `/api/v1/documents/${orders.id}`);
      const head = await api(
        admin,
        "GET",
        `/api/v1/documents/${orders.id}/revisions/${doc.body.headRevisionId}`,
      );
      expect(head.body.yaml).toContain("type: link");
      expect((await listed(keptFolder.body.id)).length).toBeGreaterThan(0);
      await shot(admin, "tables-import-workbook");
    },
  );

  /** Holds the requests `matches` takes until `free()`; the server never sees them. */
  const hold = async (matches) => {
    const held = [];
    let seen;
    const first = new Promise((resolve) => (seen = resolve));
    const handler = (route) => {
      if (!matches(route.request())) return route.fallback();
      held.push(route);
      seen();
    };
    const pattern = "**/table-imports/**";
    await admin.route(pattern, handler);
    return {
      /** The first held request; an error when none comes. */
      first: () => {
        let timer;
        const late = new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("The request to hold was never sent.")),
            slow.timeout,
          );
        });
        return Promise.race([first, late]).finally(() => clearTimeout(timer));
      },
      async free() {
        await admin.unroute(pattern, handler);
        // The window has given some of them up already; those cannot be answered.
        for (const route of held) await route.abort().catch(() => {});
      },
    };
  };
  const stop = imports.locator('[data-slot="import-stop"]');
  const close = imports.locator('[data-slot="dialog-close"]');
  await verify(
    "I5 Stop while the file is read leaves the folder without a new document",
    async () => {
      // The answers to "how far are you" are held, so the window stays at reading.
      const held = await hold(
        (request) =>
          request.method() === "GET" &&
          /\/table-imports\/[^/]+$/.test(new URL(request.url()).pathname),
      );
      try {
        await tableFile(empty);
        await next();
        await held.first();
        await expect(status).toHaveText("Reading the file.", slow);
        const forgotten = admin.waitForResponse(
          (answer) =>
            answer.request().method() === "DELETE" &&
            /\/table-imports\/[^/]+$/.test(new URL(answer.url()).pathname),
        );
        await stop.click();
        expect((await forgotten).ok()).toBe(true);
        await expect(
          imports.locator('[data-slot="import-drop"]'),
        ).toBeVisible();
      } finally {
        await held.free();
      }
      await close.click();
      await expect(imports).toHaveCount(0);
      expect(await listed(emptyFolder.body.id)).toEqual([]);
    },
  );
  await verify(
    "I5 Stop while the window says it makes the workbook leaves none",
    async () => {
      // The server makes this file's tables faster than a Stop can be timed against it. So the
      // Create is held back before the server takes it: the window is making, Stop is pressed,
      // and the server forgets the import. A Stop that meets a finished workbook is a unit case.
      await tableFile(empty);
      await next();
      await planned();
      const held = await hold(
        (request) =>
          request.method() === "POST" &&
          /\/table-imports\/[^/]+\/commit$/.test(
            new URL(request.url()).pathname,
          ),
      );
      try {
        await createButton.click();
        await held.first();
        await expect(status).toHaveText("Making the workbook.", slow);
        await stop.click();
        await expect(
          imports.locator('[data-slot="import-notice"]'),
        ).toContainText("The import is stopped.", slow);
      } finally {
        await held.free();
      }
      await close.click();
      await expect(imports).toHaveCount(0);
      expect(await listed(emptyFolder.body.id)).toEqual([]);
    },
  );
  await verify(
    "I6 Document > A file asks the same question with Document chosen",
    async () => {
      await openCreate("document", empty);
      await createUi.cell("start", "A file");
      await giveFile();
      await expect(question).toContainText("A workbook or a document");
      await expect(question).toContainText("Document");
      await expect(question).not.toContainText("Workbook");
      await expect(createUi.submit).toHaveText("Create");
      await shot(admin, "tables-import-document-question");
      await createUi.leave();
      expect(await listed(emptyFolder.body.id)).toEqual([]);
    },
  );
}
