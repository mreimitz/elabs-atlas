/**
 * DG-295 S2 (owner decision 2026-12-19): Check readiness outside the studio. An editor runs it
 * from the story page's More menu; a reader never sees the entry, and the presenter view gets no
 * new control (Present starts from the story page).
 *
 * - The entry (`StoryReadinessItem`) is in the document bar's More menu while the story page is
 *   read, and only when the person may edit the story (`useStudioHref`: the same answer that
 *   shows "Open in studio"). In Edit the studio's Readiness tab is the one place (one entry per
 *   action on a screen).
 * - Selecting it opens the shared readiness list (src/managed/story-readiness-list.tsx) in a
 *   sheet over the page (`StoryPageReadiness`, mounted by the hosted Explore surface), which
 *   checks at once. The check reads the version the page reads (`view`): what Present from this
 *   page would show.
 * - The fixes the page can apply: Source changed opens its source in a new tab and previews the
 *   story (Rehearse, the presenter's read); every other fix is the author's, made in the studio,
 *   so a row whose fix needs the story changed offers "Open in studio".
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { DropdownMenuItem } from "@elabs-ai/components-ui";
import {
  getStoryReadiness,
  type ReadinessProblem,
  type ReadinessView,
} from "../../managed/story-readiness-client";
import {
  ReadinessList,
  ReadinessSheet,
  type ReadinessAction,
  type ReadinessState,
} from "../../managed/story-readiness-list";
import { READINESS_LABELS } from "../../managed/story-readiness-model";
import { documentHref } from "../../managed/story-section-library";
import { presentStory } from "../../interaction/presentation-mode";
import type { StoryManifest } from "../manifest";
import { useStudioHref } from "./story-studio-link";

export const STORY_PAGE_READINESS_LABELS = {
  /** The More menu entry: the studio's button name, one name for one action. */
  item: READINESS_LABELS.check,
  openInStudio: "Open in studio",
} as const;

/** The story whose readiness sheet is open on its page, or null. */
let openStory: string | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const storyPageReadinessActions = {
  open(storyId: string) {
    openStory = storyId;
    notify();
  },
  close() {
    if (openStory === null) return;
    openStory = null;
    notify();
  },
};

/** Whether this story's readiness sheet is open. */
export function useStoryPageReadinessOpen(storyId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => openStory === storyId,
    () => false,
  );
}

/**
 * The More menu entry. Shown to an editor only: `useStudioHref` answers null for a reader, and
 * the story page has asked already, so the answer is known when the menu opens.
 */
export function StoryReadinessItem({ storyId }: { storyId: string }) {
  const studioHref = useStudioHref(storyId);
  if (!studioHref) return null;
  return (
    <DropdownMenuItem
      data-story-menu="readiness"
      onSelect={() => storyPageReadinessActions.open(storyId)}
    >
      {STORY_PAGE_READINESS_LABELS.item}
    </DropdownMenuItem>
  );
}

/** The version the page reads, as the readiness endpoint names it. */
export const asReadinessView = (view: string): ReadinessView =>
  view === "publication-approved" ||
  view === "revision-live" ||
  view === "revision-pinned"
    ? view
    : "publication-live";

/** Rows whose fix changes the story: the studio is where the author makes it. */
const FIXED_IN_STUDIO = new Set<ReadinessProblem["class"]>([
  "unavailable",
  "media-missing",
  "demo-unframeable",
  "unreachable",
  "over-budget",
  "unfinished",
]);

/**
 * A row's actions on the story page. Source changed: Open source (a new tab) and Preview my
 * story (Rehearse). A fix that changes the story: Open in studio. Anything else (Restricted,
 * Demo opens in a new tab, informational rows) has none here.
 */
export function storyPageActions(
  problem: ReadinessProblem,
  { preview, openStudio }: { preview(): void; openStudio(): void },
): ReadinessAction[] {
  const out: ReadinessAction[] = [];
  if (problem.class === "source-changed") {
    if (problem.source)
      out.push({
        id: "open-source",
        label: READINESS_LABELS.openSource,
        href: documentHref(problem.source),
      });
    out.push({
      id: "preview",
      label: READINESS_LABELS.preview,
      onSelect: preview,
    });
  }
  if (FIXED_IN_STUDIO.has(problem.class))
    out.push({
      id: "open-studio",
      label: STORY_PAGE_READINESS_LABELS.openInStudio,
      onSelect: openStudio,
    });
  return out;
}

export interface StoryPageReadinessProps {
  storyId: string;
  /** The version the page reads. */
  view: string;
  manifest: StoryManifest;
  /** The studio's address; the sheet is an editor's only. */
  studioHref: string;
  phone?: boolean;
  /** The report source; `getStoryReadiness` by default (tests). */
  fetchReport?(
    storyId: string,
    view: ReadinessView,
    signal: AbortSignal,
  ): Promise<Awaited<ReturnType<typeof getStoryReadiness>>>;
}

/** The sheet over the story page, open while the More menu's entry asked for it. */
export function StoryPageReadiness({
  storyId,
  view,
  manifest,
  studioHref,
  phone = false,
  fetchReport = getStoryReadiness,
}: StoryPageReadinessProps) {
  const open = useStoryPageReadinessOpen(storyId);
  const [state, setState] = useState<ReadinessState>({ status: "idle" });
  const running = useRef<AbortController | null>(null);
  const source = useRef(fetchReport);
  source.current = fetchReport;
  const checked = asReadinessView(view);
  const check = useCallback(() => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setState({ status: "checking" });
    source.current(storyId, checked, controller.signal).then(
      (report) => {
        if (!controller.signal.aborted) setState({ status: "ready", report });
      },
      () => {
        if (!controller.signal.aborted) setState({ status: "failed" });
      },
    );
  }, [storyId, checked]);
  // Checks each time the sheet opens; closing stops a check still running.
  useEffect(() => {
    if (!open) {
      running.current?.abort();
      return;
    }
    check();
  }, [open, check]);
  // Leaving the page closes its sheet.
  useEffect(() => () => storyPageReadinessActions.close(), []);

  const leave = () => storyPageReadinessActions.close();
  const titles = new Map(
    manifest.scenes.flatMap((scene) =>
      scene.id && "title" in scene && typeof scene.title === "string"
        ? [[scene.id, scene.title] as const]
        : [],
    ),
  );
  const actions = (problem: ReadinessProblem) =>
    storyPageActions(problem, {
      preview: () => {
        leave();
        void presentStory(storyId, "rehearse");
      },
      openStudio: () => {
        leave();
        window.location.hash = studioHref;
      },
    });

  return (
    <ReadinessSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) leave();
      }}
      side={phone ? "bottom" : "right"}
    >
      <ReadinessList
        state={state}
        onCheck={check}
        counts={null}
        actions={actions}
        titleOf={(id) => titles.get(id) ?? null}
      />
    </ReadinessSheet>
  );
}
