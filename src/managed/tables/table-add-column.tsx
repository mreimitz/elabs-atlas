/**
 * DG-585: the plus right after the last column's header, where a new column goes (RS-45
 * prototype). It is drawn over the grid, not in it: a column of its own would take part in the
 * order, the arrow keys and a paste. It follows the table's right edge as columns change width and
 * the sheet scrolls sideways, and hides while that edge is out of view. The column menu's "Add
 * column after" puts one anywhere else and is the way by keyboard from a header.
 */
import { IconButton } from "@elabs-ai/components-ui";
import { Plus } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { COLUMN_LABELS } from "./labels";

export function AddColumnButton({ onAdd }: { readonly onAdd: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  // After every draw, not once: grouping, for one, gives the grid a new table element.
  useLayoutEffect(() => {
    const root = button.current?.closest('[data-slot="table-grid"]');
    // The box the table scrolls in: the library names it only while it draws every row.
    const table = root?.querySelector("table");
    const region = table?.parentElement;
    if (!root || !region || !table) return;
    const place = () => {
      const plus = button.current;
      if (!plus) return;
      const at = (plus.offsetParent ?? root).getBoundingClientRect();
      const view = region.getBoundingClientRect();
      const end = table.getBoundingClientRect().right;
      plus.style.left = `${end - at.left + 6}px`;
      // On the middle of the header's line, whatever its height.
      const line = table.tHead?.getBoundingClientRect().height ?? 0;
      plus.style.top = `${view.top - at.top + Math.max(0, (line - plus.offsetHeight) / 2)}px`;
      plus.style.visibility =
        end + 6 + plus.offsetWidth > view.left + region.clientWidth + 1
          ? "hidden"
          : "";
    };
    place();
    // Only sideways, and read in the frame, once the rows are drawn: any reading inside the scroll
    // event made the browser lay the page out twice a frame, and the sheet scrolled at half speed.
    let across = region.scrollLeft;
    let frame = 0;
    const scrolled = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (region.scrollLeft === across) return;
        across = region.scrollLeft;
        place();
      });
    };
    const sizes = new ResizeObserver(place);
    sizes.observe(table);
    sizes.observe(region);
    region.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      region.removeEventListener("scroll", scrolled);
    };
  });
  return (
    <IconButton
      ref={button}
      data-slot="table-add-column"
      label={COLUMN_LABELS.add}
      icon={<Plus />}
      variant="ghost"
      size="icon-sm"
      type="button"
      // Lower than the header's line (28 px), so it stands on its middle.
      className="absolute z-20 size-6 text-muted-foreground"
      onClick={onAdd}
    />
  );
}
