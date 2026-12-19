/**
 * DG-491 step 4: See what good looks like. One publication per kind from Public's Examples
 * folder (`pickExamples`: the newest of each kind, a kind without an example left out). The row
 * is absent on a server without examples: no folder, or nothing published in it. "All examples"
 * opens the Explorer on that folder. Four cover cards, the same card as New in Public.
 * The listing is the library read New in Public makes, bounded the same way.
 */
import { useEffect, useMemo } from "react";
import { explorerActions } from "../../explorer/explorer-store";
import type { PublishedDocumentItem } from "../guards";
import {
  LIBRARY_PAGE_LIMIT,
  managedClient,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
} from "../store";
import { createTimedLoader, useTimedLoader } from "../timed-loader";
import { sinceWhen } from "./page-model";
import { slotFailureText, slotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";
import { HOME_CARD_GRID_FOUR, HomeCard, KindLine } from "./home-card";
import {
  CardGridSkeleton,
  SlotFailure,
  SlotHeading,
  SlotLink,
} from "./slot-parts";
import {
  EXAMPLES_LABELS,
  EXAMPLE_KIND_COUNT,
  pickExamples,
} from "./setup-model";

/** Library pages read for the slot: a bound, not a scan. */
const EXAMPLES_PAGES = 5;

async function readLibrary(
  signal: AbortSignal,
): Promise<PublishedDocumentItem[]> {
  const out: PublishedDocumentItem[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < EXAMPLES_PAGES; page += 1) {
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

export function ExamplesSlot({ home }: HomeSlotProps) {
  const known = useKnownFolders();
  const loader = useMemo(() => createTimedLoader(readLibrary), []);
  useEffect(() => {
    if (managedNavStore.get().public.status === "idle")
      void managedNavActions.loadPublic();
    void managedNavActions.loadIndex();
    void loader.load();
    return () => loader.abort();
  }, [loader]);
  const view = slotView(useTimedLoader(loader));
  const folder = known.find((f) => f.slot === "public-examples");
  const items = view.phase === "ready" ? pickExamples(view.value, known) : [];
  // No Examples folder or nothing published in it: the row is absent, not an empty box.
  if (view.phase === "ready" && (!folder || items.length === 0)) return null;
  return (
    <section
      aria-label={EXAMPLES_LABELS.title}
      data-slot="home-examples"
      className="flex min-w-0 flex-col gap-4"
    >
      <SlotHeading
        title={EXAMPLES_LABELS.title}
        description={EXAMPLES_LABELS.description}
        link={
          folder ? (
            <SlotLink
              label={EXAMPLES_LABELS.all}
              slot="home-all-examples"
              onClick={() => explorerActions.open(folder.id)}
            />
          ) : null
        }
      />
      {view.phase === "skeleton" ? (
        <CardGridSkeleton
          count={EXAMPLE_KIND_COUNT}
          className={HOME_CARD_GRID_FOUR}
        />
      ) : view.phase === "failed" ? (
        <SlotFailure
          message={slotFailureText("examples")}
          onRetry={() => void loader.retry()}
        />
      ) : (
        <ul className={HOME_CARD_GRID_FOUR}>
          {items.map((item) => (
            <li key={item.id} className="min-w-0">
              <HomeCard
                id={item.id}
                kind={item.kind}
                title={item.title}
                kindLine={<KindLine kind={item.kind} />}
                stateLine={`${item.owner.displayName} · ${sinceWhen(item.publishedAt, home.now)}`}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
