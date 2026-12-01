import { Globe, Users } from "lucide-react";
import type { MouseEvent } from "react";
import { cn } from "@elabs-ai/components-ui";
import type { SharingSummary } from "./guards";

/**
 * DG-508 (owner decision 4, 2026-11-30): in Personal, the folder or item that was shared
 * carries one quiet mark at the end of its row, the same in the side bar tree and the
 * explorer; clicking it opens the access dialog. An item inside a shared folder is marked only
 * when it has people of its own ("+N"); the folder you are in says it once in its header.
 * Private, the normal state in Personal, has no mark.
 */
export const SHARED_MARK_LABELS = {
  you: "Only you",
  everyone: "everyone signed in",
  people: (n: number) => `${n} ${n === 1 ? "person" : "people"}`,
  more: (n: number) => `${n} more`,
  ownExtra: (n: number) => `+${n} of its own`,
  header: (n: number) => `Shared with ${n}`,
  headerEveryone: "Shared with everyone signed in",
} as const;

/** "Dana", "Dana and Priya", "Dana, Priya and 2 more". */
function listText(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * "Shared with Dana, Priya and 2 more" from the summary's names (its first two people; groups
 * and anyone the server could not name count in "more"), or "Shared with 3 people" without
 * names. `null` when nobody else can open it.
 */
export function sharedWithText(
  sharing: SharingSummary | undefined,
): string | null {
  if (!sharing || (sharing.people === 0 && !sharing.everyone)) return null;
  const names = sharing.names ?? [];
  const rest = sharing.people - names.length;
  const parts = names.length
    ? [...names, ...(rest > 0 ? [SHARED_MARK_LABELS.more(rest)] : [])]
    : sharing.people > 0
      ? [SHARED_MARK_LABELS.people(sharing.people)]
      : [];
  if (sharing.everyone) parts.push(SHARED_MARK_LABELS.everyone);
  return `Shared with ${listText(parts)}`;
}

export interface SharedMarkModel {
  /** Everyone signed in can open it (a globe instead of people). */
  everyone: boolean;
  /** "+N": the people of its own, on an item that also inherits its folder's. */
  extra: number | null;
  /** The mark's accessible name and tooltip. */
  label: string;
}

/**
 * The mark a Personal row shows, or `null`: only an item shared on itself (`own` > 0) is
 * marked; one that also reaches people through its folder shows "+own".
 */
export function sharedMark(
  sharing: SharingSummary | undefined,
): SharedMarkModel | null {
  if (!sharing || sharing.own === 0) return null;
  const text = sharedWithText(sharing);
  if (!text) return null;
  const extra = sharing.inherited ? sharing.own : null;
  return {
    everyone: sharing.everyone,
    extra,
    label:
      extra === null ? text : `${SHARED_MARK_LABELS.ownExtra(extra)}. ${text}`,
  };
}

/**
 * The folder header's line, said once for the folder you are in: "Shared with 4" (people and
 * groups), or with everyone signed in. `null` for a folder only you can open, or without a
 * summary (someone who may not change its sharing).
 */
export function sharedHeaderText(
  sharing: SharingSummary | undefined,
): string | null {
  if (!sharing) return null;
  if (sharing.people > 0) return SHARED_MARK_LABELS.header(sharing.people);
  return sharing.everyone ? SHARED_MARK_LABELS.headerEveryone : null;
}

/**
 * The mark as a small button that opens the access dialog (`onOpen`). It stops the click and
 * the pointer-down so the row underneath neither opens nor starts a drag.
 */
export function SharedMark({
  mark,
  onOpen,
  className,
}: {
  mark: SharedMarkModel;
  onOpen: () => void;
  className?: string;
}) {
  const Icon = mark.everyone ? Globe : Users;
  const stop = (event: MouseEvent) => event.stopPropagation();
  return (
    <button
      type="button"
      data-shared-mark={mark.extra === null ? "shared" : "extra"}
      aria-label={mark.label}
      title={mark.label}
      onPointerDown={stop}
      onDoubleClick={stop}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onOpen();
      }}
      className={cn(
        "flex h-6 shrink-0 items-center gap-0.5 rounded-sm px-1 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-ring-inset",
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {mark.extra !== null ? (
        <span aria-hidden="true">+{mark.extra}</span>
      ) : null}
    </button>
  );
}
