/**
 * DG-555: a document's Insert / Chart makes a chart asset and places it.
 *
 * An author opens a document of an empty Personal folder in the visual editor, puts the caret in
 * its first paragraph and chooses Insert / Chart. The Insert a new chart dialog opens with the
 * chart step (the reader's questions and form cards, Start from, Your data) and says the chart
 * is saved in the document's folder. The author names the chart, pastes a small table (Fits
 * your data opens) and chooses Create and insert. The server then holds a chart of that name in
 * the document's folder, carrying the pasted rows; the document autosaves with
 * `::chart-asset{ref="ws/<id>"}` after the first paragraph, and its pinned view names the
 * chart's head revision. The reading view draws the chart's sheet with the chart's name as its
 * headline.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

const PASTED = ["Region,Revenue", "North,140", "South,110", "East,95"].join(
  "\n",
);

export async function runChartInsertWalk(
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
    headOf,
  },
) {
  const who = authorName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const rootId = await personalRootId(author);
  const folderName = `Chart insert ${stamp}`;
  const folder = await api(author, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: folderName,
    accessMode: "inherited",
    grants: [],
  });
  const intro = `The chart goes after this ${stamp}.`;
  const outro = `After the chart ${stamp}.`;
  const doc = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Chart insert report ${stamp}`,
    kind: "doc",
    yaml: `# Chart insert report ${stamp}\n\n${intro}\n\n${outro}\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a document in an empty Personal folder`,
    typeof rootId === "string" && folder.status === 201 && doc.status === 201,
    `${folder.status} ${doc.status} ${doc.body?.code ?? ""}`,
  );
  const docId = doc.body?.id;
  const name = `Revenue ${stamp}`;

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
  const visual = author.locator('[data-slot="markdown-visual"]');
  await expect(visual.locator(".ProseMirror")).toBeVisible({ timeout: 60000 });
  await visual.locator(".ProseMirror").getByText(intro).click();
  await author.locator('[data-tool="insert"]:visible').first().click();
  await author.locator('[data-tool-choice="insert-chart"]').click();

  const dialog = author.getByRole("dialog", { name: "Insert a new chart" });
  await verify(
    `${who}: Insert / Chart opens the chart step, saving into the document's folder`,
    async () => {
      await expect(dialog).toBeVisible({ timeout: 30000 });
      await expect(dialog.locator('[data-part="chart-create"]')).toBeVisible();
      await expect(dialog.locator('[data-starter="chart-only"]')).toBeVisible();
      await expect(
        dialog.locator('[data-slot="chart-insert-folder"]'),
      ).toContainText(folderName);
    },
  );
  await dialog.getByRole("textbox", { name: /^Name/ }).fill(name);
  await dialog
    .getByRole("textbox", { name: "Your data", exact: true })
    .fill(PASTED);
  await verify(`${who}: the pasted table opens Fits your data`, () =>
    expect(dialog.locator('[data-question="fits"]')).toHaveAttribute(
      "aria-current",
      "true",
    ),
  );
  await shot(author, "chart-insert-dialog");
  await dialog.getByRole("button", { name: "Create and insert" }).click();
  await expect(dialog).toBeHidden({ timeout: 30000 });

  // The document autosaves with the placed chart after the first paragraph.
  const placed = /::chart-asset\{ref="?ws\/([0-9a-f-]{36})"?\}/;
  let saved = "";
  await verify(
    `${who}: the document autosaves with ::chart-asset after the caret's paragraph`,
    () =>
      expect
        .poll(
          async () => {
            saved = (await headOf(author, docId)).yaml ?? "";
            const at = saved.search(placed);
            return (
              at > saved.indexOf(intro) &&
              at < saved.indexOf(outro) &&
              saved.indexOf(intro) !== -1
            );
          },
          { timeout: 60000 },
        )
        .toBe(true),
  );
  const chartId = saved.match(placed)?.[1] ?? "";
  const chart = await api(author, "GET", `/api/v1/documents/${chartId}`);
  const chartHead = await api(
    author,
    "GET",
    `/api/v1/documents/${chartId}/revisions/${chart.body?.headRevisionId}`,
  );
  const chartText = String(chartHead.body?.yaml ?? "");
  check(
    `${who}: the server holds the chart "${name}" in the document's folder, with the pasted rows`,
    chart.status === 200 &&
      chart.body?.kind === "chart" &&
      chart.body?.title === name &&
      chart.body?.folderId === folder.body?.id &&
      ["Revenue", "North", "140", "East"].every((part) =>
        chartText.includes(part),
      ),
    `${chart.status} ${JSON.stringify({
      kind: chart.body?.kind,
      title: chart.body?.title,
      folderId: chart.body?.folderId,
    })} ${chartText.slice(0, 300)}`,
  );
  const docNow = await api(author, "GET", `/api/v1/documents/${docId}`);
  const pinned = await api(
    author,
    "GET",
    `/api/v1/documents/${docId}/revisions/${docNow.body?.headRevisionId}/references?view=pinned`,
  );
  const embed = (pinned.body?.embeds ?? []).find(
    (entry) => entry.name === "chart-asset",
  );
  check(
    `${who}: the saved document pins the chart's head revision`,
    pinned.status === 200 &&
      embed?.target?.documentId === chartId &&
      embed?.target?.revisionId === chart.body?.headRevisionId,
    `${pinned.status} ${JSON.stringify(embed ?? null)}`,
  );

  // The reading view draws the placed chart.
  await author.goto(`${origin}/#m/doc/${docId}`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(
    `${who}: the reading view draws the placed chart's sheet with its name as headline`,
    async () => {
      const figure = author.locator(
        'figure[data-slot="document-embed"][data-figure="chart"]',
      );
      await expect(figure).toHaveCount(1, { timeout: 60000 });
      const sheet = figure.locator('[data-part="chart-sheet"]');
      await expect(sheet).toBeVisible({ timeout: 60000 });
      await expect(sheet.locator('[data-part="chart-headline"]')).toHaveText(
        name,
      );
    },
  );
  await shot(author, "chart-insert-document");
}
