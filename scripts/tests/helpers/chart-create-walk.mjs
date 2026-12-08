/**
 * DG-554, DG-555: creating a chart from the Create window.
 *
 * An author picks Chart among the types. The gallery shows the forms under the reader's questions,
 * the line chosen; a search finds a form by another name (bridge finds Waterfall), and Arrangement
 * offers the five arrangements (DG-562 adds two combined ones). The author chooses "Paste data" and
 * pastes a small table, which opens the group "Fits your data" with the fitting forms. The author
 * picks the combined arrangement "Two charts side by side" (DG-562),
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
import { CHART_STARTER_LABELS } from "../../../src/spec/chart-starters.mjs";
import { createWindow } from "./create-window.mjs";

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
  const window = createWindow(author);
  const create = await window.opened();
  await verify(`${who}: the Create window offers Chart as a type`, () =>
    expect(
      window.types.getByRole("radio", { name: "Chart", exact: true }),
    ).toBeVisible({ timeout: 30000 }),
  );
  await verify(`${who}: Chart is chosen`, () => window.type("chart"));
  const group = (id) => window.gallery.locator(`[data-group="${id}"]`);
  await verify(
    `${who}: the gallery shows the reader's questions and their forms, the line chosen`,
    async () => {
      await expect(group("change").getByRole("heading")).toBeVisible();
      await expect(
        group("change").locator('[data-tile="chart:line"]'),
      ).toHaveAttribute("aria-checked", "true");
      expect(
        await window.gallery.locator("[data-group]").count(),
      ).toBeGreaterThan(1);
    },
  );
  await verify(
    `${who}: Arrangement offers the five arrangements, combined ones included`,
    async () => {
      const menu = await window.openMenu("arrangement");
      expect(Object.keys(CHART_STARTER_LABELS)).toHaveLength(5);
      await expect(menu.locator("[data-option-label]")).toHaveText(
        Object.values(CHART_STARTER_LABELS),
      );
      await window.closeMenu("arrangement");
    },
  );
  await window.search("bridge");
  await verify(`${who}: searching "bridge" finds the waterfall`, () =>
    expect(window.tileOf("chart:waterfall")).toBeVisible(),
  );
  await window.search("");
  await window.cell("data", "Paste data");
  const rows = create.getByRole("textbox", {
    name: "Paste rows from a spreadsheet, first row as column names",
  });
  await rows.fill(PASTED);
  await rows.blur();
  await verify(
    `${who}: pasted data opens "Fits your data" with the line, and the sheet draws it`,
    async () => {
      await expect(group("fits").getByRole("heading")).toHaveText(
        "Fits your data",
      );
      await expect(
        group("fits").locator('[data-tile="chart:line"]'),
      ).toBeVisible();
      await expect(
        create.locator(
          '[data-slot="create-preview"] [data-part="chart-sheet"]',
        ),
      ).toContainText("Returns", { timeout: 30000 });
    },
  );
  // DG-562: a combined arrangement, two charts in one frame.
  await verify(`${who}: "Two charts side by side" is chosen`, () =>
    window.cell("arrangement", CHART_STARTER_LABELS["two-charts"]),
  );
  await shot(author, "chart-create-step");
  await window.name(title);
  await verify(`${who}: the empty folder is the destination`, () =>
    window.folder(folderName),
  );
  await window.create();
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
