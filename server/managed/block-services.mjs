import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { requireUuid, closedInput } from "./facts.mjs";
import { createServiceContext, commandAudit } from "./service-context.mjs";
import { evaluatePolicy } from "./policy.mjs";
import { sessionAccess } from "./identity.mjs";
import * as tags from "./preconditions.mjs";
import {
  BLOCK_LIMITS,
  isBlockTitle,
  validateBlockDefinition,
} from "./block-kinds.mjs";
import { boundedMetadata } from "./source-selection.mjs";

/**
 * The audit actions of the block services, one row per write, the block as
 * resource and the document, kind and block revision in `details` (never a
 * title or a definition).
 */
export const BLOCK_AUDIT_ACTIONS = Object.freeze({
  create: "block.create",
  update: "block.update",
  rename: "block.rename",
  remove: "block.delete",
  // DG-414: a block filed into a document's Blocks by a publication or copy
  // (repositories/document-blocks.mjs `adopt`, BLOCK_ADOPT_AUDIT_ACTION).
  adopt: "block.adopt",
});

/** The ETag kind of one block (preconditions.mjs). */
export const BLOCK_ETAG_KIND = "document-block";

/**
 * The warnings a created or updated block's answer carries at most, the
 * first in the grammar's order (the routes' BLOCK_SHOWN_WARNINGS, so an MCP
 * or other in-process caller gets the same bounded answer).
 */
export const BLOCK_SAVED_WARNINGS = 50;

// The BlockProblem bounds: a path of at most 256 and a message of 1 to 2,000
// characters, controls shown as spaces (routes/blocks.mjs blockProblems).
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;
const shown = (value, max) =>
  [...String(value ?? "").replace(CONTROLS, " ")].slice(0, max).join("");
/** A saved definition's warnings as its answer carries them, bounded. */
export function boundedWarnings(warnings) {
  return (Array.isArray(warnings) ? warnings : [])
    .filter((w) => typeof w?.message === "string" && w.message.length)
    .slice(0, BLOCK_SAVED_WARNINGS)
    .map((w) => ({
      path: shown(w.path, 256),
      message: shown(w.message, 2000),
    }));
}

const DOCUMENT_KIND = "doc";
const MAX_DEFINITION_BYTES = Math.max(
  ...Object.values(BLOCK_LIMITS.definitionBytes),
);

const notFound = () => new StoreError("not-found");
/** A definition its kind's schema refuses: `block-invalid` with bounded `problems`. */
function invalid(problems) {
  const error = new StoreError("block-invalid");
  error.problems = problems.map(({ path, message }) => ({ path, message }));
  return error;
}

/** Lower bounds a test may set (`blockLimits`); never above the published ones. */
function blockBounds(given = {}) {
  closedInput(given, ["maxBlocks"]);
  const value = given.maxBlocks ?? BLOCK_LIMITS.maxBlocks;
  if (
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > BLOCK_LIMITS.maxBlocks
  )
    throw new Error(
      `blockLimits.maxBlocks must be 1..${BLOCK_LIMITS.maxBlocks}.`,
    );
  return { maxBlocks: value };
}

/** The definition text before any transaction: a string of 1 byte to 1 MiB. */
function definitionText(value) {
  if (
    typeof value !== "string" ||
    !value.length ||
    Buffer.byteLength(value, "utf8") > MAX_DEFINITION_BYTES
  )
    throw new StoreError("invalid-input");
  return value;
}
function title(value) {
  if (!isBlockTitle(value)) throw new StoreError("invalid-input");
  return value;
}
/** The definition checked against `kind`'s schema, or `block-invalid`. */
function checked(kind, text) {
  const result = validateBlockDefinition(kind, text);
  if (!result.ok) throw invalid(result.problems);
  return result;
}

/**
 * DG-165: a Markdown document's Blocks (storage design (a): own tables,
 * migration 096), the services part 2's routes and MCP tools call. Every
 * call decides policy in its own transaction, as the Media services do
 * (media-services.mjs):
 *
 * - `list` and `get` ask `document.write` first. A writer reads the live
 *   blocks at their head revisions (and, with `revisionId`, the block
 *   revision any revision of the document pins, deleted blocks included);
 *   anyone else only the blocks the current publication's revision pins, at
 *   the pinned block revision (owner decision 9 of DG-157 mirrored): no
 *   publication, one approved from a copy, or a refused read is `not-found`.
 * - `create`, `update`, `rename` and `remove` decide `document.write` on the
 *   locked document (a read-only session is refused before anything is
 *   written), hold the document FOR SHARE and then the document's Blocks
 *   lock, write one audit row under the server's `requestId`, and commit
 *   once. `update`, `rename` and `remove` need the block's ETag (If-Match).
 *
 * A refusal, an unknown or trashed document, and a block of another
 * document are all `not-found`; a document of another kind than `doc` is
 * `invalid-input` once the caller is authorized. A definition its kind
 * refuses (or an unknown kind) is `block-invalid` with `problems`; a title
 * a live block holds (ignoring case) `block-title-taken`; a create beyond
 * `maxBlocks` live blocks `blocks-full`; deleting a block the head
 * revision pins `block-in-use`.
 *
 * Changing a block appends a block revision; it does not append a document
 * revision, so the head and any publication keep showing the block revision
 * they pinned until the document is next saved (block-pins.mjs).
 *
 * `blockLimits` lowers `maxBlocks` (tests only).
 */
export function createBlockServices(config) {
  const { blockLimits, preconditions: given, ...serviceConfig } = config ?? {};
  const c = createServiceContext(serviceConfig);
  const preconditions = given ?? tags;
  const tenantId = c.settings.tenantId;
  const limits = Object.freeze({
    ...blockBounds(blockLimits),
    titleCharacters: BLOCK_LIMITS.titleCharacters,
    definitionBytes: { ...BLOCK_LIMITS.definitionBytes },
  });

  const etag = (id, version) =>
    preconditions.aggregateEtag({
      tenantId,
      kind: BLOCK_ETAG_KIND,
      id,
      version: String(version),
    });
  /** A block as listed: no definition; an ETag only for a live block a writer sees. */
  const blockView = (b, { writer }) => ({
    id: b.id,
    ref: `blk/${b.id}`,
    kind: b.kind,
    title: b.title,
    deleted: b.deleted,
    createdAt: b.createdAt,
    createdBy: b.createdBy,
    revision: b.revision,
    pinnedInHead: b.pinnedInHead,
    ...(writer && !b.deleted ? { etag: etag(b.id, b.version) } : {}),
  });
  /** One block with its definition and the inline directive it stands for. */
  const fullView = (b, options) => {
    const read = validateBlockDefinition(b.kind, b.definition);
    return {
      ...blockView(b, options),
      definition: b.definition,
      markdown: read.ok ? read.markdown : null,
    };
  };
  const requireKind = (d) => {
    if (d?.kind !== DOCUMENT_KIND) throw new StoreError("invalid-input");
  };
  const document = (documentId) => ({ kind: "document", id: documentId });

  /** As media-services.mjs: the session, the document FOR SHARE, `document.write` decided. */
  async function writable(tx, actor, documentId) {
    const state = await c.authenticate(tx, actor);
    await tx.documents.lockShared(documentId);
    await c.refresh(tx, actor, state);
    const resource = document(documentId);
    const f = await c.load(tx, actor, state, "document.write", resource);
    c.decide(f, actor, state.now, "document.write", resource);
    const d = f.documents[documentId];
    requireKind(d);
    return { state, d };
  }

  /** As media-services.mjs: the current publication's revision, decided `document.read`. */
  async function publishedRevision(tx, actor, state, d) {
    if (!d?.publicationId) throw notFound();
    const p = await boundedMetadata(tx, c, state, (r) =>
      r.publications.getProjectionRecord({ tenantId, id: d.publicationId }),
    );
    if (p?.documentId !== d.id || p.revisionDocumentId !== d.id)
      throw notFound();
    const resource = { ...document(d.id), revisionId: p.revisionId };
    const f = await c.load(tx, actor, state, "document.read", resource);
    c.decide(f, actor, state.now, "document.read", resource);
    return { d: f.documents[d.id], revisionId: p.revisionId };
  }

  /**
   * Inside a read: who reads, and which document revision decides what.
   * Returns `{ d, writer, canWrite, revisionId }`, `revisionId` the head for
   * a writer and the published revision for anyone else.
   */
  async function readable(tx, actor, documentId) {
    const state = await c.authenticate(tx, actor);
    const resource = document(documentId);
    const f = await c.load(tx, actor, state, "document.read", resource);
    let d = f.documents[documentId];
    // Write authority as policy decides it on these facts, apart from the
    // session (media-services.mjs `list` does the same).
    const writer =
      d !== undefined &&
      evaluatePolicy({
        facts: f,
        actor,
        now: state.now,
        action: "document.write",
        resource: { ...resource, revisionId: d.headRevisionId },
        operation: {},
      }).allowed === true;
    let revisionId;
    if (writer) {
      c.decide(f, actor, state.now, "document.read", {
        ...resource,
        revisionId: d.headRevisionId,
      });
      revisionId = d.headRevisionId;
    } else ({ d, revisionId } = await publishedRevision(tx, actor, state, d));
    requireKind(d);
    return {
      d,
      writer,
      canWrite: writer && sessionAccess(actor, state.now) === "full",
      revisionId,
    };
  }

  async function list(input) {
    closedInput(input, ["actor", "documentId"]);
    const { actor, documentId } = input;
    requireUuid(documentId);
    return c.store.read(async (tx) => {
      const { writer, canWrite, revisionId } = await readable(
        tx,
        actor,
        documentId,
      );
      const blocks = writer
        ? await tx.documentBlocks.list(documentId, revisionId)
        : await tx.documentBlocks.pinned(documentId, revisionId);
      return {
        value: {
          documentId,
          revisionId,
          canWrite,
          limits: { ...limits, definitionBytes: { ...limits.definitionBytes } },
          blocks: blocks.map((b) => blockView(b, { writer })),
        },
      };
    });
  }

  /**
   * One block with its definition. Without `revisionId`: a writer's live
   * block at its head, anyone else's as the publication pins it. With
   * `revisionId` (a revision of this document): the block revision that
   * revision pins, for a writer any revision, for anyone else only the
   * published one.
   */
  async function get(input) {
    closedInput(input, ["actor", "documentId", "blockId", "revisionId"]);
    const { actor, documentId, blockId, revisionId: asked } = input;
    requireUuid(documentId);
    requireUuid(blockId);
    if (asked !== undefined) requireUuid(asked);
    return c.store.read(async (tx) => {
      const { writer, revisionId } = await readable(tx, actor, documentId);
      let found;
      if (writer && asked === undefined) {
        found = await tx.documentBlocks.block(documentId, blockId, revisionId);
        if (found?.deleted) found = null;
      } else {
        if (!writer && asked !== undefined && asked !== revisionId)
          throw notFound();
        [found] = await tx.documentBlocks.pinned(
          documentId,
          asked ?? revisionId,
          { blockId },
        );
      }
      if (!found) throw notFound();
      const value = fullView(found, { writer });
      return {
        value: { ...value, revisionId: asked ?? revisionId },
        ...(value.etag ? { etag: value.etag } : {}),
      };
    });
  }

  async function create(input) {
    closedInput(input, ["actor", "documentId", "input", "requestId"]);
    const { actor, documentId, requestId } = input;
    requireUuid(documentId);
    const body = input.input;
    closedInput(body, ["kind", "title", "definition"]);
    const name = title(body.title);
    const text = definitionText(body.definition);
    const result = checked(body.kind, text);
    const audit = commandAudit(actor, BLOCK_AUDIT_ACTIONS.create, requestId);
    return c.store.transaction(async (tx) => {
      const { state, d } = await writable(tx, actor, documentId);
      await tx.documentBlocks.lock(documentId);
      if ((await tx.documentBlocks.count(documentId)) >= limits.maxBlocks)
        throw new StoreError("blocks-full");
      const id = randomUUID();
      const revisionId = randomUUID();
      await tx.documentBlocks.create({
        id,
        revisionId,
        documentId,
        kind: body.kind,
        title: name,
        definitionYaml: text,
        actorId: actor.id,
        createdAt: new Date(state.now).toISOString(),
      });
      const created = await tx.documentBlocks.block(
        documentId,
        id,
        d.headRevisionId,
      );
      await tx.audit.append({
        ...audit,
        resourceId: id,
        resourceVersion: created.version,
        details: {
          documentId,
          kind: body.kind,
          blockRevisionId: revisionId,
          number: 1,
        },
      });
      const value = {
        ...fullView(created, { writer: true }),
        warnings: boundedWarnings(result.warnings),
      };
      return { value, etag: value.etag };
    });
  }

  /** Inside a write: the live block FOR UPDATE at the If-Match version, or `not-found`. */
  async function current(tx, d, documentId, blockId, ifMatch) {
    await tx.documentBlocks.lock(documentId);
    const found = await tx.documentBlocks.block(
      documentId,
      blockId,
      d.headRevisionId,
      { lock: "update" },
    );
    if (!found || found.deleted) throw notFound();
    preconditions.requireIfMatch({
      ifMatch,
      tenantId,
      kind: BLOCK_ETAG_KIND,
      id: blockId,
      lockedVersion: found.version,
    });
    return found;
  }

  async function update(input) {
    closedInput(input, [
      "actor",
      "documentId",
      "blockId",
      "input",
      "ifMatch",
      "requestId",
    ]);
    const { actor, documentId, blockId, ifMatch, requestId } = input;
    requireUuid(documentId);
    requireUuid(blockId);
    closedInput(input.input, ["definition"]);
    const text = definitionText(input.input.definition);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(actor, BLOCK_AUDIT_ACTIONS.update, requestId);
    return c.store.transaction(async (tx) => {
      const { state, d } = await writable(tx, actor, documentId);
      const found = await current(tx, d, documentId, blockId, ifMatch);
      const result = checked(found.kind, text);
      const revisionId = randomUUID();
      await tx.documentBlocks.revise({
        documentId,
        blockId,
        version: found.version,
        revisionId,
        definitionYaml: text,
        actorId: actor.id,
        createdAt: new Date(state.now).toISOString(),
      });
      const updated = await tx.documentBlocks.block(
        documentId,
        blockId,
        d.headRevisionId,
      );
      await tx.audit.append({
        ...audit,
        resourceId: blockId,
        resourceVersion: updated.version,
        details: {
          documentId,
          kind: found.kind,
          blockRevisionId: revisionId,
          number: updated.revision.number,
        },
      });
      const value = {
        ...fullView(updated, { writer: true }),
        warnings: boundedWarnings(result.warnings),
      };
      return { value, etag: value.etag };
    });
  }

  async function rename(input) {
    closedInput(input, [
      "actor",
      "documentId",
      "blockId",
      "input",
      "ifMatch",
      "requestId",
    ]);
    const { actor, documentId, blockId, ifMatch, requestId } = input;
    requireUuid(documentId);
    requireUuid(blockId);
    closedInput(input.input, ["title"]);
    const name = title(input.input.title);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(actor, BLOCK_AUDIT_ACTIONS.rename, requestId);
    return c.store.transaction(async (tx) => {
      const { d } = await writable(tx, actor, documentId);
      const found = await current(tx, d, documentId, blockId, ifMatch);
      await tx.documentBlocks.rename({
        documentId,
        blockId,
        version: found.version,
        title: name,
      });
      const renamed = await tx.documentBlocks.block(
        documentId,
        blockId,
        d.headRevisionId,
      );
      await tx.audit.append({
        ...audit,
        resourceId: blockId,
        resourceVersion: renamed.version,
        details: { documentId, kind: found.kind },
      });
      const value = blockView(renamed, { writer: true });
      return { value, etag: value.etag };
    });
  }

  async function remove(input) {
    closedInput(input, [
      "actor",
      "documentId",
      "blockId",
      "ifMatch",
      "requestId",
    ]);
    const { actor, documentId, blockId, ifMatch, requestId } = input;
    requireUuid(documentId);
    requireUuid(blockId);
    preconditions.validateIfMatch(ifMatch);
    const audit = commandAudit(actor, BLOCK_AUDIT_ACTIONS.remove, requestId);
    return c.store.transaction(async (tx) => {
      const { state, d } = await writable(tx, actor, documentId);
      const found = await current(tx, d, documentId, blockId, ifMatch);
      if (found.pinnedInHead) throw new StoreError("block-in-use");
      await tx.documentBlocks.remove({
        documentId,
        blockId,
        version: found.version,
        deletedBy: actor.id,
        deletedAt: new Date(state.now).toISOString(),
      });
      await tx.audit.append({
        ...audit,
        resourceId: blockId,
        resourceVersion: String(BigInt(found.version) + 1n),
        details: {
          documentId,
          kind: found.kind,
          blockRevisionId: found.revision.id,
        },
      });
    });
  }

  return Object.freeze({ limits, list, get, create, update, rename, remove });
}
