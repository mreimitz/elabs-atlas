/**
 * DG-590: the one check of a form's source on the server. Every way a form's text is stored goes
 * through it: `repositories/content.mjs` `insertRevision` asks it for each revision of a form,
 * whichever service writes it, and `content-compatibility.mjs` `inspectContent` answers its
 * problems before that. The only writer without it is the restore of a whole history
 * (`repositories/restore-history.mjs`), which stores what was there; such a form can be neither
 * published nor answered (`formPublishProblems`, published-forms.mjs).
 *
 * Until DG-590's hidden names are built (590-B2), no form may hide who answered: it would promise
 * what nothing keeps yet.
 */
import { assetKind } from "./asset-kinds.mjs";
import { StoreError } from "./store-errors.mjs";
import { whiteboardProblem } from "./whiteboard-ids.mjs";
import {
  formSettings,
  formTableProblems,
  parseFormSource,
  questionsOf,
} from "../../src/spec/form-source.mjs";

const HIDDEN_NAMES = Object.freeze({
  code: "hidden-names-unavailable",
  path: "hideNames",
  message:
    "A form that hides who answered is not available yet. Leave hideNames out, or set it to false.",
});

const NO_TABLE = Object.freeze({
  code: "no-table",
  path: "table",
  message:
    "Name the table that takes the answers by its id, for example ws/ and the id in the table's address.",
});
/**
 * One sentence for a table that is not there, is no table, or that the author may not read and
 * change: which of them it is stays untold.
 */
const TABLE_REFUSED = Object.freeze({
  code: "table-not-yours",
  path: "table",
  message:
    "The table this form names was not found, or you may not change it. A form needs a table you can change.",
});
const NOT_PUBLISHED_YET = Object.freeze({
  code: "form-publishing-unavailable",
  path: "",
  message: "A form cannot be published yet.",
});

/** Whether the source `form` (`parseFormSource(...).form`) may be stored and answered: see above. */
export const hidesNames = (form) => formSettings(form).hideNames === true;

/** `{ form, problems: [{code, path, message}] }` of a form's text; `form` null with any problem. */
export function checkFormSource(text) {
  const { form, problems } = parseFormSource(text);
  const found = problems.map(({ code, path, message }) => ({
    code,
    path: path ?? "",
    message,
  }));
  if (form && hidesNames(form)) found.push({ ...HIDDEN_NAMES });
  if (form && formTableId(form) === null) found.push({ ...NO_TABLE });
  return { form: found.length ? null : form, problems: found };
}

/** `invalid-content` naming `problems`, each with its place first, as a refused save does. */
function refusedForm(problems) {
  const error = new StoreError("invalid-content");
  error.storyProblems = problems.map(whiteboardProblem);
  return error;
}

/** Refuses the text of a form that `checkFormSource` does not take; any other kind passes. */
export function refuseFormSource(kind, text) {
  if (assetKind(kind)?.format !== "form") return;
  const { problems } = checkFormSource(text);
  if (problems.length) throw refusedForm(problems);
}

/**
 * The refusal of a revision of a form whose writer did not prove the right to its table
 * (`provenFormTable`): `insertRevision` compares the table in the text with the one proved, so a
 * way in that forgets the check stores nothing.
 */
export function refuseUnprovenTable(kind, text, provenTableId) {
  if (assetKind(kind)?.format !== "form") return;
  const { form } = checkFormSource(text);
  if (!form || formTableId(form) !== provenTableId)
    throw refusedForm([TABLE_REFUSED]);
}

/**
 * Proves that the person who stores the form `text` may read and change the table it names, now,
 * in `tx`, and answers `{ formTableId }` for the revision to write; `{}` for any other kind. A
 * grant on the form alone never lets anybody point it at another table. `load` is the source
 * selection's (content-services.mjs), which decides an action over facts of this transaction.
 */
export async function provenFormTable(load, tx, { actor, state, kind, text }) {
  if (assetKind(kind)?.format !== "form") return {};
  const { form, problems } = checkFormSource(text);
  if (!form) throw refusedForm(problems);
  const id = formTableId(form);
  try {
    for (const action of ["document.read", "document.write"]) {
      const facts = await load(tx, actor, state, action, {
        kind: "document",
        id,
      });
      if (assetKind(facts.documents[id]?.kind)?.format !== "table")
        throw new StoreError("not-found");
    }
  } catch (error) {
    if (
      error instanceof StoreError &&
      ["not-found", "forbidden"].includes(error.code)
    )
      throw refusedForm([TABLE_REFUSED]);
    throw error;
  }
  return { formTableId: id };
}

/** The table a form names, for a writer that decides nothing for a person (an operator's restore). */
export const formTableIn = (kind, text) =>
  assetKind(kind)?.format === "form"
    ? { formTableId: formTableId(checkFormSource(text).form) }
    : {};

const NAMES_SETTLED = Object.freeze({
  code: "names-settled",
  path: "hideNames",
  message:
    "People have answered this form. Whether it hides who answered can no longer change.",
});

/**
 * Refuses a save that changes whether the form `document` hides who answered once anybody has
 * answered it, an answer deleted since included. `before` is read leniently: a restored history
 * may hold a text no save takes any more.
 */
export async function refuseNamesChange(tx, { document, before, text }) {
  const was = parseFormSource(before).form;
  const is = parseFormSource(text).form;
  if (!was || !is || hidesNames(was) === hidesNames(is)) return;
  const { rows } = await tx.query(
    "SELECT EXISTS (SELECT 1 FROM form_answers WHERE form_id = ANY($1::uuid[])) AS answered",
    [[document.id, document.publishedAs].filter(Boolean)],
  );
  if (rows[0].answered) throw refusedForm([NAMES_SETTLED]);
}

/** 590-C publishes a form with its stored questions; until then no proposal takes one. */
export function refuseFormPublishing(kind) {
  if (assetKind(kind)?.format === "form")
    throw refusedForm([NOT_PUBLISHED_YET]);
}

/**
 * The document id of the table a form names, or null: `table` is `ws/<document id>`, or the
 * placeholder of a source that is not stored yet (`ws/<answers>`), which names no document.
 */
export function formTableId(form) {
  const id = /^ws\/([0-9a-f-]{36})$/.exec(form?.table ?? "")?.[1];
  return id ?? null;
}

/**
 * What keeps the form `text` from being published against `table` (its definition as plain data)
 * and the shared choices `lists`: nothing when empty. 590-C asks it before it writes a row of
 * `published_forms`; a stored form that hides names is refused here too.
 */
export function formPublishProblems(text, table, lists = {}) {
  const { form, problems } = checkFormSource(text);
  if (!form) return problems;
  const found = formTableProblems(form, table).map(
    ({ code, path, message }) => ({ code, path, message }),
  );
  if (!found.length && questionsOf(form, table, lists).length === 0)
    found.push({
      code: "no-question",
      path: "questions",
      message: "A form asks at least one question before it is published.",
    });
  return found;
}
