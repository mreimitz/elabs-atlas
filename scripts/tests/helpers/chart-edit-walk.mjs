/**
 * DG-555: editing a chart on its hosted page.
 *
 * An author saves a chart (the default starter, `chart-only`, under a comment of their own) in
 * a folder they share with a reader. On the chart's page Edit opens the chart editor in the
 * page's bar: views Chart, Data and Source in the middle, Undo, Redo and Done on the right. The
 * author changes the subheader in the inspector and one cell in the Data view; Undo takes the
 * cell back, Redo makes it again. Done saves: the head revision holds both changes, keeps the
 * author's comment and changes no other row. After a reload the page draws the saved revision.
 * The reader opens the same chart: it is drawn, the page says it is view only, no editor opens,
 * and a revision the reader sends is refused.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { CHART_STARTERS } from "../../../src/spec/chart-starters.mjs";

const SUBHEADER = "Share of orders delivered on time, by region and month.";
// No colon: the subheader stays a plain YAML scalar.
const NEW_SUBHEADER = "Orders delivered on time, edited in the chart editor.";
const COMMENT = "# Kept by the chart edit walk.";
/** The first row of the starter, and the same row after the edit. */
const FIRST_ROW = "    - [2026-01, North, 91]";
const EDITED_ROW = "    - [2026-01, North, 77]";

export async function runChartEditWalk(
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
    personalRootId,
    ownPrincipal,
    folderPrincipal,
  },
) {
  const who = authorName.split(" ")[0];
  const readerWho = readerName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const rootId = await personalRootId(author);
  check(`Setup: ${who} reads the Personal root`, typeof rootId === "string");
  const self = await ownPrincipal(author, rootId);
  const second = await folderPrincipal(author, rootId, readerName);
  check(
    `Setup: ${who} finds both people as grant principals`,
    Boolean(self?.objectId && second?.objectId),
  );
  // Shared from the author's Personal area: the reader reads the unpublished chart.
  const folder = await api(author, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: `Chart edit ${stamp}`,
    accessMode: "restricted",
    owners: [self],
    grants: [
      { principal: self, role: "folder-owner" },
      { principal: second, role: "reader" },
    ],
  });
  check(
    `Setup: ${who} shares a folder with ${readerWho} to read`,
    folder.status === 201 && typeof folder.body?.id === "string",
    `${folder.status} ${folder.body?.code ?? ""}`,
  );
  const typed = `${COMMENT}\n${CHART_STARTERS["chart-only"]}`;
  check(
    "Setup: the starter holds the subheader and the first row the walk edits",
    typed.includes(`text: ${SUBHEADER}`) && typed.includes(FIRST_ROW),
  );
  const chart = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Edited chart ${stamp}`,
    kind: "chart",
    yaml: typed,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a chart`,
    chart.status === 201 && typeof chart.body?.id === "string",
    `${chart.status} ${chart.body?.code ?? ""}`,
  );
  const chartId = chart.body?.id;
  const firstRevision = chart.body?.headRevisionId;

  // The page, then the editor.
  await author.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  const view = author.locator(
    '[data-slot="chart-asset-view"][data-state="ready"]',
  );
  await verify(`${who}: the chart's page draws the sheet`, () =>
    expect(view.locator('[data-part="chart-subheader"]')).toHaveText(
      SUBHEADER,
      { timeout: 60000 },
    ),
  );
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  await verify(`${who}: the chart's page offers Edit`, () =>
    expect(toggle).toBeVisible({ timeout: 30000 }),
  );
  await toggle.click();
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  await verify(`${who}: Edit opens the chart editor on the page`, () =>
    expect(editor).toBeVisible({ timeout: 60000 }),
  );
  const views = author.locator('[data-slot="chart-view-controls"]');
  const undo = author.locator('[data-slot="chart-undo"]');
  const redo = author.locator('[data-slot="chart-redo"]');
  await verify(
    `${who}: the page's bar holds Chart, Data and Source, Undo and Redo`,
    async () => {
      await expect(views.locator("[data-chart-view]")).toHaveCount(3);
      await expect(undo).toHaveAttribute("aria-disabled", "true");
      await expect(redo).toHaveAttribute("aria-disabled", "true");
      // The editor draws no bar of its own inside the page.
      await expect(editor.locator('[data-slot="diagram-toolbar"]')).toHaveCount(
        0,
      );
    },
  );
  await shot(author, "chart-edit-open");

  // A text, in the inspector.
  await editor.locator('[data-thing="subheader"]').click();
  const subheaderField = editor
    .locator('[data-part="chart-inspector"]')
    .getByLabel("Subheader", { exact: true });
  await verify(`${who}: selecting the subheader shows its field`, () =>
    expect(subheaderField).toHaveValue(SUBHEADER, { timeout: 30000 }),
  );
  await subheaderField.fill(NEW_SUBHEADER);
  await verify(`${who}: the sheet draws the new subheader`, () =>
    expect(editor.locator('[data-part="chart-subheader"]')).toContainText(
      NEW_SUBHEADER,
    ),
  );

  // A cell, in the Data view.
  await views.locator('[data-chart-view="data"]').click();
  const cell = editor.locator('[data-cell="r0c2"]');
  await verify(`${who}: the Data view shows the first row's value`, () =>
    expect(cell).toHaveValue("91", { timeout: 30000 }),
  );
  await cell.fill("77");
  await verify(`${who}: Undo takes the cell back`, async () => {
    await expect(undo).not.toHaveAttribute("aria-disabled", "true");
    await undo.click();
    await expect(cell).toHaveValue("91");
  });
  await verify(`${who}: Redo makes the cell edit again`, async () => {
    await expect(redo).not.toHaveAttribute("aria-disabled", "true");
    await redo.click();
    await expect(cell).toHaveValue("77");
  });
  await views.locator('[data-chart-view="source"]').click();
  await verify(`${who}: the Source view shows the author's comment`, () =>
    expect(editor).toContainText("Kept by the chart edit walk", {
      timeout: 30000,
    }),
  );
  await views.locator('[data-chart-view="chart"]').click();

  // Done saves.
  await toggle.click();
  await verify(`${who}: Done closes the editor and draws the sheet`, () =>
    expect(view.locator('[data-part="chart-subheader"]')).toHaveText(
      NEW_SUBHEADER,
      { timeout: 60000 },
    ),
  );
  let saved = null;
  await verify(`${who}: the head revision holds both edits`, async () => {
    await expect
      .poll(
        async () => {
          const head = await api(author, "GET", `/api/v1/documents/${chartId}`);
          if (head.body?.headRevisionId === firstRevision) return null;
          const revision = await api(
            author,
            "GET",
            `/api/v1/documents/${chartId}/revisions/${head.body?.headRevisionId}`,
          );
          saved = revision.body?.yaml ?? null;
          return (
            typeof saved === "string" &&
            saved.includes(`text: ${NEW_SUBHEADER}`) &&
            saved.includes(EDITED_ROW)
          );
        },
        { timeout: 30000 },
      )
      .toBe(true);
  });
  const was = typed.split("\n");
  const now = (saved ?? "").split("\n");
  check(
    `${who}: the saved text keeps the comment and changes only the two lines edited`,
    now[0] === COMMENT &&
      now.length === was.length &&
      now.filter((line, index) => line !== was[index]).length === 2,
    now.filter((line, index) => line !== was[index]).join(" | "),
  );

  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(`${who}: after a reload the page draws the saved revision`, () =>
    expect(view.locator('[data-part="chart-subheader"]')).toHaveText(
      NEW_SUBHEADER,
      { timeout: 60000 },
    ),
  );
  await shot(author, "chart-edit-saved");

  // The reader.
  await reader.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  const readerView = reader.locator(
    '[data-slot="chart-asset-view"][data-state="ready"]',
  );
  await verify(`${readerWho}: the reader's page draws the saved chart`, () =>
    expect(readerView.locator('[data-part="chart-subheader"]')).toHaveText(
      NEW_SUBHEADER,
      { timeout: 60000 },
    ),
  );
  await verify(
    `${readerWho}: the page is view only and opens no editor`,
    async () => {
      await expect(reader.locator('[data-slot="view-only"]')).toBeVisible({
        timeout: 30000,
      });
      await expect(reader.locator('[data-part="chart-editor"]')).toHaveCount(0);
      await expect(
        reader.locator('[data-slot="chart-view-controls"]'),
      ).toHaveCount(0);
    },
  );
  const head = await api(reader, "GET", `/api/v1/documents/${chartId}`);
  const refused = await api(
    reader,
    "POST",
    `/api/v1/documents/${chartId}/revisions`,
    {
      expectedRevisionId: head.body?.headRevisionId,
      yaml: (saved ?? typed).replace(NEW_SUBHEADER, "A reader's change"),
      schemaVersion: "1",
      summary: "A reader's change.",
    },
    { "If-Match": head.etag },
  );
  const after = await api(author, "GET", `/api/v1/documents/${chartId}`);
  check(
    `${readerWho}: a revision the reader sends is refused (403 or 404) and the head stays`,
    [403, 404].includes(refused.status) &&
      after.body?.headRevisionId === head.body?.headRevisionId,
    `${refused.status} ${refused.body?.code ?? ""}`,
  );
  await shot(reader, "chart-edit-reader");
}
