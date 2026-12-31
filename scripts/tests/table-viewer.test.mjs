/**
 * DG-591: the interactive page at work. What it does with rows is read without a browser; then the
 * page's own script (`src/viewer/table.tsx`) is run in the test DOM on what an exported file holds.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-viewer.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "./helpers/chart-sheet-mount.mjs";

globalThis.IS_REACT_ACT_ENVIRONMENT = false;
// West of Greenwich, a day read as local time would show as the day before.
process.env.TZ = "America/Los_Angeles";

const {
  firstState,
  search,
  sortBy,
  shownRows,
  searchIndex,
  pageOf,
  reveal,
  goBack,
  totalText,
  columnFormat,
} = await loadSource("src/viewer/table-rows.ts");
const { tableHtml } = await loadSource("src/viewer/table-html.ts");
const { LIGHT_THEME } = await loadSource("src/themes/app-theme.ts");

const table = (columns, rows, more = {}) => ({
  title: "Items",
  columns: columns.map(([label, type, extra]) => ({ label, type, ...extra })),
  rows,
  tones: [],
  ...more,
});
const ITEMS = table(
  [
    ["Name", "text"],
    ["Count", "number", { unit: "days" }],
    ["Due", "date"],
  ],
  [
    ["beta 10", 10, "2026-02-01"],
    ["", null, null],
    ["beta 9", 9, "2025-12-31"],
    ["Alpha", 100.5, "2026-01-15"],
    [null, 9, ""],
  ],
);
const order = (sort, query = "") =>
  shownRows(ITEMS, { query, sort }, () => searchIndex(ITEMS));

test("sort: numbers as numbers, dates as dates, empty last both ways, equal in file order", () => {
  assert.deepEqual(order({ column: 1, down: false }), [2, 4, 0, 3, 1]);
  assert.deepEqual(order({ column: 1, down: true }), [3, 0, 2, 4, 1]);
  assert.deepEqual(order({ column: 2, down: false }), [2, 3, 0, 1, 4]);
  assert.deepEqual(order({ column: 2, down: true }), [0, 3, 2, 1, 4]);
  assert.deepEqual(order({ column: 0, down: false }), [3, 2, 0, 1, 4]);
  let state = firstState(1);
  const seen = [];
  for (let i = 0; i < 3; i += 1) {
    state = sortBy(state, 1);
    seen.push(state.views[0].sort);
  }
  assert.deepEqual(seen, [
    { column: 1, down: false },
    { column: 1, down: true },
    null,
  ]);
});

test("search finds what is written and what is stored", () => {
  assert.deepEqual(order(null, "  BETA "), [0, 2]);
  assert.deepEqual(order(null, "100.5 days"), [3]);
  assert.deepEqual(order(null, "100.5"), [3]);
  assert.deepEqual(order(null, "nothing"), []);
  assert.equal(columnFormat(ITEMS, 1)(1234.5), "1,234.5 days");
  assert.equal(
    totalText(ITEMS, {
      ...ITEMS.columns[1],
      total: { kind: "average", value: 2 / 3 },
    }),
    "Average 0.67 days",
  );
});

test("a page of rows is bounded and holds the row asked for", () => {
  assert.deepEqual(pageOf(30_000, 10, 0), {
    size: 200,
    page: 0,
    pages: 150,
    from: 0,
    to: 200,
  });
  assert.equal(pageOf(30_000, 20, 0).size, 100);
  assert.equal(pageOf(30_000, 40, 0).size, 50);
  assert.deepEqual(pageOf(30_000, 10, 29_999), {
    size: 200,
    page: 149,
    pages: 150,
    from: 29_800,
    to: 30_000,
  });
  assert.equal(pageOf(0, 10, 5).pages, 1);
});

test("a link reaches any row, keeps a search only if the row stays, and leads back", () => {
  const far = table(
    [["Name", "text"]],
    Array.from({ length: 1000 }, (_, i) => [`row ${i}`]),
  );
  const tables = [ITEMS, far];
  let state = search({ ...firstState(2), tab: 1 }, "row 9");
  state = { ...state, tab: 0 };
  const kept = reveal(state, tables, 1, 999, "link-0-0-0");
  assert.equal(kept.views[1].query, "row 9");
  const cleared = reveal(state, tables, 1, 500, "link-0-0-0");
  assert.equal(cleared.views[1].query, "");
  assert.equal(cleared.tab, 1);
  assert.deepEqual(cleared.mark, { tab: 1, row: 500 });
  assert.equal(pageOf(1000, 1, cleared.views[1].at).from, 400);
  assert.equal(cleared.focus.what, "row-500");
  const back = goBack(cleared);
  assert.equal(back.tab, 0);
  assert.equal(back.views[1], cleared.views[1]);
  assert.equal(back.focus.what, "link-0-0-0");
});

test("a day reads as people write it, sorts by the stored day and is found both ways", () => {
  const days = table(
    [["Due", "date"]],
    [
      ["2026-09-30"],
      ["2026-01-05"],
      ["2026-02-30"],
      ["2026-01"],
      ["2025-12-31"],
    ],
  );
  const format = columnFormat(days, 0);
  assert.deepEqual(
    days.rows.map(([day]) => format(day)),
    ["30 Sept 2026", "5 Jan 2026", "2026-02-30", "2026-01", "31 Dec 2025"],
  );
  const found = (query, sort = null) =>
    shownRows(days, { query, sort }, () => searchIndex(days));
  assert.deepEqual(found("5 jan"), [1]);
  assert.deepEqual(found("2026-01-05"), [1]);
  assert.deepEqual(found("", { column: 0, down: false }), [4, 3, 1, 2, 0]);
});

test("back puts only the origin table back; another table keeps its search and sort", () => {
  const two = table([["Name", "text"]], [["a"], ["b"]]);
  const tables = [two, two];
  const start = search(firstState(2), "b");
  let state = reveal(start, tables, 1, 1, "link-1-0-0");
  state = sortBy(search(state, "a"), 0);
  const back = goBack(state);
  assert.equal(back.tab, 0);
  assert.equal(back.mark, null);
  assert.equal(back.back.length, 0);
  assert.deepEqual(back.views[0], start.views[0]);
  assert.deepEqual(back.views[1], state.views[1]);
});

test("a link reads no cell of a table that has no search", () => {
  const unread = [];
  Object.defineProperty(unread, 0, {
    get() {
      throw new Error("the index was built");
    },
  });
  unread.length = 1;
  const far = table([["Name", "text"]], [unread]);
  const state = reveal(firstState(2), [far, far], 1, 0, "link");
  assert.deepEqual(state.mark, { tab: 1, row: 0 });
});

// ---------------------------------------------------------------- the page itself

const column = (key, label, type, more = {}) => ({
  key,
  label,
  type,
  shows: { type, many: false },
  ...more,
});
const DOWNLOAD = {
  plan: {
    kind: "workbook",
    id: "w",
    title: "Delivery",
    format: "xlsx",
    audience: "internal",
    columns: "all",
    asOf: "2026-12-18T01:52:00.000Z",
    fileName: "Delivery.xlsx",
    tables: [
      {
        id: "p",
        title: "Projects",
        one: "project",
        rowCount: 2,
        omitted: [],
        hidden: [],
        privateAnswers: 0,
        namesOnly: [],
        colours: [
          {
            key: "days",
            op: "is",
            value: "2",
            tone: "attention",
            scope: "row",
          },
        ],
        columns: [
          column("name", "Name", "text"),
          column("days", "Days", "number", { total: "sum" }),
          column("team", "Company", "link", {
            shows: { type: "link", many: false, tableId: "c" },
          }),
          column("note", "Note", "text"),
        ],
      },
      {
        id: "c",
        title: "Companies",
        one: "company",
        rowCount: 450,
        omitted: [],
        hidden: [],
        privateAnswers: 0,
        namesOnly: [],
        colours: [],
        columns: [column("name", "Name", "text")],
      },
    ],
  },
  rows: {
    p: [
      {
        id: "p1",
        cells: {
          name: "Bridge",
          days: 2,
          team: { text: "Company 420", rowId: "c420" },
          note: "javascript:alert(1) <img src=x onerror=alert(1)>",
        },
      },
      { id: "p2", cells: { name: "Atrium", days: 10, team: null, note: "" } },
    ],
    c: Array.from({ length: 450 }, (_, i) => ({
      id: `c${i}`,
      cells: { name: `Company ${i}` },
    })),
  },
};

async function until(find, what) {
  for (let tries = 0; tries < 250; tries += 1) {
    const found = find();
    if (found) return found;
    await new Promise((done) => setTimeout(done, 20));
  }
  assert.fail(`${what} never came`);
}

test("the page: rows, totals, tones, search, sort, tabs by keyboard, a link there and back", async () => {
  const html = await tableHtml(
    DOWNLOAD.plan,
    DOWNLOAD.rows,
    LIGHT_THEME,
    { code: "1", css: "" },
    { timeZone: "UTC" },
  );
  document.body.innerHTML = '<div id="root"></div>';
  const data = document.createElement("script");
  data.id = "atlas-snapshot";
  data.type = "application/json";
  data.textContent = html.match(
    /<script id="atlas-snapshot" type="application\/json">(.*?)<\/script>/s,
  )[1];
  document.body.append(data);
  let asked = 0;
  const { fetch } = globalThis;
  globalThis.fetch = async () => {
    asked += 1;
    throw new Error("offline");
  };
  try {
    await loadSource("src/viewer/table.tsx?page");
    const root = document.getElementById("root");
    const all = (selector) => [...root.querySelectorAll(selector)];
    const names = () =>
      all("tbody tr").map((row) => row.cells[0].textContent.split(" (")[0]);
    const counted = () =>
      root.querySelector('[data-part="table-count"]').textContent;
    const press = (node) =>
      node.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await until(() => all("tbody tr").length, "the rows");

    assert.match(
      root.querySelector('header [data-part="table-stamp"]').textContent,
      /18 December 2026.*never updated/,
    );
    assert.equal(
      root.querySelector("header").firstElementChild.dataset.part,
      "table-stamp",
    );
    assert.equal(root.querySelector("h1").textContent, "Delivery");
    assert.deepEqual(names(), ["Bridge", "Atrium"]);
    assert.equal(counted(), "2 projects");
    assert.match(root.querySelector("tfoot").textContent, /Sum 12/);
    assert.match(
      root.querySelector("tbody tr").textContent,
      /\(Needs attention\)/,
    );
    assert.match(root.textContent, /javascript:alert\(1\) <img src=x/);
    assert.equal(all("img, a[href], form, [contenteditable]").length, 0);
    assert.equal(all("input").length, 1);
    assert.equal(all("thead th[scope=col]").length, 4);

    const head = () => all("thead th")[1];
    press(head().querySelector("button"));
    await until(() => head().getAttribute("aria-sort"), "the sort");
    assert.equal(head().getAttribute("aria-sort"), "ascending");
    press(head().querySelector("button"));
    await until(
      () => head().getAttribute("aria-sort") === "descending",
      "the other way",
    );
    assert.deepEqual(names(), ["Atrium", "Bridge"]);

    const type = (words) => {
      const input = root.querySelector('input[type="search"]');
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(input, words);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    };
    type("atri");
    await until(() => counted() === "1 of 2 projects", "the search");
    assert.deepEqual(names(), ["Atrium"]);
    assert.match(root.textContent, /Totals are over all 2 projects\./);
    type("bridge");
    await until(() => names()[0] === "Bridge", "the other row");

    // A link into the second table, to a row beyond its first page.
    press(root.querySelector('[data-focus^="link-"]'));
    const row = await until(
      () => root.querySelector('tr[aria-current="true"]'),
      "the linked row",
    );
    assert.match(row.textContent, /Company 420/);
    await until(() => document.activeElement === row, "its focus");
    // 450 rows: the third page, 400 to 450.
    assert.equal(all("tbody tr").length, 50);
    assert.equal(
      all('[role="tab"][aria-selected="true"]')[0].textContent,
      "Companies",
    );
    // On the table the link was followed from, there is nothing to go back to.
    const choose = (at) =>
      all('[role="tab"]')[at].dispatchEvent(
        new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
      );
    choose(0);
    await until(() => counted().endsWith("projects"), "the first tab");
    assert.equal(
      Boolean(root.querySelector('[data-part="table-back"]')),
      false,
      "no back here",
    );
    const of = root.querySelector('[data-part="table-of"]');
    assert.equal(of.textContent, "Table 1 of 2 in this workbook.");
    assert.match(of.className, /\bhidden\b.*print:block/);
    const scroll = root.querySelector("table").parentElement;
    assert.match(
      scroll.parentElement.className,
      /print:\[&>div\]:overflow-visible/,
    );
    choose(1);
    await until(() => counted() === "450 companies", "the second tab");
    const back = root.querySelector('[data-part="table-back"]');
    assert.equal(back.getAttribute("aria-label"), "Back to Projects");
    press(back);
    await until(
      () => document.activeElement?.dataset.focus?.startsWith("link-"),
      "the link again",
    );
    assert.equal(root.querySelector('input[type="search"]').value, "bridge");

    // Tabs by keyboard.
    const tab = all('[role="tab"]')[0];
    tab.focus();
    tab.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
      }),
    );
    await until(
      () => counted() === "450 companies",
      "the second tab by keyboard",
    );
    // That table keeps the page the link opened, as back leaves it: 400 to 450.
    assert.equal(all("tbody tr").length, 50);

    // A print draws every row of the table that is open.
    window.dispatchEvent(new window.Event("beforeprint"));
    assert.equal(all("tbody tr").length, 450);
    window.dispatchEvent(new window.Event("afterprint"));
    await until(() => all("tbody tr").length === 50, "the page of rows again");
    assert.equal(asked, 0, "the page asks nothing of a server");
  } finally {
    globalThis.fetch = fetch;
  }
});

test("a print stops at 2,000 rows and says so", async () => {
  const many = {
    ...DOWNLOAD.plan.tables[1],
    rowCount: 2001,
    columns: [column("name", "Name", "text"), column("due", "Due", "date")],
  };
  const html = await tableHtml(
    { ...DOWNLOAD.plan, kind: "table", tables: [many] },
    {
      c: Array.from({ length: 2001 }, (_, i) => ({
        id: `c${i}`,
        cells: { name: `Company ${i}`, due: "2026-01-05" },
      })),
    },
    LIGHT_THEME,
    { code: "1", css: "" },
  );
  document.body.innerHTML = '<div id="root"></div>';
  const data = document.createElement("script");
  data.id = "atlas-snapshot";
  data.type = "application/json";
  data.textContent = html.match(
    /<script id="atlas-snapshot" type="application\/json">(.*?)<\/script>/s,
  )[1];
  document.body.append(data);
  await loadSource("src/viewer/table.tsx?cap");
  const root = document.getElementById("root");
  const drawn = () => root.querySelectorAll("tbody tr").length;
  await until(drawn, "the rows");
  assert.equal(
    root.querySelector("tbody td:nth-child(2)").textContent,
    "5 Jan 2026",
  );
  assert.doesNotMatch(root.textContent, /Printed the first/);
  window.dispatchEvent(new window.Event("beforeprint"));
  assert.equal(drawn(), 2000);
  assert.match(root.textContent, /Printed the first 2,000 of 2,001 rows\./);
  window.dispatchEvent(new window.Event("afterprint"));
  await until(() => drawn() === 200, "the page of rows again");
});

test("a link inside one table has a way back, also after a link from another table", async () => {
  const link = (key, label) =>
    column(key, label, "link", {
      shows: { type: "link", many: false, tableId: "t" },
    });
  const [projects, companies] = DOWNLOAD.plan.tables;
  const html = await tableHtml(
    {
      ...DOWNLOAD.plan,
      tables: [
        {
          ...projects,
          colours: [],
          columns: [column("name", "Name", "text"), link("task", "Task")],
        },
        {
          ...companies,
          id: "t",
          title: "Tasks",
          one: "task",
          columns: [
            column("name", "Name", "text"),
            link("needs", "Depends on"),
          ],
        },
      ],
    },
    {
      p: [
        {
          id: "p1",
          cells: { name: "Bridge", task: { text: "Paint", rowId: "t2" } },
        },
      ],
      t: [
        { id: "t0", cells: { name: "Dig", needs: null } },
        {
          id: "t2",
          cells: { name: "Paint", needs: { text: "Dig", rowId: "t0" } },
        },
      ],
    },
    LIGHT_THEME,
    { code: "1", css: "" },
  );
  document.body.innerHTML = '<div id="root"></div>';
  const data = document.createElement("script");
  data.id = "atlas-snapshot";
  data.type = "application/json";
  data.textContent = html.match(
    /<script id="atlas-snapshot" type="application\/json">(.*?)<\/script>/s,
  )[1];
  document.body.append(data);
  await loadSource("src/viewer/table.tsx?self");
  const root = document.getElementById("root");
  const one = (selector) => root.querySelector(selector);
  const press = (node) =>
    node.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  const back = () => one('[data-part="table-back"]');
  const focused = (what) =>
    until(() => document.activeElement?.dataset.focus === what, what);
  const marked = () => one('tr[aria-current="true"]')?.cells[0].textContent;
  await until(() => one("tbody tr"), "the rows");

  // Inside one table: there and back.
  root
    .querySelectorAll('[role="tab"]')[1]
    .dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
  await until(() => one('[data-focus="link-1-1-0"]'), "the tasks");
  press(one('[data-focus="link-1-1-0"]'));
  await focused("row-0");
  assert.equal(Boolean(back()), true, "a way back inside one table");
  press(back());
  await focused("link-1-1-0");
  assert.equal(Boolean(back()), false, "nothing left to go back to");

  // Projects, then Tasks, then a link inside Tasks, and back twice.
  root
    .querySelectorAll('[role="tab"]')[0]
    .dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
  await until(() => one('[data-focus="link-0-1-0"]'), "the projects");
  press(one('[data-focus="link-0-1-0"]'));
  await focused("row-1");
  press(one('[data-focus="link-1-1-0"]'));
  await focused("row-0");
  assert.equal(back().getAttribute("aria-label"), "Back to Tasks");
  press(back());
  await focused("link-1-1-0");
  assert.equal(marked(), "Paint");
  assert.equal(back().getAttribute("aria-label"), "Back to Projects");
  press(back());
  await focused("link-0-1-0");
  assert.equal(Boolean(back()), false, "back at the start");
});
