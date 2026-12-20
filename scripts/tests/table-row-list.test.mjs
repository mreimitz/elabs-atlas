/**
 * DG-585 (phone): on a phone-width screen the table page shows its rows as a list; each row is a
 * button of at least 44 px with its name and up to three of its other values (not text, not
 * empty, not hidden); one tap opens the row, whose close, previous and next are 44 px targets
 * there too. Under jsdom with the real components; the server is a scripted fetch.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-row-list.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { act, createElement: h } = await import("react");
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

const labels = await load("src/managed/tables/labels.ts");
const list = await load("src/managed/tables/table-row-list.tsx");
// The page and the session seam from one module graph (one React context).
const view = await load("scripts/tests/helpers/table-row-panel-entry.ts");

const ANN = "11111111-1111-4111-8111-111111111111";
const personName = (id) => (id === ANN ? "Ann Example" : null);
const COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  { key: "note", label: "Note", type: "text" },
  { key: "status", label: "Status", type: "choice", options: ["Open", "Done"] },
  { key: "owner", label: "Owner", type: "person" },
  { key: "due", label: "Due", type: "date" },
  { key: "hours", label: "Hours", type: "number" },
];
const ROWS = [
  {
    id: "r-1",
    version: 1,
    cells: {
      name: "First",
      note: "a long note",
      status: "Open",
      owner: ANN,
      due: "2026-12-24",
      hours: 3,
    },
  },
  { id: "r-2", version: 1, cells: { name: "Second", status: "", hours: 0 } },
  { id: "r-3", version: 1, cells: { status: "Done" } },
];

const settle = (ms = 30) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const click = (el) =>
  act(async () => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
const reply = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

async function mount(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const render = (more) =>
    act(async () =>
      reactRoot.render(
        h(list.TableRowList, {
          columns: COLUMNS,
          rows: ROWS,
          personName,
          onOpenRow: () => undefined,
          ...props,
          ...more,
        }),
      ),
    );
  await render();
  return {
    host,
    render,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

test("a row shows its name and up to three values that are not text, not empty and not hidden", () => {
  const keys = (row, hidden) =>
    list.listColumns(row, COLUMNS, hidden).map((c) => c.key);
  // The name and the note are text; the fourth value (hours) is past the three.
  assert.deepEqual(keys(ROWS[0]), ["status", "owner", "due"]);
  // A hidden column gives its place to the next one.
  assert.deepEqual(keys(ROWS[0], ["owner"]), ["status", "due", "hours"]);
  // An empty choice is left out; a zero is a value.
  assert.deepEqual(keys(ROWS[1]), ["hours"]);
  assert.equal(list.LIST_VALUES, 3);
});

test("each row is one button with its name in bold and its values; a tap opens that row", async () => {
  const opened = [];
  const page = await mount({ onOpenRow: (id) => opened.push(id) });
  try {
    const buttons = [
      ...page.host.querySelectorAll(
        "[data-slot='table-row-list'] button[data-row-id]",
      ),
    ];
    assert.deepEqual(
      buttons.map((b) => b.getAttribute("data-row-id")),
      ["r-1", "r-2", "r-3"],
    );
    assert.equal(
      page.host.querySelector("ul")?.getAttribute("aria-label"),
      labels.TABLE_LABELS.rowList,
    );
    const titles = buttons.map(
      (b) =>
        b.querySelector("strong[data-slot='table-row-list-title']")
          ?.textContent,
    );
    // A row with no name reads "Untitled", as the opened row does.
    assert.deepEqual(titles, ["First", "Second", "Untitled"]);
    const first = buttons[0];
    assert.equal(
      first.querySelector("[data-column='status']")?.textContent,
      "Status: Open",
    );
    // A person shows by name, never by id.
    assert.equal(
      first.querySelector("[data-column='owner']")?.textContent,
      "Owner: Ann Example",
    );
    assert.ok(!first.textContent.includes(ANN));
    assert.equal(first.querySelector("[data-column='note']"), null);
    // Every row is a 44 px touch target.
    for (const b of buttons) assert.match(b.className, /(^|\s)min-h-11(\s|$)/);
    await click(buttons[1]);
    assert.deepEqual(opened, ["r-2"]);
    await page.render({ openRowId: "r-2" });
    assert.equal(buttons[1].getAttribute("aria-current"), "true");
    assert.equal(buttons[0].getAttribute("aria-current"), null);
  } finally {
    await page.unmount();
  }
});

test('a value from an "Only for us" column carries the eye mark, as the grid\'s header does', async () => {
  const page = await mount({
    columns: COLUMNS.map((c) =>
      c.key === "status" ? { ...c, internal: true } : c,
    ),
  });
  try {
    const first = page.host.querySelector("button[data-row-id='r-1']");
    const status = first.querySelector("[data-column='status']");
    const mark = status.querySelector("[data-slot='table-row-list-internal']");
    assert.ok(mark, "the internal column's value is marked");
    assert.equal(mark.getAttribute("role"), "img");
    assert.equal(mark.getAttribute("aria-label"), labels.INTERNAL_LABELS.icon);
    assert.equal(
      mark.parentElement.getAttribute("title"),
      labels.INTERNAL_LABELS.iconTitle,
    );
    assert.equal(
      first.querySelectorAll("[data-slot='table-row-list-internal']").length,
      1,
      "only that column's value is marked",
    );
  } finally {
    await page.unmount();
  }
});

test("loading shows grey bars, an empty list says so, and more rows are read near the end", async () => {
  const asked = [];
  const page = await mount({ loading: true });
  try {
    assert.equal(
      page.host
        .querySelector("[data-slot='table-row-list']")
        ?.getAttribute("data-state"),
      "loading",
    );
    assert.equal(page.host.querySelectorAll("button").length, 0);
    await page.render({ loading: false, rows: [] });
    assert.equal(
      page.host.querySelector("[data-slot='table-row-list'] p")?.textContent,
      labels.TABLE_LABELS.listEmpty,
    );
    // A list that does not fill the screen asks for the next page at once, and only once
    // while that page is read. (Each render names loading: false; mount's loading: true
    // would hold otherwise, and a list still loading its first page asks for no more.)
    await page.render({
      loading: false,
      rows: ROWS,
      hasMore: true,
      onLoadMore: () => asked.push(true),
    });
    assert.equal(asked.length, 1);
    await page.render({
      loading: false,
      rows: ROWS,
      hasMore: true,
      loadingMore: true,
      onLoadMore: () => asked.push(true),
    });
    assert.equal(asked.length, 1);
    assert.equal(
      page.host.querySelector("[role='status']")?.textContent,
      labels.TABLE_LABELS.loadingMore,
    );
    await page.render({
      loading: false,
      rows: ROWS,
      hasMore: false,
      loadingMore: false,
      onLoadMore: () => asked.push(true),
    });
    assert.equal(asked.length, 1, "no more rows, nothing more asked");
  } finally {
    await page.unmount();
  }
});

test("on a phone the page shows the list, not the grid, and a tap opens the row full width", async () => {
  const original = { fetch: globalThis.fetch, media: window.matchMedia };
  const phone = (query) => ({
    matches: query === "(max-width: 767px)",
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  window.matchMedia = phone;
  globalThis.matchMedia = phone;
  const asked = [];
  globalThis.fetch = async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply(200, { token: "t".repeat(40) });
    asked.push({ method: init.method ?? "GET", path });
    if (/\/changes\?/.test(path))
      return reply(200, {
        documentId: "t-1",
        rowId: "r-2",
        hiddenColumns: [],
        changes: [],
        nextBefore: null,
      });
    return reply(200, {
      rows: ROWS,
      nextCursor: null,
      marked: 0,
      people: { [ANN]: "Ann Example" },
    });
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    await act(async () =>
      reactRoot.render(
        h(
          view.GateSessionProvider,
          { value: null },
          h(view.TableAssetView, {
            state: {
              status: "ready",
              text: `
title: Orders
columns:
${COLUMNS.map((c) => `  - { key: ${c.key}, label: ${c.label}, type: ${c.type}${c.options ? `, options: [${c.options.join(", ")}]` : ""} }`).join("\n")}
views:
  - { id: all, name: All orders, kind: grid }
`,
            },
            tableId: "t-1",
            canEdit: false,
          }),
        ),
      ),
    );
    await settle(60);
    assert.equal(host.querySelector("[data-slot='table-grid']"), null);
    const buttons = [
      ...host.querySelectorAll(
        "[data-slot='table-row-list'] button[data-row-id]",
      ),
    ];
    assert.equal(buttons.length, 3);
    assert.equal(
      buttons[0].querySelector("[data-column='owner']")?.textContent,
      "Owner: Ann Example",
      "the rows answer's names reach the list",
    );
    await click(buttons[1]);
    await settle();
    const panel = document.querySelector("[data-slot='table-row-panel']");
    assert.ok(panel, "the tap opened the row");
    assert.equal(
      panel.querySelector("[data-slot='table-row-title']")?.textContent,
      "Second",
    );
    assert.ok(
      asked.every((a) => a.method === "GET"),
      "the phone list sends no write",
    );
    await click(panel.querySelector("[data-slot='sheet-close']"));
    await settle();
    assert.equal(document.querySelector("[data-slot='table-row-panel']"), null);
    // Radix runs onCloseAutoFocus under jsdom too: the focus goes back to the row in the list.
    assert.equal(
      document.activeElement?.getAttribute("data-row-id"),
      "r-2",
      "Close gives the focus back to the row it opened",
    );
  } finally {
    globalThis.fetch = original.fetch;
    window.matchMedia = original.media;
    globalThis.matchMedia = original.media;
    await act(async () => reactRoot.unmount());
    host.remove();
  }
});

test("on a phone the opened row's close, previous and next are 44 px targets", () => {
  const source = readFileSync(
    `${root}src/managed/tables/table-row-panel.tsx`,
    "utf8",
  );
  for (const slot of ["table-row-previous", "table-row-next"]) {
    const at = source.indexOf(`data-slot="${slot}"`);
    assert.ok(at > 0, slot);
    assert.match(
      source.slice(at, at + 400),
      /className="max-md:size-11"/,
      `${slot} is 44 px on a phone`,
    );
  }
  assert.match(
    source,
    /max-md:\[&>\[data-slot=sheet-close\]\]:size-11/,
    "the close button is 44 px on a phone",
  );
});
