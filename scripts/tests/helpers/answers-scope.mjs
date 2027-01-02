/**
 * DG-590: the scope of a store's private form answers (server/managed/table-answer-scope.mjs), for
 * a test that calls the row store itself: as the services make it for somebody who reads the
 * table's draft. `db` must be the object the call gets.
 */
import {
  answersFor,
  openedAsDraft,
} from "../../../server/managed/table-answer-scope.mjs";

export function answersIn(db, storeId) {
  const d = { id: "the table of this store" };
  return answersFor(
    db,
    { d, draft: openedAsDraft(db, d) },
    { id: storeId, kind: "table", documentId: d.id },
  );
}
