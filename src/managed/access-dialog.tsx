/**
 * "Access…" and "Share…" for a managed folder, diagram or document: one dialog (DG-56; DG-134,
 * owner request of 2026-10-12: a fixed-size dialog to search, add and remove people, in Public
 * and in shared folders alike; DG-197: one body for folders and items, changes staged until
 * Done).
 *
 * Access is granted per folder and a diagram inherits it from its folder. The dialog reads the
 * folder as it is now and, for a person who manages it (`managesFolder`: its owners, and inside
 * Public every administrator and the co-owners of an ordinary folder at or above it), its
 * explicit grants (`GET /folders/{id}/grants`, which only they may read), and the grants of the
 * folders above it whose access reaches it: inherited rows, greyed, each with a Manage link to
 * that folder's own dialog.
 *
 * - Managed and not fixed (`sharingOffered`): the list can be changed. A name search at the top,
 *   the people below it, each with a role select. Outside Public every role and the Restricted
 *   folder toggle are offered; inside Public only people, as Co-owners, and a grant with no
 *   effect there is listed as such and dropped on save (`access-model.ts`). Removing a saved
 *   row or lowering its role asks first, on the row. The dialog keeps one size while results
 *   and rows come and go.
 * - Otherwise it is read-only: who has access when the person may see it, or who to ask.
 * - A manager of a shared diagram's folder can also change the diagram's owner here
 *   (`access-owner.tsx`): DG-506, Make owner in a listed person's role menu, a person just
 *   added too; while a new owner is being chosen the footer's Cancel is the one way out.
 * - General access (`access-general.tsx`) says whether only the people listed can see it or
 *   everyone signed in can, via Public, and offers Publish to Public… where the person may.
 *
 * Nothing is written before Done (owner decision 2026-10-24: one Cancel and one Done). Done
 * writes the people list (`PUT /folders/{id}/grants` under the folder's `If-Match`) when it
 * changed, then a staged owner (`PUT /documents/{id}/owner`), and says what it applied in one
 * line ("+1 contributor"). Cancel and Escape write nothing. After a save every person it added
 * gets the sharing email from the sharer's mailbox (owner decision 2026-10-11, DG-133) and the
 * folder lists are read again.
 *
 * DG-132 (owner decisions 2026-10-27): before saving a changed people list, Done asks the
 * server whether the save would leave people unable to open diagrams or documents that use
 * what is in the folder (`POST /folders/{id}/grants/preview`, one boolean). When it would,
 * the dialog shows that warning with an "I understand" checkbox, Done stays disabled until it
 * is ticked, and the save then sends `acknowledgeLockout: true`. Any edit to the list asks
 * again.
 *
 * DG-301 (owner decisions 2026-11-01): a diagram or document in a Personal or team folder can be
 * shared on its own. When the person may share it (`asset-access.ts` reads its own grants), the
 * dialog for it is "Share “title”": the people list is the item's own grants with the same roles
 * and principals, and the folder's access (and the folders' above) stands below as inherited
 * rows. Public, Catalog and private copies keep the read-only view. Before a save that adds
 * people, Done asks which parts of the diagram they cannot see and lists them with a box each
 * ("Share it too"); Done again shares the item, and the ticked parts with the same roles. Leaving
 * every box empty still shares the item.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CircleAlert, Lock } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  Dialog,
  Label,
  StatePanel,
  Text,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import {
  isAbort,
  isManagedApiError,
  managedErrorMessage,
  needsDirectorySignIn,
  type ManagedClient,
  type Tagged,
} from "./client";
import type {
  FolderRole,
  GeneralAccessValue,
  Grant,
  InheritedGrant,
  ManagedDocument,
  ManagedFolder,
  PrincipalDisplay,
} from "./guards";
import { everyoneSignedIn } from "./guards";
import {
  CHOICE_LABELS,
  accessModeFor,
  generalAccessOf,
  generalOptions,
  generalToSend,
  inheritedFromSources,
  rowsForChoice,
  splitEveryone,
  visibleInherited,
} from "./access-choice";
import { sharedFolderLabel } from "./areas";
import {
  accessRows,
  asksFirst,
  changeSummary,
  confirmLeaving,
  inheritanceChain,
  inheritedRows,
  newRow,
  rowsToSave,
  type AccessRow,
  type InheritedSource,
  type RowConfirm,
} from "./access-model";
import {
  AddById,
  AddEveryone,
  AddPeople,
  InheritedRows,
  LockedRows,
  PEOPLE_LABELS,
  PersonRow,
  type RowAsk,
} from "./access-people";
import {
  GeneralAccessSection,
  hiddenPublicFolder,
  readGeneralAccess,
  type GeneralAccess,
  type PublishRequest,
} from "./access-general";
import {
  ChangeOwner,
  canChangeOwner,
  changeDocumentOwner,
  type OwnerState,
} from "./access-owner";
import { ownershipChange } from "./folder-commands";
import {
  coOwnsPublicFolder,
  inOpenAreaTree,
  sharingOffered,
} from "./library-collections";
import { managesFolder, offered, useManagedSession } from "./session";
import {
  ROLE_LABELS,
  SHARE_LABELS,
  SignInAgainButton,
  grantsInput,
  loadSharing,
  saveSharing,
  shareErrorMessage,
  type SharingState,
} from "./share-dialog";
import {
  SHARE_EMAIL_LABELS,
  addedPeople,
  emailAddedPeople,
} from "./share-email";
import { isAdministratorSession } from "../settings/settings-tabs";
import {
  inPersonalTree,
  managedClient,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
} from "./store";
import { noteDocumentGrants } from "./folder-audience";
import { DialogShell } from "../shell/dialog-shell";
import {
  DOWNLOAD_SWITCH_LABELS,
  DownloadSwitchSection,
  useDownloadSwitch,
} from "./table-download/download-switch";
import {
  ASSET_ACCESS_LABELS,
  PART_KIND_LABELS,
  addedPrincipals,
  assetAccessClient,
  assetSharingOffered,
  sharePartsToo,
  type UnreadablePart,
} from "./asset-access";
import { nearestSlot } from "./folder-slots";
import { LockoutWarning } from "./lockout-warning";
import { PersonButton } from "./person-card";

export {
  ChangeOwner,
  OWNER_LABELS,
  canChangeOwner,
  changeDocumentOwner,
  ownerChangeRefusal,
  type OwnerState,
} from "./access-owner";
// The General access section, read by the render tests through the dialog's own module.
export { GENERAL_LABELS, GeneralAccessSection } from "./access-general";

export type AccessTarget =
  | { kind: "folder"; folder: ManagedFolder }
  | {
      kind: "document";
      document: Pick<
        ManagedDocument,
        "id" | "title" | "folderId" | "visibility" | "ownerId" | "owner"
      > &
        Partial<Pick<ManagedDocument, "kind">>;
      /** DG-541: a link to one place on this whiteboard is what is shared. */
      place?: boolean;
    };

/** DG-301: whether a folder is a Catalog folder or below one (no single-asset grants there). */
function inCatalogFolder(
  folderId: string,
  folders: readonly ManagedFolder[],
): boolean {
  const slot = nearestSlot(folderId, folders);
  return slot !== undefined && slot.includes("catalog");
}

/** DG-506: whether a folder is in a Design tree (General access keeps its own rows there). */
function inDesignFolder(
  folderId: string,
  folders: readonly ManagedFolder[],
): boolean {
  return nearestSlot(folderId, folders)?.startsWith("design") ?? false;
}

/**
 * DG-541 craft review: what the dialog calls the asset. A whiteboard says so; every other kind
 * keeps the diagram wording it has always had.
 */
export function accessNoun(target: AccessTarget | null): string {
  return target?.kind === "document" && target.document.kind === "whiteboard"
    ? "whiteboard"
    : "diagram";
}

export const ACCESS_LABELS = {
  documentTitle: (title: string) => `Access to “${title}”`,
  folderTitle: (name: string) => `Access to “${name}”`,
  documentDescription: (noun = "diagram") =>
    `Who can open a ${noun} is decided by its folder.`,
  folderDescription:
    "Access is granted per folder and applies to everything in it.",
  publicDescription:
    "Everyone signed in can read Public. Administrators and the co-owners listed here manage this folder and everything below it. Changes apply when you press Done.",
  publicReadOnly:
    "Everyone signed in can read Public. Administrators and a folder’s co-owners manage it.",
  hiddenDescription:
    "This folder is hidden in Public: only the people listed here can read it and everything in it. Administrators and its co-owners manage it. Changes apply when you press Done.",
  hiddenReadOnly:
    "This folder is hidden in Public: only the people listed for it can read it. Administrators and its co-owners manage it.",
  insideHiddenDescription:
    "This folder is inside a hidden Public folder: only that folder’s people can read it. Administrators and the co-owners listed here manage this folder and everything below it. Changes apply when you press Done.",
  insideHiddenReadOnly:
    "This folder is inside a hidden Public folder: only that folder’s people can read it. Administrators and a folder’s co-owners manage it.",
  loading: "Checking access…",
  failed: "Access could not be checked",
  retry: "Try again",
  inFolder: (name: string, noun = "diagram") =>
    `This ${noun} is in “${name}”. People and groups with access to that folder can open its published ${noun}s; contributors and co-owners can also work on its drafts.`,
  privateDraft:
    "This is a private draft: only its author can see it until it is submitted for publication.",
  restricted:
    "Restricted folder: access to the folders above it does not reach in here.",
  people: "People with access",
  /** DG-541: the same list when a link to a place on a whiteboard is about to be sent. */
  placePeople: "Who can open this",
  placeNote: "People without access to this whiteboard will not see it.",
  onlyYou: "Only you have access.",
  you: "You",
  group: "Group",
  ownersOnly:
    "Only the folder’s owners can see who has access and change it. Ask an owner if someone else needs access.",
  ownedBy: (name: string) => `Owner: ${name}`,
  folderOwners: (names: string) => `Folder owners: ${names}`,
  youOwnDiagram: (noun = "diagram") => `You are this ${noun}’s owner.`,
  diagramOwner: (name: string, noun = "diagram") =>
    `This ${noun}’s owner is ${name}.`,
  /** That owner's card, which is titled with their name. */
  diagramOwnerCard: (noun = "diagram") => `Owner of this ${noun}`,
  diagramOwnerUnnamed: (noun = "diagram") =>
    `This ${noun} is owned by someone else.`,
  close: "Close",
  done: SHARE_LABELS.save,
  saving: SHARE_LABELS.saving,
  cancel: SHARE_LABELS.cancel,
  confirmSave: SHARE_LABELS.confirmSave,
} as const;

export type AccessLoad =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      folder: ManagedFolder;
      grants: Grant[] | null;
      /** The list can be changed here: the person manages the folder and it is not fixed. */
      editable: boolean;
      /** The folder is the Public root or below it. */
      inPublic: boolean;
      /**
       * DG-506: the folder is in Public, Catalog or Design, which keep their access as it was:
       * no General access choice, and the owner is handed over through the search field.
       */
      curated?: boolean;
      /**
       * Inside Public, the folder is a hidden Public folder (owner request 2026-11-06: a folder
       * published for chosen people), or it is inside one.
       */
      hidden?: "here" | "inside";
      /** The access mode and ETag the grants were read under: what a save is based on. */
      sharing?: Pick<SharingState, "accessMode" | "etag"> | null;
      /** Inside Public, the person co-owns a folder above this one and keeps managing it. */
      coOwnsAbove?: boolean;
      /** The diagram as it is now, for a folder manager who may change its owner. */
      owner?: OwnerState | null;
      /** DG-197: the access the folders above pass down, nearest first. */
      inherited?: InheritedSource<ManagedFolder>[];
      /** DG-197: who else can see it, beyond the people listed. */
      general?: GeneralAccess;
      /**
       * DG-506: the people who reach it through a folder above, one row per principal (the
       * server's list, else the client's own walk), and the folders above whose people the
       * person may not read.
       */
      through?: {
        rows: InheritedGrant[];
        unreadable: Pick<ManagedFolder, "id" | "name">[];
      };
      /** DG-506: the folders known above it, so a Through line opens that folder's dialog. */
      above?: ManagedFolder[];
      /**
       * DG-506: outside Public, Catalog and Design, General access as one choice: its value as
       * read (`reported`: the server said it), what is edited (a folder's grants or an item's),
       * and the folder above (`null`: none; `name` `null`: the person may not read it).
       */
      choice?: {
        value: GeneralAccessValue;
        reported: boolean;
        kind: "folder" | "document";
        parent: { name: string | null } | null;
      };
      /**
       * DG-301: the diagram's own grants and their ETag, when the person may share it on its
       * own. Then `grants` are these, `sharing` is null and the folder's access is inherited.
       */
      asset?: { etag: string } | null;
      /**
       * DG-301: the person may not read the folder (a Co-owner of this one item only): `folder`
       * stands in for it by id, and nothing about it is shown.
       */
      folderUnreadable?: boolean;
    };

/** What the dialog reads beyond the explorer's read-only card (DG-197). */
export interface AccessReadOptions {
  /** Read the grants of the folders above whose access reaches this one. */
  inherited?: boolean;
  /** Read General access; `inPersonal`: the folder is in the person's own Personal tree. */
  general?: { inPersonal: boolean };
  /** DG-301: read the diagram's own grants, so the person may share it on its own. */
  asset?: boolean;
}

/** Display names of the folder-owner grants (user and group), the folder's owners. */
function owners(grants: readonly Grant[]): string[] {
  return grants
    .filter((grant) => grant.role === "folder-owner")
    .map((grant) => grant.principal.displayName);
}

function targetFolderId(target: AccessTarget): string {
  return target.kind === "folder" ? target.folder.id : target.document.folderId;
}

/**
 * The loaded folders with this folder as it is now, and its ancestors read when the navigation
 * has not loaded them (a diagram opened from a link): whether it is in Public and who manages it
 * depend on the whole walk up. A folder that cannot be read ends the walk.
 */
async function foldersAbove(
  client: Pick<ManagedClient, "getFolder">,
  folder: ManagedFolder,
  known: readonly ManagedFolder[],
  signal: AbortSignal,
): Promise<ManagedFolder[]> {
  const byId = new Map(known.map((f) => [f.id, f]));
  byId.set(folder.id, folder);
  let parentId = folder.parentId;
  for (let depth = 0; parentId && depth < 64; depth += 1) {
    let parent = byId.get(parentId);
    if (!parent) {
      const read = await client
        .getFolder(parentId, signal)
        .catch((error: unknown) => {
          if (isAbort(error)) throw error;
          return null;
        });
      if (!read) break;
      parent = read.value;
      byId.set(parent.id, parent);
    }
    parentId = parent.parentId;
  }
  return [...byId.values()];
}

/**
 * The access each folder above passes down (DG-197), read in parallel. A folder whose grants
 * the person may not read (or that cannot be read now) is listed without its people.
 */
async function readInherited(
  client: Pick<ManagedClient, "listGrants">,
  folder: ManagedFolder,
  folders: readonly ManagedFolder[],
  inPublic: boolean,
  signal: AbortSignal,
): Promise<InheritedSource<ManagedFolder>[]> {
  return Promise.all(
    inheritanceChain(folder, folders, inPublic).map(async (above) => {
      const read = await client
        .listGrants(above.id, signal)
        .catch((error: unknown) => {
          if (isAbort(error)) throw error;
          return null;
        });
      // A hidden Public folder above passes its readers down too.
      const hidden =
        inPublic &&
        above.slot === undefined &&
        above.accessMode === "restricted";
      return {
        folder: above,
        rows: read
          ? inheritedRows(above.id, read.value.items, inPublic, hidden)
          : null,
      };
    }),
  );
}

/**
 * DG-301: the Share dialog of a person who may share one item but not read its folder: the
 * item's own grants alone, no folder rows, no folder management, never in Public or Catalog
 * (the server refuses those and private copies with 409 in any case). A refused item read
 * leaves the folder's refusal as the failure.
 */
async function readAssetOnly(
  folderId: string,
  known: readonly ManagedFolder[],
  document: { id: string },
  refused: unknown,
  signal: AbortSignal,
  options: AccessReadOptions,
): Promise<Extract<AccessLoad, { kind: "ready" }>> {
  const asset = await assetAccessClient()
    .getAccess(document.id, signal)
    .catch((caught: unknown) => {
      if (isAbort(caught)) throw caught;
      throw refused;
    });
  const seen = known.find((f) => f.id === folderId);
  const folder: ManagedFolder = {
    id: folderId,
    parentId: null,
    name: seen?.name ?? "",
    accessMode: "inherited",
    ownerIds: [],
    policyRevision: "",
  };
  return {
    kind: "ready",
    folder,
    grants: asset.grants,
    editable: true,
    inPublic: false,
    sharing: null,
    asset: { etag: asset.etag },
    coOwnsAbove: false,
    owner: null,
    ...(options.inherited ? { inherited: [] } : {}),
    ...(options.inherited && asset.inherited
      ? { through: { rows: asset.inherited, unreadable: [] } }
      : {}),
    ...(options.general
      ? {
          choice: {
            value: generalAccessOf({
              reported: asset.generalAccess,
              kind: "document",
              accessMode: "inherited",
              grants: asset.grants,
            }),
            reported: asset.generalAccess !== undefined,
            kind: "document",
            parent: { name: seen?.name || null },
          },
        }
      : {}),
    folderUnreadable: seen === undefined,
  };
}

/**
 * Read a target's access as the dialog shows it: the folder as it is now, whether it is in
 * Public, and for a person who manages it the explicit grants (a refused read is the read-only
 * view, not a failure); for a shared diagram's folder manager or (DG-276) its own owner, the
 * diagram's owner as it is now.
 * DG-153: also the explorer's detail panel, which shows the same read-only body. DG-197: with
 * `options`, also the inherited rows and General access.
 */
export async function readAccess(
  client: ManagedClient,
  session: Parameters<typeof managesFolder>[0],
  folderId: string,
  known: readonly ManagedFolder[],
  document: {
    id: string;
    visibility: ManagedDocument["visibility"];
    /** DG-276: who owns it, as the caller knows it; its owner may hand it over. */
    ownerId?: string;
  } | null,
  signal: AbortSignal,
  options: AccessReadOptions = {},
): Promise<Extract<AccessLoad, { kind: "ready" }>> {
  // The folder as it is now: who manages it decides who may read the grants. DG-301: a
  // Co-owner of one item may not read its folder; the item's own grants decide alone then.
  const read = await client
    .getFolder(folderId, signal)
    .catch((caught: unknown) => {
      if (
        document !== null &&
        options.asset === true &&
        document.visibility !== "private" &&
        isManagedApiError(caught) &&
        [403, 404].includes(caught.status)
      )
        return { refused: caught };
      throw caught;
    });
  if ("refused" in read) {
    if (document === null) throw read.refused;
    return readAssetOnly(
      folderId,
      known,
      document,
      read.refused,
      signal,
      options,
    );
  }
  const folder = read.value;
  const folders = await foldersAbove(client, folder, known, signal);
  const inPublic = inOpenAreaTree(folder.id, folders);
  const hiddenAt = inPublic ? hiddenPublicFolder(folder.id, folders) : null;
  const hidden =
    hiddenAt === null ? null : hiddenAt === folder.id ? "here" : "inside";
  const manages = managesFolder(session, folder, folders);
  const sharing = manages
    ? await loadSharing(client, folder.id, signal).catch((caught: unknown) => {
        // The server is the judge: a refused read is the read-only view, not a failure.
        if (isManagedApiError(caught) && [403, 404].includes(caught.status))
          return null;
        throw caught;
      })
    : null;
  // DG-301: the diagram's own grants, where it may carry some. A refusal (or a server before
  // DG-301) is the read-only folder view; so is a failed read, which never hides the folder's.
  const asset =
    document !== null &&
    options.asset === true &&
    assetSharingOffered({
      visibility: document.visibility,
      inPublic,
      inCatalog: inCatalogFolder(folder.id, folders),
    })
      ? await assetAccessClient()
          .getAccess(document.id, signal)
          .catch((caught: unknown) => {
            if (isAbort(caught)) throw caught;
            return null;
          })
      : null;
  const editable =
    asset !== null ||
    (sharing !== null &&
      offered(session, "folder.manage") &&
      sharingOffered(folder));
  // A folder manager of a shared diagram, or (DG-276) its own owner, may change its owner, and
  // General access needs the diagram's own fields: read the diagram as it is now, once.
  const owns =
    document?.ownerId !== undefined &&
    session?.subject.id !== undefined &&
    document.ownerId === session.subject.id;
  const ownerOffered =
    document !== null &&
    document.visibility !== "private" &&
    canChangeOwner(
      manages || owns,
      offered(session, "document.owner.manage"),
      document.visibility,
    );
  let current: Tagged<ManagedDocument> | null = null;
  if (document !== null && (ownerOffered || options.general))
    current = await client
      .getDocument(document.id, signal)
      .catch((caught: unknown) => {
        if (isAbort(caught)) throw caught;
        return null;
      });
  // DG-276: an owner who only reads the folder (in Public) cannot read the diagram itself; its
  // owner read gives who owns it now and the ETag. The server is the judge: a refusal offers none.
  const owner: OwnerState | null = !ownerOffered
    ? null
    : current
      ? { ownerId: current.value.ownerId, etag: current.etag }
      : await client
          .getDocumentOwner(document.id, signal)
          .then(({ value, etag }) => ({ ownerId: value.ownerId, etag }))
          .catch((caught: unknown) => {
            if (isAbort(caught)) throw caught;
            return null;
          });
  // DG-506: outside Public, Catalog and Design a server from DG-506 on says who reaches it
  // through a folder above; the client's own walk is for an older server and those areas.
  const curated =
    inPublic ||
    inCatalogFolder(folder.id, folders) ||
    inDesignFolder(folder.id, folders);
  const reportedThrough = curated
    ? undefined
    : asset !== null
      ? asset.inherited
      : sharing?.inherited;
  const walked = reportedThrough !== undefined;
  const inherited = walked
    ? undefined
    : asset !== null
      ? // DG-301: the folder's own access comes first, then what the folders above pass down.
        [
          {
            folder,
            rows: sharing
              ? inheritedRows(folder.id, sharing.grants, inPublic)
              : null,
          },
          ...(await readInherited(client, folder, folders, inPublic, signal)),
        ]
      : options.inherited && sharing !== null
        ? await readInherited(client, folder, folders, inPublic, signal)
        : undefined;
  // General access for a diagram needs it as it is now; one that cannot be read says nothing.
  const general =
    options.general && (document === null || current !== null)
      ? await readGeneralAccess({
          client,
          session,
          folder,
          folders,
          inPublic,
          inPersonal: options.general.inPersonal,
          manages,
          document: current?.value ?? null,
          signal,
        })
      : undefined;
  const through =
    (options.inherited || asset !== null) && reportedThrough
      ? { rows: reportedThrough, unreadable: [] }
      : inherited
        ? inheritedFromSources(inherited)
        : undefined;
  // DG-506: General access as one choice, where the person edits the grants it stands for.
  const edited = asset ? asset.grants : (sharing?.grants ?? null);
  const reportedGeneral = asset ? asset.generalAccess : sharing?.generalAccess;
  const choice =
    options.general && !curated && edited !== null
      ? {
          value: generalAccessOf({
            reported: reportedGeneral,
            kind: asset ? ("document" as const) : ("folder" as const),
            accessMode: sharing?.accessMode ?? folder.accessMode,
            grants: edited,
          }),
          reported: reportedGeneral !== undefined,
          kind: asset ? ("document" as const) : ("folder" as const),
          parent: asset
            ? { name: folder.name || null }
            : folder.parentId === null
              ? null
              : {
                  name:
                    folders.find((f) => f.id === folder.parentId)?.name || null,
                },
        }
      : undefined;
  const self = session?.subject.id ?? null;
  return {
    kind: "ready",
    folder,
    grants: asset ? asset.grants : (sharing?.grants ?? null),
    editable,
    inPublic,
    curated,
    ...(hidden ? { hidden } : {}),
    sharing:
      sharing && !asset
        ? { accessMode: sharing.accessMode, etag: sharing.etag }
        : null,
    asset: asset ? { etag: asset.etag } : null,
    coOwnsAbove:
      inPublic &&
      folder.parentId !== null &&
      coOwnsPublicFolder(self, folder.parentId, folders),
    owner,
    ...(inherited ? { inherited } : {}),
    ...(walked ? { inherited: [] } : {}),
    ...(through ? { through, above: folders } : {}),
    ...(general ? { general } : {}),
    ...(choice ? { choice } : {}),
  };
}

/**
 * DG-153 — a target's access, read-only, for a panel beside the dialog (the explorer's detail
 * card): read when the target changes, again on `retry`. The dialog keeps its own edit state.
 */
export function useAccessLoad(target: AccessTarget | null): {
  load: AccessLoad;
  retry: () => void;
} {
  const session = useManagedSession();
  const known = useKnownFolders();
  const knownRef = useRef(known);
  knownRef.current = known;
  const [load, setLoad] = useState<AccessLoad>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const folderId = target ? targetFolderId(target) : null;
  const documentId = target?.kind === "document" ? target.document.id : null;
  const visibility =
    target?.kind === "document" ? target.document.visibility : null;
  const ownerId = target?.kind === "document" ? target.document.ownerId : null;
  useEffect(() => {
    if (!folderId) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoad({ kind: "loading" });
    readAccess(
      managedClient(),
      session,
      folderId,
      knownRef.current,
      documentId === null
        ? null
        : {
            id: documentId,
            visibility: visibility ?? "private",
            ...(ownerId ? { ownerId } : {}),
          },
      signal,
    )
      .then((ready) => {
        if (!signal.aborted) setLoad(ready);
      })
      .catch((caught: unknown) => {
        if (signal.aborted || isAbort(caught)) return;
        setLoad({ kind: "error", message: managedErrorMessage(caught) });
      });
    return () => controller.abort();
  }, [folderId, documentId, visibility, ownerId, attempt, session]);
  return { load, retry: () => setAttempt((n) => n + 1) };
}

/** Whether the list will be editable, as far as the loaded folders tell before it is read. */
function expectEditable(
  session: Parameters<typeof managesFolder>[0],
  folder: ManagedFolder | undefined,
  known: readonly ManagedFolder[],
): boolean {
  return (
    folder !== undefined &&
    offered(session, "folder.manage") &&
    sharingOffered(folder) &&
    managesFolder(session, folder, known)
  );
}

/** Another of the host's dialogs this one hands over to. */
type HandOver = { kind: "access"; target: AccessTarget } | PublishRequest;

/**
 * Open another of the host's dialogs: a folder above's Access dialog (an inherited row's
 * Manage) or the existing Publish to Public flow. Loaded when used: the host renders this
 * dialog, so a static import would be a cycle.
 */
function openHostAction(request: HandOver): void {
  void import("./action-host").then(({ openAction }) => openAction(request));
}

/** Hides brand-ui's corner Close while a new owner is being chosen: one Cancel, no Close. */
export const NO_CORNER_CLOSE = "[&>[data-slot=dialog-close]]:hidden";

/**
 * DG-506: whether choosing `next` for General access asks first. Choosing away from Everyone
 * signed in removes its saved Reader grant, and nothing a person had is lost without asking
 * (DG-197, as removing a saved row asks); a value chosen in this edit only changes back.
 */
export function choiceAsksFirst(
  current: GeneralAccessValue,
  next: GeneralAccessValue,
  everyoneSaved: boolean,
): boolean {
  return everyoneSaved && current === "everyone" && next !== "everyone";
}

/**
 * DG-506: whether a listed row's role menu offers Make owner. Only where changing the diagram's
 * owner is offered (`offered`: the server gave the owner read, `readAccess`), to a person (never
 * a group or everyone), who is not its owner already nor the one already staged. A person just
 * added, not saved yet, may be made owner too: Done saves the people list first, then the owner,
 * and the server judges the owner change as it always has.
 */
export function makeOwnerOffered({
  offered,
  row,
  ownerSubjectId,
  staged,
}: {
  offered: boolean;
  row: Pick<AccessRow, "principal">;
  ownerSubjectId: string | null;
  staged: Pick<PrincipalDisplay, "objectId"> | null;
}): boolean {
  return (
    offered &&
    row.principal.type === "user" &&
    row.principal.subjectId !== ownerSubjectId &&
    staged?.objectId !== row.principal.objectId
  );
}

export function AccessDialog({
  target,
  onOpenChange,
  onCloseAutoFocus,
}: {
  target: AccessTarget | null;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes once the dialog has closed and released its focus trap. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const session = useManagedSession();
  const known = useKnownFolders();
  // Read when the dialog loads: a refresh of the folder lists must not reset an edit.
  const knownRef = useRef(known);
  knownRef.current = known;
  const [load, setLoad] = useState<AccessLoad>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [rows, setRows] = useState<AccessRow[]>([]);
  const [mode, setMode] = useState<ManagedFolder["accessMode"]>("inherited");
  // DG-506: General access, outside Public, Catalog and Design (`null`: not offered).
  const [choice, setChoice] = useState<GeneralAccessValue | null>(null);
  // Choosing away from a saved Everyone signed in asks first: the value waiting for the answer.
  const [choiceAsk, setChoiceAsk] = useState<GeneralAccessValue | null>(null);
  const [addRole, setAddRole] = useState<FolderRole>("reader");
  const [ask, setAsk] = useState<RowConfirm | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const [saving, setSaving] = useState(false);
  // DG-132: the last preview said this save locks people out; and whether that is understood.
  const [lockout, setLockout] = useState(false);
  const [lockoutAcknowledged, setLockoutAcknowledged] = useState(false);
  const [stagedOwner, setStagedOwner] = useState<PrincipalDisplay | null>(null);
  // DG-301: the parts the people added cannot see (`null`: not asked yet for this edit), and
  // the ones ticked to share too.
  const [parts, setParts] = useState<UnreadablePart[] | null>(null);
  const [partsChosen, setPartsChosen] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [ownerError, setOwnerError] = useState<string | null>(null);
  // A refusal that reloads the dialog keeps saying why once the reload is in.
  const ownerNotice = useRef<string | null>(null);
  const escape = useRef<(() => boolean) | null>(null);
  const idRef = useRef<HTMLInputElement>(null);
  const peopleId = useId();
  // Adding by directory ID is offered only once the server turns out to have no name search;
  // focus moves there when it was in the search box.
  const [searchAvailable, setSearchAvailable] = useState(true);
  const focusId = useRef(false);
  useEffect(() => {
    if (searchAvailable || !focusId.current) return;
    focusId.current = false;
    idRef.current?.focus();
  }, [searchAvailable]);
  const folderId = target ? targetFolderId(target) : null;
  const documentId = target?.kind === "document" ? target.document.id : null;
  const visibility =
    target?.kind === "document" ? target.document.visibility : null;
  const ownerId = target?.kind === "document" ? target.document.ownerId : null;
  // DG-591: the owner's download switch, staged like every other change here.
  const downloads = useDownloadSwitch(
    target?.kind === "document" ? target.document : null,
    undefined,
    attempt,
  );
  // Any further edit asks for the confirmation again.
  useEffect(() => {
    setConfirming(false);
    // DG-132: an edited list is a different save; Done asks the server again.
    setLockout(false);
    setLockoutAcknowledged(false);
    // DG-301: other people are other parts; Done asks again.
    setParts(null);
    setPartsChosen(new Set());
  }, [rows, mode, choice]);

  useEffect(() => {
    if (!folderId) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoad({ kind: "loading" });
    setSearchAvailable(true);
    setError(null);
    setStale(false);
    setAsk(null);
    setChoiceAsk(null);
    setStagedOwner(null);
    setOwnerError(null);
    (async () => {
      const ready = await readAccess(
        managedClient(),
        session,
        folderId,
        knownRef.current,
        documentId === null
          ? null
          : {
              id: documentId,
              visibility: visibility ?? "private",
              ...(ownerId ? { ownerId } : {}),
            },
        signal,
        {
          inherited: true,
          general: {
            inPersonal: inPersonalTree(managedNavStore.get(), folderId),
          },
          asset: true,
        },
      );
      if (signal.aborted) return;
      const { folder, grants, inPublic } = ready;
      const hiddenHere = ready.hidden === "here";
      const all = grants ? accessRows(grants, inPublic, hiddenHere) : [];
      // DG-506: Everyone signed in is the General access choice there, not a row.
      setRows(ready.choice ? splitEveryone(all).rows : all);
      setChoice(ready.choice?.value ?? null);
      setMode(ready.sharing?.accessMode ?? folder.accessMode);
      setAddRole(inPublic && !hiddenHere ? "folder-owner" : "reader");
      setOwnerError(ownerNotice.current);
      ownerNotice.current = null;
      setLoad(ready);
    })().catch((caught: unknown) => {
      if (signal.aborted || isAbort(caught)) return;
      setLoad({ kind: "error", message: managedErrorMessage(caught) });
    });
    return () => controller.abort();
  }, [folderId, documentId, visibility, ownerId, attempt, session]);

  const ready = load.kind === "ready" ? load : null;
  const editable = ready?.editable ?? false;
  const inPublic = ready?.inPublic ?? false;
  const curated = ready?.curated ?? false;
  const hiddenHere = ready?.hidden === "here";
  // Before the list is read, the size and title follow what the loaded folders tell.
  const targetFolder = !target
    ? undefined
    : target.kind === "folder"
      ? target.folder
      : known.find((f) => f.id === target.document.folderId);
  const assetMode = Boolean(ready?.asset);
  const editing = ready
    ? ready.editable
    : expectEditable(session, targetFolder, known) ||
      // DG-301: a diagram that may be shared on its own most likely opens as a form.
      (target?.kind === "document" &&
        targetFolder !== undefined &&
        assetSharingOffered({
          visibility: target.document.visibility,
          inPublic: inOpenAreaTree(targetFolder.id, known),
          inCatalog: inCatalogFolder(targetFolder.id, known),
        }));
  const ownerOffered = target?.kind === "document" && Boolean(ready?.owner);
  // Cancel and Done wherever something can change; otherwise a single Close.
  const form = editing || ownerOffered;
  const sharingTitle =
    editing &&
    target?.kind === "folder" &&
    !(ready ? ready.inPublic : inOpenAreaTree(target.folder.id, known));
  const title = !target
    ? ""
    : target.kind === "document"
      ? assetMode
        ? ASSET_ACCESS_LABELS.shareTitle(target.document.title)
        : ACCESS_LABELS.documentTitle(target.document.title)
      : sharingTitle
        ? SHARE_LABELS.title(sharedFolderLabel(target.folder).name)
        : // A colleague's shared Personal folder reads as it does in the sidebar.
          ACCESS_LABELS.folderTitle(sharedFolderLabel(target.folder).name);
  const description =
    target?.kind === "document"
      ? assetMode
        ? ASSET_ACCESS_LABELS.description
        : ACCESS_LABELS.documentDescription(accessNoun(target))
      : inPublic
        ? editable
          ? ready?.hidden === "here"
            ? ACCESS_LABELS.hiddenDescription
            : ready?.hidden === "inside"
              ? ACCESS_LABELS.insideHiddenDescription
              : ACCESS_LABELS.publicDescription
          : ready?.hidden === "here"
            ? ACCESS_LABELS.hiddenReadOnly
            : ready?.hidden === "inside"
              ? ACCESS_LABELS.insideHiddenReadOnly
              : ACCESS_LABELS.publicReadOnly
        : sharingTitle
          ? SHARE_LABELS.description
          : ACCESS_LABELS.folderDescription;

  const self = session?.subject.id ?? null;
  const tenantId = session?.subject.tenantId ?? null;
  const savedRows =
    ready?.grants && editable
      ? rowsToSave(accessRows(ready.grants, inPublic, hiddenHere))
      : [];
  // DG-506: the rows a save sends carry Everyone signed in's Reader row when that is chosen.
  const everyoneSaved = splitEveryone(savedRows).everyone !== null;
  const everyoneRow =
    splitEveryone(savedRows).everyone ??
    (tenantId ? newRow(everyoneSignedIn(tenantId), "reader") : null);
  const kept =
    choice !== null && everyoneRow
      ? rowsForChoice(rowsToSave(rows), choice, everyoneRow)
      : rowsToSave(rows);
  const savedMode = ready?.sharing?.accessMode;
  // The access mode changes only by the toggle (inside Catalog and Design) or the General
  // access choice, outside Public; an item has none (DG-301).
  const chosenMode =
    choice !== null && ready?.choice?.kind === "folder"
      ? accessModeFor(choice, savedMode ?? mode)
      : mode;
  const nextMode = inPublic || assetMode ? savedMode : chosenMode;
  const grantsSummary = editable
    ? changeSummary({
        before: savedRows,
        after: kept,
        modeBefore: savedMode,
        modeAfter: nextMode,
      })
    : null;
  const summary = changeSummary({
    before: savedRows,
    after: editable ? kept : [],
    modeBefore: editable ? savedMode : undefined,
    modeAfter: editable ? nextMode : undefined,
    owner: stagedOwner?.displayName ?? null,
  });
  const modeChanged =
    editable && !inPublic && !assetMode && chosenMode !== savedMode;
  const ownerSubjectId =
    target?.kind === "document"
      ? (ready?.owner?.ownerId ?? target.document.ownerId)
      : null;

  /** Whether `after` would end the person's management, and who would remain co-owner. */
  const leavingWith = (after: readonly AccessRow[]) => {
    // DG-301: an item's owner keeps managing it whoever else is listed.
    if (!ready?.grants || ready.asset)
      return { leaving: false, remaining: [] as string[] };
    const change = ownershipChange(self, ready.grants, after);
    return {
      leaving: confirmLeaving({
        leaving: change.leaving,
        inPublic: ready.inPublic,
        administrator: isAdministratorSession(session),
        coOwnsAbove: ready.coOwnsAbove ?? false,
      }),
      remaining: change.remaining,
    };
  };

  const add = (principal: PrincipalDisplay, role: FolderRole) =>
    setRows((current) => {
      const same = (row: AccessRow) =>
        row.principal.type === principal.type &&
        row.principal.objectId === principal.objectId;
      const existing = current.find(same);
      if (existing && !existing.inert) return current;
      const row = newRow(principal, role);
      // Inside Public a grant with no effect gives way to the Co-owner row that replaces it.
      return existing
        ? current.map((r) => (r === existing ? row : r))
        : [...current, row];
    });
  const dropRow = (key: string) => {
    // A person staged as the new owner and then removed is no longer the choice.
    const dropped = rows.find((r) => r.key === key);
    if (
      dropped &&
      stagedOwner &&
      dropped.principal.type === "user" &&
      dropped.principal.objectId === stagedOwner.objectId
    )
      setStagedOwner(null);
    setRows((current) => current.filter((r) => r.key !== key));
  };
  const setRole = (key: string, role: FolderRole) =>
    setRows((current) =>
      current.map((r) => (r.key === key ? { ...r, role } : r)),
    );

  /** The row's own confirmation, while one is open on it. */
  const askFor = (row: AccessRow): RowAsk | null => {
    if (ask?.key !== row.key) return null;
    const after =
      ask.kind === "remove"
        ? kept.filter((r) => r.key !== row.key)
        : kept.map((r) => (r.key === row.key ? { ...r, role: ask.role } : r));
    const leave = leavingWith(after);
    const name = row.principal.displayName;
    return {
      kind: ask.kind,
      message: leave.leaving
        ? SHARE_LABELS.confirmLeave(leave.remaining.join(", ") || "no one else")
        : ask.kind === "remove"
          ? PEOPLE_LABELS.removeConfirm(name)
          : PEOPLE_LABELS.demoteConfirm(name, ROLE_LABELS[ask.role]),
      onConfirm: () => {
        if (ask.kind === "remove") dropRow(row.key);
        else setRole(row.key, ask.role);
        setAsk(null);
      },
      onKeep: () => setAsk(null),
    };
  };

  const close = () => onOpenChange(false);
  /** Hand over to another dialog: unsaved changes here are dropped, as Cancel drops them. */
  const handOver = (request: HandOver) => {
    close();
    openHostAction(request);
  };
  const manage = (id: string) => {
    const above =
      ready?.inherited?.find((source) => source.folder.id === id)?.folder ??
      ready?.above?.find((folder) => folder.id === id);
    if (above)
      handOver({
        kind: "access",
        target: { kind: "folder", folder: above },
      });
  };

  /** Read the people list again after a save whose owner change was then refused. */
  const reloadSharing = async (
    folder: ManagedFolder,
    inPublicNow: boolean,
    hiddenNow: boolean,
  ) => {
    const fresh = await loadSharing(managedClient(), folder.id);
    const all = accessRows(fresh.grants, inPublicNow, hiddenNow);
    const chosen = ready?.choice?.kind === "folder";
    setRows(chosen ? splitEveryone(all).rows : all);
    if (chosen)
      setChoice(
        generalAccessOf({
          reported: fresh.generalAccess,
          kind: "folder",
          accessMode: fresh.accessMode,
          grants: fresh.grants,
        }),
      );
    setMode(fresh.accessMode);
    setLoad((current) =>
      current.kind === "ready"
        ? {
            ...current,
            grants: fresh.grants,
            sharing: { accessMode: fresh.accessMode, etag: fresh.etag },
          }
        : current,
    );
  };

  /**
   * DG-591: writes a changed download switch, always before every other write: a later write may
   * take away the right to set it (a new owner). `false`: refused, so nothing else is written.
   */
  const saveSwitch = async () => {
    const result = await downloads.save();
    if (result && "refused" in result) {
      setSaving(false);
      setStale(false);
      setError(result.refused);
      return false;
    }
    if (!result) return null;
    toast.success(
      result.allowed ? DOWNLOAD_SWITCH_LABELS.on : DOWNLOAD_SWITCH_LABELS.off,
    );
    // The switch and the item's own people share one version: our own write moves their tag on.
    // A tag that already differed is someone else's change and must still clash.
    const { from, etag } = result;
    if (etag)
      setLoad((current) =>
        current.kind === "ready" && current.asset?.etag === from
          ? { ...current, asset: { ...current.asset, etag } }
          : current,
      );
    return result;
  };

  /** A save of the people list that the server refused: say why and stay. */
  const sharingRefused = (caught: unknown) => {
    setSaving(false);
    setError(shareErrorMessage(caught));
    setSignIn(needsDirectorySignIn(caught));
    setStale(
      isManagedApiError(caught) &&
        ["conflict", "precondition-failed", "precondition-required"].includes(
          caught.code,
        ),
    );
  };

  const done = async () => {
    if (!ready || saving) return;
    // Nothing else changed: the switch is saved, or Done just closes.
    if (summary === null) {
      if (downloads.dirty) {
        setSaving(true);
        setError(null);
        if ((await saveSwitch()) === false) return;
        setSaving(false);
      }
      return close();
    }
    if (ready.asset && target?.kind === "document" && grantsSummary !== null)
      return void doneAsset(target.document.id, ready.asset.etag);
    const sharing = grantsSummary !== null ? (ready.sharing ?? null) : null;
    if (sharing) {
      // At least one person stays co-owner (`SetGrants` `owners`), inside Public too.
      if (grantsInput(chosenMode, kept).owners.length === 0)
        return setError(SHARE_LABELS.needOwner);
      // Ask first when the save moves the access boundary.
      if (!confirming && modeChanged) {
        setError(null);
        return setConfirming(true);
      }
      if (lockout && !lockoutAcknowledged) return;
    }
    setSaving(true);
    setError(null);
    setOwnerError(null);
    const client = managedClient();
    // The access mode read with this ETag (changed only by the toggle), never the sidebar's.
    const accessMode =
      ready.inPublic || !sharing ? sharing?.accessMode : chosenMode;
    // DG-132: ask once per edit whether this save locks people out of diagrams.
    if (sharing && accessMode && !lockout) {
      try {
        const preview = await client.previewGrants(
          ready.folder.id,
          grantsInput(accessMode, kept),
        );
        if (preview.locksOutDiagramUsers) {
          setSaving(false);
          setLockoutAcknowledged(false);
          return setLockout(true);
        }
      } catch (caught) {
        return sharingRefused(caught);
      }
    }
    if ((await saveSwitch()) === false) return;
    if (sharing && accessMode) {
      // DG-506: a server that reported General access takes the choice in its place.
      const generalAccess =
        choice !== null && ready.choice?.kind === "folder"
          ? generalToSend({
              reported: ready.choice.reported,
              choice,
              hasParent: ready.folder.parentId !== null,
            })
          : undefined;
      try {
        await saveSharing(
          client,
          ready.folder.id,
          { accessMode, etag: sharing.etag },
          kept,
          { acknowledgeLockout: lockout && lockoutAcknowledged, generalAccess },
        );
      } catch (caught) {
        return sharingRefused(caught);
      }
      // Owner decision 2026-10-11 (DG-133): every person this save added gets an email.
      const people = addedPeople(ready.grants ?? [], kept, self);
      if (session && people.length > 0)
        void emailAddedPeople(
          client,
          {
            subjectId: session.subject.id,
            folderId: ready.folder.id,
            people,
          },
          // DG-403: for the people not emailed, a note to pass on.
          {
            copy: {
              kind: "note",
              text: SHARE_EMAIL_LABELS.folderNote(
                ready.folder.name,
                window.location.origin,
              ),
            },
          },
        );
    }
    if (stagedOwner && target?.kind === "document" && ready.owner) {
      const outcome = await changeDocumentOwner(
        client,
        target.document.id,
        stagedOwner,
        ready.owner.etag,
      );
      if (outcome.kind === "refused") {
        setSaving(false);
        setStagedOwner(null);
        // The people list is saved by now: say so, and show it as it is.
        if (sharing && grantsSummary) {
          toast.success(grantsSummary);
          void managedNavActions.refreshAll();
        }
        if (outcome.reload) {
          ownerNotice.current = outcome.message;
          setAttempt((n) => n + 1);
          return;
        }
        setOwnerError(outcome.message);
        if (sharing)
          await reloadSharing(
            ready.folder,
            ready.inPublic,
            ready.hidden === "here",
          ).catch(() => setAttempt((n) => n + 1));
        return;
      }
    }
    setSaving(false);
    toast.success(summary);
    void managedNavActions.refreshAll();
    close();
  };

  /**
   * DG-301: Done for an item's own grants. A save that adds people first asks which parts they
   * cannot see; when there are any, the dialog lists them and the next Done shares.
   */
  const doneAsset = async (documentId: string, etag: string) => {
    if (!ready) return;
    const client = assetAccessClient();
    const added = addedPrincipals(savedRows, kept);
    setSaving(true);
    setError(null);
    setOwnerError(null);
    if (parts === null && added.length > 0) {
      const found = await client
        .unreadableParts(
          documentId,
          added.map((row) => row.principal),
        )
        // The question is a courtesy: when it cannot be answered, the share goes ahead.
        .catch(() => [] as UnreadablePart[]);
      setParts(found);
      if (found.length > 0) {
        setSaving(false);
        return;
      }
    }
    const switched = await saveSwitch();
    if (switched === false) return;
    try {
      const saved = await client.setAccess(
        documentId,
        kept,
        // Our own switch write moved the version on, unless it had already moved.
        switched?.from === etag ? (switched.etag ?? etag) : etag,
      );
      // DG-315: the item's menus offer Publish… once someone else reads it.
      noteDocumentGrants(documentId, saved.grants, saved.etag);
    } catch (caught) {
      return sharingRefused(caught);
    }
    // Owner decision 2026-10-11 (DG-133), DG-301: every person added gets the email, naming it.
    const people = addedPeople(ready.grants ?? [], kept, self);
    if (session && people.length > 0)
      void emailAddedPeople(
        {
          sendShareEmail: (_, recipients) =>
            client.sendShareEmail(documentId, recipients),
        },
        { subjectId: session.subject.id, folderId: ready.folder.id, people },
        // The consent round trip resumes folder emails only; an item's is sent or not now.
        // DG-403: for the people not emailed, the item's own address to pass on.
        {
          askConsent: false,
          copy: {
            kind: "link",
            text: `${window.location.origin}${window.location.pathname}#m/doc/${documentId}`,
          },
        },
      );
    const chosen = (parts ?? []).filter((part) => partsChosen.has(part.id));
    if (chosen.length > 0) {
      const outcome = await sharePartsToo(client, chosen, added);
      if (outcome.shared > 0)
        toast.success(ASSET_ACCESS_LABELS.partsDone(outcome.shared));
      if (outcome.failed.length > 0)
        toast.error(
          ASSET_ACCESS_LABELS.partsFailed(
            outcome.failed.map((title) => `“${title}”`).join(", "),
          ),
        );
    }
    if (stagedOwner && target?.kind === "document" && ready.owner) {
      const outcome = await changeDocumentOwner(
        managedClient(),
        documentId,
        stagedOwner,
        ready.owner.etag,
      );
      if (outcome.kind === "refused") {
        setSaving(false);
        setStagedOwner(null);
        if (grantsSummary) toast.success(grantsSummary);
        void managedNavActions.refreshAll();
        ownerNotice.current = outcome.message;
        setAttempt((n) => n + 1);
        return;
      }
    }
    setSaving(false);
    toast.success(summary ?? grantsSummary ?? "");
    void managedNavActions.refreshAll();
    close();
  };

  const shownTarget =
    target?.kind === "document" && ready?.owner
      ? {
          ...target,
          document: { ...target.document, ownerId: ready.owner.ownerId },
        }
      : target;
  // DG-506: without an editable list no role menu offers Make owner; the search does. Public,
  // Catalog and Design keep the search (lead reading 4): adding someone there to make them
  // owner would grant them the whole folder first.
  const ownerSearch = !editable || curated;
  const changeOwner =
    target?.kind === "document" && ready?.owner ? (
      <ChangeOwner
        folderId={ready.folder.id}
        documentId={target.document.id}
        search={ownerSearch}
        staged={stagedOwner}
        onStage={(person) => {
          setStagedOwner(person);
          setOwnerError(null);
        }}
        error={ownerError}
      />
    ) : null;
  const generalChoice =
    ready?.choice && choice !== null
      ? {
          value: choice,
          options: generalOptions({
            kind: ready.choice.kind,
            curated: false,
            parent: ready.choice.parent,
            current: ready.choice.value,
          }),
          ...(editable
            ? {
                onChange: (next: GeneralAccessValue) => {
                  // DG-197: nothing a person had is lost without asking; the saved Everyone
                  // signed in grant goes only once that is confirmed.
                  if (choiceAsksFirst(choice, next, everyoneSaved))
                    return setChoiceAsk(next);
                  setChoiceAsk(null);
                  setChoice(next);
                },
                ask:
                  choiceAsk === null
                    ? null
                    : {
                        message: PEOPLE_LABELS.removeConfirm(
                          CHOICE_LABELS.everyone,
                        ),
                        confirm: PEOPLE_LABELS.removeAction,
                        keep: PEOPLE_LABELS.keep,
                        onConfirm: () => {
                          setChoice(choiceAsk);
                          setChoiceAsk(null);
                        },
                        onKeep: () => setChoiceAsk(null),
                      },
              }
            : {}),
        }
      : undefined;
  const general =
    ready?.general || generalChoice ? (
      <GeneralAccessSection
        general={ready?.general ?? { kind: "listed", publish: null }}
        onPublish={handOver}
        choice={generalChoice}
      />
    ) : null;

  const partsOffer =
    parts && parts.length > 0 ? (
      <section
        data-slot="share-parts"
        aria-labelledby={`${peopleId}-parts`}
        className="flex max-h-48 shrink-0 flex-col gap-2 overflow-y-auto rounded-md border border-border p-3"
      >
        <h3 id={`${peopleId}-parts`} className="font-medium">
          {ASSET_ACCESS_LABELS.partsTitle}
        </h3>
        <Text variant="meta" tone="muted">
          {ASSET_ACCESS_LABELS.partsHint(parts.length)}
        </Text>
        <ul className="flex flex-col gap-2">
          {parts.map((part) => {
            const boxId = `${peopleId}-part-${part.id}`;
            const shareable = part.canShare !== false;
            return (
              <li
                key={part.id}
                data-slot="share-part"
                className="flex items-start gap-2"
              >
                {shareable ? (
                  <Checkbox
                    id={boxId}
                    checked={partsChosen.has(part.id)}
                    disabled={saving}
                    onCheckedChange={(value) =>
                      setPartsChosen((current) => {
                        const next = new Set(current);
                        if (value === true) next.add(part.id);
                        else next.delete(part.id);
                        return next;
                      })
                    }
                  />
                ) : null}
                <span className="flex min-w-0 flex-col">
                  {shareable ? (
                    <Label htmlFor={boxId}>
                      {ASSET_ACCESS_LABELS.sharePart(part.title)}
                    </Label>
                  ) : (
                    <span className="truncate">{part.title}</span>
                  )}
                  <Text variant="meta" tone="muted">
                    {shareable
                      ? (PART_KIND_LABELS[part.kind] ?? part.kind)
                      : ASSET_ACCESS_LABELS.partNotShareable}
                  </Text>
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    ) : null;

  const alerts = (
    <>
      {partsOffer}
      {confirming && modeChanged ? (
        <Alert
          variant="warning"
          role="alert"
          data-slot="share-confirm"
          className="shrink-0"
        >
          <AlertDescription>
            {chosenMode === "restricted"
              ? SHARE_LABELS.confirmRestrict
              : SHARE_LABELS.confirmInherit}
          </AlertDescription>
        </Alert>
      ) : null}
      {lockout ? (
        <div className="shrink-0">
          <LockoutWarning
            acknowledged={lockoutAcknowledged}
            onAcknowledgedChange={setLockoutAcknowledged}
            disabled={saving}
          />
        </div>
      ) : null}
      {/* DG-506: an error is one quiet line, not a red box. */}
      {error ? (
        <div
          role="alert"
          data-slot="access-error"
          className="flex shrink-0 flex-col items-start gap-2"
        >
          <p className="flex items-start gap-2 text-meta text-destructive">
            <CircleAlert
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0"
            />
            {error}
          </p>
          {signIn ? <SignInAgainButton /> : null}
          {stale ? (
            // A labelled control that is not the accent: the gray plate.
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setAttempt((n) => n + 1)}
            >
              {SHARE_LABELS.reload}
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );

  let body: ReactNode = null;
  // DG-506: where a row's menu may offer Make owner (a diagram whose owner the server gave, outside
  // Public, Catalog and Design); DG-512 holds the inherited rows to the same rule.
  const rowMakeOwner =
    shownTarget?.kind === "document" && Boolean(ready?.owner) && !curated;
  if (shownTarget && ready && editable)
    body = (
      <>
        <AddPeople
          folderId={ready.folder.id}
          inPublic={ready.inPublic}
          hidden={ready.hidden === "here"}
          rows={rows}
          role={addRole}
          onRole={setAddRole}
          onAdd={add}
          escapeRef={escape}
          onUnavailable={(hadFocus) => {
            focusId.current = hadFocus;
            setSearchAvailable(false);
          }}
          documentId={
            assetMode && shownTarget.kind === "document"
              ? shownTarget.document.id
              : undefined
          }
        />
        {/* The add row stays put; everything below it scrolls. */}
        <div
          data-slot="access-scroll"
          className="-m-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-1"
        >
          <AccessFacts target={shownTarget} load={ready} selfId={self} />
          {changeOwner}
          <section aria-labelledby={peopleId} className="flex flex-col gap-2">
            <PeopleHeading id={peopleId} target={shownTarget} />
            <ul className="flex flex-col gap-2">
              {ready.inPublic ? (
                <LockedRows hidden={ready.hidden !== undefined} />
              ) : null}
              {rows.map((row) => (
                <PersonRow
                  key={row.key}
                  row={row}
                  inPublic={ready.inPublic}
                  hidden={ready.hidden === "here"}
                  owner={
                    ownerSubjectId !== null &&
                    row.principal.subjectId === ownerSubjectId
                  }
                  ask={askFor(row)}
                  onRole={(role) =>
                    asksFirst(row, { kind: "role", role })
                      ? setAsk({ key: row.key, kind: "demote", role })
                      : setRole(row.key, role)
                  }
                  onRemove={() =>
                    asksFirst(row, { kind: "remove" })
                      ? setAsk({ key: row.key, kind: "remove" })
                      : dropRow(row.key)
                  }
                  onMakeOwner={
                    // DG-506: hand the diagram to a listed person from the row's menu, one
                    // just added too.
                    makeOwnerOffered({
                      offered: rowMakeOwner,
                      row,
                      ownerSubjectId,
                      staged: stagedOwner,
                    })
                      ? () => {
                          setStagedOwner(row.principal);
                          setOwnerError(null);
                        }
                      : undefined
                  }
                />
              ))}
              {ready.through ? (
                <InheritedRows
                  rows={visibleInherited(ready.through.rows, kept)}
                  unreadable={ready.through.unreadable}
                  ownerSubjectId={ownerSubjectId}
                  onManage={manage}
                  makeOwner={(row) =>
                    // DG-512: a person who reaches it through a folder above may be made owner
                    // too, under the same rule as a listed row; no grant is written to do it.
                    makeOwnerOffered({
                      offered: rowMakeOwner,
                      row,
                      ownerSubjectId,
                      staged: stagedOwner,
                    })
                      ? () => {
                          setStagedOwner(row.principal);
                          setOwnerError(null);
                        }
                      : undefined
                  }
                />
              ) : null}
            </ul>
            {kept.length === 0 ? (
              <Text tone="muted">
                {ready.inPublic
                  ? PEOPLE_LABELS.noCoOwners
                  : PEOPLE_LABELS.empty}
              </Text>
            ) : null}
          </section>
          {/* Inside Catalog and Design the folder keeps its Restricted toggle and the Add
              everyone button; elsewhere outside Public they are General access (DG-506). */}
          {!ready.inPublic && !ready.asset && !ready.choice ? (
            <div data-slot="share-restricted" className="flex flex-col gap-2">
              <span className="flex items-start gap-2">
                <Checkbox
                  id="share-restricted-box"
                  checked={mode === "restricted"}
                  onCheckedChange={(value) =>
                    setMode(value === true ? "restricted" : "inherited")
                  }
                />
                <Label
                  id="share-restricted"
                  htmlFor="share-restricted-box"
                  className="font-medium"
                >
                  {SHARE_LABELS.restrictedLabel}
                </Label>
              </span>
              <Text variant="meta" tone="muted">
                {mode === "restricted"
                  ? SHARE_LABELS.restrictedHint
                  : SHARE_LABELS.inheritedHint}
              </Text>
            </div>
          ) : null}
          {!ready.inPublic && !ready.choice && tenantId ? (
            <AddEveryone
              tenantId={tenantId}
              rows={rows}
              onAdd={(everyone) => add(everyone, "reader")}
            />
          ) : null}
          {tenantId && !searchAvailable ? (
            <AddById
              inputRef={idRef}
              existing={rows}
              onAdd={(objectId) =>
                add(
                  {
                    type: "user",
                    tenantId,
                    objectId,
                    displayName: SHARE_LABELS.newPerson(objectId),
                    subjectId: null,
                  },
                  addRole,
                )
              }
            />
          ) : null}
          {general}
          <DownloadSwitchSection state={downloads} disabled={saving} />
        </div>
        {alerts}
      </>
    );
  else if (shownTarget)
    body = (
      <>
        <AccessBody
          target={shownTarget}
          load={load}
          selfId={self}
          onRetry={() => setAttempt((n) => n + 1)}
          onManage={manage}
        />
        {changeOwner}
        {general}
        {alerts}
      </>
    );

  // DG-511: the search alone is not a choice; the corner Close stays until a new owner is staged.
  const ownerChoosing = Boolean(changeOwner) && stagedOwner !== null;
  const className = cn(
    // One size while results and rows come and go; capped by the viewport.
    editing && "h-[600px]",
    // Only while a new owner is staged, one way out: Done or Keep the current owner.
    ownerChoosing && NO_CORNER_CLOSE,
  );
  const bodyClassName = editable
    ? "flex flex-col gap-4 overflow-hidden"
    : "flex flex-col gap-4";
  const onEscapeKeyDown = (event: KeyboardEvent) => {
    // Escape closes the search results first; the next one closes the dialog.
    if (escape.current?.()) event.preventDefault();
  };
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      {form ? (
        <DialogShell
          data-slot="managed-access"
          size="lg"
          variant="form"
          title={title}
          description={description}
          className={className}
          bodyClassName={bodyClassName}
          onEscapeKeyDown={onEscapeKeyDown}
          onCloseAutoFocus={onCloseAutoFocus}
          secondary={{ label: ACCESS_LABELS.cancel }}
          primary={{
            label: saving
              ? ACCESS_LABELS.saving
              : confirming && modeChanged
                ? ACCESS_LABELS.confirmSave
                : parts && parts.length > 0
                  ? ASSET_ACCESS_LABELS.confirmShare
                  : ACCESS_LABELS.done,
            disabled: !ready || (lockout && !lockoutAcknowledged),
            busy: saving,
            slot: "access-done",
            onClick: () => void done(),
          }}
        >
          {body}
        </DialogShell>
      ) : (
        <DialogShell
          data-slot="managed-access"
          size="lg"
          variant="read-only"
          title={title}
          description={description}
          className={className}
          bodyClassName={bodyClassName}
          onEscapeKeyDown={onEscapeKeyDown}
          onCloseAutoFocus={onCloseAutoFocus}
          closeLabel={ACCESS_LABELS.close}
        >
          {body}
        </DialogShell>
      )}
    </Dialog>
  );
}

/**
 * Who owns the diagram, with the person's avatar (owner rule: every person shown has one). An
 * owner the server did not name is not a person shown, so it has none.
 */
function OwnerFact({
  document,
  selfId,
}: {
  document: Extract<AccessTarget, { kind: "document" }>["document"];
  selfId: string | null;
}) {
  const session = useManagedSession();
  const self = selfId !== null && document.ownerId === selfId;
  const named = !self && document.owner?.id === document.ownerId;
  const noun = accessNoun({ kind: "document", document });
  const line = self
    ? ACCESS_LABELS.youOwnDiagram(noun)
    : named && document.owner
      ? ACCESS_LABELS.diagramOwner(document.owner.displayName, noun)
      : ACCESS_LABELS.diagramOwnerUnnamed(noun);
  if (!self && !(named && document.owner))
    return <Text tone="muted">{line}</Text>;
  return (
    <span className="flex items-center gap-2" data-slot="diagram-owner">
      <PersonButton
        person={{
          subjectId: document.ownerId,
          // The line says "You"; the card is titled with the name.
          name: self
            ? (session?.subject.displayName ?? "You")
            : (document.owner?.displayName ?? ""),
        }}
        place="owner"
        // The reader's own sentence names nobody.
        line={self ? line : ACCESS_LABELS.diagramOwnerCard(noun)}
      />
      <Text tone="muted">{line}</Text>
    </span>
  );
}

const isPlace = (target: AccessTarget) =>
  target.kind === "document" && target.place === true;

function PeopleHeading({ id, target }: { id: string; target: AccessTarget }) {
  return (
    <>
      <h3 id={id} className="font-medium">
        {isPlace(target) ? ACCESS_LABELS.placePeople : ACCESS_LABELS.people}
      </h3>
      {isPlace(target) ? (
        <Text tone="muted" data-slot="access-place-note">
          {ACCESS_LABELS.placeNote}
        </Text>
      ) : null}
    </>
  );
}

/** The facts about a diagram and its folder that stand above the people list. */
function AccessFacts({
  target,
  load,
  selfId,
}: {
  target: AccessTarget;
  load: Extract<AccessLoad, { kind: "ready" }>;
  selfId: string | null;
}) {
  return (
    <>
      {target.kind === "document" && !load.folderUnreadable ? (
        <Text>
          {ACCESS_LABELS.inFolder(load.folder.name, accessNoun(target))}
        </Text>
      ) : null}
      {target.kind === "document" &&
      target.document.visibility === "private" ? (
        <Text tone="muted">{ACCESS_LABELS.privateDraft}</Text>
      ) : null}
      {target.kind === "document" ? (
        <OwnerFact document={target.document} selfId={selfId} />
      ) : null}
    </>
  );
}

/**
 * The read-only dialog for a target in a given load state (rendered by the render tests): the
 * facts, then who has access when the person may see it (inside Public with the two rows nobody
 * is listed for, then the access the folders above pass down), or who decides.
 */
export function AccessBody({
  target,
  load,
  selfId,
  onRetry,
  onManage,
}: {
  target: AccessTarget;
  load: AccessLoad;
  selfId: string | null;
  onRetry: () => void;
  /** Opens a folder above's own Access dialog from its inherited rows. */
  onManage?: (folderId: string) => void;
}) {
  // Shown in the dialog and beside it (the explorer's detail card): its own heading id.
  const peopleId = useId();
  if (load.kind === "loading")
    return <StatePanel kind="loading" title={ACCESS_LABELS.loading} />;
  if (load.kind === "error")
    return (
      <StatePanel
        kind="error"
        title={ACCESS_LABELS.failed}
        description={load.message}
        actions={<Button onClick={onRetry}>{ACCESS_LABELS.retry}</Button>}
      />
    );
  const inPublic = load.inPublic === true;
  // The root and the fixed folders of Public list nobody: what they record counts for nothing.
  const allRows =
    load.grants !== null && !(inPublic && load.folder.slot !== undefined)
      ? accessRows(load.grants, inPublic, load.hidden === "here")
      : [];
  // DG-506: Everyone signed in is the General access choice there, not a row.
  const listedRows = load.choice ? splitEveryone(allRows).rows : allRows;
  const through = {
    rows: visibleInherited(load.through?.rows ?? [], allRows),
    unreadable: load.through?.unreadable ?? [],
  };
  const inherited = [...through.rows, ...through.unreadable];
  const ownerSubjectId =
    target.kind === "document" ? target.document.ownerId : null;
  return (
    <>
      <AccessFacts target={target} load={load} selfId={selfId} />
      {!inPublic && load.grants !== null && owners(load.grants).length > 0 ? (
        <Text data-slot="managed-access-owners">
          {ACCESS_LABELS.folderOwners(owners(load.grants).join(", "))}
        </Text>
      ) : null}
      {load.folder.accessMode === "restricted" ? (
        <Text tone="muted" className="flex items-start gap-2">
          <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{ACCESS_LABELS.restricted}</span>
        </Text>
      ) : null}
      {load.grants !== null || inPublic ? (
        <section aria-labelledby={peopleId} className="flex flex-col gap-2">
          <PeopleHeading id={peopleId} target={target} />
          {!inPublic && listedRows.length === 0 && inherited.length === 0 ? (
            <Text tone="muted">{ACCESS_LABELS.onlyYou}</Text>
          ) : (
            <ul className="flex flex-col gap-2">
              {inPublic ? (
                <LockedRows hidden={load.hidden !== undefined} />
              ) : null}
              {listedRows.map((row) => (
                <PersonRow
                  key={row.key}
                  row={row}
                  inPublic={inPublic}
                  hidden={load.hidden === "here"}
                  owner={
                    ownerSubjectId !== null &&
                    row.principal.subjectId === ownerSubjectId
                  }
                />
              ))}
              {inherited.length > 0 ? (
                <InheritedRows
                  rows={through.rows}
                  unreadable={through.unreadable}
                  ownerSubjectId={ownerSubjectId}
                  onManage={onManage}
                />
              ) : null}
            </ul>
          )}
        </section>
      ) : null}
      {load.grants === null ? (
        <>
          {isPlace(target) && !inPublic ? (
            <PeopleHeading id={peopleId} target={target} />
          ) : null}
          <Text tone="muted">{ACCESS_LABELS.ownersOnly}</Text>
          {load.folder.ownerDisplay ? (
            <Text variant="meta" tone="muted">
              {ACCESS_LABELS.ownedBy(load.folder.ownerDisplay)}
            </Text>
          ) : null}
        </>
      ) : null}
    </>
  );
}
