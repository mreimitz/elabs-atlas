/**
 * DG-214: the Structured tab: the response's labelled changes grouped by part kind. A tile's
 * filter narrows the list. Every row is a stop for J and K.
 */
import { Badge, Button, Text } from "@elabs-ai/components-ui";
import type { ChangeKind, StructuredChange } from "./compare-data";
import { COMPARE_BADGE } from "./compare-marks";
import {
  filterStructured,
  groupStructured,
  structuredLines,
} from "./compare-model";

export const STRUCTURED_LABELS = {
  none: "No structured changes.",
  noneFiltered: "No changes of this kind.",
  unavailable:
    "Structured changes are not available for these versions. The Text tab shows every change.",
  truncated: "Only the first changes are listed.",
  all: "Show all changes",
  filtered: (label: string) => `Showing ${label.toLowerCase()} changes only.`,
  change: { added: "Added", changed: "Changed", removed: "Removed" },
  kind: (kind: string, count: number) => `${kind} (${count})`,
  heading: (heading: string) => `under ${heading}`,
} as const;

/** The group heading for a part kind (`node` -> `Nodes`). */
export function kindTitle(kind: string): string {
  const word = kind.charAt(0).toUpperCase() + kind.slice(1);
  return word.endsWith("s") ? word : `${word}s`;
}

export function StructuredTab({
  structured,
  filter,
  onFilter,
  available,
  truncated,
  current,
}: {
  structured: readonly StructuredChange[];
  filter: ChangeKind | null;
  onFilter: (next: ChangeKind | null) => void;
  available: boolean;
  truncated: boolean;
  /** The row J and K stopped on. */
  current: number;
}) {
  const shown = filterStructured(structured, filter);
  const groups = groupStructured(shown);
  let index = -1;
  return (
    <div data-slot="compare-structured" className="flex flex-col gap-4">
      {filter ? (
        <div className="flex flex-wrap items-center gap-2">
          <Text tone="muted" role="status">
            {STRUCTURED_LABELS.filtered(STRUCTURED_LABELS.change[filter])}
          </Text>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0"
            data-slot="compare-structured-all"
            onClick={() => onFilter(null)}
          >
            {STRUCTURED_LABELS.all}
          </Button>
        </div>
      ) : null}
      {!available && structured.length === 0 ? (
        <Text tone="muted">{STRUCTURED_LABELS.unavailable}</Text>
      ) : shown.length === 0 ? (
        <Text tone="muted">
          {filter ? STRUCTURED_LABELS.noneFiltered : STRUCTURED_LABELS.none}
        </Text>
      ) : (
        groups.map((group) => (
          <section
            key={group.kind}
            aria-label={kindTitle(group.kind)}
            className="flex flex-col gap-1"
          >
            <h3 className="font-medium">
              {STRUCTURED_LABELS.kind(
                kindTitle(group.kind),
                group.entries.length,
              )}
            </h3>
            <ul className="flex flex-col gap-1">
              {group.entries.map((entry) => {
                index += 1;
                return (
                  <li
                    key={`${entry.kind}:${entry.id ?? entry.name}:${index}`}
                    data-change-item=""
                    data-change={entry.change}
                    data-kind={entry.kind}
                    data-current={current === index}
                    tabIndex={-1}
                    className="focus-ring flex flex-wrap items-center gap-2 rounded-md px-2 py-1 data-[current=true]:bg-muted data-[current=true]:ring-2 data-[current=true]:ring-foreground data-[current=true]:ring-offset-2"
                  >
                    <Badge variant={COMPARE_BADGE[entry.change]}>
                      {STRUCTURED_LABELS.change[entry.change]}
                    </Badge>
                    <span className="flex min-w-0 flex-col break-words">
                      {structuredLines(entry).map((line) => (
                        <span key={line}>{line}</span>
                      ))}
                    </span>
                    {entry.heading ? (
                      <span className="text-meta text-muted-foreground">
                        {STRUCTURED_LABELS.heading(entry.heading)}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
      {truncated ? (
        <Text tone="muted" role="status">
          {STRUCTURED_LABELS.truncated}
        </Text>
      ) : null}
    </div>
  );
}
