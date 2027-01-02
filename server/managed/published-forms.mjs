/**
 * DG-590: the one reader of `published_forms` (migration 184): a form as it was
 * sent out, which is all an answer is checked against and all a respondent is
 * shown. 590-C writes it; nothing does before.
 */
const plain = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Whether a stored form may be answered and its answers read: only one of the
 * shape it is written in. Whether it hides who answered must be a plain yes or
 * no: what the people who answer are told rests on it, so nothing is guessed.
 */
const answerable = ({ form, questions, fixed_names: names }) =>
  plain(form) &&
  (form.hideNames === undefined || typeof form.hideNames === "boolean") &&
  Array.isArray(questions) &&
  questions.every((q) => plain(q) && typeof q.key === "string") &&
  plain(names);

/**
 * The form `formId` as published: `{ formId, publicationId, tableId, form,
 * questions, fixedNames, closed }`, or null for one that was never published,
 * lies in the Trash, or is no form. It decides no right:
 * `publicationId` is the evidence `form.answer` is decided on (policy.mjs).
 */
export async function publishedForm(tx, { formId, tenantId }) {
  const { rows } = await tx.query(
    `SELECT p.form_id, p.publication_id, p.table_id, p.form, p.questions, p.fixed_names, p.closed
       FROM published_forms p JOIN documents d ON d.id=p.form_id JOIN subjects u ON u.id=d.owner_id
      WHERE p.form_id=$1::uuid AND d.kind='form' AND d.deleted_at IS NULL AND u.tenant_id=$2::uuid`,
    [formId, tenantId],
  );
  const row = rows[0];
  if (!row || !answerable(row)) return null;
  return {
    formId: row.form_id,
    publicationId: row.publication_id,
    tableId: row.table_id,
    form: row.form,
    questions: row.questions,
    fixedNames: row.fixed_names,
    closed: row.closed,
  };
}
