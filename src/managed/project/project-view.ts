/**
 * DG-260: what the project page shows, as data. The edited text (`readProjectDraft`) says which
 * assets, people and values the page holds and in which order, so a Form edit or a Source
 * keystroke shows at once; the server's resolved project (`GET /api/v1/projects/{id}`, RS-23 §4)
 * adds what the text cannot say: titles, statuses, display names, followers. An id the server
 * has not resolved yet (just added, or the route unavailable) is listed without a title.
 *
 * Also the people's lines, and the grant set "Make co-owner" saves through the Access grant
 * service (`share-dialog.tsx`, `saveSharing`).
 */
import type {
  DocumentKind,
  FolderRole,
  Grant,
  ProjectStage,
  ProjectType,
} from "../guards";
import type {
  AssetStatus,
  ProfileAsset,
  ProfilePicture,
  ResolvedProject,
} from "./project-guards";
import type {
  AttributeValue,
  ProjectDraft,
  ProjectLink,
} from "./project-descriptor";

/** An asset the page lists: resolved by the server, or only its id while it is not. */
export interface AssetView {
  documentId: string;
  kind: DocumentKind | null;
  title: string | null;
  status: AssetStatus | null;
  publicationId: string | null;
  /** DG-338: a draft's head revision as the server resolved it; null when unknown. */
  headRevisionId: string | null;
}

export interface PictureView extends AssetView {
  caption: string | null;
  alt: string | null;
  /** DG-314: shown in the full-size view. */
  credit: string | null;
}

export interface ProductView {
  documentId: string;
  name: string | null;
  iconDocumentId: string | null;
  catalog: string | null;
  /** DG-338: the icon document as the server resolved it (its version); null when unknown. */
  icon: ProfileAsset | null;
}

export interface PersonView {
  id: string;
  displayName: string | null;
}

export interface ContributorView extends PersonView {
  since: string;
}

export interface ProjectPageModel {
  name: string;
  slug: string;
  type: ProjectType | null;
  stage: ProjectStage | null;
  summary: string;
  image: PictureView | null;
  about: AssetView | null;
  releases: AssetView | null;
  gallery: PictureView[];
  products: ProductView[];
  related: AssetView[];
  owner: PersonView | null;
  contributors: ContributorView[];
  links: ProjectLink[];
  tags: string[];
  attributes: [string, AttributeValue][];
}

function assetOf(id: string, known: readonly ProfileAsset[]): AssetView {
  const hit = known.find((asset) => asset.documentId === id);
  return hit
    ? {
        documentId: id,
        kind: hit.kind,
        title: hit.title,
        status: hit.status,
        publicationId: hit.publicationId,
        headRevisionId: hit.headRevisionId,
      }
    : {
        documentId: id,
        kind: null,
        title: null,
        status: null,
        publicationId: null,
        headRevisionId: null,
      };
}

function pictureOf(id: string, known: readonly ProfilePicture[]): PictureView {
  const hit = known.find((picture) => picture.documentId === id);
  return {
    ...assetOf(id, known),
    kind: hit ? hit.kind : "image",
    caption: hit?.caption ?? null,
    alt: hit?.alt ?? null,
    credit: hit?.credit ?? null,
  };
}

function some<T>(value: T | null | undefined): T[] {
  return value ? [value] : [];
}

/** The page's data: the draft's choices and order, named by the server's answer where it has one. */
export function projectPageModel(
  draft: ProjectDraft,
  resolved: ResolvedProject | null,
): ProjectPageModel {
  const r = resolved;
  const people = [...some(r?.owner), ...(r?.contributors ?? [])];
  const nameOf = (id: string) =>
    people.find((person) => person.id === id)?.displayName ?? null;
  return {
    name: draft.name || r?.name || "",
    slug: draft.slug || r?.slug || "",
    type: draft.type ?? r?.type ?? null,
    stage: draft.stage ?? r?.stage ?? null,
    summary: draft.summary,
    image: draft.image ? pictureOf(draft.image, some(r?.image)) : null,
    about: draft.about ? assetOf(draft.about, some(r?.about)) : null,
    releases: draft.releases
      ? assetOf(draft.releases, some(r?.releases))
      : null,
    gallery: draft.gallery.map((id) => pictureOf(id, r?.gallery ?? [])),
    products: draft.products.map((id) => {
      const hit = r?.products.find((p) => p.documentId === id);
      return {
        documentId: id,
        name: hit?.name ?? null,
        iconDocumentId: hit?.iconDocumentId ?? null,
        catalog: hit?.catalog ?? null,
        icon: hit?.icon ?? null,
      };
    }),
    related: draft.related.map((id) => assetOf(id, r?.related ?? [])),
    owner: draft.owner
      ? { id: draft.owner, displayName: nameOf(draft.owner) }
      : r?.owner
        ? { id: r.owner.id, displayName: r.owner.displayName }
        : null,
    contributors: draft.contributors.map(({ subject, since }) => ({
      id: subject,
      displayName: nameOf(subject),
      since,
    })),
    links: draft.links,
    // DG-319: the server's tags are the project folder's (the file's own until adopted).
    tags: r?.tags ?? draft.tags,
    attributes: draft.attributes,
  };
}

/** An attribute's value as one line of text. */
export function attributeText(value: AttributeValue): string {
  return Array.isArray(value) ? value.map(String).join(", ") : String(value);
}

/** The subjects that already co-own the folder (a person's `folder-owner` grant). */
export function coOwnerSubjects(grants: readonly Grant[]): Set<string> {
  const out = new Set<string>();
  for (const grant of grants)
    if (
      grant.principal.type === "user" &&
      grant.role === "folder-owner" &&
      grant.principal.subjectId
    )
      out.add(grant.principal.subjectId);
  return out;
}

/**
 * The complete grant set that makes `subjectId` a co-owner: their person grant raised to
 * `folder-owner`, every other grant as it is (inside Public, only the grants that count there,
 * as the Access dialog saves, `access-model.ts`). `null` when the folder has no grant for that
 * person: Make co-owner raises an existing member, it does not look a person up.
 */
export function coOwnerRows(
  grants: readonly Grant[],
  subjectId: string,
  inPublic: boolean,
): { principal: Grant["principal"]; role: FolderRole }[] | null {
  const own = (grant: Grant) =>
    grant.principal.type === "user" && grant.principal.subjectId === subjectId;
  if (!grants.some(own)) return null;
  return grants
    .map((grant) => ({
      principal: grant.principal,
      role: own(grant) ? ("folder-owner" as const) : grant.role,
    }))
    .filter(
      (row) =>
        !inPublic ||
        (row.principal.type === "user" && row.role === "folder-owner"),
    );
}
