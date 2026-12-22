/**
 * DG-587: workbooks, their Create window and templates, as one walk step
 * (`--only tablesWorkbooksWalk`), after the RS-45 prototype's checks/books.mjs (all but publishing,
 * which is DG-588), new.mjs (Create) and breakit.mjs (undo in another table says where). Alex works
 * in a folder Chris may read. Every check that says "stored" reads the API.
 *
 *  W1  Create: another tile keeps the typed name, the map shows three tables, one can be left out
 *  W2  Enter creates the workbook with its example rows and opens it on its tabs
 *  W3  a supplier's new day rate arrives in Orders and in Projects
 *  W4  the sentence about the workbook is stored and there after a reload
 *  W5  a blank table is added and named in the strip, and renamed
 *  W6  a text column dragged onto a card connects the two tables; Undo takes it back
 *  W7  a table in the Trash: the others keep its names as text; Undo brings table and links back
 *  W8  undo from another tab says in which table it happened, and Redo too
 *  W9  a table stands alone; "Add a table beside it" makes a workbook around it
 *  W10 a shared choice renamed on the map is renamed in both tables, one Undo takes both back
 *  W11 a template saved without rows: under Your templates, new tables, no rows, no way back
 *  W12 a template for everyone: reviewed, used by Chris, and nothing of it leads to Alex's tables
 *  W13 Chris reads the workbook: the map and the sentence, but no plus, no drag, no menu, no field
 *  W14 a document with two tables shows the strip and the map
 *  W15 rows pasted into the Create window become a table with typed columns
 *  W16 the map and a table fit a phone, in the dark theme too
 *
 * The words are the ones in src/managed/tables/labels.ts, copied as literals.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

const PLAIN = (title, one) => `table: 1
title: ${title}
one: ${one}
columns:
  - { key: name, label: Name, type: text }
  - { key: note, label: Note, type: text }
views:
  - { id: all, name: All, kind: grid }
`;
const SHEET = [
  "Name\tStatus\tDays\tDue",
  "Server\tOpen\t3\t2027-01-04",
  "Switch\tDone\t12\t2027-02-01",
  "Router\tOpen\t1\t2027-03-09",
  "Printer\tOpen\t2\t2027-03-12",
  "Beamer\tDone\t4\t2027-04-01",
].join("\n");

export async function tablesWorkbooksWalk(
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
  const slow = { timeout: 20000 };
  const rootId = await personalRootId(admin);
  const self = await ownPrincipal(admin, rootId);
  const second = await folderPrincipal(admin, rootId, chrisName);
  const folder = await api(admin, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: `Buying ${tail}`,
    accessMode: "restricted",
    owners: [self],
    grants: [
      { principal: self, role: "folder-owner" },
      { principal: second, role: "reader" },
    ],
  });
  check(
    `Setup: ${adminName} has a folder ${other} may read`,
    folder.status === 201,
    String(folder.status),
  );

  const errors = [];
  const watch = (page) => {
    const note = (error) => errors.push(error.message.slice(0, 200));
    page.on("pageerror", note);
    return () => page.off("pageerror", note);
  };
  const unwatch = [watch(admin), watch(chris)];

  const strip = (page) => page.locator('[data-slot="table-strip"]');
  const tabs = (page) => strip(page).locator('[role="tab"][data-tab]');
  const tab = (page, name) =>
    tabs(page).filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) });
  const map = (page) => page.locator('[data-slot="table-map-page"]');
  const mapCard = (page, name) =>
    map(page)
      .locator('[data-slot="table-map-card"]')
      .filter({
        has: page.getByRole("button", { name, exact: true }),
      });
  const ready = (page) =>
    page.locator('[data-slot="table-asset-view"][data-state="ready"]');
  const idOfPage = (page) =>
    /#m\/doc\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  const go = async (page, id) => {
    await page.goto(`${origin}/#m/doc/${id}`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(strip(page)).toBeVisible({ timeout: 60000 });
  };
  const openTab = async (page, name) => {
    await tab(page, name).click();
    await expect(tab(page, name)).toHaveAttribute(
      "aria-selected",
      "true",
      slow,
    );
    await expect(ready(page)).toBeVisible(slow);
  };
  const openMap = async (page) => {
    await strip(page).locator('[data-tab="map"]').click();
    await expect(map(page)).toBeVisible(slow);
  };
  const head = (page, label) =>
    page
      .locator("thead th[data-column]")
      .filter({ hasText: new RegExp(`^\\s*${label}`) });
  const cell = async (page, row, label) => {
    await expect(head(page, label).first()).toBeAttached(slow);
    const key = await head(page, label).first().getAttribute("data-column");
    return page
      .locator("tr.table-sheet-row")
      .filter({ hasText: row })
      .first()
      .locator(`td[data-grid-col="${key}"]`);
  };
  const shows = async (page, row, label, text) =>
    expect(await cell(page, row, label)).toHaveText(text, slow);
  const toast = (page, text) =>
    page.locator("[data-sonner-toast]").filter({ hasText: text }).first();
  const tabMenu = async (page, name, entry) => {
    await strip(page)
      .locator('[data-slot="table-strip-tab"]')
      .filter({ hasText: name })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: entry }).click();
  };
  const more = async (page, entry) => {
    await page.getByRole("button", { name: /^More/ }).last().click();
    await page.getByRole("menuitem", { name: entry }).click();
  };
  const nameTab = async (name) => {
    const slot = admin.locator('[data-slot="table-strip-name"]');
    await expect(slot).toBeVisible(slow);
    const field = admin
      .locator(
        'input[data-slot="table-strip-name"], [data-slot="table-strip-name"] input',
      )
      .first();
    await field.fill(name);
    await field.press("Enter");
    await expect(tab(admin, name)).toBeVisible(slow);
  };
  const fits = (page) =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );

  const get = async (page, path) => (await api(page, "GET", path)).body;
  const rowsOf = async (id, page = admin) =>
    (await get(page, `/api/v1/tables/${id}/rows?limit=200`)).rows;
  /** The tables under a workbook or document: `{ [title]: id }`. */
  const tablesUnder = async (id, page = admin) =>
    Object.fromEntries(
      (await get(page, `/api/v1/documents/${id}/tables`)).tables.map((t) => [
        t.title,
        t.id,
      ]),
    );
  const textOf = async (id, page = admin) => {
    const document = await get(page, `/api/v1/documents/${id}`);
    const revision = await get(
      page,
      `/api/v1/documents/${id}/revisions/${document.headRevisionId}`,
    );
    return revision.yaml;
  };

  // The Create window.
  const dialog = (page) => page.locator('[data-dialog-size="create"]');
  const tile = (page, id) => dialog(page).locator(`[data-tile="table:${id}"]`);
  const nameField = (page) => dialog(page).locator('[data-slot="create-name"]');
  const newTable = async (page) => {
    await page.goto(`${origin}/#home`);
    await page
      .getByRole("button", { name: "New asset", exact: true })
      .first()
      .click({ timeout: 40000 });
    await dialog(page)
      .getByRole("radio", { name: /^Table/ })
      .click();
    await expect(tile(page, "orders")).toBeVisible(slow);
  };
  const withRows = async (page) => {
    await dialog(page).locator('[data-cell="rows"]').click();
    await page.getByRole("option").nth(1).click();
  };
  const created = async (page) => {
    await expect(dialog(page)).toBeHidden({ timeout: 30000 });
    await expect(strip(page).or(ready(page)).first()).toBeVisible({
      timeout: 30000,
    });
  };
  const create = async (page) => {
    await dialog(page).locator('[data-slot="dialog-shell-primary"]').click();
    await created(page);
  };

  const buying = `Buying ${tail}`;
  let book = "";
  let ids = {};
  await newTable(admin);
  await verify(
    "W1 another tile keeps the name; three tables with their lines are shown and one can be left out",
    async () => {
      await nameField(admin).fill(buying);
      await tile(admin, "tasks").click();
      await expect(nameField(admin)).toHaveValue(buying);
      await tile(admin, "orders").click();
      await expect(nameField(admin)).toHaveValue(buying);
      const cards = dialog(admin).locator('[data-slot="table-map-card"]');
      await expect(cards).toHaveCount(3);
      await dialog(admin).locator('[data-cell="tables"]').click();
      const projects = admin.getByRole("option", { name: /Projects/ });
      const choice = (await projects.count())
        ? projects
        : admin.getByRole("menuitemcheckbox", { name: /Projects/ });
      await choice.click();
      await expect(cards).toHaveCount(2);
      await choice.click();
      await expect(cards).toHaveCount(3);
      await admin.keyboard.press("Escape");
      await expect(nameField(admin)).toHaveValue(buying);
    },
  );
  await verify(
    "W2 Enter creates the workbook with its example rows and opens it on its tabs",
    async () => {
      await withRows(admin);
      await shot(admin, "tables-workbooks-1-create");
      await nameField(admin).press("Enter");
      await created(admin);
      await expect(tabs(admin)).toHaveCount(4, slow);
      book = idOfPage(admin);
      ids = await tablesUnder(book);
      expect(Object.keys(ids)).toEqual(["Orders", "Suppliers", "Projects"]);
      expect(await rowsOf(ids.Orders)).toHaveLength(6);
      await shot(admin, "tables-workbooks-2-map");
    },
  );
  // Reading for Chris: the workbook goes into the folder he may open.
  const preview = await api(
    admin,
    "POST",
    `/api/v1/documents/${book}/move-preview`,
    { destinationFolderId: folder.body?.id },
  );
  const move = await api(
    admin,
    "POST",
    `/api/v1/documents/${book}/move`,
    {
      previewId: preview.body?.id,
      destinationFolderId: folder.body?.id,
      expectedDestinationEtag: preview.body?.destinationEtag,
      acknowledgeExposure: Boolean(preview.body?.broadensAccess),
    },
    { "If-Match": preview.body?.sourceEtag },
  );
  check(
    `Setup: the workbook moved into the folder ${other} may read`,
    move.status === 200,
    `${preview.status} ${move.status} ${move.body?.code ?? ""}`,
  );
  await go(admin, book);
  await verify(
    "W3 a supplier's new day rate arrives in Orders and in Projects",
    async () => {
      await openTab(admin, "Orders");
      await shows(admin, "PO-104", "Price", /^14,500/);
      await openTab(admin, "Suppliers");
      await (await cell(admin, "Alder & Co", "Day rate")).click();
      await admin.keyboard.type("1600");
      await admin.keyboard.press("Enter");
      await expect
        .poll(
          async () =>
            (await rowsOf(ids.Suppliers)).find(
              (r) => r.cells.name === "Alder & Co",
            ).cells.rate,
          slow,
        )
        .toBe(1600);
      await openTab(admin, "Orders");
      await shows(admin, "PO-104", "Price", /^16,000/);
      // Portal: ten days of Alder and six of Fernbrook at 1,280.
      await openTab(admin, "Projects");
      await shows(admin, "Portal", "Ordered", /^23,680/);
      await shot(admin, "tables-workbooks-3-projects");
    },
  );
  const sentence = "Who we buy from and what is on its way.";
  await verify(
    "W4 the sentence about the workbook is stored and there after a reload",
    async () => {
      await openMap(admin);
      const field = admin.locator('[data-slot="workbook-purpose"]');
      await field.fill(sentence);
      await field.press("Enter");
      await expect.poll(() => textOf(book), slow).toContain(sentence);
      await go(admin, book);
      await expect(field).toHaveValue(sentence, slow);
    },
  );
  await verify(
    "W5 a blank table is added, named in the strip and renamed",
    async () => {
      await admin.locator('[data-slot="table-strip-add"]').click();
      await admin.getByRole("menuitem", { name: "Blank table" }).click();
      await nameTab("People");
      await tabMenu(admin, "People", "Rename");
      await nameTab("Contacts");
      await expect
        .poll(async () => Object.keys(await tablesUnder(book)), slow)
        .toEqual(["Orders", "Suppliers", "Projects", "Contacts"]);
      ids = await tablesUnder(book);
    },
  );
  await verify(
    "W6 a text column dragged onto a card connects the two tables; Undo takes it back",
    async () => {
      await openMap(admin);
      await mapCard(admin, "Contacts")
        .locator('[draggable="true"]')
        .first()
        .dragTo(mapCard(admin, "Suppliers"));
      await expect
        .poll(() => textOf(ids.Contacts), slow)
        .toContain(`ws/${ids.Suppliers}`);
      await shot(admin, "tables-workbooks-4-connected");
      await admin.getByRole("button", { name: "Undo" }).last().click();
      await expect
        .poll(() => textOf(ids.Contacts), slow)
        .not.toContain(`ws/${ids.Suppliers}`);
    },
  );
  await verify(
    "W7 a table in the Trash: Orders keeps its names as text; Undo brings table and links back",
    async () => {
      await openTab(admin, "Orders");
      await tabMenu(admin, "Suppliers", /Move to Trash/);
      const said = toast(admin, "“Suppliers” is in the Trash");
      await expect(said).toBeVisible(slow);
      await expect(said).toContainText("its names as text");
      await expect(tab(admin, "Suppliers")).toHaveCount(0, slow);
      await shows(admin, "PO-102", "Supplier", /Fernbrook/);
      await said.getByRole("button", { name: "Undo" }).click();
      await expect(tab(admin, "Suppliers")).toBeVisible(slow);
      await openTab(admin, "Orders");
      await shows(admin, "PO-104", "Price", /^16,000/);
      expect(Object.keys(await tablesUnder(book))[1]).toBe("Suppliers");
    },
  );
  await verify(
    "W8 undo from another tab says in which table it happened, and so does redo",
    async () => {
      const contact = async () =>
        (await rowsOf(ids.Suppliers)).find((r) => r.cells.name === "Fernbrook")
          .cells.contact;
      await openTab(admin, "Suppliers");
      await (await cell(admin, "Fernbrook", "Contact")).click();
      await admin.keyboard.type("Nora Beck");
      await admin.keyboard.press("Enter");
      await expect.poll(contact, slow).toBe("Nora Beck");
      await openTab(admin, "Orders");
      await (await cell(admin, "PO-101", "Order")).click();
      await admin.keyboard.press("ControlOrMeta+z");
      await expect(toast(admin, "Undone in Suppliers")).toBeVisible(slow);
      await expect.poll(contact, slow).toBe("Jonas Graf");
      await expect(tab(admin, "Orders")).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await (await cell(admin, "PO-101", "Order")).click();
      await admin.keyboard.press("ControlOrMeta+Shift+z");
      await expect(toast(admin, "Done again in Suppliers")).toBeVisible(slow);
      await expect.poll(contact, slow).toBe("Nora Beck");
    },
  );
  await verify(
    "W9 a table stands alone, and “Add a table beside it” makes a workbook around it",
    async () => {
      await tabMenu(admin, "Contacts", "Let it stand alone");
      await expect(toast(admin, "“Contacts” now stands alone")).toBeVisible(
        slow,
      );
      await expect(tab(admin, "Contacts")).toHaveCount(0, slow);
      await admin.goto(`${origin}/#m/doc/${ids.Contacts}`);
      await admin.reload({ waitUntil: "domcontentloaded" });
      await expect(ready(admin)).toBeVisible({ timeout: 60000 });
      await expect(strip(admin)).toHaveCount(0);
      await more(admin, "Add a table beside it");
      await tile(admin, "risks").click();
      await nameField(admin).fill("Doubts");
      await create(admin);
      await expect(tab(admin, "Contacts")).toBeVisible(slow);
      await expect(tab(admin, "Doubts")).toBeVisible(slow);
      await expect(tabs(admin)).toHaveCount(3, slow);
    },
  );

  const planName = `Plan ${tail}`;
  let plan = "";
  let team = "";
  let planIds = {};
  const states = async (id) => {
    const text = await textOf(id);
    return ["To do", "Not begun"].filter((word) => text.includes(word));
  };
  await verify(
    "W10 a shared choice renamed on the map is renamed in both tables; one Undo takes both back",
    async () => {
      await newTable(admin);
      await tile(admin, "plan").click();
      await withRows(admin);
      await nameField(admin).fill(planName);
      await create(admin);
      await expect(tabs(admin)).toHaveCount(4, slow);
      plan = idOfPage(admin);
      planIds = await tablesUnder(plan);
      const revisions = async () =>
        Promise.all(
          [planIds.Tasks, planIds.Milestones].map(
            async (id) =>
              (await get(admin, `/api/v1/documents/${id}`)).headRevisionId,
          ),
        );
      const before = await revisions();
      await openMap(admin);
      await map(admin)
        .getByRole("button", { name: /^Edit the choices of/ })
        .click();
      const choices = admin.locator('[data-slot="table-shared-choices-card"]');
      const first = choices.getByRole("textbox").first();
      await expect(first).toHaveValue("To do");
      await shot(admin, "tables-workbooks-5-choices");
      await first.fill("Not begun");
      await first.press("Enter");
      for (const id of [planIds.Tasks, planIds.Milestones])
        await expect.poll(() => states(id), slow).toEqual(["Not begun"]);
      const after = await revisions();
      expect(after.every((id, i) => id !== before[i])).toBe(true);
      await openTab(admin, "Milestones");
      await shows(admin, "Pilot starts", "Status", "Not begun");
      await admin
        .locator("[data-sonner-toast]")
        .getByRole("button", { name: "Undo" })
        .last()
        .click();
      for (const id of [planIds.Tasks, planIds.Milestones])
        await expect.poll(() => states(id), slow).toEqual(["To do"]);
      await shows(admin, "Pilot starts", "Status", "To do");
    },
  );

  const saveAs = async (name, { rows = false, everyone = false }) => {
    await more(admin, "Save as a template");
    const box = admin.locator('[data-slot="save-template"]');
    await box.locator("#template-name").fill(name);
    if (rows) await box.locator("#template-rows-examples").click();
    if (everyone) {
      await box.locator('[data-slot="template-audience"]').click();
      await admin.getByRole("option", { name: /everyone/ }).click();
    }
    await shot(
      admin,
      `tables-workbooks-6-template-${everyone ? "everyone" : "me"}`,
    );
    await admin.locator('[data-slot="save-template-submit"]').click();
    await expect(box).toBeHidden(slow);
  };
  const useTemplate = async (page, template, name, rows = false) => {
    await newTable(page);
    await dialog(page)
      .locator("[data-tile]")
      .filter({ hasText: template })
      .first()
      .click(slow);
    if (rows) await withRows(page);
    await nameField(page).fill(name);
    await create(page);
    await expect(tabs(page)).toHaveCount(4, slow);
    return idOfPage(page);
  };
  /** Fails when a text of the new tables names one of `old`. */
  const apart = async (page, made, old) => {
    const now = await tablesUnder(made, page);
    expect(Object.keys(now)).toEqual(Object.keys(planIds));
    for (const id of [made, ...Object.values(now)]) {
      const text = await textOf(id, page);
      for (const known of old) expect(text).not.toContain(known);
    }
    expect(await textOf(now.Tasks, page)).toContain(`ws/${now.Projects}`);
    return now;
  };
  const originals = () => [plan, ...Object.values(planIds)];
  await verify(
    "W11 a template saved without rows makes new tables, without rows and without a way back",
    async () => {
      const name = `Own plan ${tail}`;
      await saveAs(name, {});
      await expect(toast(admin, `“${name}” is a template now`)).toBeVisible(
        slow,
      );
      const { templates } = await get(admin, "/api/v1/table-templates");
      const own = templates.find((t) => t.title === name);
      expect(own.yaml).toContain("tables:");
      expect(own.yaml).not.toContain("Interview five users");
      const made = await useTemplate(admin, name, `From own ${tail}`);
      const now = await apart(admin, made, originals());
      for (const id of Object.values(now))
        expect(await rowsOf(id)).toHaveLength(0);
    },
  );
  await verify(
    `W12 a template for everyone is reviewed, used by ${other}, and leads to none of the tables it came from`,
    async () => {
      const name = `Team plan ${tail}`;
      await go(admin, plan);
      const sent = admin.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          new URL(r.url()).pathname === "/api/v1/proposals",
      );
      await saveAs(name, { rows: true, everyone: true });
      await expect(toast(admin, `“${name}” is sent for review`)).toBeVisible(
        slow,
      );
      const proposal = await (await sent).json();
      team = proposal.submittedDocumentId;
      const review = await api(
        admin,
        "GET",
        `/api/v1/proposals/${proposal.id}`,
      );
      const approval = await api(
        admin,
        "POST",
        `/api/v1/proposals/${proposal.id}/approve`,
        {
          expectedPublicationId: null,
          submittedRevisionId: proposal.submittedRevisionId,
          comment: "Good to use.",
        },
        { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
      );
      expect(`${approval.status} ${approval.body?.code ?? ""}`).toMatch(
        /^20[01] /,
      );
      const made = await useTemplate(chris, name, `From team ${tail}`, true);
      const now = await apart(chris, made, originals());
      expect(await rowsOf(now.Tasks, chris)).toHaveLength(5);
      await shot(chris, "tables-workbooks-7-used");
    },
  );
  await verify(
    `W13 ${other} reads the workbook: map and sentence, but no plus, no drag, no menu and no field`,
    async () => {
      await go(chris, book);
      await openMap(chris);
      await expect(map(chris)).toContainText(sentence, slow);
      await expect(
        map(chris).locator('[data-slot="table-map-card"]'),
      ).toHaveCount(3);
      await expect(chris.locator('[data-slot="workbook-purpose"]')).toHaveCount(
        0,
      );
      await expect(chris.locator('[data-slot="table-strip-add"]')).toHaveCount(
        0,
      );
      await expect(map(chris).locator('[draggable="true"]')).toHaveCount(0);
      await strip(chris)
        .locator('[data-slot="table-strip-tab"]')
        .filter({ hasText: "Orders" })
        .click({ button: "right" });
      await expect(chris.getByRole("menuitem", { name: "Rename" })).toHaveCount(
        0,
      );
      await chris.keyboard.press("Escape");
      await openTab(chris, "Orders");
      await shows(chris, "PO-104", "Price", /^16,000/);
      await shot(chris, "tables-workbooks-8-reader");
    },
  );
  await verify(
    "W14 a document with two tables shows the strip and the map",
    async () => {
      const made = await api(admin, "POST", "/api/v1/documents", {
        folderId: folder.body?.id,
        title: `Rollout ${tail}`,
        kind: "doc",
        yaml: "# Rollout\n\nWhat we agreed.\n",
        schemaVersion: "1",
        dependencySelections: [],
      });
      const added = await api(
        admin,
        "POST",
        `/api/v1/documents/${made.body?.id}/tables`,
        {
          tables: [
            { key: "points", yaml: PLAIN("Points", "point") },
            { key: "guests", yaml: PLAIN("Guests", "guest") },
          ],
          rows: "empty",
        },
      );
      expect(`${added.status} ${added.body?.code ?? ""}`).toMatch(/^20[01] /);
      const two = await tablesUnder(made.body.id);
      await go(admin, two.Points);
      await expect(tabs(admin)).toHaveCount(3, slow);
      await openMap(admin);
      await expect(mapCard(admin, "Guests")).toBeVisible();
      await openTab(admin, "Guests");
    },
  );
  await verify(
    "W15 rows pasted into the Create window become a table with typed columns",
    async () => {
      await newTable(admin);
      await tile(admin, "sheet").click();
      await dialog(admin).locator("textarea").fill(SHEET);
      await nameField(admin).fill(`Hardware ${tail}`);
      await create(admin);
      await shows(admin, "Switch", "Days", "12");
      const text = await textOf(idOfPage(admin));
      for (const type of ["number", "date", "choice"])
        expect(text).toContain(`type: ${type}`);
      expect(text).toContain("All rows");
      expect(await rowsOf(idOfPage(admin))).toHaveLength(5);
    },
  );
  const size = admin.viewportSize();
  const theme = await admin.evaluate(
    () => document.documentElement.dataset.theme ?? "",
  );
  await verify(
    "W16 the map and a table fit a phone, in the dark theme too",
    async () => {
      await admin.setViewportSize({ width: 390, height: 844 });
      await go(admin, book);
      await openMap(admin);
      expect(await fits(admin)).toBe(true);
      await shot(admin, "tables-workbooks-9-phone-map");
      await admin.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });
      await openTab(admin, "Orders");
      expect(await fits(admin)).toBe(true);
      await shot(admin, "tables-workbooks-9-phone-dark");
    },
  );
  await admin.evaluate((value) => {
    document.documentElement.dataset.theme = value;
  }, theme);
  if (size) await admin.setViewportSize(size);
  // The template goes to the Trash, so that later steps do not find it among theirs.
  if (team) {
    const current = await api(admin, "GET", `/api/v1/documents/${team}`);
    const gone = await api(
      admin,
      "DELETE",
      `/api/v1/documents/${team}`,
      undefined,
      { "If-Match": current.etag },
    );
    check(
      "The template for everyone is in the Trash again",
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
