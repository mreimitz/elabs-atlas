/**
 * DG-665: a person's face as a button, mounted in jsdom: when the name and the card come, that the
 * face itself moves, one card for a whole page, what the card offers and what it never asks for.
 * How it looks, where it lies and how it lives inside a dialog is person-card-browser.mjs.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
const system = { reduced: false };
window.matchMedia = (query) => ({
  media: query,
  get matches() {
    return query.includes("reduce") && system.reduced;
  },
  addEventListener() {},
  removeEventListener() {},
});
window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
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
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/person-card-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
after(() => window.close());

async function shown(element, look) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    await act(async () => reactRoot.render(element));
    return await look(host);
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
}
const wait = (ms) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const fire = (target, event) => act(async () => target.dispatchEvent(event));
let moved = 0;
/** React hears `pointerenter` and `pointerleave` as `pointerover` and `pointerout`. */
const pointer = (target, type, at = (moved += 1)) =>
  fire(
    target,
    new window.MouseEvent(type, { bubbles: true, clientX: at, clientY: at }),
  );
const click = (target) => act(async () => target.click());
const key = (target, name, more = {}) =>
  fire(
    target,
    new window.KeyboardEvent("keydown", {
      key: name,
      bubbles: true,
      cancelable: true,
      ...more,
    }),
  );
const POP = '[data-slot="person-pop"]';
const pops = () => document.querySelectorAll(POP).length;
const pop = () => document.querySelector(POP);
const mode = () => pop()?.dataset.mode ?? "closed";
const faces = (host) => host.querySelectorAll('[data-slot="person-button"]');
const has = (outer, inner) => Boolean(outer?.contains(inner));
const button = (props) =>
  h(ui.PersonButton, {
    person: { subjectId: "subject-dana", name: "Dana Reviewer" },
    place: "comment",
    line: "Wrote this 2 hours ago",
    ...props,
  });
const action = (label, onSelect = () => {}) => ({
  label,
  icon: h("svg"),
  onSelect,
});

test("the name comes after 130 ms, the card after 650 more, and the face itself moves", async () => {
  assert.deepEqual([ui.NAME_AFTER_MS, ui.CARD_AFTER_MS], [130, 650]);
  await shown(button({}), async (host) => {
    const [face] = faces(host);
    const avatar = host.querySelector('[data-slot="person-avatar"]');
    assert.equal(face.getAttribute("aria-label"), "Dana Reviewer");
    await pointer(face, "pointerover");
    await wait(60);
    assert.equal(mode(), "closed");
    await wait(150);
    assert.equal(mode(), "name");
    assert.equal(pop().getAttribute("role"), "tooltip");
    assert.ok(has(pop(), avatar), "the same element, in the name");
    assert.equal(face.getAttribute("aria-expanded"), "false");
    assert.equal(
      document.getElementById(face.getAttribute("aria-describedby"))
        .textContent,
      "Wrote this 2 hours ago",
    );
    await wait(300);
    assert.equal(mode(), "name");
    await wait(450);
    assert.equal(mode(), "card");
    assert.equal(pop().getAttribute("role"), "dialog");
    assert.equal(pop().getAttribute("aria-label"), "Dana Reviewer");
    assert.equal(face.getAttribute("aria-controls"), pop().id);
    assert.ok(has(pop(), avatar), "the same element, in the card");
    // Beside the written name it is decoration, at its named size.
    assert.equal(avatar.getAttribute("data-face-size"), "lg");
    assert.equal(avatar.getAttribute("aria-hidden"), "true");
    assert.equal(avatar.getAttribute("aria-label"), null);
    await pointer(face, "pointerout");
    await wait(300);
    assert.equal(mode(), "closed");
    assert.ok(has(face, avatar), "home again");
  });
});

test("an owner's face says so; every face says its person's state", async () => {
  for (const [place, state, label] of [
    ["owner", undefined, "Owner: Dana Reviewer"],
    ["owner", "editing", "Owner: Dana Reviewer, editing"],
    ["comment", "editing", "Dana Reviewer, editing"],
  ])
    await shown(button({ place, state }), async (host) =>
      assert.equal(faces(host)[0].getAttribute("aria-label"), label),
    );
});

test("it closes when the window is resized", async () => {
  await shown(button({ actions: [action("Reply")] }), async (host) => {
    await click(faces(host)[0]);
    assert.equal(mode(), "card");
    await fire(window, new window.Event("resize"));
    assert.equal(mode(), "closed");
    assert.ok(document.activeElement.isSameNode(faces(host)[0]));
  });
});

test("200 faces, one card, and no request", async () => {
  const many = Array.from({ length: 200 }, (_, n) =>
    button({ key: n, person: { subjectId: `s-${n}`, name: `Person ${n}` } }),
  );
  await shown(h("div", null, many), async (host) => {
    const before = fetched;
    for (const n of [0, 120, 199]) {
      await click(faces(host)[n]);
      assert.equal(pops(), 1);
      assert.equal(pop().getAttribute("aria-label"), `Person ${n}`);
    }
    assert.equal(fetched, before);
  });
  assert.equal(pops(), 0, "it goes with its face");
});

test("one action in words, the others as icons, none disabled; some places have none", async () => {
  const actions = [action("Reply"), action("Compare"), action("Change role")];
  for (const place of ["comment", "history", "access"])
    await shown(button({ place, actions }), async (host) => {
      await click(faces(host)[0]);
      const all = [...pop().querySelectorAll("button")];
      assert.deepEqual(
        all.map((b) => b.textContent.trim() || b.getAttribute("aria-label")),
        ["Reply", "Compare", "Change role"],
      );
      assert.equal(all[1].textContent.trim(), "", "an icon");
      assert.equal(pop().querySelectorAll(":disabled").length, 0);
    });
  for (const place of ["owner", "tab-strip", "mention", "other"])
    await shown(button({ place, actions }), async (host) => {
      await click(faces(host)[0]);
      assert.equal(mode(), "card");
      assert.equal(pop().querySelectorAll("button").length, 0, place);
    });
});

test("an action closes the card, and what it opens keeps the keyboard", async () => {
  const field = h("input", { id: "field" });
  const actions = [
    action("Reply", () => document.getElementById("field").focus()),
    action("Compare"),
  ];
  await shown(h("div", null, field, button({ actions })), async (host) => {
    const [face] = faces(host);
    await click(face);
    await click(pop().querySelectorAll("button")[0]);
    await wait(50);
    assert.equal(mode(), "closed");
    assert.equal(document.activeElement.id, "field");
    await click(face);
    await click(pop().querySelectorAll("button")[1]);
    await wait(50);
    assert.equal(document.activeElement.dataset.slot, "person-button");
  });
});

test("the keyboard goes into the card and comes back; the row around it hears nothing", async () => {
  let heard = 0;
  const hear = () => (heard += 1);
  const row = h(
    "div",
    { onClick: hear, onKeyDown: hear },
    button({ actions: [action("Reply"), action("Compare")] }),
  );
  await shown(row, async (host) => {
    const [face] = faces(host);
    const at = () =>
      document.activeElement.textContent.trim() ||
      document.activeElement.getAttribute("aria-label");
    await click(face);
    assert.equal(at(), "Reply");
    await key(document.activeElement, "ArrowDown");
    await key(document.activeElement, "Escape");
    assert.equal(mode(), "closed");
    assert.ok(document.activeElement.isSameNode(face));
    await click(face);
    await act(async () => pop().querySelectorAll("button")[1].focus());
    await key(document.activeElement, "Tab");
    assert.equal(mode(), "closed");
    assert.ok(document.activeElement.isSameNode(face), "past the last");
    await click(face);
    await key(document.activeElement, "Tab", { shiftKey: true });
    assert.ok(document.activeElement.isSameNode(face), "before the first");
    assert.equal(heard, 0);
  });
});

const two = () =>
  h(
    "div",
    null,
    button({ key: "a", person: { subjectId: "s-a", name: "Ada" } }),
    button({ key: "b", person: { subjectId: "s-b", name: "Ben" } }),
  );
const shownName = () =>
  pop()?.querySelector('[data-slot="person-pop-name"]').textContent ?? "";

test("a face brushed on the way out leaves nothing open, and no card comes", async () => {
  await shown(two(), async (host) => {
    const [a, b] = faces(host);
    const modes = new Set();
    const watch = new window.MutationObserver(() => modes.add(mode()));
    watch.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    await pointer(a, "pointerover");
    await wait(200);
    assert.equal(shownName(), "Ada");
    await pointer(a, "pointerout");
    await pointer(b, "pointerover");
    await wait(60);
    await pointer(b, "pointerout");
    await wait(900);
    watch.disconnect();
    assert.equal(mode(), "closed");
    assert.deepEqual([...modes].sort(), ["closed", "name"]);
  });
});

test("from one face to the next: the next one's name, the first one's gone", async () => {
  await shown(two(), async (host) => {
    const [a, b] = faces(host);
    await pointer(a, "pointerover");
    await wait(200);
    await pointer(a, "pointerout");
    await pointer(b, "pointerover");
    await wait(180);
    assert.equal(pops(), 1);
    assert.equal(mode(), "name");
    assert.equal(shownName(), "Ben");
  });
});

test("a name that is closing does not become the card; crossing back is one stay", async () => {
  await shown(button({}), async (host) => {
    const [face] = faces(host);
    await pointer(face, "pointerover");
    await wait(200);
    // The name has been there for 70 ms or more; the card is due 650 ms after it came.
    await wait(500);
    await pointer(face, "pointerout");
    await wait(130);
    assert.equal(mode(), "name", "due while it closes, and still the name");
    await pointer(pop(), "pointerover");
    await wait(20);
    assert.equal(mode(), "card", "back in time: the stay went on");
  });
});

test("closed under a resting pointer, it stays closed until the pointer leaves and comes back", async () => {
  await shown(button({}), async (host) => {
    const [face] = faces(host);
    await click(face);
    await pointer(pop(), "pointerover", 9000);
    await key(document.activeElement, "Escape");
    await pointer(face, "pointerover", 9000);
    await wait(250);
    assert.equal(mode(), "closed");
    await pointer(face, "pointerout", 9001);
    await pointer(document.body, "pointermove", 9001);
    await pointer(face, "pointerover", 9000);
    await wait(250);
    assert.equal(mode(), "name");
  });
});

test("the same when only the face heard the pointer: the pop opened under it and it stood still", async () => {
  await shown(button({}), async (host) => {
    const [face] = faces(host);
    await pointer(face, "pointerover", 9100);
    await wait(250);
    assert.equal(mode(), "name");
    await key(document.body, "Escape");
    assert.equal(mode(), "closed");
    await pointer(face, "pointerover", 9100);
    await wait(250);
    assert.equal(mode(), "closed");
  });
});

test("the keyboard takes the name from a face the pointer rests on, and keeps it", async () => {
  await shown(two(), async (host) => {
    const [a, b] = faces(host);
    await act(async () => b.focus());
    await wait(200);
    assert.equal(shownName(), "Ben");
    for (const rests of ["the face", "its name"]) {
      await pointer(a, "pointerover", 9200);
      await wait(200);
      assert.equal(shownName(), "Ada");
      if (rests === "its name") {
        await pointer(a, "pointerout", 9200);
        await pointer(pop(), "pointerover", 9200);
      }
      await act(async () => a.focus());
      await act(async () => b.focus());
      await pointer(a, "pointerover", 9200);
      await wait(300);
      assert.equal(shownName(), "Ben", `the pointer rested on ${rests}`);
      await pointer(a, "pointerout", 9300);
      await pointer(document.body, "pointermove", 9300);
    }
  });
});

test("another face opened by key while the pointer rests on a name: the name does not come back", async () => {
  await shown(two(), async (host) => {
    const [a, b] = faces(host);
    await act(async () => b.focus());
    await pointer(a, "pointerover", 9400);
    await wait(250);
    assert.equal(shownName(), "Ada");
    // Enter on the face that has the keyboard: no focus moves, so nothing closes the name first.
    await click(b);
    assert.equal(mode(), "card");
    await pointer(a, "pointerover", 9400);
    await key(document.activeElement, "Escape");
    await wait(250);
    assert.equal(mode(), "closed");
  });
});

test("Enter held down does not open the card again", async () => {
  await shown(button({ actions: [action("Reply")] }), async (host) => {
    const [face] = faces(host);
    const pressed = async (more) => {
      const down = new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        ...more,
      });
      await fire(face, down);
      // The browser's click on a button, unless the key was refused.
      if (!down.defaultPrevented) await click(face);
    };
    await pressed({ repeat: true });
    assert.equal(mode(), "closed");
    await pressed({});
    assert.equal(mode(), "card");
  });
});

test("the card is described by its line, when it has one", async () => {
  await shown(button({}), async (host) => {
    await click(faces(host)[0]);
    const line = document.getElementById(
      pop().getAttribute("aria-describedby"),
    );
    assert.equal(line.textContent, "Wrote this 2 hours ago");
  });
  await shown(button({ line: "" }), async (host) => {
    await click(faces(host)[0]);
    assert.equal(pop().hasAttribute("aria-describedby"), false);
  });
});

test("Tab stays in a dialog while a name or a card shows over it", async () => {
  const dialog = h(
    "div",
    { role: "dialog", "data-state": "open" },
    h("input", { id: "first" }),
    button({}),
    h("button", { id: "last" }, "Save"),
    h("button", { disabled: true }, "Delete"),
  );
  await shown(dialog, async (host) => {
    const tab = async (from, more) => {
      const at = document.getElementById(from);
      await act(async () => at.focus());
      const down = new window.KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
        ...more,
      });
      await fire(at, down);
      return down.defaultPrevented ? document.activeElement.id : "the browser";
    };
    for (const shows of ["name", "card"]) {
      for (const [from, more, to] of [
        ["last", {}, "first"],
        ["first", { shiftKey: true }, "last"],
        ["first", {}, "the browser"],
      ]) {
        await act(async () => document.getElementById(from).focus());
        await pointer(faces(host)[0], "pointerover");
        await wait(shows === "name" ? 200 : 850);
        assert.equal(mode(), shows);
        assert.equal(await tab(from, more), to, `${shows}, from ${from}`);
        await pointer(faces(host)[0], "pointerout");
        await pointer(document.body, "pointermove");
        await wait(300);
        assert.equal(mode(), "closed");
      }
    }
  });
});

test("reduced motion and a quiet view: it opens without growing", async () => {
  const morphs = async (host) => {
    await click(faces(host)[0]);
    return pop().hasAttribute("data-morph");
  };
  assert.equal(await shown(button({}), morphs), true);
  const quiet = h(ui.FaceQuiet, { value: true }, button({}));
  assert.equal(await shown(quiet, morphs), false);
  system.reduced = true;
  assert.equal(await shown(button({}), morphs), false);
  system.reduced = false;
});

test("a long press in the card does not open the menu of the row around the face", async () => {
  const row = h(
    ui.ContextMenu,
    null,
    h(
      ui.ContextMenuTrigger,
      { asChild: true },
      h("div", { id: "row" }, button({})),
    ),
    h(ui.ContextMenuContent, null, h(ui.ContextMenuItem, null, "Rename")),
  );
  await shown(row, async (host) => {
    const longPress = async (target) => {
      const down = new window.MouseEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(down, "pointerType", { value: "touch" });
      await fire(target, down);
      await wait(800);
      return document.querySelectorAll('[role="menu"]').length;
    };
    await click(faces(host)[0]);
    assert.equal(mode(), "card");
    const line = pop().querySelector('[data-slot="person-pop-line"]');
    assert.equal(await longPress(line), 0);
    assert.equal(mode(), "card");
    assert.equal(await longPress(document.getElementById("row")), 1);
  });
});
