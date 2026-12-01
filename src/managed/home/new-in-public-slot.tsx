/**
 * DG-489 step 7: New in Public. The library listing (bounded pages, as the old Public band read
 * it), newest publication first, four cards: kind and version, the title, and "owner · date ·
 * N views" (DG-217's 30-day count, from the screen's one batched read). "Browse Public" opens the
 * Public area in the Explorer. Featured comes with DG-494.
 */
import { useEffect, useMemo } from "react";
import { Text } from "@elabs-ai/components-ui";
import { explorerActions } from "../../explorer/explorer-store";
import { ViewCount } from "../../stats/view-count";
import type { PublishedDocumentItem } from "../guards";
import {
  LIBRARY_PAGE_LIMIT,
  managedClient,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
} from "../store";
import { useManagedSession } from "../session";
import { createTimedLoader, useTimedLoader } from "../timed-loader";
import { HOME_PAGE_LABELS, newInPublic, sinceWhen } from "./page-model";
import { slotFailureText, slotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";
import { HOME_CARD_GRID_FOUR, HomeCard, KindLine } from "./home-card";
import {
  CardGridSkeleton,
  SlotFailure,
  SlotHeading,
  SlotLink,
} from "./slot-parts";

/** Library pages read for the slot: a bound, not a scan. */
const NEW_IN_PUBLIC_PAGES = 5;

async function readLibrary(
  signal: AbortSignal,
): Promise<PublishedDocumentItem[]> {
  const out: PublishedDocumentItem[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < NEW_IN_PUBLIC_PAGES; page += 1) {
    const answer = await managedClient().listLibrary({
      cursor,
      limit: LIBRARY_PAGE_LIMIT,
      signal,
    });
    out.push(...answer.items);
    cursor = answer.nextCursor;
    if (!cursor) break;
  }
  return out;
}

export function NewInPublicSlot({ home }: HomeSlotProps) {
  const session = useManagedSession();
  const known = useKnownFolders();
  const loader = useMemo(() => createTimedLoader(readLibrary), []);
  useEffect(() => {
    if (managedNavStore.get().public.status === "idle")
      void managedNavActions.loadPublic();
    // Public subfolders below the fixed ones come from the folder index.
    void managedNavActions.loadIndex();
    void loader.load();
    return () => loader.abort();
  }, [loader]);
  const view = slotView(useTimedLoader(loader));
  const publicRoot = known.find((folder) => folder.slot === "public-root");
  const me = session?.subject.id ?? null;
  const items = view.phase === "ready" ? newInPublic(view.value, known) : [];
  return (
    <section
      aria-label={HOME_PAGE_LABELS.newInPublicTitle}
      data-slot="home-new-in-public"
      className="flex min-w-0 flex-col gap-4"
    >
      <SlotHeading
        title={HOME_PAGE_LABELS.newInPublicTitle}
        description={HOME_PAGE_LABELS.newInPublicDescription}
        link={
          publicRoot ? (
            <SlotLink
              label={HOME_PAGE_LABELS.browsePublic}
              slot="home-browse-public"
              onClick={() => explorerActions.open(publicRoot.id)}
            />
          ) : null
        }
      />
      {view.phase === "skeleton" ? (
        <CardGridSkeleton count={4} className={HOME_CARD_GRID_FOUR} />
      ) : view.phase === "failed" ? (
        <SlotFailure
          message={slotFailureText("newInPublic")}
          onRetry={() => void loader.retry()}
        />
      ) : items.length === 0 ? (
        <Text variant="caption" tone="muted">
          {HOME_PAGE_LABELS.newInPublicEmpty}
        </Text>
      ) : (
        <ul className={HOME_CARD_GRID_FOUR}>
          {items.map((item) => (
            <li key={item.id} className="min-w-0">
              <HomeCard
                id={item.id}
                kind={item.kind}
                title={item.title}
                kindLine={
                  <KindLine kind={item.kind}>
                    {` · ${HOME_PAGE_LABELS.version(item.publicationNumber)}`}
                  </KindLine>
                }
                stateLine={
                  <Text
                    as="span"
                    variant="meta"
                    tone="muted"
                    data-slot="item-meta"
                  >
                    {item.owner.id === me
                      ? HOME_PAGE_LABELS.you
                      : item.owner.displayName}
                    {` · ${sinceWhen(item.publishedAt, home.now)}`}
                    <ViewCount documentId={item.id} separator />
                  </Text>
                }
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
