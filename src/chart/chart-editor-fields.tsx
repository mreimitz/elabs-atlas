/**
 * DG-555: the fields and the layout the chart editor's inspector is made of, shared by the
 * panel of a drawn chart (`chart-editor-inspector.tsx`) and the panel of a key-figure card
 * chart (`chart-editor-cards.tsx`): a setting the search finds by its name, a section, the
 * "More" disclosure, a choice of a few, a switch, a row of a list, a text field that keeps what
 * is typed while its edit is refused, and the row of a selected thing's own actions.
 */
import {
  Fragment,
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Braces, ChevronRight, Trash2 } from "lucide-react";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  FieldRow,
  IconButton,
  Input,
  Label,
  Switch,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { placeholdersIn } from "../spec/chart-schema.mjs";
import type { Chart, ChartDiagnostic } from "../spec/chart-source.mjs";
import type { ChartEditResult } from "./chart-edit.mjs";

/** Makes one edit; the diagnostics when it was refused, null when it was made. */
export type ApplyEdit = (
  edit: (chart: Chart) => ChartEditResult,
  /** Edits with the same key, one after the other, are one step of undo. */
  key?: string,
) => ChartDiagnostic[] | null;

/** The search text, lower case; a setting is shown when its name holds it. */
export const SearchContext = createContext("");
export const matches = (query: string, ...names: string[]) =>
  query === "" || names.some((name) => name.toLowerCase().includes(query));

/** One setting, found by its name. */
export function Setting({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  const query = useContext(SearchContext);
  if (!matches(query, name)) return null;
  return <div data-setting={name}>{children}</div>;
}

/** A group of settings under a quiet heading; gone when the search leaves none of them. */
export function Section({
  title,
  names,
  end,
  children,
}: {
  title: string;
  /** The names of the settings in it, for the search. */
  names: readonly string[];
  /** A small control at the end of the heading row (the add menu). */
  end?: ReactNode;
  children: ReactNode;
}) {
  const query = useContext(SearchContext);
  if (!matches(query, ...names)) return null;
  return (
    <section data-section={title} className="flex flex-col gap-3">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 className="m-0 text-xs font-semibold text-muted-foreground">
          {title}
        </h3>
        {end}
      </div>
      {children}
    </section>
  );
}

/** The name of the setting a chart check leads to (DG-561), when it opens the inspector. */
export const RevealContext = createContext<string | null>(null);

/** Rarely used options of a section; open while a search is on. */
export function More({
  holds,
  children,
}: {
  /** The settings in it a chart check can lead to: it starts open for one of them. */
  holds?: readonly string[];
  children: ReactNode;
}) {
  const query = useContext(SearchContext);
  const reveal = useContext(RevealContext);
  const [open, setOpen] = useState(
    () => reveal !== null && Boolean(holds?.includes(reveal)),
  );
  const shown = open || query !== "";
  return (
    <Collapsible open={shown} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          data-more=""
          className="-ms-2 self-start text-muted-foreground"
        >
          <ChevronRight
            aria-hidden="true"
            className={`size-3.5 ${shown ? "rotate-90" : ""}`}
          />
          More
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-3 pt-2">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One choice of a few, as a segmented control. */
export function Choices<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <span id={id} className="text-sm font-medium">
        {label}
      </span>
      <ToggleGroup
        type="single"
        variant="segmented"
        size="sm"
        value={value}
        aria-labelledby={id}
        className="flex-wrap self-start"
      >
        {options.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            data-value={option.value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

export function SwitchRow({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
      <Label htmlFor={id}>{label}</Label>
    </div>
  );
}

/** A row of a list that selects a thing: what it is, and what it holds. */
export function ListRow({
  kind,
  detail,
  row,
  onClick,
}: {
  kind: string;
  detail: string;
  /** The thing's ID, for a test to find the row. */
  row: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="-mx-2 h-auto min-h-8 w-[calc(100%+1rem)] justify-between gap-3 px-2 py-1.5 text-start font-normal"
      data-row={row}
      onClick={onClick}
    >
      <span className="shrink-0">{kind}</span>
      <span className="min-w-0 truncate text-muted-foreground">{detail}</span>
    </Button>
  );
}

/**
 * A text field that keeps what is typed while the edit it makes is refused, and says why. It
 * takes the chart's value again when that changes from outside (undo, a drag on the sheet).
 */
export function useDraft(
  value: string,
  commit: (text: string) => ChartDiagnostic[] | null,
  /** Whether the chart's value is what is typed, written another way ("91" for "91."). */
  same?: (value: string, typed: string) => boolean,
) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const sent = useRef(value);
  const typed = useRef(draft);
  typed.current = draft;
  const sameRef = useRef(same);
  sameRef.current = same;
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    // The value an edit just made, as the chart writes it: what is typed stays as typed.
    if (sameRef.current?.(value, typed.current)) return;
    setDraft(value);
    setError(null);
  }, [value]);
  const change = (text: string) => {
    setDraft(text);
    const refused = commit(text);
    if (refused) setError(refused[0]?.message ?? "This cannot be set.");
    else {
      sent.current = text;
      setError(null);
    }
  };
  return { draft, error, change };
}

export const sameNumber = (value: string, typed: string) =>
  value !== "" && typed.trim() !== "" && Number(value) === Number(typed);

export function TextField({
  label,
  value,
  commit,
  description,
  multiline = false,
  numeric = false,
  placeholder,
}: {
  label: string;
  value: string;
  commit: (text: string) => ChartDiagnostic[] | null;
  description?: string;
  multiline?: boolean;
  numeric?: boolean;
  /** What the field shows while it is empty: the value used when nothing is typed. */
  placeholder?: string;
}) {
  const { draft, error, change } = useDraft(
    value,
    commit,
    numeric ? sameNumber : undefined,
  );
  return (
    <FieldRow
      label={label}
      description={description}
      error={error ?? undefined}
      className="min-w-0"
    >
      {multiline ? (
        <Textarea
          rows={4}
          value={draft}
          placeholder={placeholder}
          onChange={(event) => change(event.currentTarget.value)}
        />
      ) : (
        <Input
          type={numeric ? "number" : "text"}
          value={draft}
          placeholder={placeholder}
          onChange={(event) => change(event.currentTarget.value)}
        />
      )}
    </FieldRow>
  );
}

/** A value a text can name in braces: its name, what it is in words, and what it is now. */
export interface TextValue {
  name: string;
  label: string;
  shown: string;
  /** The heading the menu lists it under (DG-563). */
  group?: string;
}

/**
 * A text with value placeholders: typing "/" offers the values the chart computes and, above
 * them, whole texts to start from (DG-563, the headline suggestions).
 */
export function ValueTextField({
  values,
  suggestions = [],
  label,
  value,
  commit,
  placeholder,
}: {
  /** The values the text may name, each with what it is now. */
  values: readonly TextValue[];
  /** Whole texts with placeholders that replace the text, each with how it reads now. */
  suggestions?: readonly { text: string; reads: string }[];
  label: string;
  value: string;
  commit: (text: string) => ChartDiagnostic[] | null;
  /** What the reader sees while the field is empty. */
  placeholder?: string;
}) {
  const { draft, error, change } = useDraft(value, commit);
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const caret = useRef<number | null>(null);
  const byName = new Map(values.map((item) => [item.name, item]));
  const labelOf = (name: string) => byName.get(name)?.label ?? name;
  const shown = (name: string) => byName.get(name)?.shown || "no value now";
  const insert = (name: string) => {
    const at = caret.current ?? draft.length;
    const token = `{${name}}`;
    change(`${draft.slice(0, at)}${token}${draft.slice(at)}`);
    caret.current = at + token.length;
    // The menu gives the focus back to its trigger; the caret goes after what was inserted.
    window.setTimeout(() => {
      field.current?.focus();
      field.current?.setSelectionRange(at + token.length, at + token.length);
    }, 0);
  };
  const replace = (text: string) => {
    change(text);
    caret.current = text.length;
    window.setTimeout(() => {
      field.current?.focus();
      field.current?.setSelectionRange(text.length, text.length);
    }, 0);
  };
  const used = [...new Set(placeholdersIn(draft))];
  // A chart's long list leaves out what has no value now; a card's short one shows everything.
  const offered = values.filter((item) => !item.group || item.shown !== "");
  return (
    <div className="flex flex-col gap-2">
      <FieldRow
        label={label}
        description={
          suggestions.length > 0
            ? "Type / in the text to insert a value from the data, or to start from a suggested text."
            : "Type / in the text to insert a value from the data."
        }
        error={error ?? undefined}
        className="min-w-0"
      >
        <Textarea
          ref={field}
          rows={3}
          value={draft}
          placeholder={placeholder}
          onChange={(event) => change(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "/" || event.metaKey || event.ctrlKey) return;
            event.preventDefault();
            caret.current = event.currentTarget.selectionStart;
            setOpen(true);
          }}
          onBlur={(event) => {
            caret.current = event.currentTarget.selectionStart;
          }}
        />
      </FieldRow>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={
              suggestions.length > 0
                ? "Insert a value or a suggested text"
                : "Insert a value"
            }
            className="self-start"
            data-insert-value=""
          >
            <Braces aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="max-h-72 overflow-y-auto"
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          {suggestions.length > 0 ? (
            <DropdownMenuLabel>Replace the text with</DropdownMenuLabel>
          ) : null}
          {suggestions.map(({ text, reads }) => (
            <DropdownMenuItem
              key={text}
              data-suggestion={text}
              onSelect={() => replace(text)}
            >
              {reads}
            </DropdownMenuItem>
          ))}
          {offered.map(({ name, label: words, group }, index) => (
            <Fragment key={name}>
              {group && group !== offered[index - 1]?.group ? (
                <DropdownMenuLabel>{group}</DropdownMenuLabel>
              ) : null}
              <DropdownMenuItem
                data-placeholder={name}
                onSelect={() => insert(name)}
                className="justify-between gap-4"
              >
                <span>{words}</span>
                <span className="text-muted-foreground tabular-nums">
                  {shown(name)}
                </span>
              </DropdownMenuItem>
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {used.length > 0 ? (
        <dl data-values-used="" className="m-0 flex flex-col gap-1 text-xs">
          <dt className="font-semibold text-muted-foreground">Values used</dt>
          {used.map((name) => (
            <dd key={name} className="m-0 flex justify-between gap-3">
              <span>{labelOf(name)}</span>
              <span className="text-muted-foreground tabular-nums">
                {shown(name)}
              </span>
            </dd>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

/** A number typed as text: refused in words when it is none. */
export const numberEdit =
  (edit: (value: number) => ChartDiagnostic[] | null) => (text: string) => {
    const value = Number(text);
    const refused: ChartDiagnostic[] = [
      {
        code: "bad-cell",
        severity: "error",
        path: "",
        message: "Type a number.",
      },
    ];
    return text.trim() === "" || !Number.isFinite(value)
      ? refused
      : edit(value);
  };

/** A number that may be left out: an empty field is null. */
export const optionalNumberEdit =
  (edit: (value: number | null) => ChartDiagnostic[] | null) =>
  (text: string) => (text.trim() === "" ? edit(null) : numberEdit(edit)(text));

/** The row of a selected thing's own actions: move, and remove at the end. */
export function ActionRow({
  onRemove,
  children,
}: {
  onRemove?: () => void;
  children?: ReactNode;
}) {
  if (!onRemove && !children) return null;
  return (
    <div className="flex items-center gap-1 border-t pt-3">
      {children}
      {onRemove ? (
        <IconButton
          label="Remove"
          icon={<Trash2 aria-hidden="true" />}
          variant="ghost"
          size="icon-sm"
          className="ms-auto"
          data-remove=""
          onClick={onRemove}
        />
      ) : null}
    </div>
  );
}
