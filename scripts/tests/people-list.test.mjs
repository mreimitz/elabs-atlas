/**
 * DG-665: who has the shown document open, mounted in jsdom inside the real tab strip: one button
 * for the faces, the list it opens, how the list follows the lock state and where the keyboard goes.
 * How it looks, and the browser's own Tab order, need a browser.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { SUBJECT, managedSession } from "./helpers/managed-ui-fixtures.mjs";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
window.matchMedia = (media) => ({
  media,
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.HTMLElement.prototype.scrollIntoView ??= function () {};
window.HTMLElement.prototype.hasPointerCapture ??= () => false;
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
for (const key of ["Event", "CustomEvent", "KeyboardEvent", "MouseEvent"])
  globalThis[key] = window[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let fetched = 0;
globalThis.fetch = () => {
  fetched += 1;
  return new Promise(() => {});
};

const { runnerImport } = await import("vite");
const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/people-list-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { act, createElement: h, createRoot } = ui;
after(() => window.close());

const DOC = "00000000-0000-4000-8000-000000000007";
const OTHER_DOC = "00000000-0000-4000-8000-000000000008";
const person = (id, displayName) => ({ id, displayName, markerColor: 0 });
const dana = person("dana", "Dana Reviewer");
const omar = person("omar", "Omar Owner");
const bea = person("bea", "Bea Author");
const chris = person("chris", "Chris Reader");
const ada = person("ada", "Ada One");

const lock = (holder, viewers, more = {}) => ({
  documentId: DOC,
  holder,
  mine: false,
  expiresAt: "2026-10-28T10:00:00Z",
  takeoverRequest: null,
  viewers,
  heartbeatSeconds: 10,
  expirySeconds: 120,
  ...more,
});
const setLocks = (locks) =>
  ui.presenceStore.set({ locks, asking: {}, notice: {} });
/** The lock answer changes while the page is open. */
const answer = (holder, viewers) =>
  act(async () => setLocks({ [DOC]: lock(holder, viewers) }));

ui.setManagedRoutes(true);
ui.modeActions.addTab(ui.HOME_TAB);
for (const [id, title] of [
  [DOC, "Notes"],
  [OTHER_DOC, "Plan"],
]) {
  ui.updateExternalDocument(ui.managedPath(id), { title, kind: "doc" });
  ui.modeActions.addTab(ui.managedPath(id));
}
ui.diagramStore.set({ path: ui.managedPath(DOC), text: "", loadedText: "" });
window.location.hash = ui.toHash({ kind: "doc", path: ui.managedPath(DOC) });

async function shown(element, look) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const page = (child) =>
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(
        ui.ThemeProvider,
        { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME, storageKey: "t" },
        h(ui.SidebarProvider, null, h(ui.TooltipProvider, null, child)),
      ),
    );
  const show = (child) => act(async () => reactRoot.render(page(child)));
  try {
    await show(element);
    return await look(host, show);
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
    setLocks({});
  }
}
const strip = (look) => shown(h(ui.DocTabs), look);
const wait = (ms) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const fire = (target, event) => act(async () => target.dispatchEvent(event));
const click = (target) => act(async () => target.click());
const key = (target, name) =>
  fire(
    target,
    new window.KeyboardEvent("keydown", {
      key: name,
      bubbles: true,
      cancelable: true,
    }),
  );
const BUTTON = '[data-slot="doc-tabs"] button[data-slot="presence-avatars"]';
const LIST = '[data-slot="people-list"]';
const ROW = '[data-slot="people-list-row"]';
const FACE = '[data-slot="person-button"]';
const POP = '[data-slot="person-pop"]';
const CONTROL =
  'button, a[href], input, [role="button"], [role="tab"], [role="option"], [role="menuitem"], [role="link"]';
const count = (selector, scope = document) =>
  scope.querySelectorAll(selector).length;
const one = (selector) => document.querySelector(selector);
const focused = (element) => document.activeElement === element;
/** Each row: its name and line as written, and its face's own name. */
const rows = () =>
  [...document.querySelectorAll(ROW)].map((row) => [
    ...[...row.querySelectorAll(":scope > span > *")].map(
      (words) => words.textContent,
    ),
    row.querySelector(FACE).getAttribute("aria-label"),
  ]);
async function openList() {
  const button = one(BUTTON);
  await act(async () => button.focus());
  // What the browser does with Enter on a button.
  await click(button);
  return button;
}

test("the faces are one button that names who is there, the person editing first", async () => {
  setLocks({ [DOC]: lock(dana, [omar, bea, chris, ada]) });
  await strip(async () => {
    assert.equal(count(BUTTON), 1);
    const button = one(BUTTON);
    const name =
      "People with this open: Dana Reviewer, editing; Omar Owner; Bea Author; Chris Reader; 1 more";
    assert.equal(button.getAttribute("aria-label"), name);
    assert.equal(button.getAttribute("aria-haspopup"), "dialog");
    assert.equal(button.getAttribute("aria-expanded"), "false");
    // The stack in it is decoration: no name of its own, no browser tooltip, no control.
    const stack = button.querySelector('[data-slot="face-stack"]');
    assert.equal(stack.getAttribute("aria-hidden"), "true");
    assert.equal(count("[title]", button), 0);
    assert.equal(count(CONTROL, button), 0);
    assert.equal(count('[data-slot="person-avatar"]', button), 4);
    assert.equal(count('[data-slot="person-face-ring"]', button), 1);
    assert.match(stack.textContent, /\+1/);
    // It is no tab, and stands in none.
    assert.equal(button.parentElement.closest(CONTROL) ? 1 : 0, 0);
    assert.equal(count(LIST), 0);

    await act(async () => button.focus());
    assert.equal(one('[role="tooltip"]').textContent, name);
  });
});

test("the list: the person editing first, a face, a name and one line each", async () => {
  // The signed-in person reads it too, and is not listed.
  setLocks({
    [DOC]: lock(dana, [omar, person(SUBJECT, "Myself"), dana, bea]),
  });
  await strip(async () => {
    const before = fetched;
    const button = await openList();
    assert.equal(button.getAttribute("aria-expanded"), "true");
    const list = one(LIST);
    assert.equal(list.getAttribute("role"), "dialog");
    assert.equal(
      document.getElementById(list.getAttribute("aria-labelledby")).textContent,
      "People with this open",
    );
    assert.deepEqual(rows(), [
      ["Dana Reviewer", "Editing", "Dana Reviewer, editing"],
      ["Omar Owner", "Has it open", "Omar Owner"],
      ["Bea Author", "Has it open", "Bea Author"],
    ]);
    assert.equal(count('[data-slot="person-face-ring"]', list), 1);
    assert.equal(
      count('[data-slot="person-face-ring"]', list.querySelector(ROW)),
      1,
    );
    // A face per row and nothing else to press.
    assert.equal(count(CONTROL, list), 3);
    for (const face of list.querySelectorAll(FACE)) {
      assert.equal(face.dataset.place, "tab-strip");
      assert.equal(face.parentElement.closest(CONTROL) ? 1 : 0, 0);
    }
    await click(list.querySelectorAll(FACE)[1]);
    assert.equal(one(POP).getAttribute("aria-label"), "Omar Owner");
    assert.match(one(POP).textContent, /Omar Owner\s*Has it open/);
    assert.equal(count(CONTROL, one(POP)), 0);
    assert.equal(fetched, before, "nothing is asked for");
  });
});

test("keyboard: Escape closes the card, then the list, and the button has the focus", async () => {
  setLocks({ [DOC]: lock(dana, [omar]) });
  await strip(async () => {
    const button = await openList();
    assert.ok(focused(one(LIST)), "the list has the keyboard");
    // The app's own keys wait for it (layer-stack.ts).
    assert.ok(ui.modalOverlayOpen());
    assert.ok(ui.escapeOverlayOpen());

    const face = document.querySelectorAll(FACE)[1];
    await act(async () => face.focus());
    await click(face);
    assert.ok(focused(one(POP)), "the card has the keyboard");
    await key(one(POP), "Escape");
    assert.equal(count(POP), 0);
    assert.equal(count(LIST), 1);
    assert.ok(focused(face));

    await key(face, "Escape");
    await wait(20);
    assert.equal(count(LIST), 0);
    assert.ok(focused(button));
    // The focus that comes back asks for no tooltip: it would take the next Escape.
    assert.equal(count('[role="tooltip"]'), 0);
  });
});

test("keyboard: a name unrolled in the list takes its own Escape; Shift+Tab leads back", async () => {
  setLocks({ [DOC]: lock(dana, [omar]) });
  await strip(async () => {
    const button = await openList();
    const face = one(FACE);
    await act(async () => face.focus());
    await wait(200);
    assert.equal(one(POP).dataset.mode, "name");
    await key(face, "Escape");
    assert.equal(count(POP), 0);
    assert.equal(count(LIST), 1);
    // The app beneath does not get that key while the list is open.
    assert.ok(ui.escapeOverlayOpen());

    await act(async () => one(LIST).focus());
    await fire(
      one(LIST),
      new window.KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await wait(20);
    assert.equal(count(LIST), 0);
    assert.ok(focused(button));
  });
});

test("the open list follows who comes, goes and starts to edit", async () => {
  setLocks({ [DOC]: lock(null, [omar, bea]) });
  await strip(async () => {
    await openList();
    assert.deepEqual(
      rows().map((row) => row.slice(0, 2)),
      [
        ["Omar Owner", "Has it open"],
        ["Bea Author", "Has it open"],
      ],
    );
    await answer(null, [omar, bea, chris]);
    assert.equal(count(ROW), 3);

    // Bea starts to edit: she stands first, and the keyboard stays on Omar.
    const faceOf = (name) =>
      [...document.querySelectorAll(FACE)].find((face) =>
        face.getAttribute("aria-label").startsWith(name),
      );
    await act(async () => faceOf("Omar").focus());
    await answer(bea, [omar, bea, chris]);
    assert.deepEqual(
      rows().map((row) => row.slice(0, 2)),
      [
        ["Bea Author", "Editing"],
        ["Omar Owner", "Has it open"],
        ["Chris Reader", "Has it open"],
      ],
    );
    assert.ok(focused(faceOf("Omar")));

    // Omar leaves with the keyboard on his face, then Chris with it in his card.
    await answer(bea, [bea, chris]);
    assert.ok(focused(one(LIST)));
    await click(faceOf("Chris"));
    assert.ok(focused(one(POP)));
    await answer(bea, [bea]);
    await wait(20);
    assert.equal(count(POP), 0);
    assert.equal(count(LIST), 1);
    assert.ok(focused(one(LIST)));
  });
});

test("when nobody is left the list closes and the shown tab has the keyboard", async () => {
  const selected = () => one('[role="tab"][aria-selected="true"]');
  for (const where of ["list", "card", "button"]) {
    setLocks({ [DOC]: lock(dana, []) });
    await strip(async () => {
      const button = one(BUTTON);
      if (where === "button") await act(async () => button.focus());
      else await openList();
      if (where === "card") {
        await click(one(FACE));
        assert.ok(focused(one(POP)));
      }
      await answer(null, []);
      assert.equal(count(BUTTON), 0);
      assert.equal(count(`${LIST}, ${POP}`), 0);
      await wait(60);
      assert.ok(selected());
      assert.ok(focused(selected()), where);
      // Someone comes again: the button, not the list.
      await answer(null, [omar]);
      assert.equal(count(BUTTON), 1);
      assert.equal(count(LIST), 0);
    });
  }

  // The keyboard somewhere else stays there.
  setLocks({ [DOC]: lock(dana, []) });
  await strip(async () => {
    const field = document.createElement("input");
    document.body.append(field);
    try {
      field.focus();
      await answer(null, []);
      await wait(60);
      assert.ok(focused(field));
    } finally {
      field.remove();
    }
  });
});

test("another document's people are another list: it closes", async () => {
  setLocks({
    [DOC]: lock(dana, []),
    [OTHER_DOC]: lock(null, [omar], { documentId: OTHER_DOC }),
  });
  const at = (id) => h(ui.PresenceAvatars, { path: ui.managedPath(id) });
  await shown(at(DOC), async (host, show) => {
    await click(host.querySelector('[data-slot="presence-avatars"]'));
    assert.equal(count(LIST), 1);
    await show(at(OTHER_DOC));
    assert.equal(count(LIST), 0);
    assert.equal(
      host
        .querySelector('[data-slot="presence-avatars"]')
        .getAttribute("aria-label"),
      "People with this open: Omar Owner",
    );
    await show(at(DOC));
    assert.equal(count(LIST), 0);
  });
});

test("the tab strip does not react to presses in the button, the list or a card", async () => {
  setLocks({ [DOC]: lock(dana, [omar]) });
  await strip(async () => {
    const tabs = () =>
      [...document.querySelectorAll('[role="tab"]')].map((tab) => [
        tab.id,
        tab.getAttribute("aria-selected"),
        tab.tabIndex,
      ]);
    const before = tabs();
    const state = ui.modeStore.get();
    const shownAt = window.location.hash;
    assert.ok(before.length > 0);
    await openList();
    await click(one(FACE));
    for (const target of [one(BUTTON), one(FACE), one(LIST), one(POP)]) {
      await act(async () => target.focus());
      const at = document.activeElement;
      for (const name of ["ArrowRight", "ArrowLeft", "Home", "End", "Delete"])
        await key(target, name);
      assert.ok(focused(at), "the keyboard stays where it is");
      for (const [type, button] of [
        ["mousedown", 1],
        ["auxclick", 1],
        ["contextmenu", 2],
      ])
        await fire(
          target,
          new window.MouseEvent(type, {
            button,
            bubbles: true,
            cancelable: true,
          }),
        );
      await fire(target, new window.Event("dragstart", { bubbles: true }));
      assert.equal(count('[role="menu"]'), 0);
    }
    assert.deepEqual(tabs(), before);
    assert.equal(ui.modeStore.get().pendingClose, state.pendingClose);
    assert.equal(window.location.hash, shownAt);
  });
});

test("forty people: all in the list, four in the strip, one card", async () => {
  const many = Array.from({ length: 40 }, (_, n) =>
    person(`p${n}`, `Person ${n}`),
  );
  setLocks({ [DOC]: lock(null, many) });
  await strip(async () => {
    const button = await openList();
    assert.equal(count('[data-slot="person-avatar"]', button), 4);
    assert.match(button.getAttribute("aria-label"), /; 36 more$/);
    assert.equal(count(ROW), 40);
    await click(document.querySelectorAll(FACE)[3]);
    await click(document.querySelectorAll(FACE)[30]);
    assert.equal(count(POP), 1);
  });
});

test("the banner's face opens into the card with the sentence on screen", async () => {
  const cases = [
    [
      lock(dana, []),
      "status",
      "Dana Reviewer",
      "Dana Reviewer is editing",
      "Editing",
    ],
    [
      lock(omar, [], {
        mine: true,
        takeoverRequest: {
          requestedBy: bea,
          requestedAt: "2026-10-28T09:59:00Z",
        },
      }),
      "alert",
      "Bea Author",
      "Bea Author asks to take over",
      "Asks to take over",
    ],
  ];
  for (const [state, role, name, sentence, line] of cases) {
    setLocks({ [DOC]: state });
    await shown(h(ui.EditingBanner, { documentId: DOC }), async (host) => {
      const banner = host.querySelector('[data-slot="editing-banner"]');
      assert.equal(banner.getAttribute("role"), role);
      assert.ok(banner.textContent.includes(sentence));
      const face = banner.querySelector(FACE);
      assert.equal(face.getAttribute("aria-label"), name);
      assert.equal(face.dataset.place, "other");
      assert.equal(face.parentElement.closest(CONTROL) ? 1 : 0, 0);
      assert.equal(count('[data-slot="person-face-ring"]', banner), 0);
      await click(face);
      assert.equal(one(POP).getAttribute("aria-label"), name);
      assert.equal(
        one(`${POP} [data-slot="person-pop-line"]`).textContent,
        line,
      );
      assert.equal(count(CONTROL, one(POP)), 0);
    });
  }
});

test("the banner's open card closes when someone else takes over the editing", async () => {
  setLocks({ [DOC]: lock(dana, []) });
  await shown(h(ui.EditingBanner, { documentId: DOC }), async (host) => {
    await click(host.querySelector(FACE));
    assert.equal(one(POP).getAttribute("aria-label"), "Dana Reviewer");
    await answer(omar, []);
    assert.equal(count(POP), 0);
    assert.equal(
      host.querySelector(FACE).getAttribute("aria-label"),
      "Omar Owner",
    );
  });
});
