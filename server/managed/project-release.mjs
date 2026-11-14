/**
 * Project members and the `project-release` note (DG-262, RS-23 contract
 * §5): who a project's inbox events reach. Shared by the project services
 * (stage moves) and the review services (a publication of a project's
 * releases document), so neither imports the other.
 */
import { inspectProfileDescriptor } from "./profile-descriptor.mjs";
import { frontMatterKind, wsDocumentId } from "./profile-checks.mjs";

/** The profile fields of a project file's text (null keys left out). */
export function profileOf(text) {
  return typeof text === "string"
    ? (inspectProfileDescriptor("project", text).profile ?? {})
    : {};
}

/**
 * The members of the project `profile`: its owner and contributors, each
 * once. Members follow the project implicitly (contract §5).
 */
export function projectMembers(profile) {
  const contributors = Array.isArray(profile?.contributors)
    ? profile.contributors.map((p) => p?.subject)
    : [];
  return [
    ...new Set(
      [profile?.owner?.subject, ...contributors].filter(
        (id) => typeof id === "string" && id.length > 0,
      ),
    ),
  ];
}

/**
 * The people a project event reaches: its members and its explicit
 * followers, each once (the notifier drops the actor).
 */
export async function projectAudience(tx, documentId, profile) {
  const followers = await tx.projects.followers(documentId);
  return [...new Set([...projectMembers(profile), ...followers])];
}

/**
 * The `project-release` note of a new publication `publicationId` of
 * `document` (`{ id, kind, folderId }`) whose published text is `text`, or
 * null: only a Markdown document with front matter `kind: release-notes`
 * that the enclosing project's file names as its `releases` (in its current
 * publication or its head) is one. It reaches the project's members and
 * followers except `actorId`, the publisher.
 */
export async function releaseNote(
  tx,
  { actorId, document, text, publicationId },
) {
  if (document?.kind !== "doc" || frontMatterKind(text) !== "release-notes")
    return null;
  const project = await tx.projects.enclosing(document.folderId);
  if (!project) return null;
  const named = [project.publicationText, project.headText]
    .map(profileOf)
    .find((profile) => wsDocumentId(profile.releases) === document.id);
  if (!named) return null;
  return {
    event: "project-release",
    actorId,
    documentId: project.documentId,
    partDocumentId: document.id,
    publicationId,
    recipientIds: await projectAudience(tx, project.documentId, named),
  };
}
