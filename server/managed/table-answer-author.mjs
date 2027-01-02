import { StoreError } from "./store-errors.mjs";
import { draftAccess, effectiveDocumentAccess } from "./policy.mjs";

/**
 * DG-590 (590-B2): who a row, a change or a clash names, for one reader.
 *
 * A form that hides names stands in the log and in its rows where a person
 * would: its own id, never the person's (`addRows` in table-rows.mjs; who it
 * was is only in `form_answers`, which nothing here reads). So an id is a
 * person only when it is a person of this workspace. Every other id is an
 * answer whose name is not shown, and is never sent: the answer says through
 * which form, `{ form: { id, name } }`, and `{ form: null }` for somebody who
 * may not open that form, or when it is gone or in the Trash.
 *
 * Somebody who changes such an answer in the table is named like anybody who
 * changes a row.
 */

/** What a form refuses this reader with: its name is left out, the same for all. */
const CLOSED = ["not-found", "forbidden", "unavailable", "capacity-exceeded"];

/** The forms `ids` this person may open: `Map<id, { id, name }>`. */
export async function openForms(tx, { c, actor, state }, ids) {
  const out = new Map();
  for (const id of new Set(ids)) {
    const resource = { kind: "document", id };
    try {
      const facts = await c.load(tx, actor, state, "document.read", resource);
      const d = facts.documents?.[id];
      if (d?.kind !== "form") continue;
      c.decide(facts, actor, state.now, "document.read", {
        ...resource,
        revisionId: d.headRevisionId,
      });
      const access = effectiveDocumentAccess({
        facts,
        actor,
        now: state.now,
        documentId: id,
      });
      if (draftAccess(access, d, actor.id) !== null)
        out.set(id, { id, name: d.title });
    } catch (error) {
      if (!(error instanceof StoreError) || !CLOSED.includes(error.code))
        throw error;
    }
  }
  return out;
}

/**
 * Whom each of `ids` is, for this reader: `Map<id, { person: { id,
 * displayName } } | { form: { id, name }|null }>`.
 */
export async function authorsFor(tx, { c, tenantId, actor, state }, ids) {
  const wanted = [...new Set(ids.filter((id) => typeof id === "string"))];
  if (!wanted.length) return new Map();
  const people = new Map(
    (await tx.comments.peopleNames({ tenantId, ids: wanted })).map((one) => [
      one.id,
      one,
    ]),
  );
  const forms = await openForms(
    tx,
    { c, actor, state },
    wanted.filter((id) => !people.has(id)),
  );
  return new Map(
    wanted.map((id) => {
      const person = people.get(id);
      return [
        id,
        person
          ? { person: { id, displayName: person.displayName } }
          : { form: forms.get(id) ?? null },
      ];
    }),
  );
}

/**
 * The author `id` of a change or a clash as it is answered: `{ actor }` for a
 * person, `{ actor: null, through: { form } }` for an answer whose name is not
 * shown. `authors` is what `authorsFor` answered; an id it does not know is
 * never sent.
 */
export function actorPart(authors, id) {
  const found = authors.get(id);
  return found?.person
    ? { actor: id }
    : { actor: null, through: { form: found?.form ?? null } };
}

/**
 * Rows as `readPage` answers them with the answers' scope, each `answer` as a
 * person reads it: `{ form: { id, name }|null, by: { id, displayName }|null,
 * at }`, `by` null where the form does not show names. Without an answer
 * among them nothing is read.
 */
export async function withAnswers(tx, reader, rows) {
  const answers = rows.flatMap((row) => (row.answer ? [row.answer] : []));
  if (!answers.length) return rows;
  const forms = await openForms(
    tx,
    reader,
    answers.map(({ formId }) => formId),
  );
  const people = await authorsFor(
    tx,
    reader,
    answers.flatMap(({ by }) => (by ? [by] : [])),
  );
  return rows.map(({ answer, ...row }) =>
    answer
      ? {
          ...row,
          answer: {
            form: forms.get(answer.formId) ?? null,
            by: people.get(answer.by)?.person ?? null,
            at: new Date(answer.at).toISOString(),
          },
        }
      : row,
  );
}
