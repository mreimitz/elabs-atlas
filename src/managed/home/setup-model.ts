/**
 * DG-491: what the new user's Home slots decide before they draw. Pure: no React, no network.
 *
 * - `setupSteps`, `setupProgress` and `setupVisible` read the setup facts (`GET /api/v1/me/setup`,
 *   draft contract section 7): the list ticks from stored facts and is absent once all four are
 *   done or the person hid it, in every person state.
 * - `CONNECT_ASSISTANT_TARGET` is the one address both "Connect an assistant" links use.
 * - `pickExamples` takes the newest publication of each kind from Public's Examples folder.
 * - `sharedWithYouRows` joins the since read's share rows with the shared listing.
 */
import { toHash } from "../../routes/use-hash";
import type {
  DocumentKind,
  ManagedFolder,
  PublishedDocumentItem,
  SetupFacts,
  SinceRow,
} from "../guards";

/** The words of the new user's slots, in one place (`conventions/i18n-strings`). */
export const START_HERE_LABELS = {
  title: "Start here",
  description: "Three ways to get your first asset into Atlas.",
  assistantTitle: "Ask your assistant",
  assistantText:
    "Connect an assistant, then ask it to draw your first diagram.",
  assistantAction: "Connect an assistant",
  templateTitle: "Start from a template",
  templateText: "Pick a ready-made diagram or document and make it yours.",
  templateAction: "Browse templates",
  importTitle: "Bring what you have",
  importText: "Import a YAML, PDF or Office file as your first draft.",
  importAction: "Import a file",
} as const;

export const EXAMPLES_LABELS = {
  title: "See what good looks like",
  description:
    "One approved example of each kind. Open it, present it, or copy it as your start.",
  all: "All examples",
} as const;

export const SETUP_LABELS = {
  title: "Get set up",
  progress: (done: number, total: number) => `${done} of ${total} done`,
  progressLabel: "Setup progress",
  hide: "Hide this list",
  signedIn: "Signed in with your company account",
  connect: "Connect an assistant",
  connectLink: "Open connection settings",
  firstAsset: "Create or import your first asset",
  follow: "Follow a project or product",
  done: "Done",
  open: "Not done yet",
} as const;

export const SHARED_LABELS = {
  title: "Shared with you",
  line: "Shared with you",
} as const;

export const PROJECTS_LABELS = {
  title: "Active projects",
  board: "Board",
  follow: "Follow",
  unknownOwner: "Unknown owner",
} as const;

/**
 * Where "Connect an assistant" goes, for Start here's button and Get set up's link alike:
 * Settings on the MCP tab, whose first section after the server address is the personal key
 * (`#settings&tab=mcp`, the tab address DG-495 added).
 */
export const CONNECT_ASSISTANT_TARGET = toHash({
  kind: "settings",
  tab: "mcp",
});

// ── Get set up ──────────────────────────────────────────────────────────────────────────

export type SetupStepId = "signedIn" | "connect" | "firstAsset" | "follow";

export interface SetupStep {
  id: SetupStepId;
  label: string;
  done: boolean;
  /** Only the connect step has a link: its words and where it goes. */
  link?: { label: string; href: string };
}

/** The four steps in order; each is ticked by the fact the server derived for it. */
export function setupSteps(facts: SetupFacts): SetupStep[] {
  return [
    { id: "signedIn", label: SETUP_LABELS.signedIn, done: facts.signedIn },
    {
      id: "connect",
      label: SETUP_LABELS.connect,
      done: facts.hasKey,
      link: {
        label: SETUP_LABELS.connectLink,
        href: CONNECT_ASSISTANT_TARGET,
      },
    },
    {
      id: "firstAsset",
      label: SETUP_LABELS.firstAsset,
      done: facts.ownsAsset,
    },
    { id: "follow", label: SETUP_LABELS.follow, done: facts.follows },
  ];
}

export function setupProgress(facts: SetupFacts): {
  done: number;
  total: number;
} {
  const steps = setupSteps(facts);
  return { done: steps.filter((s) => s.done).length, total: steps.length };
}

/** The card shows until all four steps are done or the person hid it; any person state. */
export function setupVisible(facts: SetupFacts | null): boolean {
  if (!facts || facts.hidden) return false;
  const { done, total } = setupProgress(facts);
  return done < total;
}

// ── See what good looks like ────────────────────────────────────────────────────────────

/** The kinds an example can be, in the order the cards show. */
export const EXAMPLE_KINDS = ["diagram", "doc", "story", "product"] as const;
export const EXAMPLE_KIND_COUNT = EXAMPLE_KINDS.length;

/** Whether the folder is the one with this slot or below it, among the loaded folders. */
function underSlot(
  folderId: string,
  folders: readonly Pick<ManagedFolder, "id" | "parentId" | "slot">[],
  slot: string,
): boolean {
  const byId = new Map(folders.map((f) => [f.id, f]));
  let current = byId.get(folderId);
  for (let depth = 0; current && depth < 64; depth += 1) {
    if (current.slot === slot) return true;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return false;
}

/**
 * One publication per kind from Public's Examples folder (and below it): the newest of each kind.
 * A kind without an example is left out; no example at all gives an empty list, and the row is
 * absent.
 */
export function pickExamples(
  items: readonly PublishedDocumentItem[],
  folders: readonly Pick<ManagedFolder, "id" | "parentId" | "slot">[],
): PublishedDocumentItem[] {
  const inExamples = items.filter((item) =>
    underSlot(item.folderId, folders, "public-examples"),
  );
  const picked: PublishedDocumentItem[] = [];
  for (const kind of EXAMPLE_KINDS) {
    const newest = inExamples
      .filter((item) => item.kind === kind)
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0];
    if (newest) picked.push(newest);
  }
  return picked;
}

// ── Shared with you ─────────────────────────────────────────────────────────────────────

/**
 * A list slot with no rows is absent, not an empty box (image 02 shows no empty state): once its
 * read answered and holds nothing, the slot is left out. While loading or failed it is drawn.
 */
export function absentWhenEmpty(ready: boolean, count: number): boolean {
  return ready && count === 0;
}

export const SHARED_ROWS = 3;

export interface SharedRow {
  id: string;
  title: string;
  /** Known from the shared listing only; a since row carries no kind. */
  kind: DocumentKind;
}

/**
 * Documents shared with the person: the since read's `document-shared` rows first (the newest
 * shares), then the shared listing, one row per document, at most `limit`. Folder shares and the
 * sharer's name are left out.
 */
export function sharedWithYouRows(
  since: readonly Pick<SinceRow, "kind" | "target">[],
  shared: readonly { id: string; title: string; kind: DocumentKind }[],
  limit = SHARED_ROWS,
): SharedRow[] {
  const kinds = new Map(shared.map((d) => [d.id, d.kind]));
  const rows: SharedRow[] = [];
  const seen = new Set<string>();
  const add = (id: string, title: string, kind: DocumentKind) => {
    if (seen.has(id)) return;
    seen.add(id);
    rows.push({ id, title, kind });
  };
  for (const row of since) {
    if (row.kind === "document-shared" && row.target.type === "document")
      add(row.target.id, row.target.title, kinds.get(row.target.id) ?? "doc");
  }
  for (const doc of shared) add(doc.id, doc.title, doc.kind);
  return rows.slice(0, limit);
}
