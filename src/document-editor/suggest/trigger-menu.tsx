/**
 * DG-191: the popover a typed-trigger menu is drawn in (the slash menu, the `@` reference menu).
 * It stands at the trigger character, in a portal inside the window, so a column's box never
 * clips it; the focus stays in the editor, whose keys reach the list first (↑ ↓ move, Enter and
 * Tab choose, Escape closes). The list is `SuggestionList`, the same as the Insert palette's.
 *
 * `TriggerPopover` knows no editor: it is given the element whose keys reach the list and the
 * trigger character's box, so the Markdown source editor's `@` menu (DG-160) is drawn by the same
 * component. `TriggerMenu` is that popover for the visual editor's handle.
 */
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@elabs-ai/components-ui";
import type { VirtualElement } from "@floating-ui/react-dom";
import { useEffect, useRef } from "react";
import type { AtlasEditorHandle } from "../engine/create-editor";
import type { Suggestion } from "./engine";
import { SuggestionList, useSuggestions } from "./suggestion-list";

export interface TriggerMenuLabels {
  /** The list's accessible name. */
  label: string;
  /** Shown when nothing is listed. */
  empty: string;
  /** The line under the list. */
  hint: string;
  /**
   * DG-485: a line above the hint while the list is not yet (or could not be made) the answer
   * to the query, read out politely; absent, none.
   */
  status?: string;
}

interface TriggerListProps<V> {
  open: boolean;
  items: readonly Suggestion<V>[];
  query: string;
  /** False when `items` are already narrowed to the query (see `useSuggestions`). */
  filter?: boolean;
  onChoose: (item: Suggestion<V>) => void;
  onClose: () => void;
  labels: TriggerMenuLabels;
  /** The popover's `data-slot`. */
  slot: string;
}

export function TriggerPopover<V>({
  keyTarget,
  rect,
  open,
  items,
  query,
  filter = true,
  onChoose,
  onClose,
  labels,
  slot,
}: TriggerListProps<V> & {
  /** The editor element that keeps the focus; its keys reach the list first. */
  keyTarget: HTMLElement | null;
  /** The trigger character's box in window coordinates; null draws nothing. */
  rect: DOMRect | null;
}) {
  const suggestions = useSuggestions(items, query, onChoose, onClose, {
    filter,
  });
  const keys = useRef(suggestions);
  keys.current = suggestions;

  useEffect(() => {
    if (!open || !keyTarget) return;
    // The focus stays in the editor: its keys reach the list first.
    const onKey = (event: KeyboardEvent) => {
      if (keys.current.onKey(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    keyTarget.addEventListener("keydown", onKey, true);
    return () => keyTarget.removeEventListener("keydown", onKey, true);
  }, [open, keyTarget]);

  if (!open || rect === null) return null;
  const anchor: VirtualElement = { getBoundingClientRect: () => rect };
  return (
    <Popover
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <PopoverAnchor virtualRef={{ current: anchor as unknown as Element }} />
      <PopoverContent
        align="start"
        collisionPadding={8}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        data-slot={slot}
        className="flex max-h-[min(24rem,var(--radix-popover-content-available-height))] w-72 flex-col p-0"
      >
        <SuggestionList
          state={suggestions}
          label={labels.label}
          empty={labels.empty}
          onChoose={onChoose}
          className="flex-1"
          listClassName="max-h-none px-1"
        />
        {labels.status ? (
          <p
            role="status"
            data-slot={`${slot}-status`}
            className="shrink-0 px-3 pt-1.5 text-caption text-muted-foreground"
          >
            {labels.status}
          </p>
        ) : null}
        <p className="shrink-0 px-3 pb-1.5 pt-1 text-caption text-muted-foreground">
          {labels.hint}
        </p>
      </PopoverContent>
    </Popover>
  );
}

/** The visual editor's element and the box of the character at `from`, or nulls. */
export function handleAnchor(
  handle: AtlasEditorHandle,
  from: number | null,
): { keyTarget: HTMLElement | null; rect: DOMRect | null } {
  let keyTarget: HTMLElement | null = null;
  try {
    keyTarget = handle.view().dom;
  } catch {
    return { keyTarget: null, rect: null };
  }
  if (from === null) return { keyTarget, rect: null };
  try {
    const at = handle.view().coordsAtPos(from);
    return {
      keyTarget,
      rect: new DOMRect(at.left, at.top, 1, at.bottom - at.top),
    };
  } catch {
    return { keyTarget, rect: null };
  }
}

export function TriggerMenu<V>({
  handle,
  from,
  ...list
}: TriggerListProps<V> & {
  handle: AtlasEditorHandle;
  /** The trigger character's position (the menu stands there). */
  from: number | null;
}) {
  const { keyTarget, rect } = list.open
    ? handleAnchor(handle, from)
    : { keyTarget: null, rect: null };
  return <TriggerPopover keyTarget={keyTarget} rect={rect} {...list} />;
}
