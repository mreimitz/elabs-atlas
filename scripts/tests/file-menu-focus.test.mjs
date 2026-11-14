/**
 * DG-190: File > History (Published versions, Used in) opens the Details panel and focuses its
 * tab. Radix's menu hands focus back to its button once its exit fade ends, about 150 ms after
 * the choice; the panel has focused its tab by then, and the File menu must not take it back.
 * The button still takes focus when nothing else did (focus would otherwise fall to the page).
 *
 * A real brand-ui DropdownMenu in jsdom. jsdom runs no animations: a stylesheet gives the
 * closing menu an exit animation, so Radix keeps it mounted until the test ends that animation.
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
const { FileMenu } = (
  await runnerImport(`${root}/src/io/document-controls.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { DropdownMenuItem, TooltipProvider } =
  await import("@elabs-ai/components-ui");

// The closing menu fades out, as in the browser (`index.css`, 120 ms after a pointer). Radix
// keeps the menu's computed style from its mount and reads it again on close: a browser's is
// live, jsdom's a snapshot without animations, so the menu's is answered live here.
const computedStyle = window.getComputedStyle.bind(window);
const liveStyle = (element, pseudo) => {
  const style = computedStyle(element, pseudo);
  if (element?.getAttribute?.("role") !== "menu") return style;
  return new Proxy(style, {
    get(target, key) {
      if (key === "animationName")
        return element.getAttribute("data-state") === "closed"
          ? "menu-exit"
          : "none";
      const value = target[key];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
};
window.getComputedStyle = liveStyle;
globalThis.getComputedStyle = liveStyle;
// Radix matches the ended animation by `CSS.escape`d name; jsdom has no `CSS`.
globalThis.CSS ??= { escape: (value) => String(value) };

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const describe = (element) =>
  !element
    ? String(element)
    : element === document.body
      ? "body"
      : `${element.tagName.toLowerCase()} "${element.textContent.slice(0, 30)}"`;

const mounted = [];
after(() => {
  for (const { reactRoot, host } of mounted) {
    act(() => reactRoot.unmount());
    host.remove();
  }
  window.close();
});

/**
 * Mounts the File menu with one item, beside a button standing for the Details panel's tab.
 * `onChoose` runs when the item is chosen, with that button.
 */
async function mountMenu(onChoose) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  mounted.push({ reactRoot, host });
  await act(async () =>
    reactRoot.render(
      // The More button names itself with a tooltip, as in the bar (DG-284).
      h(
        TooltipProvider,
        null,
        h(
          "div",
          null,
          h(FileMenu, {
            trashPath: null,
            items: h(
              DropdownMenuItem,
              { onSelect: () => onChoose(panelTab) },
              "History",
            ),
          }),
          h("button", { "data-panel-tab": "" }, "Versions"),
        ),
      ),
    ),
  );
  const trigger = host.querySelector('[data-slot="document-file-menu"]');
  const panelTab = host.querySelector("[data-panel-tab]");
  return { trigger, panelTab };
}

/** Opens the menu from its button and chooses its item; the menu is left fading out. */
async function chooseItem(trigger) {
  trigger.focus();
  await act(async () => {
    trigger.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  await settle();
  const item = document.querySelector('[role="menuitem"]');
  assert.ok(item, "the File menu opened");
  await act(async () => item.click());
  const menu = document.querySelector('[role="menu"]');
  assert.equal(
    menu?.getAttribute("data-state"),
    "closed",
    "the chosen menu is closed but still mounted while it fades",
  );
  return menu;
}

/** The fade ends: Radix unmounts the menu and runs its close focus. */
async function endFade(menu) {
  const end = new window.Event("animationend", { bubbles: true });
  Object.defineProperty(end, "animationName", { value: "menu-exit" });
  await act(async () => menu.dispatchEvent(end));
  await settle();
  assert.equal(
    document.querySelector('[role="menu"]'),
    null,
    "the menu is gone",
  );
}

test("File menu: focus an item moved on while the menu faded stays there", async () => {
  const { trigger } = await mountMenu((panelTab) =>
    // The Details panel focuses its tab a frame or two after the choice, mid-fade.
    window.requestAnimationFrame(() => panelTab.focus()),
  );
  const menu = await chooseItem(trigger);
  await settle();
  assert.equal(
    describe(document.activeElement),
    'button "Versions"',
    "the panel's tab took focus while the menu faded",
  );
  await endFade(menu);
  assert.equal(describe(document.activeElement), 'button "Versions"');
});

test("File menu: a plain action that moves no focus hands it back to the button", async () => {
  let chosen = 0;
  const { trigger } = await mountMenu(() => {
    chosen += 1;
  });
  const menu = await chooseItem(trigger);
  assert.equal(chosen, 1, "the action ran");
  await endFade(menu);
  assert.equal(describe(document.activeElement), describe(trigger));
});

test("File menu: Escape closes it and hands focus back to the button", async () => {
  let chosen = 0;
  const { trigger } = await mountMenu(() => {
    chosen += 1;
  });
  trigger.focus();
  await act(async () => {
    trigger.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  await settle();
  const item = document.querySelector('[role="menuitem"]');
  assert.ok(item, "the File menu opened");
  assert.ok(
    document.querySelector('[role="menu"]').contains(document.activeElement),
    "focus is inside the open menu",
  );
  await act(async () => {
    document.activeElement.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  const menu = document.querySelector('[role="menu"]');
  assert.equal(menu?.getAttribute("data-state"), "closed", "Escape closed it");
  await endFade(menu);
  assert.equal(chosen, 0, "Escape chose nothing");
  assert.equal(describe(document.activeElement), describe(trigger));
});
