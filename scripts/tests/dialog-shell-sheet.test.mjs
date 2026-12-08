/**
 * DG-580 — the dialog shell's three-column variant (`variant="sheet"`), the Create window's
 * frame: its measures, its one action, and what holds it open while work runs.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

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
for (const key of [
  "document",
  "HTMLElement",
  "Element",
  "Node",
  "Event",
  "CustomEvent",
  "KeyboardEvent",
])
  globalThis[key] = window[key];
globalThis.window = window;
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
const { DialogShell } = await load("src/shell/dialog-shell.tsx");
const { createDialogFrame } = await load("src/shell/dialog-sizes.ts");
const { Dialog } = await import("@elabs-ai/components-ui");

after(() => dom.window.close());

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function mount(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  const opens = [];
  await act(async () =>
    app.render(
      h(
        Dialog,
        { open: true, onOpenChange: (open) => opens.push(open) },
        h(DialogShell, {
          variant: "sheet",
          title: "New asset",
          side: h("nav", { id: "side" }),
          children: h("input", { id: "search" }),
          sheet: h("input", { id: "name" }),
          actionsStart: h("button", { id: "folder" }, "Private"),
          primary: { label: "Create" },
          ...props,
        }),
      ),
    ),
  );
  await settle();
  return {
    opens,
    dialog: document.querySelector('[role="dialog"]'),
    unmount: async () => {
      await act(async () => app.unmount());
      host.remove();
    },
  };
}

const escape = () =>
  act(async () => {
    document.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  });

test("the frame's measures in a viewport", () => {
  assert.deepEqual(createDialogFrame({ width: 1456, height: 821 }), {
    width: 1024,
    height: 648,
    columns: [160, 440, 424],
    tilesPerRow: 3,
  });
  assert.equal(createDialogFrame({ width: 1456, height: 600 }).height, 568);
  assert.deepEqual(
    createDialogFrame({ width: 1000, height: 821 }).columns,
    [140, 478, 350],
  );
  assert.equal(createDialogFrame({ width: 1000, height: 821 }).tilesPerRow, 2);
  assert.equal(createDialogFrame({ width: 1001, height: 821 }).tilesPerRow, 3);
  assert.equal(createDialogFrame({ width: 861, height: 821 }).tilesPerRow, 2);
  assert.deepEqual(createDialogFrame({ width: 860, height: 700 }), {
    width: 860,
    height: 700,
    columns: null,
    tilesPerRow: null,
  });
});

test("above a phone's width its corners are every other dialog's", async () => {
  const corner = (node, prefix = "") =>
    [...node.classList].filter((name) => name.startsWith(`${prefix}rounded-`));
  const plain = await mount({ variant: undefined });
  const standard = corner(plain.dialog);
  await plain.unmount();
  assert.equal(standard.length, 1);
  const sheet = await mount();
  assert.deepEqual(corner(sheet.dialog), ["rounded-none"]);
  assert.deepEqual(corner(sheet.dialog, "min-[861px]:"), [
    `min-[861px]:${standard[0]}`,
  ]);
  await sheet.unmount();
});

test("it is named by its title and has one Close and one action", async () => {
  const view = await mount();
  const label = view.dialog.getAttribute("aria-labelledby");
  assert.equal(document.getElementById(label)?.textContent, "New asset");
  const buttons = [...view.dialog.querySelectorAll("button")].map(
    (button) => button.dataset.slot ?? button.id,
  );
  assert.deepEqual(buttons, ["folder", "dialog-shell-primary", "dialog-close"]);
  await view.unmount();
});

test("its parts are read in the order title, types, gallery, sheet, actions", async () => {
  const view = await mount();
  const order = ["h2", "#side", "#search", "#name", "#folder"].map((selector) =>
    view.dialog.querySelector(selector),
  );
  for (let at = 1; at < order.length; at += 1)
    assert.ok(
      order[at - 1].compareDocumentPosition(order[at]) &
        window.Node.DOCUMENT_POSITION_FOLLOWING,
      `part ${at} follows part ${at - 1}`,
    );
  assert.equal(document.activeElement?.id, "search");
  await view.unmount();
});

test("Esc and Close close it, and do not while the action is busy", async () => {
  const idle = await mount();
  await escape();
  await act(async () =>
    idle.dialog.querySelector('[data-slot="dialog-close"]').click(),
  );
  assert.deepEqual(idle.opens, [false, false]);
  await idle.unmount();

  const busy = await mount({ primary: { label: "Create", busy: true } });
  await escape();
  await act(async () =>
    busy.dialog.querySelector('[data-slot="dialog-close"]').click(),
  );
  await act(async () => {
    document.body.dispatchEvent(
      new window.MouseEvent("pointerdown", { bubbles: true }),
    );
  });
  assert.deepEqual(busy.opens, []);
  await busy.unmount();
});

test("a failure is an alert directly before the actions", async () => {
  const none = await mount();
  assert.equal(none.dialog.querySelector('[role="alert"]'), null);
  await none.unmount();

  const view = await mount({ error: "This folder is read-only." });
  const alert = view.dialog.querySelector('[role="alert"]');
  assert.equal(alert?.textContent, "This folder is read-only.");
  assert.equal(
    alert.nextElementSibling?.getAttribute("data-slot"),
    "dialog-footer",
  );
  await view.unmount();
});

test("an unavailable action says why, keeps focus and can still be pressed", async () => {
  let pressed = 0;
  const view = await mount({
    primary: {
      label: "Create",
      ariaDisabled: true,
      reason: "Type a name first",
      onClick: () => (pressed += 1),
    },
  });
  const button = view.dialog.querySelector(
    '[data-slot="dialog-shell-primary"]',
  );
  assert.equal(button.disabled, false);
  assert.equal(button.getAttribute("aria-disabled"), "true");
  assert.equal(button.textContent, "Create");
  assert.equal(
    document.getElementById(button.getAttribute("aria-describedby"))
      ?.textContent,
    "Type a name first",
  );
  await act(async () => button.click());
  assert.equal(pressed, 1);
  await view.unmount();
});

test("a busy action keeps focus and ignores a second press", async () => {
  let pressed = 0;
  const view = await mount({
    primary: { label: "Create", busy: true, onClick: () => (pressed += 1) },
  });
  const button = view.dialog.querySelector(
    '[data-slot="dialog-shell-primary"]',
  );
  button.focus();
  assert.equal(document.activeElement, button);
  assert.equal(button.getAttribute("aria-busy"), "true");
  await act(async () => button.click());
  assert.equal(pressed, 0);
  await view.unmount();
});
