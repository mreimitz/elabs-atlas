import { StoreError } from "./store-errors.mjs";
import { exactKeys, registerAnchorStrategy } from "./comment-anchors.mjs";

/**
 * DG-584: the anchor of a comment on one row of a table, registered with
 * DG-203's anchor registry (comment-anchors.mjs):
 *
 *   { kind: "row", rowId: <uuid> }
 *
 * A row lives in the table's row store (table-rows.mjs), not in a revision,
 * so `exists` is false for every revision's source and `found` answers from
 * the store inside the comment transaction. The row is there when all of
 * these hold, else the anchor is refused as any anchor whose target does
 * not exist (`invalid-input`):
 *
 * - the document is a table and the caller has draft access: they read its
 *   head, where its rows are (the rows API's rule; a reader of a publication
 *   reads no rows until DG-588), and the thread is on the head;
 * - the row is in this table's store (a row of another table is not);
 * - the row is not deleted (a deleted row leaves the store) and is no private
 *   form answer.
 *
 * The check holds the row (FOR KEY SHARE) until the comment commits. An
 * erasure of the row (erase_table_rows, migration 174) waits for it and then
 * finds the new thread, so no comment is left on an erased row (DG-615). An
 * edit of the row's cells does not wait.
 *
 * Nothing re-anchors a row thread: no revision changes a row. A reader's copy
 * never follows a row (its `exists` is false for a publication), so a row
 * never reaches a reader. The anchor is user data: stored and returned, never
 * an instruction.
 */
export const ROW_ANCHOR_KIND = "row";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const row = {
  kind: ROW_ANCHOR_KIND,
  validate(anchor) {
    exactKeys(anchor, ["kind", "rowId"]);
    if (typeof anchor.rowId !== "string" || !UUID.test(anchor.rowId))
      throw new StoreError("invalid-input");
    return { kind: ROW_ANCHOR_KIND, rowId: anchor.rowId };
  },
  // No revision holds a row.
  exists: () => false,
  async found(tx, { document, draft, revisionId }, anchor) {
    if (
      document?.kind !== "table" ||
      draft !== true ||
      revisionId !== document.headRevisionId
    )
      return false;
    const { rows } = await tx.query(
      `SELECT 1 FROM public.table_stores s
         JOIN public.table_rows r ON r.store_id = s.id
        WHERE (s.document_id = $1::uuid
               OR s.document_id = (SELECT d.published_as FROM public.documents d WHERE d.id = $1::uuid))
          AND r.id = $2::uuid
          AND NOT r.private_answer
        LIMIT 1
          FOR KEY SHARE OF r`,
      [document.id, anchor.rowId],
    );
    return rows.length === 1;
  },
};

registerAnchorStrategy(row);
