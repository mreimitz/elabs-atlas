/**
 * DG-585 (tools bar): what a person sees and does in the bar and in the footer's look line, under
 * jsdom: the order of the tools, the chips, Find, the popovers' words, View options and its pages, the sort arrows, the switches, the row heights, "Only you
 * see this", the loaded-rows note, a reader's tools, the keyboard, and the requests a filter or sort
 * sends. Nothing is written to disk; the server is a scripted fetch.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-toolbar.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { act, createElement: h, useReducer, useState } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const tools = await load("src/managed/tables/table-tools.tsx");
const toolbar = await load("src/managed/tables/table-toolbar.tsx");
const vs = await load("src/managed/tables/table-view-state.ts");
const labels = await load("src/managed/tables/labels.ts");
const view = await load("src/managed/tables/table-asset-view.tsx");

const COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  {
    key: "status",
    label: "Status",
    type: "choice",
    options: ["Open", "Blocked", "Done"],
  },
  { key: "days", label: "Days", type: "number" },
  { key: "paid", label: "Paid", type: "check" },
  { key: "notes", label: "Notes", type: "text" },
];
const SAVED = vs.emptyViewState();

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

/** The bar with its own state, as the page holds it; `extra` overrides any prop. */
async function mount(extra = {}, initial = SAVED) {
  const box = { state: initial, find: "", finds: [] };
  function Harness() {
    const [state, dispatch] = useReducer(
      (s, a) => vs.reduceView(s, a, extra.columns ?? COLUMNS),
      initial,
    );
    const [find, setFind] = useState("");
    box.state = state;
    box.find = find;
    const shared = { columns: COLUMNS, state, dispatch, find };
    return h(
      "div",
      null,
      h(
        toolbar.TableToolbar,
        null,
        h(tools.TableTools, {
          ...shared,
          onFind: (text) => {
            box.finds.push(text);
            setFind(text);
          },
          ...extra,
        }),
      ),
      h(tools.TableLookLine, {
        ...shared,
        saved: SAVED,
        loaded: 100,
        hasMore: false,
        onLoadMore() {},
        ...extra,
      }),
    );
  }
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(h(Harness)));
  return {
    box,
    host,
    unmount: () => act(async () => reactRoot.unmount()),
  };
}

const named = (name) =>
  [...document.querySelectorAll("button, [role='switch']")].find(
    (b) =>
      b.getAttribute("aria-label") === name || b.textContent?.trim() === name,
  );
const click = (el) => act(async () => el.click());
const entry = (page) => document.querySelector(`[data-option="${page}"]`);
/** Opens View options, and its page `sort`, `group` or `columns` when one is named. */
async function openOptions(page) {
  if (!document.querySelector("[data-slot='table-options']"))
    await click(named("View options"));
  if (page) await click(entry(page));
}
const toolNames = (host) =>
  [...host.querySelectorAll("[data-slot='table-toolbar'] > *")].map((el) =>
    el.getAttribute("data-slot") === "table-tool-colour"
      ? "colour"
      : (el.getAttribute("aria-label") ??
        el.querySelector("button")?.getAttribute("aria-label")),
  );

test("the bar holds Find, the colour slot, Filter and View options, in that order; View options lists Sort, Group, Show columns and Row height", async () => {
  const v = await mount({
    colourSlot: h("button", { "aria-label": "Colour" }),
  });
  assert.deepEqual(toolNames(v.host), [
    "Find",
    "colour",
    "Filter",
    "View options",
  ]);
  await openOptions();
  const list = document.querySelector("[data-slot='table-options']");
  assert.deepEqual(
    [...list.querySelectorAll("[data-option]")].map((b) =>
      b.textContent.trim(),
    ),
    ["Sort", "Group", "Show columns"],
  );
  assert.ok(list.querySelector("[role='group']"));
  assert.match(list.textContent, /Row height/);
  await v.unmount();
});

test("Group is offered only with a choice, person or connection column; a yes/no column does not count", async () => {
  const noChoice = COLUMNS.filter((c) => c.type !== "choice");
  assert.equal(vs.groupableColumns(noChoice).length, 0);
  assert.deepEqual(
    vs
      .groupableColumns([
        ...noChoice,
        { key: "who", label: "Who", type: "person" },
        { key: "link", label: "Customer", type: "link" },
      ])
      .map((c) => c.key),
    ["who", "link"],
  );
  const v = await mount({ columns: noChoice });
  await openOptions();
  assert.ok(entry("sort"));
  assert.equal(entry("group"), null);
  await v.unmount();
});

test("what is on is said in words: a condition as a chip with its own remove, sort, group and hidden columns in View options", async () => {
  const v = await mount(
    {},
    {
      ...SAVED,
      filters: [{ key: "status", op: "is", value: "Open" }],
      sort: { key: "days", desc: true },
      group: "status",
      hidden: ["notes", "paid"],
    },
  );
  const chips = [...v.host.querySelectorAll("[data-slot='table-chip']")];
  assert.deepEqual(
    chips.map((c) => c.textContent.trim()),
    ["Status is Open"],
  );
  // The two tools that hide something carry a dot, and its meaning in words for a screen reader.
  const said = (name) => named(name).getAttribute("aria-description");
  assert.equal(said("Filter"), "1 condition is on");
  assert.equal(said("View options"), "2 hidden");
  assert.equal(
    v.host.querySelectorAll("[data-slot='table-tool-dot']").length,
    2,
  );
  await click(named("Remove filter"));
  assert.equal(v.box.state.filters.length, 0);
  assert.equal(named("Remove filter"), undefined);
  assert.equal(said("Filter"), null);

  await openOptions();
  assert.match(entry("sort").textContent, /Days/);
  assert.ok(entry("sort").querySelector("[aria-label='descending']"));
  assert.match(entry("group").textContent, /Status/);
  assert.match(entry("columns").textContent, /2 hidden/);
  // Each page takes off what is on, and going back puts the focus on the entry it came from.
  const inPage = (label) =>
    [...document.querySelectorAll("[data-slot='table-options'] button")].find(
      (b) => b.textContent.trim() === label,
    );
  await openOptions("group");
  assert.ok(document.activeElement?.matches("h2[data-option-title]"));
  await click(inPage("Status"));
  assert.equal(v.box.state.group, null);
  await click(named("Back to View options"));
  assert.ok(document.activeElement === entry("group"));
  await openOptions("sort");
  await click(inPage("Days"));
  assert.equal(v.box.state.sort, null);
  await v.unmount();
});

test("Find opens an input, keeps what is typed, Escape clears and closes, blur with nothing typed closes", async () => {
  const v = await mount();
  await click(named("Find"));
  const input = () =>
    document.querySelector("input[aria-label='Find in this table']");
  assert.ok(input());
  assert.equal(input().getAttribute("placeholder"), "Find in this table");
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(input(), "wid");
    input().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  assert.equal(v.box.find, "wid");
  await act(async () =>
    input().dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  assert.equal(v.box.find, "");
  assert.equal(input(), null);
  assert.ok(named("Find"));
  // Blur with nothing typed closes the input too.
  await click(named("Find"));
  await act(async () =>
    input().dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })),
  );
  assert.equal(input(), null);
  await v.unmount();
});

test("Find matches every column's text, hidden ones included, ignoring case", () => {
  const text = (v) => (v === undefined || v === null ? "" : String(v));
  const cells = { name: "Blue", notes: "Fragile glass" };
  assert.equal(vs.rowMatchesFind(cells, COLUMNS, "FRAGILE", text), true);
  assert.equal(vs.rowMatchesFind(cells, COLUMNS, "steel", text), false);
});

test("while Find has text and more pages wait, the bar says the search covers the loaded rows; with all loaded it does not", async () => {
  const asked = [];
  const more = await mount({
    hasMore: true,
    loaded: 100,
    onLoadMore: () => asked.push(1),
  });
  // No text yet: no note.
  assert.doesNotMatch(more.host.textContent, /Found in the first/);
  await click(named("Find"));
  const input = document.querySelector(
    "input[aria-label='Find in this table']",
  );
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(input, "x");
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  assert.match(more.host.textContent, /Found in the first 100 rows\./);
  await click(named("Load more"));
  assert.equal(asked.length, 1);
  await more.unmount();
  document.body.innerHTML = "";

  const all = await mount({ hasMore: false, loaded: 100 });
  await click(named("Find"));
  const box = document.querySelector("input[aria-label='Find in this table']");
  await act(async () => {
    setter.call(box, "x");
    box.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  assert.doesNotMatch(all.host.textContent, /Found in the first/);
  assert.equal(named("Load more"), undefined);
  await all.unmount();
});

test("the filter popover has Column, Condition and Value rows in the prototype's words, and a Condition button that adds one", async () => {
  const v = await mount(
    {},
    { ...SAVED, filters: [{ key: "days", op: "above", value: "3" }] },
  );
  await click(named("Filter"));
  const rows = () =>
    document.querySelectorAll("[data-slot='table-filter-menu'] > div");
  assert.equal(rows().length, 1);
  const labelsIn = [
    ...document.querySelectorAll(
      "[data-slot='table-filter-menu'] [aria-label]",
    ),
  ].map((el) => el.getAttribute("aria-label"));
  assert.deepEqual(labelsIn.slice(0, 4), [
    "Column",
    "Condition",
    "Value",
    "Remove filter",
  ]);
  assert.equal(document.querySelector("input[aria-label='Value']").value, "3");
  await click(
    [...document.querySelectorAll("button")].find(
      (b) =>
        b.textContent.trim() === "Condition" && !b.getAttribute("aria-label"),
    ),
  );
  assert.equal(v.box.state.filters.length, 2);
  assert.deepEqual(v.box.state.filters[1], {
    key: "status",
    op: "is",
    value: "Open",
  });
  await v.unmount();
});

test("the sort list offers the columns, the sorted one shows an arrow instead of a tick and cycles up, down, off; an unsortable column is disabled", async () => {
  const v = await mount({ unsortable: ["notes"] });
  await openOptions("sort");
  const option = (label) =>
    [
      ...document.querySelectorAll(
        "[data-slot='popover-content'] button, [role='dialog'] button",
      ),
    ].find((b) => b.textContent.trim() === label);
  assert.ok(option("Days"));
  assert.equal(option("Notes").disabled, true);
  assert.equal(option("Days").disabled, false);
  await click(option("Days"));
  assert.deepEqual(v.box.state.sort, { key: "days", desc: false });
  assert.ok(option("Days").querySelector("[aria-label='ascending']"));
  assert.equal(option("Days").querySelector("svg.lucide-check"), null);
  await click(option("Days"));
  assert.deepEqual(v.box.state.sort, { key: "days", desc: true });
  assert.ok(option("Days").querySelector("[aria-label='descending']"));
  await click(option("Days"));
  assert.equal(v.box.state.sort, null);
  await click(option("Notes"));
  assert.equal(v.box.state.sort, null);
  await v.unmount();
});

test("Show columns has a switch per column, the first column's is on and cannot be changed", async () => {
  const v = await mount();
  await openOptions("columns");
  const switches = [...document.querySelectorAll("[role='switch']")];
  assert.equal(switches.length, COLUMNS.length);
  assert.equal(switches[0].disabled, true);
  assert.equal(switches[0].getAttribute("aria-checked"), "true");
  await click(switches[4]);
  assert.deepEqual(v.box.state.hidden, ["notes"]);
  await click(named("Back to View options"));
  assert.match(entry("columns").textContent, /1 hidden/);
  await v.unmount();
});

test("Row height offers Short, Medium and Tall with the current pressed, and is absent when narrow or not a grid view", async () => {
  const v = await mount();
  await openOptions();
  const heights = () => [
    ...document.querySelectorAll(
      "[data-slot='table-options'] [role='group'] button",
    ),
  ];
  const pressed = () =>
    heights()
      .filter((b) => b.getAttribute("aria-pressed") === "true")
      .map((b) => b.textContent.trim());
  assert.deepEqual(
    heights().map((b) => b.textContent.trim()),
    ["Short", "Medium", "Tall"],
  );
  assert.deepEqual(pressed(), ["Medium"]);
  await click(heights()[2]);
  assert.equal(v.box.state.rowHeight, 52);
  assert.deepEqual(pressed(), ["Tall"]);
  await v.unmount();
  document.body.innerHTML = "";
  const narrow = await mount({ showRowHeight: false });
  await openOptions();
  assert.equal(heights().length, 0);
  assert.ok(entry("columns"));
  await narrow.unmount();
});

test("a changed look says 'Only you see this' with a way back; back restores the saved view", async () => {
  const v = await mount();
  assert.doesNotMatch(v.host.textContent, /Only you see this/);
  await openOptions("columns");
  await click([...document.querySelectorAll("[role='switch']")][2]);
  assert.match(v.host.textContent, /Only you see this/);
  await click(named("Back to the saved view"));
  assert.deepEqual(v.box.state, SAVED);
  assert.doesNotMatch(v.host.textContent, /Only you see this/);
  await v.unmount();
});

test("a popover opens from its button and Escape closes it with focus back on the button", async () => {
  const v = await mount();
  const button = named("Filter");
  button.focus();
  // Enter and Space on a button are a click in the browser.
  await click(button);
  assert.ok(document.querySelector("[data-slot='table-filter-menu']"));
  await act(async () =>
    document.activeElement.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  await settle();
  assert.equal(document.querySelector("[data-slot='table-filter-menu']"), null);
  assert.equal(document.activeElement, named("Filter"));
  await v.unmount();
});

test("group headings: groups follow the option order, the group with no value goes last as 'No status', a group not fully loaded says so", () => {
  const rows = [
    { id: "1", cells: { status: "Done" } },
    { id: "2", cells: { status: null } },
    { id: "3", cells: { status: "Blocked" } },
    { id: "4", cells: { status: "Open" } },
    { id: "5", cells: { status: "Done" } },
  ];
  const grouped = { ...SAVED, group: "status" };
  // Options are Open, Blocked, Done; alphabetical would be Blocked, Done, Open.
  assert.deepEqual(
    vs.arrangeRows(rows, grouped, COLUMNS).map((r) => r.id),
    ["4", "3", "1", "5", "2"],
  );
  assert.equal(labels.noGroupLabel("Status"), "No status");
  assert.equal(labels.groupHeading("Open", 40, 40), "Open");
  assert.equal(labels.groupHeading("Open", null, 12), "Open");
  assert.equal(labels.groupHeading("Open", 40, 12), "Open · 40 in all");
});

test("the group counts of the whole view are asked per value with the same filter; the bodies are exact", async () => {
  const client = await load("src/managed/tables/table-client.ts");
  const calls = [];
  const fetcher = async (path, init = {}) => {
    if (path === "/api/auth/csrf")
      return new Response(JSON.stringify({ token: "t".repeat(40) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const body = JSON.parse(init.body);
    calls.push(body);
    return new Response(
      JSON.stringify({ count: body.filter.at(-1).op === "empty" ? 3 : 40 }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );
  };
  const counts = await client.fetchGroupCounts("t-1", {
    view: null,
    filter: [{ key: "days", op: "gt", value: 1 }],
    groupKey: "status",
    values: ["Open", null],
    transport: client.createTableTransport(fetcher),
  });
  assert.deepEqual(calls, [
    {
      filter: [
        { key: "days", op: "gt", value: 1 },
        { key: "status", op: "is", value: "Open" },
      ],
    },
    {
      filter: [
        { key: "days", op: "gt", value: 1 },
        { key: "status", op: "empty" },
      ],
    },
  ]);
  assert.equal(counts.get("Open"), 40);
  assert.equal(counts.get(null), 3);
});

const TABLE = `
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: days, label: Days, type: number }
views:
  - { id: all, name: All orders, kind: grid }
`;

/** The page with a scripted server: every request is kept. */
async function mountPage(canEdit) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (path, init = {}) => {
    const json = (body) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/api/auth/csrf") return json({ token: "t".repeat(40) });
    calls.push(path);
    return json({ rows: [], nextCursor: null, marked: 0 });
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(view.TableAssetView, {
        state: { status: "ready", text: TABLE },
        tableId: "t-1",
        canEdit,
      }),
    ),
  );
  await settle();
  return {
    calls,
    host,
    unmount: async () => {
      globalThis.fetch = original;
      await act(async () => reactRoot.unmount());
    },
  };
}

test("a reader has every tool, and a sort reloads from the first page with the sort sent to the server", async () => {
  window.localStorage?.clear();
  const page = await mountPage(false);
  assert.equal(
    page.host.querySelector("[data-slot='table-asset-view']").dataset.canEdit,
    "false",
  );
  for (const name of ["Find", "Filter", "View options"])
    assert.ok(named(name), name);
  assert.equal(page.calls[0], "/api/v1/tables/t-1/rows?limit=100&view=all");
  await openOptions();
  assert.ok(entry("columns"));
  assert.equal(entry("group"), null);
  await openOptions("sort");
  const days = [...document.querySelectorAll("[role='dialog'] button")].find(
    (b) => b.textContent.trim() === "Days",
  );
  await click(days);
  await settle();
  assert.equal(
    page.calls.at(-1),
    "/api/v1/tables/t-1/rows?limit=100&sort=days",
  );
  await page.unmount();
});

test("clearing Find when every loaded row matched reads on: the grid asks for the next page while its end is in view, without a scroll", async () => {
  // DG-585 walk carry-over (1). A stand-in for the browser's IntersectionObserver: like the real
  // one, a watch that starts reports at once whether its target is in view, and a watch already
  // running reports only a change.
  window.localStorage?.clear();
  const watches = [];
  const sight = { endInView: false };
  class Watch {
    constructor(callback) {
      this.callback = callback;
      this.live = true;
      watches.push(this);
    }
    observe(target) {
      const callback = this.callback;
      const live = () => this.live;
      queueMicrotask(() => {
        if (live())
          callback([{ target, isIntersecting: sight.endInView }], this);
      });
    }
    disconnect() {
      this.live = false;
    }
    unobserve() {}
    takeRecords() {
      return [];
    }
  }
  const was = {
    global: globalThis.IntersectionObserver,
    window: window.IntersectionObserver,
    fetch: globalThis.fetch,
  };
  globalThis.IntersectionObserver = Watch;
  window.IntersectionObserver = Watch;
  const gets = [];
  globalThis.fetch = async (path, init = {}) => {
    const json = (body) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/api/auth/csrf") return json({ token: "t".repeat(40) });
    // The footer's total of a view with more rows than it loaded.
    if (init.method === "POST") return json({ count: 3 });
    gets.push(path);
    const second = path.includes("after=");
    return json({
      rows: second
        ? [{ id: "r-3", version: 1, cells: { name: "Row 3", days: 3 } }]
        : [
            { id: "r-1", version: 1, cells: { name: "Row 1", days: 1 } },
            { id: "r-2", version: 1, cells: { name: "Row 2", days: 2 } },
          ],
      nextCursor: second ? null : "c1",
      marked: 0,
    });
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    await act(async () =>
      reactRoot.render(
        h(view.TableAssetView, {
          state: { status: "ready", text: TABLE },
          tableId: "t-1",
          canEdit: false,
        }),
      ),
    );
    await settle();
    const later = () => gets.filter((g) => g.includes("after="));
    assert.deepEqual(
      later(),
      [],
      "the first page only, its end not yet in view",
    );

    // Find text that every loaded row holds: the list keeps its length.
    await click(named("Find"));
    const input = document.querySelector(
      "input[aria-label='Find in this table']",
    );
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    const type = (text) =>
      act(async () => {
        setter.call(input, text);
        input.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    await type("Row");
    await settle();
    // The person scrolls to the end while Find has text: the grid reads no page by itself.
    sight.endInView = true;
    await act(async () => {
      for (const w of watches)
        if (w.live) w.callback([{ isIntersecting: true }], w);
    });
    await settle();
    assert.deepEqual(later(), [], "no page while Find has text");

    // Find is cleared with the end still in view: the next page is read, no scroll needed.
    await type("");
    await settle();
    assert.equal(later().length, 1, "the next page is read on clearing Find");
    assert.match(later()[0], /after=c1/);
  } finally {
    globalThis.fetch = was.fetch;
    globalThis.IntersectionObserver = was.global;
    window.IntersectionObserver = was.window;
    await act(async () => reactRoot.unmount());
    host.remove();
  }
});

// DG-585 fix round 1: counts of groups are capped, paused, once per view, and fail soft.
const gc = await load("src/managed/tables/table-group-counts.ts");

const groupedTable = (n) => `
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - key: status
    label: Status
    type: choice
    options: [${Array.from({ length: n }, (_, i) => `G${i}`).join(", ")}]
views:
  - { id: all, name: All, kind: grid, group: status }
`;

/**
 * A grouped page whose first page holds one row per group and has more; every call is kept. The
 * footer's row total is a `POST …/rows/query` too (the page has more rows than it loaded); it asks
 * without a condition on the grouped column and is kept apart in `totals`, so `counts` holds only
 * the group counts.
 */
async function mountGrouped(n, { failCounts = false } = {}) {
  window.localStorage?.clear();
  const gets = [];
  const counts = [];
  const totals = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (path, init = {}) => {
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/api/auth/csrf") return json({ token: "t".repeat(40) });
    if (init.method === "POST") {
      const body = JSON.parse(init.body);
      (body.filter?.at(-1)?.key === "status" ? counts : totals).push(body);
      return failCounts
        ? json({ error: "rate-limited" }, 429)
        : json({ count: 50 });
    }
    gets.push(path);
    const second = path.includes("after=");
    const rows = second
      ? []
      : Array.from({ length: n }, (_, i) => ({
          id: `r${i}`,
          version: 1,
          cells: { name: `Row ${i}`, status: `G${i}` },
        }));
    return json({ rows, nextCursor: second ? null : "c1", marked: 0 });
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(view.TableAssetView, {
        state: { status: "ready", text: groupedTable(n) },
        tableId: "t-1",
        canEdit: false,
      }),
    ),
  );
  const wait = (ms) => act(async () => new Promise((r) => setTimeout(r, ms)));
  return {
    gets,
    counts,
    totals,
    host,
    wait,
    unmount: async () => {
      globalThis.fetch = original;
      await act(async () => reactRoot.unmount());
    },
  };
}

test("the cap is 20 groups and the pause is about 300 ms", () => {
  assert.equal(gc.MAX_COUNTED_GROUPS, 20);
  assert.ok(gc.GROUP_COUNT_DELAY_MS >= 250 && gc.GROUP_COUNT_DELAY_MS <= 350);
});

test("25 groups send no count request and the page says counts are shown for up to 20 groups", async () => {
  const page = await mountGrouped(gc.MAX_COUNTED_GROUPS + 5);
  await page.wait(gc.GROUP_COUNT_DELAY_MS + 150);
  assert.equal(page.counts.length, 0);
  // The only count asked is the footer's row total of the whole view.
  assert.deepEqual(page.totals, [{ view: "all" }]);
  assert.match(page.host.textContent, /Counts are shown for up to 20 groups\./);
  assert.equal(
    labels.COUNTS_OFF_LABEL,
    "Counts are shown for up to 20 groups.",
  );
  await page.unmount();
});

test("20 groups send at most 20 count requests, once, after the pause and not before", async () => {
  const page = await mountGrouped(gc.MAX_COUNTED_GROUPS);
  await page.wait(100);
  assert.equal(page.counts.length, 0);
  await page.wait(gc.GROUP_COUNT_DELAY_MS + 150);
  assert.ok(
    page.counts.length > 0 && page.counts.length <= gc.MAX_COUNTED_GROUPS,
  );
  // A group is asked for by its stored value, never by the text of its heading.
  for (const body of page.counts) {
    const last = body.filter.at(-1);
    assert.equal(last.key, "status");
    assert.match(last.value, /^G\d+$/);
  }
  assert.doesNotMatch(page.host.textContent, /Counts are shown for up to/);
  await page.unmount();
});

test("a refused count request leaves the heading at 'N shown' with no total from anywhere", async () => {
  const client = await load("src/managed/tables/table-client.ts");
  const fetcher = async (path, init = {}) => {
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/api/auth/csrf") return json({ token: "t".repeat(40) });
    const body = JSON.parse(init.body);
    return body.filter.at(-1).value === "Open"
      ? json({}, 429)
      : json({ count: 7 });
  };
  const totals = await client.fetchGroupCounts("t-1", {
    view: null,
    filter: [],
    groupKey: "status",
    values: ["Open", "Done"],
    transport: client.createTableTransport(fetcher),
  });
  assert.equal(totals.has("Open"), false);
  assert.equal(totals.get("Done"), 7);
  assert.equal(
    labels.groupHeading("Open", totals.get("Open") ?? null, 12),
    "Open",
  );
  // The whole batch failing in the page: every heading is 'N shown'.
  const page = await mountGrouped(3, { failCounts: true });
  await page.wait(gc.GROUP_COUNT_DELAY_MS + 150);
  assert.doesNotMatch(page.host.textContent, /in all/);
  await page.unmount();
});

test("loading a second page sends no new count request", async () => {
  const page = await mountGrouped(3);
  await page.wait(gc.GROUP_COUNT_DELAY_MS + 150);
  const before = page.counts.length;
  assert.ok(before > 0);
  await click(named("Find"));
  const input = document.querySelector(
    "input[aria-label='Find in this table']",
  );
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(input, "zzz");
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await click(named("Load more"));
  await page.wait(gc.GROUP_COUNT_DELAY_MS + 150);
  assert.ok(page.gets.some((g) => g.includes("after=")));
  assert.equal(page.counts.length, before);
  await page.unmount();
});

test("two quick view changes make one batch, and an older batch's late answer is ignored", async () => {
  const loads = [];
  const results = [];
  const late = [];
  const plan = (tag) => ({
    values: ["Open"],
    delayMs: 20,
    load: (values) => {
      loads.push(tag);
      return new Promise((resolve) =>
        late.push(() => resolve(new Map([["Open", tag]]))),
      );
    },
    onResult: (r) => results.push([tag, r]),
  });
  const first = gc.scheduleGroupCounts(plan(1));
  await new Promise((r) => setTimeout(r, 5));
  first();
  const second = gc.scheduleGroupCounts(plan(2));
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(loads, [2]);
  // A batch that already started and is then replaced is ignored when it answers.
  second();
  const third = gc.scheduleGroupCounts(plan(3));
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(loads, [2, 3]);
  for (const answer of late) answer();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(
    results.map(([tag]) => tag),
    [3],
  );
  assert.equal(results[0][1].totals.get("Open"), 3);
  third();
});

// DG-585 fix round 2: grouping never rewrites a stored value; the heading is only the group's key.
const grid = await load("src/managed/tables/table-grid.tsx");
const cellEditors = await load("src/managed/tables/table-cell-editors.tsx");

const ROW = { id: "r1", version: 1, cells: { name: "A", status: "Open" } };

test("the grouped column keeps its stored value (edit, fill-down and copy read it); only the group key is the heading", () => {
  const defs = cellEditors.gridColumns(COLUMNS.slice(0, 2), true);
  const headings = new Map([["Open", "Open \u00b7 40 in all"]]);
  const status = grid.withGroupHeading(
    defs.find((d) => d.id === "status"),
    "status",
    headings,
  );
  // The accessor is what the grid edits, fills and copies from.
  assert.equal(status.accessorFn(ROW), "Open");
  assert.equal(status.getGroupingValue(ROW), "Open \u00b7 40 in all");
  // Another column is untouched.
  const name = defs.find((d) => d.id === "name");
  assert.equal(grid.withGroupHeading(name, "status", headings), name);
  assert.equal(name.getGroupingValue, undefined);
});

test("two people with one name are two groups told apart by their id, whatever the order they arrive in", () => {
  const nameOf = () => "Ann";
  const forward = vs.groupLabels(["u-aaaa1", "u-bbbb2"], nameOf);
  const backward = vs.groupLabels(["u-bbbb2", "u-aaaa1"], nameOf);
  assert.deepEqual([...forward].sort(), [...backward].sort());
  assert.notEqual(forward.get("u-aaaa1"), forward.get("u-bbbb2"));
  assert.equal(forward.get("u-aaaa1"), "Ann \u00b7 u-aa");
  // A shared start lengthens the slice until they differ.
  const near = vs.groupLabels(["abcd1", "abcd2"], nameOf);
  assert.equal(near.get("abcd1"), "Ann \u00b7 abcd1");
  assert.equal(near.get("abcd2"), "Ann \u00b7 abcd2");
  // One person alone keeps the bare name.
  assert.equal(vs.groupLabels(["u-aaaa1"], nameOf).get("u-aaaa1"), "Ann");
});

const words = { none: labels.noGroupLabel, heading: labels.groupHeading };
const person = { id: "x", cells: {} };

test("headings never hold an email, and the same-name person on page 2 makes a second group", () => {
  const nameOf = (v) => ({ "u-aaaa1": "Ann", "u-bbbb2": "Ann" })[v] ?? null;
  const page1 = [
    { id: "1", cells: { owner: "u-aaaa1", mail: "ann@example.test" } },
  ];
  const page2 = [
    ...page1,
    { id: "2", cells: { owner: "u-bbbb2", mail: "ann2@example.test" } },
  ];
  const one = vs.buildHeadings(
    page1,
    "owner",
    "Owner",
    words,
    undefined,
    nameOf,
  );
  const two = vs.buildHeadings(
    page2,
    "owner",
    "Owner",
    words,
    undefined,
    nameOf,
  );
  assert.equal(one.get("u-aaaa1"), "Ann");
  assert.equal(two.size, 2);
  assert.notEqual(two.get("u-aaaa1"), two.get("u-bbbb2"));
  for (const text of [...one.values(), ...two.values()])
    assert.doesNotMatch(text, /@/);
  void person;
});

test("a collapsed group stays collapsed when counts change its heading and when a page is added", () => {
  const rows = [
    { id: "1", cells: { status: "Open" } },
    { id: "2", cells: { status: "Done" } },
  ];
  const before = vs.buildHeadings(rows, "status", "Status", words);
  // The person collapses Open: the grid reports every group but Open as open.
  const collapsed = vs.collapsedFrom("status", before, { "status:Done": true });
  assert.deepEqual([...collapsed], ["Open"]);
  // The counts arrive: the heading text (so the grid's row id) changes.
  const counted = vs.buildHeadings(
    rows,
    "status",
    "Status",
    words,
    new Map([["Open", 40]]),
  );
  assert.equal(counted.get("Open"), "Open \u00b7 40 in all");
  const record = vs.expandedRecord("status", counted, collapsed);
  assert.equal(record["status:Open \u00b7 40 in all"], false);
  assert.equal(record["status:Done"], true);
  // A later page brings a new group: Open is still closed, the new group opens.
  const more = vs.buildHeadings(
    [...rows, { id: "3", cells: { status: "Blocked" } }],
    "status",
    "Status",
    words,
    new Map([["Open", 40]]),
  );
  const next = vs.expandedRecord("status", more, collapsed);
  assert.equal(next["status:Open \u00b7 40 in all"], false);
  assert.equal(next["status:Blocked"], true);
  assert.deepEqual([...vs.collapsedFrom("status", more, true)], []);
});

test("the grouped column's switch is off-limits with its reason, and the group stays", async () => {
  const grouped = { ...SAVED, group: "status" };
  const v = await mount({}, grouped);
  await openOptions("columns");
  const switches = [...document.querySelectorAll("[role='switch']")];
  const status = switches[1];
  assert.equal(
    status.disabled || status.getAttribute("data-disabled") !== null,
    true,
  );
  assert.equal(status.getAttribute("title"), labels.GROUPED_COLUMN_REASON);
  assert.equal(labels.GROUPED_COLUMN_REASON, "Grouped by this column");
  await click(status);
  assert.equal(v.box.state.group, "status");
  assert.deepEqual(v.box.state.hidden, []);
  await v.unmount();
});

test("a half-typed date or a hidden column never changes what is asked of the server", () => {
  const filterOf = (value) => ({
    ...SAVED,
    filters: [{ key: "due", op: "before", value }],
  });
  const cols = [...COLUMNS, { key: "due", label: "Due", type: "date" }];
  assert.deepEqual(vs.toApiFilter(filterOf("2026-1").filters, cols), []);
  assert.deepEqual(vs.toApiFilter(filterOf("2026-02-30").filters, cols), []);
  assert.deepEqual(vs.toApiFilter(filterOf("2026-12-01").filters, cols), [
    { key: "due", op: "lt", value: "2026-12-01" },
  ]);
  assert.equal(vs.queryDirty(filterOf("2026-1"), SAVED, cols), false);
  assert.equal(vs.queryDirty(filterOf("2026-12-01"), SAVED, cols), true);
  // Hiding a column or changing the row height keeps the saved view in the request.
  assert.equal(
    vs.queryDirty({ ...SAVED, hidden: ["notes"], rowHeight: 52 }, SAVED, cols),
    false,
  );
  assert.equal(vs.queryDirty({ ...SAVED, group: "status" }, SAVED, cols), true);
});

test("a person is filtered as is, is not, empty or not empty, in the API's words", () => {
  assert.deepEqual(vs.opsFor({ key: "o", label: "Owner", type: "person" }), [
    "is",
    "isNot",
    "empty",
    "notEmpty",
  ]);
  const cols = [{ key: "o", label: "Owner", type: "person" }];
  assert.deepEqual(
    vs.toApiFilter([{ key: "o", op: "notEmpty", value: "" }], cols),
    [{ key: "o", op: "not-empty" }],
  );
});

test("typing in a text condition applies once, after the pause, not on every keystroke", async () => {
  const initial = {
    ...SAVED,
    filters: [{ key: "name", op: "has", value: "" }],
  };
  const v = await mount({}, initial);
  await click(named("Filter"));
  const input = document.querySelector("input[aria-label='Value']");
  assert.ok(input, "a value box");
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  for (const text of ["a", "ab", "abc"])
    await act(async () => {
      setter.call(input, text);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
    });
  assert.equal(v.box.state.filters[0].value, "");
  await act(async () => new Promise((r) => setTimeout(r, 400)));
  assert.equal(v.box.state.filters[0].value, "abc");
  await v.unmount();
});

// Round 3: the server answers an unreadable condition value with a bare 400 "invalid-request".
const routes = await import(`${root}server/managed/routes/table-rows.mjs`);
const transport = await import(`${root}server/managed/routes/transport.mjs`);
const rowsServer = await import(`${root}server/managed/table-rows.mjs`);

/** The body the real route sends for a TableRowsError("invalid-input"), as the wire carries it. */
function realInvalidBody() {
  const pub = transport.publicError(
    routes.tableRowsError(
      new rowsServer.TableRowsError("invalid-input", { reason: "x" }),
    ),
  );
  return { status: pub.status, body: { error: pub.message, code: pub.code } };
}

const STATUS_TABLE = `
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Done] }
views:
  - { id: all, name: All, kind: grid }
`;

// The page's notices are toasts: they are drawn only where a Toaster is mounted, as the app shell
// mounts one. The page module and this file share the one toast store of the UI package.
const { Toaster, toast: toasts } = await import("@elabs-ai/components-ui");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

/** A page whose server refuses any filter naming "Gone" (a renamed option) or every filter. */
async function mountRefusing({ stored, refuseAll = false }) {
  window.localStorage?.clear();
  if (stored)
    window.localStorage.setItem(
      vs.storageKey("t-1", "all"),
      JSON.stringify({
        ...SAVED,
        filters: [{ key: "status", op: "is", value: "Gone" }],
      }),
    );
  const gets = [];
  const original = globalThis.fetch;
  const refusal = realInvalidBody();
  globalThis.fetch = async (path) => {
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/api/auth/csrf") return json({ token: "t".repeat(40) });
    gets.push(path);
    if (refuseAll || path.includes("Gone"))
      return json(refusal.body, refusal.status);
    return json({
      rows: [{ id: "r1", version: 1, cells: { name: "A", status: "Open" } }],
      nextCursor: null,
      marked: 0,
    });
  };
  const toasterHost = document.createElement("div");
  document.body.append(toasterHost);
  const toasterRoot = createRoot(toasterHost);
  await act(async () =>
    toasterRoot.render(
      h(
        ThemeProvider,
        { storageKey: null, motionStorageKey: null },
        h(Toaster),
      ),
    ),
  );
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(view.TableAssetView, {
        state: { status: "ready", text: STATUS_TABLE },
        tableId: "t-1",
        canEdit: false,
      }),
    ),
  );
  await settle();
  await settle();
  return {
    gets,
    host,
    unmount: async () => {
      globalThis.fetch = original;
      await act(async () => reactRoot.unmount());
      await act(async () => {
        toasts.dismiss();
        toasterRoot.unmount();
      });
      toasterHost.remove();
    },
  };
}

test("the real route answers an unreadable value with a bare 400 invalid-request", () => {
  const { status, body } = realInvalidBody();
  assert.equal(status, 400);
  assert.equal(body.code, "invalid-request");
  assert.equal(body.error, "Invalid request.");
});

test("a kept look the server cannot read is dropped once, with a notice, and the table loads", async () => {
  const page = await mountRefusing({ stored: true });
  assert.equal(page.gets.length, 2);
  assert.match(page.gets[0], /filter=/);
  assert.doesNotMatch(page.gets[1], /filter=/);
  assert.match(page.gets[1], /view=all/);
  assert.equal(window.localStorage.getItem(vs.storageKey("t-1", "all")), null);
  assert.doesNotMatch(page.host.textContent, /could not be loaded/i);
  assert.ok(
    document.body.textContent.includes(
      "These view settings no longer fit this table and were reset to the saved view.",
    ),
  );
  await page.unmount();
});

test("a second 400 after the reset fails the page, with no further load", async () => {
  const page = await mountRefusing({ stored: true, refuseAll: true });
  await settle();
  assert.equal(page.gets.length, 2);
  assert.match(page.host.textContent, /could not be loaded|try again/i);
  await page.unmount();
});

test("a 400 with no kept look fails the page at once, with no reset", async () => {
  const page = await mountRefusing({ stored: false, refuseAll: true });
  assert.equal(page.gets.length, 1);
  assert.doesNotMatch(document.body.textContent, /no longer fit/);
  await page.unmount();
});

test("closing the value box within the pause keeps what was typed", async () => {
  const initial = {
    ...SAVED,
    filters: [{ key: "name", op: "has", value: "" }],
  };
  const v = await mount({}, initial);
  await click(named("Filter"));
  const input = document.querySelector("input[aria-label='Value']");
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(input, "ab");
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  // The box closed (unmounted) before the pause ran out: only the unmount commit can keep "ab".
  assert.equal(document.querySelector("input[aria-label='Value']"), null);
  assert.equal(v.box.state.filters[0].value, "ab");
  await v.unmount();
});

// Review F3 and F4 on the mounted page, against the rows route's own parsing and refusals: every
// GET is read by the route's `pageQuery` and the row store's `readPage` (its condition checks run
// before any statement; the fake database answers the first statement by letting the row through),
// and a refusal is answered with the route's own body for it.
const ROUTE_TABLE = `
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: owner, label: Owner, type: person }
  - { key: due, label: Due, type: date }
views:
  - { id: all, name: All, kind: grid }
`;
const ROUTE_COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  { key: "owner", label: "Owner", type: "person" },
  { key: "due", label: "Due", type: "date" },
];
const ACCEPTED = Symbol("accepted");

/** What the route answers a GET of the rows: its 400 body for a refused condition, else a row. */
async function routeAnswer(path) {
  try {
    const query = routes.pageQuery(path);
    await rowsServer.readPage(
      {
        query: async () => {
          throw ACCEPTED;
        },
      },
      {
        storeId: "00000000-0000-4000-8000-000000000001",
        columns: ROUTE_COLUMNS,
        filter: query.filter ?? null,
      },
    );
  } catch (error) {
    if (error !== ACCEPTED) {
      const pub = transport.publicError(routes.tableRowsError(error));
      return {
        status: pub.status,
        body: { error: pub.message, code: pub.code },
      };
    }
  }
  return {
    status: 200,
    body: {
      rows: [
        { id: "r1", version: 1, cells: { name: "Alpha", due: "2026-11-02" } },
      ],
      nextCursor: null,
      marked: 0,
    },
  };
}

/**
 * The page on the route above; `stored` is a look kept in this browser for the view "all". `page`
 * (rows, people) replaces what an accepted rows answer holds.
 */
async function mountOnRoute(stored, page = null) {
  window.localStorage?.clear();
  if (stored)
    window.localStorage.setItem(
      vs.storageKey("t-1", "all"),
      JSON.stringify(stored),
    );
  const gets = [];
  const statuses = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (path) => {
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/api/auth/csrf") return json({ token: "t".repeat(40) });
    gets.push(decodeURIComponent(path));
    const answer = await routeAnswer(path);
    statuses.push(answer.status);
    if (page && answer.status === 200 && String(path).includes("/rows?"))
      return json({ ...answer.body, ...page });
    return json(answer.body, answer.status);
  };
  const toasterHost = document.createElement("div");
  document.body.append(toasterHost);
  const toasterRoot = createRoot(toasterHost);
  await act(async () =>
    toasterRoot.render(
      h(
        ThemeProvider,
        { storageKey: null, motionStorageKey: null },
        h(Toaster),
      ),
    ),
  );
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(view.TableAssetView, {
        state: { status: "ready", text: ROUTE_TABLE },
        tableId: "t-1",
        canEdit: false,
      }),
    ),
  );
  await settle();
  await settle();
  return {
    gets,
    statuses,
    host,
    unmount: async () => {
      globalThis.fetch = original;
      await act(async () => reactRoot.unmount());
      await act(async () => {
        toasts.dismiss();
        toasterRoot.unmount();
      });
      toasterHost.remove();
    },
  };
}

const showsTable = (page) => {
  assert.ok(
    page.host.querySelector("[data-slot='table-asset-view']"),
    "the table is shown",
  );
  assert.equal(
    page.host.querySelector("[data-slot='table-error']"),
    null,
    "no load error",
  );
  assert.doesNotMatch(
    document.body.textContent,
    /no longer fit/,
    "no reset notice",
  );
};

test("the route refuses a person value that is not a person id and half a date, with its 400", async () => {
  for (const filter of [
    [{ key: "owner", op: "is", value: "Ann" }],
    [{ key: "due", op: "lt", value: "2026-1" }],
  ]) {
    const answer = await routeAnswer(
      `/api/v1/tables/t-1/rows?limit=100&filter=${encodeURIComponent(JSON.stringify(filter))}`,
    );
    assert.equal(answer.status, 400, JSON.stringify(filter));
    assert.deepEqual(answer.body, {
      error: "Invalid request.",
      code: "invalid-request",
    });
  }
  assert.equal(
    (await routeAnswer("/api/v1/tables/t-1/rows?limit=100&view=all")).status,
    200,
  );
});

test("F3: a kept look naming a person by a name, not an id, never reaches the route; the rest of the look stays", async () => {
  const page = await mountOnRoute({
    ...SAVED,
    filters: [
      { key: "owner", op: "is", value: "Ann" },
      { key: "name", op: "has", value: "Al" },
    ],
  });
  assert.deepEqual(page.statuses, [200]);
  assert.match(page.gets[0], /"key":"name","op":"contains","value":"Al"/);
  assert.doesNotMatch(page.gets[0], /owner/);
  showsTable(page);
  await page.unmount();
});

test("F3: a half-typed date asks nothing of the route; the whole date is sent and the table stays", async () => {
  const page = await mountOnRoute({
    ...SAVED,
    filters: [{ key: "due", op: "before", value: "" }],
  });
  assert.deepEqual(page.gets, ["/api/v1/tables/t-1/rows?limit=100&view=all"]);
  await click(named("Filter"));
  const input = document.querySelector("input[aria-label='Value']");
  assert.ok(input, "a value box");
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  const type = async (text) => {
    await act(async () => {
      setter.call(input, text);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    await settle();
  };
  await type("2026-1");
  assert.deepEqual(page.statuses, [200]);
  assert.equal(
    document.querySelector("input[aria-label='Value']")?.value,
    "2026-1",
  );
  showsTable(page);
  await type("2026-12-01");
  assert.deepEqual(page.statuses, [200, 200]);
  assert.match(page.gets.at(-1), /"key":"due","op":"lt","value":"2026-12-01"/);
  showsTable(page);
  await page.unmount();
});

test("F4: hiding a column or changing the row height asks the route nothing new; the look is the person's own", async () => {
  const page = await mountOnRoute(null);
  assert.deepEqual(page.gets, ["/api/v1/tables/t-1/rows?limit=100&view=all"]);
  assert.equal(page.host.querySelector("[data-slot='table-only-you']"), null);
  await openOptions("columns");
  // One switch per column, in the columns' order: Order, Owner, Due.
  const switches = [...document.querySelectorAll("[role='switch']")];
  assert.equal(switches.length, ROUTE_COLUMNS.length);
  const dueSwitch = switches[2];
  await click(dueSwitch);
  await settle();
  // Escape closes View options before it opens again, as from the keyboard.
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  // Focus goes back to its button after the close; wait for it, as the popover test does, so
  // that late focus does not dismiss the next popover as "focus outside".
  await settle();
  // Not assert.equal: printing a DOM node of a failed check runs out of memory.
  assert.ok(
    !document.querySelector("[role='dialog']"),
    "one Escape closes View options",
  );
  await openOptions();
  assert.match(entry("columns").textContent, /1 hidden/);
  await click(named("Tall"));
  await settle();
  // Both are kept as the person's look, so the footer says so (the prototype's view holds them too)…
  assert.ok(
    page.host.querySelector("[data-slot='table-only-you']"),
    "Only you see this",
  );
  // …but the rows asked for are the saved view's, so nothing is asked again.
  assert.deepEqual(page.gets, ["/api/v1/tables/t-1/rows?limit=100&view=all"]);
  showsTable(page);
  await page.unmount();
});

test("while Find has text, the end of the short list reads no page by itself; only Load more reads one", async () => {
  window.localStorage?.clear();
  const gets = [];
  const observers = [];
  const originalFetch = globalThis.fetch;
  const originalObserver = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.connected = true;
      observers.push(this);
    }
    observe(target) {
      this.targets.push(target);
    }
    disconnect() {
      this.connected = false;
    }
  };
  // The end of the list comes into view: every watching observer reports it.
  const endInView = () =>
    act(async () => {
      for (const o of observers)
        if (o.connected)
          o.callback(
            o.targets.map((target) => ({ target, isIntersecting: true })),
          );
    });
  globalThis.fetch = async (path) => {
    const json = (body) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/api/auth/csrf") return json({ token: "t".repeat(40) });
    gets.push(path);
    const second = path.includes("after=");
    return json({
      rows: second
        ? [{ id: "r9", version: 1, cells: { name: "Alpha 9" } }]
        : [
            { id: "r0", version: 1, cells: { name: "Alpha 0" } },
            { id: "r1", version: 1, cells: { name: "Beta 1" } },
            { id: "r2", version: 1, cells: { name: "Gamma 2" } },
          ],
      nextCursor: second ? null : "c1",
      marked: 0,
    });
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    await act(async () =>
      reactRoot.render(
        h(view.TableAssetView, {
          state: {
            status: "ready",
            text: "title: Orders\ncolumns:\n  - { key: name, label: Order, type: text }\n",
          },
          tableId: "t-1",
          canEdit: false,
        }),
      ),
    );
    await settle();
    await click(named("Find"));
    const input = document.querySelector(
      "input[aria-label='Find in this table']",
    );
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    await act(async () => {
      setter.call(input, "Alpha");
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await settle();
    // DG-585 walk carry-over (1): while Find has text the grid is told there is no more, so it
    // stops watching its end; clearing Find tells it again and a fresh watch reads on.
    assert.ok(
      !observers.some((o) => o.connected),
      "the grid does not watch its end while Find has text",
    );
    await endInView();
    await settle();
    assert.equal(
      gets.filter((g) => g.includes("after=")).length,
      0,
      "the end in view reads no page while Find has text",
    );
    await click(named("Load more"));
    await settle();
    assert.equal(gets.filter((g) => g.includes("after=")).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.IntersectionObserver = originalObserver;
    await act(async () => reactRoot.unmount());
  }
});

// DG-585 follow-up: the person picker for person filters (the item's log). A person condition picks
// from the people list a person cell's picker uses, never free text; the chip names the person.
const fp = await load("src/managed/tables/table-filter-person.tsx");
const ADA = "0000000a-0000-4000-8000-00000000000a";
const BOB = "0000000b-0000-4000-8000-00000000000b";
const CAROL = "0000000c-0000-4000-8000-00000000000c";
const PERSON_COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  { key: "owner", label: "Owner", type: "person" },
];
const typeInto = (input, text) =>
  act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const personField = () =>
  document.querySelector("input[data-slot='table-filter-person']");
// An option reads as its name, then its detail line, if any (the avatar's initials are left out).
const optionText = (li) =>
  [...li.querySelectorAll("span[title]")].map((s) => s.textContent).join(" | ");
const personOptions = () =>
  [...document.querySelectorAll("[data-slot='table-filter-person-option']")]
    .filter((li) => !li.closest("[hidden]"))
    .map(optionText);
const personOption = (name) =>
  [...document.querySelectorAll("[data-slot='table-filter-person-option']")]
    .filter((li) => !li.closest("[hidden]"))
    .find((li) => optionText(li).split(" | ")[0] === name);
const personStatus = () =>
  document.querySelector("[data-slot='table-filter-person-status']")
    ?.textContent;
const chipTexts = () =>
  [...document.querySelectorAll("[data-slot='table-chip'] button")]
    .map((b) => b.textContent?.trim())
    .filter(Boolean);

/** The tools bar over a person column; `search` given: someone who may change the rows. */
async function mountPeople(search) {
  const names = { [ADA]: "Ada Lovelace", [BOB]: "Bob Byron" };
  const asked = [];
  const people = {
    known: [
      { id: BOB, name: "Bob Byron" },
      { id: ADA, name: "Ada Lovelace" },
    ],
    nameOf: (id) => names[id] ?? null,
    ...(search
      ? {
          search: async (q) => {
            asked.push(q);
            const found = search(q);
            // The page learns every name a search finds (table-asset-view.tsx).
            for (const p of found) names[p.id] = p.displayName;
            return found;
          },
        }
      : {}),
  };
  const v = await mount(
    { columns: PERSON_COLUMNS, people },
    { ...SAVED, filters: [{ key: "owner", op: "is", value: "" }] },
  );
  await click(named("Filter"));
  const field = personField();
  assert.ok(field, "a person field, not a text box");
  assert.equal(
    document.querySelector("input[aria-label='Value']:not([role='combobox'])"),
    null,
    "no free-text value box",
  );
  await act(async () => field.focus());
  return { ...v, asked, field };
}

test("W140: a person condition lists the people the page knows, by name, and searches from 2 letters for a row writer", async () => {
  const v = await mountPeople(() => [
    { id: CAROL, displayName: "Carol Cole", email: "carol@example.test" },
  ]);
  // "Me" heads the list (DG-585 "is me"), with its detail line.
  assert.deepEqual(personOptions(), [
    "Me | Whoever is looking",
    "Ada Lovelace",
    "Bob Byron",
  ]);
  assert.equal(personStatus(), "3 people");
  assert.deepEqual(v.asked, [], "nothing typed: no search");
  await typeInto(v.field, "c");
  assert.deepEqual(v.asked, []);
  await typeInto(v.field, "ca");
  await act(async () => new Promise((r) => setTimeout(r, 400)));
  assert.deepEqual(v.asked, ["ca"]);
  // The found person carries the sign-in address under the name, as in a person cell.
  assert.deepEqual(personOptions(), ["Carol Cole | carol@example.test"]);
  await v.unmount();
});

test("W141: picking a person sets the condition to the person id; the chip and the field show the name, never an email", async () => {
  const v = await mountPeople(() => [
    { id: CAROL, displayName: "Carol Cole", email: "carol@example.test" },
  ]);
  await typeInto(v.field, "ca");
  await act(async () => new Promise((r) => setTimeout(r, 400)));
  await click(personOption("Carol Cole"));
  assert.deepEqual(v.box.state.filters, [
    { key: "owner", op: "is", value: CAROL },
  ]);
  assert.equal(personField().value, "Carol Cole");
  assert.deepEqual(chipTexts(), ["Owner is Carol Cole"]);
  assert.doesNotMatch(chipTexts().join(" "), /@|0000/);
  await v.unmount();
});

test("W142: a reader picks from the people the table shows; there is no search and no address", async () => {
  const v = await mountPeople(null);
  await typeInto(v.field, "bo");
  await act(async () => new Promise((r) => setTimeout(r, 400)));
  assert.deepEqual(personOptions(), ["Bob Byron"]);
  assert.equal(personStatus(), "1 person");
  await typeInto(v.field, "zz");
  assert.deepEqual(personOptions(), []);
  assert.equal(personStatus(), "No one found");
  await typeInto(v.field, "ad");
  await click(personOption("Ada Lovelace"));
  assert.deepEqual(v.box.state.filters, [
    { key: "owner", op: "is", value: ADA },
  ]);
  assert.deepEqual(chipTexts(), ["Owner is Ada Lovelace"]);
  await v.unmount();
});

test('is me: "Me" heads the person list; picking it holds "@me", the field shows "Me", the chip reads "Owner is me" and "Owner is not me"', async () => {
  const v = await mountPeople(null);
  assert.equal(personOptions()[0], "Me | Whoever is looking");
  await click(personOption("Me"));
  assert.deepEqual(v.box.state.filters, [
    { key: "owner", op: "is", value: vs.FILTER_ME },
  ]);
  assert.equal(vs.FILTER_ME, "@me");
  assert.equal(personField().value, "Me");
  assert.deepEqual(chipTexts(), ["Owner is me"]);
  // Typing "me" still finds it; a name without "me" leaves it out.
  await typeInto(personField(), "ME");
  assert.deepEqual(personOptions(), ["Me | Whoever is looking"]);
  await typeInto(personField(), "bo");
  assert.deepEqual(personOptions(), ["Bob Byron"]);
  await v.unmount();
});

test("the list: known names matching the text, the held person first while nothing is typed, then found people, at most 20", () => {
  const known = [
    { id: BOB, name: "Bob Byron" },
    { id: ADA, name: "Ada Lovelace" },
    { id: CAROL, name: "" },
  ];
  const names = (entries) => entries.map((e) => e.name);
  assert.deepEqual(names(fp.filterPeopleEntries(known, "", [], "")), [
    "Me",
    "Ada Lovelace",
    "Bob Byron",
  ]);
  assert.deepEqual(
    names(fp.filterPeopleEntries(known, "", [], BOB.toUpperCase())),
    ["Bob Byron", "Me", "Ada Lovelace"],
  );
  // "Me" holds "@me", the person reading; held, it is listed once, first.
  assert.deepEqual(
    fp.filterPeopleEntries(known, "", [], "@me").map((e) => e.id),
    ["@me", ADA, BOB],
  );
  assert.deepEqual(names(fp.filterPeopleEntries(known, "me", [], "")), ["Me"]);
  assert.deepEqual(names(fp.filterPeopleEntries(known, "", [], "", "Ich")), [
    "Ich",
    "Ada Lovelace",
    "Bob Byron",
  ]);
  assert.deepEqual(names(fp.filterPeopleEntries(known, "LOVE", [], BOB)), [
    "Ada Lovelace",
  ]);
  const found = [
    { id: ADA.toUpperCase(), displayName: "Ada L.", email: "a@example.test" },
    { id: CAROL, displayName: "Carol Cole", email: null },
  ];
  assert.deepEqual(fp.filterPeopleEntries(known, "a", found, ""), [
    { id: ADA, name: "Ada Lovelace", email: null },
    { id: CAROL, name: "Carol Cole", email: null },
  ]);
  const many = Array.from({ length: 30 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    name: `Person ${String(i).padStart(2, "0")}`,
  }));
  assert.equal(fp.filterPeopleEntries(many, "", [], "").length, 20);
});

test("the status line: a count, 'Type 2 letters to search', 'Searching', 'No one found', a refused search", () => {
  const s = fp.filterPersonStatus;
  assert.equal(s("", 2, "short", true), "2 people");
  assert.equal(s("", 0, "short", true), "Type 2 letters to search");
  assert.equal(s("", 0, "short", false), "No one found");
  assert.equal(s("c", 0, "short", true), "Type 2 letters to search");
  assert.equal(s("ca", 1, "searching", true), "Searching");
  assert.equal(s("ca", 0, "found", true), "No one found");
  assert.equal(s("ca", 0, "failed", true), "Search is not available right now");
  assert.equal(s("ca", 1, "failed", true), "1 person");
  assert.equal(
    s("ca", 0, "limited", true),
    "Too many searches. Try again in a moment.",
  );
  assert.equal(s("ca", 3, "searching", false), "3 people");
});

test("W143: on the page a reader's picked person reaches the rows request as the id, is kept as the id, and the chip names them", async () => {
  const page = await mountOnRoute(
    { ...SAVED, filters: [{ key: "owner", op: "is", value: "" }] },
    {
      rows: [
        { id: "r1", version: 1, cells: { name: "Alpha", owner: ADA } },
        { id: "r2", version: 1, cells: { name: "Beta", owner: BOB } },
      ],
      people: { [ADA]: "Ada Lovelace", [BOB]: "Bob Byron" },
    },
  );
  // Half a condition is not sent.
  assert.doesNotMatch(page.gets[0], /owner/);
  await click(named("Filter"));
  const field = personField();
  assert.ok(field, "a person field");
  await act(async () => field.focus());
  assert.deepEqual(personOptions(), [
    "Me | Whoever is looking",
    "Ada Lovelace",
    "Bob Byron",
  ]);
  await click(personOption("Bob Byron"));
  await settle();
  assert.match(
    page.gets.at(-1),
    new RegExp(`"key":"owner","op":"is","value":"${BOB}"`),
  );
  assert.ok(
    page.statuses.every((s) => s === 200),
    page.statuses.join(","),
  );
  assert.equal(
    page.gets.filter((g) => g.includes("/people?")).length,
    0,
    "a reader never searches",
  );
  assert.ok(chipTexts().includes("Owner is Bob Byron"), chipTexts().join("|"));
  assert.match(
    window.localStorage.getItem(vs.storageKey("t-1", "all")) ?? "",
    new RegExp(BOB),
  );
  await page.unmount();
});
