/**
 * DG-197: what the Publish to Public step and the Suggest changes / Publish step say, as plain
 * data. No React and no store, so the rules are tested on their own:
 *
 * - `publicFolderTree`: the Public folders a document may go into, as the shared folder
 *   picker's tree (hosted folders are named by ID, as in the Create dialog).
 * - `mirrorFolderId`: the suggested Public folder, the one whose path matches the source's
 *   (Personal/Vendor → Public/Assets/Vendor or Public/Templates/Vendor), else the nearest folder above
 *   it that does, else the kind's own section (Assets for a diagram).
 * - `folderReviewers` and `reviewerText`: who may approve, from the server's rule (`policy.mjs`
 *   `reviewer` and `folderRole`): the target document's owner and the owners of its folder and
 *   the folders above it up to a restricted folder; inside Public, administrators and the
 *   co-owners of ordinary (not fixed) folders only. Names come from what the client already
 *   reads (a document's and a folder's first owner); other owners are counted, never guessed.
 * - `proposeStep`: the step's words and button: Publish now for someone who may approve their
 *   own change, who is told so.
 */
import type { FolderNode } from "../home/starters";
import type { ManagedClient } from "./client";
import type {
  DocumentKind,
  FolderSlot,
  ManagedDocument,
  ManagedFolder,
  Proposal,
  SubjectDisplay,
} from "./guards";
import type { DestinationOption } from "./move-dialog";
import { newUuid } from "./uuid";

/** Depth-first destination options (`publicDestinations`) as a folder tree, keyed by ID. */
export function publicFolderTree(
  options: readonly DestinationOption[],
): FolderNode[] {
  const roots: FolderNode[] = [];
  const stack: FolderNode[] = [];
  for (const option of options) {
    const node: FolderNode = {
      path: option.folder.id,
      name: option.label,
      children: [],
    };
    stack.length = Math.min(stack.length, option.depth);
    const parent = stack[stack.length - 1];
    if (option.depth === 0 || !parent) roots.push(node);
    else parent.children.push(node);
    stack.push(node);
  }
  return roots;
}

/**
 * The fixed folder each kind is suggested into, and whose subfolders are matched by name after
 * the section level (DG-297, DG-298: Assets for every kind it takes; DG-323: a story design's is
 * Design › Story designs, the one section `PUBLIC_SLOTS` offers it).
 */
const KIND_MIRROR_SLOTS: Partial<Record<DocumentKind, FolderSlot>> = {
  diagram: "public-assets",
  doc: "public-assets",
  image: "public-assets",
  story: "public-assets",
  component: "public-assets",
  "story-template": "design-stories",
  theme: "design-themes",
  "catalog-entry": "catalog-root",
  project: "public-projects",
  product: "public-products",
};

const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** `folderId` and the folders above it, innermost first; stops where a parent is not loaded. */
export function folderChain(
  folders: readonly ManagedFolder[],
  folderId: string,
): ManagedFolder[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const chain: ManagedFolder[] = [];
  let folder = byId.get(folderId);
  while (folder && chain.length < 33 && !chain.includes(folder)) {
    chain.push(folder);
    folder = folder.parentId ? byId.get(folder.parentId) : undefined;
  }
  return chain;
}

/**
 * The offered Public folder that mirrors `sourceFolderId`: each folder of its path below the
 * Personal root by name (any case), as deep as it matches, first among the offered sections,
 * then among the subfolders of the kind's own section (DG-298: Personal/Diagrams/Vendor mirrors
 * Public/Assets/Diagrams/Vendor, the former Public/Diagrams). Where not even the first level
 * matches (or the document sits at the Personal top), the fixed Public folder of its `kind`
 * when given and offered; "" when there is none or the source's folders are not loaded.
 */
export function mirrorFolderId(
  sourceFolderId: string,
  folders: readonly ManagedFolder[],
  options: readonly DestinationOption[],
  kind?: DocumentKind,
): string {
  const chain = folderChain(folders, sourceFolderId);
  const root = chain[chain.length - 1];
  if (!root || root.parentId !== null) return "";
  // The path below the Personal root, outermost first.
  const path = chain.slice(0, -1).reverse();
  const wanted = kind ? KIND_MIRROR_SLOTS[kind] : undefined;
  const byKind =
    wanted === undefined
      ? ""
      : (options.find((o) => o.folder.slot === wanted)?.folder.id ?? "");
  const deepest = (start: readonly FolderNode[]): string => {
    let level = start;
    let found = "";
    for (const folder of path) {
      const match = level.find((node) => sameName(node.name, folder.name));
      if (!match) break;
      found = match.path;
      level = match.children;
    }
    return found;
  };
  const tree = publicFolderTree(options);
  const section = byKind
    ? tree.find((node) => node.path === byKind)
    : undefined;
  return deepest(tree) || (section ? deepest(section.children) : "") || byKind;
}

/** Who may approve a proposal, as far as the client knows it. */
export interface Reviewers {
  /** The signed-in person is one of them. */
  you: boolean;
  /** The target is in Public, where every administrator may approve. */
  administrators: boolean;
  /** The other reviewers known by name. */
  names: string[];
  /** Further owners the client knows only by ID. */
  others: number;
}

/**
 * The reviewers of a proposal into `folderId` (a new document there, Publish to Public), or to
 * the document `owner` owns there (Suggest changes). Null when the folder's walk to its area's
 * root is not loaded: the step then names no one rather than a part of them.
 */
export function folderReviewers(
  me: string | null,
  folders: readonly ManagedFolder[],
  folderId: string,
  owner?: { id: string; display?: SubjectDisplay | null },
): Reviewers | null {
  const chain = folderChain(folders, folderId);
  const root = chain[chain.length - 1];
  if (!root || root.parentId !== null) return null;
  const inPublic = root.slot === "public-root" || root.slot === "catalog-root";
  const ids: string[] = [];
  const names = new Map<string, string>();
  const add = (id: string, display?: SubjectDisplay | null) => {
    if (!ids.includes(id)) ids.push(id);
    if (display && display.id === id && display.displayName)
      names.set(id, display.displayName);
  };
  if (owner) add(owner.id, owner.display);
  for (const folder of chain) {
    // Inside Public only a co-owner of an ordinary folder approves, besides administrators.
    if (!inPublic || folder.slot === undefined)
      for (const id of folder.ownerIds) add(id, folder.owner);
    if (folder.accessMode === "restricted") break;
  }
  const you = me !== null && ids.includes(me);
  const rest = ids.filter((id) => id !== me);
  const named = rest.filter((id) => names.has(id));
  return {
    you,
    administrators: inPublic,
    names: named.map((id) => names.get(id) as string),
    others: rest.length - named.length,
  };
}

/** One list of alternatives: "A", "A or B", "A, B or C". */
function either(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`;
}

/** "Reviewed by you, Ann Lee or 2 other owners."; null when no reviewer is known. */
export function reviewerText(reviewers: Reviewers | null): string | null {
  if (!reviewers) return null;
  const parts = [
    ...(reviewers.you ? ["you"] : []),
    ...reviewers.names,
    ...(reviewers.administrators ? ["an administrator"] : []),
    ...(reviewers.others > 0
      ? [
          reviewers.others === 1
            ? "1 other owner"
            : `${reviewers.others} other owners`,
        ]
      : []),
  ];
  return parts.length > 0 ? `Reviewed by ${either(parts)}.` : null;
}

export const PUBLISH_STEP_LABELS = {
  /**
   * The button of someone who may approve their own change: proposes, then approves. Local, as
   * Publish now is in `folder-publications.ts`: the copy table refuses a label that another file
   * still spells out, and moving those files' labels is outside this change.
   */
  publishNow: "Publish now",
  publishing: "Publishing…",
  /** Someone who may approve their own change. */
  selfApproval:
    "You may approve your own change, so Publish now publishes this draft straight away. Everyone with access to the folder then sees it.",
  /** The revision the step proposes, as the history names it. */
  revision: (when: string, author: string | null) =>
    author ? `Draft saved ${when} by ${author}` : `Draft saved ${when}`,
  /** A private copy proposes to its original, whose owners the client has not loaded. */
  reviewersOfOriginal: "Reviewed by an owner of the original or of its folder.",
  /** A document published into Public proposes to its Public copy, not loaded either. */
  reviewersOfPublic:
    "Reviewed by an administrator or a co-owner of the Public folder.",
  /** Approval was refused or failed after the proposal was made. */
  notPublished: "Your change is proposed but not published yet.",
  published: (n: number) => `Published as version ${n}`,
} as const;

/** The step's button and its sentence about approval, for someone who may approve or not. */
export function proposeStep(approve: boolean): {
  primary: string;
  busy: string;
  selfApproval: string | null;
} {
  return approve
    ? {
        primary: PUBLISH_STEP_LABELS.publishNow,
        busy: PUBLISH_STEP_LABELS.publishing,
        selfApproval: PUBLISH_STEP_LABELS.selfApproval,
      }
    : { primary: "Submit", busy: "Submitting…", selfApproval: null };
}

export type PublishNowResult =
  // DG-593: `namesWritten` as the approval answered it.
  | { kind: "published"; number: number; namesWritten?: boolean }
  | { kind: "submitted"; error: unknown };

/**
 * Publish now, after the proposal is made: the review says whether the person may approve it,
 * then one approval with one Idempotency-Key (a dropped connection retries once with the same
 * key), as Publish component does. Any refusal leaves the proposal submitted, never lost.
 */
export async function approveOwnChange(
  client: Pick<ManagedClient, "getReview" | "approveProposal">,
  proposal: Pick<
    Proposal,
    "id" | "expectedPublicationId" | "submittedRevisionId" | "redrawDesign"
  >,
  idempotencyKey: () => string = newUuid,
): Promise<PublishNowResult> {
  // DG-610: a redrawn text is approved in the review, by someone who was shown it.
  if (proposal.redrawDesign) return { kind: "submitted", error: null };
  try {
    const review = await client.getReview(proposal.id);
    if (
      review.value.access.capabilities["publication.approve"]?.allowed !== true
    )
      return { kind: "submitted", error: null };
    const input = {
      expectedPublicationId: proposal.expectedPublicationId,
      submittedRevisionId: proposal.submittedRevisionId,
      comment: "",
    };
    const key = idempotencyKey();
    const approve = () =>
      client.approveProposal(proposal.id, input, review.etag, key);
    const { value } = await approve().catch((error: unknown) => {
      const network =
        typeof error === "object" &&
        error !== null &&
        (error as { code?: unknown }).code === "network";
      if (!network) throw error;
      return approve();
    });
    return {
      kind: "published",
      number: value.number,
      ...(value.namesWritten ? { namesWritten: true } : {}),
    };
  } catch (error) {
    return { kind: "submitted", error };
  }
}

/** The fields of the document the steps read. */
export type StepDocument = Pick<
  ManagedDocument,
  "id" | "kind" | "folderId" | "ownerId" | "owner" | "lineage" | "publishedAs"
>;
