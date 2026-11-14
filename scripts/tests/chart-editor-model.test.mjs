/**
 * DG-196: the chart editor's Data step and its unsaved-changes check. Pasted text is read as a
 * spreadsheet's tab-separated copy or as comma-separated lines; its first row names the columns
 * unless its values read as numbers (years are names); without names the columns get plain ones; Swap rows and
 * columns turns the grid; and two values are the same block only when body and attributes
 * match (the check that decides whether Escape and Cancel ask first).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
let model;
const load = async () =>
  (model ??= (
    await runnerImport(
      `${root}src/document-editor/views/chart-editor/model.ts`,
      { server: { fs: { strict: false } } },
    )
  ).module);

test("pasted text: a spreadsheet's tabs or comma-separated lines, blank lines skipped", async () => {
  const { pastedCells } = await load();
  assert.deepEqual(pastedCells("Team\tScore\r\nAlpha\t12\n\nBravo\t 19 \n"), [
    ["Team", "Score"],
    ["Alpha", "12"],
    ["Bravo", "19"],
  ]);
  assert.deepEqual(pastedCells('Team,Score\n"Alpha, Jr.",12\nBravo,19'), [
    ["Team", "Score"],
    ["Alpha, Jr.", "12"],
    ["Bravo", "19"],
  ]);
});

test("the first pasted row names the columns unless its values are numbers", async () => {
  const { firstRowNamesColumns } = await load();
  assert.equal(
    firstRowNamesColumns([
      ["Team", "Score"],
      ["Alpha", "12"],
    ]),
    true,
  );
  assert.equal(
    firstRowNamesColumns([
      ["North", "1", "2"],
      ["South", "3", "4"],
    ]),
    false,
  );
  // Thousands, decimals and shares are numbers too.
  assert.equal(firstRowNamesColumns([["North", "1,200", "3.5", "40%"]]), false);
  // Years name columns; so does a row that starts with an empty corner cell.
  assert.equal(firstRowNamesColumns([["Region", "2024", "2025"]]), true);
  assert.equal(firstRowNamesColumns([["", "120", "140"]]), true);
  assert.equal(firstRowNamesColumns([["Region", "FY2024", "2025"]]), true);
  assert.equal(firstRowNamesColumns([["North", "2024", "15"]]), false);
  assert.equal(firstRowNamesColumns([["Only one"]]), true);
  assert.equal(firstRowNamesColumns([]), true);
});

test("pasted cells fill the grid: with names from the first row, or plain ones", async () => {
  const { gridOfPasted } = await load();
  const cells = [
    ["Team", "Score"],
    ["Alpha", "12"],
    ["Bravo", "19", "extra"],
  ];
  assert.deepEqual(gridOfPasted(cells, true, "Category"), {
    header: ["Team", "Score", ""],
    rows: [
      ["Alpha", "12", ""],
      ["Bravo", "19", "extra"],
    ],
  });
  assert.deepEqual(gridOfPasted(cells.slice(1), false, "Category"), {
    header: ["Category", "Series 1", "Series 2"],
    rows: [
      ["Alpha", "12", ""],
      ["Bravo", "19", "extra"],
    ],
  });
});

test("Swap rows and columns turns the grid, and turning it twice gives it back", async () => {
  const { transposed } = await load();
  const header = ["Region", "2024", "2025"];
  const rows = [
    ["North", "120", "140"],
    ["South", "90", "110"],
  ];
  const turned = transposed(header, rows);
  assert.deepEqual(turned, {
    header: ["Region", "North", "South"],
    rows: [
      ["2024", "120", "90"],
      ["2025", "140", "110"],
    ],
  });
  assert.deepEqual(transposed(turned.header, turned.rows), { header, rows });
  // A short row is padded, never cut.
  assert.deepEqual(transposed(["A", "B"], [["x"]]), {
    header: ["A", "x"],
    rows: [["B", ""]],
  });
});

test("the unsaved-changes check: same body and attributes, in order", async () => {
  const { sameValue, draftOf, valueOf } = await load();
  const value = {
    attributes: { type: "bar", title: "Revenue" },
    body: "Region,2025\nNorth,140",
  };
  assert.equal(sameValue(value, { ...value }), true);
  assert.equal(
    sameValue(value, { ...value, body: "Region,2025\nNorth,141" }),
    false,
  );
  assert.equal(
    sameValue(value, {
      ...value,
      attributes: { type: "bar", title: "Revenue 2" },
    }),
    false,
  );
  // Opening the editor changes nothing: the baseline is what the editor would write unchanged.
  const baseline = valueOf(draftOf(value), value);
  assert.equal(sameValue(valueOf(draftOf(value), value), baseline), true);
});
