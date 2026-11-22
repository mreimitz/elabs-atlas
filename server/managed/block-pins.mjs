import { registerRevisionHook } from "./revision-hooks.mjs";
import {
  BLOCK_LIMITS,
  blockImageIds,
  blockViewTarget,
} from "./block-kinds.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
  referencedBlocks,
} from "./document-references.mjs";

/**
 * DG-165: which block revision a document revision shows (revision_block_pins,
 * migration 096), DG-137's pins with kind `block`.
 *
 * Every revision of a Markdown document (kind `doc`) whose body references
 * blocks (`::block{ref="blk/<block id>"}`) pins, per distinct block id in
 * order of first use and at most `BLOCK_LIMITS.maxBlocks` of them:
 *
 * - a revision built from an already reviewed or published revision R
 *   (`pinsFromRevisionId`, set only by the review, folder publication and
 *   copy services, never from a request): exactly what R pinned and
 *   nothing else, so what a publication shows is what was reviewed, not a
 *   block edited since; a block R did not pin stays unresolved. When R is
 *   a revision of another document (a publication into a Public folder,
 *   a folder publication's copy, a private copy), those block revisions are
 *   first filed into this document's own Blocks under the same block ids
 *   (`documentBlocks.adopt`, migration 096), as Media files the pictures,
 *   with a diagram view's `ref` switched as the text's `ws/` ids were
 *   (`pinsRefIds`, DG-315: the parts published along with it), each block
 *   written audited under the revision's own audit (`audit`, DG-414);
 * - a restore: the block revision the restored revision pinned, so the
 *   restored text shows exactly what it showed; a block it did not pin falls
 *   through to the rules of a save;
 * - otherwise (a save, an autosave, an import, an MCP write, a first
 *   revision): the head revision of the live block of the same document;
 *   a block deleted since (or never of this document) keeps the pin of the
 *   parent revision, so deleting a block never changes what an existing text
 *   shows; no pin at all leaves the reference unresolved.
 *
 * A block of another document is never pinned (the heads are read for this
 * document only, and check_block_pin refuses one). The hook reads nothing for
 * a body without "::block" and runs inside the revision's own transaction,
 * which holds the document FOR UPDATE, so no block write interleaves.
 */
export function chooseBlockPins({
  referenced,
  heads,
  carried,
  parent,
  reviewed = null,
}) {
  const byId = (pins) =>
    new Map(pins.map((p) => [p.blockId, p.blockRevisionId]));
  if (reviewed !== null) {
    const from = byId(reviewed);
    return referenced.flatMap((blockId) =>
      from.has(blockId)
        ? [{ blockId, blockRevisionId: from.get(blockId) }]
        : [],
    );
  }
  const head = byId(heads);
  const restored = byId(carried);
  const before = byId(parent);
  const out = [];
  for (const blockId of referenced) {
    const blockRevisionId =
      restored.get(blockId) ?? head.get(blockId) ?? before.get(blockId);
    if (blockRevisionId) out.push({ blockId, blockRevisionId });
  }
  return out;
}

/** The distinct block ids a Markdown body references, in order of first use, capped. */
export function blockIdsOf(text) {
  if (typeof text !== "string" || !text.includes("::block")) return [];
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  return referencedBlocks(parsed)
    .map((b) => b.blockId)
    .slice(0, BLOCK_LIMITS.maxBlocks);
}

async function afterRevision(tx, event) {
  if (event.kind !== "doc") return;
  // Cheap skip before decoding: no block directive, nothing to pin.
  if (!Buffer.from(event.sourceBytes).includes("::block")) return;
  const referenced = blockIdsOf(
    Buffer.from(event.sourceBytes).toString("utf8"),
  );
  if (!referenced.length) return;
  const blocks = tx.documentBlocks;
  if (event.pinsFromRevisionId) {
    const from = await blocks.pins(event.pinsFromRevisionId);
    let reviewed = chooseBlockPins({
      referenced,
      heads: [],
      carried: [],
      parent: [],
      reviewed: from,
    });
    // A revision's pins all name blocks of its own document.
    if (from.length && from[0].documentId !== event.documentId)
      reviewed = await blocks.adopt(event.documentId, reviewed, {
        actorId: event.actorId,
        refIds: event.pinsRefIds ?? null,
        // DG-414: one `block.adopt` audit row per block filed, under the
        // publication's or copy's own audit.
        audit: event.audit,
      });
    // The same document's revision, its text's ws/ ids rewritten (DG-315):
    // a diagram view naming one is rewritten too.
    else if (reviewed.length && event.pinsRefIds)
      reviewed = await blocks.rewriteViews(event.documentId, reviewed, {
        refIds: event.pinsRefIds,
      });
    await blocks.pin(event.revisionId, event.documentId, reviewed);
    return;
  }
  await blocks.pin(
    event.revisionId,
    event.documentId,
    await savePins(tx, { ...event, referenced }),
  );
}

/**
 * The pins a save, restore or first revision of `documentId` would write now
 * (the rules above without `pinsFromRevisionId`), read in `tx`.
 */
async function savePins(
  tx,
  { documentId, referenced, parentRevisionId, restoredFromRevisionId },
) {
  const blocks = tx.documentBlocks;
  const carried = restoredFromRevisionId
    ? await blocks.pins(restoredFromRevisionId)
    : [];
  const parent = parentRevisionId ? await blocks.pins(parentRevisionId) : [];
  const heads = await blocks.heads(documentId, referenced);
  return chooseBlockPins({ referenced, heads, carried, parent });
}

/**
 * DG-165: what the block revisions a save of the Markdown document
 * `documentId` with `text` would pin name, in order of the blocks' first use:
 * `imageIds`, the attached pictures (`asset:<id>`, a hero's `image` and
 * `picture.src`, block-kinds.mjs `blockImageIds`), each once; and
 * `viewTargets`, one `{ blockId, documentId }` per pinned diagram view block
 * with a valid `ref` (block-kinds.mjs `blockViewTarget`), the document it
 * draws. The save links the pictures into the revision as it links the
 * text's own images (asset-services.mjs `createDocumentImages`) and pins the
 * view targets as it pins a `::diagram` target (source-selection.mjs
 * `documentReferences`). It reads this in its prepare and again under the
 * document lock at the commit (the pins the hook then writes are the same),
 * and refuses a change of either between the two (412). Reads nothing for a
 * body without "::block".
 */
export async function pinnedBlockFacts(
  tx,
  { documentId, text, parentRevisionId, restoredFromRevisionId = null },
) {
  const none = { imageIds: [], viewTargets: [] };
  const referenced = blockIdsOf(text);
  if (!referenced.length) return none;
  const pins = await savePins(tx, {
    documentId,
    referenced,
    parentRevisionId,
    restoredFromRevisionId,
  });
  if (!pins.length) return none;
  return factsOf(
    pins,
    await tx.documentBlocks.definitions(
      documentId,
      pins.map((p) => p.blockRevisionId),
    ),
  );
}

/** The pictures and view targets of `pins` (in order) from their `definitions`. */
function factsOf(pins, definitions) {
  const byRevision = new Map(definitions.map((d) => [d.blockRevisionId, d]));
  const imageIds = [],
    viewTargets = [];
  for (const pin of pins) {
    const found = byRevision.get(pin.blockRevisionId);
    if (!found) continue;
    for (const id of blockImageIds(found.kind, found.definition))
      if (!imageIds.includes(id)) imageIds.push(id);
    const target = blockViewTarget(found.kind, found.definition);
    if (target)
      viewTargets.push({
        blockId: pin.blockId,
        blockRevisionId: pin.blockRevisionId,
        documentId: target,
      });
  }
  return { imageIds, viewTargets };
}

/** DG-165: the attached pictures of `pinnedBlockFacts`, alone. */
export async function pinnedBlockImageIds(tx, args) {
  return (await pinnedBlockFacts(tx, args)).imageIds;
}

/**
 * DG-165: the diagram view blocks the stored revision `revisionId` (whose
 * Markdown is `text`) shows, as its pins name them: one `{ blockId,
 * blockRevisionId, documentId }` per pinned diagram view block with a valid
 * `ref`, in order of the blocks' first use, `documentId` being the document
 * the pinned block revision draws (the target its save pinned as a
 * `::diagram` target). What a reader of that revision or its publication sees
 * of a block edited since is unchanged until the next save. Reads nothing
 * for a body without "::block" or a transaction without Blocks.
 */
export async function revisionBlockViews(tx, { revisionId, text }) {
  if (!tx.documentBlocks) return [];
  const referenced = blockIdsOf(text);
  if (!referenced.length) return [];
  const stored = await tx.documentBlocks.pins(revisionId);
  if (!stored.length) return [];
  const byBlock = new Map(stored.map((p) => [p.blockId, p]));
  const pins = referenced.flatMap((id) =>
    byBlock.has(id) ? [byBlock.get(id)] : [],
  );
  // A revision's pins all name blocks of its own document.
  return factsOf(
    pins,
    await tx.documentBlocks.definitions(
      stored[0].documentId,
      pins.map((p) => p.blockRevisionId),
    ),
  ).viewTargets;
}

registerRevisionHook({ name: "blocks.pins", afterRevision });
