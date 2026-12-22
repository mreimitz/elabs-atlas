/** DG-587: below the picture of several new tables: how they connect, or one of them. */
import type { KeyboardEvent } from "react";
import { Waypoints } from "lucide-react";
import {
  cn,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import { CREATE_LABELS } from "./labels";
import { arrowStep } from "./type-list";

export function TableLooks({
  tables,
  look,
  onLook,
}: {
  tables: readonly { key: string; title: string }[];
  /** The table shown; null for how they connect. */
  look: string | null;
  onLook: (key: string | null) => void;
}) {
  const looks = [null, ...tables.map(({ key }) => key)];
  const move = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = arrowStep(event.key);
    if (step === null) return;
    event.preventDefault();
    const next = (looks.indexOf(look) + step + looks.length) % looks.length;
    onLook(looks[next] ?? null);
    event.currentTarget
      .querySelectorAll<HTMLElement>('[role="tab"]')
      [next]?.focus();
  };
  const tab = (key: string | null) => ({
    type: "button" as const,
    role: "tab",
    "aria-selected": look === key,
    tabIndex: look === key ? 0 : -1,
    onClick: () => onLook(key),
    className: cn(
      "flex h-8 shrink-0 items-center border-t-2 px-2.5 text-xs outline-none focus-visible:focus-ring-static-inset",
      look === key
        ? "border-(--primary-text) font-medium text-foreground"
        : "border-transparent text-muted-foreground hover:text-foreground",
    ),
  });
  return (
    <div
      role="tablist"
      aria-label={CREATE_LABELS.looks}
      data-slot="create-table-looks"
      onKeyDown={move}
      className="flex shrink-0 overflow-x-auto border-t border-border px-1.5"
    >
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <button {...tab(null)} aria-label={CREATE_LABELS.howConnected}>
              <Waypoints aria-hidden className="size-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{CREATE_LABELS.howConnected}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {tables.map(({ key, title }) => (
        <button key={key} {...tab(key)}>
          {title}
        </button>
      ))}
    </div>
  );
}
