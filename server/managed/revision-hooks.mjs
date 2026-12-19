/**
 * DG-203: the revision hook registry. Every revision the content repository
 * writes (`repositories/content.mjs`, `insertRevision`: a document's first
 * revision, a save and a restore, which appends) calls
 *
 * - `runBeforeRevision(tx, event)` before the revision row is inserted, and
 * - `runAfterRevision(tx, event)` after the revision and its pins, override
 *   bases, manifest and assets are written,
 *
 * both inside the revision's own write transaction. A hook that throws fails
 * the revision: the transaction rolls back and nothing of it is kept (a lock
 * check, DG-204, refuses this way). A hook therefore never calls a model,
 * the network or anything outside `tx`, and does bounded work.
 *
 * `event` is frozen: `{ documentId, kind, visibility, title, actorId,
 * parentRevisionId, restoredFromRevisionId, pinsFromRevisionId,
 * pinsRefIds, sourceBytes, revisionKind, audit }` (`pinsFromRevisionId`,
 * DG-165: the reviewed or published revision a publication or copy builds
 * this one from, else null; `audit`, DG-414: `{ actorId, requestId }` of the
 * write's own audit, for a hook's audit rows)
 * (`title` the document's current title, DG-245), plus
 * `revisionId` for `afterRevision`. `sourceBytes` is the exact stored YAML or
 * Markdown (a Buffer) and is user data: never interpreted as instructions.
 *
 * Hooks run in registration order. Registration is by unique `name`;
 * registering the same name again with the same functions is a no-op (a
 * module loaded twice), with different functions an error. DG-203 registers
 * `comments.element-anchors` (comment-anchors.mjs), DG-541
 * `comments.whiteboard-anchors` (comment-anchors-whiteboard.mjs), DG-229
 * `comments.story-anchors` (comment-anchors-story.mjs), DG-245 `search.text`
 * (search-text.mjs, the search index's head row); DG-212 registers its
 * digest the same way:
 *
 *   registerRevisionHook({ name: "history.digest", afterRevision: async (tx, e) => … });
 */
const hooks = [];

export function registerRevisionHook(hook) {
  const { name, beforeRevision, afterRevision } = hook ?? {};
  if (
    typeof name !== "string" ||
    !/^[a-z][a-z0-9.-]{0,63}$/.test(name) ||
    (beforeRevision !== undefined && typeof beforeRevision !== "function") ||
    (afterRevision !== undefined && typeof afterRevision !== "function") ||
    (!beforeRevision && !afterRevision) ||
    Object.keys(hook).some(
      (key) => !["name", "beforeRevision", "afterRevision"].includes(key),
    )
  )
    throw new TypeError("Invalid revision hook.");
  const existing = hooks.find((h) => h.name === name);
  if (existing) {
    if (
      existing.beforeRevision === beforeRevision &&
      existing.afterRevision === afterRevision
    )
      return;
    throw new Error(`Revision hook ${name} is already registered.`);
  }
  hooks.push(Object.freeze({ name, beforeRevision, afterRevision }));
}

/** The registered hook names, in run order (tests and diagnostics). */
export const revisionHookNames = () => hooks.map((h) => h.name);

function frozenEvent(event) {
  return Object.freeze({ ...event });
}

export async function runBeforeRevision(tx, event) {
  const frozen = frozenEvent(event);
  for (const hook of hooks)
    if (hook.beforeRevision) await hook.beforeRevision(tx, frozen);
}

export async function runAfterRevision(tx, event) {
  const frozen = frozenEvent(event);
  for (const hook of hooks)
    if (hook.afterRevision) await hook.afterRevision(tx, frozen);
}
