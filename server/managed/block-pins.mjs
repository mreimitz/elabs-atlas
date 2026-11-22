import { registerRevisionHook } from "./revision-hooks.mjs";
import { BLOCK_LIMITS, blockImageIds } from "./block-kinds.mjs";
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
 *   (`documentBlocks.adopt`, migration 096), as Media files the pictures;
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
 * DG-165: the attached pictures (`asset:<id>`) the block revisions a save of
 * the Markdown document `documentId` with `text` would pin name (a hero's
 * `image` and `picture.src`, block-kinds.mjs `blockImageIds`), in order of
 * the blocks' first use, each once. The save links them into the revision
 * as it links the text's own images (asset-services.mjs
 * `createDocumentImages`); it reads this in its prepare and again under the
 * document lock at the commit (the pins the hook then writes are the same),
 * and refuses a change between the two (412). Reads nothing for a body
 * without "::block".
 */
export async function pinnedBlockImageIds(
  tx,
  { documentId, text, parentRevisionId, restoredFromRevisionId = null },
) {
  const referenced = blockIdsOf(text);
  if (!referenced.length) return [];
  const pins = await savePins(tx, {
    documentId,
    referenced,
    parentRevisionId,
    restoredFromRevisionId,
  });
  if (!pins.length) return [];
  const byRevision = new Map(
    (
      await tx.documentBlocks.definitions(
        documentId,
        pins.map((p) => p.blockRevisionId),
      )
    ).map((d) => [d.blockRevisionId, d]),
  );
  const ids = [];
  for (const pin of pins) {
    const found = byRevision.get(pin.blockRevisionId);
    if (!found) continue;
    for (const id of blockImageIds(found.kind, found.definition))
      if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

registerRevisionHook({ name: "blocks.pins", afterRevision });
