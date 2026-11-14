// One module graph for the reader marks tests (DG-143 step 6).
export { parseDocumentVisit } from "../../../src/managed/guards";
export {
  READER_MARKS_LABELS,
  changeAction,
  changeLine,
  changedPartIds,
  pageVisit,
  pageVisitKey,
  visitSource,
  whatChangedRows,
} from "../../../src/managed/reader-marks";
export {
  createReaderVisits,
  resetSharedReaderVisits,
  UpdatedMarker,
  WhatChanged,
  WhatChangedNotice,
} from "../../../src/managed/reader-marks-view";
export { createManagedClient } from "../../../src/managed/client";
