/**
 * DG-585: every word the table page shows, in one place. The words are the prototype's (RS-45).
 * Never "relation", "lookup", "rollup" or "field" in anything a person reads.
 */
import { TRASH_COPY } from "../../shell/copy";
import { MAP_WORDS } from "../../spec/table-start.mjs";

/** After a pasted set of rows was refused part way: how many were added before that. */
export const rowsAddedBeforeRefusal = (count: number) =>
  count === 1
    ? "1 row was added before the rest was refused."
    : `${count} rows were added before the rest was refused.`;

export const TABLE_LABELS = Object.freeze({
  /** The empty table. */
  empty: "No rows yet. Type below, or paste from a spreadsheet.",
  /** The phone's list of rows: its name, and the words when no row is shown. */
  rowList: "Rows",
  listEmpty: "No rows to show.",
  saving: "Saving",
  saved: "Saved",
  viewsLabel: "Views",
  toolsLabel: "Table tools",
  loadFailed: "The table could not be loaded.",
  retry: "Try again",
  loadingMore: "Loading more rows",
  /** Said when a write is refused because the browser is offline; the typed value stays. */
  offline:
    "You are offline. Your change was not saved, and what you typed is kept.",
  untitled: "Untitled table",
  undo: "Undo",
  undone: "Undone",
  redone: "Done again",
  nothingToUndo: "Nothing to undo",
  nothingToRedo: "Nothing to redo",
  newRowPlaceholder: "New row",
  newRowLabel: "New row",
  rowsTicked: "ticked",
  clearTicks: "Clear ticks",
  setForTicked: "Set for ticked rows",
  /** The ticked-row bar: a copy of each ticked row, right below it. */
  duplicateTicked: "Duplicate",
  valueLabel: "Value",
  columnLabel: "Column",
  loadMoreFailed: "More rows could not be loaded.",
  rowGone: "This row was removed by someone else.",
  markedValue: "Does not fit",
  rowsLoadedSoFar: "rows so far",
  /** The tools bar (the prototype's words). */
  find: "Find",
  findPlaceholder: "Find in this table",
  filter: "Filter",
  sort: "Sort",
  group: "Group",
  showColumns: "Show columns",
  rowHeight: "Row height",
  /** The one look control of the bar: its popover holds Sort, Group, Show columns and Row height. */
  viewOptions: "View options",
  backToOptions: "Back to View options",
  removeFilter: "Remove filter",
  turnAround: "Turn around",
  removeSorting: "Remove sorting",
  removeGrouping: "Remove grouping",
  addCondition: "Condition",
  conditionLabel: "Condition",
  onlyYou: "Only you see this",
  backToSaved: "Back to the saved view",
  /** V1: the person's filter, sort, group or hidden columns become the view's, for everyone. */
  saveForEveryone: "Save for everyone",
  /** L27: a row the person worked in no longer matches the view's conditions, or Find. */
  movedOutOfView: (view: string) => `Moved out of “${view}”`,
  movedOutOfSearch: "Moved out of this search",
  /** Drops the person's conditions and Find, so the row shows again. */
  showMoved: "Show",
  loadMore: "Load more",
  cannotSort: "Too large to sort",
  yes: "Yes",
  no: "No",
  /** The cell pickers (lead call 2026-12-20, the item's log). */
  findChoice: "Find",
  findPerson: "Find a person",
  clear: "Clear",
  searching: "Searching",
  noOneFound: "No one found",
  noMatch: "No match",
  typeToSearch: "Type 2 letters to search",
  tooManySearches: "Too many searches. Try again in a moment.",
  searchUnavailable: "Search is not available right now",
  unknownPerson: "Unknown person",
  /** DG-585 "is me": the person filter's first entry, and its word in a chip ("Owner is me"). */
  me: "Me",
  meDetail: "Whoever is looking",
  meInChip: "me",
});

/** What the picker's status says about its list: "3 choices", "1 person". */
export const choiceCountLabel = (count: number) =>
  count === 1 ? "1 choice" : `${count} choices`;
export const peopleCountLabel = (count: number) =>
  count === 1 ? "1 person" : `${count} people`;

/** What a condition says, per operation (the prototype's words). */
export const CONDITION_WORDS = Object.freeze({
  is: "is",
  isNot: "is not",
  has: "contains",
  above: "is above",
  below: "is below",
  before: "is before",
  after: "is after",
  empty: "is empty",
  notEmpty: "is not empty",
} as const);

/** The row heights: Short, Medium and Tall, in pixels. */
export const ROW_HEIGHT_CHOICES = Object.freeze([
  { height: 24, label: "Short" },
  { height: 28, label: "Medium" },
  { height: 44, label: "Tall" },
] as const);

/** How many columns are hidden, beside Show columns in View options. */
export const hiddenChipLabel = (count: number) => `${count} hidden`;
/** What the Filter button says of itself while conditions narrow the rows. */
export const filterOnLabel = (count: number) =>
  count === 1 ? "1 condition is on" : `${count} conditions are on`;

/**
 * "Only for us" (owner decision 29, the prototype's words): the column menu entry, the header's
 * eye icon and the toast after the change. Such a column is left out of everything made for a
 * customer.
 */
export const INTERNAL_LABELS = Object.freeze({
  mark: "Only for us",
  unmark: "Show to customers again",
  icon: "Only for us",
  iconTitle: "Only for us: left out of everything made for customers",
  summary: (column: string) => `${column}: only for us`,
  summaryOff: (column: string) => `${column}: shown to customers again`,
  failed: "The column could not be changed.",
  changedSince:
    "The table changed since, so nothing was saved. Try again, or open its history.",
  keyRemoved: "Atlas could not add this column. Try again with another name.",
});
/** DG-588: what a header says of a table in Public: not shown there, or fixed on a day. */
export const PUBLIC_MARK_LABELS = Object.freeze({
  leftOut: "Not in Public",
  leftOutTitle: "Not in Public: only you and people of this table see it",
  fixed: (day: string) => `As of ${day}`,
  fixedTitle: (day: string) =>
    `As it was on ${day}, when the table was published`,
});
/** The saved views (DG-585, Views slice): saving a look for everyone, new views, rename, delete. */
export const VIEW_LABELS = Object.freeze({
  savedForEveryone: (view: string) =>
    `\u201c${view}\u201d now looks like this for everyone`,
  saveFailed: "The view could not be saved.",
  /** The table format has no "is not empty" in a saved view. */
  notEmptyNotSaved:
    "\u201cIs not empty\u201d cannot be saved in a view. Take that condition off first.",
  summarySaved: (view: string) => `${view}: look saved for everyone`,
  /** V4: the bare button after the tabs, and its menu. */
  newView: "New view",
  table: "Table",
  board: "Board",
  /** The end of a board's lane: a new row with the lane's value. */
  addCard: "Add",
  addCardTo: (lane: string) => `Add to ${lane}`,
  addCardHint: "Type a name, press Enter",
  boardNeedsColumn: "A board needs a choice or person column.",
  tooManyViews: "A table has at most 50 views.",
  renameView: "Rename this view",
  deleteView: "Delete this view",
  lastView: "The last view cannot be deleted.",
  /** V5: the names a new view starts with (" 2", " 3" when taken). */
  newViewName: "New view",
  newBoardName: "New board",
  /** V6: the tab's name field. */
  viewName: "View name",
  nameEmpty: "A view needs a name.",
  /** V7. */
  deleted: (view: string) => `Deleted the view “${view}”`,
  /** V11: the Group tool on a board. */
  boardColumns: "Board columns",
  /** V9, V10: a board's lanes and cards. */
  lanes: "Board",
  moveHint: "Left and right arrows move the card to the next lane",
  summaryAdded: (view: string) => `${view}: view added`,
  summaryRenamed: (from: string, to: string) => `${from}: renamed to ${to}`,
  summaryDeleted: (view: string) => `${view}: view deleted`,
  summaryRestored: (view: string) => `${view}: view restored`,
});
/** The toast after "Only for us" or "Show to customers again". */
export const internalToast = (column: string, internal: boolean) =>
  internal
    ? `${column} is left out of everything made for customers`
    : `${column} goes to customers again`;
/**
 * DG-585: the column card (add and edit a column) and the questions before a type change or a
 * delete that stops something working. The prototype's words (RS-45).
 */
/** A column menu's own words; Filter and Group are the tools' words. */
export const COLUMN_MENU_LABELS = Object.freeze({
  stopSorting: "Stop sorting",
  stopGrouping: "Stop grouping",
  moveLeft: "Move left",
  moveRight: "Move right",
  hide: "Hide",
});

/** Sorting up and down, in the words of a column's values. */
export function sortWords(type: string): readonly [string, string] {
  if (type === "number") return ["Smallest first", "Largest first"];
  if (type === "date") return ["Earliest first", "Latest first"];
  if (type === "check") return ["No first", "Yes first"];
  // A formula's values may be of any kind.
  if (type === "formula") return ["Sort up", "Sort down"];
  return ["Sort A to Z", "Sort Z to A"];
}

/** DG-586: the colour rules (the prototype's words); a tone is a meaning, never a colour. */
export const COLOUR_LABELS = Object.freeze({
  colour: "Colour",
  title: "Colour rows that need it",
  empty: "For example, rows that are overdue.",
  forEveryone: "Everyone sees the same colours, in every view.",
  when: "When",
  elseWhen: "Else when",
  then: "colour",
  tone: "Colour",
  where: "Where",
  theRow: "the row",
  theCell: "the cell",
  rule: "Rule",
  remove: "Remove rule",
  today: "today",
  week: "in 7 days",
  tones: Object.freeze({
    attention: "Needs attention",
    watch: "Watch",
    good: "Good",
    note: "Note",
  }),
  otherTone: (tone: string) => `Colour ${tone.replace(/^chart-/, "")}`,
  rulesOn: (count: number) =>
    count === 1 ? "1 rule is on" : `${count} rules are on`,
  saved: "Colours saved for everyone",
  summary: "Changed the colour rules",
  summaryBack: "Put the colour rules back",
});

/** DG-586: columns that link to another table, or show and add up what is there. */
export const LINK_LABELS = Object.freeze({
  notIn: (table: string) => `Not in ${table || "the other table"}`,
  /** A published copy keeps no name of a row that is gone. */
  deleted: (name: string) => (name ? `${name}, deleted` : "Deleted row"),
  shownFrom: (column: string, table: string) => `${column} comes from ${table}`,
  addedUpFrom: (column: string, table: string) =>
    `${column} is added up from ${table}`,
  /** The offer to connect a column to the table its words name. */
  connect: "Connect",
  connectTitle: (column: string, table: string) =>
    `Connect ${column} to ${table}?`,
  connectShows: (names: readonly string[]) =>
    names.length === 0
      ? "Each name then opens its row there."
      : `You can then show more about each one, such as ${names.join(" or ")}.`,
  found: (found: number, of: number, table: string) =>
    `${found.toLocaleString("en")} of ${of.toLocaleString("en")} names are in ${table}.`,
  stay: (names: readonly string[], count: number) => {
    const more = count - names.length;
    const all = [
      ...names.map((name) => `“${name}”`),
      ...(more > 0 ? [`${more.toLocaleString("en")} more`] : []),
    ];
    const last = all.pop() ?? "";
    const list = all.length ? `${all.join(", ")} and ${last}` : last;
    return `${list} ${count === 1 ? "stays" : "stay"} as text.`;
  },
  never: "Don't ask again",
  connected: (left: number, table: string) =>
    left === 0
      ? "Connected"
      : `Connected. ${left === 1 ? "1 name is" : `${left.toLocaleString("en")} names are`} not in ${table}`,
  connectSummary: (column: string, table: string) =>
    `Column ${column} connected to ${table}`,
  /** Showing more of the other table's columns. */
  showMore: "Show more…",
  showTitle: (table: string) => `Show from ${table}`,
  showNothing: (table: string) => `${table} has no other columns.`,
  /** The picker of a linked cell. */
  keep: (text: string) => `Keep “${text}”`,
  keepHint: (table: string) => `not in ${table}`,
  clear: "Clear",
  pickHint: "Type to find a row.",
  pickFound: (count: number) =>
    count === 1 ? "1 row" : `${count.toLocaleString("en")} rows`,
  pickNone: "No row matches.",
  pickFailed: "The rows could not be loaded.",
  pickLoading: "Loading…",
  /** Opening the other table's row. */
  open: (name: string) => `Open ${name}`,
  openOne: "Open a row",
  back: "Back",
  gone: "That row cannot be opened.",
  linkedFrom: (table: string, count: number) =>
    `${table} (${count.toLocaleString("en")})`,
  linkedMore: (count: number) => `and ${count.toLocaleString("en")} more`,
  linkedFailed: "The rows that link here could not be loaded.",
  /** The column card. */
  table: "Table",
  tableFind: "Find a table",
  tableMissing: "Choose a table.",
  tableNone: "No table matches.",
  tableFailed: "The tables could not be loaded.",
  /** Before a column of words becomes a linked one. */
  willStay: (count: number, table: string) =>
    count === 1
      ? `1 name is not in ${table}. It stays as text, marked.`
      : `${count.toLocaleString("en")} names are not in ${table}. They stay as text, marked.`,
  many: "Several in one cell",
  manyAbout:
    "Values shown from there become lists. A calculation adds them up with sum().",
  suggested: (table: string) => `, from ${table}`,
  comesFrom: (table: string) => `Comes from ${table}.`,
  addUpMissing: "Choose what to add up.",
  addUpFor: (column: string) => `For each ${column.toLowerCase()},`,
  addUpOf: (table: string) => `of its rows in ${table},`,
  addUpAll: "all of them",
  addUpOnly: (choice: string) => `only ${choice}`,
  addUpHow: "How to add up",
  addUpWhat: "Column to add up",
  addUpWhere: "Which rows",
  addUpFrom: "Table to add up",
  aggregates: Object.freeze({
    sum: "add up",
    count: "count",
    average: "average",
    largest: "largest",
    smallest: "smallest",
  }),
  firstRow: (name: string, value: string) => `First row: ${name}, ${value}`,
});

export const COLUMN_LABELS = Object.freeze({
  edit: "Edit column",
  insert: "Add column after",
  remove: "Delete",
  addTitle: "Add column",
  editTitle: (column: string) => `Edit “${column}”`,
  name: "Name",
  namePlaceholder: "For example: Cost",
  nameTaken: "There is a column with this name already.",
  nameMissing: "Give the column a name.",
  type: "Type",
  choices: "Choices",
  choice: (n: number) => `Choice ${n}`,
  addChoice: "Choice",
  removeChoice: "Remove choice",
  formula: "Formula",
  formulaPlaceholder: "For example: {Days} * {Day rate}",
  firstRow: "First row",
  formulaMissing: "Write the formula.",
  atBottom: "At the bottom",
  totalNone: "Nothing",
  totals: Object.freeze({ sum: "Sum", average: "Average" }),
  calculated: "Its value is worked out from other columns.",
  keepsType: "This column keeps its type; change its name here.",
  cancel: "Cancel",
  add: "Add column",
  done: "Done",
  askTitle: (verb: "Change" | "Delete", column: string) =>
    `${verb} “${column}”?`,
  uses: (count: number) =>
    count === 1
      ? "This uses it and stops working."
      : "These use it and stop working.",
  anyway: (verb: "Change" | "Delete") => `${verb} anyway`,
  blocked: (verb: "Change" | "Delete") =>
    verb === "Delete"
      ? "These would break, so it cannot be deleted. Change them first, or hide the column."
      : "These would break, so its type cannot change. Change them first.",
  hideInstead: "Hide it instead",
  added: (column: string) => `${column} added`,
  changed: (column: string) => `${column} changed`,
  /** DG-593: added to the message of a change that turned people into their names. */
  namesWritten:
    "Names are now ordinary text. Erasing a person will not remove them.",
  removed: (column: string) => `${column} deleted`,
  summaryAdd: (column: string) => `Column ${column} added`,
  summarySet: (column: string) => `Column ${column} changed`,
  summaryRemove: (column: string) => `Column ${column} deleted`,
  summaryBack: (column: string) => `Column ${column} brought back`,
  /** DG-585: a choice renamed in the card; its rows and saved views follow. */
  renamed: (from: string, to: string) => `“${from}” is now “${to}”`,
  summaryRename: (column: string) => `Choices of ${column} renamed`,
  summaryRenameBack: (column: string) => `Choices of ${column} renamed back`,
  /** DG-587: choices the tables of a workbook share. */
  sharedHint: "Shared in this workbook: a change reaches every table.",
  summaryShared: (column: string) => `Choices of ${column} changed`,
  summarySharedBack: (column: string) => `Choices of ${column} brought back`,
});

/** DG-593: `message`, with what it means when people's names became ordinary text. */
export const withNamesWritten = (message: string, namesWritten?: boolean) =>
  namesWritten ? `${message}. ${COLUMN_LABELS.namesWritten}` : message;
/** The card's type choices, in the prototype's order and words. */
export const COLUMN_TYPE_LABELS = Object.freeze({
  text: "Text",
  number: "Number",
  choice: "Choice",
  person: "Person",
  date: "Date",
  check: "Yes or no",
  formula: "Formula",
  link: "Another table",
  rollup: "Add up",
});
/** One line of what stops working: "Weight reads it", "View “Open” filters by it". */
export function useLine(use: {
  readonly what: string;
  readonly name: string;
  readonly how: string;
}): string {
  if (use.what === "view") return `View “${use.name}” ${use.how}`;
  return `${use.name} ${use.how}`;
}
/** Said under the bar while Find holds text and more pages wait on the server. */
export const foundInFirstRows = (count: number) =>
  `Found in the first ${count.toLocaleString("en")} rows.`;

const plural = (n: number, one: string, many: string) =>
  n === 1 ? `1 ${one}` : `${n} ${many}`;

/** Said when someone else changed cells since: they keep that person's value. */
export function conflictMessage(count: number, who: string | null): string {
  const person = who ?? "someone else";
  return count === 1
    ? `1 cell was changed by ${person} since and stays theirs.`
    : `${count} cells were changed by ${person} since and stay theirs.`;
}

/** Said when an undo or redo met rows someone else changed since: they stay as they are. */
export function rowConflictMessage(count: number, who: string | null): string {
  const person = who ?? "someone else";
  return count === 1
    ? `1 row was changed by ${person} since and stays.`
    : `${count} rows were changed by ${person} since and stay.`;
}

/**
 * Said when an undo or redo met the person's own later change made outside this page's history
 * (a restore in the opened row, another tab): the later change stays.
 */
export function ownChangeMessage(count: number, what: "cell" | "row"): string {
  return count === 1
    ? `1 ${what} was changed by you elsewhere since and stays as it is.`
    : `${count} ${what}s were changed by you elsewhere since and stay as they are.`;
}

/**
 * Said when the undo of a row delete could not bring the same rows back and added them anew: their
 * comments, history and the links other tables held to them stayed with the deleted rows.
 */
export function rowsRecreatedMessage(count: number): string {
  return count === 1
    ? "The row came back as a new row: its comments, history and links from other tables did not come back."
    : `${count} rows came back as new rows: their comments, history and links from other tables did not come back.`;
}

/**
 * Said when the undo of a delete met rows someone had already brought back: they stay as they
 * are.
 */
export function rowsAlreadyBackMessage(count: number): string {
  return count === 1
    ? "1 row was already back and stays as it is."
    : `${count} rows were already back and stay as they are.`;
}

/** Said when the undo of a delete met rows deleted too long ago to come back as they were. */
export function rowsExpiredMessage(count: number): string {
  return count === 1
    ? "1 row was deleted too long ago to come back as it was: it came back as a new row, without its comments, history and links."
    : `${count} rows were deleted too long ago to come back as they were: they came back as new rows, without their comments, history and links.`;
}

/** Said when the undo of a delete met rows the table's history does not hold. */
export function rowsUnknownMessage(count: number): string {
  return count === 1
    ? "1 row was not in the table's history: it came back as a new row, without its comments, history and links."
    : `${count} rows were not in the table's history: they came back as new rows, without their comments, history and links.`;
}

/** Said when the undo of a delete asked for more rows than one undo brings back as they were. */
export function rowsOverLimitMessage(count: number): string {
  return count === 1
    ? "Too much to bring back at once: 1 row came back as a new row, without its comments, history and links."
    : `Too many rows to bring back at once: ${count} rows came back as new rows, without their comments, history and links.`;
}

/** Said when the server refused the undo of a delete on rights (a reader; own rows only). */
export const undeleteForbiddenMessage =
  "You may not bring these rows back, so they stay deleted.";

/** Said when a change reached a row the person may not change. */
export function forbiddenMessage(count: number): string {
  return count === 1
    ? "1 cell is in a row you did not add, so it was not changed."
    : `${count} cells are in rows you did not add, so they were not changed.`;
}

/** A cell's menu: only rows holding this value are shown (a long value is cut to 24 characters). */
export const showOnlyLabel = (value: string) =>
  `Show only “${value.length > 24 ? `${value.slice(0, 24)}…` : value}”`;

/** A cell's menu: why Show only is off while the person holds the most conditions (10). */
export const showOnlyFull = "Up to 10 conditions";

/** After Duplicate in the ticked-row bar. */
export const rowsDuplicated = (count: number) =>
  `${plural(count, "row", "rows")} duplicated`;

/**
 * DG-585: deleting rows. The entry in the ticked-row bar and the cell menu ("Delete row",
 * "Delete 3 rows"), the toast after it, and the one ask above 20 rows.
 */
export const deleteRowsLabel = (count: number) =>
  count === 1 ? "Delete row" : `Delete ${count} rows`;
/**
 * What an undo of a delete brings back, said in the ask: undo brings the same rows back by id
 * (`POST …/rows/undelete`), with their comments and history, and the links other tables hold to
 * them resolve again. The words promise comments and history only: a row's own outgoing links and
 * its form origin are not restored (the history service's `undelete`,
 * `server/managed/table-history.mjs`). When the server cannot, undo adds the rows anew and says
 * so then (`undoWords`).
 */
export const DELETE_UNDO_KEEPS =
  "Undo brings them back with their comments and history.";
/**
 * After a delete; the toast carries Undo. `linked`: rows of other lists (or this one) that still
 * name a deleted row, whose cells now read its name with "deleted".
 */
export const rowsDeleted = (count: number, linked = 0) =>
  linked > 0
    ? `${plural(count, "row", "rows")} deleted. ${plural(linked, "row", "rows")} elsewhere ${linked === 1 ? "shows" : "show"} ${count === 1 ? "it" : "them"} as deleted`
    : `${plural(count, "row", "rows")} deleted`;
/** DG-588: the table's own request while it waits for approval. */
export const REQUEST_WAITING_LABELS = Object.freeze({
  line: "Waiting for approval. The request shows these columns.",
  takeBack: "Take it back",
  takenBack: "The request is taken back",
});
/** DG-588: the one question before Public shows more rows of a private table. */
export const EXPOSURE_ASK = Object.freeze({
  title: (rows: readonly string[], count: number) =>
    count === 1 && rows[0]
      ? `Show ${rows[0]} in Public?`
      : `Show ${count} more rows in Public?`,
  what: (title: string, columns: readonly string[], count: number) =>
    `${title} is private. Everyone will see ${count === 1 ? "this row's" : `${count} of its rows with their`} ${wordList(columns)}.`,
  cancel: "Cancel",
  confirm: "Show",
});

const wordList = (words: readonly string[]) =>
  words.length < 2
    ? (words[0] ?? "name")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;

export const DELETE_ROWS_ASK = Object.freeze({
  title: (count: number) => `Delete ${count} rows?`,
  description: DELETE_UNDO_KEEPS,
  cancel: "Cancel",
  confirm: "Delete",
});

/**
 * DG-585: after a word picked once for a range of cells: how many cells of the picker's column now
 * hold it, and how many cells of the range were left alone because they are in another column.
 */
export function rangePickMessage(
  set: number,
  notChoice: number,
  otherChoice = 0,
): string {
  const said = [`Set ${plural(set, "cell", "cells")}`];
  if (notChoice > 0) said.push(`${notChoice} skipped: not a choice column`);
  if (otherChoice > 0)
    said.push(`${otherChoice} skipped: another choice column`);
  return said.join("; ");
}

/** After a paste whose values ran past the last column or onto a column that takes none. */
export const noColumnMessage = (count: number) =>
  `${plural(count, "value", "values")} had no column to go to`;

/**
 * DG-585 (row move): the row grip and what a move says. The grid library's own words for its grip
 * ("Reorder …") are replaced by these through its locale seam (`table-row-move.ts`).
 */
export const ROW_MOVE_LABELS = Object.freeze({
  /** The grip column's hidden header. */
  column: "Move rows",
  /** The grip's accessible name. */
  grip: (name: string) => `Move row ${name}`,
  /** Said once a row moved (the grip, Alt+Shift+Up/Down, undo and redo). */
  moved: (name: string, place: number, total: number) =>
    `Moved “${name}” to place ${place} of ${total}`,
  pickedUp: (name: string) => `Picked up “${name}”.`,
  /** While a picked-up row is carried. */
  over: (name: string, place: number, total: number) =>
    `“${name}” is at place ${place} of ${total}.`,
  cancelled: (name: string, place: number, total: number) =>
    `Not moved. “${name}” stays at place ${place} of ${total}.`,
  instructions:
    "To move a row, press Space on its grip, then the arrow keys. Press Space again to put it down, or Escape to leave it where it was.",
  roleDescription: "row you can move",
  /** A move refused because someone may change only the rows they added. */
  forbidden: "This row is one you did not add, so it was not moved.",
  offline: "You are offline. The row was not moved.",
});

/** The bar over ticked rows. */
export function tickedLabel(count: number): string {
  return `${plural(count, "row", "rows")} ticked`;
}

/**
 * The footer's count: "1 row", "12 rows", "100 of 2,400 rows" while more wait on the server, and
 * "100 rows so far" when more wait and the server's count is not known.
 */
export function rowCountLabel(
  loaded: number,
  total: number | null,
  more = false,
): string {
  const noun = (n: number) =>
    n === 1 ? "1 row" : `${n.toLocaleString("en")} rows`;
  if (total !== null && total > loaded)
    return `${loaded.toLocaleString("en")} of ${noun(total)}`;
  if (more && total === null) return `${noun(loaded)} so far`;
  return noun(loaded);
}

/** The muted heading of the rows with no value in the group column: "No status". */
export const noGroupLabel = (column: string) => `No ${column.toLowerCase()}`;

/** Said under the bar when there are too many groups to count the whole view for. */
export const COUNTS_OFF_LABEL = "Counts are shown for up to 20 groups.";

/**
 * A group's heading text. The grid draws "Column: <heading> (n)" itself, n being the rows of the
 * group it holds, so no number is said twice: the name alone, and only while rows of the group
 * wait on the server and the whole view's count is known, "<name> · <total> in all". The group of
 * rows with no value cannot be muted (the grid draws every heading alike).
 */
export function groupHeading(
  name: string,
  total: number | null,
  loaded: number,
): string {
  return total !== null && total > loaded
    ? `${name} \u00b7 ${total.toLocaleString("en")} in all`
    : name;
}

/** Why the switch of the grouped column cannot be turned off. */
export const GROUPED_COLUMN_REASON = "Grouped by this column";

/**
 * Said (quietly) when the look on screen (kept in this browser, or changed in this session) no
 * longer fits the table and was reset to the saved view.
 */
export const SAVED_VIEW_RESET_NOTICE =
  "These view settings no longer fit this table and were reset to the saved view.";

/** The opened row, its changes and restore (DG-585 with DG-594's API). */
export const ROW_LABELS = Object.freeze({
  /** The open icon in a row's first cell; Space does the same. */
  openRowHint: "Open row (Space)",
  previousRow: "Previous row (Alt+↑)",
  nextRow: "Next row (Alt+↓)",
  untitledRow: "Untitled",
  changes: "Changes",
  changesKept: "Changes of the last 90 days",
  noChanges: "No changes in the last 90 days.",
  changesFailed: "The changes could not be loaded.",
  loadingChanges: "Loading changes",
  olderChanges: "Older changes",
  someone: "Someone",
  empty: "empty",
  added: "Added the row",
  removed: "Removed the row",
  moved: "Moved the row",
  /** A change's own restore offers: the value or the row as it was before it. */
  restoreRow: "Restore the row as it was before",
  /** The restore window. */
  restoreTitle: "Restore",
  restoreTableTitle: "Restore the table to a moment",
  /** The opened row's foot: the whole table to a moment (the window says it in full). */
  restoreTable: "Restore table",
  moment: "Moment",
  momentHint: "Any moment of the last 90 days.",
  momentTooOld: "Choose a moment within the last 90 days.",
  momentInFuture: "Choose a moment that has passed.",
  showChanges: "Show what changes",
  checking: "Looking at what changes",
  whatChanges: "This is what changes. Nothing is saved until you restore.",
  nothingChanges: "Nothing changes: it is already like that.",
  restore: "Restore",
  cancel: "Cancel",
  restoring: "Restoring",
  restored: "Restored",
  changedSince:
    "The table changed since this list was made. Here is the list again.",
  restoreFailed: "Nothing was restored.",
  rowComesBack: "Comes back",
  rowGoes: "Is removed again",
  rowMovesBack: "Moves back to where it was",
  /** The restore window's two views: the table at a moment, and the deleted rows. */
  restoreViews: "What to restore",
  momentTab: "A moment",
  deletedTab: "Deleted rows",
  restoreDeletedTitle: "Restore a deleted row",
  deletedRowsKept: "Rows deleted in the last 90 days",
  noDeletedRows: "No rows deleted in the last 90 days",
  loadingDeleted: "Loading deleted rows",
  deletedFailed: "The deleted rows could not be loaded.",
  loadMore: "Load more",
  /** A deleted row picked from the list was brought back or emptied by someone else meanwhile. */
  noLongerDeleted: "This row is no longer deleted",
  /** A person limited to their own rows picked someone else's. */
  onlyOwnRows: "You can bring back only rows you added",
} as const);

/** A deleted row's own restore offer: "Restore “Second”". */
export const restoreDeletedLabel = (name: string) => `Restore “${name}”`;

/** A cell's own restore offer in a change: "Restore Status to “Open”". */
export const restoreCellLabel = (column: string, value: string) =>
  value === "" ? `Empty ${column} again` : `Restore ${column} to “${value}”`;

/** How a change was made, when not in the browser. */
export const VIA_LABELS = Object.freeze({
  browser: "",
  mcp: "through an assistant",
  form: "through a form",
  import: "by an import",
} as const);

/** DG-590: a form answer's way in: "through the form “Feedback”"; a form not open here has no name. */
export const throughForm = (form: { readonly name: string } | null) =>
  form ? `through the form “${form.name}”` : "through a form";

/**
 * DG-590: who a change names and how it was made. An answer whose form does not show names says
 * the form where a person would stand.
 */
export function changeAuthor(
  change: {
    readonly actor: string | null;
    readonly via: keyof typeof VIA_LABELS;
    readonly through?: { readonly form: { readonly name: string } | null };
  },
  personName: (id: string) => string | null,
): { readonly who: string; readonly how: string } {
  if (change.actor === null) {
    const how = throughForm(change.through?.form ?? null);
    return { who: `T${how.slice(1)}`, how: "" };
  }
  return {
    who: personName(change.actor) ?? ROW_LABELS.someone,
    how: VIA_LABELS[change.via],
  };
}

/** DG-590: under an opened answer's title: who sent it (where the form shows names), and how. */
export const answerLine = (answer: {
  readonly form: { readonly name: string } | null;
  readonly by: { readonly displayName: string } | null;
}) =>
  answer.by
    ? `Sent by ${answer.by.displayName} ${throughForm(answer.form)}`
    : `Sent ${throughForm(answer.form)}`;

/** "And 12 more rows" under a long list of what a restore changes. */
export const moreRowsLabel = (count: number) =>
  count === 1
    ? "And 1 more row"
    : `And ${count.toLocaleString("en")} more rows`;

/** DG-585: the choice picker's "Add" entry and the save it makes. */
export const CHOICE_ADD_LABELS = Object.freeze({
  add: "Add",
  summary: (word: string, column: string) =>
    `Choice “${word}” added to ${column}`,
} as const);

/** DG-587: the tables of one workbook or document: their strip, and the page of how they connect. */
export const WORKBOOK_LABELS = Object.freeze({
  tablesOf: (owner: string) => `Tables of ${owner}`,
  map: "How the tables connect",
  actionsFor: (table: string) => `Actions for ${table}`,
  tableName: "Name of the table",
  rename: "Rename",
  standAlone: "Let it stand alone",
  toTrash: TRASH_COPY.confirm,
  lastTable: "A workbook keeps at least one table",
  addTable: "Add a table",
  addBeside: "Add a table beside it",
  blankTable: "Blank table",
  fromTemplate: "From a template or a file",
  newTable: (taken: ReadonlySet<string>) => {
    let n = taken.size + 1;
    while (taken.has(`Table ${n}`)) n += 1;
    return `Table ${n}`;
  },
  trashed: (table: string) => `“${table}” is in the Trash`,
  /** The tables that named the trashed one keep the names. */
  keepsNames: (tables: string, one: boolean) =>
    `${tables} ${one ? "keeps" : "keep"} its names as text`,
  trashFailed: "The table was not moved",
  restoreFailed: "The table was not restored",
  stoodAlone: (table: string) => `“${table}” now stands alone`,
  stoodAloneDetail: "It is in the same folder, and its connections stay.",
  standAloneFailed: "The table was not moved out",
  addFailed: "The table was not added",
  renameFailed: "The table was not renamed",
  failed: "The tables could not be loaded.",
  empty: "No tables yet. Add the first one below.",
  purpose: "What is this workbook for",
  purposeHint:
    "What is this workbook for? One sentence helps people and assistants",
  purposeSummary: "What the workbook is for",
  purposeFailed: "The sentence was not saved",
  openTable: "Open the table",
  drag: "Drag onto a table to connect",
  connections: "Connections",
  noConnections:
    "None yet. Drag a text column onto the table its names come from.",
  noConnectionsRead: "None yet.",
  outside: MAP_WORDS.outside,
  outsideDocument: MAP_WORDS.outsideDocument,
  closedTable: MAP_WORDS.closedTable,
  notFound: MAP_WORDS.notFound,
  fits: (found: number, of: number) =>
    `${found.toLocaleString("en")} of ${of.toLocaleString("en")} names fit`,
  sharedChoices: "Shared choices",
  editChoices: (column: string) => `Edit the choices of ${column}`,
} as const);

/** DG-587: Save as a template, and the page of a saved one. */
export const TEMPLATE_LABELS = Object.freeze({
  menu: "Save as a template",
  title: "Save as a template",
  description:
    "New tables can then start from it. Later changes here or there do not touch each other.",
  name: "Name",
  keeps: (several: boolean) =>
    `With ${several ? "their columns, connections" : "its columns"}, views and units. Never with comments, history or who may open it.`,
  rows: "Rows in the template",
  rowsChoice: { none: "Without rows", examples: "With these rows as examples" },
  rowsHint: {
    none: "Nothing from your data goes into the template",
    examples: "Everyone who can use the template sees them",
  },
  /** The server's `rows-copy-not-allowed`, beside "With these rows as examples". */
  rowsNotAllowed:
    "The owner does not allow the rows to be taken out. Choose Without rows, or ask the owner to allow downloads.",
  usedBy: "Can be used by",
  audience: { me: "only you", everyone: "everyone, after a review" },
  cancel: "Cancel",
  save: "Save",
  send: "Send for review",
  saved: (name: string) => `“${name}” is a template now`,
  savedDetail: "You find it under Your templates when you make a table.",
  sent: (name: string) => `“${name}” is sent for review`,
  sentDetail: "Until it is approved, only you can use it.",
  notSent: "The template was not sent for review",
  notSentDetail: "It is saved, and only you can use it.",
  noFolder: "There is no Templates folder you can send it to.",
  summary: (name: string) => `New table template: ${name}`,
  use: "Use template",
} as const);

/** "Tasks", "Tasks and Milestones", "Tasks, Milestones and People". */
export const joinNames = (names: readonly string[]): string =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

const rowsOf = (n: number): string =>
  `${n.toLocaleString("en")} ${n === 1 ? "row" : "rows"}`;

const tablesOf = (n: number): string =>
  `${n.toLocaleString("en")} ${n === 1 ? "table" : "tables"}`;

/** Tables by name; one whose title is closed counts as "another table". */
const tablesNamed = (titles: readonly (string | null)[]): string =>
  joinNames(titles.map((title) => title ?? "another table"));

/** DG-588: the published table leaves Public again. */
export const TAKE_BACK_LABELS = Object.freeze({
  menu: "Take back from Public…",
  title: (table: string) => `Take ${table} back from Public?`,
  where: "Nobody can open it in Public any more.",
  what: (book: boolean) =>
    book
      ? "All its tables and rows, with the changes made in Public, are only in your own workbook again."
      : "All its rows, with the changes made in Public, are only in your own table again.",
  whatCopy: (book: boolean) =>
    `Only the copy in Public goes. Your own ${book ? "workbook" : "table"} stays as it is.`,
  shows: (titles: readonly (string | null)[]) =>
    `The rows and numbers it shows of ${tablesNamed(titles)} leave Public with it.`,
  stays: (titles: readonly (string | null)[]) =>
    `${tablesNamed(titles)} ${titles.length === 1 ? "was" : "were"} published with it and ${titles.length === 1 ? "stays" : "stay"} in Public.`,
  usedBy: (titles: readonly string[]) =>
    `${joinNames(titles)} ${titles.length === 1 ? "uses" : "use"} it and will no longer show its rows.`,
  confirm: "Take back",
  done: (table: string) => `“${table}” is taken back from Public`,
  refused: "It was not taken back.",
  goneTitle: (table: string) => `${table} is not in Public now`,
  gone: "Its published version is in the Trash. Restore it there to show it in Public again.",
});

/** DG-588: a table on its way to Public: how its rows go, who changes them, and what it shows. */
export const PUBLISH_TABLE_LABELS = Object.freeze({
  loading: "Reading what the table shows…",
  failed: "Atlas could not read what this table shows.",
  retry: "Try again",
  rows: rowsOf,
  /** A workbook goes with everything in it. */
  book: (tables: number, rows: number) =>
    tables === 0
      ? "It has no tables yet"
      : `${tablesOf(tables)} with ${rowsOf(rows)}, everything in it`,
  gone: (tables: number) =>
    `${tablesOf(tables)} you deleted here ${tables === 1 ? "leaves" : "leave"} Public with this change.`,
  hidden: (columns: readonly string[]) =>
    `Includes ${columns.length === 1 ? "a column" : `${columns.length} columns`} hidden here: ${joinNames(columns)}`,
  ways: "What goes into Public",
  way: {
    move: (book: boolean) =>
      book ? "The workbook itself" : "The table itself",
    copy: "A fixed copy",
  },
  wayHint: {
    move: (book: boolean) =>
      book
        ? "One workbook, from now on in Public. Changes to its rows show at once"
        : "One table, from now on in Public. Changes to its rows show at once",
    copy: "Public changes only when you publish again",
  },
  heldBack: (n: number) =>
    `Not while it holds ${n === 1 ? "a private answer from a form" : `${n.toLocaleString("en")} private answers from forms`}`,
  leftBehind: (n: number) =>
    `${n === 1 ? "One private answer stays" : `${n.toLocaleString("en")} private answers stay`} here`,
  /** A change someone else proposes to a table in Public. */
  carried: "Only its columns and views change. The rows in Public stay.",
  changedBy: "Rows can be changed by",
  rights: {
    owners: (mine: boolean) => (mine ? "only you" : "only its owner"),
    chosen: (mine: boolean) =>
      mine ? "you and people you choose" : "its owner and chosen people",
    readers: () => "everyone who can open it",
    contributors: () => "everyone who may edit the table",
  },
  people: "People who may change rows",
  peopleFound: "People found",
  peopleHint: "Type at least 2 letters of a name",
  peopleSearching: "Searching…",
  peopleNone: "Nobody found",
  peopleFailed: "The search did not answer. Try again.",
  chosen: "chosen",
  remove: (name: string) => `Remove ${name}`,
  chosenBefore: (n: number) =>
    `${n === 1 ? "One person" : `${n} people`} chosen before may still change rows`,
  rightsSaved: "Who may change its rows",
  closedTable: "the table you cannot open",
  anotherTable: "another table",
  asks: (
    table: string,
    columns: readonly string[],
    source: string | null,
    numbers: boolean,
  ) => {
    const from = source ?? "a table you cannot open";
    const why = source === null ? "" : ", which not everyone there can open";
    return numbers
      ? `${joinNames(columns)} in ${table} ${columns.length === 1 ? "is" : "are"} added up from ${from}${why}.`
      : `${table} shows ${joinNames(columns)} from ${from}${why}.`;
  },
  answer: {
    /** `day`: of the fixed copy they are read from; null when they are today's. */
    show: (numbers: boolean, day: string | null) =>
      day === null
        ? numbers
          ? "Show the numbers of today"
          : "Show them as they are today"
        : numbers
          ? `Show the numbers of the fixed copy of ${day}`
          : `Show them as in the fixed copy of ${day}`,
    "leave-out": (columns: readonly string[]) =>
      `Leave ${joinNames(columns)} out`,
    publish: (source: string) => `Publish ${source} too`,
  },
  answerHint: {
    show: (numbers: boolean, rows: number, columns: readonly string[]) =>
      numbers
        ? "Only the numbers, none of the rows behind them"
        : `Only ${joinNames(columns)} of the ${rowsOf(rows)} used here`,
    "leave-out": "You keep them, others do not see them",
    publish: (rows: number | null, columns: readonly string[]) =>
      `Everyone there would see ${rows === null ? "its rows" : `all ${rowsOf(rows)}`} with ${joinNames(columns)}`,
  },
  first: (source: string) => `Choose for ${source} first`,
  /** For the reviewer (Reviews). */
  request: {
    title: "Rows",
    move: (rows: number, tables: number | null) =>
      tables === null
        ? `The table itself, with its ${rowsOf(rows)}`
        : `The workbook itself, with its ${tablesOf(tables)} and ${rowsOf(rows)}`,
    copy: (rows: number, tables: number | null) =>
      `A fixed copy with ${tables === null ? "" : `${tablesOf(tables)} and `}${rowsOf(rows)}`,
    changed: (rows: number) =>
      `${rowsOf(rows)} changed since it was sent. ${rows === 1 ? "It goes" : "They go"} along.`,
    show: (
      source: string,
      rows: number | null,
      columns: readonly string[],
      day: string | null,
    ) =>
      `Shows ${joinNames(columns)}${rows ? ` of ${rowsOf(rows)}` : ""} from ${source}, as ${day === null ? "on the day it was sent" : `in the fixed copy of ${day}`}`,
    "leave-out": (source: string, columns: readonly string[]) =>
      `Leaves out what comes from ${source}${columns.length ? `: ${joinNames(columns)}` : ""}`,
    publish: (source: string) => `${source} is published with it`,
    failed: "How its rows go could not be read.",
  },
} as const);
