/**
 * DG-491 step 5: Shared with you, in the new user's side column. Rows from the since read's
 * share entries (`document-shared`) and the shared listing (`/api/v1/shared/documents`): a kind
 * icon, the title and "Shared with you". The sharer's name and the permission line are not shown
 * (the since row records no sharer; folder shares are not listed). With nothing shared, the
 * slot is absent.
 */
import { useEffect, useMemo } from "react";
import { Text } from "@elabs-ai/components-ui";
import { toHash } from "../../routes/use-hash";
import { assetAccessClient } from "../asset-access";
import { kindListIcon } from "../asset-kinds";
import { createTimedLoader, useTimedLoader } from "../timed-loader";
import { slotFailureText, slotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";
import { BlockHeading, RowsSkeleton, SlotFailure } from "./slot-parts";
import {
  SHARED_LABELS,
  absentWhenEmpty,
  sharedWithYouRows,
} from "./setup-model";

export function SharedWithYouSlot({ home }: HomeSlotProps) {
  const loader = useMemo(
    () =>
      createTimedLoader(
        async (signal) =>
          (await assetAccessClient().listSharedDocuments(null, signal)).items,
      ),
    [],
  );
  useEffect(() => {
    void loader.load();
    return () => loader.abort();
  }, [loader]);
  const view = slotView(useTimedLoader(loader));
  // The since read is the frame's own; while it loads or fails the listing alone answers.
  const since = slotView(useTimedLoader(home.slots.since));
  const rows =
    view.phase === "ready"
      ? sharedWithYouRows(
          since.phase === "ready" ? since.value.items : [],
          view.value,
        )
      : [];
  if (absentWhenEmpty(view.phase === "ready", rows.length)) return null;
  return (
    <section
      aria-label={SHARED_LABELS.title}
      data-slot="home-shared-with-you"
      className="flex min-w-0 flex-col"
    >
      <BlockHeading title={SHARED_LABELS.title} />
      {view.phase === "skeleton" ? (
        <RowsSkeleton count={2} />
      ) : view.phase === "failed" ? (
        <SlotFailure
          className="py-3"
          message={slotFailureText("shared")}
          onRetry={() => void loader.retry()}
        />
      ) : (
        <ul>
          {rows.map((row) => {
            const Icon = kindListIcon(row.kind);
            return (
              <li
                key={row.id}
                data-slot="home-shared-row"
                className="flex min-w-0 items-center gap-3 border-t border-rule py-3 first:border-t-0"
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-surface-muted text-muted-foreground">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <a
                    href={toHash({
                      kind: "managed",
                      view: "document",
                      id: row.id,
                    })}
                    className="focus-ring truncate rounded-sm text-body font-medium hover:underline"
                  >
                    {row.title}
                  </a>
                  <Text variant="meta" tone="muted">
                    {SHARED_LABELS.line}
                  </Text>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
