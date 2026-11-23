/**
 * DG-292, DG-412 Explore: the scene view, built to RS-32 v2 target-20 to -23, -27, -28
 * (`scripts/spikes/rs32/design/v2/player.html`, README "Reading"). One bar above the scene and
 * one line below it; the scene takes the rest.
 *
 * - The bar is the document bar: back to the story, the title, the route and the position, the
 *   one status badge, then Presenter view (S), Edit this scene (E) and More. The reader publishes
 *   its parts to it (`reader-bar.tsx`); where no document bar hosts the reader (a harness) the
 *   view draws the same parts in its own one bar.
 * - The stage: a 16:9 frame, as large as the room allows.
 * - Under it, one centred line of what readers are told (the explanation; on a detour where it
 *   leads from; at the route's end the route's takeaway and next action, then that the other
 *   routes are on the story page), then the scene's detours, each one click away (none inside a
 *   detour, none on a phone).
 * - The line below: the flow of the story (the map, `M`), the route as numbered stations with
 *   one dot per detour, and the pad (`StoryPad`) with Next as the screen's one accent control. On
 *   the last scene Next is a check that goes back to the story.
 * - DG-413 (target-21): the flow opens over the bottom of the scene as the story's navigator, the
 *   one story map (`StoryMapView`, StudioMap's compact form): a click on a stop or a detour goes
 *   there, the arrows keep moving the story, and `M` or `Esc` closes it (`Esc` closes the flow
 *   before it goes back to the story).
 * - The keys are the story keys (`useStoryKeys`): the four arrows move the story also while a
 *   diagram has the focus; `S`, `E` and `Esc` (back to the story) follow the focus rules
 *   (`storyHasKeys`), and `Esc` does nothing while a menu, popover or dialog is open.
 * - A scene opened on its own (DG-360) keeps only the way back: no route line, the pad's Next
 *   is the check.
 * - Create follow-up draft is a line of More (owner ruling 2026-11-22): More shows whenever it
 *   has a line (Rehearse, or the follow-up).
 */
import { useCallback, useEffect, useId, useMemo, useRef } from "react";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import { ArrowDown, EllipsisVertical, Workflow } from "lucide-react";
import { escapeOwnedByOverlay } from "../../shell/layer-stack";
import { WithTooltip } from "../../shell/with-tooltip";
import { plainSlideText } from "../../../server/managed/story-slide-name.mjs";
import type { PresenterStructure } from "../page/scene-sources";
import { StoryMapView } from "../present/presenter-story-map";
import {
  detourName,
  padAction,
  padModel,
  type PadAction,
} from "../chrome/pad-model";
import { StoryPad } from "../chrome/story-pad";
import { useStoryKeys } from "../chrome/use-story-keys";
import {
  FollowUpAction,
  type SaveFollowUp,
} from "../follow-up/follow-up-action";
import type { Detour, StoryDirection } from "../navigation";
import {
  EXPLORE_LABELS,
  readerTitle,
  type ExploreStoryInfo,
} from "./explore-model";
import type { ScenePicture } from "./opening";
import type { ExploreSession, ExploreSnapshot } from "./explore-session";
import { ProgressRail } from "./progress-rail";
import {
  READER_BAR_LABELS,
  ReaderBarActions,
  ReaderBarBack,
  ReaderBarPlace,
  ReaderFollowUpItem,
  clearReaderBar,
  publishReaderBar,
  useReaderBarHosted,
  type ReaderBarModel,
} from "./reader-bar";
import {
  READER_LINE_LABELS,
  detoursHere,
  railModel,
  readerPlace,
  toldLine,
} from "./reader-model";

export interface ExploreSceneViewProps {
  readonly session: ExploreSession;
  readonly snapshot: ExploreSnapshot;
  readonly info: ExploreStoryInfo;
  /** DG-296: replaces the hosted save of "Create follow-up draft" (tests and harnesses). */
  readonly saveFollowUp?: SaveFollowUp;
  /**
   * DG-364: the page reads the saved draft. The document bar says so; only the view's own bar
   * (no document bar hosts it) draws the badge.
   */
  readonly draft?: boolean;
  /** DG-364: Presenter view (S) at this scene; none in a harness without a presenter. */
  onPresenter?(): void;
  /** DG-364: Rehearse from this scene (the own bar's More; the document bar has its own). */
  onRehearse?(): void;
  /** DG-364: Edit this scene (E), offered only to a person who may edit the story. */
  onEdit?(sceneKey: string): void;
  /** DG-413: the flow's scene pictures (hosted: the thumbnail service). */
  readonly picture?: ScenePicture;
  /** DG-413: the story's source, for the flow's sections and slides. */
  readStructure?: (signal?: AbortSignal) => Promise<PresenterStructure | null>;
}

/** DG-364, DG-412: the words of the reader's own bar and line. */
export const PLAYER_LABELS = {
  draft: "Draft",
  presenterView: READER_BAR_LABELS.presenterView,
  editSlide: READER_BAR_LABELS.editSlide,
  editDiagram: READER_BAR_LABELS.editDiagram,
  editScene: READER_BAR_LABELS.editScene,
  more: READER_BAR_LABELS.more,
  rehearse: READER_BAR_LABELS.rehearse,
  flow: "Flow",
  flowTip: "Flow of the story",
  flowKey: "M",
} as const;

/** The full stop a sentence of the end line needs, unless the author wrote one. */
const stop = (text: string) => (/[.!?…:]["”’)]?$/.test(text) ? "" : ".");

export function ExploreSceneView({
  session,
  snapshot,
  info,
  saveFollowUp,
  draft = false,
  onPresenter,
  onRehearse,
  onEdit,
  picture,
  readStructure,
}: ExploreSceneViewProps) {
  const { manifest, nav, state, visited, mapOpen, alone } = snapshot;
  const rootRef = useRef<HTMLDivElement>(null);
  const flowId = useId();
  const followUp = useRef<{ review(): void } | null>(null);
  const hosted = useReaderBarHosted(manifest.story);

  const stageRef = useCallback(
    (el: HTMLDivElement | null) => session.attachStage(el),
    [session],
  );

  const act = useCallback(
    (action: PadAction) => {
      if (action.kind === "finish") session.openOpening();
      else void session.move(action.direction);
    },
    [session],
  );

  const handlers = useRef({ onPresenter, onEdit });
  useEffect(() => {
    handlers.current = { onPresenter, onEdit };
  });

  // The story keys (DG-412): one hook for the reader and the presenter.
  useStoryKeys({
    mode: "reader",
    scope: rootRef,
    context: () => {
      // DG-413: the flow is not a dialog. It owns `M` and `Esc` (and passes the arrows) while
      // the focus is inside it; elsewhere the keys follow the focus as with the flow closed.
      const snap = session.snapshot();
      return {
        mapOpen:
          snap.mapOpen &&
          Boolean(
            document.activeElement?.closest('[data-slot="explore-flow"]'),
          ),
        stageKeysLocal:
          rootRef.current?.querySelector<HTMLElement>("[data-explore='stage']")
            ?.dataset.keysLocal === "true",
      };
    },
    onDirection: (direction: StoryDirection) => {
      const snap = session.snapshot();
      if (!snap.state || snap.view !== "scene") return;
      const action = padAction(
        padModel(snap.nav, snap.state, { alone: snap.alone }),
        direction,
      );
      if (action) act(action);
    },
    onOther: (op, event) => {
      const snap = session.snapshot();
      if (!snap.state || snap.view !== "scene") return false;
      const { onPresenter: present, onEdit: edit } = handlers.current;
      switch (op) {
        case "map":
          session.setMap(!snap.mapOpen);
          return;
        case "close-map":
          if (event.key === "Escape" && escapeOwnedByOverlay(event))
            return false;
          // The focus was in the flow: it goes back to the flow's button, not to the page.
          rootRef.current
            ?.querySelector<HTMLElement>("[data-explore='flow']")
            ?.focus();
          session.setMap(false);
          return;
        case "overview":
          // `Esc` (owner ruling 2026-11-22) belongs to an open menu, popover or dialog first.
          if (event.key === "Escape" && escapeOwnedByOverlay(event))
            return false;
          // DG-413: then to the open flow, before it goes back to the story.
          if (snap.mapOpen) {
            session.setMap(false);
            return;
          }
          session.openOpening();
          return;
        case "leave-frame":
          rootRef.current
            ?.querySelector<HTMLElement>("[data-pad='next']")
            ?.focus();
          return;
        case "presenter":
          if (!present || snap.alone) return false;
          present();
          return;
        case "edit":
          if (!edit) return false;
          edit(snap.state.node);
          return;
        default:
          return false;
      }
    },
  });

  const rail = useMemo(
    () => (state && !alone ? railModel(manifest, nav, state, visited) : null),
    [manifest, nav, state, visited, alone],
  );
  const pad = useMemo(
    () => (state ? padModel(nav, state, { alone }) : null),
    [nav, state, alone],
  );
  const place = useMemo(
    () => (state ? readerPlace(manifest, state, alone, info) : null),
    [manifest, state, alone, info],
  );
  const told = useMemo(
    () => (state ? toldLine(manifest, nav, state, alone, info) : null),
    [manifest, nav, state, alone, info],
  );
  const detours = useMemo(
    () => (state ? detoursHere(nav, state, alone) : []),
    [nav, state, alone],
  );

  const scene = state
    ? manifest.scenes.find((s) => s.id === state.node)
    : undefined;
  const kind = scene && "type" in scene ? scene.type : null;
  const editLabel =
    kind === "slide"
      ? PLAYER_LABELS.editSlide
      : kind === "diagram"
        ? PLAYER_LABELS.editDiagram
        : PLAYER_LABELS.editScene;
  const node = state?.node ?? null;
  const covered = session.coverage().length > 0;
  const hasPresenter = Boolean(onPresenter);
  const hasEdit = Boolean(onEdit);

  // The bar's parts: stable while the place, the label and the offers stay the same.
  const bar = useMemo<ReaderBarModel | null>(
    () =>
      node === null
        ? null
        : {
            storyId: manifest.story,
            alone,
            place,
            editLabel,
            back: () => session.openOpening(),
            ...(hasPresenter
              ? { presenter: () => handlers.current.onPresenter?.() }
              : {}),
            ...(hasEdit ? { edit: () => handlers.current.onEdit?.(node) } : {}),
            followUp: {
              disabled: !covered,
              run: () => followUp.current?.review(),
            },
          },
    [
      manifest.story,
      alone,
      place,
      editLabel,
      session,
      hasPresenter,
      hasEdit,
      node,
      covered,
    ],
  );
  // The view stays mounted under the story page and the route map (explore.tsx), so the bar is
  // the document bar's only while a scene is shown: back on the story page the bar shows the
  // story's own controls again (DG-412 ruling: Private draft, pencil, download, More).
  const showing = snapshot.view === "scene";
  useEffect(() => {
    if (!bar || !showing) return;
    publishReaderBar(bar);
    return () => clearReaderBar(bar);
  }, [bar, showing]);

  if (!state || !pad || !bar) return null;
  const title = readerTitle(manifest, nav, state.node);
  const keysLocal = (() => {
    const caps = session.capabilitiesOf(state.node);
    return Boolean(caps?.native || caps?.frame);
  })();
  const enterDetour = (detour: Detour) =>
    void session.run(
      { op: "explore", label: detourName(detour) },
      {
        edgeId: detour.edgeId,
        label: detour.label,
        unavailable: detour.unavailable,
      },
    );

  return (
    <TooltipProvider>
      <div
        ref={rootRef}
        data-slot="explore-scene"
        data-scene={state.node}
        className="grid size-full min-h-0 grid-rows-[auto_minmax(0,1fr)_auto_auto_auto] bg-background text-foreground"
      >
        {hosted ? (
          <span />
        ) : (
          <header
            data-slot="reader-bar"
            className="flex h-header min-w-0 items-center gap-2 border-b border-border bg-card px-4"
          >
            <ReaderBarBack model={bar} />
            <span
              data-explore="story-title"
              className="min-w-0 shrink truncate text-body font-semibold"
            >
              {plainSlideText(manifest.title)}
            </span>
            <ReaderBarPlace model={bar} className="shrink-[2]" />
            {draft ? (
              <Badge
                variant="secondary"
                data-explore="draft"
                className="shrink-0"
              >
                {PLAYER_LABELS.draft}
              </Badge>
            ) : null}
            <span className="flex-1" />
            <ReaderBarActions model={bar} />
            {(onRehearse && !alone) || bar.followUp ? (
              <DropdownMenu>
                <WithTooltip label={PLAYER_LABELS.more}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      data-story-action="player-menu"
                    >
                      <EllipsisVertical aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                </WithTooltip>
                <DropdownMenuContent align="end">
                  {onRehearse && !alone ? (
                    <DropdownMenuItem
                      data-story-menu="rehearse"
                      onSelect={onRehearse}
                    >
                      {PLAYER_LABELS.rehearse}
                    </DropdownMenuItem>
                  ) : null}
                  <ReaderFollowUpItem model={bar} />
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </header>
        )}
        <div
          data-story-scroll="reader"
          className="grid min-h-0 place-items-center px-8 pt-6 pb-3 [container-type:size] max-[720px]:px-3 max-[720px]:pt-4 max-[720px]:pb-2"
        >
          <h2 className="sr-only" data-explore="scene-title">
            {title}
          </h2>
          <div
            ref={stageRef}
            data-explore="stage"
            data-keys-local={keysLocal ? "true" : "false"}
            className="relative aspect-video w-[min(100cqw,calc(100cqh*16/9))] overflow-hidden rounded-lg bg-card shadow-[0_0_0_1px_var(--border)]"
          />
        </div>
        {told ? (
          <p
            data-explore="told"
            data-kind={told.kind}
            className="mx-auto max-w-[76ch] px-8 pb-3.5 text-center text-body text-muted-foreground"
          >
            {told.lead ? (
              <>
                <b className="font-semibold text-foreground">
                  {told.lead}
                </b>{" "}
              </>
            ) : null}
            {told.takeaway ? (
              <>
                <span data-explore="takeaway" className="break-words">
                  {told.takeaway}
                </span>
                {stop(told.takeaway)}{" "}
              </>
            ) : null}
            {told.nextAction ? (
              <>
                {told.nextAction.href ? (
                  <a
                    href={told.nextAction.href}
                    data-explore="next-action"
                    rel="noopener noreferrer"
                    className="font-medium break-words text-foreground underline underline-offset-2 outline-none hover:decoration-2 focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {told.nextAction.label}
                  </a>
                ) : (
                  <span
                    data-explore="next-action"
                    className="font-medium break-words text-foreground"
                  >
                    {told.nextAction.label}
                  </span>
                )}
                {stop(told.nextAction.label)}{" "}
              </>
            ) : null}
            <span
              data-explore={
                told.kind === "explanation" || told.kind === "unavailable"
                  ? told.kind
                  : undefined
              }
              className="break-words whitespace-pre-line"
            >
              {told.text}
            </span>
          </p>
        ) : (
          <span />
        )}
        {detours.length ? (
          <div
            data-explore="detours"
            className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1 px-8 pb-3 text-meta text-muted-foreground max-[720px]:hidden"
          >
            <span>{READER_LINE_LABELS.detoursHere(detours.length)}</span>
            {detours.map((detour) => (
              <button
                key={detour.edgeId}
                type="button"
                data-explore="detour"
                data-edge={detour.edgeId}
                onClick={() => enterDetour(detour)}
                className="inline-flex h-[22px] items-center gap-1 rounded-sm px-1.5 font-medium text-foreground outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring motion-safe:transition-colors"
              >
                <ArrowDown
                  aria-hidden="true"
                  className="size-[13px] text-muted-foreground"
                />
                {detourName(detour)}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        <div
          data-slot="reader-line"
          className="relative flex h-14 min-w-0 items-center gap-2 border-t border-border bg-card pr-5 pl-4"
        >
          <WithTooltip
            label={PLAYER_LABELS.flowTip}
            shortcut={PLAYER_LABELS.flowKey}
            side="top"
          >
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-explore="flow"
              aria-controls={mapOpen ? flowId : undefined}
              aria-expanded={mapOpen}
              aria-keyshortcuts="M"
              className={cn("flex-none", mapOpen && "bg-secondary")}
              onClick={() => session.setMap(!mapOpen)}
            >
              <Workflow aria-hidden="true" />
            </Button>
          </WithTooltip>
          {mapOpen ? (
            // Over the bottom of the scene, above this line (target-21); after its button, so
            // Tab reaches it next.
            <div
              id={flowId}
              data-slot="explore-flow"
              role="group"
              aria-label={PLAYER_LABELS.flowTip}
              aria-describedby={`${flowId}-help`}
              // The card's white with a hairline above and one before the line (target-21): the
              // panel covers the line's own hairline, so it draws that one itself.
              className="absolute inset-x-0 bottom-full z-10 h-[310px] border-y border-border bg-card"
            >
              <p id={`${flowId}-help`} className="sr-only">
                {EXPLORE_LABELS.mapHelp}
              </p>
              <StoryMapView
                manifest={manifest}
                routeId={state.route}
                currentScene={state.node}
                scenePicture={picture}
                readStructure={readStructure}
                slot="explore-flow-map"
                navigator
                onOpen={(key) => void session.go(key)}
              />
            </div>
          ) : null}
          {rail ? (
            <ProgressRail
              model={rail}
              onStop={(key) => void session.jump(key)}
            />
          ) : (
            <span className="flex-1" />
          )}
          <StoryPad model={pad} onAction={act} />
        </div>
        <FollowUpAction
          manifest={manifest}
          coverage={session.coverage}
          hideTrigger
          control={followUp}
          {...(saveFollowUp ? { save: saveFollowUp } : {})}
        />
        <p className="sr-only" aria-live="polite" data-explore="live">
          {snapshot.spoken}
        </p>
      </div>
    </TooltipProvider>
  );
}
