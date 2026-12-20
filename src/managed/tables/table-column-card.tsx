/**
 * DG-585 column card: someone who may change the table adds a column after another, edits a
 * column's name, type, choices and line at the bottom, and deletes a column, all from the column's
 * menu. A type change or a delete that stops something working asks first and lists what stops
 * ("This uses it and stops working"); a delete offers "Hide it instead", which hides the column in
 * the person's own look and changes nothing for anyone else. Each change is a new revision of the
 * table document, saved as the "Only for us" mark is saved (table-column-internal.tsx), and its
 * toast offers Undo, which restores the revision before it (a restore is the only save that may
 * bring a removed column's key back).
 *
 * A worked-out column (a formula and the like) keeps its type here; the card changes only its name.
 * Its formula card, with the first row's result, is a later slice of the milestone "Column card".
 */
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import {
  useCallback,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { managedErrorMessage } from "../client";
import type { ColumnUse } from "../../spec/table-source.mjs";
import {
  COLUMN_LABELS,
  COLUMN_TYPE_LABELS,
  INTERNAL_LABELS,
  TABLE_LABELS,
  TOTAL_LABELS,
  useLine,
} from "./labels";
import type { TableColumn } from "./table-client";
import {
  CARD_TYPES,
  addColumnText,
  cleanOptions,
  columnStops,
  isCardType,
  newColumnKey,
  removeColumnText,
  setColumnText,
  type ColumnDraft,
} from "./table-column-define";
import {
  heldTableText,
  restoreTableText,
  saveTableText,
  SAVE_DEPS,
  TOAST_NOTIFY,
  type InternalNotify,
  type InternalSaveDeps,
  type TableSaved,
} from "./table-column-internal";

/** Types whose value is worked out from other columns or rows. */
const CALCULATED = new Set(["formula", "lookup", "rollup"]);

/** What the card is open for: a new column after `afterKey`, or one column to edit. */
export type CardTarget =
  | { readonly mode: "add"; readonly afterKey: string | null }
  | { readonly mode: "edit"; readonly column: TableColumn };

/** A question before a change that stops something working. */
export interface ColumnAsk {
  readonly verb: "Change" | "Delete";
  readonly column: TableColumn;
  readonly uses: readonly ColumnUse[];
  readonly go: () => void;
  /** Delete only: hides the column in the person's own look instead. */
  readonly hide?: () => void;
}

/** Why the card cannot be saved yet, or null: a name is needed, and no other column may have it. */
export function draftProblem(
  draft: ColumnDraft,
  columns: readonly TableColumn[],
  editing: string | null,
): string | null {
  const name = draft.label.trim();
  if (!name) return COLUMN_LABELS.nameMissing;
  const lower = name.toLowerCase();
  if (columns.some((c) => c.key !== editing && c.label.toLowerCase() === lower))
    return COLUMN_LABELS.nameTaken;
  return null;
}

/** The card's draft for `target`: the column as it is, or an empty text column. */
export function startDraft(target: CardTarget): ColumnDraft {
  if (target.mode === "add") return { label: "", type: "text" };
  const c = target.column;
  return {
    label: c.label,
    type: c.type,
    ...(c.type === "choice" ? { options: [...(c.options ?? [])] } : {}),
    ...(c.type === "number" ? { total: c.total ?? null } : {}),
  };
}

/** The menu entries the card brings to a column's menu (an editor's only). */
export interface ColumnMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

/** What the page does with the card: its menu entries for a column, and the card itself. */
export interface ColumnCardControls {
  /** `first` is the table's first column, which names the row and cannot be deleted. */
  readonly items: (column: TableColumn, first: boolean) => ColumnMenuItem[];
  readonly view: ReactNode;
}

interface Options {
  /** Hides the column in the person's own look ("Hide it instead"). */
  readonly onHide: (key: string) => void;
  /** The rows to read again after a change that changes what they hold (a type, a delete, an undo). */
  readonly onRowsChanged: () => void;
  readonly deps?: InternalSaveDeps;
  readonly notify?: InternalNotify;
}

/**
 * The column card of the table `tableId` for someone who may change it; undefined for anyone else,
 * so their column menu has none of its entries.
 */
export function useColumnCard(
  tableId: string,
  canEdit: boolean,
  columns: readonly TableColumn[],
  { onHide, onRowsChanged, deps = SAVE_DEPS, notify = TOAST_NOTIFY }: Options,
): ColumnCardControls | undefined {
  const [target, setTarget] = useState<CardTarget | null>(null);
  const [ask, setAsk] = useState<ColumnAsk | null>(null);

  const report = useCallback(
    (
      saved: TableSaved | null,
      message: string,
      label: string,
      rowsChanged: boolean,
    ) => {
      if (rowsChanged) onRowsChanged();
      if (!saved) return;
      notify.done(message, TABLE_LABELS.undo, () => {
        restoreTableText(
          tableId,
          saved.from,
          saved.to,
          COLUMN_LABELS.summaryBack(label),
          deps,
        ).then(onRowsChanged, (error: unknown) =>
          notify.failed(managedErrorMessage(error) || INTERNAL_LABELS.failed),
        );
      });
    },
    [tableId, deps, notify, onRowsChanged],
  );
  const failed = useCallback(
    (error: unknown) =>
      notify.failed(managedErrorMessage(error) || INTERNAL_LABELS.failed),
    [notify],
  );

  const remove = useCallback(
    (column: TableColumn) =>
      saveTableText(
        tableId,
        (yaml) => removeColumnText(yaml, column.key),
        COLUMN_LABELS.summaryRemove(column.label),
        deps,
      ).then(
        (saved) =>
          report(
            saved,
            COLUMN_LABELS.removed(column.label),
            column.label,
            true,
          ),
        failed,
      ),
    [tableId, deps, report, failed],
  );

  const askOrRemove = useCallback(
    (column: TableColumn) => {
      heldTableText(tableId, deps).then((yaml: string) => {
        const uses = columnStops(yaml, column.key);
        if (!uses.length) return void remove(column);
        setAsk({
          verb: "Delete",
          column,
          uses,
          go: () => void remove(column),
          hide: () => onHide(column.key),
        });
      }, failed);
    },
    [tableId, deps, remove, onHide, failed],
  );

  const submit = useCallback(
    (draft: ColumnDraft) => {
      if (!target) return;
      if (target.mode === "add") {
        const key = newColumnKey(
          draft.label,
          columns.map((c) => c.key),
        );
        const label = draft.label.trim();
        setTarget(null);
        void saveTableText(
          tableId,
          (yaml) => addColumnText(yaml, key, draft, target.afterKey),
          COLUMN_LABELS.summaryAdd(label),
          deps,
        ).then(
          (saved) => report(saved, COLUMN_LABELS.added(label), label, false),
          failed,
        );
        return;
      }
      const column = target.column;
      const label = draft.label.trim();
      const typeChanged = draft.type !== column.type;
      const save = () =>
        void saveTableText(
          tableId,
          (yaml) => setColumnText(yaml, column.key, draft),
          COLUMN_LABELS.summarySet(label),
          deps,
        ).then(
          (saved) =>
            report(saved, COLUMN_LABELS.changed(label), label, typeChanged),
          failed,
        );
      setTarget(null);
      if (!typeChanged) return save();
      heldTableText(tableId, deps).then((yaml: string) => {
        const uses = columnStops(yaml, column.key);
        if (!uses.length) return save();
        setAsk({ verb: "Change", column, uses, go: save });
      }, failed);
    },
    [target, columns, tableId, deps, report, failed],
  );

  const items = useCallback(
    (column: TableColumn, first: boolean): ColumnMenuItem[] => [
      {
        id: "edit-column",
        label: COLUMN_LABELS.edit,
        icon: <Pencil aria-hidden />,
        onSelect: () => setTarget({ mode: "edit", column }),
      },
      {
        id: "add-column-after",
        label: COLUMN_LABELS.insert,
        icon: <Plus aria-hidden />,
        onSelect: () => setTarget({ mode: "add", afterKey: column.key }),
      },
      {
        id: "delete-column",
        label: COLUMN_LABELS.remove,
        icon: <Trash2 aria-hidden />,
        disabled: first,
        onSelect: () => askOrRemove(column),
      },
    ],
    [askOrRemove],
  );

  const view = (
    <>
      {target ? (
        <ColumnCardDialog
          key={target.mode === "edit" ? target.column.key : "new"}
          target={target}
          columns={columns}
          onSubmit={submit}
          onClose={() => setTarget(null)}
        />
      ) : null}
      {ask ? <ColumnAskDialog ask={ask} onClose={() => setAsk(null)} /> : null}
    </>
  );
  return canEdit ? { items, view } : undefined;
}

/** The card: name, type, a choice column's choices, a number column's line at the bottom. */
export function ColumnCardDialog({
  target,
  columns,
  onSubmit,
  onClose,
}: {
  readonly target: CardTarget;
  readonly columns: readonly TableColumn[];
  readonly onSubmit: (draft: ColumnDraft) => void;
  readonly onClose: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<ColumnDraft>(() => startDraft(target));
  const editing = target.mode === "edit" ? target.column : null;
  const problem = draftProblem(draft, columns, editing?.key ?? null);
  const [tried, setTried] = useState(false);
  // A column whose type the card does not offer keeps it; the card changes only its name.
  const worked = editing !== null && !isCardType(editing.type);
  const calculated =
    editing !== null && CALCULATED.has(editing.type) ? true : false;
  const options = draft.options ?? [];
  const setOption = (index: number, value: string) =>
    setDraft((d) => ({
      ...d,
      options: (d.options ?? []).map((o, i) => (i === index ? value : o)),
    }));
  const onForm = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problem) return;
    onSubmit({
      ...draft,
      ...(draft.type === "choice"
        ? { options: cleanOptions(draft.options ?? []) }
        : {}),
    });
  };
  const title = editing
    ? COLUMN_LABELS.editTitle(editing.label)
    : COLUMN_LABELS.addTitle;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent data-slot="table-column-card" className="sm:max-w-md">
        <form onSubmit={onForm} noValidate className="contents">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {worked ? (
              <DialogDescription>
                {calculated ? COLUMN_LABELS.calculated : COLUMN_LABELS.keepsType}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-name`}>{COLUMN_LABELS.name}</Label>
              <Input
                id={`${id}-name`}
                autoFocus
                value={draft.label}
                placeholder={COLUMN_LABELS.namePlaceholder}
                aria-invalid={tried && problem !== null ? true : undefined}
                aria-describedby={problem ? `${id}-problem` : undefined}
                onChange={(event) => {
                  const label = event.target.value;
                  setDraft((d) => ({ ...d, label }));
                }}
              />
              {problem && (tried || problem === COLUMN_LABELS.nameTaken) ? (
                <span
                  id={`${id}-problem`}
                  className="text-caption text-destructive-text"
                >
                  {problem}
                </span>
              ) : null}
            </div>
            {worked ? null : (
              <div className="flex flex-col gap-1.5">
                <Label id={`${id}-type`}>{COLUMN_LABELS.type}</Label>
                <RadioGroup
                  aria-labelledby={`${id}-type`}
                  value={draft.type}
                  onValueChange={(type) =>
                    setDraft((d) => ({
                      ...d,
                      type,
                      ...(type === "choice" && !d.options?.length
                        ? { options: [""] }
                        : {}),
                    }))
                  }
                  className="grid grid-cols-2 gap-2"
                >
                  {CARD_TYPES.map((type) => (
                    <div key={type} className="flex items-center gap-2">
                      <RadioGroupItem id={`${id}-${type}`} value={type} />
                      <Label htmlFor={`${id}-${type}`} className="font-normal">
                        {COLUMN_TYPE_LABELS[type]}
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              </div>
            )}
            {draft.type === "choice" ? (
              <fieldset className="flex flex-col gap-1.5">
                <legend className="text-label">{COLUMN_LABELS.choices}</legend>
                {options.map((option, index) => (
                  <div key={index} className="flex items-center gap-1">
                    <Input
                      value={option}
                      aria-label={COLUMN_LABELS.choice(index + 1)}
                      onChange={(event) => setOption(index, event.target.value)}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          index === options.length - 1
                        ) {
                          event.preventDefault();
                          setDraft((d) => ({
                            ...d,
                            options: [...(d.options ?? []), ""],
                          }));
                        }
                      }}
                    />
                    <IconButton
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      label={COLUMN_LABELS.removeChoice}
                      icon={<X />}
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          options: (d.options ?? []).filter(
                            (_, i) => i !== index,
                          ),
                        }))
                      }
                    />
                  </div>
                ))}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      options: [...(d.options ?? []), ""],
                    }))
                  }
                >
                  <Plus aria-hidden />
                  {COLUMN_LABELS.addChoice}
                </Button>
              </fieldset>
            ) : null}
            {draft.type === "number" ? (
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor={`${id}-total`}>
                  {COLUMN_LABELS.atTheBottom}
                </Label>
                <Select
                  value={draft.total ?? "none"}
                  onValueChange={(value) =>
                    setDraft((d) => ({
                      ...d,
                      total:
                        value === "sum" || value === "average" ? value : null,
                    }))
                  }
                >
                  <SelectTrigger
                    id={`${id}-total`}
                    aria-label={COLUMN_LABELS.atTheBottom}
                    className="w-36"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(["none", "sum", "average"] as const).map((value) => (
                      <SelectItem key={value} value={value}>
                        {TOTAL_LABELS[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {COLUMN_LABELS.cancel}
            </Button>
            <Button type="submit">
              {editing ? COLUMN_LABELS.done : COLUMN_LABELS.add}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "Change “Days”?" / "Delete “Days”?" with what stops working; a delete offers to hide instead. */
export function ColumnAskDialog({
  ask,
  onClose,
}: {
  readonly ask: ColumnAsk;
  readonly onClose: () => void;
}) {
  const lines = useMemo(() => ask.uses.map(useLine), [ask.uses]);
  return (
    <AlertDialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <AlertDialogContent data-slot="table-column-ask">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {COLUMN_LABELS.askTitle(ask.verb, ask.column.label)}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {COLUMN_LABELS.uses(ask.uses.length)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="flex flex-col gap-1 text-body">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
        <AlertDialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            onClick={() => {
              onClose();
              ask.go();
            }}
          >
            {COLUMN_LABELS.anyway(ask.verb)}
          </Button>
          <span className="flex gap-2">
            <AlertDialogCancel>{COLUMN_LABELS.cancel}</AlertDialogCancel>
            {ask.hide ? (
              <Button
                onClick={() => {
                  onClose();
                  ask.hide?.();
                }}
              >
                {COLUMN_LABELS.hideInstead}
              </Button>
            ) : null}
          </span>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
