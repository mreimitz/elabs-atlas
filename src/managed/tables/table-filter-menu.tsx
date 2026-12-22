/**
 * DG-585: the content of the Filter popover: one row a condition (Column, Condition, Value) and a
 * "Condition" button that adds one. The words are the prototype's; the rows are the person's own
 * state (see table-view-state.ts), so a reader has them too.
 */
import {
  Button,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CONDITION_WORDS, TABLE_LABELS } from "./labels";
import type { TableColumn } from "./table-client";
import { drawnColumn } from "./table-links";
import { PersonFilterValue, type FilterPeople } from "./table-filter-person";
import {
  MAX_CONDITIONS,
  MAX_VALUE_LENGTH,
  filterableColumns,
  opsFor,
  type ViewAction,
  type ViewState,
} from "./table-view-state";

interface PickProps {
  readonly label: string;
  readonly value: string;
  readonly items: readonly (readonly [string, string])[];
  readonly onChange: (value: string) => void;
  readonly className?: string;
}

export function Pick({ label, value, items, onChange, className }: PickProps) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map(([id, text]) => (
          <SelectItem key={id} value={id}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export interface TableFilterMenuProps {
  readonly columns: readonly TableColumn[];
  readonly state: ViewState;
  readonly dispatch: (action: ViewAction) => void;
  /** The people a person condition picks from; without it a person is asked for as empty or not. */
  readonly people?: FilterPeople;
}

export function TableFilterMenu({
  columns,
  state,
  dispatch,
  people,
}: TableFilterMenuProps) {
  const usable = filterableColumns(columns);
  return (
    <div data-slot="table-filter-menu" className="flex flex-col gap-2">
      {state.filters.map((filter, index) => {
        const named = columns.find((c) => c.key === filter.key);
        if (!named) return null;
        const column = drawnColumn(named);
        return (
          <div key={index} className="flex items-start gap-1.5">
            <Pick
              label={TABLE_LABELS.columnLabel}
              className="w-32"
              value={filter.key}
              items={usable.map((c) => [c.key, c.label] as const)}
              onChange={(key) => {
                const next = columns.find((c) => c.key === key);
                if (next)
                  dispatch({
                    type: "setFilter",
                    index,
                    patch: {},
                    column: next,
                  });
              }}
            />
            <Pick
              label={TABLE_LABELS.conditionLabel}
              className="w-28"
              value={filter.op}
              items={opsFor(named).map(
                (op) => [op, CONDITION_WORDS[op]] as const,
              )}
              onChange={(op) =>
                dispatch({
                  type: "setFilter",
                  index,
                  patch: { op: op as typeof filter.op },
                })
              }
            />
            {filter.op === "empty" || filter.op === "notEmpty" ? (
              <span className="flex-1" />
            ) : column.type === "choice" && column.options ? (
              <Pick
                label={TABLE_LABELS.valueLabel}
                className="flex-1"
                value={filter.value}
                items={column.options.map((o) => [o, o] as const)}
                onChange={(value) =>
                  dispatch({ type: "setFilter", index, patch: { value } })
                }
              />
            ) : column.type === "person" ? (
              people ? (
                <PersonFilterValue
                  key={`${index}-${filter.key}`}
                  value={filter.value}
                  people={people}
                  onPick={(value) =>
                    dispatch({ type: "setFilter", index, patch: { value } })
                  }
                />
              ) : (
                <span className="flex-1" />
              )
            ) : column.type === "check" ? (
              <Pick
                label={TABLE_LABELS.valueLabel}
                className="flex-1"
                value={filter.value}
                items={[
                  ["true", TABLE_LABELS.yes],
                  ["false", TABLE_LABELS.no],
                ]}
                onChange={(value) =>
                  dispatch({ type: "setFilter", index, patch: { value } })
                }
              />
            ) : (
              <ValueInput
                numeric={column.type === "number"}
                value={filter.value}
                onCommit={(value) =>
                  dispatch({ type: "setFilter", index, patch: { value } })
                }
              />
            )}
            <IconButton
              label={TABLE_LABELS.removeFilter}
              variant="ghost"
              size="icon-sm"
              icon={<X />}
              onClick={() => dispatch({ type: "removeFilter", index })}
            />
          </div>
        );
      })}
      {usable.length > 0 && state.filters.length < MAX_CONDITIONS ? (
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={() => {
            const column = usable.find((c) => c.type === "choice") ?? usable[0];
            if (column) dispatch({ type: "addFilter", column });
          }}
        >
          <Plus aria-hidden />
          {TABLE_LABELS.addCondition}
        </Button>
      ) : null}
    </div>
  );
}

/** How long typing waits before the table is asked again (Enter or leaving the box is at once). */
export const VALUE_DELAY_MS = 300;

/** A value box that keeps what is typed and applies it after a short pause, on Enter or on blur. */
export function ValueInput({
  value,
  numeric,
  delay = VALUE_DELAY_MS,
  onCommit,
}: {
  readonly value: string;
  readonly numeric: boolean;
  /** How long typing waits; 0 applies each key at once (nothing is asked of the server). */
  readonly delay?: number;
  readonly onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(onCommit);
  latest.current = onCommit;
  useEffect(() => setText(value), [value]);
  const pending = useRef<string | null>(null);
  // Closing the popover within the pause keeps what was typed.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (pending.current !== null) latest.current(pending.current);
    },
    [],
  );
  const commit = (next: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    if (next !== value) latest.current(next);
  };
  return (
    <Input
      aria-label={TABLE_LABELS.valueLabel}
      className="min-w-0 flex-1"
      maxLength={MAX_VALUE_LENGTH}
      inputMode={numeric ? "decimal" : undefined}
      value={text}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        if (delay === 0) {
          commit(next);
          return;
        }
        pending.current = next;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => commit(next), delay);
      }}
      onBlur={() => commit(text)}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit(text);
      }}
    />
  );
}
