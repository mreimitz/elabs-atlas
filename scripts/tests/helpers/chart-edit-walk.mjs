/**
 * DG-555: editing a chart on its hosted page.
 *
 * An author saves a chart (the default starter, `chart-only`, under a comment of their own) in
 * a folder they share with a reader. On the chart's page Edit opens the chart editor in the
 * page's bar: views Chart, Data and Source in the middle, Undo, Redo and Done on the right. The
 * author changes the subheader in the inspector and one cell in the Data view; Undo takes the
 * cell back, Redo makes it again. Between the two (DG-563 part E), the headline's value menu
 * offers at most four headlines made from the data; taking one makes the sheet's headline read
 * as the menu showed it, and Undo takes it back. Done saves: the head revision holds both changes, keeps the
 * author's comment and changes no other row. After a reload the page draws the saved revision.
 * The reader opens the same chart: it is drawn, the page says it is view only, no editor opens,
 * and a revision the reader sends is refused.
 *
 * Data table (DG-554): the reader's bar offers Chart and Data. Data, chosen from the keyboard,
 * shows the saved numbers as a table without fields in place of the drawing; on a phone the table
 * fits the page and the options menu holds the same two choices.
 *
 * Settings (milestone 3): on a bar chart of the author's own, the Columns section's picker moves
 * the categories to another column, a column option (Group by) names a column through its
 * picker, and selecting a series, then the value axis, from the keyboard shows only that
 * thing's settings. Done saves one revision that holds the new encoding and the option, and
 * the sheet draws the new categories.
 *
 * Upload (DG-559 milestone 1): on a bar chart of the author's own, the Data view takes a CSV
 * file (a BOM, a title line, semicolons and decimal commas): the report names what was read
 * and what was skipped, the grid and the sheet show the new rows, and the columns named as
 * before keep their roles. A second file dropped on the table replaces the data again; one
 * Undo takes the drop back. Done saves one revision that holds the uploaded rows.
 *
 * Frame texts (DG-562 milestone 2): on a chart of the author's own, selecting the source line on
 * the chart opens its settings entry, whose switch turns it off; Escape clears the selection and
 * stays in the editor, and the source line's name in the "Hidden:" line opens the entry again.
 * The settings list switches the data download on, and the sheet draws the download link. Done
 * saves one revision with the source line off and the download on; after a reload the page
 * draws neither the source line nor the editor's line.
 *
 * Checks (DG-561 milestone 2): on a chart of the author's own without a headline and a source
 * line, the bar's entry counts two things to fix. Opened from the keyboard, the list has the focus
 * on its first result; Escape closes it, gives the focus back and stays in the editor. Choosing the
 * source check, from the Data view too, leads to the source line's field, and writing it takes one
 * off the count; the other check leads to the description for screen readers. Done saves one
 * revision that holds both texts and the author's comment. The reader's page has the description
 * for a screen reader, draws none of it, and has no entry to the checks.
 *
 * Arranging (DG-562 milestone 3): on a chart of the author's own, the plus at the end of the row
 * adds a key figure there. Dragging the divider snaps it to a half each and one Undo takes the
 * whole drag back; Escape during a drag changes nothing. Dragging the figure's handle shows the
 * line above the chart and dropping moves it there; from the keyboard the arrow keys and Enter
 * move it back. The lower edge is dragged to tall. Done saves one revision that holds the
 * arrangement and keeps the author's comment on the chart part; after a reload the page draws
 * it without any of the controls.
 *
 * Linked parts (DG-562 milestone 4): a chart of lines, columns and a key figure has one colour key
 * over its parts. Pointing at the lines marks the same month in the columns and shows the figure
 * as it stood there, pointing at a column does the same the other way, and leaving brings the
 * figure back. A key entry highlights its series in every part and a second press ends it. In the
 * editor a new key figure shows the latest value of the next series; its value and series are
 * changed in the inspector. Done saves both, and after a reload the page draws the figure.
 *
 * Step focus (DG-562 milestone 6): on the same chart a step added in the editor puts the new figure
 * in focus, which dims the other parts; "Whole chart" dims none, and the step brings the focus back.
 * Done saves the focus with the step, and the page, which shows the whole chart, dims nothing.
 *
 * Walkthrough (DG-558): Play in the step line shows the step as a reader gets it, without the
 * editing controls, and Escape goes back to editing, not out of it. On the page "Walk through" dims
 * the parts as the step says, and ending it by key gives the whole chart back.
 *
 * Unfinished source: on a chart of the author's own, a line the chart format refuses is typed in
 * the Source view. The page holds it as unsaved: reloading would ask, Done asks before it is
 * dropped, and Keep editing keeps it. Nothing is saved until the line is put right; Done then
 * saves it. A second refused line is given up with Discard changes, and the page draws the
 * saved chart.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { partRows } from "../../../src/spec/chart-schema.mjs";
import { loadChart } from "../../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../../src/spec/chart-starters.mjs";

/** The comment above the chart part, which moves and stays with it. */
const PART_COMMENT = "  # The main chart, kept by the chart arrange walk.";
const SUBHEADER = "Share of orders delivered on time, by region and month.";
// No colon: the subheader stays a plain YAML scalar.
const NEW_SUBHEADER = "Orders delivered on time, edited in the chart editor.";
const COMMENT = "# Kept by the chart edit walk.";
/** The first row of the starter, and the same row after the edit. */
const FIRST_ROW = "    - [2026-01, North, 91]";
const EDITED_ROW = "    - [2026-01, North, 77]";
const SETTINGS_COMMENT = "# Kept by the chart settings walk.";
/** Names and codes are unique per row, so either draws one bar per row. */
const SETTINGS_CHART = `${SETTINGS_COMMENT}
chart: 1
title: Costs and gains
form: bars
data:
  columns:
    - { key: name, label: Name, type: text }
    - { key: code, label: Code, type: text }
    - { key: region, label: Region, type: text }
    - { key: cost, label: Cost, type: number }
    - { key: gain, label: Gain, type: number }
  rows:
    - [Alder, AL-1, North, 3, 5]
    - [Birch, BI-2, North, 4, 2]
    - [Cedar, CE-3, South, 6, 7]
    - [Dogwood, DO-4, South, 5, 4]
encoding:
  x: name
  y: [cost, gain]
parts:
  - { id: chart, kind: chart, width: full }
`;

/** Three series in a line part, a column part and a key figure, which share their colours. */
const LINKED_CHART = `chart: 1
title: Orders by channel
form: line
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: web, label: Web, type: number, unit: k }
    - { key: shop, label: Shop, type: number, unit: k }
    - { key: phone, label: Phone, type: number, unit: k }
  rows:
    - [2026-01, 10, 30, 5]
    - [2026-02, 14, 28, 7]
    - [2026-03, 22, 25, 8]
    - [2026-04, 20, 24, 6]
    - [2026-05, 26, 23, 9]
    - [2026-06, 31, 21, 4]
encoding:
  x: month
  y: [web, shop, phone]
parts:
  - { id: web-now, kind: figure, value: latest, series: web, width: quarter }
  - { id: lines, kind: chart, width: three-quarters }
  - { id: columns, kind: chart, form: columns, width: three-quarters }
`;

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

  // DG-563: the headline's value menu offers whole headlines made from the data. One replaces
  // the text and Undo takes it back, so the saved revision below changes only the two lines.
  // Escape ends the subheader's selection first: its floating toolbar stands over the headline.
  // The headline is read as drawn before the click: the click opens it for typing, as authored,
  // with its placeholders, while the suggestion and Undo leave it drawn with the values.
  await author.keyboard.press("Escape");
  const sheetHeadline = editor.locator('[data-part="chart-headline"]');
  const headlineBefore = ((await sheetHeadline.textContent()) ?? "").trim();
  await editor.locator('[data-thing="headline"]').click();
  // The inspector shows the headline's field above the subheader's, each with its own button:
  // the first is the headline's, and only it offers suggested texts.
  const insertValue = editor
    .locator('[data-part="chart-inspector"] [data-insert-value]')
    .first();
  const suggestions = author.locator("[data-suggestion]");
  await verify(
    `${who}: the headline's menu offers headlines made from the data`,
    async () => {
      await expect(insertValue).toHaveAttribute(
        "aria-label",
        "Insert a value or a suggested text",
        { timeout: 30000 },
      );
      await insertValue.click();
      await expect(suggestions.first()).toBeVisible({ timeout: 30000 });
      const count = await suggestions.count();
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThanOrEqual(4);
    },
  );
  // The first suggestion that reads differently from the headline now, so the change shows.
  const offered = (await suggestions.allTextContents()).map((text) =>
    text.trim(),
  );
  const pick = offered.findIndex((text) => text !== headlineBefore);
  const reads = pick < 0 ? "" : offered[pick];
  await suggestions.nth(Math.max(pick, 0)).click();
  await verify(
    `${who}: a suggested headline replaces the text and reads as offered`,
    async () => {
      expect(reads).not.toBe("");
      expect(reads).not.toBe(headlineBefore);
      await expect(sheetHeadline).toHaveText(reads);
    },
  );
  await verify(`${who}: Undo takes the suggested headline back`, async () => {
    await expect(undo).not.toHaveAttribute("aria-disabled", "true");
    await undo.click();
    await expect(sheetHeadline).toHaveText(headlineBefore);
  });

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
      // Reading, the bar's views are Chart and Data; Source belongs to the editor.
      await expect(
        reader.locator('[data-slot="chart-view-controls"] [data-chart-view]'),
      ).toHaveText(["Chart", "Data"]);
    },
  );
  await runDataTable({ reader, readerWho, readerView, verify, shot });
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

  await runSettings(origin, { author, who, api, check, verify, shot, folder });
  await runPanels(origin, { author, who, api, check, verify, shot, folder });
  await runUpload(origin, { author, who, api, check, verify, shot, folder });
  await runFrameTexts(origin, {
    author,
    who,
    api,
    check,
    verify,
    shot,
    folder,
  });
  await runChecks(origin, {
    author,
    who,
    reader,
    readerWho,
    api,
    check,
    verify,
    shot,
    folder,
  });
  await runArranging(origin, {
    author,
    who,
    api,
    check,
    verify,
    shot,
    folder,
  });
  await runLinked(origin, { author, who, api, check, verify, shot, folder });
  await runUnfinishedSource(origin, {
    author,
    who,
    api,
    check,
    verify,
    shot,
    folder,
  });
}

/** DG-554: the reader switches to the chart's numbers, also on a phone, and back. */
async function runDataTable({ reader, readerWho, readerView, verify, shot }) {
  const controls = reader.locator('[data-slot="chart-view-controls"]');
  const table = readerView.locator('[data-part="chart-data-table"]');
  const sheet = readerView.locator('[data-part="chart-sheet"]');
  await verify(
    `${readerWho}: Data, chosen from the keyboard, shows the chart's numbers as a table`,
    async () => {
      await controls.locator('[data-chart-view="chart"]').focus();
      await reader.keyboard.press("ArrowRight");
      // The group moves the focus in a timer after the key, so Enter waits for it.
      await expect(controls.locator('[data-chart-view="data"]')).toBeFocused();
      await reader.keyboard.press("Enter");
      await expect(table).toBeVisible({ timeout: 30000 });
      await expect(sheet).toHaveCount(0);
      const first = table.locator("tbody tr").first();
      await expect(first.locator('th[scope="row"]')).toHaveText("Jan 2026");
      await expect(first.locator("td")).toHaveText(["North", "77"]);
      await expect(table.locator("input, textarea")).toHaveCount(0);
    },
  );
  await shot(reader, "chart-table-reader");
  const viewport = reader.viewportSize();
  await reader.setViewportSize({ width: 390, height: 844 });
  await verify(
    `${readerWho}: on a phone the table fits the page and the options menu leads back to the chart`,
    async () => {
      await expect(controls).toHaveCount(0);
      await expect(table).toBeVisible();
      expect(
        await readerView.evaluate(
          (node) => node.scrollWidth - node.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      const heights = await table
        .locator("tbody tr")
        .evaluateAll((rows) =>
          rows.map((row) => Math.round(row.getBoundingClientRect().height)),
        );
      // No date breaks over two lines, so every row is as tall as the first.
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(
        1,
      );
      await shot(reader, "chart-table-phone");
      await reader.locator('[data-slot="document-file-menu"]').click();
      await expect(
        reader.locator('[role="menuitemradio"][data-chart-view]'),
      ).toHaveText(["Chart", "Data"]);
      await reader
        .locator('[role="menuitemradio"][data-chart-view="chart"]')
        .click();
      await expect(sheet).toBeVisible({ timeout: 30000 });
      await expect(table).toHaveCount(0);
    },
  );
  if (viewport) await reader.setViewportSize(viewport);
}

/** Milestone 3: the encoding, a column option and a series' own settings, without text. */
async function runSettings(
  origin,
  { author, who, api, check, verify, shot, folder },
) {
  const created = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Chart settings ${randomUUID().slice(0, 8)}`,
    kind: "chart",
    yaml: SETTINGS_CHART,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a bar chart`,
    created.status === 201 && typeof created.body?.id === "string",
    `${created.status} ${created.body?.code ?? ""}`,
  );
  const chartId = created.body?.id;
  const firstRevision = created.body?.headRevisionId;
  await author.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  const view = author.locator(
    '[data-slot="chart-asset-view"][data-state="ready"]',
  );
  await verify(`${who}: the bar chart draws one bar per name`, () =>
    expect(view.locator('[data-part="chart-auto"]')).toContainText("Alder", {
      timeout: 60000,
    }),
  );
  await verify(
    `${who}: the bars lie, with numbers on the axis under them`,
    async () => {
      const axis = view.locator(
        '[data-part="chart-auto"] [data-slot="bar-value-axis"]',
      );
      await expect(axis).toContainText(/0.*[4-8]/, { timeout: 15000 });
    },
  );
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  await toggle.click();
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  const inspector = editor.locator('[data-part="chart-inspector"]');
  await verify(
    `${who}: with nothing selected the inspector shows the chart's columns`,
    async () => {
      await expect(inspector).toHaveAttribute("data-selection", "chart", {
        timeout: 60000,
      });
      await expect(inspector.locator('[data-section="Columns"]')).toBeVisible();
      await expect(inspector.locator('[data-encoding="x"]')).toContainText(
        "Name",
      );
    },
  );

  // The encoding, through the picker.
  await inspector.locator('[data-encoding="x"]').click();
  await author.locator('[role="option"][data-column="code"]').click();
  await verify(
    `${who}: picking Code for the categories redraws the bars`,
    async () => {
      await expect(inspector.locator('[data-encoding="x"]')).toContainText(
        "Code",
      );
      await expect(editor.locator('[data-part="chart-auto"]')).toContainText(
        "AL-1",
        { timeout: 30000 },
      );
    },
  );

  // A column option, through its picker.
  const groupBy = inspector.locator('[data-design="group-by"]');
  await verify(`${who}: the bar chart offers Group by as a column picker`, () =>
    expect(groupBy).toBeVisible({ timeout: 30000 }),
  );
  await groupBy.click();
  await author.locator('[role="option"][data-choice="region"]').click();
  await verify(`${who}: Group by shows the region column`, () =>
    expect(groupBy).toContainText("Region"),
  );

  // A series, from the keyboard: only its own settings.
  const seriesButton = editor.locator(
    '[data-part="chart-series-button"][data-series="cost"]',
  );
  await seriesButton.focus();
  await author.keyboard.press("Enter");
  await verify(
    `${who}: selecting the Cost series shows only that series' settings`,
    async () => {
      await expect(inspector).toHaveAttribute("data-selection", "series", {
        timeout: 30000,
      });
      await expect(inspector.getByLabel("Name", { exact: true })).toHaveValue(
        "Cost",
      );
      await expect(inspector.locator('[data-section="Columns"]')).toHaveCount(
        0,
      );
      await expect(inspector.locator('[data-design="group-by"]')).toHaveCount(
        0,
      );
      await expect(inspector.locator('[data-section="Texts"]')).toHaveCount(0);
    },
  );
  await shot(author, "chart-settings-series");

  // An axis, from the keyboard: only its own options.
  await editor
    .locator('[data-part="chart-axis-button"][data-axis="value"]')
    .focus();
  await author.keyboard.press("Enter");
  await verify(
    `${who}: selecting the value axis shows only that axis' options`,
    async () => {
      await expect(inspector).toHaveAttribute("data-selection", "axis", {
        timeout: 30000,
      });
      await expect(inspector.locator('[data-design="grid"]')).toBeVisible();
      await expect(
        inspector.getByLabel("Value axis title", { exact: true }),
      ).toBeVisible();
      await expect(inspector.locator('[data-design="group-by"]')).toHaveCount(
        0,
      );
      await expect(inspector.locator('[data-section="Columns"]')).toHaveCount(
        0,
      );
    },
  );

  // Done saves one revision with both settings.
  await toggle.click();
  let saved = null;
  await verify(
    `${who}: the head revision holds the new categories and the grouping`,
    async () => {
      await expect
        .poll(
          async () => {
            const head = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}`,
            );
            if (head.body?.headRevisionId === firstRevision) return null;
            const revision = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}/revisions/${head.body?.headRevisionId}`,
            );
            saved = revision.body?.yaml ?? null;
            if (typeof saved !== "string") return null;
            const { chart } = loadChart(saved);
            return (
              chart?.encoding?.x === "code" &&
              chart?.design?.groupBy === "region" &&
              saved.startsWith(SETTINGS_COMMENT)
            );
          },
          { timeout: 30000 },
        )
        .toBe(true);
    },
  );
  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(`${who}: after a reload the sheet draws the codes`, () =>
    expect(view.locator('[data-part="chart-auto"]')).toContainText("AL-1", {
      timeout: 60000,
    }),
  );
  await shot(author, "chart-settings-saved");
}

const PANELS_COMMENT = "# Kept by the chart panels walk.";
/** Three value columns: split by series, one becomes the grey baseline of the other two. */
const PANELS_CHART = SETTINGS_CHART.replace(SETTINGS_COMMENT, PANELS_COMMENT)
  .replace(
    "    - { key: gain, label: Gain, type: number }\n",
    "    - { key: gain, label: Gain, type: number }\n    - { key: tax, label: Tax, type: number }\n",
  )
  .replace("[Alder, AL-1, North, 3, 5]", "[Alder, AL-1, North, 3, 5, 1]")
  .replace("[Birch, BI-2, North, 4, 2]", "[Birch, BI-2, North, 4, 2, 2]")
  .replace("[Cedar, CE-3, South, 6, 7]", "[Cedar, CE-3, South, 6, 7, 3]")
  .replace("[Dogwood, DO-4, South, 5, 4]", "[Dogwood, DO-4, South, 5, 4, 2]")
  .replace("y: [cost, gain]", "y: [cost, gain, tax]");

/**
 * DG-563: small panels set in the inspector. "Each series" splits the bars into one panel per
 * series; under More, Cost becomes the grey baseline behind the other two, and a panel title
 * names each panel and its own largest value. Done saves all three in the chart's panels.
 */
async function runPanels(
  origin,
  { author, who, api, check, verify, shot, folder },
) {
  check(
    "Setup: the panels chart has three value columns",
    PANELS_CHART.includes("y: [cost, gain, tax]") &&
      PANELS_CHART.includes("[Cedar, CE-3, South, 6, 7, 3]"),
  );
  const created = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Chart panels ${randomUUID().slice(0, 8)}`,
    kind: "chart",
    yaml: PANELS_CHART,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a bar chart of three series`,
    created.status === 201 && typeof created.body?.id === "string",
    `${created.status} ${created.body?.code ?? ""}`,
  );
  const chartId = created.body?.id;
  const firstRevision = created.body?.headRevisionId;
  await author.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  await toggle.click();
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  const panelsSection = editor.locator(
    '[data-part="chart-inspector"] [data-section="Panels"]',
  );
  await verify(
    `${who}: the Panels section offers one small chart per series`,
    async () => {
      await expect(panelsSection.locator("[data-panels-by]")).toBeVisible({
        timeout: 60000,
      });
    },
  );
  await panelsSection.locator("[data-panels-by]").click();
  await author
    .getByRole("option", { name: "Each series", exact: true })
    .click();
  const panels = editor.locator('[data-part="chart-panel"]');
  await verify(`${who}: Each series draws three panels`, () =>
    expect(panels).toHaveCount(3, { timeout: 30000 }),
  );

  await panelsSection.locator("[data-more]").click();
  await panelsSection.locator("[data-panels-baseline]").click();
  await author.getByRole("option", { name: "Cost", exact: true }).click();
  await verify(
    `${who}: Cost as the baseline leaves two panels and is named once above them`,
    async () => {
      await expect(panels).toHaveCount(2, { timeout: 30000 });
      await expect(
        editor.locator('[data-part="chart-panels-baseline"]'),
      ).toContainText("Cost");
    },
  );

  await panelsSection
    .getByLabel("Panel title", { exact: true })
    .fill("{panel.name} peaks at {largest.value}");
  await verify(
    `${who}: each panel title names its panel and its own largest value`,
    async () => {
      await expect(
        editor.locator('[data-panel="gain"] [data-part="chart-panel-title"]'),
      ).toHaveText("Gain peaks at 7", { timeout: 30000 });
      await expect(
        editor.locator('[data-panel="tax"] [data-part="chart-panel-title"]'),
      ).toHaveText("Tax peaks at 3");
    },
  );
  await shot(author, "chart-panels-edited");

  await toggle.click();
  await verify(`${who}: the head revision holds the panels`, async () => {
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
          const saved = revision.body?.yaml ?? null;
          if (typeof saved !== "string") return null;
          const { chart } = loadChart(saved);
          return (
            chart?.panels?.by === null &&
            chart?.panels?.baseline === "cost" &&
            chart?.panels?.title === "{panel.name} peaks at {largest.value}" &&
            saved.startsWith(PANELS_COMMENT)
          );
        },
        { timeout: 30000 },
      )
      .toBe(true);
  });
}

const UPLOAD_COMMENT = "# Kept by the chart upload walk.";
const UPLOAD_CHART = SETTINGS_CHART.replace(SETTINGS_COMMENT, UPLOAD_COMMENT);
/** A BOM, a title line, an empty line, semicolons, decimal commas and an empty row. */
const UPLOAD_CSV =
  "\uFEFFCosts by tree\n\nName;Cost;Gain\nElm;6,5;7\nFir;4;2,25\n;;\n";

/**
 * DG-559: a CSV file uploaded, then a file dropped, into the Data view, and the use of each
 * column, its format, the chart's language and a computed column set there.
 */
async function runUpload(
  origin,
  { author, who, api, check, verify, shot, folder },
) {
  const created = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Chart upload ${randomUUID().slice(0, 8)}`,
    kind: "chart",
    yaml: UPLOAD_CHART,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a bar chart to upload into`,
    created.status === 201 && typeof created.body?.id === "string",
    `${created.status} ${created.body?.code ?? ""}`,
  );
  const chartId = created.body?.id;
  const firstRevision = created.body?.headRevisionId;
  await author.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  const view = author.locator(
    '[data-slot="chart-asset-view"][data-state="ready"]',
  );
  await verify(`${who}: the chart to upload into draws its rows`, () =>
    expect(view.locator('[data-part="chart-auto"]')).toContainText("Alder", {
      timeout: 60000,
    }),
  );
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  await toggle.click();
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  const views = author.locator('[data-slot="chart-view-controls"]');
  const undo = author.locator('[data-slot="chart-undo"]');
  await verify(`${who}: the editor opens for the upload`, () =>
    expect(editor).toBeVisible({ timeout: 60000 }),
  );
  await views.locator('[data-chart-view="data"]').click();
  await verify(`${who}: the Data view offers Upload file`, () =>
    expect(editor.locator('[data-data-action="upload"]')).toBeVisible({
      timeout: 30000,
    }),
  );
  await editor.locator('[data-part="chart-upload-input"]').setInputFiles({
    name: "costs.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(UPLOAD_CSV, "utf8"),
  });
  const report = editor.locator(
    '[data-part="chart-upload-report"][data-state="read"]',
  );
  await verify(
    `${who}: the upload report names what was read and what was skipped`,
    async () => {
      await expect(
        report.locator('[data-part="chart-upload-summary"]'),
      ).toHaveText("Read 2 rows and 3 columns from “costs.csv”.", {
        timeout: 30000,
      });
      const details = report.locator('[data-part="chart-upload-details"]');
      await expect(details).toContainText(
        "Semicolon separated, decimal comma.",
      );
      await expect(details).toContainText("The first row names the columns.");
      await expect(details).toContainText(
        "Skipped 1 line above the table that held a single value",
      );
      await expect(details).toContainText("Skipped 2 empty rows.");
    },
  );
  await verify(`${who}: the grid shows the uploaded rows`, async () => {
    await expect(editor.locator('[data-cell="r0c0"]')).toHaveValue("Elm");
    await expect(editor.locator('[data-cell="r0c1"]')).toHaveValue("6.5");
    await expect(editor.locator('[data-cell="r1c2"]')).toHaveValue("2.25");
    await expect(editor.locator('[data-cell="r2c0"]')).toHaveCount(0);
  });
  await shot(author, "chart-upload-report");

  // A second file, dropped on the table; one Undo takes it back.
  const transfer = await author.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(
      new File(["Name,Cost\nOak,9\n"], "drop.csv", { type: "text/csv" }),
    );
    return data;
  });
  await editor
    .locator('[data-part="chart-data-drop"]')
    .dispatchEvent("drop", { dataTransfer: transfer });
  await verify(
    `${who}: a file dropped on the table replaces the data`,
    async () => {
      await expect(
        report.locator('[data-part="chart-upload-summary"]'),
      ).toHaveText("Read 1 row and 2 columns from “drop.csv”.", {
        timeout: 30000,
      });
      await expect(editor.locator('[data-cell="r0c0"]')).toHaveValue("Oak");
    },
  );
  await verify(`${who}: one Undo takes the dropped file back`, async () => {
    await undo.click();
    await expect(editor.locator('[data-cell="r0c0"]')).toHaveValue("Elm");
    // The report goes with the upload it was about.
    await expect(
      editor.locator('[data-part="chart-upload-report"]'),
    ).toHaveCount(0);
  });
  // DG-559: a large table shows a page of its rows; a new row's page is shown.
  await editor.locator('[data-part="chart-upload-input"]').setInputFiles({
    name: "large.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `Name,Cost\n${Array.from({ length: 600 }, (_, at) => `Site ${at + 1},${(at % 9) + 1}`).join("\n")}\n`,
      "utf8",
    ),
  });
  await verify(
    `${who}: a table of 600 rows is shown in pages, and a new row's page is shown`,
    async () => {
      const pager = editor.locator('[data-part="chart-row-pager"]');
      await expect(pager).toContainText("1 to 500", { timeout: 30000 });
      await expect(pager).toContainText("of 600");
      await expect(editor.locator('[data-cell="r500c0"]')).toHaveCount(0);
      await pager.locator('[data-row-go="next"]').click();
      await expect(editor.locator('[data-cell="r500c0"]')).toHaveValue(
        "Site 501",
      );
      await expect(editor.locator('[data-cell="r0c0"]')).toHaveCount(0);
      await expect(editor.locator('[data-cell="r500c0"]')).toBeInViewport();
      // The bar ends where the scrolling box ends: no row shows under it.
      await expect
        .poll(() =>
          pager.evaluate((bar) => {
            let box = bar.parentElement;
            while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY))
              box = box.parentElement;
            return Math.round(
              box.getBoundingClientRect().bottom -
                bar.getBoundingClientRect().bottom,
            );
          }),
        )
        .toBe(0);
      await shot(author, "chart-data-pages");
      await pager.locator('[data-row-go="previous"]').click();
      await editor.locator('[data-data-action="add-row"]').click();
      await expect(editor.locator('[data-cell="r600c0"]')).toHaveCount(1);
      await undo.click();
      await undo.click();
      await expect(editor.locator('[data-cell="r0c0"]')).toHaveValue("Elm");
      await expect(pager).toHaveCount(0);
    },
  );
  // DG-559: what the chart uses each column for, set in the column's head.
  const role = (at) => editor.locator(`[data-column-role="${at}"]`);
  const pick = async (at, choice) => {
    await role(at).click();
    await author.locator(`[data-role-choice="${choice}"]`).click();
    // The menu fades out; two menus at once would both answer for a choice.
    await expect(author.locator("[data-role-choice]")).toHaveCount(0);
  };
  await verify(`${who}: each column's head says its use`, async () => {
    await expect(role(0)).toHaveText("Categories");
    await expect(role(1)).toHaveText("Values");
    await expect(role(2)).toHaveText("Values");
  });
  await verify(
    `${who}: a value column is taken out, and the last one cannot be`,
    async () => {
      await pick(2, "y");
      await expect(role(2)).toHaveText("Not drawn");
      await role(1).click();
      await expect(author.locator('[data-role-choice="y"]')).toBeDisabled();
      await shot(author, "chart-column-use");
      await author.keyboard.press("Escape");
      await expect(author.locator("[data-role-choice]")).toHaveCount(0);
    },
  );
  await verify(
    `${who}: the column is drawn again, and the categories also set the colour`,
    async () => {
      await pick(2, "y");
      await expect(role(2)).toHaveText("Values");
      await pick(0, "colour-by");
      await expect(role(0)).toHaveText("Categories, Colour");
    },
  );
  // DG-559: how a column is written, set in its head, and the chart's language above the table.
  const format = editor.locator('[data-column-format="1"]');
  const choose = async (trigger, choice) => {
    await trigger.click();
    await choice.click();
    await expect(author.locator('[role="listbox"]')).toHaveCount(0);
  };
  await verify(
    `${who}: a column's head shows a value as the chart writes it`,
    async () => {
      await expect(format).toHaveText("6.5");
      await expect(editor.locator('[data-column-format="0"]')).toHaveCount(0);
    },
  );
  await verify(
    `${who}: a number style, its decimals and a unit are set for the column`,
    async () => {
      await format.click();
      const menu = author.locator('[data-part="chart-column-format"]');
      await choose(
        menu.locator("[data-format-style]"),
        author.locator('[data-format-choice="grouped"]'),
      );
      await choose(
        menu.locator("[data-format-decimals]"),
        author.getByRole("option", { name: "2", exact: true }),
      );
      await menu.getByLabel("Unit").fill("EUR");
      await menu.getByLabel("Unit").press("Tab");
      await expect(format).toHaveText("6.50 EUR");
      await shot(author, "chart-column-format");
      await author.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    },
  );
  await verify(
    `${who}: the chart's language changes the decimal mark, not the cells`,
    async () => {
      await choose(
        editor.locator("[data-chart-language]"),
        author.getByRole("option", { name: "German", exact: true }),
      );
      await expect(format).toHaveText("6,50 EUR");
      await expect(editor.locator('[data-cell="r0c1"]')).toHaveValue("6.5");
      await shot(author, "chart-language");
    },
  );
  // DG-559: a column worked out from the others, written with their labels. DG-596 M3: in the
  // formula language (labels in braces), in the formula editor (Monaco: typed, not filled).
  await editor.locator('[data-data-action="add-column"]').click();
  const formula = author.locator('[data-part="chart-column-formula"]');
  const formulaField = formula.locator("[data-formula-field]");
  // Monaco's own input surface; the <textarea> beside it is read-only.
  const formulaInput = formulaField.locator(".native-edit-context").first();
  const typeFormula = async (text) => {
    await formulaInput.focus();
    await author.keyboard.press("ControlOrMeta+a");
    await author.keyboard.press("Backspace");
    // Inserted as one piece: typed key by key, Monaco would close each brace itself.
    await author.keyboard.insertText(text);
  };
  await verify(
    `${who}: the type Formula opens the formula, and a wrong one is refused in words`,
    async () => {
      await choose(
        editor.locator('[data-column-type="3"]'),
        author.getByRole("option", { name: "Formula", exact: true }),
      );
      await expect(formulaInput).toBeFocused({ timeout: 15000 });
      await typeFormula("{Profit} * 2");
      await author.keyboard.press("Enter");
      await expect(
        formulaField.locator('[data-slot="formula-problem"]'),
      ).toContainText("Nothing here is called {Profit}.");
      await shot(author, "chart-formula-refused");
    },
  );
  await verify(
    `${who}: the formula fills its column, and a cell without a result says why`,
    async () => {
      await typeFormula("{Cost} / ({Gain} - 7)");
      await author.keyboard.press("Enter");
      await expect(formula).toHaveCount(0);
      await expect(editor.locator('[data-column-formula="3"]')).toHaveText(
        "{Cost} / ({Gain} - 7)",
      );
      await expect(editor.locator('[data-cell="r0c3"]')).toHaveText(
        "Division by 0",
      );
      await expect(editor.locator('[data-cell="r1c3"]')).toHaveText(
        "-0.842105263157895",
      );
      await expect(editor.locator('input[data-cell="r1c3"]')).toHaveCount(0);
      await shot(author, "chart-formula");
    },
  );
  await verify(
    `${who}: the results follow a changed cell, and leaving the formula applies it`,
    async () => {
      const cell = editor.locator('[data-cell="r0c2"]');
      await cell.fill("8");
      await cell.press("Enter");
      await expect(editor.locator('[data-cell="r0c3"]')).toHaveText("6.5");
      await cell.fill("7");
      await cell.press("Enter");
      await expect(editor.locator('[data-cell="r0c3"]')).toHaveText(
        "Division by 0",
      );
      await editor.locator('[data-column-formula="3"]').click();
      await typeFormula("{Gain} - {Cost}");
      await editor.locator('[data-cell="r0c0"]').click();
      await expect(formula).toHaveCount(0);
      await expect(editor.locator('[data-cell="r0c3"]')).toHaveText("0.5");
      await expect(editor.locator('[data-cell="r1c3"]')).toHaveText("-1.75");
    },
  );
  // DG-596 scenario 12 of the formula prototype: a running total, tried on a chosen row. The
  // formula is tried only (Escape leaves the column as it was), so the saved chart is unchanged.
  await verify(
    `${who}: a running total is tried on the row the author chooses, named by its words`,
    async () => {
      await editor.locator('[data-column-formula="3"]').click();
      await expect(formulaInput).toBeFocused({ timeout: 15000 });
      await typeFormula("RUNNING({Cost})");
      const tried = formulaField.locator('[data-slot="formula-value"]');
      // The first row is tried to begin with: Cost 6.5, written in the chart's German.
      await expect(tried).toContainText("Elm: 6,5");
      // The second row, chosen by its number: 6.5 + 4 = 10.5.
      await editor.locator('[data-sample-row="1"]').click();
      await expect(tried).toContainText("Fir: 10,5");
      await shot(author, "chart-formula-running-total");
      // Escape closes the card without applying; a list that is open takes the first one.
      await expect(async () => {
        if ((await formula.count()) > 0) await author.keyboard.press("Escape");
        await expect(formula).toHaveCount(0, { timeout: 1000 });
      }).toPass({ timeout: 15000 });
      await expect(editor.locator('[data-column-formula="3"]')).toHaveText(
        "{Gain} - {Cost}",
      );
      await expect(editor.locator('[data-cell="r1c3"]')).toHaveText("-1.75");
    },
  );
  await views.locator('[data-chart-view="chart"]').click();
  await verify(`${who}: the sheet redraws with the uploaded rows`, async () => {
    const sheet = editor.locator('[data-part="chart-auto"]');
    await expect(sheet).toContainText("Elm", { timeout: 30000 });
    await expect(sheet).not.toContainText("Alder");
  });
  await verify(
    `${who}: pointing at a bar writes its value in the column's format and the language`,
    async () => {
      const box = await editor
        .locator('[data-part="chart-auto"] svg')
        .first()
        .boundingBox();
      const tooltip = author.locator('[data-slot="chart-tooltip-box"]');
      // Elm is the first of two, from the left or from the top.
      await expect(async () => {
        await author.mouse.move(box.x + box.width / 3, box.y + box.height / 3);
        await author.mouse.move(
          box.x + box.width / 3 + 4,
          box.y + box.height / 3 + 4,
        );
        await expect(tooltip).toContainText("6,50 EUR", { timeout: 1000 });
      }).toPass({ timeout: 15000 });
      // Only Cost has the unit; Gain is written without it.
      await expect(tooltip).toContainText("7,00");
      await expect(tooltip).not.toContainText("7,00 EUR");
      await shot(author, "chart-formatted-sheet");
      await author.mouse.move(2, 2);
    },
  );

  // Done saves one revision with the uploaded rows and the roles kept.
  await toggle.click();
  await verify(
    `${who}: the head revision holds the uploaded rows, the roles, the format, the language and the formula`,
    async () => {
      await expect
        .poll(
          async () => {
            const head = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}`,
            );
            if (head.body?.headRevisionId === firstRevision) return null;
            const revision = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}/revisions/${head.body?.headRevisionId}`,
            );
            const saved = revision.body?.yaml;
            if (typeof saved !== "string") return null;
            const { chart } = loadChart(saved);
            return (
              JSON.stringify(chart?.data?.rows) ===
                JSON.stringify([
                  ["Elm", 6.5, 7, 0.5],
                  ["Fir", 4, 2.25, -1.75],
                ]) &&
              chart?.data?.columns?.[3]?.formula === "{gain} - {cost}" &&
              !saved.includes("-1.75") &&
              chart?.encoding?.x === "name" &&
              chart?.encoding?.y?.join() === "cost,gain" &&
              chart?.design?.colorBy?.key === "name" &&
              chart?.language === "de" &&
              JSON.stringify(chart?.data?.columns?.[1]?.format) ===
                JSON.stringify({ style: "grouped", decimals: 2 }) &&
              chart?.data?.columns?.[1]?.unit === "EUR" &&
              saved.startsWith(UPLOAD_COMMENT)
            );
          },
          { timeout: 30000 },
        )
        .toBe(true);
    },
  );
  await shot(author, "chart-upload-saved");
}

/**
 * DG-562 milestone 2: a frame text selected on the chart and switched off in its entry, opened
 * again from the "Hidden:" line and switched on; another switched on in the settings list.
 */
async function runFrameTexts(
  origin,
  { author, who, api, check, verify, shot, folder },
) {
  const created = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Chart frame ${randomUUID().slice(0, 8)}`,
    kind: "chart",
    yaml: CHART_STARTERS["chart-only"],
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a chart for its frame texts`,
    created.status === 201 && typeof created.body?.id === "string",
    `${created.status} ${created.body?.code ?? ""}`,
  );
  const chartId = created.body?.id;
  const firstRevision = created.body?.headRevisionId;
  await author.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  const view = author.locator(
    '[data-slot="chart-asset-view"][data-state="ready"]',
  );
  await verify(`${who}: the chart draws its source line`, () =>
    expect(view.locator('[data-part="chart-source"]')).toBeVisible({
      timeout: 60000,
    }),
  );
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  await toggle.click();
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  const inspector = editor.locator('[data-part="chart-inspector"]');
  const texts = inspector.locator('[data-section="Texts"]');
  await verify(
    `${who}: the settings list switches all seven frame texts`,
    async () => {
      await expect(inspector).toHaveAttribute("data-selection", "chart", {
        timeout: 60000,
      });
      await expect(texts.getByRole("switch")).toHaveCount(7);
      await expect(
        texts.getByRole("switch", { name: "Source line", exact: true }),
      ).toBeChecked();
    },
  );

  // Selecting the source on the chart opens its settings entry, whose switch turns it off
  // (one entry per action: there is no switch on the chart itself).
  // A click on the workspace beside the sheet selects nothing again.
  const stage = editor.locator("[data-chart-stage]");
  const showSource = inspector.getByRole("switch", {
    name: "Show the source line",
    exact: true,
  });
  await editor.locator('[data-thing="source"]').click();
  await verify(
    `${who}: selecting the source line opens its entry with its switch`,
    async () => {
      await expect(inspector).toHaveAttribute("data-selection", "source");
      await expect(showSource).toBeChecked();
      await expect(editor.locator("[data-hide-text]")).toHaveCount(0);
    },
  );
  await showSource.click();
  await verify(
    `${who}: switched off, the source line leaves the chart and the Hidden line names it`,
    async () => {
      await expect(editor.locator('[data-part="chart-source"]')).toHaveCount(0);
      await expect(editor.locator('[data-hidden-text="source"]')).toBeVisible();
      await expect(showSource).not.toBeChecked();
    },
  );

  // Its name in the Hidden line selects it again: the entry opens and switches it back on.
  await author.keyboard.press("Escape");
  await verify(
    `${who}: Escape clears the selection and stays in the editor`,
    () => expect(inspector).toHaveAttribute("data-selection", "chart"),
  );
  await editor.locator('[data-hidden-text="source"]').click();
  await verify(
    `${who}: "Hidden: Source line" opens the source line's entry, switched off`,
    async () => {
      await expect(inspector).toHaveAttribute("data-selection", "source");
      await expect(showSource).not.toBeChecked();
      await expect(
        editor.locator('[data-hidden-text="source"]'),
      ).toHaveAttribute("aria-pressed", "true");
    },
  );
  await showSource.click();
  await verify(
    `${who}: switched on in its entry, the source line is drawn again`,
    async () => {
      await expect(editor.locator('[data-part="chart-source"]')).toBeVisible();
      // The Hidden line still names the data download and the logo, which start off.
      await expect(editor.locator('[data-hidden-text="source"]')).toHaveCount(
        0,
      );
      await expect(showSource).toBeChecked();
    },
  );
  // Off once more, to see a hidden text saved.
  await showSource.click();
  await expect(editor.locator('[data-part="chart-source"]')).toHaveCount(0);
  await stage.click({ position: { x: 4, y: 4 } });
  await expect(inspector).toHaveAttribute("data-selection", "chart");

  // On, in the settings list.
  await texts
    .getByRole("switch", { name: "Data download", exact: true })
    .click();
  await verify(`${who}: switching the data download on draws its link`, () =>
    expect(editor.locator('[data-part="chart-download"]')).toBeVisible(),
  );
  await shot(author, "chart-frame-texts");

  await toggle.click();
  await verify(
    `${who}: the head revision has the source line off and the download on`,
    async () => {
      await expect
        .poll(
          async () => {
            const head = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}`,
            );
            if (head.body?.headRevisionId === firstRevision) return null;
            const revision = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}/revisions/${head.body?.headRevisionId}`,
            );
            const { chart } = loadChart(String(revision.body?.yaml ?? ""));
            return (
              chart?.text?.source?.show === false &&
              chart?.text?.download?.show === true
            );
          },
          { timeout: 30000 },
        )
        .toBe(true);
    },
  );
  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(
    `${who}: after a reload the chart draws the download, no source line and no Hidden line`,
    async () => {
      const link = view.locator('[data-part="chart-download"]');
      await expect(link).toBeVisible({ timeout: 60000 });
      await expect(link).toHaveAttribute("href", /^data:text\/csv/);
      await expect(view.locator('[data-part="chart-source"]')).toHaveCount(0);
      await expect(
        view.locator('[data-part="chart-hidden-texts"]'),
      ).toHaveCount(0);
    },
  );
}

const CHECKS_COMMENT = "# Kept by the chart checks walk.";
const CHECKS_DESCRIPTION = "Cedar costs the most, twice as much as Alder.";
const CHECKS_SOURCE = "Sample data of the chart checks walk";
/** Valid, one series, few short names: only its missing texts are found. */
const CHECKS_CHART = `${CHECKS_COMMENT}
chart: 1
title: Costs by tree
form: bars
data:
  columns:
    - { key: name, label: Name, type: text }
    - { key: cost, label: Cost, type: number }
  rows:
    - [Alder, 3]
    - [Birch, 4]
    - [Cedar, 6]
encoding:
  x: name
  y: cost
parts:
  - { id: chart, kind: chart, width: full }
`;

/**
 * DG-561 milestone 2: the checks counted in the bar, listed in the inspector's place, each result
 * followed to its fix; nothing of them on the reader's page.
 */
async function runChecks(
  origin,
  { author, who, reader, readerWho, api, check, verify, shot, folder },
) {
  const created = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Chart checks ${randomUUID().slice(0, 8)}`,
    kind: "chart",
    yaml: CHECKS_CHART,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a chart without a headline and a source line`,
    created.status === 201 && typeof created.body?.id === "string",
    `${created.status} ${created.body?.code ?? ""}`,
  );
  const chartId = created.body?.id;
  const firstRevision = created.body?.headRevisionId;
  await author.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  const entry = author.locator('button[data-slot="chart-checks"]');
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  await verify(
    `${who}: the chart's page has no checks before Edit`,
    async () => {
      await expect(toggle).toBeVisible({ timeout: 60000 });
      await expect(entry).toHaveCount(0);
    },
  );
  await toggle.click();
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  const list = editor.locator('[data-part="chart-checks"]');
  const results = list.locator("[data-check]");
  await verify(`${who}: the bar names the number of things to fix`, () =>
    expect(entry).toHaveAccessibleName("Checks: 2 to fix", { timeout: 60000 }),
  );

  // The keyboard opens the list, and Escape closes it without ending Edit.
  await entry.focus();
  await author.keyboard.press("Enter");
  await verify(
    `${who}: the list names the source line and the screen-reader text, the focus on the first`,
    async () => {
      await expect(results).toHaveCount(2);
      await expect(results.nth(0)).toHaveAttribute(
        "data-check",
        "source-missing",
      );
      await expect(results.nth(1)).toHaveAttribute(
        "data-check",
        "screen-reader-description",
      );
      await expect(results.nth(0)).toBeFocused();
    },
  );
  await shot(author, "chart-checks-list");
  await author.keyboard.press("Escape");
  await verify(
    `${who}: Escape closes the list, gives the focus back and stays in the editor`,
    async () => {
      await expect(list).toHaveCount(0);
      await expect(entry).toBeFocused();
      await expect(editor).toBeVisible();
    },
  );

  // From the Data view the entry opens the list on the Chart view.
  await author.locator('[data-chart-view="data"]').click();
  await expect(editor).toHaveAttribute("data-view", "data");
  await entry.click();
  await expect(editor).toHaveAttribute("data-view", "chart");
  await list.locator('[data-check="source-missing"]').click();
  const inspector = editor.locator('[data-part="chart-inspector"]');
  const sourceField = inspector.locator(
    '[data-setting="Source line"] textarea',
  );
  await verify(
    `${who}: choosing the source check leads to the source line's field`,
    async () => {
      await expect(inspector).toHaveAttribute("data-selection", "source");
      await expect(sourceField).toBeFocused();
    },
  );
  await sourceField.fill(CHECKS_SOURCE);
  await verify(`${who}: with a source line one thing is left to fix`, () =>
    expect(entry).toHaveAccessibleName("Checks: 1 to fix"),
  );

  await entry.click();
  await list.locator('[data-check="screen-reader-description"]').click();
  const description = inspector.locator(
    '[data-section="Screen readers"] textarea',
  );
  await verify(
    `${who}: choosing the other leads to the description for screen readers`,
    () => expect(description).toBeFocused(),
  );
  await description.fill(CHECKS_DESCRIPTION);
  await verify(
    `${who}: with a description nothing is left to fix`,
    async () => {
      await expect(entry).toHaveAccessibleName("Checks: nothing to fix");
      await entry.click();
      await expect(list.locator("[data-checks-clear]")).toBeVisible();
    },
  );

  await toggle.click();
  await verify(
    `${who}: the head revision holds both texts and the comment`,
    async () => {
      await expect
        .poll(
          async () => {
            const head = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}`,
            );
            if (head.body?.headRevisionId === firstRevision) return null;
            const revision = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}/revisions/${head.body?.headRevisionId}`,
            );
            const saved = String(revision.body?.yaml ?? "");
            const { chart } = loadChart(saved);
            return (
              chart?.text?.description?.text === CHECKS_DESCRIPTION &&
              chart?.text?.source?.text === CHECKS_SOURCE &&
              saved.startsWith(CHECKS_COMMENT)
            );
          },
          { timeout: 30000 },
        )
        .toBe(true);
    },
  );

  await reader.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  await verify(
    `${readerWho}: the page has the description for a screen reader only, and no checks`,
    async () => {
      const text = reader.locator('[data-part="chart-description"]');
      await expect(text).toHaveText(CHECKS_DESCRIPTION, { timeout: 60000 });
      const box = await text.boundingBox();
      expect(box === null || box.width <= 1).toBe(true);
      await expect(reader.locator('[data-slot="chart-checks"]')).toHaveCount(0);
      await expect(reader.locator('[data-part="chart-checks"]')).toHaveCount(0);
    },
  );
}

/**
 * DG-562 milestone 3: the parts arranged on the chart with a real pointer (plus, divider, handle
 * and the edge of a row), one Undo per drag, Escape, and the move repeated from the keyboard.
 */
async function runArranging(
  origin,
  { author, who, api, check, verify, shot, folder },
) {
  const chartPart = "  - { id: chart, kind: chart, width: full }";
  const created = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Chart arrange ${randomUUID().slice(0, 8)}`,
    kind: "chart",
    yaml: CHART_STARTERS["chart-only"].replace(
      chartPart,
      `${PART_COMMENT}\n${chartPart}`,
    ),
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a chart to arrange`,
    created.status === 201 && typeof created.body?.id === "string",
    `${created.status} ${created.body?.code ?? ""}`,
  );
  const chartId = created.body?.id;
  const firstRevision = created.body?.headRevisionId;
  // Wide enough for the sheet at its full width beside the sidebar and the inspector.
  const viewport = author.viewportSize();
  await author.setViewportSize({ width: 1680, height: 1000 });
  await author.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  const view = author.locator(
    '[data-slot="chart-asset-view"][data-state="ready"]',
  );
  const controls =
    "[data-arrange-add], [data-arrange-move], [data-arrange-split], [data-arrange-height]";
  await verify(`${who}: a chart that is read has no controls`, async () => {
    await expect(view.locator('[data-part-id="chart"]')).toBeVisible({
      timeout: 60000,
    });
    await expect(view.locator(controls)).toHaveCount(0);
  });
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  await toggle.click();
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  const undo = author.locator('[data-slot="chart-undo"]');
  const inspector = editor.locator('[data-part="chart-inspector"]');
  const chart = editor.locator('[data-part-id="chart"]');
  const figure = editor.locator('[data-part-id="figure"]');
  const divider = editor.locator('[data-arrange-split="chart"]');
  const handle = editor.locator('[data-arrange-move="figure"]');
  const edge = editor.locator('[data-arrange-height="1"]');
  const line = editor.locator("[data-arrange-line]");
  const middle = async (locator) => {
    const box = await locator.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  /** Presses on `locator` and moves the pointer to `to`, without letting go. */
  const pull = async (locator, to) => {
    const from = await middle(locator);
    await author.mouse.move(from.x, from.y);
    await author.mouse.down();
    await author.mouse.move(to.x ?? from.x, to.y ?? from.y, { steps: 12 });
  };

  // The plus at the end of the row.
  await verify(
    `${who}: the chart has a plus at the end of its row`,
    async () => {
      await expect(chart).toBeVisible({ timeout: 60000 });
      await chart.hover();
      await expect(
        editor.locator('[data-arrange-add="beside-0-1"]'),
      ).toBeVisible();
      // One entry per action: the inspector's Parts section has no Add menu beside it.
      await expect(inspector.locator("[data-parts-hint]")).toBeVisible();
    },
  );
  await editor.locator('[data-arrange-add="beside-0-1"]').click();
  await author.locator('[data-arrange-kind="figure"]').click();
  await verify(
    `${who}: the key figure lands beside the chart, selected and with the focus on its handle`,
    async () => {
      await expect(figure).toBeVisible();
      await expect(inspector).toHaveAttribute("data-selection", "part");
      await expect(handle).toBeFocused();
      await expect(divider).toHaveAttribute(
        "aria-valuetext",
        "Three quarters and quarter",
      );
    },
  );

  // The divider snaps; one Undo takes the whole drag back.
  const half = async () => {
    const left = await chart.boundingBox();
    const right = await figure.boundingBox();
    return { x: (left.x + right.x + right.width) / 2 };
  };
  await pull(divider, await half());
  await author.mouse.up();
  await verify(`${who}: the dragged divider snaps to a half each`, () =>
    expect(divider).toHaveAttribute("aria-valuetext", "Half and half"),
  );
  await undo.click();
  await verify(`${who}: one Undo takes the drag back`, async () => {
    await expect(divider).toHaveAttribute(
      "aria-valuetext",
      "Three quarters and quarter",
    );
    await expect(figure).toBeVisible();
  });
  await pull(divider, await half());
  await expect(divider).toHaveAttribute("aria-valuetext", "Half and half");
  await author.keyboard.press("Escape");
  await author.mouse.up();
  await verify(
    `${who}: Escape during a drag changes nothing and stays in the editor`,
    () =>
      expect(divider).toHaveAttribute(
        "aria-valuetext",
        "Three quarters and quarter",
      ),
  );

  // The handle: the line shows where the figure will land.
  const top = (await chart.boundingBox()).y;
  await pull(handle, { x: (await middle(chart)).x, y: top - 6 });
  await verify(
    `${who}: a line above the row shows where the figure lands`,
    () => expect(line).toHaveAttribute("data-arrange-line", "row-0"),
  );
  await shot(author, "chart-arrange-line");
  await author.mouse.up();
  await verify(`${who}: dropped, the figure is in a row above`, async () => {
    await expect(line).toHaveCount(0);
    await expect(divider).toHaveCount(0);
    await expect
      .poll(async () => {
        const above = await figure.boundingBox();
        const below = await chart.boundingBox();
        return above.y + above.height <= below.y;
      })
      .toBe(true);
  });

  // The same move from the keyboard, back to the end of the chart's row.
  await handle.focus();
  await author.keyboard.press("ArrowDown");
  await author.keyboard.press("ArrowDown");
  await expect(line).toHaveAttribute("data-arrange-line", "beside-1-1");
  await author.keyboard.press("Enter");
  await verify(
    `${who}: the arrow keys and Enter move the figure back, its handle keeps the focus`,
    async () => {
      await expect(divider).toHaveAttribute(
        "aria-valuetext",
        "Three quarters and quarter",
      );
      await expect(handle).toBeFocused();
    },
  );

  // The lower edge of the row: one step is a third of its height.
  const before = (await chart.boundingBox()).height;
  await pull(edge, { y: (await middle(edge)).y + before / 3 });
  await author.mouse.up();
  await verify(`${who}: the dragged edge makes the row tall`, async () => {
    await expect(edge).toHaveAttribute("aria-valuetext", "Tall");
    await expect
      .poll(async () => (await chart.boundingBox()).height)
      .toBeGreaterThan(before + 40);
  });
  await shot(author, "chart-arranged");

  // Milestone 5: the phone preview arranges the phone only, and says that it was adjusted.
  const sameRow = async (root) => {
    const [chart, figure] = await Promise.all(
      ["chart", "figure"].map((id) =>
        root.locator(`[data-part-id="${id}"]`).boundingBox(),
      ),
    );
    return figure.x >= chart.x + chart.width - 1;
  };
  const phone = editor.locator('[data-preview-width="phone"]');
  await author.keyboard.press("Escape");
  await phone.click();
  await verify(
    `${who}: on a phone the row is stacked by itself; set side by side, the size is marked`,
    async () => {
      await expect(editor.locator(controls)).toHaveCount(0);
      await expect(editor.locator("[data-size-state]")).toHaveAttribute(
        "data-size-state",
        "automatic",
      );
      await expect.poll(() => sameRow(editor)).toBe(false);
      await editor.locator('[data-row="figure"]').click();
      await editor.locator('[data-size-row] [data-value="beside"]').click();
      await expect.poll(() => sameRow(editor)).toBe(true);
      await expect(phone).toHaveAttribute("data-adjusted", "");
    },
  );
  await shot(author, "chart-arranged-phone");

  await toggle.click();
  await verify(
    `${who}: the head revision holds the arrangement and the comment on the chart part`,
    async () => {
      await expect
        .poll(
          async () => {
            const head = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}`,
            );
            if (head.body?.headRevisionId === firstRevision) return null;
            const revision = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}/revisions/${head.body?.headRevisionId}`,
            );
            const saved = String(revision.body?.yaml ?? "");
            const parts = loadChart(saved).chart?.parts ?? [];
            const lines = saved.split("\n");
            return {
              rows: partRows(parts).map((row) =>
                row.map((part) => `${part.id} ${part.width}`).join(", "),
              ),
              height: parts[0]?.height,
              sizes: loadChart(saved).chart?.sizes,
              comment: /id: chart\b/.test(
                lines[lines.indexOf(PART_COMMENT) + 1] ?? "",
              ),
            };
          },
          { timeout: 30000 },
        )
        .toEqual({
          rows: ["chart three-quarters, figure quarter"],
          height: "tall",
          sizes: { phone: { beside: ["chart"] } },
          comment: true,
        });
    },
  );
  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(
    `${who}: after a reload the page draws the arrangement without controls`,
    async () => {
      await expect(view.locator('[data-part-id="figure"]')).toBeVisible({
        timeout: 60000,
      });
      await expect(view.locator(controls)).toHaveCount(0);
    },
  );
  await verify(
    `${who}: the page follows the width of its place, down to the phone's own arrangement`,
    async () => {
      const sheet = view.locator('[data-part="chart-sheet"]');
      await expect(sheet).toHaveAttribute("data-width", "full");
      await author.setViewportSize({ width: 390, height: 844 });
      await expect(sheet).toHaveAttribute("data-width", "phone");
      await expect.poll(() => sameRow(view)).toBe(true);
    },
  );
  await shot(author, "chart-read-phone");
  if (viewport) await author.setViewportSize(viewport);
}

/**
 * DG-562 milestone 4: the parts of a combined chart read together (one colour key, a shared
 * hover, a highlight), and a key figure of one series set in the editor.
 */
async function runLinked(
  origin,
  { author, who, api, check, verify, shot, folder },
) {
  const created = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Chart linked ${randomUUID().slice(0, 8)}`,
    kind: "chart",
    yaml: LINKED_CHART,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a chart with linked parts`,
    created.status === 201 && typeof created.body?.id === "string",
    `${created.status} ${created.body?.code ?? ""}`,
  );
  const chartId = created.body?.id;
  const firstRevision = created.body?.headRevisionId;
  const viewport = author.viewportSize();
  await author.setViewportSize({ width: 1680, height: 1200 });
  await author.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  const view = author.locator(
    '[data-slot="chart-asset-view"][data-state="ready"]',
  );
  const key = view.locator('[data-part="chart-colour-key"]');
  const entry = (series) =>
    key.locator(`[data-part="chart-highlight"][data-series="${series}"]`);
  const figure = view.locator('[data-part-id="web-now"]');
  const pointed = figure.locator('[data-part="chart-figure-at"]');
  const lines = view.locator('[data-part-id="lines"]');
  const columns = view.locator('[data-part-id="columns"]');
  /**
   * Points at a share of a part's width, at half its height, and keeps moving a little until the
   * figure answers: a chart that is still being drawn in misses a pointer that then lies still.
   */
  const pointAt = async (part, share) => {
    let nudge = 0;
    await expect(async () => {
      const box = await part.boundingBox();
      nudge = nudge === 0 ? 3 : 0;
      await author.mouse.move(
        box.x + box.width * share + nudge,
        box.y + box.height * 0.5,
        { steps: 4 },
      );
      await expect(pointed).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 15000 });
  };

  await verify(
    `${who}: one colour key names each series once, over the parts`,
    async () => {
      await expect(columns.locator("svg").first()).toBeVisible({
        timeout: 60000,
      });
      await expect(lines.locator("svg").first()).toBeVisible();
      await expect(key).toHaveCount(1);
      await expect(key.locator("li")).toHaveText(["Web", "Shop", "Phone"]);
      await expect(figure).toContainText("Web, Jun 2026");
    },
  );
  await verify(
    `${who}: pointing at the lines marks the month in the columns and in the figure`,
    async () => {
      await pointAt(lines, 0.45);
      await expect(pointed).not.toContainText("Jun 2026");
      await expect(columns.locator("[data-linked-x]")).toHaveCount(1);
    },
  );
  await shot(author, "chart-linked-hover");
  await author.mouse.move(2, 2);
  await verify(`${who}: leaving the lines brings the figure back`, async () => {
    await expect(pointed).toHaveCount(0);
    await expect(columns.locator("[data-linked-x]")).toHaveCount(0);
  });
  await columns.scrollIntoViewIfNeeded();
  await verify(
    `${who}: pointing at a column shows its month in the figure`,
    async () => {
      await pointAt(columns, 0.45);
      await expect(pointed).not.toContainText("Jun 2026");
    },
  );
  await author.mouse.move(2, 2);
  await expect(pointed).toHaveCount(0);

  const tones = () =>
    key
      .locator('[data-part="chart-swatch"]')
      .evaluateAll((items) => items.map((item) => item.dataset.tone));
  const resting = await tones();
  await entry("shop").click();
  await verify(
    `${who}: a key entry highlights its series and greys the others`,
    async () => {
      await expect(entry("shop")).toHaveAttribute("aria-pressed", "true");
      await expect.poll(tones).toEqual(["context", "emphasis", "context"]);
      await expect(
        figure.locator('[data-part="chart-swatch"]').first(),
      ).toHaveAttribute("data-tone", "context");
    },
  );
  await shot(author, "chart-linked-highlight");
  await entry("shop").press("Enter");
  await verify(`${who}: a second press ends the highlight`, async () => {
    await expect(entry("shop")).toHaveAttribute("aria-pressed", "false");
    await expect.poll(tones).toEqual(resting);
  });

  // The editor: a new figure, its value and its series.
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  await toggle.click();
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  const inspector = editor.locator('[data-part="chart-inspector"]');
  const added = editor.locator('[data-part-id="figure"]');
  await editor.locator('[data-part-id="columns"]').hover();
  await editor.locator('[data-arrange-add="beside-1-1"]').click();
  await author.locator('[data-arrange-kind="figure"]').click();
  await verify(
    `${who}: a new key figure shows the latest value of the next series`,
    async () => {
      await expect(added).toContainText("21 k");
      await expect(added).toContainText("Shop, Jun 2026");
    },
  );
  await inspector.locator("[data-figure-value]").click();
  await author
    .getByRole("option", { name: "Highest value", exact: true })
    .click();
  await inspector.locator("[data-part-series]").click();
  await author.getByRole("option", { name: "Phone", exact: true }).click();
  await verify(
    `${who}: the figure shows the peak of the series chosen in the inspector`,
    async () => {
      await expect(added).toContainText("9 k");
      await expect(added).toContainText("Phone, peak (May 2026)");
    },
  );
  await shot(author, "chart-linked-edit");

  // A step that puts the new figure in focus.
  const focusOf = (id) => editor.locator(`[data-part-id="${id}"][data-focus]`);
  const steps = editor.locator('[data-part="chart-step-line"]');
  await steps.locator("[data-step-add]").click();
  await inspector.locator("[data-step-focus]").click();
  await author
    .getByRole("option", {
      name: "Key figure · Highest value · Phone",
      exact: true,
    })
    .click();
  const focused = async () => {
    await expect(focusOf("figure")).toHaveAttribute("data-focus", "on");
    for (const id of ["web-now", "lines", "columns"]) {
      await expect(focusOf(id)).toHaveAttribute("data-focus", "dimmed");
      await expect(focusOf(id)).toHaveCSS("opacity", "0.3");
    }
    await expect(focusOf("figure")).toHaveCSS("opacity", "1");
  };
  await verify(
    `${who}: a step with the figure in focus dims the other parts`,
    focused,
  );
  await shot(author, "chart-step-focus");
  await steps.locator('[data-step=""]').click();
  await verify(`${who}: the whole chart dims no part`, () =>
    expect(editor.locator("[data-focus]")).toHaveCount(0),
  );
  await steps.locator('[data-step]:not([data-step=""])').click();
  await verify(`${who}: choosing the step brings its focus back`, focused);

  // The same step leaves out Web, which has the highest value, and starts in March. Its columns
  // would reach a lower value alone; a chart with such a step keeps one range at every step.
  const axisOf = (root) =>
    root
      .locator('[data-part-id="columns"] [data-slot="y-axis"]')
      .first()
      .innerText();
  const narrowed = async (root) => {
    await expect(root.locator('[data-part="chart-colour-key"] li')).toHaveText([
      "Shop",
      "Phone",
    ]);
    const drawn = root.locator('[data-part-id="columns"]');
    // The months may be written in two lines, which read without the space between them.
    await expect(drawn).toContainText(/Mar\s*2026/);
    await expect(drawn).not.toContainText(/Jan\s*2026/);
  };
  await inspector.getByRole("switch", { name: "Series: Web" }).click();
  await inspector.locator('[data-step-period="from"]').click();
  await author.getByRole("option", { name: "Mar 2026", exact: true }).click();
  await verify(`${who}: a step shows two of three series from March on`, () =>
    narrowed(editor),
  );
  const stepAxis = await axisOf(editor);
  await shot(author, "chart-step-data");
  await steps.locator('[data-step=""]').click();
  await verify(
    `${who}: the whole chart keeps its three series, on the step's value axis`,
    async () => {
      await expect(
        editor.locator('[data-part="chart-colour-key"] li'),
      ).toHaveText(["Web", "Shop", "Phone"]);
      expect(stepAxis).toContain("40");
      await expect.poll(() => axisOf(editor)).toBe(stepAxis);
    },
  );
  await steps.locator('[data-step]:not([data-step=""])').click();

  const bar = '[data-part="chart-walkthrough-bar"]';
  await steps.locator('[data-walkthrough="start"]').click();
  await verify(
    `${who}: Play shows the step as a reader gets it, without the editing controls`,
    async () => {
      await expect(editor.locator(bar)).toContainText("Step 1");
      await expect(steps).toHaveCount(0);
      await expect(inspector).toHaveCount(0);
      await focused();
      await narrowed(editor);
    },
  );
  await author.keyboard.press("Escape");
  await verify(
    `${who}: Escape ends the walkthrough and editing goes on`,
    async () => {
      await expect(editor.locator(bar)).toHaveCount(0);
      await expect(inspector).toBeVisible();
      await expect(steps.locator('[data-walkthrough="start"]')).toBeFocused();
    },
  );

  await toggle.click();
  await verify(
    `${who}: the head revision holds the figure's value and series and what the step shows`,
    async () => {
      await expect
        .poll(
          async () => {
            const head = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}`,
            );
            if (head.body?.headRevisionId === firstRevision) return null;
            const revision = await api(
              author,
              "GET",
              `/api/v1/documents/${chartId}/revisions/${head.body?.headRevisionId}`,
            );
            const chart = loadChart(String(revision.body?.yaml ?? "")).chart;
            const part = chart?.parts.find((item) => item.id === "figure");
            const state = chart?.steps[0]?.state;
            return part
              ? [
                  part.value,
                  part.series,
                  state?.focus,
                  state?.series,
                  state?.period?.from,
                ]
              : null;
          },
          { timeout: 30000 },
        )
        .toEqual(["peak", "phone", "figure", ["shop", "phone"], "2026-03"]);
    },
  );
  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(
    `${who}: after a reload the page draws the figure and dims no part`,
    async () => {
      await expect(view.locator('[data-part-id="figure"]')).toContainText(
        "Phone, peak (May 2026)",
        { timeout: 60000 },
      );
      await expect(view.locator("[data-focus]")).toHaveCount(0);
    },
  );
  await view.locator('[data-walkthrough="start"]').click();
  await verify(
    `${who}: the page walks through the step: its text, its focus, its series and months, the bar in sight`,
    async () => {
      await expect(view.locator(bar)).toContainText("Step 1");
      await expect(view.locator(bar)).toBeInViewport({ ratio: 1 });
      await expect(
        view.locator('[data-part-id="figure"][data-focus]'),
      ).toHaveAttribute("data-focus", "on");
      await expect(
        view.locator('[data-part-id="lines"][data-focus]'),
      ).toHaveCSS("opacity", "0.3");
      await narrowed(view);
    },
  );
  await shot(author, "chart-walkthrough-page");
  await author.keyboard.press("Escape");
  await verify(
    `${who}: Escape gives the page's whole chart back, the focus on Walk through`,
    async () => {
      await expect(view.locator(bar)).toHaveCount(0);
      await expect(view.locator("[data-focus]")).toHaveCount(0);
      await expect(view.locator('[data-walkthrough="start"]')).toBeFocused();
    },
  );
  if (viewport) await author.setViewportSize(viewport);
}

const UNFINISHED_COMMENT = "# Kept by the unfinished source walk.";
/** A key the chart format does not have: well-formed YAML, but not a chart. */
const REFUSED_LINE = "unfinished_line: 1";
const FINISHED_LINE = "# The line the walk finished.";

/** DG-555: text typed in the Source view is never dropped without a question. */
async function runUnfinishedSource(
  origin,
  { author, who, api, check, verify, shot, folder },
) {
  const typed = SETTINGS_CHART.replace(SETTINGS_COMMENT, UNFINISHED_COMMENT);
  const created = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Chart source ${randomUUID().slice(0, 8)}`,
    kind: "chart",
    yaml: typed,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a chart to edit as text`,
    created.status === 201 && typeof created.body?.id === "string",
    `${created.status} ${created.body?.code ?? ""}`,
  );
  const chartId = created.body?.id;
  const firstRevision = created.body?.headRevisionId;
  const head = async () =>
    (await api(author, "GET", `/api/v1/documents/${chartId}`)).body
      ?.headRevisionId;
  const headText = async () =>
    String(
      (
        await api(
          author,
          "GET",
          `/api/v1/documents/${chartId}/revisions/${await head()}`,
        )
      ).body?.yaml ?? "",
    );
  await author.goto(`${origin}/#m/doc/${chartId}`, {
    waitUntil: "domcontentloaded",
  });
  const sheet = author.locator(
    '[data-slot="chart-asset-view"][data-state="ready"] [data-part="chart-sheet"]',
  );
  await expect(sheet).toBeVisible({ timeout: 60000 });
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  const problems = editor.locator('[data-part="chart-source-problems"]');
  const question = author.getByRole("alertdialog", {
    name: "Leave editing and lose your latest changes?",
  });
  const code = editor
    .locator('[data-part="chart-source-view"] .monaco-editor')
    .first();
  // Monaco's own input surface; the <textarea> beside it is read-only.
  const input = code.locator(".native-edit-context");
  /** Opens the Source view and writes a line of its own at the end of the text. */
  const typeRefusedLine = async (before = "") => {
    await toggle.click();
    await author
      .locator('[data-slot="chart-view-controls"] [data-chart-view="source"]')
      .click();
    // The text is drawn and the editor has the focus before a key is pressed.
    await expect(code.locator(".view-lines")).toContainText("chart:", {
      timeout: 30000,
    });
    await expect(async () => {
      await input.focus();
      await expect(code).toHaveClass(/\bfocused\b/, { timeout: 1000 });
    }).toPass({ timeout: 30000 });
    await author.keyboard.press(
      process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End",
    );
    await author.keyboard.insertText(`${before}${REFUSED_LINE}`);
    await expect(problems).toContainText("unfinished_line", {
      timeout: 30000,
    });
  };
  /** Whether closing or reloading the tab now would ask the browser's question. */
  const unloadAsks = () =>
    author.evaluate(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });

  await typeRefusedLine();
  await shot(author, "chart-source-refused");
  await verify(
    `${who}: reloading with a source that is not a chart would ask first`,
    () => expect.poll(unloadAsks, { timeout: 15000 }).toBe(true),
  );
  await toggle.click();
  await verify(
    `${who}: Done asks before it drops a source that is not a chart`,
    async () => {
      await expect(question).toBeVisible({ timeout: 30000 });
      await expect(question).toContainText(
        "a chart is saved only while it has no problems",
      );
    },
  );
  await shot(author, "chart-source-leave");
  await question
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await verify(`${who}: Keep editing keeps the typed line`, async () => {
    await expect(question).toHaveCount(0);
    await expect(editor.locator(".view-lines").first()).toContainText(
      REFUSED_LINE,
    );
    await expect(problems).toContainText("unfinished_line");
  });
  check(
    `${who}: nothing is saved while the source is not a chart`,
    (await head()) === firstRevision,
  );

  // Put right, it saves.
  await input.focus();
  await author.keyboard.press("Shift+Home");
  await author.keyboard.insertText(FINISHED_LINE);
  await expect(problems).toHaveCount(0);
  await toggle.click();
  await verify(
    `${who}: the source put right is saved with Done, comment included`,
    async () => {
      await expect(sheet).toBeVisible({ timeout: 60000 });
      await expect
        .poll(headText, { timeout: 30000 })
        .toBe(`${typed}${FINISHED_LINE}`);
    },
  );
  const finished = await head();

  // Given up, the saved chart is back. The text now ends in the finished line.
  await typeRefusedLine("\n");
  await toggle.click();
  await question
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await verify(
    `${who}: Discard changes draws the saved chart and saves nothing`,
    async () => {
      await expect(sheet).toBeVisible({ timeout: 60000 });
      await expect.poll(unloadAsks, { timeout: 15000 }).toBe(false);
      expect(await head()).toBe(finished);
    },
  );
}
