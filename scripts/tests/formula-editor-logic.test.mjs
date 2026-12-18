import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}src/editor/formula/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const service = await load("formula-service.ts");
const pos = await load("formula-position.ts");
const model = await load("formula-model.ts");
const fake = service.createFakeFormulaService();

const NAMES = [
  { key: "c1", label: "Days", type: "number", sample: "12" },
  { key: "c2", label: "Due", type: "date", sample: "8 Jan" },
  { key: "c3", label: "Status", type: "text", sample: "Open" },
  { key: "c4", label: "Late", type: "boolean", sample: "no" },
  { key: "c5", label: "Day rate", type: "number", sample: "850" },
];
const ctx = { kind: "table", names: NAMES };
const at = (text, caret = text.length) =>
  pos.suggestionsAt(fake, ctx, text, caret);

test("caretInfo: a name after { , a word, quotes, and the argument the caret is in", () => {
  assert.deepEqual(pos.caretInfo("{Da", 3), {
    mode: "name",
    from: 0,
    prefix: "Da",
    call: null,
  });
  assert.equal(pos.caretInfo('IF({Late}, "a, b', 16).mode, "text");
  assert.equal(pos.caretInfo("1 + SU", 6).prefix, "SU");
  assert.equal(pos.caretInfo("1 + SU", 6).from, 4);
  // commas inside quotes and braces do not count as arguments
  assert.deepEqual(pos.innerCall('IF({A, b}, "x,y", ', 18), {
    name: "IF",
    arg: 2,
  });
  assert.deepEqual(pos.innerCall("SUM(1, (2 + ", 12), { name: "SUM", arg: 1 });
  assert.equal(pos.innerCall("(1 + ", 5), null);
  assert.equal(pos.innerCall("SUM(1) + ", 9), null);
  // the caret in the middle of the text only sees what is before it
  assert.deepEqual(pos.innerCall("IF(a, b, c)", 6), { name: "IF", arg: 1 });
});

test("wantedKind reads the argument; condition means yes or no; a repeating last parameter goes on", () => {
  assert.equal(pos.wantedKind(fake, { name: "IF", arg: 0 }), "boolean");
  assert.equal(pos.wantedKind(fake, { name: "IF", arg: 1 }), null);
  assert.equal(pos.wantedKind(fake, { name: "if", arg: 0 }), "boolean");
  assert.equal(pos.wantedKind(fake, { name: "SUM", arg: 7 }), "number");
  assert.equal(pos.wantedKind(fake, { name: "DAYS", arg: 5 }), null);
  assert.equal(pos.wantedKind(fake, { name: "NOPE", arg: 0 }), null);
  assert.equal(pos.wantedKind(fake, null), null);
});

test("names after { are listed in order with kind and sample, and the closing } is taken over", () => {
  const items = at("{", 1);
  assert.deepEqual(
    items.map((s) => s.label),
    ["{Days}", "{Due}", "{Status}", "{Late}", "{Day rate}"],
  );
  assert.equal(items[0].tag, "number");
  assert.equal(items[3].tag, "yes or no");
  assert.equal(items[0].detail, "12");
  assert.equal(items[0].trailing, 0);
  assert.equal(at("{}", 1)[0].trailing, 1);
  assert.equal(
    items.every((s) => s.kind === "name" && s.from === 0),
    true,
  );
});

test("ranking by the argument's kind: numbers in SUM, dates in DAYS, yes or no in IF's condition, text in LEFT", () => {
  const first = (text) => {
    const sorted = at(text)
      .filter((s) => s.kind === "name")
      .sort((a, b) => a.sortText.localeCompare(b.sortText));
    return sorted.filter((s) => s.sortText.startsWith("0")).map((s) => s.label);
  };
  assert.deepEqual(first("SUM("), ["{Days}", "{Day rate}"]);
  assert.deepEqual(first("DAYS({Due}, "), ["{Due}"]);
  assert.deepEqual(first("IF("), ["{Late}"]);
  assert.deepEqual(first("LEFT("), ["{Status}"]);
  // outside a call nothing is promoted
  assert.deepEqual(first(""), []);
  // the second argument of SUM still wants numbers, and the second of IF wants nothing
  assert.deepEqual(first("SUM({Days}, "), ["{Days}", "{Day rate}"]);
  assert.deepEqual(first("IF({Late}, "), []);
});

test("functions returning the wanted kind come before the other functions", () => {
  const fns = at("SUM(").filter((s) => s.kind === "function");
  const sorted = [...fns].sort((a, b) => a.sortText.localeCompare(b.sortText));
  assert.equal(sorted[0].sortText[0], "1");
  assert.ok(["SUM", "DAYS"].includes(sorted[0].label));
  assert.equal(
    sorted.at(-1).label === "IF" || sorted.at(-1).sortText[0] === "2",
    true,
  );
});

test("functions: only this place's, a typed prefix filters, none inside quotes, parentheses open the call", () => {
  const names = (list) => list.map((s) => s.label);
  assert.ok(!names(at("RU")).includes("RUNNING"));
  assert.ok(
    names(pos.suggestionsAt(fake, { ...ctx, kind: "chart" }, "RU", 2)).includes(
      "RUNNING",
    ),
  );
  assert.deepEqual(names(at("su")), ["SUM"]);
  assert.deepEqual(at('"su', 3), []);
  const today = at("TO").find((s) => s.label === "TODAY");
  assert.equal(today.snippet, "TODAY()");
  assert.equal(at("SU")[0].snippet, "SUM($0)");
  assert.equal(at("SU")[0].from, 0);
});

test("the value's own name is not offered to itself", () => {
  const items = pos.suggestionsAt(fake, { ...ctx, self: "c1" }, "{", 1);
  assert.ok(!items.some((s) => s.label === "{Days}"));
});

test("hover: a function, a name with its sample, a function Atlas leaves out, nothing elsewhere", () => {
  const text = "IF({Late}, SUM(1), VLOOKUP(1))";
  const fn = pos.hoverAt(fake, ctx, text, 1);
  assert.match(fn.contents[0], /IF\(condition/);
  assert.match(fn.contents[1], /One value when/);
  const name = pos.hoverAt(fake, ctx, text, 5);
  assert.match(name.contents[0], /\{Late\}.*yes or no/);
  assert.match(name.contents[1], /no/);
  const gone = pos.hoverAt(fake, ctx, text, 20);
  assert.match(gone.contents[1], /Atlas connects tables instead/);
  assert.equal(pos.hoverAt(fake, ctx, text, 10), null);
  assert.equal(pos.hoverAt(fake, ctx, "{Nobody}", 3), null);
});

test("parameter help: the current argument is marked inside the signature", () => {
  const sig = pos.signatureAt(fake, "IF({Late}, 1, ", 14);
  assert.equal(sig.active, 2);
  const [a, b] = sig.parameters[sig.active];
  assert.equal(sig.label.slice(a, b), "value_if_false");
  assert.equal(pos.signatureAt(fake, "IF(", 3).active, 0);
  // past the last argument of a fixed list the last one stays marked; a repeating one keeps going
  assert.equal(pos.signatureAt(fake, "DAYS(1, 2, 3", 12).active, 1);
  assert.equal(pos.signatureAt(fake, "SUM(1, 2, 3, 4", 14).active, 1);
  assert.equal(pos.signatureAt(fake, "1 + ", 4), null);
});

test("the function list is grouped, limited to this place, and searches name, meaning and group", () => {
  const all = pos.groupFunctions(fake, ctx, "");
  assert.deepEqual(
    all.map((g) => g.group),
    ["Maths", "Logic", "Dates", "Text"],
  );
  assert.ok(!all.flatMap((g) => g.functions).some((f) => f.name === "RUNNING"));
  assert.deepEqual(
    pos
      .groupFunctions(fake, ctx, "days")
      .flatMap((g) => g.functions.map((f) => f.name)),
    ["DAYS"],
  );
  assert.deepEqual(
    pos
      .groupFunctions(fake, ctx, "adds")
      .flatMap((g) => g.functions.map((f) => f.name)),
    ["SUM"],
  );
  assert.deepEqual(pos.groupFunctions(fake, ctx, "zzz"), []);
});

test("labels are shown and keys stored: the round trip, and a rename changes no stored formula", () => {
  const shown = "IF({Late}, {Day rate} * {Days}, 0)";
  const stored = fake.readFormula(shown, NAMES);
  assert.equal(stored, "IF({c4}, {c5} * {c1}, 0)");
  assert.equal(fake.showFormula(stored, NAMES), shown);
  const renamed = NAMES.map((n) =>
    n.key === "c5" ? { ...n, label: "Rate" } : n,
  );
  assert.equal(
    fake.showFormula(stored, renamed),
    "IF({Late}, {Rate} * {Days}, 0)",
  );
  assert.equal(fake.readFormula("{Rate}", renamed), "{c5}");
});

test("typed text is cleaned: leading =, × ÷, line breaks; quotes and names are left alone", () => {
  assert.equal(model.normaliseTyped("= {Days} × 2 ÷ 4"), "{Days} * 2 / 4");
  assert.equal(model.normaliseTyped("=1\n+2"), "1 +2");
  assert.equal(model.normaliseTyped('"a × b" × 2'), '"a × b" * 2');
  assert.equal(model.normaliseTyped("{A × B} × 2"), "{A × B} * 2");
  assert.equal(model.normaliseTyped("1+\n2"), "1+ 2");
});

test("viewOf: a good formula is evaluated on its stored form; a problem stops evaluation", () => {
  const seen = [];
  const evaluate = (stored) => {
    seen.push(stored);
    return { value: 1, display: "CHF 1" };
  };
  const good = model.viewOf(fake, ctx, evaluate, "{Days} * 2");
  assert.deepEqual(seen, ["{c1} * 2"]);
  assert.deepEqual(model.resultLineOf(good), {
    kind: "result",
    display: "CHF 1",
  });
  const bad = model.viewOf(fake, ctx, evaluate, "{Statu}");
  assert.equal(seen.length, 1);
  const line = model.resultLineOf(bad);
  assert.equal(line.kind, "problem");
  assert.match(
    line.message,
    /Nothing here is called \{Statu\}. Did you mean \{Status\}\?/,
  );
  assert.equal(line.fix.title, "Change to {Status}");
  assert.equal(service.applyFix("{Statu}", line.fix), "{Status}");
  assert.deepEqual(
    model.resultLineOf(model.viewOf(fake, ctx, evaluate, "  ")),
    { kind: "hint" },
  );
  const failing = model.viewOf(
    fake,
    ctx,
    () => ({ error: "#DIV/0!", words: "Divided by 0" }),
    "1 / 0",
  );
  assert.deepEqual(model.resultLineOf(failing), {
    kind: "error",
    code: "#DIV/0!",
    words: "Divided by 0",
  });
  assert.equal(
    model.resultLineOf(model.viewOf(fake, ctx, undefined, "1")).kind,
    "pending",
  );
});

test("problems show 0.5 s after typing stops; a good result shows at once", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const shown = [];
    const gate = model.createProblemGate((v) => shown.push(v.text));
    const view = (text) => model.viewOf(fake, ctx, undefined, text);
    gate.push(view("{Days}"));
    assert.deepEqual(shown, ["{Days}"], "a good formula shows at once");
    gate.push(view("{Dayy}"));
    gate.push(view("{Dayz}"));
    assert.deepEqual(shown, ["{Days}"], "a problem waits");
    mock.timers.tick(499);
    assert.deepEqual(shown, ["{Days}"]);
    mock.timers.tick(1);
    assert.deepEqual(shown, ["{Days}", "{Dayz}"]);
    // typing again restarts the wait
    gate.push(view("{Dayzz}"));
    mock.timers.tick(400);
    gate.push(view("{Dayzzz}"));
    mock.timers.tick(400);
    assert.equal(shown.length, 2);
    mock.timers.tick(100);
    assert.deepEqual(shown.slice(2), ["{Dayzzz}"]);
    // a good result cancels a waiting problem
    gate.push(view("{Dayz}"));
    gate.push(view("{Days}"));
    mock.timers.tick(1000);
    assert.equal(shown.at(-1), "{Days}");
    assert.equal(shown.length, 4);
    // flush shows the latest at once (Enter on a half-typed formula)
    gate.push(view("{Q}"));
    gate.flush();
    assert.equal(shown.at(-1), "{Q}");
    mock.timers.tick(1000);
    assert.equal(shown.length, 5);
    gate.dispose();
  } finally {
    mock.timers.reset();
  }
});

test("a sample error waits like a problem, then shows in words", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const shown = [];
    const gate = model.createProblemGate((v) => shown.push(v));
    gate.push(
      model.viewOf(fake, ctx, () => ({ error: "#DIV/0!", words: "x" }), "1/0"),
    );
    assert.equal(shown.length, 0);
    mock.timers.tick(500);
    assert.equal(shown.length, 1);
  } finally {
    mock.timers.reset();
  }
});

test("Escape closes a list first and the card second", () => {
  assert.deepEqual(model.escapeOutcome(true, true), {
    closeList: true,
    cancel: false,
    consume: true,
  });
  assert.deepEqual(model.escapeOutcome(false, true), {
    closeList: false,
    cancel: true,
    consume: true,
  });
  // with no onCancel the card around the editor closes itself: the key passes through
  assert.deepEqual(model.escapeOutcome(false, false), {
    closeList: false,
    cancel: false,
    consume: false,
  });
  // the list still wins when there is no onCancel, and the card does not see that Escape
  assert.equal(model.escapeOutcome(true, false).consume, true);
});

test("the checker is asked to read the shown text: labels, not keys; a failed parse is not checked", () => {
  const seen = [];
  const spy = {
    ...fake,
    parse: (t) =>
      t === "bad"
        ? {
            ast: null,
            diagnostics: [
              { code: "x", message: "m", from: 0, to: 1, severity: "error" },
            ],
          }
        : { ast: t, diagnostics: [] },
    check: (ast, c) => (seen.push(c.match), []),
  };
  assert.deepEqual(service.diagnose(spy, "1 + 1", ctx), []);
  assert.deepEqual(seen, ["label"]);
  assert.equal(service.diagnose(spy, "bad", ctx).length, 1);
  assert.equal(seen.length, 1, "no check without a tree");
});
