/**
 * DG-181 "Publish folder to Public…" as the browser sees it: parsers, words and the pure rules
 * the dialog and the review page share.
 *
 * A person publishes a folder of their own Personal area to Public as a copy (owner decisions
 * 2026-10-19): the Personal folder stays the draft. The preview
 * (`POST /api/v1/folders/{id}/publish-preview`) says what publishing would create, update or
 * keep, which earlier Public copies stay although their document left the folder, every blocker,
 * and whether the caller publishes at once (`mode: "direct"`: an administrator, or an owner of
 * the destination or of the existing Public copy) or sends a request an approver decides
 * (`"request"`). Publishing is all or nothing: one blocker refuses all of it.
 *
 * Parsers are strict like the other managed parsers (`guards.ts`): a missing, extra or wrongly
 * typed member throws `ManagedResponseError`, which the client reports as an unexpected
 * response.
 */
import {
  array,
  type BrandRefusal,
  boolean,
  dateTime,
  integer,
  nullable,
  oneOf,
  parseBrandRefusal,
  PLAIN_TEXT,
  shape,
  string,
  uuid,
} from "./guards";

export const FOLDER_PUBLICATION_MODES = ["direct", "request"] as const;
/**
 * Who may see a published folder (owner request 2026-11-06): everyone who
 * sees the Public folder above, or only chosen people (a hidden Public
 * folder its owners and administrators also see).
 */
export const FOLDER_PUBLICATION_ACCESS = ["everyone", "people"] as const;
export type FolderPublicationAccess =
  (typeof FOLDER_PUBLICATION_ACCESS)[number];
/** `components.schemas.FolderPublicationPerson`. */
export interface FolderPublicationPerson {
  subjectId: string;
  objectId: string;
  displayName: string;
}
export type FolderPublicationMode = (typeof FOLDER_PUBLICATION_MODES)[number];

export const FOLDER_PUBLICATION_STATUSES = [
  "submitted",
  "publishing",
  "approved",
  "rejected",
  "withdrawn",
  "stopped",
] as const;
export type FolderPublicationStatus =
  (typeof FOLDER_PUBLICATION_STATUSES)[number];

export const FOLDER_ITEM_ACTIONS = ["create", "update", "unchanged"] as const;
export type FolderItemAction = (typeof FOLDER_ITEM_ACTIONS)[number];

export const FOLDER_ACTIONS = ["create", "existing"] as const;
export type FolderAction = (typeof FOLDER_ACTIONS)[number];

export const FOLDER_PUBLICATION_BLOCKERS = [
  "open-request",
  "publishing",
  "public-folder-missing",
  "too-many-folders",
  "too-many-documents",
  "too-deep",
  "folder-moved",
  "not-owner",
  "private-copy",
  "draft-errors",
  "refused-kind",
  "open-proposal",
  "published-elsewhere",
  "copy-deleted",
  "copy-moved",
  "title-too-long",
  "holds-tables",
  "off-brand-public",
  "folder-design-system-public",
  "reference-cycle",
  "stale-reference",
  "unpublished-reference",
  "uses-left-out",
  "too-many-references",
  "too-many-blockers",
  "nothing-to-publish",
] as const;
export type FolderPublicationBlockerCode =
  (typeof FOLDER_PUBLICATION_BLOCKERS)[number];

/** `components.schemas.FolderPublicationBlocker`. */
export interface FolderPublicationBlocker {
  code: FolderPublicationBlockerCode;
  documentId?: string;
  folderId?: string;
  title?: string;
  reference?: string;
  /** `draft-errors`: how many errors the draft's current revision has. */
  count?: number;
  /** `uses-left-out`: the title of the left-out document it uses. */
  uses?: string;
  /** The folder of the left-out document, for the tree. */
  sourceFolderId?: string | null;
  /** True when the left-out document's earlier Public copy stays as it was. */
  kept?: boolean;
  /**
   * `holds-tables`: true when a chart that has or reads a table keeps it out, whose rows nothing
   * publishes yet. Absent when it can go on its own, and from a server that does not say.
   */
  reads?: boolean;
  /** `off-brand-public` and `folder-design-system-public` only. */
  brandRefusal?: BrandRefusal;
}

export interface FolderPublicationPreviewFolder {
  sourceFolderId: string;
  /** The folder above it in the source, `null` for the published folder. */
  sourceParentId: string | null;
  name: string;
  depth: number;
  action: FolderAction;
  publicFolderId: string | null;
}

export interface FolderPublicationPreviewItem {
  sourceDocumentId: string;
  /** The source folder holding it; `null` for a part that goes along from outside. */
  sourceFolderId: string | null;
  title: string;
  kind: string;
  action: FolderItemAction;
  publicDocumentId: string | null;
  /**
   * A story's unfinished slides, one sentence each (owner ruling 2026-11-09): it may be sent,
   * and its approval is refused by name. Absent when there is none.
   */
  unfinished?: string[];
}

/** `components.schemas.FolderPublicationPreview`. */
export interface FolderPublicationPreview {
  sourceFolderId: string;
  destinationFolderId: string;
  publicFolderId: string | null;
  republish: boolean;
  mode: FolderPublicationMode;
  /** Who sees the existing Public copy (a republication keeps it). */
  access: FolderPublicationAccess;
  people: FolderPublicationPerson[];
  /** Whether this publication may choose people (not Products/Projects). */
  accessChoice: boolean;
  folders: FolderPublicationPreviewFolder[];
  items: FolderPublicationPreviewItem[];
  removed: { documentId: string; title: string }[];
  blockers: FolderPublicationBlocker[];
}

/** `components.schemas.FolderPublication`: one publication and its snapshot. */
export interface FolderPublication {
  id: string;
  mode: FolderPublicationMode;
  status: FolderPublicationStatus;
  access: FolderPublicationAccess;
  people: FolderPublicationPerson[];
  requesterId: string;
  sourceFolderId: string;
  destinationFolderId: string;
  publicFolderId: string;
  summary: string;
  createdAt: string;
  decisionActorId: string | null;
  decisionAt: string | null;
  decisionComment: string | null;
  /** DG-341: how far the batches are (`components.schemas.FolderPublication.progress`). */
  progress: FolderPublicationProgress;
  folders: {
    sourceFolderId: string;
    publicFolderId: string;
    name: string;
    depth: number;
    action: FolderAction;
  }[];
  items: {
    position: number;
    sourceDocumentId: string;
    publicDocumentId: string;
    title: string;
    kind: string;
    action: FolderItemAction;
  }[];
}

/** DG-341: a folder publication's batch progress. */
export interface FolderPublicationProgress {
  folders: number;
  foldersDone: number;
  documents: number;
  documentsDone: number;
  batches: number;
  failure: {
    code: (typeof FOLDER_BATCH_FAILURES)[number];
    position: number | null;
    documentId: string | null;
    title: string | null;
    at: string;
  } | null;
  stoppedActorId: string | null;
  stoppedAt: string | null;
}
export const FOLDER_BATCH_FAILURES = [
  "conflict",
  "locked",
  "project-slug-taken",
  "capacity-exceeded",
] as const;

/** One entry of `components.schemas.FolderPublicationList`. */
export interface FolderPublicationSummary {
  id: string;
  mode: FolderPublicationMode;
  status: FolderPublicationStatus;
  requesterId: string;
  sourceFolderId: string;
  destinationFolderId: string;
  publicFolderId: string;
  name: string;
  summary: string;
  itemCount: number;
  createdAt: string;
  decisionAt: string | null;
}

/** `components.schemas.FolderPublicationItemSnapshot`: the exact text one item publishes. */
export interface FolderPublicationItemSnapshot {
  folderPublicationId: string;
  position: number;
  sourceDocumentId: string;
  publicDocumentId: string;
  title: string;
  kind: string;
  action: FolderItemAction;
  contentHash: string;
  text: string;
}

const CONTENT_HASH = /^sha256:[a-f0-9]{64}$/;
const summaryText = (value: unknown, where: string) =>
  string(value, where, { max: 4000, pattern: PLAIN_TEXT });
const title = (value: unknown, where: string) =>
  string(value, where, { min: 1, max: 512 });
const kind = (value: unknown, where: string) =>
  string(value, where, { min: 1, max: 64 });
const folderName = (value: unknown, where: string) =>
  string(value, where, { min: 1, max: 255 });

function parsePerson(value: unknown, where: string): FolderPublicationPerson {
  const v = shape(value, where, ["subjectId", "objectId", "displayName"]);
  return {
    subjectId: uuid(v.subjectId, `${where}.subjectId`),
    objectId: string(v.objectId, `${where}.objectId`, { min: 1, max: 4096 }),
    displayName: string(v.displayName, `${where}.displayName`, { max: 512 }),
  };
}

function parseBlocker(value: unknown, where: string): FolderPublicationBlocker {
  const v = shape(
    value,
    where,
    ["code"],
    [
      "documentId",
      "folderId",
      "title",
      "reference",
      "count",
      "uses",
      "sourceFolderId",
      "kept",
      "reads",
      "brandRefusal",
    ],
  );
  const code = oneOf(v.code, `${where}.code`, FOLDER_PUBLICATION_BLOCKERS);
  return {
    code,
    ...("documentId" in v
      ? { documentId: uuid(v.documentId, `${where}.documentId`) }
      : {}),
    ...("folderId" in v
      ? { folderId: uuid(v.folderId, `${where}.folderId`) }
      : {}),
    ...("title" in v
      ? { title: string(v.title, `${where}.title`, { max: 512 }) }
      : {}),
    ...("reference" in v
      ? { reference: string(v.reference, `${where}.reference`) }
      : {}),
    ...("count" in v
      ? { count: integer(v.count, `${where}.count`, 0, 100000) }
      : {}),
    ...("uses" in v
      ? { uses: string(v.uses, `${where}.uses`, { max: 512 }) }
      : {}),
    ...("sourceFolderId" in v
      ? {
          sourceFolderId: nullable(
            v.sourceFolderId,
            `${where}.sourceFolderId`,
            uuid,
          ),
        }
      : {}),
    ...("kept" in v ? { kept: boolean(v.kept, `${where}.kept`) } : {}),
    ...("reads" in v ? { reads: boolean(v.reads, `${where}.reads`) } : {}),
    ...("brandRefusal" in v
      ? {
          brandRefusal: parseBrandRefusal(
            v.brandRefusal,
            `${where}.brandRefusal`,
            code,
          ),
        }
      : {}),
  };
}

export function parseFolderPublicationPreview(
  value: unknown,
  where = "FolderPublicationPreview",
): FolderPublicationPreview {
  const v = shape(value, where, [
    "sourceFolderId",
    "destinationFolderId",
    "publicFolderId",
    "republish",
    "mode",
    "access",
    "people",
    "accessChoice",
    "folders",
    "items",
    "removed",
    "blockers",
  ]);
  return {
    sourceFolderId: uuid(v.sourceFolderId, `${where}.sourceFolderId`),
    destinationFolderId: uuid(
      v.destinationFolderId,
      `${where}.destinationFolderId`,
    ),
    publicFolderId: nullable(v.publicFolderId, `${where}.publicFolderId`, uuid),
    republish: boolean(v.republish, `${where}.republish`),
    mode: oneOf(v.mode, `${where}.mode`, FOLDER_PUBLICATION_MODES),
    access: oneOf(v.access, `${where}.access`, FOLDER_PUBLICATION_ACCESS),
    people: array(v.people, `${where}.people`, 50, parsePerson),
    accessChoice: boolean(v.accessChoice, `${where}.accessChoice`),
    folders: array(v.folders, `${where}.folders`, 250, (f, w) => {
      const x = shape(f, w, [
        "sourceFolderId",
        "sourceParentId",
        "name",
        "depth",
        "action",
        "publicFolderId",
      ]);
      return {
        sourceFolderId: uuid(x.sourceFolderId, `${w}.sourceFolderId`),
        sourceParentId: nullable(x.sourceParentId, `${w}.sourceParentId`, uuid),
        name: folderName(x.name, `${w}.name`),
        depth: integer(x.depth, `${w}.depth`, 0, 24),
        action: oneOf(x.action, `${w}.action`, FOLDER_ACTIONS),
        publicFolderId: nullable(x.publicFolderId, `${w}.publicFolderId`, uuid),
      };
    }),
    items: array(v.items, `${where}.items`, 1000, (i, w) => {
      const x = shape(
        i,
        w,
        [
          "sourceDocumentId",
          "sourceFolderId",
          "title",
          "kind",
          "action",
          "publicDocumentId",
        ],
        ["unfinished"],
      );
      return {
        sourceDocumentId: uuid(x.sourceDocumentId, `${w}.sourceDocumentId`),
        sourceFolderId: nullable(x.sourceFolderId, `${w}.sourceFolderId`, uuid),
        title: title(x.title, `${w}.title`),
        kind: kind(x.kind, `${w}.kind`),
        action: oneOf(x.action, `${w}.action`, FOLDER_ITEM_ACTIONS),
        publicDocumentId: nullable(
          x.publicDocumentId,
          `${w}.publicDocumentId`,
          uuid,
        ),
        ...(x.unfinished === undefined
          ? {}
          : {
              unfinished: array(x.unfinished, `${w}.unfinished`, 512, (u, at) =>
                string(u, at, { min: 1, max: 4096 }),
              ),
            }),
      };
    }),
    removed: array(v.removed, `${where}.removed`, 100, (r, w) => {
      const x = shape(r, w, ["documentId", "title"]);
      return {
        documentId: uuid(x.documentId, `${w}.documentId`),
        title: title(x.title, `${w}.title`),
      };
    }),
    blockers: array(v.blockers, `${where}.blockers`, 400, parseBlocker),
  };
}

export function parseFolderPublication(
  value: unknown,
  where = "FolderPublication",
): FolderPublication {
  const v = shape(value, where, [
    "id",
    "mode",
    "status",
    "requesterId",
    "sourceFolderId",
    "destinationFolderId",
    "publicFolderId",
    "summary",
    "createdAt",
    "decisionActorId",
    "decisionAt",
    "decisionComment",
    "progress",
    "folders",
    "items",
    "access",
    "people",
  ]);
  return {
    id: uuid(v.id, `${where}.id`),
    mode: oneOf(v.mode, `${where}.mode`, FOLDER_PUBLICATION_MODES),
    status: oneOf(v.status, `${where}.status`, FOLDER_PUBLICATION_STATUSES),
    access: oneOf(v.access, `${where}.access`, FOLDER_PUBLICATION_ACCESS),
    people: array(v.people, `${where}.people`, 50, parsePerson),
    requesterId: uuid(v.requesterId, `${where}.requesterId`),
    sourceFolderId: uuid(v.sourceFolderId, `${where}.sourceFolderId`),
    destinationFolderId: uuid(
      v.destinationFolderId,
      `${where}.destinationFolderId`,
    ),
    publicFolderId: uuid(v.publicFolderId, `${where}.publicFolderId`),
    summary: summaryText(v.summary, `${where}.summary`),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`),
    decisionActorId: nullable(
      v.decisionActorId,
      `${where}.decisionActorId`,
      uuid,
    ),
    decisionAt: nullable(v.decisionAt, `${where}.decisionAt`, dateTime),
    decisionComment: nullable(
      v.decisionComment,
      `${where}.decisionComment`,
      summaryText,
    ),
    progress: parseProgress(v.progress, `${where}.progress`),
    folders: array(v.folders, `${where}.folders`, 250, (f, w) => {
      const x = shape(f, w, [
        "sourceFolderId",
        "publicFolderId",
        "name",
        "depth",
        "action",
      ]);
      return {
        sourceFolderId: uuid(x.sourceFolderId, `${w}.sourceFolderId`),
        publicFolderId: uuid(x.publicFolderId, `${w}.publicFolderId`),
        name: folderName(x.name, `${w}.name`),
        depth: integer(x.depth, `${w}.depth`, 0, 24),
        action: oneOf(x.action, `${w}.action`, FOLDER_ACTIONS),
      };
    }),
    items: array(v.items, `${where}.items`, 1000, (i, w) => {
      const x = shape(i, w, [
        "position",
        "sourceDocumentId",
        "publicDocumentId",
        "title",
        "kind",
        "action",
      ]);
      return {
        position: integer(x.position, `${w}.position`, 0, 999),
        sourceDocumentId: uuid(x.sourceDocumentId, `${w}.sourceDocumentId`),
        publicDocumentId: uuid(x.publicDocumentId, `${w}.publicDocumentId`),
        title: title(x.title, `${w}.title`),
        kind: kind(x.kind, `${w}.kind`),
        action: oneOf(x.action, `${w}.action`, FOLDER_ITEM_ACTIONS),
      };
    }),
  };
}

function parseProgress(
  value: unknown,
  where: string,
): FolderPublicationProgress {
  const v = shape(value, where, [
    "folders",
    "foldersDone",
    "documents",
    "documentsDone",
    "batches",
    "failure",
    "stoppedActorId",
    "stoppedAt",
  ]);
  return {
    folders: integer(v.folders, `${where}.folders`, 0, 250),
    foldersDone: integer(v.foldersDone, `${where}.foldersDone`, 0, 250),
    documents: integer(v.documents, `${where}.documents`, 0, 1000),
    documentsDone: integer(v.documentsDone, `${where}.documentsDone`, 0, 1000),
    batches: integer(v.batches, `${where}.batches`, 0, 100000),
    failure: nullable(v.failure, `${where}.failure`, (f, w) => {
      const x = shape(f, w, ["code", "position", "documentId", "title", "at"]);
      return {
        code: oneOf(x.code, `${w}.code`, FOLDER_BATCH_FAILURES),
        position: nullable(x.position, `${w}.position`, (n, ww) =>
          integer(n, ww, 0, 999),
        ),
        documentId: nullable(x.documentId, `${w}.documentId`, uuid),
        title: nullable(x.title, `${w}.title`, title),
        at: dateTime(x.at, `${w}.at`),
      };
    }),
    stoppedActorId: nullable(v.stoppedActorId, `${where}.stoppedActorId`, uuid),
    stoppedAt: nullable(v.stoppedAt, `${where}.stoppedAt`, dateTime),
  };
}

export function parseFolderPublicationList(
  value: unknown,
  where = "FolderPublicationList",
): FolderPublicationSummary[] {
  const v = shape(value, where, ["items"]);
  return array(v.items, `${where}.items`, 50, (i, w) => {
    const x = shape(i, w, [
      "id",
      "mode",
      "status",
      "requesterId",
      "sourceFolderId",
      "destinationFolderId",
      "publicFolderId",
      "name",
      "summary",
      "itemCount",
      "createdAt",
      "decisionAt",
    ]);
    return {
      id: uuid(x.id, `${w}.id`),
      mode: oneOf(x.mode, `${w}.mode`, FOLDER_PUBLICATION_MODES),
      status: oneOf(x.status, `${w}.status`, FOLDER_PUBLICATION_STATUSES),
      requesterId: uuid(x.requesterId, `${w}.requesterId`),
      sourceFolderId: uuid(x.sourceFolderId, `${w}.sourceFolderId`),
      destinationFolderId: uuid(
        x.destinationFolderId,
        `${w}.destinationFolderId`,
      ),
      publicFolderId: uuid(x.publicFolderId, `${w}.publicFolderId`),
      name: folderName(x.name, `${w}.name`),
      summary: summaryText(x.summary, `${w}.summary`),
      itemCount: integer(x.itemCount, `${w}.itemCount`, 0, 1000),
      createdAt: dateTime(x.createdAt, `${w}.createdAt`),
      decisionAt: nullable(x.decisionAt, `${w}.decisionAt`, dateTime),
    };
  });
}

export function parseFolderPublicationItemSnapshot(
  value: unknown,
  where = "FolderPublicationItemSnapshot",
): FolderPublicationItemSnapshot {
  const v = shape(value, where, [
    "folderPublicationId",
    "position",
    "sourceDocumentId",
    "publicDocumentId",
    "title",
    "kind",
    "action",
    "contentHash",
    "text",
  ]);
  return {
    folderPublicationId: uuid(
      v.folderPublicationId,
      `${where}.folderPublicationId`,
    ),
    position: integer(v.position, `${where}.position`, 0, 999),
    sourceDocumentId: uuid(v.sourceDocumentId, `${where}.sourceDocumentId`),
    publicDocumentId: uuid(v.publicDocumentId, `${where}.publicDocumentId`),
    title: title(v.title, `${where}.title`),
    kind: kind(v.kind, `${where}.kind`),
    action: oneOf(v.action, `${where}.action`, FOLDER_ITEM_ACTIONS),
    contentHash: string(v.contentHash, `${where}.contentHash`, {
      max: 71,
      pattern: CONTENT_HASH,
    }),
    text: string(v.text, `${where}.text`, { max: 2_000_000 }),
  };
}

// ── Words ──────────────────────────────────────────────────────────────────────────────

const quoted = (name: string) => `“${name}”`;

/**
 * Text from a file or a design system, inside a sentence: one line, in its own order, not long,
 * without invisible characters (the two joiners stay: scripts and emoji need them). Empty when
 * nothing of it can be seen.
 */
const inSentence = (value: string, max: number) => {
  const line = value
    .replace(/(?:(?![\u200c\u200d])[\p{Cc}\p{Cf}\s])+/gu, " ")
    .trim();
  if (!/[^\s\u200c\u200d]/u.test(line)) return "";
  const letters = [...line];
  return letters.length > max ? `${letters.slice(0, max - 1).join("")}…` : line;
};

/** A title, reference or used file's name in a sentence, or null when there is none to show. */
const shown = (value: string | null | undefined) =>
  inSentence(value ?? "", 120) || null;
const shownQuoted = (value: string | null | undefined) => {
  const text = shown(value);
  return text ? quoted(text) : null;
};

export const FOLDER_PUBLISH_LABELS = {
  menu: "Publish folder to Public…",
  title: (name: string) => `Publish ${quoted(name)} to Public`,
  // The dialog's title by what is published (owner request 2026-11-06).
  titleFolder: "Publish folder to Public",
  titleAgain: "Publish folder again",
  titleProduct: "Publish product to Public",
  titleProject: "Publish project to Public",
  contents: (documents: number, folders: number) =>
    `${documents === 1 ? "1 document" : `${documents} documents`}${
      folders > 0
        ? ` in ${folders === 1 ? "1 folder" : `${folders} folders`}`
        : ""
    }`,
  productContents: (documents: number) =>
    `Product page and ${documents === 1 ? "1 document" : `${documents} documents`}`,
  publishedOn: (when: string, changed: number) =>
    `Published ${when}. ${changed === 0 ? "Nothing" : changed === 1 ? "1 document" : `${changed} documents`} changed since.`,
  description:
    "A copy goes to Public. Your Personal folder stays your draft; publish it again to update the copy.",
  // Where in Public.
  where: "Where in Public",
  sections: "Public section",
  destinations: "Public folder",
  goesTo: "Goes to",
  staysAt: "Stays at",
  chooseSubfolder: "Choose a subfolder…",
  hideSubfolders: "Hide subfolders",
  onlyProducts: "A product's folder always goes to Public / Products.",
  onlyProjects: "A project's folder always goes to Public / Projects.",
  sectionTaken: "Only another kind of folder goes here.",
  loading: "Loading Public folders…",
  none: "There is no Public folder to publish into yet.",
  failed: "The Public folders could not be loaded. Close this and try again.",
  republish:
    "This folder was published before: publishing again updates its Public copy where it is.",
  // Who can see it.
  who: "Who can see it",
  whoTitle: "Who can see it in Public?",
  whoHint: "You can change this later in the folder's Access.",
  everyone: "Everyone signed in",
  everyoneHint: "Anyone who signs in to Atlas can find and open it.",
  people: "Only people I choose",
  peopleHint:
    "It stays hidden in Public. Only the people you add and the owners can see it.",
  peopleSee: (n: number) =>
    `${n === 1 ? "1 person" : `${n} people`} and the owners will see it.`,
  peopleShort: (n: number) =>
    `${n === 1 ? "1 person" : `${n} people`} and the owners`,
  everyoneSees: "Everyone signed in will see it.",
  locked: "Products and projects are always visible to everyone.",
  kept: "Publishing again keeps who can see the Public copy.",
  later: "Documents you publish into this folder later get the same audience.",
  findPerson: "Add a colleague by name",
  searchHint: "Type at least 2 characters of their name.",
  searching: "Searching…",
  noMatch: (query: string) => `Nobody called ${quoted(query)}.`,
  searchUnavailable:
    "Searching by name is not available on this server, so only everyone can be chosen.",
  chosen: "Chosen people",
  chosenCount: (n: number) => `${n === 1 ? "1 person" : `${n} people`} chosen`,
  noneChosen: "Add at least one colleague, or choose everyone.",
  tooMany: "At most 50 people can be chosen.",
  add: (name: string) => `Add ${name}`,
  addButton: "Add",
  addedBadge: "Added",
  removePerson: (name: string) => `Remove ${name}`,
  always: "Can always see it",
  you: "You",
  youNamed: (name: string) => `You (${name})`,
  coOwnerOf: (folder: string) => `Co-owner, owns ${folder}`,
  owner: "Owner",
  ownersOf: (path: string) => `Owners of ${path}`,
  coOwners: "Co-owners",
  administrators: "Administrators",
  // The note.
  note: "Note for the reviewer",
  notePlaceholder: "What is it, and who is it for?",
  // What gets published.
  previewLabel: "What gets published",
  checking: "Checking…",
  newFolders: (n: number) => (n === 1 ? "new folder" : "new folders"),
  newItems: "new",
  changedItems: "changed",
  unchangedItems: "unchanged",
  removedItems: "left in Public",
  toFix: "to fix",
  folders: "New folders in Public",
  create: "New in Public",
  update: "Updated in Public",
  unchanged: "Unchanged",
  removed: "Stay in Public, although no longer in this folder",
  removedDetail: "No longer in this folder; its Public copy stays.",
  tagNew: "New",
  tagUpdated: "Updated",
  tagUnchanged: "Unchanged",
  tagKept: "Stays",
  blockersTitle: (n: number) =>
    `Fix ${n === 1 ? "1 problem" : `${n} problems`} before you send`,
  blockersFooter: (n: number) =>
    `Fix the ${n === 1 ? "problem" : `${n} problems`} above to send.`,
  blockersHint: "Publishing takes the whole folder or nothing.",
  /** The list of problems is cut off, so no number of them is said. */
  blockersFooterCut: "Fix the problems above to send.",
  nothingTitle: "Nothing to publish",
  nothingDetail:
    "Every document in this folder is the same as its Public copy. Change a document, then publish the folder again.",
  // The Review step's tree (owner request 2026-11-06, mock approved the same day).
  seenBy: "Seen by",
  /** DG-665: the line of one chosen person's card. */
  canSee: "Chosen to see this folder",
  everyoneAtlas: "Everyone signed in to Atlas",
  andOwners: "and the owners",
  coOwnerChip: (name: string, folder: string) =>
    `${name}, owner of “${folder}”`,
  coOwnerCard: (folder: string) => `Owner of “${folder}”`,
  files: (n: number) => (n === 1 ? "1 file" : `${n} files`),
  filesOf: (ok: number, total: number) =>
    `${ok} of ${total === 1 ? "1 file" : `${total} files`}`,
  leftOutCount: (n: number) => `${n} left out`,
  someBadTitle: (n: number) =>
    n === 1
      ? "1 file has a problem, so it cannot go yet."
      : `${n} files have problems, so they cannot go yet.`,
  someBadDetail: (ok: number, direct: boolean) =>
    `Open a file to fix it, or ${direct ? "publish" : "send"} the other ${ok === 1 ? "one" : ok} now. Files left out stay in your Personal folder.`,
  noneTitle: "No file in this folder can go yet.",
  noneDetail:
    "Open each file with a problem to fix it, then publish the folder again.",
  noneFooter: "Nothing can go until at least one file is fixed.",
  nothingElseTitle: "Only files with problems have changed.",
  // Owner report 2026-11-06: an editing copy (and the like) is not an error in the file; it never
  // goes with a folder, so the dialog says it stays out instead of asking for a fix.
  stayTitle: (n: number) =>
    n === 1
      ? "1 file does not go with this folder."
      : `${n} files do not go with this folder.`,
  stayDetail: (ok: number, direct: boolean) =>
    `Each row says why, and what to do with it instead. ${direct ? "Publish" : "Send"} the other ${ok === 1 ? "one" : ok} now; files left out stay in your Personal folder.`,
  stayNoneTitle: "No file in this folder goes with it.",
  stayNothingDetail:
    "Nothing else has changed since the folder was last published. The files that changed do not go with a folder; each row says what to do with it instead.",
  stayNoneDetail: "Each row says why, and what to do with the file instead.",
  stayFooter: "Nothing to publish.",
  folderBlockedTitle: "This folder cannot go as it is.",
  stateNewFolder: "New folder",
  stateNew: "New",
  stateUpdated: "Updated",
  stateUnchanged: "Unchanged",
  toFixCount: (n: number) => `${n} to fix`,
  along: "Goes along because a file here uses it",
  keptCopy: "Public keeps the version you published before.",
  withoutFiles: (direct: boolean, n: number) =>
    `${direct ? "Publish" : "Send"} without the ${n === 1 ? "file" : `${n} files`}`,
  checkFailed: "Atlas could not check this folder.",
  checkAgain: "Check again",
  open: "Open",
  openNamed: (name: string) => `Open ${name}`,
  openReviews: "Open Reviews",
  // The footer.
  direct: "You manage that Public folder, so it goes live now, with no review.",
  request:
    "An administrator or an owner of that Public folder reviews it before anyone sees it.",
  stayOwner: "You stay the owner of what you publish.",
  publishNow: "Publish now",
  /** A story in it has an unfinished slide: a request may be sent; its approval is refused (N9). */
  /** A request with an unfinished story: nothing is published yet, as the single submit says. */
  submitAnyway: "Submit anyway",
  // Owner ruling 2026-11-09: a direct publication is the approval, so an unfinished story holds
  // it. The check names each story and its stops, and offers to open the story.
  unfinishedHeldTitle: (stories: number) =>
    stories === 1
      ? "A story here cannot be published yet"
      : `${stories} stories here cannot be published yet`,
  unfinishedHeldWhy:
    "A story is published only when every stop is filled. Fill these stops, then check again.",
  unfinishedHeldFooter: "Fill the unfinished stops to publish this folder.",
  openStory: (title: string) => `Open “${title}”`,
  publishing: "Publishing…",
  sendRequest: "Send for review",
  sending: "Sending…",
  cancel: "Cancel",
  published: "Published to Public",
  requested: "Sent for review",
  changed:
    "Something changed since the check, so Atlas did not publish it. The check is current again.",
} as const;

/** One plain sentence per blocker, naming the folder or document it is about. */
export function blockerText(blocker: FolderPublicationBlocker): string {
  const name = shownQuoted(blocker.title);
  const document = name ?? "A document in this folder";
  const reference = shown(blocker.reference) ?? "another document";
  switch (blocker.code) {
    case "open-request":
      return "A request to publish this folder is already waiting for review.";
    case "publishing":
      return "This folder is still being published.";
    case "public-folder-missing":
      return "The Public copy of this folder no longer exists, so it cannot be updated.";
    case "too-many-folders":
      return "This folder holds more than 250 folders, itself included.";
    case "too-many-documents":
      return "This folder would publish more than 1000 files.";
    case "too-deep":
      return "The folders inside this folder are nested too deeply for Public.";
    case "folder-moved":
      return `The Public copy of the folder ${name ?? "inside this folder"} was moved elsewhere in Public.`;
    case "not-owner":
      return `${document} belongs to someone else. Only your own documents can be published.`;
    case "private-copy":
      return `${document} is your editing copy of a Public document.`;
    case "draft-errors":
      return `${document} has ${errorCount(blocker.count)}.`;
    case "refused-kind":
      return `${document} is a kind of document that Public folder does not take.`;
    case "open-proposal":
      return `${document} is already waiting for approval on its own.`;
    case "published-elsewhere":
      return `${document} was already published to Public on its own.`;
    case "copy-deleted":
      return `The Public copy of ${name ?? "a document in this folder"} was deleted.`;
    case "copy-moved":
      return `The Public copy of ${name ?? "a document in this folder"} was moved or changed in Public.`;
    case "title-too-long":
      // DG-525: the long title is the document's own or its Public copy's.
      return `${document}, or its Public copy, has a title longer than Atlas allows (512 characters).`;
    case "holds-tables":
      return blocker.reads
        ? `The rows that ${name ?? "a file in this folder"} shows cannot go to Public yet.`
        : `The rows in ${name ?? "a table in this folder"} do not go to Public with a folder.`;
    case "off-brand-public":
      if (brandLineWrong(blocker))
        return `${BRAND_LINE_WRONG} ${document} is on brand. It stays out of Public.`;
      return `${document} is off brand, and this workspace keeps off-brand files out of Public.`;
    case "folder-design-system-public":
      return `${document} would use ${folderSystem(blocker)}, which this workspace keeps out of Public.`;
    case "reference-cycle":
      return `${document} refers to itself, or to a document that refers back to it.`;
    case "stale-reference":
      return `${document} shows an older version of ${reference}, which is in this folder.`;
    case "unpublished-reference":
      return `${document} refers to ${reference}, which is outside this folder and not in Public yet.`;
    case "uses-left-out":
      return `${document} shows ${shownQuoted(blocker.uses) ?? "a file"}, which cannot go.`;
    case "too-many-references":
      return "The documents in this folder refer to too many documents outside it.";
    case "too-many-blockers":
      return "More than 400 things keep files of this folder out of Public. Only the first ones are listed.";
    case "nothing-to-publish":
      return "Nothing changed since this folder was last published.";
  }
}

/**
 * Owner request 2026-10-21: what the person does about a blocker, one plain sentence that goes
 * under `blockerText`.
 */
export function blockerFix(blocker: FolderPublicationBlocker): string {
  const reference = shown(blocker.reference) ?? "the other document";
  switch (blocker.code) {
    case "open-request":
      return "Wait for the decision, or withdraw the request on the Reviews page.";
    case "publishing":
      return "Continue publishing it, or stop it and keep what is already published.";
    case "public-folder-missing":
      return "Ask an administrator of Public to restore it or to help you publish this folder again.";
    case "too-many-folders":
      return "Move some folders out of it, or publish its folders one at a time.";
    case "too-many-documents":
      return "Move some files out of it, or publish its folders one at a time.";
    case "too-deep":
      return "Move the deepest folders up a level, or publish a folder inside it on its own.";
    case "folder-moved":
      return "Ask an owner of that Public folder to move it back where it was published.";
    case "not-owner":
      return "Move it out of this folder, or ask its owner to publish it.";
    case "private-copy":
      return "Send its changes with Suggest changes… in the document itself, or move it out of this folder.";
    case "draft-errors":
      return "Open it and fix the errors; it goes once it has none.";
    case "refused-kind":
      return "Move it out of this folder, or choose a Public folder that takes this kind of document.";
    case "open-proposal":
      return "Wait for that decision, or withdraw it on the Reviews page.";
    case "published-elsewhere":
      return "Move it out of this folder. Its own Public copy stays as it is.";
    case "copy-deleted":
      return "Ask an administrator to restore the Public copy, or move the document out of this folder.";
    case "copy-moved":
      return "Ask an owner of Public to move the copy back, or move the document out of this folder.";
    case "title-too-long":
      return "Rename the one whose title is too long, this document or its Public copy, then publish the folder again.";
    case "holds-tables":
      return blocker.reads
        ? "Leave it out; the rest of this folder can go without it."
        : "Open it and publish it on its own. If Atlas refuses, leave it out; the rest of this folder can go without it.";
    case "off-brand-public":
      return brandLineWrong(blocker)
        ? "Open it and, in its source, remove or correct the line that starts with “brand”."
        : offBrandFix(blocker.brandRefusal?.colourValues ?? []);
    case "folder-design-system-public":
      return "Open it and choose one of the workspace's official designs.";
    case "reference-cycle":
      return "Open it and remove the reference that leads back to it.";
    case "stale-reference":
      return `Open it and save a change, so it takes the current version of ${reference}.`;
    case "unpublished-reference":
      return `Publish ${reference} first, move it into this folder, or remove the reference.`;
    case "uses-left-out":
      return "Fix the file it shows, or remove it from this one.";
    case "too-many-references":
      return "Move the documents they refer to into this folder, or publish those first.";
    case "too-many-blockers":
      return "Fix the ones listed and check again, or publish its folders one at a time.";
    case "nothing-to-publish":
      return "Change a document, then publish the folder again.";
  }
}

/**
 * DG-610: the file's brand line says neither on nor off, so nobody knows that it is off brand. The
 * server then offers no redraw and names no colour; it names the colours that stop a redraw.
 */
const brandLineWrong = ({ brandRefusal }: FolderPublicationBlocker) =>
  brandRefusal?.redraw === false && brandRefusal.colourValues.length === 0;
const BRAND_LINE_WRONG =
  "The brand line is wrong, so Atlas cannot tell whether";

/** The folder system the file would be drawn with, named when the caller may read it. */
const folderSystem = (blocker: FolderPublicationBlocker) => {
  const name = inSentence(blocker.brandRefusal?.designSystem?.name ?? "", 80);
  return name
    ? `${quoted(name)}, a folder's design system`
    : "a folder's design system";
};

/** A file cannot be switched back while colour values stand in it, so they go first; three are named. */
function offBrandFix(colours: string[]): string {
  if (colours.length === 0)
    return "Open it and switch it back to its design system.";
  const more = colours.length - 3;
  // The server sends the first 20, so a full list may stand for more.
  const rest = colours.length >= 20 ? " and others" : ` and ${more} more`;
  const named = `${colours
    .slice(0, 3)
    .map((colour) => inSentence(colour, 40))
    .join(", ")}${more > 0 ? rest : ""}`;
  return `Open it, replace the colour values in the file (${named}), then switch it back to its design system.`;
}

const errorCount = (n: number | undefined) =>
  n === undefined || n === 1 ? "an error" : `${n} errors`;

/**
 * Owner request 2026-11-06: a file that cannot go, as its row in the Review tree says it: a short
 * flag beside the title and one sentence of why under it.
 */
export function fileProblem(blocker: FolderPublicationBlocker): {
  label: string;
  why: string;
} {
  const reference = shownQuoted(blocker.reference) ?? "a file";
  switch (blocker.code) {
    case "draft-errors":
      return {
        label:
          blocker.count === undefined || blocker.count === 1
            ? "1 error"
            : `${blocker.count} errors`,
        why: "A draft goes once it has no errors.",
      };
    case "private-copy":
      return {
        label: "Editing copy",
        why: "Your copy of a Public file. Its changes go back with Suggest changes… in the file, not with a folder.",
      };
    case "open-proposal":
      return {
        label: "Waiting for review",
        why: "Already sent for review on its own.",
      };
    case "uses-left-out":
      return {
        label: "Uses a file left out",
        why: `It shows ${shownQuoted(blocker.uses) ?? "a file"}, which cannot go.`,
      };
    case "not-owner":
      return {
        label: "Someone else’s",
        why: "Only your own files can go; ask its owner to publish it.",
      };
    case "refused-kind":
      return {
        label: "Not taken here",
        why: "This Public folder does not take this kind of file.",
      };
    case "published-elsewhere":
      return {
        label: "Already in Public",
        why: "It was published on its own; that copy stays as it is.",
      };
    case "copy-deleted":
      return {
        label: "Public copy deleted",
        why: "Ask an administrator to restore its Public copy.",
      };
    case "copy-moved":
      return {
        label: "Public copy moved",
        why: "Its Public copy was moved or changed in Public.",
      };
    case "title-too-long":
      return {
        label: "Title too long",
        why: "Its title, or its Public copy's, is longer than Atlas allows; rename the one that is too long, then publish again.",
      };
    case "holds-tables":
      return blocker.reads
        ? {
            label: "Cannot go yet",
            why: `The rows it shows cannot go to Public yet. ${blockerFix(blocker)}`,
          }
        : {
            label: "Not with a folder",
            why: `Its rows do not go to Public with a folder. ${blockerFix(blocker)}`,
          };
    case "off-brand-public":
      if (brandLineWrong(blocker))
        return {
          label: "Brand line is wrong",
          why: `${BRAND_LINE_WRONG} it is on brand. ${blockerFix(blocker)}`,
        };
      return {
        label: "Off brand",
        why: `This workspace keeps off-brand files out of Public. ${blockerFix(blocker)}`,
      };
    case "folder-design-system-public":
      return {
        label: "Folder design system",
        why: `It would use ${folderSystem(blocker)}, which this workspace keeps out of Public. ${blockerFix(blocker)}`,
      };
    case "reference-cycle":
      return {
        label: "Refers to itself",
        why: "It refers to itself, or to a file that refers back to it.",
      };
    case "stale-reference":
      return {
        label: "Shows an old version",
        why: `It shows an older version of ${reference}; open it and save a change.`,
      };
    case "unpublished-reference":
      return {
        label: "Uses an unpublished file",
        why: `It shows ${reference}, which is not in Public yet.`,
      };
    default:
      return { label: "Cannot go", why: blockerFix(blocker) };
  }
}

/**
 * Owner request 2026-11-06: what the Review step shows and offers. A blocker that names a document
 * leaves that document out (`leftOut`, by document, in the order the server lists them); any
 * other blocker (`folderBlockers`) stops the whole folder. `nothing` is true when nothing would
 * change, with or without files left out.
 */
export interface ReviewPlan {
  leftOut: Map<string, FolderPublicationBlocker[]>;
  folderBlockers: FolderPublicationBlocker[];
  nothing: boolean;
  /** Files that go (or stay unchanged), the parts that go along included. */
  ok: number;
  /** Files left out. */
  bad: number;
  /** Files left out only for problems fixed in the file itself (`fixInFile`); the rest stay out. */
  fix: number;
}

/**
 * Owner report 2026-11-06: whether a blocker is a problem in the file that opening it fixes (an
 * error, a reference), as against a file that never goes with a folder whatever it holds (an
 * editing copy, someone else's file, one waiting for review on its own).
 */
export function fixInFile(blocker: FolderPublicationBlocker): boolean {
  switch (blocker.code) {
    case "draft-errors":
    case "off-brand-public":
    case "folder-design-system-public":
    case "reference-cycle":
    case "stale-reference":
    case "unpublished-reference":
    case "uses-left-out":
      return true;
    default:
      return false;
  }
}

export function reviewPlan(
  preview: Pick<FolderPublicationPreview, "blockers" | "items">,
): ReviewPlan {
  const leftOut = new Map<string, FolderPublicationBlocker[]>();
  const folderBlockers: FolderPublicationBlocker[] = [];
  let nothing = false;
  for (const blocker of preview.blockers) {
    if (blocker.code === "nothing-to-publish") nothing = true;
    else if (blocker.documentId)
      leftOut.set(blocker.documentId, [
        ...(leftOut.get(blocker.documentId) ?? []),
        blocker,
      ]);
    else folderBlockers.push(blocker);
  }
  return {
    leftOut,
    folderBlockers,
    nothing,
    ok: preview.items.length,
    bad: leftOut.size,
    fix: [...leftOut.values()].filter((problems) => problems.every(fixInFile))
      .length,
  };
}

/**
 * What the Review step may say when the server did not answer in full. Past the file or folder
 * limit it sends no files, so nothing is said about the contents. Past the blocker limit its
 * list of problems is cut off, so the rows show but nothing counted from them does.
 */
export function reviewShows(plan: Pick<ReviewPlan, "folderBlockers">): {
  contents: boolean;
  counts: boolean;
} {
  const has = (code: FolderPublicationBlocker["code"]) =>
    plan.folderBlockers.some((blocker) => blocker.code === code);
  const contents = !has("too-many-documents") && !has("too-many-folders");
  return { contents, counts: contents && !has("too-many-blockers") };
}

/**
 * Where a blocker's Open link goes: the document it names, or the Reviews page for a request
 * waiting there. `null` when there is nothing to open.
 */
export function blockerTarget(
  blocker: FolderPublicationBlocker,
):
  | { kind: "managed"; view: "document"; id: string }
  | { kind: "managed"; view: "reviews" }
  | null {
  if (blocker.documentId)
    return { kind: "managed", view: "document", id: blocker.documentId };
  if (blocker.code === "open-request" || blocker.code === "publishing")
    return { kind: "managed", view: "reviews" };
  return null;
}

/**
 * Nothing changed since the last publication: not a fault to fix, so the dialog says so calmly
 * instead of listing it as a blocker (the server sends it only when nothing else blocks).
 */
export function nothingToPublish(
  preview: Pick<FolderPublicationPreview, "blockers">,
): boolean {
  return (
    preview.blockers.length === 1 &&
    preview.blockers[0]!.code === "nothing-to-publish"
  );
}

/** The preview's items by what publishing does with them, in publishing order. */
export interface PreviewGroups {
  folders: FolderPublicationPreviewFolder[];
  create: FolderPublicationPreviewItem[];
  update: FolderPublicationPreviewItem[];
  unchanged: FolderPublicationPreviewItem[];
  removed: FolderPublicationPreview["removed"];
}

export function previewGroups(
  preview: FolderPublicationPreview,
): PreviewGroups {
  return {
    folders: preview.folders.filter((folder) => folder.action === "create"),
    create: preview.items.filter((item) => item.action === "create"),
    update: preview.items.filter((item) => item.action === "update"),
    unchanged: preview.items.filter((item) => item.action === "unchanged"),
    removed: preview.removed,
  };
}

/**
 * Owner request 2026-11-06: one row of the Review step's tree. A folder carries how many files
 * below it are left out (`bad`); a file carries what happens to it (`state`) or, when it cannot
 * go, its `problems` (and `kept` when Public keeps the copy published before).
 */
export interface ReviewTreeNode {
  id: string;
  type: "folder" | "file";
  name: string;
  /** A file's kind (`doc`, `diagram`…); empty for a left-out file, whose kind is not sent. */
  kind: string;
  state: "new-folder" | "new" | "updated" | "unchanged" | "left-out";
  problems: FolderPublicationBlocker[];
  kept: boolean;
  bad: number;
  /** Of `bad`, the files whose problem is fixed in the file itself (`fixInFile`). */
  fix: number;
  children: ReviewTreeNode[];
}

const byName = (a: ReviewTreeNode, b: ReviewTreeNode) =>
  a.type === b.type
    ? a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    : a.type === "folder"
      ? -1
      : 1;

/**
 * The folder being published as a tree (`root`, the published folder first), plus the files from
 * outside that go along because a file inside uses them (`along`). Left-out files sit in the
 * folder they are in; one whose folder is not in the preview sits under the published folder.
 */
export function reviewTree(
  preview: Pick<FolderPublicationPreview, "folders" | "items" | "blockers">,
): { root: ReviewTreeNode[]; along: ReviewTreeNode[] } {
  const plan = reviewPlan(preview);
  const folders = new Map<string, ReviewTreeNode>();
  for (const folder of preview.folders)
    folders.set(folder.sourceFolderId, {
      id: folder.sourceFolderId,
      type: "folder",
      name: folder.name,
      kind: "folder",
      state: folder.action === "create" ? "new-folder" : "unchanged",
      problems: [],
      kept: false,
      bad: 0,
      fix: 0,
      children: [],
    });
  const root: ReviewTreeNode[] = [];
  for (const folder of preview.folders) {
    const node = folders.get(folder.sourceFolderId)!;
    const parent =
      folder.sourceParentId === null
        ? undefined
        : folders.get(folder.sourceParentId);
    (parent ? parent.children : root).push(node);
  }
  const top = root[0];
  const along: ReviewTreeNode[] = [];
  const place = (node: ReviewTreeNode, folderId: string | null) => {
    if (folderId === null) return along.push(node);
    const parent = folders.get(folderId) ?? top;
    (parent ? parent.children : root).push(node);
  };
  for (const item of preview.items)
    place(
      {
        id: item.sourceDocumentId,
        type: "file",
        name: item.title,
        kind: item.kind,
        state:
          item.action === "create"
            ? "new"
            : item.action === "update"
              ? "updated"
              : "unchanged",
        problems: [],
        kept: false,
        bad: 0,
        fix: 0,
        children: [],
      },
      item.sourceFolderId,
    );
  for (const [documentId, problems] of plan.leftOut) {
    const first = problems[0]!;
    place(
      {
        id: documentId,
        type: "file",
        name: first.title ?? "",
        kind: "",
        state: "left-out",
        problems,
        kept: problems.some((problem) => problem.kept === true),
        bad: 1,
        fix: problems.every(fixInFile) ? 1 : 0,
        children: [],
      },
      first.sourceFolderId === undefined
        ? (top?.id ?? null)
        : first.sourceFolderId,
    );
  }
  // Counts and states from the leaves up: a folder that stays is "Updated" when anything below
  // it is new or changes.
  const settle = (node: ReviewTreeNode): boolean => {
    if (node.type === "file")
      return node.state === "new" || node.state === "updated";
    let changes = false;
    node.bad = 0;
    node.fix = 0;
    for (const child of node.children) {
      changes = settle(child) || changes;
      node.bad += child.bad;
      node.fix += child.fix;
    }
    node.children.sort(byName);
    if (node.state !== "new-folder" && changes) node.state = "updated";
    return changes || node.state === "new-folder";
  };
  root.forEach(settle);
  // A folder row's "2 to fix" would count a cut-off list.
  if (!reviewShows(plan).counts)
    for (const node of folders.values()) node.bad = node.fix = 0;
  along.sort(byName);
  return { root, along };
}

/**
 * The dialog's submit button for a preview: "Publish now" when the caller may publish at once,
 * "Send for review" when an approver decides. Owner request 2026-11-06: when only files are in
 * the way and something else would go, it publishes without them (`leaveOut`) and says so
 * ("Publish without the 2 files"); a blocker of the whole folder, or nothing to publish, keeps
 * it disabled.
 */
/**
 * The stories of a folder's check with an unfinished slide, one row each: the story's title, then
 * its sentences (owner ruling 2026-11-09, N9). A request's warning and a direct publication's
 * hold show the same rows; the hold adds a way to open each story.
 */
export function unfinishedStories(
  preview: Pick<FolderPublicationPreview, "items">,
): {
  stops: number;
  stories: { id: string; title: string; sentences: string[] }[];
} {
  const stories: { id: string; title: string; sentences: string[] }[] = [];
  let stops = 0;
  for (const item of preview.items)
    if (item.unfinished?.length) {
      stories.push({
        id: item.sourceDocumentId,
        title: item.title,
        sentences: [...item.unfinished],
      });
      stops += item.unfinished.length;
    }
  return { stops, stories };
}

/** A direct publication with an unfinished story: it is the approval, so it waits (N9 ruling). */
export function heldByUnfinished(
  preview: Pick<FolderPublicationPreview, "mode" | "items">,
): boolean {
  return (
    preview.mode === "direct" &&
    preview.items.some((item) => item.unfinished?.length)
  );
}

/**
 * How the confirm is drawn: held by an unfinished story it cannot be used, so it steps back to an
 * gray plate and the alert's Open and Check again lead (critic round 3, POLISH 1; the plate
 * replaced an outline in DG-614). Otherwise the dialog's own primary.
 */
export function confirmVariant(
  preview: Pick<FolderPublicationPreview, "mode" | "items"> | null | undefined,
): "secondary" | undefined {
  return preview && heldByUnfinished(preview) ? "secondary" : undefined;
}

export function submitAction(
  preview: Pick<FolderPublicationPreview, "mode" | "blockers" | "items">,
  pending = false,
): {
  label: string;
  enabled: boolean;
  mode: FolderPublicationMode;
  leaveOut: boolean;
} {
  const direct = preview.mode === "direct";
  const held = heldByUnfinished(preview);
  const plan = reviewPlan(preview);
  const leaveOut =
    plan.bad > 0 && plan.folderBlockers.length === 0 && !plan.nothing;
  return {
    mode: preview.mode,
    label: pending
      ? direct
        ? FOLDER_PUBLISH_LABELS.publishing
        : FOLDER_PUBLISH_LABELS.sending
      : leaveOut
        ? FOLDER_PUBLISH_LABELS.withoutFiles(direct, plan.bad)
        : !direct && unfinishedStories(preview).stories.length
          ? FOLDER_PUBLISH_LABELS.submitAnyway
          : direct
            ? FOLDER_PUBLISH_LABELS.publishNow
            : FOLDER_PUBLISH_LABELS.sendRequest,
    enabled: !pending && !held && (preview.blockers.length === 0 || leaveOut),
    leaveOut,
  };
}

/**
 * The latest approved publication of `sourceFolderId` among the caller's own: publishing again
 * goes where that one put the folder, so the dialog asks for no destination.
 */
export function earlierPublication(
  own: readonly FolderPublicationSummary[],
  sourceFolderId: string,
): FolderPublicationSummary | null {
  return (
    own.find(
      (entry) =>
        entry.sourceFolderId === sourceFolderId && entry.status === "approved",
    ) ?? null
  );
}

/**
 * Who may do what on a folder publication's review page: the requester withdraws; anyone else
 * who can read it is one of its approvers (the server lists and shows it to nobody else) and
 * approves or rejects. Only a submitted request is decided. The server decides every request.
 */
export function folderReviewActions(
  publication: Pick<FolderPublication, "status" | "requesterId">,
  subjectId: string | null,
): { approve: boolean; reject: boolean; withdraw: boolean } {
  const open = publication.status === "submitted";
  const requester = subjectId !== null && publication.requesterId === subjectId;
  return {
    approve: open && !requester,
    reject: open && !requester,
    withdraw: open && requester,
  };
}

// ── Review ─────────────────────────────────────────────────────────────────────────────

export const FOLDER_REVIEW_LABELS = {
  status: {
    submitted: "Waiting for approval",
    publishing: "Publishing",
    approved: "Published",
    rejected: "Rejected",
    withdrawn: "Withdrawn",
    stopped: "Stopped",
  } satisfies Record<FolderPublicationStatus, string>,
  documents: (n: number) =>
    n === 1 ? "Folder with 1 document" : `Folder with ${n} documents`,
  /** The list and the page know who asked only when it was the signed-in person. */
  byYou: (when: string) => `Submitted by you, ${when}`,
  publishedByYou: (when: string) => `Published by you, ${when}`,
  submittedAt: (when: string) => `Submitted ${when}`,
  approvedDecision: "Approved",
  decided: (status: string, byYou: boolean, when: string) =>
    `${status}${byYou ? " by you" : ""}, ${when}`,
  noSummary: "No description",
  failed: "Folder requests could not be loaded",
  retry: "Try again",
  loading: "Opening the folder publication…",
  openFailed: "This folder publication could not be opened",
  back: "All reviews",
  contents: "What is published",
  folders: "Folders",
  action: {
    create: "New in Public",
    update: "Updated in Public",
    unchanged: "Unchanged",
  } satisfies Record<FolderItemAction, string>,
  open: "Open",
  openPublic: (title: string) => `Open the Public copy of ${title}`,
  itemLoading: "Opening the document…",
  itemFailed: "This document could not be opened",
  pick: "Choose a document to see exactly what is published.",
  approve: "Approve and publish…",
  reject: "Reject…",
  withdraw: "Withdraw…",
  approveTitle: "Approve and publish this folder?",
  approveDescription:
    "Every document listed is published to Public, exactly as shown here. A big folder goes in batches; what is published stays if one fails.",
  confirmApprove: "Approve and publish",
  rejectTitle: "Reject this request?",
  rejectDescription:
    "Nothing is published. The person who asked sees your comment.",
  confirmReject: "Reject",
  withdrawTitle: "Withdraw this request?",
  withdrawDescription:
    "Nothing is published. You can publish the folder again later.",
  confirmWithdraw: "Withdraw",
  published: "Folder published to Public",
  recorded: "Decision recorded",
  changed:
    "This request, the folder or Public changed since you opened it, so nothing was published. Reload it and decide again.",
} as const;

/** The list line under a folder publication's name: who asked (when known) and when. */
export function folderSubmittedText(
  entry: Pick<FolderPublicationSummary, "mode" | "requesterId" | "createdAt">,
  subjectId: string | null,
  when: string,
): string {
  if (subjectId === null || entry.requesterId !== subjectId)
    return FOLDER_REVIEW_LABELS.submittedAt(when);
  return entry.mode === "direct"
    ? FOLDER_REVIEW_LABELS.publishedByYou(when)
    : FOLDER_REVIEW_LABELS.byYou(when);
}

// ── DG-341: batches ─────────────────────────────────────────────────────────────────────────

/** A folder publication with the ETag its stop decision needs. */
export interface TaggedFolderPublication {
  value: FolderPublication;
  etag: string;
}

/** What a folder publication's batches show: one state per designed screen. */
export type FolderBatchState =
  "running" | "paused" | "failed" | "stopped" | "done";

/**
 * The state of `publication` while `running` (a continue call is in flight). `paused` is a
 * publication still publishing that nobody is driving (the dialog was closed mid-run).
 */
export function folderBatchState(
  publication: Pick<FolderPublication, "status" | "progress">,
  running: boolean,
): FolderBatchState | null {
  if (publication.status === "approved") return "done";
  if (publication.status === "stopped") return "stopped";
  if (publication.status !== "publishing") return null;
  if (running) return "running";
  return publication.progress.failure ? "failed" : "paused";
}

/**
 * Who may drive a publishing publication: whoever manages where it goes may continue it (the
 * person who published it directly, an approver of a request), never the requester of a
 * request; the requester and any approver may stop it. The server decides every call.
 */
export function folderBatchActions(
  publication: Pick<FolderPublication, "status" | "mode" | "requesterId">,
  subjectId: string | null,
): { continue: boolean; stop: boolean } {
  const publishing = publication.status === "publishing";
  const requester = subjectId !== null && publication.requesterId === subjectId;
  return {
    continue:
      publishing &&
      subjectId !== null &&
      (publication.mode === "direct" || !requester),
    stop: publishing && subjectId !== null,
  };
}

/** A continue call answered without running a batch, so the loop does not spin. */
export class FolderBatchStalledError extends Error {
  constructor() {
    super("Atlas published nothing more in that call. Try again in a moment.");
    this.name = "FolderBatchStalledError";
  }
}

const advanced = (
  before: FolderPublicationProgress,
  after: FolderPublicationProgress,
) =>
  after.batches > before.batches ||
  after.documentsDone > before.documentsDone ||
  after.foldersDone > before.foldersDone;

/**
 * DG-341: drives a publishing publication to its end. Calls `step` (continue) while the
 * answer is still `publishing`, reporting each answer through `onProgress`, and returns the
 * last answer: `approved`, `stopped`, or `publishing` with a `failure` (a batch rolled back;
 * the next run retries it) or because `paused()` said to stop asking. The first call runs even
 * when `start` carries a failure: that is "Try again". A call that ran no batch and recorded
 * no failure throws `FolderBatchStalledError`.
 */
export async function continueFolderBatches(
  start: TaggedFolderPublication,
  step: (id: string) => Promise<TaggedFolderPublication>,
  {
    onProgress,
    paused = () => false,
  }: {
    onProgress?: (next: TaggedFolderPublication) => void;
    paused?: () => boolean;
  } = {},
): Promise<TaggedFolderPublication> {
  let last = start;
  while (last.value.status === "publishing" && !paused()) {
    const next = await step(last.value.id);
    onProgress?.(next);
    const before = last.value.progress;
    last = next;
    if (next.value.status !== "publishing" || next.value.progress.failure)
      break;
    if (!advanced(before, next.value.progress))
      throw new FolderBatchStalledError();
  }
  return last;
}

/**
 * The folder publications that make publishing again a republication, newest decision first,
 * as the server picks its anchor: approved ones, and stopped ones whose first folder went
 * (only the full publication says so: `progress.foldersDone`).
 */
export function earlierCandidates(
  own: readonly FolderPublicationSummary[],
  sourceFolderId: string,
): FolderPublicationSummary[] {
  return own
    .filter(
      (entry) =>
        entry.sourceFolderId === sourceFolderId &&
        (entry.status === "approved" || entry.status === "stopped"),
    )
    .sort((a, b) => (b.decisionAt ?? "").localeCompare(a.decisionAt ?? ""));
}

/** The caller's publication of `sourceFolderId` still publishing, if any. */
export function runningPublication(
  own: readonly FolderPublicationSummary[],
  sourceFolderId: string,
): FolderPublicationSummary | null {
  return (
    own.find(
      (entry) =>
        entry.sourceFolderId === sourceFolderId &&
        entry.status === "publishing",
    ) ?? null
  );
}

const count = (n: number, one: string, many: string) =>
  n === 1 ? `1 ${one}` : `${n} ${many}`;

/** The words of the batch progress, in the publish dialog and on the review page. */
export const FOLDER_BATCH_LABELS = {
  heading: "Publishing to Public",
  closeHint:
    "Closing this keeps what is published. Open Publish again to continue.",
  /** The live line while batches run. */
  running: (
    p: Pick<
      FolderPublicationProgress,
      "documents" | "documentsDone" | "folders" | "foldersDone"
    >,
  ) =>
    p.documents > 0 && p.foldersDone >= p.folders
      ? `Publishing ${p.documentsDone} of ${count(p.documents, "document", "documents")}…`
      : `Publishing ${p.foldersDone} of ${count(p.folders, "folder", "folders")}…`,
  /** How much is in Public, as a sentence. */
  done: (p: Pick<FolderPublicationProgress, "documents" | "documentsDone">) =>
    `${p.documentsDone} of ${count(p.documents, "document", "documents")} ${p.documentsDone === 1 ? "is" : "are"} in Public.`,
  runningMissing:
    "Atlas could not find this folder's running publication. Open Reviews to continue it.",
  pausedTitle: "This folder is still being published",
  pausedDetail:
    "Publishing is paused. Continue to publish the rest, or stop here and keep what is published.",
  requesterDetail:
    "A reviewer approved your request and is publishing it. You can stop it here; what is published stays in Public.",
  failureTitle: (title: string | null) =>
    title
      ? `Publishing stopped at ${quoted(title)}`
      : "Publishing stopped at a folder",
  failure: {
    conflict:
      "Something changed since this was checked: a document was saved, a Public copy was moved, or a document it uses is no longer in Public.",
    locked: "Someone is editing the Public copy of this document right now.",
    "project-slug-taken":
      "Another project in Public already uses this project's address.",
    "capacity-exceeded": "Atlas is busy right now.",
  } satisfies Record<(typeof FOLDER_BATCH_FAILURES)[number], string>,
  failureFix: (p: Pick<FolderPublicationProgress, "documentsDone">) =>
    `${p.documentsDone === 0 ? "Nothing is published yet" : `The ${count(p.documentsDone, "document", "documents")} already published stay in Public`}. Try again to publish the rest, or stop here.`,
  stoppedTitle: "Publishing stopped",
  stoppedDetail: (
    p: Pick<FolderPublicationProgress, "documents" | "documentsDone">,
  ) =>
    `${p.documentsDone} of ${count(p.documents, "document", "documents")} went to Public and stay there. Publish the folder again to publish the rest.`,
  doneTitle: "Published to Public",
  continue: "Continue publishing",
  tryAgain: "Try again",
  stop: "Stop here…",
  publishRest: "Publish the rest…",
  stopTitle: "Stop publishing this folder?",
  stopDescription:
    "What is already published stays in Public. The rest is not published; publish the folder again later to publish it.",
  confirmStop: "Stop here",
  stopped: "Publishing stopped",
  changed:
    "This publication changed since you opened it. Reload it and try again.",
} as const;

/** The progress bar's value, 0 to 100: folders and documents, each counting once. */
export function folderBatchPercent(p: FolderPublicationProgress): number {
  const total = p.folders + p.documents;
  if (total === 0) return 100;
  return Math.round(((p.foldersDone + p.documentsDone) / total) * 100);
}

/**
 * The running publication of `sourceFolderId` in full, to continue it; null when the caller's
 * list (the newest 50) does not name it, so the caller can say so instead of guessing.
 */
export async function findRunningPublication(
  client: {
    listFolderPublications: (
      role: "requester",
    ) => Promise<readonly FolderPublicationSummary[]>;
    getFolderPublication: (id: string) => Promise<TaggedFolderPublication>;
  },
  sourceFolderId: string,
): Promise<TaggedFolderPublication | null> {
  const running = runningPublication(
    await client.listFolderPublications("requester"),
    sourceFolderId,
  );
  return running ? client.getFolderPublication(running.id) : null;
}

/** What a confirmed Stop did: the stop was recorded, or the last batch had finished it first. */
export type FolderStopOutcome =
  | { kind: "stopped"; value: TaggedFolderPublication }
  | { kind: "approved"; value: TaggedFolderPublication };

/**
 * Stop after the call in flight answered: when that last call approved the publication there is
 * nothing to stop and it is reported as published; otherwise the stop uses the newest ETag.
 */
export async function stopFolderBatches(
  pause: () => Promise<void>,
  latest: () => TaggedFolderPublication | null,
  fallback: TaggedFolderPublication,
  decideStop: (id: string, etag: string) => Promise<TaggedFolderPublication>,
): Promise<FolderStopOutcome> {
  await pause();
  const at = latest() ?? fallback;
  if (at.value.status === "approved") return { kind: "approved", value: at };
  return { kind: "stopped", value: await decideStop(at.value.id, at.etag) };
}

export interface FolderBatchLoopHooks {
  step: (id: string) => Promise<TaggedFolderPublication>;
  /** The adopted publication's newest answer (only while mounted). */
  change: (next: TaggedFolderPublication) => void;
  running: (running: boolean) => void;
  error: (message: string | null) => void;
  /** A run ended with an answer the caller was not told of by pause. */
  finished: (last: TaggedFolderPublication) => void;
  describe: (caught: unknown) => string;
}

/**
 * The batch loop of one folder publication, free of React. Answers for any publication but the
 * adopted one are ignored (a call in flight after the dialog moved to another folder), and a
 * run that was paused never reports `finished` (a closed dialog opens nothing).
 */
export class FolderBatchLoop {
  latest: TaggedFolderPublication | null = null;
  private adoptedId: string | null = null;
  private flight: Promise<void> | null = null;
  private stopAsking = false;
  private mounted = true;
  constructor(private readonly hooks: FolderBatchLoopHooks) {}

  mount(): void {
    this.mounted = true;
  }
  unmount(): void {
    this.mounted = false;
    this.stopAsking = true;
  }
  private accept = (next: TaggedFolderPublication): void => {
    if (next.value.id !== this.adoptedId) return;
    this.latest = next;
    if (this.mounted) this.hooks.change(next);
  };
  adopt(next: TaggedFolderPublication, andRun = false): void {
    // A reload that answers while a run is in flight is older than the run's own answers.
    if (this.flight && this.latest?.value.id === next.value.id) return;
    this.adoptedId = next.value.id;
    this.accept(next);
    this.hooks.error(null);
    if (andRun) this.run();
  }
  run(): void {
    const start = this.latest;
    if (this.flight || !start || start.value.status !== "publishing") return;
    this.stopAsking = false;
    this.hooks.running(true);
    this.hooks.error(null);
    this.flight = continueFolderBatches(start, this.hooks.step, {
      onProgress: this.accept,
      paused: () => this.stopAsking,
    })
      .then(
        (last) => {
          if (this.mounted && !this.stopAsking) this.hooks.finished(last);
        },
        (caught: unknown) => {
          if (this.mounted) this.hooks.error(this.hooks.describe(caught));
        },
      )
      .finally(() => {
        this.flight = null;
        if (this.mounted) this.hooks.running(false);
      });
  }
  async pause(): Promise<void> {
    this.stopAsking = true;
    await this.flight;
  }
  /** Reports the newest answer as finished (a paused run that ended approved). */
  finishNow(): void {
    if (this.latest) this.hooks.finished(this.latest);
  }
}
