/**
 * DG-556: the texts of a chart sheet, typed in place. One of the sheet's own texts (headline,
 * subheader, source, note, byline) is edited by one click or Enter; a text part is selected by
 * the first click, because it can also be moved and removed, and edited by a double click or
 * Enter on the selected part. The text is edited as authored, with its placeholders. Shared by
 * the chart sheet (`chart-sheet.tsx`) and the card sheet (`chart-card-sheet.tsx`).
 */
import { useState, type ReactNode } from "react";
import type { Chart } from "../spec/chart-source.mjs";
import {
  isSheetSelected,
  SHEET_SELECTED_RING,
  type ChartSheetSelection,
} from "./chart-sheet-shared";
import { SHEET_FOCUS, SheetThing } from "./chart-sheet-thing";

/** The text being edited in place. */
interface TextEdit {
  selection: ChartSheetSelection;
  label: string;
  text: string;
}

const SLOT_LABELS = {
  headline: "Headline",
  subheader: "Subheader",
  source: "Source line",
  note: "Note",
  byline: "Byline",
} as const;
export type SheetTextSlot = keyof typeof SLOT_LABELS;

/** The keyboard goes back to the text once its field is gone. */
function focusSelectedText(field: HTMLElement) {
  const sheet = field.closest('[data-part="chart-sheet"]');
  requestAnimationFrame(() =>
    sheet
      ?.querySelector<HTMLElement>("button[data-thing][data-selected]")
      ?.focus(),
  );
}

/**
 * The field a text is edited in, in the text's own type: Enter or leaving it commits, Escape
 * gives the edit up.
 */
function TextEditor({
  edit,
  onCommit,
  onCancel,
}: {
  edit: TextEdit;
  onCommit: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(edit.text);
  return (
    <textarea
      data-part="chart-text-editor"
      aria-label={edit.label}
      autoFocus
      rows={Math.max(1, Math.ceil(text.length / 60))}
      value={text}
      className={`block w-full resize-none rounded-sm bg-transparent p-0 font-[inherit] text-inherit ${SHEET_FOCUS}`}
      style={{
        lineHeight: "inherit",
        letterSpacing: "inherit",
        fieldSizing: "content",
        boxShadow: SHEET_SELECTED_RING,
      }}
      onFocus={({ currentTarget: field }) =>
        field.setSelectionRange(field.value.length, field.value.length)
      }
      onChange={(event) => setText(event.target.value)}
      onBlur={() => onCommit(text)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          focusSelectedText(event.currentTarget);
          onCommit(text);
        } else if (event.key === "Escape") {
          event.preventDefault();
          focusSelectedText(event.currentTarget);
          onCancel();
        }
      }}
    />
  );
}

/** Draws the texts of a sheet: plain, selectable, or the one field being typed in. */
export function useSheetTexts({
  chart,
  selected,
  onSelect,
  onEditText,
}: {
  chart: Chart;
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
  onEditText?: (selection: ChartSheetSelection, text: string) => void;
}) {
  const [edit, setEdit] = useState<TextEdit | null>(null);
  const draw = (
    selection: ChartSheetSelection,
    label: string,
    authored: string | undefined,
    shown: ReactNode,
    look: { block?: boolean; editOnClick?: boolean },
  ) => {
    const { kind, id } = selection;
    if (edit && isSheetSelected(edit.selection, kind, id))
      return (
        <TextEditor
          key={`${kind}:${id ?? ""}`}
          edit={edit}
          onCancel={() => setEdit(null)}
          onCommit={(text) => {
            setEdit(null);
            if (text !== edit.text) onEditText?.(selection, text);
          }}
        />
      );
    return (
      <SheetThing
        kind={kind}
        id={id}
        selected={selected}
        onSelect={onSelect}
        onEdit={
          onEditText && onSelect && authored !== undefined
            ? () => {
                onSelect(selection);
                setEdit({ selection, label, text: authored });
              }
            : undefined
        }
        {...look}
      >
        {shown}
      </SheetThing>
    );
  };
  return {
    /** One of the sheet's own texts; `block` gives it its whole row to click on. */
    slot: (kind: SheetTextSlot, shown: ReactNode, block = false) =>
      draw({ kind }, SLOT_LABELS[kind], chart.text[kind].text, shown, {
        block,
        editOnClick: true,
      }),
    /** The text of a text part. */
    part: (id: string, shown: ReactNode) => {
      const part = chart.parts.find((item) => item.id === id);
      return draw(
        { kind: "part", id },
        "Text",
        part?.kind === "text" ? part.text : undefined,
        shown,
        { block: true },
      );
    },
  };
}
