/**
 * DG-555: a thing of a chart sheet (a headline, a source line, a part): a button when the sheet
 * is selectable, plain content otherwise. Shared by the chart sheet (`chart-sheet.tsx`) and
 * the card sheet (`chart-card-sheet.tsx`).
 */
import type { ReactNode } from "react";
import {
  isSheetSelected,
  SHEET_SELECTED_RING,
  type ChartSheetSelection,
  type ChartSheetThing,
} from "./chart-sheet-shared";

export const SHEET_FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const FOCUS = SHEET_FOCUS;

/** A thing of the sheet: a button when the sheet is selectable, plain content otherwise. */
export function SheetThing({
  kind,
  id,
  selected,
  onSelect,
  onEdit,
  editOnClick = false,
  block = false,
  children,
}: {
  kind: ChartSheetThing;
  id?: string;
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
  /** Given, a double click (or Enter on the selected thing) starts editing its text. */
  onEdit?: () => void;
  /** DG-556: one click (or Enter) is enough to start editing. */
  editOnClick?: boolean;
  /** Fills its row (a part); otherwise as wide as its text. */
  block?: boolean;
  children: ReactNode;
}) {
  if (!onSelect) return <>{children}</>;
  const on = isSheetSelected(selected, kind, id);
  const select = () => onSelect(id === undefined ? { kind } : { kind, id });
  return (
    <button
      type="button"
      data-thing={kind}
      data-selected={on ? "" : undefined}
      aria-pressed={on}
      className={`rounded-sm text-left font-[inherit] text-inherit ${block ? "block w-full" : ""} ${FOCUS}`}
      style={{ boxShadow: on ? SHEET_SELECTED_RING : undefined }}
      onClick={(editOnClick && onEdit) || select}
      onDoubleClick={onEdit}
      onKeyDown={
        onEdit && !editOnClick
          ? (event) => {
              // The first Enter selects (the button's click); on the selected text it edits.
              if (event.key === "Enter" && on) {
                event.preventDefault();
                onEdit();
              }
            }
          : undefined
      }
    >
      {children}
    </button>
  );
}
