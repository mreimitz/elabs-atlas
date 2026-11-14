/**
 * DG-261: the card a `::project{ref}` embed draws, from the reads the project page already makes
 * (RS-23 contract §8). No route answers one card by id, so the card is built here from
 * `getProject` (the project file with its references resolved, the version the reader may see)
 * and, for the last release, the releases document's publication text, read with the same rule
 * the server's list card uses (`server/managed/project-services.mjs` `firstRelease`): the first
 * `## ` heading after the front matter of the form `## <version> — <date>`.
 *
 * The fields follow the server's list card: the cover is the gallery's first picture, the
 * followers are the members (owner and contributors) and the draft ribbon marks a part the
 * embed resolves as a draft. Pure: no React, no client.
 */
import type { ProjectCard, ProjectResolved } from "./project-guards";

export interface ProjectRelease {
  version: string;
  date: string;
}

const RELEASE_HEADING =
  /^##[ \t]+(v?[0-9][0-9A-Za-z.-]*)[ \t]+[—–-][ \t]+(\d{4}-\d{2}-\d{2})[ \t]*$/;

/** The first release of a releases document's Markdown, or null (the server's rule). */
export function firstRelease(
  markdown: string | null | undefined,
): ProjectRelease | null {
  if (typeof markdown !== "string") return null;
  let body = markdown;
  if (body.startsWith("---\n") || body.startsWith("---\r\n")) {
    const end = body.search(/\r?\n---[ \t]*(\r?\n|$)/);
    if (end > 0) body = body.slice(end + 4);
  }
  for (const line of body.split(/\r?\n/)) {
    if (!/^##[ \t]/.test(line)) continue;
    const m = RELEASE_HEADING.exec(line.trimEnd());
    if (m) return { version: m[1]!, date: m[2]! };
  }
  return null;
}

/** The releases document's publication to read for the last release; null when there is none. */
export function releasesPublication(resolved: ProjectResolved): string | null {
  return resolved.project.releases?.publicationId ?? null;
}

/**
 * The embed's card. `draft`: the embed resolves the project as a draft (no publication the
 * reader sees); `lastRelease` from `firstRelease` of the releases publication, when read.
 */
export function embedProjectCard(
  resolved: ProjectResolved,
  {
    draft,
    lastRelease = null,
  }: { draft: boolean; lastRelease?: ProjectRelease | null },
): ProjectCard {
  const { document, project } = resolved;
  const updatedAt =
    "updatedAt" in document && document.updatedAt
      ? document.updatedAt
      : "publishedAt" in document
        ? document.publishedAt
        : "";
  return {
    folderId: document.folderId ?? "",
    documentId: document.id,
    name: project.name,
    slug: project.slug,
    type: project.type,
    stage: project.stage,
    summary: project.summary,
    iconDocumentId: project.image?.documentId ?? null,
    coverDocumentId: project.gallery[0]?.documentId ?? null,
    owner: project.owner,
    contributorCount: project.contributors.length,
    followerCount: project.contributors.length + (project.owner ? 1 : 0),
    tags: project.tags,
    products: project.products,
    lastRelease,
    lastActivityAt: updatedAt,
    draft,
    publicationId: resolved.publicationId,
    etag: resolved.etag,
    // An embed moves nothing.
    permissions: { setStage: false },
    following: null,
  };
}
