/**
 * The summary tiles of a review (DG-215), shared with a design proposal's impact report (DG-326):
 * a number, its label and, where there is more to say, a short note under it.
 */
import { Fragment } from "react";
import { cn } from "@elabs-ai/components-ui";

export interface ReviewTile {
  value: string;
  label: string;
  slot: string;
  /** Under the label. Each part of a list stays whole, so a line breaks only between parts. */
  note?: string | readonly string[] | null;
}

function parts(note: readonly string[]) {
  return note.map((part, index) => {
    const last = index === note.length - 1;
    return (
      <Fragment key={part}>
        <span className="inline-block">
          {part}
          {last ? "" : ","}
        </span>
        {last ? "" : " "}
      </Fragment>
    );
  });
}

export function ReviewTiles({
  tiles,
  label,
  slot = "reviews-tiles",
  className,
}: {
  tiles: readonly ReviewTile[];
  label: string;
  slot?: string;
  className?: string;
}) {
  return (
    <dl
      data-slot={slot}
      aria-label={label}
      className={cn(
        "grid grid-cols-2 gap-2 min-[600px]:grid-cols-4",
        className,
      )}
    >
      {tiles.map((tile) => (
        <div
          key={tile.slot}
          data-slot={tile.slot}
          className="flex min-w-0 flex-col-reverse justify-end gap-0.5 rounded-md border border-border bg-card px-3 py-2"
        >
          <dt className="text-meta text-muted-foreground">
            {tile.label}
            {tile.note ? (
              <span className="block">
                {typeof tile.note === "string" ? tile.note : parts(tile.note)}
              </span>
            ) : null}
          </dt>
          <dd className="text-heading font-semibold tabular-nums">
            {tile.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
