/**
 * DG-557: the chart forms and settings that take over from the older charts, in a document.
 *
 * An author saves six charts and a document that places them. The stacked bars with
 * `design.shares` are drawn as shares of 100 % while the chart's data keeps the amounts; the donut
 * has the sum of its values in the middle; each key figure has a tile with its figure and the
 * change from the figure before; the line writes its values on an axis from 0
 * (`design.axes.y.zero`), and two rows of one name are two points under that name; lying stacked
 * bars from a middle line hold the first half of the answers on the left, each with its value; a
 * scale cuts one bar into its segments and writes every name and value whole. DG-564: the table
 * from its starter has one row per region, sorted by June, South set apart, a small line in each
 * row; on a phone the line column, marked `phone: hide`, is left out. The same is drawn on a phone.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { CHART_FORM_STARTERS } from "../../../src/spec/chart-starters.mjs";

const chartText = ({
  title,
  form,
  columns,
  rows,
  encoding,
  marks = [],
  design,
}) =>
  `chart: 1
title: ${title}
form: ${form}
data:
  columns:
${columns.map((column) => `    - { ${column} }`).join("\n")}
  rows:
${rows.map((row) => `    - [${row.join(", ")}]`).join("\n")}
encoding: { ${encoding} }
${marks.length ? `marks:\n${marks.map((mark) => `  - { ${mark} }\n`).join("")}` : ""}${design ? `design: { ${design} }\n` : ""}text:
  headline: { text: ${title} }
parts:
  - { id: chart, kind: chart, width: full }
`;

const CHARTS = {
  shares: chartText({
    title: "Wind overtakes solar",
    form: "stacked-bars",
    columns: [
      "key: year, label: Year, type: text",
      "key: solar, label: Solar, type: number, unit: GWh",
      "key: wind, label: Wind, type: number, unit: GWh",
    ],
    rows: [
      ['"2021"', 60, 20],
      ['"2022"', 45, 135],
    ],
    encoding: "x: year, y: [solar, wind]",
    design: "shares: true",
  }),
  donut: chartText({
    title: "Where the budget goes",
    form: "donut",
    columns: [
      "key: part, label: Part, type: text",
      "key: cost, label: Cost, type: number",
    ],
    rows: [
      ["Rent", 310],
      ["Staff", 520],
      ["Travel", 141],
    ],
    encoding: "x: part, y: cost",
  }),
  figures: chartText({
    title: "The month in figures",
    form: "key-figure",
    columns: [
      "key: name, label: Measure, type: text",
      "key: now, label: This month, type: number",
      "key: before, label: Last month, type: number",
    ],
    rows: [
      ["Orders", 412, 396],
      ["Returns", 18, 25],
    ],
    encoding: "x: name, y: [now, before]",
  }),
  line: chartText({
    title: "Two first quarters",
    form: "line",
    columns: [
      "key: quarter, label: Quarter, type: text",
      "key: sales, label: Sales, type: number, format: { style: grouped, decimals: 0 }",
    ],
    rows: [
      ["Q1", 1210],
      ["Q2", 3170],
      ["Q1", 2430],
    ],
    encoding: "x: quarter, y: sales",
    design:
      "labels: { values: { placement: all } }, axes: { y: { zero: true } }",
  }),
  answers: chartText({
    title: "Most people agree",
    form: "stacked-bars",
    columns: [
      "key: question, label: Question, type: text",
      "key: no, label: Disagree, type: number",
      "key: none, label: Neutral, type: number",
      "key: yes, label: Agree, type: number",
    ],
    rows: [
      ["Pay", 34, 22, 44],
      ["Team", 28, 21, 51],
    ],
    encoding: "x: question, y: [no, none, yes]",
    design:
      "diverging: true, orientation: horizontal, labels: { values: { placement: all } }",
  }),
  scale: chartText({
    title: "Nothing stops at the plan",
    form: "scale",
    columns: [
      "key: range, label: Range, type: text",
      'key: from, label: From, type: number, unit: "%"',
      'key: to, label: To, type: number, unit: "%"',
      "key: tone, label: Tone, type: text",
    ],
    rows: [
      ["Included", 0, 100, "positive"],
      ["Extra use billed monthly", 100, 1000, "warning"],
    ],
    encoding: "x: range, y: [from, to]",
    marks: [
      "id: mail, kind: reference-line, value: 80, label: First e-mail",
      "id: told, kind: range, axis: y, from: 80, to: 100, label: The owner is told",
      "id: stop, kind: reference-line, value: 1000, label: No more uploads",
    ],
    design:
      "tone: { key: tone }, limit: true, axes: { y: { shortenAfter: 100 } }",
  }),
  // DG-564: the table form's own starter, as the Create dialog makes it.
  table: CHART_FORM_STARTERS["table-with-small-charts"],
};
const TABLE_HEADLINE = "South is the one region that fell since January";

/**
 * In the page: the number a rolling number stands at. Each place holds the digits 0 to 9 in its
 * shadow root, and all but the one shown are inert.
 */
const rolledNumber = (element) =>
  [...(element.shadowRoot?.querySelectorAll(".digit__num:not([inert])") ?? [])]
    .map((digit) => digit.textContent)
    .join("");

export async function runChartFormsWalk(
  origin,
  {
    admin: author,
    adminName,
    api,
    check,
    verify,
    shot,
    personalRootId,
    headOf,
    phone,
  },
) {
  const who = adminName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const folder = await api(author, "POST", "/api/v1/folders", {
    parentId: await personalRootId(author),
    name: `Chart forms ${stamp}`,
    accessMode: "inherited",
    grants: [],
  });
  const save = (kind, title, yaml) =>
    api(author, "POST", "/api/v1/documents", {
      folderId: folder.body?.id,
      title: `${title} ${stamp}`,
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
  const ids = {};
  for (const [name, yaml] of Object.entries(CHARTS)) {
    const saved = await save("chart", `Chart ${name}`, yaml);
    check(
      `Setup: ${who} saves the chart "${name}"`,
      saved.status === 201,
      `${saved.status} ${saved.body?.code ?? ""} ${saved.body?.message ?? ""}`,
    );
    ids[name] = saved.body?.id;
  }
  const doc = await save(
    "doc",
    "Chart forms",
    `# Chart forms ${stamp}\n\n${Object.values(ids)
      .map((id) => `::chart-asset{ref=ws/${id}}`)
      .join("\n\n")}\n`,
  );
  check(
    `Setup: ${who} saves a document that places the seven charts`,
    doc.status === 201,
    `${doc.status} ${doc.body?.code ?? ""} ${doc.body?.message ?? ""}`,
  );

  const sheet = (headline) =>
    author
      .locator('[data-part="chart-sheet"]')
      .filter({ has: author.getByText(headline, { exact: true }) });
  /** A text that a reader sees in the drawing, outside the words for screen readers. */
  const drawn = (headline, text) =>
    sheet(headline)
      .locator('[data-part="chart-plot"]')
      .locator(":is(text, span, p, div):not(.sr-only, .sr-only *)")
      .filter({ hasText: new RegExp(`^${text}$`) });
  const seen = async (where, onPhone = false) => {
    await verify(
      `${who}: ${where} the stacked bars are shares of 100 %`,
      async () => {
        const headline = "Wind overtakes solar";
        await expect(drawn(headline, "100\\s%").first()).toBeVisible({
          timeout: 60000,
        });
        await expect(drawn(headline, "150")).toHaveCount(0);
      },
    );
    await verify(
      `${who}: ${where} the donut has the sum of its values in the middle`,
      async () => {
        const total = sheet("Where the budget goes").locator(
          '[data-part="chart-plot"] number-flow-react',
        );
        await total.scrollIntoViewIfNeeded({ timeout: 60000 });
        await expect(total).toBeVisible();
        await expect
          .poll(() => total.evaluate(rolledNumber), { timeout: 15000 })
          .toBe("971");
      },
    );
    await verify(
      `${who}: ${where} each key figure has its name, its figure and the change`,
      async () => {
        const tiles = sheet("The month in figures").locator(
          '[data-part="chart-tiles"] > li',
        );
        await expect(tiles).toHaveCount(2, { timeout: 60000 });
        await expect(tiles.first()).toContainText("Orders");
        await expect(tiles.first()).toContainText("412");
        await expect(tiles.first().locator("[data-change]")).toHaveAttribute(
          "data-change",
          "up",
        );
        await expect(tiles.last().locator("[data-change]")).toHaveAttribute(
          "data-change",
          "down",
        );
      },
    );
    await verify(
      `${who}: ${where} the line writes each value on an axis from 0, and both rows named Q1 have their point`,
      async () => {
        const headline = "Two first quarters";
        for (const value of ["1,210", "3,170", "2,430"])
          await expect(drawn(headline, value).first()).toBeVisible({
            timeout: 60000,
          });
        await expect(drawn(headline, "0").first()).toBeVisible();
        const names = await drawn(headline, "Q1[\\u2060\\u2063]*").evaluateAll(
          (nodes) =>
            nodes
              .filter((node) => node.childElementCount === 0)
              .map((node) => Math.round(node.getBoundingClientRect().left)),
        );
        expect(names).toHaveLength(2);
        expect(Math.abs(names[0] - names[1])).toBeGreaterThan(60);
      },
    );
    await verify(
      `${who}: ${where} the answers lie on both sides of one middle line, each with its value`,
      async () => {
        const headline = "Most people agree";
        const middleOf = async (text) => {
          const shown = drawn(headline, text).first();
          await expect(shown).toBeVisible({ timeout: 60000 });
          return shown.evaluate((node) => {
            const box = node.getBoundingClientRect();
            return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
          });
        };
        const rows = [];
        for (const values of [
          ["34", "22", "44"],
          ["28", "21", "51"],
        ]) {
          const row = [];
          for (const value of values) row.push(await middleOf(value));
          rows.push(row);
        }
        for (const [no, none, yes] of rows) {
          expect(Math.abs(no.y - yes.y)).toBeLessThan(2);
          expect(no.x).toBeLessThan(none.x);
          expect(none.x).toBeLessThan(yes.x);
        }
        // A part's value stands in its middle, so the middle line is where half of the part on
        // each side ends: the same place in both rows, between Disagree and Neutral.
        const [pay, team] = rows.map(
          ([no, none], index) =>
            no.x +
            ((none.x - no.x) * [34, 28][index]) /
              ([34, 28][index] + [22, 21][index]),
        );
        expect(Math.abs(pay - team)).toBeLessThan(3);
        expect(Math.abs(rows[0][0].y - rows[1][0].y)).toBeGreaterThan(20);
      },
    );
    await verify(
      `${who}: ${where} the scale has its two segments, the limit, and every text whole and apart`,
      async () => {
        const plot = sheet("Nothing stops at the plan").locator(
          '[data-part="chart-scale"]',
        );
        await plot.scrollIntoViewIfNeeded({ timeout: 60000 });
        await expect(
          plot.locator('[data-part="chart-scale-segment"]'),
        ).toHaveCount(2);
        await expect(
          plot.locator('[data-part="chart-scale-limit"]'),
        ).toHaveCount(1);
        // A name that wraps is one text per line; one without room stands in the key.
        const words = await plot.locator("svg text, li").evaluateAll((nodes) =>
          nodes
            .map((node) => node.textContent)
            .join(" ")
            .replace(/\s+/g, " "),
        );
        for (const text of [
          "Included",
          "Extra use billed monthly",
          "First e-mail",
          "The owner is told",
          "No more uploads",
        ])
          expect(words).toContain(text);
        const crossing = await plot.locator("svg text").evaluateAll((nodes) => {
          const boxes = nodes
            .filter((node) => node.textContent.trim())
            .map((node) => [node.textContent, node.getBoundingClientRect()]);
          return boxes.flatMap(([text, a], index) =>
            boxes
              .slice(index + 1)
              .filter(
                ([, b]) =>
                  a.left + 1 < b.right &&
                  b.left + 1 < a.right &&
                  a.top + 3 < b.bottom &&
                  b.top + 3 < a.bottom,
              )
              .map(([other]) => `${text} / ${other}`),
          );
        });
        expect(crossing).toEqual([]);
      },
    );
    await verify(
      `${who}: ${where} the table has a row per region, highest June first, South set apart${onPhone ? ", and no line column" : ", each with its small line"}`,
      async () => {
        const table = sheet(TABLE_HEADLINE).locator(
          '[data-part="chart-table"]',
        );
        await table.scrollIntoViewIfNeeded({ timeout: 60000 });
        const rows = table.locator('[data-part="chart-table-row"]');
        await expect(rows).toHaveCount(6);
        expect(
          await rows.evaluateAll((nodes) =>
            nodes.map((node) => node.querySelector("th")?.textContent.trim()),
          ),
        ).toEqual(["North", "East", "Central", "West", "South", "Islands"]);
        await expect(rows.filter({ hasText: "South" })).toHaveAttribute(
          "data-set-apart",
          "true",
        );
        await expect(table.locator('tr[data-set-apart="true"]')).toHaveCount(1);
        await expect(table.locator('th[data-kind="line"]')).toHaveCount(
          onPhone ? 0 : 1,
        );
        await expect(
          table.locator('[data-part="chart-table-line"]'),
        ).toHaveCount(onPhone ? 0 : 6);
        await expect(table.locator('th[data-kind="status"]')).toHaveCount(1);
      },
    );
  };

  // Without the drawings growing in, so that the pictures show the finished charts.
  await author.emulateMedia({ reducedMotion: "reduce" });
  await author.goto(`${origin}/#m/doc/${doc.body?.id}`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  await seen("in the document");
  await shot(author, "chart-forms-document");

  const kept = await headOf(author, ids.shares);
  check(
    `${who}: the chart drawn as shares keeps its amounts`,
    /\[\s*"?2022"?,\s*45,\s*135\s*\]/.test(kept.yaml ?? ""),
    kept.statuses,
  );

  const viewport = author.viewportSize();
  await author.setViewportSize(phone);
  await seen("on a phone", true);
  await shot(author, "chart-forms-phone");
  await author.emulateMedia({ reducedMotion: null });
  if (viewport) await author.setViewportSize(viewport);
}
