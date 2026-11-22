/**
 * DG-292 Explore: the scene view. The stage (DG-290 adapters, mounted by the session's scene
 * runtime into the element this view hands it), the reader explanation beside the stage from
 * `md` up and below it on a phone, and the shared DG-289 control strip. The strip comes first in
 * the DOM (it is the story's own control, reached before the stage) and is drawn last.
 *
 * - Progress is the route position ("3 of 8 on this route", or "Optional detail") in the top bar
 *   beside the scene title, and the route's progress rail (DG-361) above the strip; the strip's
 *   own progress text is not used (it counts main scenes visited).
 * - DG-361: the explanation panel is drawn only when it has something to say: the scene's
 *   explanation, an unreadable scene's fallback, or the route ending. Continue names its
 *   destination and Continue main story reads "Continue route: …" (`readerOperations`).
 * - A scene opened on its own keeps only Back to story: no rail, no controls, no ending.
 * - Escape closes, in this order, the map (its dialog), the full-screen viewer, then the
 *   explanation panel when the reader opened it with its toggle; focus goes back to the control
 *   that opened it.
 * - A diagram or illustration scene can open a full-screen viewer on a phone: the same stage
 *   element is drawn over the page (the adapter stays mounted), with Close.
 * - "Explanation collapsed" is the one convenience kept for the account (S16).
 * - DG-364 (RS-32 D1, design `playing-a-scene.html`): two bars around the scene. Above: the way
 *   back to the story, the scene title, the route and the place on it, Draft as a badge when the
 *   page reads the saved draft, then Presenter view (S), Edit this slide (E, for a person who may
 *   edit) and a menu with Rehearse. Below: Back, the route's dots, the detours, and the next
 *   button, which names the next scene. S and E follow the story keys' focus rules.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Kbd,
} from "@elabs-ai/components-ui";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import {
  ArrowLeft,
  ListOrdered,
  Maximize2,
  MonitorPlay,
  MoreHorizontal,
  PenLine,
  PanelRightClose,
  PanelRightOpen,
  X,
} from "lucide-react";
import {
  readAccountValue,
  writeAccountValue,
} from "../../managed/account-storage";
import { ControlStrip } from "../chrome/control-strip";
import { storyKeyOperation } from "../chrome/story-keys";
import type { ExploreChoice, Operation } from "../navigation";
import { ExploreEnding } from "./ending";
import {
  FollowUpAction,
  type SaveFollowUp,
} from "../follow-up/follow-up-action";
import {
  EXPLORE_LABELS,
  endingModel,
  placeholderPanel,
  positionModel,
  readerTitle,
  type ExploreStoryInfo,
} from "./explore-model";
import type { ExploreSession, ExploreSnapshot } from "./explore-session";
import { ProgressRail } from "./progress-rail";
import {
  READER_LABELS,
  otherRoutes,
  railModel,
  readerOperations,
} from "./reader-model";

/** The account-storage name of the explanation panel's collapsed state (a convenience, S16). */
export const EXPLANATION_COLLAPSED_KEY = "story.explore.explanation-collapsed";

const isBoolean = (value: unknown): value is boolean =>
  typeof value === "boolean";

export interface ExploreSceneViewProps {
  readonly session: ExploreSession;
  readonly snapshot: ExploreSnapshot;
  readonly info: ExploreStoryInfo;
  /** DG-296: replaces the hosted save of "Review follow-up" (tests and harnesses). */
  readonly saveFollowUp?: SaveFollowUp;
  /** DG-364: the page reads the saved draft, not a publication: a Draft badge. */
  readonly draft?: boolean;
  /** DG-364: Presenter view (S) at this scene; none in a harness without a presenter. */
  onPresenter?(): void;
  /** DG-364: Rehearse from this scene. */
  onRehearse?(): void;
  /** DG-364: Edit this scene (E), offered only to a person who may edit the story. */
  onEdit?(sceneKey: string): void;
}

/** DG-364: the words of the bar above the scene. */
export const PLAYER_LABELS = {
  draft: "Draft",
  presenterView: "Presenter view",
  editSlide: "Edit this slide",
  editScene: "Edit this scene",
  more: "More ways to play",
  rehearse: "Rehearse",
} as const;

/** The player's own letter keys, under the story keys' focus rules (`storyKeyOperation`). */
function playerLetter(
  event: KeyboardEvent,
  context: { mapOpen: boolean; stageKeysLocal: boolean },
): "presenter" | "edit" | null {
  const letter = event.key.toLowerCase();
  if (letter !== "s" && letter !== "e") return null;
  const owns =
    storyKeyOperation(
      {
        key: "ArrowRight",
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        repeat: event.repeat,
        defaultPrevented: event.defaultPrevented,
        target: event.target,
      },
      context,
    ) === "continue";
  if (!owns || event.shiftKey) return null;
  return letter === "s" ? "presenter" : "edit";
}

const desktop = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(min-width: 768px)").matches;

export function ExploreSceneView({
  session,
  snapshot,
  info,
  saveFollowUp,
  draft = false,
  onPresenter,
  onRehearse,
  onEdit,
}: ExploreSceneViewProps) {
  const {
    manifest,
    nav,
    state,
    visited,
    mapOpen,
    viewerOpen,
    exploreOpen,
    alone,
  } = snapshot;
  const rootRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const panelToggle = useRef<HTMLButtonElement>(null);
  const [collapsed, setCollapsed] = useState(() =>
    readAccountValue(EXPLANATION_COLLAPSED_KEY, isBoolean, false),
  );
  /** The reader expanded the panel with its toggle in this view: Escape may collapse it. */
  const [expandedByToggle, setExpandedByToggle] = useState(false);

  const stageRef = useCallback(
    (el: HTMLDivElement | null) => session.attachStage(el),
    [session],
  );

  const setPanel = useCallback((collapse: boolean, byToggle: boolean) => {
    setCollapsed(collapse);
    setExpandedByToggle(byToggle && !collapse);
    writeAccountValue(EXPLANATION_COLLAPSED_KEY, collapse);
  }, []);

  const focusStrip = useCallback(() => {
    const control = stripRef.current?.querySelector<HTMLElement>(
      "[data-story-control]:not([disabled])",
    );
    control?.focus();
  }, []);

  const closeViewer = useCallback(() => {
    session.setViewer(false);
    // The Full screen button is drawn again once the viewer closes: focus it then.
    requestAnimationFrame(() =>
      rootRef.current
        ?.querySelector<HTMLElement>("[data-explore='viewer-open']")
        ?.focus(),
    );
  }, [session]);

  const run = useCallback(
    (operation: Operation, choice?: ExploreChoice) => {
      void session.run(operation, choice);
    },
    [session],
  );

  // The story keys (DG-289 map), while the scene view is mounted.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const root = rootRef.current;
      const target = event.target instanceof Element ? event.target : null;
      // Keys typed elsewhere on the page (a menu, a dialog of the host) are not the story's.
      if (
        target &&
        target !== document.body &&
        root &&
        !root.contains(target) &&
        !mapOpen
      )
        return;
      const snap = session.snapshot();
      const s = snap.state;
      if (!s || snap.view !== "scene") return;
      if (event.key === "Escape" && !snap.mapOpen && !event.defaultPrevented) {
        if (snap.viewerOpen) {
          event.preventDefault();
          closeViewer();
          return;
        }
        if (expandedByToggle && desktop()) {
          event.preventDefault();
          setPanel(true, false);
          panelToggle.current?.focus();
          return;
        }
      }
      const context = {
        mapOpen: snap.mapOpen,
        stageKeysLocal: Boolean(
          root?.querySelector<HTMLElement>("[data-explore='stage']")?.dataset
            .keysLocal === "true",
        ),
      };
      const letter = snap.mapOpen ? null : playerLetter(event, context);
      if (letter === "presenter" && onPresenter && !snap.alone) {
        event.preventDefault();
        onPresenter();
        return;
      }
      if (letter === "edit" && onEdit) {
        event.preventDefault();
        onEdit(s.node);
        return;
      }
      const op = storyKeyOperation(event, context);
      if (!op) return;
      event.preventDefault();
      const find = (name: Operation["op"]) =>
        snap.nav.available(s).find((o) => o.op === name);
      switch (op) {
        case "continue":
        case "return":
        case "back": {
          const operation = find(op);
          if (operation) void session.run(operation);
          break;
        }
        case "explore": {
          const operation = find("explore");
          if (!operation) break;
          if ((operation.choices?.length ?? 0) > 1)
            session.setExploreOpen(true);
          else void session.run(operation, operation.choices?.[0]);
          break;
        }
        case "overview":
          session.openOpening();
          break;
        case "map":
          session.setMap(true);
          break;
        case "close-map":
          session.setMap(false);
          break;
        case "leave-frame":
          focusStrip();
          break;
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [
    session,
    mapOpen,
    expandedByToggle,
    closeViewer,
    focusStrip,
    setPanel,
    onPresenter,
    onEdit,
  ]);

  // Both read only immutable inputs: recompute when the step, the manifest or the visits change.
  const position = useMemo(
    () => (state ? positionModel(manifest, state) : null),
    [manifest, state],
  );
  // A scene opened on its own (DG-360) is not on a route: no route ending.
  const ending = useMemo(
    () =>
      state && !alone ? endingModel(manifest, nav, state, visited, info) : null,
    [manifest, nav, state, visited, info, alone],
  );

  const rail = useMemo(
    () => (state && !alone ? railModel(manifest, nav, state, visited) : null),
    [manifest, nav, state, visited, alone],
  );
  const operations = useMemo(
    () => (state && !alone ? readerOperations(manifest, nav, state) : []),
    [manifest, nav, state, alone],
  );
  const others = useMemo(
    () =>
      ending && state ? otherRoutes(manifest, nav, state.route, visited) : [],
    [ending, manifest, nav, state, visited],
  );

  if (!state || !position) return null;
  const eyebrowTitle =
    [
      position.sectionTitle
        ? `${EXPLORE_LABELS.section}: ${position.sectionTitle}`
        : null,
      position.onRoute && !alone ? position.routeTitle : null,
    ]
      .filter(Boolean)
      .join(" · ") || undefined;

  const scene = manifest.scenes.find((s) => s.id === state.node);
  const unavailable = nav.isPlaceholder(state.node);
  // An unreadable scene shows only "Content unavailable" and the author's fallback (DG-288).
  const placeholder = unavailable
    ? placeholderPanel(manifest, state.node)
    : null;
  const title = readerTitle(manifest, nav, state.node);
  const explanation =
    scene && !unavailable && "explanation" in scene
      ? scene.explanation?.trim()
      : "";
  const viewable =
    !unavailable &&
    scene != null &&
    "type" in scene &&
    (scene.type === "diagram" || scene.type === "illustration");
  const runtimeCaps = sessionCapabilities(session, state.node);
  const editLabel =
    scene && "type" in scene && scene.type === "slide"
      ? PLAYER_LABELS.editSlide
      : PLAYER_LABELS.editScene;
  const hasPanel = Boolean(
    (unavailable ? placeholder?.fallback : explanation) || ending,
  );

  return (
    <div
      ref={rootRef}
      data-slot="explore-scene"
      data-scene={state.node}
      className="flex size-full min-h-0 flex-col bg-background text-foreground"
    >
      <div className="flex shrink-0 items-center gap-3 border-b border-border px-3 py-2">
        {alone ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-explore="back-to-story"
            onClick={() => session.openOpening()}
          >
            <ArrowLeft aria-hidden="true" />
            {EXPLORE_LABELS.backToStory}
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-explore="storyline"
            onClick={() => session.openOpening()}
          >
            <ListOrdered aria-hidden="true" />
            {EXPLORE_LABELS.overview}
          </Button>
        )}
        <div className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-3">
          <h1
            className={cn(
              "min-w-0 truncate text-body font-medium",
              unavailable && "text-muted-foreground",
            )}
            data-explore="scene-title"
            title={title}
          >
            {title}
          </h1>
          <p
            className="flex min-w-0 items-center gap-x-2 overflow-hidden text-meta text-muted-foreground"
            data-explore="position"
            title={eyebrowTitle}
          >
            {position.sectionTitle ? (
              <span className="min-w-0 truncate" data-explore="section-title">
                {EXPLORE_LABELS.section}: {position.sectionTitle}
              </span>
            ) : null}
            {!alone && position.onRoute && position.routeTitle ? (
              <span className="hidden min-w-0 truncate sm:inline">
                {position.routeTitle}
              </span>
            ) : null}
            {alone ? null : (
              <span
                className={cn(
                  "min-w-0",
                  // A Draft badge stays whole beside it: the position gives way on a phone.
                  draft ? "truncate" : "shrink-0",
                )}
                data-explore="route-position"
              >
                {rail?.detourFrom && !position.onRoute
                  ? `${position.position} · ${READER_LABELS.leftAt(rail.detourFrom)}`
                  : position.position}
              </span>
            )}
            {draft ? (
              <Badge
                variant="outline"
                data-explore="draft"
                className="shrink-0 text-eyebrow"
              >
                {PLAYER_LABELS.draft}
              </Badge>
            ) : null}
          </p>
        </div>
        <div
          data-slot="player-actions"
          className="flex shrink-0 items-center gap-2"
        >
          {onPresenter && !alone ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-story-action="presenter-view"
              aria-keyshortcuts="S"
              title={`${PLAYER_LABELS.presenterView} (S)`}
              onClick={onPresenter}
            >
              <MonitorPlay aria-hidden="true" />
              <span className="max-sm:sr-only">
                {PLAYER_LABELS.presenterView}
              </span>
              <Kbd aria-hidden="true" className="max-md:hidden">
                S
              </Kbd>
            </Button>
          ) : null}
          {onEdit ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-story-action="edit-scene"
              aria-keyshortcuts="E"
              title={`${editLabel} (E)`}
              onClick={() => onEdit(state.node)}
            >
              <PenLine aria-hidden="true" />
              <span className="max-sm:sr-only">{editLabel}</span>
              <Kbd aria-hidden="true" className="max-md:hidden">
                E
              </Kbd>
            </Button>
          ) : null}
          {onRehearse && !alone ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  data-story-action="player-menu"
                  aria-label={PLAYER_LABELS.more}
                  title={PLAYER_LABELS.more}
                >
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  data-story-menu="rehearse"
                  onSelect={onRehearse}
                >
                  {PLAYER_LABELS.rehearse}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>
      <div ref={stripRef} className="order-last shrink-0">
        <ControlStrip
          operations={operations}
          routeless={alone}
          sceneTitle={title}
          progress={null}
          frameExit={runtimeCaps.frame}
          mapOpen={mapOpen}
          notice={state.notice?.message ?? null}
          hideTitle
          rail={
            rail ? (
              <ProgressRail
                model={rail}
                inline
                onStop={(key) => void session.jump(key)}
              />
            ) : null
          }
          exploreOpen={exploreOpen}
          onExploreOpenChange={(open) => session.setExploreOpen(open)}
          onOperation={run}
          onMap={() => session.setMap(!mapOpen)}
          onOverview={() => session.openOpening()}
          onLeaveFrame={focusStrip}
        />
      </div>
      <div
        data-story-scroll="reader"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden"
      >
        <div
          className={cn(
            viewerOpen
              ? "fixed inset-0 z-50 flex flex-col bg-background"
              : "relative w-full shrink-0 md:min-h-0 md:flex-1",
          )}
          data-explore="viewer"
          data-open={viewerOpen ? "true" : "false"}
          role={viewerOpen ? "dialog" : undefined}
          aria-modal={viewerOpen ? true : undefined}
          aria-label={viewerOpen ? title : undefined}
        >
          {viewerOpen ? (
            <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-body font-medium">
                {title}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-explore="viewer-close"
                autoFocus
                onClick={closeViewer}
              >
                <X aria-hidden="true" />
                {EXPLORE_LABELS.closeFullScreen}
              </Button>
            </div>
          ) : null}
          <div
            ref={stageRef}
            data-explore="stage"
            data-keys-local={
              runtimeCaps.native || runtimeCaps.frame ? "true" : "false"
            }
            className={cn(
              "relative overflow-hidden bg-muted",
              viewerOpen
                ? "min-h-0 flex-1"
                : "aspect-video w-full md:aspect-auto md:h-full",
            )}
          />
          {viewable && !viewerOpen ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-explore="viewer-open"
              className="absolute right-2 bottom-2 md:hidden"
              onClick={() => session.setViewer(true)}
            >
              <Maximize2 aria-hidden="true" />
              {EXPLORE_LABELS.fullScreen}
            </Button>
          ) : null}
        </div>
        {hasPanel ? (
          <aside
            aria-label={EXPLORE_LABELS.explanation}
            data-explore="panel"
            data-collapsed={collapsed ? "true" : "false"}
            className={cn(
              "flex min-w-0 flex-col border-border md:border-l",
              collapsed ? "md:w-12" : "md:w-80 lg:w-96",
            )}
          >
            <div className="hidden shrink-0 justify-end p-2 md:flex">
              <Button
                ref={panelToggle}
                type="button"
                variant="ghost"
                size="icon"
                data-explore="panel-toggle"
                aria-expanded={!collapsed}
                aria-label={
                  collapsed
                    ? EXPLORE_LABELS.showExplanation
                    : EXPLORE_LABELS.hideExplanation
                }
                title={
                  collapsed
                    ? EXPLORE_LABELS.showExplanation
                    : EXPLORE_LABELS.hideExplanation
                }
                onClick={() => setPanel(!collapsed, collapsed)}
              >
                {collapsed ? (
                  <PanelRightOpen aria-hidden="true" />
                ) : (
                  <PanelRightClose aria-hidden="true" />
                )}
              </Button>
            </div>
            <div
              data-story-scroll="explanation"
              className={cn(
                "flex min-h-0 flex-1 flex-col gap-4 px-4 pt-4 pb-6 md:overflow-y-auto md:pt-0",
                collapsed && "md:hidden",
              )}
            >
              {(unavailable ? placeholder?.fallback : explanation) ? (
                <h2 className="text-meta font-medium text-muted-foreground">
                  {EXPLORE_LABELS.explanation}
                </h2>
              ) : null}
              {unavailable ? (
                placeholder?.fallback ? (
                  <p
                    className="break-words whitespace-pre-line text-body text-muted-foreground"
                    data-explore="unavailable"
                  >
                    {placeholder.fallback}
                  </p>
                ) : null
              ) : explanation ? (
                <p
                  className="break-words whitespace-pre-line text-body"
                  data-explore="explanation"
                >
                  {explanation}
                </p>
              ) : null}
              {ending ? (
                <ExploreEnding
                  model={ending}
                  onTopic={(key) => void session.jump(key)}
                  onOpening={() => session.openOpening()}
                  otherRoutes={others}
                  onRoute={(id) => void session.start(id)}
                  followUp={
                    <FollowUpAction
                      manifest={manifest}
                      coverage={session.coverage}
                      {...(saveFollowUp ? { save: saveFollowUp } : {})}
                    />
                  }
                />
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>
      <p className="sr-only" aria-live="polite" data-explore="live">
        {snapshot.spoken}
      </p>
    </div>
  );
}

/** The active adapter's capabilities, read through the session (no runtime access in React). */
function sessionCapabilities(session: ExploreSession, key: string) {
  const caps = session.capabilitiesOf(key);
  return { native: Boolean(caps?.native), frame: Boolean(caps?.frame) };
}
