/**
 * DG-580: the Create window as a whole (src/home/create-dialog.tsx, create/use-create-draft.ts):
 * what Enter creates and when nothing is created, where the focus goes, that the saved text is the
 * previewed one, and what a running or failed create does.
 *
 * The five renderers are stand-ins that show the text they were given.
 */
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { readStarterContent } from "../../server/managed/starter-seed.mjs";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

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
  "MouseEvent",
  "FocusEvent",
  "EventTarget",
  "File",
  "localStorage",
])
  globalThis[key] = window[key];
globalThis.window = window;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.CSS = window.CSS = { escape: (v) => v, supports: () => false };
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
/** The screen the window stands on; only the widths are asked for. */
let screenWidth = 1456;
globalThis.matchMedia = window.matchMedia = (query) => {
  const max = /max-width:\s*(\d+)px/.exec(query);
  return {
    matches: max !== null && screenWidth <= Number(max[1]),
    addEventListener() {},
    removeEventListener() {},
  };
};
globalThis.ResizeObserver = window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const {
  CreateDialog,
  CREATE_LABELS,
  PREVIEWS,
  storyStartSet,
  textFor,
  toast,
  Toaster,
} = await server.ssrLoadModule(
  `${root}scripts/tests/helpers/create-window-entry.ts`,
);

const Drawn = ({ text }) => h("pre", { "data-drawn": "" }, text);
for (const type of Object.keys(PREVIEWS)) PREVIEWS[type] = Drawn;

// ── A target that keeps what it is asked to create ──────────────────────────────────────

const files = await readStarterContent(layeredWorkspace());
const ofKind = (kind) =>
  files
    .filter((file) => file.kind === kind)
    .map((file) => ({ id: file.path, title: file.title, text: file.yaml }));
const STORIES = storyStartSet(ofKind("story"), ofKind("story-template"));
const SOURCES = globSync("starters/*/*.yaml", { cwd: `${root}workspace` }).map(
  (path) => ({ path, text: readFileSync(`${root}workspace/${path}`, "utf8") }),
);
const DESIGNS = Object.keys(STORIES.brands).map((name, i) => ({
  name,
  label: name,
  isDefault: i === 0,
}));
const designs = (list = DESIGNS) => ({
  data: {
    storyDesigns: list,
    documentDesigns: list,
    themes: [],
    owners: [],
  },
  entries: new Map(),
  absent: false,
});
const tree = () => [
  { path: "home", name: "Personal", children: [] },
  { path: "public-templates", name: "Templates", children: [] },
];

/** `answer(type, input)` decides what a create returns or throws. */
function fakeTarget(answer = () => ({ open() {} }), more = {}) {
  const made = [];
  const create = (type) => async (input) => {
    made.push({ type, input });
    return answer(type, input);
  };
  const kept = (type) => ({
    allowed: () => true,
    initialFolder: () => "home",
    folders: tree,
    templates: async () => [],
    create: create(type),
  });
  return {
    made,
    initialFolder: () => "home",
    load: async () => ({ sources: SOURCES, files: [], folders: tree }),
    roleOf: (folder, requested) =>
      requested === "component"
        ? "component"
        : folder === "public-templates"
          ? "template"
          : "diagram",
    trail: (folder) =>
      folder === "public-templates"
        ? ["Public", "Templates"]
        : ["Personal", "Drafts"],
    ancestors: () => [],
    create: create("diagram"),
    designs: async () => designs(),
    documents: {
      ...kept("document"),
      source: (name) => `# ${name}`,
      files: { available: async () => true, create: create("file") },
    },
    stories: { ...kept("story"), load: async () => STORIES },
    whiteboards: kept("whiteboard"),
    charts: kept("chart"),
    tables: kept("table"),
    ...more,
  };
}

// ── The harness ─────────────────────────────────────────────────────────────────────────

let unmount = async () => {};
afterEach(async () => {
  await unmount();
  unmount = async () => {};
  screenWidth = 1456;
  delete window.visualViewport;
});
after(() => dom.window.close());

async function openWindow({ target = fakeTarget(), ...props } = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  const view = { target, open: true };
  const render = () =>
    app.render(
      h(CreateDialog, {
        ...props,
        target,
        open: view.open,
        onOpenChange: (open) => {
          view.open = open;
          render();
        },
      }),
    );
  await act(async () => render());
  unmount = async () => {
    await act(async () => app.unmount());
    host.remove();
  };
  await wait(20);
  return view;
}

const dialog = () => document.querySelector('[role="dialog"]');
const inDialog = (selector) => dialog()?.querySelector(selector) ?? null;
const title = () =>
  document.getElementById(dialog().getAttribute("aria-labelledby")).textContent;
const nameField = () => inDialog('[data-slot="create-name"]');
const search = () => inDialog('input[type="search"]');
const typeRadio = (type) => inDialog(`[data-type="${type}"]`);
const tile = (key) => inDialog(`[data-tile="${key}"]`);
const cell = (name) => inDialog(`[data-cell="${name}"]`);
const create = () => inDialog('[data-slot="dialog-shell-primary"]');
const folder = () => inDialog('[data-slot="folder-picker"]');
const drawn = () => inDialog("[data-drawn]")?.textContent;
const alerts = () =>
  [...document.querySelectorAll('[role="alert"]')].map((n) => n.textContent);
const options = () => [...document.querySelectorAll('[role="option"]')];
const labelOf = (option) =>
  option.querySelector("[data-option-label]").textContent;
const saidWhy = () =>
  document.getElementById(create().getAttribute("aria-describedby"))
    ?.textContent;

/** Compared by hand: on a difference assert.equal would print both nodes with the whole page. */
const focused = (node) =>
  assert.ok(
    node && document.activeElement === node,
    `the focus is on ${document.activeElement?.outerHTML.slice(0, 200)}`,
  );
const focus = (node) => act(async () => node.focus());
const click = (node) =>
  act(async () => {
    node.focus();
    node.click();
  });
async function press(key, init = {}) {
  const event = new window.KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  await act(async () => document.activeElement.dispatchEvent(event));
  return event;
}
const setText = (input, text) => {
  const proto = Object.getPrototypeOf(input);
  Object.getOwnPropertyDescriptor(proto, "value").set.call(input, text);
  input.dispatchEvent(
    new window.InputEvent("input", { bubbles: true, inputType: "insertText" }),
  );
};
const type = (input, text) => act(async () => setText(input, text));
const wait = (ms) =>
  act(async () => new Promise((done) => setTimeout(done, ms)));
async function choose(cellName, option) {
  await click(cell(cellName));
  const found = options().find((node) => labelOf(node) === option);
  assert.ok(found, `${option} is not in: ${options().map(labelOf)}`);
  await click(found);
}
const TYPES = ["diagram", "document", "story", "whiteboard", "chart", "table"];
/** What an entry point calls each type. */
const kindOf = (asset) => (asset === "document" ? "doc" : asset);
const named = (asset, name = "Quarterly review") => ({
  initial: { kind: kindOf(asset), name },
});
/** The text a create was asked to save. */
const savedText = ({ type: asset, input }) =>
  asset === "diagram" ? textFor(input) : input.text;

// ── Creating ────────────────────────────────────────────────────────────────────────────

test("Enter right after typing the name creates it once, with the whole name", async () => {
  const { target } = await openWindow();
  assert.equal(title(), "New asset");
  for (const asset of TYPES) assert.ok(typeRadio(asset), asset);
  await focus(nameField());
  // In one go, so the picture's pause for typing has not passed.
  await act(async () => {
    setText(nameField(), "Quarterly review");
    document.activeElement.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  assert.equal(target.made.length, 1);
  assert.match(savedText(target.made[0]), /Quarterly review/);
  assert.ok(!dialog(), "the window closed");
});

test("Enter in Description creates too", async () => {
  const { target } = await openWindow(named("diagram"));
  await focus(cell("description").querySelector("input"));
  await type(document.activeElement, "How money moves");
  await press("Enter");
  assert.equal(target.made[0]?.input.description, "How money moves");
});

test("Enter that confirms an input method's text creates and chooses nothing", async () => {
  const { target } = await openWindow(named("diagram", "四半期"));
  // Safari ends the composition first and marks the key with code 229 only.
  for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
    await focus(nameField());
    await press("Enter", composing);
    await press("Enter", { ...composing, metaKey: true });
    await focus(search());
    await type(search(), "sequence");
    await press("Enter", composing);
    focused(search());
    await type(search(), "");
  }
  assert.equal(target.made.length, 0);
  assert.ok(tile("diagram:architecture").hasAttribute("data-chosen"));
});

/** A target whose folders and starts arrive when the test says so. */
function slowTarget() {
  const target = fakeTarget();
  const { load } = target;
  let arrive;
  const ready = new Promise((done) => (arrive = done));
  target.load = async () => {
    await ready;
    return load();
  };
  return {
    target,
    arrive: async () => {
      arrive();
      await wait(20);
    },
  };
}

test("Enter before everything has loaded creates, once, as soon as it has", async () => {
  const { target, arrive } = slowTarget();
  await openWindow({ target, ...named("chart") });
  assert.equal(saidWhy(), CREATE_LABELS.loading);
  await focus(nameField());
  await press("Enter");
  await press("Enter");
  assert.equal(target.made.length, 0);
  await arrive();
  assert.equal(target.made.length, 1);
  assert.match(savedText(target.made[0]), /Quarterly review/);
  assert.ok(!dialog(), "the window closed");
});

test("an early Enter creates nothing once something was changed, or while a name is missing", async () => {
  const changed = slowTarget();
  await openWindow({ target: changed.target, ...named("chart") });
  await focus(nameField());
  await press("Enter");
  await type(nameField(), "Quarterly review, draft");
  await changed.arrive();
  assert.equal(changed.target.made.length, 0);
  assert.ok(dialog(), "the window stays");
  await unmount();

  const unnamed = slowTarget();
  await openWindow({ target: unnamed.target });
  await focus(nameField());
  await press("Enter");
  await focus(search());
  await unnamed.arrive();
  assert.equal(unnamed.target.made.length, 0);
  // Whoever went on to search is not pulled away.
  focused(search());
});

test("Enter, Enter and a click on Create make one asset", async () => {
  let finish;
  const target = fakeTarget(() => new Promise((done) => (finish = done)));
  await openWindow({ target, ...named("whiteboard") });
  await focus(nameField());
  await act(async () => {
    for (let i = 0; i < 2; i += 1)
      nameField().dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
    create().click();
  });
  await click(create());
  assert.equal(target.made.length, 1);
  let opened = 0;
  await act(async () => finish({ open: () => (opened += 1) }));
  assert.equal(opened, 1);
  assert.equal(target.made.length, 1);
});

test("Enter after the create was answered makes no second asset", async () => {
  let finish;
  const target = fakeTarget(() => new Promise((done) => (finish = done)));
  await openWindow({ target, ...named("whiteboard") });
  await focus(nameField());
  await press("Enter");
  await act(async () => {
    finish({ open() {} });
    // The answer is handled, and React has not taken the window away yet.
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    assert.ok(dialog(), "the window still stands");
    nameField().dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  assert.equal(target.made.length, 1);
  assert.ok(!dialog(), "the window closed");
});

test("what was created but not opened closes the window, and one message says why", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const messages = createRoot(host);
  await act(async () =>
    messages.render(
      h(
        ThemeProvider,
        { storageKey: null, motionStorageKey: null },
        h(Toaster),
      ),
    ),
  );
  try {
    const reason = "Finish the open document first.";
    const target = fakeTarget(() => ({ notOpened: reason }));
    await openWindow({ target, ...named("whiteboard") });
    await focus(nameField());
    await press("Enter");
    await wait(20);
    assert.equal(target.made.length, 1);
    assert.ok(!dialog(), "the window closed");
    const said = [...document.querySelectorAll("[data-sonner-toast]")];
    assert.equal(said.length, 1);
    assert.ok(said[0].textContent.includes(CREATE_LABELS.createdNotOpened));
    assert.ok(said[0].textContent.includes(reason));
  } finally {
    await act(async () => {
      toast.dismiss();
      messages.unmount();
    });
    host.remove();
  }
});

test("a create that fails before it is sent says why and can be tried again", async () => {
  let tries = 0;
  const target = fakeTarget(undefined, {
    create: () => {
      tries += 1;
      throw new Error("This folder is gone.");
    },
  });
  await openWindow({ target, ...named("diagram") });
  for (const wanted of [1, 2]) {
    await focus(nameField());
    await press("Enter");
    assert.equal(tries, wanted);
    assert.equal(alerts().length, 1);
    assert.notEqual(create().getAttribute("aria-busy"), "true");
  }
});

test("a held Enter that came from the search does not go on to create", async () => {
  const { target } = await openWindow(named("diagram"));
  await focus(search());
  await type(search(), "sequence");
  await press("Enter");
  focused(nameField());
  await press("Enter", { repeat: true });
  assert.equal(target.made.length, 0);
});

test("choosing anything and leaving the empty name shows no error", async () => {
  await openWindow();
  for (const asset of TYPES) {
    await focus(nameField());
    await click(typeRadio(asset));
    await wait(5);
    const tiles = [...dialog().querySelectorAll("[data-tile]")];
    await focus(nameField());
    await click(tiles.at(-1));
    assert.deepEqual(alerts(), [], asset);
  }
});

// ── What is missing ─────────────────────────────────────────────────────────────────────

test("Create without a name says so, creates nothing and goes to the name", async () => {
  const { target } = await openWindow();
  assert.equal(create().disabled, false);
  assert.equal(create().getAttribute("aria-disabled"), "true");
  assert.equal(saidWhy(), CREATE_LABELS.nameMissing);
  await focus(create());
  focused(create());
  await click(create());
  focused(nameField());
  assert.equal(target.made.length, 0);
  assert.deepEqual(alerts(), []);
});

test("Create goes to the first thing that is missing", async () => {
  const two = ["corporate", "narrow"].map((name) => ({
    name,
    label: name,
    isDefault: false,
  }));
  const { target } = await openWindow({
    target: fakeTarget(undefined, { designs: async () => designs(two) }),
    ...named("story"),
  });
  assert.equal(saidWhy(), CREATE_LABELS.designMissing);
  await click(create());
  focused(cell("design"));

  await click(typeRadio("document"));
  await wait(5);
  await choose("start", "A file");
  assert.equal(saidWhy(), CREATE_LABELS.fileMissing);
  await click(create());
  focused(inDialog("[data-own-start-action]"));

  await click(typeRadio("chart"));
  await choose("data", CREATE_LABELS.pasteData);
  await focus(search());
  assert.equal(saidWhy(), CREATE_LABELS.dataMissing);
  await click(create());
  focused(inDialog("[data-own-start-action]"));
  assert.equal(target.made.length, 0);
});

test("a story whose designs did not load leads to Try again", async () => {
  let reads = 0;
  const target = fakeTarget(undefined, {
    designs: async () => {
      reads += 1;
      if (reads === 1) throw new Error("offline");
      return designs();
    },
  });
  await openWindow({ target, ...named("story") });
  assert.equal(saidWhy(), CREATE_LABELS.storyDesignsFailed);
  await click(create());
  assert.equal(document.activeElement.textContent, CREATE_LABELS.retry);
  await click(document.activeElement);
  assert.equal(reads, 2);
  await click(create());
  assert.equal(target.made[0]?.type, "story");
});

test("Create keeps the focus when it becomes available", async () => {
  let load;
  const target = fakeTarget(undefined, {
    load: () => new Promise((done) => (load = done)),
  });
  await openWindow({ target, ...named("diagram") });
  assert.equal(saidWhy(), CREATE_LABELS.loading);
  await focus(create());
  focused(create());
  await act(async () => load({ sources: [], files: [], folders: tree }));
  focused(create());
  assert.equal(create().getAttribute("aria-disabled"), null);
  assert.equal(target.made.length, 0);
});

test("what cannot be read leaves the built-in starts", async () => {
  const refused = async () => {
    throw new Error("offline");
  };
  const target = fakeTarget(undefined, { load: refused, designs: refused });
  for (const place of ["documents", "whiteboards", "charts", "tables"])
    target[place].templates = refused;
  target.documents.files.available = refused;
  for (const asset of ["diagram", "document", "whiteboard", "chart", "table"]) {
    await openWindow({ target, ...named(asset) });
    assert.deepEqual(alerts(), []);
    await click(create());
    assert.equal(target.made.at(-1)?.type, asset);
    await unmount();
  }
});

// ── The saved text is the previewed one ─────────────────────────────────────────────────

test("every built-in start is saved exactly as the picture showed it", async () => {
  const target = fakeTarget();
  let checked = 0;
  const createAndCompare = async (what) => {
    const shown = drawn();
    assert.ok(shown?.includes("Quarterly review"), what);
    await click(create());
    assert.equal(savedText(target.made.at(-1)), shown, what);
    checked += 1;
    assert.equal(target.made.length, checked, what);
    await unmount();
  };
  for (const asset of TYPES) {
    await openWindow({ target, ...named(asset) });
    const keys = [...dialog().querySelectorAll("[data-tile]")].map(
      (node) => node.dataset.tile,
    );
    await unmount();
    for (const key of new Set(keys)) {
      // It has no picture before there are rows; the next test brings some.
      if (key === "table:sheet") continue;
      let starts = [null];
      if (asset === "diagram") {
        await openWindow({ target, ...named(asset) });
        await click(tile(key));
        await click(cell("start"));
        starts = options().map(labelOf);
        if (starts.length === 0) starts = [null];
        await unmount();
      }
      for (const start of starts) {
        await openWindow({ target, ...named(asset) });
        await click(tile(key));
        if (start) {
          await click(cell("start"));
          await click(options().find((node) => labelOf(node) === start));
        }
        await createAndCompare(`${key} ${start ?? ""}`);
      }
    }
  }
  assert.ok(checked >= 22 + 6 + 3 + 3 + 38 + 7, `${checked} starts`);
});

test("a table from a spreadsheet asks for rows first and is saved as the picture showed it", async () => {
  const { target } = await openWindow(named("table"));
  await click(tile("table:sheet"));
  await click(create());
  assert.equal(target.made.length, 0);
  assert.equal(saidWhy(), "Add your data first");
  const field = inDialog("textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(field),
      "value",
    ).set.call(field, "Name\tDays\nAda\t3");
    field.dispatchEvent(
      new window.InputEvent("input", {
        bubbles: true,
        inputType: "insertFromPaste",
      }),
    );
  });
  const shown = drawn();
  assert.match(shown, /Ada/);
  await click(create());
  assert.equal(target.made[0].input.text, shown);
});

test("Escape after looking at another start creates the one that was chosen", async () => {
  const { target } = await openWindow(named("diagram"));
  const before = drawn();
  await click(cell("start"));
  await press("ArrowDown");
  assert.notEqual(drawn(), before);
  await press("Escape");
  assert.ok(dialog(), "only the menu closed");
  assert.equal(drawn(), before);
  await click(create());
  assert.equal(savedText(target.made[0]), before);
});

test("a chart takes pasted rows, and a later file answers last", async () => {
  const { target } = await openWindow(named("chart"));
  await choose("data", CREATE_LABELS.dataFile);
  const read = {};
  const slow = (name, rows) => {
    const file = new window.File([rows], name, { type: "text/csv" });
    file.arrayBuffer = () =>
      new Promise((done) => {
        read[name] = () => done(new TextEncoder().encode(rows).buffer);
      });
    return file;
  };
  const pick = (file) =>
    act(async () => {
      const input = inDialog('input[type="file"]');
      Object.defineProperty(input, "files", {
        value: [file],
        configurable: true,
      });
      input.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
  await pick(slow("old.csv", "Region,Sales\nOldland,1\nOldmark,2\n"));
  await pick(slow("new.csv", "Region,Sales\nNewland,3\nNewmark,4\n"));
  await wait(50);
  await act(async () => read["new.csv"]());
  await wait(50);
  await act(async () => read["old.csv"]());
  await wait(50);
  assert.match(drawn(), /Newland/);
  await click(create());
  assert.match(target.made[0].input.text, /Newland/);
  assert.match(target.made[0].input.text, /new\.csv/);
});

test("a document from a file is made from that file, without a name", async () => {
  const { target } = await openWindow({ initial: { kind: "doc" } });
  await choose("start", "A file");
  const file = new window.File(["x"], "Plan.docx");
  await act(async () => {
    const input = inDialog('input[type="file"]');
    Object.defineProperty(input, "files", {
      value: [file],
      configurable: true,
    });
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await click(create());
  assert.equal(target.made.length, 1);
  const { type: how, input } = target.made[0];
  assert.equal(how, "file");
  assert.ok(input.file === file);
  assert.equal(input.convert, true);
  assert.equal(input.folder, "home");
});

// ── Opening, keys, closing ──────────────────────────────────────────────────────────────

test("opening puts the cursor in search, or in the name when the entry point says what it makes", async () => {
  await openWindow();
  focused(search());
  await unmount();
  for (const initial of [
    { kind: "story" },
    { name: "Payments" },
    { role: "component" },
  ]) {
    await openWindow({ initial });
    focused(nameField());
    await unmount();
  }
  await openWindow({ initial: { folder: "home" } });
  focused(search());
});

test("on a phone opening puts the cursor in no field", async () => {
  screenWidth = 390;
  await openWindow({ initial: { kind: "story" } });
  focused(dialog());
  assert.equal(inDialog('[data-slot="create-gallery"]').dataset.perRow, "all");
});

test("two tiles stand in a row on a narrow window", async () => {
  screenWidth = 1000;
  await openWindow();
  const perRow = () => inDialog('[data-slot="create-gallery"]').dataset.perRow;
  assert.equal(perRow(), "2");
  await unmount();
  screenWidth = 1001;
  await openWindow();
  assert.equal(perRow(), "3");
});

test("the window ends above a phone's keyboard", async () => {
  screenWidth = 390;
  window.visualViewport = Object.assign(new window.EventTarget(), {
    height: 667,
    offsetTop: 0,
    scale: 1,
  });
  await openWindow();
  assert.equal(dialog().style.height, "");
  await act(async () => {
    window.visualViewport.height = 330;
    window.visualViewport.offsetTop = 12;
    window.visualViewport.dispatchEvent(new window.Event("resize"));
  });
  assert.equal(dialog().style.height, "330px");
  assert.equal(dialog().style.top, "12px");
});

test("a phone's keyboard covers neither the field being typed in nor Create", async (t) => {
  screenWidth = 390;
  const scrolled = [];
  window.Element.prototype.scrollIntoView = function (how) {
    scrolled.push([this.dataset.slot ?? this.type, how.block]);
  };
  t.after(() => delete window.Element.prototype.scrollIntoView);
  const visible = Object.assign(new window.EventTarget(), {
    height: 667,
    offsetTop: 0,
    scale: 1,
  });
  window.visualViewport = visible;
  const keyboard = (height) =>
    act(async () => {
      scrolled.length = 0;
      visible.height = height;
      visible.dispatchEvent(new window.Event("resize"));
    });
  await openWindow();
  await focus(inDialog('[data-slot="create-name"]'));
  await keyboard(367);
  assert.deepEqual(scrolled, [
    ["dialog-sheet-table", "end"],
    ["create-name", "nearest"],
  ]);
  await keyboard(667);
  assert.deepEqual(scrolled, []);
  // The search stands at the top: scrolling down to Create would take it away.
  await focus(search());
  await keyboard(367);
  assert.deepEqual(
    scrolled.map(([, block]) => block),
    ["nearest"],
  );
});

test("Cmd or Ctrl with Enter creates from the gallery, but not from an open menu", async () => {
  for (const held of [{ metaKey: true }, { ctrlKey: true }]) {
    const { target } = await openWindow(named("diagram"));
    await click(cell("start"));
    await press("Enter", held);
    assert.equal(target.made.length, 0);
    if (options().length) await press("Escape");
    await focus(folder());
    await click(folder());
    await focus(document.querySelector('[role="treeitem"]'));
    await press("Enter", held);
    assert.equal(target.made.length, 0);
    await unmount();

    const again = await openWindow(named("diagram"));
    await focus(tile("diagram:architecture"));
    await press("Enter", held);
    assert.equal(again.target.made.length, 1);
    await unmount();
  }
});

test("choosing a type clears the search and says what is chosen", async () => {
  await openWindow();
  await type(search(), "sequence");
  await click(typeRadio("whiteboard"));
  await wait(5);
  assert.equal(search().value, "");
  assert.ok(tile("whiteboard:blank"));
  assert.match(inDialog('[role="status"]').textContent, /^Whiteboard: /);
});

test("a diagram start found by search is marked as chosen, and its kind after the search", async () => {
  await openWindow(named("diagram"));
  const marked = () =>
    [...dialog().querySelectorAll('[data-tile][aria-checked="true"]')].map(
      (node) => node.dataset.tile,
    );
  await focus(search());
  await type(search(), "Deployment");
  const hit = dialog().querySelector('[data-tile*="/"]');
  assert.ok(hit, "a start stands among the hits");
  await click(hit);
  assert.deepEqual(marked(), [hit.dataset.tile]);
  assert.ok(hit.hasAttribute("data-chosen"));
  await type(search(), "");
  assert.deepEqual(marked(), [hit.dataset.tile.split("/")[0]]);
});

test("closing gives the focus back to what opened the window", async () => {
  const opener = document.createElement("button");
  document.body.append(opener);
  await openWindow({ returnFocus: () => opener });
  await press("Escape");
  await wait(20);
  assert.ok(!dialog());
  focused(opener);
  opener.remove();
});

// ── While creating, and after a failure ─────────────────────────────────────────────────

/** What a failed create says first; the reason follows. */
const NOT_CREATED = {
  diagram: "Could not create the diagram.",
  document: "Could not create the document.",
  story: "Could not create the story.",
  whiteboard: "The whiteboard was not created. Try again.",
  chart: "The chart was not created. Try again.",
  table: "Could not create the table.",
};

for (const asset of TYPES)
  test(`${asset}: a running create locks the window, and a failed one keeps every field`, async () => {
    let fail;
    const target = fakeTarget(
      () => new Promise((_done, refuse) => (fail = refuse)),
    );
    const view = await openWindow({ target, ...named(asset) });
    await focus(nameField());
    const before = drawn();
    await press("Enter");
    assert.equal(target.made.length, 1);
    assert.equal(create().getAttribute("aria-busy"), "true");
    assert.equal(nameField().readOnly, true);
    assert.equal(folder().disabled, true);
    const other = TYPES.find((entry) => entry !== asset);
    await click(typeRadio(other));
    assert.equal(typeRadio(asset).getAttribute("aria-checked"), "true");
    await press("Escape");
    await click(inDialog('[data-slot="dialog-close"]'));
    assert.equal(view.open, true);

    await act(async () => fail(new Error("The folder is gone.")));
    assert.deepEqual(alerts(), [`${NOT_CREATED[asset]} The folder is gone.`]);
    const alert = inDialog('[role="alert"]');
    assert.ok(
      alert.compareDocumentPosition(folder()) &
        window.Node.DOCUMENT_POSITION_FOLLOWING,
      "the reason stands above the folder",
    );
    focused(create());
    assert.equal(nameField().value, "Quarterly review");
    assert.equal(drawn(), before);
    assert.equal(nameField().readOnly, false);

    // Trying again is one key away, and the old reason is gone while it runs.
    await click(create());
    assert.equal(target.made.length, 2);
    assert.deepEqual(alerts(), []);
  });

test("a failed create in Templates names the template", async () => {
  const target = fakeTarget(async () => {
    throw new Error("The folder is gone.");
  });
  await openWindow({ target, ...named("diagram") });
  await pickFolder("Templates");
  await click(create());
  assert.deepEqual(alerts(), [
    "Could not create the template. The folder is gone.",
  ]);
});

// ── Folder, title, catalog link ─────────────────────────────────────────────────────────

const pickFolder = async (name) => {
  await click(folder());
  const row = [...document.querySelectorAll('[role="treeitem"]')].find((node) =>
    node.textContent.includes(name),
  );
  await click(row);
};

test("Escape closes the folder list, and the next Escape the window", async () => {
  await openWindow(named("diagram"));
  const tip = () => document.querySelector('[role="tooltip"]');
  await focus(folder());
  assert.ok(tip(), "reached with the keyboard, the folder shows its whole way");
  await click(folder());
  assert.ok(document.querySelector('[role="treeitem"]'));
  assert.ok(!tip(), "the open list stands without the tooltip");
  await press("Escape");
  await wait(20);
  assert.ok(!document.querySelector('[role="treeitem"]'));
  focused(folder());
  assert.ok(!tip(), "the focus the list hands back asks for no tooltip");
  // Once the focus has moved on, the folder shows its way again.
  await focus(search());
  await focus(folder());
  assert.ok(tip());
  await click(folder());
  await press("Escape");
  await wait(20);
  await press("Escape");
  await wait(20);
  assert.ok(!dialog());
});

test("the folder list opens upward, over the window and not below it", async () => {
  await openWindow(named("diagram"));
  await click(folder());
  await wait(20);
  const list = document
    .querySelector('[role="treeitem"]')
    .closest('[data-slot="popover-content"], [data-side]');
  assert.equal(list.dataset.side, "top");
});

test("the folder shows its name, its way down on hover, and decides the title", async () => {
  const { target } = await openWindow(named("diagram"));
  assert.equal(folder().textContent, "Drafts");
  assert.match(folder().getAttribute("aria-label"), /Personal \/ Drafts/);
  await pickFolder("Templates");
  assert.equal(folder().textContent, "Templates");
  assert.equal(title(), "New template");
  await click(typeRadio("chart"));
  assert.equal(title(), "New asset");
  await click(typeRadio("diagram"));
  await click(create());
  assert.equal(target.made[0].input.folder, "public-templates");
});

test("from a catalog entry the link is written in any folder, and not for another type", async () => {
  const initial = {
    role: "component",
    name: "Payments API",
    description: "Takes payments",
    link: { catalog: "acme/payments", icon: "server", label: "Payments" },
  };
  for (const name of ["Personal", "Templates"]) {
    const { target } = await openWindow({ initial });
    await pickFolder(name);
    assert.equal(title(), "New component");
    await click(create());
    assert.match(savedText(target.made[0]), /catalog: .*acme\/payments/);
    assert.match(savedText(target.made[0]), /Takes payments/);
    await unmount();
  }
  const { target } = await openWindow({ initial });
  await click(typeRadio("whiteboard"));
  await wait(5);
  await click(create());
  assert.doesNotMatch(target.made[0].input.text, /acme\/payments/);
});

// ── DG-592: an Excel file ───────────────────────────────────────────────────────────────

/** A target that imports Excel files into workbooks, and what it was asked. */
function excelTarget({ converts = true, answer, ...more } = {}) {
  const target = fakeTarget(answer);
  target.workbooks = {
    create: async (input) => {
      target.made.push({ type: "workbook", input });
      return answer?.("workbook", input) ?? { open() {} };
    },
  };
  target.documents.files.available = async () => converts;
  return Object.assign(target, more);
}

const chosenFile = (name) => new window.File(["x"], name);
const giveFile = (file) =>
  act(async () => {
    const input = inDialog('input[type="file"]');
    Object.defineProperty(input, "files", {
      value: [file],
      configurable: true,
    });
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
const accepted = () => inDialog('input[type="file"]').getAttribute("accept");
const ownStart = () => inDialog('[data-slot="create-own-start"]').textContent;
/** The words of the choice an Excel file is asked; null when it is not asked. */
const asked = () => cell("makes")?.textContent ?? null;
/** An option is read with the line under it. */
const makes = (what) =>
  choose("makes", CREATE_LABELS[`as${what}`] + CREATE_LABELS[`as${what}Line`]);

/** Table > From a spreadsheet > A file, with `name` chosen. */
async function tableFile(name, options = {}) {
  const view = await openWindow({
    target: excelTarget(options),
    ...named("table"),
    ...options.props,
  });
  await click(tile("table:sheet"));
  await choose("data", CREATE_LABELS.dataFile);
  const file = chosenFile(name);
  await giveFile(file);
  return { ...view, file };
}

/** Document > A file, with `name` chosen. */
async function documentFile(name, options = {}) {
  const view = await openWindow({
    target: excelTarget(options),
    initial: { kind: "doc" },
  });
  await choose("start", "A file");
  const file = chosenFile(name);
  await giveFile(file);
  return { ...view, file };
}

test("a spreadsheet tile says Excel where Excel can be imported, and not elsewhere", async () => {
  await openWindow({ target: excelTarget(), ...named("table") });
  assert.match(tile("table:sheet").textContent, /Excel, CSV or copied rows/);
  await unmount();
  await openWindow(named("table"));
  assert.match(tile("table:sheet").textContent, /Copied rows or a CSV file/);
});

test("an Excel file for a table asks for a workbook or a document, workbook chosen, and Next hands it on", async () => {
  const opener = () => document.body;
  const { target, file } = await tableFile("budget.xlsx", {
    props: { returnFocus: opener },
  });
  assert.equal(accepted(), ".xlsx,.xlsm,.csv,.tsv,.txt,text/csv");
  assert.match(asked(), /A workbook or a document.*Workbook/);
  assert.match(
    ownStart(),
    /budget\.xlsx.*A workbook has tables that calculate/,
  );
  assert.equal(nameField().disabled, true);
  assert.equal(create().textContent, "Next");
  await click(create());
  assert.deepEqual(
    target.made.map((made) => made.type),
    ["workbook"],
  );
  const { input } = target.made[0];
  assert.ok(input.file === file);
  assert.equal(input.folder, "home");
  assert.equal(input.returnFocus, opener);
});

test("a table's Excel file chosen as a document is imported as one", async () => {
  const { target, file } = await tableFile("budget.xlsx");
  await makes("Document");
  assert.match(ownStart(), /A document has the file’s content as text/);
  assert.equal(create().textContent, "Create");
  await click(create());
  assert.equal(target.made.length, 1);
  const { type: how, input } = target.made[0];
  assert.equal(how, "file");
  assert.ok(input.file === file);
  assert.deepEqual([input.folder, input.convert], ["home", true]);
});

test("Document > A file asks with Document chosen, and can make a workbook instead", async () => {
  const { target, file } = await documentFile("budget.xlsx");
  assert.match(asked(), /A workbook or a document.*Document$/);
  assert.equal(create().textContent, "Create");
  await click(create());
  assert.equal(target.made[0].type, "file");
  assert.ok(target.made[0].input.file === file);
  await unmount();
  const second = await documentFile("budget.xlsx");
  await makes("Workbook");
  assert.equal(create().textContent, "Next");
  await click(create());
  assert.equal(second.target.made[0].type, "workbook");
  assert.ok(second.target.made[0].input.file === second.file);
});

test("an .xlsm file, and any Excel file without a convert service, only becomes a workbook", async () => {
  const macro = await documentFile("macro.xlsm");
  assert.equal(asked(), null);
  assert.match(ownStart(), /An \.xlsm file becomes a workbook, not a document/);
  await click(create());
  assert.equal(macro.target.made[0].type, "workbook");
  await unmount();
  const bare = await documentFile("budget.xlsx", { converts: false });
  assert.equal(asked(), null);
  assert.match(
    ownStart(),
    /This Atlas makes a workbook of an Excel file, not a document/,
  );
  assert.equal(accepted(), ".yaml,.yml,.xlsx,.xlsm");
  assert.equal(create().textContent, "Next");
  await click(create());
  assert.equal(bare.target.made[0].type, "workbook");
});

test("Document > A file names each type it takes once", async () => {
  await documentFile("budget.xlsx");
  assert.equal(
    accepted(),
    ".yaml,.yml,application/yaml,text/yaml,.pdf,.docx,.pptx,.xlsx,.xlsm",
  );
});

test("a CSV file for a table is read here as before, with no question", async () => {
  const { target } = await openWindow({
    target: excelTarget(),
    ...named("table"),
  });
  await click(tile("table:sheet"));
  await choose("data", CREATE_LABELS.dataFile);
  const file = new window.File(["x"], "team.csv");
  file.text = async () => "Name,Days\nAda,3\n";
  await giveFile(file);
  await wait(50);
  assert.equal(asked(), null);
  assert.equal(create().textContent, "Create");
  await click(create());
  assert.equal(target.made[0].type, "table");
  assert.match(target.made[0].input.text, /Ada|team/);
});

test("adding tables into an existing asset takes no Excel file", async () => {
  const target = excelTarget();
  target.tables.addTo = async () => ({ open() {} });
  await openWindow({
    target,
    initial: {
      kind: "table",
      name: "Quarterly review",
      into: { document: "d1" },
    },
  });
  await click(tile("table:sheet"));
  await choose("data", CREATE_LABELS.csvFile);
  assert.equal(accepted(), ".csv,.tsv,.txt,text/csv");
  await giveFile(chosenFile("budget.xlsx"));
  await wait(50);
  assert.equal(asked(), null);
  assert.equal(create().textContent, "Create");
  await click(create());
  assert.equal(target.made.length, 0);
});

test("a folder that takes no workbook says so, and every field stays", async () => {
  const { target } = await tableFile("budget.xlsx", {
    answer: () => {
      throw new Error("You may not add here.");
    },
  });
  await click(create());
  assert.deepEqual(alerts(), [
    "Could not create the workbook. You may not add here.",
  ]);
  assert.equal(target.made.length, 1);
  assert.match(ownStart(), /budget\.xlsx/);
});

// ── DG-592: the import window behind Create ─────────────────────────────────────────────

const { openWorkbookImport, WorkbookImportHost } = await server.ssrLoadModule(
  "/src/managed/workbook-import-host.tsx",
);
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);
const { planImport } = await server.ssrLoadModule(
  "/server/managed/table-import-plan.mjs",
);
const { TABLE_LIMIT_DEFAULTS } = await server.ssrLoadModule(
  "/server/managed/table-rows.mjs",
);
const { ManagedApiError } = await server.ssrLoadModule(
  "/src/managed/client.ts",
);
const importWindow = () =>
  document.querySelector('[data-slot="import-window"]');

/** The host alone, with one import asked of it over a scripted server. */
async function openImport(client) {
  const host = document.createElement("div");
  const opener = document.createElement("button");
  document.body.append(host, opener);
  const app = createRoot(host);
  await act(async () =>
    app.render(h(TooltipProvider, null, h(WorkbookImportHost))),
  );
  unmount = async () => {
    await act(async () => app.unmount());
    host.remove();
    opener.remove();
  };
  const told = { made: [], opened: 0, closed: 0 };
  await act(async () =>
    openWorkbookImport({
      client,
      folderId: "f1",
      file: new window.File(["x"], "budget.xlsx"),
      made: (id) => ({
        open: () => {
          told.made.push(id);
          told.opened += 1;
        },
      }),
      closed: () => (told.closed += 1),
      returnFocus: () => opener,
    }),
  );
  // The window is loaded when it is first needed.
  for (let tries = 0; !importWindow() && tries < 100; tries += 1)
    await wait(50);
  await wait(50);
  return { told, opener };
}

test("the import window opens with the file, and closed without a workbook gives the focus back", async () => {
  const sent = [];
  const { told, opener } = await openImport({
    startTableImport: async (folderId, file) => {
      sent.push([folderId, file.fileName]);
      throw new ManagedApiError(422, "validation-failed", "Not in Public.");
    },
    stopTableImport: async () => {},
  });
  assert.ok(importWindow());
  assert.deepEqual(sent, [["f1", "budget.xlsx"]]);
  // A folder the server refuses, as one in Public may be, is said in the server's words.
  assert.match(importWindow().textContent, /Not in Public\./);
  await click(importWindow().querySelector('[data-slot="dialog-close"]'));
  await wait(50);
  assert.ok(!importWindow());
  assert.deepEqual([told.closed, told.opened], [1, 0]);
  focused(opener);
});

test("a made workbook closes the import window and is opened", async () => {
  const { view: plan } = await planImport({
    bytes: new Uint8Array(
      readFileSync(`${root}scripts/tests/fixtures/budget-2027.xlsx`),
    ),
    kind: "workbook",
    fileName: "budget-2027.xlsx",
    tableLimits: TABLE_LIMIT_DEFAULTS,
  });
  const answer = { importId: "i1", partBytes: 4, parts: 1, progress: {} };
  const { told } = await openImport({
    startTableImport: async () => ({ ...answer, state: "ready", plan }),
    commitTableImport: async () => ({
      ...answer,
      state: "done",
      result: {
        documentId: "book",
        tables: 4,
        rows: 20,
        notFitting: 0,
        unlinked: { missing: 0, twice: 0 },
      },
    }),
    stopTableImport: async () => {},
  });
  await click(document.querySelector('[data-slot="import-create"]'));
  await wait(50);
  assert.deepEqual(told.made, ["book"]);
  assert.equal(told.closed, 0);
  assert.ok(!importWindow());
});
