/** DG-590 (unit): the form source, its rules and its change helper (src/spec/form-source.mjs). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import formSchema from "../../src/spec/form-json-schema.mjs";
import {
  FORM_LIMITS,
  askableColumns,
  changeForm,
  formSettings,
  formTableProblems,
  isFormOpen,
  parseFormSource,
  questionsOf,
  showsTotals,
  startingCells,
} from "../../src/spec/form-source.mjs";

const shape = new Ajv2020({ allErrors: true, strict: false }).compile(
  formSchema,
);
const FORM = `form: 1
title: Report an open point
intro: We read every point before Monday.
table: ws/<table id>
questions: [point, area, supplier]
required: [point]
names: { supplier: fixed }        # fixed: names as of publishing
after: own                        # own | totals
once: true
hideNames: false                  # decision 24
closes: 2027-01-31                # optional
`;
const base = (more = "") =>
  `form: 1\ntitle: T\ntable: ws/<t>\nquestions: [a, b]\n${more}`;
const codes = (text) =>
  parseFormSource(text).problems.map((p) => `${p.code}@${p.path}`);
const TABLE = {
  columns: [
    { key: "point", label: "Point", type: "text" },
    { key: "area", label: "Area", type: "choice", options: ["IT", "People"] },
    {
      key: "supplier",
      label: "Supplier",
      type: "link",
      table: "ws/<s>",
      many: true,
    },
    { key: "days", label: "Days", type: "number", unit: "days" },
    { key: "rate", label: "Rate", type: "lookup", via: "supplier" },
    { key: "sum", label: "Sum", type: "rollup" },
    { key: "price", label: "Price", type: "formula", formula: "{days} * 2" },
    { key: "notes", label: "Notes", type: "text", internal: true },
    { key: "status", label: "Status", type: "choice", list: "status" },
  ],
};

test("schema/form.v1.json is the schema module, as built", () => {
  const file = readFileSync(
    new URL("../../schema/form.v1.json", import.meta.url),
    "utf8",
  );
  assert.deepEqual(JSON.parse(file), JSON.parse(JSON.stringify(formSchema)));
});

test("the contract's form is read", () => {
  const { form, problems } = parseFormSource(FORM);
  assert.deepEqual(problems, []);
  assert.equal(form.closes, "2027-01-31");
  assert.deepEqual(form.names, { supplier: "fixed" });
  assert.equal(shape(form), true, JSON.stringify(shape.errors));
});

test("what does not fit is refused with its code and place", () => {
  for (const [text, expected] of [
    [base("colour: red"), "unknown-prop@colour"],
    [base("names: { a: open }"), "bad-value@names.a"],
    [base("after: all"), "bad-value@after"],
    [base("once: often"), "wrong-type@once"],
    [base("hideNames: 1"), "wrong-type@hideNames"],
    [base("closes: tomorrow"), "bad-value@closes"],
    [base("closes: 2027-02-30"), "bad-date@closes"],
    [base("closes: 2027-13-01"), "bad-date@closes"],
    [base("required: [c]"), "required-not-asked@required"],
    [base("names: { c: fixed }"), "names-not-asked@names"],
    [base().replace("[a, b]", "[a, b, a]"), "duplicate-question@questions[2]"],
    [base().replace("[a, b]", "[]"), "out-of-range@questions"],
    [base().replace("ws/<t>", "orders"), "bad-value@table"],
    [base().replace("title: T\n", ""), "missing-prop@title"],
    [base().replace("form: 1", "form: 2"), "bad-value@form"],
    [base(`intro: ${"x".repeat(2001)}`), "out-of-range@intro"],
    ["table: 1\ntitle: T", "wrong-kind@form"],
    ["- a", "wrong-type@"],
    ["", "wrong-type@"],
    ["{ open", "syntax@"],
    [`form: 1 #${"x".repeat(FORM_LIMITS.source)}`, "too-large@"],
  ]) {
    assert.deepEqual(codes(text), [expected], text.slice(0, 90));
    const { form, problems } = parseFormSource(text);
    assert.equal(form, null);
    assert.match(problems[0].message, /\.$|:/);
  }
});

test("a source full of mistakes names a bounded number of them", () => {
  const many = Array.from({ length: 300 }, (_, i) => `x${i}: 1`).join("\n");
  assert.equal(codes(base(many)).length, FORM_LIMITS.problems);
});

test("a silent source shows names, takes one answer each and shows the own answer", () => {
  assert.deepEqual(formSettings(parseFormSource(base()).form), {
    after: "own",
    once: true,
    hideNames: false,
    closes: null,
  });
});

test("questions are published in the form's order, the first always required", () => {
  const form = {
    questions: ["area", "point", "supplier", "days", "notes", "status"],
    required: ["days"],
    names: { supplier: "typed" },
  };
  assert.deepEqual(formTableProblems(form, TABLE), []);
  assert.deepEqual(
    questionsOf(form, TABLE, { status: { options: ["New", "Done"] } }),
    [
      {
        key: "area",
        label: "Area",
        type: "choice",
        options: ["IT", "People"],
        required: true,
      },
      { key: "point", label: "Point", type: "text", required: false },
      {
        key: "supplier",
        label: "Supplier",
        type: "link",
        required: false,
        many: true,
        names: "typed",
      },
      {
        key: "days",
        label: "Days",
        type: "number",
        unit: "days",
        required: true,
      },
      { key: "notes", label: "Notes", type: "text", required: false },
      {
        key: "status",
        label: "Status",
        type: "choice",
        options: ["New", "Done"],
        required: false,
      },
    ],
  );
});

test("worked-out and missing columns are refused, and names only fit a link", () => {
  const form = {
    questions: ["gone", "rate", "sum", "price", "point"],
    names: { point: "fixed" },
  };
  assert.deepEqual(
    formTableProblems(form, TABLE).map((p) => `${p.code}@${p.path}`),
    [
      "unknown-column@questions[0]",
      "worked-out@questions[1]",
      "worked-out@questions[2]",
      "worked-out@questions[3]",
      "names-not-link@names.point",
    ],
  );
  assert.deepEqual(questionsOf(form, TABLE), [
    { key: "point", label: "Point", type: "text", required: true },
  ]);
  const { askable, refused } = askableColumns(TABLE);
  assert.deepEqual(
    askable.map((c) => c.key),
    ["point", "area", "supplier", "days", "notes", "status"],
  );
  assert.deepEqual(
    refused.map((c) => `${c.key}:${c.code}`),
    ["rate:worked-out", "sum:worked-out", "price:worked-out"],
  );
});

test("a link without a names rule stays open for the person who publishes", () => {
  const [question] = questionsOf({ questions: ["supplier"] }, TABLE);
  assert.equal("names" in question, false);
});

test("a status nobody was asked starts with its first choice", () => {
  const lists = { status: { options: ["New", "Done"] } };
  assert.deepEqual(startingCells({ questions: ["point"] }, TABLE, lists), {
    status: "New",
  });
  assert.deepEqual(startingCells({ questions: ["status"] }, TABLE, lists), {});
  const text = { columns: [{ key: "status", label: "Status", type: "text" }] };
  assert.deepEqual(startingCells({ questions: ["a"] }, text), {});
});

test("a form is open through its closing day unless its owner closed it", () => {
  const form = { closes: "2027-01-31" };
  assert.equal(isFormOpen(form, "2027-01-30"), true);
  assert.equal(isFormOpen(form, "2027-01-31"), true);
  assert.equal(isFormOpen(form, "2027-02-01"), false);
  assert.equal(isFormOpen({}, "2099-01-01"), true);
  assert.equal(isFormOpen(form, "2027-01-01", { closed: true }), false);
  assert.throws(() => isFormOpen(form, "2027-02-30"), TypeError);
});

test("totals of hidden names wait for five answers or for closing", () => {
  const hidden = { after: "totals", hideNames: true };
  assert.equal(showsTotals(hidden, { answers: 4, open: true }), false);
  assert.equal(showsTotals(hidden, { answers: 5, open: true }), true);
  assert.equal(showsTotals(hidden, { answers: 1, open: false }), true);
  assert.equal(
    showsTotals({ after: "totals" }, { answers: 1, open: true }),
    true,
  );
  assert.equal(showsTotals({}, { answers: 9, open: false }), false);
  assert.equal(
    showsTotals({ after: "own", hideNames: true }, { answers: 9, open: true }),
    false,
  );
});

test("a change touches only its own lines", () => {
  const { yaml, problems } = changeForm(FORM, {
    title: "What worries you?",
    questions: ["area", "point"],
    after: "totals",
    closes: null,
  });
  assert.deepEqual(problems, []);
  assert.equal(
    yaml,
    FORM.replace("Report an open point", "What worries you?")
      .replace("[point, area, supplier]", "[area, point]")
      .replace(/names:.*\n/, "")
      .replace("after: own ", "after: totals ")
      .replace(/closes:.*\n/, ""),
  );
});

test("comments between questions, quotes and Windows line ends stay", () => {
  const text =
    '# Ours\nform: 1\ntitle: "T" # shown big\ntable: ws/<t>\nquestions: # in order\n- a # first\n# the area\n- b\n- c\n# end\n';
  const change = { title: "U", questions: ["b", "a", "d"], intro: "x: y\nz" };
  const { yaml } = changeForm(text, change);
  for (const kept of [
    "# Ours\n",
    'title: "U" # shown big\n',
    "# in order",
    "- a # first\n",
    "# the area\n",
    "# end\n",
  ])
    assert.ok(yaml.includes(kept), `${kept} in\n${yaml}`);
  assert.deepEqual(parseFormSource(yaml).form, {
    form: 1,
    table: "ws/<t>",
    ...change,
  });
  const windows = changeForm(text.replaceAll("\n", "\r\n"), change).yaml;
  assert.equal(windows, yaml.replaceAll("\n", "\r\n"));
});

test("sources written in other ways are changed too", () => {
  const change = { title: "U", intro: "two\nlines", names: { b: "typed" } };
  for (const text of [
    "{ form: 1, title: T, table: ws/<t>, questions: [a, b] }",
    base("intro: one # said\n...\n"),
    base("intro: |\n  a\n  b\n# end\nnames:\n  a: fixed # as of today"),
    base("intro: >-\n  a\n  b"),
  ]) {
    const { yaml, problems } = changeForm(text, change);
    assert.deepEqual(problems, []);
    const { form } = parseFormSource(yaml);
    assert.equal(form.title, "U");
    assert.equal(form.intro, "two\nlines");
    assert.deepEqual(form.names, { b: "typed" });
    if (text.includes("# said")) assert.match(yaml, /# said/);
    if (text.includes("# end")) assert.match(yaml, /# end/);
  }
});

test("a refused change gives the text back as it was", () => {
  for (const set of [
    { questions: [] },
    { closes: "2027-02-30" },
    { required: ["elsewhere"] },
    { title: null },
    { colour: "red" },
  ]) {
    const { yaml, problems } = changeForm(FORM, set);
    assert.equal(yaml, FORM);
    assert.ok(problems.length > 0, JSON.stringify(set));
  }
  assert.equal(changeForm(FORM, { after: "own" }).yaml, FORM);
  assert.equal(changeForm("{ open", { title: "U" }).yaml, "{ open");
});

test("a __proto__ key in a change is refused as an unknown key", () => {
  for (const set of [
    '{ "__proto__": { "title": "U" } }',
    '{ "__proto__": "x", "title": "U" }',
  ]) {
    const { yaml, problems } = changeForm(FORM, JSON.parse(set));
    assert.equal(yaml, FORM);
    assert.deepEqual(
      problems.map(({ code, path }) => [code, path]),
      [["unknown-prop", "__proto__"]],
    );
  }
});

test("a change can repair a source that has a problem", () => {
  const broken = base("closes: 2027-02-30 # soon\n");
  const { yaml, problems } = changeForm(broken, { closes: "2027-02-28" });
  assert.deepEqual(problems, []);
  assert.equal(yaml, broken.replace("02-30", "02-28"));
});
