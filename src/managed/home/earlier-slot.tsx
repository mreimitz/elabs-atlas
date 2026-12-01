/**
 * DG-489 step 6: Earlier. One card with the filter (All, Diagrams, Documents, Stories, By
 * assistant) and the rows of the recent read after Continue's three cards. "All" reads the
 * page's own recent answer; every other filter asks the read again with its query
 * (`earlierQuery`), on its own timed loader, and leaves out the entries Continue shows.
 * One row height; text that does not fit ends in an ellipsis.
 */
import { useEffect, useMemo, useState } from "react";
import {
  Card,
  Heading,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
} from "@elabs-ai/components-ui";
import { toHash } from "../../routes/use-hash";
import type { Page, RecentWorkItem } from "../guards";
import { managedClient } from "../store";
import { kindListIcon } from "../asset-kinds";
import {
  createTimedLoader,
  useTimedLoader,
  type TimedLoader,
} from "../timed-loader";
import { CONTINUE_CARDS, placeText, splitRecent } from "./model";
import {
  EARLIER_FILTERS,
  HOME_PAGE_LABELS,
  earlierQuery,
  earlierState,
  type EarlierFilter,
} from "./page-model";
import { slotFailureText, slotView, type SlotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";
import { RowsSkeleton, SlotFailure } from "./slot-parts";
import { useInOwnPersonal } from "./continue-slot";

/** Rows a filter asks for, beyond the three cards it leaves out. */
const EARLIER_ROWS = 6;

/** The filters that ask the recent read again ("All" reads the page's own answer). */
type FilteredEarlier = Exclude<EarlierFilter, "all">;
type EarlierLoaders = Record<
  FilteredEarlier,
  TimedLoader<Page<RecentWorkItem>>
>;

/** One loader per filter but "All". Made once; none asks until its filter is chosen. */
function createEarlierLoaders(): EarlierLoaders {
  const loader = (filter: FilteredEarlier) =>
    createTimedLoader((signal) =>
      managedClient().listRecent({
        ...earlierQuery(filter),
        limit: EARLIER_ROWS + CONTINUE_CARDS,
        signal,
      }),
    );
  return {
    diagram: loader("diagram"),
    doc: loader("doc"),
    story: loader("story"),
    assistant: loader("assistant"),
  };
}

export function EarlierSlot({ home }: HomeSlotProps) {
  const [filter, setFilter] = useState<EarlierFilter>("all");
  const page = slotView(useTimedLoader(home.slots.continue));
  const loaders = useMemo(createEarlierLoaders, []);
  useEffect(
    () => () => Object.values(loaders).forEach((loader) => loader.abort()),
    [loaders],
  );
  const cardIds = new Set(
    page.phase === "ready"
      ? splitRecent(page.value.items).cards.map((entry) => entry.documentId)
      : [],
  );
  // Earlier has no rows of its own until the page's read has more than the cards.
  if (
    page.phase === "ready" &&
    page.value.items.length <= CONTINUE_CARDS &&
    filter === "all"
  )
    return null;
  return (
    <section
      aria-label={HOME_PAGE_LABELS.earlierTitle}
      data-slot="home-earlier"
    >
      <Card className="min-w-0 gap-0 overflow-hidden p-0">
        <Tabs
          value={filter}
          onValueChange={(value) => {
            const next = value as EarlierFilter;
            setFilter(next);
            if (next !== "all") void loaders[next].load();
          }}
        >
          <div className="flex min-w-0 flex-wrap items-end gap-x-4 border-b border-rule px-4 pt-3">
            <Heading level={2} size="subtitle" className="pb-3">
              {HOME_PAGE_LABELS.earlierTitle}
            </Heading>
            <TabsList
              variant="underline"
              aria-label={HOME_PAGE_LABELS.earlierFilter}
              className="ms-auto w-auto border-b-0"
            >
              {EARLIER_FILTERS.map(([value, label]) => (
                <TabsTrigger key={value} value={value}>
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {EARLIER_FILTERS.map(([value]) => (
            <TabsContent key={value} value={value} className="mt-0">
              {value === "all" ? (
                <EarlierRows
                  view={page}
                  pick={(items) => splitRecent(items).earlier}
                  now={home.now}
                  onRetry={() => void home.slots.continue.retry()}
                />
              ) : (
                <FilteredRows
                  loader={loaders[value]}
                  leaveOut={cardIds}
                  now={home.now}
                />
              )}
            </TabsContent>
          ))}
        </Tabs>
      </Card>
    </section>
  );
}

function FilteredRows({
  loader,
  leaveOut,
  now,
}: {
  loader: TimedLoader<Page<RecentWorkItem>>;
  leaveOut: ReadonlySet<string>;
  now: number;
}) {
  const view = slotView(useTimedLoader(loader));
  return (
    <EarlierRows
      view={view}
      pick={(items) =>
        items
          .filter((entry) => !leaveOut.has(entry.documentId))
          .slice(0, EARLIER_ROWS)
      }
      now={now}
      onRetry={() => void loader.retry()}
    />
  );
}

function EarlierRows({
  view,
  pick,
  now,
  onRetry,
}: {
  view: SlotView<Page<RecentWorkItem>>;
  pick: (items: RecentWorkItem[]) => RecentWorkItem[];
  now: number;
  onRetry: () => void;
}) {
  if (view.phase === "skeleton") return <RowsSkeleton count={2} />;
  if (view.phase === "failed")
    return (
      <SlotFailure
        className="px-4 py-3"
        message={slotFailureText("earlier")}
        onRetry={onRetry}
      />
    );
  const rows = pick(view.value.items);
  if (rows.length === 0)
    return (
      <Text variant="caption" tone="muted" className="px-4 py-3">
        {HOME_PAGE_LABELS.earlierEmpty}
      </Text>
    );
  return (
    <ul>
      {rows.map((entry) => (
        <li
          key={entry.documentId}
          className="border-t border-rule first:border-t-0"
        >
          <EarlierRow entry={entry} now={now} />
        </li>
      ))}
    </ul>
  );
}

/** One row: icon, title, place, state. Every row on the page has this height. */
function EarlierRow({ entry, now }: { entry: RecentWorkItem; now: number }) {
  const inOwnPersonal = useInOwnPersonal();
  const Icon = kindListIcon(entry.kind);
  return (
    <a
      href={toHash({ kind: "managed", view: "document", id: entry.documentId })}
      data-resource-id={entry.documentId}
      data-slot="home-earlier-row"
      className="focus-ring flex h-11 min-w-0 items-center gap-3 px-4 text-body hover:bg-surface-muted"
    >
      <Icon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
        {entry.title}
      </span>
      <span className="hidden min-w-0 flex-1 truncate text-meta text-muted-foreground @2xl:block">
        {placeText(entry.place, entry.owner, inOwnPersonal(entry.folderId))}
      </span>
      <span className="shrink-0 text-meta text-muted-foreground">
        {earlierState(entry, now)}
      </span>
    </a>
  );
}
