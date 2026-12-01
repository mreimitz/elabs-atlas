/**
 * DG-483 (RS-38 build spec, "Question row"): the In chip. It names where the search looks
 * (Everywhere, Public, Shared with me, Personal) and sets the request's `area`. Built from the
 * design system's `DropdownMenu` with radio items.
 */
import type { KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@elabs-ai/components-ui";
import { SEARCH_LABELS } from "./labels";
import type { Area } from "./model";

export const CHIP =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-sm px-2 text-caption text-muted-foreground hover:bg-surface-2 focus-ring data-[state=open]:bg-surface-2";

/**
 * The menus are portaled out of the question's `Command`, but React still bubbles their keys to
 * it, where Arrow keys would move the list's selection. They stay in the menu; Escape is the
 * menu's own (it closes the menu first, then the field, then the modal).
 */
export function keepKeys(event: KeyboardEvent) {
  if (event.key !== "Escape") event.stopPropagation();
}

const IDS: readonly (Area | "all")[] = ["all", "public", "shared", "personal"];

export function ScopeChip({
  value,
  onChange,
  onClosed,
}: {
  value: Area | null;
  /** `null` is Everywhere. */
  onChange: (area: Area | null) => void;
  /** The menu closed: the question's field takes focus back. */
  onClosed?: () => void;
}) {
  const shown = SEARCH_LABELS.scope[value ?? "all"];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-search-scope=""
          data-set={value !== null ? "" : undefined}
          aria-label={`${SEARCH_LABELS.scope.label}: ${shown}`}
          className={CHIP}
        >
          <span>{SEARCH_LABELS.scope.label}</span>
          <span
            className={
              value !== null
                ? "font-semibold text-primary-text"
                : "font-semibold text-foreground-1"
            }
          >
            {shown}
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        aria-label={SEARCH_LABELS.scope.menu}
        onKeyDown={keepKeys}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed?.();
        }}
      >
        <DropdownMenuRadioGroup
          value={value ?? "all"}
          onValueChange={(next) =>
            onChange(next === "all" ? null : (next as Area))
          }
        >
          {IDS.map((id) => (
            <DropdownMenuRadioItem
              key={id}
              value={id}
              data-search-scope-item={id}
            >
              {SEARCH_LABELS.scope[id]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
