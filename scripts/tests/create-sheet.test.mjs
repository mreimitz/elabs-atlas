/**
 * DG-580: the Create window's sheet (src/home/create/sheet.tsx, title-block.tsx, choice-cell.tsx,
 * own-start.tsx): which choices each type has, how a choice's menu shows its options in the
 * picture, where a file or pasted rows go, and what stands in the picture's place.
 *
 * The five renderers are stand-ins that show the text they were given; the real ones are drawn in
 * a browser by scripts/tests/create-preview-browser.mjs.
 */
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { readPasted } from "../../src/chart/chart-create-model.mjs";
import { CHART_FORMS } from "../../src/spec/chart-schema.mjs";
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
  "File",
])
  globalThis[key] = window[key];
globalThis.window = window;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.ResizeObserver = window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const { act, createElement: h, useRef, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
// A server, not runnerImport: the people who manage designs are loaded when they are shown.
const server = await ssrTestServer(root);
after(() => server.close());
const { ChoiceCell, CREATE_LABELS, model, PREVIEWS, Sheet, storyStartSet } =
  await server.ssrLoadModule(
    `${root}scripts/tests/helpers/create-sheet-entry.ts`,
  );

const Drawn = ({ text }) => h("pre", { "data-drawn": "" }, text);
const standIns = () => {
  for (const type of Object.keys(PREVIEWS)) PREVIEWS[type] = Drawn;
};
standIns();

// ── What the target has read ────────────────────────────────────────────────────────────

const kept = (home) => ({
  allowed: () => true,
  initialFolder: () => home,
  folders: () => [],
  create: async () => ({ open() {} }),
});
const target = {
  initialFolder: () => "home",
  load: async () => ({ sources: [], files: [], folders: () => [] }),
  roleOf: () => "diagram",
  trail: (folder) => [folder],
  ancestors: () => [],
  documents: { ...kept("documents"), source: (name) => `# ${name}` },
  stories: kept("stories"),
  whiteboards: kept("boards"),
  charts: kept("charts"),
};
const listed = (name, label, isDefault = false) => ({ name, label, isDefault });
const designs = (list, owners = []) => ({
  data: { storyDesigns: list, documentDesigns: list, themes: [], owners },
  entries: new Map(),
  absent: false,
});
const NARROW = `template: narrow
kinds:
  deck:
    description: One plain slide
    defaultLayout: title-content
    outline: [title-content]
layouts:
  title-content:
    regions:
      title: { type: text, required: true }
      body: { type: text }
    main: body
`;
const files = await readStarterContent(layeredWorkspace());
const ofKind = (kind) =>
  files
    .filter((file) => file.kind === kind)
    .map((file) => ({ id: file.path, title: file.title, text: file.yaml }));
const ready = {
  target,
  initial: undefined,
  sources: {
    sources: globSync("starters/*/*.yaml", { cwd: `${root}workspace` }).map(
      (path) => ({
        path,
        text: readFileSync(`${root}workspace/${path}`, "utf8"),
      }),
    ),
    files: [],
    folders: () => [],
  },
  documentTemplates: [
    {
      id: "t-doc",
      title: "Our design",
      text: "---\ntitle: '{{title}}'\nkind: solution-design\n---\n\n# Ours\n",
    },
  ],
  files: "available",
  stories: storyStartSet(ofKind("story"), [
    ...ofKind("story-template"),
    { id: "narrow", title: "Narrow", text: NARROW },
  ]),
  designs: designs([
    listed("corporate", "Corporate", true),
    listed("narrow", "Narrow"),
  ]),
  whiteboardTemplates: [],
  chartTemplates: [],
  tableTemplates: [],
};

const fresh = (type, more = {}) => ({
  ...model.initialDraft(target, undefined),
  type,
  ...more,
});
const withPart = (type, part, more) => {
  const draft = fresh(type, more);
  return { ...draft, [type]: { ...draft[type], ...part } };
};
const chartWith = (data, part = {}) => {
  const draft = fresh("chart");
  return {
    ...draft,
    chart: {
      ...draft.chart,
      ...part,
      data: { ...draft.chart.data, ...data },
    },
  };
};
const pasted = (text) => {
  const { table, profile, error } = readPasted(text);
  return { from: "paste", table, profile, error, source: "pasted data" };
};
const TWELVE = [
  "Region,Sales",
  ...Array.from({ length: 12 }, (_, i) => `Region ${i + 1},${i + 10}`),
].join("\n");

// ── The harness ─────────────────────────────────────────────────────────────────────────

let unmount = async () => {};
afterEach(async () => {
  await unmount();
  unmount = async () => {};
  standIns();
});
after(() => dom.window.close());

async function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  await act(async () => app.render(element));
  unmount = async () => {
    await act(async () => app.unmount());
    host.remove();
  };
  return host;
}

/** The sheet with the draft and the peeked draft held, as the window holds them. */
async function sheet(opened, loaded = ready, more = {}) {
  const log = { files: [], pastes: [], said: [], retried: 0, draft: opened };
  function Held() {
    const [draft, setDraft] = useState(opened);
    const [peek, setPeek] = useState(null);
    const nameRef = useRef(null);
    return h(Sheet, {
      draft,
      shown: peek ?? draft,
      loaded,
      locked: false,
      nameRef,
      onChange: (next, say) => {
        log.draft = next;
        if (say) log.said.push(say);
        setDraft(next);
      },
      onPeek: setPeek,
      onRetryDesigns: () => (log.retried += 1),
      onFile: (file) => log.files.push(file),
      onPaste: (text) => log.pastes.push(text),
      ...more,
    });
  }
  const host = await mount(h(Held));
  return { host, log };
}

const slot = (host, name) => host.querySelector(`[data-slot="${name}"]`);
const cells = (host) => [...host.querySelectorAll('[data-slot="create-cell"]')];
const cell = (host, name) => host.querySelector(`[data-cell="${name}"]`);
const name = (host) => slot(host, "create-name");
const drawn = (host) => host.querySelector("[data-drawn]")?.textContent;
const options = () => [...document.querySelectorAll('[role="option"]')];
const labelOf = (option) =>
  option.querySelector("[data-option-label]").textContent;
const button = (host, text) =>
  [...host.querySelectorAll("button")].find(
    (node) => node.textContent.trim() === text,
  );

/** Compared by hand: on a difference assert.equal would print both nodes with the whole page. */
const focused = (node) =>
  assert.ok(
    node && document.activeElement === node,
    `the focus is on ${document.activeElement?.outerHTML.slice(0, 200)}`,
  );

const click = (node) => act(async () => node.click());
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
async function type(input, text, inputType = "insertText") {
  await act(async () => {
    const proto = Object.getPrototypeOf(input);
    Object.getOwnPropertyDescriptor(proto, "value").set.call(input, text);
    input.dispatchEvent(
      new window.InputEvent("input", { bubbles: true, inputType }),
    );
  });
}
const wait = (ms) =>
  act(async () => new Promise((done) => setTimeout(done, ms)));
async function choose(host, cellName, option) {
  await click(cell(host, cellName));
  const found = options().find((node) => labelOf(node) === option);
  assert.ok(found, `${option} is not in: ${options().map(labelOf)}`);
  await click(found);
}

// ── A table (DG-587) ─────────────────────────────────────────────────────────────────────

const tableOf = (startId, part = {}) => withPart("table", { startId, ...part });
const looks = (host) => [
  ...host.querySelectorAll('[data-slot="create-table-looks"] [role="tab"]'),
];
const lookOf = (tab) => tab.getAttribute("aria-label") ?? tab.textContent;

test("a table asks for its rows only where the start has some, and for its tables only where it has several", async () => {
  for (const [start, names] of [
    ["blank", []],
    ["tasks", ["rows"]],
    ["orders", ["rows", "tables"]],
    ["sheet", ["data"]],
  ]) {
    const { host } = await sheet(tableOf(start));
    assert.deepEqual(
      cells(host).map((node) => node.dataset.cell),
      names,
      start,
    );
    assert.equal(looks(host).length > 0, start === "orders", start);
    await unmount();
  }
});

test("several tables are looked at one by one, by click and by arrow key", async () => {
  const { host } = await sheet(tableOf("orders"));
  assert.equal(looks(host).length, 4);
  assert.equal(lookOf(looks(host)[0]), "How they connect");
  const chosen = () =>
    looks(host).findIndex(
      (tab) => tab.getAttribute("aria-selected") === "true",
    );
  assert.equal(chosen(), 0);
  await click(looks(host)[2]);
  assert.equal(chosen(), 2);
  await act(async () => looks(host)[2].focus());
  await press("ArrowRight");
  assert.equal(chosen(), 3);
  focused(looks(host)[3]);
  await press("ArrowRight");
  assert.equal(chosen(), 0);
});

test("a table left out is gone from the looks, and the last one stays", async () => {
  const { host, log } = await sheet(tableOf("orders"));
  await click(cell(host, "tables"));
  const pick = async (i) => click(options()[i]);
  await pick(0);
  assert.equal(looks(host).length, 3, "how they connect and two tables");
  await pick(1);
  assert.equal(looks(host).length, 0, "one table has nothing to connect to");
  await pick(2);
  assert.equal(log.draft.table.leaveOut.length, 2, "one table always stays");
});

test("rows from a spreadsheet are pasted where the table will be", async () => {
  const { host, log } = await sheet(tableOf("sheet"));
  const field = host.querySelector("textarea");
  assert.ok(field);
  await type(field, "Name\tDays\nAda\t3", "insertFromPaste");
  assert.deepEqual(log.pastes, ["Name\tDays\nAda\t3"]);
});

// ── The cells ───────────────────────────────────────────────────────────────────────────

test("each type has its own choices, and a whiteboard has only its name", async () => {
  const expected = {
    diagram: ["start", "description"],
    document: ["start", "design"],
    story: ["slides", "design"],
    whiteboard: [],
    chart: ["data", "arrangement"],
  };
  for (const [of, names] of Object.entries(expected)) {
    const { host } = await sheet(fresh(of));
    assert.ok(name(host), of);
    assert.deepEqual(
      cells(host).map((node) => node.dataset.cell),
      names,
      of,
    );
    await unmount();
  }
});

test("only a linear deck asks whom its slides are for", async () => {
  const { host } = await sheet(
    withPart("story", { starter: "walkthrough-with-detours" }),
  );
  assert.deepEqual(
    cells(host).map((node) => node.dataset.cell),
    ["design"],
  );
});

test("while the designs load, a linear deck's two choices already stand in their places", async () => {
  const { host } = await sheet(fresh("story"), {
    ...ready,
    designs: "loading",
  });
  assert.deepEqual(
    cells(host).map((node) => [node.dataset.cell, node.tagName]),
    [
      ["slides", "DIV"],
      ["design", "DIV"],
    ],
  );
  assert.match(cell(host, "slides").textContent, /Loading…/);
});

const many = (count) =>
  Array.from({ length: count }, (_, i) => ({
    id: `o${i + 1}`,
    label: `Option ${i + 1}`,
  }));
async function choice(props) {
  const log = [];
  const host = await mount(
    h(ChoiceCell, {
      cell: "start",
      label: "Start from",
      value: "Option 1",
      current: "o1",
      choices: many(3),
      onChoose: (id) => log.push(`choose ${id}`),
      onPeek: (id) => log.push(`peek ${id}`),
      ...props,
    }),
  );
  return { host, log };
}

test("a choice with one option is text, not a button", async () => {
  const { host } = await choice({ choices: many(1) });
  assert.ok(!host.querySelector("button"));
  assert.match(host.textContent, /Start from.*Option 1/);
});

test("a single option that is not chosen yet can be chosen", async () => {
  const { host } = await choice({
    choices: many(1),
    current: null,
    value: "Choose a design",
  });
  assert.ok(host.querySelector("button"));
});

test("eleven options have a search field, ten do not", async () => {
  await choice({ choices: many(10) });
  await click(document.querySelector("[data-cell=start]"));
  assert.equal(options().length, 10);
  assert.ok(!document.querySelector('[role="combobox"]'));
  await unmount();

  const { log } = await choice({ choices: many(11) });
  await click(document.querySelector("[data-cell=start]"));
  const search = document.querySelector('[role="combobox"]');
  focused(search);
  await type(search, "option 11");
  assert.deepEqual(options().map(labelOf), ["Option 11"]);
  await press("Enter");
  assert.ok(log.includes("choose o11"), log.join(", "));
  await unmount();

  await choice({ choices: many(11) });
  await click(document.querySelector("[data-cell=start]"));
  await type(document.querySelector('[role="combobox"]'), "zebra");
  assert.equal(options().length, 0);
  assert.match(document.body.textContent, /Nothing matches “zebra”/);
});

test("arrow keys in a menu show each option, and Escape brings the old one back", async () => {
  const { log, host } = await choice();
  const trigger = cell(host, "start");
  await click(trigger);
  assert.deepEqual(log, [], "opening shows nothing new");
  await press("ArrowDown");
  await press("ArrowDown");
  await press("ArrowUp");
  assert.deepEqual(log, ["peek o2", "peek o3", "peek o2"]);
  const list = document.activeElement;
  assert.equal(
    document.getElementById(list.getAttribute("aria-activedescendant"))
      .textContent,
    "Option 2",
  );
  await press("Escape");
  assert.equal(log.at(-1), "peek null");
  assert.ok(!log.some((line) => line.startsWith("choose")), log.join(", "));
  assert.equal(options().length, 0);
  focused(trigger);
});

test("Enter in a menu chooses the shown option and returns to the cell", async () => {
  const { log, host } = await choice();
  await click(cell(host, "start"));
  await press("ArrowDown");
  const event = await press("Enter");
  assert.deepEqual(log, ["peek o2", "choose o2", "peek null"]);
  assert.equal(event.defaultPrevented, true);
  focused(cell(host, "start"));
});

test("a loading choice says so, and one that did not load can be asked for again", async () => {
  const { host } = await choice({ state: "loading" });
  assert.match(host.textContent, /Loading…/);
  assert.ok(!host.querySelector("button"));
  await unmount();
  let retried = 0;
  const failed = await choice({ state: "failed", onRetry: () => retried++ });
  assert.match(failed.host.textContent, /Did not load/);
  await click(button(failed.host, "Try again"));
  assert.equal(retried, 1);
});

// ── The picture ─────────────────────────────────────────────────────────────────────────

test("moving through a menu draws each option; choosing one keeps it", async () => {
  const { host, log } = await sheet(fresh("document"));
  assert.match(drawn(host), /design: corporate/);
  await click(cell(host, "design"));
  await press("ArrowDown");
  assert.match(drawn(host), /design: narrow/);
  await press("Escape");
  assert.match(drawn(host), /design: corporate/);
  assert.equal(log.draft.document.design, null);

  await choose(host, "design", "Narrow");
  assert.equal(log.draft.document.design, "narrow");
  assert.match(drawn(host), /design: narrow/);
  assert.match(cell(host, "design").textContent, /Narrow/);
  assert.deepEqual(log.said, ["Document: Blank document, Narrow"]);
});

test("a typed name reaches the picture after a short pause", async () => {
  const { host } = await sheet(fresh("chart"));
  assert.match(drawn(host), /Your title/);
  await type(name(host), "Sales by region");
  assert.match(drawn(host), /Your title/);
  await wait(350);
  assert.match(drawn(host), /Sales by region/);
  assert.equal(name(host).value, "Sales by region");
});

test("the picture has a name with the form, the start and the design", async () => {
  const { host } = await sheet(fresh("story"));
  const preview = slot(host, "create-preview");
  const picture = preview.querySelector('[role="img"]');
  assert.match(
    picture.getAttribute("aria-label"),
    /^Story: Linear deck, .+, Corporate$/,
  );
});

test("a renderer that throws says why, and the name can still be typed", async () => {
  PREVIEWS.chart = ({ text }) => {
    if (!text.includes("Fixed")) throw new Error("the axis has no room");
    return h("p", { "data-drawn": "" }, text);
  };
  const quiet = console.error;
  console.error = () => {};
  try {
    const { host } = await sheet(fresh("chart"));
    assert.match(
      slot(host, "create-preview").textContent,
      /the axis has no room/,
    );
    await type(name(host), "Fixed");
    assert.equal(name(host).value, "Fixed");
    await wait(350);
    assert.match(drawn(host), /Fixed/, "another text is drawn again");
  } finally {
    console.error = quiet;
  }
});

test("a text Atlas cannot write shows its reason in the picture's place", async () => {
  const { host } = await sheet(withPart("diagram", { startId: "broken" }), {
    ...ready,
    sources: {
      ...ready.sources,
      sources: [{ path: "starters/architecture/blank.yaml", text: "a: [" }],
    },
  });
  assert.equal(drawn(host), undefined);
  assert.ok(slot(host, "create-preview").textContent.length > 10);
});

// ── Charts ──────────────────────────────────────────────────────────────────────────────

test("a card shows example figures and has no arrangement", async () => {
  const card = CHART_FORMS.find((form) => form.card);
  const { host } = await sheet(chartWith({}, { form: card.id }));
  assert.deepEqual(
    cells(host).map((node) => node.dataset.cell),
    ["data"],
  );
  assert.match(cell(host, "data").textContent, /Example figures/);
  assert.ok(!host.querySelector("button"));
});

test("a house template has no arrangement", async () => {
  const { host } = await sheet(chartWith({}, { templateId: "house" }), {
    ...ready,
    chartTemplates: [
      {
        id: "house",
        title: "House bars",
        text: model.draftText(fresh("chart"), ready, "House").text,
      },
    ],
  });
  assert.deepEqual(
    cells(host).map((node) => node.dataset.cell),
    ["data"],
  );
});

test("pasting turns the picture into the paste field and back", async () => {
  const { host, log } = await sheet(fresh("chart"));
  await choose(host, "data", "Paste data");
  assert.equal(log.draft.chart.data.from, "paste");
  const field = host.querySelector("textarea");
  assert.ok(field);
  focused(field);
  assert.equal(drawn(host), undefined);
  await type(field, "Region");
  assert.deepEqual(log.pastes, [], "typing is not read letter by letter");
  await type(field, TWELVE, "insertFromPaste");
  assert.deepEqual(log.pastes, [TWELVE]);
});

test("typed rows are read when the field is left", async () => {
  const { host, log } = await sheet(chartWith({ from: "paste" }));
  const field = host.querySelector("textarea");
  await act(async () => field.focus());
  await type(field, "A,B\nx,1");
  await act(async () => name(host).focus());
  assert.deepEqual(log.pastes, ["A,B\nx,1"]);
});

test("pasted rows are counted in the cell, which offers to paste again", async () => {
  const { host, log } = await sheet(chartWith(pasted(TWELVE)));
  assert.match(cell(host, "data").textContent, /Pasted, 12 rows/);
  assert.match(drawn(host), /Region 12/);
  await choose(host, "data", "Sample numbers");
  assert.doesNotMatch(drawn(host), /Region 12/);
  await choose(host, "data", "Pasted, 12 rows");
  assert.match(drawn(host), /Region 12/);
  await choose(host, "data", "Paste data");
  assert.ok(host.querySelector("textarea"));
  assert.equal(log.draft.chart.data.table, null);
});

test("data that cannot be read shows the reader's own sentence", async () => {
  const data = pasted("only one line");
  assert.ok(data.error, "the fixture must be unreadable");
  const { host } = await sheet(chartWith(data));
  assert.ok(
    slot(host, "create-preview").textContent.includes(data.error),
    slot(host, "create-preview").textContent,
  );
  assert.ok(host.querySelector("textarea"), "it can be replaced there");
});

test("looking at another choice keeps what was typed, and the focus on the cell", async () => {
  const { host, log } = await sheet(chartWith({ from: "paste" }));
  await type(host.querySelector("textarea"), "only one line");
  await click(cell(host, "data"));
  await press("Home");
  assert.ok(drawn(host), "the sample is shown");
  await press("Escape");
  assert.equal(host.querySelector("textarea").value, "only one line");
  focused(cell(host, "data"));
  await choose(host, "data", "Paste data");
  assert.equal(host.querySelector("textarea").value, "", "a new start");
  focused(host.querySelector("textarea"));
  await choose(host, "arrangement", "Two charts side by side");
  focused(cell(host, "arrangement"));
  assert.equal(log.draft.chart.data.from, "paste");
});

test("a line at the picture's foot says when the form may not fit", async () => {
  const plain = await sheet(fresh("chart"));
  assert.ok(!slot(plain.host, "create-note"));
  await unmount();
  const { host } = await sheet(chartWith(pasted(TWELVE), { form: "scatter" }));
  assert.match(slot(host, "create-note").textContent, /may not fit/);
});

// ── Files ───────────────────────────────────────────────────────────────────────────────

const drop = (node, file) =>
  act(async () => {
    const event = new window.Event("drop", { bubbles: true, cancelable: true });
    event.dataTransfer = { types: ["Files"], files: [file] };
    node.dispatchEvent(event);
  });

test("a document from a file takes its name from it and has no design", async () => {
  const { host, log } = await sheet(fresh("document"));
  await choose(host, "start", "A file");
  assert.equal(name(host).disabled, true);
  assert.equal(name(host).placeholder, "Taken from the file");
  assert.equal(name(host).value, "");
  assert.ok(!cell(host, "design"));
  const preview = slot(host, "create-preview");
  assert.match(
    preview.textContent,
    /Atlas turns the file into a private draft/,
  );
  focused(button(host, "Choose file"));
  const file = new window.File(["x"], "offer.pdf");
  await drop(preview.firstElementChild, file);
  assert.deepEqual(log.files, [file]);
});

test("a chosen file is named, and another can be chosen", async () => {
  const file = new window.File(["x"], "offer.pdf");
  const { host } = await sheet(
    withPart("document", { startId: "file", file }, { name: "Typed before" }),
  );
  assert.match(slot(host, "create-preview").textContent, /offer\.pdf/);
  assert.ok(button(host, "Choose another file"));
  assert.equal(name(host).value, "");
});

test("while the server is asked about files, a file is neither offered nor the start", async () => {
  const { host } = await sheet(withPart("document", { startId: "file" }), {
    ...ready,
    files: "checking",
  });
  assert.match(cell(host, "start").textContent, /Blank document/);
  assert.equal(name(host).disabled, false);
  assert.match(drawn(host), /design: corporate/);
  // The blank document is then the only start, so there is nothing to open.
  await click(cell(host, "start"));
  assert.deepEqual(options().map(labelOf), []);
});

test("without a conversion service the file field says it takes YAML only", async () => {
  const { host } = await sheet(withPart("document", { startId: "file" }), {
    ...ready,
    files: "unavailable",
  });
  assert.match(slot(host, "create-preview").textContent, /YAML only/);
  assert.doesNotMatch(host.querySelector('input[type="file"]').accept, /\.pdf/);
});

test("a file can be a chart's data", async () => {
  const { host, log } = await sheet(fresh("chart"));
  await choose(host, "data", "A file");
  const file = new window.File(["a,b\nx,1"], "sales.csv");
  const input = host.querySelector('input[type="file"]');
  await act(async () => {
    Object.defineProperty(input, "files", { value: [file] });
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  assert.deepEqual(log.files, [file]);
  await unmount();
  const read = await sheet(
    chartWith({ ...pasted(TWELVE), from: "file", source: "sales.csv" }),
  );
  assert.match(cell(read.host, "data").textContent, /sales\.csv/);
});

// ── Designs ─────────────────────────────────────────────────────────────────────────────

test("designs that did not load: a document is drawn plain, a story says why not", async () => {
  const loaded = { ...ready, designs: "failed" };
  const { host, log } = await sheet(fresh("document"), loaded);
  assert.match(cell(host, "design").textContent, /Did not load/);
  await click(button(host, "Try again"));
  assert.equal(log.retried, 1);
  assert.ok(drawn(host));
  await unmount();
  const story = await sheet(fresh("story"), loaded);
  assert.equal(drawn(story.host), undefined);
  assert.ok(
    slot(story.host, "create-preview").textContent.includes(
      CREATE_LABELS.storyDesignsFailed,
    ),
  );
  assert.ok(button(story.host, "Try again"));
});

test("no design: a document is plain, a story names who manages the designs", async () => {
  const owners = [
    { person: { id: "p1", name: "Ada Moss", active: true }, scope: "Designs" },
  ];
  const loaded = { ...ready, designs: designs([], owners) };
  const { host } = await sheet(fresh("document"), loaded);
  assert.match(cell(host, "design").textContent, /Plain/);
  assert.ok(!cell(host, "design").querySelector("button"));
  assert.ok(drawn(host));
  await unmount();
  const story = await sheet(fresh("story"), loaded);
  for (let i = 0; i < 200 && !slot(story.host, "design-owners"); i += 1)
    await wait(50);
  const { textContent } = slot(story.host, "create-preview");
  assert.ok(textContent.includes(CREATE_LABELS.storyDesignsNone), textContent);
  assert.match(textContent, /Ada Moss/);
  // Nothing can be chosen, so the cell does not ask for a choice.
  assert.match(cell(story.host, "design").textContent, /None available/);
  // A list inside a paragraph is not valid HTML, and React reports it as an error.
  assert.ok(!slot(story.host, "design-owners").closest("p"));
});

test("the design menu marks the organization's default, whichever is chosen", async () => {
  const { host } = await sheet(fresh("document"));
  await choose(host, "design", "Narrow");
  await click(cell(host, "design"));
  assert.deepEqual(
    options().map((node) => [
      labelOf(node),
      node.querySelector("[data-option-mark]")?.textContent ?? "",
    ]),
    [
      ["Corporate", "Default"],
      ["Narrow", ""],
    ],
  );
});

test("several designs without a default ask for one", async () => {
  const { host } = await sheet(fresh("story"), {
    ...ready,
    designs: designs([
      listed("corporate", "Corporate"),
      listed("narrow", "Narrow"),
    ]),
  });
  assert.match(cell(host, "design").textContent, /Choose a design/);
  assert.equal(drawn(host), undefined);
  await choose(host, "design", "Corporate");
  assert.ok(drawn(host));
});

test("while something is created nothing in the sheet can be changed", async () => {
  const { host } = await sheet(fresh("diagram", { name: "Orders" }), ready, {
    locked: true,
  });
  assert.equal(name(host).readOnly, true);
  assert.equal(cell(host, "description").querySelector("input").readOnly, true);
  assert.equal(cell(host, "start").disabled, true);
});
