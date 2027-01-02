import { createHash, randomUUID } from "node:crypto";
import { takesSingleValues } from "../../src/spec/table-formula.mjs";
import { personOrigins } from "../../src/spec/table-person-origin.mjs";
import { catalogPlace } from "./catalog-documents.mjs";
import { mayOwnDocuments } from "./owned-charts.mjs";
import { inPublicSql } from "./repositories/read-models.mjs";
import { commandAudit } from "./service-context.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import { shownTitle } from "./shown-title.mjs";
import { unseenSql } from "./table-answer-scope.mjs";
import { tableProblems } from "./table-graph.mjs";
import {
  asInPublic,
  columnsOfCopy,
  filterInPublic,
  headsUnchanged,
  readOtherwise,
  storedOtherwise,
} from "./table-in-public.mjs";
import {
  asDefined,
  createColumnWalk,
  definitionsNow,
  viewConditions,
} from "./table-internal-columns.mjs";
import { tablesLinkingTo } from "./table-linked-from.mjs";
import { nameText, plainNameKey, tableRef } from "./table-links.mjs";
import {
  draftsOf,
  heldWith,
  publicationAnswers,
  shownIn,
  storeBehind,
  takenOf,
} from "./table-published.mjs";
import {
  FILTER_ME,
  FORMULA_SORT_ROWS_MAX,
  PAGE_MAX,
  PLAIN_COLUMN_TYPES,
  PRIVATE_KEY,
  TableRowsError,
  createStore,
  prepareCells,
  readPage,
  runStatement,
} from "./table-rows.mjs";
import { StoreError } from "./store-errors.mjs";

/**
 * DG-588: a table on its way to Public.
 *
 * Sending it for review fixes three things in the proposal's own
 * transaction: the way its rows go (`move`, the one table from now on in
 * Public; `copy`, a fixed copy), an answer for each table it shows that the
 * new readers may not open (`show`, `leave-out`, `publish`), and the copies
 * those answers need. The approval shows exactly these copies, a decision
 * against it drops them, and nothing the author does meanwhile changes them.
 *
 * A workbook, or a document with tables of its own, is sent and approved as
 * one: its one request holds an entry for each of its tables, its tables ask
 * nothing about each other, and what they show of other tables is asked once
 * for all of them.
 *
 * What a source question may offer is decided here and never by the caller:
 * a person answers `show` only for tables that are theirs, along the whole
 * chain the shown columns read, and never for one holding private answers. A
 * table that only has a fixed copy shows what that copy holds and no more
 * (`heldBy`), whatever its source says today or was answered then.
 *
 * DG-593: a published document that is no table (a chart, a document, a
 * story, a whiteboard) shows tables by fixed copies of its own, one a view of
 * a table in each publication: `takeFixedCopy`, `moveFixedCopies` and, for a reader,
 * `fixedCopyOf` (table-published.mjs). They stay as long as the publication
 * they were taken for; a newer one takes its own beside them. A chart goes
 * through this in one transaction: `holdSources`, `internalUse`, `viewRows`,
 * `takeFixedCopy`, `mayShowAll`; its approval through `recheckCopies`,
 * `holdCopies`, `moveFixedCopies` and `drop`. How a copy was taken is kept with
 * it (`takenOf` in table-published.mjs), on the server alone.
 *
 * No worked-out column of a copy shows a person's internal id or anything made
 * from one: what a column can show of it is decided from its definition
 * (`originsOf`), never from its values. A Person column itself holds the
 * person's internal id for every reader of the rows, in a fixed copy too, with
 * the name beside it in `people` and never an email address. And each row
 * carries the internal id of who last changed it (`updatedBy`); in a fixed copy
 * that is who sent the table to be published.
 */
export const PUBLISH_LIMITS = Object.freeze({
  rowsPerCopy: 100_000,
  rowsPerSource: 20_000,
  /** DG-593: how many rows all cells of one fixed copy may be worked out with, a row once a cell. */
  originsPerCopy: 500_000,
  batch: 500,
});

/** How many of them one statement writes. */
const ORIGINS_A_STATEMENT = 5_000;

/** The audit event of a row the owner let everyone see after publishing. */
export const EXPOSURE_AUDIT_ACTION = "table.exposure.confirm";

const WAYS = Object.freeze(["move", "copy"]);
const ANSWERS = Object.freeze(["show", "leave-out", "publish"]);
/** DG-593: a copy in Public would keep single values out of a whole table (`takesSingleValues`). */
const WHOLE_TABLE_VALUE = "column-whole-table-value";
/**
 * The sentence for it. `whole` names the column only for somebody who reads it
 * with that formula; for anyone else the sentence names nothing, not even the
 * column they asked for.
 */
const wholeTableSentence = (target, key, { column, title, own }, path) => {
  const which = !column
    ? "Something shown here"
    : own
      ? `${column} in ${title}`
      : `${target.byKey.get(key).label} in ${target.title} is made from ${column} in ${title}, which`;
  return `${which} takes single values out of a whole table, so they would stay in the chart after their row is deleted. Use a sum, an average or a count over all rows instead, or ${path === "view" ? "choose a view that does not use it" : "leave the column out"}.`;
};
/**
 * The same for what a table sent to Public takes from others: `labels` are
 * columns of its own, `title` is its name. Of the other tables it says nothing.
 */
const wholeColumnsSentence = (labels, title, later) => {
  const several = labels.length !== 1;
  const them = several ? "them" : "it";
  return `The ${several ? "columns" : "column"} ${listed(labels)}${title ? ` in ${title}` : ""} ${several ? "take" : "takes"} single values out of a whole table, so they would stay in Public after their row is deleted. ${later ? "This has to be sent again: use" : "Use"} a sum, an average or a count over all rows there instead, leave ${them} out, or remove ${several ? "these columns" : "this column"}.`;
};
/** Why a fixed copy cannot be published any more, as it is read now: the first that holds is said. */
const RECHECKED = Object.freeze([
  "table-not-readable",
  "column-internal",
  "column-gone",
  WHOLE_TABLE_VALUE,
  "column-changed",
  "source-left-public",
]);
/** What a chart reads a column of a fixed copy as. */
const READ_AS = Object.freeze(["number", "date", "text"]);
/**
 * A whole value that is an id. Asked only of a column whose definition says
 * its people come through unchanged, to tell somebody unknown here from
 * another answer of it ("Open").
 */
export const PERSON_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The parts of a column that say what it works out, for one published before. */
const meaning = ({ type, table, link, via, column, agg, where, many }) =>
  JSON.stringify([type, table, link, via, column, agg, where, many === true]);

/** A hash, for what is kept or compared and must not be read. */
const hashOf = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** What a column works out, its formula too, as a hash. */
const meaningOf = (column) => hashOf([meaning(column), column.formula ?? null]);
/** The same of a column that several definitions of its table say. */
const meaningOfAll = (columns) =>
  hashOf([...new Set(columns.map(meaningOf))].sort());

/**
 * Whether one of `now`, what the definitions of a table say of a column today,
 * takes single values out of a whole table. Where one still works it out as it
 * was (`was`, a `meaningOf`), another one (a draft) does not count; where none
 * does, each may be the one to come.
 */
const singleValuesNow = (now, was) => {
  const same = now.filter((one) => meaningOf(one) === was);
  return (same.length ? same : now).some(
    ({ type, formula }) =>
      type === "formula" && takesSingleValues(formula ?? ""),
  );
};

/** The columns that a walk saw, `visited`, as they are kept: `[{ documentId, column, meaning }]`. */
function usedOf(visited) {
  const used = new Map();
  for (const { documentId, column, seen, definitions } of visited) {
    const at = `${documentId}/${column}`;
    if (used.has(at)) continue;
    const own = seen && meaningOf(seen);
    used.set(at, {
      documentId,
      column,
      meaning: definitions.some((one) => meaningOf(one) === own)
        ? own
        : meaningOfAll(definitions),
    });
  }
  return [...used.keys()].sort().map((at) => used.get(at));
}

const listed = (names) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** `path` names what was sent; null when nothing sent is at fault. */
const refuse = (code, message, path = "sourceAnswers") =>
  tableProblems([{ code, path, message }]);

/**
 * DG-593 (supervisor decision 2027-01-02): copies whose own table is gone for
 * good, `[{ id, titles, kind, inTrash }]`, one for each document that shows some:
 * those an approved publication of `documentIds` shows, and those made for the
 * request `proposalId`. The purge keeps a table while a copy of it is there
 * (`copiesKept`, trash-purge.mjs), so this finds only what an operator put back
 * without its table, or what was there before that rule. No delete reaches such
 * a copy, so it must not go to Public (`goneOriginalRefusal`). Asked when a
 * request is sent, when it is approved and when something moves into Public.
 *
 * `titles` are its title today (`now`), the one its publication has in Public
 * (`published`) and the one its request was sent with (`sent`), each null where
 * there is none. The caller names the one that its reader sees already: a draft
 * may have been renamed since, and not everyone asked may open it.
 *
 * A chart's own copies are taken anew when it is sent, which refuses a table
 * that is gone (`takeFixedCopy`), and are checked when it is approved
 * (`recheckCopies`). So only a move asks for them here (`charts`). The rows that
 * values were worked out with (`originStores`) are not looked at: an entry names
 * only a store that is there (`table_links`).
 */
export async function goneOriginals(
  tx,
  { documentIds = [], proposalId = null, charts = false },
) {
  const { rows } = await tx.query(
    `SELECT DISTINCT ON (s.shown_in) s.shown_in AS id, d.title, m.title AS published_title, r.submitted_title, s.kind, d.deleted_at IS NOT NULL AS in_trash
       FROM table_stores s JOIN documents d ON d.id=s.shown_in
       LEFT JOIN publication_display_metadata m ON m.publication_id=d.publication_id
       LEFT JOIN proposal_display_metadata r ON r.proposal_id=s.proposal_id
      WHERE s.source_store_id IS NOT NULL AND ($3::boolean OR s.source_document_id IS NULL)
        AND (s.proposal_id=$2::uuid OR (s.shown_in=ANY($1::uuid[])
          AND EXISTS (SELECT 1 FROM publications p WHERE p.document_id=s.shown_in AND p.proposal_id=s.proposal_id)))
        AND NOT EXISTS (SELECT 1 FROM table_stores o WHERE o.id=s.source_store_id)
      ORDER BY s.shown_in, s.kind<>'copy'`,
    [documentIds, proposalId, charts],
  );
  return rows.map((row) => ({
    id: row.id,
    titles: {
      now: row.title ?? null,
      published: row.published_title ?? null,
      sent: row.submitted_title ?? null,
    },
    kind: row.kind,
    inTrash: row.in_trash,
  }));
}

/**
 * The one refusal for what `goneOriginals` finds. `inside`: the table goes with
 * its workbook; `moving`: it is moved, not sent. It names the document that
 * shows the copy, never the table that is gone: nobody may have read that one.
 * `title` is the one that the reader of the refusal sees already, or null.
 */
export function goneOriginalRefusal(
  { title, kind, inTrash = false },
  { inside = false, moving = false } = {},
) {
  const copy = kind === "copy";
  const first = shownTitle(title) ?? (copy ? "One of the tables" : "Something");
  const it = shownTitle(title) ?? "it";
  const what = copy
    ? `${first} is a fixed copy, and the table it was copied from has been deleted for good.`
    : `${first} shows values of a table that has been deleted for good.`;
  const then = moving
    ? inTrash
      ? `${shownTitle(title) ?? "It"} is in the Trash of what you move. Restore it and take it out, then move the rest again.`
      : `Take ${it} out of what you move, or replace it with a new table, then move it again.`
    : inside
      ? `Remove ${it} from this workbook, or replace it with a new table, then send the workbook again.`
      : "Make a new table and send that one instead.";
  return refuse(
    "source-removed",
    `${what} It can't go to Public again, because single rows could no longer be removed from it there. ${then}`,
    null,
  );
}

/**
 * The columns of `table` that show another table, by that table:
 * `Map<documentId, { links, lookups, rollups }>`. `own` are the documents
 * that are this table itself.
 */
function sourcesOf(table, own) {
  const byKey = new Map(table.columns.map((column) => [column.key, column]));
  const found = new Map();
  const add = (ref, list, column) => {
    if (!ref || own.has(ref)) return;
    if (!found.has(ref))
      found.set(ref, { links: [], lookups: [], rollups: [] });
    found.get(ref)[list].push(column);
  };
  for (const column of table.columns) {
    if (column.type === "link") add(tableRef(column), "links", column);
    else if (column.type === "rollup") add(tableRef(column), "rollups", column);
    else if (column.type === "lookup")
      add(tableRef(byKey.get(column.via)), "lookups", column);
  }
  return found;
}

/** The tables whose values or row names `sources` (of columns reading `documentId`) show. */
const shownBy = (documentId, sources) => [
  ...new Set([
    documentId,
    ...sources.flatMap((source) => [...(source.shows ?? [])]),
  ]),
];

const NO_COLUMNS = Object.freeze({ links: [], lookups: [], rollups: [] });
const columnsOf = ({ links, lookups, rollups }) => [
  ...links,
  ...lookups,
  ...rollups,
];

/**
 * DG-593: what each of `keys` of `node` can show of a person's id,
 * `Map<key, "none" | "person" | "derived">` (table-person-origin.mjs), over
 * the tables as `graph` reads them: the text someone typed where a link's
 * table is closed, and the graph's own choice of what names a row.
 */
export async function originsOf(graph, node, keys) {
  // Describing a column describes all it reads, so the rest is synchronous.
  for (const key of keys) await graph.sourceOf(node, key);
  const nodes = [];
  const refOf = (one) => {
    if (!nodes.includes(one)) nodes.push(one);
    return `${nodes.indexOf(one)}`;
  };
  const described = (one) => (column) => {
    const { key, type } = column;
    if (!["link", "lookup", "rollup"].includes(type)) return column;
    const source = one.sources.get(key);
    // Not described, a circle or gone: a column of no type can not be told.
    if (!source || source.error) return { key };
    if (type === "lookup") return column;
    if (source.numbers) return { key, type: source.type };
    if (source.target) return { ...column, table: refOf(source.target) };
    return type === "link" ? { key, type: "text" } : { key };
  };
  const originOf = personOrigins((ref) => {
    const one = nodes[Number(ref)];
    return {
      columns: one.columns.map(described(one)),
      ...(one.nameKey === undefined ? {} : { nameKey: one.nameKey }),
    };
  });
  const own = refOf(node);
  return new Map(keys.map((key) => [key, originOf(own, key)]));
}

/** How the graph is read for a copy, or for the question what one would show. */
const FOR_A_COPY = Object.freeze({ withoutGone: true });

/** A column as the copy's definition names it, without what only filling it needs. */
const storedColumn = ({
  origin: _origin,
  internal: _internal,
  as: _as,
  ...column
}) => column;

/** Whether the people of a column of a copy are shown in it as text, by name. */
const namesPeople = ({ origin, type }) =>
  origin === "person" && type !== "person";

/** One value of a column of a copy as readers may see it, `names` the people known here. */
function readable(column, value, names) {
  if (column.origin === "derived") return undefined;
  return namesPeople(column) &&
    typeof value === "string" &&
    PERSON_ID.test(value)
    ? names.get(value.toLowerCase())
    : value;
}

/**
 * What the publisher is told of the columns of table `title` that a copy
 * leaves empty: `[{ key, label, message }]`, neither an id nor a name in it.
 * A column marked only for us is not named: its note is the message alone.
 */
export function emptyNotes(title, columns) {
  return mergedNotes(
    columns.flatMap(({ key, label, origin, internal }) => {
      if (origin !== "derived") return [];
      return internal
        ? [{ message: emptySentence("A column only for us", title) }]
        : [{ key, label, message: emptySentence(label, title) }];
    }),
  );
}
const emptySentence = (what, title) =>
  `${what} in ${title} uses a person in a way that cannot be published yet, so it is left empty.`;

/** Why a column of a fixed copy is empty, as it is kept with the copy. */
const MADE_FROM_PERSON = "made-from-person";

/**
 * DG-593: the `notes` kept with a fixed copy (`waitingCopyOf`) as sentences, in
 * the form of `emptyNotes`: made when they are read, from the title and the
 * columns of the copy's own `table`. One with a code unknown here says nothing.
 */
export const fixedCopyNotes = (table, notes) =>
  mergedNotes(
    notes.flatMap(({ code, column: key }) => {
      if (code !== MADE_FROM_PERSON) return [];
      const label = table.columns.find((column) => column.key === key)?.label;
      return label
        ? [{ key, label, message: emptySentence(label, table.title) }]
        : [{ message: emptySentence("A column", table.title) }];
    }),
  );

/** Notes of several places as one list, each sentence once. */
const mergedNotes = (notes) => [
  ...new Map(notes.map((note) => [note.message, note])).values(),
];

/** The `notes` of an answer: absent when there is nothing to say. */
const withNotes = (notes) => (notes?.length ? { notes } : {});

/**
 * DG-593: the tables that the column `key` of `node` takes a value from, at
 * any distance, and that a fixed copy on its way reads without holding them
 * (their ids). A copy's own cells, what is worked out from them and what it
 * holds of other tables (`given`, `numbers`) come from it; for anything else
 * its column would be worked out from the other table as it is now, under the
 * copy's old day.
 */
export async function strays(
  graph,
  node,
  key,
  found = { met: new Map(), tables: new Set() },
) {
  const { met, tables } = found;
  if (!met.has(node)) met.set(node, new Set());
  if (met.get(node).has(key)) return tables;
  met.get(node).add(key);
  const { column, numbers, target } = await graph.sourceOf(node, key);
  if (!column || numbers) return tables;
  let at = target;
  let reads;
  if (column.type === "formula") {
    at = node;
    reads = node.plan.reads.get(key) ?? [];
  } else {
    if (!target) return tables;
    if (node.copied && target !== node && !target.given)
      tables.add(target.documentId);
    reads =
      column.type === "link"
        ? [await graph.nameKeyOf(target)]
        : [column.column, column.where?.key];
  }
  for (const read of reads)
    if (read != null) await strays(graph, at, read, found);
  return tables;
}

/**
 * DG-593: where the values of column `key` of `node` come from, at any
 * distance: nodes, or the numbers a copy holds. A value read through other
 * tables is of the table it is kept in, or of the copy that holds it, and a
 * linked row is its name. Which row a link picks is not a value. A total is
 * also of the table whose rows it goes over, as it changes with them, and of
 * the column that picks them.
 *
 * Behind a live table a value kept in a fixed copy is answered as `{ behind,
 * documentId, publicationId, asOf }`, for `publishedValues` to decide its day.
 * What a copy holds of other tables keeps its own.
 */
async function readFrom(
  graph,
  node,
  key,
  { met = new Map(), behind = false } = {},
) {
  const kept = (one) =>
    behind && one.copied && !one.given
      ? {
          behind,
          documentId: one.documentId,
          publicationId: one.publicationId,
          asOf: one.asOf,
        }
      : one;
  if (!met.has(node)) met.set(node, new Set());
  if (met.get(node).has(key)) return [];
  met.get(node).add(key);
  const { column, numbers, target } = await graph.sourceOf(node, key);
  if (!column) return [];
  if (numbers) return [numbers];
  let at = target;
  let reads;
  const out = [];
  if (column.type === "formula") {
    at = node;
    reads = [...(node.plan.reads.get(key) ?? [])].filter((read) =>
      node.byKey.has(read),
    );
    if (!reads.length) return [kept(node)];
  } else if (["link", "lookup", "rollup"].includes(column.type)) {
    // Closed, or gone: nothing of it is shown.
    if (!target) return [];
    behind ||= !node.copied;
    if (column.type === "link") {
      const name = await graph.nameKeyOf(target);
      if (name === null) return [kept(target)];
      reads = [name];
    } else {
      if (column.type === "rollup") out.push(kept(target));
      reads = [column.column, column.where?.key];
    }
  } else return [kept(node)];
  for (const read of reads)
    if (read != null)
      out.push(...(await readFrom(graph, at, read, { met, behind })));
  return out;
}

/** The day `asOf` in a sentence. */
const dayOf = (asOf) => asOf.slice(0, 10);

/** The different days of values read from `read` (nodes, or what a copy holds), null for the live one. */
const daysIn = (read) => [
  ...new Set(
    read.filter(Boolean).map(({ asOf }) => (asOf ? dayOf(asOf) : null)),
  ),
];

const dayWords = (day) => (day === null ? "today" : day);

/** "A as of today and B as of 2020-01-02", of `[[label, days]]` (`daysIn`). */
function daysSaid(entries) {
  const byDays = new Map();
  for (const [label, days] of entries) {
    if (!days.length) continue;
    const said = listed(days.map(dayWords));
    byDays.set(said, (byDays.get(said) ?? new Set()).add(label));
  }
  return listed(
    [...byDays].map(([said, labels]) => `${listed([...labels])} as of ${said}`),
  );
}

/** Why a table of a workbook cannot show a source that only another one cannot. */
const OTHER_CANNOT = "another table sent with it cannot show them";

/**
 * `show` is not offered for `one` after all; `apart` says why, after "… shows
 * A from B, and ". It may name tables, columns and days: only where `show` was
 * offered, so the author reads every table behind it. Anyone else is told what
 * was said before (`requireAnswers`).
 */
function notShown(one, apart) {
  if (!one.answers.includes("show")) return;
  one.answers = one.answers.filter((answer) => answer !== "show");
  one.apart = apart;
  // They say what `show` would leave empty.
  one.notes = [];
}

/**
 * DG-593: what is shown of a source names one day, and so do all totals of a
 * table, which are one copy. Where the values are of different days, or some
 * of a day and others live, `show` is offered for none of them. `tables` are
 * the questions of each table of one request; a source that several of them
 * show is answered once, so it offers what all of them offer.
 */
function offerOneDay(tables) {
  const differ = (days) => new Set(days).size > 1;
  for (const asked of tables) {
    for (const one of asked)
      if (one.days.length > 1)
        notShown(
          one,
          `those values are of different days (${daysSaid(
            one.read.map(({ label, from }) => [label, daysIn(from)]),
          )}), so they cannot be shown as a whole`,
        );
    const added = asked.filter(
      (one) => one.totalDays.length && one.answers.includes("show"),
    );
    const addedDays = added.flatMap((one) => one.totalDays);
    for (const one of asked)
      if (
        one.days.length > 1 ||
        (one.totalDays.length && differ([...addedDays, ...one.totalDays]))
      )
        one.drafts = [];
    if (differ(addedDays)) {
      const said = daysSaid(
        added.flatMap(({ title, read }) =>
          read
            .filter(({ total }) => total)
            .map(({ label, from }) => [`${label} from ${title}`, daysIn(from)]),
        ),
      );
      for (const one of added)
        notShown(
          one,
          `its totals are of different days (${said}), so they cannot be shown together`,
        );
    }
  }
  const sources = new Map();
  for (const one of tables.flat())
    sources.set(one.documentId, [...(sources.get(one.documentId) ?? []), one]);
  for (const every of sources.values()) {
    const offered = (answer) =>
      every.every(({ answers }) => answers.includes(answer));
    const days = [...new Set(every.flatMap((one) => one.days))];
    const apart = days.length > 1;
    // Another way is named only where nothing but the drafts stands in the way.
    if (
      apart ||
      every.some((one) => !one.answers.includes("show") && !one.drafts.length)
    )
      for (const one of every) one.drafts = [];
    if (!offered("show")) for (const one of every) notShown(one, OTHER_CANNOT);
    else if (apart)
      for (const one of every)
        notShown(
          one,
          `the tables sent together show ${one.title} as of different days (${listed(days.map(dayWords))}), so it cannot be shown`,
        );
    const answers = ANSWERS.filter(offered);
    for (const one of every) one.answers = answers;
  }
}

/**
 * @param {{
 *   c: object, tenantId: string, limits: object,
 *   definitionOf: Function, storeOf: Function, liveGraph: Function,
 *   applyDefinition: Function, readsAnswers: Function,
 * }} config `liveGraph(tx, actor, state, read, storeId)` is the table as its
 *   author works on it, never as a publication shows it; with a sixth
 *   argument (`heldBy`) what it shows of other tables comes from that.
 *   `readAs(tx, { d, table, columns })` is the table by the types its rows are
 *   stored in (`withPublicTypes`), and `keepsCopy(tx, documentId, table,
 *   { names, sent })` refuses a definition that reads the fixed copy a table
 *   shows as something else (both of table-row-services.mjs).
 *   `readsAnswers(tx, actor, state, documentId)` is whether this person is
 *   shown the private answers of that table.
 */
export function createTablePublishing({
  c,
  tenantId,
  limits,
  definitionOf,
  storeOf,
  liveGraph,
  applyDefinition,
  readAs,
  keepsCopy,
  readsAnswers,
}) {
  const inPublic = async (tx, state, folderId) =>
    (await catalogPlace(tx, c, state, folderId)) === "public";

  /**
   * Those of `ids` with a document (`o`, joined to it by `on`) published with
   * its rows that lies in Public now; with `everyone`, in no hidden folder there,
   * with `current`, its newest saved version being the one published now. A
   * `Map` from each to the publication `o` has now.
   */
  async function inPublicBy(
    tx,
    ids,
    on,
    { everyone = true, current = false } = {},
  ) {
    if (!ids.length) return new Map();
    const { rows } = await tx.query(
      `SELECT DISTINCT d.id, p.id AS publication_id FROM documents d JOIN documents o ON ${on}
         JOIN publications p ON p.id=o.publication_id
         JOIN table_publication_answers a ON a.proposal_id=p.proposal_id
        WHERE d.id=ANY($1::uuid[])${current ? " AND p.revision_id=o.head_revision_id" : ""} AND o.deleted_at IS NULL AND ${inPublicSql("o.folder_id", "$2", { everyone })}`,
      [ids, c.settings.limits.maxFolderDepth - 1],
    );
    return new Map(rows.map((row) => [row.id, row.publication_id]));
  }

  /**
   * For the tables a published table links to DIRECTLY; it never decides what
   * may be copied. Of `ids`, those that lie in Public, themselves or as the
   * document they are published as. Nothing is copied from such a table: each
   * reader sees of it only what they may open, which in a hidden folder of
   * Public is not everyone. A table moved out of Public keeps its publication,
   * but only the people of its new folder read it.
   */
  const openToAll = (tx, ids) =>
    inPublicBy(tx, ids, "o.id IN (d.id, d.published_as)", { everyone: false });

  /**
   * For values COPIED into Public: of `ids`, the tables that are themselves
   * the published one, in Public now, where every signed-in person may read
   * them. A draft of it is not, for it may hold rows and columns that were
   * never published.
   */
  const publishedItself = (tx, ids) => inPublicBy(tx, ids, "o.id=d.id");

  /** Of `ids`, those of `publishedItself` whose newest saved version is the one published now. */
  const publishedNow = (tx, ids) =>
    inPublicBy(tx, ids, "o.id=d.id", { current: true });

  /** Keeps the documents `ids` as they are until the transaction ends: none is published again, moved or deleted. One that is gone is no matter. */
  async function keepPublished(tx, ids) {
    for (const id of [...ids].sort())
      await tx.documents.lockShared(id).catch((error) => {
        if (error?.code !== "not-found") throw error;
      });
  }

  /**
   * DG-593: a published fixed copy is what everyone sees of its table today.
   * So behind a live table the version published in Public now has no day of
   * its own; an older one, and a copy held inside another, keep theirs.
   * `read` is what `readFrom` found. Answers `{ relied, now }`: `relied` the
   * publication of each table this was decided for, `{ documentId:
   * publicationId }`, and `now(some)` that part of `read` with the days that
   * count.
   *
   * Each statement sees what was committed before it, so a table can be
   * published again after the graph read it, also with the same copy and only
   * other columns. So the publication it was read with has to be the one it has
   * now; one nobody knows counts as another. That covers the copy too: it was
   * read after that publication and changes only with the next one. What is
   * published later is for the approval to find (`stillOpen`); with `keep`
   * nothing can be until the transaction ends. A table of `going` is published
   * again by this very request, and one of `gone` leaves Public with it, so
   * the version of now has a day.
   */
  async function publishedValues(
    tx,
    read,
    { going = new Set(), gone = new Set(), keep = false } = {},
  ) {
    const readWith = new Map();
    for (const { behind, documentId, publicationId } of read.filter(Boolean))
      if (behind)
        readWith.set(
          documentId,
          (readWith.get(documentId) ?? new Set()).add(publicationId),
        );
    const ids = [...readWith.keys()];
    if (keep) await keepPublished(tx, ids);
    const relied = {};
    for (const [id, publicationId] of await publishedNow(tx, ids)) {
      if ([...readWith.get(id)].some((one) => one !== publicationId)) continue;
      const names = going.size ? [id, ...(await draftsOf(tx, id))] : [id];
      if (names.some((name) => going.has(name) || gone.has(name))) continue;
      relied[id] = publicationId;
    }
    return {
      relied,
      now: (some) =>
        some.map((one) =>
          one?.behind && Object.hasOwn(relied, one.documentId)
            ? { asOf: null }
            : one,
        ),
    };
  }

  /**
   * THE rule for what may be copied into Public: `barred` are those of `ids`
   * whose values may not be, because they are neither the person's own (without
   * private answers) nor the published table itself. That one counts only while
   * its newest saved version is the one published now (`current`), for whoever
   * may edit it reads that version. An approval in Public, from the table's own
   * draft too, saves what it publishes there, so the two differ only after a
   * save nobody published or an approval outside Public. `facts` of all of them;
   * `whileOpen` are those shown only because they are the published tables.
   */
  async function copyRight(tx, actor, ids) {
    const facts = await factsOf(tx, ids);
    const public_ = await publishedNow(tx, ids);
    const others = ids.filter(
      (id) =>
        facts.get(id)?.owner_id !== actor.id ||
        facts.get(id).private_answers === true,
    );
    return {
      facts,
      barred: others.filter((id) => !public_.has(id)),
      whileOpen: others.filter((id) => public_.has(id)),
    };
  }

  /** Of `ids`, the drafts whose published table could be copied from instead. */
  const publishedElsewhere = (tx, ids) =>
    inPublicBy(tx, ids, "o.id=d.published_as", { current: true });

  /** Who owns each of `ids`, how many rows it has for everybody (`rowsIn`), whether it holds private answers, and whether its owner could send it. */
  async function factsOf(tx, ids) {
    if (!ids.length) return new Map();
    const { rows } = await tx.query(
      `SELECT d.id, d.owner_id, d.title, d.head_revision_id, d.parent_document_id,
              r.actor_id AS saved_by, d.visibility='shared' AND d.deleted_at IS NULL AND d.published_as IS NULL
                AND NOT EXISTS (SELECT 1 FROM copy_origins o WHERE o.document_id=d.id) AS sendable,
              COALESCE(s.row_count - ${unseenSql(tx, null, null, "s")}, 0)::int AS row_count,
              EXISTS (SELECT 1 FROM table_rows t WHERE t.store_id=s.id AND t.private_answer) AS private_answers
         FROM documents d LEFT JOIN table_stores s ON s.document_id=d.id
         LEFT JOIN revisions r ON r.id=d.head_revision_id
        WHERE d.id=ANY($1::uuid[])`,
      [ids],
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** The documents that are the table `d`: itself, its place in Public, its drafts. */
  async function ownNames(tx, d) {
    return new Set([
      d.id,
      ...(d.publishedAs
        ? [d.publishedAs, ...(await draftsOf(tx, d.publishedAs))]
        : []),
      ...(await draftsOf(tx, d.id)),
    ]);
  }

  /**
   * The rows of `target` that this table's links name, its private answers'
   * links left aside; of a fixed copy only those it holds.
   */
  async function usedRows(tx, storeId, links, target, max) {
    // Without a target a fixed copy holds only numbers of it, and no rows.
    if (!storeId || !target?.linkStoreId || !links.length) return [];
    const { rows } = await tx.query(
      `SELECT DISTINCT k.target_row_id AS id FROM table_links k JOIN table_rows r ON r.store_id=k.store_id AND r.id=k.row_id
        WHERE k.store_id=$1::uuid AND k.column_key=ANY($2::text[]) AND k.target_store_id=$3::uuid AND NOT r.private_answer
          AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM table_rows t WHERE t.store_id=$5::uuid AND t.id=k.target_row_id))
        ORDER BY 1 LIMIT $4`,
      [
        storeId,
        links.map(({ key }) => key),
        target.linkStoreId,
        max,
        target.copied ? target.storeId : null,
      ],
    );
    return rows.map(({ id }) => id);
  }

  /**
   * DG-593: what the fixed copy `store` (`storeOf`) holds of other tables, for
   * `liveGraph`, or null when `table` has rows of its own. A rollup that
   * works out something else than when the copy was taken is not in it.
   */
  async function heldBy(tx, table, store) {
    if (store?.kind !== "copy") return null;
    const { sources, numbers, revisionId, documentId } = await heldWith(
      tx,
      store.id,
    );
    const then =
      numbers && revisionId
        ? await definitionOf(tx, revisionId, documentId)
        : null;
    const old = new Map(
      (then?.table.columns ?? []).map((column) => [
        column.key,
        meaning(column),
      ]),
    );
    const types = Object.fromEntries(
      table.columns.flatMap((column) =>
        numbers?.types[column.key] && old.get(column.key) === meaning(column)
          ? [[column.key, numbers.types[column.key]]]
          : [],
      ),
    );
    return {
      sources,
      numbers: numbers && { ...numbers, types },
      leftOut: new Set(),
    };
  }

  /**
   * The questions the author has to answer: one per table shown that the new
   * readers may not open. `going` are tables sent in this same request, `gone`
   * those it takes out of Public. What a table read from its fixed copy shows
   * is only offered where every column of it comes from that copy (`heldBy`);
   * else it can only be left out. Its source is never sent along: today's
   * values would stand beside old rows.
   * The same holds for a source that is itself only a fixed copy, for what
   * that copy does not hold (`strays`), and for a live one that reads such a
   * copy, unless what the copy does not hold is itself the published table
   * (`publishedNow`, also for the person's own): a live source shows today's
   * values, and the approval checks that again (`whileOpen`). `asOf` is the
   * day of the values where they come from a copy, also one behind a live
   * table (`readFrom`), unless it is the version published in Public now
   * (`publishedValues`; `whilePublished` are the publications relied on). The
   * counts are that copy's where the source itself is read from it, and
   * `countedOn` is their day. `offerOneDay` decides about values of different
   * days (`days`, `totalDays`) afterwards.
   */
  async function questions(
    tx,
    actor,
    { d, table, graph, node, going, gone = new Set() },
  ) {
    const sources = sourcesOf(table, await ownNames(tx, d));
    const open = await openToAll(tx, [...sources.keys()]);
    const out = [];
    for (const [documentId, columns] of sources) {
      if (open.has(documentId) || going.has(documentId)) continue;
      const every = columnsOf(columns);
      const described = [];
      for (const { key } of every)
        described.push(await graph.sourceOf(node, key));
      const target = described.find((source) => source.target)?.target ?? null;
      const found = { met: new Map(), tables: new Set() };
      for (const { key } of every) await strays(graph, node, key, found);
      const { facts, barred, whileOpen } = await copyRight(
        tx,
        actor,
        shownBy(documentId, described),
      );
      // Of these today's values would go to Public, also where the table is the person's own.
      const behind = await publishedNow(tx, [...found.tables]);
      const own = facts.get(documentId);
      const mine =
        own?.owner_id === actor.id &&
        (target !== null || described.some((source) => source.numbers));
      // Of numbers alone a copy holds none of the rows behind them.
      const held = target
        ? target.copied
        : described.some((source) => source.numbers);
      const missing =
        (node.copied &&
          described.some((source) => source.closed || source.error)) ||
        [...found.tables].some((id) => node.copied || held || !behind.has(id));
      const legible =
        mine &&
        !missing &&
        described.every((source) => !source.closed && !source.error);
      const showable = legible && !barred.length;
      // Only drafts of tables in Public stand in the way: the author reads
      // them, and can link to the published tables instead.
      const inDraft =
        legible && barred.length
          ? await publishedElsewhere(tx, barred)
          : new Set();
      const used = target
        ? await usedRows(
            tx,
            node.storeId,
            columns.links,
            target,
            PUBLISH_LIMITS.rowsPerSource + 1,
          )
        : [];
      const rowCount = !held
        ? target || mine
          ? (own?.row_count ?? 0)
          : null
        : target
          ? await rowsIn(tx, target.storeId)
          : null;
      // Where the values of each column come from.
      const read = [];
      for (const { key, label, type } of every)
        read.push({
          label,
          total: type === "rollup",
          from: await readFrom(graph, node, key),
        });
      const { relied, now } = await publishedValues(
        tx,
        read.flatMap(({ from }) => from),
        { going, gone },
      );
      for (const one of read) one.from = now(one.from);
      const fromOf = (some) => some.flatMap(({ from }) => from);
      const totals = fromOf(read.filter(({ total }) => total));
      const nameKey = target ? await graph.nameKeyOf(target) : null;
      // None of a table that can not be read (closed, in the Trash, purged),
      // and none a lookup reads that the table no longer has.
      const shownKeys = [
        ...new Set([nameKey, ...columns.lookups.map(({ column }) => column)]),
      ].filter((key) => target?.byKey.has(key));
      // What `show` would leave empty: only of what it takes, and told only
      // to who may show it, the owner of that table.
      const notes = showable
        ? [
            ...(columns.links.length
              ? emptyNotes(
                  target.title,
                  await plainColumns(graph, target, shownKeys),
                )
              : []),
            ...emptyNotes(
              d.title,
              await plainColumns(
                graph,
                node,
                columns.rollups.map(({ key }) => key),
              ),
            ),
          ]
        : [];
      out.push({
        documentId,
        title: target?.title ?? (mine ? own.title : null),
        notes,
        mine,
        missing,
        kind: columns.links.length ? "rows" : "numbers",
        columns,
        labels: every.map(({ label }) => label),
        used,
        rowCount,
        ...valuesOfDay(fromOf(read)),
        countedOn: valuesOfDay(
          held
            ? [target ?? described.find((source) => source.numbers).numbers]
            : [],
        ),
        read,
        days: daysIn(fromOf(read)),
        totalDays: daysIn(totals),
        rowsOfDay: valuesOfDay(fromOf(read.filter(({ total }) => !total))),
        totalsFrom: totals,
        target,
        shownKeys,
        shownLabels: shownKeys.map((key) => target.byKey.get(key).label),
        sourceLabels: target ? target.columns.map(({ label }) => label) : [],
        head: own?.head_revision_id ?? null,
        // Shown only because they are the published tables; never part of an answer.
        whileOpen: [...new Set([...whileOpen, ...behind.keys()])],
        whilePublished: relied,
        drafts:
          inDraft.size === barred.length
            ? barred.map((id) => facts.get(id).title)
            : [],
        answers: [
          ...(showable ? ["show"] : []),
          "leave-out",
          ...(mine &&
          !node.copied &&
          !(missing && held) &&
          own.sendable &&
          own.saved_by === actor.id &&
          own.parent_document_id === null
            ? ["publish"]
            : []),
        ],
      });
    }
    return out;
  }

  /** Whether `d` is in somebody's Personal area and shared with nobody. */
  async function unshared(tx, d) {
    const { rows } = await tx.query(
      `WITH RECURSIVE up AS (
         SELECT id, parent_id, personal_owner_id, 1 AS n FROM folders WHERE id=$1::uuid
         UNION ALL SELECT f.id, f.parent_id, f.personal_owner_id, up.n + 1 FROM folders f JOIN up ON f.id=up.parent_id WHERE up.n < 64)
       SELECT EXISTS (SELECT 1 FROM up WHERE personal_owner_id IS NOT NULL) AS personal,
              EXISTS (SELECT 1 FROM asset_grants g WHERE g.document_id=ANY($2::uuid[])) AS shared`,
      // A table of a workbook is shared as the workbook is.
      [d.folderId, [d.id, d.parentDocumentId ?? null].filter(Boolean)],
    );
    return rows[0].personal && !rows[0].shared;
  }

  /**
   * How the rows of `d` may go: `{ way, ways, carries }`. A way is fixed
   * once a table is published; `carries` is a change someone else proposes
   * to it, which goes with what the table already shows. A table that only
   * shows a fixed copy has no rows of its own to move.
   */
  async function waysOf(tx, { d, target }) {
    const free = async () =>
      (await storeOf(tx, d))?.kind === "copy"
        ? { way: "copy", ways: ["copy"], carries: false, isCopy: true }
        : {
            way: (await unshared(tx, d)) ? "move" : "copy",
            ways: WAYS,
            carries: false,
          };
    if (!target) return free();
    const itself = target.id === d.id;
    if (!itself && d.publishedAs !== target.id)
      return { way: null, ways: [], carries: true };
    const own = await tx.query(
      "SELECT 1 FROM table_stores WHERE document_id=$1::uuid",
      [target.id],
    );
    if (own.rows.length) return { way: "move", ways: ["move"], carries: false };
    const shown = await storeBehind(tx, { documentId: target.id, tenantId });
    // Changed in Public itself: a fixed copy there has no rows of its own.
    if (itself)
      return shown
        ? { way: null, ways: [], carries: true }
        : { way: "move", ways: ["move"], carries: false };
    return shown?.kind === "copy"
      ? { way: "copy", ways: ["copy"], carries: false }
      : free();
  }

  async function privateAnswers(tx, storeId) {
    if (!storeId) return 0;
    const { rows } = await tx.query(
      "SELECT count(*)::int AS n FROM table_rows WHERE store_id=$1::uuid AND private_answer",
      [storeId],
    );
    return rows[0].n;
  }

  /**
   * Why a table with private answers does not move. `n`, how many, only for a
   * sender who is shown them (`readsAnswers`), and never for who approves.
   */
  const holdsPrivate = (title, n = null) =>
    refuse(
      "holds-private-answers",
      `${title} holds ${n === null ? "" : `${n} `}private ${n === 1 ? "answer from a form" : "answers from forms"}. Delete ${n === 1 ? "it" : "them"} first, or publish a fixed copy, which leaves ${n === 1 ? "it" : "them"} out.`,
      "rows",
    );

  /** The document in Public that `d` changes, or null when it would be a new one there. */
  async function targetOf(tx, state, d) {
    const id = d.publishedAs ?? d.lineage?.sourceDocumentId ?? null;
    if (id === null)
      return (await inPublic(tx, state, d.folderId))
        ? { id: d.id, title: d.title, publicationId: d.publicationId ?? null }
        : null;
    const { rows } = await tx.query(
      "SELECT title, publication_id FROM documents WHERE id=$1::uuid",
      [id],
    );
    return rows.length
      ? { id, title: rows[0].title, publicationId: rows[0].publication_id }
      : null;
  }

  /**
   * Where `d` is in Public now, for taking it back, or null: the document
   * there with the version a delete of it names, the tables whose shown rows
   * or numbers go with it (`shows`), those published in the same request,
   * which stay (`stays`), and the tables this person can open that link to
   * it (`usedBy`).
   */
  async function inPublicNow(tx, d, graph) {
    if (!d.publishedAs) return null;
    const { rows } = await tx.query(
      `SELECT o.id, o.version, a.answers FROM documents o
         JOIN publications p ON p.id=o.publication_id
         LEFT JOIN table_publication_answers a ON a.proposal_id=p.proposal_id
        WHERE o.id=$1::uuid AND o.deleted_at IS NULL`,
      [d.publishedAs],
    );
    if (!rows.length) return null;
    const [{ id, version, answers }] = rows;
    const given = answers?.sources ?? {};
    const ids = Object.keys(given);
    const facts = await factsOf(tx, ids);
    // Its own title today for the author's own table, else the one they were asked with.
    const titleOf = (source) =>
      (facts.get(source)?.owner_id === d.ownerId
        ? facts.get(source).title
        : null) ??
      answers.titles?.[source] ??
      null;
    const live = await openToAll(tx, ids);
    return {
      documentId: id,
      etag: aggregateEtag({ tenantId, kind: "document", id, version }),
      shows: ids.filter((source) => given[source] === "show").map(titleOf),
      // A table of the same workbook is taken back with it.
      stays: ids
        .filter(
          (source) =>
            given[source] === "publish" &&
            live.has(source) &&
            !(
              d.parentDocumentId &&
              facts.get(source)?.parent_document_id === d.parentDocumentId
            ),
        )
        .map(titleOf),
      usedBy: graph
        ? await tablesLinkingTo(tx, {
            tenantId,
            documentId: id,
            except: [d.id],
            graph,
          })
        : [],
    };
  }

  /** The tables of `d` that go to Public with it, in the order of its tabs. */
  async function ownTables(tx, d) {
    if (!mayOwnDocuments(d.kind)) return [];
    const out = [];
    for (const { id } of await tx.documents.ownedTables(d.id))
      out.push(await tx.documents.get(id));
    return out;
  }

  /**
   * The tables in Public of `target` whose draft in `d` is in the Trash:
   * they leave Public with this request. Only the original it was published
   * from says so, never someone's private copy.
   */
  async function goneFrom(tx, d, target) {
    if (!mayOwnDocuments(d.kind) || !target || d.publishedAs !== target.id)
      return [];
    const { rows } = await tx.query(
      `SELECT o.id FROM documents d JOIN documents o ON o.id=d.published_as
        WHERE d.parent_document_id=$1::uuid AND d.deleted_at IS NOT NULL
          AND o.parent_document_id=$2::uuid AND o.deleted_at IS NULL ORDER BY o.id`,
      [d.id, target.id],
    );
    return rows.map(({ id }) => id);
  }

  /**
   * How the rows of the tables of one workbook go: one way for all of them,
   * those already in Public by a fixed one first.
   */
  const bookWay = (ways) =>
    (ways.find((one) => one.ways.length === 1) ?? ways.find((one) => one.way))
      ?.way ?? null;

  /**
   * The counts of one source in two tables, and the day they are of: the
   * larger ones of the same day, else those of the later view, the live one
   * the latest. So no more rows are in use than there are.
   */
  function countsOf(had, one) {
    if (daysIn([had, one]).length > 1) {
      const later = !one.asOf || (had.asOf && one.asOf > had.asOf) ? one : had;
      const { usedRows, rowCount } = later;
      return { usedRows, rowCount, ...valuesOfDay([later]) };
    }
    return {
      usedRows: Math.max(had.usedRows, one.usedRows),
      rowCount:
        had.rowCount === null || one.rowCount === null
          ? (had.rowCount ?? one.rowCount)
          : Math.max(had.rowCount, one.rowCount),
      ...valuesOfDay([had, one]),
    };
  }

  /** What sending `d` into Public asks, for the dialog and an assistant; writes nothing. */
  async function plan(tx, actor, state, { d, revisionId }) {
    if (d.kind === "table") {
      const asking = await askTable(
        tx,
        actor,
        state,
        { d, revisionId },
        new Set(),
      );
      offerOneDay([asking.asked]);
      return planTable(tx, actor, state, asking);
    }
    const own = await ownTables(tx, d);
    const going = new Set(own.map(({ id }) => id));
    const target = await targetOf(tx, state, d);
    const gone = new Set(await goneFrom(tx, d, target));
    const every = [];
    for (const table of own)
      every.push(
        await askTable(
          tx,
          actor,
          state,
          { d: table, revisionId: table.headRevisionId },
          going,
          gone,
        ),
      );
    offerOneDay(every.map(({ asked }) => asked));
    const plans = [];
    for (const asking of every)
      plans.push(await planTable(tx, actor, state, asking));
    const way = bookWay(plans);
    const sources = new Map();
    for (const one of plans.flatMap((table) => table.sources)) {
      const { asOf, ...had } = sources.get(one.documentId) ?? {};
      const both = (key) => [...new Set([...had[key], ...one[key]])];
      sources.set(
        one.documentId,
        had.documentId
          ? {
              ...had,
              kind: had.kind === "rows" ? "rows" : one.kind,
              columns: both("columns"),
              ...countsOf({ ...had, asOf }, one),
              shownColumns: both("shownColumns"),
              answers: had.answers.filter((a) => one.answers.includes(a)),
              ...withNotes(
                mergedNotes([...(had.notes ?? []), ...(one.notes ?? [])]),
              ),
              ...(had.notShown || one.notShown
                ? { notShown: had.notShown ?? one.notShown }
                : {}),
              // Asked anew unless every table that shows it was answered alike.
              before: had.before === one.before ? had.before : null,
            }
          : one,
      );
    }
    const there = d.publishedAs
      ? await inPublicNow(
          tx,
          d,
          (await ownGraph(tx, actor, state, own)) ?? null,
        )
      : null;
    const inside = plans.flatMap((one) => (one.inPublic ? [one.inPublic] : []));
    const insideIds = new Set([
      ...going,
      ...inside.map(({ documentId }) => documentId),
    ]);
    const together = (key) => {
      const found = new Map();
      for (const one of inside.flatMap((table) => table[key]))
        found.set(one?.documentId ?? one, one);
      return [...found.values()];
    };
    return {
      documentId: d.id,
      title: d.title,
      tables: own.length,
      rowCount: plans.reduce((sum, one) => sum + one.rowCount, 0),
      privateAnswers: plans.reduce((sum, one) => sum + one.privateAnswers, 0),
      way,
      ways: plans.some(({ ways }) => ways.length === 1)
        ? [way]
        : plans.some(({ ways }) => ways.length)
          ? [...WAYS]
          : [],
      inPublic: there
        ? {
            ...there,
            shows: together("shows"),
            stays: together("stays"),
            usedBy: together("usedBy").filter(
              ({ documentId }) => !insideIds.has(documentId),
            ),
          }
        : null,
      ...(target ? { gone: gone.size } : {}),
      sources: [...sources.values()],
    };
  }

  /** A graph that reads as `actor` does, for naming tables; null without a table. */
  async function ownGraph(tx, actor, state, own) {
    for (const d of own) {
      const read = await definitionOf(tx, d.headRevisionId, d.id);
      if (read)
        return (
          await liveGraph(
            tx,
            actor,
            state,
            { d, table: read.table },
            (await storeOf(tx, d))?.id ?? null,
          )
        ).graph;
    }
    return null;
  }

  /** `definitionOf` as table-in-public.mjs asks it. */
  const textOf = (tx) => (revisionId, documentId) =>
    definitionOf(tx, revisionId, documentId);

  /**
   * DG-593: refuses a new fixed copy by a text, `table`, that reads the cells
   * as something else than they are stored as: an older version of it, in which
   * a Person column was text, would put the people's ids into the copy. The
   * caller holds the store `store`; `behind` is what it is when it is not the
   * table's own (`storeBehind`), `names` see `readOtherwise`.
   */
  async function fitsRows(tx, { d, table, store, behind, names }) {
    const copied =
      behind?.kind === "copy"
        ? await columnsOfCopy(tx, store, textOf(tx))
        : null;
    // Nobody can say what the cells of such a copy are (`keepsCopy`).
    if (copied?.length === 0) throw new TableRowsError("table-unreadable");
    const apart = copied
      ? await readOtherwise(tx, copied, table, names)
      : [
          ...(
            await storedOtherwise(
              tx,
              table,
              behind?.ownerId ?? d.id,
              textOf(tx),
            )
          ).retyped.values(),
        ].map(({ own }) => own);
    if (apart.length)
      throw tableProblems(
        apart.map((column) => ({
          code: "column-of-older-version",
          path: `columns[${table.columns.indexOf(column)}].type`,
          message: `A newer version of ${d.title} changed the column ${column.label}, and its rows are stored by that version. Send the newest version of the table.`,
        })),
      );
  }

  /** Refuses copies made while a table they read got a new version: the same request can be sent again. */
  async function stillAsRead(tx, graph) {
    if (!(await headsUnchanged(tx, graph.tablesRead())))
      throw new StoreError("transaction-retry-required");
  }

  /**
   * DG-593: table `d` with the definition `read`, for `liveGraph`. A draft's
   * rows may be Public's, where a column holds people that the draft has as
   * text: a table read along the way that reads this one back then gets their
   * names, never their ids (`asSeen` in table-links.mjs). A link the draft has
   * stays one, for what it would show is still asked. So it is with an older
   * text of a table with rows of its own (`revisionId`, `store`): its cells
   * follow its newest version.
   */
  async function asStoredIn(tx, d, read, { revisionId, store } = {}) {
    let { table, behind = null } = await readAs(tx, { d, ...read });
    if (!behind && store?.kind === "table" && revisionId !== d.headRevisionId) {
      const head = await storedOtherwise(tx, read.table, d.id, textOf(tx));
      if (head.retyped.size) {
        behind = { documentId: d.id, ...head };
        table = asInPublic(read.table, head.retyped);
      }
    }
    if (!behind) return { d, table: read.table };
    const columns = read.table.columns.map((own, i) =>
      own.type === "link" ? own : table.columns[i],
    );
    return { d, table: { ...table, columns }, behind };
  }

  /** The questions of one table of a plan, with what `planTable` says beside them. */
  async function askTable(tx, actor, state, { d, revisionId }, going, gone) {
    const target = await targetOf(tx, state, d);
    const read = await definitionOf(tx, revisionId, d.id);
    if (!read) throw new TableRowsError("table-unreadable");
    const store = await storeOf(tx, d);
    const { graph, node } = await liveGraph(
      tx,
      actor,
      state,
      await asStoredIn(tx, d, read, { revisionId, store }),
      store?.id ?? null,
      await heldBy(tx, read.table, store),
    );
    const way = await waysOf(tx, { d, target });
    const asked = way.carries
      ? []
      : await questions(tx, actor, {
          d,
          table: read.table,
          graph,
          node,
          going,
          gone,
        });
    return { d, target, store, graph, way, asked };
  }

  /** `{ notShown }`: why values of different days cannot be shown, and what can be done instead. */
  function whyNotShown(d, { apart, labels, title, answers }) {
    if (!apart || apart === OTHER_CANNOT) return {};
    const too = answers.includes("publish")
      ? `, or publish ${title} itself`
      : "";
    return {
      notShown: `${d.title} shows ${listed(labels)} from ${title}, and ${apart}. Leave them out${too}.`,
    };
  }

  /**
   * Whether sending `d` leaves its rows where they are: it is changed in Public
   * itself, or `store`, what it shows, is that document's already. An answer
   * that came while the document was in the Trash is there too, and stays
   * private (`movedSql`).
   */
  const rowsStay = (d, target, store) =>
    Boolean(target) && (target.id === d.id || store?.ownerId === target.id);

  /**
   * How many private answers keep the rows of `d` from moving, or stay out of
   * its copy: 0 for who is not shown them, and where nothing is asked of them,
   * for rows that stay (`rowsStay`) and a change that carries none.
   */
  async function answersInPlan(tx, actor, state, { d, target, store, way }) {
    if (way.carries || rowsStay(d, target, store)) return 0;
    const n = await privateAnswers(tx, store?.id);
    return n && (await readsAnswers(tx, actor, state, d.id)) ? n : 0;
  }

  async function planTable(
    tx,
    actor,
    state,
    { d, target, store, graph, way, asked },
  ) {
    const before = target?.publicationId
      ? await shownBefore(tx, target.id, target.publicationId)
      : null;
    const count = store ? await rowsIn(tx, store.id) : 0;
    return {
      documentId: d.id,
      title: d.title,
      rowCount: count,
      privateAnswers: await answersInPlan(tx, actor, state, {
        d,
        target,
        store,
        way,
      }),
      way: way.way,
      ways: [...way.ways],
      inPublic: await inPublicNow(tx, d, graph),
      sources: asked.map((one) => {
        const why = whyNotShown(d, one);
        return {
          documentId: one.documentId,
          title: one.title,
          mine: one.mine,
          kind: one.kind,
          columns: one.labels,
          usedRows: one.used.length,
          rowCount: one.rowCount,
          // The day of a copy further behind only to who may show it.
          ...(one.answers.includes("show") || why.notShown
            ? valuesOfDay([one])
            : one.countedOn),
          sourceColumns: one.sourceLabels,
          shownColumns: one.kind === "rows" ? one.shownLabels : [],
          answers: one.answers,
          before: answeredBefore(before, one),
          ...withNotes(one.notes),
          ...why,
        };
      }),
    };
  }

  /**
   * The answer given for a source last time, for the dialog to start from.
   * Only one that is still offered; `show` only while nothing more would be
   * shown than then: what is newly exposed is always answered anew.
   */
  function answeredBefore(before, one) {
    const answer = before?.answers.sources?.[one.documentId] ?? null;
    if (!one.answers.includes(answer)) return null;
    if (answer !== "show") return answer;
    const has = new Set(
      before.shown?.sources
        .get(one.documentId)
        ?.table.columns.map(({ key }) => key),
    );
    const old = new Map(
      (before.table?.columns ?? []).map((column) => [column.key, column]),
    );
    const same =
      (one.kind === "numbers" || one.shownKeys.every((key) => has.has(key))) &&
      one.columns.rollups.every(
        (column) =>
          before.shown?.numbers?.types[column.key] &&
          old.has(column.key) &&
          meaning(old.get(column.key)) === meaning(column),
      );
    return same ? answer : null;
  }

  /** The answers and copies a publication of `documentId` shows, or null when it was sent without. */
  async function shownBefore(tx, documentId, publicationId) {
    const { rows } = await tx.query(
      `SELECT a.answers, p.revision_id, p.revision_document_id FROM publications p
         JOIN table_publication_answers a ON a.proposal_id=p.proposal_id
        WHERE p.id=$1::uuid AND p.document_id=$2::uuid`,
      [publicationId, documentId],
    );
    if (!rows.length) return null;
    return {
      answers: rows[0].answers,
      table: (
        await definitionOf(
          tx,
          rows[0].revision_id,
          rows[0].revision_document_id,
        )
      )?.table,
      shown: await shownIn(tx, { documentId, publicationId, tenantId }),
    };
  }

  async function keepAnswers(tx, proposalId, answers) {
    await tx.query(
      "INSERT INTO table_publication_answers(proposal_id, answers) VALUES ($1::uuid, $2::jsonb)",
      [proposalId, JSON.stringify(answers)],
    );
  }

  /**
   * The stores a copy is taken from, held until the proposal is written:
   * `Map<storeId, change number>`. Tables first, then copies, each in id
   * order: a delete takes its table before the table's copies, and then, in
   * one list by id, all copies with a cell made from its rows
   * (`emptyCopiedCells`, table-rows.mjs; `erase_table_rows` the same).
   */
  async function hold(tx, ids) {
    const { rows } = await tx.query(
      "SELECT id, change_seq FROM table_stores WHERE id=ANY($1::uuid[]) ORDER BY kind<>'table', id FOR NO KEY UPDATE",
      [[...new Set(ids)]],
    );
    return new Map(rows.map((row) => [row.id, Number(row.change_seq)]));
  }

  /** The date a copy read from older copies keeps (`valuesFrom`, table-published.mjs): the oldest, or none when all are live. */
  const valuesOfDay = (read) => {
    const [asOf] = read.flatMap((one) => one?.asOf ?? []).sort();
    return asOf ? { asOf } : {};
  };

  /**
   * DG-590: how many rows a store has for everybody. Every number said on the
   * way to Public tells what will be public, so private answers are left out,
   * for their owner too; only `privateAnswers` counts them.
   */
  const rowsIn = async (tx, storeId) =>
    (
      await tx.query(
        `SELECT (s.row_count - ${unseenSql(tx, storeId, null, "s")})::int AS n FROM table_stores s WHERE s.id=$1::uuid`,
        [storeId],
      )
    ).rows[0]?.n ?? 0;

  /** An empty copy. `from` is the table whose rows it takes, never another copy of them: a delete there finds it by that name. */
  async function newStore(
    tx,
    {
      kind,
      shownIn: document,
      from,
      proposalId,
      shown,
      of = null,
      view = null,
    },
  ) {
    const id = randomUUID();
    await tx.query(
      "INSERT INTO table_stores(id, tenant_id, kind, shown_in, source_store_id, proposal_id, shown_columns, source_document_id, source_view) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::uuid, $6::uuid, $7::jsonb, $8::uuid, $9::text)",
      [
        id,
        tenantId,
        kind,
        document,
        from,
        proposalId,
        shown
          ? JSON.stringify({
              ...shown,
              // A copy of the table itself keeps its day alone.
              ...(shown.columns
                ? { columns: shown.columns.map(storedColumn) }
                : {}),
            })
          : null,
        of,
        view,
      ],
    );
    return id;
  }

  /** Counts a filled copy, and refuses one the workspace has no room for. */
  async function settle(tx, storeId) {
    const { rows } = await tx.query(
      `UPDATE table_stores s SET row_count=x.n, bytes=x.bytes, tail=x.tail
         FROM (SELECT count(*) AS n, COALESCE(sum(octet_length(cells::text)), 0) AS bytes, COALESCE(max(position), 0) AS tail
                 FROM table_rows WHERE store_id=$1::uuid) x
        WHERE s.id=$1::uuid
      RETURNING (SELECT COALESCE(sum(w.row_count), 0) FROM table_stores w WHERE w.tenant_id=s.tenant_id AND w.id<>s.id) + x.n AS total`,
      [storeId],
    );
    if (Number(rows[0].total) > limits.rowsPerWorkspace)
      throw new TableRowsError("capacity-exceeded", {
        limit: "rowsPerWorkspace",
        max: limits.rowsPerWorkspace,
      });
  }

  /**
   * Every row of a table as it stands, under its own id (the rows' links go
   * on naming it, and an erased row leaves the copy), private answers left
   * behind. The columns the publication does not have never come along.
   *
   * A name Atlas took for a link (`p`) stays behind: it was taken when the
   * link was made, by a definition that may since have changed, and could be a
   * person's id. A copy needs none: a row that is there is named, sorted and
   * searched by its name now (`linkCells`, `viaOf` in table-links.mjs), and
   * one that is gone takes its name along. A text someone typed stays.
   */
  async function copyTable(tx, actor, { from, to, keys, links }) {
    await runStatement(
      tx,
      `INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by)
         SELECT $2::uuid, r.id, r.position,
                COALESCE((SELECT jsonb_object_agg(e.key, CASE WHEN e.key<>ALL($5::text[]) OR jsonb_typeof(e.value)<>'array' THEN e.value ELSE (
                    SELECT COALESCE(jsonb_agg(CASE WHEN n.entry->'p'='true'::jsonb THEN n.entry || '{"t":""}'::jsonb ELSE n.entry END ORDER BY n.at), '[]'::jsonb)
                      FROM jsonb_array_elements(e.value) WITH ORDINALITY AS n(entry, at)) END)
                   FROM jsonb_each(r.cells) e WHERE e.key=ANY($4::text[])), '{}'::jsonb),
                $3::uuid, $3::uuid
           FROM table_rows r WHERE r.store_id=$1::uuid AND NOT r.private_answer`,
      [from, to, actor.id, keys, links],
    );
    await runStatement(
      tx,
      `INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id)
         SELECT $2::uuid, k.row_id, k.column_key, k.target_store_id, k.target_row_id
           FROM table_links k JOIN table_rows r ON r.store_id=$2::uuid AND r.id=k.row_id
          WHERE k.store_id=$1::uuid AND k.column_key=ANY($3::text[])`,
      [from, to, keys],
    );
  }

  /**
   * DG-593: a value as a column of a fixed copy keeps it (`fixedColumns`),
   * undefined for none. Read as a number or as text, a cell of which one part
   * cannot be used (somebody unknown here, for one) is empty as a whole: the
   * rest would read as all of it, and a live chart leaves it out too.
   */
  function fixedValue(column, value, names) {
    const { as } = column;
    const list = [value]
      .flat()
      .filter((one) => one !== undefined && one !== null && one !== "");
    if (as === "number")
      return list.length === 1 && typeof list[0] === "number"
        ? list[0]
        : undefined;
    const usable = list
      .map((one) => readable(column, one, names))
      .filter(
        (one) => one !== undefined && one !== "" && typeof one !== "object",
      );
    if (as === "plain") return Array.isArray(value) ? usable : usable[0];
    if (usable.length < list.length) return undefined;
    return usable
      .map((one) => (typeof one === "boolean" ? (one ? "Yes" : "No") : one))
      .join("; ");
  }

  /** Worked-out values as cells of `columns`, an error or an empty one left out. */
  function plainCells(columns, values, names = new Map()) {
    const cells = {};
    for (const column of columns) {
      const { key, type, as, origin } = column;
      if (origin === "derived") continue;
      let value = values?.[key];
      if (as) value = fixedValue(column, value, names);
      else if (!Array.isArray(value)) value = readable(column, value, names);
      if (Array.isArray(value)) {
        const parts = value
          .filter((one) => one !== null && typeof one !== "object")
          .map((one) => (as ? one : readable(column, one, names)))
          .filter((one) => one !== undefined && one !== "");
        // An older copy's person column whose source gives several people by
        // now: joined, their ids would be stored as a text everyone reads.
        if (type === "person" && origin === "person" && parts.length > 1)
          continue;
        value = parts.join("; ");
      }
      // An error, a hidden value or one that does not fit its column stays out.
      if (value === undefined || value === null || typeof value === "object")
        continue;
      // So does one a fixed copy has no room for, a name being longer than an id.
      if (as && String(value).length > limits.charactersPerCell) continue;
      if (value !== "") cells[key] = type === "text" ? String(value) : value;
    }
    return prepareCells(
      new Map(columns.map((column) => [column.key, column])),
      cells,
      limits,
    ).set;
  }

  /** The keys of `columns` whose values a copy takes: the others are never read. */
  const filledKeys = (columns) =>
    columns.flatMap(({ key, origin }) => (origin === "derived" ? [] : [key]));

  async function addCopied(tx, actor, storeId, rows, start) {
    if (!rows.length) return;
    await runStatement(
      tx,
      `INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by)
         SELECT $1::uuid, x.id, x.position, x.cells, $3::uuid, $3::uuid
           FROM jsonb_to_recordset($2::jsonb) AS x(id uuid, position numeric, cells jsonb)
         ON CONFLICT (store_id, id) DO UPDATE SET cells=excluded.cells`,
      [
        storeId,
        JSON.stringify(
          rows.map(({ id, cells }, i) => ({
            id,
            cells,
            position: start + i + 1,
          })),
        ),
        actor.id,
      ],
    );
  }

  /**
   * DG-593: which rows of other tables the cells of `rows` (`[{ id, cells }]`,
   * taken from `node` for a copy) were worked out with (`rowsBehind` in
   * table-links.mjs), for `addOrigins`. A cell whose origins cannot be kept is
   * taken out of `rows`: no delete could ever empty it.
   */
  async function originsFor(graph, node, columns, rows, limit) {
    const { origins, unclear } = await graph.rowsBehind(
      node,
      new Map(
        columns.map(({ key }) => [
          key,
          rows
            .filter(({ cells }) => Object.hasOwn(cells, key))
            .map(({ id }) => id),
        ]),
      ),
      limit,
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const { rowId, key } of unclear) delete byId.get(rowId).cells[key];
    return origins;
  }

  /**
   * The key of `shown_columns` that names the tables the origins of a copy's
   * cells are in, as the restore locks them before the copy. It is the server's
   * alone: `copiesShown` and `copyRead` (table-published.mjs) answer named keys
   * only. None for no origins, nor beside `taken`, which names them already.
   */
  const originStores = (ids, { taken } = {}) =>
    taken || !ids.size ? {} : { originStores: [...ids].sort() };

  /** DG-593: the origins `list` (`rowsBehind`) of the cells of copy `storeId`. */
  async function addOrigins(tx, storeId, list) {
    for (let at = 0; at < list.length; at += ORIGINS_A_STATEMENT) {
      const some = list.slice(at, at + ORIGINS_A_STATEMENT);
      await runStatement(
        tx,
        `INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id)
           SELECT $1::uuid, x.* FROM unnest($2::uuid[], $3::text[], $4::uuid[], $5::uuid[]) AS x`,
        [
          storeId,
          some.map(({ rowId }) => rowId),
          some.map(({ key }) => key),
          some.map((one) => one.storeId),
          some.map(({ targetId }) => targetId),
        ],
      );
    }
  }

  /**
   * What the shown columns of a source are in its copy: plain values, whatever
   * worked them out. `origin` says what of a person's id each can show; a
   * "derived" one is there, and empty.
   */
  async function plainColumns(graph, target, keys) {
    const origins = await originsOf(graph, target, keys);
    const out = [];
    for (const key of keys) {
      const source = await graph.sourceOf(target, key);
      const { column } = source;
      // Only for us in the table itself: a column that shows it can be open.
      const { internal } = target.byKey.get(key);
      const single =
        !source.many && column.type !== "link" && source.type !== "link";
      const type = single ? source.type : "text";
      const { options } = type === "choice" ? graph.choicesOf(source) : {};
      out.push({
        key,
        label: column.label,
        type: type === "choice" && !options ? "text" : type,
        ...(options ? { options } : {}),
        origin: origins.get(key),
        ...(internal ? { internal } : {}),
      });
    }
    return out;
  }

  /**
   * DG-593: the columns of a fixed copy, `asked` being what each is read as
   * (`READ_AS`, undefined for its plain type). `as` says how its values are
   * kept (`fixedValue`): read as a number it is a number column; a worked-out
   * one read as a date or text is text, whatever its values are, unless it
   * shows one person a cell. Any other keeps its plain type.
   */
  async function fixedColumns(graph, target, asked) {
    const plain = await plainColumns(graph, target, [...asked.keys()]);
    return plain.map((column) => {
      // Everything but its choices, which only the plain type has.
      const { options: _options, ...bare } = column;
      const { key } = column;
      const type = asked.get(key);
      if (type === "number") return { ...bare, type, as: "number" };
      if (
        PLAIN_COLUMN_TYPES.includes(target.byKey.get(key).type) ||
        column.type === "person"
      )
        return column;
      if (type) return { ...bare, type: "text", as: "text" };
      return column.type === "text" ? { ...column, as: "plain" } : column;
    });
  }

  /** The names of the people that `values` show as text (`namesPeople`), by their ids. */
  async function peopleIn(tx, columns, values) {
    const ids = new Set();
    for (const { key } of columns.filter(namesPeople))
      for (const row of values)
        for (const one of [row?.[key]].flat())
          if (typeof one === "string" && PERSON_ID.test(one))
            ids.add(one.toLowerCase());
    if (!ids.size) return new Map();
    const { rows } = await tx.query(
      "SELECT id, display_name FROM subjects WHERE tenant_id=$1::uuid AND id::text=ANY($2::text[])",
      [tenantId, [...ids]],
    );
    return new Map(rows.map((row) => [row.id, row.display_name]));
  }

  /**
   * The rows of a source in use, with the columns shown and nothing else.
   * Of a choice column it keeps the choices these rows use: the others would
   * tell of rows that are not shown.
   *
   * DG-593: the copy also keeps which rows its cells were worked out with
   * (`originsFor`), so that they are emptied when one of them is deleted or
   * erased. The stores of these rows are held (`storesBehind`), so none goes
   * before the copy is whole.
   */
  async function copySource(tx, actor, { graph, one, storeId }) {
    const { columns } = one.shown;
    const from = new Set();
    let left = PUBLISH_LIMITS.originsPerCopy;
    const over = () =>
      refuse(
        "too-many-rows-shown",
        `The columns asked for of ${one.target.title} are made from too many rows of other tables. Show fewer rows or columns.`,
        "rows",
      );
    const used = new Map(columns.map(({ key }) => [key, new Set()]));
    for (let at = 0; at < one.used.length; at += PUBLISH_LIMITS.batch) {
      const ids = one.used.slice(at, at + PUBLISH_LIMITS.batch);
      const found = await graph.linkedRows(
        one.target,
        ids,
        filledKeys(columns),
        FOR_A_COPY,
      );
      const names = await peopleIn(tx, columns, [...found.values()]);
      const rows = ids.flatMap((id) =>
        found.has(id)
          ? [{ id, cells: plainCells(columns, found.get(id), names) }]
          : [],
      );
      const behind = await originsFor(graph, one.target, columns, rows, {
        most: left,
        over,
      });
      left -= behind.length;
      for (const origin of behind) from.add(origin.storeId);
      for (const { cells } of rows)
        for (const key of Object.keys(cells)) used.get(key).add(cells[key]);
      await addCopied(tx, actor, storeId, rows, at);
      await addOrigins(tx, storeId, behind);
    }
    await tx.query(
      "UPDATE table_stores SET shown_columns=$2::jsonb WHERE id=$1::uuid",
      [
        storeId,
        JSON.stringify({
          ...one.shown,
          ...originStores(from, one.shown),
          columns: columns.map(storedColumn).map(({ options, ...column }) => ({
            ...column,
            ...(options
              ? {
                  options: options.filter((name) =>
                    used.get(column.key).has(name),
                  ),
                }
              : {}),
          })),
        }),
      ],
    );
  }

  /**
   * The table `documentId` as `actor` reads it, `{ graph, target }`; refused
   * `not-found` when they may not. Its `document.read` (`publication.read`
   * for one in Public) is decided where a link to it is followed, so a copy
   * is taken through a table of one link that exists only here.
   */
  async function openSource(tx, actor, state, documentId) {
    const link = {
      key: "source",
      label: "Source",
      type: "link",
      table: `ws/${documentId}`,
    };
    const { graph, node } = await liveGraph(
      tx,
      actor,
      state,
      {
        d: {
          id: randomUUID(),
          title: "",
          version: 0,
          publishedAs: null,
          publicationId: null,
        },
        table: { title: "", columns: [link] },
      },
      null,
    );
    const { target } = await graph.sourceOf(node, link.key);
    if (!target) throw new StoreError("not-found");
    return { graph, target };
  }

  /**
   * The column `key` of `target` (`openSource`) as a fixed copy may read it,
   * the graph's source of it. Refused: none of that name, one that reads a
   * table the person cannot open or cannot be worked out, and one that a table
   * which is a fixed copy does not hold (`strays`).
   */
  async function readableColumn(tx, graph, target, key) {
    if (!target.byKey.has(key))
      throw refuse(
        "unknown-column",
        `${target.title} has no column "${key}".`,
        "columns",
      );
    const source = await graph.sourceOf(target, key);
    if (source.closed || source.error)
      throw refuse(
        "column-not-readable",
        source.closed
          ? `${source.column.label} in ${target.title} shows a table you cannot open.`
          : `${source.column.label} in ${target.title} cannot be worked out.`,
        "columns",
      );
    const behind = [...(await strays(graph, target, key))];
    const open = await publishedNow(tx, behind);
    if (behind.some((id) => target.copied || !open.has(id)))
      throw refuse(
        "column-not-readable",
        `${source.column.label} in ${target.title} comes from another table, and a fixed copy behind ${target.title} does not hold it.`,
        "columns",
      );
    return source;
  }

  /** The view `view` of `target`, refused when the table has none of that id. */
  function viewOf(target, view) {
    const found = (target.table.views ?? []).find(({ id }) => id === view);
    if (!found)
      throw refuse(
        "unknown-view",
        `${target.title} does not have this view any more.`,
        "view",
      );
    return found;
  }

  /** The columns the view `view` (null: none) keeps and orders its rows by, each once. */
  const keysOfView = (target, view) => {
    if (view === null) return [];
    const { filters, sort } = viewOf(target, view);
    return [
      ...new Set([
        ...(filters ?? []).map(({ key }) => key),
        ...(sort ? [sort.key] : []),
      ]),
    ];
  };

  /**
   * The stores that working out the columns `keys` of `target` reads, at any
   * distance: `{ read, held, kept, own, without, readBack }`. `read` holds the one of
   * each table met (its rows, or the fixed copy that answers for them) and of
   * the totals a copy holds, `held` the tables behind such copies as well,
   * those the copies `kept` say their cells were worked out with included
   * (`originStoresOf`), `own` those of `read` that are a table's own rows, no
   * copy, and `without` the tables without one so far,
   * `Map<documentId, { title, publishedAs }>`, `publishedAs` their place in
   * Public as the graph read it.
   * `readBack` is whether a column leads back to rows of `target` itself, or
   * reads all of them at once (ALLROWS), so that one row shows something of
   * another; the link by which a total finds its own row does not. What is
   * closed, or no column, adds nothing.
   */
  async function storesBehind(tx, graph, target, keys) {
    const read = new Set();
    const held = new Set();
    const kept = new Set();
    const own = new Set();
    const without = new Map();
    let readBack = false;
    const met = new Map();
    const queue = [];
    const meet = (node, key = null, joins = false) => {
      if (!met.has(node)) {
        met.set(node, new Set());
        if (node.storeId) {
          read.add(node.storeId);
          held.add(node.storeId);
          if (node.given) kept.add(node.storeId);
          if (!node.copied && node.storeId === node.linkStoreId)
            own.add(node.storeId);
        } else if (!node.linkStoreId && !node.given)
          without.set(node.documentId, {
            title: node.title,
            // Only a draft with a place in Public has `leaves` (`nodeRows`),
            // and then that place is its first other name.
            publishedAs: node.leaves ? node.aliases[0] : null,
          });
        if (node.linkStoreId) held.add(node.linkStoreId);
      }
      if (key === null) return;
      // Met first as the link of a total, it is looked at again as a column.
      const as = `${joins ? "joins" : "shown"} ${key}`;
      if (met.get(node).has(as)) return;
      met.get(node).add(as);
      queue.push([node, key, joins]);
    };
    meet(target);
    for (const key of keys) meet(target, key);
    while (queue.length) {
      const [node, key, joins] = queue.shift();
      const { column, numbers, target: to } = await graph.sourceOf(node, key);
      if (!column) continue;
      if (numbers) {
        read.add(numbers.storeId);
        held.add(numbers.storeId);
        kept.add(numbers.storeId);
      }
      if (column.type === "formula") {
        for (const one of node.plan.reads.get(key) ?? []) meet(node, one);
        if (
          node.plan.wholeTable.has(key) &&
          node.linkStoreId === target.linkStoreId
        )
          readBack = true;
      }
      if (column.type === "lookup") meet(node, column.via);
      if (!to) continue;
      if (!joins && to.linkStoreId && to.linkStoreId === target.linkStoreId)
        readBack = true;
      if (column.type === "link") meet(to, await graph.nameKeyOf(to));
      if (column.type === "lookup") meet(to, column.column);
      if (column.type === "rollup") {
        meet(to, column.link ?? null, true);
        for (const one of [column.column, column.where?.key])
          meet(to, one ?? null);
      }
    }
    for (const id of await originStoresOf(tx, kept)) held.add(id);
    return { read, held, kept, own, without, readBack };
  }

  /** The tables that the copies `ids` of plain values say their cells were worked out with. */
  async function originStoresOf(tx, ids) {
    if (!ids.size) return [];
    const { rows } = await tx.query(
      "SELECT DISTINCT target_store_id AS id FROM table_links WHERE store_id=ANY($1::uuid[])",
      [[...ids]],
    );
    return rows.map(({ id }) => id);
  }

  /**
   * The table `sourceDocumentId` opened (`openSource`) with the stores behind
   * `columns` and what the view `view` uses (`storesBehind`). A table that has
   * never had a row gets its store, so that none can come in beside the copy.
   *
   * Not one that is in Public, nor the draft of one: an empty store there would
   * pass for the rows of the table, so those of its draft could never move to
   * Public, or the draft would not show those added in Public. It is refused,
   * `no-rows-yet`, whether or not the draft has rows, which its readers must
   * not learn here. One that was published since the graph read it gets none
   * either: `createStore` ends this try, and that error leaves the whole
   * transaction (see `holdSources`), never only this round.
   */
  async function openStores(
    tx,
    actor,
    state,
    { sourceDocumentId, columns, view = null },
  ) {
    const of = String(sourceDocumentId).toLowerCase();
    // Each round makes the stores the one before did not find.
    for (let round = 0; round < 3; round += 1) {
      const { graph, target } = await openSource(tx, actor, state, of);
      const viewKeys = keysOfView(target, view);
      const keys = columns.map((column) =>
        typeof column === "string" ? column : column.key,
      );
      const stores = await storesBehind(tx, graph, target, [
        ...keys,
        ...viewKeys,
      ]);
      if (!stores.without.size) return { graph, target, stores, viewKeys };
      for (const documentId of [...stores.without.keys()].sort()) {
        const { title, publishedAs } = stores.without.get(documentId);
        if (publishedAs !== null || (await draftsOf(tx, documentId)).length)
          throw refuse(
            "no-rows-yet",
            `${title} has no rows yet, so a fixed copy cannot show anything of it. Leave it out, or try again once it has rows.`,
            "columns",
          );
        await createStore(tx, { tenantId, documentId, publishedAs });
      }
    }
    throw new StoreError("transaction-retry-required");
  }

  /**
   * Holds `held` (`storesBehind`) and answers their change numbers, as `hold`.
   * The stores are looked up before they can be held, so one may have gone: a
   * table published again in between has another copy now. Then nothing is
   * taken, and the same request can be sent again.
   *
   * A fixed copy that is read may also outlive the table it was taken from,
   * which was removed from the Trash for good. No later try finds that table,
   * and no delete in it could reach a new copy, so this is refused for good:
   * `source-removed`. So is a table whose own rows were removed for good while
   * this waited for them. The words name no table, as the one that is gone may
   * be one this person never read.
   */
  async function holdStores(tx, stores) {
    const numbers = await hold(tx, stores.held);
    await allThere(tx, stores, numbers, ({ own }) =>
      refuse(
        "source-removed",
        own
          ? "A table these values come from has been deleted for good. Nothing new can be copied from it."
          : "Some of these rows are a fixed copy, and the table they were copied from has been deleted for good. Nothing new can be copied from them.",
        "columns",
      ),
    );
    return numbers;
  }

  /**
   * Whether `numbers` (`hold`) has all of `held`, and each table that the copies
   * read name by now (`kept`: a row confirmed for Public in between can bring
   * one along). Throws what `removed` answers when a table behind a copy, or one
   * that is read itself (`{ own: true }`), is gone for good, else that the
   * request can be sent again.
   */
  async function allThere(tx, { read, held, kept, own }, numbers, removed) {
    const missing = [...held].filter((id) => !numbers.has(id));
    if (!missing.length) {
      if ((await originStoresOf(tx, kept)).every((id) => numbers.has(id)))
        return;
      throw new StoreError("transaction-retry-required");
    }
    // A copy makes way for a newer one; a table's own rows only go for good.
    if (missing.some((id) => own.has(id))) throw removed({ own: true });
    // Only the copies, now held, can say that the table behind them is gone.
    if (!missing.some((id) => read.has(id))) {
      const { rows } = await tx.query(
        "SELECT DISTINCT source_store_id AS id FROM table_stores WHERE id=ANY($1::uuid[]) AND source_store_id=ANY($2::uuid[])",
        [[...read], missing],
      );
      const named = new Set(rows.map(({ id }) => id));
      if (missing.every((id) => named.has(id))) throw removed({ own: false });
    }
    throw new StoreError("transaction-retry-required");
  }

  /**
   * DG-593: holds, until the transaction ends, the stores of every table that
   * the fixed copies `copies` (`[{ sourceDocumentId, columns, view }]`, as
   * `takeFixedCopy` takes them) will read, all at once and in the one order of
   * `hold`. Called once, before anything else is read for them, also for a
   * single copy: then the rows `viewRows` answers are those the copy takes.
   * Refuses `not-found` for a table `actor` cannot open, `unknown-view`,
   * `source-removed`, and `transaction-retry-required` when a store has gone
   * meanwhile (`holdStores`). It answers
   * nothing: change numbers do not leave this module.
   *
   * The caller runs its WHOLE transaction in `repeatOnTypeChange`
   * (table-type-check.mjs): the decision about rights, this, `viewRows`,
   * `mayShowAll` and the copies. A table published meanwhile ends the try with
   * `typesChanged`, and the next one decides everything anew. So the caller
   * catches nothing in between, and keeps no id, row id or change number of an
   * earlier try outside of it.
   */
  async function holdSources(tx, actor, state, copies) {
    const all = [];
    for (const copy of copies)
      all.push((await openStores(tx, actor, state, copy)).stores);
    await holdStores(tx, allStores(all));
  }

  /** Several answers of `storesBehind` as one, for `holdStores`. */
  const allStores = (list) =>
    Object.fromEntries(
      ["read", "held", "kept", "own"].map((set) => [
        set,
        new Set(list.flatMap((stores) => [...stores[set]])),
      ]),
    );

  const walkOf = (tx, graph, target) =>
    createColumnWalk(tx, graph, target, definitionOf);

  /**
   * DG-593: what of the fixed copy `{ sourceDocumentId, view, columns }` is made
   * from a column only for us: `[{ key, place, reason, from? }]`, empty when
   * nothing is. `place` is `column`, `filter` or `sort`; `reason` and `from` are
   * those of a file for a customer (`createColumnWalk`), `from` naming only
   * columns `actor` may read. A filter or a sort counts as well when the rows it
   * keeps or orders say something about a private answer. It decides no right
   * to show anything (`mayShowAll`).
   */
  async function internalUse(
    tx,
    actor,
    state,
    { sourceDocumentId, view = null, columns },
  ) {
    const of = String(sourceDocumentId).toLowerCase();
    const { graph, target } = await openSource(tx, actor, state, of);
    const walk = await walkOf(tx, graph, target);
    const out = [];
    const ask = async (key, place) => {
      await readableColumn(tx, graph, target, key);
      const why = await walk.why(key);
      if (why) out.push({ key, place, ...why });
      else if (place !== "column" && (await walk.givesAway(key)))
        out.push({ key, place, reason: "private-answers" });
    };
    for (const key of new Set(
      columns.map((column) =>
        typeof column === "string" ? column : column.key,
      ),
    ))
      await ask(key, "column");
    if (view !== null) {
      const { filters, sort } = viewOf(target, view);
      for (const key of new Set((filters ?? []).map((one) => one.key)))
        await ask(key, "filter");
      if (sort) await ask(sort.key, "sort");
    }
    return out;
  }

  /**
   * `used` of `takenOf`: every column that the columns `keys` and those of the
   * view, `viewKeys`, are worked out from, themselves too. Refused when one is
   * only for us, whatever the caller asked before. Where a column was read
   * otherwise than any definition of its table says (a fixed copy holds its
   * values), all that say it count together.
   */
  async function usedColumns(tx, graph, target, { keys, viewKeys }) {
    const walk = await walkOf(tx, graph, target);
    for (const key of keys)
      if (await walk.why(key))
        throw refuse(
          "column-internal",
          `${target.byKey.get(key).label} in ${target.title} is only for us, or is made from a column that is.`,
          "columns",
        );
    for (const key of viewKeys)
      if (await walk.givesAway(key))
        throw refuse(
          "view-uses-internal",
          `This view of ${target.title} uses ${target.byKey.get(key).label}, which is only for us or is made from a column that is.`,
          "view",
        );
    for (const [asked, path] of [
      [keys, "columns"],
      [viewKeys, "view"],
    ])
      for (const key of asked) {
        const whole = await walk.wholeTableValue(key);
        if (whole)
          throw refuse(
            WHOLE_TABLE_VALUE,
            wholeTableSentence(target, key, whole, path),
            path,
          );
      }
    return usedOf(walk.visited());
  }

  /** The columns of `target`'s own cells for the row store: as they are stored, whatever the reader's text says. */
  const storedColumns = ({ columns, behind }) =>
    columns
      .map((column) => {
        const shown = behind?.retyped.get(column.key)?.shown;
        return shown ? { ...shown, key: column.key } : column;
      })
      .filter(({ type }) => PLAIN_COLUMN_TYPES.includes(type));

  /**
   * DG-593: the rows the view `view` (null: every row, in the table's order) of
   * table `sourceDocumentId` keeps for `actor`, in its order: `{ rowIds }`, for
   * `takeFixedCopy`. A private answer is never one of them. More than `limit`
   * are refused (`too-many-rows-shown`), never cut. A view that keeps the rows of
   * whoever looks ("me") has no rows that are right for everyone, so it is
   * refused (`view-uses-me`); so is one that uses a column `actor` cannot read.
   *
   * It asks neither whether these rows may be shown (`mayShowAll`) nor whether
   * the view uses a column only for us (`internalUse`), and holds nothing:
   * `holdSources` comes first.
   */
  async function viewRows(
    tx,
    actor,
    state,
    { sourceDocumentId, view = null, limit = PUBLISH_LIMITS.rowsPerSource },
  ) {
    const of = String(sourceDocumentId).toLowerCase();
    const { graph, target } = await openSource(tx, actor, state, of);
    let filter = [];
    let sort = null;
    const keys = keysOfView(target, view);
    if (view !== null) {
      for (const key of keys) await readableColumn(tx, graph, target, key);
      const access = await graph.access(target);
      graph.refuseHidden(access, keys);
      const shown = viewOf(target, view);
      const columns = storedColumns(target);
      const people = new Set([
        ...graph.personKeys(access),
        ...columns
          .filter(({ type }) => type === "person")
          .map(({ key }) => key),
      ]);
      const conditions = viewConditions(
        shown,
        (key) => (target.sources.get(key) ?? target.byKey.get(key))?.type,
      );
      if (
        conditions.some(
          ({ key, value }) => value === FILTER_ME && people.has(key),
        )
      )
        throw refuse(
          "view-uses-me",
          `This view of ${target.title} shows each person their own rows. Choose a view that shows everyone the same.`,
          "view",
        );
      filter = filterInPublic(conditions, target.behind, target);
      if (shown.sort)
        sort = {
          key: shown.sort.key,
          dir: shown.sort.desc === true ? "desc" : "asc",
        };
    }
    if (!filter || !target.storeId) return { rowIds: [] };
    // A number too large ends the transaction when the database works a
    // formula out, so it does that only for a table too large to do here.
    const noSql = (await rowsIn(tx, target.storeId)) <= FORMULA_SORT_ROWS_MAX;
    const formulas = await graph.sources(target, keys, { noSql });
    const rowIds = [];
    let after = null;
    do {
      const page = await readPage(tx, {
        storeId: target.storeId,
        columns: storedColumns(target),
        filter,
        sort,
        after,
        limit: PAGE_MAX,
        formulas,
      });
      rowIds.push(...page.rows.map(({ id }) => id));
      if (rowIds.length > limit)
        throw refuse(
          "too-many-rows-shown",
          `This shows more than ${limit.toLocaleString("en-US")} rows of ${target.title}. Show fewer of them.`,
          "rows",
        );
      after = page.next;
    } while (after);
    return { rowIds };
  }

  /**
   * DG-593: whether `actor` may show everyone in Public values of every table
   * in `ids` (the `reads` of `takeFixedCopy`): each is theirs and holds no
   * private answer, or is itself the published table (`copyRight`). Yes or no
   * for all together, so that it tells nothing of a table they cannot open.
   */
  const mayShowAll = async (tx, actor, ids) =>
    (await copyRight(tx, actor, [...new Set(ids)])).barred.length === 0;

  /**
   * DG-593: takes the fixed copy of table `sourceDocumentId` that the
   * document `shownIn` shows once request `proposalId` is published, in the
   * caller's transaction: the columns `columns` of the rows `rowIds`, in that
   * order (an id given twice counts at its first place), or of every row in
   * the table's own order. Answers `{ storeId, rowCount, reads, published,
   * notes }`, `notes` a sentence for the publisher on each column that stays empty
   * because it is made from a person's id (`emptyNotes`).
   *
   * A column is its key, or `{ key, type }` with what it is read as (number,
   * date or text): the copy then holds what a chart draws from the table
   * itself (`fixedColumns`). A value that does not fit is left empty.
   *
   * A request has one copy a view of a table: `view` is the view's id, or null
   * for the table without a view. It only names the copy. It is not looked up
   * here, and nothing of it is applied: the caller works out which rows it
   * shows, in which order, and which columns. A key that is no column is
   * refused, and so is a column that reads a table `actor` cannot open or that
   * cannot be worked out, and one that a table which is itself a fixed copy
   * does not hold (`strays`; behind a live table one that is itself the published
   * table is none). A copy keeps one day, so columns of different days are refused. A
   * row that is gone or holds a private answer is left out; a column that was
   * not asked for is not stored.
   *
   * Checked here: `actor` may read the table. NOT checked here, and the
   * caller's to decide first:
   *
   * - `shownIn` and `proposalId` are this tenant's, and belong together: the
   *   database has no key that would refuse another's;
   * - `actor` may send or publish `shownIn` by `proposalId`;
   * - `actor` may show this table to the new readers. Reading it is not
   *   enough: as for `show` (`questions`), it and every table its columns
   *   read or name rows of (`reads`) is theirs and holds no private answers,
   *   or is itself the published table, where everyone in Public may read it
   *   (`copyRight`), never somebody else's draft of it (so not `openToAll`). `reads` is for
   *   checking that afterwards, in the same transaction, where a refusal
   *   takes the copy back;
   * - nothing is approved here. Behind a live table the version of a table
   *   published in Public now counts as today (`publishedValues`), and
   *   `published` names those relied on, `{ documentId: publicationId }`,
   *   empty for most copies. With `chartRevisionId` that includes those only
   *   the view's filter and order read, as a row that is there or not tells
   *   something of them too; `taken` keeps the same ones. The caller keeps it
   *   with its request, on the server alone. Its approval holds those
   *   documents (`keepPublished`) and refuses the whole request unless each
   *   is in Public for everyone and still has that very publication, as
   *   `stillOpen` does for `whilePublished`. One that publishes without an
   *   approval does the same in the transaction that publishes.
   *
   * For a chart `chartRevisionId` is the version of it that is sent. Then, and
   * only then, the copy keeps how it was taken (`takenOf` in
   * table-published.mjs), so that `recheckCopies`, `newerRows` and
   * `waitingCopyOf` can answer for it. `view` is then looked up in the table:
   * one that is gone is refused, and the columns it filters and sorts by count
   * in `reads` and are checked as the others are. A column made from one only
   * for us is refused as well (`internalUse` says it beforehand, with names).
   * Without `chartRevisionId` there is no `column-internal` and no check for
   * single values out of a whole table, and nothing is kept that the recheck
   * at the approval could go by. A caller that shows such a copy to others
   * must decide both itself.
   *
   * It locks the stores of every table its columns read until the transaction
   * ends, tables first, then copies, each in id order. One of them gone since it
   * was looked up refuses with `transaction-retry-required`, and a fixed copy
   * whose own table was deleted for good with `source-removed`. A caller that takes
   * several copies, or works out the rows before, calls `holdSources` for all of
   * them first: two requests that take the same tables the other way round
   * would wait for each other. Either way the whole transaction runs in
   * `repeatOnTypeChange`, the decision about rights included, and nothing of an
   * earlier try is kept: no id, row id or change number (`holdSources`).
   */
  async function takeFixedCopy(
    tx,
    actor,
    state,
    {
      shownIn: document,
      proposalId,
      sourceDocumentId,
      view = null,
      columns,
      rowIds = null,
      chartRevisionId = null,
    },
  ) {
    const of = String(sourceDocumentId).toLowerCase();
    // What a view keeps its rows by counts where the copy is checked again.
    const { graph, target, stores, viewKeys } = await openStores(
      tx,
      actor,
      state,
      {
        sourceDocumentId: of,
        columns,
        view: chartRevisionId === null ? null : view,
      },
    );
    const asked = new Map();
    for (const column of columns) {
      const { key, type } =
        typeof column === "string" ? { key: column } : column;
      if (type !== undefined && !READ_AS.includes(type))
        throw refuse(
          "bad-column-type",
          `The column "${key}" can be read as ${listed(READ_AS)} only.`,
          "columns",
        );
      if (asked.has(key) && asked.get(key) !== type)
        throw refuse(
          "column-twice",
          `The column "${key}" is asked for twice, as different types.`,
          "columns",
        );
      asked.set(key, type);
    }
    const keys = [...asked.keys()];
    if (!keys.length)
      throw refuse(
        "no-columns",
        `Say which columns of ${target.title} to show.`,
        "columns",
      );
    const reads = new Set([of]);
    const from = new Map();
    for (const key of keys) {
      const source = await readableColumn(tx, graph, target, key);
      for (const id of source.shows) reads.add(id);
      from.set(source.column.label, [
        ...(from.get(source.column.label) ?? []),
        ...(await readFrom(graph, target, key)),
      ]);
    }
    // What the view picks and orders the rows by is relied on as what is shown
    // is. Its days say nothing of the values, so they never count.
    const picked = [];
    for (const key of viewKeys) {
      for (const id of (await readableColumn(tx, graph, target, key)).shows)
        reads.add(id);
      picked.push(...(await readFrom(graph, target, key)));
    }
    const { relied, now } = await publishedValues(tx, [
      ...[...from.values()].flat(),
      ...picked,
    ]);
    for (const [label, read] of from) from.set(label, now(read));
    const values = [...from.values()].flat();
    if (daysIn(values).length > 1)
      throw refuse(
        "different-days",
        `The columns asked for of ${target.title} have values of different days: ${daysSaid(
          [...from].map(([label, read]) => [label, daysIn(read)]),
        )}. One fixed copy keeps one day, so leave out those of the other days.`,
        "columns",
      );
    const numbers = await holdStores(tx, stores);
    const { rows: had } = await tx.query(
      "SELECT 1 FROM table_stores WHERE shown_in=$1::uuid AND proposal_id=$2::uuid AND source_document_id=$3::uuid AND source_view IS NOT DISTINCT FROM $4::text",
      [document, proposalId, of, view],
    );
    if (had.length)
      throw refuse(
        "copy-twice",
        view === null
          ? `This request already has its copy of ${target.title}.`
          : `This request already has its copy of this view of ${target.title}.`,
        "columns",
      );
    const wanted = rowIds && [
      ...new Set(rowIds.map((id) => String(id).toLowerCase())),
    ];
    const { rows } = await tx.query(
      `SELECT id FROM table_rows WHERE store_id=$1::uuid AND NOT private_answer
          AND ($2::uuid[] IS NULL OR id=ANY($2::uuid[]))
        ORDER BY position, id LIMIT $3`,
      [target.storeId, wanted, PUBLISH_LIMITS.rowsPerSource + 1],
    );
    if (rows.length > PUBLISH_LIMITS.rowsPerSource)
      throw refuse(
        "too-many-rows-shown",
        `A fixed copy shows at most ${PUBLISH_LIMITS.rowsPerSource.toLocaleString("en-US")} rows of ${target.title}. Show fewer of them.`,
        "rows",
      );
    const there = new Set(rows.map(({ id }) => id));
    // `copySource` gives each row its place in this list.
    const used = wanted ? wanted.filter((id) => there.has(id)) : [...there];
    const shown = {
      documentId: of,
      title: target.title,
      columns: await fixedColumns(graph, target, asked),
      ...valuesOfDay(values),
    };
    const notes = emptyNotes(target.title, shown.columns);
    // `copySource` writes this object again, so it is whole from the start.
    if (chartRevisionId !== null) {
      // The table itself behind each fixed copy that is read. Of the chart's
      // own, a row that goes matters only where another one shows something of it.
      const own = new Set([target.storeId, target.linkStoreId]);
      const counts = (id) => stores.readBack || !own.has(id);
      shown.taken = {
        chartRevisionId: String(chartRevisionId).toLowerCase(),
        seqs: Object.fromEntries(
          [...stores.read].map((id) => [id, String(numbers.get(id))]),
        ),
        behind: Object.fromEntries(
          [...stores.held]
            .filter((id) => !stores.read.has(id) && counts(id))
            .map((id) => [id, String(numbers.get(id))]),
        ),
        erased: await erasedIn(tx, [...stores.held].filter(counts)),
        published: {
          ...Object.fromEntries(
            (await copyRight(tx, actor, [...reads])).whileOpen.map((id) => [
              id,
              null,
            ]),
          ),
          ...relied,
        },
        notes: shown.columns.flatMap(({ key, origin }) =>
          origin === "derived" ? [{ code: MADE_FROM_PERSON, column: key }] : [],
        ),
        used: await usedColumns(tx, graph, target, { keys, viewKeys }),
        readBack: stores.readBack,
      };
    }
    const storeId = await newStore(tx, {
      kind: "source",
      shownIn: document,
      from: target.linkStoreId,
      proposalId,
      shown,
      of,
      view,
    });
    await copySource(tx, actor, {
      graph,
      one: { shown, used, target },
      storeId,
    });
    await settle(tx, storeId);
    await stillAsRead(tx, graph);
    return {
      storeId,
      rowCount: used.length,
      reads: [...reads],
      published: relied,
      notes,
    };
  }

  /** `definitionsNow` for one decision: each table is read once. */
  function familiesNow(tx) {
    const families = new Map();
    return async (documentId) => {
      if (!families.has(documentId))
        families.set(
          documentId,
          await definitionsNow(tx, definitionOf, documentId).catch((error) => {
            // A version that went while this asked is one nobody can read.
            if (error?.code !== "not-found") throw error;
            return { tables: [], readable: [] };
          }),
        );
      return families.get(documentId);
    };
  }

  /** What the fixed copies `storeIds` keep of how they were taken: `Map<storeId, { of, taken }>`, `taken` null when it is not whole. */
  async function keptWith(tx, storeIds) {
    if (!storeIds.length) return new Map();
    const { rows } = await tx.query(
      "SELECT id, source_document_id, shown_columns->'taken' AS taken FROM table_stores WHERE id=ANY($1::uuid[]) AND tenant_id=$2::uuid AND source_document_id IS NOT NULL",
      [storeIds, tenantId],
    );
    return new Map(
      rows.map((row) => [
        row.id,
        {
          of: row.source_document_id,
          taken: takenOf({ taken: row.taken }),
        },
      ]),
    );
  }

  /**
   * DG-593: whether the fixed copies `storeIds` of a request (`waitingCopyOf`)
   * may still be published, asked at its approval: `Map<storeId, code|null>`,
   * null for yes. Nobody's right is asked, and the approver may not know these
   * tables, so a code names none. Nor is a code for the approver: which one it
   * is already says something of a table they may not open. The caller (the
   * charts' part) answers them one neutral sentence for every code, and keeps
   * the code for the publisher. The first of these that holds:
   *
   * - `copy-missing`: there is no such copy, or what is kept with it is not whole;
   * - `table-gone`, `table-in-trash`: a table it took a value from, or chose
   *   its rows by;
   * - `table-not-readable`: a definition of one that cannot be read, which may
   *   mark anything as only for us;
   * - `column-internal`: a column it used is only for us now, in the draft or as
   *   published;
   * - `column-whole-table-value`: a formula it used takes single values out of
   *   its whole table now;
   * - `column-gone`, `column-changed`: no definition of its table has it any
   *   more, or none works it out as it was;
   * - `source-left-public`: a table that was shown only because everyone may
   *   read it in Public is not there any more, or was published again where
   *   that counts.
   *
   * Rows are not compared (`newerRows`), nor whether the view keeps others now.
   *
   * It holds the documents of all those tables, in id order, until the
   * transaction ends. So it comes before the copies are held (`holdCopies`).
   */
  async function recheckCopies(tx, { storeIds }) {
    const read = await keptOf(tx, storeIds);
    await keepPublished(tx, read.documents);
    return stillGoing(tx, read);
  }

  /**
   * DG-593: the same question with the same codes for a page that only reads
   * (the review of a chart): it holds nothing and writes nothing, so it works
   * in `store.read`. Nobody's right is asked. The codes stay on the server:
   * with any of them the caller closes the rows, and says no more than that.
   * The answer can be out of date a moment later, so the approval still asks
   * `recheckCopies`.
   */
  async function copiesStillGo(tx, { storeIds }) {
    return stillGoing(tx, await keptOf(tx, storeIds));
  }

  /** What `stillGoing` looks at: the copies `ids`, what each keeps (`kept`), all of it that is `whole`, and the `documents` it names. */
  async function keptOf(tx, storeIds) {
    const ids = [...new Set(storeIds)];
    const kept = await keptWith(tx, ids);
    const whole = [...kept.values()].flatMap(({ taken }) => taken ?? []);
    const documents = [
      ...new Set(
        whole.flatMap(({ used, published }) => [
          ...used.map(({ documentId }) => documentId),
          ...Object.keys(published),
        ]),
      ),
    ];
    return { ids, kept, whole, documents };
  }

  /** The rules of `recheckCopies` and `copiesStillGo`. It holds nothing: `recheckCopies` did before. */
  async function stillGoing(tx, { ids, kept, whole, documents }) {
    const { rows } = documents.length
      ? await tx.query(
          "SELECT id, deleted_at IS NOT NULL AS in_trash FROM documents WHERE id=ANY($1::uuid[])",
          [documents],
        )
      : { rows: [] };
    const inTrash = new Map(rows.map((row) => [row.id, row.in_trash]));
    const open = await publishedItself(tx, [
      ...new Set(whole.flatMap(({ published }) => Object.keys(published))),
    ]);
    const familyOf = familiesNow(tx);
    const reasonOf = async (taken) => {
      if (!taken) return "copy-missing";
      const { used, published } = taken;
      if (used.some(({ documentId }) => !inTrash.has(documentId)))
        return "table-gone";
      if (used.some(({ documentId }) => inTrash.get(documentId)))
        return "table-in-trash";
      const found = new Set();
      for (const { documentId, column, meaning: was } of used) {
        const { tables } = await familyOf(documentId);
        const now = tables.flatMap(({ columns }) =>
          columns.filter(({ key }) => key === column),
        );
        if (!tables.length) found.add("table-not-readable");
        else if (now.some(({ internal }) => internal))
          found.add("column-internal");
        else if (!now.length) found.add("column-gone");
        else if (singleValuesNow(now, was)) found.add(WHOLE_TABLE_VALUE);
        else if (
          meaningOfAll(now) !== was &&
          now.every((one) => meaningOf(one) !== was)
        )
          found.add("column-changed");
      }
      if (
        Object.entries(published).some(
          ([id, publicationId]) =>
            !open.has(id) ||
            (publicationId !== null && open.get(id) !== publicationId),
        )
      )
        found.add("source-left-public");
      return RECHECKED.find((code) => found.has(code)) ?? null;
    };
    const out = new Map();
    for (const id of ids)
      out.set(id, await reasonOf(kept.get(id)?.taken ?? null));
    return out;
  }

  /**
   * DG-593: holds every fixed copy that request `proposalId` took, in the order
   * of `hold`, until the transaction ends: a delete in a table waits, or was
   * seen. An approval calls it after `recheckCopies` and before its first
   * `moveFixedCopies`, and looks for the copies (`waitingCopyOf`) after it.
   */
  async function holdCopies(tx, { proposalId }) {
    const { rows } = await tx.query(
      "SELECT id FROM table_stores WHERE proposal_id=$1::uuid AND tenant_id=$2::uuid AND source_document_id IS NOT NULL",
      [proposalId, tenantId],
    );
    await hold(
      tx,
      rows.map(({ id }) => id),
    );
  }

  /**
   * How many rows were ever erased in each of the stores `ids`, `{ storeId:
   * "2" }`, by their receipts. An erase takes the changes of its row along and
   * leaves the change number as it was.
   */
  async function erasedIn(tx, ids) {
    if (!ids.length) return {};
    const { rows } = await tx.query(
      "SELECT s.id, (SELECT count(*) FROM table_erasures e WHERE e.store_id=s.id)::text AS erased FROM unnest($1::uuid[]) AS s(id)",
      [ids],
    );
    return Object.fromEntries(rows.map(({ id, erased }) => [id, erased]));
  }

  /**
   * DG-593: whether the tables behind the fixed copy `storeId` hold something
   * newer than it, waiting or published: yes or no, never how much. Of the
   * chart's own table a row added, changed or brought back counts; a deleted
   * row does not, as it left the copy at once, unless a value of another row
   * may come from it (`readBack`: a link within the table, a formula over all
   * of its rows, or a total of it in another table that is read here). A
   * private answer never counts: it is never in a copy. Of the other tables it
   * read every change counts. An erased row leaves no change behind, so the
   * receipts are counted (`erased`), of the chart's own table where a deleted
   * row counts; they do not say what was erased, so there a private answer
   * counts as well. Where it
   * read a table's fixed copy in Public, a row deleted from that table counts
   * too (`behind`): it left that copy, and every cell here made from it. Yes as
   * well where it cannot be told: the changes since are not all kept any more
   * (they are for 90 days), another copy stands for a table now, or what is
   * kept with the copy is not whole.
   *
   * Nobody's right is asked: a reviewer may not open the chart's table and
   * still gets this plain yes or no. Whether the table is in the Trash is not
   * asked here.
   */
  async function newerRows(tx, { storeId }) {
    const kept = (await keptWith(tx, [storeId])).get(storeId);
    if (!kept?.taken) return true;
    const { seqs, behind, erased, readBack } = kept.taken;
    const { rows: at } = await tx.query(
      "SELECT id, version, published_as, publication_id FROM documents WHERE id=$1::uuid",
      [kept.of],
    );
    const own = at.length
      ? await storeOf(tx, {
          id: at[0].id,
          version: at[0].version,
          publishedAs: at[0].published_as,
          publicationId: at[0].publication_id,
        })
      : null;
    if (own && !Object.hasOwn(seqs, own.id)) return true;
    const others = Object.entries(seqs).filter(([id]) => id !== own?.id);
    const { rows: now } = await tx.query(
      "SELECT id, change_seq::text AS seq FROM table_stores WHERE id=ANY($1::uuid[])",
      [others.map(([id]) => id)],
    );
    const seqOf = new Map(now.map((row) => [row.id, row.seq]));
    if (others.some(([id, seq]) => seqOf.get(id) !== seq)) return true;
    /** Whether the store in `s` has a change `counts` keeps, or not all changes, since `seq`. */
    const since = (seq, counts) =>
      `(EXISTS (SELECT 1 FROM table_row_changes h WHERE h.store_id=s.id AND h.seq>${seq}
                   AND (${counts})
                   AND NOT (COALESCE(h.after, h.before) ? '${PRIVATE_KEY}'))
         OR (s.change_seq>${seq} AND NOT EXISTS (
               SELECT 1 FROM table_row_changes h WHERE h.store_id=s.id AND h.seq<=${seq}+1)))`;
    const held = Object.keys(behind);
    if (held.length) {
      const { rows: found } = await tx.query(
        `SELECT COALESCE(bool_or(${since("b.seq", "h.after IS NULL")}), false)
                OR count(*)<cardinality($1::uuid[]) AS gone
           FROM unnest($1::uuid[], $2::bigint[]) AS b(id, seq) JOIN table_stores s ON s.id=b.id`,
        [held, held.map((id) => behind[id])],
      );
      if (found[0]?.gone !== false) return true;
    }
    const receipts = await erasedIn(tx, Object.keys(erased));
    if (Object.keys(erased).some((id) => receipts[id] !== erased[id]))
      return true;
    // A fixed copy never gets a row.
    if (own?.kind !== "table") return false;
    const { rows } = await tx.query(
      `SELECT ${since("$2::bigint", "h.after IS NOT NULL OR $3::boolean")} AS newer
         FROM table_stores s WHERE s.id=$1::uuid`,
      [own.id, seqs[own.id], readBack],
    );
    return rows[0]?.newer !== false;
  }

  /**
   * DG-593: the approval published the draft `from` as `to`: the fixed copies
   * request `proposalId` took for it are that document's from now on.
   * `toProposalId` is the request its publication names when that is one of
   * its own (a chart published with the document that holds it). Without this
   * call no reader finds them.
   *
   * It comes before `drop`, which an approval runs at its end and which takes
   * every copy that is not yet with its publication. The copies of a part
   * whose publication stays as it was are dropped, never moved: that
   * publication has its own, and a second one of the same view of a table is
   * refused by the unique index.
   *
   * The caller holds the request's lock, so no copy is still being taken for
   * it. The id order below holds for this one call: an approval that moves
   * the copies of several documents locks all of the request's copies in id
   * order before its first call.
   */
  async function moveFixedCopies(
    tx,
    { proposalId, from, to, toProposalId = proposalId },
  ) {
    // In id order, as a delete locks the copies it takes rows out of.
    await tx.query(
      `SELECT id FROM table_stores
        WHERE proposal_id=$1::uuid AND shown_in=$2::uuid AND source_document_id IS NOT NULL
        ORDER BY id FOR NO KEY UPDATE`,
      [proposalId, from],
    );
    await tx.query(
      `UPDATE table_stores SET shown_in=$3::uuid, proposal_id=$4::uuid
        WHERE proposal_id=$1::uuid AND shown_in=$2::uuid AND source_document_id IS NOT NULL`,
      [proposalId, from, to, toProposalId],
    );
  }

  /**
   * The added-up values of every row, without the rows behind them. The largest
   * and the smallest are the value of one row, so the copy keeps which one
   * (`originsFor`), as `copySource` does.
   */
  async function copyNumbers(tx, actor, { graph, node, columns, storeId }) {
    const keys = filledKeys(columns);
    let left = PUBLISH_LIMITS.originsPerCopy;
    const over = () =>
      refuse(
        "too-many-rows-shown",
        `The largest and smallest values in ${node.title} are made from too many rows of other tables. Leave these columns out.`,
        "rows",
      );
    const from = new Set();
    let after = null;
    for (let at = 0; ; at += PUBLISH_LIMITS.batch) {
      const { rows } = await tx.query(
        "SELECT id FROM table_rows WHERE store_id=$1::uuid AND NOT private_answer AND ($2::uuid IS NULL OR id > $2::uuid) ORDER BY id LIMIT $3",
        [node.storeId, after, PUBLISH_LIMITS.batch],
      );
      if (!rows.length) break;
      const values = await graph.valuesOf(
        node,
        keys,
        rows.map(({ id }) => ({ id, cells: {} })),
        FOR_A_COPY,
      );
      const added = rows.map(({ id }, i) => ({
        id,
        cells: plainCells(columns, values[i]),
      }));
      const behind = await originsFor(graph, node, columns, added, {
        most: left,
        over,
      });
      left -= behind.length;
      for (const origin of behind) from.add(origin.storeId);
      await addCopied(tx, actor, storeId, added, at);
      await addOrigins(tx, storeId, behind);
      after = rows.at(-1).id;
      if (rows.length < PUBLISH_LIMITS.batch) break;
    }
    if (from.size)
      await tx.query(
        "UPDATE table_stores SET shown_columns=shown_columns || $2::jsonb WHERE id=$1::uuid",
        [storeId, JSON.stringify(originStores(from))],
      );
  }

  /** The author's answers as `Map<documentId, answer>`; one source is answered once. */
  function answersGiven(list) {
    const given = new Map();
    for (const { source, answer } of list ?? []) {
      const id = source.replace(/^ws\//, "").toLowerCase();
      if (!ANSWERS.includes(answer))
        throw refuse("answer-not-offered", `${answer} is no answer here.`);
      if (given.has(id))
        throw refuse("answer-twice", "One table is answered twice.");
      given.set(id, answer);
    }
    return given;
  }

  /** Each question without an answer, or with one it does not offer, in words that name what is shown. */
  function requireAnswers(d, asked, given, isCopy) {
    const problems = [];
    for (const one of asked) {
      const answer = given.get(one.documentId);
      if (answer !== undefined && one.answers.includes(answer)) continue;
      const where = one.title ?? "a table you cannot open";
      const shows = `${d.title} shows ${listed(one.labels)} from ${where}`;
      const ways = {
        show: one.asOf
          ? `show them as in the fixed copy of ${dayOf(one.asOf)}`
          : "show them as they are today",
        "leave-out": "leave them out",
        publish: `publish ${where} too`,
      };
      problems.push({
        code: answer === undefined ? "answer-missing" : "answer-not-offered",
        path: "sourceAnswers",
        message: `${shows}, ${
          !one.mine
            ? "which is not yours to show"
            : one.missing
              ? isCopy
                ? "which this fixed copy does not hold"
                : `which a fixed copy behind ${where} does not hold in full`
              : one.apart
                ? `and ${one.apart}`
                : "which the new readers cannot open"
        }. Say whether to ${one.answers
          .map((name) => ways[name])
          .join(", or ")} (source ${one.documentId}).${
          one.drafts.length
            ? ` To show them, link to the published table ${listed(one.drafts)} instead of its draft.`
            : ""
        }`,
      });
    }
    if (problems.length) throw tableProblems(problems);
  }

  /**
   * A document was sent: for a table, or each table of its own, checks the
   * answers and takes the copies they need, in the proposal's transaction.
   * `submitAlso(documentId, revisionId, trip)` sends a source answered
   * `publish` into the same folder; `trip` is what those requests share.
   */
  async function submitted(
    tx,
    actor,
    state,
    { d, target, folderId, revisionId, proposalId, rows, sourceAnswers },
    submitAlso,
    trip = null,
  ) {
    const open = await inPublic(tx, state, folderId);
    const one = d.kind === "table";
    const own = open && !one ? await ownTables(tx, d) : [];
    const gone = open && !one ? await goneFrom(tx, d, target) : [];
    if (!open || !(one || own.length)) {
      if (rows !== undefined || sourceAnswers !== undefined)
        throw refuse(
          "not-asked",
          "Only a table, or a document that holds tables, takes these answers, and only on its way to Public.",
          rows === undefined ? "sourceAnswers" : "rows",
        );
      if (gone.length)
        await keepAnswers(tx, proposalId, { tables: {}, order: [], gone });
      // Once in Public as a fixed copy, now in a folder: it still shows that one.
      if (one && target)
        await fitsCopy(
          tx,
          target.id,
          { d, revisionId },
          namesOf([{ d, target }]),
        );
      return;
    }
    const root = trip === null;
    trip ??= {
      going: new Set(),
      gone: new Set(),
      given: answersGiven(sourceAnswers),
      used: new Set(),
    };
    for (const id of gone) trip.gone.add(id);
    const going = [];
    if (one) going.push({ d, target, revisionId });
    else
      for (const table of own)
        going.push({
          d: table,
          target: await targetOf(tx, state, table),
          revisionId: table.headRevisionId,
        });
    const names = namesOf(going);
    for (const part of going) {
      // None of them is asked about another: they go together.
      trip.going.add(part.d.id);
      Object.assign(part, await waysOf(tx, part));
      // The fixed copy shown stays. The approval asks again (`published`).
      if (part.carries) await fitsCopy(tx, part.target.id, part, names);
    }
    const taking = going.filter((part) => !part.carries);
    if (!taking.length && (rows !== undefined || sourceAnswers !== undefined))
      throw refuse(
        "not-asked",
        `${(target ?? d).title} is published by someone else, so your change goes with the rows it already shows.`,
      );
    const chosen = rows ?? bookWay(taking);
    for (const part of taking) {
      if (rows !== undefined && !part.ways.includes(rows))
        throw refuse(
          "way-fixed",
          part.isCopy
            ? `${part.d.title} is itself a fixed copy, so it can go to Public only as a fixed copy.`
            : `${part.target.title} is already in Public ${part.ways[0] === "copy" ? "as a fixed copy" : "as the table itself"}, and that stays.`,
          "rows",
        );
      part.rows = part.ways.includes(chosen) ? chosen : part.ways[0];
      const read = await storeOf(tx, part.d);
      // Its new copy is taken from the fixed copy it shows itself.
      if (read?.kind === "copy") await fitsCopy(tx, part.d.id, part, names);
      // A table changed in Public itself that has no rows there stays without
      // a store: an empty one would pass for its rows, and those of its draft
      // could never move there.
      const bare =
        !read &&
        part.target?.id === part.d.id &&
        (await draftsOf(tx, part.d.id)).length > 0;
      part.store =
        read?.id ??
        (bare
          ? null
          : (
              await createStore(tx, {
                tenantId,
                documentId: part.d.id,
                publishedAs: part.d.publishedAs ?? null,
              })
            ).storeId);
      // The table whose rows these are, also when they are read from a copy.
      part.original = read?.sourceId ?? part.store;
      part.behind = read;
    }
    // All of them before the first copy is taken: one answer counts for each.
    for (const part of taking)
      part.asking = await askOf(tx, actor, state, part, trip);
    offerOneDay(taking.map(({ asking }) => asking.asked));
    // A request that is refused for its answers holds nothing.
    for (const { d: table, asking } of taking)
      requireAnswers(table, asking.asked, trip.given, asking.node.copied);
    for (const part of taking)
      part.sources = await sourcesRead(tx, part.asking, trip.given);
    // The stores of all of them at once, in the one order of `hold`, before the
    // first copy is taken. A table read from its own fixed copy is held with
    // the table behind it: the new copy is named after that one, and a delete
    // there must wait, or it would miss the copy and leave its row in Public.
    // So must one in any table that a value shown is worked out with.
    const held = taking.length
      ? await hold(
          tx,
          taking
            .flatMap(({ original, store, sources }) => [
              original,
              store,
              ...sources.held,
            ])
            .filter(Boolean),
        )
      : new Map();
    // First of all that is checked with them held, and before a copy is made.
    const orphan = going.find(
      ({ behind, original }) => behind?.kind === "copy" && !held.has(original),
    );
    const [removed] =
      !orphan && taking.length < going.length
        ? await goneOriginals(tx, {
            documentIds: going.flatMap((part) =>
              part.carries ? [part.target.id] : [],
            ),
          })
        : [];
    // Named as the sender has it: the table that they send.
    const refusedPart =
      orphan ??
      going.find(({ target }) => removed && target?.id === removed.id);
    if (orphan || removed)
      throw goneOriginalRefusal(
        { title: refusedPart?.d.title ?? null, kind: removed?.kind ?? "copy" },
        { inside: !one },
      );
    const tables = {};
    const also = [];
    for (const part of going) {
      const taken = part.carries
        ? await carried(tx, part, trip)
        : await takeTable(
            tx,
            actor,
            state,
            { ...part, proposalId, names, held },
            trip,
          );
      also.push(...(taken?.also ?? []));
      if (taken)
        tables[part.d.id] = {
          ...taken.entry,
          ...(one
            ? {}
            : {
                title: part.d.title,
                revisionId: part.revisionId,
                base: part.target?.publicationId ?? null,
              }),
        };
    }
    if (one) {
      if (tables[d.id]) await keepAnswers(tx, proposalId, tables[d.id]);
    } else
      await keepAnswers(tx, proposalId, {
        ...(chosen ? { rows: chosen } : {}),
        tables,
        order: own.map(({ id }) => id),
        gone,
      });
    for (const { documentId, head } of also)
      if (!trip.going.has(documentId)) {
        trip.going.add(documentId);
        if (!(await waiting(tx, documentId)))
          await submitAlso(documentId, head, trip);
      }
    if (root)
      for (const documentId of trip.given.keys())
        if (!trip.used.has(documentId))
          throw refuse(
            "not-asked",
            `${d.title} asks nothing about the table ${documentId}.`,
          );
  }

  /** The documents sent, by the ones they change: a copy names itself in its links. */
  const namesOf = (parts) =>
    new Map(
      parts.flatMap(({ d, target }) => (target ? [[d.id, target.id]] : [])),
    );

  /** Refuses a text that reads the fixed copy table `documentId` shows as something else (`keepsCopy`). */
  async function fitsCopy(tx, documentId, { d, revisionId }, names) {
    const read = await definitionOf(tx, revisionId, d.id);
    if (read) await keepsCopy(tx, documentId, read.table, { names });
  }

  /** A change to a table someone else published: it goes with what that table shows. */
  async function carried(tx, { d, target, revisionId }, trip) {
    const read = await definitionOf(tx, revisionId, d.id);
    if (!read) throw new TableRowsError("table-unreadable");
    await covered(tx, target, read.table, target.publicationId, trip.going);
    return d.parentDocumentId ? { entry: { carries: true } } : null;
  }

  /** What one table of a request is asked, and how it is read: `{ read, graph, node, asked }`. */
  async function askOf(
    tx,
    actor,
    state,
    { d, revisionId, store, behind: storeShown },
    { going, gone },
  ) {
    const read = await definitionOf(tx, revisionId, d.id);
    if (!read) throw new TableRowsError("table-unreadable");
    const { graph, node } = await liveGraph(
      tx,
      actor,
      state,
      await asStoredIn(tx, d, read, {
        revisionId,
        // Without one so far, its first rows are its own.
        store: storeShown ?? { kind: "table" },
      }),
      store,
      await heldBy(tx, read.table, storeShown),
    );
    const asked = await questions(tx, actor, {
      d,
      table: read.table,
      graph,
      node,
      going,
      gone,
    });
    return { read, graph, node, asked };
  }

  /** The questions `asked` that are answered by showing the values, where that is offered. */
  const shownOf = (asked, given) =>
    asked.filter(
      ({ documentId, answers }) =>
        given.get(documentId) === "show" && answers.includes("show"),
    );

  /**
   * DG-593: what of other tables the `columns` of the sent table `node` are
   * worked out from: `{ singles, used }`. `singles` are those columns that hold
   * single values out of a whole table: a deleted row of it is not known to the
   * cell that shows it, so nothing could empty that cell. The walk is the one
   * charts ask (`createColumnWalk`). It starts at the table as it is sent, so a
   * formula of its own counts only where another table reads it: its own are
   * worked out when somebody reads it, never copied. `used`, by label, is kept
   * for the approval (`wholeAtApproval`).
   */
  async function wholeIn(tx, graph, node, columns) {
    const walk = await createColumnWalk(tx, graph, node, definitionOf, {
      asSent: true,
    });
    const singles = [];
    const used = [];
    for (const { key, label } of columns) {
      if (await walk.singlesIn(key)) singles.push(label);
      // The first is the column itself, which is no formula.
      used.push({ label, used: usedOf(walk.visited(key).slice(1)) });
    }
    return { singles, used };
  }

  /**
   * DG-593: asks again, when request `proposalId` is approved, what `wholeIn`
   * asked when it was sent, for each of its tables: a formula may have changed
   * since. A request sent before this was asked kept no list (`used`), so its
   * text is followed through the definitions the tables have today. Refused, the
   * request stays as it is, and its author has to send it again. Nobody's right
   * is asked, and only columns of the table sent are named.
   */
  async function wholeAtApproval(tx, { proposalId, answers }) {
    const familyOf = familiesNow(tx);
    const entries = answers.tables
      ? Object.entries(answers.tables)
      : [[null, answers]];
    for (const [id, entry] of entries) {
      const shown = Object.entries(entry.sources ?? {}).flatMap(
        ([documentId, answer]) => (answer === "show" ? [documentId] : []),
      );
      if (!shown.length) continue;
      const labels = [];
      if (entry.used)
        for (const { label, used } of entry.used) {
          for (const { documentId, column, meaning: was } of used) {
            const now = (await familyOf(documentId)).readable.flatMap(
              ({ columns }) => columns.filter(({ key }) => key === column),
            );
            if (!singleValuesNow(now, was)) continue;
            labels.push(label);
            break;
          }
        }
      else {
        const sent = await sentText(tx, { proposalId, id, entry });
        if (!sent) continue;
        const sources = sourcesOf(sent.table, await ownNames(tx, sent.d));
        const walk = await createColumnWalk(
          tx,
          null,
          asDefined(sent.d.id, sent.table),
          definitionOf,
          { asSent: true },
        );
        for (const documentId of shown)
          for (const { key, label } of columnsOf(
            sources.get(documentId) ?? NO_COLUMNS,
          ))
            if (await walk.singlesIn(key)) labels.push(label);
      }
      if (labels.length)
        throw refuse(
          WHOLE_TABLE_VALUE,
          wholeColumnsSentence(labels, entry.title, true),
          null,
        );
    }
  }

  /** The table `id` of request `proposalId` as it was sent (null: the one document sent): `{ d, table }`, or null. */
  async function sentText(tx, { proposalId, id, entry }) {
    const { rows } = await tx.query(
      `SELECT d.id, d.published_as, COALESCE($3::uuid, p.submitted_revision_id) AS revision_id
         FROM proposals p JOIN documents d ON d.id=COALESCE($2::uuid, p.submitted_document_id)
        WHERE p.id=$1::uuid`,
      [proposalId, id, id === null ? null : (entry.revisionId ?? null)],
    );
    if (!rows.length) return null;
    const [{ id: documentId, published_as: publishedAs, revision_id }] = rows;
    const read = await definitionOf(tx, revision_id, documentId);
    return read && { d: { id: documentId, publishedAs }, table: read.table };
  }

  /** The stores behind all that the copies of one table of a request take (`storesBehind`). */
  async function sourcesRead(tx, { graph, node, asked }, given) {
    const all = [];
    for (const { target, columns, shownKeys } of shownOf(asked, given)) {
      if (columns.links.length)
        all.push(await storesBehind(tx, graph, target, shownKeys));
      if (columns.rollups.length)
        all.push(
          await storesBehind(
            tx,
            graph,
            node,
            columns.rollups.map(({ key }) => key),
          ),
        );
    }
    return allStores(all);
  }

  /**
   * `source-removed` in words for the author: the columns of their own table
   * that are made from a fixed copy whose table is gone for good. That table is
   * not named: it may be one they never read. Each column is followed from
   * where `sourcesRead` starts: a total from the sent table, whose rows it adds
   * up by, a link and a looked-up value from the table they show. So the sent
   * table's own rows count only for a column that needs them. `own`: a table
   * that is read itself is gone, not one behind a fixed copy.
   */
  async function removedFor(tx, { graph, node, asked }, given, held, own) {
    const labels = [];
    for (const { target, columns } of shownOf(asked, given)) {
      const { links, lookups, rollups } = columns;
      const ways = [
        ...links.map(({ label }) => [label, target, null]),
        ...lookups.map(({ label, column }) => [label, target, column]),
        ...rollups.map(({ label, key }) => [label, node, key]),
      ];
      for (const [label, from, key] of ways) {
        const stores = await storesBehind(tx, graph, from, [
          key ?? (await graph.nameKeyOf(from)),
        ]);
        if ([...stores.held].some((id) => !held.has(id))) labels.push(label);
      }
    }
    const several = labels.length !== 1;
    const named = labels.length
      ? `The ${several ? "columns" : "column"} ${listed(labels)}`
      : "Some columns";
    return refuse(
      "source-removed",
      `${named} ${own ? `${several ? "show" : "shows"} values of a table that has been deleted for good.` : `${several ? "are" : "is"} made from a fixed copy, and the table it was copied from has been deleted for good.`} Nothing new of ${several ? "them" : "it"} can go to Public. Leave ${several ? "them" : "it"} out, or remove ${several ? "these columns" : "this column"}.`,
      "sourceAnswers",
    );
  }

  /**
   * One table of a request, its answers checked: its copies taken.
   * `held` are the stores of the whole request (`hold`), `sources` those that
   * its own copies read (`sourcesRead`).
   * `{ entry, also }`: what the request keeps for it, and the tables its
   * author sends along (`{ documentId, head }`).
   */
  async function takeTable(
    tx,
    actor,
    state,
    {
      d,
      target,
      proposalId,
      rows: chosen,
      store,
      original,
      behind,
      asking,
      names,
      sources: stores,
      held,
    },
    trip,
  ) {
    const { given } = trip;
    const { read, graph, node, asked } = asking;
    for (const { documentId } of asked) trip.used.add(documentId);
    if (chosen === "move" && !rowsStay(d, target, behind)) {
      const n = await privateAnswers(tx, store);
      if (n)
        throw holdsPrivate(
          d.title,
          (await readsAnswers(tx, actor, state, d.id)) ? n : null,
        );
    }
    const showing = asked.filter(
      ({ documentId }) => given.get(documentId) === "show",
    );
    // Worked out first: what it answers is thrown in there.
    const missing = [...stores.held].filter((id) => !held.has(id));
    const removed = missing.length
      ? await removedFor(
          tx,
          asking,
          given,
          held,
          missing.some((id) => stores.own.has(id)),
        )
      : null;
    await allThere(tx, stores, held, () => removed);
    const taken = showing.flatMap(({ columns }) => columnsOf(columns));
    const { singles, used } = taken.length
      ? await wholeIn(tx, graph, node, taken)
      : { singles: [], used: [] };
    if (singles.length)
      throw refuse(
        WHOLE_TABLE_VALUE,
        wholeColumnsSentence(singles, d.title, false),
      );
    if (chosen === "copy") {
      // Only now, with the store held: no type can change after this.
      await fitsRows(tx, { d, table: read.table, store, behind, names });
      const size = await rowsIn(tx, store);
      if (size > PUBLISH_LIMITS.rowsPerCopy)
        throw refuse(
          "too-large-to-copy",
          `A fixed copy holds at most ${PUBLISH_LIMITS.rowsPerCopy.toLocaleString("en-US")} rows; ${d.title} has ${size.toLocaleString("en-US")}. Publish the table itself.`,
          "rows",
        );
      const to = await newStore(tx, {
        kind: "copy",
        shownIn: d.id,
        from: original,
        proposalId,
        // Read from an older copy, it keeps that one's day; else its own counts.
        shown: behind?.asOf ? valuesOfDay([behind]) : undefined,
      });
      const kept = read.table.columns.filter(
        ({ type }) => !["lookup", "rollup", "formula"].includes(type),
      );
      await copyTable(tx, actor, {
        from: store,
        to,
        keys: kept.map(({ key }) => key),
        links: kept.flatMap(({ key, type }) => (type === "link" ? [key] : [])),
      });
      await settle(tx, to);
    }
    for (const one of showing) {
      // Read again now that the stores are held: a link made since counts.
      one.used = await usedRows(
        tx,
        store,
        one.columns.links,
        one.target,
        PUBLISH_LIMITS.rowsPerSource + 1,
      );
      if (one.used.length > PUBLISH_LIMITS.rowsPerSource)
        throw refuse(
          "too-many-rows-shown",
          `${d.title} uses more than ${PUBLISH_LIMITS.rowsPerSource.toLocaleString("en-US")} rows of ${one.title}. Publish ${one.title} too, or leave it out.`,
        );
      if (!one.columns.links.length) continue;
      one.shown = {
        documentId: one.documentId,
        title: one.title,
        columns: await plainColumns(graph, one.target, one.shownKeys),
        ...one.rowsOfDay,
      };
      const from = one.target.linkStoreId;
      if (!from) continue;
      const to = await newStore(tx, {
        kind: "source",
        shownIn: d.id,
        from,
        proposalId,
        shown: one.shown,
      });
      await copySource(tx, actor, { graph, one, storeId: to });
      await settle(tx, to);
    }
    const added = showing.flatMap(({ columns }) => columns.rollups);
    // Without rows there is no total to keep.
    if (added.length && original) {
      const columns = await plainColumns(
        graph,
        node,
        added.map(({ key }) => key),
      );
      const to = await newStore(tx, {
        kind: "numbers",
        shownIn: d.id,
        from: original,
        proposalId,
        shown: {
          documentId: d.id,
          title: d.title,
          columns,
          ...valuesOfDay(showing.flatMap(({ totalsFrom }) => totalsFrom)),
        },
      });
      await copyNumbers(tx, actor, { graph, node, columns, storeId: to });
      await settle(tx, to);
    }
    if (showing.length) await stillAsRead(tx, graph);
    const sources = Object.fromEntries(
      asked.map(({ documentId }) => [documentId, given.get(documentId)]),
    );
    // A table sent in the same request goes to Public with its own.
    for (const documentId of sourcesOf(
      read.table,
      await ownNames(tx, d),
    ).keys())
      if (trip.going.has(documentId)) sources[documentId] ??= "publish";
    // Kept as they were when the copies were taken, for whoever decides.
    const notes = Object.fromEntries(
      showing.flatMap((one) =>
        one.notes.length ? [[one.documentId, one.notes]] : [],
      ),
    );
    const entry = {
      rows: chosen,
      seq: held.get(store),
      titles: Object.fromEntries(
        asked.flatMap(({ documentId, title }) =>
          title ? [[documentId, title]] : [],
        ),
      ),
      columns: Object.fromEntries(
        asked.map(({ documentId, labels }) => [documentId, labels]),
      ),
      // Said to the reviewer also when the copies have gone.
      days: Object.fromEntries(
        showing.flatMap(({ documentId, asOf }) =>
          asOf ? [[documentId, asOf]] : [],
        ),
      ),
      sources,
      ...(Object.keys(notes).length ? { notes } : {}),
    };
    // Kept on the server alone, as the two below.
    if (used.length) entry.used = used;
    const whileOpen = new Set(showing.flatMap((one) => one.whileOpen));
    if (whileOpen.size) entry.whileOpen = [...whileOpen];
    const relied = Object.assign(
      {},
      ...showing.map((one) => one.whilePublished),
    );
    if (Object.keys(relied).length) entry.whilePublished = relied;
    return {
      entry,
      also: asked.flatMap(({ documentId, head }) =>
        given.get(documentId) === "publish" ? [{ documentId, head }] : [],
      ),
    };
  }

  /** Whether a table is already waiting to go to Public. */
  async function waiting(tx, documentId) {
    const { rows } = await tx.query(
      `SELECT 1 FROM proposals p JOIN table_publication_answers a ON a.proposal_id=p.id
        WHERE p.submitted_document_id=$1::uuid AND p.status='submitted' LIMIT 1`,
      [documentId],
    );
    return rows.length > 0;
  }

  /**
   * Whether `table`, published without answers of its own, shows nothing its
   * readers do not already see: `{ answers }` of the publication before it,
   * or null when that one had none. A table it newly shows, or a column that
   * now works something else out, is refused in words. `together` are the
   * tables published at the same time. A source nobody was asked about was in
   * Public then; if it left since, its unchanged columns stand: nothing of it
   * was copied, so each reader sees there what they may open themselves.
   */
  async function covered(
    tx,
    target,
    table,
    publicationId,
    together = new Set(),
  ) {
    const before = publicationId
      ? await shownBefore(tx, target.id, publicationId)
      : null;
    const names = await ownNames(tx, target);
    const found = sourcesOf(table, names);
    const open = await openToAll(tx, [...found.keys()]);
    const old = new Map(
      (before?.table?.columns ?? []).map((column) => [column.key, column]),
    );
    const problems = [];
    for (const [documentId, columns] of found) {
      if (open.has(documentId) || together.has(documentId)) continue;
      const answer = before?.answers.sources?.[documentId];
      if (answer === "leave-out" || answer === "publish") continue;
      const source = before?.shown.sources.get(documentId);
      const has = new Set(source?.table.columns.map(({ key }) => key));
      const numbers = before?.shown.numbers?.types ?? {};
      const missing = columnsOf(columns).filter((column) => {
        const same =
          old.has(column.key) &&
          meaning(old.get(column.key)) === meaning(column);
        if (answer !== "show") return !same;
        if (column.type === "link") return !source;
        if (!same) return true;
        return column.type === "lookup"
          ? !has.has(column.column)
          : !numbers[column.key];
      });
      if (missing.length)
        problems.push({
          code: "answer-missing",
          path: `columns[${table.columns.indexOf(missing[0])}]`,
          message: `${listed(missing.map(({ label }) => label))} would show a table that not everyone here can open. Send ${target.title} for review and say what to show, or use a table in Public.`,
        });
    }
    if (problems.length && before) throw tableProblems(problems);
    return { before, open: !problems.length };
  }

  /**
   * Before the approval of a table's request shows anything: the values it
   * copied out of tables that were shown only because they were the published
   * ones in Public (`whileOpen`, kept on the server alone) go to Public only
   * while they still are. Otherwise the whole approval is refused and the
   * request stays as it is. The approver may not know those tables, so none
   * is named. A request sent before this was kept has no such list.
   *
   * `whilePublished` are the publications whose values counted as today's
   * (`publishedValues`): each has to be the one its table has in Public still.
   * Their documents are held first, so none changes before this is approved.
   */
  async function stillOpen(tx, { whileOpen = [], whilePublished = {} }) {
    const relied = Object.entries(whilePublished);
    await keepPublished(tx, Object.keys(whilePublished));
    const open = await publishedItself(tx, [
      ...new Set([...whileOpen, ...Object.keys(whilePublished)]),
    ]);
    if (whileOpen.some((id) => !open.has(id)))
      throw refuse(
        "source-left-public",
        "This shows values from a table that not everyone in Public can open any more. It has to be sent again.",
        null,
      );
    if (relied.some(([id, publicationId]) => open.get(id) !== publicationId))
      throw refuse(
        "source-left-public",
        "This shows values from a published table that was published again or left Public since. It has to be sent again.",
        null,
      );
  }

  /**
   * DG-593: every table store the approval of `proposalId` locks or changes,
   * held before it changes the first, in the one order of `hold`. What comes
   * after (`move`, `published`, `handOver`, `drop`, the cells that follow a
   * new text) then only takes stores it has already, in whatever order the
   * workbook shows its tables. An erase of a person's answers goes through its
   * tables by id too, so one of the two waits and no circle can close.
   *
   * `answers` are the request's, `documents` the one sent and the one it goes
   * to. Held are the stores of these and of the tables that go along, each
   * under its draft and its name in Public, the copies made for the request,
   * the older ones a new publication replaces, and the tables those were
   * copied from: an erase holds the table while it waits for its copy. A table
   * that leaves Public keeps its rows as they are, so it is not held.
   *
   * The caller holds the documents, so the list stays true once it is read.
   * A first row and a move by another approval both take the store's document
   * before the store, and the copies of a request are made when it is sent.
   * The published tables whose values count as today's are documents as well,
   * so they come first (`stillOpen` asks about them again).
   *
   * No table is written yet here, so this is where it is asked again whether a
   * copy would keep single values out of a whole table (`wholeAtApproval`), and
   * whether the table behind a copy of this request is gone for good
   * (`goneOriginals`), once those that are there are held.
   */
  async function holdAll(tx, { proposalId, answers, documents }) {
    const tables = answers.tables ?? {};
    await keepPublished(
      tx,
      new Set(
        [answers, ...Object.values(tables)].flatMap(({ whilePublished }) =>
          Object.keys(whilePublished ?? {}),
        ),
      ),
    );
    await wholeAtApproval(tx, { proposalId, answers });
    const { rows } = await tx.query(
      `WITH RECURSIVE places AS (
         SELECT unnest($2::uuid[]) AS id
         UNION SELECT d.published_as FROM documents d WHERE d.id=ANY($2::uuid[]) AND d.published_as IS NOT NULL),
       held AS (
         SELECT s.id, s.source_store_id FROM table_stores s
          WHERE s.document_id IN (SELECT id FROM places) OR s.proposal_id=$1::uuid
             OR (s.shown_in IN (SELECT id FROM places) AND s.source_document_id IS NULL)
         UNION SELECT s.id, s.source_store_id FROM table_stores s JOIN held h ON s.id=h.source_store_id)
       SELECT id FROM held`,
      [proposalId, [...new Set([...documents, ...Object.keys(tables)])]],
    );
    await hold(
      tx,
      rows.map(({ id }) => id),
    );
    const [removed] = await goneOriginals(tx, { proposalId });
    // Named as it was sent: the approver may not open the draft it is today.
    if (removed)
      throw goneOriginalRefusal(
        {
          ...removed,
          title: answers.tables
            ? (tables[removed.id]?.title ?? null)
            : removed.titles.sent,
        },
        { inside: Boolean(answers.tables) },
      );
  }

  /**
   * The approval made the new document `createdId` from `draft`, sent as
   * `title`: its rows, or their copy, go with it.
   */
  async function attach(tx, { actor, proposalId, draft, createdId, title }) {
    const answers = await publicationAnswers(tx, proposalId);
    if (!answers || draft.kind !== "table") return;
    await stillOpen(tx, answers);
    const moved =
      answers.rows === "move"
        ? await move(tx, actor, draft, createdId, title)
        : undefined;
    await tx.query(
      "UPDATE table_stores SET shown_in=$2::uuid WHERE proposal_id=$1::uuid AND kind<>'table' AND source_document_id IS NULL",
      [proposalId, createdId],
    );
    return moved;
  }

  /**
   * Table `draft` of the approved request `proposalId` is published as
   * `publicId` by the request `childId` of its own, made for it in this same
   * transaction: its entry, its copies and, the first time, its rows are
   * that table's from now on.
   */
  async function handOver(
    tx,
    { actor, proposalId, childId, entry, draft, publicId },
  ) {
    if (entry.carries) return;
    await stillOpen(tx, entry);
    const { rows, seq, titles, columns, days, sources, notes } = entry;
    await keepAnswers(tx, childId, {
      rows,
      seq,
      titles,
      columns,
      days,
      sources,
      ...(notes ? { notes } : {}),
    });
    await tx.query(
      `UPDATE table_stores SET shown_in=$3::uuid, proposal_id=$4::uuid
        WHERE proposal_id=$1::uuid AND shown_in=$2::uuid AND kind<>'table' AND source_document_id IS NULL`,
      [proposalId, draft.id, publicId, childId],
    );
    if (rows !== "move" || draft.id === publicId) return;
    const own = await tx.query(
      "SELECT 1 FROM table_stores WHERE document_id=$1::uuid",
      [publicId],
    );
    if (!own.rows.length) return move(tx, actor, draft, publicId, entry.title);
  }

  /**
   * One pointer: the table's only rows are the published document's from now
   * on. DG-593: and their cells follow that document's definition. They were
   * written by the draft's, which may have changed since it was sent. The
   * store is held, so the draft's definition is read as its last write left it.
   * `title` is the one the request holds: who approves is not told what the
   * draft is called by now, nor how many private answers it has.
   */
  async function move(tx, actor, draft, documentId, title) {
    const { rows } = await tx.query(
      "SELECT id FROM table_stores WHERE document_id=$1::uuid AND kind='table' FOR NO KEY UPDATE",
      [draft.id],
    );
    if (!rows.length) return;
    // A private form answer that came in since the request was made.
    if (await privateAnswers(tx, rows[0].id))
      throw holdsPrivate(title ?? "This table");
    await tx.query(
      "UPDATE table_stores SET document_id=$2::uuid, history_from=change_seq WHERE id=$1::uuid",
      [rows[0].id, documentId],
    );
    const { rows: heads } = await tx.query(
      "SELECT d.id, r.source_bytes AS bytes FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id IN ($1::uuid, $2::uuid)",
      [draft.id, documentId],
    );
    const text = (id) => {
      const head = heads.find((found) => found.id === id);
      return head ? Buffer.from(head.bytes).toString("utf8") : null;
    };
    return applyDefinition(tx, {
      actor,
      documentId,
      before: text(draft.id),
      yaml: text(documentId),
      approval: true,
      writtenBy: draft.id,
    });
  }

  /**
   * A publication of the table `target` that is already in Public
   * (`previousPublicationId` before it): its own copies replace the older
   * ones, or, sent without answers, it goes on showing what it showed.
   * DG-593: either way the fixed copy it then shows has to fit its text, also
   * for a request that was sent before this was asked.
   */
  async function published(
    tx,
    actor,
    state,
    {
      proposalId,
      submitted: draft,
      title,
      target,
      revision,
      previousPublicationId,
      together,
    },
  ) {
    if (target.kind !== "table") return;
    const answers = await publicationAnswers(tx, proposalId);
    // What `move` answers; it runs only for a request with `answers`.
    let moved;
    if (answers) {
      await stillOpen(tx, answers);
      if (answers.rows === "move" && draft?.publishedAs === target.id) {
        const own = await tx.query(
          "SELECT 1 FROM table_stores WHERE document_id=$1::uuid",
          [target.id],
        );
        if (!own.rows.length)
          moved = await move(tx, actor, draft, target.id, title);
      }
      await tx.query(
        "UPDATE table_stores SET shown_in=$2::uuid WHERE proposal_id=$1::uuid AND kind<>'table' AND source_document_id IS NULL",
        [proposalId, target.id],
      );
      const { rows } = await tx.query(
        `SELECT s.id FROM table_stores s WHERE s.shown_in=$1::uuid AND s.proposal_id<>$2::uuid AND s.source_document_id IS NULL
            AND EXISTS (SELECT 1 FROM publications p WHERE p.document_id=$1::uuid AND p.proposal_id=s.proposal_id)`,
        [target.id, proposalId],
      );
      await dropCopies(tx, rows);
    }
    const read = await definitionOf(tx, revision.id, revision.documentId);
    if (read)
      await keepsCopy(tx, target.id, read.table, {
        names: namesOf(draft ? [{ d: draft, target }] : []),
        sent: answers?.rows === "copy",
      });
    if (answers || !(await inPublic(tx, state, target.folderId))) return moved;
    // With answers this was asked before any table was written (`holdAll`).
    const [removed] = await goneOriginals(tx, { documentIds: [target.id] });
    if (removed)
      throw goneOriginalRefusal(
        { ...removed, title: removed.titles.published },
        { inside: Boolean(target.parentDocumentId) },
      );
    if (!read) return moved;
    const { before, open } = await covered(
      tx,
      target,
      read.table,
      previousPublicationId,
      together,
    );
    if (before) {
      await keepAnswers(tx, proposalId, before.answers);
      return;
    }
    // Made in Public, so its rows were always there; a folder's publication
    // of a table shows its columns only until its author sends it itself.
    if (open && !(await draftsOf(tx, target.id)).length)
      await keepAnswers(tx, proposalId, { rows: "move", sources: {} });
  }

  /** Whether all the stores `ids` are there. */
  const storesThere = async (tx, ids) =>
    (
      await tx.query(
        "SELECT count(*)::int AS n FROM table_stores WHERE id=ANY($1::uuid[])",
        [[...ids]],
      )
    ).rows[0].n === ids.size;

  /** The columns of `copy` that `target`, the table it was taken from, still has. */
  const keysStillThere = (copy, target) =>
    copy.table.columns
      .map(({ key }) => key)
      .filter((key) => target.byKey.has(key));

  /** The rows `ids` of `target` as its `copy` in Public takes them: `{ columns, added }`. */
  async function rowsForCopy(tx, graph, target, copy, ids) {
    // The copy's own columns, of the kind they had when it was taken, and
    // what they can show of a person's id today.
    const now = new Map(
      (await plainColumns(graph, target, keysStillThere(copy, target))).map(
        (column) => [column.key, column],
      ),
    );
    const columns = copy.table.columns
      .filter(({ key }) => now.has(key))
      .map((column) => ({
        ...column,
        ...(column.options
          ? {
              options: [
                ...new Set([
                  ...(now.get(column.key).options ?? []),
                  ...column.options,
                ]),
              ],
            }
          : {}),
        origin: now.get(column.key).origin,
      }));
    const found = await graph.linkedRows(
      target,
      ids,
      filledKeys(columns),
      FOR_A_COPY,
    );
    const names = await peopleIn(tx, columns, [...found.values()]);
    return {
      columns,
      added: [...found].map(([id, values]) => ({
        id,
        cells: plainCells(columns, values, names),
      })),
    };
  }

  /**
   * Rows of a private table that a write in a table moved to Public newly
   * names (`rows`, their link cells resolved; `held(id, key)` the cell
   * before). `d` is the draft the write came through, `storeId` its rows.
   * Public shows only the rows its copy holds, so the person who may show
   * that table is asked once: without `confirm` the write is refused
   * `needs-confirmation`, naming what everyone would see; with it those rows
   * join the copy, with the columns it already has. Someone who may not show
   * them is not asked: their link stands, and Public does not show it. So it is
   * when any column of the copy reads a table they may not show by now, when
   * its values today are of another day than the copy's, which names one, and
   * when one is made from a fixed copy whose table is gone for good, or holds
   * single values out of a whole table: no delete there could reach what is
   * added.
   * There is no approval after this, so what counts as published now
   * (`publishedValues`) is decided with those documents held: until the row is
   * saved none is published again or deleted, and the policy lock every
   * transaction has keeps them from moving.
   */
  async function exposed(
    tx,
    actor,
    state,
    { d, storeId, rows, held, confirm, requestId },
  ) {
    const { rows: at } = await tx.query(
      "SELECT publication_id FROM documents WHERE id=$1::uuid",
      [d.publishedAs],
    );
    const before = at[0]?.publication_id
      ? await shownBefore(tx, d.publishedAs, at[0].publication_id)
      : null;
    if (!before?.table || !before.shown?.sources.size) return;
    const named = new Map();
    for (const column of before.table.columns) {
      const source = column.type === "link" ? tableRef(column) : null;
      if (!source || !before.shown.sources.has(source)) continue;
      for (const row of rows) {
        if (!Object.hasOwn(row.cells ?? {}, column.key)) continue;
        const had = new Set(
          [held(row.id, column.key) ?? []].flat().map((entry) => entry?.id),
        );
        for (const { id } of [row.cells[column.key] ?? []].flat())
          if (id != null && !had.has(id)) {
            if (!named.has(source)) named.set(source, new Set());
            named.get(source).add(id);
          }
      }
    }
    for (const [source, ids] of named) {
      const { rows: there } = await tx.query(
        "SELECT id FROM table_rows WHERE store_id=$1::uuid AND id=ANY($2::uuid[])",
        [before.shown.sources.get(source).storeId, [...ids]],
      );
      for (const { id } of there) ids.delete(id);
      if (!ids.size) named.delete(source);
    }
    if (!named.size) return;
    const { graph, node } = await liveGraph(
      tx,
      actor,
      state,
      await asStoredIn(tx, d, before),
      storeId,
    );
    const mine = [];
    const behindMine = [];
    for (const one of await questions(tx, actor, {
      d,
      table: before.table,
      graph,
      node,
      going: new Set(),
    })) {
      const { documentId, target, answers } = one;
      if (!named.has(documentId) || !answers.includes("show")) continue;
      const copy = before.shown.sources.get(documentId);
      const filled = keysStillThere(copy, target);
      const sources = [];
      const values = [];
      const found = { met: new Map(), tables: new Set() };
      for (const key of filled) {
        sources.push(await graph.sourceOf(target, key));
        await strays(graph, target, key, found);
        values.push(...(await readFrom(graph, target, key)));
      }
      // The copy's columns may read more today than what was just asked about.
      const { barred } = await copyRight(
        tx,
        actor,
        shownBy(documentId, sources),
      );
      const behind = await publishedNow(tx, [...found.tables]);
      const { now } = await publishedValues(tx, values, {
        keep: confirm === true,
      });
      const stores = await storesBehind(tx, graph, target, filled);
      // A cell added now would be one that no delete empties.
      const walk = await createColumnWalk(tx, graph, target, definitionOf);
      let whole = false;
      for (const key of filled) whole ||= await walk.singlesIn(key);
      if (
        !whole &&
        !barred.length &&
        (await storesThere(tx, stores.held)) &&
        // The day the copy was given, none where it was taken from live values.
        daysIn([...now(values), { asOf: copy.fixedOn }]).length === 1 &&
        [...found.tables].every((id) => !target.copied && behind.has(id))
      ) {
        mine.push(one);
        behindMine.push(stores);
      }
    }
    if (!mine.length) return;
    if (confirm !== true) {
      const shows = [];
      for (const { documentId, title, target } of mine) {
        const copy = before.shown.sources.get(documentId);
        // Named as the copy names them, whatever names the table's rows today.
        const name = plainNameKey(copy.table.columns);
        const { added } = await rowsForCopy(tx, graph, target, copy, [
          ...named.get(documentId),
        ]);
        shows.push({
          documentId,
          title,
          columns: copy.table.columns.map(({ label }) => label),
          rows: added
            .slice(0, 50)
            .map(({ id, cells }) => ({ id, text: nameText(cells[name]) })),
          count: added.length,
        });
      }
      // The question names rows, so they have to be read by the types they have.
      await stillAsRead(tx, graph);
      throw new TableRowsError("needs-confirmation", { shows });
    }
    const into = mine.map(
      ({ documentId }) => before.shown.sources.get(documentId).storeId,
    );
    const stores = allStores(behindMine);
    // A table removed for good since it was looked up is none the next time.
    await allThere(
      tx,
      stores,
      await hold(tx, [storeId, ...into, ...stores.held]),
      () => new StoreError("transaction-retry-required"),
    );
    for (const { documentId, title, target } of mine) {
      const copy = before.shown.sources.get(documentId);
      const ids = [...named.get(documentId)];
      const { rows: size } = await tx.query(
        "SELECT row_count::int AS n, tail, shown_columns FROM table_stores WHERE id=$1::uuid",
        [copy.storeId],
      );
      if (size[0].n + ids.length > PUBLISH_LIMITS.rowsPerSource)
        throw refuse(
          "too-many-rows-shown",
          `Public already shows ${size[0].n.toLocaleString("en-US")} rows of ${title}. Publish ${title} too, or choose another row.`,
          "rows",
        );
      const { columns, added } = await rowsForCopy(
        tx,
        graph,
        target,
        copy,
        ids,
      );
      const { rows: kept } = await tx.query(
        "SELECT count(*)::int AS n FROM table_links WHERE store_id=$1::uuid",
        [copy.storeId],
      );
      const behind = await originsFor(graph, target, columns, added, {
        most: Math.max(0, PUBLISH_LIMITS.originsPerCopy - kept[0].n),
        over: () =>
          refuse(
            "too-many-rows-shown",
            `What Public shows of ${title} is made from too many rows of other tables. Publish ${title} too, or choose another row.`,
            "rows",
          ),
      });
      await addCopied(tx, actor, copy.storeId, added, Number(size[0].tail));
      await addOrigins(tx, copy.storeId, behind);
      const options = new Map(
        columns.flatMap(({ key, options: every }) => {
          if (!every) return [];
          const used = new Set([
            ...copy.table.columns.find((column) => column.key === key).options,
            ...added.map(({ cells }) => cells[key]),
          ]);
          return [[key, every.filter((name) => used.has(name))]];
        }),
      );
      await tx.query(
        "UPDATE table_stores SET shown_columns=$2::jsonb WHERE id=$1::uuid",
        [
          copy.storeId,
          JSON.stringify({
            ...size[0].shown_columns,
            ...originStores(
              new Set([
                ...(size[0].shown_columns.originStores ?? []),
                ...behind.map((origin) => origin.storeId),
              ]),
            ),
            columns: copy.table.columns.map((column) =>
              options.has(column.key)
                ? { ...column, options: options.get(column.key) }
                : column,
            ),
          }),
        ],
      );
      await settle(tx, copy.storeId);
      await tx.audit.append({
        ...commandAudit(actor, EXPOSURE_AUDIT_ACTION, requestId),
        resourceId: d.publishedAs,
        details: { source: documentId, rows: added.length },
      });
    }
    await stillAsRead(tx, graph);
  }

  async function dropCopies(tx, rows) {
    if (rows.length)
      await tx.query("SELECT drop_table_copies($1::uuid[])", [
        rows.map(({ id }) => id),
      ]);
  }

  /**
   * A request that was taken back or declined shows nothing: its copies go.
   * An approval calls it too, at its end, for the copies of a table that did
   * not go after all. DG-593: the fixed copies stay that the publication of
   * this request, and of the very document they are shown in, shows; those of
   * a part that did not go with its document leave. So `moveFixedCopies` comes
   * first, or the copies it would move are gone. With `keepCharts` every copy
   * a chart or another document shows stays, as for a request sent back to its
   * author, who may look at it still.
   */
  async function drop(tx, proposalId, { keepCharts = false } = {}) {
    const { rows } = await tx.query(
      `SELECT s.id FROM table_stores s WHERE s.proposal_id=$1::uuid AND s.kind<>'table'
          AND (s.source_document_id IS NULL
            OR (NOT $2::boolean AND NOT EXISTS (SELECT 1 FROM publications p WHERE p.proposal_id=s.proposal_id AND p.document_id=s.shown_in)))`,
      [proposalId, keepCharts],
    );
    await dropCopies(tx, rows);
  }

  /**
   * What a request shows, for its author and whoever decides it: the way,
   * how many rows changed since it was sent, and each answer; of a workbook
   * with all its tables (`tables`, how many). Null for one sent without
   * answers. The caller decided the read of the proposal.
   *
   * Private answers are in neither number (`rowsIn`). A change is told apart by
   * the mark it carries itself, so one of an answer deleted since is too; an
   * erased row has no changes left.
   */
  async function requested(tx, proposal) {
    const answers = await publicationAnswers(tx, proposal.id);
    if (!answers) return null;
    const parts = answers.tables
      ? Object.entries(answers.tables)
          .filter(([, entry]) => !entry.carries)
          .map(([id, entry]) => ({ ids: [id], entry, draftId: id }))
      : [
          {
            ids: [
              proposal.submittedDocumentId,
              proposal.targetDocumentId,
              proposal.createdDocumentId,
            ].filter(Boolean),
            entry: answers,
            draftId: null,
          },
        ];
    const inside = new Set(Object.keys(answers.tables ?? {}));
    const copies = (
      await tx.query(
        "SELECT kind, shown_in, row_count::int AS n, shown_columns, created_at FROM table_stores WHERE proposal_id=$1::uuid AND kind<>'table' AND source_document_id IS NULL",
        [proposal.id],
      )
    ).rows;
    let rowCount = 0;
    let rowsChanged = 0;
    const sources = new Map();
    for (const { ids, entry, draftId } of parts) {
      const mine = draftId
        ? copies.filter((one) => one.shown_in === draftId)
        : copies;
      const { rows } = await tx.query(
        `SELECT s.id, (s.row_count - ${unseenSql(tx, null, null, "s")})::int AS n,
                (SELECT count(DISTINCT h.row_id)::int FROM table_row_changes h
                  WHERE h.store_id=s.id AND h.seq > $2::bigint
                    AND NOT (COALESCE(h.after, h.before) ? '${PRIVATE_KEY}')) AS changed
           FROM table_stores s
          WHERE s.kind='table' AND (s.document_id=ANY($1::uuid[])
             OR s.document_id IN (SELECT published_as FROM documents WHERE id=ANY($1::uuid[]) AND published_as IS NOT NULL))`,
        [ids, entry.seq ?? 0],
      );
      const copy = mine.find(({ kind }) => kind === "copy");
      const numbers = mine.find(({ kind }) => kind === "numbers");
      rowCount += copy?.n ?? rows[0]?.n ?? 0;
      if (entry.rows === "move") rowsChanged += rows[0]?.changed ?? 0;
      for (const [documentId, answer] of Object.entries(entry.sources)) {
        if (inside.has(documentId)) continue;
        const shown = mine.find(
          ({ shown_columns: s }) => s?.documentId === documentId,
        );
        const columns =
          shown?.shown_columns.columns.map(({ label }) => label) ??
          entry.columns?.[documentId] ??
          [];
        const had = sources.get(documentId);
        // As kept with the answers, which approval does not change; of a
        // request sent before they kept it, as long as its copies are there.
        const added = numbers?.shown_columns.columns.some(({ label }) =>
          entry.columns?.[documentId]?.includes(label),
        );
        const day =
          answer === "show"
            ? valuesOfDay([
                had,
                ...(entry.days
                  ? [{ asOf: entry.days[documentId] }]
                  : [
                      shown?.shown_columns,
                      added ? numbers.shown_columns : null,
                    ]),
              ])
            : {};
        sources.set(documentId, {
          documentId,
          title: had?.title ?? entry.titles?.[documentId] ?? null,
          answer,
          rowCount:
            had?.rowCount == null
              ? (shown?.n ?? null)
              : Math.max(had.rowCount, shown?.n ?? 0),
          ...day,
          columns: [...new Set([...(had?.columns ?? []), ...columns])],
          ...withNotes(
            mergedNotes([
              ...(had?.notes ?? []),
              ...(answer === "show" ? (entry.notes?.[documentId] ?? []) : []),
            ]),
          ),
        });
      }
    }
    if (answers.tables && !parts.length) return null;
    return {
      rows: answers.rows ?? "move",
      ...(answers.tables ? { tables: parts.length } : {}),
      rowCount,
      rowsChanged,
      sources: [...sources.values()],
    };
  }

  return Object.freeze({
    plan,
    submitted,
    holdAll,
    attach,
    handOver,
    published,
    drop,
    requested,
    exposed,
    holdSources,
    internalUse,
    viewRows,
    takeFixedCopy,
    mayShowAll,
    holdCopies,
    recheckCopies,
    copiesStillGo,
    newerRows,
    moveFixedCopies,
  });
}
