import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { createServiceContext, commandAudit } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { createSourceSelection } from "./source-selection.mjs";
import { validateImageUpload } from "./asset-validation.mjs";
import { newObjectKey } from "./byte-store.mjs";
import {
  anchorExists,
  anchorFound,
  placeAnchor,
  readSource,
  validateAnchor,
} from "./comment-anchors.mjs";
// Registers the document anchors (DG-208): text, block, chart and embed.
import { DOCUMENT_ANCHOR_LIMITS } from "./comment-anchors-document.mjs";
import { convertedAnchorFinder } from "./chart-comment-anchors.mjs";
import { applySuggestion, locatePlainQuote } from "./document-sections.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import {
  COMMENT_REPLY_OPERATION,
  COMMENT_THREAD_CREATE_OPERATION,
  createRequestKeys,
} from "./request-keys.mjs";
import {
  commentAccess,
  mentionable,
  requireEntryDeleter,
  requireResolver,
  threadVisible,
} from "./comment-policy.mjs";

/**
 * DG-203 comment services. Every method takes one input object with the
 * acting `actor` (a browser session from the routes; DG-211's MCP tools pass
 * the API-key actor and `via: "mcp"`) and, for a change, a `requestId`.
 * Access is decided per call by comment-policy.mjs; an unknown or unreadable
 * document, thread or entry is `not-found`, a visible one the caller may not
 * change `forbidden`. Writes run in one write transaction (refused during
 * read-only directory-outage grace); reads in a read transaction.
 *
 * Bodies, anchor labels and notes are user data: control characters are
 * stripped (tab and newline kept, CR LF becomes LF), at most 4,000
 * characters remain, and the text is stored as given (a Markdown subset the
 * client renders: bold, italic, code, links, mentions). The server never
 * interprets it. Audit-light rows: comment.create, comment.resolve,
 * comment.reopen, comment.entry.delete and comment.picture.upload, each on
 * the document. DG-210: a new thread, a reply, a resolve and a reopen hand
 * one note to `config.notifier` after the transaction committed (see
 * createNotifier in notification-services.mjs); without one, nothing is
 * notified.
 *
 * DG-209 suggestions: a thread with `mode: "suggestion"` on a document's
 * text carries a patch, `{ blockId, quote, prefix?, suffix?, replacement }`:
 * the anchor's passage and the plain words that replace it. Anyone who may
 * comment may suggest, on the draft or on the publication they read, but only
 * on a quote written as plain words in that revision (document-sections.mjs,
 * owner decision 2026-10-27). Accepting needs draft access and the right to
 * save the document (`config.contentServices`): the quote is found again in
 * the draft head (gone or no longer plain words is 409 `suggestion-stale`),
 * replaced, and saved as a new revision summarised "Accepted suggestion by
 * <author>" in the same transaction that resolves the thread with that
 * revision; the save's checks apply unchanged, so another person's live lock
 * is 409 `locked`. Rejecting is resolving with an optional note and leaves
 * the draft as it is. Audited as comment.suggestion.accept and
 * comment.suggestion.reject; both notify like a resolve.
 */
export const COMMENT_LIMITS = Object.freeze({
  bodyChars: 4000,
  labelChars: 200,
  mentions: 20,
  pictureBytes: 2 * 1024 * 1024,
  unusedPictures: 20,
  editWindowMs: 15 * 60 * 1000,
  listThreads: 200,
  threadEntries: 500,
  mineThreads: 100,
  mineCandidates: 400,
  people: 20,
  peopleQueryMin: 2,
  queryChars: 100,
});
export const COMMENT_AUDIT_ACTIONS = Object.freeze({
  create: "comment.create",
  resolve: "comment.resolve",
  reopen: "comment.reopen",
  deleteEntry: "comment.entry.delete",
  uploadPicture: "comment.picture.upload",
  acceptSuggestion: "comment.suggestion.accept",
  rejectSuggestion: "comment.suggestion.reject",
});
const MODES = new Set(["comment", "question", "suggestion"]);
/** The summary of the revision an accepted suggestion saves. */
export const acceptedSummary = (name) =>
  `Accepted suggestion by ${name || "someone"}`;
// The anchor kinds a draft-access re-attach may move a reader copy to.
// DG-229: a story's slide, scene and connection are found by ID, as an
// element is, so their being in the publication proves where the reader
// copy goes; a slide's area (a rect) does not.
const READER_COPY_KINDS = Object.freeze([
  "element",
  "story",
  "whiteboard",
  "slide",
  "scene",
  "connection",
]);
// DG-541: a board's area is always placeable, as a rect is.
const movesReaderCopy = (anchor) =>
  READER_COPY_KINDS.includes(anchor.kind) && !anchor.rect;
const STATUSES = new Set(["open", "resolved", "all"]);
const GROUPS = new Set(["administrators", "owners"]);
const VIA = new Set([null, "mcp"]);

function plain(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
function exactInput(input, required, optional = []) {
  if (!plain(input)) throw new StoreError("invalid-input");
  for (const key of Object.keys(input))
    if (!required.includes(key) && !optional.includes(key))
      throw new StoreError("invalid-input");
  for (const key of required)
    if (!Object.hasOwn(input, key)) throw new StoreError("invalid-input");
}

/**
 * User text with control characters stripped (tab and LF kept; CR LF and a
 * lone CR become LF); `invalid-input` when not a well-formed string, empty
 * after stripping (unless `allowEmpty`) or longer than `max` characters.
 */
export function sanitizeText(value, max, { allowEmpty = false } = {}) {
  if (typeof value !== "string" || !value.isWellFormed())
    throw new StoreError("invalid-input");
  const text = value
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, "");
  if ([...text].length > max || (!allowEmpty && !text.trim().length))
    throw new StoreError("invalid-input");
  return text;
}
const label = (value) =>
  sanitizeText(value ?? "", COMMENT_LIMITS.labelChars, { allowEmpty: true })
    .replace(/\n/g, " ")
    .trim();

function mentionInput(mentions = [], mentionGroups = []) {
  if (
    !Array.isArray(mentions) ||
    mentions.length > COMMENT_LIMITS.mentions ||
    !Array.isArray(mentionGroups) ||
    mentionGroups.some((g) => !GROUPS.has(g))
  )
    throw new StoreError("invalid-input");
  return {
    mentions: [...new Set(mentions.map((id) => requireUuid(id)))],
    mentionGroups: [...new Set(mentionGroups)].sort(),
  };
}
/**
 * A suggestion's patch input, `{ replacement }`: plain words on one line (may
 * be empty, to delete the passage), at most as long as a quote, and not the
 * quote itself. The rest of the patch comes from the anchor.
 */
function suggestionPatch(patch, anchor) {
  if (!plain(patch) || anchor.kind !== "text")
    throw new StoreError("invalid-input");
  exactInput(patch, ["replacement"]);
  const replacement = sanitizeText(
    patch.replacement,
    DOCUMENT_ANCHOR_LIMITS.quoteChars,
    { allowEmpty: true },
  );
  if (replacement.includes("\n") || replacement.trim() === anchor.quote.trim())
    throw new StoreError("invalid-input");
  return {
    blockId: anchor.blockId,
    quote: anchor.quote,
    ...(anchor.prefix === undefined ? {} : { prefix: anchor.prefix }),
    ...(anchor.suffix === undefined ? {} : { suffix: anchor.suffix }),
    replacement,
  };
}
const sourceText = (bytes) =>
  new TextDecoder("utf-8", { fatal: false }).decode(bytes ?? new Uint8Array());

function viaOf(via) {
  const value = via ?? null;
  if (!VIA.has(value)) throw new StoreError("invalid-input");
  return value;
}

/**
 * One thread as a caller sees it. `draft` is whether the caller has draft
 * access. Resolving records the draft head and re-anchoring runs on every
 * draft revision, so for anyone without draft access `resolvedRevisionId`
 * and `orphanedRevisionId` are null and `orphaned` is false: an unpublished
 * draft never shows through (a reader places the thread on the publication
 * they see, by its anchor). For the same reason they get the reader copy of
 * the anchor and its label (`publishedAnchor`), which only ever holds an
 * anchor of a publication, never the draft anchor a re-attach wrote.
 */
const threadDto = (t, authors, draft) => ({
  id: t.id,
  documentId: t.documentId,
  anchor: draft ? t.anchor : t.publishedAnchor,
  anchorLabel: draft ? t.anchorLabel : t.publishedAnchorLabel,
  revisionId: t.revisionId,
  publicationId: t.publicationId,
  publicationNumber: t.publicationNumber,
  proposalId: t.proposalId,
  mode: t.mode,
  patch: t.patch ?? null,
  status: t.status,
  createdBy: t.createdBy,
  author: authors.get(t.createdBy) ?? null,
  createdAt: t.createdAt,
  resolvedBy: t.resolvedBy,
  resolvedAt: t.resolvedAt,
  resolvedNote: t.resolvedNote,
  resolvedRevisionId: draft ? t.resolvedRevisionId : null,
  orphaned: draft ? t.orphaned : false,
  orphanedRevisionId: draft ? t.orphanedRevisionId : null,
});
// `via` is stored and never returned (owner decision 9).
const entryDto = (e, authors) => ({
  id: e.id,
  threadId: e.threadId,
  authorId: e.authorId,
  author: authors.get(e.authorId) ?? null,
  body: e.body,
  mentions: e.mentions,
  mentionGroups: e.mentionGroups,
  pictureId: e.pictureId,
  createdAt: e.createdAt,
  editedAt: e.editedAt,
  deletedAt: e.deletedAt,
});

export function createCommentServices(config) {
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c }),
    limits = { ...COMMENT_LIMITS, ...(config.commentLimits ?? {}) },
    notifier = config.notifier ?? null,
    content = config.contentServices ?? null,
    // DG-504: the optional Idempotency-Key of a new thread and a reply
    // (HTTP from milestone 2, MCP from milestone 3).
    keys = createRequestKeys(c);

  /** A reply's retry identity: the thread and the body, never `via`. */
  function replyRetry(idempotencyKey, input) {
    const { actor, requestId: _r, via: _v, ...request } = input;
    return keys.retry(actor, COMMENT_REPLY_OPERATION, idempotencyKey, request);
  }

  /** The reply a key kept (`{threadId, entryId}`), read as `actor` now. */
  async function earlierEntry(tx, actor, state, earlier) {
    await visibleThread(tx, actor, state, earlier.threadId);
    const [e] = await tx.comments.entriesById([earlier.entryId]);
    if (!e || e.threadId !== earlier.threadId)
      throw new StoreError("not-found");
    return entryDto(e, await authorMap(tx, [e.authorId]));
  }

  /**
   * One write transaction whose `fn(tx, notify)` may name the event to
   * notify; the note is delivered once the transaction committed (a retried
   * attempt starts without one).
   */
  async function notifying(fn, options) {
    let note = null;
    const notify = (value) => {
      note = value;
    };
    const result = await c.store.transaction(async (tx) => {
      note = null;
      return await fn(tx, notify);
    }, options);
    if (note && notifier) await notifier.deliver(note);
    return result;
  }
  /**
   * DG-557: the place in document `d`'s draft of a chart anchor made on its
   * version `revisionId`, when the draft shows that chart as one of its own;
   * null when the draft still has the chart in its text, or has it no more.
   */
  async function convertedAnchorOf(tx, d, anchor, revisionId) {
    const bytes = await tx.comments.revisionSource(d.id, d.headRevisionId);
    if (bytes === null) return null;
    const source = await readSource(d.kind, bytes);
    if (anchorExists(source, anchor)) return null;
    const find = convertedAnchorFinder(tx, { documentId: d.id, source });
    return find(anchor, [revisionId]);
  }

  /**
   * DG-339: one `comment.changed` change notice per document and write
   * transaction (IDs only: the document, never a thread or its text). The
   * change stream delivers it to readers of the document's head
   * (event-services.mjs). Per-person writes (read marks, mute, an unused
   * picture) announce nothing; a revision or publication that re-anchors
   * threads already writes `document.changed` for the same readers.
   */
  const announced = new WeakMap();
  function commentChanged(tx, documentId, requestId) {
    let seen = announced.get(tx);
    if (!seen) announced.set(tx, (seen = new Set()));
    if (seen.has(documentId)) return;
    seen.add(documentId);
    tx.outbox.enqueue({
      type: "comment.changed",
      resourceId: documentId,
      requestId,
    });
  }
  const commentNote = (event, actor, a, t, e) => ({
    event,
    actorId: actor.id,
    documentId: a.document.id,
    threadId: t.id,
    commentId: e?.id ?? null,
    mentions: e?.mentions ?? [],
    mentionGroups: e?.mentionGroups ?? [],
  });

  const people = async (tx, ids) =>
    (await tx.comments.people(ids)).map((p) => ({
      id: p.id,
      displayName: p.displayName,
      markerColor: p.markerColor ?? null,
    }));
  const authorMap = async (tx, ids) =>
    new Map((await people(tx, ids)).map((p) => [p.id, p]));

  async function access(tx, actor, state, documentId) {
    return commentAccess(sources, tx, actor, state, requireUuid(documentId));
  }
  /** A thread the caller can see, with their access, or not-found. */
  async function visibleThread(tx, actor, state, threadId, lock = false) {
    const documentId = await tx.comments.threadDocument(requireUuid(threadId));
    if (!documentId) throw new StoreError("not-found");
    const a = await access(tx, actor, state, documentId);
    const t = await tx.comments.thread(threadId, lock);
    if (!t || !threadVisible(a, t)) throw new StoreError("not-found");
    return { a, t };
  }
  /**
   * Mentions (owner decision 2026-10-24, "allow, check on delivery"): every
   * mentioned id must be a known, active person of the tenant (a subject who
   * is neither suspended nor offboarded), else `invalid-input`. Access is not
   * checked here: the notification item (DG-210) checks each recipient's
   * access at delivery and drops anyone who cannot open the asset.
   */
  async function checkMentions(tx, a, mentions) {
    if (!mentions.length) return;
    const found = await tx.comments.subjects(a.facts.tenantId, mentions);
    if (found.length !== mentions.length) throw new StoreError("invalid-input");
  }
  async function checkPicture(tx, a, actor, pictureId) {
    if (pictureId === undefined || pictureId === null) return null;
    const p = await tx.comments.pictureOf(requireUuid(pictureId));
    if (
      !p ||
      p.documentId !== a.document.id ||
      p.uploadedBy !== actor.id ||
      p.used
    )
      throw new StoreError("invalid-input");
    return p.assetId;
  }
  async function writeEntry(tx, a, actor, state, t, input, via) {
    const body = sanitizeText(input.body, limits.bodyChars);
    const { mentions, mentionGroups } = mentionInput(
      input.mentions,
      input.mentionGroups,
    );
    await checkMentions(tx, a, mentions);
    const pictureId = await checkPicture(tx, a, actor, input.pictureId);
    const e = await tx.comments.addEntry({
      threadId: t.id,
      authorId: actor.id,
      body,
      mentions,
      mentionGroups,
      pictureId,
      via,
    });
    await tx.comments.assignMarkerColor(actor.id);
    await tx.comments.addParticipants(t.id, [actor.id, ...mentions]);
    return e;
  }
  async function threadView(tx, actor, a, t) {
    const entries = await tx.comments.entries(t.id, limits.threadEntries + 1);
    const me = await tx.comments.participant(t.id, actor.id);
    const shown = entries.slice(0, limits.threadEntries);
    const ids = [
      t.createdBy,
      ...(t.resolvedBy ? [t.resolvedBy] : []),
      ...shown.flatMap((e) => [e.authorId, ...e.mentions]),
    ];
    const authors = await authorMap(tx, ids);
    return {
      thread: threadDto(t, authors, a.draft),
      entries: shown.map((e) => entryDto(e, authors)),
      truncated: entries.length > limits.threadEntries,
      lastReadAt: me?.lastReadAt ?? null,
      muted: me?.muted ?? false,
      people: [...authors.values()],
    };
  }

  return Object.freeze({
    limits: Object.freeze({ ...limits }),

    /** GET /api/v1/documents/{documentId}/comments */
    async listThreads(input) {
      exactInput(
        input,
        ["actor", "documentId"],
        ["status", "anchor", "proposalId"],
      );
      const { actor, documentId, status = "open", anchor, proposalId } = input;
      if (!STATUSES.has(status)) throw new StoreError("invalid-input");
      if (anchor !== undefined && !/^[a-z][a-z-]{0,31}$/.test(anchor))
        throw new StoreError("invalid-input");
      if (proposalId !== undefined) requireUuid(proposalId);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const a = await access(tx, actor, state, documentId);
        const rows = await tx.comments.list({
          documentId,
          scope: a.scope,
          status,
          anchorKind: anchor,
          proposalId,
          subjectId: actor.id,
          limit: limits.listThreads,
          entryWindow: limits.threadEntries,
        });
        const shown = rows.slice(0, limits.listThreads);
        const first = new Map(
          (
            await tx.comments.entriesById(
              shown.map((t) => t.firstEntryId).filter(Boolean),
            )
          ).map((e) => [e.id, e]),
        );
        const authors = await authorMap(tx, [
          ...shown.flatMap((t) => [t.createdBy, ...t.participantIds]),
          ...[...first.values()].flatMap((e) => [e.authorId, ...e.mentions]),
        ]);
        return {
          threads: shown.map((t) => ({
            ...threadDto(t, authors, a.draft),
            firstEntry: first.has(t.firstEntryId)
              ? entryDto(first.get(t.firstEntryId), authors)
              : null,
            entryCount: t.entryCount,
            participantIds: t.participantIds,
            participantCount: t.participantCount,
            lastReadAt: t.lastReadAt,
            muted: t.muted,
          })),
          truncated: rows.length > limits.listThreads,
          people: [...authors.values()],
        };
      });
    },

    /**
     * POST /api/v1/documents/{documentId}/comments. `idempotencyKey`
     * (DG-504; the HTTP header and the MCP comment_create): the same key with the same request answers the
     * first thread again, read as the caller now (a thread they can no
     * longer see is `not-found`), with no second thread, notice or audit
     * row; with another request `idempotency-conflict`.
     */
    async createThread({ idempotencyKey, ...input }) {
      exactInput(
        input,
        ["actor", "documentId", "requestId", "anchor", "body"],
        [
          "anchorLabel",
          "mode",
          "mentions",
          "mentionGroups",
          "pictureId",
          "proposalId",
          "patch",
          "via",
        ],
      );
      const { actor, documentId, requestId } = input;
      // `via` (statistics only) stays out of the fingerprint: the same
      // request over HTTP and over MCP is one request (DG-504 milestone 3),
      // and the first call's `via` is the one kept.
      const { actor: _a, requestId: _r, via: _v, ...request } = input;
      const retry = keys.retry(
        actor,
        COMMENT_THREAD_CREATE_OPERATION,
        idempotencyKey,
        request,
      );
      const audit = commandAudit(
        actor,
        COMMENT_AUDIT_ACTIONS.create,
        requestId,
      );
      const anchor = validateAnchor(input.anchor);
      const anchorLabel = label(input.anchorLabel);
      const mode = input.mode ?? "comment";
      if (!MODES.has(mode)) throw new StoreError("invalid-input");
      if ((mode === "suggestion") !== (input.patch !== undefined))
        throw new StoreError("invalid-input");
      const patch =
        mode === "suggestion" ? suggestionPatch(input.patch, anchor) : null;
      const via = viaOf(input.via);
      sanitizeText(input.body, limits.bodyChars);
      return notifying(async (tx, notify) => {
        const state = await c.authenticate(tx, actor);
        const earlier = await keys.earlier(tx, retry, { lock: true });
        if (earlier) {
          const { a, t } = await visibleThread(
            tx,
            actor,
            state,
            earlier.threadId,
          );
          return threadView(tx, actor, a, t);
        }
        const a = await access(tx, actor, state, documentId);
        const d = a.document;
        // A caller with draft access comments on the draft (the head);
        // anyone else on the current publication.
        const publication = a.draft ? null : a.publication;
        const revisionId = publication
          ? publication.revisionId
          : d.headRevisionId;
        let proposalId = null;
        if (input.proposalId !== undefined && input.proposalId !== null) {
          proposalId = requireUuid(input.proposalId);
          if (
            !a.draft ||
            !(await tx.comments.proposalTargets(proposalId, documentId))
          )
            throw new StoreError("invalid-input");
        }
        const bytes =
          (await tx.comments.revisionSource(documentId, revisionId)) ??
          Buffer.alloc(0);
        const source = await readSource(d.kind, bytes);
        // DG-584: a row is looked up in the table's row store (anchorFound).
        if (
          !(await anchorFound(
            tx,
            { document: d, draft: a.draft, revisionId },
            source,
            anchor,
          ))
        )
          throw new StoreError("invalid-input");
        // A suggestion only on a document's plain words (owner decision
        // 2026-10-27): a quote across markup is refused.
        if (
          patch &&
          (d.kind !== "doc" || !locatePlainQuote(sourceText(bytes), patch))
        )
          throw new StoreError("invalid-input");
        // DG-557: a chart of the published text may be a chart of its own in
        // the draft by now; there the comment is on that one.
        const moved =
          publication &&
          anchor.kind === "chart" &&
          revisionId !== d.headRevisionId
            ? await convertedAnchorOf(tx, d, anchor, revisionId)
            : null;
        const threadId = await tx.comments.createThread({
          documentId,
          anchor: moved ?? placeAnchor(source, anchor),
          publishedAnchor: moved ? anchor : null,
          anchorLabel,
          revisionId,
          publicationId: publication?.id ?? null,
          proposalId,
          mode,
          patch,
          createdBy: actor.id,
        });
        const t = await tx.comments.thread(threadId);
        const e = await writeEntry(tx, a, actor, state, t, input, via);
        commentChanged(tx, a.document.id, requestId);
        notify(commentNote("comment-new", actor, a, t, e));
        await tx.audit.append({
          ...audit,
          resourceId: documentId,
          details: { threadId, anchorKind: anchor.kind, mode },
        });
        await keys.keep(tx, retry, { version: 1, threadId });
        return threadView(tx, actor, a, t);
      });
    },

    /** GET /api/v1/comments/{threadId} */
    async getThread(input) {
      exactInput(input, ["actor", "threadId"]);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, input.actor);
        const { a, t } = await visibleThread(
          tx,
          input.actor,
          state,
          input.threadId,
        );
        return threadView(tx, input.actor, a, t);
      });
    },

    /**
     * POST /api/v1/comments/{threadId}/entries. `idempotencyKey` (DG-504;
     * the HTTP header and the MCP comment_reply) as createThread's: a repeat answers the first reply again,
     * read as the caller now.
     */
    async reply({ idempotencyKey, ...input }) {
      exactInput(
        input,
        ["actor", "threadId", "requestId", "body"],
        ["mentions", "mentionGroups", "pictureId", "via"],
      );
      commandAudit(input.actor, COMMENT_AUDIT_ACTIONS.create, input.requestId);
      const via = viaOf(input.via);
      const retry = replyRetry(idempotencyKey, input);
      return notifying(async (tx, notify) => {
        const state = await c.authenticate(tx, input.actor);
        const earlier = await keys.earlier(tx, retry, { lock: true });
        if (earlier) return earlierEntry(tx, input.actor, state, earlier);
        const { a, t } = await visibleThread(
          tx,
          input.actor,
          state,
          input.threadId,
          true,
        );
        const count = (await tx.comments.entries(t.id, limits.threadEntries))
          .length;
        if (count >= limits.threadEntries)
          throw new StoreError("capacity-exceeded", { reason: "thread-full" });
        const e = await writeEntry(tx, a, input.actor, state, t, input, via);
        commentChanged(tx, a.document.id, input.requestId);
        notify(commentNote("comment-reply", input.actor, a, t, e));
        await keys.keep(tx, retry, {
          version: 1,
          threadId: t.id,
          entryId: e.id,
        });
        return entryDto(e, await authorMap(tx, [e.authorId]));
      });
    },

    /**
     * DG-504 milestone 3: the reply a keyed `reply` with the same key and
     * request already made, read as the caller now, or null when the key is
     * new; another request under the key is `idempotency-conflict`. The MCP
     * comment_reply asks first when it also resolves, so a repeat neither
     * resolves again nor learns a refusal the first call did not get. Reads
     * only; the keyed `reply` still decides under the key's lock.
     */
    async earlierReply({ idempotencyKey, ...input }) {
      exactInput(
        input,
        ["actor", "threadId", "body"],
        ["mentions", "mentionGroups", "pictureId", "via"],
      );
      const retry = replyRetry(idempotencyKey, input);
      if (!retry) return null;
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, input.actor);
        const earlier = await keys.earlier(tx, retry, { lock: false });
        return earlier ? earlierEntry(tx, input.actor, state, earlier) : null;
      });
    },

    /**
     * PATCH /api/v1/comments/{threadId}: exactly one of `{ status, note? }`
     * (resolve or reopen) or `{ anchor, anchorLabel? }` (re-attach).
     * Re-attaching needs the resolve right too. A caller with draft access
     * re-attaches to an anchor of the draft head (clearing `orphaned`);
     * anyone else to an anchor of the current publication (the draft
     * anchor is orphaned at the head if the draft lacks it). The reader
     * copy of a publication thread moves only when the new anchor also
     * exists in the current publication, so readers never see an anchor or
     * label that exists only in a draft.
     */
    async updateThread(input) {
      exactInput(
        input,
        ["actor", "threadId", "requestId"],
        ["status", "note", "anchor", "anchorLabel"],
      );
      const { actor, requestId } = input;
      const statusChange = input.status !== undefined;
      const reattach = input.anchor !== undefined;
      if (statusChange === reattach) throw new StoreError("invalid-input");
      if (statusChange && input.anchorLabel !== undefined)
        throw new StoreError("invalid-input");
      if (reattach && input.note !== undefined)
        throw new StoreError("invalid-input");
      if (statusChange && !["open", "resolved"].includes(input.status))
        throw new StoreError("invalid-input");
      if (statusChange && input.status === "open" && input.note !== undefined)
        throw new StoreError("invalid-input");
      const note =
        input.note === undefined || input.note === null
          ? null
          : sanitizeText(input.note, limits.bodyChars);
      const anchor = reattach ? validateAnchor(input.anchor) : null;
      const anchorLabel = reattach ? label(input.anchorLabel) : null;
      const audit = commandAudit(
        actor,
        input.status === "open"
          ? COMMENT_AUDIT_ACTIONS.reopen
          : COMMENT_AUDIT_ACTIONS.resolve,
        requestId,
      );
      return notifying(async (tx, notify) => {
        const state = await c.authenticate(tx, actor);
        const { a, t } = await visibleThread(
          tx,
          actor,
          state,
          input.threadId,
          true,
        );
        requireResolver(a, actor, t);
        if (reattach) {
          const sources = new Map();
          const existsIn = async (revisionId) => {
            if (!sources.has(revisionId))
              sources.set(
                revisionId,
                await readSource(
                  a.document.kind,
                  (await tx.comments.revisionSource(
                    a.document.id,
                    revisionId,
                  )) ?? Buffer.alloc(0),
                ),
              );
            return anchorFound(
              tx,
              { document: a.document, draft: a.draft, revisionId },
              sources.get(revisionId),
              anchor,
            );
          };
          const placedIn = (revisionId) =>
            placeAnchor(sources.get(revisionId), anchor);
          const head = a.document.headRevisionId;
          const inPublication =
            t.publicationId !== null &&
            a.publication !== null &&
            (await existsIn(a.publication.revisionId));
          if (a.draft ? !(await existsIn(head)) : !inPublication)
            throw new StoreError("invalid-input");
          // The reader copy of a publication thread. A reader-author sees
          // only the publication, so their anchor and text move it. A
          // draft-access caller moves it only to an element, story step or board
          // object the publication has (an allow-list, DG-208: every other kind keeps
          // the reader copy where it is, a rect because it is always
          // placeable, so placing it proves nothing about the publication),
          // and never with their text (it may name the draft): the reader
          // label becomes empty, the default of a thread made without one.
          const published = !inPublication
            ? null
            : !a.draft
              ? { label: anchorLabel }
              : movesReaderCopy(anchor)
                ? { label: "" }
                : null;
          const inHead = a.draft || (await existsIn(head));
          await tx.comments.reattach({
            threadId: t.id,
            anchor: placedIn(inHead ? head : a.publication.revisionId),
            anchorLabel,
            orphanedRevisionId: inHead ? null : head,
            published: published && {
              ...published,
              anchor: placedIn(a.publication.revisionId),
            },
          });
        } else if (input.status === "resolved") {
          if (t.status === "resolved") throw new StoreError("conflict");
          await tx.comments.resolve({
            threadId: t.id,
            actorId: actor.id,
            note,
            revisionId: a.document.headRevisionId,
          });
          notify(commentNote("comment-resolved", actor, a, t, null));
          await tx.audit.append({
            ...audit,
            resourceId: a.document.id,
            details: { threadId: t.id },
          });
        } else {
          if (t.status === "open") throw new StoreError("conflict");
          await tx.comments.reopen(t.id);
          notify(commentNote("comment-reopened", actor, a, t, null));
          await tx.audit.append({
            ...audit,
            resourceId: a.document.id,
            details: { threadId: t.id },
          });
        }
        commentChanged(tx, a.document.id, requestId);
        return threadView(tx, actor, a, await tx.comments.thread(t.id));
      });
    },

    /**
     * POST /api/v1/comments/{threadId}/accept: applies an open suggestion to
     * the draft head and resolves the thread with the revision it saved.
     * Returns `{ ...thread view, revisionId }`.
     */
    async acceptSuggestion(input) {
      exactInput(input, ["actor", "threadId", "requestId"], ["via"]);
      const { actor, requestId } = input;
      // DG-335: the MCP thread facade passes via "mcp"; the accepted text is
      // then stored as an MCP revision (DG-212), like every MCP save.
      const revisionKind = viaOf(input.via) === "mcp" ? "mcp" : undefined;
      const audit = commandAudit(
        actor,
        COMMENT_AUDIT_ACTIONS.acceptSuggestion,
        requestId,
      );
      if (typeof content?.preparedCommands?.prepareSave !== "function")
        throw new StoreError("unavailable");
      const commands = content.preparedCommands;
      const plan = await c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { a, t } = await visibleThread(tx, actor, state, input.threadId);
        if (t.mode !== "suggestion" || !t.patch)
          throw new StoreError("invalid-input");
        if (!a.draft) throw new StoreError("forbidden");
        if (t.status !== "open") throw new StoreError("conflict");
        const d = a.document;
        const head = a.facts.revisions[d.headRevisionId];
        const text = applySuggestion(
          sourceText(await tx.comments.revisionSource(d.id, d.headRevisionId)),
          t.patch,
        );
        if (text === null) throw new StoreError("suggestion-stale");
        const [author] = await people(tx, [t.createdBy]);
        return {
          documentId: d.id,
          revisionId: d.headRevisionId,
          version: a.facts.documents[d.id].version,
          schemaVersion: head.schemaVersion,
          text,
          summary: acceptedSummary(author?.displayName),
        };
      });
      const handle = await commands.prepareSave(
        {
          actor,
          documentId: plan.documentId,
          input: {
            expectedRevisionId: plan.revisionId,
            yaml: plan.text,
            schemaVersion: plan.schemaVersion,
            summary: plan.summary,
          },
          ifMatch: aggregateEtag({
            tenantId: c.settings.tenantId,
            kind: "document",
            id: plan.documentId,
            version: String(plan.version),
          }),
          requestId,
        },
        // DG-408: an accepted suggestion stores every heading with its id, as a save does.
        { headingIds: true, ...(revisionKind ? { revisionKind } : {}) },
      );
      return notifying(
        async (tx, notify) => {
          const saved = await content.preparedCommands.execute(tx, {
            actor,
            prepared: handle,
          });
          const revisionId = saved.value.id;
          const state = await c.authenticate(tx, actor);
          const { a, t } = await visibleThread(
            tx,
            actor,
            state,
            input.threadId,
            true,
          );
          // Resolved or rejected meanwhile: the save rolls back with it.
          if (t.status !== "open") throw new StoreError("conflict");
          await tx.comments.resolve({
            threadId: t.id,
            actorId: actor.id,
            note: null,
            revisionId,
          });
          notify(commentNote("comment-resolved", actor, a, t, null));
          await tx.audit.append({
            ...audit,
            resourceId: a.document.id,
            details: { threadId: t.id, revisionId },
          });
          commentChanged(tx, a.document.id, requestId);
          return {
            ...(await threadView(tx, actor, a, await tx.comments.thread(t.id))),
            revisionId,
          };
        },
        { policyMutation: commands.requiresPolicyMutation(handle) },
      );
    },

    /**
     * POST /api/v1/comments/{threadId}/reject `{ note? }`: resolves an open
     * suggestion without changing the draft. Needs the resolve right.
     */
    async rejectSuggestion(input) {
      exactInput(input, ["actor", "threadId", "requestId"], ["note"]);
      const { actor, requestId } = input;
      const note =
        input.note === undefined || input.note === null
          ? null
          : sanitizeText(input.note, limits.bodyChars);
      const audit = commandAudit(
        actor,
        COMMENT_AUDIT_ACTIONS.rejectSuggestion,
        requestId,
      );
      return notifying(async (tx, notify) => {
        const state = await c.authenticate(tx, actor);
        const { a, t } = await visibleThread(
          tx,
          actor,
          state,
          input.threadId,
          true,
        );
        if (t.mode !== "suggestion") throw new StoreError("invalid-input");
        requireResolver(a, actor, t);
        if (t.status !== "open") throw new StoreError("conflict");
        await tx.comments.resolve({
          threadId: t.id,
          actorId: actor.id,
          note,
          revisionId: a.document.headRevisionId,
        });
        notify(commentNote("comment-resolved", actor, a, t, null));
        await tx.audit.append({
          ...audit,
          resourceId: a.document.id,
          details: { threadId: t.id },
        });
        commentChanged(tx, a.document.id, requestId);
        return threadView(tx, actor, a, await tx.comments.thread(t.id));
      });
    },

    /** POST /api/v1/comments/{threadId}/read */
    async markRead(input) {
      exactInput(input, ["actor", "threadId"]);
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, input.actor);
        const { t } = await visibleThread(
          tx,
          input.actor,
          state,
          input.threadId,
        );
        const p = await tx.comments.setRead(t.id, input.actor.id);
        return { lastReadAt: p.lastReadAt, muted: p.muted };
      });
    },

    /** POST /api/v1/comments/{threadId}/mute `{ muted }` */
    async setMute(input) {
      exactInput(input, ["actor", "threadId", "muted"]);
      if (typeof input.muted !== "boolean")
        throw new StoreError("invalid-input");
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, input.actor);
        const { t } = await visibleThread(
          tx,
          input.actor,
          state,
          input.threadId,
        );
        const p = await tx.comments.setMuted(t.id, input.actor.id, input.muted);
        return { lastReadAt: p.lastReadAt, muted: p.muted };
      });
    },

    /** PATCH /api/v1/comment-entries/{entryId}: the author, within 15 minutes. */
    async editEntry(input) {
      exactInput(
        input,
        ["actor", "entryId", "body"],
        ["mentions", "mentionGroups", "requestId"],
      );
      const body = sanitizeText(input.body, limits.bodyChars);
      const { mentions, mentionGroups } = mentionInput(
        input.mentions,
        input.mentionGroups,
      );
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, input.actor);
        const { a, t, e } = await visibleEntry(
          tx,
          input.actor,
          state,
          input.entryId,
        );
        if (e.authorId !== input.actor.id) throw new StoreError("forbidden");
        if (e.deletedAt !== null) throw new StoreError("conflict");
        if (state.now - Date.parse(e.createdAt) > limits.editWindowMs)
          throw new StoreError("forbidden");
        await checkMentions(tx, a, mentions);
        const edited = await tx.comments.editEntry({
          entryId: e.id,
          body,
          mentions,
          mentionGroups,
        });
        await tx.comments.addParticipants(t.id, mentions);
        // An edit writes no audit row and so needs no request ID; a caller
        // without one (a direct service call) gets a generated one.
        commentChanged(
          tx,
          a.document.id,
          input.requestId ?? `comment-edit-${randomUUID()}`,
        );
        return entryDto(edited, await authorMap(tx, [edited.authorId]));
      });
    },

    /** DELETE /api/v1/comment-entries/{entryId}: the author or a moderator. */
    async deleteEntry(input) {
      exactInput(input, ["actor", "entryId", "requestId"]);
      const audit = commandAudit(
        input.actor,
        COMMENT_AUDIT_ACTIONS.deleteEntry,
        input.requestId,
      );
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, input.actor);
        const { a, t, e } = await visibleEntry(
          tx,
          input.actor,
          state,
          input.entryId,
        );
        requireEntryDeleter(a, input.actor, e);
        if (e.deletedAt !== null) return { deleted: true };
        await tx.comments.deleteEntry(e.id);
        await tx.audit.append({
          ...audit,
          resourceId: a.document.id,
          details: { threadId: t.id, entryId: e.id, authorId: e.authorId },
        });
        commentChanged(tx, a.document.id, input.requestId);
        return { deleted: true };
      });
    },

    /** GET /api/v1/me/comments: threads on documents the caller owns or co-owns, or takes part in. */
    async myThreads(input) {
      exactInput(input, ["actor"], ["status"]);
      const { actor, status = "open" } = input;
      if (!STATUSES.has(status)) throw new StoreError("invalid-input");
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const candidates = await tx.comments.mineCandidates({
          subjectId: actor.id,
          status,
          limit: limits.mineCandidates,
        });
        const byDocument = new Map();
        const threads = [];
        for (const { id, documentId } of candidates) {
          if (threads.length >= limits.mineThreads) break;
          if (!byDocument.has(documentId))
            byDocument.set(
              documentId,
              await access(tx, actor, state, documentId).catch((error) => {
                if (error instanceof StoreError && error.code === "not-found")
                  return null;
                throw error;
              }),
            );
          const a = byDocument.get(documentId);
          if (!a) continue;
          const t = await tx.comments.thread(id);
          if (t && threadVisible(a, t))
            threads.push({
              t,
              draft: a.draft,
              documentTitle: a.document.title,
            });
        }
        const authors = await authorMap(
          tx,
          threads.map(({ t }) => t.createdBy),
        );
        return {
          threads: threads.map(({ t, draft, documentTitle }) => ({
            ...threadDto(t, authors, draft),
            documentTitle,
          })),
          truncated:
            candidates.length >= limits.mineCandidates ||
            threads.length >= limits.mineThreads,
        };
      });
    },

    /** GET /api/v1/documents/{documentId}/people?q= */
    async people(input) {
      exactInput(input, ["actor", "documentId"], ["q"]);
      const q = input.q ?? "";
      if (
        typeof q !== "string" ||
        [...q].length > limits.queryChars ||
        // eslint-disable-next-line no-control-regex
        /[\u0000-\u001F\u007F]/.test(q)
      )
        throw new StoreError("invalid-input");
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, input.actor);
        const a = await access(tx, input.actor, state, input.documentId);
        const d = a.document;
        const chain = [];
        let everyone = false;
        for (let id = d.folderId; id;) {
          const folder = a.facts.folders?.[id];
          if (!folder) break;
          chain.push(id);
          if (
            (a.facts.grants?.[id] ?? []).some(
              (g) => g.principal?.type === "everyone-signed-in",
            )
          )
            everyone = true;
          if (folder.accessMode === "restricted") break;
          id = folder.parentId;
        }
        const found = await tx.comments.candidates({
          tenantId: a.facts.tenantId,
          folderIds: chain,
          everyone: everyone && d.visibility === "shared",
          q: q.trim(),
          limit: limits.people * 4,
        });
        const draftThread = a.draft;
        const shape = (p, confirmed) => ({
          id: p.id,
          displayName: p.displayName,
          markerColor: p.markerColor ?? null,
          access: confirmed ? "confirmed" : "unconfirmed",
        });
        // Confirmed first: stored access that would see a thread made here.
        const result = found
          .filter((p) => mentionable(a, input.actor, state.now, p, draftThread))
          .slice(0, limits.people)
          .map((p) => shape(p, true));
        // With a query of at least two characters, other known active
        // people matching it (owner decision 2026-10-24: access is checked
        // at delivery, DG-210), up to the same cap in total.
        if (
          [...q.trim()].length >= limits.peopleQueryMin &&
          result.length < limits.people
        ) {
          const others = await tx.comments.activePeople({
            tenantId: a.facts.tenantId,
            q: q.trim(),
            excludeIds: result.map((p) => p.id),
            limit: limits.people - result.length,
          });
          result.push(...others.map((p) => shape(p, false)));
        }
        return { people: result, groups: ["administrators", "owners"] };
      });
    },

    /** POST /api/v1/documents/{documentId}/comment-pictures (raw image bytes). */
    async uploadPicture(input) {
      exactInput(input, [
        "actor",
        "documentId",
        "requestId",
        "contentType",
        "bytes",
      ]);
      const audit = commandAudit(
        input.actor,
        COMMENT_AUDIT_ACTIONS.uploadPicture,
        input.requestId,
      );
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, input.actor);
        const a = await access(tx, input.actor, state, input.documentId);
        // After the access check: an unreadable document is not-found first.
        const checked = validateImageUpload({
          bytes: input.bytes,
          declaredType: input.contentType,
          maxBytes: limits.pictureBytes,
        });
        if (!checked.ok) {
          const error = new StoreError("invalid-upload");
          error.upload = checked;
          throw error;
        }
        const { rows } = await tx.query(
          `SELECT count(*)::int AS n FROM public.comment_pictures c
            WHERE c.document_id=$1 AND c.uploaded_by=$2
              AND NOT EXISTS (SELECT 1 FROM public.comment_entries e WHERE e.picture_id=c.asset_id)`,
          [a.document.id, input.actor.id],
        );
        if (rows[0].n >= limits.unusedPictures)
          throw new StoreError("capacity-exceeded", {
            reason: "unused-pictures",
          });
        const objectKey = newObjectKey();
        const asset = await tx.assets.createValidated({
          objectKey,
          contentHash: checked.contentHash,
          byteLength: checked.byteLength,
          contentType: checked.contentType,
        });
        await tx.assetBytes.put(objectKey, input.bytes);
        await tx.comments.addPicture({
          assetId: asset.id,
          documentId: a.document.id,
          uploadedBy: input.actor.id,
        });
        await tx.audit.append({
          ...audit,
          resourceId: a.document.id,
          details: {
            assetId: asset.id,
            contentType: checked.contentType,
            byteLength: checked.byteLength,
            contentHash: checked.contentHash,
          },
        });
        return {
          pictureId: asset.id,
          contentType: checked.contentType,
          byteLength: checked.byteLength,
        };
      });
    },

    /** GET /api/v1/comment-entries/{entryId}/picture: `{ contentType, bytes }`. */
    async readPicture(input) {
      exactInput(input, ["actor", "entryId"]);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, input.actor);
        const { e } = await visibleEntry(
          tx,
          input.actor,
          state,
          input.entryId,
          false,
        );
        if (!e.pictureId) throw new StoreError("not-found");
        const p = await tx.comments.pictureOf(e.pictureId);
        if (!p) throw new StoreError("not-found");
        const bytes = await tx.assetBytes.get(p.objectKey);
        return {
          contentType: p.contentType,
          contentHash: p.contentHash,
          bytes,
        };
      });
    },
  });

  async function visibleEntry(tx, actor, state, entryId, lock = true) {
    const ctx = await tx.comments.entryContext(requireUuid(entryId));
    if (!ctx) throw new StoreError("not-found");
    const { a, t } = await visibleThread(tx, actor, state, ctx.threadId);
    const e = lock
      ? await tx.comments.lockEntry(ctx.id)
      : (await tx.comments.entriesById([ctx.id]))[0];
    if (!e) throw new StoreError("not-found");
    return { a, t, e };
  }
}
