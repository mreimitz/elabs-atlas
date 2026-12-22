/**
 * DG-585: the menu of a column's header, without a browser: its entries and their order, the words
 * a sort takes from the column's values, what is greyed out, and what each entry asks for. That the
 * grid library's own entries stay hidden is checked in the browser walk.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-column-menu.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}src/managed/tables/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { columnMenuEntries } = await load("table-column-menu.tsx");
const { sortWords } = await load("labels.ts");

const STATUS = {
  key: "status",
  label: "Status",
  type: "choice",
  options: [{ key: "open", label: "Open" }],
};
const card = ["Edit column", "Add column after", "Delete"].map((label, i) => ({
  id: ["edit-column", "insert-column", "delete-column"][i],
  label,
  onSelect() {},
}));

/** The menu of Status, second of three columns, and what its entries asked for. */
function menu(more = {}) {
  const asked = [];
  const ask = (name) => (value) => asked.push([name, value]);
  const entries = columnMenuEntries({
    column: STATUS,
    shown: ["name", "status", "due"],
    first: false,
    sort: null,
    group: null,
    unsortable: false,
    filtersFull: false,
    card,
    internal: { id: "internal", label: "Only for us", onSelect() {} },
    onSort: ask("sort"),
    onFilter: ask("filter"),
    onGroup: ask("group"),
    onMove: ask("move"),
    onHide: ask("hide"),
    ...more,
  });
  const find = (label) => {
    const entry = entries.find((e) => e.label === label);
    assert.ok(entry, `the menu has ${label}`);
    return entry;
  };
  return {
    entries,
    labels: entries.map((e) => e.label),
    off: entries.filter((e) => e.disabled).map((e) => e.label),
    pick(label) {
      asked.length = 0;
      find(label).onSelect();
      return asked[0];
    },
  };
}

test("the entries stand in the prototype's order, in four sections, each with an icon", () => {
  const { entries, labels, off } = menu();
  assert.deepEqual(labels, [
    "Edit column",
    "Add column after",
    "Sort A to Z",
    "Sort Z to A",
    "Filter",
    "Group",
    "Move left",
    "Move right",
    "Hide",
    "Only for us",
    "Delete",
  ]);
  assert.deepEqual(off, []);
  const marks = entries.map((e) => renderToStaticMarkup(e.icon));
  assert.deepEqual(
    entries
      .filter((_, i) => marks[i].includes('data-column-menu="section"'))
      .map((e) => e.label),
    ["Sort A to Z", "Move left", "Delete"],
  );
  for (const mark of marks) assert.match(mark, /data-column-menu="/);
});

test("each entry asks for its own thing", () => {
  const { pick } = menu();
  assert.deepEqual(pick("Sort A to Z"), [
    "sort",
    { key: "status", desc: false },
  ]);
  assert.deepEqual(pick("Sort Z to A"), [
    "sort",
    { key: "status", desc: true },
  ]);
  assert.deepEqual(pick("Filter"), ["filter", STATUS]);
  assert.deepEqual(pick("Group"), ["group", "status"]);
  assert.deepEqual(pick("Move left"), ["move", ["status", "name", "due"]]);
  assert.deepEqual(pick("Move right"), ["move", ["name", "due", "status"]]);
  assert.deepEqual(pick("Hide"), ["hide", "status"]);
});

test("a sorted or grouped column can stop, and the order in force is greyed out", () => {
  const sorted = menu({ sort: { key: "status", desc: true } });
  assert.deepEqual(sorted.off, ["Sort Z to A"]);
  assert.deepEqual(sorted.pick("Stop sorting"), ["sort", null]);
  // Another column's order is not this one's to stop.
  const other = menu({ sort: { key: "due", desc: true } });
  assert.ok(!other.labels.includes("Stop sorting"));
  assert.deepEqual(other.off, []);
  const grouped = menu({ group: "status" });
  assert.ok(!grouped.labels.includes("Group"));
  assert.deepEqual(grouped.pick("Stop grouping"), ["group", null]);
  assert.deepEqual(
    grouped.off,
    ["Hide"],
    "the grouping column cannot be hidden",
  );
});

test("what cannot be done is greyed out: past either end, hiding the name, one filter too many", () => {
  assert.deepEqual(
    menu({ shown: ["status", "due"], first: true, filtersFull: true }).off,
    ["Filter", "Move left", "Hide"],
  );
  assert.deepEqual(menu({ shown: ["name", "status"] }).off, ["Move right"]);
  const fixed = menu({ unsortable: true });
  assert.ok(!fixed.labels.some((label) => /^Sort [AZ]/.test(label)));
  assert.equal(fixed.off.length, 1, "one line says why it cannot be sorted");
});

test("the sort is named in the words of the column's values", () => {
  assert.deepEqual(sortWords("number"), ["Smallest first", "Largest first"]);
  assert.deepEqual(sortWords("date"), ["Earliest first", "Latest first"]);
  assert.deepEqual(sortWords("check"), ["No first", "Yes first"]);
  assert.deepEqual(sortWords("formula"), ["Sort up", "Sort down"]);
  assert.deepEqual(sortWords("text"), ["Sort A to Z", "Sort Z to A"]);
});
