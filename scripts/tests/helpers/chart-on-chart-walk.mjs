/**
 * DG-556: editing on the chart, on its hosted page.
 *
 * An author opens a line chart of two series and edits it where it is drawn. The headline and the
 * description are typed in place. A double click on the plot adds a note, whose text goes on from
 * there; its pointing end and its text are dragged. A click on a line selects the series: the
 * matching settings open and the toolbar beside it makes it the story, which gives the two names in
 * the description their colours. A second click on the line selects one month's value, which its
 * toolbar makes the story, with a dot on it, and ends again (DG-563). The chart part's toolbar adds a range, resized by its edge, and a
 * reference line, which the Delete key removes. From the keyboard a mark is reached, moved by an
 * arrow key and its text by Shift and an arrow key. The bar under the chart sets the period, by
 * drag and by key, and one Undo takes a whole drag back. Done saves one revision that holds all of
 * it as values of the data and keeps the author's comment and every row.
 *
 * The page then draws the chart without any editing mark, in Light and in Dark, where the coloured
 * names are readable on the sheet. On a phone the note that would cover the lines is a number with
 * its text in a key below, and the same headline is typed in place at that width.
 *
 * DG-563: on a heat grid a second click selects one cell, which its toolbar makes the story; at a
 * step of the walkthrough the same tool sets apart another cell for that step only, and Done saves
 * both. A waterfall that sets one step apart greys the others where it is read.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { loadChart } from "../../../src/spec/chart-source.mjs";

const COMMENT = "# Kept by the on-chart editing walk.";
const HEADLINE = "North overtakes South in summer";
const DESCRIPTION = "Orders a month. North grows while South stands still.";
const NOTE = "The second shop opened in the middle of town";
/** The rows: North grows evenly, so a month's height on its line can be computed from two others. */
const ROWS = ["01", "02", "03", "04", "05", "06", "07", "08"].map(
  (month, at) => [`2026-${month}`, 20 + at * 10, 60 - at],
);
const SOURCE = `${COMMENT}
chart: 1
title: Orders by shop
form: line
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: north, label: North, type: number }
    - { key: south, label: South, type: number }
  rows:
${ROWS.map((row) => `    - [${row.join(", ")}]`).join("\n")}
encoding:
  x: month
  y: [north, south]
text:
  headline: { text: Orders by shop }
  subheader: { text: Orders a month }
parts:
  - { id: chart, kind: chart, width: full }
`;
export const ON_CHART_SOURCE = SOURCE;
/** The lines end a little before the plot does: a month is found within this many pixels. */
const MONTH_OFF = 15;
/** What only an editor has on the drawing. */
const EDITING =
  '[data-part="chart-handle"], [data-part="chart-plot-stage"], [data-part="chart-period-bar"], [data-part="chart-selection-anchor"]';

/** Every gesture, in an open chart editor that holds `SOURCE`. */
export async function editOnTheChart(
  page,
  editor,
  { who, verify, shot, undo },
) {
  const inspector = editor.locator('[data-part="chart-inspector"]');
  const stage = editor.locator('[data-part="chart-plot-stage"]');
  const typing = editor.locator('[data-part="chart-text-editor"]');
  const tool = (name) =>
    page.locator(
      `[data-slot="atlas-floating-toolbar"] [aria-label^="${name}"]`,
    );
  const handle = (part) =>
    editor.locator(`[data-part="chart-handle"][data-handle="${part}"]`);
  const selected = (kind) =>
    expect(inspector).toHaveAttribute("data-selection", kind);
  const plot = () =>
    editor.locator('[data-part="chart-plot-handles"]').boundingBox();
  const middle = async (locator) => {
    const box = await locator.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const drag = async (from, to) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
  };
  /** Where a month is drawn, counted from January. */
  const monthX = async (index) => {
    const box = await plot();
    const [first, here, last] = [0, index, ROWS.length - 1].map((at) =>
      Date.parse(`${ROWS[at][0]}-01`),
    );
    return box.x + (box.width * (here - first)) / (last - first);
  };

  for (const [thing, text] of [
    ["headline", HEADLINE],
    ["subheader", DESCRIPTION],
  ])
    await verify(`${who}: the ${thing} is typed where it stands`, async () => {
      await editor.locator(`[data-thing="${thing}"]`).click();
      await expect(typing).toBeFocused();
      await selected(thing);
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type(text);
      await page.keyboard.press("Enter");
      await expect(typing).toHaveCount(0);
      await expect(
        editor.locator(`[data-part="chart-${thing}"]`),
      ).toContainText(text);
    });

  const note = editor.locator('[data-part="chart-note"]');
  await verify(
    `${who}: a double click on the plot adds a note, and typing goes into it`,
    async () => {
      const box = await plot();
      await page.mouse.dblclick(await monthX(3), box.y + box.height * 0.6);
      await expect(note).toHaveCount(1);
      await selected("mark");
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type(NOTE);
      await expect(note).toContainText("The second shop");
    },
  );
  let april = null;
  let june = null;
  await verify(
    `${who}: the note's pointing end is dragged to another month`,
    async () => {
      april = await middle(handle("point"));
      expect(Math.abs(april.x - (await monthX(3)))).toBeLessThan(MONTH_OFF);
      const box = await plot();
      await drag(april, { x: await monthX(5), y: box.y + box.height * 0.3 });
      june = await middle(handle("point"));
      expect(Math.abs(june.x - (await monthX(5)))).toBeLessThan(MONTH_OFF);
      await expect(note).toHaveCount(1);
    },
  );
  await verify(`${who}: the note's text is dragged on its own`, async () => {
    const from = await middle(handle("text"));
    // Onto North's line: a wide chart writes it there, a phone's numbers it.
    await drag(from, {
      x: (april.x + june.x) / 2,
      y: (april.y + june.y) / 2 + 40,
    });
    const now = await middle(handle("text"));
    expect(Math.abs(now.x - (april.x + june.x) / 2)).toBeLessThan(60);
    const point = await middle(handle("point"));
    expect(Math.abs(point.x - june.x)).toBeLessThan(2);
  });
  await shot(page, "chart-on-chart-note");

  await verify(
    `${who}: a click on a line selects its series, with its settings and its tools`,
    async () => {
      // North grows evenly: February is as far below April as June is above it.
      await page.mouse.click(await monthX(1), 2 * april.y - june.y);
      await selected("series");
      await expect(tool("Make this the story")).toBeVisible();
      await expect(tool("Rename")).toBeVisible();
    },
  );
  const names = editor.locator('[data-part="chart-series-name"]');
  await verify(
    `${who}: Make this the story gives the names in the description their colours`,
    async () => {
      await expect(names).toHaveCount(0);
      await tool("Make this the story").click();
      await expect(tool("Make this the story")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(names).toHaveText(["North", "South"]);
      const colours = await names.evaluateAll((all) =>
        all.map((node) => getComputedStyle(node).color),
      );
      expect(colours[0]).not.toBe(colours[1]);
    },
  );
  await shot(page, "chart-on-chart-story");

  const dots = editor.locator('[data-part="chart-point-dots"] circle');
  await verify(
    `${who}: a second click selects one value, which its toolbar makes the story with a dot`,
    async () => {
      // DG-563: the series is selected, so a click on its line selects the month under it.
      await page.mouse.click(await monthX(1), 2 * april.y - june.y);
      await selected("value");
      await expect(tool("Make this the story")).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      await expect(dots).toHaveCount(0);
      await tool("Make this the story").click();
      await expect(tool("Make this the story")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(dots).toHaveCount(1);
      await expect(dots).toHaveAttribute("data-series", "north");
      await expect(dots).toHaveAttribute("data-x", "2026-02");
      // Pressed again it ends that story; the series becomes the story again from its own tools.
      await tool("Make this the story").click();
      await expect(dots).toHaveCount(0);
      await page.keyboard.press("Escape");
      await selected("chart");
      await page.mouse.click(await monthX(1), 2 * april.y - june.y);
      await selected("series");
      await tool("Make this the story").click();
      await expect(tool("Make this the story")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    },
  );

  /** The chart part, by a click on the plot beside everything drawn in it. */
  const selectChart = async () => {
    const box = await plot();
    await page.mouse.click(box.x + box.width * 0.04, box.y + box.height * 0.04);
    await selected("part");
  };
  await verify(
    `${who}: the chart's toolbar adds a range, resized by its edge`,
    async () => {
      await selectChart();
      await tool("Add range").click();
      await selected("mark");
      await expect(handle("to")).toHaveCount(1);
      const edge = await middle(handle("to"));
      await drag(edge, { x: edge.x, y: edge.y - 40 });
      const now = await middle(handle("to"));
      expect(Math.abs(edge.y - 40 - now.y)).toBeLessThan(4);
    },
  );
  await verify(
    `${who}: a reference line added by tool is removed by key`,
    async () => {
      const line = editor.locator('[data-part="chart-reference-line"]');
      await selectChart();
      await tool("Add line").click();
      await expect(line).toHaveCount(1);
      await page.keyboard.press("Escape");
      await editor
        .locator(
          `[data-part="chart-plot"] button[data-mark="${await line.getAttribute("data-mark")}"]`,
        )
        .focus();
      await page.keyboard.press("Enter");
      await selected("mark");
      await page.keyboard.press("Delete");
      await expect(line).toHaveCount(0);
      await expect(note).toHaveCount(1);
    },
  );

  await verify(
    `${who}: from the keyboard the note moves a month, and its text with Shift`,
    async () => {
      const button = editor
        .locator('[data-part="chart-plot"] button[data-mark]')
        .filter({ hasText: "The second shop" });
      await button.focus();
      await page.keyboard.press("Enter");
      await selected("mark");
      const point = await middle(handle("point"));
      await page.keyboard.press("ArrowRight");
      await expect
        .poll(async () => (await middle(handle("point"))).x - point.x)
        .toBeGreaterThan(20);
      const text = await middle(handle("text"));
      await page.keyboard.press("Shift+ArrowDown");
      await expect
        .poll(async () => (await middle(handle("text"))).y - text.y)
        .toBeGreaterThan(1);
    },
  );

  const bar = editor.locator('[data-part="chart-period-bar"]');
  const end = (which) => bar.locator(`[data-period-end="${which}"]`);
  await verify(
    `${who}: the bar under the chart sets the period; one Undo takes the drag back`,
    async () => {
      const shown = bar.locator('[data-period-text="from"]');
      const all = await shown.innerText();
      const track = await bar.locator("[data-period-track]").boundingBox();
      const from = await middle(end("from"));
      await drag(from, {
        x: track.x + track.width / (ROWS.length - 1) + 2,
        y: from.y,
      });
      await expect(shown).not.toHaveText(all);
      const dragged = await shown.innerText();
      await undo.click();
      await expect(shown).toHaveText(all);
      await end("from").focus();
      await page.keyboard.press("ArrowRight");
      await expect(shown).toHaveText(dragged);
    },
  );
  await expect(stage).toHaveCount(1);
  await shot(page, "chart-on-chart-period");
}

/** Each coloured name's contrast with the sheet it stands on. */
const contrasts = (names) =>
  names.evaluateAll((all) => {
    const canvas = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true });
    const light = (colour) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = colour;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((v) =>
        v / 255 <= 0.03928
          ? v / 255 / 12.92
          : ((v / 255 + 0.055) / 1.055) ** 2.4,
      );
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return all.map((node) => {
      const sheet = node.closest('[data-part="chart-sheet"]');
      const under = light(getComputedStyle(sheet).backgroundColor);
      const ink = light(getComputedStyle(node).color);
      return (Math.max(ink, under) + 0.05) / (Math.min(ink, under) + 0.05);
    });
  });

const MONTHS = ["2026-01", "2026-02", "2026-03", "2026-04"];
const SHOPS = ["North", "South", "West"];
const GRID_SOURCE = `chart: 1
title: Orders by shop and month
form: heat-grid
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: shop, label: Shop, type: text }
    - { key: orders, label: Orders, type: number }
  rows:
${MONTHS.flatMap((month, at) => SHOPS.map((shop, index) => `    - [${month}, ${shop}, ${10 + at * 10 + index * 5}]`)).join("\n")}
encoding: { x: month, y: orders, series: shop }
steps:
  - { id: later, title: West in April }
parts:
  - { id: chart, kind: chart, width: full }
`;
const WATERFALL_SOURCE = `chart: 1
title: Orders by shop
form: waterfall
data:
  columns:
    - { key: shop, label: Shop, type: text }
    - { key: orders, label: Orders, type: number }
  rows:
    - [North, 30]
    - [South, 20]
    - [West, 10]
    - [East, 5]
encoding: { x: shop, y: orders }
emphasis: { mode: pick, picks: [{ x: South }] }
parts:
  - { id: chart, kind: chart, width: full }
`;

/**
 * DG-563: single values set apart on a heat grid, by clicks on its cells, for the chart and for a
 * step of its walkthrough; and on a waterfall as it is read.
 */
async function setApartOnTheChart(
  origin,
  author,
  { who, api, check, verify, shot, rootId },
) {
  const save = async (title, yaml) => {
    const created = await api(author, "POST", "/api/v1/documents", {
      folderId: rootId,
      title: `${title} ${randomUUID().slice(0, 8)}`,
      kind: "chart",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    check(
      `Setup: ${who} saves a ${title.toLowerCase()}`,
      created.status === 201 && typeof created.body?.id === "string",
      `${created.status} ${created.body?.code ?? ""}`,
    );
    return created.body;
  };
  const view = author.locator(
    '[data-slot="chart-asset-view"][data-state="ready"]',
  );
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  const marks = (where, state) =>
    where.locator(
      `[data-slot="chart-selection-mark"][data-selection="${state}"]`,
    );
  const story = author.locator(
    '[data-slot="atlas-floating-toolbar"] [aria-label^="Make this the story"]',
  );
  const inspector = editor.locator('[data-part="chart-inspector"]');

  const grid = await save("Heat grid", GRID_SOURCE);
  await author.goto(`${origin}/#m/doc/${grid?.id}`, {
    waitUntil: "domcontentloaded",
  });
  await toggle.click({ timeout: 60000 });
  /** A cell of the grid, by its column (the month) and its row (the shop), counted from 0. */
  const cell = (column, row) =>
    editor.locator(`[data-heatmap-cell="${column}:${row}"]`);
  /** The cells set apart, as the grid writes them. */
  const apart = () =>
    marks(editor, "associated")
      .locator("[data-heatmap-cell]")
      .evaluateAll((all) =>
        all.map((one) => one.getAttribute("data-heatmap-cell")),
      );
  const pickCell = async (column, row) => {
    await cell(column, row).click({ timeout: 60000 });
    await expect(inspector).toHaveAttribute("data-selection", "series");
    await cell(column, row).click();
    await expect(inspector).toHaveAttribute("data-selection", "value");
    await expect(story).toHaveAttribute("aria-pressed", "false");
    await story.click();
    await expect(story).toHaveAttribute("aria-pressed", "true");
  };
  await verify(
    `${who}: a second click on a heat grid's cell selects its value, which its toolbar makes the story`,
    async () => {
      await pickCell(1, 1);
      await expect(marks(editor, "excluded")).toHaveCount(11);
      expect(await apart()).toEqual(["1:1"]);
    },
  );
  await shot(author, "chart-set-apart-cell");
  const steps = editor.locator('[data-part="chart-step-line"]');
  await verify(
    `${who}: at a step of the walkthrough the toolbar sets apart another cell for that step only`,
    async () => {
      await author.keyboard.press("Escape");
      await steps.locator('[data-step="later"]').click();
      await pickCell(3, 2);
      await expect.poll(apart).toEqual(["3:2"]);
      await steps.locator('[data-step=""]').click();
      await expect.poll(apart).toEqual(["1:1"]);
    },
  );
  await toggle.click();
  await verify(
    `${who}: Done saves the cell of the chart and of the step`,
    async () => {
      await expect(marks(view, "excluded")).toHaveCount(11, { timeout: 60000 });
      let saved = null;
      await expect
        .poll(
          async () => {
            const head = await api(
              author,
              "GET",
              `/api/v1/documents/${grid?.id}`,
            );
            if (head.body?.headRevisionId === grid?.headRevisionId) return null;
            const answer = await api(
              author,
              "GET",
              `/api/v1/documents/${grid?.id}/revisions/${head.body?.headRevisionId}`,
            );
            saved = loadChart(answer.body?.yaml ?? "").chart;
            return JSON.stringify([
              saved?.emphasis.picks,
              saved?.steps[0]?.state.emphasis?.picks,
            ]);
          },
          { timeout: 30000 },
        )
        .toBe(
          JSON.stringify([
            [{ series: "South", x: "2026-02" }],
            [{ series: "West", x: "2026-04" }],
          ]),
        );
    },
  );

  const waterfall = await save("Waterfall", WATERFALL_SOURCE);
  await author.goto(`${origin}/#m/doc/${waterfall?.id}`, {
    waitUntil: "domcontentloaded",
  });
  await verify(
    `${who}: a waterfall that sets one step apart greys the others where it is read`,
    async () => {
      await expect(marks(view, "excluded")).toHaveCount(3, { timeout: 60000 });
      await expect(marks(view, "associated")).toHaveCount(1);
    },
  );
  await shot(author, "chart-set-apart-step");
}

export async function runChartOnChartWalk(
  origin,
  {
    admin: author,
    adminName,
    api,
    check,
    verify,
    shot,
    personalRootId,
    keepTheme,
    preferTheme,
    restoreTheme,
    light,
    dark,
    phone,
  },
) {
  const who = adminName.split(" ")[0];
  const rootId = await personalRootId(author);
  const created = await api(author, "POST", "/api/v1/documents", {
    folderId: rootId,
    title: `Edited on the chart ${randomUUID().slice(0, 8)}`,
    kind: "chart",
    yaml: SOURCE,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a line chart of two series`,
    created.status === 201 && typeof created.body?.id === "string",
    `${created.status} ${created.body?.code ?? ""}`,
  );
  const chartId = created.body?.id;
  const firstRevision = created.body?.headRevisionId;
  const head = async () => {
    const answer = await api(author, "GET", `/api/v1/documents/${chartId}`);
    return answer.body?.headRevisionId;
  };
  const textOf = async (revisionId) => {
    const answer = await api(
      author,
      "GET",
      `/api/v1/documents/${chartId}/revisions/${revisionId}`,
    );
    return answer.body?.yaml ?? "";
  };

  const viewport = author.viewportSize();
  const theme = await keepTheme(author);
  const view = author.locator(
    '[data-slot="chart-asset-view"][data-state="ready"]',
  );
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  try {
    // Wide enough for the sheet at its full width beside the sidebar and the inspector.
    await author.setViewportSize({ width: 1680, height: 1100 });
    await author.goto(`${origin}/#m/doc/${chartId}`, {
      waitUntil: "domcontentloaded",
    });
    await verify(
      `${who}: a chart that is read has no editing marks`,
      async () => {
        await expect(view.locator('[data-part="chart-plot"]')).toBeVisible({
          timeout: 60000,
        });
        await expect(view.locator(EDITING)).toHaveCount(0);
      },
    );
    await toggle.click();
    await verify(`${who}: Edit opens the chart with its period bar`, () =>
      expect(editor.locator('[data-part="chart-period-bar"]')).toBeVisible({
        timeout: 60000,
      }),
    );
    await editOnTheChart(author, editor, {
      who,
      verify,
      shot,
      undo: author.locator('[data-slot="chart-undo"]'),
    });

    await toggle.click();
    await verify(
      `${who}: Done draws the chart without editing marks`,
      async () => {
        await expect(view.locator('[data-part="chart-headline"]')).toHaveText(
          HEADLINE,
          { timeout: 60000 },
        );
        await expect(view.locator(EDITING)).toHaveCount(0);
      },
    );
    let saved = "";
    await verify(`${who}: Done saves one revision`, async () => {
      await expect.poll(head, { timeout: 30000 }).not.toBe(firstRevision);
      saved = await textOf(await head());
    });
    const { chart } = loadChart(saved);
    const note = chart?.marks.find((mark) => mark.kind === "note");
    const range = chart?.marks.find((mark) => mark.kind === "range");
    check(
      `${who}: the revision holds every mark as values of the data`,
      chart?.marks.length === 2 &&
        note?.text === NOTE &&
        note.at.x === "2026-07" &&
        note.at.series === "north" &&
        String(note.textAt?.x).startsWith("2026-") &&
        typeof note.textAt?.y === "number" &&
        range?.axis === "y" &&
        range.to - range.from > 20,
      JSON.stringify(chart?.marks),
    );
    check(
      `${who}: it holds the texts, the story and the period, the comment and every row`,
      saved.startsWith(COMMENT) &&
        chart?.text.headline.text === HEADLINE &&
        chart.text.subheader.text === DESCRIPTION &&
        chart.emphasis.mode === "pick" &&
        chart.emphasis.pick === "north" &&
        chart.window?.from === "2026-02" &&
        !chart.window.to &&
        chart.data.rows.length === ROWS.length,
      JSON.stringify([chart?.emphasis, chart?.window]),
    );

    const names = view.locator('[data-part="chart-series-name"]');
    for (const [label, wanted] of [
      ["Light", light],
      ["Dark", dark],
    ]) {
      await preferTheme(author, wanted);
      await author.reload({ waitUntil: "domcontentloaded" });
      await verify(
        `${who}: in ${label} the coloured names are readable on the sheet`,
        async () => {
          await expect(names).toHaveText(["North", "South"], {
            timeout: 60000,
          });
          for (const ratio of await contrasts(names))
            expect(ratio).toBeGreaterThanOrEqual(4.5);
        },
      );
      await shot(author, `chart-on-chart-read-${label.toLowerCase()}`);
    }

    // In Dark, on a phone.
    const key = '[data-part="chart-note-key"] li';
    await verify(`${who}: a wide chart writes the note at its place`, () =>
      expect(view.locator(key)).toHaveCount(0),
    );
    await author.setViewportSize(phone);
    await verify(
      `${who}: on a phone the note over the lines is a number, its text below`,
      async () => {
        await expect(view.locator(key)).toHaveCount(1);
        await expect(view.locator(key)).toContainText(NOTE);
      },
    );
    await shot(author, "chart-on-chart-read-phone");
    await toggle.click();
    await verify(
      `${who}: at phone width the headline is typed in place too`,
      async () => {
        await editor
          .locator('[data-thing="headline"]')
          .click({ timeout: 60000 });
        const typing = editor.locator('[data-part="chart-text-editor"]');
        await expect(typing).toBeFocused();
        await author.keyboard.press("End");
        await author.keyboard.type(" again");
        await author.keyboard.press("Enter");
        await expect(typing).toHaveCount(0);
      },
    );
    await shot(author, "chart-on-chart-edit-phone");
    await toggle.click();
    await verify(`${who}: Done saves it`, async () => {
      await expect(view.locator('[data-part="chart-headline"]')).toHaveText(
        `${HEADLINE} again`,
        { timeout: 60000 },
      );
      await expect
        .poll(async () => (await textOf(await head())).includes(" again"), {
          timeout: 30000,
        })
        .toBe(true);
    });
  } finally {
    await restoreTheme(author, theme);
    if (viewport) await author.setViewportSize(viewport);
    await author.reload({ waitUntil: "domcontentloaded" });
  }
  await setApartOnTheChart(origin, author, {
    who,
    api,
    check,
    verify,
    shot,
    rootId,
  });
}
