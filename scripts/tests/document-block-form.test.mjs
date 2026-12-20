/**
 * DG-165 part 6: the block page's form model (`src/managed/block-form-model.ts`). A form edit
 * rewrites the definition's YAML and keeps the rest of the text (comments, order, style); lists
 * are added to, removed from and reordered; CSV data is a table; problems are placed at their
 * fields; every kind's form names only keys its schema knows; and the leave guard
 * (`src/managed/block-form-guard.ts`) holds a route change and an unload while a draft is unsaved.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  BLOCK_KINDS,
  validateBlockDefinition,
} from "../../server/managed/block-kinds.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const form = await load("src/managed/block-form-model.ts");
const page = await load("src/managed/block-page-model.ts");
const guard = await load("src/managed/block-form-guard.ts");

const DIAGRAM = "3c3c3c3c-3333-4333-8333-33333333abcd";

test("every kind has a form, and each of its fields is a key of the kind's schema", () => {
  for (const kind of BLOCK_KINDS) {
    const fields = form.BLOCK_FORM_FIELDS[kind];
    assert.ok(fields?.length > 0, kind);
    // A definition of every top-level form key with a wrong-typed value: the schema names each
    // key's own problem, never "not part of this block's definition".
    for (const field of fields) {
      const result = validateBlockDefinition(kind, `${field.key}: [[1]]\n`);
      const unknown = result.ok
        ? []
        : result.problems.filter(
            (p) =>
              p.path === field.key &&
              p.message.startsWith("This key is not part"),
          );
      assert.deepEqual(unknown, [], `${kind}.${field.key}`);
    }
  }
});

test("a form edit rewrites one value and keeps the rest of the text and its comments", () => {
  const text = [
    "# Quarterly revenue, from finance",
    "type: bar",
    "title: Revenue # shown above",
    "data: |",
    "  Quarter,Revenue",
    "  Q1,10",
    "",
  ].join("\n");
  const next = form.setValue(text, ["title"], "Revenue by quarter", "chart");
  assert.equal(
    next,
    text.replace("title: Revenue #", "title: Revenue by quarter #"),
  );
  const read = form.readForm(next);
  assert.equal(read.ok, true);
  assert.equal(read.value.title, "Revenue by quarter");
  // An optional field emptied leaves the text; the comment above the mapping stays.
  const cleared = form.setValue(next, ["title"], undefined, "chart");
  assert.ok(!cleared.includes("title:"));
  assert.ok(cleared.startsWith("# Quarterly revenue, from finance\n"));
});

test("a key the form adds goes where the documented order puts it", () => {
  const text = "type: bar\ndata: |\n  a,b\n  1,2\n";
  const next = form.setValue(text, ["title"], "Sales", "chart");
  assert.equal(next, "type: bar\ntitle: Sales\ndata: |\n  a,b\n  1,2\n");
  const height = form.setValue(next, ["height"], 300, "chart");
  assert.ok(height.indexOf("height: 300") < height.indexOf("data:"));
  assert.ok(height.indexOf("height: 300") > height.indexOf("title: Sales"));
  // A nested record is made on the way, and removed when emptied.
  const hero = form.setValue(
    "title: Hi\n",
    ["picture", "src"],
    "asset:x",
    "hero",
  );
  assert.equal(form.readForm(hero).value.picture.src, "asset:x");
  assert.equal(
    form.setValue(hero, ["picture", "src"], undefined, "hero"),
    "title: Hi\n",
  );
});

test("text that is not a mapping is not a form, and an edit of it is refused", () => {
  assert.deepEqual(form.readForm("a: [1, 2"), { ok: false, reason: "yaml" });
  assert.deepEqual(form.readForm("- a\n- b\n"), {
    ok: false,
    reason: "not-mapping",
  });
  assert.deepEqual(form.readForm(""), { ok: true, value: {} });
  assert.throws(
    () => form.setValue("- a\n", ["title"], "x"),
    form.FormEditError,
  );
  // An empty definition takes its first key.
  assert.equal(form.setValue("", ["title"], "A", "hero"), "title: A\n");
});

test("lists: add, remove and reorder keep each item's comments and the list's style", () => {
  const text = page.starterDefinition("pricing");
  const added = form.addItem(
    text,
    ["plans"],
    form.newRecord("pricing", "plans", 2),
  );
  const plans = form.readForm(added).value.plans;
  assert.deepEqual(
    plans.map((p) => p.name),
    ["Basic", "Pro", "Plan 3"],
  );
  assert.equal(validateBlockDefinition("pricing", added).ok, true);
  const moved = form.moveItem(added, ["plans"], 2, 0);
  assert.deepEqual(
    form.readForm(moved).value.plans.map((p) => p.name),
    ["Plan 3", "Basic", "Pro"],
  );
  const removed = form.removeItem(moved, ["plans"], 0);
  assert.equal(removed, text);
  // A flow list stays a flow list.
  const feature = form.addItem(text, ["plans", 0, "features"], "Email support");
  assert.ok(feature.includes("features: [One workspace, Email support]"));
  assert.ok(feature.includes("features: [Every workspace, Priority support]"));
  // A definition that spaces its flow lists keeps them spaced.
  assert.equal(
    form.addItem("hide: [ a ]\nref: ws/x\n", ["hide"], "b"),
    "hide: [ a, b ]\nref: ws/x\n",
  );
  // A long text is never folded onto a second line.
  const long = `title: ${"word ".repeat(40).trim()}\n`;
  assert.equal(
    form.setValue(long, ["caption"], "c", "comparison"),
    `${long}caption: c\n`,
  );
  const commented = "hide:\n  - a # first\n  - b\nref: ws/x\n";
  assert.equal(
    form.moveItem(commented, ["hide"], 0, 1),
    "hide:\n  - b\n  - a # first\nref: ws/x\n",
  );
  assert.throws(() => form.removeItem(text, ["plans"], 9), form.FormEditError);
});

test("comparison columns carry each row's value with them", () => {
  const text = page.starterDefinition("comparison");
  const added = form.addComparisonColumn(text, "Enterprise");
  let value = form.readForm(added).value;
  assert.deepEqual(
    value.columns.map((c) => c.name),
    ["Basic", "Pro", "Enterprise"],
  );
  assert.deepEqual(value.rows[0].values, [false, true, null]);
  assert.equal(validateBlockDefinition("comparison", added).ok, true);
  const moved = form.moveComparisonColumn(added, 2, 0);
  value = form.readForm(moved).value;
  assert.deepEqual(value.rows[1].values, [null, "Email", "Phone and email"]);
  const removed = form.removeComparisonColumn(moved, 0);
  assert.equal(form.readForm(removed).value.columns.length, 2);
  assert.deepEqual(form.readForm(removed).value.rows[0].values, [false, true]);
  const row = form.addComparisonRow(text, "Audit log");
  value = form.readForm(row).value;
  assert.deepEqual(value.rows[2], {
    feature: "Audit log",
    values: [null, null],
  });
  assert.equal(validateBlockDefinition("comparison", row).ok, true);
  // A cell set to a text, then to "not stated".
  const cell = form.setValue(
    row,
    ["rows", 2, "values", 1],
    "Soon",
    "comparison",
  );
  assert.deepEqual(form.readForm(cell).value.rows[2].values, [null, "Soon"]);
  assert.equal(form.comparisonCellOf(undefined), null);
  assert.equal(form.comparisonCellOf(3), "3");
});

test("CSV data reads as a table and writes back, quoting what needs it", () => {
  const table = form.csvTable('Quarter,Revenue\nQ1,10\n"Q2, late",12\n');
  assert.deepEqual(table, {
    ok: true,
    header: ["Quarter", "Revenue"],
    rows: [
      ["Q1", "10"],
      ["Q2, late", "12"],
    ],
  });
  const grown = form.editCsv(table, { op: "add-row" });
  const filled = form.editCsv(
    form.editCsv(grown, { op: "cell", row: 2, column: 0, value: 'Q3 "est"' }),
    { op: "cell", row: 2, column: 1, value: "15" },
  );
  const text = form.csvText(filled.header, filled.rows);
  assert.equal(
    text,
    'Quarter,Revenue\nQ1,10\n"Q2, late",12\n"Q3 ""est""",15\n',
  );
  assert.deepEqual(form.csvTable(text).rows[2], ['Q3 "est"', "15"]);
  const moved = form.editCsv(filled, { op: "move-row", from: 2, to: 0 });
  assert.deepEqual(moved.rows[0], ['Q3 "est"', "15"]);
  const wide = form.editCsv(moved, { op: "add-column", name: "Cost" });
  assert.deepEqual(wide.header, ["Quarter", "Revenue", "Cost"]);
  assert.deepEqual(wide.rows[1], ["Q1", "10", ""]);
  const swapped = form.editCsv(wide, { op: "move-column", from: 2, to: 1 });
  assert.deepEqual(swapped.header, ["Quarter", "Cost", "Revenue"]);
  const narrow = form.editCsv(swapped, { op: "remove-column", column: 1 });
  assert.deepEqual(narrow.header, ["Quarter", "Revenue"]);
  const fewer = form.editCsv(narrow, { op: "remove-row", row: 0 });
  assert.equal(fewer.rows.length, 2);
  // The original table is never changed.
  assert.equal(table.rows.length, 2);
  // Through the definition: the data scalar stays a block literal.
  // A chart block that exists is still edited here (DG-557 slice 1 dropped its starter).
  const chart = [
    "type: bar",
    "title: Revenue by quarter",
    "data: |",
    "  Quarter,Revenue",
    "  Q1,10",
    "  Q2,12",
    "  Q3,15",
    "",
  ].join("\n");
  const csv = form.csvTable(form.readForm(chart).value.data);
  const next = form.setValue(
    chart,
    ["data"],
    form.csvText(...Object.values(form.editCsv(csv, { op: "add-row" }))),
    "chart",
  );
  assert.ok(next.includes("data: |\n  Quarter,Revenue\n"));
  assert.equal(form.csvTable('a,"b\n').ok, false);
  assert.equal(form.csvField(" x"), '" x"');
});

test("typed numbers and texts become the values the schema takes", () => {
  assert.equal(form.integerInput(""), undefined);
  assert.equal(form.integerInput(" 320 "), 320);
  assert.equal(form.integerInput("12px"), "12px");
  assert.equal(form.priceInput("25"), 25);
  assert.equal(form.priceInput("9.5"), 9.5);
  assert.equal(form.priceInput("On request"), "On request");
  assert.equal(form.textInput(""), undefined);
  assert.equal(form.textInput("", true), "");
});

test("problems show at their field, the nearest enclosing one, or above the form", () => {
  const text =
    "title: Pricing\nplans:\n  - name: Basic\n    cta: { label: Buy }\n  - name: Pro\n    price: 5\nextra: 1\n";
  const value = form.readForm(text).value;
  const result = validateBlockDefinition("pricing", text);
  assert.equal(result.ok, false);
  const placed = form.placeProblems("pricing", value, result.problems);
  assert.ok(placed.at.get("plans.0.price")?.length === 1);
  assert.ok(placed.at.get("plans.0.cta.href")?.length === 1);
  assert.deepEqual(
    placed.rest.map((p) => p.path),
    ["extra"],
  );
  assert.equal(form.problemsWithin(placed, ["plans", 0]).length, 2);
  assert.equal(form.problemsWithin(placed, ["plans", 1]).length, 0);
  // A path below a field the form does not draw goes to that field; "" goes above the form.
  const nested = form.placeProblems("chart", {}, [
    { path: "design.palette", message: "Bad." },
    { path: "", message: "Whole." },
  ]);
  assert.deepEqual([...nested.at.keys()], ["design"]);
  assert.equal(nested.rest[0].message, "Whole.");
});

test("a new diagram view names its diagram, lens and step, and passes its schema", () => {
  const text = form.diagramViewDefinition({
    documentId: DIAGRAM,
    title: "Gateway",
    lens: "visual",
    step: "st-aaa1",
  });
  assert.equal(
    text,
    `ref: ws/${DIAGRAM}\nlens: visual\nstep: st-aaa1\ntitle: Gateway\n`,
  );
  assert.equal(validateBlockDefinition("diagram-view", text).ok, true);
  assert.equal(form.refDocumentId(`ws/${DIAGRAM}`), DIAGRAM);
  assert.equal(form.refDocumentId("ws/nope"), null);
  assert.ok(page.NEW_BLOCK_KINDS.includes("diagram-view"));
});

/**
 * A stand-in browser tab: its router listens to `hashchange` on the window, added before the
 * block page arms its guard (as the app's routes are); a link click, a scripted move and the
 * browser's Back happen only when nothing cancels them, as in a browser with the Navigation API
 * (`navigation: true`, which cancels before the address changes) or without it (the address has
 * changed when `hashchange` fires; capture listeners on the window run before the others, and
 * `stopImmediatePropagation` hides the event from those, as in a browser).
 */
function standInTab({ hash, navigation, history = true }) {
  const origin = "https://atlas.test/";
  const address = {
    hash,
    get href() {
      return `${origin}${this.hash}`;
    },
  };
  const entries = [hash];
  let at = 0;
  const win = { document: new EventTarget() };
  const listeners = { capture: new Map(), bubble: new Map() };
  win.addEventListener = (type, listener, options) => {
    const list =
      options?.capture === true || options === true ? "capture" : "bubble";
    listeners[list].set(type, [...(listeners[list].get(type) ?? []), listener]);
  };
  win.removeEventListener = (type, listener, options) => {
    const list =
      options?.capture === true || options === true ? "capture" : "bubble";
    listeners[list].set(
      type,
      (listeners[list].get(type) ?? []).filter((one) => one !== listener),
    );
  };
  win.dispatchEvent = (event) => {
    let stopped = false;
    event.stopImmediatePropagation = () => {
      stopped = true;
    };
    for (const list of ["capture", "bubble"])
      for (const listener of [...(listeners[list].get(event.type) ?? [])]) {
        if (stopped) break;
        listener(event);
      }
    return !event.defaultPrevented;
  };
  if (navigation) win.navigation = new EventTarget();
  if (history)
    win.history = {
      pushState: (_data, _unused, url) => {
        entries.splice(at + 1, entries.length, url);
        at = entries.length - 1;
        address.hash = url;
      },
    };
  const drawn = [];
  win.addEventListener("hashchange", () => drawn.push(address.hash));
  const hashchange = () => {
    const event = new Event("hashchange");
    event.newURL = address.href;
    win.dispatchEvent(event);
  };
  const moveTo = (target) => {
    if (target === address.hash) return;
    if (win.navigation) {
      const event = new Event("navigate", { cancelable: true });
      event.hashChange = true;
      event.destination = { url: `${origin}${target}` };
      win.navigation.dispatchEvent(event);
      if (event.defaultPrevented) return;
    }
    entries.splice(at + 1, entries.length, target);
    at = entries.length - 1;
    address.hash = target;
    hashchange();
  };
  /** The browser's own Back: no way to cancel it, and (with the Navigation API) it navigates. */
  const back = () => {
    if (at === 0) return;
    const target = entries[at - 1];
    if (win.navigation) {
      const event = new Event("navigate", { cancelable: true });
      event.hashChange = true;
      event.destination = { url: `${origin}${target}` };
      win.navigation.dispatchEvent(event);
      if (event.defaultPrevented) return;
    }
    at -= 1;
    address.hash = target;
    hashchange();
  };
  // Assigning `location.hash` (the app's navigate(), a script) moves the tab like a link.
  win.location = new Proxy(address, {
    set(object, key, value) {
      if (key === "hash") moveTo(value);
      else object[key] = value;
      return true;
    },
  });
  /** A click on a link; false when the browser would not follow it (it was cancelled). */
  const click = (href, init = {}) => {
    const anchor = {
      getAttribute: (name) =>
        name === "href" ? href : (init.attributes?.[name] ?? null),
      hasAttribute: (name) => Boolean(init.attributes?.[name]),
    };
    const event = new Event("click", { cancelable: true, bubbles: true });
    event.button = init.button ?? 0;
    event.metaKey = Boolean(init.metaKey);
    event.ctrlKey = Boolean(init.ctrlKey);
    event.shiftKey = Boolean(init.shiftKey);
    event.altKey = Boolean(init.altKey);
    Object.defineProperty(event, "target", {
      value: init.noLink ? {} : { closest: () => anchor },
    });
    if (init.defaultPrevented) event.preventDefault();
    win.document.dispatchEvent(event);
    if (event.defaultPrevented) return false;
    // A new tab (a modifier key, `target`, a download) leaves this one where it is.
    const elsewhere =
      init.metaKey ||
      init.ctrlKey ||
      init.shiftKey ||
      init.button ||
      init.noLink ||
      init.attributes?.target === "_blank" ||
      init.attributes?.download;
    const to = new URL(href, address.href);
    if (
      !elsewhere &&
      to.origin === origin.replace(/\/$/, "") &&
      to.pathname === "/"
    )
      moveTo(to.hash);
    return true;
  };
  return {
    win,
    drawn,
    click,
    moveTo,
    back,
    /** The history entry the tab is at, and the entries ahead of it. */
    where: () => ({ at, entries: [...entries] }),
    /** Puts the tab at `target` without any event (the test's own reset). */
    reset: (target) => {
      address.hash = target;
      entries.splice(0, entries.length, target);
      at = 0;
      drawn.length = 0;
    },
  };
}

for (const navigation of [true, false])
  test(`the leave guard holds a move away before the app's routes see it (Navigation API: ${navigation})`, () => {
    const here = "#m/doc/a/block/b";
    const tab = standInTab({ hash: here, navigation });
    let dirty = true;
    const asked = [];
    const held = guard.armLeaveGuard({
      win: tab.win,
      here,
      dirty: () => dirty,
      ask: (target) => asked.push(target),
    });
    // Back to document: the click is cancelled, the page stays and is asked about.
    assert.equal(tab.click("#m/doc/a"), false);
    assert.deepEqual(asked, ["#m/doc/a"]);
    assert.deepEqual(tab.drawn, [], "the app's routes never see the held move");
    assert.equal(tab.win.location.hash, here);
    // A link to this same page, and one opened in a new tab, are not held.
    assert.equal(tab.click(here), true);
    assert.equal(tab.click("#m/doc/a", { metaKey: true }), true);
    assert.equal(
      tab.click("#m/doc/a", { attributes: { target: "_blank" } }),
      true,
    );
    tab.reset(here);
    assert.deepEqual(asked, ["#m/doc/a"]);
    // A scripted move (the app's navigate()) is held: cancelled, or undone before the app's routes see it.
    tab.moveTo("#settings");
    assert.deepEqual(asked, ["#m/doc/a", "#settings"]);
    assert.equal(tab.win.location.hash, here);
    assert.deepEqual(tab.drawn, []);
    tab.reset(here);
    asked.length = 0;
    const unload = new Event("beforeunload", { cancelable: true });
    tab.win.dispatchEvent(unload);
    assert.equal(unload.defaultPrevented, true);
    // Discard: the asked move goes through, once.
    held.leave("#m/doc/a");
    assert.equal(tab.win.location.hash, "#m/doc/a");
    assert.deepEqual(tab.drawn, ["#m/doc/a"]);
    assert.deepEqual(asked, []);
    // Saved: nothing is held.
    tab.reset(here);
    dirty = false;
    assert.equal(tab.click("#home"), true);
    assert.deepEqual(tab.drawn, ["#home"]);
    const clean = new Event("beforeunload", { cancelable: true });
    tab.win.dispatchEvent(clean);
    assert.equal(clean.defaultPrevented, false);
    assert.deepEqual(asked, []);
    // Disarmed: nothing is held, even unsaved.
    held.disarm();
    dirty = true;
    tab.reset(here);
    assert.equal(tab.click("#settings"), true);
    tab.moveTo("#m/doc/a");
    assert.deepEqual(asked, [], "a disarmed guard holds nothing");
  });

/** A tab on a block page that was reached from the document, as after a link click. */
function blockTab({ navigation, history }) {
  const here = "#m/doc/a/block/b";
  const tab = standInTab({ hash: "#m/doc/a", navigation, history });
  tab.moveTo(here);
  tab.drawn.length = 0;
  return { here, tab };
}

for (const [navigation, history] of [
  [true, true],
  [false, true],
  [false, false],
])
  test(`the browser's own Back with unsaved edits keeps the page and asks (Navigation API: ${navigation}, history: ${history})`, () => {
    const { here, tab } = blockTab({ navigation, history });
    let dirty = true;
    const asked = [];
    const held = guard.armLeaveGuard({
      win: tab.win,
      here,
      dirty: () => dirty,
      ask: (target) => asked.push(target),
    });
    tab.back();
    assert.deepEqual(asked, ["#m/doc/a"]);
    assert.equal(
      tab.win.location.hash,
      here,
      "the address is back on the page",
    );
    assert.deepEqual(tab.drawn, [], "the app's routes never see the Back");
    // Back again asks again; it never walks out.
    tab.back();
    assert.deepEqual(asked, ["#m/doc/a", "#m/doc/a"]);
    assert.equal(tab.win.location.hash, here);
    assert.deepEqual(tab.drawn, []);
    // Discard: the move goes through once, and the app draws it.
    asked.length = 0;
    held.leave("#m/doc/a");
    assert.equal(tab.win.location.hash, "#m/doc/a");
    assert.deepEqual(tab.drawn, ["#m/doc/a"]);
    assert.deepEqual(asked, []);
    // Saved: Back goes through without a question.
    dirty = false;
    tab.reset(here);
    tab.moveTo("#m/doc/a");
    tab.moveTo(here);
    tab.drawn.length = 0;
    tab.back();
    assert.deepEqual(asked, []);
    assert.deepEqual(tab.drawn, ["#m/doc/a"]);
    held.disarm();
  });

test("a disarmed fallback guard leaves the app's own hashchange listeners alone", () => {
  const { here, tab } = blockTab({ navigation: false, history: true });
  const held = guard.armLeaveGuard({
    win: tab.win,
    here,
    dirty: () => true,
    ask: () => assert.fail("a disarmed guard asks nothing"),
  });
  held.disarm();
  tab.back();
  assert.deepEqual(tab.drawn, ["#m/doc/a"]);
});

for (const navigation of [true, false])
  test(`the leave guard lets pass what the browser opens elsewhere or what is no move away (Navigation API: ${navigation})`, () => {
    const here = "#m/doc/a/block/b";
    const tab = standInTab({ hash: here, navigation });
    const asked = [];
    guard.armLeaveGuard({
      win: tab.win,
      here,
      dirty: () => true,
      ask: (target) => asked.push(target),
    });
    const passes = [
      ["a Cmd-click (new tab)", "#m/doc/a", { metaKey: true }],
      ["a Ctrl-click (new tab)", "#m/doc/a", { ctrlKey: true }],
      ["a Shift-click (new window)", "#m/doc/a", { shiftKey: true }],
      ["a middle-button click", "#m/doc/a", { button: 1 }],
      [
        "a link with a download",
        "#m/doc/a",
        { attributes: { download: "x.yaml" } },
      ],
      [
        "a link with another target",
        "#m/doc/a",
        { attributes: { target: "_blank" } },
      ],
      ["a link to another origin", "https://elsewhere.test/#m/doc/a", {}],
      ["a link to another page of this origin", "/other#m/doc/a", {}],
      ["a click on something that is no link", "#m/doc/a", { noLink: true }],
      [
        "a click another handler already cancelled",
        "#m/doc/a",
        { defaultPrevented: true },
      ],
      ["a link to this same page", here, {}],
    ];
    for (const [name, href, init] of passes) {
      tab.reset(here);
      const followed = tab.click(href, init);
      assert.deepEqual(asked, [], `${name} asks nothing`);
      assert.equal(
        followed,
        !init.defaultPrevented,
        `${name} is not cancelled by the guard`,
      );
    }
    // A link whose target is this tab ("_self") is a move away, and is held.
    tab.reset(here);
    assert.equal(
      tab.click("#m/doc/a", { attributes: { target: "_self" } }),
      false,
    );
    assert.deepEqual(asked, ["#m/doc/a"]);
  });

test("a reader's read-only text fields take the look a disabled select and switch already have", async () => {
  const { readFile } = await import("node:fs/promises");
  const look = form.READ_ONLY_FIELDS;
  for (const control of ["input", "textarea"])
    for (const token of ["opacity-50", "border-border"])
      assert.ok(
        look.includes(`[&_${control}[readonly]]:${token}`),
        `${control} takes ${token} while read-only`,
      );
  // The brand-ui select and switch fade by these same tokens when disabled.
  const source = await readFile(`${root}src/managed/block-form.tsx`, "utf8");
  assert.match(source, /readOnly && READ_ONLY_FIELDS/);
  assert.equal(/(^|\s)!|style=\{\{/.test(look), false, "tokens only");
});
