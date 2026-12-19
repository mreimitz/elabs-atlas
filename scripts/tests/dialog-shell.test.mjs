/**
 * DG-188 milestone 1 — the dialog shell (`src/shell/dialog-shell.tsx`).
 *
 * - The focus rule: opening a dialog focuses its first input; with none, the dialog itself;
 *   never Cancel or any other footer button (checked on `focusOnOpen` and on a real brand-ui
 *   dialog mounted in jsdom).
 * - The size scale extends the wide-dialog class, and a dialog is never wider than the viewport
 *   less a 1rem gutter each side.
 * - The footer: read-only shows a single Close; every other dialog shows secondary then primary,
 *   the destructive primary red.
 * - The scrolling body is a tab stop only when it overflows and holds nothing focusable; then
 *   it draws brand-ui's thin inset ring, otherwise no ring (owner decision 2026-10-24).
 * - A dialog without a description is described by its body, never by a missing element.
 * - Focus returns to the opener on close; clicks outside do not close a destructive confirm;
 *   open shells count as keyboard layers (DG-186) and Escape reaches the caller's handler.
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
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
const { act, createElement: h, Fragment } = await import("react");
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
const shell = await load("src/shell/dialog-shell.tsx");
const sizes = await load("src/shell/dialog-sizes.ts");
const layers = await load("src/shell/layer-stack.ts");
const { Dialog, DialogTrigger } = await import("@elabs-ai/components-ui");

/**
 * jsdom has no layout: every `scrollHeight` and `clientHeight` is 0. Tests that need a scrolling
 * body set `bodyOverflows`; the dialog body then reports 600 px of content in a 200 px box.
 */
let bodyOverflows = false;
const isBody = (element) =>
  element.getAttribute?.("data-slot") === "dialog-body";
Object.defineProperty(window.HTMLElement.prototype, "scrollHeight", {
  configurable: true,
  get() {
    return isBody(this) ? (bodyOverflows ? 600 : 200) : 0;
  },
});
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get() {
    return isBody(this) ? 200 : 0;
  },
});
/** Lets effects, observers, Radix's timers and the shell's per-frame rechecks run. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  });

const body = document.body;
/**
 * An element as a short string for assertions: a failing `assert.equal` on two jsdom nodes
 * would make Node print their whole object graph, which never finishes.
 */
function describe(element) {
  if (!element) return String(element);
  const slot = element.getAttribute("data-slot");
  const role = element.getAttribute("role");
  return [
    element.tagName.toLowerCase(),
    element.id ? `#${element.id}` : "",
    role ? `[role=${role}]` : "",
    slot ? `[data-slot=${slot}]` : "",
    ` "${element.textContent.slice(0, 40)}"`,
  ].join("");
}
const focusedElement = () => describe(document.activeElement);
function fixture(html) {
  const content = document.createElement("div");
  content.setAttribute("role", "dialog");
  content.setAttribute("data-test-fixture", "");
  content.innerHTML = html;
  body.append(content);
  return content;
}
const footer = `<div data-slot="dialog-footer"><button>Cancel</button><button>Delete</button></div>`;

// ── The focus rule, on the function ──────────────────────────────────────────────────────

test("focusOnOpen: the first input takes focus, not the buttons before it", () => {
  const content = fixture(
    `<h2>Rename</h2><button>Help</button><div data-slot="dialog-body"><input id="name"><input id="second"></div>${footer}`,
  );
  const focused = shell.focusOnOpen(content);
  assert.equal(focused.id, "name");
  assert.equal(focusedElement(), describe(focused));
  content.remove();
});

test("focusOnOpen: textareas, selects and combobox triggers count as inputs", () => {
  for (const [html, id] of [
    [`<textarea id="t"></textarea>`, "t"],
    [`<select id="s"><option>a</option></select>`, "s"],
    [`<button role="combobox" id="c">Folder</button>`, "c"],
    [`<div contenteditable="true" id="e"></div>`, "e"],
  ]) {
    const content = fixture(`<button>Help</button>${html}${footer}`);
    assert.equal(shell.focusOnOpen(content).id, id, html);
    content.remove();
  }
});

test("focusOnOpen: disabled, hidden and button-type inputs are skipped", () => {
  const content = fixture(
    `<input type="hidden" id="h"><input disabled id="d"><input type="submit" id="s">` +
      `<div hidden><input id="in-hidden"></div><input aria-disabled="true" id="ad">` +
      `<input id="real">${footer}`,
  );
  assert.equal(shell.focusOnOpen(content).id, "real");
  content.remove();
});

test("focusOnOpen: a confirm with no input focuses the dialog itself, never Cancel", () => {
  const content = fixture(`<p>Move "Plan" to Trash?</p>${footer}`);
  const focused = shell.focusOnOpen(content);
  assert.equal(describe(focused), describe(content));
  assert.equal(focusedElement(), describe(content));
  content.remove();
});

test("focusOnOpen: an input inside the footer is never the target", () => {
  const content = fixture(
    `<p>Text only</p><div data-slot="dialog-footer"><input id="in-footer"><button>Cancel</button></div>`,
  );
  assert.equal(describe(shell.focusOnOpen(content)), describe(content));
  content.remove();
});

test("focusOnOpen: a field that refuses focus falls through to the next one", () => {
  const content = fixture(`<input id="refuses"><input id="takes">${footer}`);
  // A browser does not focus a `display: none` field; jsdom has no layout, so say so here.
  content.querySelector("#refuses").focus = () => {};
  assert.equal(shell.focusOnOpen(content).id, "takes");
  content.remove();
});

test("focusOnOpen: a code editor's textbox is never the first input", () => {
  const editor =
    `<div class="monaco-editor"><div class="inputarea"><textarea id="monaco"></textarea></div>` +
    `<div role="textbox" id="monaco-role"></div></div>`;
  const content = fixture(`${editor}<input id="real">${footer}`);
  assert.equal(shell.focusOnOpen(content).id, "real");
  content.remove();
  const editorOnly = fixture(`${editor}${footer}`);
  assert.equal(describe(shell.focusOnOpen(editorOnly)), describe(editorOnly));
  editorOnly.remove();
});

test("focusOnOpen: a radio group is entered at its checked radio", () => {
  const radios = fixture(
    `<input type="radio" name="kind" id="a"><input type="radio" name="kind" id="b" checked>` +
      `<input type="radio" name="other" id="c" checked>${footer}`,
  );
  assert.equal(shell.focusOnOpen(radios).id, "b");
  radios.remove();
  // None checked: the first radio, as Tab would.
  const none = fixture(
    `<input type="radio" name="kind" id="a"><input type="radio" name="kind" id="b">${footer}`,
  );
  assert.equal(shell.focusOnOpen(none).id, "a");
  none.remove();
  // A disabled checked radio is not the target.
  const disabled = fixture(
    `<input type="radio" name="kind" id="a"><input type="radio" name="kind" id="b" checked disabled>${footer}`,
  );
  assert.equal(shell.focusOnOpen(disabled).id, "a");
  disabled.remove();
  // ARIA radios: the checked one of the same radiogroup.
  const aria = fixture(
    `<div role="radiogroup"><div role="radio" aria-checked="false" id="x" tabindex="0"></div>` +
      `<div role="radio" aria-checked="true" id="y" tabindex="0"></div></div>${footer}`,
  );
  assert.equal(shell.focusOnOpen(aria).id, "y");
  aria.remove();
  // A roving radiogroup with none checked (brand-ui's RadioGroup, as Move draws its folders):
  // every radio is out of the Tab order and the group is the stop, entered at its first usable
  // radio, as Tab would.
  const roving = fixture(
    `<div role="radiogroup" tabindex="0">` +
      `<button role="radio" aria-checked="false" id="current" tabindex="-1" disabled></button>` +
      `<button role="radio" aria-checked="false" id="p" tabindex="-1"></button>` +
      `<button role="radio" aria-checked="false" id="q" tabindex="-1"></button></div>${footer}`,
  );
  assert.equal(shell.focusOnOpen(roving).id, "p");
  roving.remove();
  // Every radio disabled: no input, so the dialog itself.
  const closed = fixture(
    `<div role="radiogroup" tabindex="0"><button role="radio" aria-checked="false" tabindex="-1" disabled></button></div>${footer}`,
  );
  assert.equal(shell.focusOnOpen(closed), closed);
  closed.remove();
});

// ── The shell, mounted as a real brand-ui dialog ─────────────────────────────────────────

async function mount(props, onOpenChange = () => {}, wrap = (node) => node) {
  const host = document.createElement("div");
  body.append(host);
  const reactRoot = createRoot(host);
  const opener = document.createElement("button");
  opener.textContent = "Open";
  body.append(opener);
  opener.focus();
  await act(async () => {
    reactRoot.render(
      wrap(
        h(Dialog, { open: true, onOpenChange }, h(shell.DialogShell, props)),
      ),
    );
  });
  // Radix focuses on mount inside an effect; let it settle.
  await settle();
  const dialog = document.querySelector(
    '[data-dialog-size][data-state="open"]',
  );
  let mounted = true;
  const view = {
    dialog,
    footerButtons: [
      ...(dialog?.querySelectorAll('[data-slot="dialog-footer"] button') ?? []),
    ],
    async unmount() {
      if (!mounted) return;
      mounted = false;
      await act(async () => reactRoot.unmount());
      host.remove();
      opener.remove();
    },
  };
  views.add(view);
  return view;
}

// A failed assertion skips the test's own unmount: tidy up after every test regardless, and
// close the window at the end so its timers do not keep the process alive.
const views = new Set();
afterEach(async () => {
  for (const view of views) await view.unmount();
  views.clear();
  bodyOverflows = false;
  for (const leftover of body.querySelectorAll("[data-test-fixture]"))
    leftover.remove();
});
after(() => window.close());

const field = (id) => h("input", { id, "aria-label": id });

test("a form dialog opens with focus in its first input, past a button before it", async () => {
  const view = await mount({
    size: "md",
    title: "Rename",
    description: "A new name.",
    primary: { label: "Rename" },
    onSubmit: (event) => event.preventDefault(),
    children: [
      h("p", { key: "p" }, "Names are unique."),
      // brand-ui alone would focus this, the body's first control.
      h("button", { key: "b", type: "button" }, "Naming rules"),
      h("div", { key: "f" }, field("name")),
    ],
  });
  assert.equal(document.activeElement?.id, "name");
  assert.equal(view.dialog.getAttribute("data-dialog-size"), "md");
  assert.equal(view.dialog.getAttribute("role"), "dialog");
  await view.unmount();
});

test("a destructive confirm opens with focus on the dialog, not Cancel, and draws a red primary", async () => {
  const view = await mount({
    size: "sm",
    variant: "destructive",
    title: "Move to Trash?",
    description: "You can restore it from Trash.",
    primary: { label: "Move to Trash" },
    children: h("p", null, "Plan.yaml"),
  });
  assert.equal(focusedElement(), describe(view.dialog));
  const [cancel, confirm] = view.footerButtons;
  assert.equal(cancel.textContent, "Cancel");
  assert.notEqual(focusedElement(), describe(cancel));
  assert.equal(confirm.textContent, "Move to Trash");
  assert.match(confirm.className, /\bbg-destructive\b/);
  assert.equal(view.dialog.getAttribute("role"), "alertdialog");
  assert.equal(view.dialog.getAttribute("data-dialog-variant"), "destructive");
  await view.unmount();
});

/**
 * DG-614 — the controls rule allows three button kinds (accent, gray plate, bare icon) and no
 * outline buttons. brand-ui's gray plate is `secondary`: a `bg-secondary` fill and an inset ring
 * whose colour is transparent by default; its outline is `border-button-outline-border`.
 */
const isPlate = (button, name) => {
  assert.match(
    button.className,
    /\bbg-secondary\b/,
    `${name} is the gray plate`,
  );
  assert.doesNotMatch(
    button.className,
    /\bborder-button-outline-border\b|(^|\s)border(\s|$)/,
    `${name} draws no outline`,
  );
};

test("Cancel, Close and the extra footer actions are the gray plate, never an outline (DG-614)", async () => {
  const form = await mount({
    size: "md",
    title: "Rename",
    primary: { label: "Rename" },
    actions: [{ label: "Preview", slot: "extra" }],
    onSubmit: (event) => event.preventDefault(),
    children: h("div", null, field("name")),
  });
  const [cancel, extra, primary] = form.footerButtons;
  assert.equal(cancel.textContent, "Cancel");
  isPlate(cancel, "Cancel");
  assert.equal(extra.textContent, "Preview");
  isPlate(extra, "an extra action");
  assert.match(
    primary.className,
    /\bbg-primary\b/,
    "the primary keeps the accent",
  );
  await form.unmount();
  const destructive = await mount({
    size: "sm",
    variant: "destructive",
    title: "Move to Trash?",
    primary: { label: "Move to Trash" },
    children: h("p", null, "Plan.yaml"),
  });
  isPlate(destructive.footerButtons[0], "a destructive confirm's Cancel");
  await destructive.unmount();
  const readOnly = await mount({
    size: "lg",
    variant: "read-only",
    title: "Properties",
    actions: [{ label: "Copy" }],
    children: h("p", null, "architecture"),
  });
  const [copy, close] = readOnly.footerButtons;
  isPlate(copy, "a read-only dialog's extra action");
  assert.equal(close.textContent, "Close");
  isPlate(close, "Close");
  await readOnly.unmount();
});

test("a primary that cannot be used may step back to the gray plate; unset it keeps the dialog's colour (critic round 3, DG-614)", async () => {
  const view = await mount({
    size: "sm",
    title: "Publish folder to Public",
    primary: { label: "Publish now", disabled: true, variant: "secondary" },
    children: h("p", null, "A story here cannot be published yet."),
  });
  const confirm = view.footerButtons.at(-1);
  assert.equal(confirm.textContent, "Publish now");
  assert.equal(confirm.disabled, true);
  assert.doesNotMatch(confirm.className, /\bbg-primary\b/);
  isPlate(confirm, "the held primary");
  await view.unmount();
  const plain = await mount({
    size: "sm",
    title: "Publish folder to Public",
    primary: { label: "Publish now" },
    children: h("p", null, "Ready."),
  });
  assert.match(plain.footerButtons.at(-1).className, /\bbg-primary\b/);
  await plain.unmount();
});

test("secondary then primary, in that order; Cancel unless named; primary submits a form", async () => {
  const view = await mount({
    size: "lg",
    title: "Publish",
    primary: { label: "Submit" },
    onSubmit: (event) => event.preventDefault(),
    children: field("note"),
  });
  const labels = view.footerButtons.map((b) => b.textContent);
  assert.deepEqual(labels, ["Cancel", "Submit"]);
  assert.equal(view.footerButtons[1].getAttribute("type"), "submit");
  assert.equal(view.footerButtons[0].getAttribute("type"), "button");
  assert.ok(
    view.dialog.querySelector("form"),
    "header, body and footer sit in a form",
  );
  await view.unmount();

  const named = await mount({
    size: "md",
    title: "Source update",
    primary: { label: "Apply" },
    secondary: { label: "Keep mine" },
  });
  assert.deepEqual(
    named.footerButtons.map((b) => b.textContent),
    ["Keep mine", "Apply"],
  );
  assert.equal(named.footerButtons[1].getAttribute("type"), "button");
  await named.unmount();
});

test("a read-only dialog shows a single Close", async () => {
  const view = await mount({
    size: "lg",
    variant: "read-only",
    title: "Properties",
    children: h(
      "dl",
      null,
      h("dt", null, "Kind"),
      h("dd", null, "architecture"),
    ),
  });
  assert.deepEqual(
    view.footerButtons.map((b) => b.textContent),
    ["Close"],
  );
  // No input: the dialog itself, not the Close button.
  assert.equal(focusedElement(), describe(view.dialog));
  await view.unmount();
});

const scrollerOf = (view) =>
  view.dialog.querySelector('[data-slot="dialog-body"]');

test("the body: a short text-only body is not a tab stop and draws no ring", async () => {
  const view = await mount({
    size: "xl",
    variant: "read-only",
    title: "Access",
    children: h("p", null, "Short text"),
  });
  const scroller = scrollerOf(view);
  assert.ok(scroller, "brand-ui's DialogBody holds the children");
  assert.equal(scroller.getAttribute("tabindex"), "-1");
  // brand-ui gives it `focus-ring`; the shell cancels both layers of that ring on the body.
  assert.match(scroller.className, /focus-visible:\[box-shadow:none\]!/);
  assert.match(scroller.className, /focus-visible:outline-none!/);
  assert.doesNotMatch(scroller.className, /focus-ring-inset/);
  // The dialog itself draws no outline when it takes focus.
  assert.match(view.dialog.className, /\boutline-none\b/);
});

test("the body: an overflowing text-only body is a tab stop with the thin inset ring", async () => {
  bodyOverflows = true;
  const view = await mount({
    size: "lg",
    variant: "read-only",
    title: "Properties",
    children: h("p", null, "Long text"),
  });
  const scroller = scrollerOf(view);
  assert.equal(scroller.getAttribute("tabindex"), "0");
  assert.ok(
    scroller.classList.contains(shell.DIALOG_BODY_RING.tabStop),
    "brand-ui's inset ring, important so it wins over the outer focus-ring",
  );
  assert.equal(shell.DIALOG_BODY_RING.tabStop, "focus-ring-inset!");
  assert.doesNotMatch(scroller.className, /focus-visible:outline-none!/);
  // Focus on open still goes to the dialog, not the body.
  assert.equal(focusedElement(), describe(view.dialog));
});

test("the body: a dialog with fields never puts its body in the Tab order, scrolling or not", async () => {
  for (const overflows of [false, true]) {
    bodyOverflows = overflows;
    const view = await mount({
      size: "md",
      title: "Rename",
      primary: { label: "Rename" },
      onSubmit: (event) => event.preventDefault(),
      children: [h("p", { key: "p" }, "Names are unique."), field("name")],
    });
    const scroller = scrollerOf(view);
    assert.equal(
      scroller.getAttribute("tabindex"),
      "-1",
      `overflows ${overflows}`,
    );
    assert.doesNotMatch(scroller.className, /focus-ring-inset/);
    await view.unmount();
  }
});

test("the body: the tab stop follows the body's contents as they change", async () => {
  const view = await mount({
    size: "lg",
    variant: "read-only",
    title: "Log",
    children: h("p", null, "One line"),
  });
  const scroller = scrollerOf(view);
  assert.equal(scroller.getAttribute("tabindex"), "-1");
  // More text arrives and now overflows the body.
  bodyOverflows = true;
  await act(async () => scroller.append(document.createElement("p")));
  await settle();
  assert.equal(scroller.getAttribute("tabindex"), "0");
  // A link arrives: it scrolls the body for the keyboard, so the body steps out again.
  const link = document.createElement("a");
  link.href = "#more";
  await act(async () => scroller.append(link));
  await settle();
  assert.equal(scroller.getAttribute("tabindex"), "-1");
});

test("the body: content that overflowed only while it slid in leaves no tab stop once it stops", async () => {
  const view = await mount({
    size: "md",
    variant: "read-only",
    title: "Folders",
    children: h("p", null, "Reading…"),
  });
  const scroller = scrollerOf(view);
  assert.equal(scroller.getAttribute("tabindex"), "-1");
  // An empty state arrives, drawn 8 px low by its enter animation: the body overflows.
  bodyOverflows = true;
  const empty = document.createElement("div");
  await act(async () => scroller.replaceChildren(empty));
  await settle();
  assert.equal(scroller.getAttribute("tabindex"), "0");
  // Becoming a tab stop changes the body's own attributes, which queue one more check: let it
  // run while the content still overflows.
  await settle();
  await settle();
  assert.equal(scroller.getAttribute("tabindex"), "0");
  // The animation ends in place: no size or DOM change, only the end event.
  bodyOverflows = false;
  await act(async () =>
    empty.dispatchEvent(new window.Event("animationend", { bubbles: true })),
  );
  await settle();
  assert.equal(scroller.getAttribute("tabindex"), "-1", "animationend");
  bodyOverflows = true;
  await act(async () => empty.append(document.createElement("p")));
  await settle();
  await settle();
  await settle();
  assert.equal(scroller.getAttribute("tabindex"), "0");
  bodyOverflows = false;
  await act(async () =>
    empty.dispatchEvent(new window.Event("transitionend", { bubbles: true })),
  );
  await settle();
  assert.equal(scroller.getAttribute("tabindex"), "-1", "transitionend");
});

test("bodyNeedsTabStop: only an overflowing body with nothing focusable", () => {
  const make = (html, overflow) => {
    const element = fixture(html);
    element.setAttribute("data-slot", "dialog-body");
    bodyOverflows = overflow;
    return element;
  };
  assert.equal(shell.bodyNeedsTabStop(make("<p>text</p>", false)), false);
  assert.equal(shell.bodyNeedsTabStop(make("<p>text</p>", true)), true);
  assert.equal(shell.bodyNeedsTabStop(make("<input>", true)), false);
  assert.equal(shell.bodyNeedsTabStop(make("<button>x</button>", true)), false);
  assert.equal(
    shell.bodyNeedsTabStop(make("<button disabled>x</button>", true)),
    true,
  );
  assert.equal(
    shell.bodyNeedsTabStop(make("<div hidden><input></div><p>t</p>", true)),
    true,
  );
});

test("bodyNeedsTabStop: tabindex=-1 controls and controls in a disabled fieldset are not Tab stops", () => {
  const make = (html) => {
    const element = fixture(html);
    element.setAttribute("data-slot", "dialog-body");
    bodyOverflows = true;
    return element;
  };
  for (const html of [
    `<p>t</p><button tabindex="-1">x</button><a href="#a" tabindex="-1">l</a>`,
    `<p>t</p><input tabindex="-1"><select tabindex="-1"></select><textarea tabindex="-1"></textarea>`,
    `<p>t</p><fieldset disabled><input><button>x</button></fieldset>`,
    `<p>t</p><fieldset disabled><legend>L</legend><fieldset><select></select></fieldset></fieldset>`,
  ]) {
    assert.equal(shell.bodyNeedsTabStop(make(html)), true, html);
  }
  // The first legend of a disabled fieldset is not disabled by it.
  assert.equal(
    shell.bodyNeedsTabStop(
      make(`<fieldset disabled><legend><input></legend></fieldset>`),
    ),
    false,
  );
  assert.equal(
    shell.bodyNeedsTabStop(make(`<fieldset><input></fieldset>`)),
    false,
  );
});

test("bodyNeedsTabStop: controls hidden by CSS do not count, so the body stays scrollable", () => {
  // Tailwind's `hidden` and `sm:hidden` (a phone-width view of jsdom's window), as CSS.
  const sheet = document.createElement("style");
  sheet.textContent = `.hidden { display: none; } .sm\\:hidden { display: none; }`;
  document.head.append(sheet);
  try {
    const make = (html) => {
      const element = fixture(html);
      element.setAttribute("data-slot", "dialog-body");
      bodyOverflows = true;
      return element;
    };
    for (const html of [
      `<p>t</p><div style="display: none"><button>Edit</button></div>`,
      `<p>t</p><div style="visibility: hidden"><a href="#x">More</a></div>`,
      `<p>t</p><button style="visibility: collapse">x</button>`,
      `<p>t</p><div class="hidden"><input></div>`,
      `<p>t</p><div class="sm:hidden"><span><button>Menu</button></span></div>`,
    ]) {
      assert.equal(shell.bodyNeedsTabStop(make(html)), true, html);
    }
    // A shown control still counts, next to a hidden one or under a visible child of a
    // `visibility: hidden` parent.
    assert.equal(
      shell.bodyNeedsTabStop(
        make(`<div class="hidden"><input></div><button>Shown</button>`),
      ),
      false,
    );
    assert.equal(
      shell.bodyNeedsTabStop(
        make(
          `<div style="visibility: hidden"><button style="visibility: visible">x</button></div>`,
        ),
      ),
      false,
    );
    // A browser answers with checkVisibility (a collapsed section, content-visibility).
    const collapsed = make(`<p>t</p><button>Inside</button>`);
    const button = collapsed.querySelector("button");
    let asked;
    button.checkVisibility = (options) => {
      asked = options;
      return false;
    };
    assert.equal(shell.bodyNeedsTabStop(collapsed), true);
    assert.equal(asked?.visibilityProperty, true);
    button.checkVisibility = () => true;
    assert.equal(shell.bodyNeedsTabStop(collapsed), false);
  } finally {
    sheet.remove();
  }
});

test("the body: showing or hiding its only control by style or class re-checks the tab stop", async () => {
  bodyOverflows = true;
  const view = await mount({
    size: "lg",
    variant: "read-only",
    title: "Log",
    children: [
      h("p", { key: "p" }, "Long text"),
      h(
        "div",
        { key: "d", id: "row" },
        h("button", { type: "button" }, "Copy"),
      ),
    ],
  });
  const scroller = scrollerOf(view);
  const row = view.dialog.querySelector("#row");
  assert.equal(scroller.getAttribute("tabindex"), "-1");
  await act(async () => row.setAttribute("style", "display: none"));
  await settle();
  assert.equal(scroller.getAttribute("tabindex"), "0", "style hides it");
  await act(async () => row.removeAttribute("style"));
  await settle();
  assert.equal(scroller.getAttribute("tabindex"), "-1", "style shows it");
  const sheet = document.createElement("style");
  sheet.textContent = `.collapsed { display: none; }`;
  document.head.append(sheet);
  try {
    await act(async () => row.setAttribute("class", "collapsed"));
    await settle();
    assert.equal(scroller.getAttribute("tabindex"), "0", "a class hides it");
  } finally {
    sheet.remove();
  }
});

test("the body: many mutations in one frame produce one recheck, cancelled on unmount", async () => {
  bodyOverflows = true;
  const view = await mount({
    size: "lg",
    variant: "read-only",
    title: "Log",
    children: h("p", { id: "line" }, "Long text"),
  });
  const scroller = scrollerOf(view);
  const line = view.dialog.querySelector("#line");
  let checks = 0;
  const query = scroller.querySelectorAll.bind(scroller);
  scroller.querySelectorAll = (selector) => {
    checks += 1;
    return query(selector);
  };
  // A frame we release by hand.
  const queue = new Map();
  let nextFrame = 1;
  const { requestAnimationFrame, cancelAnimationFrame } = window;
  window.requestAnimationFrame = (callback) => {
    queue.set(nextFrame, callback);
    return nextFrame++;
  };
  window.cancelAnimationFrame = (id) => queue.delete(id);
  try {
    for (let i = 0; i < 6; i += 1) {
      await act(async () => line.setAttribute("class", `c${i}`));
    }
    assert.equal(queue.size, 1, "one frame is waiting");
    assert.equal(checks, 0, "nothing checked before the frame");
    await act(async () => {
      for (const callback of [...queue.values()]) callback(0);
      queue.clear();
    });
    assert.equal(checks, 1, "one check for six mutation batches");
    // A pending frame is cancelled when the dialog goes away.
    await act(async () => line.setAttribute("class", "again"));
    assert.equal(queue.size, 1);
    await view.unmount();
    assert.equal(queue.size, 0, "the pending frame is cancelled");
  } finally {
    window.requestAnimationFrame = requestAnimationFrame;
    window.cancelAnimationFrame = cancelAnimationFrame;
  }
});

test("the body: a focused tab stop keeps its ring and name while it holds focus, then drops them", async () => {
  bodyOverflows = true;
  const view = await mount({
    size: "lg",
    variant: "read-only",
    title: "Log",
    children: h("p", null, "Long text"),
  });
  const scroller = scrollerOf(view);
  assert.equal(scroller.getAttribute("tabindex"), "0");
  await act(async () => scroller.focus());
  await settle();
  // A link arrives under the keyboard user's focus: the body leaves the Tab order...
  const link = document.createElement("a");
  link.href = "#more";
  link.textContent = "More";
  await act(async () => scroller.append(link));
  await settle();
  assert.equal(scroller.getAttribute("tabindex"), "-1");
  // ...but focus stays where it was, still drawn and still named.
  assert.equal(focusedElement(), describe(scroller));
  assert.ok(scroller.classList.contains(shell.DIALOG_BODY_RING.tabStop));
  assert.equal(scroller.getAttribute("role"), "region");
  // Once focus leaves, the body is a plain container again.
  await act(async () => link.focus());
  await settle();
  assert.ok(!scroller.classList.contains(shell.DIALOG_BODY_RING.tabStop));
  assert.match(scroller.className, /focus-visible:outline-none!/);
  assert.equal(scroller.getAttribute("role"), null);
});

test("the body: as a tab stop it is a region named by the title; otherwise it has no role", async () => {
  bodyOverflows = true;
  const view = await mount({
    size: "lg",
    variant: "read-only",
    title: "Properties",
    children: h("p", null, "Long text"),
  });
  const scroller = scrollerOf(view);
  const title = view.dialog.querySelector('[data-slot="dialog-title"]');
  assert.ok(title.id, "the title has an id");
  assert.equal(scroller.getAttribute("role"), "region");
  assert.equal(scroller.getAttribute("aria-labelledby"), title.id);
  assert.equal(view.dialog.getAttribute("aria-labelledby"), title.id);
  await view.unmount();

  bodyOverflows = false;
  const short = await mount({
    size: "lg",
    variant: "read-only",
    title: "Properties",
    children: h("p", null, "Short"),
  });
  const shortTitle = short.dialog.querySelector('[data-slot="dialog-title"]');
  assert.equal(scrollerOf(short).getAttribute("role"), null);
  assert.equal(scrollerOf(short).getAttribute("aria-labelledby"), null);
  assert.equal(short.dialog.getAttribute("aria-labelledby"), shortTitle.id);
});

// ── Description ──────────────────────────────────────────────────────────────────────────

/** The element `aria-describedby` names, null without one, or a note that it names nothing. */
function describedBy(dialog) {
  const id = dialog.getAttribute("aria-describedby");
  if (id === null) return null;
  return document.getElementById(id) ?? `dangling #${id}`;
}

test("a destructive confirm without a description is described by its body", async () => {
  const view = await mount({
    size: "sm",
    variant: "destructive",
    title: "Move to Trash?",
    primary: { label: "Move to Trash" },
    children: h("p", null, "Plan.yaml goes to Trash."),
  });
  assert.equal(view.dialog.getAttribute("role"), "alertdialog");
  assert.equal(describe(describedBy(view.dialog)), describe(scrollerOf(view)));
});

test("descriptions: the given one, else none for a form; never a missing element", async () => {
  const given = await mount({
    size: "md",
    title: "Rename",
    description: "A new name.",
    primary: { label: "Rename" },
    children: field("name"),
  });
  assert.equal(describedBy(given.dialog)?.textContent, "A new name.");
  await given.unmount();

  // A form without a description is described by nothing: its fields are not read out on open.
  const form = await mount({
    size: "md",
    title: "Publish",
    primary: { label: "Publish" },
    children: [h("p", { key: "p" }, "Everyone sees it."), field("note")],
  });
  // As a string: a failing assertion on a jsdom node never finishes printing.
  assert.equal(describe(describedBy(form.dialog)), "null");
  await form.unmount();

  const empty = await mount({
    size: "sm",
    variant: "read-only",
    title: "Done",
  });
  assert.equal(describe(describedBy(empty.dialog)), "null");
  await empty.unmount();
});

test("descriptions: a destructive confirm with a field is still described by its body", async () => {
  const view = await mount({
    size: "sm",
    variant: "destructive",
    title: "Delete folder?",
    primary: { label: "Delete" },
    children: [
      h("p", { key: "p" }, "Type the folder name to confirm."),
      field("confirm-name"),
    ],
  });
  assert.equal(describe(describedBy(view.dialog)), describe(scrollerOf(view)));
});

test("descriptions: description={null} renders no empty description", async () => {
  for (const variant of ["form", "destructive"]) {
    const view = await mount({
      size: "sm",
      variant,
      title: "Rename",
      description: null,
      primary: { label: "OK" },
      children: h("p", null, "Body text."),
    });
    assert.equal(
      describe(view.dialog.querySelector('[data-slot="dialog-description"]')),
      "null",
      variant,
    );
    // The destructive confirm falls back to its body, the form to nothing.
    assert.equal(
      describe(describedBy(view.dialog)),
      variant === "destructive" ? describe(scrollerOf(view)) : "null",
      variant,
    );
    await view.unmount();
  }
});

test("descriptions: an empty fragment is no description", async () => {
  const view = await mount({
    size: "md",
    title: "Rename",
    description: h(Fragment, null, null, false, h(Fragment)),
    primary: { label: "OK" },
    children: field("name"),
  });
  assert.equal(
    describe(view.dialog.querySelector('[data-slot="dialog-description"]')),
    "null",
  );
  assert.equal(describe(describedBy(view.dialog)), "null");
  await view.unmount();

  const filled = await mount({
    size: "md",
    title: "Rename",
    description: h(Fragment, null, h("span", null, "A new name.")),
    primary: { label: "OK" },
    children: field("name"),
  });
  assert.equal(describedBy(filled.dialog)?.textContent, "A new name.");
});

// ── Footer and padding ───────────────────────────────────────────────────────────────────

test("the footer stacks secondary above primary on a phone: visual order is Tab order", async () => {
  const view = await mount({
    size: "sm",
    title: "Rename",
    primary: { label: "Rename" },
    children: field("name"),
  });
  const footerRow = view.dialog.querySelector('[data-slot="dialog-footer"]');
  assert.ok(footerRow.classList.contains("flex-col"));
  assert.ok(footerRow.classList.contains("sm:flex-row"));
  assert.ok(!footerRow.classList.contains("flex-col-reverse"));
});

test("every size pads 1rem on a phone and 1.5rem from sm up; xl keeps the wide class", async () => {
  for (const size of ["sm", "md", "lg", "xl"]) {
    const view = await mount({ size, variant: "read-only", title: size });
    for (const cls of ["p-4", "sm:p-6"])
      assert.ok(view.dialog.classList.contains(cls), `${size} ${cls}`);
    assert.ok(!view.dialog.classList.contains("p-6"), `${size} drops p-6`);
    await view.unmount();
  }
  assert.ok(sizes.DIALOG_SIZE_CLASS.xl.startsWith(sizes.WIDE_DIALOG_CLASS));
});

// ── Closing ──────────────────────────────────────────────────────────────────────────────

test("closing returns focus to the Dialog.Trigger that opened it; the caller's onCloseAutoFocus runs", async () => {
  const host = document.createElement("div");
  body.append(host);
  const reactRoot = createRoot(host);
  let closeAutoFocus = 0;
  await act(async () => {
    reactRoot.render(
      h(
        Dialog,
        null,
        h(DialogTrigger, { id: "opener" }, "Rename…"),
        h(shell.DialogShell, {
          size: "md",
          title: "Rename",
          primary: { label: "Rename" },
          onCloseAutoFocus: () => {
            closeAutoFocus += 1;
          },
          children: field("name"),
        }),
      ),
    );
  });
  const opener = document.getElementById("opener");
  try {
    opener.focus();
    await act(async () => opener.click());
    await settle();
    assert.equal(document.activeElement?.id, "name");
    const cancel = document.querySelector(
      '[data-slot="dialog-shell-secondary"]',
    );
    await act(async () => cancel.click());
    await settle();
    assert.equal(
      describe(document.querySelector("[data-dialog-size]")),
      "null",
      "closed",
    );
    assert.equal(closeAutoFocus, 1);
    assert.equal(focusedElement(), describe(opener));
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
});

/**
 * A left click on the page, outside the dialog: Radix waits for the click after a left
 * pointer-down before it dismisses. jsdom has no PointerEvent class.
 */
async function pressOutside() {
  await act(async () => {
    body.dispatchEvent(
      new window.MouseEvent("pointerdown", { bubbles: true, button: 0 }),
    );
    body.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, button: 0 }),
    );
  });
  await settle();
}

test("a click outside closes a form dialog but not a destructive confirm", async () => {
  const formCloses = [];
  const form = await mount(
    { size: "md", title: "Rename", primary: { label: "Rename" } },
    (open) => formCloses.push(open),
  );
  await pressOutside();
  assert.deepEqual(formCloses, [false], "the press reaches Radix in jsdom");
  await form.unmount();

  const confirmCloses = [];
  let callerSawIt = 0;
  await mount(
    {
      size: "sm",
      variant: "destructive",
      title: "Delete?",
      primary: { label: "Delete" },
      onInteractOutside: () => {
        callerSawIt += 1;
      },
    },
    (open) => confirmCloses.push(open),
  );
  await pressOutside();
  assert.deepEqual(confirmCloses, []);
  assert.equal(callerSawIt, 1, "the caller's onInteractOutside still runs");
});

test("a destructive confirm never submits, even when an untyped caller passes onSubmit", async () => {
  let submitted = 0;
  const view = await mount({
    size: "sm",
    variant: "destructive",
    title: "Delete?",
    primary: { label: "Delete" },
    onSubmit: () => {
      submitted += 1;
    },
    children: field("confirm-name"),
  });
  // A string, not the node: a failing assertion on a jsdom node never finishes printing.
  assert.equal(describe(view.dialog.querySelector("form")), "null");
  const [, red] = view.footerButtons;
  assert.equal(red.getAttribute("type"), "button");
  assert.equal(submitted, 0);
});

test("the shell owns the form submit: it prevents the default, stops at the dialog, and ignores a busy primary", async () => {
  const submits = [];
  const outer = [];
  const props = (busy) => ({
    size: "md",
    title: "Rename",
    // Does not preventDefault itself.
    onSubmit: (event) => submits.push(event),
    primary: { label: "Rename", busy },
    children: field("name"),
  });
  const wrap = (node) =>
    h("form", { onSubmit: (event) => outer.push(event) }, node);
  const submit = (view) =>
    act(async () => {
      const event = new window.Event("submit", {
        bubbles: true,
        cancelable: true,
      });
      view.dialog.querySelector("form").dispatchEvent(event);
      view.lastEvent = event;
    });

  const idle = await mount(props(false), () => {}, wrap);
  await submit(idle);
  assert.equal(submits.length, 1, "the caller's onSubmit ran");
  assert.equal(idle.lastEvent.defaultPrevented, true, "default prevented");
  assert.equal(outer.length, 0, "an outer form never sees the submit");
  await idle.unmount();

  const busy = await mount(props(true), () => {}, wrap);
  const primary = busy.footerButtons[1];
  // DG-614: busy is announced, not `disabled`, so focus stays on the button.
  assert.equal(primary.disabled, false, "a busy primary stays focusable");
  assert.equal(primary.getAttribute("aria-disabled"), "true");
  assert.equal(primary.getAttribute("aria-busy"), "true");
  await submit(busy);
  assert.equal(submits.length, 1, "a submit while busy is ignored");
  assert.equal(busy.lastEvent.defaultPrevented, true);
  assert.equal(outer.length, 0);
});

test("a busy primary keeps focus, and a click or Enter on it does nothing: no second submit (DG-614)", async () => {
  const submits = [];
  const clicks = [];
  const view = await mount({
    size: "md",
    title: "Rename",
    onSubmit: (event) => submits.push(event),
    primary: { label: "Rename", busy: true, onClick: () => clicks.push(1) },
    children: field("name"),
  });
  const primary = view.footerButtons[1];
  const form = view.dialog.querySelector("form");
  primary.focus();
  assert.equal(
    document.activeElement === primary
      ? "the primary"
      : describe(document.activeElement),
    "the primary",
    "a busy primary takes focus",
  );
  // A click on the submit button: its own handler and the form's submit.
  await act(async () => primary.click());
  // jsdom has no implicit submission: Enter in the field asks the form to submit, as a browser
  // does, and Enter on the focused button is a click on it, as above.
  await act(async () => form.requestSubmit());
  await act(async () => form.requestSubmit(primary));
  assert.equal(clicks.length, 0, "a press on a busy primary runs no handler");
  assert.equal(submits.length, 0, "a press on a busy primary submits nothing");
  assert.equal(
    document.activeElement === primary
      ? "the primary"
      : describe(document.activeElement),
    "the primary",
    "focus stays on the busy primary",
  );
});

// ── Layers (DG-186) ──────────────────────────────────────────────────────────────────────

test("open shells are keyboard layers, and Escape reaches the caller's onEscapeKeyDown", async () => {
  for (const variant of ["form", "destructive"]) {
    const closes = [];
    let escapes = 0;
    assert.equal(layers.modalOverlayOpen(), false, `${variant}: none before`);
    const view = await mount(
      {
        size: "sm",
        variant,
        title: variant,
        primary: { label: "OK" },
        onEscapeKeyDown: () => {
          escapes += 1;
        },
      },
      (open) => closes.push(open),
    );
    assert.equal(layers.modalOverlayOpen(), true, `${variant}: a layer`);
    assert.equal(
      view.dialog.getAttribute("role"),
      variant === "destructive" ? "alertdialog" : "dialog",
    );
    await act(async () => {
      document.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    assert.equal(escapes, 1, `${variant}: the caller's handler ran`);
    assert.deepEqual(closes, [false], `${variant}: Escape closes it`);
    await view.unmount();
  }
});

test("a caller's onOpenAutoFocus that prevents the default keeps its own target", async () => {
  const view = await mount({
    size: "md",
    title: "Find",
    primary: { label: "Go" },
    onOpenAutoFocus: (event) => {
      event.preventDefault();
      document.getElementById("second")?.focus();
    },
    children: [
      h("span", { key: "a" }, field("first")),
      h("span", { key: "b" }, field("second")),
    ],
  });
  assert.equal(document.activeElement?.id, "second");
  await view.unmount();
});

// ── The frame variant (DG-189: the Explorer) ─────────────────────────────────────────────

test("a frame dialog has no header, body or footer row; its children fill brand-ui's full size", async () => {
  const closes = [];
  const view = await mount(
    {
      variant: "frame",
      size: "full",
      "aria-describedby": undefined,
      className: "gap-0 p-0",
      children: [
        h("h2", { key: "t", id: "own-title" }, "Own title"),
        field("own-field"),
      ],
    },
    (open) => closes.push(open),
  );
  const dialog = view.dialog;
  assert.equal(dialog.getAttribute("data-dialog-size"), "full");
  assert.equal(dialog.getAttribute("data-dialog-variant"), "frame");
  assert.ok(dialog.className.includes("max-w-[95vw]"), "brand-ui's full size");
  assert.ok(dialog.className.includes("h-[90dvh]"));
  assert.equal(dialog.querySelector('[data-slot="dialog-footer"]'), null);
  assert.equal(dialog.querySelector('[data-slot="dialog-header"]'), null);
  assert.equal(dialog.querySelector('[data-slot="dialog-body"]'), null);
  assert.equal(
    dialog.querySelector("button:not([data-slot='dialog-close'])"),
    null,
    "no button row of the shell's",
  );
  // The shell's opening focus: the first input.
  assert.equal(document.activeElement?.id, "own-field");
  // Escape closes the topmost layer.
  await act(async () => {
    document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  assert.deepEqual(closes, [false]);
  await view.unmount();
});

test("a frame dialog lets the caller take over the opening focus and Escape", async () => {
  let escapes = 0;
  const view = await mount({
    variant: "frame",
    size: "full",
    onOpenAutoFocus: (event) => {
      event.preventDefault();
      document.getElementById("second")?.focus();
    },
    onEscapeKeyDown: (event) => {
      escapes += 1;
      event.preventDefault();
    },
    children: [
      h("span", { key: "a" }, field("first")),
      h("span", { key: "b" }, field("second")),
    ],
  });
  assert.equal(document.activeElement?.id, "second");
  await act(async () => {
    document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  assert.equal(escapes, 1);
  assert.ok(
    document.querySelector('[data-dialog-variant="frame"]'),
    "kept open",
  );
  await view.unmount();
});

// ── The size scale ───────────────────────────────────────────────────────────────────────

test("the size scale: sm 400, md 560, lg 760, xl the existing wide class at 1,024 px", () => {
  assert.deepEqual(
    { ...sizes.DIALOG_SIZE_PX },
    { sm: 400, md: 560, lg: 760, xl: 1024 },
  );
  assert.equal(
    sizes.DIALOG_SIZE_CLASS.xl,
    `${sizes.WIDE_DIALOG_CLASS} p-4 sm:p-6`,
  );
  assert.equal(
    sizes.WIDE_DIALOG_CLASS,
    "flex max-h-[90dvh] w-[min(64rem,calc(100vw-2rem))] max-w-none flex-col",
    "existing wide dialogs keep their class",
  );
  for (const size of ["sm", "md", "lg", "xl"]) {
    const rem = sizes.DIALOG_SIZE_PX[size] / 16;
    assert.ok(
      sizes.DIALOG_SIZE_CLASS[size].includes(
        `w-[min(${rem}rem,calc(100vw-2rem))]`,
      ),
      `${size} is ${rem}rem wide, capped by the viewport less 1rem each side`,
    );
    assert.match(sizes.DIALOG_SIZE_CLASS[size], /\bmax-w-none\b/);
  }
});

test("dialogWidthFor: the declared width, or the viewport less a 1rem gutter each side", () => {
  assert.equal(sizes.dialogWidthFor("md", 1440), 560);
  assert.equal(sizes.dialogWidthFor("xl", 1440), 1024);
  assert.equal(sizes.dialogWidthFor("xl", 900), 868);
  assert.equal(sizes.dialogWidthFor("sm", 390), 358);
});

test("the shell puts its size class on the dialog", async () => {
  const view = await mount({
    size: "sm",
    variant: "read-only",
    title: "About",
  });
  for (const cls of sizes.DIALOG_SIZE_CLASS.sm.split(" ")) {
    assert.ok(view.dialog.classList.contains(cls), cls);
  }
  // brand-ui's default `max-w-lg` gives way to the scale.
  assert.ok(!view.dialog.classList.contains("max-w-lg"));
  await view.unmount();
});

// ── Footer actions and footer start ──────────────────────────────────────────────────────

const labelsOf = (view) => view.footerButtons.map((b) => b.textContent);

test("footer actions sit between the secondary and the primary, in array order", async () => {
  const clicks = [];
  const view = await mount({
    size: "lg",
    title: "Publish component",
    primary: { label: "Publish" },
    actions: [
      {
        label: "Review existing replacements",
        onClick: () => clicks.push("a"),
      },
      { label: "Second", slot: "my-action" },
    ],
    children: field("note"),
  });
  assert.deepEqual(labelsOf(view), [
    "Cancel",
    "Review existing replacements",
    "Second",
    "Publish",
  ]);
  const [, first, second] = view.footerButtons;
  assert.equal(first.getAttribute("type"), "button");
  assert.equal(first.getAttribute("data-slot"), "dialog-shell-action");
  assert.equal(second.getAttribute("data-slot"), "my-action");
  assert.match(first.className, /\bborder\b/, "an outline button");
  await act(async () => first.click());
  assert.deepEqual(clicks, ["a"]);
  await view.unmount();

  const named = await mount({
    size: "md",
    title: "Source update",
    primary: { label: "Start" },
    secondary: { label: "Cancel" },
    actions: [{ label: "Keep" }],
  });
  assert.deepEqual(labelsOf(named), ["Cancel", "Keep", "Start"]);
});

test("a read-only dialog draws its actions before its single Close", async () => {
  const view = await mount({
    size: "lg",
    variant: "read-only",
    title: "Section",
    actions: [{ label: "Open document" }],
  });
  assert.deepEqual(labelsOf(view), ["Open document", "Close"]);
  assert.equal(
    view.dialog.querySelectorAll('[data-slot="dialog-shell-close"]').length,
    1,
  );
});

test("a busy action is disabled and aria-busy; a disabled one is disabled only", async () => {
  const view = await mount({
    size: "md",
    title: "Invite",
    primary: { label: "Done" },
    actions: [
      { label: "Copy", busy: true },
      { label: "Send email", disabled: true },
      { label: "Plain" },
    ],
  });
  const [, busy, disabled, plain] = view.footerButtons;
  assert.equal(busy.disabled, true);
  assert.equal(busy.getAttribute("aria-busy"), "true");
  assert.equal(disabled.disabled, true);
  assert.equal(disabled.getAttribute("aria-busy"), null);
  assert.equal(plain.disabled, false);
});

test("footer actions never close the dialog", async () => {
  const closes = [];
  let clicked = 0;
  const view = await mount(
    {
      size: "md",
      variant: "read-only",
      title: "Section",
      actions: [{ label: "Open", onClick: () => (clicked += 1) }],
    },
    (open) => closes.push(open),
  );
  await act(async () => view.footerButtons[0].click());
  await settle();
  assert.equal(clicked, 1);
  assert.deepEqual(closes, [], "no close from the action");
  assert.ok(view.dialog.isConnected);
  // Close is still the one button that closes.
  await act(async () => view.footerButtons[1].click());
  assert.deepEqual(closes, [false]);
});

test("footerStart sits in the footer slot before the buttons, which are grouped at the end", async () => {
  const view = await mount({
    size: "md",
    title: "Create",
    primary: { label: "Create" },
    actions: [{ label: "More" }],
    footerStart: h("span", { id: "hint" }, "Press Cmd+Enter"),
    children: field("name"),
  });
  const row = view.dialog.querySelector('[data-slot="dialog-footer"]');
  const hint = row.querySelector("#hint");
  assert.ok(hint, "the hint is inside the footer slot");
  assert.ok(row.classList.contains("sm:justify-between"));
  assert.ok(row.classList.contains("flex-col"), "above the buttons on a phone");
  assert.ok(row.classList.contains("sm:flex-row"));
  const group = row.querySelector('[data-slot="dialog-footer-buttons"]');
  assert.deepEqual(labelsOf(view), ["Cancel", "More", "Create"]);
  for (const button of view.footerButtons)
    assert.ok(group.contains(button), "buttons are grouped");
  assert.ok(
    hint.compareDocumentPosition(group) &
      window.Node.DOCUMENT_POSITION_FOLLOWING,
    "the hint comes before the buttons",
  );
  // Opening focus is the first input, never the hint or a button.
  assert.equal(document.activeElement?.id, "name");
  await view.unmount();

  // An empty footerStart is none.
  const empty = await mount({
    size: "md",
    variant: "read-only",
    title: "Done",
    footerStart: null,
  });
  const emptyRow = empty.dialog.querySelector('[data-slot="dialog-footer"]');
  assert.ok(!emptyRow.classList.contains("sm:justify-between"));
});

test("with actions the destructive confirm still opens with focus on the dialog", async () => {
  const view = await mount({
    size: "sm",
    variant: "destructive",
    title: "Delete?",
    primary: { label: "Delete" },
    actions: [{ label: "Keep a copy" }],
    footerStart: h("span", null, "Cannot be undone"),
    children: h("p", null, "Plan.yaml"),
  });
  assert.equal(focusedElement(), describe(view.dialog));
  assert.deepEqual(labelsOf(view), ["Cancel", "Keep a copy", "Delete"]);
  assert.match(view.footerButtons[2].className, /\bbg-destructive\b/);
});

test("a footer with neither new prop renders the same DOM as before", async () => {
  const view = await mount({
    size: "md",
    title: "Rename",
    primary: { label: "Rename" },
    children: field("name"),
  });
  const row = view.dialog.querySelector('[data-slot="dialog-footer"]');
  // The buttons are the footer's direct children: no wrapper, no start slot.
  assert.deepEqual(
    [...row.children].map((c) => c.getAttribute("data-slot")),
    ["dialog-shell-secondary", "dialog-shell-primary"],
  );
  assert.equal(row.querySelector('[data-slot="dialog-footer-start"]'), null);
  assert.equal(row.querySelector("[aria-disabled]"), null);
  assert.ok(!row.classList.contains("sm:justify-between"));
  assert.ok(!row.classList.contains("sm:items-center"));
  await view.unmount();

  const readOnly = await mount({
    size: "sm",
    variant: "read-only",
    title: "X",
  });
  const roRow = readOnly.dialog.querySelector('[data-slot="dialog-footer"]');
  assert.deepEqual(
    [...roRow.children].map((c) => c.getAttribute("data-slot")),
    ["dialog-shell-close"],
  );
});

test("ariaDisabled announces a button as unavailable without disabling it; the submit still runs", async () => {
  const submits = [];
  const view = await mount({
    size: "md",
    title: "New folder",
    primary: { label: "Create", ariaDisabled: true },
    secondary: { label: "Cancel", closes: false, ariaDisabled: true },
    actions: [{ label: "More", ariaDisabled: true }, { label: "Plain" }],
    onSubmit: () => submits.push("submit"),
    children: field("name"),
  });
  const [cancel, more, plain, create] = view.footerButtons;
  for (const button of [cancel, more, create]) {
    assert.equal(button.getAttribute("aria-disabled"), "true");
    assert.equal(button.disabled, false, "never disabled: it keeps focus");
  }
  assert.equal(plain.getAttribute("aria-disabled"), null);
  assert.equal(create.getAttribute("type"), "submit");
  create.focus();
  assert.equal(document.activeElement, create, "it can take focus");
  await act(async () => create.click());
  assert.deepEqual(submits, ["submit"], "the press still reaches the form");
  await view.unmount();

  // `false` writes no attribute: the DOM is the same as without the option.
  const off = await mount({
    size: "md",
    title: "New folder",
    primary: { label: "Create", ariaDisabled: false },
    children: field("name"),
  });
  for (const button of off.footerButtons)
    assert.equal(button.hasAttribute("aria-disabled"), false);
});
