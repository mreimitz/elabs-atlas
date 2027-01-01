/**
 * DG-589: the real table page under jsdom, following other people's changes from a scripted
 * stream. In a sorted view the rows keep their place, values change in place and are tinted for
 * two seconds (this person's own never are), and "2 rows changed by others" waits with Show. A
 * typed value that met someone else's is asked about, in the grid and in the opened row, and is
 * neither lost nor written before the answer. Too many people: the line says so. Who is here is
 * drawn by the page's bar alone.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-live-page.test.mjs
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
const { module: page } = await runnerImport(
  `${root}scripts/tests/helpers/table-row-panel-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);

const ME = "0b6c2f4e-8a1d-4c3e-9f7a-2d5e6b7c8a90";
const CYRIL = "5f1e2d3c-4b5a-4968-8776-655443322110";
const PEOPLE = [{ id: CYRIL, displayName: "Cyril Frei" }];
const TEXT = (view = "") => `
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Done] }
  - { key: days, label: Days, type: number }
  - { key: notes, label: Notes, type: text }
views:
  - { id: v, name: All, kind: grid${view} }
`;
const BY_DAYS = ", sort: { key: days }";

const settle = (ms = 40) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

/** The page over a scripted server. `answer` answers each write; the stream is sent by `change`. */
async function mount({ view = "", refuse, answer } = {}) {
  const json = (status, body) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  const rows = [
    ["r-1", "Alpha", 1],
    ["r-2", "Beta", 2],
    ["r-3", "Gamma", 3],
  ].map(([id, name, days], i) => ({
    id,
    version: 1,
    position: String(i + 1),
    cells: { name, status: "Open", days, notes: "Call" },
  }));
  let out;
  let seq = 1;
  const writes = [];
  const reads = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (path, init = {}) => {
    const url = String(path);
    if (url === "/api/auth/csrf") return json(200, { token: "t".repeat(40) });
    if (init.method === "PATCH") {
      const body = JSON.parse(init.body);
      writes.push(body.rows);
      return json(
        ...(answer?.(body.rows, writes.length) ?? [
          200,
          {
            seq: ++seq,
            marked: 0,
            rows: body.rows.map((r) => ({
              id: r.rowId,
              version: r.version + 1,
            })),
          },
        ]),
      );
    }
    if (/\/changes\?/.test(url) && !/\/rows\//.test(url)) {
      if (init.headers?.Accept !== "text/event-stream")
        return json(200, {
          changes: [],
          changeSeq: 1,
          more: false,
          people: [],
        });
      if (refuse) return json(refuse.status, { code: refuse.code });
      return new Response(
        new ReadableStream({
          start(controller) {
            out = controller;
            init.signal?.addEventListener("abort", () => {
              try {
                controller.close();
              } catch {
                // Closed already.
              }
            });
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    }
    reads.push(url);
    return json(200, {
      rows,
      nextCursor: null,
      marked: 0,
      people: {},
      changeSeq: 1,
    });
  };
  const proto = window.HTMLElement.prototype;
  const sizes = {};
  for (const [name, size] of [
    ["offsetHeight", 600],
    ["offsetWidth", 800],
  ]) {
    sizes[name] = Object.getOwnPropertyDescriptor(proto, name);
    Object.defineProperty(proto, name, { configurable: true, get: () => size });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  window.localStorage.clear();
  await act(async () =>
    reactRoot.render(
      h(
        page.GateSessionProvider,
        {
          value: {
            version: 2,
            mode: "managed",
            subject: { id: ME, tenantId: "t", displayName: "Ann Example" },
            userAuthorizationEnforced: true,
            deploymentRole: "employee",
            capabilities: {},
          },
        },
        h(page.TableAssetView, {
          state: { status: "ready", text: TEXT(view) },
          tableId: "t-live",
          revisionId: "rev-1",
          canEdit: true,
        }),
      ),
    ),
  );
  await settle(80);
  const cell = (id, key) =>
    host.querySelector(`[data-grid-row='${id}'][data-grid-col='${key}']`);
  return {
    host,
    writes,
    reads,
    cell,
    text: (id, key) => cell(id, key)?.textContent.trim(),
    ids: () => [
      ...new Set(
        [...host.querySelectorAll("[data-grid-row][data-grid-col='name']")].map(
          (c) => c.getAttribute("data-grid-row"),
        ),
      ),
    ],
    waiting: () => host.querySelector("[data-slot='table-live-waiting']"),
    asked: () => document.querySelector("[data-slot='table-clash']"),
    /** Sends changes as [row, cells, author] in one frame. */
    async change(...list) {
      const changes = list.map(([rowId, values, author = CYRIL, version]) => ({
        seq: ++seq,
        rowId,
        op: "set",
        keys: Object.keys(values),
        author,
        via: "app",
        at: "2026-12-22T09:00:00Z",
        version: version ?? seq,
        values,
      }));
      await act(async () => {
        out.enqueue(
          new TextEncoder().encode(
            `id: ${seq}\nevent: changes\ndata: ${JSON.stringify({ changes, people: PEOPLE, changeSeq: seq })}\n\n`,
          ),
        );
        await new Promise((r) => setTimeout(r, 30));
      });
    },
    async unmount() {
      await act(async () => reactRoot.unmount());
      host.remove();
      globalThis.fetch = original;
      for (const [name, was] of Object.entries(sizes))
        if (was) Object.defineProperty(proto, name, was);
        else delete proto[name];
    },
  };
}

const press = (target, key) =>
  act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
const type = (input, value) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(input),
      "value",
    ).set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const button = (within, name) =>
  [...within.querySelectorAll("button")].find(
    (b) => b.textContent.trim() === name,
  );
const click = (target) => act(async () => target.click());
/** Opens the grid's own editor in a text cell and types. */
async function typeInto(v, id, key, value) {
  await act(async () => v.cell(id, key).focus());
  await act(async () =>
    v
      .cell(id, key)
      .dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true })),
  );
  const input = v.cell(id, key).querySelector("input, textarea");
  assert.ok(input, "the cell's editor opened");
  await act(async () => input.focus());
  await type(input, value);
  return input;
}

test("sorted by days, two changes by others keep the rows where they are, show and tint their values, and wait for Show", async () => {
  const v = await mount({ view: BY_DAYS });
  try {
    assert.deepEqual(v.ids(), ["r-1", "r-2", "r-3"]);
    assert.ok(v.waiting() === null);
    await v.change(["r-1", { days: 9 }], ["r-2", { days: 8 }]);
    assert.deepEqual(v.ids(), ["r-1", "r-2", "r-3"], "nobody's row moves");
    assert.equal(v.text("r-1", "days"), "9");
    assert.match(v.waiting().textContent, /^2 rows changed by others/);
    assert.ok(v.cell("r-1", "days").hasAttribute("data-live-tint"));
    assert.ok(!v.cell("r-1", "name").hasAttribute("data-live-tint"));
    // A waiting row's other values go on updating where it stands.
    await v.change(["r-1", { notes: "Paid" }]);
    assert.equal(v.text("r-1", "notes"), "Paid");
    assert.deepEqual(v.ids(), ["r-1", "r-2", "r-3"]);
    await click(button(v.waiting(), "Show"));
    assert.deepEqual(v.ids(), ["r-3", "r-2", "r-1"]);
    assert.ok(v.waiting() === null, "the words and Show are gone");
    await settle(2100);
    assert.ok(v.host.querySelector("[data-live-tint]") === null, "2 seconds");
  } finally {
    await v.unmount();
  }
});

test("this person's own changes are never tinted, not even when the stream brings them back", async () => {
  const v = await mount();
  try {
    await v.change(["r-1", { days: 4 }, ME]);
    assert.equal(v.text("r-1", "days"), "4");
    assert.ok(v.host.querySelector("[data-live-tint]") === null);
    const css = readFileSync(
      `${root}src/managed/tables/table-live.css`,
      "utf8",
    );
    const still = css.slice(css.indexOf("prefers-reduced-motion: reduce"));
    assert.match(still, /animation: none/);
    assert.match(still, /background-color:/);
    assert.doesNotMatch(css, /:has\(/);
  } finally {
    await v.unmount();
  }
});

test("typing in a cell goes on while others change it; then the person is asked, and Keep mine writes over the version seen", async () => {
  const v = await mount();
  try {
    const input = await typeInto(v, "r-1", "notes", "Call the harbour");
    await v.change(["r-1", { notes: "Call the office" }], ["r-2", { days: 7 }]);
    assert.equal(v.text("r-2", "days"), "7");
    const now = v.cell("r-1", "notes").querySelector("input, textarea");
    assert.ok(now === input, "the same editor is still open");
    assert.equal(now.value, "Call the harbour", "with what was typed");
    await press(now, "Enter");
    await settle();
    assert.equal(v.writes.length, 0, "nothing is written before the answer");
    assert.match(
      v.asked().textContent,
      /^Cyril Frei changed this to “Call the office” while you were typing\./,
    );
    assert.match(v.asked().textContent, /You typed “Call the harbour”\./);
    assert.ok(button(v.asked(), "Use Cyril’s"));
    await click(button(v.asked(), "Keep mine"));
    await settle();
    assert.ok(v.asked() === null);
    assert.deepEqual(v.writes, [
      [{ rowId: "r-1", version: 2, cells: { notes: "Call the harbour" } }],
    ]);
    assert.equal(v.text("r-1", "notes"), "Call the harbour");
  } finally {
    await v.unmount();
  }
});

test("a typed value the server refuses because the cell changed is asked about the same way; Use Cyril's writes nothing more", async () => {
  const v = await mount({
    answer: (rows, n) =>
      n === 1
        ? [
            409,
            {
              error: "A row changed since it was read. Nothing was saved.",
              code: "cell-changed",
              requestId: "q",
              rows: [
                {
                  id: "r-1",
                  found: true,
                  version: 5,
                  cells: { notes: "Theirs" },
                  authors: {
                    notes: { actor: CYRIL, at: "2026-12-22T09:00:00Z" },
                  },
                },
              ],
            },
          ]
        : undefined,
  });
  try {
    // The names of the people are known from their changes.
    await v.change(["r-3", { days: 5 }]);
    const input = await typeInto(v, "r-1", "notes", "Mine");
    await press(input, "Enter");
    await settle(80);
    assert.equal(v.writes.length, 1);
    assert.match(
      v.asked()?.textContent ?? "",
      /^Cyril Frei changed this to “Theirs” while you were typing\./,
    );
    await click(button(v.asked(), "Use Cyril’s"));
    await settle();
    assert.ok(v.asked() === null);
    assert.equal(v.writes.length, 1);
    assert.equal(v.text("r-1", "notes"), "Theirs");
  } finally {
    await v.unmount();
  }
});

test("the opened row asks under the value being typed; leaving the box writes nothing; Keep mine saves mine", async () => {
  const v = await mount();
  try {
    await click(
      v.host.querySelector(
        "[data-grid-row='r-1'] [data-slot='table-open-row']",
      ),
    );
    await settle();
    const field = () =>
      document.querySelector(
        "[data-column='notes'] input[data-slot='table-row-field']",
      );
    await act(async () => field().focus());
    await type(field(), "Mine");
    await v.change(["r-1", { notes: "Theirs" }]);
    assert.equal(field().value, "Mine", "what was typed stays");
    const box = () =>
      document.querySelector("[data-column='notes'] [data-slot='table-clash']");
    assert.match(box().textContent, /^Cyril Frei changed this to “Theirs”/);
    await act(async () => field().blur());
    await settle();
    assert.equal(v.writes.length, 0, "not written before the answer");
    assert.equal(
      document.querySelectorAll("[data-slot='table-clash']").length,
      1,
    );
    await click(button(box(), "Keep mine"));
    await settle();
    assert.ok(box() === null);
    assert.equal(v.writes.length, 1);
    assert.deepEqual(v.writes[0][0].cells, { notes: "Mine" });
    assert.equal(v.writes[0][0].version, 2);

    // Typing nothing: the value just follows.
    await act(async () => field().focus());
    await v.change(["r-1", { notes: "Newer" }, CYRIL, 9]);
    assert.equal(field().value, "Newer");
    assert.ok(box() === null);

    // And theirs: the box takes the other value, nothing is written.
    await type(field(), "Mine again");
    await v.change(["r-1", { notes: "Newest" }, CYRIL, 10]);
    await click(button(box(), "Use Cyril’s"));
    assert.equal(field().value, "Newest");
    assert.equal(v.writes.length, 1);
  } finally {
    await v.unmount();
  }
});

test("too many people: the line says so once; the table draws no presence of its own", async () => {
  const v = await mount({ refuse: { status: 429, code: "capacity-exceeded" } });
  try {
    const line = v.host.querySelector("[data-slot='table-live-paused']");
    assert.equal(
      line.textContent,
      "Live changes paused: many people are working here. Updating every 10 seconds.",
    );
  } finally {
    await v.unmount();
  }
  const quiet = await mount({
    refuse: { status: 503, code: "table-live-disabled" },
  });
  try {
    assert.ok(
      quiet.host.querySelector("[data-slot='table-live-paused']") === null,
    );
  } finally {
    await quiet.unmount();
  }
  // Who is here is PresenceAvatars, drawn by the page around the table: no table file draws it,
  // and people reach it only through the presence store.
  for (const file of [
    "table-asset-view.tsx",
    "table-grid.tsx",
    "table-live-note.tsx",
    "table-live-page.ts",
    "table-tools.tsx",
  ])
    assert.doesNotMatch(
      readFileSync(`${root}src/managed/tables/${file}`, "utf8"),
      /PresenceAvatars|PeopleList|FaceStack|AvatarGroup|markerColor|data-viewer/,
      file,
    );
});
