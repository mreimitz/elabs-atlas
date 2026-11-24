/**
 * DG-292 Explore mode: the root component and its mount API.
 *
 * The host (the hosted story page's mode slot, DG-289 page) passes the reader's manifest
 * (fetched with `mode=explore`, so without presenter notes; Explore strips any that arrive), the
 * adapter factory of the DG-290 / DG-223 scene adapters, and the story facts the manifest does
 * not carry yet (`ExploreStoryInfo`: promise, route audiences and optional stops). Explore draws the opening, the scene view, the map and the route endings
 * over the DG-289 controller; it adds no navigation semantics and no compile or resolve logic.
 *
 *   const { session, unmount } = mountExplore(element, { manifest, info, adapterFor });
 *
 * `onStateChange` reports every controller state, so the page's "Present" switch can keep the
 * current scene (same controller state, DG-292 scope "Mode switch").
 */
import {
  StrictMode,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import {
  createExploreSession,
  type ExploreSession,
  type ExploreSessionOptions,
} from "./explore-session";
import { entryKey, openingModel, type ExploreStoryInfo } from "./explore-model";
import { routeMapModel } from "./route-map-model";
import { ExploreOpening, type ScenePicture } from "./opening";
import { ExploreSceneView } from "./scene-view";
import { ExploreRouteMap } from "./route-map";
import { StoryMapView } from "../present/presenter-story-map";
import { WHOLE_STORY } from "./story-board-flow-model";
import type { SaveFollowUp } from "../follow-up/follow-up-action";
import type { PresenterStructure } from "../page/scene-sources";

/** No story facts: one frozen object, so the memoized models are not rebuilt every render. */
const NO_INFO: ExploreStoryInfo = Object.freeze({});

export interface ExploreModeProps {
  readonly session: ExploreSession;
  readonly info?: ExploreStoryInfo;
  /** Open in studio, shown on an empty story to a person who may edit it. */
  readonly studioHref?: string | null;
  /** DG-296: replaces the hosted save of "Review follow-up" (tests and harnesses). */
  readonly saveFollowUp?: SaveFollowUp;
  /** The opening's scene pictures (hosted: the thumbnail service); plain cards without it. */
  readonly picture?: ScenePicture;
  /** DG-360: the story's source grouping for the route map (owned sections, layout). */
  readStructure?: (signal?: AbortSignal) => Promise<PresenterStructure | null>;
  /**
   * DG-226 (owner decision 2026-11-20): "Download PDF" beside the chosen route on the opening
   * and the route map exports that route; no button without it.
   */
  onDownloadPdf?(routeId: string): void;
  /** DG-364: the page reads the saved draft (a Draft badge over the scene). */
  readonly draft?: boolean;
  /**
   * DG-364 (RS-32 D1): the other ways to play, from the caret beside Play and from the player's
   * bar: with presenter view, or rehearse. Starts at the scene shown, or at the start of
   * `routeId`. None in a harness without a presenter.
   */
  onPlayWith?(mode: PlayMode, routeId?: string): void;
  /** DG-364: Edit this scene, for a person who may edit the story. */
  onEditScene?(sceneKey: string): void;
}

/** DG-364: the ways to play besides reading. */
/** DG-371 adds `autoplay`: the story plays by itself (the storyline's play menu; the bar's More). */
export type PlayMode = "present" | "rehearse" | "autoplay";

/** Explore over an existing session (the host owns the session's lifetime). */
export function ExploreMode({
  session,
  info = NO_INFO,
  studioHref,
  saveFollowUp,
  picture,
  readStructure,
  onDownloadPdf,
  draft = false,
  onPlayWith,
  onEditScene,
}: ExploreModeProps) {
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.snapshot,
    session.snapshot,
  );
  const { manifest, state, visited, view } = snapshot;
  // The opening model is built only while the story page or a route map is shown.
  const opening = useMemo(
    () => (view !== "scene" ? openingModel(manifest, info) : null),
    [view, manifest, info],
  );
  // DG-361: every route as a line over shared columns (cached per manifest).
  const lines = useMemo(
    () => (opening ? routeMapModel(manifest, info) : null),
    [opening, manifest, info],
  );
  const route =
    view === "route"
      ? (opening?.routes.find((r) => r.id === snapshot.selectedRoute) ?? null)
      : null;

  // Coming back to the opening (Home, Story overview, Back to story) moves focus to its title,
  // or to the card of the scene just read on the storyline strip, so the next Tab starts there;
  // a route map focuses its title. The first opening keeps the page's own focus.
  // DG-363: the storyline page draws its strip with the page, so the card is there at once;
  // a scene without a card on the strip falls back to the title.
  const lastView = useRef(view);
  useEffect(() => {
    const was = lastView.current;
    lastView.current = view;
    if (view === was) return;
    if (view === "route") {
      document
        .querySelector<HTMLElement>("[data-slot='explore-route-map'] h1")
        ?.focus({ preventScroll: true });
      return;
    }
    if (view !== "opening") return;
    const scene = state?.node ?? null;
    const card = Array.from(
      document.querySelectorAll<HTMLElement>(
        "[data-slot='explore-opening'] [data-explore='scene']",
      ),
    ).find((each) => each.dataset.scene === scene);
    (
      card ??
      document.querySelector<HTMLElement>("[data-slot='explore-opening'] h1")
    )?.focus({ preventScroll: true });
  }, [view, state?.node]);

  return (
    <div
      data-slot="explore-mode"
      data-view={view}
      className="relative size-full min-h-0 overflow-hidden bg-background text-foreground"
    >
      {/* The scene view stays mounted under the opening, so adapters are not rebuilt. */}
      <div
        className={view === "scene" ? "size-full" : "hidden"}
        aria-hidden={view === "scene" ? undefined : true}
      >
        <ExploreSceneView
          session={session}
          snapshot={snapshot}
          info={info}
          draft={draft}
          picture={picture}
          readStructure={readStructure}
          {...(onPlayWith
            ? {
                onPresenter: () => onPlayWith("present"),
                onRehearse: () => onPlayWith("rehearse"),
              }
            : {})}
          {...(onEditScene ? { onEdit: onEditScene } : {})}
          {...(saveFollowUp ? { saveFollowUp } : {})}
        />
      </div>
      {route ? (
        <div className="absolute inset-0">
          <ExploreRouteMap
            manifest={manifest}
            route={route}
            picture={picture}
            readStructure={readStructure}
            onBack={() => session.openOpening()}
            onStart={(routeId) => void session.start(routeId)}
            {...(onDownloadPdf ? { onDownloadPdf } : {})}
            onScene={(key, routeId) => void session.enterScene(key, routeId)}
          />
        </div>
      ) : opening && lines ? (
        <ExploreOpening
          layout="storyline"
          model={opening}
          map={lines}
          tab={snapshot.openingTab}
          onTab={(tab) => session.setOpeningTab(tab)}
          selectedRoute={snapshot.selectedRoute}
          onSelectRoute={(routeId) => session.selectRoute(routeId)}
          // DG-413: the Flow tab, read only. A route's line opens a scene on that route; the
          // whole story's map opens it on the chosen route, as the route map does.
          flow={{
            canvas: (routeId) => {
              const whole = routeId === WHOLE_STORY;
              const on = whole ? snapshot.selectedRoute : routeId;
              return (
                <StoryMapView
                  key={whole ? "whole" : `route:${routeId}`}
                  slot="board-flow-map"
                  manifest={manifest}
                  routeId={on}
                  flow={!whole}
                  {...(picture ? { scenePicture: picture } : {})}
                  {...(readStructure ? { readStructure } : {})}
                  onOpen={(key) =>
                    void (on
                      ? session.enterScene(key, on)
                      : session.enterAlone(key))
                  }
                />
              );
            },
          }}
          visited={visited}
          resumeAt={snapshot.resumeAt}
          onRoute={(routeId) => session.openRoute(routeId)}
          onScene={(key, routeId) =>
            void (routeId
              ? session.enterScene(key, routeId)
              : session.enterAlone(key))
          }
          onDetour={(detour, routeId) =>
            void (routeId
              ? session.enterBranch(detour.from, detour.connection, routeId)
              : session.enterAlone(entryKey(manifest, detour.to)))
          }
          studioHref={studioHref}
          picture={picture}
          onStart={(routeId) => void session.start(routeId)}
          {...(onDownloadPdf ? { onDownloadPdf } : {})}
          {...(onPlayWith
            ? {
                onPlayWith: (mode: PlayMode, routeId: string) =>
                  onPlayWith(mode, routeId),
              }
            : {})}
        />
      ) : null}
    </div>
  );
}

export interface MountExploreOptions extends ExploreSessionOptions {
  readonly info?: ExploreStoryInfo;
  readonly studioHref?: string | null;
  readonly saveFollowUp?: SaveFollowUp;
  readonly picture?: ScenePicture;
  readStructure?: (signal?: AbortSignal) => Promise<PresenterStructure | null>;
  /** DG-364: the player's Draft badge, Play with (presenter view, rehearse) and Edit (E). */
  readonly draft?: boolean;
  onPlayWith?(mode: PlayMode, routeId?: string): void;
  onEditScene?(key: string): void;
}

export interface MountedExplore {
  readonly session: ExploreSession;
  unmount(): void;
}

/** Mounts Explore into `element` (the page's mode slot); `unmount` disposes every adapter. */
export function mountExplore(
  element: HTMLElement,
  options: MountExploreOptions,
): MountedExplore {
  const session = createExploreSession(options);
  const root = createRoot(element);
  root.render(
    <StrictMode>
      <ExploreMode
        session={session}
        info={options.info}
        studioHref={options.studioHref}
        picture={options.picture}
        readStructure={options.readStructure}
        draft={options.draft}
        {...(options.onPlayWith ? { onPlayWith: options.onPlayWith } : {})}
        {...(options.onEditScene ? { onEditScene: options.onEditScene } : {})}
        {...(options.saveFollowUp
          ? { saveFollowUp: options.saveFollowUp }
          : {})}
      />
    </StrictMode>,
  );
  return {
    session,
    unmount() {
      root.unmount();
      session.dispose();
    },
  };
}
