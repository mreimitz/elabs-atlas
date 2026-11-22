/**
 * DG-165 part 6: the block page's form, one per kind, drawn from `BLOCK_FORM_FIELDS`
 * (`block-form-model.ts`). The form holds no draft of its own: it reads the definition text and
 * every edit hands the page the new text (`onChange`), so the YAML view, the drawing and the
 * problems follow the form, and the form follows a YAML edit. A problem shows under its field;
 * one no field draws (an unknown key, the whole definition) is listed above the form.
 *
 * Text that is not a YAML mapping is not drawn as a form: the YAML view says what is wrong. A
 * reader sees the same form, read-only.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import {
  Button,
  IconButton,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Text,
  Textarea,
  cn,
} from "@elabs-ai/components-ui";
import { createFragmentSource, type FragmentItem } from "./authoring/fragments";
import type { BlockKind, BlockProblem } from "./document-blocks";
import {
  BLOCK_FORM_FIELDS,
  CSV_FORM_ROWS,
  FormEditError,
  addComparisonColumn,
  addComparisonRow,
  addItem,
  comparisonCellOf,
  csvTable,
  csvText,
  dotted,
  editCsv,
  integerInput,
  moveComparisonColumn,
  moveItem,
  newRecord,
  placeProblems,
  READ_ONLY_FIELDS,
  priceInput,
  readForm,
  refDocumentId,
  removeComparisonColumn,
  removeItem,
  setValue,
  textInput,
  valueAt,
  type CsvEdit,
  type FormField,
  type FormPath,
  type PlacedFormProblems,
} from "./block-form-model";
import { ReferencePickerDialog } from "./reference-picker/reference-picker-dialog";
import { managedClient } from "./store";

export const BLOCK_FORM_LABELS = {
  unavailable:
    "This definition cannot be shown as a form. Correct it in the YAML view.",
  notMapping:
    "This definition is not a set of keys and values. Correct it in the YAML view.",
  otherProblems: "Problems in the definition",
  byDefault: "Default",
  none: "None",
  yes: "Yes",
  no: "No",
  notStated: "Not stated",
  text: "Text",
  add: (item: string) => `Add ${item.toLowerCase()}`,
  moveUp: (item: string) => `Move ${item} up`,
  moveDown: (item: string) => `Move ${item} down`,
  remove: (item: string) => `Remove ${item}`,
  item: (label: string, n: number) => `${label} ${n}`,
  column: (n: number) => `Column ${n}`,
  row: (n: number) => `Row ${n}`,
  cell: (column: string, row: number) => `${column}, row ${row}`,
  columnName: (n: number) => `Name of column ${n}`,
  newColumn: (n: number) => `Column ${n}`,
  csvBroken:
    "This data cannot be shown as a table. Correct it in the YAML view.",
  csvMore: (n: number) =>
    `The first ${CSV_FORM_ROWS} rows are shown; ${n} more are edited in the YAML view.`,
  choose: "Choose…",
  chooseTitle: "Choose a diagram or component",
  refHelp: "A diagram or component of this workspace (ws/<document id>).",
  stepHelp: "The story step the view shows; none for the whole diagram.",
  elementsHelp: "Element ids of the chosen diagram.",
  yamlOnly: "Edited in the YAML view.",
  yamlOnlySet: "Set in the YAML view.",
  newFeature: "A new feature",
  newRow: (n: number) => `Feature ${n}`,
} as const;

const DEFAULT = "__default";

const fieldId = (path: FormPath) =>
  `block-field-${dotted(path).replace(/\./g, "-")}`;

interface Ctx {
  kind: BlockKind;
  text: string;
  value: Record<string, unknown>;
  placed: PlacedFormProblems;
  readOnly: boolean;
  edit: (change: (text: string) => string) => void;
  steps: FragmentItem[];
  elements: FragmentItem[];
  chooseRef: () => void;
}

export function BlockForm({
  kind,
  text,
  problems,
  readOnly,
  documentId,
  onChange,
}: {
  kind: BlockKind;
  text: string;
  problems: readonly BlockProblem[];
  readOnly: boolean;
  /** The document the block belongs to (the picker leaves it out). */
  documentId: string;
  onChange: (text: string) => void;
}) {
  const read = useMemo(() => readForm(text), [text]);
  const value = useMemo(() => (read.ok ? read.value : {}), [read]);
  const placed = useMemo(
    () => placeProblems(kind, value, problems),
    [kind, value, problems],
  );
  const [picking, setPicking] = useState(false);
  const refId = kind === "diagram-view" ? refDocumentId(value.ref) : null;
  const { steps, elements } = useDiagramFragments(refId);

  if (!read.ok)
    return (
      <Text tone="muted" data-slot="block-form-unavailable" role="status">
        {read.reason === "yaml"
          ? BLOCK_FORM_LABELS.unavailable
          : BLOCK_FORM_LABELS.notMapping}
      </Text>
    );

  const ctx: Ctx = {
    kind,
    text,
    value,
    placed,
    readOnly,
    edit: (change) => {
      if (readOnly) return;
      try {
        onChange(change(text));
      } catch (error) {
        // A form edit of a shape the form does not draw: the YAML view is where it is fixed.
        if (!(error instanceof FormEditError)) throw error;
      }
    },
    steps,
    elements,
    chooseRef: () => setPicking(true),
  };

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-4",
        readOnly && READ_ONLY_FIELDS,
      )}
      data-slot="block-form"
      data-kind={kind}
    >
      {placed.rest.length > 0 ? (
        <div data-slot="block-form-problems" className="flex flex-col gap-1">
          <Text variant="meta" className="font-medium text-destructive">
            {BLOCK_FORM_LABELS.otherProblems}
          </Text>
          <ul className="flex flex-col gap-1">
            {placed.rest.map((problem, index) => (
              <li
                key={`${problem.path}:${index}`}
                className="text-meta"
                data-problem-path={problem.path}
              >
                {problem.path ? (
                  <code className="me-1 text-muted-foreground">
                    {problem.path}
                  </code>
                ) : null}
                {problem.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {BLOCK_FORM_FIELDS[kind].map((field) => (
        <FieldView key={field.key} ctx={ctx} field={field} path={[field.key]} />
      ))}
      {kind === "diagram-view" ? (
        <ReferencePickerDialog
          open={picking}
          selfId={documentId}
          onClose={() => setPicking(false)}
          choose={{
            kinds: ["diagram", "component"],
            title: BLOCK_FORM_LABELS.chooseTitle,
            onChoose: (pick) => {
              setPicking(false);
              if (pick.source !== "ws") return;
              ctx.edit((t) =>
                setValue(t, ["ref"], `ws/${pick.documentId}`, kind),
              );
            },
          }}
        />
      ) : null}
    </div>
  );
}

/** The chosen diagram's story steps and element ids (nothing while none is chosen). */
function useDiagramFragments(documentId: string | null) {
  const source = useMemo(() => createFragmentSource(managedClient()), []);
  const [found, setFound] = useState<{
    id: string | null;
    steps: FragmentItem[];
    elements: FragmentItem[];
  }>({ id: null, steps: [], elements: [] });
  useEffect(() => {
    if (!documentId) return;
    const request = new AbortController();
    void Promise.all([
      source.items(documentId, "step", request.signal),
      source.items(documentId, "node", request.signal),
    ]).then(([steps, elements]) => {
      if (!request.signal.aborted)
        setFound({ id: documentId, steps, elements });
    });
    return () => request.abort();
  }, [documentId, source]);
  return found.id === documentId && documentId
    ? found
    : { steps: [], elements: [] };
}

/** A field's label, help and problems around its control. */
function FieldFrame({
  ctx,
  field,
  path,
  children,
  as = "div",
}: {
  ctx: Ctx;
  field: FormField;
  path: FormPath;
  children: (described: string | undefined, invalid: boolean) => ReactNode;
  /** A group of controls (a list, a table) is a fieldset named by its legend. */
  as?: "div" | "fieldset";
}) {
  const id = fieldId(path);
  const own = ctx.placed.at.get(dotted(path)) ?? [];
  const described =
    cn(field.help && `${id}-help`, own.length > 0 && `${id}-problems`) ||
    undefined;
  const label = (
    <>
      {field.label}
      {field.required ? (
        <span aria-hidden="true" className="ms-0.5 text-muted-foreground">
          *
        </span>
      ) : null}
    </>
  );
  const Frame = as;
  return (
    <Frame
      className="flex min-w-0 flex-col gap-1.5"
      data-slot="block-field"
      data-field-path={dotted(path)}
      data-invalid={own.length > 0 || undefined}
    >
      {as === "fieldset" ? (
        <legend className="mb-1.5 text-body font-medium">{label}</legend>
      ) : (
        <Label htmlFor={id}>{label}</Label>
      )}
      {field.help ? (
        <Text tone="muted" variant="meta" id={`${id}-help`}>
          {field.help}
        </Text>
      ) : null}
      {children(described, own.length > 0)}
      {own.length > 0 ? (
        <ul
          id={`${id}-problems`}
          data-slot="block-field-problems"
          className="flex flex-col gap-0.5"
        >
          {own.map((problem, index) => (
            <li
              key={index}
              className="text-meta text-destructive"
              data-problem-path={problem.path}
            >
              {problem.message}
            </li>
          ))}
        </ul>
      ) : null}
    </Frame>
  );
}

function FieldView({
  ctx,
  field,
  path,
}: {
  ctx: Ctx;
  field: FormField;
  path: FormPath;
}) {
  const id = fieldId(path);
  const at = valueAt(ctx.value, path);
  const write = (next: unknown) =>
    ctx.edit((t) => setValue(t, path, next, ctx.kind));
  const shown = at === undefined || at === null ? "" : String(at);

  switch (field.type) {
    case "text":
    case "ref":
      return (
        <FieldFrame
          ctx={ctx}
          field={
            field.type === "ref"
              ? { ...field, help: BLOCK_FORM_LABELS.refHelp }
              : field
          }
          path={path}
        >
          {(described, invalid) => (
            <div className="flex min-w-0 gap-2">
              <Input
                id={id}
                value={shown}
                readOnly={ctx.readOnly}
                placeholder={field.type === "text" ? field.placeholder : "ws/…"}
                aria-describedby={described}
                aria-invalid={invalid || undefined}
                aria-required={field.required || undefined}
                spellCheck={field.type === "text"}
                onChange={(event) =>
                  write(textInput(event.target.value, field.required))
                }
              />
              {field.type === "ref" && !ctx.readOnly ? (
                <Button
                  variant="secondary"
                  onClick={ctx.chooseRef}
                  data-slot="block-field-choose"
                >
                  {BLOCK_FORM_LABELS.choose}
                </Button>
              ) : null}
            </div>
          )}
        </FieldFrame>
      );
    case "area":
      return (
        <FieldFrame ctx={ctx} field={field} path={path}>
          {(described, invalid) => (
            <Textarea
              id={id}
              value={shown}
              readOnly={ctx.readOnly}
              rows={4}
              aria-describedby={described}
              aria-invalid={invalid || undefined}
              onChange={(event) =>
                write(textInput(event.target.value, field.required))
              }
            />
          )}
        </FieldFrame>
      );
    case "integer":
    case "price":
      return (
        <FieldFrame ctx={ctx} field={field} path={path}>
          {(described, invalid) => (
            <Input
              id={id}
              value={shown}
              readOnly={ctx.readOnly}
              inputMode={field.type === "integer" ? "numeric" : "decimal"}
              aria-describedby={described}
              aria-invalid={invalid || undefined}
              aria-required={field.required || undefined}
              onChange={(event) =>
                write(
                  field.type === "integer"
                    ? integerInput(event.target.value)
                    : priceInput(event.target.value),
                )
              }
            />
          )}
        </FieldFrame>
      );
    case "select":
    case "tri":
    case "step": {
      const choices =
        field.type === "select"
          ? field.options
          : field.type === "tri"
            ? [
                { value: "true", label: field.yes },
                { value: "false", label: field.no },
              ]
            : ctx.steps.map((step) => ({
                value: step.value,
                label: step.title
                  ? `${step.title} (${step.value})`
                  : step.value,
              }));
      // A value the options do not name (a typo in the YAML) is still shown, with its problem.
      const extra =
        shown !== "" && !choices.some((choice) => choice.value === shown)
          ? [{ value: shown, label: shown }]
          : [];
      const blank =
        field.type === "step"
          ? BLOCK_FORM_LABELS.none
          : BLOCK_FORM_LABELS.byDefault;
      return (
        <FieldFrame
          ctx={ctx}
          field={
            field.type === "step"
              ? { ...field, help: BLOCK_FORM_LABELS.stepHelp }
              : field
          }
          path={path}
        >
          {(described, invalid) => (
            <Select
              value={shown === "" ? DEFAULT : shown}
              disabled={ctx.readOnly}
              onValueChange={(next) => {
                if (next === DEFAULT) write(undefined);
                else if (field.type === "tri") write(next === "true");
                else write(next);
              }}
            >
              <SelectTrigger
                id={id}
                className="w-full sm:w-64"
                aria-describedby={described}
                aria-invalid={invalid || undefined}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {field.required && shown !== "" ? null : (
                  <SelectItem value={DEFAULT}>{blank}</SelectItem>
                )}
                {[...choices, ...extra].map((choice) => (
                  <SelectItem key={choice.value} value={choice.value}>
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FieldFrame>
      );
    }
    case "switch":
      return (
        <div
          className="flex items-center gap-2"
          data-slot="block-field"
          data-field-path={dotted(path)}
        >
          <Switch
            id={id}
            checked={at === true}
            disabled={ctx.readOnly}
            onCheckedChange={(on) => write(on ? true : undefined)}
            aria-describedby={field.help ? `${id}-help` : undefined}
          />
          <Label htmlFor={id}>{field.label}</Label>
          {field.help ? (
            <Text tone="muted" variant="meta" id={`${id}-help`}>
              {field.help}
            </Text>
          ) : null}
        </div>
      );
    case "yaml-only":
      return (
        <div
          className="flex flex-col gap-1"
          data-slot="block-field"
          data-field-path={dotted(path)}
        >
          <Text variant="meta" className="font-medium">
            {field.label}
          </Text>
          <Text tone="muted" variant="meta">
            {at === undefined
              ? BLOCK_FORM_LABELS.yamlOnly
              : BLOCK_FORM_LABELS.yamlOnlySet}
          </Text>
        </div>
      );
    case "strings":
    case "elements":
      return <StringsField ctx={ctx} field={field} path={path} />;
    case "records":
      return <RecordsField ctx={ctx} field={field} path={path} />;
    case "record":
      return (
        <FieldFrame ctx={ctx} field={field} path={path} as="fieldset">
          {() => (
            <div className="flex flex-col gap-3 border-s border-border ps-3">
              {field.fields.map((inner) => (
                <FieldView
                  key={inner.key}
                  ctx={ctx}
                  field={inner}
                  path={[...path, inner.key]}
                />
              ))}
            </div>
          )}
        </FieldFrame>
      );
    case "csv":
      return <CsvField ctx={ctx} field={field} path={path} />;
    case "values":
      return <ValuesField ctx={ctx} field={field} path={path} />;
  }
}

/** Move up, Move down and Remove for item `index` of `count`. */
function ItemActions({
  ctx,
  name,
  index,
  count,
  min,
  onMove,
  onRemove,
}: {
  ctx: Ctx;
  name: string;
  index: number;
  count: number;
  min: number;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
}) {
  if (ctx.readOnly) return null;
  return (
    <div className="flex shrink-0 items-center" data-slot="block-item-actions">
      <IconButton
        variant="ghost"
        size="icon-sm"
        label={BLOCK_FORM_LABELS.moveUp(name)}
        icon={<ArrowUp aria-hidden="true" />}
        disabled={index === 0}
        onClick={() => onMove(index, index - 1)}
        data-action="move-up"
      />
      <IconButton
        variant="ghost"
        size="icon-sm"
        label={BLOCK_FORM_LABELS.moveDown(name)}
        icon={<ArrowDown aria-hidden="true" />}
        disabled={index === count - 1}
        onClick={() => onMove(index, index + 1)}
        data-action="move-down"
      />
      <IconButton
        variant="ghost"
        size="icon-sm"
        label={BLOCK_FORM_LABELS.remove(name)}
        icon={<Trash2 aria-hidden="true" />}
        disabled={count <= min}
        onClick={() => onRemove(index)}
        data-action="remove"
      />
    </div>
  );
}

function AddButton({
  ctx,
  label,
  disabled,
  onAdd,
  slot,
}: {
  ctx: Ctx;
  label: string;
  disabled?: boolean;
  onAdd: () => void;
  slot: string;
}) {
  if (ctx.readOnly) return null;
  return (
    <div>
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={onAdd}
        data-slot={slot}
      >
        <Plus aria-hidden="true" />
        {label}
      </Button>
    </div>
  );
}

function StringsField({
  ctx,
  field,
  path,
}: {
  ctx: Ctx;
  field: Extract<FormField, { type: "strings" | "elements" }>;
  path: FormPath;
}) {
  const at = valueAt(ctx.value, path);
  const items = Array.isArray(at) ? at : [];
  const listId = `${fieldId(path)}-suggestions`;
  const suggest = field.type === "elements" && ctx.elements.length > 0;
  const shownField =
    field.type === "elements"
      ? { ...field, help: BLOCK_FORM_LABELS.elementsHelp }
      : field;
  return (
    <FieldFrame ctx={ctx} field={shownField} path={path} as="fieldset">
      {() => (
        <div className="flex flex-col gap-2" data-slot="block-list">
          {suggest ? (
            <datalist id={listId}>
              {ctx.elements.map((element) => (
                <option key={element.value} value={element.value}>
                  {element.title ?? element.value}
                </option>
              ))}
            </datalist>
          ) : null}
          {items.map((item, index) => {
            const itemPath = [...path, index];
            const name = BLOCK_FORM_LABELS.item(field.itemLabel, index + 1);
            const own = ctx.placed.at.get(dotted(itemPath)) ?? [];
            return (
              <div
                key={index}
                className="flex flex-col gap-1"
                data-slot="block-list-item"
              >
                <div className="flex min-w-0 items-center gap-1">
                  <Input
                    id={fieldId(itemPath)}
                    aria-label={name}
                    value={
                      item === null || item === undefined ? "" : String(item)
                    }
                    readOnly={ctx.readOnly}
                    list={suggest ? listId : undefined}
                    aria-invalid={own.length > 0 || undefined}
                    aria-describedby={
                      own.length > 0
                        ? `${fieldId(itemPath)}-problems`
                        : undefined
                    }
                    onChange={(event) =>
                      ctx.edit((t) =>
                        setValue(t, itemPath, event.target.value, ctx.kind),
                      )
                    }
                  />
                  <ItemActions
                    ctx={ctx}
                    name={name}
                    index={index}
                    count={items.length}
                    min={0}
                    onMove={(from, to) =>
                      ctx.edit((t) => moveItem(t, path, from, to))
                    }
                    onRemove={(i) => ctx.edit((t) => removeItem(t, path, i))}
                  />
                </div>
                <ItemProblems
                  id={`${fieldId(itemPath)}-problems`}
                  problems={own}
                />
              </div>
            );
          })}
          <AddButton
            ctx={ctx}
            slot="block-list-add"
            label={BLOCK_FORM_LABELS.add(field.itemLabel)}
            disabled={items.length >= field.max}
            onAdd={() =>
              ctx.edit((t) =>
                addItem(
                  t,
                  path,
                  field.type === "strings" ? field.newItem : "",
                  ctx.kind,
                ),
              )
            }
          />
        </div>
      )}
    </FieldFrame>
  );
}

function ItemProblems({
  id,
  problems,
}: {
  id: string;
  problems: readonly BlockProblem[];
}) {
  if (problems.length === 0) return null;
  return (
    <ul
      id={id}
      data-slot="block-field-problems"
      className="flex flex-col gap-0.5"
    >
      {problems.map((problem, index) => (
        <li
          key={index}
          className="text-meta text-destructive"
          data-problem-path={problem.path}
        >
          {problem.message}
        </li>
      ))}
    </ul>
  );
}

function RecordsField({
  ctx,
  field,
  path,
}: {
  ctx: Ctx;
  field: Extract<FormField, { type: "records" }>;
  path: FormPath;
}) {
  const at = valueAt(ctx.value, path);
  const items = Array.isArray(at) ? at : [];
  const listKey = String(path[path.length - 1]);
  const columns = ctx.kind === "comparison" && listKey === "columns";
  const rows = ctx.kind === "comparison" && listKey === "rows";
  return (
    <FieldFrame ctx={ctx} field={field} path={path} as="fieldset">
      {() => (
        <div className="flex flex-col gap-3" data-slot="block-records">
          {items.map((_, index) => {
            const itemPath = [...path, index];
            const name = BLOCK_FORM_LABELS.item(field.itemLabel, index + 1);
            const own = ctx.placed.at.get(dotted(itemPath)) ?? [];
            return (
              <div
                key={index}
                role="group"
                aria-labelledby={`${fieldId(itemPath)}-name`}
                className="flex min-w-0 flex-col gap-3 border-t border-border pt-3"
                data-slot="block-record"
                data-record-path={dotted(itemPath)}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    id={`${fieldId(itemPath)}-name`}
                    className="text-meta font-medium"
                  >
                    {name}
                  </span>
                  <ItemActions
                    ctx={ctx}
                    name={name}
                    index={index}
                    count={items.length}
                    min={field.min}
                    onMove={(from, to) =>
                      ctx.edit((t) =>
                        columns
                          ? moveComparisonColumn(t, from, to)
                          : moveItem(t, path, from, to),
                      )
                    }
                    onRemove={(i) =>
                      ctx.edit((t) =>
                        columns
                          ? removeComparisonColumn(t, i)
                          : removeItem(t, path, i),
                      )
                    }
                  />
                </div>
                <ItemProblems
                  id={`${fieldId(itemPath)}-problems`}
                  problems={own}
                />
                {field.fields.map((inner) => (
                  <FieldView
                    key={inner.key}
                    ctx={ctx}
                    field={inner}
                    path={[...itemPath, inner.key]}
                  />
                ))}
              </div>
            );
          })}
          <AddButton
            ctx={ctx}
            slot="block-records-add"
            label={BLOCK_FORM_LABELS.add(field.itemLabel)}
            disabled={items.length >= field.max}
            onAdd={() =>
              ctx.edit((t) =>
                columns
                  ? addComparisonColumn(
                      t,
                      BLOCK_FORM_LABELS.newColumn(items.length + 1),
                    )
                  : rows
                    ? addComparisonRow(
                        t,
                        BLOCK_FORM_LABELS.newRow(items.length + 1),
                      )
                    : addItem(
                        t,
                        path,
                        newRecord(ctx.kind, listKey, items.length),
                        ctx.kind,
                      ),
              )
            }
          />
        </div>
      )}
    </FieldFrame>
  );
}

const CELL = { yes: "__yes", no: "__no", none: "__none", text: "__text" };

/** A comparison row's values: yes, no, not stated or a text, one per column. */
function ValuesField({
  ctx,
  field,
  path,
}: {
  ctx: Ctx;
  field: FormField;
  path: FormPath;
}) {
  const columns = valueAt(ctx.value, ["columns"]);
  const names = Array.isArray(columns)
    ? columns.map((column, index) => {
        const name = valueAt(column, ["name"]);
        return typeof name === "string" && name
          ? name
          : BLOCK_FORM_LABELS.column(index + 1);
      })
    : [];
  const at = valueAt(ctx.value, path);
  const values = Array.isArray(at) ? at : [];
  const write = (index: number, next: unknown) =>
    ctx.edit((t) => {
      if (Array.isArray(at) && index < values.length)
        return setValue(t, [...path, index], next, ctx.kind);
      const whole = names.map((_, i) =>
        i === index ? next : comparisonCellOf(values[i]),
      );
      return setValue(t, path, whole, ctx.kind);
    });
  return (
    <FieldFrame ctx={ctx} field={field} path={path} as="fieldset">
      {() => (
        <div className="grid gap-2 sm:grid-cols-2" data-slot="block-values">
          {names.map((name, index) => {
            const cell = comparisonCellOf(values[index]);
            const id = fieldId([...path, index]);
            const choice =
              cell === true
                ? CELL.yes
                : cell === false
                  ? CELL.no
                  : cell === null
                    ? CELL.none
                    : CELL.text;
            return (
              <div key={index} className="flex min-w-0 flex-col gap-1">
                <Label htmlFor={id}>{name}</Label>
                <div className="flex min-w-0 gap-2">
                  <Select
                    value={choice}
                    disabled={ctx.readOnly}
                    onValueChange={(next) =>
                      write(
                        index,
                        next === CELL.yes
                          ? true
                          : next === CELL.no
                            ? false
                            : next === CELL.none
                              ? null
                              : "",
                      )
                    }
                  >
                    <SelectTrigger id={id} className="w-32 shrink-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={CELL.yes}>
                        {BLOCK_FORM_LABELS.yes}
                      </SelectItem>
                      <SelectItem value={CELL.no}>
                        {BLOCK_FORM_LABELS.no}
                      </SelectItem>
                      <SelectItem value={CELL.none}>
                        {BLOCK_FORM_LABELS.notStated}
                      </SelectItem>
                      <SelectItem value={CELL.text}>
                        {BLOCK_FORM_LABELS.text}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {typeof cell === "string" ? (
                    <Input
                      aria-label={BLOCK_FORM_LABELS.cell(name, index + 1)}
                      value={cell}
                      readOnly={ctx.readOnly}
                      onChange={(event) => write(index, event.target.value)}
                    />
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </FieldFrame>
  );
}

/** CSV data as a table of fields: a header row, then up to `CSV_FORM_ROWS` rows. */
function CsvField({
  ctx,
  field,
  path,
}: {
  ctx: Ctx;
  field: FormField;
  path: FormPath;
}) {
  const table = csvTable(valueAt(ctx.value, path));
  const apply = (edit: CsvEdit) => {
    if (!table.ok) return;
    const next = editCsv(table, edit);
    ctx.edit((t) =>
      setValue(t, path, csvText(next.header, next.rows), ctx.kind),
    );
  };
  return (
    <FieldFrame ctx={ctx} field={field} path={path} as="fieldset">
      {() =>
        !table.ok ? (
          <Text tone="muted" variant="meta" data-slot="block-csv-unavailable">
            {BLOCK_FORM_LABELS.csvBroken}
          </Text>
        ) : (
          <div className="flex min-w-0 flex-col gap-2" data-slot="block-csv">
            <div className="min-w-0 overflow-x-auto">
              <table className="border-separate border-spacing-1 text-meta">
                <thead>
                  <tr>
                    {table.header.map((name, column) => (
                      <th
                        key={column}
                        scope="col"
                        className="min-w-32 text-start font-normal"
                      >
                        <div className="flex items-center gap-0.5">
                          <Input
                            aria-label={BLOCK_FORM_LABELS.columnName(
                              column + 1,
                            )}
                            value={name}
                            readOnly={ctx.readOnly}
                            className="font-medium"
                            data-csv-header={column}
                            onChange={(event) =>
                              apply({
                                op: "header",
                                column,
                                value: event.target.value,
                              })
                            }
                          />
                          {!ctx.readOnly ? (
                            <IconButton
                              variant="ghost"
                              size="icon-sm"
                              label={BLOCK_FORM_LABELS.remove(
                                BLOCK_FORM_LABELS.column(
                                  column + 1,
                                ).toLowerCase(),
                              )}
                              icon={<Trash2 aria-hidden="true" />}
                              disabled={table.header.length <= 1}
                              onClick={() =>
                                apply({ op: "remove-column", column })
                              }
                            />
                          ) : null}
                        </div>
                      </th>
                    ))}
                    <th aria-hidden="true" />
                  </tr>
                </thead>
                <tbody>
                  {table.rows.slice(0, CSV_FORM_ROWS).map((row, index) => (
                    <tr key={index} data-csv-row={index}>
                      {row.map((cell, column) => (
                        <td key={column}>
                          <Input
                            aria-label={BLOCK_FORM_LABELS.cell(
                              table.header[column] ||
                                BLOCK_FORM_LABELS.column(column + 1),
                              index + 1,
                            )}
                            value={cell}
                            readOnly={ctx.readOnly}
                            onChange={(event) =>
                              apply({
                                op: "cell",
                                row: index,
                                column,
                                value: event.target.value,
                              })
                            }
                          />
                        </td>
                      ))}
                      <td>
                        <ItemActions
                          ctx={ctx}
                          name={BLOCK_FORM_LABELS.row(index + 1).toLowerCase()}
                          index={index}
                          count={table.rows.length}
                          min={0}
                          onMove={(from, to) =>
                            apply({ op: "move-row", from, to })
                          }
                          onRemove={(row) => apply({ op: "remove-row", row })}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {table.rows.length > CSV_FORM_ROWS ? (
              <Text tone="muted" variant="meta">
                {BLOCK_FORM_LABELS.csvMore(table.rows.length - CSV_FORM_ROWS)}
              </Text>
            ) : null}
            {!ctx.readOnly ? (
              <div className="flex flex-wrap gap-2">
                <AddButton
                  ctx={ctx}
                  slot="block-csv-add-row"
                  label={BLOCK_FORM_LABELS.add("Row")}
                  disabled={table.header.length === 0}
                  onAdd={() => apply({ op: "add-row" })}
                />
                <AddButton
                  ctx={ctx}
                  slot="block-csv-add-column"
                  label={BLOCK_FORM_LABELS.add("Column")}
                  onAdd={() =>
                    apply({
                      op: "add-column",
                      name: BLOCK_FORM_LABELS.newColumn(
                        table.header.length + 1,
                      ),
                    })
                  }
                />
              </div>
            ) : null}
          </div>
        )
      }
    </FieldFrame>
  );
}
