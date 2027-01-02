/**
 * DG-592 (slice 592-E): the import window itself under jsdom over a scripted server: choose and
 * drop, refusals, progress, Stop, the question on close, the three tabs of real plans, switches,
 * suggestions, day and month, saved values, shortened lists, text drawn as text, Create up to the
 * finished workbook, a file given on opening, and focus.
 * Nothing here is proven in a real browser.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-import-window.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { planImport } from "../../server/managed/table-import-plan.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const { act, createElement: h, StrictMode, useState } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "table-import-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0table-import-css" : null),
  load: (id) => (id === "\0table-import-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
const { ImportWindow } = await server.ssrLoadModule(
  "/src/managed/table-import/import-window.tsx",
);
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);
after(() => server.close());

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const planOf = async (bytes, kind, fileName, limits) =>
  (
    await planImport({
      bytes,
      kind,
      fileName,
      tableLimits: TABLE_LIMIT_DEFAULTS,
      ...(limits ? { view: limits } : {}),
    })
  ).view;
const budgetBytes = new Uint8Array(
  readFileSync(new URL("./fixtures/budget-2027.xlsx", import.meta.url)),
);
const budget = await planOf(budgetBytes, "workbook", "budget-2027.xlsx");
const short = await planOf(budgetBytes, "workbook", "budget-2027.xlsx", {
  items: 1,
  text: 2000,
  bytes: 2 * 1024 * 1024,
});
const csv = await planOf(
  new TextEncoder().encode(
    "name;when;amount\nA;03/04/2027;1\nB;05/06/2027;2\n",
  ),
  "csv",
  "d.csv",
);

const answer = (over = {}) => ({
  importId: ID,
  partBytes: 4,
  parts: 3,
  state: "uploading",
  progress: {
    bytesReceived: 0,
    partsReceived: [],
    stage: null,
    rowsRead: 0,
    rowsCompared: 0,
    rowsWritten: 0,
  },
  error: null,
  plan: null,
  result: null,
  ...over,
});
const ready = (plan) => answer({ state: "ready", plan });
const never = () => new Promise(() => {});
const BOOK = "9b2e4c1a-3d5f-4a6b-8c7d-0e1f2a3b4c5d";
const done = (over = {}) =>
  answer({
    state: "done",
    fileName: null,
    result: {
      documentId: BOOK,
      tables: 4,
      rows: 20,
      notFitting: 0,
      unlinked: { missing: 0, twice: 0 },
      ...over,
    },
  });
const writing = (rowsWritten) =>
  answer({
    state: "committing",
    progress: { stage: "writing", rowsRead: 0, rowsCompared: 0, rowsWritten },
  });

function fake({ plan = budget, send, read, commit } = {}) {
  const calls = [];
  const call =
    (name, fallback) =>
    async (...args) => {
      calls.push([name, ...args]);
      return fallback(...args);
    };
  return {
    calls,
    count: (name) => calls.filter(([n]) => n === name).length,
    startTableImport: call("start", () => answer()),
    sendTableImportPart: call("send", send ?? (() => answer())),
    finishTableImport: call("finish", () => answer({ state: "planning" })),
    commitTableImport: call("commit", commit ?? (() => done())),
    readTableImport: call("read", read ?? (() => ready(plan))),
    stopTableImport: call("stop", () => undefined),
  };
}

const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 40));
  });
const mounted = [];
afterEach(async () => {
  while (mounted.length) await act(async () => mounted.pop().unmount());
  document.body.innerHTML = "";
});

/** The choices of every Create that was sent. */
const created = (api) =>
  api.calls.filter(([n]) => n === "commit").map((c) => c[3]);

async function open(api = fake(), { initialFile, strict, options } = {}) {
  const seen = { made: [], open: [], folder: null, show: null };
  function Host() {
    const [shown, setShown] = useState(true);
    const [folderId, setFolder] = useState("folder");
    seen.folder = setFolder;
    seen.show = setShown;
    return h(ImportWindow, {
      client: api,
      folderId,
      open: shown,
      onOpenChange: (next) => {
        seen.open.push(next);
        setShown(next);
      },
      onMade: (documentId) => seen.made.push(documentId),
      initialFile,
      sessionOptions: {
        sleep: async () => {},
        newKey: () => "key",
        ...options,
      },
    });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  mounted.push(reactRoot);
  const tree = h(TooltipProvider, null, h(Host));
  await act(async () =>
    reactRoot.render(strict ? h(StrictMode, null, tree) : tree),
  );
  await settle();
  return { api, seen };
}

const q = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];
const slot = (name) => q(`[data-slot='${name}']`);
const text = (el = document.body) => el?.textContent ?? "";
const window_ = () => slot("import-window");
const alerts = () => all("[role='alert']").map(text).join(" ");
const named = (label) => q(`[aria-label='${label}']`);
const button = (label) =>
  all("button").find((b) => b.textContent.trim() === label);
const click = async (el) => {
  assert.ok(el, "nothing to click");
  await act(async () => el.click());
  await settle();
};
const tab = async (label) => {
  const el = all("[role='tab']").find((t) => t.textContent.startsWith(label));
  assert.ok(el, `no tab ${label}`);
  await act(async () => {
    el.dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
  });
  await settle();
};
const escape = async () => {
  await act(async () => {
    document.activeElement.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await settle();
};
const fileOf = (name, content = "0123456789") => {
  const blob = new Blob([content]);
  return { name, size: blob.size, slice: (a, b) => blob.slice(a, b) };
};
const choose = async (file = fileOf("budget-2027.xlsx")) => {
  const input = q("input[type='file']");
  Object.defineProperty(input, "files", {
    value: [file],
    configurable: true,
  });
  await act(async () => {
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await settle();
};
const drop = async (file, on = () => slot("import-drop"), kind = "drop") => {
  const event = new window.Event(kind, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: { files: [file], types: ["Files"] },
  });
  await act(async () => {
    on().dispatchEvent(event);
  });
  await settle();
  return event;
};
const type = async (input, value) => {
  const set = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await settle();
};

test("a file is chosen or dropped; another type is refused before anything is sent", async () => {
  const { api } = await open();
  assert.ok(button("Choose file"));
  assert.equal(
    q("input[type='file']").getAttribute("accept"),
    ".xlsx,.xlsm,.csv",
  );
  await drop(fileOf("a.pdf"));
  assert.match(alerts(), /Excel \(\.xlsx, \.xlsm\) and CSV/);
  await drop(fileOf("a.csv", ""));
  assert.match(alerts(), /empty/);
  assert.equal(api.calls.length, 0);
  await drop(fileOf("budget-2027.xlsx"));
  assert.equal(api.count("start"), 1);
  assert.match(text(window_()), /6 sheets read/);
});

test("sending shows percent and Stop ends it, with focus kept in the window", async () => {
  const { api } = await open(
    fake({ send: (_f, _i, number) => (number === 1 ? answer() : never()) }),
  );
  await choose();
  assert.equal(text(slot("import-percent")), "40%");
  assert.ok(named("Sending the file"));
  slot("import-stop").focus();
  await click(slot("import-stop"));
  assert.equal(api.count("stop"), 1);
  assert.ok(button("Choose file"));
  assert.ok(window_().contains(document.activeElement));
});

test("reading says how far it is", async () => {
  let reads = 0;
  await open(
    fake({
      read: () =>
        reads++
          ? never()
          : answer({
              state: "planning",
              progress: {
                stage: "comparing",
                rowsRead: 9,
                rowsCompared: 4,
                rowsWritten: 0,
              },
            }),
    }),
  );
  await choose();
  assert.match(text(window_()), /Comparing with the values Excel saved/);
  assert.equal(text(slot("import-rows")), "4 rows compared so far.");
});

test("a failure is announced with Try again only where trying again helps", async () => {
  await open(
    fake({
      read: () =>
        answer({
          state: "failed",
          error: { code: "interrupted", message: "Start it again." },
        }),
    }),
  );
  await choose();
  assert.match(alerts(), /Start it again\./);
  assert.ok(slot("import-retry"));
  assert.ok(button("Choose another file"));
});

test("closing while it works asks once, then stops the import", async () => {
  const { api, seen } = await open(fake({ send: never }));
  await choose();
  await escape();
  assert.ok(slot("import-ask"));
  assert.deepEqual(seen.open, []);
  await click(button("Keep going"));
  assert.ok(!slot("import-ask"));
  assert.equal(api.count("stop"), 0);
  await escape();
  await click(button("Stop import"));
  assert.equal(api.count("stop"), 1);
  assert.deepEqual(seen.open, [false]);
  assert.equal(window_(), null);
});

test("the sheets tab switches tables off and says what becomes text", async () => {
  await open();
  await choose();
  assert.deepEqual(
    all("[role='tab']")
      .slice(0, 3)
      .map((t) => t.textContent),
    ["Sheets", "Formulas and rules", "Not brought in"],
  );
  assert.match(text(slot("import-kept")), /^4 of 4 tables/);
  await tab("Suppliers");
  const table = budget.tables.items.find((t) => t.key === "c");
  await click(named(`Bring in ${table.title}`));
  assert.match(text(slot("import-kept")), /^3 of 4 tables/);
  assert.match(
    text(slot("import-cut")),
    /connection from Supplier in Orders becomes text/,
  );
});

test("the comparison warns with each cause, its cell and the ways out", async () => {
  await open();
  await choose();
  await tab("Formulas and rules");
  assert.match(
    text(slot("import-agree")),
    /^10 of 16 calculated cells give the value Excel saved\./,
  );
  const causes = all("[data-slot='import-cause']").map(text);
  assert.equal(causes.length, 2);
  assert.match(causes[0], /Orders B7 holds .Brightlne./);
  assert.match(causes[1], /Orders D8 holds .tbc./);
  const { ways, calculated, shown } = budget.comparison.causes.items[1];
  assert.ok(ways && ways.length > 20);
  assert.ok(causes[1].includes(ways), ways);
  const affects = all("[data-slot='import-affects']").map(text);
  assert.equal(affects.length, 2);
  assert.match(affects[1], /^Affects /);
  if (calculated)
    assert.ok(affects[1].includes(`${calculated} calculated value`));
  if (shown) assert.ok(affects[1].includes(`${shown} value`));
  assert.match(text(), /7 of 8 values shown from another table/);
  const { unchecked, left } = budget.comparison;
  assert.match(
    text(),
    new RegExp(`Not compared: ${unchecked.count + left.count}, listed below`),
  );
});

test("many causes are all counted, and a shortened list says how many more", async () => {
  await open(fake({ plan: short }));
  await choose();
  assert.match(text(), /and 5 more sheets/);
  await tab("Formulas and rules");
  assert.equal(all("[data-slot='import-cause']").length, 1);
  assert.match(text(), /and 1 more cause/);
  assert.match(text(), /and 8 more/);
  await tab("Not brought in");
  assert.match(text(), /and 5 more/);
});

test("without a comparison the tab says why", async () => {
  await open(fake({ plan: csv }));
  await choose(fileOf("d.csv"));
  await tab("Formulas and rules");
  assert.match(text(), /a CSV file holds no formulas/);
  assert.ok(!slot("import-agree"));
});

test("a suggestion is off until taken; Create sends the choices and nothing is stopped", async () => {
  const { api, seen } = await open();
  await choose();
  assert.match(text(), /Making it takes away the names of the rows of/);
  const suggestion = q("[aria-label^='Connect ']");
  assert.equal(suggestion.getAttribute("aria-checked"), "false");
  const name = q(`#${CSS.escape(q("label[for]").getAttribute("for"))}`);
  assert.equal(name.value, "budget-2027");
  await type(name, "   ");
  assert.equal(slot("import-create").disabled, true);
  await type(name, "Budget");
  await click(suggestion);
  await click(slot("import-create"));
  assert.deepEqual(api.calls.find(([n]) => n === "commit").slice(1, 5), [
    "folder",
    ID,
    {
      name: "Budget",
      leftOut: [],
      suggestions: [{ from: "d", column: "supplier", to: "c" }],
      dates: [],
    },
    "key",
  ]);
  assert.deepEqual(seen.made, [BOOK]);
  await escape();
  assert.equal(api.count("stop"), 0);
});

test("day and month are offered for unclear dates, text being the default", async () => {
  const { api } = await open(fake({ plan: csv }));
  await choose(fileOf("d.csv"));
  const checked = () => q("[role='radio'][aria-checked='true']").id;
  assert.equal(checked(), "import-order-1-text");
  assert.equal(all("[role='radio']").length, 3);
  await click(q("#import-order-1-day-first"));
  await click(slot("import-create"));
  assert.deepEqual(created(api)[0].dates, [{ column: 1, order: "day-first" }]);
});

test("text of the file is drawn as text, never as HTML or a link", async () => {
  const hostile = "<img src=x onerror=alert(1)> https://example.invalid";
  const plan = structuredClone(budget);
  plan.tables.items[0].title = hostile;
  plan.sheets.items[0].name = hostile;
  plan.tables.items[0].sheet = hostile;
  plan.notBroughtIn.items[0].what = hostile;
  plan.comparison.causes.items[0].holds = hostile;
  await open(fake({ plan }));
  await choose();
  for (const name of [null, "Formulas and rules", "Not brought in"]) {
    if (name) await tab(name);
    assert.ok(text().includes(hostile), name ?? "Sheets");
    assert.equal(all("img, a").length, 0);
  }
});

/** The budget plan with the comparison changed by `change`. */
const withPlan = (change) => {
  const plan = structuredClone(budget);
  change(plan);
  return plan;
};
const compared = async (change) => {
  await open(fake({ plan: withPlan(change) }));
  await choose();
  await tab("Formulas and rules");
};

test("each cause says how many calculated and shown values it affects", async () => {
  await compared((plan) => {
    const [first, second] = plan.comparison.causes.items;
    Object.assign(first, { calculated: 3, shown: 1, count: 1 });
    Object.assign(second, { calculated: 0, shown: 2, count: 1 });
  });
  assert.deepEqual(all("[data-slot='import-affects']").map(text), [
    "Affects 3 calculated values and 1 value shown from another table.",
    "Affects 2 values shown from another table.",
  ]);
});

test("columns left uncompared are not compared, never left out of Atlas", async () => {
  await compared((plan) => {
    plan.comparison.left = {
      count: 3,
      items: [
        {
          table: "d",
          column: "x",
          label: "Big",
          cells: 9,
          words: "Big was not compared, because the file is too large.",
        },
      ],
    };
  });
  const total = budget.comparison.unchecked.count + 3;
  assert.match(text(), new RegExp(`Not compared: ${total}, listed below`));
  assert.match(text(named("Not compared")), /Big was not compared/);
  assert.match(text(), /and 2 more not compared/);
  assert.doesNotMatch(text(), /Left out of Atlas|more left out/);
});

test("a cause where Excel shows 0 and Atlas stays empty is told as the server says it", async () => {
  const words =
    "Excel shows 0, Atlas leaves it empty: the cell it reads is empty. Nothing is lost.";
  await compared((plan) => {
    Object.assign(plan.comparison.causes.items[0], {
      kind: "empty-zero",
      words,
      ways: null,
    });
  });
  assert.ok(text(all("[data-slot='import-cause']")[0]).includes(words));
});

test("when all values agree it says so and lists no cause", async () => {
  await compared((plan) => {
    const c = plan.comparison;
    c.agrees = true;
    c.calculated = { ...c.calculated, same: c.calculated.total };
    c.shown = { ...c.shown, same: c.shown.total };
    c.causes = { count: 0, items: [] };
    c.unchecked = { count: 0, items: [] };
  });
  assert.match(text(), /Nothing differs\./);
  assert.equal(all("[data-slot='import-cause']").length, 0);
  assert.doesNotMatch(text(), /Not compared/);
});

test("rows a formula also works out are said to be unknown when not counted", async () => {
  await compared((plan) => {
    const formula = plan.formulas.items.find((f) => f.ok);
    formula.kind = "column";
    delete formula.newRows;
    plan.formulas = { count: 1, items: [formula] };
  });
  assert.match(text(), /How many other rows it also works out is not known\./);
});

test("nothing says the file is kept", async () => {
  await open();
  await choose();
  await tab("Not brought in");
  assert.ok(
    text().includes(
      "Atlas does not keep the file. Keep your own copy if you need what stays out.",
    ),
  );
  assert.doesNotMatch(
    text(),
    /file( itself)? is kept|kept beside|read it again/i,
  );
});

test("a limit warns above the tabs and blocks Create until its table is left out", async () => {
  const table = budget.tables.items.find((t) => t.key === "c");
  const limit = (over) => ({
    code: "rows",
    table: "c",
    sheet: table.sheet,
    column: null,
    letter: null,
    words: "Too many rows.",
    ...over,
  });
  const plan = withPlan((p) => (p.limits = { count: 1, items: [limit()] }));
  await open(fake({ plan }));
  await choose();
  const warning = () => named("Limits");
  assert.ok(text(warning()).includes("Too many rows."));
  assert.ok(
    warning().compareDocumentPosition(q("[role='tablist']")) &
      window.Node.DOCUMENT_POSITION_FOLLOWING,
  );
  assert.match(text(slot("import-blocked")), /Create workbook is off/);
  assert.equal(slot("import-create").disabled, true);
  await tab(table.sheet);
  await click(named(`Bring in ${table.title}`));
  assert.ok(!warning());
  assert.equal(slot("import-create").disabled, false);
});

const noTable = (code, words, over = {}) => ({
  code,
  table: null,
  sheet: null,
  column: null,
  letter: null,
  words,
  ...over,
});

test("a limit of no single table that cannot be counted goes on blocking", async () => {
  for (const code of ["long-more", "workspace-rows"]) {
    const plan = withPlan(
      (p) => (p.limits = { count: 1, items: [noTable(code, "Too much.")] }),
    );
    await open(fake({ plan }));
    await choose();
    await tab("Suppliers");
    await click(
      named(`Bring in ${budget.tables.items.find((t) => t.key === "c").title}`),
    );
    assert.ok(text(named("Limits")).includes("Too much."));
    assert.match(text(slot("import-blocked")), /off because the file/);
    assert.equal(slot("import-create").disabled, true);
    await act(async () => mounted.pop().unmount());
    document.body.innerHTML = "";
  }
});

/** Switches the named tables of the budget off, one after another. */
const leaveOut = async (...tables) => {
  for (const table of tables) {
    await tab(table.sheet);
    await click(named(`Bring in ${table.title}`));
  }
};

test("too many tables: Create comes back when enough are left out", async () => {
  const [first, second] = budget.tables.items;
  const count = budget.tables.count;
  const limit = noTable("tables", "Too many tables.", {
    count,
    most: count - 2,
  });
  await open(
    fake({ plan: withPlan((p) => (p.limits = { count: 1, items: [limit] })) }),
  );
  await choose();
  assert.match(text(slot("import-blocked")), /Switch off tables/);
  await leaveOut(first);
  assert.equal(slot("import-create").disabled, true);
  await leaveOut(second);
  assert.ok(!named("Limits"));
  assert.equal(slot("import-create").disabled, false);
});

test("too many rows together: Create comes back when enough are left out", async () => {
  const [first, second] = budget.tables.items;
  const count = budget.tables.items.reduce((sum, t) => sum + t.rows, 0);
  const limit = noTable("workspace-rows", "Too many rows together.", {
    count,
    most: count - first.rows - 1,
  });
  await open(
    fake({ plan: withPlan((p) => (p.limits = { count: 1, items: [limit] })) }),
  );
  await choose();
  assert.match(text(slot("import-blocked")), /Switch off tables/);
  // One row too many is still too many.
  await leaveOut(first);
  assert.equal(slot("import-create").disabled, true);
  await leaveOut(second);
  assert.ok(!named("Limits"));
  assert.equal(slot("import-create").disabled, false);
});

test("rows together exactly at the limit can be created", async () => {
  const [first] = budget.tables.items;
  const count = budget.tables.items.reduce((sum, t) => sum + t.rows, 0);
  const limit = noTable("workspace-rows", "Too many rows together.", {
    count,
    most: count - first.rows,
  });
  await open(
    fake({ plan: withPlan((p) => (p.limits = { count: 1, items: [limit] })) }),
  );
  await choose();
  assert.equal(slot("import-create").disabled, true);
  await leaveOut(first);
  assert.ok(!named("Limits"));
  assert.equal(slot("import-create").disabled, false);
});

test("the only table over its limit is not told to switch tables off", async () => {
  const [only] = budget.tables.items;
  const plan = withPlan((p) => {
    p.tables = { count: 1, items: [only] };
    p.limits = {
      count: 1,
      items: [{ ...noTable("rows", "Too many rows."), table: only.key }],
    };
  });
  await open(fake({ plan }));
  await choose();
  assert.match(text(slot("import-blocked")), /Make it smaller in Excel/);
  assert.doesNotMatch(text(slot("import-blocked")), /Switch off/);
});

test("a file let go on the header, the footer or beside the window is taken, never opened", async () => {
  for (const on of [
    () => q("[data-slot='dialog-header']"),
    () => q("[data-slot='dialog-footer']"),
    () => document.body,
  ]) {
    const { api } = await open();
    const over = await drop(fileOf("budget-2027.xlsx"), on, "dragover");
    assert.equal(over.defaultPrevented, true);
    assert.equal(api.count("start"), 0);
    const event = await drop(fileOf("budget-2027.xlsx"), on);
    assert.equal(event.defaultPrevented, true);
    assert.equal(api.count("start"), 1);
    await act(async () => mounted.pop().unmount());
    document.body.innerHTML = "";
  }
});

test("one status region stays and changes its text, without the percent", async () => {
  let release;
  await open(
    fake({
      send: (_f, _i, number) =>
        number === 1
          ? answer()
          : new Promise((done) => (release ??= () => done(answer()))),
    }),
  );
  const region = q("[role='status']");
  assert.equal(all("[role='status']").length, 1);
  assert.equal(text(region), "");
  await choose();
  assert.ok(q("[role='status']") === region, "same region");
  assert.equal(text(region), "Sending the file.");
  assert.equal(text(slot("import-percent")), "40%");
  await click(slot("import-stop"));
  await choose();
  assert.equal(all("[role='status']").length, 1);
});

test("the status says when the file is read", async () => {
  await open();
  const region = q("[role='status']");
  await choose();
  assert.equal(all("[role='status']").length, 1);
  assert.ok(q("[role='status']") === region, "same region");
  assert.match(text(region), /^The file is read\. 4 of 4 tables/);
  await tab("Suppliers");
  const table = budget.tables.items.find((t) => t.key === "c");
  await click(named(`Bring in ${table.title}`));
  assert.equal(all("[role='status']").length, 1);
  assert.match(
    text(region),
    /3 of 4 tables.*connection from Supplier in Orders becomes text/,
  );
});

const ELSEWHERE = { importId: "other-id", folderId: "other-folder" };
const runningFake = async (stop) => {
  const { ManagedApiError } = await server.ssrLoadModule(
    "/src/managed/client.ts",
  );
  const api = fake();
  let starts = 0;
  const start = api.startTableImport;
  api.startTableImport = async (...args) => {
    const answered = await start(...args);
    if (starts++) return answered;
    throw new ManagedApiError(
      429,
      "capacity-exceeded",
      "You have another import running.",
      null,
      [],
      null,
      null,
      ELSEWHERE,
    );
  };
  if (stop) {
    api.stopTableImport = async (...args) => {
      api.calls.push(["stop", ...args]);
      stop(ManagedApiError);
    };
  }
  return api;
};

test("another running import can be stopped on a click, then this file starts again", async () => {
  const api = await runningFake();
  await open(api);
  await choose();
  assert.match(alerts(), /another import running/);
  assert.match(
    text(window_()),
    /may be open in another tab\. Stopping it loses it\./,
  );
  assert.equal(api.count("stop"), 0);
  assert.equal(api.count("start"), 1);
  await click(button("Stop the other import"));
  assert.deepEqual(api.calls.find(([n]) => n === "stop").slice(1, 3), [
    "other-folder",
    "other-id",
  ]);
  assert.equal(api.count("start"), 2);
  assert.match(text(window_()), /6 sheets read/);
});

test("Try again waits, and says so, while the other import is being stopped", async () => {
  const api = await runningFake();
  api.stopTableImport = never;
  await open(api);
  await choose();
  assert.equal(slot("import-retry").disabled, false);
  await click(button("Stop the other import"));
  assert.equal(slot("import-retry").disabled, true);
  assert.equal(text(slot("import-retry")).trim(), "Stopping…");
});

test("when the other import cannot be stopped it says so and keeps the action", async () => {
  const api = await runningFake((ApiError) => {
    throw new ApiError(500, "internal", "no");
  });
  await open(api);
  await choose();
  await click(button("Stop the other import"));
  assert.match(alerts(), /Atlas could not stop the import/);
  assert.equal(slot("import-retry").disabled, false);
  assert.ok(button("Stop the other import"));
  assert.equal(api.count("start"), 1);
});

test("closing while the file is read asks, and Keep going returns focus into the window", async () => {
  const { api, seen } = await open(
    fake({
      read: never,
      send: () => answer(),
    }),
  );
  await choose();
  assert.match(text(q("[role='status']")), /Reading the file\./);
  slot("import-stop").focus();
  await escape();
  assert.ok(slot("import-ask"));
  await click(button("Keep going"));
  assert.ok(!slot("import-ask"));
  assert.ok(document.activeElement === slot("import-stop"), "focus");
  assert.deepEqual(seen.open, []);
  assert.equal(api.count("stop"), 0);
});

test("a folder given later is where the next file goes", async () => {
  const { api, seen } = await open(fake({ send: never }));
  await choose();
  await act(async () => seen.folder("second"));
  await click(slot("import-stop"));
  await choose();
  assert.deepEqual(
    api.calls.filter(([n]) => n === "start").map((c) => c[1]),
    ["folder", "second"],
  );
  assert.equal(api.calls.find(([n]) => n === "stop")[1], "folder");
});

/** Opens the window, sends the file and presses Create. */
const create = async (api, more) => {
  const opened = await open(api, more);
  await choose();
  await click(slot("import-create"));
  return opened;
};
/** Reads: first the plan, then `next`. */
const afterPlan = (next) => {
  let reads = 0;
  return () => (reads++ ? next(reads - 1) : ready(budget));
};
const making = () => fake({ commit: () => writing(5), read: afterPlan(never) });

test("the workbook is made in the window, which tells the caller once", async () => {
  let finish;
  const { api, seen } = await create(
    fake({
      commit: () => writing(5),
      read: afterPlan(() => new Promise((ok) => (finish = () => ok(done())))),
    }),
  );
  assert.ok(slot("import-making"));
  assert.equal(text(slot("import-rows")), "5 of 20 rows written so far.");
  assert.equal(text(q("[role='status']")), "Making the workbook.");
  assert.ok(named("Making the workbook"));
  assert.ok(window_().contains(document.activeElement), "focus");
  assert.deepEqual(seen.made, []);
  await act(async () => finish());
  await settle();
  await act(async () => seen.folder("another"));
  await settle();
  assert.deepEqual(seen.made, [BOOK]);
  assert.ok(!slot("import-open"));
  assert.equal(api.count("stop"), 0);
});

test("what cells could not take is told before the workbook is opened", async () => {
  const { api, seen } = await create(
    fake({
      commit: () => done({ notFitting: 2, unlinked: { missing: 3, twice: 1 } }),
    }),
  );
  const said = text(slot("import-done"));
  assert.match(said, /4 tables and 20 rows brought in/);
  assert.match(said, /2 cells do not fit their column\. They are kept/);
  assert.match(said, /not in the other table: 3 cells/);
  assert.match(said, /more than once: 1 cell\./);
  assert.equal(text(q("[role='status']")), "The workbook is made.");
  assert.ok(window_().contains(document.activeElement), "focus");
  assert.deepEqual(seen.made, []);
  await click(slot("import-open"));
  await click(slot("import-open"));
  assert.deepEqual(seen.made, [BOOK]);
  assert.equal(api.count("stop"), 0);
});

test("a refused Create shows the sentence and keeps every choice", async () => {
  const { ManagedApiError } = await server.ssrLoadModule(
    "/src/managed/client.ts",
  );
  const api = fake({
    commit: () => {
      throw new ManagedApiError(422, "validation-failed", "Not like this.");
    },
  });
  await open(api);
  await choose();
  const table = budget.tables.items.find((t) => t.key === "a");
  await tab(table.sheet);
  await click(named(`Bring in ${table.title}`));
  await type(q(`#${CSS.escape(q("label[for]").getAttribute("for"))}`), "Mine");
  await click(slot("import-create"));
  assert.match(alerts(), /Not like this\./);
  assert.match(text(slot("import-kept")), /^3 of 4 tables/);
  await click(slot("import-create"));
  const [first, second] = created(api);
  assert.deepEqual([first.name, first.leftOut], ["Mine", ["a"]]);
  assert.deepEqual(second, first);
});

test("Stop while the workbook is made says what may be in the folder", async () => {
  const api = making();
  await create(api);
  api.readTableImport = async () => writing(6);
  await click(slot("import-stop"));
  assert.equal(api.count("stop"), 1);
  assert.match(
    text(slot("import-notice")),
    /stopped\. If Atlas had just finished, the workbook is in the folder\./,
  );
  assert.ok(window_().contains(document.activeElement), "focus");
});

test("Stop that comes after the workbook was finished opens it", async () => {
  const api = making();
  const { seen } = await create(api);
  api.readTableImport = async () => done();
  await click(slot("import-stop"));
  assert.equal(api.count("stop"), 0);
  assert.deepEqual(seen.made, [BOOK]);
});

test("closing while the workbook is made asks truthfully, then stops it", async () => {
  const { api, seen } = await create(making());
  await escape();
  assert.match(
    text(slot("import-ask")),
    /If Atlas finishes it at that moment, the workbook is in the folder/,
  );
  await click(button("Stop import"));
  assert.equal(api.count("stop"), 1);
  assert.deepEqual([seen.open, seen.made], [[false], []]);
});

test("the question on closing goes away when the workbook is finished meanwhile", async () => {
  let finish;
  const { seen } = await create(
    fake({
      commit: () => writing(5),
      read: afterPlan(() => new Promise((ok) => (finish = () => ok(done())))),
    }),
  );
  await escape();
  assert.ok(slot("import-ask"));
  await act(async () => finish());
  await settle();
  assert.ok(!slot("import-ask"));
  assert.deepEqual(seen.made, [BOOK]);
});

test("while it works the window says what closing it means", async () => {
  await open(fake({ read: never }));
  assert.ok(!slot("import-closing-note"));
  await choose();
  const note =
    /^Closing this window stops the import\. If the tab closes or the connection is lost, the import ends when your last sign-in check runs out, unless it is finished by then\.$/;
  assert.match(text(slot("import-closing-note")), note);
  await act(async () => mounted.pop().unmount());
  document.body.innerHTML = "";
  await create(making());
  assert.match(text(slot("import-closing-note")), note);
});

test("the window says from the start that Atlas does not keep the file", async () => {
  await open();
  assert.equal(
    text(slot("import-keeps-nothing")),
    "Atlas does not keep the file.",
  );
  assert.match(text(slot("import-drop")), /at most 200 MiB\./);
});

test("a file given on opening is sent once, also when React runs effects twice", async () => {
  for (const strict of [false, true]) {
    const { api, seen } = await open(fake(), {
      initialFile: fileOf("budget-2027.xlsx"),
      strict,
    });
    assert.equal(api.count("start"), 1, `strict ${strict}`);
    assert.equal(api.count("stop"), 0);
    assert.match(text(window_()), /6 sheets read/);
    await act(async () => seen.folder("second"));
    await settle();
    assert.equal(api.count("start"), 1);
    // Opened again, it is sent again.
    await act(async () => seen.show(false));
    await settle();
    await act(async () => seen.show(true));
    await settle();
    assert.equal(api.count("start"), 2);
    await act(async () => mounted.pop().unmount());
    document.body.innerHTML = "";
  }
});

test("an unanswered stop of the other import ends Stopping… and keeps the action", async () => {
  const api = await runningFake();
  api.stopTableImport = never;
  let over;
  await open(api, {
    options: {
      limit: (_ms, past) => {
        over = past;
        return () => {};
      },
    },
  });
  await choose();
  await click(button("Stop the other import"));
  assert.equal(text(slot("import-retry")).trim(), "Stopping…");
  await act(async () => over());
  await settle();
  assert.equal(text(slot("import-retry")).trim(), "Try again");
  assert.equal(slot("import-retry").disabled, false);
  assert.match(alerts(), /the other import may still be going on/);
  assert.ok(button("Stop the other import"));
});

test("a formula column keeps the values Excel saved when asked to", async () => {
  const { api } = await open();
  await choose();
  await tab("Formulas and rules");
  const boxes = () => all("[data-slot='import-saved-values']");
  assert.equal(boxes().length, 4);
  assert.equal(text(boxes()[0]), "Keep the values Excel saved");
  const box = boxes()[0].querySelector("[role='checkbox']");
  const place = document.getElementById(box.getAttribute("aria-describedby"));
  await click(box);
  assert.equal(
    boxes()[0].querySelector("[role='checkbox']").getAttribute("aria-checked"),
    "true",
  );
  await click(slot("import-create"));
  const [value, ...rest] = created(api)[0].savedValues;
  assert.equal(rest.length, 0);
  const formula = budget.formulas.items.find(
    (f) => f.table === value.table && f.column === value.column,
  );
  assert.equal(text(place).trim(), `${formula.sheet} ${formula.ref}`);
});

test("keeping saved values lifts a limit on formulas and says it is checked again", async () => {
  const plan = withPlan(
    (p) =>
      (p.limits = { count: 1, items: [noTable("chain", "Too long a chain.")] }),
  );
  await open(fake({ plan }));
  await choose();
  assert.match(
    text(slot("import-blocked")),
    /keep the values Excel saved under Formulas and rules/i,
  );
  assert.equal(slot("import-create").disabled, true);
  await tab("Formulas and rules");
  await click(q("[data-slot='import-saved-values'] [role='checkbox']"));
  assert.ok(!named("Limits"));
  assert.match(text(named("Checked again")), /Too long a chain\./);
  assert.equal(slot("import-create").disabled, false);
});

test("cells without a known cause are counted in full behind a shortened list", async () => {
  await compared((plan) => {
    plan.comparison.unexplained = {
      calculated: 30,
      shown: 12,
      places: {
        count: 2,
        items: budget.comparison.causes.items[0].places.items.slice(0, 1),
      },
    };
  });
  assert.match(text(), /Differ without a known cause: 42 cells\./);
  assert.match(text(), /and 41 more cells/);
});

test("a table the shortened plan does not list can be left out", async () => {
  const plan = withPlan((p) => {
    p.tables = { count: 4, items: p.tables.items.slice(0, 2) };
    delete p.allTables; // as a plan kept before it existed
  });
  const { api } = await open(fake({ plan }));
  await choose();
  assert.doesNotMatch(text(), /more table/);
  await tab("Suppliers");
  const rows = all("[data-slot='import-unlisted'] [role='switch']");
  assert.equal(rows.length, 2);
  assert.match(
    rows[0].getAttribute("aria-label"),
    /^Bring in the table [A-Z]+\d+:[A-Z]+\d+ in Suppliers$/,
  );
  await click(rows[0]);
  assert.match(text(slot("import-kept")), /^3 of 4 tables/);
  await click(slot("import-create"));
  assert.equal(created(api)[0].leftOut.length, 1);
  assert.ok(["c", "d"].includes(created(api)[0].leftOut[0]));
});

test("a table only allTables names is shown with its title and can be left out", async () => {
  const d = budget.tables.items[3];
  const rows = budget.tables.items.reduce((sum, t) => sum + t.rows, 0);
  const plan = withPlan((p) => {
    p.tables = { count: 4, items: p.tables.items.slice(0, 2) };
  });
  const { api } = await open(fake({ plan }));
  await choose();
  assert.doesNotMatch(text(), /more table/);
  assert.ok(text(window_()).includes(`4 tables, ${rows} rows`));
  await tab(d.sheet);
  const row = all("[data-slot='import-unlisted']").find((el) =>
    text(el).startsWith(d.title),
  );
  assert.ok(text(row).includes(`${d.sheet}, ${d.range}, ${d.rows} row`));
  const off = row.querySelector("[role='switch']");
  assert.equal(off.getAttribute("aria-label"), `Bring in ${d.title}`);
  await click(off);
  assert.ok(text(window_()).includes(`3 tables, ${rows - d.rows} rows`));
  await click(slot("import-create"));
  assert.deepEqual(created(api)[0].leftOut, ["d"]);
});

test("a listed table whose sheet the plan leaves out can still be left out", async () => {
  const [first, ...others] = budget.tables.items;
  const plan = withPlan((p) => {
    p.sheets.items = p.sheets.items.filter((s) => s.name === first.sheet);
  });
  const { api } = await open(fake({ plan }));
  await choose();
  const hidden = others.filter((t) => t.sheet !== first.sheet);
  assert.ok(hidden.length > 0);
  const rows = all("[data-slot='import-unlisted']");
  assert.deepEqual(
    rows.map((row) =>
      row.querySelector("[role='switch']").getAttribute("aria-label"),
    ),
    hidden.map((t) => `Bring in ${t.title}`),
  );
  await click(rows[0].querySelector("[role='switch']"));
  await click(slot("import-create"));
  assert.deepEqual(created(api)[0].leftOut, [hidden[0].key]);
});

test("tables beyond allTables are counted, and only those", async () => {
  const plan = withPlan((p) => {
    p.tables = { count: 8, items: p.tables.items.slice(0, 2) };
    p.allTables.count = 8;
    // No other part of the plan names this one.
    p.allTables.items.push({ ...p.allTables.items[3], key: "e", title: "Far" });
  });
  await open(fake({ plan }));
  await choose();
  assert.match(text(), /and 3 more tables\./);
});

test("one more entry is said in the singular", async () => {
  await compared((plan) => {
    plan.comparison.unexplained = {
      calculated: 2,
      shown: 0,
      places: {
        count: 2,
        items: budget.comparison.causes.items[0].places.items.slice(0, 1),
      },
    };
  });
  assert.match(text(), /and 1 more cell(?!s)/);
});

test("when the import is lost after Create the window does not say nothing was made", async () => {
  const { ManagedApiError } = await server.ssrLoadModule(
    "/src/managed/client.ts",
  );
  await create(
    fake({
      commit: () => writing(5),
      read: afterPlan(() => {
        throw new ManagedApiError(404, "not-found", "No.");
      }),
    }),
  );
  assert.match(alerts(), /Look in the folder before you import/);
  assert.match(text(window_()), /Whether the workbook was made is not known\./);
  assert.doesNotMatch(text(window_()), /Nothing is made until/);
});

/** The window after Create, where a look at the import ended in this refusal. */
const unsure = async (status) => {
  const { ManagedApiError } = await server.ssrLoadModule(
    "/src/managed/client.ts",
  );
  const api = fake({
    commit: () => writing(5),
    read: afterPlan(() => {
      throw new ManagedApiError(status, "refused", "Not now.");
    }),
  });
  const opened = await create(api);
  assert.match(text(window_()), /Whether the workbook was made is not known\./);
  return opened;
};
const OTHER_FILE = "other.xlsx";

test("another file asks before it stops a workbook that may still be made", async () => {
  for (const [status, label] of [
    [429, "Choose another file"],
    [401, "Choose file"],
  ])
    for (const give of [choose, drop]) {
      const { api } = await unsure(status);
      assert.ok(button(label));
      button(label).focus();
      await give(fileOf(OTHER_FILE));
      assert.ok(slot("import-ask"), `${status} ${give.name}`);
      assert.match(
        text(slot("import-ask")),
        status === 401
          ? /may not be able to stop it any more\. Look in the folder/
          : /Taking another file stops the import\./,
      );
      assert.deepEqual([api.count("stop"), api.count("start")], [0, 1]);
      await click(button("Keep going"));
      assert.ok(!slot("import-ask"));
      assert.ok(document.activeElement === button(label), "focus");
      assert.deepEqual([api.count("stop"), api.count("start")], [0, 1]);
      await give(fileOf(OTHER_FILE));
      await click(button("Stop import"));
      assert.ok(!slot("import-ask"));
      assert.deepEqual([api.count("stop"), api.count("start")], [1, 2]);
      assert.equal(
        api.calls.filter(([n]) => n === "start")[1][2].fileName,
        OTHER_FILE,
      );
      assert.ok(window_().contains(document.activeElement), "focus");
      await act(async () => mounted.pop().unmount());
      document.body.innerHTML = "";
    }
});

test("a file Atlas does not import stops no workbook that may still be made", async () => {
  const { api } = await unsure(429);
  const before = text(window_());
  for (const [give, file, words] of [
    [choose, fileOf("notes.pdf"), /Atlas imports Excel/],
    [drop, fileOf("empty.csv", ""), /The file is empty\./],
  ]) {
    await give(file);
    assert.ok(!slot("import-ask"));
    assert.match(text(slot("import-not-taken")), words);
    assert.match(text(window_()), /Whether the workbook was made is not known/);
    assert.ok(slot("import-retry"));
    assert.deepEqual([api.count("stop"), api.count("start")], [0, 1]);
  }
  // The next look takes the words away.
  await click(slot("import-retry"));
  assert.ok(!slot("import-not-taken"));
  assert.equal(text(window_()), before);
});

test("Cancel and Close ask while the workbook may still be made", async () => {
  for (const status of [429, 401])
    for (const leave of [() => click(button("Cancel")), escape]) {
      const { api, seen } = await unsure(status);
      await leave();
      assert.ok(slot("import-ask"), String(status));
      assert.deepEqual([api.count("stop"), seen.open], [0, []]);
      await click(button("Stop import"));
      assert.deepEqual([api.count("stop"), seen.open], [1, [false]]);
      await act(async () => mounted.pop().unmount());
      document.body.innerHTML = "";
    }
});

test("nothing is asked where no work is left to stop", async () => {
  const { api } = await unsure(404);
  await choose(fileOf(OTHER_FILE));
  assert.ok(!slot("import-ask"));
  assert.deepEqual([api.count("stop"), api.count("start")], [0, 2]);
});

test("Try again keeps focus in the window's body, as Create and Stop do", async () => {
  const { api } = await unsure(429);
  api.commitTableImport = never;
  slot("import-retry").focus();
  await click(slot("import-retry"));
  assert.ok(slot("import-making"));
  assert.ok(
    document.activeElement === slot("import-status").parentElement,
    "focus",
  );
});

test("what an old plan's unlisted table turns into text is shown and announced", async () => {
  const plan = withPlan((p) => {
    p.tables = { count: 4, items: p.tables.items.slice(0, 2) };
    delete p.allTables;
    p.connections.items = p.connections.items.map((c) => ({
      ...c,
      from: "d",
      column: "supplier_key",
      to: "c",
    }));
  });
  await open(fake({ plan }));
  await choose();
  await tab("Suppliers");
  const rows = all("[data-slot='import-unlisted']");
  for (const row of rows) {
    await click(row.querySelector("[role='switch']"));
    if (slot("import-cut")) break;
    await click(row.querySelector("[role='switch']"));
  }
  const said = text(slot("import-cut"));
  assert.match(said, /in (another table|other tables) becomes? text\.$/);
  assert.doesNotMatch(said, /supplier_key| in d /);
  assert.ok(text(q("[role='status']")).includes(said));
});
