/**
 * DG-213: the history timeline's compare bar (REVIEW-4 §2.1 "Selection for compare"). Each entry
 * has a tick box; the first tick shows this bar at the foot of the panel ("1 selected · tick one
 * more"), the second enables Compare, and a third tick replaces the oldest tick
 * (`tickSelection`). Compare opens DG-214's compare review on the two (`#m/doc/<id>&compare=`),
 * the older version on the left unless Swap flipped them.
 */
import { ArrowLeftRight, GitCompare } from "lucide-react";
import { Button, ButtonGroup, IconButton, Text } from "@elabs-ai/components-ui";
import type { ComparePair } from "./compare/compare-link";

export const COMPARE_BAR_LABELS = {
  region: "Compare versions",
  one: "1 selected · tick one more",
  two: "2 selected",
  pair: (from: string, to: string) => `From ${from} to ${to}`,
  compare: "Compare",
  swap: "Swap sides",
} as const;

/**
 * The ticks after one tick box changed, oldest tick first. At most two stay: a third tick drops
 * the oldest one.
 */
export function tickSelection(
  selected: readonly string[],
  id: string,
  checked: boolean,
): string[] {
  const rest = selected.filter((value) => value !== id);
  if (!checked) return rest;
  return [...rest, id].slice(-2);
}

/**
 * The pair the review opens: the older of the two on the left (`from`), the newer on the right;
 * `swapped` flips them. A tie keeps the list order (newest first, so the later-listed is older).
 */
export function comparePairOf(
  a: { id: string; createdAt: string; index: number },
  b: { id: string; createdAt: string; index: number },
  swapped = false,
): ComparePair {
  const ta = Date.parse(a.createdAt);
  const tb = Date.parse(b.createdAt);
  const aOlder = ta === tb ? a.index > b.index : ta < tb;
  const pair = aOlder ? { from: a.id, to: b.id } : { from: b.id, to: a.id };
  return swapped ? { from: pair.to, to: pair.from } : pair;
}

export function CompareBar({
  count,
  fromLabel,
  toLabel,
  onCompare,
  onSwap,
}: {
  /** How many entries are ticked (the bar shows from one). */
  count: number;
  /** The left and right versions' times, once two are ticked. */
  fromLabel: string | null;
  toLabel: string | null;
  onCompare: () => void;
  onSwap: () => void;
}) {
  if (count === 0) return null;
  const ready = count === 2;
  return (
    <div
      role="region"
      aria-label={COMPARE_BAR_LABELS.region}
      data-slot="history-compare-bar"
      className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 border-t border-border bg-background py-2"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <Text variant="meta" role="status" className="font-medium">
          {ready ? COMPARE_BAR_LABELS.two : COMPARE_BAR_LABELS.one}
        </Text>
        {ready && fromLabel && toLabel ? (
          <Text variant="meta" tone="muted" className="truncate">
            {COMPARE_BAR_LABELS.pair(fromLabel, toLabel)}
          </Text>
        ) : null}
      </div>
      <ButtonGroup>
        <IconButton
          variant="outline"
          size="icon-sm"
          label={COMPARE_BAR_LABELS.swap}
          icon={<ArrowLeftRight aria-hidden="true" />}
          disabled={!ready}
          onClick={onSwap}
        />
        <Button
          size="sm"
          data-slot="history-compare"
          disabled={!ready}
          onClick={onCompare}
        >
          <GitCompare aria-hidden="true" />
          {COMPARE_BAR_LABELS.compare}
        </Button>
      </ButtonGroup>
    </div>
  );
}
