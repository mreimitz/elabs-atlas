/**
 * DG-591: a table is downloaded and its owner switches downloads off, as one walk step
 * (`--only tablesDownloadWalk`). The administrator owns a published table in a team folder; Chris
 * is first let in on that table only, then also reads the folder, because a copy asks for a
 * folder role. What Chris must not get is checked on the server's own answers.
 *
 *  D1 the owner downloads the table as CSV, under the planned name, with the rows in it
 *  D2 the server noted the download before the file was handed over
 *  D3 for a customer, the window names the column marked "Only for us" as left out
 *  D4 the owner switches "People let in may download a copy" off; it reads back off
 *  D5 Chris is offered Download before, and neither in the bar nor in More after
 *  D6 Chris's copy with rows works before, and after is refused for the switch, while an empty
 *     copy still works
 *
 * The words are the ones in src/managed/table-download/ and src/managed/access-dialog.tsx,
 * copied as literals.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

const RATES = (title) => `table: 1
title: ${title}
one: rate
columns:
  - { key: name, label: Name, type: text }
  - { key: rate, label: Rate, type: number }
  - { key: cost, label: Cost, type: number, internal: true }
views:
  - { id: all, name: All rates, kind: grid }
`;

const ROWS = [
  { name: "North", rate: 120, cost: 80 },
  { name: "South", rate: 95, cost: 60 },
  { name: "West", rate: 140, cost: 90 },
];

/** The file the server's plan and these rows make: byte order mark, commas, CRLF. */
const CSV = `\uFEFF${[
  "Name,Rate,Cost",
  ...ROWS.map((row) => `${row.name},${row.rate},${row.cost}`),
]
  .map((line) => `${line}\r\n`)
  .join("")}`;

const SWITCH = "People let in may download a copy";
const slow = { timeout: 30000 };

export async function tablesDownloadWalk(
  origin,
  {
    admin,
    adminName,
    reader: chris,
    readerName,
    api,
    check,
    verify,
    shot,
    fileMenu,
    allItems,
    personalRootId,
    ownPrincipal,
    folderPrincipal,
  },
) {
  const who = adminName.split(" ")[0];
  const other = readerName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const title = `Walk rates ${stamp}`;
  const errorsBefore = [admin, chris].map((page) => page.errors.length);
  const serverErrorsBefore = [admin, chris].map(
    (page) => page.serverErrors.length,
  );

  // ----- setup: a published table in a team folder, shared with Chris on the table alone -----
  const rootId = await personalRootId(admin);
  const self = await ownPrincipal(admin, rootId);
  const second = await folderPrincipal(admin, rootId, readerName);
  check(
    `Setup: ${who} finds both people as grant principals`,
    Boolean(rootId && self?.objectId && second?.objectId),
  );
  const owning = [{ principal: self, role: "folder-owner" }];
  const folder = await api(admin, "POST", "/api/v1/folders", {
    parentId: null,
    name: `Table download ${stamp}`,
    accessMode: "restricted",
    owners: [self],
    grants: owning,
  });
  const made = await api(admin, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title,
    kind: "table",
    yaml: RATES(title),
    schemaVersion: "1",
    dependencySelections: [],
  });
  const tableId = made.body?.id;
  check(
    `Setup: ${who} saves a table with one column marked internal in a team folder`,
    folder.status === 201 && made.status === 201 && typeof tableId === "string",
    `${folder.status} ${made.status} ${made.body?.code ?? ""}`,
  );
  const added = await api(admin, "POST", `/api/v1/tables/${tableId}/rows`, {
    rows: ROWS.map((cells) => ({ cells })),
  });
  // A copy is made of a publication.
  const head = (await api(admin, "GET", `/api/v1/documents/${tableId}`)).body
    ?.headRevisionId;
  const proposal = await api(admin, "POST", "/api/v1/proposals", {
    targetDocumentId: tableId,
    submittedDocumentId: tableId,
    submittedRevisionId: head,
    expectedPublicationId: null,
    summary: "Published for the download walk.",
  });
  const review = await api(
    admin,
    "GET",
    `/api/v1/proposals/${proposal.body?.id}`,
  );
  const approval = await api(
    admin,
    "POST",
    `/api/v1/proposals/${proposal.body?.id}/approve`,
    {
      expectedPublicationId: null,
      submittedRevisionId: head,
      comment: "Good.",
    },
    { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
  );
  const publicationId = (
    await api(admin, "GET", `/api/v1/documents/${tableId}`)
  ).body?.publicationId;
  const access = await api(admin, "GET", `/api/v1/documents/${tableId}/access`);
  const shared = await api(
    admin,
    "PUT",
    `/api/v1/documents/${tableId}/access`,
    {
      grants: [
        ...(access.body?.items ?? []).map((row) => ({
          principal: {
            type: row.principal.type,
            tenantId: row.principal.tenantId,
            objectId: row.principal.objectId,
          },
          role: row.role,
        })),
        { principal: second, role: "reader" },
      ],
    },
    { "If-Match": access.etag },
  );
  check(
    `Setup: ${who} adds ${ROWS.length} rows, publishes the table and lets ${other} read it`,
    added.status === 201 &&
      approval.status < 300 &&
      typeof publicationId === "string" &&
      shared.status === 200,
    `rows ${added.status}, proposal ${proposal.status}, approve ${approval.status} ${approval.body?.code ?? ""}, share ${shared.status} ${shared.body?.code ?? ""}`,
  );

  // ----- the pages, by their parts -----
  const settingPath = `/api/v1/documents/${tableId}/download-setting`;
  const inBar = (page) => page.locator('[data-slot="table-download"]');
  const inMenu = (page) => page.locator('[data-slot="table-download-item"]');
  const windowOf = (page) =>
    page.getByRole("dialog", { name: "Download table", exact: true });
  const asked = (page) =>
    page.waitForResponse(
      (r) =>
        r.request().method() === "GET" &&
        new URL(r.url()).pathname === settingPath,
      { timeout: 60000 },
    );
  /** The table, freshly loaded; answers what the server said about downloading it. */
  const go = async (page) => {
    // From an empty page: the next answer is the one this load asked for.
    await page.goto("about:blank");
    const answer = asked(page);
    await page.goto(`${origin}/#m/doc/${tableId}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(
      page.locator('[data-slot="table-asset-view"][data-state="ready"]'),
    ).toBeVisible({ timeout: 60000 });
    return (await answer).json();
  };
  const openMore = async (page) => {
    const menu = page.getByRole("menu");
    await expect(menu).toHaveCount(0, { timeout: 10000 });
    // A click while the page settles can land as a hover only: again while no menu is open.
    await expect(async () => {
      if ((await menu.count()) === 0)
        await page
          .locator(
            '[data-slot="diagram-toolbar"] [data-slot="document-file-menu"]',
          )
          .click();
      await expect(menu).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 20000 });
    await expect(page.getByRole("menuitem").first()).toBeVisible(slow);
  };
  const closeMenu = async (page) => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0, { timeout: 10000 });
  };
  /** A phone's More menu, where Download stands there; the wide window comes back after. */
  const onPhone = async (page, offered) => {
    const wide = page.viewportSize();
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await go(page);
      const answer = asked(page);
      await openMore(page);
      expect((await (await answer).json()).mayDownload).toBe(offered);
      if (offered) await expect(inMenu(page)).toHaveText("Download…", slow);
      else {
        // A refusal draws nothing to wait for, and the answer can arrive before the menu has
        // drawn what it says: give a wrong item the time to appear.
        await page.waitForTimeout(500);
        await expect(inMenu(page)).toHaveCount(0);
      }
      await closeMenu(page);
    } finally {
      await page.setViewportSize(wide);
    }
  };
  const copy = (rows) =>
    api(chris, "POST", "/api/v1/copies", {
      sourcePublicationId: publicationId,
      rows,
    });
  const copies = async () => {
    const root = await personalRootId(chris);
    return (
      await allItems(
        chris,
        `/api/v1/documents?view=mine&folderId=${encodeURIComponent(root)}`,
      )
    ).items.filter((d) => d.title.startsWith(title)).length;
  };
  const trash = async (page, id) => {
    const { etag } = await api(page, "GET", `/api/v1/documents/${id}`);
    return api(page, "DELETE", `/api/v1/documents/${id}`, undefined, {
      "If-Match": etag,
    });
  };

  // ----- D1, D3: the owner's window -----
  await verify(
    `D1 ${who} presses Download on the table and the window opens`,
    async () => {
      expect((await go(admin)).mayDownload).toBe(true);
      await expect(inBar(admin)).toBeVisible(slow);
      await expect(inBar(admin)).toHaveAccessibleName("Download");
      await inBar(admin).click();
      await expect(windowOf(admin)).toBeVisible(slow);
    },
  );
  const dialog = windowOf(admin);
  const facts = dialog.locator('[data-slot="download-facts"]');
  const download = dialog.locator('[data-slot="download-go"]');
  await verify(
    `D3 for a customer the window names Cost as left out`,
    async () => {
      await dialog.locator('[data-download-choice="csv"]').click();
      await dialog.locator('[data-download-choice="customer"]').click();
      await expect(facts).toContainText(
        "Left out: Cost (marked “Only for us”).",
        slow,
      );
      await dialog.locator('[data-download-choice="internal"]').click();
      await expect(facts).toContainText(".csv", slow);
      await expect(facts).not.toContainText("Left out:");
      await expect(download).toBeEnabled(slow);
    },
  );
  const keptTheme = await admin.evaluate(
    () => document.documentElement.dataset.theme ?? null,
  );
  const paint = (theme) =>
    admin.evaluate((value) => {
      if (value === null) delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = value;
    }, theme);
  try {
    for (const theme of ["light", "dark"]) {
      await paint(theme);
      await shot(admin, `tables-download-window-${theme}`);
    }
  } finally {
    await paint(keptTheme);
  }

  // ----- D1, D2: the file and its record -----
  const recordPath = `/api/v1/documents/${tableId}/export-records`;
  const order = [];
  const onResponse = (r) => {
    if (new URL(r.url()).pathname === recordPath) order.push("noted");
  };
  const onDownload = () => order.push("file");
  admin.on("response", onResponse);
  admin.on("download", onDownload);
  try {
    const noted = admin.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === recordPath,
      { timeout: 60000 },
    );
    const arriving = admin.waitForEvent("download", { timeout: 60000 });
    await download.click();
    const [answer, file] = await Promise.all([noted, arriving]);
    await verify(
      `D2 the server noted the CSV download before ${who} got the file`,
      async () => {
        expect(answer.status()).toBe(201);
        expect(await answer.json()).toMatchObject({
          documentId: tableId,
          format: "csv",
          audience: "internal",
        });
        expect(order).toEqual(["noted", "file"]);
      },
    );
    await verify(
      "D1 the file has the planned name and holds the three rows",
      async () => {
        const name = file.suggestedFilename();
        expect(name).toMatch(
          new RegExp(`^${title} \\d{4}-\\d{2}-\\d{2}\\.csv$`),
        );
        await expect(facts).toContainText(name);
        await expect(
          dialog.locator('[data-slot="download-status"]'),
        ).toHaveText(`Downloaded ${name}.`, slow);
        expect(readFileSync(await file.path(), "utf8")).toBe(CSV);
      },
    );
  } finally {
    admin.off("response", onResponse);
    admin.off("download", onDownload);
  }
  await dialog.locator('[data-slot="download-cancel"]').click();
  await expect(dialog).toHaveCount(0, { timeout: 10000 });

  // ----- D5, D6: what Chris may do while downloads are allowed -----
  await verify(
    `D5 ${other}, let in on this table only, is offered Download`,
    async () => {
      expect((await go(chris)).mayDownload).toBe(true);
      await expect(inBar(chris)).toBeVisible(slow);
    },
  );
  const grants = await api(
    admin,
    "GET",
    `/api/v1/folders/${folder.body.id}/grants`,
  );
  const reading = await api(
    admin,
    "PUT",
    `/api/v1/folders/${folder.body.id}/grants`,
    {
      accessMode: "restricted",
      owners: [self],
      grants: [...owning, { principal: second, role: "reader" }],
    },
    { "If-Match": grants.etag },
  );
  check(
    `Setup: ${who} lets ${other} read the team folder too, so that a copy is theirs to make`,
    reading.status === 200,
    `${grants.status} ${reading.status} ${reading.body?.code ?? ""}`,
  );
  await verify(
    `D5 ${other}, now a reader of the folder, is offered Download in the bar and in a phone's More`,
    async () => {
      expect((await go(chris)).mayDownload).toBe(true);
      await expect(inBar(chris)).toBeVisible(slow);
      await onPhone(chris, true);
    },
  );
  await verify(
    `D6 while downloads are allowed, ${other} may copy the table with its rows`,
    async () => {
      const full = await copy("with");
      expect(`${full.status} ${full.body?.code ?? ""}`).toBe("201 ");
      const rows = await api(
        chris,
        "GET",
        `/api/v1/tables/${full.body.documentId}/rows`,
      );
      expect(rows.body.rows).toHaveLength(ROWS.length);
      expect((await trash(chris, full.body.documentId)).status).toBeLessThan(
        300,
      );
    },
  );

  // ----- D4: the owner switches downloads off -----
  await verify(
    `D4 ${who} switches "${SWITCH}" off in the access window; it reads back off`,
    async () => {
      await go(admin);
      await fileMenu(admin, "Access…");
      const sharing = admin.getByRole("dialog", { name: `Share “${title}”` });
      const toggle = sharing.getByRole("switch", { name: SWITCH });
      await expect(toggle).toBeChecked(slow);
      await toggle.click();
      await expect(toggle).not.toBeChecked();
      const saved = admin.waitForResponse(
        (r) =>
          r.request().method() === "PUT" &&
          new URL(r.url()).pathname === settingPath,
      );
      await sharing.getByRole("button", { name: "Done", exact: true }).click();
      expect((await saved).status()).toBe(200);
      await expect(sharing).toHaveCount(0, { timeout: 30000 });
      const read = await api(admin, "GET", settingPath);
      expect(read.body.downloadAllowed).toBe(false);
    },
  );

  // ----- D5, D6: what Chris may no longer do -----
  await verify(
    `D5 ${other} is offered no Download, neither in the bar nor in More`,
    async () => {
      expect((await go(chris)).mayDownload).toBe(false);
      await expect(inBar(chris)).toHaveCount(0);
      // The wide bar's More never holds Download; a phone's does, below.
      await openMore(chris);
      await expect(inMenu(chris)).toHaveCount(0);
      await expect(
        chris.getByRole("menuitem", { name: /^Download/ }),
      ).toHaveCount(0);
      await closeMenu(chris);
      await expect(inBar(chris)).toHaveCount(0);
      await onPhone(chris, false);
    },
  );
  await verify(
    `D6 ${other}'s copy with rows is refused for the switch; an empty copy still works`,
    async () => {
      const before = await copies();
      const refused = await copy("with");
      expect(`${refused.status} ${refused.body?.code ?? ""}`).toBe(
        "403 rows-copy-not-allowed",
      );
      expect(await copies()).toBe(before);
      const empty = await copy("empty");
      expect(`${empty.status} ${empty.body?.code ?? ""}`).toBe("201 ");
      // The count does see a copy, so the unchanged one above says none was made.
      expect(await copies()).toBe(before + 1);
      expect((await trash(chris, empty.body.documentId)).status).toBeLessThan(
        300,
      );
    },
  );

  // The table goes to the Trash, so that later steps do not find it.
  const gone = await trash(admin, tableId);
  check(
    `Download walk: ${who} moves the table to the Trash`,
    gone.status < 300,
    `${gone.status} ${gone.body?.code ?? ""}`,
  );

  check(
    "Download walk: no page error on the way",
    [admin, chris].every((page, i) => page.errors.length === errorsBefore[i]),
    [admin, chris]
      .flatMap((page, i) => page.errors.slice(errorsBefore[i]))
      .join(" | "),
  );
  check(
    "Download walk: no server error (5xx) on the way",
    [admin, chris].every(
      (page, i) => page.serverErrors.length === serverErrorsBefore[i],
    ),
    [admin, chris]
      .flatMap((page, i) => page.serverErrors.slice(serverErrorsBefore[i]))
      .join(" | "),
  );
}
