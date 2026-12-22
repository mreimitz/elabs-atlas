/**
 * DG-585: the same rows read again (a column deleted, rows restored) keep the sheet on screen
 * until the answer comes: it never blinks to the grey bars. An edit made while the answer is on
 * its way is not overwritten by it: the rows are asked for once more. The real table page under
 * jsdom against a scripted server that answers the second read only when the test says so.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-reread.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
// The page and the client seam from one module graph, so the page uses the client given here.
const view = (
  await runnerImport(`${root}scripts/tests/helpers/table-row-panel-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const TABLE = `table: 1
title: Orders
one: order
columns:
  - { key: name, label: Order, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Done] }
  - { key: note, label: Note, type: text }
views:
  - { id: all, name: All, kind: grid }
`;
const settle = (ms = 60) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const key = (target, name) =>
  act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
const reply = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ETag: '"1"' },
  });

/** The page with two rows; `reads` holds each rows request, the first answered at once. */
async function withPage(run) {
  const cells = {
    "r-1": { name: "Alpha", status: "Open" },
    "r-2": { name: "Beta", status: "Open" },
  };
  const answer = () => ({
    rows: Object.entries(cells).map(([id, c]) => ({
      id,
      version: 1,
      cells: { ...c },
    })),
    nextCursor: null,
    marked: 0,
    people: {},
  });
  const reads = [];
  view.configureManaged({
    client: {
      getDocument: async () => ({
        value: { id: "t-1", headRevisionId: "rev-1" },
        etag: '"1"',
      }),
      getRevision: async () => ({ id: "rev-1", yaml: TABLE }),
      saveRevision: async (_id, body) => ({
        value: { id: "rev-2", yaml: body.yaml },
        etag: '"2"',
      }),
    },
  });
  const original = globalThis.fetch;
  globalThis.fetch = async (path, init = {}) => {
    const url = String(path);
    if (url === "/api/auth/csrf") return reply({ token: "t".repeat(40) });
    if (init.method === "PATCH") {
      const body = JSON.parse(init.body);
      for (const r of body.rows) Object.assign(cells[r.rowId], r.cells);
      return reply({
        seq: 1,
        marked: 0,
        rows: body.rows.map((r) => ({ id: r.rowId, version: r.version + 1 })),
      });
    }
    if (/\/tables\/t-1\/rows/.test(url)) {
      if (reads.length === 0) {
        reads.push({ url });
        return reply(answer());
      }
      // What the server knew when it was asked, sent when the test lets it go.
      const known = answer();
      return new Promise((resolve) =>
        reads.push({ url, send: () => resolve(reply(known)) }),
      );
    }
    return reply({}, 404);
  };
  // jsdom lays nothing out; the grid's virtualizer draws rows only in a box with a size.
  const proto = window.HTMLElement.prototype;
  const sizes = { offsetHeight: 600, offsetWidth: 800 };
  const before = Object.keys(sizes).map((name) => [
    name,
    Object.getOwnPropertyDescriptor(proto, name),
  ]);
  for (const [name, size] of Object.entries(sizes))
    Object.defineProperty(proto, name, {
      configurable: true,
      get: () => size,
    });
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const cell = (row, column) =>
    host.querySelector(`[data-grid-row='${row}'][data-grid-col='${column}']`);
  const names = () => ["r-1", "r-2"].map((r) => cell(r, "name")?.textContent);
  try {
    window.localStorage?.clear?.();
    await act(async () =>
      reactRoot.render(
        h(view.TableAssetView, {
          state: { status: "ready", text: TABLE },
          tableId: "t-1",
          canEdit: true,
        }),
      ),
    );
    await settle(80);
    assert.equal(reads.length, 1);
    assert.match(names()[0], /Alpha/);
    // Note's column menu, then Delete: a change of the table, after which its rows are read again.
    const trigger = host.querySelector(
      "thead th[data-column='note'] button[aria-haspopup='menu']",
    );
    await act(async () => trigger.focus());
    await key(trigger, "Enter");
    await settle();
    const remove = [...document.querySelectorAll("[role='menuitem']")].find(
      (item) => item.textContent.trim() === "Delete",
    );
    assert.ok(remove, "the menu offers Delete");
    await act(async () => remove.click());
    await settle(120);
    assert.equal(reads.length, 2, "the rows are asked for again");
    await run({ cell, names, reads, cells });
  } finally {
    globalThis.fetch = original;
    await act(async () => reactRoot.unmount());
    host.remove();
    for (const [name, descriptor] of before)
      if (descriptor) Object.defineProperty(proto, name, descriptor);
      else delete proto[name];
  }
}

test("the rows stay on screen while they are read again, then the answer replaces them", () =>
  withPage(async ({ names, reads }) => {
    assert.match(names()[0] ?? "", /Alpha/, "no blink to the grey bars");
    assert.match(names()[1] ?? "", /Beta/);
    await act(async () => reads[1].send());
    await settle();
    assert.match(names()[0], /Alpha/);
    assert.equal(reads.length, 2, "one answer is enough");
  }));

test("an edit made meanwhile is not overwritten: the rows are asked for once more", () =>
  withPage(async ({ cell, reads }) => {
    const status = cell("r-1", "status");
    assert.ok(
      status,
      "the row can be worked in while the answer is on its way",
    );
    const search = () => document.querySelector("input[role='combobox']");
    await key(status, "D");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(search(), "Done");
      search().dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await settle();
    await key(search(), "Enter");
    await settle(120);
    assert.match(cell("r-1", "status").textContent, /Done/);
    await act(async () => reads[1].send());
    await settle();
    assert.match(
      cell("r-1", "status").textContent,
      /Done/,
      "the older answer is not shown",
    );
    assert.equal(reads.length, 3, "asked once more");
    await act(async () => reads[2].send());
    await settle();
    assert.match(cell("r-1", "status").textContent, /Done/);
    assert.equal(reads.length, 3);
  }));
