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
import { useIsMobile } from "@elabs-ai/components-ui";
import { designPieces } from "../catalog/design-catalog";
import { rememberDesignCounts } from "../managed/design-count";
import { managedClient } from "../managed/store";
import { navigate as navigateHash, type Route } from "../routes/use-hash";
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
import { NewThemeDialog } from "./new-theme-dialog";
import type { DesignDefaults } from "../managed/guards";
import { reviewsActions, useReviews } from "../reviews/reviews-store";

type DesignHash = Extract<Route, { kind: "managed"; view: "design" }>;

const ENTRY_SURFACES = {
  themes: "theme",
  stories: "story",
  documents: "document",
} as const;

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
    default:
      return null;
  }
}

/** The screen of an address: an entry's editor once its document is known by name. */
function screenRoute(
  hash: DesignHash,
  design: HostedDesign | null,
  failed: boolean,
): DesignRoute {
  if (!hash.section) return { surface: "overview" };
  if (!hash.id || hash.section === "artwork") return { surface: hash.section };
  const section = hash.section;
  const entry = [...(design?.entries.values() ?? [])].find(
    (candidate) =>
      candidate.section === section && candidate.document.id === hash.id,
  );
  // A read that failed has no entry to name, so the section says so. While it runs the entry's
  // skeleton stands for the entry; an ID the area does not hold opens the editor's "could not
  // open" state.
  if (!design && failed) return { surface: section };
  return { surface: ENTRY_SURFACES[section], name: entry?.name ?? "" };
}

function sectionHash(route: DesignRoute): DesignHash {
  switch (route.surface) {
    case "themes":
    case "artwork":
    case "stories":
    case "documents":
      return { kind: "managed", view: "design", section: route.surface };
    default:
      return { kind: "managed", view: "design" };
  }
}

export function DesignAreaPage({ route: hash }: { route: DesignHash }) {
  const phone = useIsMobile();
  const [design, setDesign] = useState<HostedDesign | null>(null);
  const [failed, setFailed] = useState(false);
  const route = screenRoute(hash, design, failed);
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
      proposals,
      proposalsFailed,
    ],
  );

  const navigate = useCallback(
    (next: DesignRoute) => {
      if ("name" in next) {
        const section = (
          Object.keys(ENTRY_SURFACES) as DesignSectionKey[]
        ).find((key) => ENTRY_SURFACES[key] === next.surface);
        const entry = section
          ? shown.entries.get(`${section}:${next.name}`)
          : undefined;
        if (section && entry)
          navigateHash({
            kind: "managed",
            view: "design",
            section,
            id: entry.document.id,
          });
        return;
      }
      navigateHash(sectionHash(next));
    },
    [shown],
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
    : !design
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
          generation={`${state}-${generation}`}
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
