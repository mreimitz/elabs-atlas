import { mountPresenterPointer } from "./presenter-pointer";
/**
 * The presenter view (DG-291 scope 1): what only the presenter sees. The reduced stage (inline
 * and larger in Rehearse), the notes of the scene (S15), the next action, where the route
 * stands, the timer and pace, the Explore list with each detour's length and "returns here",
 * Return with the origin's title, the audience status, the waiting screen toggle, a scene search that commits only
 * through "Show to audience", and End story. With `onClose`, End story is one step: it ends the
 * session and closes the presenter. Without it, the ended state stays (an ending sheet at phone width).
 *
 * It holds no navigation state: everything comes from a `PresenterSession` (React-free), and
 * every press calls the session. Keys: `present-keys.ts`. Phone width: notes, the next action
 * and Continue, Back and Return only, with "Opens on this device only" (no phone remote in the
 * first release, owner 2026-11-06), above them a small read-only thumbnail of the stage with
 * the scene's stop number.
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
  Alert,
  AlertDescription,
  AlertTitle,
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  Kbd,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import {
  TriangleAlert,
  ArrowLeft,
  ArrowRight,
  CornerUpLeft,
  CornerDownRight,
  Route,
  MapPin,
  MonitorUp,
  MonitorOff,
  MonitorPlay,
  Search,
  Square,
  X,
  LogOut,
  BookOpen,
} from "lucide-react";
import { plainSlideText } from "../../../server/managed/story-slide-name.mjs";
import { PresenterAction } from "./presenter-action";
import { PresenterSplit } from "./presenter-split";
import { presenterNeighbours } from "./presenter-neighbours";
import { PresenterPreview, type PreviewAdapterFor } from "./presenter-previews";
import type { ScenePicture } from "../explore/opening";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import { DialogShell } from "../../shell/dialog-shell";
import { Dialog } from "@elabs-ai/components-ui";
import { isPlaceholder, type SceneKey } from "../manifest";
import type { Operation, OperationId } from "../navigation";
import { ariaKeysFor, keyNamesFor } from "../chrome/story-keys";
import {
  nextActionLabel,
  PRESENT_LABELS as L,
  routePosition,
  upcoming,
} from "./labels";
import { presentKeyOperation } from "./present-keys";
import type { PresenterSession } from "./presenter-session";
import { shownScene } from "../stage/player-stage";
import { formatClock, paceLabel } from "./timer";
import {
  FollowUpAction,
  type SaveFollowUp,
} from "../follow-up/follow-up-action";

export interface PresenterViewProps {
  readonly session: PresenterSession;
  /** The shared studio map in navigation-only mode. */
  readonly map?: ReactNode;
  readonly previewAdapterFor?: PreviewAdapterFor;
  readonly scenePicture?: ScenePicture;
  /** The audience window's address (same origin); opened with `noopener`. */
  readonly audienceUrl?: string;
  /** Draws a scene's notes; the hosted page passes the safe Markdown renderer. Plain text otherwise. */
  renderNotes?(markdown: string): ReactNode;
  /** End story / End rehearsal: the session has just ended (the audience shows its ending). */
  onEnd?(): void;
  /**
   * Given, End story is one step: it ends the session, then calls this (the hosted page returns
   * to the story page). Should the host stay mounted, the ended state still offers Close (and at
   * phone width an ending sheet holds Review follow-up and Close).
   */
  onClose?(): void;
  /** DG-296: replaces the hosted save of "Review follow-up" (tests and harnesses). */
  readonly saveFollowUp?: SaveFollowUp;
  /** DG-364: Reader view, the other layout of the player, at this scene. */
  onReader?(): void;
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

const KEY_OF: Partial<Record<OperationId, Parameters<typeof keyNamesFor>[0]>> =
  {
    continue: "continue",
    back: "back",
    return: "return",
  };

export function PresenterView({
  session,
  map,
  previewAdapterFor,
  scenePicture,
  audienceUrl,
  renderNotes,
  onEnd,
  onClose,
  saveFollowUp,
  onReader,
}: PresenterViewProps) {
  const snap = useSyncExternalStore(session.subscribe, session.snapshot);
  const nav = session.nav();
  const { state } = snap;
  const stageBox = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const exploreRef = useRef<HTMLUListElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);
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

  const operations = nav.available(state);
  const find = (op: OperationId) => operations.find((o) => o.op === op);
  const exploreOp = find("explore");
  const choices = exploreOp?.choices ?? [];
  const scene = nav.manifest.scenes.find((s) => s.id === state.node);
  const notes = scene && !isPlaceholder(scene) ? (scene.notes ?? "") : "";
  const unfinished = scene && !isPlaceholder(scene) ? scene.unfinished : "";
  const position = routePosition(nav, state);
  const pace = paceLabel(session.pace());
  const next = plainSlideText(nextActionLabel(nav, state));
  const neighbours = presenterNeighbours(nav, state);
  const coming = upcoming(nav, state, neighbours.next);
  const frozen = snap.ended || snap.unavailable || snap.displaced;

  const run = (operation: Operation) => {
    void session.run(operation);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        searchOpen ||
        frozen ||
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest(
            '[data-slot="present-story-map"], [data-present-resize]',
          ))
      )
        return;
      const adapter = session
        .runtime()
        .adapterOf(session.snapshot().state.node);
      const op = presentKeyOperation(event, {
        stageKeysLocal: Boolean(
          adapter?.capabilities.native || adapter?.capabilities.frame,
        ),
      });
      if (!op) return;
      event.preventDefault();
      switch (op) {
        case "continue":
          void session.continue();
          break;
        case "back":
          void session.back();
          break;
        case "return":
          void session.return();
          break;
        case "explore": {
          const list = session
            .nav()
            .available(session.snapshot().state)
            .find((o) => o.op === "explore");
          if ((list?.choices?.length ?? 0) > 1)
            exploreRef.current?.querySelector("button")?.focus();
          else void session.explore();
          break;
        }
        case "blank":
          if (!session.rehearse) session.toggleBlank();
          break;
        case "notes":
          notesRef.current?.focus();
          break;
        case "search":
          setSearchOpen(true);
          break;
        case "leave-frame":
          continueRef.current?.focus();
          break;
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [session, searchOpen, frozen]);

  const phone = useSyncExternalStore(subscribePhone, isPhone, () => false);
  // The phone thumbnail's badge: the scene's stop on its route (a section's scenes carry their
  // section's stop); none on a detour, where the route index still points at the origin.
  const routeStops =
    nav.manifest.routes.find((r) => r.id === state.route)?.stops ?? [];
  const stopKey =
    state.routeIndex !== null ? routeStops[state.routeIndex] : undefined;
  const stopNumber =
    stopKey !== undefined &&
    state.routeIndex !== null &&
    (stopKey === state.node || state.node.startsWith(`${stopKey}/`))
      ? state.routeIndex + 1
      : null;

  // The stop number (not the title) keeps the story title readable; the title is the tooltip.
  const audienceScene = snap.audience.sceneId;
  const audienceStops =
    nav.manifest.routes.find((r) => r.id === state.route)?.stops ?? [];
  const audienceStop = audienceScene
    ? audienceStops.indexOf(audienceScene) + 1 || null
    : null;
  const status = snap.rehearse
    ? L.rehearsing
    : snap.audience.open
      ? L.audienceOpen(audienceStop)
      : L.noAudience;
  const statusTitle =
    !snap.rehearse && snap.audience.open && audienceScene
      ? nav.title(audienceScene)
      : undefined;

  const openAudience = () => {
    if (audienceUrl)
      window.open(
        audienceUrl,
        `${AUDIENCE_TARGET}-${session.sessionId}`,
        "noopener",
      );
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

  // Ended: the story controls go, so a focus that was on one of them (Continue on the last
  // stop) moves to the end control instead of dropping to the page.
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

  const navButton = (op: OperationId, primary = false, label?: string) => {
    const operation = find(op);
    if (!operation && op !== "back" && op !== "continue") return null;
    const keyOp = KEY_OF[op];
    const name = plainSlideText(
      label ?? operation?.label ?? (op === "back" ? "Back" : L.endedTitle),
    );
    return (
      <PresenterAction
        key={op}
        ref={op === "continue" ? continueRef : undefined}
        label={name}
        icon={
          op === "back"
            ? ArrowLeft
            : op === "return"
              ? CornerUpLeft
              : ArrowRight
        }
        shortcut={keyOp ? keyNamesFor(keyOp).join(" / ") : undefined}
        variant={primary ? "default" : "secondary"}
        data-present-control={op}
        aria-keyshortcuts={
          op === "continue"
            ? `${ariaKeysFor("continue")} PageDown`
            : op === "back"
              ? `${ariaKeysFor("back")} PageUp`
              : keyOp
                ? ariaKeysFor(keyOp)
                : undefined
        }
        disabled={!operation || frozen || snap.busy}
        onClick={() => operation && run(operation)}
      />
    );
  };
  return (
    <TooltipProvider>
      <div
        data-slot="presenter-view"
        data-rehearse={snap.rehearse ? "" : undefined}
        data-scene={state.node}
        data-beat={state.beat}
        role="region"
        aria-label={L.presenterRegion}
        className="flex h-dvh min-h-0 flex-col bg-muted text-foreground"
      >
        <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-background px-4 py-2">
          <h1
            className="min-w-0 max-w-full basis-full truncate text-body font-semibold sm:flex-1 sm:basis-auto sm:max-w-[24rem]"
            title={plainSlideText(nav.manifest.title)}
          >
            {plainSlideText(nav.manifest.title)}
          </h1>
          <span
            data-slot="present-audience-status"
            title={statusTitle ? plainSlideText(statusTitle) : undefined}
            className="truncate text-caption text-muted-foreground max-sm:hidden"
          >
            {status}
          </span>
          <span
            data-slot="present-timer"
            className="text-caption tabular-nums text-muted-foreground"
            aria-label={`${L.elapsed} ${formatClock(session.elapsed())}${pace ? `, ${pace}` : ""}`}
          >
            {formatClock(session.elapsed())}
            {pace ? <span data-slot="present-pace"> · {pace}</span> : null}
          </span>
          <div className="ml-auto flex items-center gap-2">
            {snap.rehearse || snap.ended ? null : (
              <>
                <PresenterAction
                  icon={MonitorUp}
                  labelled
                  label={L.openAudience}
                  data-present-control="open-audience"
                  aria-description={L.thisDeviceOnly}
                  className="max-sm:hidden"
                  disabled={frozen}
                  onClick={openAudience}
                />
                <PresenterAction
                  icon={snap.blank ? MonitorPlay : MonitorOff}
                  labelled
                  label={snap.blank ? L.unblank : L.blank}
                  shortcut="B"
                  data-present-control="blank"
                  aria-pressed={snap.blank}
                  aria-keyshortcuts="B"
                  variant={snap.blank ? "destructive" : "outline"}
                  disabled={frozen}
                  onClick={() => session.toggleBlank()}
                />
              </>
            )}
            {onReader && !snap.ended ? (
              <PresenterAction
                icon={BookOpen}
                labelled
                label={L.readerView}
                data-present-control="reader"
                onClick={onReader}
              />
            ) : null}
            {snap.ended ? null : (
              <PresenterAction
                icon={Search}
                labelled
                label={L.search}
                shortcut="S"
                data-present-control="search"
                aria-keyshortcuts="S"
                className="max-sm:hidden"
                disabled={frozen}
                onClick={() => setSearchOpen(true)}
              />
            )}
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
              <FollowUpAction
                manifest={nav.manifest}
                coverage={session.coverage}
                iconOnly
                {...(saveFollowUp ? { save: saveFollowUp } : {})}
              />
              <PresenterAction
                ref={endRef}
                labelled
                icon={closes ? X : Square}
                label={
                  closes ? L.close : snap.rehearse ? L.endRehearsal : L.end
                }
                variant={closes ? "default" : "outline"}
                data-present-control="end"
                data-ended={closes ? "" : undefined}
                onClick={end}
              />
            </div>
          </div>
        </header>
        {snap.displaced || snap.blank || snap.notice ? (
          <div
            role="status"
            data-slot="present-notice"
            className="shrink-0 border-b border-border bg-background px-4 py-1.5 text-caption"
          >
            {snap.displaced
              ? L.displaced
              : snap.blank
                ? snap.audience.open
                  ? L.audienceBlank
                  : L.waitingWithoutAudience
                : snap.notice}
          </div>
        ) : null}
        <main
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4 sm:overflow-hidden",
            closes && "max-sm:pb-28",
          )}
        >
          <PresenterSplit
            name="columns"
            phone={phone}
            start={
              <section
                aria-label={plainSlideText(nav.title(state.node))}
                className="flex min-h-0 min-w-0 flex-col gap-3 sm:h-full"
              >
                <PresenterSplit
                  name="current-map"
                  phone={phone}
                  start={
                    <div
                      data-slot="present-scene-head"
                      className="flex min-h-0 min-w-0 flex-col gap-2 sm:h-full max-sm:grid max-sm:grid-cols-[10rem_minmax(0,1fr)] max-sm:items-center max-sm:pb-12"
                    >
                      <div
                        data-slot="present-stage-frame"
                        className="relative min-h-0 min-w-0 flex-1 sm:[container-type:size] max-sm:h-[90px] max-sm:w-40 max-sm:flex-none"
                      >
                        <div
                          ref={stageBox}
                          data-slot="present-stage"
                          inert={phone || snap.blank || undefined}
                          aria-hidden={phone || undefined}
                          className="overflow-hidden rounded-md border border-border bg-background sm:absolute sm:top-1/2 sm:left-1/2 sm:aspect-video sm:w-[min(100cqw,100cqh*16/9)] sm:-translate-x-1/2 sm:-translate-y-1/2 max-sm:pointer-events-none max-sm:absolute max-sm:top-0 max-sm:left-0 max-sm:aspect-video max-sm:h-[360px] max-sm:w-[640px] max-sm:origin-top-left max-sm:scale-25 max-sm:rounded-none max-sm:border-0"
                        />
                        {snap.blank ? (
                          <div
                            data-slot="present-waiting-overlay"
                            role="status"
                            className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-md bg-background/55 p-3 sm:p-8"
                          >
                            <div className="max-w-md rounded-lg border border-destructive/40 bg-background/95 p-2 text-center shadow-lg sm:p-5">
                              <MonitorOff
                                aria-hidden="true"
                                className="mx-auto mb-2 size-6 text-destructive max-sm:hidden"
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
                        {snap.ended ? null : (
                          <nav
                            aria-label="Story controls"
                            data-slot="present-controls"
                            className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex items-end justify-between max-sm:relative max-sm:inset-auto max-sm:top-[98px] max-sm:w-[calc(100vw-2rem)]"
                          >
                            <div className="pointer-events-auto flex gap-2">
                              {navButton("back")}
                              {navButton("return")}
                            </div>
                            <div className="pointer-events-auto">
                              {navButton("continue", true, next)}
                            </div>
                          </nav>
                        )}
                      </div>
                      <div className="flex min-w-0 items-center justify-between gap-2 max-sm:flex-col max-sm:items-start">
                        <p
                          data-slot="present-scene-title"
                          className="min-w-0 text-body font-semibold sm:truncate max-sm:line-clamp-3 max-sm:break-words"
                          title={plainSlideText(nav.title(state.node))}
                        >
                          {plainSlideText(nav.title(state.node))}
                        </p>
                        {snap.ended ? null : (
                          <div className="flex shrink-0 gap-1">
                            {operations
                              .filter((o) =>
                                [
                                  "goto",
                                  "continue-main",
                                  "section-entry",
                                  "start-main-route",
                                ].includes(o.op),
                              )
                              .map((o) => (
                                <PresenterAction
                                  key={`${o.op}-${o.to ?? o.edgeId ?? ""}`}
                                  icon={
                                    o.op === "goto"
                                      ? MapPin
                                      : o.op === "continue-main"
                                        ? LogOut
                                        : Route
                                  }
                                  label={plainSlideText(o.label)}
                                  data-present-control={o.op}
                                  disabled={frozen || snap.busy}
                                  size="icon-sm"
                                  onClick={() => run(o)}
                                />
                              ))}
                          </div>
                        )}
                      </div>
                    </div>
                  }
                  end={
                    <div
                      data-slot="present-map-panel"
                      className="h-full min-h-0 overflow-hidden rounded-lg border border-border bg-background max-sm:hidden"
                    >
                      {map}
                    </div>
                  }
                />
                <p
                  data-slot="present-device"
                  className="text-caption text-muted-foreground sm:hidden"
                >
                  {L.thisDeviceOnly}
                </p>
              </section>
            }
            end={
              <aside className="flex min-h-0 min-w-0 flex-col gap-3 sm:h-full">
                <PresenterSplit
                  name="previews-notes"
                  phone={phone}
                  start={
                    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden max-sm:contents">
                      {snap.ended ? (
                        <div
                          data-slot="present-ended"
                          aria-hidden={closes ? true : undefined}
                          className={cn(closes && "max-sm:hidden")}
                        >
                          <p
                            data-slot="present-next"
                            className="truncate text-body font-semibold"
                          >
                            {L.endedTitle}
                          </p>
                          <p
                            data-slot="present-ended-title"
                            className="text-body text-muted-foreground break-words"
                          >
                            {plainSlideText(nav.manifest.title)}
                          </p>
                        </div>
                      ) : (
                        <>
                          <div
                            data-slot="present-previews"
                            className="grid min-h-0 flex-1 grid-cols-2 gap-3 rounded-lg border border-border bg-background p-3 max-sm:hidden"
                          >
                            <PresenterPreview
                              direction="previous"
                              scene={nav.manifest.scenes.find(
                                (s) => s.id === neighbours.previous,
                              )}
                              adapterFor={previewAdapterFor}
                              picture={scenePicture}
                            />
                            <PresenterPreview
                              direction="next"
                              scene={nav.manifest.scenes.find(
                                (s) => s.id === neighbours.next,
                              )}
                              adapterFor={previewAdapterFor}
                              picture={scenePicture}
                            />
                          </div>
                          <p data-slot="present-next" className="sr-only">
                            {next}
                          </p>
                          <div
                            data-slot="present-upcoming"
                            aria-label={L.upcoming}
                            role="group"
                            className="flex shrink-0 flex-col gap-0.5 text-caption"
                          >
                            {coming.build ? (
                              <span
                                data-slot="present-next-build"
                                className="font-medium text-foreground"
                              >
                                {coming.build}
                              </span>
                            ) : null}
                            <span
                              data-slot="present-next-scene"
                              className="truncate text-muted-foreground"
                              title={plainSlideText(coming.scene)}
                            >
                              {plainSlideText(coming.scene)}
                            </span>
                          </div>
                          <div
                            data-slot="present-position"
                            aria-label={L.position}
                            className="flex shrink-0 flex-wrap gap-x-3 text-caption text-muted-foreground"
                          >
                            {position.section ? (
                              <span>{position.section}</span>
                            ) : null}
                            <span>{position.scene}</span>
                            {position.beat ? (
                              <span>{position.beat}</span>
                            ) : null}
                          </div>
                        </>
                      )}
                    </div>
                  }
                  end={
                    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto max-sm:contents">
                      {unfinished ? (
                        <Alert
                          variant="warning"
                          data-slot="present-unfinished"
                          className="shrink-0 [&>svg]:text-warning-text"
                        >
                          <TriangleAlert
                            aria-hidden="true"
                            className="text-warning-text"
                          />
                          <AlertTitle>{L.unfinishedTitle}</AlertTitle>
                          <AlertDescription>
                            <p>{unfinished}</p>
                            <p>{L.unfinishedWhy}</p>
                          </AlertDescription>
                        </Alert>
                      ) : null}
                      <section
                        aria-labelledby="present-notes-heading"
                        className="flex min-h-40 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-background max-sm:min-h-64"
                      >
                        <h2
                          id="present-notes-heading"
                          className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-5 py-3 text-body font-semibold"
                        >
                          {L.notes}
                          <Kbd aria-hidden="true" className="max-sm:hidden">
                            N
                          </Kbd>
                        </h2>
                        <div
                          ref={notesRef}
                          tabIndex={-1}
                          data-slot="present-notes"
                          aria-keyshortcuts="N"
                          className="min-h-0 flex-1 overflow-auto p-5 text-title font-normal leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          {notes.trim() ? (
                            renderNotes ? (
                              renderNotes(notes)
                            ) : (
                              <p className="whitespace-pre-wrap break-words">
                                {notes}
                              </p>
                            )
                          ) : (
                            <p className="text-muted-foreground">{L.noNotes}</p>
                          )}
                        </div>
                      </section>
                      {choices.length ? (
                        <section
                          aria-labelledby="present-explore-heading"
                          className="shrink-0 max-sm:hidden"
                        >
                          <h2
                            id="present-explore-heading"
                            className="mb-2 text-caption font-semibold text-muted-foreground"
                          >
                            {L.explore}
                          </h2>
                          <ul
                            ref={exploreRef}
                            data-slot="present-explore"
                            className="flex flex-wrap gap-2"
                          >
                            {choices.map((choice) => {
                              const minutes =
                                session.detourMinutes?.[choice.edgeId];
                              const label = plainSlideText(
                                choice.unavailable
                                  ? "Unavailable"
                                  : choice.label || nav.title(choice.edgeId),
                              );
                              return (
                                <li key={choice.edgeId}>
                                  <PresenterAction
                                    icon={CornerDownRight}
                                    label={`${label} · ${minutes ? `${L.minutes(minutes)} · ` : ""}${L.returnsHere}`}
                                    data-present-control="explore"
                                    data-edge={choice.edgeId}
                                    disabled={frozen || snap.busy}
                                    onClick={() =>
                                      exploreOp &&
                                      void session.run(exploreOp, choice)
                                    }
                                  />
                                </li>
                              );
                            })}
                          </ul>
                        </section>
                      ) : null}
                    </div>
                  }
                />
              </aside>
            }
          />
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
