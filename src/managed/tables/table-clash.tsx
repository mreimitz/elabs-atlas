/**
 * DG-589 (S4): two people changed the same cell. The cell shows the other person's value; the
 * person who typed is asked which one stays, and nothing typed is lost until they answer.
 *
 * Three ways lead here: the server refused a typed value because the cell changed since; the cell
 * changed on the page while its editor was open; the text of the opened row's own box changed
 * under the person (`table-row-field.tsx` asks in place). In the grid and on a board the question
 * stands at the cell; the opened row shows it under the value.
 */
import {
  Button,
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@elabs-ai/components-ui";
import { useMemo, useRef, useState, type RefObject } from "react";
import type { PersonName } from "./table-cell-editors";
import type { TableColumn, TableRow } from "./table-client";
import {
  clashSentence,
  LIVE_LABELS,
  quotedValue,
  theirsLabel,
} from "./table-live-labels";
import { sameCell, type CellEdit, type WriteOutcome } from "./table-writes";

/** One typed value that met someone else's. */
export interface CellClash {
  readonly rowId: string;
  readonly key: string;
  readonly mine: unknown;
  /** Who made the change (a subject id); null when nobody is named. */
  readonly author: string | null;
}

/** The clash of a write of one cell, when that cell was refused. */
export function clashOf(
  edits: readonly CellEdit[],
  outcome: Pick<WriteOutcome, "conflicts">,
): CellClash | null {
  const [edit] = edits;
  const [met] = outcome.conflicts;
  if (!edit || !met || edits.length !== 1) return null;
  return { ...met, mine: edit.value, author: met.author };
}

export interface CellClashes {
  readonly open: readonly CellClash[];
  ask(clash: CellClash): void;
  drop(clash: Pick<CellClash, "rowId" | "key">): void;
  /** The typing in a cell starts: the value it shows now is what the person goes by. */
  noteTyping(rowId: string, key: string): void;
  /** The clash of a typed value whose cell changed since its typing started. */
  typedOver(edit: CellEdit, me: string | null): CellClash | null;
}

export function useCellClashes(
  rows: RefObject<readonly TableRow[]>,
  authorOf: (rowId: string, key: string) => string | null | undefined,
): CellClashes {
  const [open, setOpen] = useState<readonly CellClash[]>([]);
  const author = useRef(authorOf);
  author.current = authorOf;
  const typing = useRef<{ rowId: string; key: string; value: unknown } | null>(
    null,
  );
  const actions = useMemo(() => {
    const others = (
      list: readonly CellClash[],
      c: Pick<CellClash, "rowId" | "key">,
    ) => list.filter((o) => o.rowId !== c.rowId || o.key !== c.key);
    return {
      ask: ({ rowId, key, mine, author: by }: CellClash) =>
        setOpen((list) => [
          ...others(list, { rowId, key }),
          { rowId, key, mine, author: by },
        ]),
      drop: (clash: Pick<CellClash, "rowId" | "key">) =>
        setOpen((list) => others(list, clash)),
      noteTyping(rowId: string, key: string) {
        const row = rows.current.find((r) => r.id === rowId);
        typing.current = row
          ? { rowId, key, value: row.cells[key] ?? null }
          : null;
      },
      typedOver(edit: CellEdit, me: string | null): CellClash | null {
        const was = typing.current;
        typing.current = null;
        if (was?.rowId !== edit.rowId || was.key !== edit.key) return null;
        if (sameCell(was.value, edit.previous)) return null;
        const by = author.current(edit.rowId, edit.key) ?? null;
        if (by !== null && by === me) return null;
        return {
          rowId: edit.rowId,
          key: edit.key,
          mine: edit.value,
          author: by,
        };
      },
    };
  }, [rows]);
  return useMemo(() => ({ open, ...actions }), [open, actions]);
}

export interface ClashQuestionProps {
  readonly column: TableColumn;
  /** The other person's value, as the cell holds it now. */
  readonly theirs: unknown;
  /** What this person typed, where it is not on the screen any more. */
  readonly mine?: unknown;
  readonly author: string | null;
  readonly personName: PersonName;
  readonly onAnswer: (keepMine: boolean) => void;
}

/** The question itself: who changed it to what, Keep mine and Use theirs. */
export function ClashQuestion({
  column,
  theirs,
  mine,
  author,
  personName,
  onAnswer,
}: ClashQuestionProps) {
  const who = author === null ? null : personName(author);
  const typed = mine === undefined ? "" : quotedValue(column, mine, personName);
  return (
    <div
      role="alert"
      data-slot="table-clash"
      className="flex flex-col gap-2 text-body"
    >
      <span className="break-words">
        {clashSentence(who, quotedValue(column, theirs, personName))}
      </span>
      {typed === "" ? null : (
        <span className="break-words text-caption text-muted-foreground">
          {`You typed “${typed}”.`}
        </span>
      )}
      <span className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => onAnswer(true)}
        >
          {LIVE_LABELS.keepMine}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => onAnswer(false)}
        >
          {theirsLabel(who)}
        </Button>
      </span>
    </div>
  );
}

/** The drawn cell (or board card) of a clash, inside the page. */
const placeOfClash = (root: HTMLElement | null, c: CellClash) =>
  root?.querySelector<HTMLElement>(
    `[data-grid-row="${CSS.escape(c.rowId)}"][data-grid-col="${CSS.escape(c.key)}"]`,
  ) ??
  root?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(c.rowId)}"]`) ??
  null;

/**
 * The question at the cell. It never takes the focus from a value being typed, and a press beside
 * it leaves it open: only an answer ends it.
 */
export function CellClashPopover({
  clash,
  root,
  ...question
}: Omit<ClashQuestionProps, "mine"> & {
  readonly clash: CellClash;
  readonly root: RefObject<HTMLElement | null>;
}) {
  const content = useRef<HTMLDivElement>(null);
  const anchor = useMemo(() => {
    let last: DOMRect | null = null;
    return {
      current: {
        // The cell may be drawn anew, or leave the page while the grid scrolls.
        getBoundingClientRect: () => {
          const now =
            placeOfClash(root.current, clash)?.getBoundingClientRect() ?? last;
          last = now ?? root.current?.getBoundingClientRect() ?? new DOMRect();
          return last;
        },
      },
    };
  }, [clash, root]);
  const answer = (keepMine: boolean) => {
    const back = content.current?.contains(document.activeElement);
    question.onAnswer(keepMine);
    if (back) placeOfClash(root.current, clash)?.focus({ preventScroll: true });
  };
  return (
    <Popover open>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        ref={content}
        tabIndex={-1}
        data-slot="table-clash-at-cell"
        aria-label={LIVE_LABELS.clash}
        align="start"
        side="bottom"
        sideOffset={2}
        collisionPadding={8}
        className="w-80 max-w-[calc(100vw-1rem)] p-3 outline-none"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (
            !document.activeElement?.closest(
              "input, textarea, [contenteditable='true']",
            )
          )
            content.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          if (content.current?.contains(document.activeElement)) answer(false);
        }}
      >
        <ClashQuestion {...question} mine={clash.mine} onAnswer={answer} />
      </PopoverContent>
    </Popover>
  );
}
