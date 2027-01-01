/**
 * DG-325: the Design area in hosted Atlas (`#m/design[/section[/id]]`). The approved DG-322
 * screens (`DesignShell`) drawing what `design-source.ts` reads, never a look-alike page. Who may
 * change a section comes from the server's viewer hint: a reader sees every section and entry
 * with no edit control, a design owner sees the create action only in the sections they own.
 *
 * An entry (`#m/design/<section>/<document id>`) opens the approved editor in its read-only
 * state, drawing the stored design: nobody edits here until the design editors land (DG-327,
 * DG-328). A reader is never "restricted": that state is for content the server withholds.
 * While the area is read, an address to one entry shows that editor's skeleton, with a block for
 * the read-only notice that every viewer lands on today: only the name is unknown.
 * An administrator sets a published entry as the default of its kind (`setDefault`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast, useIsMobile } from "@elabs-ai/components-ui";
import { designPieces } from "../catalog/design-catalog";
import { rememberDesignCounts } from "../managed/design-count";
import { managedErrorMessage, refusalDetail } from "../managed/client";
import { managedClient } from "../managed/store";
import {
  navigate as navigateHash,
  UNFILED_DESIGN_SYSTEM,
  type Route,
} from "../routes/use-hash";
import { DesignShell, EDITORS } from "./design-area";
import { DesignDataProvider, type DesignSectionKey } from "./design-data";
import type { DesignProposal } from "./design-fixtures";
import {
  useReturnFocus,
  type DesignRoute,
  type DesignState,
  type DesignView,
} from "./design-shared";
import {
  SECTION_KINDS,
  emptyHostedDesign,
  loadHostedDesign,
  loadWaitingDesignProposals,
  type HostedDesign,
} from "./design-source";
import { NewDraftDialog } from "./new-draft-dialog";
import { NewDocumentDesignDialog } from "./new-document-design-dialog";
import { NewStoryDesignDialog } from "./new-story-design-dialog";
import { NewSystemDialog } from "./new-system-dialog";
import { NewThemeDialog } from "./new-theme-dialog";
import { systemEditRequest } from "./system-edit.mjs";
import type {
  DesignDefaults,
  DesignSystem,
  DesignHealthItem,
  DesignSystemSummary,
} from "../managed/guards";
import {
  designRedirect,
  pageSection,
  screenAddress,
  type DesignAddress,
} from "./design-system-model";
import { reviewsActions, useReviews } from "../reviews/reviews-store";

type DesignHash = Extract<Route, { kind: "managed"; view: "design" }>;

/** DG-608 (C1): the toast when Edit cannot open the system's draft; nothing was created. */
const EDIT_REFUSED = "Your draft could not be opened. Nothing was created.";

/** The section whose owners may change what a route shows (artwork belongs to the themes). */
function changeSection(route: DesignRoute): DesignSectionKey | null {
  switch (route.surface) {
    case "themes":
    case "theme":
    case "artwork":
      return "themes";
    case "stories":
    case "story":
      return "stories";
    case "documents":
    case "document":
      return "documents";
    case "system":
      return pageSection(route.page);
    default:
      return null;
  }
}

/**
 * The screen of an address (DG-603): a design system's overview or page, else Design home. A
 * former address (`#m/design/themes/<id>`) shows Design home's loading state until its redirect
 * is decided, so no old screen flashes.
 */
function screenRoute(hash: DesignHash): DesignRoute {
  if (hash.system)
    return {
      surface: "system",
      id: hash.system,
      page: hash.page,
      member: hash.member,
    };
  return { surface: "overview" };
}

export function DesignAreaPage({ route: hash }: { route: DesignHash }) {
  const phone = useIsMobile();
  const [design, setDesign] = useState<HostedDesign | null>(null);
  const [failed, setFailed] = useState(false);
  const route = screenRoute(hash);
  const former =
    hash.section !== undefined ||
    (hash.system === UNFILED_DESIGN_SYSTEM && hash.page === undefined);
  const [generation, setGeneration] = useState(0);
  // A read again after a change of default: it keeps the screen (and focus) as it is.
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    document.title = "Design · Atlas";
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    loadHostedDesign(managedClient(), designPieces(), controller.signal).then(
      (next) => {
        // DG-329: what Create and Properties draw before their own read.
        rememberDesignCounts(next.data);
        if (!controller.signal.aborted) setDesign(next);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [generation, refresh]);

  const shown = design ?? emptyHostedDesign(designPieces());

  // What waits for review (DG-326): its own read, so a refusal leaves the rest of the area up. It
  // reads again when Reviews closes, since a decision there changes the list.
  const [proposals, setProposals] = useState<readonly DesignProposal[]>([]);
  const [proposalsFailed, setProposalsFailed] = useState(false);
  const [proposalsAttempt, setProposalsAttempt] = useState(0);
  const reviewsOpen = useReviews((s) => s.open);
  const wasReviewing = useRef(reviewsOpen);
  useEffect(() => {
    if (wasReviewing.current && !reviewsOpen) {
      setProposalsAttempt((value) => value + 1);
      setRefresh((value) => value + 1);
    }
    wasReviewing.current = reviewsOpen;
  }, [reviewsOpen]);
  useEffect(() => {
    const controller = new AbortController();
    setProposalsFailed(false);
    loadWaitingDesignProposals(managedClient(), controller.signal).then(
      (next) => {
        if (!controller.signal.aborted) setProposals(next);
      },
      () => {
        if (!controller.signal.aborted) setProposalsFailed(true);
      },
    );
    return () => controller.abort();
  }, [proposalsAttempt]);

  // DG-603: the design systems (one card each), a read of their own like the proposals.
  const [systems, setSystems] = useState<{
    state: "loading" | "error" | "ready";
    list: readonly DesignSystemSummary[];
    health?: readonly DesignHealthItem[];
  }>({ state: "loading", list: [] });
  const [systemsAttempt, setSystemsAttempt] = useState(0);
  // DG-619: only Design home (its cards) and a former address (its redirect) use the list. The
  // server counts every system's usage over all readable content for it, the same work as a
  // system page's own read, so a system page does not send it beside that read: its first view
  // waited on both. The list is read when an address needs it, once per attempt and refresh.
  const wantsSystems = !hash.system || former;
  const systemsRead = useRef<string | null>(null);
  // DG-619: arriving at Home after a change made on a system page (a new default, a review
  // closed) finds a list read under an older refresh. Home then shows its loading state until
  // the new read lands rather than the old cards; a refresh while Home is open keeps its cards.
  const systemsWanted = useRef(false);
  useEffect(() => {
    const key = `${systemsAttempt}:${refresh}`;
    const arriving = wantsSystems && !systemsWanted.current;
    systemsWanted.current = wantsSystems;
    if (!wantsSystems || systemsRead.current === key) return;
    if (arriving && systemsRead.current !== null)
      setSystems({ state: "loading", list: [] });
    const controller = new AbortController();
    managedClient()
      .getDesignSystems(controller.signal)
      .then(
        (next) => {
          if (controller.signal.aborted) return;
          systemsRead.current = key;
          setSystems({
            state: "ready",
            list: next.systems,
            health: next.health,
          });
        },
        () => {
          if (controller.signal.aborted) return;
          systemsRead.current = key;
          setSystems({ state: "error", list: [] });
        },
      );
    return () => controller.abort();
  }, [wantsSystems, systemsAttempt, refresh]);
  const loadSystem = useCallback(
    (id: string, signal?: AbortSignal) =>
      managedClient().getDesignSystem(id, signal),
    [],
  );

  // DG-603: a former address (`#m/design/themes/<id>`, `…/artwork`) goes to its design system,
  // replacing the history entry. An id no system holds goes to Design home.
  useEffect(() => {
    if (!former || !design || systems.state === "loading") return;
    const next: DesignAddress = designRedirect(hash, {
      packages: design.data.packages ?? [],
      defaultSystem:
        systems.list.find((system) => system.isDefault)?.id ??
        systems.list.find((system) => system.official)?.id ??
        null,
      designIds: [...shown.entries.values()].map((entry) => entry.document.id),
    }) ?? { kind: "managed", view: "design" };
    navigateHash(next as DesignHash, { replace: true });
  }, [former, design, systems, hash, shown]);

  // New draft (DG-326): the server's hint says who may draft where, and it decides again.
  const [drafting, setDrafting] = useState<DesignSectionKey | null>(null);
  const { remember, onCloseAutoFocus } = useReturnFocus();
  const createDraft = useCallback(
    (key: DesignSectionKey) => {
      remember();
      setDrafting(key);
    },
    [remember],
  );
  // A brand-new design (DG-327, DG-548) starts as a private draft; the server decides again.
  const [starting, setStarting] = useState<DesignSectionKey | null>(null);
  // DG-611: "New design system" opens its own dialog; DG-608 (C2): from a system's own page it
  // starts as a copy of that system.
  const [startingSystem, setStartingSystem] = useState(false);
  const [systemCopy, setSystemCopy] = useState<string | null>(null);
  const startNewSystem = useCallback(
    (from?: DesignSystem) => {
      remember();
      setSystemCopy(from?.id ?? null);
      setStartingSystem(true);
    },
    [remember],
  );
  const startNew = useMemo(() => {
    const opens = (key: DesignSectionKey) => () => {
      remember();
      setStarting(key);
    };
    return {
      themes: opens("themes"),
      stories: opens("stories"),
      documents: opens("documents"),
    };
  }, [remember]);
  // DG-603, DG-608 (C1): "Edit" on a system's pages opens the person's draft of its theme inside
  // their package draft, starting both first when there is none. The server answers an open
  // draft as it is, so a second Edit reopens the same one; a click while one is asked is dropped.
  const editingRef = useRef(false);
  const editSystem = useCallback((system: DesignSystem) => {
    const request = systemEditRequest(system);
    if (!request || editingRef.current) return;
    editingRef.current = true;
    managedClient()
      .createDesignDraft(request)
      .then(
        (draft) =>
          navigateHash({ kind: "managed", view: "document", id: draft.id }),
        (caught: unknown) =>
          toast.error(EDIT_REFUSED, {
            description: refusalDetail(managedErrorMessage(caught)),
          }),
      )
      .finally(() => {
        editingRef.current = false;
      });
  }, []);
  const draftEntries = useMemo(
    () =>
      [...shown.entries.values()].filter((entry) => entry.section === drafting),
    [shown, drafting],
  );
  const draftable = useCallback(
    (where: DesignSectionKey | "artwork") =>
      where !== "artwork" &&
      shown.data.changes?.[where] === true &&
      [...shown.entries.values()].some((entry) => entry.section === where),
    [shown],
  );

  // An administrator's "Set as default": the server checks the name again and answers the
  // tenant's defaults; the area is then read again (without the loading state) to redraw.
  const setDefault = useCallback(
    async (section: DesignSectionKey, name: string) => {
      await managedClient().setDesignDefault({
        kind: SECTION_KINDS[section] as keyof DesignDefaults,
        name,
      });
      setRefresh((value) => value + 1);
    },
    [],
  );
  const data = useMemo(
    () => ({
      ...shown.data,
      ...(shown.data.administrator ? { setDefault } : {}),
      createDraft,
      draftable,
      ...(shown.data.changes?.themes ? { createTheme: startNew.themes } : {}),
      ...(shown.data.changes?.stories
        ? { createStoryDesign: startNew.stories }
        : {}),
      ...(shown.data.changes?.documents
        ? { createDocumentDesign: startNew.documents }
        : {}),
      entryIds: new Map(
        [...shown.entries.values()].map((entry) => [
          `${entry.section}:${entry.name}`,
          entry.document.id,
        ]),
      ),
      systems: systems.list,
      systemsState: systems.state,
      systemsHealth: systems.health,
      retrySystems: () => {
        setSystems({ state: "loading", list: [] });
        setSystemsAttempt((value) => value + 1);
      },
      loadSystem,
      ...(shown.data.changes?.themes ? { startNewSystem, editSystem } : {}),
      proposals,
      proposalsFailed,
      retryProposals: () => setProposalsAttempt((value) => value + 1),
      reviewProposal: (id: string) =>
        reviewsActions.open({ selection: { kind: "proposal", id } }),
    }),
    [
      shown,
      setDefault,
      createDraft,
      draftable,
      startNew,
      startNewSystem,
      proposals,
      proposalsFailed,
      systems,
      loadSystem,
      startNewSystem,
      editSystem,
    ],
  );

  const navigate = useCallback(
    (next: DesignRoute) =>
      navigateHash(
        screenAddress(next, hash.system, {
          page: hash.page,
          idOf: (kind, name) => data.entryIds?.get(`${kind}:${name}`),
        }) as DesignHash,
      ),
    [hash.system, hash.page, data.entryIds],
  );

  const section = changeSection(route);
  const changes = data.changes ?? {
    themes: false,
    stories: false,
    documents: false,
  };
  const canEdit = section
    ? changes[section]
    : changes.themes || changes.stories || changes.documents;
  const empty =
    data.themeSummaries.length === 0 &&
    data.storyDesigns.length === 0 &&
    data.documentDesigns.length === 0;
  const sectionEmpty =
    section === "themes" && route.surface !== "artwork"
      ? data.themeSummaries.length === 0
      : section === "stories"
        ? data.storyDesigns.length === 0
        : section === "documents"
          ? data.documentDesigns.length === 0
          : route.surface === "overview" && empty;

  // Editors are read-only for everyone until the design editors land; lists and the overview
  // are filled or empty, with each section's create action following `canEdit`.
  const state: DesignState = failed
    ? "error"
    : !design || former
      ? "loading"
      : EDITORS.includes(route.surface)
        ? "readonly"
        : sectionEmpty
          ? "empty"
          : "filled";

  const retry = useCallback(() => {
    setDesign(null);
    setGeneration((value) => value + 1);
  }, []);

  const view: DesignView = useMemo(
    () => ({
      state,
      navigate,
      phone,
      canEdit,
      retry,
      shellNavigation: true,
    }),
    [state, navigate, phone, canEdit, retry],
  );

  // DG-625: a design system's page is drawn while the area is read and runs its own read of the
  // system. The area's landing (loading to filled or empty) must not remount it, or that read is
  // aborted and sent again. A retry, another system or a failed area read still remounts it.
  const surfaceState =
    route.surface === "system" && state !== "error" ? "system" : state;

  return (
    <DesignDataProvider value={data}>
      {/* DG-327 (critic round 2): min-w-0, so an editor's canvas takes the shortfall and nothing
          reaches past the window's right edge. */}
      <div
        className="flex min-h-0 min-w-0 flex-1 flex-col"
        data-design-hosted=""
        data-design-ready={design ? "" : undefined}
        data-design-changes={
          (Object.keys(changes) as DesignSectionKey[])
            .filter((key) => changes[key])
            .join(" ") || undefined
        }
      >
        <DesignShell
          reading={!design && !failed}
          view={view}
          route={route}
          generation={`${surfaceState}-${generation}`}
          sheet={false}
          onSheet={() => {}}
          rail={false}
          empty={empty}
          picker={false}
          entryPending={!design && !failed && EDITORS.includes(route.surface)}
        />
        <NewDraftDialog
          section={drafting}
          entries={draftEntries}
          packages={shown.data.packages}
          onClose={() => setDrafting(null)}
          onCloseAutoFocus={onCloseAutoFocus}
        />
        <NewSystemDialog
          key={systemCopy ?? ""}
          open={startingSystem}
          copyFrom={systemCopy}
          onClose={() => setStartingSystem(false)}
          onCloseAutoFocus={onCloseAutoFocus}
        />
        <NewThemeDialog
          open={starting === "themes"}
          onClose={() => setStarting(null)}
          onCloseAutoFocus={onCloseAutoFocus}
        />
        <NewStoryDesignDialog
          open={starting === "stories"}
          onClose={() => setStarting(null)}
          onCloseAutoFocus={onCloseAutoFocus}
        />
        <NewDocumentDesignDialog
          open={starting === "documents"}
          onClose={() => setStarting(null)}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      </div>
    </DesignDataProvider>
  );
}
