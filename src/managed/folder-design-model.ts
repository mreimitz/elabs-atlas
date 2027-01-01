/**
 * DG-611: the pure logic behind the folder design system screens: what a folder banner says, what
 * Properties › Design offers, and the toasts of a move. No React and no network, so a unit test
 * runs it as it is. The server decides every value; this only words what it answered.
 */
import { folderChoice, FOLLOW } from "../spec/theme-resolution.mjs";
import {
  diagramTheme,
  namedDesign,
  setDesignName,
  setDiagramThemeChoice,
  type DesignKey,
} from "../story-player/compare/template-pin";
import type {
  ManagedFolder,
  DesignSystem,
  DesignSystemSummary,
  FolderDesignSystem,
} from "./guards";

export const FOLDER_DESIGN_LABELS = {
  banner: {
    own: "Design system of this folder",
    from: (folder: string) => `From ${folder}`,
    uses: "New work in this folder and its subfolders uses it.",
    counts: (follow: number, total: number, own: number) =>
      `${follow} of ${total} assets follow it; ${own} keep their own choice.`,
    /** The read stopped early: the figures are a floor, never a total. */
    countsPartial: (follow: number, own: number) =>
      `At least ${follow} assets follow it; at least ${own} keep their own choice.`,
    trashed:
      "The design system chosen for this folder is in the Trash. New work follows the next folder up, or the workspace default. Restoring it brings the choice back.",
    clearTrashed: "Clear the choice of the design system in the Trash",
    change: "Change design system",
    choose: "Choose design system",
    waiting: "Waiting for its first version",
    clear: "Clear design system",
    fromParent: (name: string) => `${name} · from parent`,
    unreadable: "A design system you cannot read",
  },
  setDialogExtra: { notPublished: "Not published yet" },
  card: { chosen: (name: string) => `${name} · chosen` },
  choice: {
    heading: "Design",
    follow: "Follow the folder",
    followHint: (path: string, name: string | null) =>
      name ? `${path} · ${name}` : path,
    followNone: "No folder design system; the workspace default draws it",
    official: "Official",
    another: "Another design system…",
    search: "Search design systems",
    none: "No design system matches",
    readOnly: "You can read this choice but not change it.",
    changed: (name: string) => `Now uses ${name}`,
    moved: (name: string) => `Moved. Now uses ${name}`,
    undo: "Undo",
    loadFailed: "Could not load the design systems",
    retry: "Try again",
    unknown: (name: string) =>
      `This asset names ${name}, which no design system you can read provides.`,
  },
  setDialog: {
    title: "Use this design system for the folder",
    describe: (follow: number, own: number) =>
      `${follow} assets will follow it; ${own} keep their own choice.`,
    confirm: "Use for this folder",
    cancel: "Cancel",
  },
  /** A design system's Move to Trash (RS-50 §5): its dialog counts first, its toast undoes. */
  trash: {
    counts: (follow: number, chosen: number, partial: boolean) =>
      partial
        ? `At least ${follow} assets follow it; at least ${chosen} chose it.`
        : `${follow} ${follow === 1 ? "asset follows" : "assets follow"} it; ${chosen} chose it.`,
    fallBack:
      "Until it is restored, they draw with the next folder up or the workspace default.",
    chosenHealth: "Design home lists the ones that chose it.",
    counting: "Atlas is counting what uses it.",
    uncounted:
      "Atlas could not count what uses it. Stories, documents and diagrams may draw with it.",
    undo: "Undo",
  },
} as const;

/** What a folder's banner shows; null when no design system reaches the folder. */
export interface FolderBanner {
  packageId: string;
  /** "Design system of this folder" or "From <parent folder>". */
  chip: string;
  inherited: boolean;
  supplyingFolderId: string | null;
  /** The folder's own system has no first version yet: nothing draws with it until it has. */
  waiting: boolean;
}

/**
 * The banner of folder `state`. `folderName` names the supplying folder (the caller looks it up
 * where it holds the path); a null packageId (a system the reader may not read) has no banner.
 */
export function folderBanner(
  state: FolderDesignSystem | null,
  folderName: (folderId: string) => string | null,
): FolderBanner | null {
  const near = state?.nearest;
  const own = state?.own?.packageId ?? null;
  if (own && own !== (near?.packageId ?? null))
    return {
      packageId: own,
      inherited: false,
      supplyingFolderId: state?.folderId ?? null,
      chip: FOLDER_DESIGN_LABELS.banner.own,
      waiting: true,
    };
  if (!near || near.packageId === null) return null;
  const parent = near.folderId ? folderName(near.folderId) : null;
  return {
    packageId: near.packageId,
    inherited: near.inherited,
    supplyingFolderId: near.folderId,
    waiting: false,
    chip: near.inherited
      ? FOLDER_DESIGN_LABELS.banner.from(parent ?? "a parent folder")
      : FOLDER_DESIGN_LABELS.banner.own,
  };
}

/**
 * The count sentence, only when the folder read carried counts; otherwise null. When the read
 * stopped early (`complete` false) the sentence says "At least" and gives no total.
 */
export function bannerCounts(
  counts: { follow: number; own: number; complete?: boolean } | null,
): string | null {
  if (!counts) return null;
  if (counts.complete === false)
    return FOLDER_DESIGN_LABELS.banner.countsPartial(counts.follow, counts.own);
  return FOLDER_DESIGN_LABELS.banner.counts(
    counts.follow,
    counts.follow + counts.own,
    counts.own,
  );
}

/** True when the folder's own choice names a design system that is in the Trash. */
export function ownChoiceTrashed(state: FolderDesignSystem | null): boolean {
  return state?.own?.trashed === true;
}

/**
 * The chip a folder or document row shows from its list item's `design`, or null for none.
 * A subfolder that inherits shows "<name> · from parent"; an asset with its own choice shows
 * "<name> · chosen". An asset that follows shows nothing (its folder says so once).
 */
export function folderRowChip(
  design: { packageId: string | null; inherited: boolean } | null | undefined,
  nameOf: (packageId: string) => string | null,
): string | null {
  if (!design?.packageId || !design.inherited) return null;
  const name = nameOf(design.packageId);
  return name ? FOLDER_DESIGN_LABELS.banner.fromParent(name) : null;
}

export function documentRowChip(
  design: { name: string | null; chosen: boolean } | null | undefined,
): string | null {
  return design?.chosen && design.name
    ? FOLDER_DESIGN_LABELS.card.chosen(design.name)
    : null;
}

/** A subfolder row's name when its design system is inherited rather than its own. */
export function subfolderLabel(name: string, state: FolderDesignSystem | null) {
  return state?.nearest?.packageId && state.nearest.inherited
    ? FOLDER_DESIGN_LABELS.banner.fromParent(name)
    : name;
}

// ── Properties › Design ────────────────────────────────────────────────────────────────

export type DesignChoiceKind = "follow" | "system";

/** A radio card's state: which one is selected, from the asset's own `design:` value. */
export function selectedChoice(
  named: string | null,
  systems: readonly Pick<DesignSystemSummary, "id" | "name" | "official">[],
  members: ReadonlyMap<string, readonly string[]>,
): { kind: "follow" } | { kind: "system"; id: string | null; name: string } {
  const value = named?.trim() ?? "";
  if (!value || value === FOLLOW) return { kind: "follow" };
  const hit = systems.find(
    (system) =>
      members.get(system.id)?.includes(value) ?? system.name === value,
  );
  return { kind: "system", id: hit?.id ?? null, name: value };
}

/** The front-matter value choosing `system` for content of resolver kind `kind`, or null. */
export function ownChoiceName(
  kind: "story" | "document" | "diagram" | "illustration",
  system: Pick<DesignSystem, "name" | "members">,
): string | null {
  return folderChoice(kind, system)?.name ?? null;
}

/** Design systems matching `query` (name or label), official first, then by name. */
export function searchSystems<
  T extends Pick<DesignSystemSummary, "name" | "label" | "official">,
>(systems: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  return systems
    .filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.label.toLowerCase().includes(q),
    )
    .sort(
      (a, b) =>
        Number(b.official) - Number(a.official) || a.name.localeCompare(b.name),
    );
}

// ── Setting a folder: the dialog's counts ─────────────────────────────────────────────

export interface ChildChoice {
  /** The child's own `design:`/`template:` value, or null/`follow` for none. */
  named: string | null;
}

/** How many of the folder's assets would follow the new setting and how many keep their own. */
export function followSplit(children: readonly ChildChoice[]): {
  follow: number;
  own: number;
} {
  let own = 0;
  for (const child of children) {
    const value = child.named?.trim() ?? "";
    if (value && value !== FOLLOW) own += 1;
  }
  return { follow: children.length - own, own };
}

// ── Move, copy, trash ────────────────────────────────────────────────────────────────

/**
 * The toast after a move, or null for none. It says "Now uses <name>" only when the asset follows
 * its folder (names no design) and the nearest design system changed with the move.
 */
export function moveToastName(input: {
  follows: boolean;
  from: FolderDesignSystem | null;
  to: FolderDesignSystem | null;
  nameOf: (packageId: string) => string | null;
}): string | null {
  if (!input.follows) return null;
  const was = input.from?.nearest?.packageId ?? null;
  const now = input.to?.nearest?.packageId ?? null;
  if (was === now || now === null) return null;
  return input.nameOf(now);
}

/** What a design system's trash dialog counts: who follows it and who chose it. */
export interface TrashDesignCounts {
  follow: number;
  chosen: number;
  /** The read stopped early: both figures are a floor. */
  partial: boolean;
}

/**
 * The counts a design system's Move to Trash dialog shows first (RS-50 §5), from its one-system
 * read: `usage.total` is every readable asset it draws, `usage.chosen` those that name it
 * themselves, and a `usage-partial` health item says the read stopped early. Null when nothing
 * readable uses it, so the dialog says nothing more. DG-625: `failed` when the read stopped early
 * before it found a use, because that is not the same as no use.
 */
export function trashDesignCounts(
  system: Pick<DesignSystem, "usage" | "health">,
): TrashDesignRead {
  const total = system.usage.total;
  const partial = system.health.some((item) => item.id === "usage-partial");
  if (total <= 0) return partial ? "failed" : null;
  const chosen = Math.min(Math.max(system.usage.chosen ?? 0, 0), total);
  return {
    follow: total - chosen,
    chosen,
    partial,
  };
}

/** DG-625: `failed` is a count that is not known, which is not the same as nothing using it. */
export type TrashDesignRead = TrashDesignCounts | null | "failed";

/** The dialog's added sentences for `counts`, or "" when nothing uses the design system. */
export function trashDesignSentence(counts: TrashDesignRead): string {
  if (!counts) return "";
  const words = FOLDER_DESIGN_LABELS.trash;
  if (counts === "failed") return [words.uncounted, words.fallBack].join(" ");
  return [
    words.counts(counts.follow, counts.chosen, counts.partial),
    words.fallBack,
    ...(counts.chosen > 0 ? [words.chosenHealth] : []),
  ].join(" ");
}

/** A folder's path, "Parent / Child", from the folders the client already knows. */
export function folderPath(
  folders: readonly Pick<ManagedFolder, "id" | "parentId" | "name">[],
  id: string,
): string {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const names: string[] = [];
  let at = byId.get(id);
  for (let depth = 0; at && depth < 32; depth += 1) {
    names.unshift(at.name);
    at = at.parentId ? byId.get(at.parentId) : undefined;
  }
  return names.join(" / ");
}

// ── The choice in the asset's text ────────────────────────────────────────────────────

/**
 * The front-matter key the choice is written under (`CHOICE_KEY` in the spec): `template` for a
 * story, `design` for a document, `theme` for a diagram or an illustration (a stored diagram).
 */
export type ChoiceKey = DesignKey | "theme";

/** What the text names for `key`, or null. */
export function choiceNamed(text: string, key: ChoiceKey): string | null {
  return key === "theme" ? diagramTheme(text) : namedDesign(text, key);
}

/** The text choosing `name` (null: follow the folder) under `key`. */
export function choiceWrite(
  text: string,
  key: ChoiceKey,
  name: string | null,
): string {
  return key === "theme"
    ? setDiagramThemeChoice(text, name)
    : setDesignName(text, key, name);
}

/** The own choice the text names, or null while the asset follows its folder. */
export function ownNamed(text: string, key: ChoiceKey): string | null {
  const named = choiceNamed(text, key);
  return named && named !== FOLLOW ? named : null;
}

/**
 * The header badge text "<system> · chosen" for the own choice, or null while the asset follows.
 * `labelOf` turns the member name into its system's label when the caller can resolve it.
 */
export function chosenBadge(
  text: string,
  key: ChoiceKey,
  labelOf?: (name: string) => string | null,
): string | null {
  const named = ownNamed(text, key);
  return named
    ? FOLDER_DESIGN_LABELS.card.chosen(labelOf?.(named) ?? named)
    : null;
}
