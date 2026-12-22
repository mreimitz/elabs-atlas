/** What the bodies of the cell picker share: how one ends, and one entry of its list. */
import { cn } from "@elabs-ai/components-ui";
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import type { TablePerson } from "./table-client";

/** The pause after the last letter before a search is sent. */
export const SEARCH_PAUSE_MS = 250;

/** Move to the next (1) or previous (-1) cell afterwards, or stay (0). */
export type PickerMove = -1 | 0 | 1;

/** How a picker body ends: one outcome, once. */
export interface Finish {
  readonly pick: (
    value: unknown,
    move: PickerMove,
    person?: TablePerson | null,
  ) => void;
  readonly leave: (move: PickerMove) => void;
}

export function PickerOption({
  id,
  selected,
  kind,
  current,
  onHover,
  onTake,
  children,
}: {
  readonly id: string;
  readonly selected: boolean;
  readonly kind: string;
  /** The cell holds this value: a check mark ends the entry. */
  readonly current: boolean;
  readonly onHover: () => void;
  readonly onTake: () => void;
  readonly children: ReactNode;
}) {
  return (
    <li
      id={id}
      role="option"
      aria-selected={selected}
      aria-checked={current || undefined}
      data-slot="table-cell-picker-option"
      data-kind={kind}
      data-current={current || undefined}
      onMouseMove={onHover}
      onClick={onTake}
      className="flex min-w-0 cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-body aria-selected:bg-accent aria-selected:text-accent-foreground"
    >
      {children}
      {current ? (
        <Check aria-hidden="true" className="ms-auto size-4 shrink-0" />
      ) : null}
    </li>
  );
}

/** What the list holds or why it is empty, read out politely. */
export function PickerStatus({
  id,
  children,
}: {
  readonly id: string;
  readonly children: string;
}) {
  return (
    <p
      id={id}
      role="status"
      aria-live="polite"
      data-slot="table-cell-picker-status"
      className={cn(
        "m-0 px-2 py-1 text-meta text-muted-foreground",
        children === "" && "sr-only",
      )}
    >
      {children}
    </p>
  );
}
