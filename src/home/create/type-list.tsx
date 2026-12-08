/** DG-580: what is being made, as the Create window's first column: one choice, one tab stop. */
import { useRef, type KeyboardEvent } from "react";
import { cn } from "@elabs-ai/components-ui";
import { assetKind } from "../../managed/asset-kinds";
import { CREATE_LABELS, TYPE_LABELS } from "./labels";
import type { AssetType } from "./types";

/** The steps an arrow key takes through a row or column, or null for any other key. */
export function arrowStep(key: string): 1 | -1 | null {
  if (key === "ArrowRight" || key === "ArrowDown") return 1;
  if (key === "ArrowLeft" || key === "ArrowUp") return -1;
  return null;
}

export function TypeList({
  types,
  value,
  onChange,
  locked = false,
}: {
  types: readonly AssetType[];
  value: AssetType;
  onChange: (type: AssetType) => void;
  /** Something is being created: nothing can be chosen. */
  locked?: boolean;
}) {
  const nodes = useRef(new Map<AssetType, HTMLButtonElement>());
  const move = (event: KeyboardEvent) => {
    const step = arrowStep(event.key);
    if (step === null || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (locked) return;
    const next =
      types[(types.indexOf(value) + step + types.length) % types.length]!;
    onChange(next);
    nodes.current.get(next)?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={CREATE_LABELS.type}
      aria-disabled={locked || undefined}
      data-slot="create-types"
      onKeyDown={move}
      className="flex gap-1 overflow-x-auto px-3 pb-2 [scrollbar-width:none] min-[861px]:min-h-0 min-[861px]:flex-col min-[861px]:overflow-y-auto min-[861px]:pb-5"
    >
      {types.map((type) => {
        const chosen = type === value;
        const Icon = assetKind(type === "document" ? "doc" : type).icon;
        return (
          <button
            key={type}
            ref={(node) => {
              if (node) nodes.current.set(type, node);
              else nodes.current.delete(type);
            }}
            type="button"
            role="radio"
            aria-checked={chosen}
            tabIndex={chosen ? 0 : -1}
            data-type={type}
            onClick={() => {
              if (!locked) onChange(type);
            }}
            className={cn(
              "flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm ps-2.5 pe-3 text-start text-sm text-foreground focus-ring-inset transition-colors duration-fast ease-standard motion-reduce:transition-none min-[861px]:h-9 min-[861px]:gap-2.5 min-[861px]:px-2",
              chosen ? "bg-secondary font-semibold" : "hover:bg-muted",
            )}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0" />
            {TYPE_LABELS[type]}
          </button>
        );
      })}
    </div>
  );
}
