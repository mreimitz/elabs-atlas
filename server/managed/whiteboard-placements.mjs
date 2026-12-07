import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { readChecks } from "./used-in-services.mjs";
import { isDocumentId } from "./whiteboard-placement-index.mjs";
import { ROLE_MAP_FOLDERS } from "./role-map-cache.mjs";
import { READ_BUDGET_COUNTERS } from "./repositories/read-models.mjs";
import {
  WHITEBOARD_LIMITS,
  loadWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";

const ownBudget = (state) => ({
  ...state,
  readBudget: { ...state.readBudget },
});
// The read budget ran out, or the policy's own size limits refused the
// document (`unavailable` with exactly that cause). Any other `unavailable` is
// a failure.
const budgetStop = (e) =>
  e?.name === "StoreError" &&
  (["read-budget-exceeded", "capacity-exceeded"].includes(e.code) ||
    (e.code === "unavailable" && e.cause?.code === "capacity-exceeded"));

/**
 * DG-537: what one caller may see of the documents placed on a whiteboard,
 * decided per placement on every read (nothing of a source is stored in the
 * board). The browser reads it through GET
 * /api/v1/documents/{documentId}/placements, the MCP `whiteboard` tool through
 * `sources`; both get the same states.
 *
 * - `ok`: the caller reads the source by the one document read rule
 *   (`readChecks(c).readAccess`): its head as GET /documents/{id}, else its
 *   current publication. A person who reads only the publication is a reader.
 * - `missing`: the source is in the Trash and the caller may read it there,
 *   by the rule that decides who sees a trashed document, the policy's
 *   `document.deleted.read` (the Trash list and GET /deleted/{id}): the owner
 *   of its folder or of the document for a shared one, its author for a
 *   private one. A former reader who does not see it in the Trash gets
 *   `restricted`.
 * - `restricted`: everything else. An unknown ID, an ID that names no document
 *   and an unreadable source are one answer with the same fields.
 *
 * `resolvedRevisionId`, with `ok` only, is the revision the placement shows
 * this caller: live, the revision the read rule answers (the head for a person
 * who may edit the source, else the current publication's); approved, the
 * current publication's, and absent while the source has none the caller may
 * read. `sources` says with `unapproved` which of the two it is: the source has
 * no current publication, which its head's own read (`publicationId`) tells the
 * same caller. Without it there is one this caller may not read.
 *
 * Cost: the folder tree and the sources' records are read once as sets; each
 * distinct source is then decided once, however often the board places it.
 * Every load of a source gets the read budget its own read would get, not a
 * share of the board's (a board may hold 200 large diagrams) nor what the
 * load before it left (the head's, before the publication's). A budget that
 * runs out, or a size limit of the policy (FACTS_LIMITS) that is passed,
 * while ONE source is decided makes every placement of that source
 * `restricted`, the answer of an unknown ID, so a large source the caller may
 * not see neither shows itself nor takes the others' answers away. The read
 * budget is counted by the server, before a statement or after its rows
 * arrive, never by a failed statement: the transaction goes on. A budget the
 * board's own read or the shared set read runs out of is `capacity-exceeded`
 * for the whole answer, and any other failure is thrown. The board's placement
 * limit (WHITEBOARD_LIMITS) bounds the sources of one read.
 */
export function createWhiteboardPlacements(config) {
  const c = config.context ?? createServiceContext(config);
  const checks = readChecks(c);
  // The same rules for a source, each load with the whole budget of `state`.
  const sourceChecks = readChecks({
    ...c,
    load: (tx, actor, state, ...rest) =>
      c.load(tx, actor, ownBudget(state), ...rest),
  });

  const capacity = (e) => {
    if (e?.code === "read-budget-exceeded")
      throw new StoreError("capacity-exceeded");
    throw e;
  };

  /** The folder tree and the records of `ids`, for this transaction's later loads. */
  async function prefetch(tx, state, ids) {
    const reads = tx.readModels?.withMetadataBudget?.({
      maxBytes: String(state.readBudget.metadataBytes),
      repeatable: true,
      shared: true,
    });
    if (typeof reads?.documents?.prefetchRecords !== "function") return;
    if (typeof reads.folders?.prefetchTree === "function")
      await reads.folders.prefetchTree({
        tenantId: c.settings.tenantId,
        maxFolders: ROLE_MAP_FOLDERS,
      });
    await reads.documents.prefetchRecords({
      tenantId: c.settings.tenantId,
      ids,
      budget: Object.fromEntries(
        READ_BUDGET_COUNTERS.map((k) => [k, String(state.readBudget[k])]),
      ),
    });
  }

  /** The document's read answer (`readAccess`), or null for what reads as not-found. */
  async function readable(tx, actor, state, id) {
    try {
      return await sourceChecks.readAccess(tx, actor, state, id);
    } catch (e) {
      if (e?.name === "StoreError" && e.code === "not-found") return null;
      throw e;
    }
  }

  /** Whether the caller sees the trashed document `id` in the Trash. */
  async function readableInTrash(tx, actor, state, id) {
    const resource = { kind: "document", id },
      action = "document.deleted.read",
      facts = await sourceChecks.factsOrNull(
        tx,
        actor,
        state,
        action,
        resource,
      );
    return (
      facts !== null &&
      sourceChecks.decide(facts, actor, state, action, resource)
    );
  }

  /** The current publication's revision of a source the caller reads, or null. */
  async function approvedRevision(tx, actor, state, { d, source, revision }) {
    if (source === "publication") return revision?.id ?? null;
    if (!d.publicationId) return null;
    const readable = await sourceChecks.readablePublication(
      tx,
      actor,
      state,
      d.id,
      d.publicationId,
    );
    return readable?.p.revisionId ?? null;
  }

  /**
   * One source's answer: `{missing: true}`, `{read, approved}` (`approved` only
   * when a placement asks for it), or null for what is `restricted`, a source
   * whose read budget runs out included.
   */
  async function decideSource(tx, actor, state, { id, trashed, approved }) {
    try {
      if (trashed)
        return (await readableInTrash(tx, actor, state, id))
          ? { missing: true }
          : null;
      const read = await readable(tx, actor, state, id);
      if (!read) return null;
      return {
        read,
        approved: approved
          ? await approvedRevision(tx, actor, state, read)
          : null,
      };
    } catch (e) {
      if (budgetStop(e)) return null;
      throw e;
    }
  }

  /**
   * One answer per entry of `placements` (`{asset, resolution}`), in order:
   * `{access, resolvedRevisionId?}` and, with `ok`, the source's `kind`, the
   * `source` it is read from ("head" or "publication") and, for an approved
   * placement of a source without a publication, `unapproved`; the route drops
   * these.
   */
  async function decided(tx, actor, state, placements) {
    // Each source's ID, and whether a placement shows its approved version.
    const wanted = new Map();
    for (const { asset, resolution } of placements)
      if (isDocumentId(asset)) {
        const id = asset.toLowerCase();
        wanted.set(id, wanted.get(id) || resolution === "approved");
      }
    if (!wanted.size) return placements.map(() => ({ access: "restricted" }));
    const { rows } = await tx.query(
      "SELECT id, deleted_at IS NOT NULL AS trashed FROM public.documents WHERE id = ANY($1::uuid[])",
      [[...wanted.keys()]],
    );
    if (rows.length)
      await prefetch(
        tx,
        state,
        rows.map((r) => r.id),
      );
    const found = new Map();
    for (const { id, trashed } of rows)
      found.set(
        id,
        await decideSource(tx, actor, state, {
          id,
          trashed,
          approved: wanted.get(id),
        }),
      );
    return placements.map((p) => {
      const entry = isDocumentId(p.asset)
        ? found.get(p.asset.toLowerCase())
        : null;
      if (entry?.missing) return { access: "missing" };
      if (!entry) return { access: "restricted" };
      const { d, source, revision } = entry.read;
      const shown =
        p.resolution === "approved"
          ? entry.approved
          : source === "head"
            ? d.headRevisionId
            : (revision?.id ?? null);
      return {
        access: "ok",
        ...(shown ? { resolvedRevisionId: shown } : {}),
        kind: d.kind,
        source,
        ...(p.resolution === "approved" && !d.publicationId
          ? { unapproved: true }
          : {}),
      };
    });
  }

  return Object.freeze({
    /**
     * `{ actor, placements }`, `placements` at most the board's limit of
     * `{asset, resolution}`: the answers of `decided`. For server callers that
     * hold a board the caller reads; it returns the source's kind.
     */
    async sources({ actor, placements }) {
      if (
        !Array.isArray(placements) ||
        placements.length > WHITEBOARD_LIMITS.placements
      )
        throw new StoreError("invalid-input");
      if (!placements.length) return [];
      return c.store
        .read(async (tx) =>
          decided(tx, actor, await c.authenticate(tx, actor), placements),
        )
        .catch(capacity);
    },
    /**
     * `{ actor, documentId }`: `{revisionId, placements: [{id, access,
     * resolvedRevisionId?}]}` of the board revision the caller reads, in board
     * order. An unreadable board and another kind are `not-found`.
     */
    async placements({ actor, documentId }) {
      requireUuid(documentId);
      return c.store
        .read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          const { d, revision } = await checks.readAccess(
            tx,
            actor,
            ownBudget(state),
            documentId.toLowerCase(),
          );
          if (d.kind !== "whiteboard" || !revision)
            throw new StoreError("not-found");
          const { board } = loadWhiteboard(revision.yaml);
          // A stored revision always loads; a failure is a store fault.
          if (!board) throw new StoreError("store-unavailable");
          const placed = board.objects.filter((o) => o.type === "placement");
          const states = await decided(tx, actor, state, placed);
          return {
            revisionId: revision.id,
            placements: placed.map(({ id }, index) => {
              const { access, resolvedRevisionId } = states[index];
              return {
                id,
                access,
                ...(resolvedRevisionId ? { resolvedRevisionId } : {}),
              };
            }),
          };
        })
        .catch(capacity);
    },
  });
}
