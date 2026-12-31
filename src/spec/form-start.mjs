/**
 * DG-590: what a new form can start from. A start with questions of its own makes two sources, the
 * form and the table its answers go to, named "<form>, answers"; the form names that table by the
 * placeholder `ANSWERS_REF` until the server knows its id and fills it in with `formAt`. A form for
 * a table that exists makes one source. Pure: the Create window and the `form` tool read the same.
 */
import { Document, isSeq } from "yaml";
import { FORM_KEYS, askableColumns, changeForm } from "./form-source.mjs";
import { TABLE_LIMITS } from "./table-schema.mjs";
import { newTableText } from "./table-templates.mjs";

/** The table of a form that is not made yet. */
export const ANSWERS_REF = "ws/<answers>";
const ANSWERS = ", answers";

const col = (key, label, type, width, more = {}) => ({
  key,
  label,
  type,
  ...more,
  width,
});
const grid = (name) => ({ id: "all", name, kind: "grid" });
const board = (name, group) => ({ id: "board", name, kind: "board", group });

function start({ id, name, line, intro, after = "own", hides = [], ...table }) {
  return Object.freeze({
    id,
    name,
    line,
    intro: intro ?? null,
    after,
    /** The columns the form asks; the others are the owner's. */
    questions: Object.freeze(
      table.columns.map(({ key }) => key).filter((key) => !hides.includes(key)),
    ),
    table: Object.freeze(table),
  });
}

export const FORM_STARTS = Object.freeze([
  start({
    id: "blank",
    name: "Blank form",
    line: "Your own questions",
    one: "answer",
    columns: [
      col("name", "Question", "text", 280),
      col("pick", "Choice", "choice", 140, { options: ["Yes", "No"] }),
      col("more", "Anything else", "text", 280),
    ],
    views: [grid("Answers")],
  }),
  start({
    id: "poll",
    name: "Poll",
    line: "One question, everyone sees the totals",
    after: "totals",
    one: "vote",
    columns: [
      col("pick", "Which day suits you?", "choice", 200, {
        options: ["Tuesday", "Wednesday", "Thursday"],
      }),
    ],
    views: [grid("Answers"), board("By choice", "pick")],
  }),
  start({
    id: "feedback",
    name: "Feedback",
    line: "How was it, what to change",
    intro: "Two minutes are enough.",
    one: "answer",
    columns: [
      col("good", "What worked well?", "text", 280),
      col("rate", "How useful was it?", "choice", 160, {
        options: ["Very", "Somewhat", "Not at all"],
      }),
      col("change", "What should change?", "text", 280),
    ],
    views: [grid("Answers")],
  }),
  start({
    id: "request",
    name: "Request",
    line: "Someone needs something from you",
    intro: "You hear from us within two days.",
    hides: ["status", "owner"],
    one: "request",
    columns: [
      col("name", "What do you need?", "text", 300),
      col("why", "What is it for?", "text", 260),
      col("due", "By when?", "date", 120),
      col("urgent", "How urgent is it?", "choice", 150, {
        options: ["Can wait", "This month", "This week"],
      }),
      col("status", "Status", "choice", 120, {
        options: ["New", "Accepted", "Done", "Declined"],
      }),
      col("owner", "Handled by", "person", 150),
    ],
    views: [grid("All requests"), board("By status", "status")],
  }),
]);

/** The words of the start that needs no new table. */
export const FOR_A_TABLE = Object.freeze({
  id: "table",
  name: "For a table you have",
});

export const formStart = (id) =>
  FORM_STARTS.find((each) => each.id === id) ?? null;

/** The text of a new form, its keys in the format's order. */
function newFormText(values) {
  const given = { form: 1, once: true, ...values };
  const doc = new Document(
    Object.fromEntries(
      FORM_KEYS.filter((key) => (given[key] ?? null) !== null).map((key) => [
        key,
        given[key],
      ]),
    ),
  );
  for (const { value } of doc.contents.items)
    if (isSeq(value)) value.flow = true;
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

const named = (name, otherwise) => String(name ?? "").trim() || otherwise;
/** What is wrong with a form's name, in words, or "". */
const nameError = (title) =>
  title.length > TABLE_LIMITS.label
    ? `The name has ${title.length} characters; a form's name has at most ${TABLE_LIMITS.label}.`
    : "";

/**
 * The two sources of a new form from a start: `{ form, table, error }`, or null for no such start.
 * The form's table is `ANSWERS_REF`. Without a name the form is called as its start; with a name
 * that is too long both sources are null and `error` says so.
 */
export function newForm(id, name) {
  const from = formStart(id);
  if (!from) return null;
  const title = named(name, from.name);
  const error = nameError(title);
  if (error) return { form: null, table: null, error };
  const [first] = from.questions;
  return {
    form: newFormText({
      title,
      intro: from.intro,
      table: ANSWERS_REF,
      questions: from.questions,
      required: [first],
      after: from.after,
    }),
    table: newTableText({
      title: title.slice(0, TABLE_LIMITS.label - ANSWERS.length) + ANSWERS,
      ...from.table,
    }),
    error: "",
  };
}

/** A new form's text pointing at its stored table: `{ yaml, problems }`. */
export const formAt = (yaml, tableId) =>
  changeForm(yaml, { table: `ws/${tableId}` });

/**
 * A form for a table that exists (`source` its plain data, `id` its id): `{ form, error }`. It asks
 * every column a person can fill in. How names from another table are offered stays open: that is
 * asked when the form is published, with nothing preselected.
 */
export function formForTable(source, { id, name }) {
  const questions = askableColumns(source)
    .askable.map(({ key }) => key)
    .slice(0, TABLE_LIMITS.questions);
  if (!questions.length)
    return {
      form: null,
      error: "This table has no column a person can fill in.",
    };
  const title = named(
    name,
    `New ${source.one ?? "row"}`.slice(0, TABLE_LIMITS.label),
  );
  const error = nameError(title);
  if (error) return { form: null, error };
  return {
    form: newFormText({
      title,
      table: `ws/${id}`,
      questions,
      required: [questions[0]],
      after: "own",
    }),
    error: "",
  };
}
