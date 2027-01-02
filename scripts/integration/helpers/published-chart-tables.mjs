// DG-593: what the database suites share about the fixed copies a chart's
// request holds. No request takes one by itself yet, so they are taken here,
// by the function a submission will call, as the person who sends.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServiceContext } from "../../../server/managed/service-context.mjs";
import { CONTENT_RENDERER } from "../../../server/managed/source-selection.mjs";
import { fixedCopyOf } from "../../../server/managed/table-published.mjs";
import { addRows, createStore } from "../../../server/managed/table-rows.mjs";
import { createTableRowServices } from "../../../server/managed/table-row-services.mjs";
import { repeatOnTypeChange } from "../../../server/managed/table-type-check.mjs";
import { tenantId } from "../../tests/helpers/identity-harness.mjs";
import { chartText } from "./chart-of-table.mjs";

/** The columns of a table of `createFigures`, as `[key, type]`. */
const FIGURES = [
  ["name", "text"],
  ["n", "number"],
];
/** The text of a chart titled `title` over the table `table` of `createFigures`. */
export const figuresChart = (table, title) =>
  chartText({
    table,
    view: "all",
    columns: FIGURES,
    encoding: { x: "name", y: "n" },
  }).replace("Chart of a table", title);

/** Waits until a connection is held back by the connection `pid` holds; false after 2 s. */
export async function heldBy(db, pid) {
  for (let i = 0; i < 80; i++) {
    const { rows } = await db.query(
      "SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::int=ANY(pg_blocking_pids(pid))",
      [pid],
    );
    if (rows.length) return rows[0].pid;
    await new Promise((done) => setTimeout(done, 25));
  }
  return false;
}

export function chartCopies({ store, db, administratorEvidence, directory }) {
  const clock = Date.now;
  const context = createServiceContext({
    store,
    tenantId,
    clock,
    administratorEvidence,
  });
  const { publishing } = createTableRowServices({
    context,
    store,
    tenantId,
    clock,
    administratorEvidence,
    directory,
  });

  /**
   * Takes the copies `asked` (`[{ sourceDocumentId, view, columns }]`) for the
   * version `chartRevisionId` of the chart `shownIn` and the request
   * `proposalId`, as `who`: what `takeFixedCopy` answers of each.
   */
  const take = (who, { shownIn, proposalId, chartRevisionId }, asked) =>
    repeatOnTypeChange(() =>
      store.transaction(async (tx) => {
        const state = await context.authenticate(tx, who.actor);
        await publishing.holdSources(tx, who.actor, state, asked);
        const taken = [];
        for (const copy of asked) {
          const { rowIds } = await publishing.viewRows(
            tx,
            who.actor,
            state,
            copy,
          );
          taken.push(
            await publishing.takeFixedCopy(tx, who.actor, state, {
              shownIn,
              proposalId,
              chartRevisionId,
              ...copy,
              rowIds,
            }),
          );
        }
        return taken;
      }),
    );

  const revision = (who, yaml) => ({
    sourceBytes: Buffer.from(yaml),
    actorId: who.actor.id,
    valid: true,
    schemaVersion: "1",
    rendererVersion: CONTENT_RENDERER,
  });
  const audit = (who, action) => ({
    actorId: who.actor.id,
    action,
    requestId: randomUUID(),
  });
  const createDocument = async (who, folderId, title, kind, yaml, of = {}) => {
    const made = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: who.actor.id,
        title,
        kind,
        visibility: "shared",
        ...of,
        revision: revision(who, yaml),
        audit: audit(who, "chart-copies.fixture"),
      }),
    );
    return made.document?.id ?? made.id;
  };
  /** A chart reading a table cannot be saved by people yet, so the store writes it. */
  const createChart = (who, folderId, title, yaml) =>
    createDocument(who, folderId, title, "chart", yaml);
  /** The same, in the document `parentId`. */
  const createOwnChart = async (who, parentId, title, yaml) => {
    const { rows } = await db.query(
      "SELECT folder_id, owner_id, visibility FROM documents WHERE id=$1",
      [parentId],
    );
    const { folder_id: folderId, owner_id: ownerId, visibility } = rows[0];
    return createDocument(who, folderId, title, "chart", yaml, {
      ownerId,
      visibility,
      parentDocumentId: parentId,
    });
  };
  const append = async (tx, who, documentId, yaml) => {
    const { rows } = await tx.query(
      `SELECT d.head_revision_id AS head, d.version,
              COALESCE(p.publication_id, d.publication_id) AS base
         FROM documents d LEFT JOIN documents p ON p.id=d.published_as WHERE d.id=$1`,
      [documentId],
    );
    await tx.documents.append({
      documentId,
      expectedHeadRevisionId: rows[0].head,
      expectedVersion: String(rows[0].version),
      revision: {
        ...revision(who, yaml),
        reviewBasePublicationId: rows[0].base,
      },
      audit: audit(who, "document.update"),
    });
  };
  /** The next version of the chart `documentId`; answers its revision. */
  const writeChart = async (who, documentId, yaml) => {
    await store.transaction((tx) => append(tx, who, documentId, yaml));
    return headOf(documentId);
  };
  /**
   * Runs `approve()` while a save of the chart `documentId` holds it, and lets that save commit
   * once the approval waits for it. Answers what the approval does.
   */
  const savedMeanwhile = async (who, documentId, yaml, approve) => {
    let letGo, holding;
    const released = new Promise((done) => (letGo = done));
    const held = new Promise((done, fail) => (holding = { done, fail }));
    const saving = store
      .transaction(async (tx) => {
        await append(tx, who, documentId, yaml);
        const { rows } = await tx.query("SELECT pg_backend_pid() AS pid");
        holding.done(rows[0].pid);
        await released;
      })
      .catch((error) => {
        holding.fail(error);
        throw error;
      });
    let approval;
    try {
      const pid = await held;
      approval = approve();
      // Judged by who awaits it below.
      approval.catch(() => {});
      assert.ok(await heldBy(db, pid), "the approval never waited");
    } finally {
      letGo();
      await saving;
    }
    return approval;
  };

  /** More rows, `[[name, n]]`, in a table of `createFigures`. */
  const addFigures = async (who, documentId, values) => {
    const { storeId } = await createStore(db, { tenantId, documentId });
    const { rows } = await db.query(
      "SELECT epoch::text FROM policy_state WHERE singleton",
    );
    await addRows(db, {
      storeId,
      guard: {
        actorId: who.actor.id,
        epoch: rows[0].epoch,
        credential: {
          kind: "session",
          id: who.actor.sessionId,
          version: who.actor.sessionVersion,
        },
      },
      columns: FIGURES.map(([key, type]) => ({ key, type })),
      rows: values.map(([name, n]) => ({ cells: { name, n } })),
      via: "browser",
    });
  };
  /** A table of `who` in `folderId` with a name and a number per row of `values`. */
  const createFigures = async (who, folderId, title, values) => {
    const id = await createDocument(
      who,
      folderId,
      title,
      "table",
      `table: 1\ntitle: ${title}\none: item\ncolumns:\n  - { key: name, label: Name, type: text }\n  - { key: n, label: Number, type: number }\nviews:\n  - { id: all, name: All, kind: grid }\n`,
    );
    await addFigures(who, id, values);
    return id;
  };
  /** The copy of `table`'s rows that `who` sends with `proposal` for the chart `chart` as it is now. */
  const takeFigures = async (who, proposal, chart, table) =>
    take(
      who,
      {
        shownIn: chart,
        proposalId: proposal.id,
        chartRevisionId: await headOf(chart),
      },
      [
        {
          sourceDocumentId: table,
          view: "all",
          columns: FIGURES.map(([key, type]) => ({ key, type })),
        },
      ],
    );
  /** Those rows as the publication of document `id` shows them, `[[name, n]]`; null without a copy. */
  const figuresIn = async (id, table) => {
    const { rows } = await db.query(
      "SELECT publication_id AS publication FROM documents WHERE id=$1",
      [id],
    );
    const cells = await shown(rows[0].publication, table, "all");
    return cells && cells.map(({ name, n }) => [name, n]);
  };
  const headOf = async (documentId) =>
    (
      await db.query(
        "SELECT head_revision_id AS head FROM documents WHERE id=$1",
        [documentId],
      )
    ).rows[0].head;

  /** The cells a store holds, exactly as stored, in the order they are shown. */
  const stored = async (storeId) =>
    (
      await db.query(
        "SELECT cells FROM table_rows WHERE store_id=$1 ORDER BY position, id",
        [storeId],
      )
    ).rows.map(({ cells }) => cells);
  /** The rows the publication `publicationId` shows of a view of a table; null without a copy. */
  const shown = async (publicationId, sourceDocumentId, view = null) => {
    const copy = await store.read((tx) =>
      fixedCopyOf(tx, { publicationId, sourceDocumentId, view, tenantId }),
    );
    return copy && stored(copy.storeId);
  };
  /** The fixed copies that wait under a request, and for which document: `[{ id, shownIn }]`. */
  const copiesOf = async (proposalId) =>
    (
      await db.query(
        `SELECT id, shown_in AS "shownIn" FROM table_stores
          WHERE proposal_id=$1 AND source_document_id IS NOT NULL ORDER BY id`,
        [proposalId],
      )
    ).rows;

  return {
    take,
    createChart,
    createOwnChart,
    writeChart,
    savedMeanwhile,
    createFigures,
    addFigures,
    takeFigures,
    figuresIn,
    headOf,
    stored,
    shown,
    copiesOf,
  };
}
