/**
 * DG-489 step 6: Continue. The first three entries of the person's recent read (DG-487, the
 * server's record, so a second browser shows the same row) as cover cards: kind and place, the
 * title, and the one reason line (`continueLine`). "All recent" opens the Explorer on the
 * Personal root, newest change first (lead decision 2026-12-01: the Explorer has no recent sort).
 */
import { useMemo } from "react";
import { useTimedLoader } from "../timed-loader";
import { explorerActions } from "../../explorer/explorer-store";
import { managedNavStore, useManagedNav } from "../store";
import { continueLine, placeText, splitRecent } from "./model";
import { HOME_PAGE_LABELS } from "./page-model";
import { slotFailureText, slotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";
import { HOME_CARD_GRID, HomeCard, KindLine } from "./home-card";
import {
  CardGridSkeleton,
  SlotFailure,
  SlotHeading,
  SlotLink,
} from "./slot-parts";

/** Whether a folder is one of the reader's own Personal folders the sidebar has loaded. */
export function useInOwnPersonal(): (folderId: string | null) => boolean {
  const area = useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area : null,
  );
  return useMemo(() => {
    const ids = new Set(
      area ? [area.root.id, ...area.folders.map((f) => f.id)] : [],
    );
    return (folderId) => folderId !== null && ids.has(folderId);
  }, [area]);
}

/** The Explorer on the Personal root, sorted by last change, newest first. */
export function openAllRecent(): void {
  const personal = managedNavStore.get().personal.area;
  explorerActions.open(
    personal?.status === "ready" ? personal.root.id : undefined,
  );
  explorerActions.setSort({ key: "modified", direction: "descending" });
}

export function ContinueSlot({ home }: HomeSlotProps) {
  const view = slotView(useTimedLoader(home.slots.continue));
  const inOwnPersonal = useInOwnPersonal();
  if (view.phase === "ready" && view.value.items.length === 0) return null;
  return (
    <section
      aria-label={HOME_PAGE_LABELS.continueTitle}
      data-slot="home-continue"
      className="flex min-w-0 flex-col gap-4"
    >
      <SlotHeading
        title={HOME_PAGE_LABELS.continueTitle}
        description={HOME_PAGE_LABELS.continueDescription}
        link={
          <SlotLink
            label={HOME_PAGE_LABELS.allRecent}
            slot="home-all-recent"
            onClick={openAllRecent}
          />
        }
      />
      {view.phase === "skeleton" ? (
        <CardGridSkeleton count={3} className={HOME_CARD_GRID} />
      ) : view.phase === "failed" ? (
        <SlotFailure
          message={slotFailureText("continue")}
          onRetry={() => void home.slots.continue.retry()}
        />
      ) : (
        <ul className={HOME_CARD_GRID}>
          {splitRecent(view.value.items).cards.map((entry) => {
            const place = placeText(
              entry.place,
              entry.owner,
              inOwnPersonal(entry.folderId),
            );
            return (
              <li key={entry.documentId} className="min-w-0">
                <HomeCard
                  id={entry.documentId}
                  kind={entry.kind}
                  title={entry.title}
                  kindLine={
                    <KindLine kind={entry.kind}>
                      {place ? ` · ${place}` : null}
                    </KindLine>
                  }
                  stateLine={continueLine(entry, home.now)}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
