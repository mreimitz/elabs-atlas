/**
 * DG-295: the studio's Readiness panel, a right panel extension (`StudioPanel` id `readiness`)
 * over the shared readiness list (src/managed/story-readiness-list.tsx), and the same list in a
 * full-height sheet for a phone, where the studio has no right panel.
 *
 * "Check readiness" runs `GET /api/v1/stories/{id}/readiness` for the story's head revision
 * (`revision-live`: what the author is editing). Every row's scene opens through the studio
 * context (`context.open`: a slide in the slide editor, a native scene in the Scene tab). The
 * fixes the panel can apply:
 *
 * - Demo cannot be framed: "Switch to a new tab" runs the switch as a story operation through
 *   `context.apply` (one undoable step) and checks again. The envelope has no open mode for a
 *   demo yet, so the operations come from `newTab`; without it the row names the fix only.
 * - Source changed (informational): "Open source" opens the linked source in a new tab, and
 *   "Preview my story" previews; nothing blocks presenting.
 * - Unreachable stop: "Fix the route" selects the stop on the map with its Scene tab on a desktop
 *   (DG-413 milestone 7: routes are built on the map, there is no Routes tab); on a phone, where
 *   the map is read-only, it opens the outline (`showOutline`).
 *
 * The other classes name their fix in words: replacing, removing or asking for access is the
 * author's choice, never applied by the report.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getStoryReadiness,
  type ReadinessProblem,
  type ReadinessRoute,
  type ReadinessView,
  type StoryReadiness,
} from "../managed/story-readiness-client";
import {
  ReadinessList,
  ReadinessSheet,
  type ReadinessAction,
  type ReadinessState,
} from "../managed/story-readiness-list";
import {
  READINESS_LABELS,
  sceneCounts,
} from "../managed/story-readiness-model";
import type { AnyStoryOperation } from "../spec/story-ops/dispatch";
import type { StudioContext, StudioPanel } from "./extensions";
import { routeName, titleOf } from "./studio-model";
import { studioActions } from "./studio-store";

export const READINESS_PANEL_ID = "readiness";

export interface ReadinessPanelOptions {
  /** The story's document id. */
  storyId: string;
  /** The view checked; the studio checks the head revision. */
  view?: ReadinessView;
  /** The report source; `getStoryReadiness` by default. */
  fetchReport?(
    storyId: string,
    view: ReadinessView,
    signal: AbortSignal,
  ): Promise<StoryReadiness>;
  /** The address of a shared section's source story (Open source); null: none. */
  sourceHref(documentId: string): string | null;
  /** Preview my story. */
  preview(): void;
  /**
   * The operations that switch a demo scene to open in a new tab. The story envelope has no
   * open mode for a demo yet; until it does, no surface passes this and the row names the fix.
   */
  newTab?(sceneId: string, context: StudioContext): AnyStoryOperation[] | null;
  /** A phone: fixes that need the map open the outline instead. */
  phone?: boolean;
  showOutline?(): void;
}

const defaultFetch: NonNullable<ReadinessPanelOptions["fetchReport"]> = (
  storyId,
  view,
  signal,
) => getStoryReadiness(storyId, view, signal);

/** The check's state and its runner; a newer check replaces an older one still running. */
function useReadinessCheck(
  storyId: string,
  view: ReadinessView,
  fetchReport: NonNullable<ReadinessPanelOptions["fetchReport"]>,
) {
  const [state, setState] = useState<ReadinessState>({ status: "idle" });
  const running = useRef<AbortController | null>(null);
  // The latest source, so a caller's new function does not start another check.
  const source = useRef(fetchReport);
  source.current = fetchReport;
  useEffect(() => () => running.current?.abort(), []);
  const check = useCallback(() => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setState({ status: "checking" });
    source.current(storyId, view, controller.signal).then(
      (report) => {
        if (!controller.signal.aborted) setState({ status: "ready", report });
      },
      () => {
        if (!controller.signal.aborted) setState({ status: "failed" });
      },
    );
  }, [storyId, view]);
  return { state, check };
}

const inModel = (context: StudioContext, id: string) =>
  Boolean(
    context.model.story?.scenes.some((s) => s.id === id) ||
    context.model.story?.sections.some((s) => s.id === id),
  );

function StudioReadiness({
  context,
  options,
  onLeave,
  autoCheck = false,
}: {
  context: StudioContext;
  options: ReadinessPanelOptions;
  /** The sheet closes before a fix or an opened scene takes the screen. */
  onLeave?(): void;
  /** Checks once when shown (the sheet is opened by "Check readiness" itself). */
  autoCheck?: boolean;
}) {
  const { storyId, view = "revision-live", phone = false } = options;
  const { state, check } = useReadinessCheck(
    storyId,
    view,
    options.fetchReport ?? defaultFetch,
  );
  // Once when shown; StrictMode's second mount aborts the first run and starts it again.
  useEffect(() => {
    if (autoCheck) check();
  }, [autoCheck, check]);
  const counts = useMemo(
    () => sceneCounts(context.model.story),
    [context.model.story],
  );

  const actions = (
    problem: ReadinessProblem,
    _route: ReadinessRoute,
  ): ReadinessAction[] => {
    const out: ReadinessAction[] = [];
    const scene = problem.sceneId;
    if (problem.class === "demo-unframeable" && scene && context.editable) {
      const operations = options.newTab?.(scene, context) ?? null;
      if (operations)
        out.push({
          id: "new-tab",
          label: READINESS_LABELS.newTab,
          onSelect: () => {
            if (context.apply(operations, READINESS_LABELS.newTab)) check();
          },
        });
    }
    if (problem.class === "source-changed") {
      const href = problem.source ? options.sourceHref(problem.source) : null;
      if (href)
        out.push({
          id: "open-source",
          label: READINESS_LABELS.openSource,
          href,
        });
      out.push({
        id: "preview",
        label: READINESS_LABELS.preview,
        onSelect: () => {
          onLeave?.();
          options.preview();
        },
      });
    }
    if (problem.class === "unreachable" && context.editable)
      out.push({
        id: "fix-route",
        label: READINESS_LABELS.fixRoute,
        onSelect: () => {
          if (phone) {
            onLeave?.();
            options.showOutline?.();
            return;
          }
          if (problem.stopId && inModel(context, problem.stopId))
            context.select(problem.stopId);
          studioActions.setPanel(context.path, "scene");
        },
      });
    return out;
  };

  return (
    <ReadinessList
      state={state}
      onCheck={check}
      counts={counts}
      canOpen={(problem) =>
        Boolean(problem.sceneId && inModel(context, problem.sceneId))
      }
      onOpen={(problem) => {
        if (!problem.sceneId) return;
        onLeave?.();
        context.open(problem.sceneId);
      }}
      actions={actions}
      titleOf={(id) =>
        inModel(context, id) ? titleOf(context.model, id) : null
      }
      routeName={(route, index) => {
        const authored = context.model.story?.routes.find(
          (r) => r.id === route.id,
        );
        if (authored) return routeName(context.model, authored);
        return route.title || (route.default ? "Main" : `Route ${index + 1}`);
      }}
    />
  );
}

/** The Readiness tab, for the studio's `panels` extension. */
export function readinessPanel(options: ReadinessPanelOptions): StudioPanel {
  return {
    id: READINESS_PANEL_ID,
    label: READINESS_LABELS.tab,
    render: (context) => (
      <StudioReadiness context={context} options={options} />
    ),
  };
}

/** The same list on a phone: a full-height sheet the surface opens with "Check readiness". */
export function StudioReadinessSheet({
  context,
  options,
  open,
  onOpenChange,
}: {
  context: StudioContext;
  options: ReadinessPanelOptions;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  return (
    <ReadinessSheet open={open} onOpenChange={onOpenChange}>
      <StudioReadiness
        context={context}
        options={{ ...options, phone: true }}
        onLeave={() => onOpenChange(false)}
        autoCheck
      />
    </ReadinessSheet>
  );
}
