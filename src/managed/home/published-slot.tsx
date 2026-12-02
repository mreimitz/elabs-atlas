/**
 * DG-495: Your published work, the side column's block under Since your last visit. The
 * person's three most viewed publications from `GET /me/published`: the title and one line of
 * figures ("112 views in the last 30 days · 2 open comments · used in 3 assets", a zero left
 * out). "Statistics" opens Settings on Activity; a row opens the asset with its Details panel
 * on Activity. A person without a publication sees no block. It reads only the managed API.
 */
import { useEffect, useMemo } from "react";
import { Card, Heading, Text } from "@elabs-ai/components-ui";
import { navigate, toHash } from "../../routes/use-hash";
import { openDetails } from "../details-store";
import type { PublishedWorkRow } from "../guards";
import { managedClient } from "../store";
import { createTimedLoader, useTimedLoader } from "../timed-loader";
import { slotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";
import { RowsSkeleton, SlotFailure } from "./slot-parts";
import {
  PUBLISHED_LABELS,
  STATISTICS_ROUTE,
  publishedFigureLine,
} from "./published-model";

/** Rows the block shows (the item's decision: three). */
const PUBLISHED_ROWS = 3;

const STATISTICS_HREF = toHash(STATISTICS_ROUTE);

/** Opens the asset with its Details panel on Activity (DG-217's tab). */
function openActivity(documentId: string) {
  openDetails(documentId, "activity");
  navigate({ kind: "managed", view: "document", id: documentId });
}

export function PublishedSlot(_props: HomeSlotProps) {
  const loader = useMemo(
    () =>
      createTimedLoader((signal) =>
        managedClient().listMyPublished({ limit: PUBLISHED_ROWS, signal }),
      ),
    [],
  );
  useEffect(() => {
    void loader.load();
    return () => loader.abort();
  }, [loader]);
  const view = slotView(useTimedLoader(loader));
  // No publication, no block.
  if (view.phase === "ready" && view.value.items.length === 0) return null;
  return (
    <section aria-label={PUBLISHED_LABELS.title} data-slot="home-published">
      <Card className="min-w-0 gap-0 overflow-hidden p-0">
        <div className="flex min-w-0 items-center gap-2 px-4 py-3">
          <Heading level={2} size="subtitle" className="min-w-0 truncate">
            {PUBLISHED_LABELS.title}
          </Heading>
          <a
            href={STATISTICS_HREF}
            data-slot="home-published-statistics"
            className="focus-ring ms-auto shrink-0 rounded-sm text-meta font-medium text-primary-text hover:underline"
          >
            {PUBLISHED_LABELS.statistics}
          </a>
        </div>
        {view.phase === "skeleton" ? (
          <div className="border-t border-rule">
            <RowsSkeleton count={PUBLISHED_ROWS} />
          </div>
        ) : view.phase === "failed" ? (
          <SlotFailure
            className="border-t border-rule px-4 py-3"
            message={PUBLISHED_LABELS.failed}
            onRetry={() => void loader.retry()}
          />
        ) : (
          <ul>
            {view.value.items.map((row) => (
              <li key={row.documentId} className="border-t border-rule">
                <PublishedItem row={row} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}

function PublishedItem({ row }: { row: PublishedWorkRow }) {
  const figures = publishedFigureLine(row);
  return (
    <button
      type="button"
      data-slot="home-published-row"
      onClick={() => openActivity(row.documentId)}
      className="focus-ring flex w-full min-w-0 flex-col gap-1 px-4 py-3 text-start hover:bg-surface-muted"
    >
      <Text className="truncate font-medium">{row.title}</Text>
      {figures ? (
        <Text variant="meta" tone="muted" className="break-words">
          {figures}
        </Text>
      ) : null}
    </button>
  );
}
