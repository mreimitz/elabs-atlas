import {
  loadWhiteboard,
  parseWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";

/**
 * DG-533: the IDs a whiteboard save may not use again. A whiteboard's IDs (its objects', layout
 * cells', areas' and steps', one shared space) are never reused across the board's revisions
 * (src/spec/whiteboard-source.mjs, invariant 2): every ID an earlier revision declared that the
 * head no longer declares is retired, and a save naming one is refused with `reused-id`. A
 * restore is exempt (it brings an earlier revision back as it was).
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
  const ids = declaredIds(text);
  for (const id of Array.isArray(parentEverSeen) ? parentEverSeen : [])
    if (typeof id === "string") ids.add(id);
  return [...ids].sort();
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

/**
 * Every ID one whiteboard text declares: each string `id` property anywhere in the board (an
 * object, a layout cell, an area or a step). References name other things under other keys
 * (`from`, `to`, `asset`, …), so they are not counted.
 */
export function declaredIds(text) {
  const ids = new Set();
  if (typeof text !== "string") return ids;
  const { value } = parseWhiteboard(text);
  const stack = value && typeof value === "object" ? [value] : [];
  while (stack.length) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (const child of node)
        if (child && typeof child === "object") stack.push(child);
      continue;
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "id" && typeof child === "string") ids.add(child);
      else if (child && typeof child === "object") stack.push(child);
    }
  }
  return ids;
}
