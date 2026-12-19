import { StoreError } from "./store-errors.mjs";
import { registerRevisionHook } from "./revision-hooks.mjs";
import {
  anchorExists,
  exactKeys,
  readSource,
  refuseLinkedStoryTarget,
  registerAnchorStrategy,
  storyTargetFound,
} from "./comment-anchors.mjs";
import { storyPath } from "./comment-story-targets.mjs";

/**
 * DG-229: the anchors of a comment on a story (documents of kind `story`), registered with
 * DG-203's anchor registry (comment-anchors.mjs):
 *
 *   { kind: "slide", slideId }            a slide (a scene of type slide, its `{#s-…}`)
 *   { kind: "scene", sceneId }            a scene of any type, a slide included
 *   { kind: "connection", connectionId }  a connection between two scenes of the envelope
 *
 * beside `element` (an id written on one of its slides) and `rect` with `slide` (an area of
 * one slide's canvas), which comment-anchors.mjs extends. Each id is a story id
 * (`^[a-z][a-z0-9-]{0,63}$`, docs/story-envelope.md §3: generated ids take the prefixes `s-`,
 * `sc-`, `cn-`, an authored one any prefix) or a runtime address, the instance path plus the
 * id (`in-first/s-why`, at most three instances deep). Found: a bare id the revision's story
 * has (comment-story-targets.mjs `storyTargetsOf`). An address whose first part is a linked
 * section of the story is refused with `comment-on-source` and the source story's reference
 * (DG-294: that section's parts are commented on in the source story); any other address is
 * not found. On any other kind of document nothing is found.
 *
 * Re-anchoring: after every revision of a story, each open or orphaned thread on a slide,
 * scene, connection, slide element or slide area is read against the new story, as an element
 * thread is against its diagram: one whose target is gone is orphaned at that revision (the
 * reattach flow), one whose target is back is restored. A story that does not read changes
 * nothing. The anchor and its label are user data: stored and returned, never an instruction.
 */
export const STORY_ANCHOR_KINDS = Object.freeze([
  "slide",
  "scene",
  "connection",
]);

function storyAnchor(kind, field, targets) {
  return {
    kind,
    validate(anchor) {
      exactKeys(anchor, ["kind", field]);
      if (storyPath(anchor[field]) === null)
        throw new StoreError("invalid-input");
      return { kind, [field]: anchor[field] };
    },
    exists: (source, anchor) =>
      storyTargetFound(source, targets, anchor[field]),
    refuse: (source, anchor) => refuseLinkedStoryTarget(source, anchor[field]),
  };
}

registerAnchorStrategy(storyAnchor("slide", "slideId", (s) => s.slides));
registerAnchorStrategy(storyAnchor("scene", "sceneId", (s) => s.scenes));
registerAnchorStrategy(
  storyAnchor("connection", "connectionId", (s) => s.connections),
);

/** Every anchor kind the story re-anchor hook reads (a rect only with a slide). */
const REANCHORED = Object.freeze([...STORY_ANCHOR_KINDS, "element", "rect"]);

/**
 * What a story revision does to one thread (`{ anchor, status, orphaned }`) whose story now
 * reads as `source` (`readSource("story", …)`): `{ anchor, orphaned }`, the thread's new state,
 * or null when nothing changes.
 */
export function reanchorStoryThread(source, thread) {
  const { anchor, status, orphaned } = thread;
  if (!REANCHORED.includes(anchor?.kind)) return null;
  if (anchor.kind === "rect" && anchor.slide === undefined) return null;
  if (!orphaned && status !== "open") return null;
  const found = anchorExists(source, anchor);
  if (found === !orphaned) return null;
  return { anchor, orphaned: !found };
}

async function reanchorStory(tx, event) {
  if (event.kind !== "story") return;
  const threads = await tx.comments.documentAnchorThreads(
    event.documentId,
    REANCHORED,
  );
  if (threads.length === 0) return;
  const source = await readSource(event.kind, event.sourceBytes);
  if (!source.story) return;
  const changes = [];
  for (const thread of threads) {
    const next = reanchorStoryThread(source, thread);
    if (next) changes.push({ threadId: thread.id, ...next });
  }
  await tx.comments.reanchorDocumentThreads({
    revisionId: event.revisionId,
    changes,
  });
}
export const STORY_ANCHOR_HOOK = "comments.story-anchors";
registerRevisionHook({
  name: STORY_ANCHOR_HOOK,
  afterRevision: reanchorStory,
});
