/**
 * DG-188 (wave C2a fixes): the workspace dialogs keep what they had before the shell.
 *
 * - The name dialog's Cancel reads its label from the dialog's own string table.
 * - Move to Trash and Delete folder keep Cancel enabled while the request is out: the dialog
 *   itself refuses to close then (its `onOpenChange` guard), so Cancel needs no disabling.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/workspace-dialogs-shell.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

// A browser for React and Radix: jsdom's window, before either loads.
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const ui = await load("scripts/tests/helpers/workspace-dialogs-entry.ts");

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  });

const host = document.createElement("div");
document.body.append(host);
const reactRoot = createRoot(host);
after(async () => {
  await act(async () => reactRoot.unmount());
  window.close();
});
const render = (element) => act(async () => reactRoot.render(element));

const dialogOf = (role) => document.querySelector(`[role="${role}"]`);
const cancelOf = (dialog) =>
  dialog.querySelector(
    '[data-slot="dialog-footer"] [data-slot="dialog-shell-secondary"]',
  );
const primaryOf = (dialog) =>
  dialog.querySelector(
    '[data-slot="dialog-footer"] [data-slot="dialog-shell-primary"]',
  );

test("the name dialog's Cancel says what its string table says", async () => {
  const original = ui.NAME_DIALOG_LABELS.cancel;
  // The table is the one place the word lives: a change there reaches the button.
  ui.NAME_DIALOG_LABELS.cancel = "Never mind";
  try {
    await render(
      h(ui.NameDialog, {
        open: true,
        onOpenChange: () => {},
        title: "New folder",
        description: "Name the folder.",
        label: "Name",
        submitLabel: "Create",
        maxLength: 80,
        onSubmit: async () => {},
      }),
    );
    await settle();
    const dialog = dialogOf("dialog");
    assert.ok(dialog, "the name dialog is open");
    assert.equal(cancelOf(dialog)?.textContent, "Never mind");
  } finally {
    ui.NAME_DIALOG_LABELS.cancel = original;
    await render(null);
  }
});

/** A managed client whose delete never answers, so the dialog stays pending. */
function pendingClient() {
  const never = new Promise(() => {});
  return {
    getDocument: async () => ({ etag: '"1"' }),
    deleteDocument: () => never,
    getFolder: async () => ({ etag: '"1"' }),
    deleteFolder: () => never,
  };
}

for (const [name, component, target] of [
  [
    "Move to Trash",
    "DeleteDocumentDialog",
    { id: "d1", title: "Plan", folderId: "f0" },
  ],
  [
    "Delete folder",
    "DeleteFolderDialog",
    { id: "f1", name: "Team", parentId: null },
  ],
]) {
  test(`${name}: Cancel stays enabled while the request is out, and the dialog stays open`, async () => {
    ui.configureManaged({ client: pendingClient() });
    const closes = [];
    try {
      await render(
        h(ui[component], {
          target,
          onOpenChange: (open) => closes.push(open),
        }),
      );
      await settle();
      const dialog = dialogOf("alertdialog");
      assert.ok(dialog, `${name} is open`);
      await act(async () => primaryOf(dialog).click());
      await settle();
      assert.equal(
        primaryOf(dialog).getAttribute("aria-busy"),
        "true",
        "the request is out",
      );
      const cancel = cancelOf(dialog);
      assert.equal(cancel.disabled, false, "Cancel is enabled");
      await act(async () => cancel.click());
      await settle();
      assert.deepEqual(closes, [], "the dialog refuses to close while busy");
      assert.ok(dialogOf("alertdialog"), `${name} is still open`);
    } finally {
      await render(null);
      ui.configureManaged({});
    }
  });
}

// DG-625: what uses a design system decides whether its removal is harmless, so the action waits
// for the count, and a count that failed is said rather than passed off as no use.
async function designTrash(
  getDesignSystem,
  run,
  { publicationId = "p1" } = {},
) {
  const deleted = [];
  ui.configureManaged({
    client: {
      getDesignSystem,
      getDocument: async () => ({ etag: '"1"' }),
      deleteDocument: (id) => {
        deleted.push(id);
        return new Promise(() => {});
      },
    },
  });
  try {
    await render(
      h(ui.DeleteDocumentDialog, {
        target: {
          id: "d1",
          title: "Tide",
          folderId: "f0",
          kind: "design-package",
          publicationId,
        },
        onOpenChange: () => {},
      }),
    );
    await settle();
    await run({ dialog: dialogOf("alertdialog"), deleted });
  } finally {
    await render(null);
    ui.configureManaged({});
  }
}

// DG-593: a table's Trash dialog says which charts would lose their rows.
async function tableTrash(usedIn, run, { kind = "table" } = {}) {
  const deleted = [],
    asked = [];
  ui.configureManaged({
    client: {
      usedIn: (id, options) => {
        asked.push(id);
        return usedIn(options);
      },
      getDocument: async () => ({ etag: '"1"' }),
      deleteDocument: (id) => {
        deleted.push(id);
        return new Promise(() => {});
      },
    },
  });
  try {
    await render(
      h(ui.DeleteDocumentDialog, {
        target: {
          id: "d1",
          title: "Sales",
          folderId: "f0",
          kind,
          publicationId: null,
        },
        onOpenChange: () => {},
      }),
    );
    await settle();
    await run({ dialog: dialogOf("alertdialog"), deleted, asked });
  } finally {
    await render(null);
    ui.configureManaged({});
  }
}
const chartEntry = (title, kind = "chart") => ({
  documentId: title,
  kind,
  title,
  latest: true,
  published: false,
});
const usedInAnswer = (items, extra = {}) => ({
  items,
  nextCursor: null,
  ...extra,
});

test("DG-593: the Trash dialog names the charts that read a table, after the check", async () => {
  let answer;
  const held = new Promise((resolve) => {
    answer = resolve;
  });
  await tableTrash(
    () => held,
    async ({ dialog, deleted }) => {
      const status = () => dialog.querySelector('[role="status"]');
      assert.match(
        status().textContent,
        /Checking which charts use this table/,
      );
      // The same live region carries the result, so it is heard.
      const region = status();
      await act(async () => primaryOf(dialog).click());
      await settle();
      assert.deepEqual(deleted, []);

      await act(async () =>
        answer(
          usedInAnswer(
            [
              ..."ABCDEF".split("").map((name) => chartEntry(name)),
              chartEntry("Notes", "doc"),
            ],
            { unreadableCount: 2 },
          ),
        ),
      );
      await settle();
      assert.equal(status(), region);
      assert.match(region.textContent, /^Charts that read this table/);
      assert.match(
        dialog.textContent,
        /Charts that read this table will show no rows while it is in the Trash: “A”, “B”, “C”, “D”, “E”, 1 more and 2 that you cannot open\./,
      );
      assert.doesNotMatch(dialog.textContent, /Notes|Checking|“F”/);
      await act(async () => primaryOf(dialog).click());
      await settle();
      assert.deepEqual(deleted, ["d1"]);
    },
  );
});

test("DG-593: open and closed charts are counted together in the Trash dialog", async () => {
  await tableTrash(
    async () => usedInAnswer([chartEntry("A")], { unreadableCount: 2 }),
    async ({ dialog }) => {
      assert.match(
        dialog.textContent,
        /: “A” and 2 more that you cannot open\./,
      );
    },
  );
});

test("DG-593: closed charts alone are counted in the Trash dialog", async () => {
  await tableTrash(
    async () => usedInAnswer([], { unreadableCount: 2 }),
    async ({ dialog }) => {
      assert.match(
        dialog.textContent,
        /in the Trash: 2 that you cannot open\./,
      );
    },
  );
});

// A Used in that never ends: `first` on its first page, then empty pages with a cursor.
const endless =
  (first, extra = {}) =>
  async ({ cursor }) =>
    usedInAnswer(cursor ? [] : first, {
      nextCursor: "more",
      ...(cursor ? {} : extra),
    });

test("DG-593: a check that stops early says at least, or possibly more", async () => {
  const seven = [..."ABCDEFG"].map((name) => chartEntry(name));
  for (const [read, said] of [
    [endless(seven), /“E” and at least 2 more\./],
    [
      endless([chartEntry("A")], { unreadableCount: 2 }),
      /: “A” and at least 2 more that you cannot open\./,
    ],
    [
      endless([], { unreadableCount: 2 }),
      /: at least 2 that you cannot open\./,
    ],
    [endless([chartEntry("A")]), /: “A” and possibly more\./],
  ])
    await tableTrash(read, async ({ dialog }) => {
      assert.match(dialog.textContent, said);
    });
});

test("DG-593: empty pages with a cursor are followed and never read as no chart", async () => {
  await tableTrash(endless([]), async ({ dialog, asked }) => {
    assert.ok(asked.length > 1, "the cursor was followed");
    assert.match(
      dialog.textContent,
      /Could not check which charts use this table\./,
    );
  });
});

test("DG-593: a failed chart check is said and the table may still go", async () => {
  await tableTrash(
    async () => {
      throw new ui.ManagedApiError(503, "unavailable", "Unavailable.");
    },
    async ({ dialog, deleted }) => {
      assert.match(
        dialog.textContent,
        /Could not check which charts use this table\./,
      );
      await act(async () => primaryOf(dialog).click());
      await settle();
      assert.deepEqual(deleted, ["d1"]);
    },
  );
});

test("DG-593: no chart, or another kind, adds no sentence to the Trash dialog", async () => {
  await tableTrash(
    async () => usedInAnswer([], { unreadableCount: 0 }),
    async ({ dialog, asked }) => {
      assert.deepEqual(asked, ["d1"], "the table's Used in was asked");
      assert.doesNotMatch(dialog.textContent, /[Cc]hart/);
    },
  );
  await tableTrash(
    async () => usedInAnswer([chartEntry("A")]),
    async ({ dialog, asked }) => {
      assert.deepEqual(asked, [], "another kind is not asked");
      assert.doesNotMatch(dialog.textContent, /read this table/);
    },
    { kind: "diagram" },
  );
});

test("DG-625: a design system cannot be moved to the Trash before its uses are counted", async () => {
  let answer;
  const held = new Promise((resolve) => {
    answer = resolve;
  });
  await designTrash(
    () => held,
    async ({ dialog, deleted }) => {
      assert.match(dialog.textContent, /Atlas is counting what uses it\./);
      assert.equal(primaryOf(dialog).getAttribute("aria-busy"), "true");
      await act(async () => primaryOf(dialog).click());
      await settle();
      assert.deepEqual(deleted, [], "the click before the count does nothing");
      assert.equal(cancelOf(dialog).disabled, false, "Cancel needs no count");

      await act(async () =>
        answer({ usage: { total: 4, chosen: 1 }, health: [] }),
      );
      await settle();
      assert.match(dialog.textContent, /3 assets follow it; 1 chose it\./);
      assert.doesNotMatch(dialog.textContent, /counting/);
      await act(async () => primaryOf(dialog).click());
      await settle();
      assert.deepEqual(deleted, ["d1"]);
    },
  );
});

test("DG-625: a count that failed is said in the Trash dialog, not shown as no use", async () => {
  await designTrash(
    async () => {
      // A published design system this person may not read, for one.
      throw new ui.ManagedApiError(404, "not-found", "Not found.");
    },
    async ({ dialog, deleted }) => {
      assert.match(
        dialog.textContent,
        /Atlas could not count what uses it\. Stories, documents and diagrams may draw with it\./,
      );
      assert.doesNotMatch(dialog.textContent, /counting|0 chose it/);
      // The answer is in: the person may go on, knowing that the count is missing.
      assert.notEqual(primaryOf(dialog).getAttribute("aria-busy"), "true");
      await act(async () => primaryOf(dialog).click());
      await settle();
      assert.deepEqual(deleted, ["d1"]);
    },
  );
});

test("DG-625: a design system that was never published is moved without a word about uses", async () => {
  const asked = [];
  await designTrash(
    async (id) => {
      asked.push(id);
      throw new ui.ManagedApiError(404, "not-found", "Not found.");
    },
    async ({ dialog, deleted }) => {
      assert.doesNotMatch(dialog.textContent, /count|draw with/);
      assert.deepEqual(asked, [], "nothing draws with it, so nothing is asked");
      assert.notEqual(primaryOf(dialog).getAttribute("aria-busy"), "true");
      await act(async () => primaryOf(dialog).click());
      await settle();
      assert.deepEqual(deleted, ["d1"]);
    },
    { publicationId: null },
  );
});
