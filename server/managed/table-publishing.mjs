import { randomUUID } from "node:crypto";
import { personOrigins } from "../../src/spec/table-person-origin.mjs";
import { catalogPlace } from "./catalog-documents.mjs";
import { mayOwnDocuments } from "./owned-charts.mjs";
import { inPublicSql } from "./repositories/read-models.mjs";
import { commandAudit } from "./service-context.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import { tableProblems } from "./table-graph.mjs";
import {
  asInPublic,
  columnsOfCopy,
  headsUnchanged,
  readOtherwise,
  storedOtherwise,
} from "./table-in-public.mjs";
import { tablesLinkingTo } from "./table-linked-from.mjs";
import { nameText, plainNameKey, tableRef } from "./table-links.mjs";
import {
  draftsOf,
  heldWith,
  publicationAnswers,
  shownIn,
  storeBehind,
} from "./table-published.mjs";
import {
  PLAIN_COLUMN_TYPES,
  TableRowsError,
  createStore,
  prepareCells,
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
 * they were taken for; a newer one takes its own beside them.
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
  batch: 500,
});

/** The audit event of a row the owner let everyone see after publishing. */
export const EXPOSURE_AUDIT_ACTION = "table.exposure.confirm";

const WAYS = Object.freeze(["move", "copy"]);
const ANSWERS = Object.freeze(["show", "leave-out", "publish"]);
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

const listed = (names) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** `path` names what was sent; null when nothing sent is at fault. */
const refuse = (code, message, path = "sourceAnswers") =>
  tableProblems([{ code, path, message }]);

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
  const sentence = (what) =>
    `${what} in ${title} uses a person in a way that cannot be published yet, so it is left empty.`;
  return mergedNotes(
    columns.flatMap(({ key, label, origin, internal }) => {
      if (origin !== "derived") return [];
      return internal
        ? [{ message: sentence("A column only for us") }]
        : [{ key, label, message: sentence(label) }];
    }),
  );
}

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
 *   applyDefinition: Function,
 * }} config `liveGraph(tx, actor, state, read, storeId)` is the table as its
 *   author works on it, never as a publication shows it; with a sixth
 *   argument (`heldBy`) what it shows of other tables comes from that.
 *   `readAs(tx, { d, table, columns })` is the table by the types its rows are
 *   stored in (`withPublicTypes`), and `keepsCopy(tx, documentId, table,
 *   { names, sent })` refuses a definition that reads the fixed copy a table
 *   shows as something else (both of table-row-services.mjs).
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

  /** Who owns each of `ids`, whether it holds private answers, and whether its owner could send it. */
  async function factsOf(tx, ids) {
    if (!ids.length) return new Map();
    const { rows } = await tx.query(
      `SELECT d.id, d.owner_id, d.title, d.head_revision_id, d.parent_document_id,
              r.actor_id AS saved_by, d.visibility='shared' AND d.deleted_at IS NULL AND d.published_as IS NULL
                AND NOT EXISTS (SELECT 1 FROM copy_origins o WHERE o.document_id=d.id) AS sendable,
              COALESCE(s.row_count, 0)::int AS row_count,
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

  const holdsPrivate = (title, n) =>
    refuse(
      "holds-private-answers",
      `${title} holds ${n} private ${n === 1 ? "answer" : "answers"} sent only to its owner. Delete ${n === 1 ? "it" : "them"} first, or publish a fixed copy, which leaves ${n === 1 ? "it" : "them"} out.`,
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
      return planTable(tx, asking);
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
    for (const asking of every) plans.push(await planTable(tx, asking));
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

  async function planTable(tx, { d, target, store, graph, way, asked }) {
    const before = target?.publicationId
      ? await shownBefore(tx, target.id, target.publicationId)
      : null;
    const count = store ? await rowsIn(tx, store.id) : 0;
    return {
      documentId: d.id,
      title: d.title,
      rowCount: count,
      privateAnswers: await privateAnswers(tx, store?.id),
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
   * order: a delete takes its table before the table's copies.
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

  const rowsIn = async (tx, storeId) =>
    (
      await tx.query(
        "SELECT row_count::int AS n FROM table_stores WHERE id=$1::uuid",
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
   */
  async function copySource(tx, actor, { graph, one, storeId }) {
    const { columns } = one.shown;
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
      for (const { cells } of rows)
        for (const key of Object.keys(cells)) used.get(key).add(cells[key]);
      await addCopied(tx, actor, storeId, rows, at);
    }
    await tx.query(
      "UPDATE table_stores SET shown_columns=$2::jsonb WHERE id=$1::uuid",
      [
        storeId,
        JSON.stringify({
          ...one.shown,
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
   *   empty for most copies. The caller keeps it with its request, on the
   *   server alone. Its approval holds those documents (`keepPublished`) and
   *   refuses the whole request unless each is in Public for everyone and
   *   still has that very publication, as `stillOpen` does for
   *   `whilePublished`. One that publishes without an approval does the same
   *   in the transaction that publishes.
   *
   * It locks the store of the table until the transaction ends. A caller that
   * takes several copies takes them in the order of their tables' stores, or
   * holds all those stores first (`hold`): two requests that take the same
   * tables the other way round would wait for each other.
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
    },
  ) {
    const of = String(sourceDocumentId).toLowerCase();
    let { graph, target } = await openSource(tx, actor, state, of);
    if (!target.linkStoreId) {
      // Without a row so far: the copy names the store its rows will be in.
      await createStore(tx, { tenantId, documentId: target.documentId });
      ({ graph, target } = await openSource(tx, actor, state, of));
    }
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
      for (const id of source.shows) reads.add(id);
      from.set(source.column.label, [
        ...(from.get(source.column.label) ?? []),
        ...(await readFrom(graph, target, key)),
      ]);
    }
    const { relied, now } = await publishedValues(
      tx,
      [...from.values()].flat(),
    );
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
    await hold(tx, [target.storeId, target.linkStoreId]);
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
      notes: emptyNotes(target.title, shown.columns),
    };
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

  /** The added-up values of every row, without the rows behind them. */
  async function copyNumbers(tx, actor, { graph, node, columns, storeId }) {
    const keys = filledKeys(columns);
    let after = null;
    for (let at = 0; ; at += PUBLISH_LIMITS.batch) {
      const { rows } = await tx.query(
        "SELECT id FROM table_rows WHERE store_id=$1::uuid AND NOT private_answer AND ($2::uuid IS NULL OR id > $2::uuid) ORDER BY id LIMIT $3",
        [node.storeId, after, PUBLISH_LIMITS.batch],
      );
      if (!rows.length) return;
      const values = await graph.valuesOf(
        node,
        keys,
        rows.map(({ id }) => ({ id, cells: {} })),
        FOR_A_COPY,
      );
      await addCopied(
        tx,
        actor,
        storeId,
        rows.map(({ id }, i) => ({
          id,
          cells: plainCells(columns, values[i]),
        })),
        at,
      );
      after = rows.at(-1).id;
      if (rows.length < PUBLISH_LIMITS.batch) return;
    }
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
      part.store =
        read?.id ??
        (await createStore(tx, { tenantId, documentId: part.d.id })).storeId;
      // The table whose rows these are, also when they are read from a copy.
      part.original = read?.sourceId ?? part.store;
      part.behind = read;
    }
    // All of them at once, in one order, before the first copy is taken.
    if (taking.length > 1)
      await hold(
        tx,
        taking.flatMap(({ original, store }) => [original, store]),
      );
    // All of them before the first copy is taken: one answer counts for each.
    for (const part of taking)
      part.asking = await askOf(tx, actor, state, part, trip);
    offerOneDay(taking.map(({ asking }) => asking.asked));
    const tables = {};
    const also = [];
    for (const part of going) {
      const taken = part.carries
        ? await carried(tx, part, trip)
        : await takeTable(tx, actor, { ...part, proposalId, names }, trip);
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

  /**
   * One table of a request: its answers checked and its copies taken.
   * `{ entry, also }`: what the request keeps for it, and the tables its
   * author sends along (`{ documentId, head }`).
   */
  async function takeTable(
    tx,
    actor,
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
    },
    trip,
  ) {
    const { given } = trip;
    const { read, graph, node, asked } = asking;
    requireAnswers(d, asked, given, node.copied);
    for (const { documentId } of asked) trip.used.add(documentId);
    if (chosen === "move" && target?.id !== d.id) {
      const n = await privateAnswers(tx, store);
      if (n) throw holdsPrivate(d.title, n);
    }
    const showing = asked.filter(
      ({ documentId }) => given.get(documentId) === "show",
    );
    // A table read from its own fixed copy is held with the table behind it:
    // the new copy is named after that one, and a delete there must wait, or
    // it would miss the copy and leave its row in Public.
    const held = await hold(
      tx,
      [
        original,
        store,
        node.shown?.numbers?.storeId,
        ...showing.flatMap(({ target: of }) => [of?.linkStoreId, of?.storeId]),
      ].filter(Boolean),
    );
    if (chosen === "copy") {
      // Only now, with the store held: no type can change after this.
      await fitsRows(tx, { d, table: read.table, store, behind, names });
      const { rows: size } = await tx.query(
        "SELECT row_count::int AS n FROM table_stores WHERE id=$1::uuid",
        [store],
      );
      if (size[0].n > PUBLISH_LIMITS.rowsPerCopy)
        throw refuse(
          "too-large-to-copy",
          `A fixed copy holds at most ${PUBLISH_LIMITS.rowsPerCopy.toLocaleString("en-US")} rows; ${d.title} has ${size[0].n.toLocaleString("en-US")}. Publish the table itself.`,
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
    if (added.length) {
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
  }

  /** The approval made the new document `createdId` from `draftId`: its rows, or their copy, go with it. */
  async function attach(tx, { actor, proposalId, draft, createdId }) {
    const answers = await publicationAnswers(tx, proposalId);
    if (!answers || draft.kind !== "table") return;
    await stillOpen(tx, answers);
    const moved =
      answers.rows === "move"
        ? await move(tx, actor, draft, createdId)
        : undefined;
    await tx.query(
      "UPDATE table_stores SET shown_in=$2::uuid WHERE proposal_id=$1::uuid AND kind<>'table'",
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
        WHERE proposal_id=$1::uuid AND shown_in=$2::uuid AND kind<>'table'`,
      [proposalId, draft.id, publicId, childId],
    );
    if (rows !== "move" || draft.id === publicId) return;
    const own = await tx.query(
      "SELECT 1 FROM table_stores WHERE document_id=$1::uuid",
      [publicId],
    );
    if (!own.rows.length) return move(tx, actor, draft, publicId);
  }

  /**
   * One pointer: the table's only rows are the published document's from now
   * on. DG-593: and their cells follow that document's definition. They were
   * written by the draft's, which may have changed since it was sent. The
   * store is held, so the draft's definition is read as its last write left it.
   */
  async function move(tx, actor, draft, documentId) {
    const { rows } = await tx.query(
      "SELECT id FROM table_stores WHERE document_id=$1::uuid AND kind='table' FOR NO KEY UPDATE",
      [draft.id],
    );
    if (!rows.length) return;
    // An answer sent to the owner alone since the request was made.
    const n = await privateAnswers(tx, rows[0].id);
    if (n) throw holdsPrivate(draft.title, n);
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
        if (!own.rows.length) moved = await move(tx, actor, draft, target.id);
      }
      await tx.query(
        "UPDATE table_stores SET shown_in=$2::uuid WHERE proposal_id=$1::uuid AND kind<>'table'",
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
    if (answers || !read || !(await inPublic(tx, state, target.folderId)))
      return moved;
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
   * when any column of the copy reads a table they may not show by now, and
   * when its values today are of another day than the copy's, which names one.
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
      if (
        !barred.length &&
        // The day the copy was given, none where it was taken from live values.
        daysIn([...now(values), { asOf: copy.fixedOn }]).length === 1 &&
        [...found.tables].every((id) => !target.copied && behind.has(id))
      )
        mine.push(one);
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
    await hold(tx, [
      storeId,
      ...mine.flatMap(({ documentId, target }) => [
        target.linkStoreId,
        before.shown.sources.get(documentId).storeId,
      ]),
    ]);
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
      await addCopied(tx, actor, copy.storeId, added, Number(size[0].tail));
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
   * first, or the copies it would move are gone.
   */
  async function drop(tx, proposalId) {
    const { rows } = await tx.query(
      `SELECT s.id FROM table_stores s WHERE s.proposal_id=$1::uuid AND s.kind<>'table'
          AND (s.source_document_id IS NULL
            OR NOT EXISTS (SELECT 1 FROM publications p WHERE p.proposal_id=s.proposal_id AND p.document_id=s.shown_in))`,
      [proposalId],
    );
    await dropCopies(tx, rows);
  }

  /**
   * What a request shows, for its author and whoever decides it: the way,
   * how many rows changed since it was sent, and each answer; of a workbook
   * with all its tables (`tables`, how many). Null for one sent without
   * answers. The caller decided the read of the proposal.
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
        "SELECT kind, shown_in, row_count::int AS n, shown_columns, created_at FROM table_stores WHERE proposal_id=$1::uuid AND kind<>'table'",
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
        `SELECT s.id, s.row_count::int AS n,
                (SELECT count(DISTINCT h.row_id)::int FROM table_row_changes h WHERE h.store_id=s.id AND h.seq > $2::bigint) AS changed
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
    takeFixedCopy,
    moveFixedCopies,
  });
}
