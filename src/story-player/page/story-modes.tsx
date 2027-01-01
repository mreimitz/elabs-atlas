import {
  ensurePresentationSession,
  presentationSessionFromHash,
  withPresentationSession,
} from "../present/session-identity";
import { plainSlideText } from "../../../server/managed/story-slide-name.mjs";
/**
 * The hosted story page's mode surfaces: what `#story/<id>…` shows once the route has read the
 * manifest (`story-route.tsx`). Each mode mounts its own built surface over its own session, the
 * way its harness does, with the app's adapter registry and the manifest route as data source:
 *
 * - Present (DG-291), `…&present`: `createPresenterSession` and `PresenterView`. "Open audience
 *   window" opens `#story/<id>&present=audience&session=<uuid>` (`audienceHref`) on the same origin as its own
 *   popup window, 16:9 and centred, with `noopener` (`audience-window-features.ts`, owner report
 *   2026-11-24: never a tab): the existing `present` hash part with a value, so the app's route stays Present
 *   (full viewport, outside the shell) and no second mode switch exists.
 * - Audience window (DG-291), `…&present=audience`: `createAudienceFollower` and
 *   `AudienceWindow` over its own manifest read (`mode=explore`, so no presenter note is ever
 *   fetched); a read refused with 403 or 404 shows the window's own "unavailable" state.
 * - Rehearse (DG-291 scope 10), `…&rehearse`: the same presenter session and view with
 *   `rehearse` (stage inline, no audience window, no channel); ending it returns to the story
 *   page. It reads nothing beyond the manifest and scene reads Present makes.
 * - Explore (DG-292), no `present`: `createExploreSession` and `ExploreMode`. DG-364 (RS-32 D1,
 *   one player): the page has one Play, with a caret for "Play with presenter view" and
 *   "Rehearse" (for everyone who may read, P37); the scene's own bar offers Presenter view (S),
 *   Edit this slide (E, for a person who may edit) and Rehearse. Each keeps the current scene
 *   (`launchStory` with the reader's state). The page bar above keeps the version and Open in
 *   studio on the storyline page only: over a scene the player's two bars are all there is.
 * - Autoplay (DG-371, owner decisions 2026-11-24), `…&autoplay` or `…&autoplay=loop`: the
 *   story plays by itself on the audience window's surface (stage at full viewport, read with
 *   `mode=explore`, no notes), over a presenter session with no channel that writes neither the
 *   address nor the tab's session (`AutoplayView`, `createAutoplayController`). The Play caret's
 *   "Play automatically" opens it; Escape returns to the story page.
 * - Presenter view's "Reader view" goes back to the reader at the presenter's scene
 *   (`switchToReader`).
 *
 * Presenter notes go through the story text renderer (`StoryMarkdown`: paragraphs, emphasis,
 * code and links; raw HTML stays text). "End story" ends the session (the audience window shows
 * its ending card) and, in the same step, leaves Present (`closeToStoryPage`): a new history entry
 * to its explicit launch destination, with Storyline as the direct-link fallback, no reload.
 *
 * Explore's standalone bar shows "Edit story" (`#m/doc/<id>&edit-story`) only when the person's own read of the
 * story's document says they may edit it (`story-studio-link.ts`); the same address goes to
 * Explore's empty-story opening.
 *
 * "Review follow-up" (DG-296) keeps its default, the hosted save
 * (`src/managed/story-follow-up-hosted.ts`), in both modes: nothing here replaces it.
 *
 * These surfaces replace the page's own session (`story-page.tsx`) rather than filling its
 * slots: Present and Explore each own their controller, scene runtime, keys and control strip,
 * and a second session under them would load every scene twice and step on every key twice.
 * The outer element keeps the story page's contract (`[data-slot="story-page"]` with
 * `data-story-mode` and `data-story-ready`).
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Button,
  StatePanel,
  toast,
  useIsMobile,
} from "@elabs-ai/components-ui";
import { StoryPageReadiness } from "./story-page-readiness"; // DG-295 S2
import type { SceneSources, PresenterStructure } from "./scene-sources";
import { PresenterStoryMap } from "../present/presenter-story-map";
import {
  SceneCommentList,
  useStoryReadComments,
} from "../../comments/story-read-comments";
import { StoryMarkdown } from "../../story/story-markdown";
import type { LoadedSlide } from "../slide/slide-adapter";
import type { SceneAdapter, SceneSignals } from "../adapter";
import { ExploreMode } from "../explore/explore";
import { downloadStoryPdf, storyPdfVersion } from "../export/story-pdf";
import { liveStoryPdfDeps } from "../export/story-pdf-dialog";
import { hostedScenePicture, openingScenePicture } from "./scene-picture";
import type { FigureLens } from "../../managed/figures/figure-renderer";
import {
  nextPressPicture,
  presenterScenePicture,
} from "../../managed/studio-scene-render";
import { EXPLORE_LABELS, ownSceneGroups } from "../explore/explore-model";
import { type ExploreSession } from "../explore/explore-session";
import { createStoryReaderSession } from "../../shell/story-reader-session";
import type { ReadableScene, StoryManifest } from "../manifest";
import {
  AudienceWindow,
  createAudienceFollower,
  createPresenterSession,
  PRESENT_PARAM,
  PresenterView,
  REHEARSE_PARAM,
  type AudienceFollower,
  type PresenterSession,
} from "../present";
import { createNavigator, DEEP_LINK_PREFIX } from "../navigation";
import type { ManifestView, StoryMode } from "./manifest-client";
import {
  launchStory,
  registerStoryPreparation,
  returnFromStory,
  restoreStoryReturn,
  storyLaunchState,
  withStoryVersion,
  refreshStory,
  switchToReader,
} from "./story-launch";
import {
  holdEditReturn,
  takeEditPlay,
  type EditPlace,
} from "./story-edit-play";
import { editSceneFromPlayer, sceneAtOf } from "./story-scene-edit";
import type { PlayMode } from "../explore/explore";
import { isStoryVersionChanged } from "./story-version";
import { markPresented } from "../../interaction/presentation-mode";
import type { ExploreStoryInfo, StoryByline } from "../explore/explore-model";
import type { AdaptersFor } from "./story-session";
import { AutoplayView } from "../autoplay/autoplay-view";
import {
  autoplayStartState,
  createAutoplayController,
  type AutoplayController,
} from "../autoplay/autoplay-controller";
import { AUTOPLAY_PARAM, autoplayOf } from "../autoplay/timing";

/** The hash part that makes a Present tab the audience window. */
export const AUDIENCE_PART = `${PRESENT_PARAM}=audience`;

/** Audience address scoped to one presentation instance (same origin, same browser). */
export function audienceHref(
  storyId: string,
  base = window.location.href,
  view?: ManifestView,
  revisionId?: string,
  sessionId?: string,
) {
  const hash = `${DEEP_LINK_PREFIX}${storyId}&${AUDIENCE_PART}`;
  const scoped = sessionId ? withPresentationSession(hash, sessionId) : hash;
  return new URL(
    view ? withStoryVersion(scoped, { view, revisionId }) : scoped,
    base,
  ).href;
}

/** Whether a location hash names the audience window. */
export function isAudienceHash(hash: string): boolean {
  return hash.replace(/^#/, "").split("&").includes(AUDIENCE_PART);
}

/** Whether a location hash asks for Rehearse (`#story/<id>[/<scene>[/<beat>]]&rehearse`). */
export function isRehearseHash(hash: string): boolean {
  return hash.replace(/^#/, "").split("&").slice(1).includes(REHEARSE_PARAM);
}

/** Whether a location hash asks for a presenter tab: `&present` or `&rehearse`. */
export function asksForPresenter(hash: string): boolean {
  return hash
    .replace(/^#/, "")
    .split("&")
    .slice(1)
    .some((part) => part === PRESENT_PARAM || part === REHEARSE_PARAM);
}

/** The story part of a hash (`#story/<id>[/<scene>[/<beat>]]`), every `&` part dropped. */
function storyPart(hash: string, storyId: string): string {
  const [head = ""] = hash.replace(/^#/, "").split("&");
  return head.startsWith(`story/${storyId}`)
    ? `#${head}`
    : `${DEEP_LINK_PREFIX}${storyId}`;
}

/** The hash of Present or Rehearse at the scene the hash names (the scene is kept). */
export function modeHref(
  hash: string,
  storyId: string,
  part: typeof PRESENT_PARAM | typeof REHEARSE_PARAM,
): string {
  return `${storyPart(hash, storyId)}&${part}`;
}

/** Leaves Present or Rehearse for its launch context, or Storyline for a direct link. */
export function closeToStoryPage(storyId: string): void {
  markPresented();
  returnFromStory(storyId);
}

export const STORY_MODE_LABELS = {
  present: "Present",
  rehearse: "Rehearse",
  storyMenu: "Story menu",
  bar: "Story actions",
} as const;

/** Presenter notes in the story text dialect (raw HTML and scripts stay text). */
const renderNotes = (markdown: string) => (
  <StoryMarkdown
    text={markdown}
    textVariant="lead"
    paragraphClassName="text-title font-normal leading-relaxed"
  />
);

export interface StorySurfaceProps {
  readonly storyId: string;
  readonly manifest: StoryManifest;
  readonly view?: ManifestView;
  readonly embedded?: boolean;
  /** The app's adapter registry, given a session's signals. */
  readonly adapters: AdaptersFor;
  readonly previewAdapters?: AdaptersFor;
  readonly prepareSources?: (manifest: StoryManifest) => Promise<SceneSources>;
  readWaitingScreen?(
    manifest: StoryManifest,
    signal?: AbortSignal,
  ): Promise<LoadedSlide | null>;
  readonly readStructure?: (
    signal?: AbortSignal,
  ) => Promise<PresenterStructure | null>;
  /** The hash the page opened with. */
  readonly hash: string;
  /** Reads the manifest again; a refusal rejects with the server's status. */
  refetch(): Promise<StoryManifest>;
  /** Reads it again, and ends the page in the route's error panel when the story is lost. */
  reread(): Promise<StoryManifest>;
  onAdapterError?(key: string): void;
  /** "Open in studio" address when the person may edit the story (read once by the route). */
  readonly studioHref?: string | null;
  /** DG-411: owner, last saved and document name for the story page's title block. */
  readonly byline?: StoryByline;
  /** Present without an audience window (`&rehearse`); Present surfaces only. */
  readonly rehearse?: boolean;
}

export interface AudienceSurfaceProps extends Omit<
  StorySurfaceProps,
  "manifest"
> {
  /** Null when this window's own session may not read the story. */
  readonly manifest: StoryManifest | null;
}

/** What the story route mounts per mode; the app passes `HOSTED_STORY_MODES`. */
export interface StoryModeSurfaces {
  present(props: StorySurfaceProps): ReactNode;
  explore(props: StorySurfaceProps): ReactNode;
  audience(props: AudienceSurfaceProps): ReactNode;
  /** DG-371: the story playing by itself (`&autoplay`); a host without it shows Explore. */
  autoplay?(props: StorySurfaceProps): ReactNode;
}

const sceneAdapter =
  (adapters: AdaptersFor) =>
  (scene: ReadableScene, signals: SceneSignals): SceneAdapter =>
    adapters(signals)(scene);

function PageFrame({
  mode,
  ready,
  title,
  children,
}: {
  mode: StoryMode;
  ready: boolean;
  title: string;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="story-page"
      data-story-mode={mode}
      data-story-ready={ready ? "true" : "false"}
      aria-label={title || undefined}
      className={
        mode === "present"
          ? "flex h-dvh w-full flex-col bg-background text-foreground"
          : "flex h-full min-h-0 w-full flex-col bg-background text-foreground max-md:isolate"
      }
    >
      {children}
    </div>
  );
}

const NO_SUBSCRIBE = () => () => undefined;

/** DG-229: the presenter's read-only list of a scene's comments. */
const presenterSceneComments = (sceneId: string) => (
  <SceneCommentList sceneId={sceneId} />
);

function HostedPresent(props: StorySurfaceProps) {
  const [session, setSession] = useState<PresenterSession | null>(null);
  const [started, setStarted] = useState(false);
  // A session keeps the inputs it opened with (S14), as the story page does.
  const [opened] = useState(props);
  const [instance] = useState(() =>
    opened.rehearse
      ? null
      : ensurePresentationSession(opened.storyId, opened.hash),
  );
  useEffect(() => {
    const versioned = instance
      ? withStoryVersion(opened.hash, {
          view: opened.view ?? "publication-live",
          revisionId: opened.manifest.revisionId,
        })
      : opened.hash;
    const openedHash = instance
      ? withPresentationSession(versioned, instance)
      : versioned;
    if (instance)
      window.history.replaceState(window.history.state, "", openedHash);
    const created = createPresenterSession({
      manifest: opened.manifest,
      adapterFor: sceneAdapter(opened.adapters),
      hash: openedHash,
      sessionId: instance ?? undefined,
      initialState: storyLaunchState(opened.storyId),
      refetch: opened.refetch,
      rehearse: Boolean(opened.rehearse),
      ...(opened.onAdapterError
        ? { onAdapterError: opened.onAdapterError }
        : {}),
    });
    let live = true;
    setSession(created);
    void created.start().then(() => {
      if (live) setStarted(true);
    });
    return () => {
      live = false;
      setStarted(false);
      created.dispose();
    };
  }, [opened, instance]);
  // Ending a rehearsal returns to the story page at once (DG-291 scope 10). Ending Present
  // stays in the ended state, same session (Review follow-up keeps its coverage); Close leaves.
  // One adapter source per page: a preview built from it stays mounted across renders.
  const previewAdapterFor = useMemo(
    () => (opened.previewAdapters ?? opened.adapters)({ continue: () => {} }),
    [opened],
  );
  const mapPicture = useMemo(
    () => presenterScenePicture(previewAdapterFor),
    [previewAdapterFor],
  );
  const onClose = useCallback(() => closeToStoryPage(opened.storyId), [opened]);
  // DG-229: the story's comments, read-only, under each scene's notes (the audience binds none).
  useStoryReadComments(opened.storyId);
  // DG-364: the reader at the presenter's scene (the same story, the same version).
  const onReader = useCallback(() => {
    if (!session) return;
    const snapshot = session.snapshot();
    markPresented();
    switchToReader(opened.storyId, session.nav().hashFor(snapshot.state));
  }, [opened, session]);
  return (
    <PageFrame
      mode="present"
      ready={Boolean(session) && started}
      title={plainSlideText(opened.manifest.title)}
    >
      <div className="min-h-0 flex-1">
        {session ? (
          <PresenterView
            session={session}
            audienceUrl={audienceHref(
              opened.storyId,
              window.location.href,
              opened.view ?? "publication-live",
              opened.manifest.revisionId,
              session.sessionId,
            )}
            renderNotes={renderNotes}
            map={
              <PresenterStoryMap
                session={session}
                readStructure={opened.readStructure}
                scenePicture={hostedScenePicture(
                  opened.manifest.story,
                  opened.manifest.revisionId,
                )}
                livePicture={mapPicture}
              />
            }
            previewAdapterFor={previewAdapterFor}
            livePicture={nextPressPicture}
            scenePicture={hostedScenePicture(
              opened.manifest.story,
              opened.manifest.revisionId,
            )}
            onClose={onClose}
            onReader={onReader}
            sceneComments={presenterSceneComments}
          />
        ) : null}
      </div>
    </PageFrame>
  );
}

/** DG-411: only the byline facts the host knows; an absent one is left out, never invented. */
function bylineInfo(byline: StoryByline | undefined): ExploreStoryInfo {
  return {
    ...(byline?.owner ? { owner: byline.owner } : {}),
    ...(byline?.updated ? { updated: byline.updated } : {}),
    ...(byline?.documentName ? { documentName: byline.documentName } : {}),
  };
}

function HostedExplore(props: StorySurfaceProps) {
  const [session, setSession] = useState<ExploreSession | null>(null);
  const [opened] = useState(props);
  const returning = useRef<ReturnType<typeof restoreStoryReturn>>(undefined);
  /** The route Edit's Play asked for; leaving its scene returns to Edit (`story-edit-play.ts`). */
  const fromEdit = useRef<EditPlace | null | undefined>(undefined);
  const playedForEdit = useRef(false);
  const [info, setInfo] = useState<ExploreStoryInfo>(() =>
    bylineInfo(props.byline),
  );
  // The lens each diagram scene asks for, so its opening card draws as the scene does.
  const [lenses, setLenses] = useState<Readonly<Record<string, FigureLens>>>(
    {},
  );
  useEffect(() => {
    let live = true;
    void opened
      .readStructure?.()
      .then((structure) => {
        if (!live || !structure?.story) return;
        setLenses(
          Object.fromEntries(
            structure.story.scenes.flatMap((scene) =>
              scene.id && scene.entry.lens
                ? [[scene.id, scene.entry.lens]]
                : [],
            ),
          ),
        );
        setInfo({
          ...bylineInfo(opened.byline),
          ...(structure.description ? { promise: structure.description } : {}),
          ...(structure.cover ? { cover: structure.cover } : {}),
          routes: Object.fromEntries(
            structure.story.routes.flatMap((route) =>
              route.id && (route.audience || route.optional.length)
                ? [
                    [
                      route.id,
                      {
                        ...(route.audience ? { audience: route.audience } : {}),
                        ...(route.optional.length
                          ? { optional: route.optional }
                          : {}),
                      },
                    ],
                  ]
                : [],
            ),
          ),
          // DG-411: the story's own sections, which the manifest flattens, group the Scenes tab,
          // each with its id as in Edit (two sections may share a title).
          groups: ownSceneGroups(structure.story.sections),
        });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [opened]);
  useEffect(() => {
    const created = createStoryReaderSession({
      manifest: opened.manifest,
      adapterFor: sceneAdapter(opened.adapters),
      hash: opened.hash,
      refetchManifest: opened.reread,
      ...(opened.onAdapterError
        ? { onAdapterError: opened.onAdapterError }
        : {}),
    });
    returning.current ??= restoreStoryReturn(opened.storyId);
    if (returning.current?.routeId)
      created.selectRoute(returning.current.routeId);
    // Owner ruling 2026-11-22 ("Reader, back to edit"): Edit's Play plays its route here, as
    // reading's Play does. Held in a ref: React StrictMode replays this effect on a new session.
    fromEdit.current ??= takeEditPlay(opened.storyId);
    if (fromEdit.current) void created.start(fromEdit.current.routeId);
    setSession(created);
    return () => created.dispose();
  }, [opened]);
  // The descendant stage ref attaches during this commit and queues its asynchronous entry.
  // Waiting before that commit would observe an empty queue and restore before load/focus.
  useLayoutEffect(() => {
    if (!session || !returning.current) return;
    let frame = 0;
    let live = true;
    void session.idle().then(() => {
      if (!live) return;
      frame = requestAnimationFrame(() => {
        if (returning.current) {
          const restore = returning.current;
          const target =
            (restore.focusSelector
              ? document.querySelector<HTMLElement>(restore.focusSelector)
              : null) ??
            document.querySelector<HTMLElement>(
              '[data-story-action="play"], [data-story-action="present"], button[aria-label="Present"][aria-keyshortcuts="P"]',
            );
          target?.focus({ preventScroll: true });
          const opening = document.querySelector<HTMLElement>(
            '[data-slot="explore-opening"]',
          );
          if (opening && restore.scrollTop !== undefined)
            opening.scrollTop = restore.scrollTop;
          for (const position of restore.scrollPositions ?? []) {
            const container = document.querySelector<HTMLElement>(
              `[data-story-scroll="${CSS.escape(position.name)}"]`,
            );
            if (container) {
              container.scrollTop = position.top;
              container.scrollLeft = position.left;
            }
          }
          returning.current = undefined;
        }
      });
    });
    return () => {
      live = false;
      cancelAnimationFrame(frame);
    };
  }, [session]);
  const state = useSyncExternalStore(
    session ? session.subscribe : NO_SUBSCRIBE,
    () => session?.snapshot().state ?? null,
  );
  // Ready once the scene is on the stage, as Present is once it has started: a deep link names
  // its scene before the scene has loaded and taken focus, and a key pressed then is lost.
  const sceneShown = useSyncExternalStore(
    session ? session.subscribe : NO_SUBSCRIBE,
    () => session?.snapshot().sceneShown ?? false,
  );
  useEffect(() => {
    if (!session) return;
    return registerStoryPreparation(opened.storyId, () => {
      const snapshot = session.snapshot();
      return {
        view: opened.view ?? "publication-live",
        revisionId: opened.manifest.revisionId,
        publicationId: opened.manifest.publicationId,
        manifest: snapshot.manifest,
        state: snapshot.view === "scene" ? snapshot.state : null,
        routeId: snapshot.selectedRoute ?? undefined,
        prepareSources: opened.prepareSources,
      };
    });
  }, [session, opened]);
  // Not from `opened`: the route's read answers after the surface mounts.
  const studioHref = props.studioHref ?? null;
  // The opening's scene pictures, of the revision this page reads (one source per page).
  const adapterFor = useMemo(
    () => opened.previewAdapters?.({ continue: () => {} }),
    [opened],
  );
  const picture = useMemo(
    () => openingScenePicture(opened.manifest, adapterFor, lenses),
    [opened, adapterFor, lenses],
  );
  // DG-226 (owner decision 2026-11-20): "Download PDF" beside a chosen route prints that route
  // of the version this page reads. The server prints only the live publication and the head
  // revision, so an approved publication or a pinned revision shows no button.
  const downloadPdf = useMemo(() => {
    const version = storyPdfVersion(
      opened.view ?? "publication-live",
      opened.manifest.revisionId,
    );
    if (version.kind === "unsupported") return undefined;
    return (routeId: string) =>
      void downloadStoryPdf(
        opened.storyId,
        version,
        {
          id: routeId,
          main:
            opened.manifest.routes.find((r) => r.id === routeId)?.default ===
            true,
        },
        liveStoryPdfDeps(),
      );
  }, [opened]);
  const view = useSyncExternalStore(
    session ? session.subscribe : NO_SUBSCRIBE,
    () => session?.snapshot().view ?? null,
  );
  // Owner ruling 2026-11-22 ("Reader, back to edit"): once the route Edit asked for has played,
  // leaving its scene (close, Back, Escape, the ending) opens Edit again where the author was.
  useEffect(() => {
    const place = fromEdit.current;
    if (!place || !session) return;
    if (view === "scene") {
      playedForEdit.current = true;
      return;
    }
    if (!playedForEdit.current || !studioHref) return;
    fromEdit.current = null;
    playedForEdit.current = false;
    holdEditReturn(opened.storyId, place);
    window.location.hash = studioHref;
  }, [view, session, studioHref, opened]);
  const version = opened.view ?? "publication-live";
  const phone = useIsMobile();
  const play = usePlayLauncher({
    storyId: opened.storyId,
    session,
    view: version,
    manifest: opened.manifest,
    prepareSources: opened.prepareSources,
  });
  const editScene = useMemo(
    () =>
      studioHref
        ? (key: string) => {
            const scene = opened.manifest.scenes.find((s) => s.id === key);
            const snapshot = session?.snapshot();
            const at = snapshot?.state
              ? snapshot.nav.hashFor(snapshot.state)
              : null;
            editSceneFromPlayer(
              opened.storyId,
              {
                sceneId: key.split("/")[0] ?? key,
                editor:
                  scene && "type" in scene && scene.type === "slide"
                    ? "slide"
                    : "map",
                at:
                  (at ? sceneAtOf(at, opened.storyId) : null) ??
                  encodeURIComponent(key),
              },
              studioHref,
            );
          }
        : undefined,
    [studioHref, opened, session],
  );
  return (
    <PageFrame
      mode="explore"
      ready={state !== null && sceneShown}
      title={plainSlideText(opened.manifest.title)}
    >
      {/* DG-411 (fix round 1): inside the hosted document page nothing sits above the page: the
        document bar shows the draft and save state, once (`ui-controls.md`). */}
      {opened.embedded || view === "scene" ? null : (
        <ExploreBar
          empty={opened.manifest.scenes.length === 0}
          studioHref={studioHref}
        />
      )}
      <div className="min-h-0 flex-1">
        {session ? (
          <ExploreMode
            session={session}
            studioHref={studioHref}
            picture={picture}
            info={info}
            readStructure={opened.readStructure}
            {...(downloadPdf ? { onDownloadPdf: downloadPdf } : {})}
            draft={version.startsWith("revision")}
            {...(opened.manifest.scenes.length ? { onPlayWith: play } : {})}
            {...(editScene ? { onEditScene: editScene } : {})}
          />
        ) : null}
      </div>
      {/* DG-295 S2: the More menu's Check readiness opens this sheet; an editor's only. */}
      {studioHref ? (
        <StoryPageReadiness
          storyId={opened.storyId}
          view={version}
          manifest={opened.manifest}
          studioHref={studioHref}
          phone={phone}
        />
      ) : null}
    </PageFrame>
  );
}

/**
 * DG-364: the other ways to play (presenter view, rehearse) from the reader: the page's caret
 * beside Play and the scene's own bar. Everyone who may read may present (P37), so nothing here
 * asks for a permission. The reader's state names the scene, so the presenter opens where the
 * reader is; on the storyline page, at the start of the chosen route.
 */
function usePlayLauncher({
  storyId,
  session,
  view,
  manifest,
  prepareSources,
}: {
  storyId: string;
  session: ExploreSession | null;
  view: ManifestView;
  manifest: StoryManifest;
  prepareSources?: (manifest: StoryManifest) => Promise<SceneSources>;
}) {
  const launching = useRef(false);
  return useCallback(
    async (mode: PlayMode, routeId?: string) => {
      if (launching.current) return;
      launching.current = true;
      try {
        if (routeId) session?.selectRoute(routeId);
        const snapshot = session?.snapshot();
        await launchStory(storyId, {
          preparation: {
            view,
            revisionId: manifest.revisionId,
            publicationId: manifest.publicationId,
            prepareSources,
          },
          expected: snapshot?.manifest ?? manifest,
          state: snapshot?.view === "scene" ? snapshot.state : null,
          selectedRoute: routeId ?? snapshot?.selectedRoute,
          mode:
            mode === "autoplay"
              ? AUTOPLAY_PARAM
              : mode === "rehearse"
                ? REHEARSE_PARAM
                : PRESENT_PARAM,
        });
      } catch (error) {
        toast.error("Presentation could not start", {
          description: error instanceof Error ? error.message : "Try again.",
          ...(isStoryVersionChanged(error)
            ? { action: { label: "Refresh story", onClick: refreshStory } }
            : {}),
        });
      } finally {
        launching.current = false;
      }
    },
    [storyId, session, view, manifest, prepareSources],
  );
}

/**
 * The page bar above the storyline page: "Open in studio" when the person's own document read
 * says they may edit (`useStudioHref`, read once by the route). DG-364: Play and its caret are on
 * the page itself. DG-411 (RS-32 v2, a state is shown once): reading no longer repeats which
 * version it reads (Draft, Published version); "Private draft" and "Saved" belong to the
 * document bar.
 */
function ExploreBar({
  empty,
  studioHref,
}: {
  empty: boolean;
  studioHref: string | null;
}) {
  return (
    <div
      role="toolbar"
      aria-label={STORY_MODE_LABELS.bar}
      data-slot="story-page-bar"
      className="flex shrink-0 items-center justify-end gap-2 border-b border-border px-4 py-1.5"
    >
      {studioHref && !empty ? (
        <Button asChild type="button" size="sm" variant="outline">
          <a href={studioHref} data-story-action="studio">
            {EXPLORE_LABELS.openInStudio}
          </a>
        </Button>
      ) : null}
    </div>
  );
}

function HostedAudience(props: AudienceSurfaceProps) {
  const [follower, setFollower] = useState<AudienceFollower | null>(null);
  const [opened] = useState(props);
  const sessionId = presentationSessionFromHash(opened.hash);
  useEffect(() => {
    if (!sessionId) return;
    const created = createAudienceFollower({
      storyId: opened.storyId,
      sessionId,
      manifest: opened.manifest,
      adapterFor: sceneAdapter(opened.adapters),
      refetch: opened.refetch,
      readWaitingScreen: opened.readWaitingScreen,
    });
    setFollower(created);
    // Closing the window tells the presenter at once (as `mountAudienceWindow` does).
    const bye = () => created.link?.close();
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
      created.dispose();
    };
  }, [opened, sessionId]);
  if (!sessionId)
    return (
      <div data-slot="audience-session-unavailable">
        <StatePanel
          kind="error"
          title="Presentation session unavailable"
          description="Open an audience window from the presenter to join its presentation."
        />
      </div>
    );
  return follower ? <AudienceWindow follower={follower} /> : null;
}

/**
 * DG-371: the story playing by itself. The session starts where the launch left the reader (the
 * Play caret's route), else at the address's scene and route, else the default route's first
 * stop; it reads only the explore manifest the route fetched.
 */
function HostedAutoplay(props: StorySurfaceProps) {
  const [opened] = useState(props);
  const [live, setLive] = useState<{
    session: PresenterSession;
    controller: AutoplayController;
  } | null>(null);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    const request = autoplayOf(opened.hash);
    const nav = createNavigator(opened.manifest);
    const initialState =
      storyLaunchState(opened.storyId) ??
      autoplayStartState(nav, opened.hash) ??
      undefined;
    const session = createPresenterSession({
      manifest: opened.manifest,
      adapterFor: sceneAdapter(opened.adapters),
      rehearse: true,
      persist: false,
      ...(initialState ? { initialState } : {}),
      refetch: opened.refetch,
      ...(opened.onAdapterError
        ? { onAdapterError: opened.onAdapterError }
        : {}),
    });
    const controller = createAutoplayController({
      session,
      manifest: opened.manifest,
      loop: Boolean(request?.loop),
    });
    let current = true;
    setLive({ session, controller });
    void controller.start().then(() => {
      if (current) setStarted(true);
    });
    return () => {
      current = false;
      setStarted(false);
      controller.dispose();
      session.dispose();
    };
  }, [opened]);
  const onLeave = useCallback(() => closeToStoryPage(opened.storyId), [opened]);
  return (
    <PageFrame
      mode="present"
      ready={Boolean(live) && started}
      title={plainSlideText(opened.manifest.title)}
    >
      {live ? (
        <AutoplayView
          session={live.session}
          controller={live.controller}
          onLeave={onLeave}
        />
      ) : null}
    </PageFrame>
  );
}

/** The hosted app's story modes (`src/app.tsx`). */
export const HOSTED_STORY_MODES: StoryModeSurfaces = {
  present: (props) => <HostedPresent {...props} />,
  explore: (props) => <HostedExplore {...props} />,
  audience: (props) => <HostedAudience {...props} />,
  autoplay: (props) => <HostedAutoplay {...props} />,
};
