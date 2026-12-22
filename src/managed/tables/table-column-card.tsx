/**
 * DG-585 column card: someone who may change the table adds a column after another, edits a
 * column's name, type, choices or formula, and deletes a column, all from the column's menu. A
 * formula column's card shows the formula with the first row's result. A type change or a delete
 * that stops something working asks first and lists what stops ("This uses it and stops
 * working"); when the change would leave something the server refuses (a formula reading a
 * column that is gone), the question offers no "anyway", only Cancel and, for a delete, "Hide it
 * instead", which hides the column in the person's own look and changes nothing for anyone else.
 * Cancelling the question keeps the card open as the person left it.
 *
 * Each change is one call of the define path the MCP `table` tool runs (`defineTable`: addColumn
 * with after, setColumn, removeColumn), saved as a new revision of the table document as the
 * "Only for us" mark is saved (table-column-internal.tsx), and its toast offers the one Undo of
 * every definition change: a restore of the revision before (`undoBy`), the only save that may
 * bring a removed column's key back. DG-585: a change that renames choices in place sends
 * renameOption operations (the rows and saved views follow, in one save), and its Undo renames
 * them back on the new head (`renameUndo`), so the rows follow back too. A new column takes its name as its key; when the server
 * refuses that key because an earlier column had it, the card tries once more with a random tail.
 *
 * Adding a column, the name guesses the type ("Due date" a date, "Hours" a number, `guessType`)
 * until the person picks a type; after Add the focus lands in the new column's first cell.
 *
 * "At the bottom" sets what the grid's totals row shows under the column (Nothing, Sum or
 * Average). The card offers it only for the types that take a total (`totalChoices`: number,
 * formula, rollup); a type change to one without drops it by the define's rule. It saves and
 * undoes as the card's other fields do.
 */
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  IconButton,
  Input,
  Label,
  Popover,
  PopoverAnchor,
  PopoverContent,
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
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { FormulaEditor } from "../../editor/formula/formula-editor";
import { formulaLanguage } from "../../editor/formula/formula-language";
import type {
  FormulaContext,
  FormulaEvaluation,
  FormulaName,
} from "../../editor/formula/formula-service";
import { keepsFormulaMenuOpen } from "../../editor/formula/formula-widget-host";
import { showFormula, todaySerial } from "../../spec/formula/index.mjs";
import {
  sampleValues,
  type DefineOperation,
  type DefineStop,
} from "../../spec/table-define.mjs";
import { tableFormulaNames } from "../../spec/table-formula.mjs";
import { totalChoices } from "../../spec/table-source.mjs";
import {
  COLUMN_LABELS,
  COLUMN_TYPE_LABELS,
  LINK_LABELS,
  TABLE_LABELS,
  useLine,
} from "./labels";
import type { TableColumn, TableRow } from "./table-client";
import { cellText, TypeIcon } from "./table-cell-editors";
import {
  CARD_TYPES,
  addOperation,
  applyOperations,
  cleanOptions,
  dryRun,
  guessType,
  isCardType,
  newColumnKey,
  removeOperation,
  renamesOf,
  renameUndo,
  setOperations,
  type ColumnDraft,
  type ColumnTotal,
} from "./table-column-define";
import {
  definitionErrorMessage,
  heldTableText,
  isKeyRemoved,
  saveTableText,
  undoBy,
  SAVE_DEPS,
  TOAST_NOTIFY,
  type InternalNotify,
  type InternalSaveDeps,
  type TableSaved,
} from "./table-column-internal";
import {
  ColumnAddUpFields,
  ColumnLinkFields,
  ColumnNameSuggestions,
  addUpName,
  firstAddUp,
  useLinkingColumns,
} from "./table-column-links";
import {
  addedUpElsewhere,
  nameColumn,
  shownLabel,
  type LinkedTables,
  type UseElsewhere,
} from "./table-linked-tables";
import { linkedTableId } from "./table-links";

/** Types whose cells are read again after a save: their values are worked out by the server. */
const READ_AGAIN = new Set(["formula", "link", "lookup", "rollup"]);
const NO_TABLES: LinkedTables = new Map();

/** Types whose value is worked out from other columns or rows. */
const CALCULATED = new Set(["formula", "lookup", "rollup"]);
/** The key a column the card is adding goes by in its formula's sample. */
const NEW_KEY = "__new_column";

/** What the card is open for: a new column after `afterKey`, or one column to edit. */
export type CardTarget =
  | { readonly mode: "add"; readonly afterKey: string | null }
  | { readonly mode: "edit"; readonly column: TableColumn };

/** A question before a change that stops something working. */
export interface ColumnAsk {
  readonly verb: "Change" | "Delete";
  readonly column: TableColumn;
  readonly uses: readonly (DefineStop | UseElsewhere)[];
  /** The change would leave something the server refuses: no "anyway". */
  readonly blocked: boolean;
  readonly go: () => void;
  /** Delete only: hides the column in the person's own look instead. */
  readonly hide?: () => void;
}

/** Why the card cannot be saved yet, or null: a name is needed, no other column may have it. */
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
  if (draft.type === "formula" && !draft.formula?.trim())
    return COLUMN_LABELS.formulaMissing;
  if (draft.type === "link" && !draft.table) return LINK_LABELS.tableMissing;
  if (draft.type === "rollup" && !(draft.table && draft.link && draft.agg))
    return LINK_LABELS.addUpMissing;
  if (draft.type === "rollup" && draft.agg !== "count" && !draft.column)
    return LINK_LABELS.addUpMissing;
  return null;
}

const namesOf = (columns: readonly TableColumn[]) =>
  columns.map((c) => ({ key: c.key, label: c.label }));

/** A formula column's formula as the card shows it: column names in braces. */
export const shownFormula = (
  column: TableColumn,
  columns: readonly TableColumn[],
): string =>
  column.formula ? showFormula(column.formula, namesOf(columns)) : "";

/** The card's draft for `target`: the column as it is, or an empty text column. */
export function startDraft(
  target: CardTarget,
  columns: readonly TableColumn[] = [],
): ColumnDraft {
  if (target.mode === "add") return { label: "", type: "text" };
  const c = target.column;
  return {
    label: c.label,
    type: c.type,
    ...(c.type === "choice" ? { options: [...(c.options ?? [])] } : {}),
    ...(c.type === "formula" ? { formula: shownFormula(c, columns) } : {}),
    ...(c.type === "link" ? { table: c.table, many: c.many === true } : {}),
    ...(c.type === "lookup" ? { via: c.via, column: c.column } : {}),
    ...(c.type === "rollup"
      ? {
          table: c.table,
          link: c.link,
          agg: c.agg,
          column: c.column,
          where: c.where ?? null,
        }
      : {}),
    ...(c.total ? { total: c.total } : {}),
  };
}

/** A column the card added: its key, and the save (null when nothing changed). */
export interface AddedColumn {
  readonly key: string;
  readonly saved: TableSaved | null;
}

/**
 * Adds the draft as a new column after `after`: under its name as its key, and when the server
 * refuses that key (an earlier column had it, `key-removed`) once more with a random tail. A
 * second refusal is the caller's (`definitionErrorMessage` says it in words).
 */
export async function addColumn(
  tableId: string,
  draft: ColumnDraft,
  after: string | null,
  taken: readonly string[],
  deps: InternalSaveDeps,
  random: () => number = Math.random,
): Promise<AddedColumn> {
  const label = draft.label.trim();
  const attempt = async (key: string): Promise<AddedColumn> => ({
    key,
    saved: await saveTableText(
      tableId,
      (yaml) => applyOperations(yaml, [addOperation(key, draft, after)]),
      COLUMN_LABELS.summaryAdd(label),
      deps,
    ),
  });
  try {
    return await attempt(newColumnKey(label, taken));
  } catch (error) {
    if (!isKeyRemoved(error)) throw error;
    return attempt(newColumnKey(label, taken, { tail: true, random }));
  }
}

/**
 * Saves `operations` as one change of the table's definition; the choices they rename go with
 * the save (DG-585), and `onHead`, when given, is the head they must be made on (an Undo's).
 */
export const saveOperations = (
  tableId: string,
  operations: readonly DefineOperation[],
  summary: string,
  deps: InternalSaveDeps,
  onHead?: string,
): Promise<TableSaved | null> =>
  saveTableText(
    tableId,
    (yaml) => applyOperations(yaml, operations),
    summary,
    deps,
    {
      renameOptions: renamesOf(operations),
      ...(onHead === undefined ? {} : { onHead }),
    },
  );

/**
 * DG-585: says `message` with the Undo of a change that renamed choices: `back` (renameUndo) on
 * the head the change saved, then `onBack`; an Undo that does not go through says why.
 */
export function undoRenameBy(
  tableId: string,
  saved: TableSaved,
  back: readonly DefineOperation[],
  message: string,
  summary: string,
  deps: InternalSaveDeps,
  notify: InternalNotify,
  onBack: () => void = () => undefined,
): void {
  notify.done(message, TABLE_LABELS.undo, () => {
    saveOperations(tableId, back, summary, deps, saved.to).then(
      onBack,
      (error: unknown) => notify.failed(definitionErrorMessage(error)),
    );
  });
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
  /** Opens the card for a new column after `afterKey`. */
  readonly add: (afterKey: string) => void;
  /** Deletes the column, asking first when something reads it. */
  readonly remove: (column: TableColumn) => Promise<void>;
  readonly view: ReactNode;
}

interface Options {
  /** Hides the column in the person's own look ("Hide it instead"). */
  readonly onHide: (key: string) => void;
  /** The rows to read again after a change that changes what they hold (a type, a delete, an undo). */
  readonly onRowsChanged: () => void;
  /** The table's first row: a formula's result is shown for it. */
  readonly firstRow?: TableRow | null;
  /** A column was added under `key`: the page puts the focus in its first cell. */
  readonly onAdded?: (key: string) => void;
  /** DG-586: the tables this table's columns link to. */
  readonly tables?: LinkedTables;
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
  {
    onHide,
    onRowsChanged,
    firstRow = null,
    onAdded,
    tables = NO_TABLES,
    deps = SAVE_DEPS,
    notify = TOAST_NOTIFY,
  }: Options,
): ColumnCardControls | undefined {
  const [target, setTarget] = useState<CardTarget | null>(null);
  const [ask, setAsk] = useState<ColumnAsk | null>(null);
  const [busy, setBusy] = useState(false);
  // An Add that saved: the closing card leaves the focus where `onAdded` puts it.
  const added = useRef(false);

  const report = useCallback(
    (
      saved: TableSaved | null,
      message: string,
      label: string,
      rowsChanged: boolean,
    ) => {
      if (rowsChanged) onRowsChanged();
      if (!saved) return;
      undoBy(
        tableId,
        saved,
        message,
        COLUMN_LABELS.summaryBack(label),
        deps,
        notify,
        onRowsChanged,
      );
    },
    [tableId, deps, notify, onRowsChanged],
  );
  const failed = useCallback(
    (error: unknown) => notify.failed(definitionErrorMessage(error)),
    [notify],
  );

  const remove = useCallback(
    (column: TableColumn) =>
      saveOperations(
        tableId,
        [removeOperation(column.key)],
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
    (column: TableColumn): Promise<void> =>
      heldTableText(tableId, deps)
        .then(async (yaml: string) => {
          const run = dryRun(yaml, [removeOperation(column.key)]);
          const uses = [
            ...run.stops,
            ...(await addedUpElsewhere(tableId, column.key, columns, deps)),
          ];
          if (!uses.length && !run.blocked.length) return remove(column);
          setAsk({
            verb: "Delete",
            column,
            uses,
            blocked: run.blocked.length > 0,
            go: () => void remove(column),
            hide: () => onHide(column.key),
          });
          return undefined;
        })
        .catch(failed),
    [tableId, columns, deps, remove, onHide, failed],
  );

  const submit = useCallback(
    (draft: ColumnDraft) => {
      if (!target) return;
      const label = draft.label.trim();
      if (target.mode === "add") {
        // The card stays open, its Add held, until the save answers: a refused add keeps the typing.
        setBusy(true);
        void addColumn(
          tableId,
          draft,
          target.afterKey,
          columns.map((c) => c.key),
          deps,
        )
          .then(({ key, saved }) => {
            added.current = Boolean(onAdded);
            setTarget(null);
            report(
              saved,
              COLUMN_LABELS.added(label),
              label,
              READ_AGAIN.has(draft.type),
            );
            onAdded?.(key);
          }, failed)
          .finally(() => setBusy(false));
        return;
      }
      const column = target.column;
      const operations = setOperations(
        column,
        draft,
        shownFormula(column, columns),
      );
      if (!operations.length) return void setTarget(null);
      const typeChanged = draft.type !== column.type;
      const renames = renamesOf(operations);
      const save = () => {
        setTarget(null);
        if (renames.length) {
          // DG-585: the rows hold the new words now; the Undo renames them back.
          void saveOperations(
            tableId,
            operations,
            COLUMN_LABELS.summaryRename(label),
            deps,
          ).then((saved) => {
            onRowsChanged();
            if (!saved) return;
            undoRenameBy(
              tableId,
              saved,
              renameUndo(column, operations),
              renames.length === 1
                ? COLUMN_LABELS.renamed(renames[0]!.from, renames[0]!.to)
                : COLUMN_LABELS.changed(label),
              COLUMN_LABELS.summaryRenameBack(label),
              deps,
              notify,
              onRowsChanged,
            );
          }, failed);
          return;
        }
        void saveOperations(
          tableId,
          operations,
          COLUMN_LABELS.summarySet(label),
          deps,
        ).then(
          (saved) =>
            report(
              saved,
              COLUMN_LABELS.changed(label),
              label,
              typeChanged || READ_AGAIN.has(draft.type),
            ),
          failed,
        );
      };
      if (!typeChanged) return save();
      // The card stays open while the question is asked: Cancel goes back to it as it was.
      heldTableText(tableId, deps)
        .then(async (yaml: string) => {
          const run = dryRun(yaml, operations);
          const uses = [
            ...run.stops,
            ...(await addedUpElsewhere(tableId, column.key, columns, deps)),
          ];
          if (!uses.length && !run.blocked.length) return save();
          setAsk({
            verb: "Change",
            column,
            uses,
            blocked: run.blocked.length > 0,
            go: save,
          });
        })
        .catch(failed);
    },
    [
      target,
      columns,
      tableId,
      deps,
      notify,
      report,
      failed,
      onRowsChanged,
      onAdded,
    ],
  );

  const add = useCallback(
    (afterKey: string) => setTarget({ mode: "add", afterKey }),
    [],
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
        onSelect: () => add(column.key),
      },
      {
        id: "delete-column",
        label: COLUMN_LABELS.remove,
        icon: <Trash2 aria-hidden />,
        disabled: first,
        onSelect: () => void askOrRemove(column),
      },
    ],
    [askOrRemove, add],
  );

  const view = (
    <>
      {target ? (
        <ColumnCardDialog
          key={target.mode === "edit" ? target.column.key : "new"}
          target={target}
          columns={columns}
          firstRow={firstRow}
          tableId={tableId}
          tables={tables}
          deps={deps}
          busy={busy}
          keepFocus={added}
          onSubmit={submit}
          onClose={() => setTarget(null)}
        />
      ) : null}
      {ask ? <ColumnAskDialog ask={ask} onClose={() => setAsk(null)} /> : null}
    </>
  );
  return canEdit ? { items, add, remove: askOrRemove, view } : undefined;
}

/** A formula's value for the first row, as the editor's sample line shows it. */
export function sampleEvaluation(value: unknown): FormulaEvaluation {
  if (value === null || value === undefined)
    return { value: null, display: "" };
  if (typeof value === "object" && !Array.isArray(value)) {
    const v = value as { error?: unknown; message?: unknown; note?: unknown };
    if (typeof v.error === "string")
      return {
        error: v.error.startsWith("#") ? v.error : "#VALUE!",
        words: String(v.message ?? v.note ?? v.error),
      };
    if (typeof v.note === "string") return { value: null, display: v.note };
  }
  if (typeof value === "boolean")
    return { value, display: value ? "Yes" : "No" };
  if (Array.isArray(value)) return { value, display: value.join(", ") };
  return { value, display: String(value) };
}

/** The formula field: the table's other columns as names, the first row's result as the sample. */
function ColumnFormula({
  id,
  self,
  label,
  columns,
  firstRow,
  value,
  onText,
  onEnter,
}: {
  readonly id: string;
  readonly self: string;
  readonly label: string;
  readonly columns: readonly TableColumn[];
  readonly firstRow: TableRow | null;
  readonly value: string;
  readonly onText: (text: string) => void;
  readonly onEnter: () => void;
}) {
  const context = useMemo<FormulaContext>(() => {
    const names: FormulaName[] = tableFormulaNames(columns)
      .filter((name) => name.key !== self)
      .map((name) => {
        const cell = firstRow?.cells[name.key];
        return cell === undefined || cell === null || cell === ""
          ? name
          : { ...name, sample: String(cell) };
      });
    return { kind: "table", names, self };
  }, [columns, self, firstRow]);
  const evaluateSample = useCallback(
    (stored: string): FormulaEvaluation => {
      if (!firstRow) return { value: null, display: "" };
      const others = columns.filter((c) => c.key !== self);
      const trial = [
        ...others,
        { key: self, label: label || self, type: "formula", formula: stored },
      ];
      const values = sampleValues({
        columns: trial as unknown as Record<string, unknown>[],
        keys: [self],
        row: firstRow,
        today: todaySerial(new Date()),
      });
      return sampleEvaluation(values[self]);
    },
    [columns, self, label, firstRow],
  );
  return (
    <div className="flex flex-col gap-1.5" data-slot="table-column-formula">
      <Label htmlFor={id}>{COLUMN_LABELS.formula}</Label>
      <FormulaEditor
        id={id}
        value={value}
        context={context}
        service={formulaLanguage}
        evaluateSample={firstRow ? evaluateSample : undefined}
        sampleLabel={firstRow ? COLUMN_LABELS.firstRow : undefined}
        ariaLabel={COLUMN_LABELS.formula}
        placeholder={COLUMN_LABELS.formulaPlaceholder}
        onTextChange={onText}
        onSave={onEnter}
      />
    </div>
  );
}

/** "At the bottom": what the grid's totals row shows under the column. */
function ColumnTotalField({
  id,
  type,
  value,
  onValue,
}: {
  readonly id: string;
  readonly type: string;
  readonly value: ColumnTotal | null;
  readonly onValue: (total: ColumnTotal | null) => void;
}) {
  const choices = totalChoices(type);
  return (
    <div
      className="flex items-center justify-between gap-3"
      data-slot="table-column-total"
    >
      <Label id={id}>{COLUMN_LABELS.atBottom}</Label>
      <Select
        value={value && choices.includes(value) ? value : "none"}
        onValueChange={(next) =>
          onValue(next === "none" ? null : (next as ColumnTotal))
        }
      >
        <SelectTrigger aria-labelledby={id} className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{COLUMN_LABELS.totalNone}</SelectItem>
          {choices.map((choice) => (
            <SelectItem key={choice} value={choice}>
              {COLUMN_LABELS.totals[choice]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** The card: name, type, a choice column's choices, a formula column's formula, the total. */
export function ColumnCardDialog({
  target,
  columns,
  firstRow = null,
  tableId,
  tables = NO_TABLES,
  deps = SAVE_DEPS,
  busy = false,
  keepFocus,
  onSubmit,
  onClose,
}: {
  readonly target: CardTarget;
  readonly columns: readonly TableColumn[];
  readonly firstRow?: TableRow | null;
  /** The table the column belongs to: what links to it is what "Add up" can add up. */
  readonly tableId?: string;
  readonly tables?: LinkedTables;
  readonly deps?: InternalSaveDeps;
  /** A save of this card is on its way: Add waits for its answer. */
  readonly busy?: boolean;
  /** Set when an Add saved: closing, the card does not take the focus back to the menu. */
  readonly keepFocus?: { current: boolean };
  readonly onSubmit: (draft: ColumnDraft) => void;
  readonly onClose: () => void;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<ColumnDraft>(() =>
    startDraft(target, columns),
  );
  const editing = target.mode === "edit" ? target.column : null;
  const [tried, setTried] = useState(false);
  // Adding, the name guesses the type until the person picks one.
  const [typeChosen, setTypeChosen] = useState(target.mode === "edit");
  // A column whose type the card does not offer keeps it; the card changes only its name.
  const worked = editing !== null && !isCardType(editing.type);
  const calculated =
    editing !== null && CALCULATED.has(editing.type) ? true : false;
  const links = useLinkingColumns(tableId, firstRow?.id);
  // An "Add up" column nobody names takes the name of what it adds up.
  const suggested = editing ? "" : addUpName(draft, links ?? [], columns);
  const label = draft.label.trim() || suggested;
  const problem = draftProblem(
    { ...draft, label },
    columns,
    editing?.key ?? null,
  );
  // "Add up" needs another table that links here, or is what the column does already.
  const types = CARD_TYPES.filter(
    (type) => type !== "rollup" || draft.type === "rollup" || links?.length,
  );
  const change = (fields: Partial<ColumnDraft>) =>
    setDraft((d) => ({ ...d, ...fields }));
  const names = nameColumn(columns);
  const firstName =
    firstRow && names ? cellText(firstRow.cells[names.key]) || null : null;
  // Where a shown column's value comes from.
  const via =
    editing?.type === "lookup"
      ? columns.find((c) => c.key === editing.via)
      : undefined;
  const from = via ? tables.get(linkedTableId(via.table))?.title : undefined;
  const options = draft.options ?? [];
  const setOption = (index: number, value: string) =>
    setDraft((d) => ({
      ...d,
      options: (d.options ?? []).map((o, i) => (i === index ? value : o)),
    }));
  const onForm = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problem || busy) return;
    onSubmit({
      ...draft,
      label,
      ...(draft.type === "choice"
        ? { options: cleanOptions(draft.options ?? []) }
        : {}),
    });
  };
  // The card hangs from the header it is about: the column, or the one the new column follows.
  const anchor = useRef<Element>(null);
  if (anchor.current === null) {
    const key =
      editing?.key ?? (target.mode === "add" ? target.afterKey : null);
    anchor.current =
      (key === null
        ? null
        : document.querySelector(
            `[data-slot="table-grid"] thead th[data-column="${CSS.escape(key)}"]`,
          )) ??
      document.querySelector('[data-slot="table-add-column"]') ??
      document.body;
  }
  const title = editing
    ? COLUMN_LABELS.editTitle(editing.label)
    : COLUMN_LABELS.addTitle;
  return (
    <Popover
      // It holds the focus as a window does, and leaves the sheet beside it in view.
      modal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
    >
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        data-slot="table-column-card"
        aria-labelledby={`${id}-title`}
        aria-describedby={worked ? `${id}-about` : undefined}
        align="start"
        sideOffset={4}
        collisionPadding={12}
        className="flex max-h-[min(var(--radix-popover-content-available-height),42rem)] w-96 max-w-[calc(100vw-1.5rem)] flex-col gap-4 overflow-y-auto p-4"
        onCloseAutoFocus={(event) => {
          if (!keepFocus?.current) return;
          keepFocus.current = false;
          event.preventDefault();
        }}
        onInteractOutside={(event) => {
          // The formula editor's lists float outside the card.
          if (keepsFormulaMenuOpen(event.target as Element | null))
            event.preventDefault();
        }}
      >
        <form ref={form} onSubmit={onForm} noValidate className="contents">
          <div data-slot="table-column-card-header">
            <h2 id={`${id}-title`} className="text-label font-semibold">
              {title}
            </h2>
            {worked ? (
              <p
                id={`${id}-about`}
                className="mt-1 text-caption text-muted-foreground"
              >
                {from
                  ? LINK_LABELS.comesFrom(from)
                  : calculated
                    ? COLUMN_LABELS.calculated
                    : COLUMN_LABELS.keepsType}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-name`}>{COLUMN_LABELS.name}</Label>
              <Input
                id={`${id}-name`}
                autoFocus
                value={draft.label}
                placeholder={suggested || COLUMN_LABELS.namePlaceholder}
                aria-invalid={tried && problem !== null ? true : undefined}
                aria-describedby={problem ? `${id}-problem` : undefined}
                onChange={(event) => {
                  const label = event.target.value;
                  setDraft((d) =>
                    typeChosen
                      ? { ...d, label }
                      : { ...d, label, type: guessType(label) },
                  );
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
              {editing ? null : (
                <ColumnNameSuggestions
                  typed={draft.label}
                  columns={columns}
                  tables={tables}
                  disabled={busy}
                  onTake={({ link, column }) =>
                    onSubmit({
                      label: shownLabel(link, column, columns),
                      type: "lookup",
                      via: link.key,
                      column: column.key,
                    })
                  }
                />
              )}
            </div>
            {worked ? null : (
              <div className="flex flex-col gap-1.5">
                <Label id={`${id}-type`}>{COLUMN_LABELS.type}</Label>
                <RadioGroup
                  aria-labelledby={`${id}-type`}
                  value={draft.type}
                  onValueChange={(type) => {
                    setTypeChosen(true);
                    setDraft((d) => ({
                      ...d,
                      type,
                      ...(type === "choice" && !d.options?.length
                        ? { options: [""] }
                        : {}),
                      // The fields of the type before mean something else in this one.
                      ...(type === "rollup" && links?.[0]
                        ? firstAddUp(links[0], columns)
                        : type === "link"
                          ? { table: undefined }
                          : {}),
                    }));
                  }}
                  className="grid grid-cols-2 gap-1"
                >
                  {types.map((type) => (
                    // The whole tile is the choice: the type's icon, as in the headers, and its name.
                    <div
                      key={type}
                      data-slot="table-column-type"
                      className="relative flex h-9 items-center gap-2.5 rounded-sm px-2.5 hover:bg-surface-muted has-[[data-state=checked]]:bg-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring"
                    >
                      <RadioGroupItem
                        id={`${id}-${type}`}
                        value={type}
                        className="absolute inset-0 size-full rounded-sm opacity-0"
                      />
                      <TypeIcon type={type} className="size-4 shrink-0" />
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
                  variant="secondary"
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
            {draft.type === "formula" ? (
              <ColumnFormula
                id={`${id}-formula`}
                self={editing?.key ?? NEW_KEY}
                label={draft.label.trim()}
                columns={columns}
                firstRow={firstRow}
                value={editing?.formula ?? ""}
                onText={(formula) => setDraft((d) => ({ ...d, formula }))}
                onEnter={() => form.current?.requestSubmit()}
              />
            ) : null}
            {draft.type === "link" && tableId !== undefined ? (
              <ColumnLinkFields
                tableId={tableId}
                from={
                  editing?.type === "text" || editing?.type === "choice"
                    ? editing.key
                    : undefined
                }
                draft={draft}
                tables={tables}
                deps={deps}
                onDraft={change}
              />
            ) : null}
            {draft.type === "rollup" ? (
              <ColumnAddUpFields
                draft={draft}
                links={links ?? []}
                here={columns}
                firstName={firstName}
                onDraft={change}
              />
            ) : null}
            {totalChoices(draft.type).length ? (
              <ColumnTotalField
                id={`${id}-total`}
                type={draft.type}
                value={draft.total ?? null}
                onValue={(total) => setDraft((d) => ({ ...d, total }))}
              />
            ) : null}
          </div>
          <div
            data-slot="table-column-card-footer"
            className="flex justify-end gap-2"
          >
            <Button type="button" variant="ghost" onClick={onClose}>
              {COLUMN_LABELS.cancel}
            </Button>
            <Button type="submit" disabled={busy}>
              {editing ? COLUMN_LABELS.done : COLUMN_LABELS.add}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/**
 * "Change “Days”?" / "Delete “Days”?" with what stops working; a delete offers to hide instead.
 * A change the server would refuse offers no "anyway".
 */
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
            {ask.blocked
              ? COLUMN_LABELS.blocked(ask.verb)
              : COLUMN_LABELS.uses(ask.uses.length)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {lines.length ? (
          <ul className="flex flex-col gap-1 text-body">
            {lines.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        ) : null}
        <AlertDialogFooter className="sm:justify-between">
          {ask.blocked ? (
            <span />
          ) : (
            <Button
              variant="secondary"
              onClick={() => {
                onClose();
                ask.go();
              }}
            >
              {COLUMN_LABELS.anyway(ask.verb)}
            </Button>
          )}
          <span className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              {COLUMN_LABELS.cancel}
            </Button>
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
