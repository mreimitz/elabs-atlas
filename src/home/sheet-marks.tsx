/**
 * Owner round 4 (2026-10-05) — small drawing-sheet furniture for Home's hero, in rule ink only
 * (`--hairline-ink-strong`, the same ink the `hairline-*` utilities use) so both themes follow.
 * Decorative: every mark is `aria-hidden` and takes no pointer.
 */
import { cn } from "@elabs-ai/components-ui";

/** A registration target: a ring with a crosshair, the mark a plotter aligns a sheet by. */
export function RegistrationTarget({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      data-slot="sheet-target"
      width={36}
      height={36}
      viewBox="0 0 36 36"
      fill="none"
      stroke="var(--hairline-ink-strong)"
      strokeWidth={1}
      className={cn("pointer-events-none", className)}
    >
      <circle cx="18" cy="18" r="8.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M18 0v11M18 25v11M0 18h11M25 18h11" />
    </svg>
  );
}

/**
 * A scale ruler along a band's top edge: the tick ruler utility hung from the edge (the utility
 * draws along the block-end edge, so the strip is turned), fading out toward its far end.
 */
export function SheetRuler({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-slot="sheet-ruler"
      className={cn(
        "pointer-events-none block h-3 mask-r-from-20% mask-r-to-75%",
        className,
      )}
    >
      <span className="hairline-ticks-x block size-full rotate-180" />
    </span>
  );
}
