/**
 * The audience window (DG-291 scope 2): the stage only, following the presenter over the window
 * channel. It holds its own manifest (fetched with its own session, so a scene this viewer may
 * not read shows the placeholder even when the presenter may), its own scene runtime and a
 * follower that applies frames: scene, beat, the native state the adapters expose (camera and
 * step, video position), blank. It never navigates by itself: its keys are sent to the
 * presenter as requests, and a demo's "Leave demo" asks the presenter to continue.
 * A scene change plays the transition the presenter's frame names (DG-367, `motion`) on the
 * same one stage with a leave and an enter layer, under this window's own reduced-motion
 * setting; the scene left stays mounted until the next change, so it can leave.
 *
 * It never renders notes, under any state: they are removed from its manifest before any
 * adapter sees it. States: waiting, the scene, "Reconnecting…" over the last scene, blank
 * (the static designed waiting screen), the ending card, and "Content unavailable" when the story is lost.
 * Waiting, the end and the lost story share one plain card (`AudienceCard`).
 */
import { onStorageAccount } from "../../managed/account-storage";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { bindSlideLinks } from "../chrome/slide-links";
import { createRoot } from "react-dom/client";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import {
  createSceneRuntime,
  type SceneAdapter,
  type SceneRuntime,
  type SceneSignals,
  type StaticFallback,
} from "../adapter";
import type {
  ManifestScene,
  PlaceholderEntry,
  ReadableScene,
  SceneKey,
  StoryManifest,
} from "../manifest";
import { isPlaceholder } from "../manifest";
import {
  applyRefetchedManifest,
  type Capture,
  type NavState,
} from "../navigation";
import {
  captureFromNative,
  createAudienceLink,
  type AudienceLink,
  type ChannelEnvironment,
  type Connection,
  type StateMessage,
  type PointerPoint,
  type ViewMessage,
} from "./channel";
import { mountPointerMarker } from "./presenter-pointer";
import { PRESENT_LABELS as L } from "./labels";
import { AudienceWaitingScreen } from "./waiting-screen";
import type { LoadedSlide } from "../slide/slide-adapter";
import { presentKeyOperation } from "./present-keys";
import { createPlayerStage } from "../stage/player-stage";

/** The manifest without what only the presenter reads: the audience never holds it. */
export function withoutNotes(manifest: StoryManifest): StoryManifest {
  return {
    ...manifest,
    scenes: manifest.scenes.map((scene): ManifestScene => {
      if (isPlaceholder(scene)) return scene;
      if (scene.notes === undefined && scene.unfinished === undefined)
        return scene;
      const { notes: _notes, unfinished: _unfinished, ...rest } = scene;
      return rest;
    }),
  };
}

export interface AudienceOptions {
  readonly sessionId: string;
  readonly storyId: string;
  /** The audience's own manifest; null when its own session may not read the story. */
  readonly manifest: StoryManifest | null;
  adapterFor(scene: ReadableScene, signals: SceneSignals): SceneAdapter;
  placeholderFor?(entry: PlaceholderEntry): SceneAdapter;
  fallbackFor?(scene: ReadableScene, fallback: StaticFallback): SceneAdapter;
  /** Re-fetches the audience's manifest for access, once per scene change at most. */
  refetch?(): Promise<StoryManifest>;
  /** Resolves the pinned waiting slide with the audience's own authorization. */
  readWaitingScreen?(
    manifest: StoryManifest,
    signal?: AbortSignal,
  ): Promise<LoadedSlide | null>;
  readonly channel?: ChannelEnvironment;
  readonly document?: Document;
}

export interface AudienceSnapshot {
  readonly version: number;
  readonly scene: SceneKey | null;
  readonly beat: number;
  readonly blank: boolean;
  readonly connection: Connection;
  readonly ended: boolean;
  readonly unavailable: boolean;
  readonly title: string;
  /** Invalidates the static waiting view on activation, identity change or access refresh. */
  readonly waitingRevision: number;
}

export interface AudienceFollower {
  readonly stage: HTMLElement;
  readonly link: AudienceLink | null;
  snapshot(): AudienceSnapshot;
  subscribe(listener: () => void): () => void;
  onPointer(listener: (point: PointerPoint | null) => void): () => void;
  /**
   * The width-to-height ratio of the area the presenter's canvas scene shows, once its live view
   * arrived; null otherwise. The pointer marker places the presenter's pointer against it.
   */
  liveAspect(): number | null;
  runtime(): SceneRuntime | null;
  readWaitingScreen(signal?: AbortSignal): Promise<LoadedSlide | null>;
  idle(): Promise<void>;
  dispose(): void;
}

const lostStory = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 401 || status === 403 || status === 404;
};

export function createAudienceFollower(
  options: AudienceOptions,
): AudienceFollower {
  const doc = options.document ?? document;
  let manifest = options.manifest ? withoutNotes(options.manifest) : null;
  const stage = doc.createElement("div");
  stage.dataset.slot = "audience-stage-host";
  stage.className = "relative size-full";
  // DG-370: the audience follows the presenter; a scene link here neither steps nor moves the
  // window's address (the presenter's go-to arrives as a frame).
  bindSlideLinks(stage, { scene: () => {} });
  const containers = new Map<SceneKey, HTMLElement>();
  const container = (key: SceneKey) => {
    let el = containers.get(key);
    if (!el) {
      el = doc.createElement("section");
      el.dataset.storyStage = "";
      el.dataset.scene = key;
      el.tabIndex = -1;
      el.hidden = true;
      el.className =
        "absolute inset-0 flex flex-col overflow-hidden outline-none";
      stage.append(el);
      containers.set(key, el);
    }
    return el;
  };
  const link = manifest
    ? createAudienceLink(options.storyId, options.sessionId, options.channel)
    : null;
  const signals: SceneSignals = { continue: () => link?.key("continue") };
  const runtime = manifest
    ? createSceneRuntime({
        manifest,
        adapterFor: (scene) => options.adapterFor(scene, signals),
        placeholderFor: options.placeholderFor,
        fallbackFor: options.fallbackFor,
        container,
      })
    : null;

  const scenes = createPlayerStage(stage, {
    manifest: () => manifest as StoryManifest,
    adapterOf: (key) => runtime?.adapterOf(key),
  });
  let scene: SceneKey | null = null;
  let beat = 0;
  let blank = false;
  let ended = false;
  let unavailable = !manifest;
  let disposed = false;
  let blankCapture: Capture;
  let queue: Promise<void> = Promise.resolve();
  let refetching = false;
  let version = 0;
  let waitingRevision = 0;
  let waitingManifest = manifest;
  const listeners = new Set<() => void>();
  let appliedFrame: StateMessage | null = null;
  let latestFrame: StateMessage | null = null;
  /** The presenter's latest live view, applied once the queue reaches it (newest only). */
  let pendingView: ViewMessage | null = null;
  let liveAspect: number | null = null;
  const pointers = new Set<(point: PointerPoint | null) => void>();
  const clearPointer = () => {
    appliedFrame = null;
    pointers.forEach((listener) => listener(null));
  };
  let snap: AudienceSnapshot;
  const changed = () => {
    version++;
    snap = {
      version,
      scene,
      beat,
      blank,
      connection: link?.connection() ?? "waiting",
      ended,
      unavailable,
      title: manifest?.title ?? "",
      waitingRevision,
    };
    listeners.forEach((l) => l());
  };
  changed();

  /** The scene shown; while a scene change plays, also the one the stage still shows. */
  const showActive = () => {
    for (const [key, el] of containers)
      el.hidden = key !== scene && !scenes.showing(el);
  };

  const reauthorize = () => {
    if (!options.refetch || refetching || !manifest || !runtime) return;
    refetching = true;
    options
      .refetch()
      .then(async (fresh) => {
        if (disposed || unavailable) return;
        if (!manifest || disposed) return;
        // Re-read the pinned waiting publication, even when no scene lost access.
        // The loader authorizes that exact publication rather than adopting a new default.
        if (blank) waitingRevision++;
        const applied = applyRefetchedManifest(manifest, withoutNotes(fresh));
        if (!applied.revoked.length) {
          changed();
          return;
        }
        if (scene && applied.revoked.includes(scene)) clearPointer();
        scenes.finish();
        manifest = applied.manifest;
        await runtime.applyManifest(manifest, applied.revoked);
        if (disposed || unavailable) return;
        changed();
      })
      .catch((error: unknown) => {
        if (!lostStory(error) || disposed) return;
        clearPointer();
        unavailable = true;
        scenes.finish();
        runtime.leave();
        changed();
      })
      .finally(() => {
        refetching = false;
      });
  };

  const setBlank = (next: boolean, pausePrepared = false) => {
    if (next && !blank) waitingRevision++;
    // Hide the real stage synchronously, before React or an asynchronous adapter can paint.
    stage.hidden = next;
    if ((next === blank && !pausePrepared) || !runtime || !scene) {
      blank = next;
      return;
    }
    blank = next;
    if (blank) scenes.finish();
    const adapter = runtime.adapterOf(scene);
    if (!adapter) return;
    if (blank) {
      // Waiting hides the stage and pauses media, retaining its position for explicit resume.
      adapter.pause();
      blankCapture = adapter.capabilities.capture
        ? adapter.capture?.()
        : undefined;
    } else {
      if (blankCapture !== undefined) adapter.restore?.(blankCapture);
      blankCapture = undefined;
    }
  };

  const apply = (frame: StateMessage) => {
    latestFrame = frame;
    clearPointer();
    if (manifest) {
      const nextWaitingManifest = {
        ...manifest,
        waitingScreen: frame.waitingScreen,
        revisionId: frame.revisionId ?? manifest.revisionId,
        publicationId: frame.publicationId ?? manifest.publicationId,
      };
      if (
        JSON.stringify(waitingManifest?.waitingScreen) !==
          JSON.stringify(frame.waitingScreen) ||
        waitingManifest?.revisionId !== nextWaitingManifest.revisionId
      )
        waitingRevision++;
      waitingManifest = nextWaitingManifest;
    }
    if (frame.blank) {
      setBlank(true);
      changed();
    }
    queue = queue.then(async () => {
      if (!runtime || !manifest || unavailable || disposed) return;
      ended = false;
      const restore = captureFromNative(frame.sceneId, frame.native);
      if (frame.sceneId !== scene) {
        const previous = scene;
        liveAspect = null;
        scenes.finish();
        blankCapture = undefined;
        // Only what the runtime reads (scene, beat, restore): the audience holds no route.
        const visit: NavState = {
          node: frame.sceneId,
          beat: frame.beat,
          route: null,
          routeIndex: null,
          stack: [],
          history: [],
          entry: "deep-link",
          ...(restore !== undefined ? { restore } : {}),
        };
        const left = previous ? (containers.get(previous) ?? null) : null;
        scenes.prepare(left, container(frame.sceneId));
        scene = frame.sceneId;
        beat = frame.beat;
        // The scene left stays mounted (paused) until the next change: it leaves on the stage.
        await runtime.enter(visit, previous ? [previous] : []);
        if (disposed || unavailable) return;
        if (previous && !frame.blank)
          scenes.play(
            {
              from: previous,
              to: frame.sceneId,
              nav: frame.motion?.direction === "back" ? "back" : "continue",
            },
            left,
            container(frame.sceneId),
            frame.motion ?? { transition: "none", direction: "forward" },
          );
        else scenes.show(container(frame.sceneId));
        showActive();
        reauthorize();
      } else if (frame.beat !== beat) {
        beat = frame.beat;
        runtime.setBeat(frame.beat);
      } else if (restore !== undefined) {
        runtime.adapterOf(frame.sceneId)?.restore?.(restore);
      }
      setBlank(frame.blank || Boolean(latestFrame?.blank), true);
      if (frame === latestFrame && !frame.blank) appliedFrame = frame;
      link?.ready(frame.sceneId, frame.beat);
      changed();
    });
  };

  const applyView = () => {
    const view = pendingView;
    pendingView = null;
    if (!view || !runtime || blank || ended || unavailable || disposed) return;
    // The frame this view belongs to was entered (the queue ran it) and none has replaced it.
    if (
      view.sceneId !== scene ||
      view.frameSeq !== latestFrame?.seq ||
      latestFrame.blank
    )
      return;
    const live = runtime.adapterOf(view.sceneId)?.live;
    if (!live) return;
    live.apply({
      frame: view.frame,
      card: view.card,
      ...(view.started === undefined ? {} : { started: view.started }),
    });
    if (view.frame) liveAspect = view.frame.width / view.frame.height;
  };

  if (link) {
    link.onView((view) => {
      const queued = pendingView !== null;
      pendingView = view;
      // After any frame still being entered: the view belongs to the scene it names.
      if (!queued) queue = queue.then(applyView);
    });
    link.onPointer((message) => {
      const point =
        message?.point &&
        appliedFrame &&
        message.presenter === appliedFrame.presenter &&
        message.frameSeq === appliedFrame.seq &&
        !blank &&
        !ended &&
        !unavailable
          ? message.point
          : null;
      pointers.forEach((listener) => listener(point));
    });
    link.onState(apply);
    link.onEnd((end) => {
      latestFrame = null;
      clearPointer();
      queue = queue.then(() => {
        if (disposed) return;
        scenes.finish();
        if (end.reason === "unavailable") unavailable = true;
        else ended = true;
        setBlank(false);
        if (scene) runtime?.adapterOf(scene)?.pause();
        changed();
      });
    });
    link.onConnection(() => {
      if (link.connection() !== "connected") clearPointer();
      changed();
    });
  }

  const stopAccount = onStorageAccount(() => {
    unavailable = true;
    clearPointer();
    link?.close();
    runtime?.dispose();
    changed();
  });
  return {
    stage,
    link,
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    onPointer(listener) {
      pointers.add(listener);
      return () => void pointers.delete(listener);
    },
    liveAspect: () => liveAspect,
    runtime: () => runtime,
    readWaitingScreen: (signal) =>
      waitingManifest && !unavailable && !disposed && options.readWaitingScreen
        ? options.readWaitingScreen(waitingManifest, signal)
        : Promise.resolve(null),
    idle: () => queue,
    dispose() {
      stopAccount();
      disposed = true;
      clearPointer();
      pointers.clear();
      scenes.finish();
      link?.close();
      runtime?.dispose();
      listeners.clear();
    },
  };
}

/** Keys are requests to the presenter; the audience window never steps by itself. */
function useForwardedKeys(follower: AudienceFollower) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { scene } = follower.snapshot();
      const adapter = scene ? follower.runtime()?.adapterOf(scene) : null;
      const op = presentKeyOperation(event, {
        stageKeysLocal: Boolean(
          adapter?.capabilities.native || adapter?.capabilities.frame,
        ),
      });
      if (
        op === "continue" ||
        op === "back" ||
        op === "return" ||
        op === "explore" ||
        op === "link" ||
        op === "blank"
      ) {
        event.preventDefault();
        follower.link?.key(op);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [follower]);
}

/**
 * The audience's one card for the states without a scene (waiting, the end, the story lost):
 * a plain card centred on the stage, a status line above the story's title, as the ending
 * shows it. A restricted card is dashed like the stage's placeholder and names no title.
 * The audience screen is a projector (rescore 2, fix 2): display-scale title, a status and text
 * at subtitle size and above, and a card wide enough to be read from the back of a room.
 */
function AudienceCard({
  slot,
  role,
  status,
  title,
  text,
  restricted = false,
}: {
  readonly slot: string;
  readonly role?: "status" | "alert";
  readonly status?: string;
  readonly title: string;
  readonly text?: string;
  readonly restricted?: boolean;
}) {
  return (
    <div className="absolute inset-0 grid place-items-center p-4 sm:p-8">
      <div
        data-slot={slot}
        role={role}
        className={cn(
          "flex w-full max-w-3xl flex-col gap-3 rounded-lg border bg-card px-6 py-10 text-center text-card-foreground shadow-sm sm:px-12 sm:py-14 xl:max-w-5xl xl:gap-5 xl:px-20 xl:py-20 2xl:max-w-6xl",
          restricted ? "border-dashed border-border" : "border-border",
        )}
      >
        {status ? (
          <p className="text-subtitle text-muted-foreground xl:text-title">
            {status}
          </p>
        ) : null}
        {title ? (
          <h1 className="text-display font-semibold break-words xl:text-display-lg">
            {title}
          </h1>
        ) : null}
        {text ? (
          <p className="text-subtitle text-muted-foreground xl:text-title">
            {text}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export interface AudienceWindowProps {
  readonly follower: AudienceFollower;
}

export function AudienceWindow({ follower }: AudienceWindowProps) {
  const snap = useSyncExternalStore(follower.subscribe, follower.snapshot);
  const stageBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    stageBox.current?.append(follower.stage);
    const marker = mountPointerMarker(follower.stage, follower.liveAspect);
    const unsubscribe = follower.onPointer(marker.show);
    return () => {
      unsubscribe();
      marker.dispose();
    };
  }, [follower]);
  useForwardedKeys(follower);

  return (
    <div
      data-slot="audience-window"
      data-scene={snap.scene ?? undefined}
      data-beat={snap.beat}
      data-blank={snap.blank ? "" : undefined}
      data-connection={snap.connection}
      data-ended={snap.ended ? "" : undefined}
      role="region"
      aria-label={L.audienceRegion}
      className="relative h-dvh w-full overflow-hidden bg-background text-foreground"
    >
      <div
        ref={stageBox}
        className="absolute inset-0"
        hidden={snap.blank || snap.ended || snap.unavailable}
        inert={snap.blank || undefined}
      />
      {snap.unavailable ? (
        // Restricted content shows "Content unavailable" and never the story's title.
        <AudienceCard
          slot="audience-unavailable"
          role="alert"
          restricted
          title={L.contentUnavailable}
          text={L.storyUnavailable}
        />
      ) : snap.ended ? (
        <AudienceCard
          slot="audience-ending"
          status={L.endedTitle}
          title={snap.title}
        />
      ) : snap.scene === null ? (
        <AudienceCard
          slot="audience-waiting"
          role="status"
          status={L.waiting}
          title={snap.title}
        />
      ) : null}
      {snap.blank && !snap.ended && !snap.unavailable ? (
        <AudienceWaitingScreen
          follower={follower}
          revision={snap.waitingRevision}
        />
      ) : null}
      {snap.connection === "reconnecting" &&
      !snap.ended &&
      !snap.unavailable ? (
        <p
          role="status"
          data-slot="audience-reconnecting"
          className="absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-full border border-border bg-background px-3 py-1 text-caption shadow-sm"
        >
          {L.reconnecting}
        </p>
      ) : null}
    </div>
  );
}

/** Mounts the audience window into `root`; returns the call that unmounts it. */
export function mountAudienceWindow(
  root: HTMLElement,
  options: AudienceOptions,
): { follower: AudienceFollower; unmount(): void } {
  const follower = createAudienceFollower(options);
  const reactRoot = createRoot(root);
  reactRoot.render(<AudienceWindow follower={follower} />);
  const bye = () => follower.link?.close();
  window.addEventListener("pagehide", bye);
  return {
    follower,
    unmount() {
      window.removeEventListener("pagehide", bye);
      reactRoot.unmount();
      follower.dispose();
    },
  };
}

export type { SceneKey };
