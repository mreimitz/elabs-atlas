import {
  declaredIds,
  declaredThings,
  highestRetiredIds,
  thingId,
} from "../../src/spec/whiteboard-ids.mjs";
import {
  loadWhiteboard,
  parseWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";

export { declaredIds, highestRetiredIds };

/**
 * DG-533: the IDs a whiteboard save may not use again. A whiteboard's IDs (its objects', layout
 * cells', areas' and steps', one shared space) are never reused across the board's revisions
 * (src/spec/whiteboard-source.mjs, invariant 2): every ID an earlier revision declared that the
 * head no longer declares is retired, and a save naming one is refused with `reused-id`. A
 * restore is exempt (it brings an earlier revision back as it was), and so is the same thing
 * brought back by a save that proves it (`returnedWhiteboardThings`).
 *
 * `everSeen` is the head revision's stored ever-seen set (`revisions.whiteboard_ids`, migration
 * 130; `everSeenWhiteboardIds`), `head` the head's text, so the check reads one row, never the
 * board's history. A head without a stored set (none is written without one) retires nothing.
 * The result is sorted, so the check is deterministic.
 */
export function retiredWhiteboardIds(everSeen, head) {
  const current = declaredIds(head);
  return [...new Set(Array.isArray(everSeen) ? everSeen : [])]
    .filter((id) => typeof id === "string" && !current.has(id))
    .sort();
}

/**
 * DG-533: the ever-seen set a new whiteboard revision stores: its parent revision's set (null
 * for a board's first revision) together with every ID the new text declares. Every revision
 * of a board is written this way (a save, a restore and a proposal's approval alike), so the
 * set never shrinks along the board's chain. Sorted and without duplicates.
 */
export function everSeenWhiteboardIds(parentEverSeen, text) {
  return whiteboardIdSets(parentEverSeen, text).everSeen;
}

/**
 * DG-534: `everSeenWhiteboardIds` and what it leaves retired in the new revision (the parent's
 * ever-seen IDs the text does not declare), from one reading of the text. Both sorted.
 */
export function whiteboardIdSets(parentEverSeen, text) {
  const declared = declaredIds(text);
  const retired = new Set(
    (Array.isArray(parentEverSeen) ? parentEverSeen : []).filter(
      (id) => typeof id === "string" && !declared.has(id),
    ),
  );
  return {
    everSeen: [...declared, ...retired].sort(),
    retired: [...retired].sort(),
  };
}

/**
 * DG-534: the retired IDs `text` uses again, as `Map<id, Set<thing>>` (`declaredThings`): what a
 * named earlier revision has to declare for the save to bring each one back. Every thing the text
 * declares under the ID counts, so a text using it twice for two things proves both or neither.
 */
export function returnedWhiteboardThings(text, retired) {
  const returned = new Map();
  if (!retired.length) return returned;
  const gone = new Set(retired);
  for (const thing of declaredThings(parseWhiteboard(text).value)) {
    const id = thingId(thing);
    if (gone.has(id))
      returned.set(id, (returned.get(id) ?? new Set()).add(thing));
  }
  return returned;
}

/** DG-534: takes from `returned` every thing the earlier revision `text` declares the same. */
export function proveReturnedThings(returned, text) {
  const declared = declaredThings(parseWhiteboard(text).value);
  for (const [id, things] of returned) {
    for (const thing of things) if (declared.has(thing)) things.delete(thing);
    if (things.size === 0) returned.delete(id);
  }
}

/**
 * DG-533: the `reused-id` problems of `text` against the `retired` IDs, each worded as a save's
 * refusal words it (content-services.mjs `invalidContent`: the place, then the dialect's own
 * message), so a revision written without a save (a proposal's approval) is refused alike. Each
 * problem keeps the dialect's `code`, so a client matches the code, not the sentence.
 */
export function reusedWhiteboardIdProblems(text, retired) {
  if (!retired.length) return [];
  return loadWhiteboard(text, { retiredIds: retired })
    .diagnostics.filter((d) => d.code === "reused-id")
    .map((d) => whiteboardProblem(d));
}

/**
 * DG-533: one whiteboard diagnostic as a refused write's problem (the contract's `Error.problems`
 * item): the place and the dialect's sentence, its `code`, and no slide (`sceneId`, `line` null).
 */
export function whiteboardProblem(d) {
  return {
    message: d.path ? `${d.path}: ${d.message}` : d.message,
    code: d.code,
    sceneId: null,
    line: null,
  };
}
