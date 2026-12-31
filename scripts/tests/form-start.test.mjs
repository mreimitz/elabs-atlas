/** DG-590 (unit): what a new form can start from (src/spec/form-start.mjs). */
import assert from "node:assert/strict";
import test from "node:test";
import {
  ANSWERS_REF,
  FORM_STARTS,
  FOR_A_TABLE,
  formAt,
  formForTable,
  newForm,
} from "../../src/spec/form-start.mjs";
import {
  formTableProblems,
  parseFormSource,
  questionsOf,
  startingCells,
} from "../../src/spec/form-source.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";

const ID = "11111111-1111-4111-8111-111111111111";
const made = (id, name) => {
  const { form: yaml, table } = newForm(id, name);
  const { form, problems } = parseFormSource(yaml);
  const { source, diagnostics } = loadTable(table);
  assert.deepEqual([...problems, ...diagnostics], [], id);
  return { yaml, form, table: source };
};

test("the starts are the four the item names, and one for a table you have", () => {
  assert.deepEqual(
    FORM_STARTS.map(({ id, name }) => [id, name]),
    [
      ["blank", "Blank form"],
      ["poll", "Poll"],
      ["feedback", "Feedback"],
      ["request", "Request"],
    ],
  );
  assert.equal(FOR_A_TABLE.name, "For a table you have");
  assert.equal(newForm("survey", "X"), null);
});

test("every start makes a sound form and its table, which fit each other", () => {
  for (const { id, name } of FORM_STARTS) {
    const { form, table } = made(id, "  Team lunch ");
    assert.equal(form.title, "Team lunch");
    assert.equal(table.title, "Team lunch, answers");
    assert.equal(form.table, ANSWERS_REF);
    assert.deepEqual(formTableProblems(form, table), []);
    assert.deepEqual(form.required, [form.questions[0]]);
    assert.equal(made(id, " ").form.title, name);
    // The longest name still leaves room for the table's.
    assert.match(made(id, "x".repeat(200)).table.title, /^x+, answers$/);
  }
});

test("a poll asks one choice and shows the totals", () => {
  const { form, table } = made("poll", "Lunch");
  assert.equal(form.after, "totals");
  assert.equal(form.once, true);
  assert.deepEqual(
    questionsOf(form, table).map(({ type, required }) => [type, required]),
    [["choice", true]],
  );
});

test("a request does not ask Status and Handled by, which its table has", () => {
  const { form, table } = made("request", "Ask the data team");
  const asked = questionsOf(form, table).map(({ label }) => label);
  assert.deepEqual(asked, [
    "What do you need?",
    "What is it for?",
    "By when?",
    "How urgent is it?",
  ]);
  assert.deepEqual(
    table.columns.map(({ label }) => label).filter((l) => !asked.includes(l)),
    ["Status", "Handled by"],
  );
  assert.deepEqual(startingCells(form, table), { status: "New" });
});

test("the stored table takes the placeholder's place", () => {
  const { yaml } = made("poll", "Lunch");
  const at = formAt(yaml, ID);
  assert.deepEqual(at.problems, []);
  assert.equal(at.yaml, yaml.replace(ANSWERS_REF, `ws/${ID}`));
  const refused = formAt(yaml, "not an id");
  assert.equal(refused.yaml, yaml);
  assert.equal(refused.problems[0].code, "bad-value");
});

test("a form for a table you have asks what a person can fill in", () => {
  const columns = [
    { key: "price", label: "Price", type: "formula", formula: "1" },
    { key: "name", label: "Name", type: "text" },
    { key: "of", label: "Company", type: "link", table: "ws/<c>" },
  ];
  const source = { one: "supplier", columns };
  const { form } = parseFormSource(formForTable(source, { id: ID }).form);
  assert.equal(form.title, "New supplier");
  assert.equal(form.table, `ws/${ID}`);
  assert.deepEqual(form.questions, ["name", "of"]);
  assert.deepEqual(form.required, ["name"]);
  assert.equal(form.names, undefined, "nothing is preselected");
  const named = formForTable(source, { id: ID, name: "Propose a supplier" });
  assert.equal(parseFormSource(named.form).form.title, "Propose a supplier");
});

test("a name that is too long is refused in words, never cut", () => {
  const source = { columns: [{ key: "a", label: "A", type: "text" }] };
  const makers = [
    (name) => newForm("poll", name),
    (name) => formForTable(source, { id: ID, name }),
  ];
  for (const make of makers) {
    const longest = make(` ${"x".repeat(200)} `);
    assert.equal(longest.error, "");
    assert.equal(
      parseFormSource(longest.form).form.title,
      "x".repeat(200),
      "spaces around a name do not count",
    );
    const { form, table, error } = make("x".repeat(201));
    assert.equal(form, null);
    assert.equal(table ?? null, null);
    assert.equal(
      error,
      "The name has 201 characters; a form's name has at most 200.",
    );
  }
});

test("a table with nothing to fill in, or very many columns", () => {
  const nothing = formForTable(
    { columns: [{ key: "a", label: "A", type: "formula" }] },
    { id: ID },
  );
  assert.equal(nothing.form, null);
  assert.match(nothing.error, /no column/);
  const columns = Array.from({ length: 150 }, (_, i) => ({
    key: `c${i}`,
    label: `C${i}`,
    type: "text",
  }));
  const { form, problems } = parseFormSource(
    formForTable({ one: "row", columns }, { id: ID }).form,
  );
  assert.deepEqual(problems, []);
  assert.equal(form.questions.length, 100);
});
