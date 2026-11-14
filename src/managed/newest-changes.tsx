/**
 * DG-329 (P23): what changed since a pin, newest first, as the design block lists it. However far
 * behind the pin is, the newest row shows, and a ghost button beside the heading shows the earlier
 * ones: so the window is as tall for a pin one version behind as for one twenty behind, and grows
 * only when the person asks. The heading's row is a small control tall whether or not the button
 * is there, so the loading shape, drawn before anyone knows how far behind the pin is, keeps its
 * room exactly (`design-block-loading.tsx`). Two rows were asked for; with two, a pin one version
 * behind (the common case) drew a row of room it then gave back, 20 px on a story, 30 on a document.
 * The newest row keeps to one line while folded (a part marked `data-newest-clamp` ends in an
 * ellipsis, its words whole in a title): a long summary would else grow the window past the room
 * the loading shape kept. Cut, it is a reason to unfold, so the button offers its whole text.
 * The button keeps one width as it toggles (P30): both of its labels take the same cell, the one
 * not said hidden, so its edges stay under the pointer that pressed it.
 * Folded, the list's first column is sized for every row, shown or not (P37): an unseen copy of
 * each row's `label`, stacked in the first row's cell, so the newest row does not move sideways
 * when a wider label unfolds under it.
 */
import { Button } from "@elabs-ai/components-ui";
import {
  Fragment,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

/** How many of the newest rows show before the person asks for more. */
export const NEWEST_SHOWN = 1;

export const NEWEST_CHANGES_LABELS = {
  earlier: (count: number, noun: "change" | "version") =>
    `Show ${count} earlier ${noun}${count === 1 ? "" : "s"}`,
  fewer: (noun: "change" | "version") => `Show fewer ${noun}s`,
  more: "Show more",
  less: "Show less",
} as const;

/** The heading's row: as tall as the button it may hold (`h-control-sm`, which has no min-h form). */
export const NEWEST_HEADING_ROW =
  "flex min-h-[calc(var(--spacing)*(var(--control-size)-1))] flex-wrap items-center justify-between gap-x-2";

export function NewestChanges<T>({
  heading,
  noun,
  items,
  keyOf,
  row,
  listClassName,
  rowClassName,
  label,
}: {
  heading: string;
  noun: "change" | "version";
  /** Newest first. */
  items: readonly T[];
  keyOf: (item: T) => string;
  /**
   * `open`: unfolded, so a row may take what lines it needs. `cut`: folded, the newest row's
   * `data-newest-clamp` part ends in an ellipsis (its words then belong in a title).
   */
  row: (item: T, open: boolean, cut: boolean) => ReactNode;
  listClassName: string;
  rowClassName: string;
  /**
   * A row's first cell, as `row` draws it, for a list whose first column is as wide as its widest
   * cell: folded, every row's is laid unseen in that column, so the column does not widen as
   * the rows unfold.
   */
  label?: (item: T) => ReactNode;
}) {
  const headingId = useId();
  const listId = useId();
  const [all, setAll] = useState(false);
  // Whether the folded newest row ends in an ellipsis; unfolded, what it was folded is kept, so the
  // button that unfolded it stays to fold it again.
  const [cut, setCut] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const node = list.current;
    if (node === null || all) return;
    const measure = () => {
      const clamp = node.querySelector<HTMLElement>("[data-newest-clamp]");
      setCut(clamp !== null && clamp.scrollWidth > clamp.clientWidth + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [all, items]);
  if (items.length === 0) return null;
  const earlier = items.length - NEWEST_SHOWN;
  const shown = all ? items : items.slice(0, NEWEST_SHOWN);
  const sized = label !== undefined && shown.length < items.length;
  const [folded, unfolded] =
    earlier > 0
      ? [
          NEWEST_CHANGES_LABELS.earlier(earlier, noun),
          NEWEST_CHANGES_LABELS.fewer(noun),
        ]
      : [NEWEST_CHANGES_LABELS.more, NEWEST_CHANGES_LABELS.less];
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <div className={NEWEST_HEADING_ROW}>
        <h4 id={headingId} className="text-meta font-medium">
          {heading}
        </h4>
        {earlier > 0 || cut ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={all}
            aria-controls={listId}
            data-slot="newest-changes-more"
            className="-me-2"
            onClick={() => setAll((was) => !was)}
          >
            <span className="grid text-center *:[grid-area:1/1]">
              <span
                className={all ? "invisible" : undefined}
                aria-hidden={all || undefined}
              >
                {folded}
              </span>
              <span
                className={all ? undefined : "invisible"}
                aria-hidden={!all || undefined}
              >
                {unfolded}
              </span>
            </span>
          </Button>
        ) : null}
      </div>
      <ul
        ref={list}
        id={listId}
        data-slot="story-template-changes"
        className={listClassName}
      >
        {shown.map((item, index) => (
          <li
            key={keyOf(item)}
            // The sizer is placed in the first row's cell; the first row is placed there too, or
            // the grid would move it to a row of its own below.
            className={
              sized && index === 0
                ? `${rowClassName} row-start-1`
                : rowClassName
            }
          >
            {row(item, all, cut)}
          </li>
        ))}
        {sized ? (
          // No height, so no row and no row gap of its own: only its width counts.
          <li
            aria-hidden="true"
            data-slot="newest-changes-sizer"
            className="invisible col-start-1 row-start-1 grid h-0 overflow-hidden *:[grid-area:1/1]"
          >
            {items.map((item) => (
              <Fragment key={keyOf(item)}>{label(item)}</Fragment>
            ))}
          </li>
        ) : null}
      </ul>
    </section>
  );
}
