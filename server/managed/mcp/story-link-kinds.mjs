import { parsePresentation } from "../story-source.mjs";
import { compileStory, storyLinkTarget } from "../story-envelope.mjs";
import { wsReference } from "../story-resolution.mjs";
import { STORY_KIND } from "./documents.mjs";

/**
 * DG-626: what an inserted link names, for the words of its preview. DG-613 lets
 * `insertSectionInstance` take a scene or a whole route of another story with the same link
 * form as a shared section (`ws/<story>#<id>`), and the operation is not told which one it is.
 * The studio states it (`source.kind`); an MCP client that leaves it out gets it filled here,
 * from the link's target as this person reads it: the source's current publication, else its
 * head when they may read the story itself, as find verb parts lists it. A source they cannot
 * read, or an id it does not name, leaves the operation as given, so the preview keeps the
 * shared section's words and names nothing of the source. Only the preview changes: the link
 * and the saved text are the same either way.
 */

// The read services throw ManagedReadError, a StoreError under its own name: a story the
// person may not read answers not-found from either, and so does one that does not exist.
const storeCode = (error) =>
  error?.name === "StoreError" || error?.name === "ManagedReadError"
    ? error.code
    : undefined;
const isPlain = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The operations that may take a filled kind: an insert of a link with a plain source and no kind. */
function wantsKind(operation) {
  return (
    isPlain(operation) &&
    operation.op === "insertSectionInstance" &&
    isPlain(operation.source) &&
    operation.source.kind === undefined &&
    wsReference(operation.link)?.fragment
  );
}

export function storyLinkKinds({ reads, proposals }) {
  const published = async (actor, documentId) => {
    if (typeof proposals?.getPublishedDocument !== "function") return null;
    try {
      const found = await proposals.getPublishedDocument({ actor, documentId });
      return found?.document?.kind === STORY_KIND &&
        typeof found.snapshot?.root?.yaml === "string"
        ? found.snapshot.root.yaml
        : null;
    } catch (error) {
      if (storeCode(error) === "not-found") return null;
      throw error;
    }
  };

  /** The source story's text as this person reads it, or null. */
  async function storyText(actor, documentId) {
    const text = await published(actor, documentId);
    if (text !== null) return text;
    let document = null;
    try {
      document = (await reads.getDocument({ actor, documentId }))?.value;
    } catch (error) {
      if (storeCode(error) !== "not-found") throw error;
    }
    if (document?.kind !== STORY_KIND || !document.headRevisionId) return null;
    try {
      const revision = await reads.getRevision({
        actor,
        documentId,
        revisionId: document.headRevisionId,
      });
      return typeof revision?.yaml === "string" ? revision.yaml : null;
    } catch (error) {
      if (storeCode(error) === "not-found") return null;
      throw error;
    }
  }

  /**
   * The compiled story of a text, or null when it does not read. Any failure counts as "does
   * not read": the fill only chooses a preview's words, so another person's story that no longer
   * parses never fails this person's save.
   */
  function storyOf(text) {
    try {
      return compileStory(text, parsePresentation(text).slides).story ?? null;
    } catch {
      return null;
    }
  }

  /**
   * `operations` with `source.kind` filled where a link of another story names a scene or a
   * route; the array itself when nothing changes. Each source story is read once.
   */
  return async function fill({ actor, operations }) {
    if (!Array.isArray(operations) || !operations.some(wantsKind))
      return operations;
    const stories = new Map();
    const out = [];
    for (const operation of operations) {
      if (!wantsKind(operation)) {
        out.push(operation);
        continue;
      }
      const ref = wsReference(operation.link);
      if (!stories.has(ref.documentId)) {
        const text = await storyText(actor, ref.documentId);
        stories.set(ref.documentId, text === null ? null : storyOf(text));
      }
      const kind = storyLinkTarget(
        stories.get(ref.documentId),
        ref.fragment,
      )?.kind;
      out.push(
        kind === "scene" || kind === "route"
          ? { ...operation, source: { ...operation.source, kind } }
          : operation,
      );
    }
    return out;
  };
}
