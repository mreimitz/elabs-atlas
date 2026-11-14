/**
 * The Create dialog's "Start from" (DG-200, owner decision 2026-10-24): one choice of Blank,
 * Template or Example, and for Template or Example its list right below, searchable, in the same
 * dialog. It replaced the one-line field and its separate "Choose a starter" dialog. The list
 * scrolls past five rows; the dialog's own height never changes.
 */
import { useId, useState } from "react";
import {
  Input,
  Label,
  MatchHighlight,
  RadioGroup,
  RadioGroupItem,
  Text,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { Search } from "lucide-react";
import {
  STARTER_GROUPS,
  startersInGroup,
  type StarterEntry,
  type StarterGroup,
} from "./starters";
import { KIND_LABELS } from "../chrome/kind-chrome";
import type { DiagramKind } from "../spec/dialect/types";

/** In one place (`conventions/i18n-strings`). */
export const STARTER_CHOICE_LABELS = {
  startFrom: "Start from",
  groups: {
    blank: "Blank",
    template: "Template",
    example: "Example",
  } satisfies Record<StarterGroup, string>,
  list: {
    template: "Templates",
    example: "Examples",
  },
  loading: "Reading the starters…",
  search: {
    template: "Search templates",
    example: "Search examples",
  },
  placeholder: "Search…",
  none: {
    template: (kind: string) =>
      `No ${kind} templates to start from here. Atlas starts from Blank.`,
    example: (kind: string) =>
      `No ${kind} examples to start from here. Atlas starts from Blank.`,
  },
  noMatch: (query: string) => `Nothing matches “${query}”.`,
  unreadable: "Atlas could not read this file, so it cannot be used.",
} as const;

export function StarterChoice({
  id,
  kind,
  starters,
  group,
  starter,
  loading,
  onGroupChange,
  onChange,
}: {
  id: string;
  kind: DiagramKind;
  /** The kind's `listStarters` entries: Blank, the examples, then the templates. */
  starters: readonly StarterEntry[];
  group: StarterGroup;
  /** The chosen entry's id. */
  starter: string;
  loading: boolean;
  onGroupChange: (group: StarterGroup) => void;
  onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const listId = useId();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const inGroup = group === "blank" ? [] : startersInGroup(starters, group);
  const shown =
    group === "blank" ? [] : startersInGroup(starters, group, query);
  const value = shown.some((entry) => entry.id === starter) ? starter : "";
  const kindLabel = KIND_LABELS[kind];

  return (
    <div className="flex flex-col gap-2" data-slot="starter-choice">
      <Label id={`${id}-label`}>{STARTER_CHOICE_LABELS.startFrom}</Label>
      <ToggleGroup
        type="single"
        variant="segmented"
        size="sm"
        value={group}
        aria-labelledby={`${id}-label`}
        aria-busy={loading}
        disabled={loading}
        className="justify-start"
        onValueChange={(next) => {
          if (!next) return;
          setQuery("");
          onGroupChange(next as StarterGroup);
        }}
      >
        {STARTER_GROUPS.map((entry) => (
          <ToggleGroupItem key={entry} value={entry} data-starter-group={entry}>
            {STARTER_CHOICE_LABELS.groups[entry]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {loading ? (
        <p className="text-caption text-muted-foreground" role="status">
          {STARTER_CHOICE_LABELS.loading}
        </p>
      ) : group === "blank" ? null : inGroup.length === 0 ? (
        <p
          data-slot="starter-none"
          className="text-caption text-muted-foreground"
        >
          {STARTER_CHOICE_LABELS.none[group](kindLabel)}
        </p>
      ) : (
        <div className="flex flex-col gap-2" data-slot="starter-list">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              aria-label={STARTER_CHOICE_LABELS.search[group]}
              aria-controls={listId}
              placeholder={STARTER_CHOICE_LABELS.placeholder}
              value={query}
              autoComplete="off"
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                // Down from the search moves onto the chosen entry, else the first one.
                if (event.key !== "ArrowDown") return;
                const list = document.getElementById(listId);
                const row =
                  list?.querySelector<HTMLElement>(
                    '[role="radio"][aria-checked="true"]',
                  ) ??
                  list?.querySelector<HTMLElement>(
                    '[role="radio"]:not([disabled])',
                  );
                if (!row) return;
                event.preventDefault();
                row.focus();
              }}
              className="ps-9"
            />
          </div>
          <RadioGroup
            id={listId}
            value={value}
            onValueChange={onChange}
            aria-label={STARTER_CHOICE_LABELS.list[group]}
            // At most five rows, then it scrolls. The negative margin and padding leave the focus
            // ring room inside the scroll box.
            className="-m-1 flex max-h-40 flex-col gap-1.5 overflow-y-auto p-1"
          >
            {shown.length === 0 ? (
              <Text variant="caption" tone="muted">
                {STARTER_CHOICE_LABELS.noMatch(query.trim())}
              </Text>
            ) : (
              shown.map((entry) => {
                const optionId = `${id}-starter-${entry.id}`;
                return (
                  <div
                    key={entry.id}
                    className="relative flex min-w-0 items-center gap-2"
                  >
                    <RadioGroupItem
                      id={optionId}
                      value={entry.id}
                      disabled={entry.unreadable}
                      data-starter={entry.id}
                    />
                    <Label
                      htmlFor={optionId}
                      title={entry.path}
                      className="flex min-w-0 items-baseline gap-2 font-normal"
                    >
                      <span className="shrink-0 text-body font-medium text-foreground">
                        <MatchHighlight text={entry.label} query={words} />
                      </span>
                      <span
                        className={
                          entry.unreadable
                            ? "truncate text-caption text-destructive-text"
                            : "truncate text-caption text-muted-foreground"
                        }
                      >
                        {entry.unreadable
                          ? STARTER_CHOICE_LABELS.unreadable
                          : entry.description}
                      </span>
                    </Label>
                  </div>
                );
              })
            )}
          </RadioGroup>
        </div>
      )}
    </div>
  );
}
