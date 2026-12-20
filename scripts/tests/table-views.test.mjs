/**
 * DG-585 (Views slice): saved views. "Save for everyone" (V1 to V3): the person's filter, sort,
 * group and hidden columns become the view's, through the one define path (`defineTable` from
 * `src/spec/table-define.mjs`, the code the MCP `table define` verb runs), saved as a new revision
 * with the editor's save; row height alone never offers it; a reader gets no Save; "is not empty",
 * which the table format cannot hold, is refused with its reason.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-views.test.mjs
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
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const labels = await load("src/managed/tables/labels.ts");
const client = await load("src/managed/tables/table-client.ts");
const vs = await load("src/managed/tables/table-view-state.ts");
const save = await load("src/managed/tables/table-view-save.ts");
const view = await load("src/managed/tables/table-asset-view.tsx");

const BLOCK = `# Orders we track
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Done] }
  - { key: days, label: Days, type: number }
views:
  # the one everyone starts from
  - id: all
    name: All orders
    kind: grid
`;
const COLUMNS = client.readTableDefinition(BLOCK).columns;
const SAVED = vs.savedViewState(
  client.readTableDefinition(BLOCK).views[0],
  COLUMNS,
);

// --- What a save writes ----------------------------------------------------------------------

test("row height alone never differs; filter, sort, group and hidden columns each do; a half-typed condition does not", () => {
  assert.equal(vs.shapeDiffers({ ...SAVED, rowHeight: 56 }, SAVED), false);
  assert.equal(
    vs.shapeDiffers(
      { ...SAVED, filters: [{ key: "status", op: "is", value: "Open" }] },
      SAVED,
    ),
    true,
  );
  assert.equal(
    vs.shapeDiffers({ ...SAVED, sort: { key: "days", desc: true } }, SAVED),
    true,
  );
  assert.equal(vs.shapeDiffers({ ...SAVED, group: "status" }, SAVED), true);
  assert.equal(vs.shapeDiffers({ ...SAVED, hidden: ["days"] }, SAVED), true);
  assert.equal(
    vs.shapeDiffers(
      { ...SAVED, filters: [{ key: "name", op: "has", value: "" }] },
      SAVED,
    ),
    false,
    "a condition with nothing typed is never saved",
  );
});

test("the save sets the four parts of the view, an empty part taken off, never row height", () => {
  const ops = save.saveLookOperations("all", {
    filters: [
      { key: "status", op: "is", value: "Open" },
      { key: "name", op: "empty", value: "" },
      { key: "name", op: "has", value: "" },
    ],
    sort: { key: "days", desc: true },
    group: null,
    hidden: [],
    rowHeight: 56,
  });
  assert.deepEqual(ops, [
    {
      op: "setView",
      id: "all",
      set: {
        filters: [
          { key: "status", op: "is", value: "Open" },
          { key: "name", op: "empty" },
        ],
        sort: { key: "days", desc: true },
        group: null,
        hidden: null,
      },
    },
  ]);
});

test('"is not empty" is refused with its reason: the table format cannot hold it', () => {
  assert.throws(
    () =>
      save.saveLookOperations("all", {
        ...SAVED,
        filters: [{ key: "name", op: "notEmpty", value: "" }],
      }),
    (error) =>
      error instanceof save.ViewSaveRefused &&
      save.viewSaveMessage(error) === labels.VIEW_LABELS.notEmptyNotSaved,
  );
  assert.equal(
    labels.VIEW_LABELS.notEmptyNotSaved,
    "“Is not empty” cannot be saved in a view. Take that condition off first.",
  );
});

function stubDeps(head, { unsaved = null, documentId = "t-1" } = {}) {
  const calls = { saves: [], opened: [] };
  const loaded = {
    document: { id: "t-1", kind: "table", headRevisionId: head.id },
    etag: '"e1"',
    head,
  };
  const editing = {
    settle: async () => unsaved,
    store: { get: () => ({ documentId, loaded }) },
    reviewBase: () => undefined,
    open: (next) => calls.opened.push(next),
  };
  const api = {
    saveRevision: async (id, input, etag) => {
      calls.saves.push({ id, input, etag });
      return { value: { id: "rev-2", yaml: input.yaml }, etag: '"e2"' };
    },
  };
  return { calls, deps: { client: () => api, editing: () => editing } };
}

test("Save for everyone writes the view through defineTable as a new revision on the held head, comments kept, and opens it", async () => {
  const { calls, deps } = stubDeps({ id: "rev-1", yaml: BLOCK });
  const look = {
    ...SAVED,
    filters: [{ key: "status", op: "is", value: "Open" }],
    sort: { key: "days", desc: true },
    hidden: ["days"],
  };
  await save.saveDefinition(
    "t-1",
    save.saveLookOperations("all", look),
    labels.VIEW_LABELS.summarySaved("All orders"),
    deps,
  );
  assert.equal(calls.saves.length, 1);
  const [sent] = calls.saves;
  assert.equal(sent.id, "t-1");
  assert.equal(sent.etag, '"e1"');
  assert.equal(sent.input.expectedRevisionId, "rev-1");
  assert.equal(sent.input.summary, "All orders: look saved for everyone");
  assert.match(sent.input.yaml, /# Orders we track/);
  assert.match(sent.input.yaml, /# the one everyone starts from/);
  const read = client.readTableDefinition(sent.input.yaml);
  const all = read.views.find((v) => v.id === "all");
  assert.deepEqual(all.filters, [{ key: "status", op: "is", value: "Open" }]);
  assert.deepEqual(all.sort, { key: "days", desc: true });
  assert.deepEqual(all.hidden, ["days"]);
  assert.deepEqual(
    vs.viewFields(vs.savedViewState(all, read.columns)),
    vs.viewFields(look),
    "the saved view reads back as the look",
  );
  assert.equal(calls.opened.length, 1);
  assert.equal(calls.opened[0].head.id, "rev-2");
  assert.equal(calls.opened[0].document.headRevisionId, "rev-2");
  // Saving the saved view's look again takes the parts off and changes nothing else.
  const again = stubDeps({ id: "rev-2", yaml: sent.input.yaml });
  await save.saveDefinition(
    "t-1",
    save.saveLookOperations("all", SAVED),
    "x",
    again.deps,
  );
  const cleared = again.calls.saves[0].input.yaml;
  const back = client
    .readTableDefinition(cleared)
    .views.find((v) => v.id === "all");
  assert.deepEqual(back.filters, []);
  assert.equal(back.sort, undefined);
  assert.deepEqual(back.hidden, []);
  assert.match(cleared, /# the one everyone starts from/);
});

test("edits that cannot be saved stop it; a look the view already has saves nothing; a refused operation saves nothing", async () => {
  const blocked = stubDeps({ id: "rev-1", yaml: BLOCK }, { unsaved: {} });
  await assert.rejects(
    save.saveDefinition(
      "t-1",
      save.saveLookOperations("all", SAVED),
      "x",
      blocked.deps,
    ),
    (error) => save.viewSaveMessage(error) === labels.VIEW_LABELS.saveFailed,
  );
  assert.equal(blocked.calls.saves.length, 0);
  const same = stubDeps({ id: "rev-1", yaml: BLOCK });
  await save.saveDefinition(
    "t-1",
    save.saveLookOperations("all", SAVED),
    "x",
    same.deps,
  );
  assert.equal(same.calls.saves.length, 0);
  const gone = stubDeps({ id: "rev-1", yaml: BLOCK });
  await assert.rejects(
    save.saveDefinition(
      "t-1",
      save.saveLookOperations("gone", SAVED),
      "x",
      gone.deps,
    ),
    (error) => save.viewSaveMessage(error) === labels.VIEW_LABELS.saveFailed,
  );
  assert.equal(gone.calls.saves.length, 0);
});

test("the words are the item's", () => {
  assert.equal(labels.TABLE_LABELS.saveForEveryone, "Save for everyone");
  assert.equal(
    labels.VIEW_LABELS.savedForEveryone("All orders"),
    "“All orders” now looks like this for everyone",
  );
});

// --- The page ---------------------------------------------------------------------------------

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

async function mountWithKept(kept, canEdit) {
  window.localStorage?.clear();
  if (kept)
    window.localStorage.setItem(
      vs.storageKey("t-1", "all"),
      JSON.stringify(kept),
    );
  const original = globalThis.fetch;
  globalThis.fetch = async (path) => {
    const json = (body) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/api/auth/csrf") return json({ token: "t".repeat(40) });
    return json({ rows: [], nextCursor: null, marked: 0 });
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(view.TableAssetView, {
        state: { status: "ready", text: BLOCK },
        tableId: "t-1",
        canEdit,
      }),
    ),
  );
  await settle();
  const saveButton = () =>
    [...host.querySelectorAll("[data-slot='table-only-you'] button")].find(
      (b) => b.textContent.trim() === "Save for everyone",
    );
  return {
    host,
    saveButton,
    unmount: async () => {
      globalThis.fetch = original;
      await act(async () => reactRoot.unmount());
      host.remove();
      window.localStorage?.clear();
    },
  };
}

test("an editor whose look differs sees Only you see this, then Save for everyone, then Back to the saved view", async () => {
  const page = await mountWithKept(
    { ...SAVED, filters: [{ key: "status", op: "is", value: "Open" }] },
    true,
  );
  try {
    const line = page.host.querySelector("[data-slot='table-only-you']");
    assert.ok(line);
    const button = page.saveButton();
    assert.ok(button, "Save for everyone is offered");
    const back = line.querySelector("[aria-label='Back to the saved view']");
    assert.ok(back, "Back to the saved view stays");
    assert.ok(line.textContent.trim().startsWith("Only you see this"));
    assert.ok(
      button.compareDocumentPosition(back) & 4,
      "Save for everyone comes before Back to the saved view",
    );
  } finally {
    await page.unmount();
  }
});

test("row height alone shows Only you see this but offers no Save; a reader gets no Save", async () => {
  const tall = await mountWithKept({ ...SAVED, rowHeight: 56 }, true);
  try {
    assert.ok(tall.host.querySelector("[data-slot='table-only-you']"));
    assert.equal(tall.saveButton(), undefined);
  } finally {
    await tall.unmount();
  }
  const reader = await mountWithKept(
    { ...SAVED, filters: [{ key: "status", op: "is", value: "Open" }] },
    false,
  );
  try {
    assert.ok(reader.host.querySelector("[data-slot='table-only-you']"));
    assert.equal(reader.saveButton(), undefined);
  } finally {
    await reader.unmount();
  }
});
