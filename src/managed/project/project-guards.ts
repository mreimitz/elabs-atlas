/**
 * DG-260: the response shapes of the Projects routes (RS-23 contract §4, with RS-22 §6's
 * `ProductAsset` and `ProductPicture`), read as exactly as the rest of `guards.ts`: a body that
 * deviates is refused as a whole. Where the contract leaves a detail open (an optional key absent
 * or `null`, an empty list absent), both are accepted and read the same.
 */
import {
  DOCUMENT_KINDS,
  PLAIN_TEXT,
  PROJECT_STAGES,
  TAG_TEXT,
  PROJECT_TYPES,
  array,
  boolean,
  dateTime,
  etagValue,
  fail,
  integer,
  nullable,
  oneOf,
  pageOf,
  parseDiagnostic,
  parseDocument,
  parsePublishedDocumentItem,
  parseFolder,
  parseSubjectDisplay,
  shape,
  string,
  uuid,
  type Diagnostic,
  type DocumentKind,
  type ManagedDocument,
  type PublishedDocumentItem,
  type ManagedFolder,
  type ProjectStage,
  type ProjectType,
  type SubjectDisplay,
} from "../guards";
import {
  PROJECT_LINK_KINDS,
  PROJECT_SLUG,
  type AttributeValue,
  type ProjectLinkKind,
} from "./project-descriptor";

export const ASSET_STATUSES = ["published", "draft", "restricted"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

/** RS-22 §6 `ProductAsset`: one referenced document as the reader may see it. */
export interface ProfileAsset {
  documentId: string;
  kind: DocumentKind;
  /** Null for a restricted asset the reader may not read. */
  title: string | null;
  status: AssetStatus;
  publicationId: string | null;
  /**
   * DG-338 (pages in one hop, contract 1.3.0): a draft's head revision, read in one request;
   * null for a published or restricted asset (and from a server before 1.3.0).
   */
  headRevisionId: string | null;
}

/** RS-22 §6 `ProductPicture`: an Image asset with the descriptor's caption and alternative text. */
export interface ProfilePicture extends ProfileAsset {
  caption: string | null;
  alt: string | null;
  /** DG-314: who made or owns the picture, shown in the full-size viewer. */
  credit: string | null;
}

export interface ProjectProductChip {
  documentId: string;
  name: string;
  iconDocumentId: string | null;
  /** The catalog entry the product names (its icon when it has no picture of its own). */
  catalog: string | null;
  /**
   * DG-338 (pages in one hop, contract 1.6.0): the icon document as the reader may see it, with
   * the version to read it at in one request; null when the server named none (no icon
   * document, a server before 1.6.0); absent from a card's list, which never names it.
   */
  icon?: ProfileAsset | null;
}

/** RS-23 §4 `ProjectCard`: one project in a list or on the board. */
export interface ProjectCard {
  folderId: string;
  documentId: string;
  name: string;
  slug: string;
  type: ProjectType;
  stage: ProjectStage;
  summary: string | null;
  iconDocumentId: string | null;
  coverDocumentId: string | null;
  /** Null when the owner's name is unknown (the contract's `SubjectDisplay | null`). */
  owner: SubjectDisplay | null;
  contributorCount: number;
  followerCount: number;
  tags: string[];
  products: ProjectProductChip[];
  lastRelease: { version: string; date: string } | null;
  lastActivityAt: string;
  draft: boolean;
  publicationId: string | null;
  /** Null for a reader of the publication alone. */
  etag: string | null;
  permissions: { setStage: boolean };
  /**
   * DG-262: whether the reader follows the project (members follow implicitly); null on a
   * read-only card (the `::project` embed), which shows no Follow.
   */
  following: boolean | null;
}

export interface ResolvedContributor extends SubjectDisplay {
  since: string;
}

export interface ResolvedLink {
  label: string;
  url: string;
  kind: ProjectLinkKind | null;
}

/** RS-23 §4 `ProjectResolved.project`: the file's keys with every reference resolved. */
export interface ResolvedProject {
  name: string;
  slug: string;
  type: ProjectType;
  stage: ProjectStage;
  summary: string | null;
  archivedReason: string | null;
  image: ProfilePicture | null;
  about: ProfileAsset | null;
  releases: ProfileAsset | null;
  gallery: ProfilePicture[];
  owner: SubjectDisplay | null;
  contributors: ResolvedContributor[];
  products: ProjectProductChip[];
  related: ProfileAsset[];
  links: ResolvedLink[];
  tags: string[];
  attributes: [string, AttributeValue][];
}

export const APPLICATION_STATUSES = [
  "open",
  "approved",
  "declined",
  "withdrawn",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const APPLICATION_DECISIONS = [
  "approve",
  "decline",
  "withdraw",
] as const;
export type ApplicationDecision = (typeof APPLICATION_DECISIONS)[number];
/** RS-23 §4: an application's note and a decline's comment, at most 1,000 characters. */
export const APPLICATION_NOTE_MAX = 1_000;

/** RS-23 §4 `Application`: one person's request to contribute to a project. */
export interface Application {
  id: string;
  projectDocumentId: string;
  applicant: SubjectDisplay;
  note: string;
  createdAt: string;
  status: ApplicationStatus;
  decidedBy: SubjectDisplay | null;
  decidedAt: string | null;
  comment: string | null;
}

/** `PUT`/`DELETE …/follow` (DG-262): whether the caller now follows, and the new count. */
export interface ProjectFollow {
  following: boolean;
  followerCount: number;
}

/** RS-23 §4 `ProjectResolved`. */
export interface ProjectResolved {
  /** The published listing's item for a reader of the publication alone. */
  document: ManagedDocument | PublishedDocumentItem;
  /** Null for a reader of the publication alone. */
  etag: string | null;
  revisionId: string;
  publicationId: string | null;
  project: ResolvedProject;
  /** Open applications: the owner and co-owners see them, everyone else gets `[]`. */
  applications: { open: Application[] };
  following: boolean;
  followerCount: number;
  diagnostics: Diagnostic[];
}

/** `POST /api/v1/projects` (201): the new project folder and its project file. */
export interface CreatedProject {
  folder: ManagedFolder;
  document: ManagedDocument;
}

const TEXT = { max: 2_000, pattern: PLAIN_TEXT };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function optional<T>(
  v: Record<string, unknown>,
  key: string,
  where: string,
  read: (value: unknown, where: string) => T,
): T | null {
  return key in v ? nullable(v[key], `${where}.${key}`, read) : null;
}

function list<T>(
  v: Record<string, unknown>,
  key: string,
  where: string,
  max: number,
  read: (value: unknown, where: string) => T,
): T[] {
  return key in v ? array(v[key], `${where}.${key}`, max, read) : [];
}

function text(value: unknown, where: string): string {
  return string(value, where, TEXT);
}

function id(value: unknown, where: string): string {
  return uuid(value, where, 36);
}

export function parseProfileAsset(
  value: unknown,
  where = "ProductAsset",
): ProfileAsset {
  const v = shape(
    value,
    where,
    ["documentId", "kind", "title", "status", "publicationId"],
    ["headRevisionId"],
  );
  return assetFields(v, where);
}

function assetFields(v: Record<string, unknown>, where: string): ProfileAsset {
  return {
    documentId: id(v.documentId, `${where}.documentId`),
    kind: oneOf(v.kind, `${where}.kind`, DOCUMENT_KINDS),
    title: nullable(v.title, `${where}.title`, text),
    status: oneOf(v.status, `${where}.status`, ASSET_STATUSES),
    publicationId: nullable(v.publicationId, `${where}.publicationId`, id),
    headRevisionId: headRevisionOf(v.headRevisionId, where),
  };
}

/** DG-338: an asset's `headRevisionId`, null when the server does not send one. */
export function headRevisionOf(value: unknown, where: string): string | null {
  return value === undefined
    ? null
    : nullable(value, `${where}.headRevisionId`, id);
}

export function parseProfilePicture(
  value: unknown,
  where = "ProductPicture",
): ProfilePicture {
  const v = shape(
    value,
    where,
    [
      "documentId",
      "kind",
      "title",
      "status",
      "publicationId",
      "caption",
      "alt",
      "credit",
    ],
    ["headRevisionId"],
  );
  return {
    ...assetFields(v, where),
    caption: nullable(v.caption, `${where}.caption`, text),
    alt: nullable(v.alt, `${where}.alt`, text),
    credit: nullable(v.credit, `${where}.credit`, text),
  };
}

function parseProductChip(value: unknown, where: string): ProjectProductChip {
  const v = shape(
    value,
    where,
    ["documentId", "name", "iconDocumentId", "catalog"],
    ["icon"],
  );
  return {
    documentId: id(v.documentId, `${where}.documentId`),
    name: string(v.name, `${where}.name`, {
      min: 1,
      max: 200,
      pattern: PLAIN_TEXT,
    }),
    iconDocumentId: nullable(v.iconDocumentId, `${where}.iconDocumentId`, id),
    catalog: nullable(v.catalog, `${where}.catalog`, (x, w) =>
      string(x, w, { min: 1, max: 512 }),
    ),
    // Only when named, so a card's chip reads back exactly as sent.
    ...(v.icon === undefined
      ? {}
      : { icon: optional(v, "icon", where, parseProfileAsset) }),
  };
}

/** DG-319: a project's tags are its folder's: free text (tag-text.mjs), 1 to 40 characters. */
function tag(value: unknown, where: string): string {
  return string(value, where, { min: 1, max: 40, pattern: TAG_TEXT });
}

export function parseProjectCard(
  value: unknown,
  where = "ProjectCard",
): ProjectCard {
  const v = shape(value, where, [
    "folderId",
    "documentId",
    "name",
    "slug",
    "type",
    "stage",
    "summary",
    "iconDocumentId",
    "coverDocumentId",
    "owner",
    "contributorCount",
    "followerCount",
    "tags",
    "products",
    "lastRelease",
    "lastActivityAt",
    "draft",
    "publicationId",
    "etag",
    "permissions",
    "following",
  ]);
  return {
    folderId: id(v.folderId, `${where}.folderId`),
    documentId: id(v.documentId, `${where}.documentId`),
    name: string(v.name, `${where}.name`, {
      min: 1,
      max: 200,
      pattern: PLAIN_TEXT,
    }),
    slug: string(v.slug, `${where}.slug`, { pattern: PROJECT_SLUG }),
    type: oneOf(v.type, `${where}.type`, PROJECT_TYPES),
    stage: oneOf(v.stage, `${where}.stage`, PROJECT_STAGES),
    summary: nullable(v.summary, `${where}.summary`, (s, w) =>
      string(s, w, { max: 280, pattern: PLAIN_TEXT }),
    ),
    iconDocumentId: nullable(v.iconDocumentId, `${where}.iconDocumentId`, id),
    coverDocumentId: nullable(
      v.coverDocumentId,
      `${where}.coverDocumentId`,
      id,
    ),
    owner: nullable(v.owner, `${where}.owner`, parseSubjectDisplay),
    contributorCount: integer(
      v.contributorCount,
      `${where}.contributorCount`,
      0,
      1_000_000,
    ),
    followerCount: integer(
      v.followerCount,
      `${where}.followerCount`,
      0,
      1_000_000_000,
    ),
    tags: array(v.tags, `${where}.tags`, 32, tag),
    products: array(v.products, `${where}.products`, 32, parseProductChip),
    lastRelease: nullable(v.lastRelease, `${where}.lastRelease`, (r, w) => {
      const x = shape(r, w, ["version", "date"]);
      return {
        version: string(x.version, `${w}.version`, {
          min: 1,
          max: 64,
          pattern: PLAIN_TEXT,
        }),
        date: string(x.date, `${w}.date`, { min: 1, max: 64 }),
      };
    }),
    lastActivityAt: dateTime(v.lastActivityAt, `${where}.lastActivityAt`, 64),
    draft: boolean(v.draft, `${where}.draft`),
    publicationId: nullable(v.publicationId, `${where}.publicationId`, id),
    etag: nullable(v.etag, `${where}.etag`, etagValue),
    permissions: (() => {
      const w = `${where}.permissions`;
      const p = shape(v.permissions, w, ["setStage"]);
      return { setStage: boolean(p.setStage, `${w}.setStage`) };
    })(),
    following: nullable(v.following, `${where}.following`, boolean),
  };
}

/** `GET /api/v1/projects`: a page of cards, the cursor as the document list's. */
export const parseProjectPage = pageOf(
  "ProjectPage",
  parseProjectCard,
  1000,
  0,
);

function parseContributor(value: unknown, where: string): ResolvedContributor {
  const v = shape(value, where, ["id", "displayName", "since"]);
  return {
    ...parseSubjectDisplay({ id: v.id, displayName: v.displayName }, where),
    since: string(v.since, `${where}.since`, { pattern: DATE }),
  };
}

function parseLink(value: unknown, where: string): ResolvedLink {
  const v = shape(value, where, ["label", "url"], ["kind"]);
  return {
    label: string(v.label, `${where}.label`, {
      min: 1,
      max: 80,
      pattern: PLAIN_TEXT,
    }),
    url: string(v.url, `${where}.url`, {
      min: 1,
      max: 2_000,
      pattern: /^https:\/\//i,
    }),
    kind:
      "kind" in v ? oneOf(v.kind, `${where}.kind`, PROJECT_LINK_KINDS) : null,
  };
}

function attributeValue(value: unknown, where: string): AttributeValue {
  const one = (x: unknown, w: string): string | number | boolean => {
    if (typeof x === "string") return text(x, w);
    if (typeof x === "boolean") return x;
    if (typeof x === "number" && Number.isFinite(x)) return x;
    return fail(w);
  };
  return Array.isArray(value)
    ? array(value, where, 64, one)
    : one(value, where);
}

function parseResolvedProject(value: unknown, where: string): ResolvedProject {
  const v = shape(
    value,
    where,
    ["name", "slug", "type", "stage"],
    [
      "summary",
      "archivedReason",
      "image",
      "about",
      "releases",
      "gallery",
      "owner",
      "contributors",
      "products",
      "related",
      "links",
      "tags",
      "attributes",
    ],
  );
  const attributes: [string, AttributeValue][] = [];
  const attrs = optional(v, "attributes", where, (a, w) => {
    if (typeof a !== "object" || a === null || Array.isArray(a)) fail(w);
    return a as Record<string, unknown>;
  });
  if (attrs)
    for (const [key, raw] of Object.entries(attrs))
      attributes.push([key, attributeValue(raw, `${where}.attributes.${key}`)]);
  return {
    name: string(v.name, `${where}.name`, {
      min: 1,
      max: 200,
      pattern: PLAIN_TEXT,
    }),
    slug: string(v.slug, `${where}.slug`, { pattern: PROJECT_SLUG }),
    type: oneOf(v.type, `${where}.type`, PROJECT_TYPES),
    stage: oneOf(v.stage, `${where}.stage`, PROJECT_STAGES),
    summary: optional(v, "summary", where, text),
    archivedReason: optional(v, "archivedReason", where, text),
    image: optional(v, "image", where, parseProfilePicture),
    about: optional(v, "about", where, parseProfileAsset),
    releases: optional(v, "releases", where, parseProfileAsset),
    gallery: list(v, "gallery", where, 64, parseProfilePicture),
    owner: optional(v, "owner", where, parseSubjectDisplay),
    contributors: list(v, "contributors", where, 256, parseContributor),
    products: list(v, "products", where, 32, parseProductChip),
    related: list(v, "related", where, 64, parseProfileAsset),
    links: list(v, "links", where, 32, parseLink),
    tags: list(v, "tags", where, 32, tag),
    attributes,
  };
}

export function parseProjectResolved(
  value: unknown,
  where = "ProjectResolved",
): ProjectResolved {
  const v = shape(value, where, [
    "document",
    "etag",
    "revisionId",
    "publicationId",
    "project",
    "applications",
    "following",
    "followerCount",
    "diagnostics",
  ]);
  const apps = shape(v.applications, `${where}.applications`, ["open"]);
  return {
    document:
      v.document &&
      typeof v.document === "object" &&
      "publicationNumber" in v.document
        ? parsePublishedDocumentItem(v.document, `${where}.document`)
        : parseDocument(v.document, `${where}.document`),
    etag: nullable(v.etag, `${where}.etag`, etagValue),
    revisionId: id(v.revisionId, `${where}.revisionId`),
    publicationId: nullable(v.publicationId, `${where}.publicationId`, id),
    project: parseResolvedProject(v.project, `${where}.project`),
    applications: {
      open: array(
        apps.open,
        `${where}.applications.open`,
        1000,
        parseApplication,
      ),
    },
    following: boolean(v.following, `${where}.following`),
    followerCount: integer(
      v.followerCount,
      `${where}.followerCount`,
      0,
      1_000_000_000,
    ),
    diagnostics: array(
      v.diagnostics,
      `${where}.diagnostics`,
      1000,
      parseDiagnostic,
    ),
  };
}

function noteText(value: unknown, where: string): string {
  return string(value, where, {
    max: APPLICATION_NOTE_MAX,
    pattern: PLAIN_TEXT,
  });
}

/** RS-23 §4 `Application`. */
export function parseApplication(
  value: unknown,
  where = "Application",
): Application {
  const v = shape(value, where, [
    "id",
    "projectDocumentId",
    "applicant",
    "note",
    "createdAt",
    "status",
    "decidedBy",
    "decidedAt",
    "comment",
  ]);
  return {
    id: id(v.id, `${where}.id`),
    projectDocumentId: id(v.projectDocumentId, `${where}.projectDocumentId`),
    applicant: parseSubjectDisplay(v.applicant, `${where}.applicant`),
    note: noteText(v.note, `${where}.note`),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    status: oneOf(v.status, `${where}.status`, APPLICATION_STATUSES),
    decidedBy: nullable(v.decidedBy, `${where}.decidedBy`, parseSubjectDisplay),
    decidedAt: nullable(v.decidedAt, `${where}.decidedAt`, (x, w) =>
      dateTime(x, w, 64),
    ),
    comment: nullable(v.comment, `${where}.comment`, noteText),
  };
}

/** `GET …/applications`: a page of applications, the cursor as the document list's. */
export const parseApplicationPage = pageOf(
  "ApplicationPage",
  parseApplication,
  1000,
  0,
);

/** `PUT`/`DELETE …/follow`. */
export function parseProjectFollow(
  value: unknown,
  where = "ProjectFollow",
): ProjectFollow {
  const v = shape(value, where, ["following", "followerCount"]);
  return {
    following: boolean(v.following, `${where}.following`),
    followerCount: integer(
      v.followerCount,
      `${where}.followerCount`,
      0,
      1_000_000_000,
    ),
  };
}

export function parseCreatedProject(
  value: unknown,
  where = "CreatedProject",
): CreatedProject {
  const v = shape(value, where, ["folder", "document"]);
  return {
    folder: parseFolder(v.folder, `${where}.folder`),
    document: parseDocument(v.document, `${where}.document`),
  };
}
