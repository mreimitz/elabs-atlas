/**
 * DG-587: tables that belong together. Made inside `createContentServices`,
 * which hands over its own decisions (`kit`), so a workbook is decided as any
 * other create, save or move is.
 *
 * - `createWorkbook`: a workbook and its first tables, in one transaction.
 * - `addTables`: tables made in a workbook, document, story or whiteboard.
 * - `aroundTable`: a workbook made around a table of the library ("Add a table
 *   beside it"); the table keeps its id, rows and history.
 * - `standAlone`: a table leaves what it belongs to and is a table of the library.
 * - `describe`: the tables of one parent as its map shows them.
 * - `saveTemplate`, `ownTemplates`: a template is one text in the person's Personal
 *   folder that holds copies of the tables; `createWorkbook` starts from its parts.
 * - `dryRun` (MCP only) on the first three: every step runs and is rolled back.
 * - `prepareImported`: a workbook whose tables bring their rows from a file (table-import-services.mjs).
 * - `spreadLists`: a saved workbook's shared choices, carried into its tables.
 *
 * New tables name each other by the keys they are given with
 * (`table: ws/<key>`); every table gets a new id, and nothing keeps a tie to
 * the template or file it came from.
 */
import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { requireUuid } from "./facts.mjs";
import { commandAudit, validateRequest } from "./service-context.mjs";
import { exactSource } from "./source-selection.mjs";
import {
  MAX_WORKBOOK_TABLES,
  mayOwn,
  mayOwnDocuments,
  ownedChartRefused,
} from "./owned-charts.mjs";
import { lockDocument } from "./owned-chart-cascade.mjs";
import { tableProblems } from "./table-graph.mjs";
import { decideTaking } from "./table-downloads.mjs";
import { rowsCause } from "./table-row-services.mjs";
import { TABLE_LIMITS } from "../../src/spec/table-schema.mjs";
import { loadTable, parseTable } from "../../src/spec/table-source.mjs";
import { ensurePersonalRoot } from "./folder-services.mjs";
import {
  listColumns,
  listsNamed,
  listsOf,
  newTemplateText,
  newWorkbookText,
  pointedAt,
  tablesTogether,
  targetsFirst,
  templateParts,
  withListChange,
  withLists,
  withoutLists,
} from "../../src/spec/table-workbook.mjs";

/** Column types nobody types into; an example row carries no value for them. */
const WORKED_OUT = new Set(["formula", "lookup", "rollup"]);
/** The templates of one person the Create window offers, the newest first. */
const OWN_TEMPLATES = 50;
/** A workbook owns its tables; a template holds copies of them in its text. Never both. */
export const templateMixed = () =>
  tableProblems([
    {
      code: "template-tables",
      path: "tables",
      message:
        "This text is a template: it holds its tables itself. Start a workbook from it instead.",
    },
  ]);
/** The name a workbook made around a table starts with. */
export const beside = (title) => `${title} and more`;

/** Refuses `yaml` unless it is a definition of `kind`, each problem named (after `name`). */
function requireDefinition(yaml, kind, name = null) {
  const loaded = loadTable(yaml);
  const problems = loaded.diagnostics.map(({ code, path, message }) => ({
    code,
    path: path ?? "",
    message: name ? `${name}: ${message}` : message,
  }));
  if (!problems.length && loaded.kind !== kind)
    problems.push({
      code: "wrong-kind",
      path: "",
      message: `This source is no ${kind}.`,
    });
  if (problems.length) throw tableProblems(problems);
  return loaded.source;
}

/** The lists of `lists` that `source`'s columns name with the very same choices. */
function sameLists(source, lists) {
  const own = new Map(source.columns.map((column) => [column.key, column]));
  return Object.fromEntries(
    listsNamed(source)
      .filter(
        ({ list, key }) =>
          Object.hasOwn(lists, list) &&
          JSON.stringify(lists[list].options) ===
            JSON.stringify(own.get(key).options),
      )
      .map(({ list }) => [list, lists[list]]),
  );
}

/**
 * The texts of new `tables` (`[{ key, yaml }]`), ready to store: ids given,
 * connections pointed at them, shared choices filled in (`lists`), examples
 * taken out and kept beside.
 */
function plan(tables, { lists, rows }) {
  const keys = new Set(tables.map(({ key }) => key));
  if (keys.size !== tables.length) throw new StoreError("invalid-input");
  let together;
  try {
    together = tablesTogether(tables).tables;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw tableProblems([
      { code: "invalid-yaml", path: "", message: "A table does not load." },
    ]);
  }
  const ids = new Map(together.map(({ key }) => [key, randomUUID()]));
  const planned = together.map(({ key, yaml, source }) => {
    const name = typeof source?.title === "string" ? source.title : key;
    const examples = Array.isArray(source?.examples) ? source.examples : [];
    if (examples.length > TABLE_LIMITS.examples)
      throw tableProblems([
        {
          code: "too-many",
          path: "examples",
          message: `${name}: at most ${TABLE_LIMITS.examples} example rows.`,
        },
      ]);
    const text = withLists(pointedAt(yaml, ids), lists);
    const table = requireDefinition(text, "table", name);
    const typed = new Set(
      table.columns
        .filter(({ type }) => !WORKED_OUT.has(type))
        .map((column) => column.key),
    );
    return {
      key,
      id: ids.get(key),
      title: table.title,
      yaml: text,
      source: table,
      examples:
        rows === "examples"
          ? examples.map((row) =>
              Object.fromEntries(
                Object.entries(row ?? {}).filter(([k]) => typed.has(k)),
              ),
            )
          : [],
    };
  });
  // Rows in the order their connections need: the names first, then who names them.
  const order = targetsFirst(
    together.map(({ key, source }) => ({ key, source })),
  );
  return { planned, order };
}

export function createWorkbookServices(kit) {
  const {
    c,
    config,
    tags,
    preconditions,
    rendererVersion,
    authorized,
    head,
    lock,
    prove,
    publishAfter,
    mayBePublic,
    requireKindsPlaceable,
    retryFor,
    storedBinding,
    storeBinding,
    toDocument,
    rehearsed,
    createTemplate,
  } = kit;
  const tenantId = c.settings.tenantId;
  const etagOf = (d) =>
    tags.aggregateEtag({
      tenantId,
      kind: "document",
      id: d.id,
      version: String(d.version),
    });
  const revision = (yaml, actor, given = {}) => ({
    sourceBytes: exactSource(yaml),
    actorId: actor.id,
    schemaVersion: "1",
    rendererVersion,
    summary: "",
    kind: "edit",
    valid: true,
    diagnostics: [],
    // A later revision keeps the review base of the one before it (repositories/content.mjs).
    dependencies: [],
    overrideBases: [],
    assetIds: [],
    ...given,
  });

  /** Stores `planned` tables in `parent` from `position` on, then their links and example rows. */
  async function makeTables(
    tx,
    { actor, state, parent, planned, order, position, requestId, kind },
  ) {
    const made = [];
    for (const [index, table] of planned.entries())
      made.push(
        await tx.documents.createWithRevision({
          id: table.id,
          folderId: parent.folderId,
          ownerId: parent.ownerId,
          title: table.title,
          kind: "table",
          visibility: parent.visibility,
          parentDocumentId: parent.id,
          position: position + index,
          catalogSource: null,
          revision: revision(table.yaml, actor, { kind }),
          audit: commandAudit(actor, "document.create", requestId),
        }),
      );
    // Once every one exists: a connection may name a table made after its own.
    for (const { id, yaml } of planned)
      await config.applyTableDefinition?.(tx, {
        actor,
        documentId: id,
        before: null,
        yaml,
      });
    const byKey = new Map(planned.map((table) => [table.key, table]));
    for (const key of order) {
      const { id, examples } = byKey.get(key);
      if (examples.length)
        await config.seedTableRows(tx, {
          actor,
          documentId: id,
          rows: examples,
        });
    }
    for (const table of made) await prove(tx, actor, state, table);
  }
  const named = (planned) =>
    planned.map(({ key, id, title }) => ({ key, id, title }));

  /**
   * A dry run's answer: the new tables as `describe` would show them, under
   * their keys, since their ids go with the rollback.
   */
  async function rehearsal(tx, { actor, state, planned }) {
    const keys = new Map(planned.map(({ id, key }) => [id, key]));
    const tables = [];
    for (const { id, key } of planned) {
      const table = await config.tableOverview(tx, {
        actor,
        state: { ...state, readBudget: { ...state.readBudget } },
        documentId: id,
      });
      tables.push({
        ...table,
        id: key,
        links: table.links.map((link) =>
          keys.has(link.table.id)
            ? { ...link, table: { ...link.table, id: keys.get(link.table.id) } }
            : link,
        ),
      });
    }
    return { dryRun: true, value: { tables } };
  }

  /** A refused circle in words that name the tables this person can open. */
  const worded = async (tx, actor, run) => {
    try {
      return await run();
    } catch (error) {
      throw typeof config.nameTableCircle === "function"
        ? await config.nameTableCircle(tx, actor, error)
        : error;
    }
  };

  /** `document.create` in `folderId`; false when the person may not even see that. */
  async function mayAdd(tx, actor, state, folderId) {
    try {
      await authorized(
        tx,
        actor,
        state,
        "document.create",
        { kind: "folder", id: folderId },
        { contentValidated: true },
      );
      return true;
    } catch (error) {
      if (error instanceof StoreError && error.code === "not-found")
        return false;
      throw error;
    }
  }

  /**
   * DG-592: a workbook called `title` with `tables` (`[{ key, yaml }]`), whose rows wait in an
   * import. Throws at once when a text is no table; nothing is read or written. Answers
   * `{ tables: [{ key, id, title }], make(tx, { actor, state, folderId, requestId }) }`:
   * `make` stores the workbook and its tables inside the caller's transaction, decided as
   * `createWorkbook` decides, and answers the workbook's id. The caller gives the tables
   * their rows in the same transaction. No example row is written, so no store is made here.
   */
  function prepareImported({ title, tables }) {
    const yaml = newWorkbookText({ title });
    requireDefinition(yaml, "workbook");
    const { planned, order } = plan(tables, { lists: {}, rows: "none" });
    return {
      tables: named(planned),
      make: (tx, { actor, state, folderId, requestId }) =>
        worded(tx, actor, async () => {
          const { d, publicly } = await storeWorkbook(tx, {
            actor,
            state,
            folderId,
            requestId,
            title,
            yaml,
            planned,
            order,
            kind: "edit",
          });
          if (publicly)
            publishAfter(
              tx,
              {},
              { actor, documentId: d.id, requestId, whole: false },
            );
          return d.id;
        }),
    };
  }

  /** The decision, the place and the new documents of a workbook; `{ made, d, publicly }`. */
  async function storeWorkbook(
    tx,
    { actor, state, folderId, requestId, title, yaml, planned, order, kind },
  ) {
    const f = await authorized(
      tx,
      actor,
      state,
      "document.create",
      { kind: "folder", id: folderId },
      { contentValidated: true },
    );
    await requireKindsPlaceable(tx, c, state, folderId, ["workbook", "table"], {
      outsidePublic: !mayBePublic(f, folderId),
    });
    const made = await tx.documents.createWithRevision({
      folderId,
      ownerId: actor.id,
      title,
      kind: "workbook",
      visibility: "shared",
      parentDocumentId: null,
      catalogSource: null,
      revision: revision(yaml, actor, { kind }),
      audit: commandAudit(actor, "document.create", requestId),
    });
    await makeTables(tx, {
      actor,
      state,
      parent: made,
      planned,
      order,
      position: 0,
      requestId,
      kind,
    });
    const { d } = await prove(tx, actor, state, made);
    return { made, d, publicly: mayBePublic(f, d.folderId) };
  }

  async function createWorkbook({
    actor,
    input,
    requestId,
    idempotencyKey,
    dryRun = false,
    revisionKind = "edit",
  }) {
    validateRequest("CreateWorkbook", input);
    const retry = retryFor(actor, "content.create", idempotencyKey, dryRun, {
      input,
    });
    const source = requireDefinition(input.yaml, "workbook");
    if (source.tables) throw templateMixed();
    const { planned, order } = plan(input.tables, {
      lists: listsOf(input.yaml),
      rows: input.rows,
    });
    return rehearsed(dryRun, (end) =>
      c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        if (retry) {
          const kept = await storedBinding(tx, state, retry, true);
          if (kept) {
            const { d } = await head(tx, actor, state, kept.documentId);
            const own = await tx.documents.ownedTables(d.id);
            // The keys were the caller's own words: by place, while the tables are as made.
            return {
              value: {
                document: await toDocument(tx, d),
                tables: own.map(({ id, title }, index) => ({
                  key: input.tables[index]?.key ?? id,
                  id,
                  title,
                })),
              },
              etag: etagOf(d),
            };
          }
        }
        return worded(tx, actor, async () => {
          const { made, d, publicly } = await storeWorkbook(tx, {
            actor,
            state,
            folderId: input.folderId,
            requestId,
            title: source.title,
            yaml: input.yaml,
            planned,
            order,
            kind: revisionKind,
          });
          if (dryRun)
            return end(tx, () => rehearsal(tx, { actor, state, planned }));
          if (retry) await storeBinding(tx, state, retry, { value: made });
          const out = {
            value: {
              document: await toDocument(tx, d),
              tables: named(planned),
            },
            etag: etagOf(d),
          };
          if (publicly)
            publishAfter(tx, out, {
              actor,
              documentId: d.id,
              requestId,
              whole: false,
            });
          return out;
        });
      }),
    );
  }

  async function addTables({
    actor,
    documentId,
    input,
    requestId,
    dryRun = false,
    revisionKind = "edit",
  }) {
    requireUuid(documentId);
    validateRequest("AddTables", input);
    return rehearsed(dryRun, (end) =>
      c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await lock(tx, [documentId], actor, state);
        const { f, d, r } = await head(tx, actor, state, documentId);
        if (!mayOwn(d.kind, "table")) throw new StoreError("invalid-input");
        if (templateParts(r.yaml)) throw templateMixed();
        const own = await tx.documents.ownedTables(documentId);
        if (own.length + input.tables.length > MAX_WORKBOOK_TABLES)
          throw ownedChartRefused("full-of-tables");
        const lists = d.kind === "workbook" ? listsOf(r.yaml) : {};
        // A column shares the workbook's choices only when they are the very same.
        const tables = input.tables.map(({ key, yaml }) => ({
          key,
          yaml: fitted(yaml, lists),
        }));
        const { planned, order } = plan(tables, { lists, rows: input.rows });
        return worded(tx, actor, async () => {
          await makeTables(tx, {
            actor,
            state,
            parent: d,
            planned,
            order,
            position:
              1 + Math.max(-1, ...own.map(({ position }) => position ?? 0)),
            requestId,
            kind: revisionKind,
          });
          // DG-588: what holds them is in Public already, so they are too.
          if (
            !dryRun &&
            mayBePublic(f, d.folderId) &&
            typeof config.publishSavedOwned === "function"
          )
            for (const { id } of named(planned))
              await config.publishSavedOwned(tx, {
                actor,
                documentId: id,
                requestId,
              });
          return end(tx, () =>
            dryRun
              ? rehearsal(tx, { actor, state, planned })
              : { value: { documentId, tables: named(planned) } },
          );
        });
      }),
    );
  }
  function fitted(yaml, lists) {
    // Not `loadTable`: its connections still name keys, and lists wait for their choices.
    const source = parseTable(yaml).value;
    return Array.isArray(source?.columns) && listsNamed(source).length
      ? withLists(yaml, sameLists(source, lists))
      : yaml;
  }

  async function aroundTable({
    actor,
    documentId,
    input,
    ifMatch,
    requestId,
    dryRun = false,
    revisionKind = "edit",
  }) {
    requireUuid(documentId);
    validateRequest("WorkbookAroundTable", input);
    preconditions.validateIfMatch(ifMatch);
    const { planned, order } = plan(input.tables ?? [], {
      lists: {},
      rows: input.rows ?? "empty",
    });
    return rehearsed(dryRun, (end) =>
      c.store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor),
            { f, d } = await head(tx, actor, state, documentId);
          if (d.kind !== "table") throw new StoreError("invalid-input");
          if ((d.parentDocumentId ?? null) !== null)
            throw ownedChartRefused("table-owned");
          if (d.visibility !== "shared" || d.lineage)
            throw ownedChartRefused("table-private");
          if (!(await mayAdd(tx, actor, state, d.folderId)))
            throw ownedChartRefused("table-folder");
          await requireKindsPlaceable(tx, c, state, d.folderId, ["workbook"], {
            outsidePublic: !mayBePublic(f, d.folderId),
          });
          const locked = await lockDocument(tx, documentId);
          await c.refresh(tx, actor, state);
          const expectedVersion = preconditions.requireIfMatch({
            ifMatch,
            tenantId,
            kind: "document",
            id: documentId,
            lockedVersion: locked.version,
          });
          // What is published or suggested is the table by itself (DG-588 publishes workbooks).
          if (await tx.documents.reviewedAlone(documentId))
            throw ownedChartRefused("table-published");
          const title = input.title ?? beside(d.title);
          const yaml = newWorkbookText({ title });
          requireDefinition(yaml, "workbook");
          return worded(tx, actor, async () => {
            const made = await tx.documents.createWithRevision({
              folderId: d.folderId,
              ownerId: d.ownerId,
              title,
              kind: "workbook",
              visibility: "shared",
              parentDocumentId: null,
              catalogSource: null,
              revision: revision(yaml, actor, { kind: revisionKind }),
              audit: commandAudit(actor, "document.create", requestId),
            });
            // DG-591: downloads switched off stay off; the workbook's switch counts from now on.
            const downloadAllowed = await tx.documents.carryDownloadSwitch({
              fromId: documentId,
              toId: made.id,
            });
            await tx.documents.enterWorkbook({
              id: documentId,
              parentId: made.id,
              position: 0,
              expectedVersion,
              audit: {
                ...commandAudit(actor, "document.workbook.enter", requestId),
                details: {
                  parentDocumentId: made.id,
                  ...(typeof downloadAllowed === "boolean"
                    ? { downloadAllowed }
                    : {}),
                },
              },
            });
            // Who may open the table may open the workbook it is in now.
            await tx.documents.carryGrants({
              fromId: documentId,
              toId: made.id,
              tenantId,
            });
            await makeTables(tx, {
              actor,
              state,
              parent: made,
              planned,
              order,
              position: 1,
              requestId,
              kind: revisionKind,
            });
            const { d: workbook } = await prove(tx, actor, state, made);
            if (dryRun)
              return end(tx, () => rehearsal(tx, { actor, state, planned }));
            const out = {
              value: {
                document: await toDocument(tx, workbook),
                tables: [
                  { key: documentId, id: documentId, title: d.title },
                  ...named(planned),
                ],
              },
              etag: etagOf(workbook),
            };
            if (mayBePublic(f, d.folderId))
              publishAfter(tx, out, {
                actor,
                documentId: made.id,
                requestId,
                whole: false,
              });
            return out;
          });
        },
        { policyMutation: true },
      ),
    );
  }

  async function standAlone({ actor, documentId, input, ifMatch, requestId }) {
    requireUuid(documentId);
    validateRequest("StandAlone", input);
    preconditions.validateIfMatch(ifMatch);
    return c.store.transaction(
      async (tx) => {
        const state = await c.authenticate(tx, actor),
          { f, d, r } = await head(tx, actor, state, documentId),
          parentId = d.parentDocumentId ?? null;
        if (d.kind !== "table") throw new StoreError("invalid-input");
        if (parentId === null) throw ownedChartRefused("table-alone");
        if (d.visibility !== "shared") throw ownedChartRefused("table-private");
        if (!(await mayAdd(tx, actor, state, d.folderId)))
          throw ownedChartRefused("table-folder");
        await requireKindsPlaceable(tx, c, state, d.folderId, ["table"], {
          outsidePublic: !mayBePublic(f, d.folderId),
        });
        const locked = await lockDocument(tx, documentId, [parentId]);
        await c.refresh(tx, actor, state);
        let version = preconditions.requireIfMatch({
          ifMatch,
          tenantId,
          kind: "document",
          id: documentId,
          lockedVersion: locked.version,
        });
        if (locked.headRevisionId !== d.headRevisionId)
          throw new StoreError("precondition-failed");
        if (await tx.documents.publishedInPair(documentId))
          throw ownedChartRefused("table-linked");
        // Choices it shared are its own from now on.
        const yaml = withoutLists(r.yaml);
        if (yaml !== r.yaml)
          version = (
            await tx.documents.append({
              documentId,
              expectedHeadRevisionId: d.headRevisionId,
              expectedVersion: version,
              revision: revision(yaml, actor, {
                summary: "Stands alone",
              }),
              audit: commandAudit(actor, "document.write", requestId),
            })
          ).version;
        const value = await tx.documents.leaveParent({
          id: documentId,
          expectedVersion: version,
          audit: {
            ...commandAudit(actor, "document.library.move", requestId),
            details: { parentDocumentId: parentId },
          },
        });
        const moved = {
          value: await toDocument(tx, value),
          etag: etagOf(value),
        };
        if (mayBePublic(f, d.folderId))
          publishAfter(tx, moved, {
            actor,
            documentId,
            requestId,
            whole: true,
          });
        return moved;
      },
      { policyMutation: true },
    );
  }

  /** `{ documentId, tables }`, each table as the row services' `overview` answers it. */
  async function describe({ actor, documentId }) {
    requireUuid(documentId);
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const f = await authorized(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
      });
      if (!mayOwnDocuments(f.documents[documentId].kind))
        throw new StoreError("not-found");
      const tables = [];
      for (const { id } of await tx.documents.ownedTables(documentId))
        tables.push(
          await config.tableOverview(tx, {
            actor,
            // Each table on its own read budget, as the parts of a cascade are.
            state: { ...state, readBudget: { ...state.readBudget } },
            documentId: id,
          }),
        );
      return { documentId, tables };
    });
  }

  /**
   * Saves a table, or a workbook with its tables, as a template of the person's own, in their
   * Personal folder: a new document of kind `workbook` whose text holds copies
   * (`newTemplateText`). Everything is read as that person, the example rows as
   * the grid shows them; nothing in it leads back to where it came from. The
   * create is the ordinary one, with its key, limits and audit.
   *
   * DG-591: example rows are rows taken out, so each table is asked as a copy
   * with its rows is (`decideTaking`): who may not download it is refused
   * (`rows-copy-not-allowed`), in the transaction that reads the rows and
   * before any is read. A template without rows stays theirs to make.
   */
  async function saveTemplate({
    actor,
    documentId,
    input,
    requestId,
    idempotencyKey,
    revisionKind,
  }) {
    requireUuid(documentId);
    validateRequest("SaveTableTemplate", input);
    /** The example rows of the table `id`, or null where the template takes none. */
    const examplesOf = async (tx, state, id) => {
      if (input.rows !== "examples") return null;
      const own = { ...state, readBudget: { ...state.readBudget } };
      return config.tableExampleRows(tx, {
        actor,
        state: own,
        documentId: id,
        limit: TABLE_LIMITS.examples,
        decide: ({ f, publicationId }) =>
          decideTaking(
            c,
            tx,
            { actor, state: own, f, documentId: id, publicationId },
            () => new StoreError("rows-copy-not-allowed"),
          ),
      });
    };
    const reading = c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const { d, r } = await head(
        tx,
        actor,
        state,
        documentId,
        "document.read",
      );
      if (!["table", "workbook"].includes(d.kind))
        throw new StoreError("invalid-input");
      if (d.kind === "table")
        return {
          tables: [
            {
              id: d.id,
              yaml: withoutLists(r.yaml),
              rows: await examplesOf(tx, state, d.id),
            },
          ],
        };
      if (templateParts(r.yaml)) throw templateMixed();
      const tables = [];
      for (const { id } of await tx.documents.ownedTables(documentId)) {
        const own = await head(
          tx,
          actor,
          // Each table on its own read budget, as the parts of a cascade are.
          { ...state, readBudget: { ...state.readBudget } },
          id,
          "document.read",
        );
        tables.push({
          id,
          yaml: own.r.yaml,
          rows: await examplesOf(tx, state, id),
        });
      }
      return {
        about: parseTable(r.yaml).value?.about ?? null,
        lists: listsOf(r.yaml),
        tables,
      };
    });
    // The store answers any error but its own as an outage: a row refusal is
    // taken back out of it here, outside the transaction.
    const from = await reading.catch((error) => {
      throw rowsCause(error);
    });
    if (!from.tables.length)
      throw tableProblems([
        {
          code: "no-tables",
          path: "",
          message: "This workbook has no table to make a template from.",
        },
      ]);
    const yaml = newTemplateText({ ...from, title: input.title });
    const folder = await ensurePersonalRoot(c, { actor, requestId });
    return createTemplate({
      actor,
      input: {
        folderId: folder.value.id,
        title: input.title,
        kind: "workbook",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId,
      ...(idempotencyKey === undefined
        ? {}
        : {
            idempotencyKey,
            idempotencyRequest: { template: documentId, ...input },
          }),
      ...(revisionKind === undefined ? {} : { revisionKind }),
    });
  }

  /** The person's own templates, the newest first: `{ templates: [{ documentId, title, yaml }] }`. */
  async function ownTemplates({ actor }) {
    return c.store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const templates = [];
      for (const { id } of await tx.documents.ownTemplates({
        ownerId: actor.id,
        limit: OWN_TEMPLATES,
      })) {
        const { d, r } = await head(
          tx,
          actor,
          { ...state, readBudget: { ...state.readBudget } },
          id,
          "document.read",
        );
        if (templateParts(r.yaml))
          templates.push({ documentId: d.id, title: d.title, yaml: r.yaml });
      }
      return { templates };
    });
  }

  /**
   * A saved workbook's lists in its tables: one revision for each table whose
   * text changes, and with `renames` (`[{ key: list, from, to }]`) the cells
   * that held the renamed choice, all in the save's transaction. `lockedIds`
   * are the tables the save locked; one made since makes the save stale.
   */
  async function spreadLists(
    tx,
    { actor, documentId, yaml, renames = [], lockedIds, kind, requestId },
  ) {
    const own = await tx.documents.ownedTables(documentId);
    if (!own.length) return;
    const texts = await tx.designRecords.revisionTexts(
      own.map(({ headRevisionId }) => headRevisionId),
    );
    const lists = listsOf(yaml);
    const shown = listColumns(
      own.map(({ id, headRevisionId }) => ({
        id,
        yaml: texts.get(headRevisionId),
      })),
    );
    for (const table of own) {
      const before = texts.get(table.headRevisionId);
      const change = withListChange(before, {
        lists,
        renames,
        id: table.id,
        shown,
      });
      if (change.yaml === before) continue;
      if (!lockedIds.includes(table.id))
        throw new StoreError("precondition-failed");
      requireDefinition(change.yaml, "table", table.title);
      await tx.documents.append({
        documentId: table.id,
        expectedHeadRevisionId: table.headRevisionId,
        expectedVersion: table.version,
        revision: revision(change.yaml, actor, {
          kind,
          summary: "Shared choices changed",
        }),
        audit: commandAudit(actor, "document.write", requestId),
      });
      if (change.renames.length)
        await config.renameTableOptions(tx, {
          actor,
          documentId: table.id,
          yaml: change.yaml,
          renames: change.renames,
        });
    }
  }

  return {
    createWorkbook,
    prepareImported,
    addTables,
    aroundTable,
    standAlone,
    describe,
    saveTemplate,
    ownTemplates,
    spreadLists,
  };
}
