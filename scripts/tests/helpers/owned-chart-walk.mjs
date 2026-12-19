/**
 * DG-574: a chart that belongs to one document.
 *
 * An author opens a document of an empty Personal folder in the visual editor and chooses Insert /
 * Reference. The picker's New chart opens the chart step, and Create and insert places the chart.
 * The server holds it as a chart of the document, and the folder's list leaves it out. The
 * chart's own page offers Move to library, and neither Move, Trash nor Access. Back in the
 * document, the placed chart's menu moves it to the library: the same chart, with the same text,
 * now in the folder's list, and the document is unchanged. The menu then offers Make a local copy,
 * which makes a chart of the document with the same text and puts it in the placement.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

const PLACED = /::chart-asset\{ref="?ws\/([0-9a-f-]{36})"?\}/;

export async function runOwnedChartWalk(
  origin,
  {
    admin: author,
    adminName: authorName,
    api,
    check,
    verify,
    shot,
    personalRootId,
    openDocumentEditor,
    openBlockMenu,
    headOf,
  },
) {
  const who = authorName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const folder = await api(author, "POST", "/api/v1/folders", {
    parentId: await personalRootId(author),
    name: `Owned chart ${stamp}`,
    accessMode: "inherited",
    grants: [],
  });
  const folderId = folder.body?.id;
  const intro = `The chart goes after this ${stamp}.`;
  const doc = await api(author, "POST", "/api/v1/documents", {
    folderId,
    title: `Owned chart report ${stamp}`,
    kind: "doc",
    yaml: `# Owned chart report ${stamp}\n\n${intro}\n\nAfter the chart ${stamp}.\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a document in an empty Personal folder`,
    folder.status === 201 && doc.status === 201,
    `${folder.status} ${doc.status} ${doc.body?.code ?? ""}`,
  );
  const docId = doc.body?.id;
  const name = `Own revenue ${stamp}`;

  const visual = author.locator('[data-slot="markdown-visual"]');
  const openVisual = async () => {
    await author.goto(`${origin}/#m/doc/${docId}`, {
      waitUntil: "domcontentloaded",
    });
    await author.reload({ waitUntil: "domcontentloaded" });
    await openDocumentEditor(author);
    const choice = author
      .locator('[data-slot="document-view-controls"] [data-editor="visual"]')
      .first();
    await expect(choice).toBeVisible({ timeout: 60000 });
    if ((await choice.getAttribute("aria-checked")) !== "true")
      await choice.click();
    await expect(visual.locator(".ProseMirror")).toBeVisible({
      timeout: 60000,
    });
  };
  /** The chart the saved document places, once it is another one than `before`. */
  const placedChart = async (before = "") => {
    let id = "";
    await expect
      .poll(
        async () => {
          id = (await headOf(author, docId)).yaml?.match(PLACED)?.[1] ?? "";
          return id !== "" && id !== before;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    return id;
  };
  /** What the folder's page lists: its private drafts, its shared drafts and its library. */
  const listed = async () => {
    const at = encodeURIComponent(folderId);
    const lists = [];
    for (const path of [
      `documents?view=mine&folderId=${at}`,
      `documents?view=shared-drafts&folderId=${at}`,
      `library?folderId=${at}`,
    ])
      lists.push(await api(author, "GET", `/api/v1/${path}`));
    return {
      status: lists.find((list) => list.status !== 200)?.status ?? 200,
      ids: lists.flatMap((list) =>
        (list.body?.items ?? []).map((item) => item.documentId ?? item.id),
      ),
    };
  };
  const chartMenu = () =>
    openBlockMenu(
      author,
      visual.locator(
        '[data-slot="atlas-directive-leaf"][data-directive="chart-asset"]',
      ),
      // DG-557 names a saved chart's block "Chart", as one written in the text.
      "Chart",
    );

  await openVisual();
  await visual.locator(".ProseMirror").getByText(intro).click();
  await author.locator('[data-tool="insert"]:visible').first().click();
  await author.locator('[data-tool-choice="reference"]').click();
  const newChart = author.locator('[data-slot="reference-new-chart"]');
  const dialog = author.getByRole("dialog", { name: "Insert a new chart" });
  await verify(
    `${who}: the reference picker's New chart opens the chart step`,
    async () => {
      await expect(newChart).toBeVisible({ timeout: 30000 });
      await shot(author, "owned-chart-picker");
      await newChart.click();
      await expect(dialog).toBeVisible({ timeout: 30000 });
      await expect(newChart).toHaveCount(0);
      await expect(
        dialog.locator('[data-slot="chart-insert-folder"]'),
      ).toContainText("Saved with this document");
    },
  );
  await dialog.getByRole("textbox", { name: /^Name/ }).fill(name);
  await dialog.getByRole("button", { name: "Create and insert" }).click();
  await expect(dialog).toBeHidden({ timeout: 30000 });

  const chartId = await placedChart();
  const made = await headOf(author, chartId);
  const before = await listed();
  check(
    `${who}: "${name}" belongs to the document and is not in the folder's list`,
    made.document?.title === name &&
      made.document?.parentDocumentId === docId &&
      before.status === 200 &&
      before.ids.includes(docId) &&
      !before.ids.includes(chartId),
    JSON.stringify({ parent: made.document?.parentDocumentId, before }),
  );

  // The chart's own page.
  await author.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(
    `${who}: the chart's page offers Move to library, and neither Move, Trash nor Access`,
    async () => {
      await author
        .locator(
          '[data-slot="diagram-toolbar"] [data-slot="document-file-menu"]',
        )
        .click({ timeout: 60000 });
      const entry = (id) => author.locator(`[data-managed-file-entry="${id}"]`);
      await expect(entry("move-to-library")).toBeVisible({ timeout: 10000 });
      for (const id of ["move", "delete", "access"])
        await expect(entry(id)).toHaveCount(0);
    },
  );
  await shot(author, "owned-chart-page-menu");
  await author.keyboard.press("Escape");

  // The placed chart's menu: to the library, the same chart.
  await openVisual();
  const text = (await headOf(author, docId)).yaml;
  await (await chartMenu()).locator('[data-slot="chart-to-library"]').click();
  await verify(
    `${who}: Move to library puts the same chart into the folder's list`,
    () =>
      expect
        .poll(async () => (await listed()).ids.includes(chartId), {
          timeout: 30000,
        })
        .toBe(true),
  );
  const moved = await headOf(author, chartId);
  check(
    `${who}: the moved chart keeps its text and the document is unchanged`,
    !moved.document?.parentDocumentId &&
      moved.document?.folderId === folderId &&
      moved.yaml === made.yaml &&
      (await headOf(author, docId)).yaml === text,
    JSON.stringify(moved.document ?? null),
  );

  // The same menu now offers the other way: a copy that belongs to the document.
  const menu = await chartMenu();
  await expect(menu.locator('[data-slot="chart-local-copy"]')).toBeEnabled({
    timeout: 30000,
  });
  await shot(author, "owned-chart-block-menu");
  await menu.locator('[data-slot="chart-local-copy"]').click();
  const copyId = await placedChart(chartId);
  const copy = await headOf(author, copyId);
  const after = await listed();
  check(
    `${who}: Make a local copy places a chart of the document with the same text`,
    copy.document?.parentDocumentId === docId &&
      copy.yaml === made.yaml &&
      (await headOf(author, docId)).yaml === text.replace(chartId, copyId) &&
      after.ids.includes(chartId) &&
      !after.ids.includes(copyId),
    JSON.stringify({ copy: copy.document ?? null, after }),
  );
}
