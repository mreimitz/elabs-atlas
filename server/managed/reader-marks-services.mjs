import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import {
  createSourceSelection,
  requireAuthoring,
} from "./source-selection.mjs";
import {
  RESOLVED_STATUSES,
  createDocumentResolution,
} from "./document-resolution.mjs";
import { documentReferenceOf } from "./document-references.mjs";
import { validateManagedModel } from "./projections.mjs";
import {
  MCP_VISIT_TOOL,
  createViewServices,
  requireUserSource,
} from "./view-services.mjs";

/**
 * DG-143 step 4: reader change marks. Per reader and using document, the
 * identity of each part the reader last saw there (`public.reader_marks`).
 *
 * `visit({ actor, documentId, input })` answers
 * POST /api/v1/documents/{documentId}/visit. `input` is exactly one of
 * `{ publicationId }` (authorized as GET /api/v1/publications/{id}/references,
 * `publication.read`) or `{ revisionId }` (authorized as
 * GET /api/v1/documents/{id}/revisions/{revisionId}/references,
 * `history.read`). The live view is resolved by document resolution, never
 * by the client; an unknown or unreadable document, revision or publication,
 * and a publication of another document, are the same `not-found`.
 *
 * The resolved embed tree is flattened depth first in document order to the
 * parts the reader may read now: a `ws/` embed whose status is `published`,
 * `draft` or `withdrawn` and which carries a target. Every other part
 * (`restricted`, `cycle`, `too-deep`, `over-budget`) is unreadable now: it is
 * never returned and its stored row is kept as it was. A part that occurs
 * more than once counts once, by its first readable occurrence.
 *
 * Inside one transaction the stored rows are locked, compared and replaced:
 * - nothing stored for this reader and document: `{ first: true }`, no changes;
 * - a readable part with a stored row whose status, publication or revision
 *   differs is a change (`from` the stored identity, `to` the live one);
 *   a part with no stored row is new, not a change;
 * - `compare` is true when the reader may read the part's history across both
 *   revisions (`history.read` with the compare revision, and the authoring
 *   rule, as GET /api/v1/documents/{id}/revisions/{revisionId}?compare= );
 * - the rows of the readable parts are replaced, the rows of the unreadable
 *   ones kept, and the rows of parts no longer embedded deleted (unless an
 *   unreadable include hides a subtree, when no stored row is deleted).
 *
 * Browser sessions only: a personal API key is `not-found`, as the inbox.
 * The write is refused during read-only directory-outage grace (503
 * `session-read-only`). No audit row: the marks are per-reader state that
 * grants nothing.
 *
 * Concurrency: the live view is resolved in its own read transaction before
 * the write transaction. Visits of one reader to a document that already has
 * marks are serialized by the `FOR UPDATE` on those rows. Two concurrent
 * first visits can both find no marks and both answer `first: true`; the rows
 * are inserted in part id order, so one waits for the other rather than
 * deadlocking. A visit whose view was resolved before a concurrent
 * visit's may store the older part version, which the next visit then
 * reports again. Once the read budget is spent, the remaining changes report
 * `compare: false`.
 */
const BUDGET = new Set(["read-budget-exceeded", "capacity-exceeded"]);
const INFRASTRUCTURE = new Set([
  "unavailable",
  "policy-unavailable",
  "store-unavailable",
  "transaction-retry-required",
  "transaction-closed",
  "authentication-required",
]);

function requireSessionActor(actor) {
  if (actor?.credential !== undefined) throw new StoreError("not-found");
}

/**
 * DG-335 E2a: a browser session, or with `apiKey: true` (passed only by the
 * MCP reader mark adapter, routes/reader-marks.mjs mcpReaderMarksAdapter) a
 * personal API key acting as its own person, as the inbox admits it. The
 * HTTP adapter never forwards `apiKey`, so the visit route stays
 * browser-session only. Anything else is the same `not-found`.
 */
function requireVisitActor(actor, apiKey) {
  if (apiKey !== false && apiKey !== true)
    throw new StoreError("invalid-input");
  if (apiKey && actor?.credential === "api-key") return;
  requireSessionActor(actor);
}

/**
 * `{ publicationId }` or `{ revisionId }`, plus an optional `source` (DG-205:
 * `viewer` by default, `presentation`, `review` or `embed:<documentId>`).
 */
export function visitSource(input) {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Object.prototype
  )
    throw new StoreError("invalid-input");
  const keys = Object.keys(input).filter((k) => k !== "source");
  if (keys.length !== 1 || !["publicationId", "revisionId"].includes(keys[0]))
    throw new StoreError("invalid-input");
  return { [keys[0]]: requireUuid(input[keys[0]]) };
}

/** The view source of a visit body (DG-205); invalid-input when not allowed. */
export function visitViewSource(input) {
  return requireUserSource(input.source);
}

/** Whether the reader may read this part now (load-bearing; see the module comment). */
export const readableNow = (embed) =>
  RESOLVED_STATUSES.includes(embed.status) && embed.target !== undefined;

/**
 * The parts of a resolved tree: `readable` (part id to its first readable
 * occurrence's target and status, in document order), `unreadable` (the ids of
 * the other parts) and `hidden` (an unreadable include hides its subtree).
 */
export function flattenParts(embeds, rootId) {
  const readable = new Map(),
    seen = new Set();
  let hidden = false;
  (function walk(list) {
    for (const embed of list ?? []) {
      if (readableNow(embed)) {
        const id = embed.target.documentId;
        if (id !== rootId && !readable.has(id))
          readable.set(id, { status: embed.status, target: embed.target });
        if (id !== rootId) seen.add(id);
        walk(embed.embeds);
        continue;
      }
      if (embed.name === "include") hidden = true;
      const id = documentReferenceOf(
        embed.reference,
      )?.documentId?.toLowerCase();
      if (id && id !== rootId) seen.add(id);
    }
  })(embeds);
  const unreadable = [...seen].filter((id) => !readable.has(id));
  return { readable, unreadable, hidden };
}

const versionOf = ({ status, target }) => ({
  status,
  revisionId: target.revisionId,
  publicationId: target.publicationId ?? null,
});
const storedVersion = (row) => ({
  status: row.status,
  revisionId: row.revision_id,
  publicationId: row.publication_id ?? null,
});
const differs = (a, b) =>
  a.status !== b.status ||
  a.revisionId !== b.revisionId ||
  a.publicationId !== b.publicationId;

export function createReaderMarks(config) {
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c }),
    resolution =
      config.resolution ??
      createDocumentResolution({ ...config, context: c, sources });
  const views = config.views ?? createViewServices({ ...config, context: c });

  async function live(actor, documentId, source) {
    const references = source.publicationId
      ? await resolution.publicationReferences({
          actor,
          publicationId: source.publicationId,
          view: "live",
        })
      : await resolution.revisionReferences({
          actor,
          documentId,
          revisionId: source.revisionId,
          view: "live",
        });
    if (references.documentId !== documentId) throw new StoreError("not-found");
    return references;
  }

  /** May the reader read the part's history across both revisions? */
  async function comparable(tx, actor, state, partId, from, to) {
    const f = await sources.load(
      tx,
      actor,
      state,
      "history.read",
      { kind: "document", id: partId, revisionId: to.revisionId },
      { compareRevisionId: from.revisionId },
    );
    requireAuthoring(f, actor, state.now, partId);
    return (
      f.revisions[to.revisionId]?.documentId === partId &&
      f.revisions[from.revisionId]?.documentId === partId
    );
  }

  async function numbers(tx, ids) {
    if (!ids.length) return new Map();
    const { rows } = await tx.query(
      `SELECT id, number FROM public.publications WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    return new Map(rows.map((r) => [r.id, Number(r.number)]));
  }

  return Object.freeze({
    async visit({ actor, documentId, input, apiKey = false }) {
      requireVisitActor(actor, apiKey);
      requireUuid(documentId);
      const source = visitSource(input);
      // An API key's visit names no browser view source (DG-205 sources are
      // the web app's); its view is recorded on the mcp channel below.
      if (apiKey && Object.hasOwn(input, "source"))
        throw new StoreError("invalid-input");
      const viewSource = visitViewSource(input);
      // DG-205: a diagram, component or image has no parts to mark (its
      // references are not followed, so `live` refuses it); its visit is
      // still one view, authorized below as the views read authorizes it.
      let references = null;
      try {
        references = await live(actor, documentId, source);
      } catch (e) {
        if (e?.name !== "StoreError" || e.code !== "not-found") throw e;
      }
      const parts = references
        ? flattenParts(references.embeds, documentId)
        : null;
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        if (
          !references &&
          !(await views.openedWithoutParts(
            tx,
            actor,
            state,
            documentId,
            source,
          ))
        )
          throw new StoreError("not-found");
        // DG-205: the visit is also one view, written in this transaction.
        // The read of the asset was authorized by `live` above (or, for a
        // kind without parts, by `openedWithoutParts`); an embed
        // source is refused like a malformed one unless the reader may read
        // the containing page and it really embeds this asset.
        if (
          !(await views.embedSourceAllowed(
            tx,
            actor,
            state,
            documentId,
            viewSource,
          ))
        )
          throw new StoreError("invalid-input");
        // DG-335 E2a: an API key's visit is an MCP view (key id and the
        // facade's name stored, no source), never a browser view, so view
        // counts split it by channel and DG-379's changed-since-visit, which
        // reads browser views only, is unchanged by it.
        await views.record(
          tx,
          apiKey
            ? {
                viewerId: actor.id,
                documentId,
                publicationId: source.publicationId,
                revisionId: source.revisionId,
                channel: "mcp",
                apiKeyId: actor.sessionId,
                tool: MCP_VISIT_TOOL,
                at: new Date(state.now),
              }
            : {
                viewerId: actor.id,
                documentId,
                publicationId: source.publicationId,
                revisionId: source.revisionId,
                channel: "user",
                source: viewSource,
                at: new Date(state.now),
              },
        );
        // An embedded asset counts as viewed but never moves the reader's
        // marks: the person did not open it as their own document. Nor does
        // presenting: the presentation shows no "What changed" notice, so
        // its visit must not consume the changes the next normal visit shows.
        if (
          !parts ||
          viewSource.startsWith("embed:") ||
          viewSource === "presentation"
        )
          return validateManagedModel("DocumentVisit", {
            first: false,
            changes: [],
          });
        const { readable, unreadable, hidden } = parts;
        const { rows: stored } = await tx.query(
          `SELECT part_document_id, status, revision_id, publication_id
             FROM public.reader_marks
            WHERE reader_id=$1 AND document_id=$2
            ORDER BY part_document_id
            FOR UPDATE`,
          [actor.id, documentId],
        );
        const first = stored.length === 0,
          before = new Map(stored.map((r) => [r.part_document_id, r])),
          pending = [];
        if (!first)
          for (const [id, part] of readable) {
            const row = before.get(id);
            if (!row) continue;
            const from = storedVersion(row),
              to = versionOf(part);
            if (differs(from, to)) pending.push({ id, part, from, to });
          }
        const number = await numbers(tx, [
          ...new Set(
            pending
              .flatMap(({ from, to }) => [from.publicationId, to.publicationId])
              .filter(Boolean),
          ),
        ]);
        const changes = [];
        let budget = true;
        for (const { id, part, from, to } of pending) {
          let compare = false;
          if (budget)
            try {
              compare = await comparable(tx, actor, state, id, from, to);
            } catch (e) {
              if (!(e instanceof StoreError)) throw e;
              if (BUDGET.has(e.code)) budget = false;
              else if (INFRASTRUCTURE.has(e.code)) throw e;
            }
          const version = (v) => ({
            ...v,
            publicationNumber: v.publicationId
              ? (number.get(v.publicationId) ?? null)
              : null,
          });
          changes.push({
            documentId: id,
            kind: part.target.kind,
            title: part.target.title,
            from: version(from),
            to: version(to),
            compare,
          });
        }
        if (readable.size) {
          // Part id order: concurrent first visits wait, never deadlock.
          const ids = [...readable.keys()].sort(),
            versions = ids.map((id) => versionOf(readable.get(id)));
          const values = [
            actor.id,
            documentId,
            ids,
            versions.map((v) => v.status),
            versions.map((v) => v.revisionId),
            versions.map((v) => v.publicationId),
          ];
          // Replace the marks the reader has, then add the new parts.
          await tx.query(
            `UPDATE public.reader_marks
                SET status=p.status, revision_id=p.revision,
                    publication_id=p.publication, visited_at=clock_timestamp()
               FROM unnest($3::uuid[], $4::text[], $5::uuid[], $6::uuid[])
                    AS p(part, status, revision, publication)
              WHERE reader_marks.reader_id=$1 AND reader_marks.document_id=$2
                AND reader_marks.part_document_id=p.part`,
            values,
          );
          await tx.query(
            `INSERT INTO public.reader_marks
                    (reader_id, document_id, part_document_id, status,
                     revision_id, publication_id)
             SELECT $1, $2, p.part, p.status, p.revision, p.publication
               FROM unnest($3::uuid[], $4::text[], $5::uuid[], $6::uuid[])
                    AS p(part, status, revision, publication)
             ON CONFLICT (reader_id, document_id, part_document_id) DO NOTHING`,
            values,
          );
        }
        if (!hidden)
          await tx.query(
            `DELETE FROM public.reader_marks
              WHERE reader_id=$1 AND document_id=$2
                AND NOT (part_document_id = ANY($3::uuid[]))`,
            [actor.id, documentId, [...readable.keys(), ...unreadable]],
          );
        return validateManagedModel("DocumentVisit", { first, changes });
      });
    },
  });
}
