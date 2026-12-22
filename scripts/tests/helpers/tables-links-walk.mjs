/**
 * DG-586: linked tables and colour, as one walk step (`--only tablesLinksWalk`), after the steps
 * of the RS-45 prototype's checks/link.mjs (1 to 8 and 15), calc.mjs (3 and 4), breakit.mjs (a
 * column other tables use, a column that changes its type) and red.mjs (P4). Alex keeps "Rollout
 * readiness" in a folder Chris may read and "Suppliers" in one only Alex can open. Every check
 * that says "stored" reads the rows API.
 *
 *  K1  the column of names offers to connect; the card counts the names; Connect says what is left
 *  K2  Phone and Day rate shown from Suppliers fill in; a name that is not there stays empty
 *  K3  the picker keeps a name that is not there, finds one by its start, and stores the link
 *  K4  typing in a shown cell says where it comes from and opens that row, with the rows that
 *      link back to it and the way back
 *  K5  a new column named "Cont" offers Contact from Suppliers; one click shows it
 *  K6  Add up in Suppliers: the days of each supplier's points, the first row as the example
 *  K7  a supplier renamed and a day changed arrive in the other table
 *  K8  a formula that would work itself out through the other table is refused, the way named
 *  K9  Chris sees neither the shown columns nor a supplier's new name, on the page or in the answer
 *  K10 several suppliers in one cell: a list of rates, SUM over it, two names pasted at once
 *  K11 a colour rule for the row and one for a cell stand, and are there after a reload
 *  K12 a deleted supplier says how many rows show it; it reads as deleted there; Undo links again
 *  K13 deleting a column the other table adds up asks first; that table still draws its rows
 *  K14 a column changed to another table says how many names are not in it
 *  K15 names pasted into a plain column offer to connect it
 *
 * The words are the ones in src/managed/tables/labels.ts, copied as literals.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

const SUPPLIERS = (title) => `table: 1
title: ${title}
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: contact, label: Contact, type: text }
  - { key: phone, label: Phone, type: text }
  - { key: rate, label: Day rate, type: number }
views:
  - { id: all, name: All suppliers, kind: grid }
`;
const POINTS = (title) => `table: 1
title: ${title}
one: point
columns:
  - { key: point, label: Point, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Doing, Done] }
  - { key: supplier, label: Supplier, type: text }
  - { key: days, label: Days, type: number }
  - { key: second, label: Backup, type: text }
  - { key: other, label: Reserve, type: text }
views:
  - { id: all, name: All points, kind: grid }
`;
const SUPPLIER_ROWS = [
  ["Alder & Co", "Mara Lind", "+41 44 210 33 10", 1200],
  ["Brightline", "Jonas Graf", "+41 61 555 01 20", 980],
  ["Cobalt", "Eva Stern", "+41 31 402 08 76", 1100],
  ["Delta Works", "Tim Roth", "+41 52 300 45 45", 890],
];
const POINT_ROWS = [
  ["Agree on one owner", "Open", "Alder & Co", 3],
  ["Weekly export", "Doing", "Brightline", 5],
  ["Restore test", "Open", "Cobalt", 2],
  ["Access rules", "Done", "Brightline", 8],
  ["Two years of data", "Open", "Brightlne", 4],
  ["Table format", "Doing", "Delta Works", 6],
  ["Pick the pilot", "Open", "Alder & Co", 4],
  ["Training", "Open", "Brightline", 8],
];

export async function tablesLinksWalk(
  origin,
  {
    admin,
    adminName,
    reader: chris,
    readerName: chrisName,
    api,
    check,
    verify,
    shot,
    personalRootId,
    ownPrincipal,
    folderPrincipal,
  },
) {
  const other = chrisName.split(" ")[0];
  const tail = randomUUID().slice(0, 8);
  const suppliersTitle = `Suppliers ${tail}`;
  const pointsTitle = `Rollout readiness ${tail}`;
  const rootId = await personalRootId(admin);
  const self = await ownPrincipal(admin, rootId);
  const second = await folderPrincipal(admin, rootId, chrisName);
  const folder = (name, grants) =>
    api(admin, "POST", "/api/v1/folders", {
      parentId: rootId,
      name,
      accessMode: "restricted",
      owners: [self],
      grants: [{ principal: self, role: "folder-owner" }, ...grants],
    });
  const table = async (folderId, title, yaml, rows) => {
    const made = await api(admin, "POST", "/api/v1/documents", {
      folderId,
      title,
      kind: "table",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    const added = await api(
      admin,
      "POST",
      `/api/v1/tables/${made.body?.id}/rows`,
      { rows: rows.map((cells) => ({ cells })) },
    );
    return { id: made.body?.id, ok: made.status === 201, added };
  };
  const shared = await folder(`Rollout ${tail}`, [
    { principal: second, role: "reader" },
  ]);
  const closed = await folder(`Purchasing ${tail}`, []);
  const suppliers = await table(
    closed.body?.id,
    suppliersTitle,
    SUPPLIERS(suppliersTitle),
    SUPPLIER_ROWS.map(([name, contact, phone, rate]) => ({
      name,
      contact,
      phone,
      rate,
    })),
  );
  const points = await table(
    shared.body?.id,
    pointsTitle,
    POINTS(pointsTitle),
    POINT_ROWS.map(([point, status, supplier, days]) => ({
      point,
      status,
      supplier,
      days,
    })),
  );
  check(
    `Setup: ${adminName} keeps suppliers in a folder ${other} cannot open, and points in one ${other} reads`,
    [shared, closed, suppliers.added, points.added].every(
      (a) => a.status === 201,
    ) &&
      suppliers.ok &&
      points.ok,
    `${shared.status} ${closed.status} ${suppliers.added.status} ${points.added.status}`,
  );

  const errors = [];
  const watch = (page) => {
    const note = (error) => errors.push(error.message.slice(0, 200));
    page.on("pageerror", note);
    return () => page.off("pageerror", note);
  };
  const unwatch = [watch(admin), watch(chris)];

  const open = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.locator('[data-slot="table-asset-view"][data-state="ready"]'),
    ).toBeVisible({ timeout: 60000 });
    await expect(page.locator("tr.table-sheet-row").first()).toBeVisible({
      timeout: 30000,
    });
  };
  const head = (page, label) =>
    page
      .locator("thead th[data-column]")
      .filter({ hasText: new RegExp(`^\\s*${label}`) });
  /** The cell of the row holding `row` under the column named `label`. */
  const cell = async (page, row, label) => {
    await expect(head(page, label).first()).toBeAttached({ timeout: 15000 });
    const key = await head(page, label).first().getAttribute("data-column");
    return page
      .locator("tr.table-sheet-row")
      .filter({ hasText: row })
      .first()
      .locator(`td[data-grid-col="${key}"]`);
  };
  const shows = async (page, row, label, text) =>
    expect(await cell(page, row, label)).toHaveText(text, { timeout: 15000 });
  const toast = (page, text) =>
    page.locator("[data-sonner-toast]").filter({ hasText: text }).first();
  const card = admin.locator('[data-slot="table-column-card"]');
  const save = () =>
    admin
      .locator('[data-slot="table-column-card-footer"] button')
      .last()
      .click();
  const menu = async (label, entry) => {
    const column = head(admin, label).first();
    await column.scrollIntoViewIfNeeded();
    await column.hover();
    await column.getByRole("button").last().click();
    await admin.getByRole("menuitem", { name: entry }).first().click();
  };
  const addColumn = async () => {
    // The plus stands after the last column: a wide sheet is scrolled there first, as a person does.
    await admin.locator('[data-slot="table-grid"] thead').hover();
    await admin.mouse.wheel(4000, 0);
    await admin.locator('[data-slot="table-add-column"]').click();
    await expect(card).toBeVisible();
  };
  const formula = async (text) => {
    await card.getByRole("radio", { name: "Formula", exact: true }).click();
    await card.locator(".monaco-editor .view-lines").click();
    await admin.keyboard.type(text);
  };
  const stored = async (id, by = admin) =>
    (await api(by, "GET", `/api/v1/tables/${id}/rows?limit=200`)).body;
  const pointRow = async (name) =>
    (await stored(points.id)).rows.find((r) => r.cells.point === name);
  const write = async (id, find, cells) => {
    const row = (await stored(id)).rows.find(find);
    const answer = await api(admin, "PATCH", `/api/v1/tables/${id}/rows`, {
      rows: [{ rowId: row.id, version: row.version, cells }],
    });
    if (answer.status !== 200)
      throw new Error(`write: ${answer.status} ${answer.body?.code}`);
  };
  const paste = (text) =>
    admin.evaluate((value) => {
      const data = new DataTransfer();
      data.setData("text/plain", value);
      document.activeElement?.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, text);
  const connectCard = admin.locator('[data-slot="table-connect-card"]');
  const showFrom = admin.locator('[data-slot="table-show-from"]');

  await open(admin, points.id);
  await verify(
    "K1 the column of supplier names offers to connect and says which name is not found",
    async () => {
      await head(admin, "Supplier")
        .locator('[data-slot="table-connect-mark"]')
        .click();
      await expect(connectCard).toContainText(
        `4 of 5 names are in ${suppliersTitle}.`,
      );
      await expect(connectCard).toContainText("“Brightlne” stays as text.");
      await shot(admin, "tables-links-1-offer");
      await connectCard
        .getByRole("button", { name: "Connect", exact: true })
        .click();
      await expect(
        toast(admin, `Connected. 1 name is not in ${suppliersTitle}`),
      ).toBeVisible({ timeout: 15000 });
    },
  );
  await verify(
    "K2 Phone and Day rate from Suppliers fill in; the name that is not there stays empty",
    async () => {
      for (const name of ["Phone", "Day rate"]) {
        await showFrom.getByRole("switch", { name, exact: true }).click();
        await expect(head(admin, name).first()).toBeVisible({ timeout: 15000 });
      }
      await admin.keyboard.press("Escape");
      await shows(admin, "Weekly export", "Phone", "+41 61 555 01 20");
      await shows(admin, "Agree on one owner", "Day rate", "1,200");
      await shows(admin, "Two years of data", "Phone", "");
      await shot(admin, "tables-links-2-shown");
    },
  );
  await verify(
    "K3 the picker keeps a name that is not there and links the one it finds",
    async () => {
      const list = admin.locator('[data-slot="table-cell-picker-list"]');
      await (await cell(admin, "Two years of data", "Supplier")).click();
      await admin.keyboard.type("zzz");
      await expect(list).toContainText("Keep “zzz”");
      await admin.keyboard.press("Escape");
      await expect(list).toBeHidden();
      await admin.keyboard.type("bri");
      await expect(list).toContainText("Brightline");
      await admin.keyboard.press("Enter");
      await shows(admin, "Two years of data", "Phone", "+41 61 555 01 20");
      const brightline = (await stored(suppliers.id)).rows.find(
        (r) => r.cells.name === "Brightline",
      );
      const link = (await pointRow("Two years of data")).cells.supplier;
      expect(link.map((entry) => entry.id)).toEqual([brightline.id]);
    },
  );
  await verify(
    "K4 a shown cell says where it comes from and opens that supplier, its points and the way back",
    async () => {
      await (await cell(admin, "Weekly export", "Phone")).click();
      await admin.keyboard.type("5");
      const said = toast(admin, `Phone comes from ${suppliersTitle}`);
      await expect(said).toBeVisible();
      await said.getByRole("button").first().click();
      const back = admin.locator('[data-slot="table-row-linked-from"]');
      await expect(back).toContainText(`${pointsTitle} (4)`, {
        timeout: 15000,
      });
      await shot(admin, "tables-links-3-row");
      await back.getByRole("button").first().click();
      await expect(back).toBeHidden({ timeout: 15000 });
      await admin.locator('[data-slot="table-row-back"]').click();
      await expect(back).toContainText(`${pointsTitle} (4)`, {
        timeout: 15000,
      });
    },
  );
  await open(admin, points.id);
  await verify(
    "K5 a column named “Cont” offers Contact from Suppliers, shown with one click",
    async () => {
      await addColumn();
      await admin.keyboard.type("Cont");
      await card.locator('[data-slot="table-column-suggestion"]').click();
      await shows(admin, "Weekly export", "Contact", "Jonas Graf");
    },
  );
  await open(admin, suppliers.id);
  await verify("K6 Suppliers adds up the days of its points", async () => {
    await addColumn();
    await card.getByRole("radio", { name: "Add up", exact: true }).click();
    await expect(card).toContainText("First row: Alder & Co, 7", {
      timeout: 15000,
    });
    await shot(admin, "tables-links-4-add-up");
    await save();
    await shows(admin, "Brightline", "Days", "25");
    await shows(admin, "Alder & Co", "Days", "7");
  });
  await verify(
    "K7 a supplier renamed and a day changed arrive in the other table",
    async () => {
      await write(suppliers.id, (r) => r.cells.name === "Brightline", {
        name: "Brightline AG",
      });
      await write(points.id, (r) => r.cells.point === "Agree on one owner", {
        days: 10,
      });
      await open(admin, suppliers.id);
      await shows(admin, "Alder & Co", "Days", "14");
      await open(admin, points.id);
      await shows(admin, "Weekly export", "Supplier", "Brightline AG");
    },
  );
  await verify(
    "K8 a formula that would work itself out through Suppliers is refused, the way named",
    async () => {
      await menu("Supplier", "Show more…");
      await showFrom.getByRole("switch", { name: "Days", exact: true }).click();
      await shows(admin, "Weekly export", "Supplier days", "25");
      await admin.keyboard.press("Escape");
      await expect(showFrom).toBeHidden();
      await menu("Days", "Edit column");
      await formula("{Supplier days} * 2");
      await save();
      const ask = admin.locator('[data-slot="table-column-ask"]');
      const refused = toast(
        admin,
        "The column Days would work itself out: Days, then",
      );
      await expect(ask.or(refused).first()).toBeVisible({ timeout: 15000 });
      if (await ask.isVisible())
        await ask.getByRole("button", { name: "Change anyway" }).click();
      await expect(refused).toBeVisible({ timeout: 15000 });
      expect((await pointRow("Weekly export")).cells.days).toBe(5);
    },
  );
  await verify(
    `K9 ${other} sees no shown column and no supplier's new name, on the page or in the answer`,
    async () => {
      await open(chris, points.id);
      await expect(head(chris, "Point")).toBeVisible();
      for (const name of ["Phone", "Day rate", "Contact", "Supplier days"])
        await expect(head(chris, name)).toHaveCount(0);
      const answer = await stored(points.id, chris);
      expect(answer.rows).toHaveLength(POINT_ROWS.length);
      const secret = /Brightline AG|\+41|Jonas Graf|1200/;
      // Without the row and person ids: their random digits can hold "1200" too.
      const said = JSON.stringify(answer).replace(
        /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g,
        "",
      );
      expect(said).not.toMatch(secret);
      // The opened row leaves the same columns out.
      await (await cell(chris, "Weekly export", "Status")).click();
      await chris.keyboard.press("Space");
      const opened = chris.locator('[data-slot="table-row-panel"]');
      await expect(opened.locator('[data-column="status"]')).toBeVisible();
      await expect(opened).not.toContainText(
        /Phone|Day rate|Contact|Supplier days/,
      );
      await expect(chris.locator("body")).not.toContainText(secret);
      await shot(chris, "tables-links-5-reader");
      await opened.getByRole("button", { name: "Close" }).click();
      await expect(opened).toHaveCount(0);
    },
  );

  await open(admin, points.id);
  await verify(
    "K10 several suppliers in one cell: a list of rates, their sum, and two names pasted at once",
    async () => {
      await menu("Supplier", "Edit column");
      await card.getByRole("switch", { name: /Several in one cell/ }).click();
      await save();
      await expect(card).toBeHidden({ timeout: 15000 });
      await (await cell(admin, "Agree on one owner", "Supplier")).click();
      await admin.keyboard.press("Enter");
      const list = admin.locator('[data-slot="table-cell-picker-list"]');
      await expect(list).toBeVisible();
      await admin.keyboard.type("Delta");
      await expect(list).toContainText("Delta Works");
      await expect(list).not.toContainText("Cobalt");
      await admin.keyboard.press("Enter");
      // The list stays open with both ticked; the cell is written when it closes.
      await expect(list).toContainText("Cobalt");
      for (const name of ["Alder & Co", "Delta Works"])
        await expect(
          list.getByRole("option", { name, exact: true }),
        ).toHaveAttribute("aria-checked", "true");
      await expect(
        list.getByRole("option", { name: "Cobalt", exact: true }),
      ).not.toHaveAttribute("aria-checked");
      await admin.keyboard.press("Escape");
      await expect(list).toBeHidden();
      await expect
        .poll(
          async () =>
            (await pointRow("Agree on one owner")).cells.supplier.length,
        )
        .toBe(2);
      await expect(
        await cell(admin, "Agree on one owner", "Day rate"),
      ).toHaveText(/1,200.*890/, { timeout: 15000 });
      await addColumn();
      await card.getByRole("textbox").first().fill("Rates");
      await formula("SUM({Day rate})");
      await save();
      await shows(admin, "Agree on one owner", "Rates", "2,090");
      await (await cell(admin, "Pick the pilot", "Supplier")).click();
      await paste("Cobalt; Delta Works");
      await shows(admin, "Pick the pilot", "Rates", "1,990");
      const pasted = (await pointRow("Pick the pilot")).cells.supplier;
      expect(pasted.map((entry) => Boolean(entry.id))).toEqual([true, true]);
      await shot(admin, "tables-links-6-several");
    },
  );
  await verify(
    "K11 one colour rule for the row and one for a cell stand after a reload",
    async () => {
      const colours = admin.locator('[data-slot="table-colour-card"]');
      const rule = async (at, value, tone, where) => {
        await colours.getByRole("button", { name: /Rule/ }).click();
        const line = colours.locator('[data-slot="table-colour-rule"]').nth(at);
        const pick = async (name, option) => {
          await line.getByRole("combobox", { name }).click();
          await admin.getByRole("option", option).first().click();
        };
        await pick(/Column/i, { name: "Status", exact: true });
        await pick(/Value/i, { name: value, exact: true });
        await pick(/colour|meaning|tone/i, { name: tone, exact: true });
        await line.getByRole("combobox").last().click();
        await admin.getByRole("option", { name: where }).first().click();
      };
      await admin.getByRole("button", { name: "Colour", exact: true }).click();
      await rule(0, "Doing", "Watch", /row/i);
      await rule(1, "Done", "Good", /cell/i);
      await shot(admin, "tables-links-7-colour");
      await admin.keyboard.press("Escape");
      const toned = admin.locator("tr.table-sheet-row.table-toned");
      await expect(toned).toHaveCount(2, { timeout: 15000 });
      await open(admin, points.id);
      await expect(toned).toHaveCount(2, { timeout: 15000 });
      await expect(toned.first()).toContainText("Weekly export");
    },
  );
  await verify(
    "K12 a deleted supplier reads as deleted in the other table, and Undo links it again",
    async () => {
      await open(admin, suppliers.id);
      await (
        await cell(admin, "Delta Works", "Contact")
      ).click({ button: "right" });
      await admin.getByRole("menuitem", { name: "Delete row" }).click();
      const said = toast(
        admin,
        "1 row deleted. 3 rows elsewhere show it as deleted",
      );
      await expect(said).toBeVisible({ timeout: 15000 });
      const names = async (point) =>
        (await pointRow(point)).cells.supplier.map((e) => [
          e.text,
          e.deleted === true,
        ]);
      expect(await names("Table format")).toEqual([["Delta Works", true]]);
      const beside = await admin.context().newPage();
      const drop = watch(beside);
      try {
        await open(beside, points.id);
        await expect(
          await cell(beside, "Table format", "Supplier"),
        ).toContainText("Delta Works, deleted", { timeout: 15000 });
        await shot(beside, "tables-links-8-deleted");
      } finally {
        drop();
        await beside.close();
      }
      // The message is gone by now: Undo from the keyboard still brings the row back.
      await (await cell(admin, "Cobalt", "Contact")).click();
      await admin.keyboard.press("ControlOrMeta+z");
      await expect
        .poll(() => names("Table format"))
        .toEqual([["Delta Works", false]]);
    },
  );
  await open(admin, points.id);
  await verify(
    "K13 deleting the column Suppliers adds up asks first, and Suppliers still draws its rows",
    async () => {
      await menu("Days", "Delete");
      const ask = admin.locator('[data-slot="table-column-ask"]');
      await expect(ask).toContainText(`Days in ${suppliersTitle} adds it up`);
      await shot(admin, "tables-links-9-delete");
      await ask.getByRole("button", { name: "Delete anyway" }).click();
      await expect(head(admin, "Days")).toHaveCount(0, { timeout: 15000 });
      await open(admin, suppliers.id);
      await expect(admin.locator("tr.table-sheet-row")).toHaveCount(
        SUPPLIER_ROWS.length,
      );
      await shot(admin, "tables-links-10-gone");
    },
  );
  await write(points.id, (r) => r.cells.point === "Training", {
    second: "Nobody Ltd",
  });
  await open(admin, points.id);
  await verify(
    "K14 a column of words changed to another table says how many names are not in it",
    async () => {
      await menu("Backup", "Edit column");
      await card
        .getByRole("radio", { name: "Another table", exact: true })
        .click();
      const choose = card.locator('[data-slot="table-column-link-table"]');
      await choose.click();
      await admin
        .getByRole("option", { name: new RegExp(suppliersTitle) })
        .first()
        .click();
      await expect(card).toContainText(
        `1 name is not in ${suppliersTitle}. It stays as text, marked.`,
        { timeout: 15000 },
      );
      await shot(admin, "tables-links-11-change");
      await save();
      await expect(card).toBeHidden({ timeout: 15000 });
      await shows(admin, "Training", "Backup", "Nobody Ltd");
    },
  );
  await verify(
    "K15 supplier names pasted into a plain column offer to connect it",
    async () => {
      await (await cell(admin, "Agree on one owner", "Reserve")).click();
      await paste(
        // Five different names, the fewest that are offered; four are suppliers.
        ["Alder & Co", "Brightline AG", "Cobalt", "Delta Works", "Echo"].join(
          "\n",
        ),
      );
      const offer = admin
        .locator("[data-sonner-toast]")
        .filter({ has: admin.getByRole("button", { name: "Connect" }) })
        .first();
      await expect(offer).toBeVisible({ timeout: 20000 });
      await shot(admin, "tables-links-12-pasted");
      await offer.getByRole("button", { name: "Connect" }).click();
      const inCard = connectCard.getByRole("button", {
        name: "Connect",
        exact: true,
      });
      const done = admin
        .locator("[data-sonner-toast]")
        .filter({ hasText: /^Connected/ })
        .first();
      await expect(inCard.or(done).first()).toBeVisible({ timeout: 15000 });
      if (await inCard.isVisible()) await inCard.click();
      await expect(done).toBeVisible({ timeout: 15000 });
      const links = (await stored(points.id)).rows
        .map((r) => r.cells.other)
        .filter(Boolean);
      expect(links).toHaveLength(5);
      expect(links.map(([entry]) => [entry.text, Boolean(entry.id)])).toEqual([
        ["Alder & Co", true],
        ["Brightline AG", true],
        ["Cobalt", true],
        ["Delta Works", true],
        ["Echo", false],
      ]);
    },
  );
  for (const stop of unwatch) stop();
  check(
    "No page broke on the way",
    errors.length === 0,
    [...new Set(errors)].join(" | "),
  );
}
