/**
 * DG-202: the catalog's icons as a picture grid, shared by the reference picker's Icons view and
 * the explorer's Catalog grid (owner 2026-10-27). Each tile shows the entry's mark, drawn only
 * once the tile is near the screen, its name and its catalog name, in the image picker's tile
 * look. `IconVendorSelect` is the vendor filter beside the search box; `rankIconMatches`
 * (`icon-search.ts`) orders a search.
 *
 * `IconGrid` is the picker's grid: one listbox of sections (Recent, then the icons), a click
 * chooses, a double-click or Enter uses the chosen icon; the arrow keys move by tile and by row as
 * drawn (`gridNeighbour`, the explorer grid's own), Home and End to the first and last, and one
 * tile is the tab stop. The explorer draws the same tiles in its own grid (`IconTile`), which
 * keeps the explorer's keys and menus.
 */
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
} from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { gridNeighbour } from "../explorer/explorer-keys";
import { ArchMark } from "../nodes/arch-mark";

export const ICON_GRID_LABELS = {
  vendor: "Vendor",
  allVendors: "All vendors",
  more: (shown: number, total: number) =>
    `Showing ${shown} of ${total}. Search to narrow the list.`,
} as const;

/** Tiles fill the row, none narrower than 7.5rem. */
export const ICON_GRID_CLASS =
  "grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2 p-0.5";

/** The most icons a section draws at once; a search narrows the rest. */
export const ICON_GRID_LIMIT = 120;

const MARK_SIZE = 32;

/** What a tile shows of a catalog entry. */
export interface IconGridEntry {
  /** The catalog name (`aws/storage/simple-storage-service`), the tile's identity. */
  name: string;
  label: string;
  /** The icon name the entry draws with. */
  icon: string;
}

/**
 * The entry's mark, drawn once its tile (or row, DG-516) is near the screen (a vendor holds
 * hundreds).
 */
export function LazyMark({
  icon,
  size = MARK_SIZE,
}: {
  icon: string;
  size?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    const element = ref.current;
    if (shown || !element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setShown(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown]);
  return shown ? (
    <ArchMark icon={icon} size={size} data-icon-mark="" />
  ) : (
    <span
      ref={ref}
      aria-hidden="true"
      className="block shrink-0 rounded-sm bg-muted"
      style={{ width: size, height: size }}
    />
  );
}

/** A tile's look; `selected` marks the chosen one. */
export function iconTileClass(selected: boolean): string {
  return cn(
    "flex min-w-0 flex-col items-center gap-1.5 rounded-md border bg-card p-2 text-center focus-ring",
    "transition-colors duration-fast ease-standard motion-reduce:transition-none",
    selected
      ? "border-primary bg-primary/10 ring-1 ring-inset ring-primary"
      : "border-border hover:border-input",
  );
}

/** A tile's mark, name and catalog name. */
export function IconTileFace({ entry }: { entry: IconGridEntry }) {
  return (
    <>
      <LazyMark icon={entry.icon} />
      <span className="w-full truncate text-caption font-medium text-foreground">
        {entry.label}
      </span>
      <span className="w-full truncate font-mono text-eyebrow text-muted-foreground">
        {entry.name}
      </span>
    </>
  );
}

/** One tile as a plain element, for a grid that keeps its own keys (the explorer's). */
export const IconTile = forwardRef<
  HTMLDivElement,
  HTMLAttributes<HTMLDivElement> & { entry: IconGridEntry; selected: boolean }
>(function IconTile({ entry, selected, className, ...props }, ref) {
  return (
    <div
      ref={ref}
      data-icon={entry.name}
      className={cn(iconTileClass(selected), "cursor-default", className)}
      {...props}
    >
      <IconTileFace entry={entry} />
    </div>
  );
});

/** The vendors' names as the catalog tree shows them: a top-level vendor's root label first. */
export function vendorLabels(hierarchy: {
  roots: readonly { id: string; label?: string; group?: boolean }[];
  labels: Readonly<Record<string, string>>;
}): Record<string, string> {
  const named: Record<string, string> = { ...hierarchy.labels };
  for (const root of hierarchy.roots)
    if (!root.group && root.label) named[root.id] = root.label;
  return named;
}

/** The vendor filter: every vendor by its name, and "All vendors" where `all` is offered. */
export function IconVendorSelect({
  value,
  onChange,
  vendors,
  labels,
  all = true,
  className,
}: {
  value: string;
  onChange: (vendor: string) => void;
  vendors: readonly string[];
  labels: Readonly<Record<string, string>>;
  /** Offer "All vendors" (value `all`). */
  all?: boolean;
  className?: string;
}) {
  const name = (vendor: string) => labels[vendor] ?? vendor;
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={ICON_GRID_LABELS.vendor}
        className={cn("w-48 shrink-0", className)}
        data-slot="icon-vendor"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {all ? (
          <SelectItem value="all">{ICON_GRID_LABELS.allVendors}</SelectItem>
        ) : null}
        {[...vendors]
          .sort((a, b) => name(a).localeCompare(name(b)))
          .map((vendor) => (
            <SelectItem key={vendor} value={vendor} data-vendor={vendor}>
              {name(vendor)}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}

export interface IconGridSection<T extends IconGridEntry = IconGridEntry> {
  id: string;
  label: string;
  entries: readonly T[];
}

/**
 * The picker's grid: its sections in one listbox, at most `ICON_GRID_LIMIT` tiles each (a line
 * says how many more a search would find). `selected` is a catalog name; a click calls
 * `onSelect`, a double-click or Enter `onActivate`.
 *
 * DG-516: the search modal's icons view passes `named` (each tile is named by its label alone)
 * and `activateOnClick` (a click uses the tile, as a click on one of the modal's rows does).
 */
export function IconGrid<T extends IconGridEntry>({
  label,
  sections,
  selected,
  onSelect,
  onActivate,
  named = false,
  activateOnClick = false,
  className,
}: {
  label: string;
  sections: readonly IconGridSection<T>[];
  selected: string | null;
  onSelect: (entry: T) => void;
  onActivate: (entry: T) => void;
  /** Each tile's accessible name is its label (DG-516). */
  named?: boolean;
  /** A click uses the tile instead of choosing it (DG-516). */
  activateOnClick?: boolean;
  className?: string;
}) {
  const id = useId();
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const shown = sections
    .filter((section) => section.entries.length > 0)
    .map((section) => ({
      ...section,
      total: section.entries.length,
      entries: section.entries.slice(0, ICON_GRID_LIMIT),
    }));
  const flat = shown.flatMap((section) =>
    section.entries.map((entry) => ({
      key: `${section.id}:${entry.name}`,
      entry,
    })),
  );
  const [focused, setFocused] = useState<string | null>(null);
  // The tab stop: the tile focused last, else the chosen one, else the first.
  const stop =
    flat.find((tile) => tile.key === focused)?.key ??
    flat.find((tile) => tile.entry.name === selected)?.key ??
    flat[0]?.key;

  const moveTo = (index: number) => {
    const tile = flat[index];
    if (!tile) return;
    setFocused(tile.key);
    onSelect(tile.entry);
    tiles.current.get(tile.key)?.focus();
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = flat.findIndex((tile) => tile.key === stop);
    if (index < 0) return;
    const entry = flat[index]!.entry;
    let to: number | null;
    switch (event.key) {
      case "ArrowRight":
        to = Math.min(flat.length - 1, index + 1);
        break;
      case "ArrowLeft":
        to = Math.max(0, index - 1);
        break;
      case "ArrowUp":
      case "ArrowDown": {
        const boxes = flat.map((tile) => {
          const box = tiles.current.get(tile.key)?.getBoundingClientRect();
          return box
            ? { top: box.top, left: box.left, width: box.width }
            : { top: 0, left: 0, width: 0 };
        });
        to = gridNeighbour(
          boxes,
          index,
          event.key === "ArrowUp" ? "up" : "down",
        );
        break;
      }
      case "Home":
        to = 0;
        break;
      case "End":
        to = flat.length - 1;
        break;
      case "Enter":
        event.preventDefault();
        onActivate(entry);
        return;
      default:
        return;
    }
    event.preventDefault();
    if (to !== null) moveTo(to);
  };

  return (
    <div
      role="listbox"
      aria-label={label}
      data-slot="icon-grid"
      onKeyDown={keyDown}
      className={cn("flex flex-col gap-4", className)}
    >
      {shown.map((section) => (
        <div
          key={section.id}
          role="group"
          aria-labelledby={`${id}-${section.id}`}
          data-icon-section={section.id}
          className="flex flex-col gap-2"
        >
          <Text variant="eyebrow" tone="muted" id={`${id}-${section.id}`}>
            {section.label}
          </Text>
          <div className={ICON_GRID_CLASS}>
            {section.entries.map((entry) => {
              const key = `${section.id}:${entry.name}`;
              const chosen = entry.name === selected;
              return (
                <button
                  key={key}
                  ref={(node) => {
                    if (node) tiles.current.set(key, node);
                    else tiles.current.delete(key);
                  }}
                  type="button"
                  role="option"
                  aria-selected={chosen}
                  tabIndex={key === stop ? 0 : -1}
                  data-icon={entry.name}
                  aria-label={named ? entry.label : undefined}
                  onFocus={() => setFocused(key)}
                  onClick={() =>
                    activateOnClick ? onActivate(entry) : onSelect(entry)
                  }
                  onDoubleClick={
                    activateOnClick ? undefined : () => onActivate(entry)
                  }
                  className={iconTileClass(chosen)}
                >
                  <IconTileFace entry={entry} />
                </button>
              );
            })}
          </div>
          {section.total > section.entries.length ? (
            <Text variant="caption" tone="muted">
              {ICON_GRID_LABELS.more(section.entries.length, section.total)}
            </Text>
          ) : null}
        </div>
      ))}
    </div>
  );
}
