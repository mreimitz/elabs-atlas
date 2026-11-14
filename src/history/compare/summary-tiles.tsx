/**
 * DG-214: the compare review's four tiles: added, changed, removed and comments resolved. The
 * three change tiles filter the Structured tab; they count what that tab lists.
 */
import { cn } from "@elabs-ai/components-ui";
import type { ChangeKind } from "./compare-data";
import { COMPARE_TEXT } from "./compare-marks";
import type { TileCounts } from "./compare-model";

export const TILE_LABELS = {
  group: "Summary of changes",
  added: "Added",
  changed: "Changed",
  removed: "Removed",
  resolved: "Comments resolved",
  filter: (label: string, count: number) =>
    `${label}: ${count}. Show these in the Structured tab`,
} as const;

export function SummaryTiles({
  counts,
  filter,
  onFilter,
}: {
  counts: TileCounts;
  filter: ChangeKind | null;
  onFilter: (next: ChangeKind | null) => void;
}) {
  const kinds: ChangeKind[] = ["added", "changed", "removed"];
  return (
    <ul
      aria-label={TILE_LABELS.group}
      data-slot="compare-tiles"
      className="grid grid-cols-2 gap-2 sm:grid-cols-4"
    >
      {kinds.map((kind) => (
        <li key={kind}>
          <button
            type="button"
            data-tile={kind}
            data-count={counts[kind]}
            aria-pressed={filter === kind}
            aria-label={TILE_LABELS.filter(TILE_LABELS[kind], counts[kind])}
            className={cn(
              "focus-ring flex w-full flex-col items-start rounded-md border border-border px-3 py-2 text-start",
              filter === kind && "border-primary shadow-ring-sm",
            )}
            onClick={() => onFilter(filter === kind ? null : kind)}
          >
            <span className={cn("text-xl font-semibold", COMPARE_TEXT[kind])}>
              {counts[kind]}
            </span>
            <span className="text-meta text-muted-foreground">
              {TILE_LABELS[kind]}
            </span>
          </button>
        </li>
      ))}
      <li>
        <div
          data-tile="resolved"
          data-count={counts.resolved}
          className="flex flex-col items-start rounded-md border border-border px-3 py-2"
        >
          <span className="text-xl font-semibold">{counts.resolved}</span>
          <span className="text-meta text-muted-foreground">
            {TILE_LABELS.resolved}
          </span>
        </div>
      </li>
    </ul>
  );
}
