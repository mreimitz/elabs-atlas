/**
 * The presenter view (DG-291, DG-364; chrome DG-412, RS-32 v2 target-24 to target-26): what only
 * the presenter sees. No boxed panels, no splitter chrome, no cards: a top bar (the story and its
 * route, the elapsed time, five icons: audience window, waiting screen, find a scene, reader
 * view, end), the scene on the left with its position, build and the pad under it and the story
 * map below (the flow's place until DG-413), and one column on the right, behind one hairline:
 * "Next press" (the frame the next press shows), the scene's detours, and its notes. The hairline
 * and the map's top edge are the two resize edges (DG-439, `presenter-panels.tsx`): drag them or
 * use the arrow keys on them; the sizes start where the stage fills its area and are remembered
 * per viewer. The audience
 * window's state is shown on its icon only (a dot while it is closed). Ten controls besides the
 * map and the detours: the five icons and the pad's five (owner ruling 2026-11-22). There is no
 * follow-up here; the reader's More menu starts one.
 *
 * It holds no navigation state: everything comes from a `PresenterSession` (React-free), and
 * every press calls the session (`move` for the pad and the arrows). Keys: `useStoryKeys` in
 * presenter mode (`present-keys.ts`). With `onClose`, End story is one step: it ends the session
 * and closes the presenter; without it the ended state stays (an ending sheet at phone width).
 * Phone width: a small read-only thumbnail of the stage with the scene's stop number, the pad,
 * the notes, and "Opens on this device only" (no phone remote, owner 2026-11-06).
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Button,
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  ResizablePanel,
  ResizablePanelGroup,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import {
  TriangleAlert,
  ArrowDown,
  BookOpen,
  Monitor,
  MonitorOff,
  Search,
  X,
} from "lucide-react";
import { plainSlideText } from "../../../server/managed/story-slide-name.mjs";
import { mountPresenterPointer } from "./presenter-pointer";
import { PresenterAction } from "./presenter-action";
import {
  NextPressFrame,
  type LivePicture,
  type PreviewAdapterFor,
} from "./presenter-previews";
import { NEXT_PRESS_TEXT, nextPress } from "./next-press";
import type { ScenePicture } from "../explore/opening";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import { DialogShell } from "../../shell/dialog-shell";
import { Dialog } from "@elabs-ai/components-ui";
import { isPlaceholder, type SceneKey } from "../manifest";
import type { StoryDirection } from "../navigation";
import { detourName, padModel, type PadAction } from "../chrome/pad-model";
import { StoryPad } from "../chrome/story-pad";
import { useStoryKeys } from "../chrome/use-story-keys";
import { PRESENT_LABELS as L, routePosition } from "./labels";
import { PRESENT_KEYS, type PresentKeyOp } from "./present-keys";
import type { PresenterSession } from "./presenter-session";
import { shownScene } from "../stage/player-stage";
import { formatClock, paceLabel } from "./timer";
import { PRESENTER_LIMITS } from "./presenter-layout";
import { audienceWindowFeatures } from "./audience-window-features";
import {
  compactStyle,
  PresenterEdge,
  usePresenterLayout,
} from "./presenter-panels";

/**
 * DG-413: the flow's height under the scene and pad (target-24 to target-26). It holds a stop
 * with two detours under the arc of a link, every title whole (`navigatorHeight`). Since DG-439
 * it is the map row's starting height, before the presenter drags its edge (`presenter-layout`).
 */
export const PRESENTER_FLOW_HEIGHT = 290;

export interface PresenterViewProps {
  readonly session: PresenterSession;
  /** The shared studio map in navigation-only mode: the flow's place under the scene. */
  readonly map?: ReactNode;
  readonly previewAdapterFor?: PreviewAdapterFor;
  readonly scenePicture?: ScenePicture;
  /** Draws a diagram or illustration in the browser, as the map's cards (the "Next press" frame). */
  readonly livePicture?: LivePicture;
  /** The audience window's address (same origin); opened with `noopener`. */
  readonly audienceUrl?: string;
  /** Draws a scene's notes; the hosted page passes the safe Markdown renderer. Plain text otherwise. */
  renderNotes?(markdown: string): ReactNode;
  /** End story / End rehearsal: the session has just ended (the audience shows its ending). */
  onEnd?(): void;
  /**
   * Given, End story is one step: it ends the session, then calls this (the hosted page returns
   * to the story page). Should the host stay mounted, the ended state still offers Close (at
   * phone width in an ending sheet).
   */
  onClose?(): void;
  /** DG-364: Reader view, the other layout of the player, at this scene. */
  onReader?(): void;
  /**
   * DG-229: the scene's comments, read-only, drawn under its notes (the hosted page passes its
   * colleagues' open threads). Never sent to the audience window.
   */
  sceneComments?(sceneId: string): ReactNode;
}

const AUDIENCE_TARGET = "atlas-story-audience";

/** Below Tailwind's `sm` (40rem): the phone layout, where the stage is a read-only thumbnail. */
const PHONE_QUERY = "(max-width: 39.99rem)";
const phoneQuery = () =>
  typeof window.matchMedia === "function"
    ? window.matchMedia(PHONE_QUERY)
    : null;
const subscribePhone = (change: () => void) => {
  const query = phoneQuery();
  query?.addEventListener("change", change);
  return () => query?.removeEventListener("change", change);
};
const isPhone = () => phoneQuery()?.matches ?? false;

/**
 * The pad's controls under the names the presenter's controls had before DG-412 (Continue, Back,
 * Return), so the session walks and hosts that press them keep one name for one action. The pad
 * renders them with its buttons, so they are there on the first render.
 */
const PAD_CONTROL = {
  next: { "data-present-control": "continue" },
  back: { "data-present-control": "back" },
  up: { "data-present-control": "return" },
} as const;

/** A top-bar control's key as the tooltip shows it: the key that really runs it (`present-keys.ts`). */
const keyOf = (op: PresentKeyOp): string =>
  PRESENT_KEYS.find((row) => row.op === op)?.name ?? "";

export function PresenterView({
  session,
  map,
  previewAdapterFor,
  scenePicture,
  livePicture,
  audienceUrl,
  renderNotes,
  onEnd,
  onClose,
  onReader,
  sceneComments,
}: PresenterViewProps) {
  const snap = useSyncExternalStore(session.subscribe, session.snapshot);
  const nav = session.nav();
  const { state } = snap;
  const stageBox = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const padBox = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLButtonElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [, tick] = useState(0);

  useEffect(() => {
    stageBox.current?.append(session.stage);
    return mountPresenterPointer(session);
  }, [session]);

  useEffect(() => {
    const handle = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(handle);
  }, []);

  const scene = nav.manifest.scenes.find((s) => s.id === state.node);
  const notes = scene && !isPlaceholder(scene) ? (scene.notes ?? "") : "";
  const unfinished = scene && !isPlaceholder(scene) ? scene.unfinished : "";
  const route = nav.manifest.routes.find((r) => r.id === state.route);
  const position = routePosition(nav, state);
  const directions = nav.directions(state);
  const inDetour = directions.detour >= 0;
  const detours =
    !inDetour && directions.anchor === state.node ? directions.detours : [];
  const pad = padModel(nav, state);
  const coming = nextPress(nav, state);
  const pace = paceLabel(session.pace());
  const frozen = snap.ended || snap.unavailable || snap.displaced;
  const title = plainSlideText(nav.title(state.node));
  const beats = nav.beatsOf(state.node);

  // The phone thumbnail's badge and the detour line: the scene's stop on its route (a section's
  // scenes carry their section's stop); on a detour the route index still points at the origin.
  const routeStops = route?.stops ?? [];
  const stopKey =
    state.routeIndex !== null ? routeStops[state.routeIndex] : undefined;
  const onStop =
    stopKey !== undefined &&
    (stopKey === state.node || state.node.startsWith(`${stopKey}/`));
  const stopNumber =
    onStop && state.routeIndex !== null ? state.routeIndex + 1 : null;
  const originNumber =
    state.routeIndex !== null && stopKey !== undefined
      ? state.routeIndex + 1
      : null;

  const press = (direction: StoryDirection) => {
    void session.move(direction);
  };

  // The ended state with somewhere to go: the end control becomes Close.
  const closes = snap.ended && Boolean(onClose);
  const end = () => {
    if (closes) {
      onClose?.();
      return;
    }
    // One step: the session ends (the audience shows its ending), then, given somewhere to go,
    // the presenter closes to where the person came from. Without `onClose` it stays ended.
    session.end();
    onEnd?.();
    onClose?.();
  };

  // A press while a move runs is the session's to queue, as the keys' are.
  const onPad = (action: PadAction) => {
    if (frozen) return;
    if (action.kind === "finish") end();
    else press(action.direction);
  };

  useStoryKeys({
    mode: "presenter",
    enabled: !searchOpen && !frozen,
    context: () => {
      // The story map owns `M` and `Esc` while it has the focus; its arrows move the story (DG-413).
      const active = document.activeElement;
      if (active?.closest('[data-slot="present-story-map"]'))
        return { mapOpen: true };
      const adapter = session
        .runtime()
        .adapterOf(session.snapshot().state.node);
      return {
        stageKeysLocal: Boolean(
          adapter?.capabilities.native || adapter?.capabilities.frame,
        ),
      };
    },
    onDirection: press,
    onOther: (op) => {
      switch (op) {
        case "blank":
          if (!session.rehearse) session.toggleBlank();
          return;
        case "notes":
          notesRef.current?.focus();
          return;
        case "search":
          setSearchOpen(true);
          return;
        case "leave-frame":
          padBox.current
            ?.querySelector<HTMLElement>('[data-pad="next"]')
            ?.focus();
          return;
        default:
          return false;
      }
    },
  });

  const phone = useSyncExternalStore(subscribePhone, isPhone, () => false);
  const layout = usePresenterLayout({
    phone,
    mapHeight: PRESENTER_FLOW_HEIGHT,
  });
  const compact = compactStyle(phone);

  // The stop number (not the title) keeps the status short; the title is the description.
  const audienceScene = snap.audience.sceneId;
  const audienceStop = audienceScene
    ? routeStops.indexOf(audienceScene) + 1 || null
    : null;
  const status = snap.rehearse
    ? L.rehearsing
    : snap.audience.open
      ? L.audienceOpen(audienceStop)
      : L.noAudience;

  const openAudience = () => {
    if (audienceUrl)
      window.open(
        audienceUrl,
        `${AUDIENCE_TARGET}-${session.sessionId}`,
        audienceWindowFeatures(window.screen),
      );
  };

  // Ended: the story controls go, so a focus that was on one of them (Next on the last stop)
  // moves to the end control instead of dropping to the page.
  useEffect(() => {
    if (!snap.ended) return;
    const active = document.activeElement;
    if (active === null || active === document.body) endRef.current?.focus();
  }, [snap.ended]);

  if (snap.unavailable)
    return (
      <div
        data-slot="presenter-view"
        data-state="unavailable"
        className="grid h-dvh place-items-center bg-background p-6 text-foreground"
      >
        <p role="alert" className="text-title font-semibold">
          {L.storyUnavailable}
        </p>
      </div>
    );

  const storyTitle = plainSlideText(nav.manifest.title);
  const routeTitle = route ? plainSlideText(route.title) : "";
  const where = inDetour
    ? L.detourFrom(originNumber)
    : position.section
      ? `${position.scene} · ${position.section}`
      : position.scene;
  const build =
    beats > 1 ? L.buildOf(Math.min(state.beat + 1, beats), beats) : null;
  const comingScene =
    coming.kind === "frame"
      ? nav.manifest.scenes.find((s) => s.id === coming.scene)
      : undefined;

  return (
    <TooltipProvider>
      <div
        data-slot="presenter-view"
        data-rehearse={snap.rehearse ? "" : undefined}
        data-scene={state.node}
        data-beat={state.beat}
        role="region"
        aria-label={L.presenterRegion}
        className="flex h-dvh min-h-0 flex-col bg-background text-foreground"
      >
        <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-card px-4 py-1.5 sm:flex-nowrap sm:py-0">
          <h1
            className="min-w-0 max-w-full basis-full truncate text-body font-semibold sm:max-w-[24rem] sm:basis-auto"
            title={storyTitle}
          >
            {storyTitle}
          </h1>
          {routeTitle ? (
            <span
              data-slot="present-route"
              className="min-w-0 truncate text-caption text-muted-foreground max-sm:hidden"
              title={routeTitle}
            >
              {routeTitle}
            </span>
          ) : null}
          <span className="flex-1" aria-hidden="true" />
          <span
            data-slot="present-timer"
            className="me-3 flex shrink-0 items-baseline gap-1.5 whitespace-nowrap"
            aria-label={`${L.elapsed} ${formatClock(session.elapsed())}${pace ? `, ${pace}` : ""}`}
          >
            <span className="text-[20px] leading-6 font-semibold tabular-nums">
              {formatClock(session.elapsed())}
            </span>
            <span className="text-caption text-muted-foreground">
              {L.elapsedWord}
              {pace ? <span data-slot="present-pace"> · {pace}</span> : null}
            </span>
          </span>
          {/* The audience window's state for assistive technology; seen as the icon's dot. */}
          <span
            data-slot="present-audience-status"
            role="status"
            className="sr-only"
          >
            {status}
          </span>
          {snap.rehearse || snap.ended ? null : (
            <>
              <PresenterAction
                icon={Monitor}
                label={L.openAudience}
                tip={snap.audience.open ? status : L.audienceClosed}
                dot={!snap.audience.open}
                data-present-control="open-audience"
                aria-description={`${status}. ${L.thisDeviceOnly}`}
                className="max-sm:hidden"
                disabled={frozen}
                onClick={openAudience}
              />
              <PresenterAction
                icon={MonitorOff}
                label={snap.blank ? L.unblank : L.blank}
                shortcut={keyOf("blank")}
                data-present-control="blank"
                aria-pressed={snap.blank}
                aria-keyshortcuts={keyOf("blank")}
                disabled={frozen}
                onClick={() => session.toggleBlank()}
              />
            </>
          )}
          {snap.ended ? null : (
            <PresenterAction
              icon={Search}
              label={L.search}
              shortcut={keyOf("search")}
              data-present-control="search"
              aria-keyshortcuts={keyOf("search")}
              className="max-sm:hidden"
              disabled={frozen}
              onClick={() => setSearchOpen(true)}
            />
          )}
          {onReader && !snap.ended ? (
            <PresenterAction
              icon={BookOpen}
              label={L.readerView}
              data-present-control="reader"
              onClick={onReader}
            />
          ) : null}
          <div
            data-slot="present-ending"
            data-ended={closes ? "" : undefined}
            role={closes ? "group" : undefined}
            aria-labelledby={closes ? "present-ending-heading" : undefined}
            className={cn(
              "flex min-w-0 items-center gap-2",
              closes &&
                "max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-40 max-sm:justify-end max-sm:gap-3 max-sm:rounded-t-lg max-sm:border-t max-sm:border-border max-sm:bg-background max-sm:p-4 max-sm:shadow-lg",
            )}
          >
            {closes ? (
              <p
                id="present-ending-heading"
                className="mr-auto text-body font-semibold sm:sr-only"
              >
                {L.endedTitle}
              </p>
            ) : null}
            <PresenterAction
              ref={endRef}
              icon={X}
              label={closes ? L.close : snap.rehearse ? L.endRehearsal : L.end}
              data-present-control="end"
              data-ended={closes ? "" : undefined}
              onClick={end}
            />
          </div>
        </header>
        {snap.displaced || snap.notice ? (
          <div
            role="status"
            data-slot="present-notice"
            className="shrink-0 border-b border-border px-4 py-1.5 text-caption"
          >
            {snap.displaced ? L.displaced : snap.notice}
          </div>
        ) : null}
        <main
          ref={layout.main}
          className={cn(
            "flex min-h-0 flex-1 flex-col overflow-auto sm:overflow-hidden",
            closes && "max-sm:pb-28",
          )}
        >
          <ResizablePanelGroup
            ref={layout.columns}
            direction="horizontal"
            data-present-split="columns"
            className="min-h-0 min-w-0 flex-1"
            style={compact}
            onLayout={layout.remember}
          >
            <ResizablePanel
              id="present-scene-column"
              order={1}
              data-present-panel="scene"
              defaultSize={layout.initial.columns[0]}
              minSize={PRESENTER_LIMITS.scene.min}
              maxSize={PRESENTER_LIMITS.scene.max}
              className="min-h-0 min-w-0"
              style={compact}
            >
              <section
                ref={layout.sceneColumn}
                aria-label={title}
                data-slot="present-scene-column"
                className="flex min-h-0 min-w-0 flex-col sm:h-full max-sm:px-4 max-sm:pt-4"
              >
                <ResizablePanelGroup
                  ref={layout.rows}
                  direction="vertical"
                  data-present-split="rows"
                  className="min-h-0 min-w-0"
                  style={compact}
                  onLayout={layout.remember}
                >
                  <ResizablePanel
                    id="present-scene"
                    order={1}
                    data-present-panel="current"
                    defaultSize={layout.initial.rows[0]}
                    minSize={100 - PRESENTER_LIMITS.map.max}
                    maxSize={100 - PRESENTER_LIMITS.map.min}
                    className="min-h-0 min-w-0"
                    style={compact}
                  >
                    <div
                      data-slot="present-scene-area"
                      className="min-w-0 sm:h-full sm:px-6 sm:pt-5 sm:[container-type:size]"
                    >
                      <div
                        data-slot="present-scene-head"
                        className="flex min-w-0 flex-col sm:w-[min(100cqw,calc((100cqh_-_52px)*16/9))] max-sm:grid max-sm:grid-cols-[10rem_minmax(0,1fr)] max-sm:items-start max-sm:gap-3"
                      >
                        <div
                          data-slot="present-stage-frame"
                          className="relative min-w-0 sm:aspect-video sm:w-full max-sm:h-[90px] max-sm:w-40"
                        >
                          <div
                            ref={stageBox}
                            data-slot="present-stage"
                            inert={phone || snap.blank || undefined}
                            aria-hidden={phone || undefined}
                            className="overflow-hidden rounded-md border border-border bg-background sm:absolute sm:inset-0 max-sm:pointer-events-none max-sm:absolute max-sm:top-0 max-sm:left-0 max-sm:aspect-video max-sm:h-[360px] max-sm:w-[640px] max-sm:origin-top-left max-sm:scale-25 max-sm:rounded-none max-sm:border-0"
                          />
                          {snap.blank ? (
                            <div
                              data-slot="present-waiting-overlay"
                              role="status"
                              className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-md bg-background/85 p-3 text-center sm:p-8"
                            >
                              <div className="max-w-md">
                                <MonitorOff
                                  aria-hidden="true"
                                  className="mx-auto mb-2 size-6 text-muted-foreground max-sm:hidden"
                                />
                                <p className="text-caption font-semibold text-foreground sm:text-title">
                                  {snap.audience.open
                                    ? L.audienceBlank
                                    : L.waitingWithoutAudience}
                                </p>
                                <p className="mt-2 text-body text-muted-foreground max-sm:hidden">
                                  {L.waitingHint}
                                </p>
                              </div>
                            </div>
                          ) : null}
                          {stopNumber !== null ? (
                            <span
                              data-slot="present-stop-number"
                              className="absolute top-1.5 left-1.5 z-10 grid h-5 min-w-5 place-items-center rounded-sm bg-foreground px-1 text-caption font-semibold text-background tabular-nums sm:hidden"
                            >
                              {stopNumber}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex min-w-0 items-center gap-3 sm:h-13 max-sm:flex-col max-sm:items-start max-sm:gap-2">
                          <p
                            data-slot="present-position"
                            className="min-w-0 flex-1 text-caption text-muted-foreground sm:truncate max-sm:line-clamp-3 max-sm:break-words"
                          >
                            <b className="font-semibold text-foreground">
                              {where}
                            </b>
                            {build ? <span> · {build}</span> : null}
                            <span> · </span>
                            <span data-slot="present-scene-title" title={title}>
                              {title}
                            </span>
                          </p>
                          {snap.ended ? null : (
                            <div
                              ref={padBox}
                              data-slot="present-pad"
                              inert={snap.displaced || undefined}
                            >
                              <StoryPad
                                model={pad}
                                onAction={onPad}
                                controlData={PAD_CONTROL}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </ResizablePanel>
                  <PresenterEdge name="rows" edgeProps={layout.edgeProps} />
                  <ResizablePanel
                    id="present-map"
                    order={2}
                    data-present-panel="map"
                    defaultSize={layout.initial.rows[1]}
                    minSize={PRESENTER_LIMITS.map.min}
                    maxSize={PRESENTER_LIMITS.map.max}
                    className="min-h-0 min-w-0 sm:px-6"
                    style={compact}
                  >
                    <div
                      data-slot="present-map-panel"
                      // No panel, no box: the flow's frames sit on the page under the scene (target-24).
                      className="h-full min-h-0 max-sm:hidden"
                    >
                      {map}
                    </div>
                  </ResizablePanel>
                </ResizablePanelGroup>
                <p
                  data-slot="present-device"
                  className="text-caption text-muted-foreground sm:hidden"
                >
                  {L.thisDeviceOnly}
                </p>
              </section>
            </ResizablePanel>
            <PresenterEdge name="columns" edgeProps={layout.edgeProps} />
            <ResizablePanel
              id="present-side"
              order={2}
              data-present-panel="side"
              defaultSize={layout.initial.columns[1]}
              minSize={100 - PRESENTER_LIMITS.scene.max}
              maxSize={100 - PRESENTER_LIMITS.scene.min}
              className="min-h-0 min-w-0"
              style={compact}
            >
              <aside
                data-slot="present-side"
                className="flex min-h-0 min-w-0 flex-col bg-card sm:h-full max-sm:mt-4 max-sm:border-t max-sm:border-border"
              >
                {snap.ended ? (
                  <div
                    data-slot="present-ended"
                    aria-hidden={closes ? true : undefined}
                    className={cn("px-6 py-5", closes && "max-sm:hidden")}
                  >
                    <p
                      data-slot="present-next"
                      className="truncate text-body font-semibold"
                    >
                      {L.endedTitle}
                    </p>
                    <p
                      data-slot="present-ended-title"
                      className="text-body break-words text-muted-foreground"
                    >
                      {storyTitle}
                    </p>
                  </div>
                ) : (
                  <section
                    aria-labelledby="present-next-press-heading"
                    data-slot="present-next-press"
                    className="flex shrink-0 flex-col gap-2.5 px-6 py-5"
                  >
                    <h2
                      id="present-next-press-heading"
                      className="text-meta font-medium text-muted-foreground"
                    >
                      {NEXT_PRESS_TEXT.label}
                    </h2>
                    {coming.kind === "frame" ? (
                      <div className="max-sm:hidden">
                        <NextPressFrame
                          scene={comingScene}
                          beat={coming.beat}
                          adapterFor={previewAdapterFor}
                          picture={scenePicture}
                          livePicture={livePicture}
                        />
                      </div>
                    ) : null}
                    <p
                      data-slot="present-next"
                      className="truncate text-body font-semibold"
                      title={plainSlideText(coming.caption)}
                    >
                      {plainSlideText(coming.caption)}
                    </p>
                    {detours.length ? (
                      <div
                        data-slot="present-explore"
                        className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-meta max-sm:hidden"
                      >
                        <span className="me-1 text-muted-foreground">
                          {L.explore}
                        </span>
                        {detours.map((detour) => {
                          const minutes =
                            session.detourMinutes?.[detour.edgeId];
                          const name = plainSlideText(
                            detour.unavailable
                              ? "Unavailable"
                              : detourName(detour),
                          );
                          return (
                            <Button
                              key={detour.edgeId}
                              type="button"
                              variant="ghost"
                              size="sm"
                              data-present-control="explore"
                              data-edge={detour.edgeId}
                              title={`${name} · ${minutes ? `${L.minutes(minutes)} · ` : ""}${L.returnsHere}`}
                              disabled={frozen || snap.busy}
                              onClick={() =>
                                void session.explore(detour.edgeId)
                              }
                              className="h-[22px] gap-1 px-1.5 text-meta font-medium text-foreground hover:bg-secondary"
                            >
                              <ArrowDown
                                aria-hidden="true"
                                className="size-[13px] text-muted-foreground"
                              />
                              {name}
                            </Button>
                          );
                        })}
                      </div>
                    ) : null}
                  </section>
                )}
                <section
                  aria-labelledby="present-notes-heading"
                  className="flex min-h-40 flex-1 flex-col gap-2 border-t border-border px-6 pt-4 pb-6 max-sm:min-h-64"
                >
                  <h2
                    id="present-notes-heading"
                    className="text-meta font-medium text-muted-foreground"
                  >
                    {L.notes}
                  </h2>
                  {unfinished ? (
                    <div
                      data-slot="present-unfinished"
                      role="note"
                      className="flex shrink-0 gap-2 text-body"
                    >
                      <TriangleAlert
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-warning-text"
                      />
                      <div>
                        <p className="font-semibold">{L.unfinishedTitle}</p>
                        <p>{unfinished}</p>
                        <p className="text-muted-foreground">
                          {L.unfinishedWhy}
                        </p>
                      </div>
                    </div>
                  ) : null}
                  <div
                    ref={notesRef}
                    tabIndex={-1}
                    data-slot="present-notes"
                    aria-keyshortcuts="N"
                    className="min-h-0 max-w-[46ch] flex-1 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {notes.trim() ? (
                      <div className="text-[18px] leading-7">
                        {renderNotes ? (
                          renderNotes(notes)
                        ) : (
                          <p className="break-words whitespace-pre-wrap">
                            {notes}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-body text-muted-foreground">
                        {L.noNotes}
                      </p>
                    )}
                    {scene && sceneComments ? sceneComments(scene.id) : null}
                  </div>
                </section>
              </aside>
            </ResizablePanel>
          </ResizablePanelGroup>
        </main>
        <SceneSearch
          open={searchOpen}
          waiting={snap.blank}
          session={session}
          onOpenChange={setSearchOpen}
          onClosed={() =>
            shownScene(session.stage)?.focus({ preventScroll: true })
          }
        />
      </div>
    </TooltipProvider>
  );
}

function SceneSearch({
  open,
  waiting,
  session,
  onOpenChange,
  onClosed,
}: {
  open: boolean;
  waiting: boolean;
  session: PresenterSession;
  onOpenChange(open: boolean): void;
  onClosed(): void;
}) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<SceneKey | null>(null);
  const nav = session.nav();
  const scenes = useMemo(
    () =>
      nav.manifest.scenes
        .filter((s) => !isPlaceholder(s))
        .map((s) => ({ key: s.id, title: plainSlideText(nav.title(s.id)) })),
    [nav],
  );
  const q = query.trim().toLowerCase();
  const matches = q
    ? scenes.filter((s) => s.title.toLowerCase().includes(q))
    : scenes;
  useEffect(() => {
    if (!open) {
      setQuery("");
      setChosen(null);
    }
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogShell
        size="md"
        data-slot="present-search"
        title={L.searchTitle}
        description={waiting ? L.searchWaitingDescription : L.searchDescription}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
        primary={{
          label: session.rehearse
            ? L.showHere
            : waiting
              ? L.prepareSlide
              : L.showToAudience,
          disabled: !chosen,
          slot: "present-show",
          onClick: () => {
            if (!chosen) return;
            void session.show(chosen);
            onOpenChange(false);
          },
        }}
      >
        <div className="flex flex-col gap-3">
          <Command
            shouldFilter={false}
            value={chosen ?? ""}
            onValueChange={(value) => setChosen(value as SceneKey)}
            label={L.searchTitle}
          >
            <CommandInput
              aria-label={L.searchField}
              placeholder={L.searchField}
              value={query}
              onValueChange={setQuery}
            />
            <CommandList className="max-h-72">
              <CommandEmpty>{L.searchEmpty}</CommandEmpty>
              {matches.map((s) => (
                <CommandItem
                  className="px-2 py-2"
                  key={s.key}
                  value={s.key}
                  data-scene-choice={s.key}
                  title={s.title}
                  onSelect={() => setChosen(s.key)}
                >
                  <span className="min-w-0 truncate">{s.title}</span>
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </div>
      </DialogShell>
    </Dialog>
  );
}
