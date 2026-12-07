/**
 * DG-534: the server's ID rules for one board's revisions, for a stand-in server in a test. Every
 * answer comes from the server's own functions (server/managed/whiteboard-ids.mjs), in the order
 * the save uses them (content-services.mjs `returnedWhiteboardIds`), so it refuses what the server
 * refuses. The route, the store and the permissions are proved in scripts/integration/.
 */
import {
  everSeenWhiteboardIds,
  highestRetiredIds,
  proveReturnedThings,
  retiredWhiteboardIds,
  returnedWhiteboardThings,
  reusedWhiteboardIdProblems,
} from "../../../server/managed/whiteboard-ids.mjs";
import {
  storyRefusalMessage,
  storyRefusalProblems,
} from "../../../server/managed/story-save-problems.mjs";

/** `retired`: IDs deleted before the first revision stored here. */
export function whiteboardIdChain(retired = []) {
  const revisions = new Map();
  const retiredAt = (id) => {
    const { everSeen, yaml } = revisions.get(id);
    return retiredWhiteboardIds(everSeen, yaml);
  };
  return {
    /** Revision `id` with `yaml` is stored on top of `parentId`. */
    store(id, yaml, parentId = null) {
      const before = parentId ? revisions.get(parentId).everSeen : retired;
      revisions.set(id, {
        yaml,
        everSeen: everSeenWhiteboardIds(before, yaml),
      });
    },
    /** `Revision.highestRetiredIds` of a stored revision. */
    highest: (id) => highestRetiredIds(retiredAt(id)),
    /** Null when a save of `yaml` on top of `parentId` is accepted, else its status and body. */
    refusal(yaml, parentId, named) {
      if (named?.some((id) => !revisions.has(id)))
        return {
          status: 400,
          body: {
            code: "invalid-request",
            error: "Invalid request.",
            requestId: "request-1",
          },
        };
      const gone = retiredAt(parentId);
      const open = returnedWhiteboardThings(yaml, gone);
      const returned = [...open.keys()];
      for (const id of named ?? [])
        proveReturnedThings(open, revisions.get(id).yaml);
      const problems = reusedWhiteboardIdProblems(
        yaml,
        gone.filter((id) => !returned.includes(id) || open.has(id)),
      );
      return problems.length
        ? {
            status: 422,
            body: {
              code: "validation-failed",
              error: storyRefusalMessage(problems),
              requestId: "request-1",
              problems: storyRefusalProblems(problems),
            },
          }
        : null;
    },
  };
}
