/**
 * DG-489 step 7: New in Public. The library listing (bounded pages, as the old Public band read
 * it), newest publication first, four cards: kind and version, the title, and "owner · date ·
 * N views" (DG-217's 30-day count, from the screen's one batched read). "Browse Public" opens the
 * Public area in the Explorer. Featured publications (DG-494) lead, labelled "Featured" before
 * the kind and never repeated; the reader's first one is a wide card, then three ordinary cards.
 * A new user (DG-491, state image 02) gets a short list instead: three rows in one frame, each
 * the kind's icon, the title, the owner and the date; a featured row says "Featured" first.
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
import { kindListIcon } from "../asset-kinds";
import { toHash } from "../../routes/use-hash";
import { createTimedLoader, useTimedLoader } from "../timed-loader";
import {
  HOME_PAGE_LABELS,
  NEW_IN_PUBLIC_ROWS,
  newInPublic,
  sinceWhen,
  splitLead,
} from "./page-model";
import { slotFailureText, slotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";
import {
  HOME_CARD_GRID,
  HOME_CARD_GRID_FOUR,
  HomeCard,
  KindLine,
} from "./home-card";
import { FeaturedLeadCard } from "./featured-lead-card";
import {
  CardGridSkeleton,
  RowsSkeleton,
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

/** The featured read: its failure leaves Featured out and never fails the slot. */
const readFeatured = async (signal: AbortSignal) =>
  (await managedClient().getHomeFeatured(signal)).items;

export function NewInPublicSlot({ home }: HomeSlotProps) {
  const session = useManagedSession();
  const known = useKnownFolders();
  const loader = useMemo(() => createTimedLoader(readLibrary), []);
  const featuredLoader = useMemo(() => createTimedLoader(readFeatured), []);
  useEffect(() => {
    if (managedNavStore.get().public.status === "idle")
      void managedNavActions.loadPublic();
    // Public subfolders below the fixed ones come from the folder index.
    void managedNavActions.loadIndex();
    void loader.load();
    void featuredLoader.load();
    return () => {
      loader.abort();
      featuredLoader.abort();
    };
  }, [loader, featuredLoader]);
  const libraryView = slotView(useTimedLoader(loader));
  const featuredView = slotView(useTimedLoader(featuredLoader));
  // The cards wait for Featured to answer (or fail) so the order never changes under the eye.
  const view =
    libraryView.phase === "ready" && featuredView.phase === "skeleton"
      ? ({ phase: "skeleton" } as const)
      : libraryView;
  const featured = featuredView.phase === "ready" ? featuredView.value : [];
  const featuredIds = new Set(featured.map((item) => item.id));
  const publicRoot = known.find((folder) => folder.slot === "public-root");
  const me = session?.subject.id ?? null;
  const asList = home.state === "new";
  const items =
    view.phase === "ready"
      ? newInPublic(
          view.value,
          known,
          asList ? NEW_IN_PUBLIC_ROWS : undefined,
          featured,
        )
      : [];
  const { lead, cards } = splitLead(items, featured, home.state === "reader");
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
        asList ? (
          <RowsSkeleton count={NEW_IN_PUBLIC_ROWS} />
        ) : (
          <CardGridSkeleton count={4} className={HOME_CARD_GRID_FOUR} />
        )
      ) : view.phase === "failed" ? (
        <SlotFailure
          message={slotFailureText("newInPublic")}
          onRetry={() => void loader.retry()}
        />
      ) : items.length === 0 ? (
        <Text variant="caption" tone="muted">
          {HOME_PAGE_LABELS.newInPublicEmpty}
        </Text>
      ) : asList ? (
        <PublicRows
          items={items}
          featuredIds={featuredIds}
          me={me}
          now={home.now}
        />
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          {lead ? (
            <FeaturedLeadCard item={lead} me={me} now={home.now} />
          ) : null}
          <ul className={lead ? HOME_CARD_GRID : HOME_CARD_GRID_FOUR}>
            {cards.map((item) => (
              <li key={item.id} className="min-w-0">
                <HomeCard
                  id={item.id}
                  kind={item.kind}
                  title={item.title}
                  kindLine={
                    <KindLine
                      kind={item.kind}
                      label={
                        featuredIds.has(item.id)
                          ? HOME_PAGE_LABELS.featured
                          : undefined
                      }
                    >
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
        </div>
      )}
    </section>
  );
}

/** The new user's New in Public: one frame, a row per publication, rules between rows. */
function PublicRows({
  items,
  featuredIds,
  me,
  now,
}: {
  items: readonly PublishedDocumentItem[];
  featuredIds: ReadonlySet<string>;
  me: string | null;
  now: number;
}) {
  return (
    <ul className="rounded-lg border border-rule bg-card">
      {items.map((item) => {
        const Icon = kindListIcon(item.kind);
        return (
          <li
            key={item.id}
            data-slot="home-public-row"
            data-resource-id={item.id}
            className="flex min-w-0 items-center gap-3 border-t border-rule px-4 py-3 first:border-t-0"
          >
            <Icon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <a
              href={toHash({ kind: "managed", view: "document", id: item.id })}
              className="focus-ring min-w-0 flex-1 truncate rounded-sm text-body font-medium hover:underline"
            >
              {item.title}
            </a>
            <Text
              as="span"
              variant="meta"
              tone="muted"
              data-slot="item-meta"
              className="shrink-0"
            >
              {featuredIds.has(item.id) ? (
                <>
                  <span
                    className="text-primary-text"
                    data-slot="home-featured-label"
                  >
                    {HOME_PAGE_LABELS.featured}
                  </span>
                  {" · "}
                </>
              ) : null}
              {item.owner.id === me
                ? HOME_PAGE_LABELS.you
                : item.owner.displayName}
              {` · ${sinceWhen(item.publishedAt, now)}`}
            </Text>
          </li>
        );
      })}
    </ul>
  );
}
