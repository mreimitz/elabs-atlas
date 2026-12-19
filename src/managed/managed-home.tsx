/**
 * Home with a session (DG-56; DG-489, RS-39 build specification). The page frame only places
 * slots: the hero band (the welcome, Home's search, New asset and "Start from a template"), then
 * one body band of two columns (main and side), one column under the narrow breakpoint, in the
 * order `slotsFor(state, narrow)` gives. Each slot is one file under `managed/home/` with its
 * own loader, skeleton and failure; none waits for another.
 *
 * A later item adds its slot as one file there and one line in `SLOT_VIEWS`, and nothing else
 * here. Reserved and absent until their items land: the announcement and Featured (DG-494),
 * Your published work (DG-495), the new user's slots (DG-491) and the reader's
 * (DG-492).
 *
 * The join under the hero is the rails' seam only (build specification section 5): no border,
 * rule or change of ground between the bands. It reads only the managed API.
 */
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from "react";
import { ArrowRight, FilePlus } from "lucide-react";
import { Button } from "@elabs-ai/components-ui";
import { profileActions, useProfile } from "./profile/profile-store";
import { browseCollection } from "../home/browser-navigation";
import { HeroWelcome, useHeroReveal } from "../home/landing-parts";
import { SignInDrawing } from "../shell/sign-in-art";
import { ViewCountScope } from "../stats/view-count";
import { PageGrid } from "./page-grid";
import { offered, useManagedSession } from "./session";
import {
  managedClient,
  managedNavActions,
  managedNavStore,
  useManagedNav,
} from "./store";
import { createTimedLoader, useTimedLoader } from "./timed-loader";
import { personState, slotsFor, type HomeSlot } from "./home/model";
import { HOME_PAGE_LABELS, ownsDocumentFrom } from "./home/page-model";
import { createHomeSlots } from "./home/slot-loader";
import type { HomeContext, HomeSlotProps } from "./home/home-context";
import { HomeSearch } from "./home/hero-search";
import { AnnouncementSlot } from "./home/announcement-slot";
import { ContinueSlot } from "./home/continue-slot";
import { ContinueReadingSlot } from "./home/continue-reading-slot";
import { EarlierSlot } from "./home/earlier-slot";
import { NewInPublicSlot } from "./home/new-in-public-slot";
import { NeedsSlot } from "./home/needs-slot";
import { PinnedSlot } from "./home/pinned-slot";
import { ProductsSlot } from "./home/products-slot";
import { SinceSlot } from "./home/since-slot";
import { PublishedSlot } from "./home/published-slot";
import { StartHereSlot } from "./home/start-here-slot";
import { ExamplesSlot } from "./home/examples-slot";
import { SetupSlot } from "./home/setup-slot";
import { SharedWithYouSlot } from "./home/shared-with-you-slot";
import { ActiveProjectsSlot } from "./home/active-projects-slot";

/** The shared Create dialog, loaded when first opened (2026-10-06). */
const ManagedCreateDialog = lazy(() => import("./managed-create-dialog"));

export const MANAGED_HOME_LABELS = {
  eyebrow: "01 / Your Atlas",
  title: "Welcome to Atlas",
  greeting: (name: string) => `Welcome, ${name}`,
  newDiagram: "New asset",
} as const;

/** One line per slot this item draws; the ids of later items stay absent until they land. */
const SLOT_VIEWS: Partial<Record<HomeSlot, ComponentType<HomeSlotProps>>> = {
  announcement: AnnouncementSlot,
  continue: ContinueSlot,
  continueReading: ContinueReadingSlot,
  pinned: PinnedSlot,
  earlier: EarlierSlot,
  newInPublic: NewInPublicSlot,
  needs: NeedsSlot,
  products: ProductsSlot,
  since: SinceSlot,
  published: PublishedSlot,
  startHere: StartHereSlot,
  seeWhatGoodLooksLike: ExamplesSlot,
  getSetUp: SetupSlot,
  sharedWithYou: SharedWithYouSlot,
  activeProjects: ActiveProjectsSlot,
};

/** The body is one column under 64rem of content width (`@5xl`, as the hero's drawing). */
const NARROW_REM = 64;

/** Whether the element's box is narrower than the breakpoint, followed as it resizes. */
function useNarrow() {
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const rem = () =>
      Number.parseFloat(getComputedStyle(document.documentElement).fontSize) ||
      16;
    const measure = () =>
      setNarrow(element.getBoundingClientRect().width < NARROW_REM * rem());
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, narrow };
}

/** DG-217: one view-count scope for the screen, so its cards' counts come in one request. */
export function ManagedHome() {
  return (
    <ViewCountScope>
      <ManagedHomeScreen />
    </ViewCountScope>
  );
}

function ManagedHomeScreen() {
  const session = useManagedSession();
  const personal = useManagedNav((s) => s.personal);
  const [creating, setCreating] = useState(false);
  const newAsset = useRef<HTMLButtonElement>(null);
  const reveal = useHeroReveal();
  const { ref: bodyRef, narrow } = useNarrow();
  const slots = useMemo(() => createHomeSlots(managedClient()), []);
  // The person owns a document: the server's "mine" listing, one row is enough.
  const mine = useMemo(
    () =>
      createTimedLoader((signal) =>
        managedClient().listDocuments({ view: "mine", limit: 1, signal }),
      ),
    [],
  );
  useEffect(() => {
    void slots.loadAll();
    void mine.load();
    return () => {
      slots.abortAll();
      mine.abort();
    };
  }, [slots, mine]);
  useEffect(() => {
    // The Personal root is where New asset saves and "All recent" opens.
    if (managedNavStore.get().personal.status === "idle")
      void managedNavActions.loadPersonal();
  }, []);
  const recent = useTimedLoader(slots.continue);
  const owned = useTimedLoader(mine);
  // The state is known once the recent read and the "mine" read answered; a failed "mine" read
  // counts as owning nothing. Until then the page keeps the author's layout, with skeletons.
  const decided =
    recent.status === "ready" &&
    (owned.status === "ready" || owned.status === "error");
  const state = decided
    ? personState({
        ownsDocument: ownsDocumentFrom(recent.value?.items ?? [], owned.value),
        recentCount: recent.value?.items.length ?? 0,
      })
    : null;
  const layout = slotsFor(state ?? "author", narrow);
  const home: HomeContext = { slots, narrow, now: Date.now(), state };

  const area = personal.area?.status === "ready" ? personal.area : null;
  const rootId = area?.root.id ?? null;
  const canCreate = Boolean(area) && offered(session, "document.create");
  // The name the person chose in Settings → Profile, else the session's.
  const profile = useProfile();
  useEffect(() => {
    if (session) void profileActions.load();
  }, [session]);
  const name = profile?.displayName ?? session?.subject.displayName;
  const heading = name
    ? MANAGED_HOME_LABELS.greeting(name)
    : MANAGED_HOME_LABELS.title;
  const place = (ids: readonly HomeSlot[]) =>
    ids.map((id) => {
      const View = SLOT_VIEWS[id];
      return View ? <View key={id} home={home} /> : null;
    });

  return (
    // The padded scroll region the landing sits in: the hero sheet bleeds into it.
    <PageGrid data-slot="managed-home">
      <div
        data-slot="home-band"
        className="hairline-rails isolate px-6 py-6 [--hairline-rails-top:none] sm:py-8"
      >
        {/* Owner request 2026-10-17: the sign-in screen's illustration, not a featured
              diagram, so a first visit looks like every later one. Drawn in the page's ink
              with the zone's thread in the brand colour, larger than the sheet and behind
              its lines (the band is isolated so they, and the next band, draw over it), and
              cut out with the page's own paper. */}
        <HeroWelcome
          eyebrow={MANAGED_HOME_LABELS.eyebrow}
          title={heading}
          search={<HomeSearch />}
          actions={
            <>
              {canCreate ? (
                <Button
                  ref={newAsset}
                  aria-haspopup="dialog"
                  onClick={() => setCreating(true)}
                >
                  <FilePlus aria-hidden="true" />
                  {MANAGED_HOME_LABELS.newDiagram}
                </Button>
              ) : null}
              <button
                type="button"
                data-slot="home-start-from-template"
                onClick={() => browseCollection("templates")}
                className="focus-ring inline-flex items-center gap-1.5 self-center rounded-sm px-2 text-body font-medium text-foreground hover:underline"
              >
                {HOME_PAGE_LABELS.startFromTemplate}
                <ArrowRight aria-hidden="true" className="size-4" />
              </button>
            </>
          }
          illustration={
            <SignInDrawing className="h-[98%] w-auto max-w-full shrink-0 text-muted-foreground [--sign-in-accent:var(--primary)] [--sign-in-cutout:var(--background)]" />
          }
          reveal={reveal}
        />
      </div>
      {/* DG-489 step 5: one body band; the page ends on its bottom seam. */}
      <div
        ref={bodyRef}
        data-slot="home-band"
        data-home-body=""
        data-home-state={state ?? undefined}
        data-narrow={narrow || undefined}
        className="hairline-rails px-6 py-8"
      >
        {narrow ? (
          <div data-slot="home-main" className="flex min-w-0 flex-col gap-10">
            {place(layout.main)}
          </div>
        ) : (
          <div className="grid min-w-0 grid-cols-[minmax(0,3fr)_minmax(18rem,1fr)] items-start gap-10">
            <div data-slot="home-main" className="flex min-w-0 flex-col gap-10">
              {place(layout.main)}
            </div>
            <div data-slot="home-side" className="flex min-w-0 flex-col gap-8">
              {place(layout.side)}
            </div>
          </div>
        )}
      </div>
      {/* 2026-10-06: the shared Create dialog, saving to the server (Personal by default). */}
      {creating ? (
        <Suspense fallback={null}>
          <ManagedCreateDialog
            open
            onOpenChange={setCreating}
            initial={rootId ? { folder: rootId } : undefined}
            returnFocus={() => newAsset.current}
          />
        </Suspense>
      ) : null}
    </PageGrid>
  );
}
