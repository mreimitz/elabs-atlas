/**
 * DG-554, DG-555: creating a chart from the Create dialog.
 *
 * An author picks Chart in the Create dialog's kind toggle. The chart step opens in the same
 * dialog: the reader's questions beside the chosen question's form cards (a form not built yet
 * badged "Coming next"), a search that finds a form by another name (bridge finds Waterfall),
 * the five arrangements under Start from (DG-562 adds two combined ones), and a field for pasted
 * data. Pasting a small table
 * opens "Fits your data": the fitting cards carry the mark and the status line says why the
 * chosen form fits. The author picks the combined arrangement "Two charts side by side" (DG-562),
 * names the chart, chooses an empty Personal folder and creates it. The chart opens on its page
 * with the sheet drawn from the pasted data: its headline is the chart's name, and it draws two
 * charts. The server holds a chart of that name in that folder carrying the pasted
 * columns, and the drawn sheet is the same after a reload. The author then edits that same
 * chart: Edit opens it in the chart editor, the headline and one pasted figure are changed, Done
 * saves one revision that holds both, and after another reload the page draws it.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { loadChart } from "../../../src/spec/chart-source.mjs";

const SUBMIT = "Create chart and open";
/** A small table as a person pastes it from a spreadsheet: a date column and two series. */
const PASTED = [
  "Month,Orders,Returns",
  "2025-01,120,14",
  "2025-02,135,11",
  "2025-03,160,9",
].join("\n");

export async function runChartCreateWalk(
  origin,
  {
    admin: author,
    adminName: authorName,
    api,
    check,
    verify,
    shot,
    homeActions,
    personalRootId,
  },
) {
  const who = authorName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const rootId = await personalRootId(author);
  check(`Setup: ${who} reads the Personal root`, typeof rootId === "string");
  const folderName = `Chart create ${stamp}`;
  const folder = await api(author, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: folderName,
    accessMode: "inherited",
    grants: [],
  });
  check(
    `Setup: ${who} has an empty Personal folder`,
    folder.status === 201 && typeof folder.body?.id === "string",
    `${folder.status} ${folder.body?.code ?? ""}`,
  );
  const title = `Chart ${stamp}`;
  const band = await homeActions(author, origin, authorName);
  await band.getByRole("button", { name: "New asset", exact: true }).click();
  const create = author.getByRole("dialog", { name: "Create", exact: true });
  await expect(create).toBeVisible({ timeout: 30000 });
  const chartKind = create
    .getByRole("radiogroup", { name: "What are you making", exact: true })
    .getByRole("radio", { name: "Chart", exact: true });
  await verify(`${who}: the Create dialog offers Chart as a kind`, () =>
    expect(chartKind).toBeVisible({ timeout: 30000 }),
  );
  await chartKind.click();
  await verify(`${who}: Chart is chosen`, () =>
    expect(chartKind).toHaveAttribute("aria-checked", "true"),
  );
  const step = create.locator('[data-part="chart-create"]');
  await verify(
    `${who}: the chart step shows the reader's questions and their form cards`,
    async () => {
      await expect(step).toBeVisible({ timeout: 30000 });
      await expect(step.locator('[data-question="change"]')).toHaveAttribute(
        "aria-current",
        "true",
      );
      await expect(step.locator('[data-form="line"]')).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await expect(step.locator('[data-form="slope"]')).toContainText(
        "Coming next",
      );
    },
  );
  const STARTS = [
    "chart-only",
    "figures-above",
    "figures-and-note",
    "two-charts",
    "small-charts",
  ];
  await verify(
    `${who}: Start from offers the five arrangements, combined ones included`,
    async () => {
      for (const start of STARTS)
        await expect(create.locator(`[data-starter="${start}"]`)).toBeVisible();
    },
  );
  const search = step.locator("[data-form-search]");
  await search.fill("bridge");
  await verify(`${who}: searching "bridge" finds the waterfall`, () =>
    expect(step.locator('[data-form="waterfall"]')).toBeVisible(),
  );
  await search.fill("");
  await create
    .getByRole("textbox", { name: "Your data", exact: true })
    .fill(PASTED);
  await verify(
    `${who}: pasted data opens "Fits your data", marks the line and says why`,
    async () => {
      await expect(step.locator('[data-question="fits"]')).toHaveAttribute(
        "aria-current",
        "true",
      );
      await expect(
        step.locator('[data-form="line"] [data-slot="choice-card-mark"]'),
      ).toHaveText("Fits your data");
      await expect(
        step.locator('[data-part="chart-create-status"]'),
      ).toContainText("line fits");
    },
  );
  // DG-562: a combined arrangement, two charts in one frame.
  const twoCharts = create.locator('[data-starter="two-charts"]');
  await twoCharts.click();
  await verify(`${who}: "Two charts side by side" is chosen`, () =>
    expect(twoCharts).toHaveAttribute("aria-checked", "true"),
  );
  await shot(author, "chart-create-step");
  await create.getByRole("textbox", { name: /^Name/ }).fill(title);
  const picker = create.locator('[data-slot="folder-picker"]');
  await picker.click();
  await author
    .getByRole("tree")
    .getByRole("treeitem", { name: new RegExp(`^${folderName}`) })
    .first()
    .click();
  await verify(`${who}: the empty folder is the destination`, () =>
    expect(picker).toContainText(folderName, { timeout: 30000 }),
  );
  await create.getByRole("button", { name: SUBMIT }).click();
  await expect(create).toBeHidden({ timeout: 30000 });
  const page = author.locator('[data-slot="managed-document"]');
  await expect(page).toBeVisible({ timeout: 60000 });
  const id = await page.getAttribute("data-managed-document-id");
  const stored = await api(author, "GET", `/api/v1/documents/${id}`);
  check(
    `${who}: the server holds a chart named "${title}" in the empty folder`,
    stored.status === 200 &&
      stored.body?.kind === "chart" &&
      stored.body?.title === title &&
      stored.body?.folderId === folder.body.id,
    `${stored.status} ${JSON.stringify({
      kind: stored.body?.kind,
      title: stored.body?.title,
    })}`,
  );
  const head = await api(
    author,
    "GET",
    `/api/v1/documents/${id}/revisions/${stored.body?.headRevisionId}`,
  );
  const text = String(head.body?.yaml ?? "");
  check(
    `${who}: the stored chart carries the pasted columns and figures`,
    ["Orders", "Returns", "2025-03", "160"].every((part) =>
      text.includes(part),
    ),
    text.slice(0, 400),
  );
  check(
    `${who}: the stored chart holds the two chart parts of the arrangement`,
    (text.match(/kind: chart\b/g) ?? []).length === 2,
    text.slice(0, 1200),
  );
  const drawn = (when, headline = title) =>
    verify(
      `${who}: ${when} the chart's sheet is drawn with the headline "${headline}"`,
      async () => {
        const view = author.locator('[data-slot="chart-asset-view"]');
        await expect(view).toHaveAttribute("data-state", "ready", {
          timeout: 60000,
        });
        const sheet = view.locator('[data-part="chart-sheet"]');
        await expect(sheet).toBeVisible({ timeout: 60000 });
        await expect(sheet.locator('[data-part="chart-headline"]')).toHaveText(
          headline,
        );
        await expect(sheet.locator('[data-part="chart-plot"]')).toHaveCount(2);
      },
    );
  // DG-562 owner feedback: the source line is set apart from the chart's own text, smaller
  // than it and below a rule, so a reader sees where the chart ends.
  const footerApart = () =>
    verify(
      `${who}: the source line is set apart from the chart's own text`,
      async () => {
        const view = author.locator('[data-slot="chart-asset-view"]');
        // DG-562: the footer holds the source line, the byline, the download and the logo.
        const footer = view.locator('[data-part="chart-footer"]');
        await expect(footer.locator('[data-part="chart-source"]')).toBeVisible({
          timeout: 30000,
        });
        const look = await footer.evaluate((node) => {
          const own = getComputedStyle(node);
          const headline = node
            .closest('[data-part="chart-sheet"]')
            ?.querySelector('[data-part="chart-headline"]');
          return {
            size: parseFloat(own.fontSize),
            rule: parseFloat(own.borderTopWidth),
            headline: headline
              ? parseFloat(getComputedStyle(headline).fontSize)
              : 0,
          };
        });
        expect(look.rule).toBeGreaterThan(0);
        expect(look.size).toBeLessThan(look.headline);
        expect(look.size).toBeLessThanOrEqual(11);
      },
    );
  await drawn("after Create");
  await footerApart();
  await shot(author, "chart-create-sheet");
  await author.reload({ waitUntil: "domcontentloaded" });
  await drawn("after a reload");

  // DG-555: the chart just created, edited on its page.
  const headline = `Orders grew ${stamp}`;
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  await toggle.click();
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  await verify(`${who}: Edit opens the created chart in the editor`, () =>
    expect(editor.locator('[data-part="chart-headline"]')).toContainText(
      title,
      { timeout: 60000 },
    ),
  );
  await editor.locator('[data-thing="headline"]').click();
  await editor
    .locator('[data-part="chart-inspector"]')
    .getByLabel("Headline", { exact: true })
    .fill(headline);
  await author
    .locator('[data-slot="chart-view-controls"] [data-chart-view="data"]')
    .click();
  const cell = editor.locator('[data-cell="r2c1"]');
  await verify(`${who}: the Data view shows the pasted figure`, () =>
    expect(cell).toHaveValue("160", { timeout: 30000 }),
  );
  await cell.fill("175");
  await shot(author, "chart-create-edit");
  await toggle.click();
  await verify(
    `${who}: Done saves the created chart with both changes`,
    async () => {
      await expect
        .poll(
          async () => {
            const now = await api(author, "GET", `/api/v1/documents/${id}`);
            if (now.body?.headRevisionId === stored.body?.headRevisionId)
              return null;
            const revision = await api(
              author,
              "GET",
              `/api/v1/documents/${id}/revisions/${now.body?.headRevisionId}`,
            );
            const { chart } = loadChart(String(revision.body?.yaml ?? ""));
            return chart
              ? [chart.text.headline?.text, chart.data.rows[2][1]]
              : null;
          },
          { timeout: 30000 },
        )
        .toEqual([headline, 175]);
    },
  );
  await author.reload({ waitUntil: "domcontentloaded" });
  await drawn("after the edit and a reload", headline);
  await shot(author, "chart-create-edited");
}
