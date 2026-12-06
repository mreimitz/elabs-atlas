/**
 * DG-532 study (candidate A), extras part 2: the controls of the quick actions. The selection bar
 * with "Tidy selection" and its popover (DG-545; a bottom sheet under 600 px), and the bar of a
 * Paste as stickies preview (DG-536). The maths is in `quick-actions.ts`; the study surface owns
 * the state and the board edits.
 */
import {
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { NodeToolbar, Panel, Position } from "../compat/flow";
import { WithTooltip } from "../shell/with-tooltip";
import { TIDY_LAYOUTS, type TidyLayout } from "./quick-actions";

export const QUICK_LABELS = {
  tidy: "Tidy selection",
  tidyDisabled: "Select two or more items to tidy.",
  layout: "Layout",
  gap: "Gap",
  layouts: { row: "Row", column: "Column", grid: "Grid" } as Record<
    TidyLayout,
    string
  >,
  cancel: "Cancel",
  apply: "Apply",
  enterGap: "Enter a number of 0 or more.",
  selectionBar: "Selection actions",
  stickyBar: "Paste as stickies",
  notes: (n: number) => (n === 1 ? "1 note" : `${n} notes`),
  place: "Place",
  pasteAsStickies: "Paste as stickies",
  stickyLimit: (n: number, limit: number) =>
    `${n} notes is more than the ${limit} one paste can place. Paste fewer lines.`,
  stickyEmpty: "There is no text to paste as notes.",
} as const;

/** DG-545: the Tidy popover becomes a bottom sheet under 600 px. */
const NARROW = "(max-width: 599px)";

function useNarrow(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(NARROW);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}

export interface TidyControls {
  open: boolean;
  layout: TidyLayout;
  gap: string;
  gapValid: boolean;
  onOpenChange: (open: boolean) => void;
  onLayout: (layout: TidyLayout) => void;
  onGap: (gap: string) => void;
  onApply: () => void;
  onLeave: () => void;
}

/**
 * The bar over the selection: "Tidy selection" (DG-545 "Tidy selection | Group"; Group is not in
 * the study). Disabled, with its reason in the tooltip, until two items can be tidied.
 */
export function SelectionBar({
  ids,
  offset,
  canTidy,
  tidy,
}: {
  ids: string[];
  offset: number;
  canTidy: boolean;
  tidy: TidyControls;
}) {
  const narrow = useNarrow();
  const trigger = (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      aria-disabled={!canTidy}
      data-wb-tidy=""
      className="nodrag nopan aria-disabled:opacity-50"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        if (!canTidy) event.preventDefault();
        else if (narrow) tidy.onOpenChange(true);
      }}
    >
      {QUICK_LABELS.tidy}
    </Button>
  );
  return (
    <NodeToolbar
      nodeId={ids}
      isVisible={ids.length > 0}
      position={Position.Top}
      offset={offset}
    >
      <div
        role="toolbar"
        aria-label={QUICK_LABELS.selectionBar}
        className="flex items-center rounded-md bg-surface-elevated p-1 shadow-ring-sm"
      >
        {!canTidy ? (
          <WithTooltip label={QUICK_LABELS.tidyDisabled}>{trigger}</WithTooltip>
        ) : narrow ? (
          <>
            {trigger}
            <Sheet open={tidy.open} onOpenChange={tidy.onOpenChange}>
              <SheetContent
                side="bottom"
                className="p-4"
                onOpenAutoFocus={(event) => {
                  event.preventDefault();
                  focusLayout(event.currentTarget as HTMLElement | null);
                }}
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  tidy.onLeave();
                }}
              >
                <SheetTitle>{QUICK_LABELS.tidy}</SheetTitle>
                <SheetDescription className="sr-only">
                  {QUICK_LABELS.layout}
                </SheetDescription>
                <TidyForm tidy={tidy} />
              </SheetContent>
            </Sheet>
          </>
        ) : (
          <Popover open={tidy.open} onOpenChange={tidy.onOpenChange}>
            <PopoverTrigger asChild>{trigger}</PopoverTrigger>
            <PopoverContent
              side="bottom"
              align="start"
              className="w-72"
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                focusLayout(event.currentTarget as HTMLElement | null);
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                tidy.onLeave();
              }}
            >
              <h2 className="mb-3 text-sm font-medium text-foreground">
                {QUICK_LABELS.tidy}
              </h2>
              <TidyForm tidy={tidy} />
            </PopoverContent>
          </Popover>
        )}
      </div>
    </NodeToolbar>
  );
}

/** DG-545: focus opens on Layout (its chosen item). */
function focusLayout(root: HTMLElement | null) {
  requestAnimationFrame(() =>
    root
      ?.querySelector<HTMLElement>('[data-wb-tidy-layout] [data-state="on"]')
      ?.focus(),
  );
}

/** Layout, Gap, Cancel, Apply, in that Tab order; Enter applies, Escape cancels. */
function TidyForm({ tidy }: { tidy: TidyControls }) {
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // The form sits in a portal of the canvas's React tree: keep its keys off the canvas map.
    event.stopPropagation();
    if (event.key !== "Enter") return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-wb-tidy-cancel]")) return;
    event.preventDefault();
    if (tidy.gapValid) tidy.onApply();
  };
  return (
    <div
      data-slot="whiteboard-tidy"
      className="flex flex-col gap-3"
      onKeyDown={onKeyDown}
    >
      <div className="flex items-center justify-between gap-3">
        <span id="wb-tidy-layout" className="text-sm text-muted-foreground">
          {QUICK_LABELS.layout}
        </span>
        <ToggleGroup
          type="single"
          data-wb-tidy-layout=""
          aria-labelledby="wb-tidy-layout"
          value={tidy.layout}
          onValueChange={(value) => {
            if (value) tidy.onLayout(value as TidyLayout);
          }}
        >
          {TIDY_LAYOUTS.map((layout) => (
            <ToggleGroupItem key={layout} value={layout} size="sm">
              {QUICK_LABELS.layouts[layout]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <label className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
        {QUICK_LABELS.gap}
        <Input
          inputMode="decimal"
          className="h-8 w-20 text-right tabular-nums"
          value={tidy.gap}
          aria-invalid={!tidy.gapValid}
          aria-describedby={tidy.gapValid ? undefined : "wb-tidy-gap-error"}
          onChange={(event) => tidy.onGap(event.currentTarget.value)}
        />
      </label>
      {tidy.gapValid ? null : (
        <p id="wb-tidy-gap-error" className="text-xs text-destructive">
          {QUICK_LABELS.enterGap}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          data-wb-tidy-cancel=""
          onClick={() => tidy.onOpenChange(false)}
        >
          {QUICK_LABELS.cancel}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!tidy.gapValid}
          onClick={tidy.onApply}
        >
          {QUICK_LABELS.apply}
        </Button>
      </div>
    </div>
  );
}

/** DG-536: the bar under a Paste as stickies preview, "{n} notes" with Cancel and Place. */
export function StickyBar({
  count,
  onCancel,
  onPlace,
}: {
  count: number;
  onCancel: () => void;
  onPlace: () => void;
}) {
  return (
    <Panel position="bottom-center">
      <div
        role="group"
        aria-label={QUICK_LABELS.stickyBar}
        data-slot="whiteboard-sticky-bar"
        className="flex items-center gap-2 rounded-md bg-surface-elevated p-1.5 ps-3 shadow-ring-sm"
      >
        <span aria-live="polite" className="text-sm text-foreground">
          {QUICK_LABELS.notes(count)}
        </span>
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>
          {QUICK_LABELS.cancel}
        </Button>
        <Button type="button" size="sm" onClick={onPlace}>
          {QUICK_LABELS.place}
        </Button>
      </div>
    </Panel>
  );
}
