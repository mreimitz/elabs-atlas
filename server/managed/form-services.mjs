import { createHash } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { catalogPlace } from "./catalog-documents.mjs";
import { publishedForm } from "./published-forms.mjs";
import { storeBehind } from "./table-published.mjs";
import { plainNameKey, tableRef } from "./table-links.mjs";
import { repeatOnTypeChange } from "./table-type-check.mjs";
import { WRITE_OPTIONS, rowsCause } from "./table-row-services.mjs";
import {
  TABLE_LIMIT_DEFAULTS,
  TableRowsError,
  createStore,
} from "./table-rows.mjs";
import {
  OWN_ANSWERS_MAX,
  answerTotals,
  changeAnswer,
  liveQuestions,
  lockAnswerStore,
  ownAnswers,
  sendAnswer,
} from "./form-answers.mjs";
import { formSettings, isFormOpen } from "../../src/spec/form-source.mjs";
import { loadTable } from "../../src/spec/table-source.mjs";
import { serialToIso, todaySerial } from "../../src/spec/formula/values.mjs";

/**
 * DG-590 (590-B3): answering a form, over form-answers.mjs.
 *
 * Every call decides `form.answer` on the form, with the publication the
 * stored form names as its evidence. Without that right, and for a form that
 * is unknown, was never published or lies in the Trash
 * (published-forms.mjs), the answer is the same `not-found`.
 *
 * The person has no right to the table and learns nothing of it. The server
 * reads what it needs of the table itself; out go only the form's own words,
 * the published questions and the person's own answers. A question is named by
 * `questionId`, never by its column.
 *
 * Which rows: the stored form names the table it was published with. That
 * table in the Trash, purged, or a fixed copy takes no answers (`form-closed`,
 * which does not say why); brought back, it takes them again. A table that
 * moved to Public keeps its one store (table-published.mjs `storeBehind`), so
 * the answers go there and are no private answers any more.
 *
 * A write takes the row store's lock first (`lockAnswerStore`) and reads the
 * form, whether it is closed, the table and its place after that, in the same
 * transaction. Whoever closes a form takes that lock too (590-C).
 *
 * No row id leaves beside the person: not in a log, an audit row, a kept
 * answer of a request or a live notice, and `seq` is dropped here.
 */

const UTF8 = new TextDecoder("utf-8", { fatal: true });
const SUBJECT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEND = "form.answers.send";

const notFound = () => new StoreError("not-found");
const closed = () => new TableRowsError("form-closed");
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/**
 * What the outside calls a question. Its column's key stays inside, and the id
 * cannot be worked out from a guess: the table's id, which a respondent is
 * never told, is part of it. Publishing the form again keeps it, so a page
 * opened before never puts an answer under another question.
 */
export const questionId = ({ formId, tableId }, key) =>
  `q${sha256(JSON.stringify([tableId, formId, key])).slice(0, 16)}`;

/** The answers as sent, by column key. A question the form never had is refused. */
function byKey(published, answers) {
  const keys = new Map(
    published.questions.map(({ key }) => [questionId(published, key), key]),
  );
  return Object.fromEntries(
    Object.entries(answers).map(([id, value]) => {
      if (!keys.has(id))
        throw new TableRowsError("invalid-input", { reason: "not-asked" });
      return [keys.get(id), value];
    }),
  );
}

/** `answers` by column key as they go out, by question id. */
const byId = (published, answers) =>
  Object.fromEntries(
    Object.entries(answers).map(([key, value]) => [
      questionId(published, key),
      value,
    ]),
  );

/** A refusal with the question's id for its column's key. */
function outside(published, error) {
  if (!(error instanceof TableRowsError) || error.details?.key === undefined)
    return error;
  const { key, reason } = error.details;
  return new TableRowsError(error.code, {
    reason,
    question: questionId(published, key),
  });
}

export function createFormServices(config) {
  const c = config.context ?? createServiceContext(config);
  const tenantId = c.settings.tenantId;
  const limits = config.tableLimits ?? TABLE_LIMIT_DEFAULTS;
  // Test seam, as in table-row-services.mjs: the serial day of a request's time.
  const today = config.formulaToday ?? ((now) => todaySerial(new Date(now)));
  const dayOf = (state) => serialToIso(today(state.now));

  /** Decides `form.answer` on the stored form, or `not-found`. */
  async function decide(tx, { actor, state }, published) {
    const { formId: id, publicationId } = published;
    const resource = { kind: "document", id };
    try {
      const facts = await c.load(
        tx,
        actor,
        state,
        "form.answer",
        resource,
        publicationId === null ? {} : { view: "publication", publicationId },
      );
      c.decide(facts, actor, state.now, "form.answer", resource, {
        publicationId,
      });
    } catch (error) {
      if (error instanceof StoreError && error.code === "forbidden")
        throw notFound();
      throw error;
    }
  }

  /** The stored form this person may answer, and who they are. */
  async function enter(tx, given, formId) {
    const state = await c.authenticate(tx, given, { deferred: true });
    const who = { actor: state.actor, state };
    const published = await publishedForm(tx, { formId, tenantId });
    if (!published) throw notFound();
    await decide(tx, who, published);
    return { ...who, published };
  }

  const documentOf = async (tx, id) =>
    (
      await tx.query(
        `SELECT d.id, d.kind, d.deleted_at IS NOT NULL AS gone, d.folder_id, d.published_as, r.source_bytes, pr.source_bytes AS parent_bytes
           FROM documents d JOIN subjects u ON u.id=d.owner_id
           JOIN revisions r ON r.id=d.head_revision_id AND r.document_id=d.id
           LEFT JOIN documents p ON p.id=d.parent_document_id AND p.kind='workbook'
           LEFT JOIN revisions pr ON pr.id=p.head_revision_id AND pr.document_id=p.id
          WHERE d.id=$1::uuid AND u.tenant_id=$2::uuid`,
        [id, tenantId],
      )
    ).rows[0] ?? null;

  function sourceOf(bytes, kind) {
    if (!bytes) return null;
    try {
      const loaded = loadTable(UTF8.decode(bytes));
      return loaded?.kind === kind ? (loaded.source ?? null) : null;
    } catch {
      return null;
    }
  }

  /**
   * The rows of the table `tableId`, its own or those it moved to Public:
   * `{ storeId, ownerId }`, `ownerId` the document whose definition the cells
   * follow and `storeId` null while it has no rows; null for a fixed copy,
   * which takes none.
   */
  async function rowsOf(tx, tableId) {
    const { rows } = await tx.query(
      "SELECT id FROM table_stores WHERE document_id=$1::uuid AND tenant_id=$2::uuid AND kind='table'",
      [tableId, tenantId],
    );
    if (rows.length) return { storeId: rows[0].id, ownerId: tableId };
    const behind = await storeBehind(tx, { documentId: tableId, tenantId });
    if (!behind) return { storeId: null, ownerId: tableId };
    return behind.kind === "table"
      ? { storeId: behind.id, ownerId: behind.ownerId }
      : null;
  }

  /**
   * The table a form's answers go to, as it is now, read for the server alone:
   * `{ storeId, table, lists, folderId }`, or null when it takes no answers.
   * `folderId` is where its rows are seen: with the published table in the
   * Trash they are its draft's alone.
   */
  async function tableNow(tx, tableId) {
    const named = await documentOf(tx, tableId);
    if (!named || named.gone || named.kind !== "table") return null;
    const found = await rowsOf(tx, tableId);
    if (!found) return null;
    const owner =
      found.ownerId === tableId ? named : await documentOf(tx, found.ownerId);
    const table = sourceOf(owner?.source_bytes, "table");
    if (!table) return null;
    return {
      storeId: found.storeId,
      table,
      lists: sourceOf(owner.parent_bytes, "workbook")?.lists ?? {},
      folderId: (owner.gone ? named : owner).folder_id,
    };
  }

  /**
   * The same for a write, with the store made if there is none and locked
   * before anything of the table is read. `table` is what the answer is
   * checked against and `tablePublic` holds until the transaction ends.
   *
   * DG-593: a table that moved to Public or went away since `named` was read
   * gets no store here; the whole answer starts again (`write`), and then goes
   * to the rows in Public or finds the form closed. An answer needs no
   * `typeCheck`: the table's columns and place are read after the store's lock.
   * What is not held, as for any row: the rows of a linked table and the shared
   * choices of a workbook.
   */
  async function lockedTable(tx, { state }, tableId) {
    const named = await documentOf(tx, tableId);
    if (!named || named.gone || named.kind !== "table") throw closed();
    const found = await rowsOf(tx, tableId);
    if (!found) throw closed();
    let { storeId } = found;
    if (!storeId)
      ({ storeId } = await createStore(tx, {
        tenantId,
        documentId: tableId,
        publishedAs: named.published_as,
      }));
    await lockAnswerStore(tx, { storeId });
    const now = await tableNow(tx, tableId);
    // The store follows its table into Public; another one is another table.
    if (now?.storeId !== storeId) throw closed();
    return {
      ...now,
      tablePublic:
        (await catalogPlace(tx, c, state, now.folderId)) === "public",
    };
  }

  /** For each link question the rows its names may mean (`links` in form-answers.mjs). */
  async function linksOf(tx, published, table) {
    const links = {};
    for (const { key, type } of published.questions) {
      if (type !== "link") continue;
      const target = tableRef(table.columns.find((col) => col.key === key));
      if (!target) continue;
      const at = await tableNow(tx, target);
      if (!at?.storeId) continue;
      const { columns } = at.table;
      const name = plainNameKey(columns);
      links[key] = {
        targetStoreId: at.storeId,
        nameColumn: columns.find((col) => col.key === name) ?? null,
      };
    }
    return links;
  }

  /**
   * Refuses an id sent to a person question that is nobody of this workspace.
   * `own`, the person's answer so far, keeps what it holds. An id of no known
   * shape is left to the answer's own check.
   */
  async function provePeople(tx, published, sent, own = {}) {
    const asked = published.questions
      .filter(({ type }) => type === "person")
      .map(({ key }) => ({
        key,
        id: typeof sent[key] === "string" ? sent[key].toLowerCase() : "",
      }))
      .filter(({ key, id }) => SUBJECT_ID.test(id) && own[key] !== id);
    if (!asked.length) return;
    const known = new Set(
      (
        await tx.comments.peopleNames({
          tenantId,
          ids: asked.map(({ id }) => id),
        })
      ).map(({ id }) => id),
    );
    const wrong = asked.find(({ id }) => !known.has(id));
    if (wrong)
      throw new TableRowsError("invalid-input", {
        reason: "does-not-fit",
        key: wrong.key,
      });
  }

  const guardOf = (tx, actor) => ({
    actorId: actor.id,
    epoch: tx.policyEpoch,
    credential: {
      kind: actor.credential === "api-key" ? "api-key" : "session",
      id: actor.sessionId,
      version: actor.sessionVersion,
    },
  });

  // The cause is taken outside the transaction, which wraps whatever is thrown
  // inside. All of `fn` is done again, the decision included, when the table
  // moved before its first store was made (`lockedTable`).
  async function write(fn) {
    return repeatOnTypeChange(async () => {
      try {
        return await c.store.transaction(async (tx) => {
          return await fn(tx);
        }, WRITE_OPTIONS);
      } catch (error) {
        throw rowsCause(error);
      }
    });
  }
  async function read(fn) {
    try {
      return await c.store.read(fn);
    } catch (error) {
      throw rowsCause(error);
    }
  }

  /**
   * Everything a write stands on, after the store's lock. The form is read
   * again: it may have been closed, or published otherwise, while this waited.
   */
  async function underLock(tx, who) {
    const { formId, tableId, publicationId } = who.published;
    const at = await lockedTable(tx, who, tableId);
    const published = await publishedForm(tx, { formId, tenantId });
    if (!published) throw notFound();
    // Published for another table meanwhile: the person's page is an old one.
    if (published.tableId !== tableId) throw closed();
    if (published.publicationId !== publicationId)
      await decide(tx, who, published);
    return {
      published,
      at,
      input: {
        guard: guardOf(tx, who.actor),
        published,
        storeId: at.storeId,
        table: at.table,
        lists: at.lists,
        links: await linksOf(tx, published, at.table),
        day: dayOf(who.state),
        limits,
      },
    };
  }

  /** What a respondent sees of a question: nothing of the column behind it. */
  const questionOut = (published) => (q) => ({
    id: questionId(published, q.key),
    label: q.label,
    type: q.type,
    required: q.required === true,
    ...(Array.isArray(q.options) ? { options: [...q.options] } : {}),
    ...(q.unit ? { unit: q.unit } : {}),
    ...(q.many ? { many: true } : {}),
    ...(q.type === "link" && q.names === "fixed"
      ? {
          names: (Object.hasOwn(published.fixedNames, q.key)
            ? published.fixedNames[q.key]
            : []
          ).map(({ name }) => name),
        }
      : {}),
  });

  return Object.freeze({
    /**
     * The form to fill in, with the person's own answers: `{ title, intro,
     * open, closes, once, after, questions, answers, people }`. `people` names
     * those the person's own answers hold.
     */
    async fill({ actor: given, formId: sentId }) {
      const formId = requireUuid(sentId);
      return read(async (tx) => {
        const { actor, state, published } = await enter(tx, given, formId);
        const { form } = published;
        const { once, after, closes } = formSettings(form);
        const at = await tableNow(tx, published.tableId);
        const live = at
          ? liveQuestions(published, at.table, at.lists)
          : new Map();
        const own = at?.storeId
          ? (
              await ownAnswers(tx, {
                published,
                storeId: at.storeId,
                table: at.table,
                lists: at.lists,
                respondentId: actor.id,
              })
            ).answers
          : [];
        const people = published.questions
          .filter(({ type }) => type === "person")
          .flatMap(({ key }) => own.map(({ answers }) => answers[key]))
          .filter((id) => typeof id === "string" && SUBJECT_ID.test(id));
        const names = people.length
          ? await tx.comments.peopleNames({
              tenantId,
              ids: [...new Set(people)],
            })
          : [];
        return {
          title: form.title,
          intro: form.intro ?? null,
          open:
            live.size > 0 &&
            isFormOpen(form, dayOf(state), {
              closed: published.closed !== false,
            }),
          closes,
          once,
          after,
          questions: published.questions
            .filter(({ key }) => !at || live.has(key))
            .map(questionOut(published)),
          answers: own.map(({ id, at: when, answers }) => ({
            id,
            at: when,
            answers: byId(published, answers),
          })),
          people: Object.fromEntries(
            names.map(({ id, displayName }) => [id, displayName]),
          ),
        };
      });
    },

    /**
     * Sends one answer: `{ sent: true }`. The same request again (`key`), also
     * after the form closed, is answered the same and stored once; the kept
     * answer names no row.
     */
    async send({ actor: given, formId: sentId, key, answers }) {
      const formId = requireUuid(sentId);
      requireUuid(key);
      return write(async (tx) => {
        const who = await enter(tx, given, formId);
        const keyed = {
          tenantId,
          actorId: who.actor.id,
          operation: SEND,
          key,
        };
        const fingerprint = `sha256:${sha256(JSON.stringify([who.published.formId, answers]))}`;
        const kept = await tx.idempotency.lock(keyed);
        if (kept) {
          if (kept.fingerprint !== fingerprint)
            throw new TableRowsError("idempotency-conflict");
          return kept.result;
        }
        const { published, at, input } = await underLock(tx, who);
        try {
          const sent = byKey(published, answers);
          if (!liveQuestions(published, at.table, at.lists).size)
            throw closed();
          await provePeople(tx, published, sent);
          await sendAnswer(tx, {
            ...input,
            answers: sent,
            tablePublic: at.tablePublic,
            // DG-590: every read of a table words such an author as the form.
            hiddenNames: true,
          });
        } catch (error) {
          throw outside(published, error);
        }
        const result = { sent: true };
        await tx.idempotency.put({ ...keyed, fingerprint, result });
        return result;
      });
    },

    /**
     * Changes the person's own answer `answerId`, whole: `{ saved: true }`.
     * Any other id, somebody else's answer too, is one `not-own-answer`.
     */
    async change({
      actor: given,
      formId: sentId,
      answerId: sentAnswer,
      answers,
    }) {
      const formId = requireUuid(sentId);
      const answerId = requireUuid(sentAnswer).toLowerCase();
      return write(async (tx) => {
        const who = await enter(tx, given, formId);
        const { published, input } = await underLock(tx, who);
        try {
          const sent = byKey(published, answers);
          const { answers: own } = await ownAnswers(tx, {
            ...input,
            respondentId: who.actor.id,
          });
          const mine = own.find(({ id }) => id === answerId);
          // Of an id that is not theirs nothing is checked first; past the
          // newest answers it cannot be told here, and every id is proved.
          if (mine || own.length === OWN_ANSWERS_MAX)
            await provePeople(tx, published, sent, mine?.answers);
          await changeAnswer(tx, { ...input, answerId, answers: sent });
        } catch (error) {
          throw outside(published, error);
        }
        return { saved: true };
      });
    },

    /** How often each choice was given, or `{ totals: null }` without a reason. */
    async totals({ actor: given, formId: sentId }) {
      const formId = requireUuid(sentId);
      return read(async (tx) => {
        const { actor, state, published } = await enter(tx, given, formId);
        const at = await tableNow(tx, published.tableId);
        if (!at?.storeId) return { totals: null };
        const { totals } = await answerTotals(tx, {
          published,
          storeId: at.storeId,
          table: at.table,
          lists: at.lists,
          respondentId: actor.id,
          day: dayOf(state),
        });
        return {
          totals:
            totals?.map(({ key, counts }) => ({
              question: questionId(published, key),
              counts,
            })) ?? null,
        };
      });
    },
  });
}
