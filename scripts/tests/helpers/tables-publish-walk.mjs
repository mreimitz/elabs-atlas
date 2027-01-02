/**
 * DG-588: a table goes to Public, as one walk step (`--only tablesPublishWalk`), after the RS-45
 * prototype's publishing steps (checks/breakit.mjs, link.mjs). Bea owns two private tables, Alex
 * approves, and Chris reads what Public shows. What Chris must not get is checked on the raw answers.
 *
 *  P1  the window asks about the private table by name, nothing chosen, and cannot go on without it
 *  P2  while the request waits the draft says so, its rows change, and a new column is refused
 *  P3  the reviewer sees how many rows go along and that one changed since
 *  P4  Chris reads the rows; no answer holds the unused row or a column that was not shown
 *  P5  Chris cannot change a row: no field, no added row
 *  P6  Bea's own entry is the same table: her change shows for Chris
 *  P6b a column of Bea's Suppliers adding up the published Orders opens filled, with the saved
 *      figure as its preview; the column is taken out again
 *  P7  naming another private row asks once; Cancel changes nothing, Show adds it to Public
 *  P8  a private row deleted leaves Public at once
 *  P9  taking it back names what happens; Chris finds nothing, Bea's rows are hers again
 *  P10 a fixed copy with a column left out: Bea sees the lock, Chris an "As of" and no column
 *  P11 the published table fits a phone, in the dark theme too
 *  P12 a workbook goes as one: its tables counted, no question about a table inside it
 *  P13 Chris opens it in Public with its tables and their links; no copy of it is offered
 *  P14 taking the workbook back takes every table of it out of Public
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
  - { key: phone, label: Phone, type: text }
  - { key: rate, label: Rate, type: number }
  - { key: memo, label: Memo, type: text }
views:
  - { id: all, name: All, kind: grid }
`;
const ORDERS = (title, suppliers) => `table: 1
title: ${title}
one: order
columns:
  - { key: no, label: Order, type: text }
  - { key: days, label: Days, type: number }
  - { key: sup, label: Supplier, type: link, table: ws/${suppliers} }
  - { key: phone, label: Phone, type: lookup, via: sup, column: phone }
  - { key: rate, label: Rate, type: lookup, via: sup, column: rate }
views:
  - { id: all, name: All, kind: grid }
`;

export async function tablesPublishWalk(
  origin,
  { bea, admin, reader: chris, api, check, verify, shot, personalRootId },
) {
  const tail = randomUUID().slice(0, 8);
  const slow = { timeout: 20000 };
  const rootId = await personalRootId(bea);
  const errors = [];
  const watch = (page) => {
    const note = (error) => errors.push(error.message.slice(0, 200));
    page.on("pageerror", note);
    return () => page.off("pageerror", note);
  };
  const unwatch = [bea, admin, chris].map(watch);

  const get = async (page, path) => (await api(page, "GET", path)).body;
  const table = async (title, yaml, rows) => {
    const made = await api(bea, "POST", "/api/v1/documents", {
      folderId: rootId,
      title,
      kind: "table",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    const added = await api(
      bea,
      "POST",
      `/api/v1/tables/${made.body?.id}/rows`,
      { rows: rows.map((cells) => ({ cells })) },
    );
    check(
      `Setup: Bea has the table ${title}`,
      made.status === 201 && added.status === 201,
      `${made.status} ${added.status}`,
    );
    return { id: made.body.id, rows: added.body.rows.map(({ id }) => id) };
  };
  const suppliersName = `Suppliers ${tail}`;
  const ordersName = `Orders ${tail}`;
  const suppliers = await table(suppliersName, SUPPLIERS(suppliersName), [
    { name: "North", phone: "tel-north", rate: 1450, memo: "memo-north" },
    { name: "South", phone: "tel-south", rate: 900, memo: "memo-south" },
    { name: "Hush", phone: "tel-hush", rate: 1, memo: "memo-hush" },
  ]);
  const orders = await table(ordersName, ORDERS(ordersName, suppliers.id), [
    { no: "A1", days: 2, sup: "North" },
    { no: "A2", days: 3, sup: "South" },
  ]);

  const grid = (page) => page.locator('[data-slot="table-grid"]');
  const dialog = (page) => page.getByRole("dialog");
  const primary = (page) => page.locator('[data-slot="dialog-shell-primary"]');
  const waiting = bea.locator('[data-slot="table-request-waiting"]');
  const toast = (page, text) =>
    page.locator("[data-sonner-toast]").filter({ hasText: text }).first();
  const go = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(grid(page)).toBeVisible({ timeout: 60000 });
  };
  const row = (page, text) =>
    page.locator("tr.table-sheet-row").filter({ hasText: text }).first();
  const cell = async (page, text, label) => {
    const head = page
      .locator("thead th[data-column]")
      .filter({ hasText: new RegExp(`^\\s*${label}`) })
      .first();
    await expect(head).toBeAttached(slow);
    const key = await head.getAttribute("data-column");
    return row(page, text).locator(`td[data-grid-col="${key}"]`);
  };
  const write = async (text, label, value) => {
    await (await cell(bea, text, label)).click();
    await bea.keyboard.press("Enter");
    await bea.keyboard.press("ControlOrMeta+a");
    await bea.keyboard.type(value);
    await bea.keyboard.press("Enter");
  };
  const more = async (page, entry) => {
    await page.getByRole("button", { name: /^More/ }).last().click();
    await page.getByRole("menuitem", { name: entry }).first().click();
  };
  const choice = (value) =>
    dialog(bea).locator(`[data-choice="${value}"]`).last();
  /** The publish window up to its questions. */
  const openPublish = async (id) => {
    await go(bea, id);
    await more(bea, /Public/);
    await dialog(bea)
      .getByRole("treeitem", { name: /Assets/ })
      .click(slow);
    await primary(bea).click();
    await expect(
      bea.locator('[data-slot="publish-table-source"]'),
    ).toContainText(suppliersName, slow);
  };
  /** Sends the window's request; answers it. */
  const send = async () => {
    const sent = bea.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/api/v1/proposals",
    );
    await primary(bea).click();
    const answer = await sent;
    expect(answer.status()).toBe(201);
    return answer.json();
  };
  const approve = async (proposal) => {
    const review = await api(admin, "GET", `/api/v1/proposals/${proposal.id}`);
    const done = await api(
      admin,
      "POST",
      `/api/v1/proposals/${proposal.id}/approve`,
      {
        expectedPublicationId: null,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Good.",
      },
      { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
    );
    expect(`${done.status} ${done.body?.code ?? ""}`).toMatch(/^20[01] /);
    return (await get(bea, `/api/v1/documents/${proposal.submittedDocumentId}`))
      .publishedAs;
  };
  /** Everything the row routes answer Chris, as text. */
  const raw = async (id) => {
    const rows = await api(chris, "GET", `/api/v1/tables/${id}/rows?limit=200`);
    expect(rows.status).toBe(200);
    return JSON.stringify(rows.body);
  };

  let request;
  let shown;
  await verify(
    "P1 publishing a table asks about the private table it shows, with nothing chosen for the author",
    async () => {
      await openPublish(orders.id);
      await expect(
        bea.locator(
          '[data-slot="publish-table-source"] [role="radio"][aria-checked="true"]',
        ),
      ).toHaveCount(0);
      await expect(primary(bea)).toBeDisabled();
      await shot(bea, "tables-publish-1-question");
      await choice("show").click();
      await expect(primary(bea)).toBeEnabled();
      request = await send();
      // Sending opens the request itself, which says what goes along.
      await expect(dialog(bea)).toContainText("with its 2 rows", slow);
    },
  );
  await verify(
    "P2 while the request waits the table says so, rows change, a new column is refused",
    async () => {
      await go(bea, orders.id);
      await expect(waiting).toContainText("Waiting for approval", slow);
      await write("A1", "Days", "7");
      await expect(await cell(bea, "A1", "Days")).toHaveText("7", slow);
      await grid(bea)
        .getByRole("button", { name: /Add.*column/i })
        .last()
        .click();
      await dialog(bea).getByRole("textbox").first().fill("Extra");
      const refused = bea.waitForResponse(
        (r) => r.status() === 422 && r.url().includes(orders.id),
      );
      await dialog(bea)
        .getByRole("button", { name: "Add column", exact: true })
        .click();
      expect(await (await refused).text()).toContain("request-waiting");
      await shot(bea, "tables-publish-2-waiting");
      await go(bea, orders.id);
      await expect(grid(bea).locator("thead")).not.toContainText("Extra");
    },
  );
  await verify(
    "P3 the reviewer sees the rows that go along and that one changed since",
    async () => {
      await admin.goto(`${origin}/#m/review/${request.id}`);
      const rows = admin.locator('[data-slot="review-table-rows"]');
      await expect(rows).toContainText("2 rows", slow);
      await expect(
        rows.locator('[data-slot="review-table-changed"]'),
      ).toContainText("1", slow);
      await shot(admin, "tables-publish-3-review");
      await admin.goto(`${origin}/#home`);
    },
  );
  await verify(
    "P4 a reader sees the rows and gets nothing that was not shown",
    async () => {
      shown = await approve(request);
      await go(chris, shown);
      await expect(await cell(chris, "A1", "Phone")).toHaveText(
        "tel-north",
        slow,
      );
      await expect(await cell(chris, "A2", "Supplier")).toContainText("South");
      const text = await raw(shown);
      expect(text).toContain("tel-south");
      for (const secret of ["Hush", "tel-hush", "memo-"])
        expect(text).not.toContain(secret);
      const source = await api(
        chris,
        "GET",
        `/api/v1/tables/${suppliers.id}/rows`,
      );
      expect(source.status).toBe(404);
      await shot(chris, "tables-publish-4-reader");
    },
  );
  await verify("P5 a reader cannot change a row", async () => {
    await (await cell(chris, "A1", "Days")).dblclick();
    await expect(grid(chris).locator("td input, td textarea")).toHaveCount(0);
    const tried = await api(chris, "POST", `/api/v1/tables/${shown}/rows`, {
      rows: [{ cells: { no: "X" } }],
    });
    expect(tried.status).toBe(403);
  });
  await verify(
    "P6 the author's own entry is the same table: a change shows in Public",
    async () => {
      await go(bea, orders.id);
      await write("A2", "Days", "11");
      await expect(await cell(bea, "A2", "Days")).toHaveText("11", slow);
      await expect
        .poll(async () => (await raw(shown)).includes('"days":11'), slow)
        .toBe(true);
      await go(chris, shown);
      await expect(await cell(chris, "A2", "Days")).toHaveText("11", slow);
    },
  );
  await verify(
    "P6b an Add up column naming the published table opens filled, its preview the saved figure",
    async () => {
      const path = `/api/v1/documents/${suppliers.id}`;
      const save = async (text) => {
        const now = await api(bea, "GET", path);
        const saved = await api(
          bea,
          "POST",
          `${path}/revisions`,
          {
            expectedRevisionId: now.body.headRevisionId,
            yaml: text,
            schemaVersion: "1",
            summary: "An Add up column.",
          },
          { "If-Match": now.etag },
        );
        expect(`${saved.status} ${saved.body?.code ?? ""}`).toMatch(/^20[01] /);
      };
      const head = (await get(bea, path)).headRevisionId;
      const before = (await get(bea, `${path}/revisions/${head}`)).yaml;
      await save(
        before.replace(
          "views:",
          `  - { key: ordered, label: Ordered days, type: rollup, table: ws/${shown}, link: sup, column: days, agg: sum }\nviews:`,
        ),
      );
      try {
        await go(bea, suppliers.id);
        // North is the first row, and order A1 (its days changed at P2) its only one.
        const saved = await cell(bea, "North", "Ordered days");
        await expect(saved).toHaveText("7", slow);
        const figure = (await saved.innerText()).trim();
        const column = bea
          .locator("thead th[data-column]")
          .filter({ hasText: /^\s*Ordered days/ })
          .first();
        await column.scrollIntoViewIfNeeded();
        await column.hover();
        await column.getByRole("button").last().click();
        await bea
          .getByRole("menuitem", { name: "Edit column" })
          .first()
          .click();
        const card = bea.locator('[data-slot="table-column-card"]');
        await expect(card.getByRole("textbox").first()).toHaveValue(
          "Ordered days",
        );
        const addUp = card.locator('[data-slot="table-column-add-up"]');
        await expect(addUp).toContainText(
          `of its rows in ${ordersName},`,
          slow,
        );
        await expect(
          addUp.getByRole("combobox", { name: "How to add up" }),
        ).toHaveText("add up");
        await expect(
          addUp.getByRole("combobox", { name: "Column to add up" }),
        ).toHaveText("Days");
        await expect(addUp).toContainText(`First row: North, ${figure}`, slow);
        await shot(bea, "tables-publish-4b-add-up");
        await bea.keyboard.press("Escape");
        await expect(card).toBeHidden(slow);
      } finally {
        await save(before);
      }
    },
  );
  await verify(
    "P7 naming another private row asks once; Cancel changes nothing, Show adds it",
    async () => {
      const ask = bea.locator('[data-slot="table-exposure-ask"]');
      const pick = async () => {
        await go(bea, orders.id);
        await (await cell(bea, "A1", "Supplier")).click();
        await bea.keyboard.press("Enter");
        await bea.keyboard.type("Hush");
        await bea
          .getByRole("option", { name: /Hush/ })
          .first()
          .waitFor({ state: "visible", ...slow });
        await bea.keyboard.press("Enter");
        await expect(ask).toContainText("Show Hush in Public?", slow);
      };
      await pick();
      await shot(bea, "tables-publish-5-ask");
      await ask.getByRole("button", { name: "Cancel" }).click();
      await expect(await cell(bea, "A1", "Supplier")).toContainText(
        "North",
        slow,
      );
      expect(await raw(shown)).not.toContain("Hush");
      await pick();
      await ask.getByRole("button", { name: "Show", exact: true }).click();
      await expect(await cell(bea, "A1", "Supplier")).toContainText(
        "Hush",
        slow,
      );
      await expect
        .poll(async () => (await raw(shown)).includes("tel-hush"), slow)
        .toBe(true);
    },
  );
  await verify(
    "P8 a private row that is deleted leaves Public at once",
    async () => {
      const now = await get(bea, `/api/v1/tables/${suppliers.id}/rows`);
      const south = now.rows.find(({ id }) => id === suppliers.rows[1]);
      const gone = await api(
        bea,
        "DELETE",
        `/api/v1/tables/${suppliers.id}/rows`,
        { rows: [{ rowId: south.id, version: south.version }] },
      );
      expect(gone.status).toBeLessThan(300);
      expect(await raw(shown)).not.toContain("tel-south");
    },
  );
  await verify(
    "P9 taking it back names what happens, and the rows are the author's alone again",
    async () => {
      await go(bea, orders.id);
      await more(bea, /Take back/);
      await expect(dialog(bea)).toContainText(
        "Nobody can open it in Public any more.",
        slow,
      );
      await expect(dialog(bea)).toContainText(suppliersName);
      await shot(bea, "tables-publish-6-take-back");
      await primary(bea).click();
      await expect(toast(bea, "is taken back from Public")).toBeVisible(slow);
      const gone = await api(chris, "GET", `/api/v1/tables/${shown}/rows`);
      expect(gone.status).toBe(404);
      await go(bea, orders.id);
      await expect(await cell(bea, "A2", "Days")).toHaveText("11", slow);
      await write("A2", "Days", "12");
      await expect(await cell(bea, "A2", "Days")).toHaveText("12", slow);
    },
  );
  let copy;
  await verify(
    "P10 a fixed copy with a column left out: the lock for the author, a date and no column for readers",
    async () => {
      const name = `Plan ${tail}`;
      const plan = await table(name, ORDERS(name, suppliers.id), [
        { no: "B1", days: 5, sup: "North" },
      ]);
      await openPublish(plan.id);
      await dialog(bea).locator('[data-choice="copy"]').first().click();
      await choice("leave-out").click();
      copy = await approve(await send());
      await go(bea, plan.id);
      await expect(
        grid(bea)
          .getByLabel(/^Not in Public/)
          .first(),
      ).toBeAttached(slow);
      await write("B1", "Days", "6");
      await expect(await cell(bea, "B1", "Days")).toHaveText("6", slow);
      await shot(bea, "tables-publish-7-left-out");
      await go(chris, copy);
      await expect(await cell(chris, "B1", "Days")).toHaveText("5", slow);
      await expect(grid(chris).locator("thead")).not.toContainText("Phone");
      await expect(chris.locator('[data-slot="table-fixed-on"]')).toContainText(
        "As of",
        slow,
      );
      expect(await raw(copy)).not.toContain("tel-");
    },
  );
  const size = chris.viewportSize();
  const theme = await chris.evaluate(
    () => document.documentElement.dataset.theme ?? "",
  );
  await verify(
    "P11 the published table fits a phone, in the dark theme too",
    async () => {
      const fits = () =>
        chris.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        );
      await chris.setViewportSize({ width: 390, height: 844 });
      await expect(chris.getByText("B1").first()).toBeVisible(slow);
      expect(await fits()).toBe(true);
      await chris.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });
      expect(await fits()).toBe(true);
      await shot(chris, "tables-publish-8-phone-dark");
    },
  );
  await chris.evaluate((value) => {
    document.documentElement.dataset.theme = value;
  }, theme);
  if (size) await chris.setViewportSize(size);

  const bookName = `Fleet ${tail}`;
  const strip = (page) => page.locator('[data-slot="table-strip"]');
  const tab = (page, name) =>
    strip(page)
      .locator('[role="tab"][data-tab]')
      .filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) });
  const goBook = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(strip(page)).toBeVisible({ timeout: 60000 });
  };
  const made = await api(
    bea,
    "POST",
    "/api/v1/workbooks",
    {
      folderId: rootId,
      yaml: `workbook: 1\ntitle: ${bookName}\n`,
      rows: "empty",
      tables: [
        { key: "suppliers", yaml: SUPPLIERS("Suppliers") },
        { key: "orders", yaml: ORDERS("Orders", "suppliers") },
      ],
    },
    { "Idempotency-Key": randomUUID() },
  );
  const book = {
    id: made.body?.document?.id,
    ...Object.fromEntries(
      (made.body?.tables ?? []).map(({ key, id }) => [key, id]),
    ),
  };
  const filled = [];
  for (const [id, cells] of [
    [book.suppliers, { name: "West", phone: "tel-west", rate: 700 }],
    [book.orders, { no: "C1", days: 4, sup: "West" }],
  ])
    filled.push(
      await api(bea, "POST", `/api/v1/tables/${id}/rows`, {
        rows: [{ cells }],
      }),
    );
  check(
    "Setup: Bea has a workbook with two linked tables",
    made.status === 201 && filled.every(({ status }) => status === 201),
    `${made.status} ${filled.map(({ status }) => status)}`,
  );
  let shownBook;
  await verify(
    "P12 a workbook goes to Public as one: its tables counted, nothing asked about a table inside it",
    async () => {
      await goBook(bea, book.id);
      await more(bea, /Public/);
      await dialog(bea)
        .getByRole("treeitem", { name: /Assets/ })
        .click(slow);
      await primary(bea).click();
      const part = bea.locator('[data-slot="publish-table"]');
      await expect(part).toContainText(
        "2 tables with 2 rows, everything in it",
        slow,
      );
      await expect(part).toContainText("The workbook itself");
      await expect(
        bea.locator('[data-slot="publish-table-source"]'),
      ).toHaveCount(0);
      await expect(primary(bea)).toBeEnabled();
      await shot(bea, "tables-publish-9-workbook");
      const proposal = await send();
      await expect(dialog(bea)).toContainText("with its 2 tables", slow);
      await shot(bea, "tables-publish-10-workbook-review");
      shownBook = await approve(proposal);
    },
  );
  await verify(
    "P13 a reader opens the workbook in Public, its tables linked, and is offered no copy of it",
    async () => {
      await goBook(chris, shownBook);
      await tab(chris, "Orders").click();
      await expect(await cell(chris, "C1", "Phone")).toHaveText(
        "tel-west",
        slow,
      );
      await tab(chris, "Suppliers").click();
      await expect(row(chris, "West")).toBeVisible(slow);
      await shot(chris, "tables-publish-11-workbook-reader");
      const own = await api(chris, "GET", `/api/v1/tables/${book.orders}/rows`);
      expect(own.status).toBe(404);
      await strip(chris).locator('[data-tab="map"]').click();
      await chris.getByRole("button", { name: /^More/ }).last().click();
      await expect(chris.getByRole("menuitem").first()).toBeVisible(slow);
      await expect(
        chris.getByRole("menuitem", { name: /Make a copy/ }),
      ).toHaveCount(0);
      await chris.keyboard.press("Escape");
    },
  );
  await verify(
    "P14 taking the workbook back takes every table of it out of Public",
    async () => {
      const inside = (await get(chris, `/api/v1/documents/${shownBook}/tables`))
        .tables;
      expect(inside).toHaveLength(2);
      await goBook(bea, book.id);
      await strip(bea).locator('[data-tab="map"]').click();
      await more(bea, /Take back/);
      await expect(dialog(bea)).toContainText("All its tables and rows", slow);
      await shot(bea, "tables-publish-12-workbook-back");
      await primary(bea).click();
      await expect(toast(bea, "is taken back from Public")).toBeVisible(slow);
      for (const { id } of inside)
        expect(
          (await api(chris, "GET", `/api/v1/tables/${id}/rows`)).status,
        ).toBe(404);
      await tab(bea, "Orders").click();
      await expect(await cell(bea, "C1", "Days")).toHaveText("4", slow);
    },
  );
  // The copy goes to the Trash, so that later steps do not find it in Public.
  if (copy) {
    const { etag } = await api(admin, "GET", `/api/v1/documents/${copy}`);
    const gone = await api(
      admin,
      "DELETE",
      `/api/v1/documents/${copy}`,
      undefined,
      { "If-Match": etag },
    );
    check(
      "The fixed copy is in the Trash again",
      gone.status < 300,
      String(gone.status),
    );
  }
  for (const stop of unwatch) stop();
  check(
    "No page broke on the way",
    errors.length === 0,
    [...new Set(errors)].join(" | "),
  );
}
