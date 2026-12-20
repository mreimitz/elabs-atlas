/**
 * DG-289: the app route of the story player, `#story/<uuid>[/<scene>[/<beat>]][&present]`
 * (`src/routes/use-hash.ts`). Hosted only. It reads the story's session manifest (DG-288) with
 * the mode the URL names, reads the envelope entries the scenes need (`scene-sources.ts`),
 * then mounts the story page with the app's adapter registry.
 *
 * States: reading (the shared loading panel), refused or failed (the shared error panel with
 * Retry; a session that ended goes to the sign-in screen through `noteAuthRefusal`), ready.
 *
 * Given `modes` (the hosted app passes `HOSTED_STORY_MODES`, `story-modes.tsx`), the ready page
 * is the mode's own surface: Present, its audience window (`&present=audience`, read with
 * `mode=explore`) or Explore. Without `modes` it is the story page with its slots.
 */
import type { StoryByline } from "../explore/explore-model";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createElement } from "react";
import { ThemeProvider, useTheme } from "@elabs-ai/components-tokens";
import { Button, StatePanel, TooltipProvider } from "@elabs-ai/components-ui";
import type { Route } from "../../routes/use-hash";
import { modeActions } from "../../shell/mode-store";
import { managedPath } from "../../state/managed-path";
import { updateExternalDocument } from "../../state/external-documents";
import {
  assertStoryVersion,
  storyRevisionFromHash,
  storyViewFromHash,
  storyLaunchManifest,
  storyLaunchSources,
  refreshStory,
} from "./story-launch";
import { managedClient } from "../../managed/store";
import type { StoryManifest } from "../manifest";
import { createAdapterRegistry } from "./adapter-registry";
import {
  endOnLoss,
  fetchStoryManifest,
  fetchStoryManifestForReader,
  type ManifestView,
  type StoryMode,
} from "./manifest-client";
import {
  createHostedSceneSources,
  type DrawSlideEmbeds,
  type SceneSources,
} from "./scene-sources";
import { sceneThemeProps } from "./scene-theme";
import { StoryPage, type StoryPageSlots } from "./story-page";
import {
  asksForPresenter,
  isAudienceHash,
  isRehearseHash,
  type StoryModeSurfaces,
} from "./story-modes";
import { isAutoplayHash } from "../autoplay/timing";
import { useStudioHref } from "./story-studio-link";
import { isStoryVersionChanged } from "./story-version";
import { useHashJumps } from "./use-hash-jumps";

export const STORY_ROUTE_LABELS = {
  loading: "Opening story…",
  failed: "This story could not be opened",
  retry: "Try again",
  refresh: "Refresh story",
  lost: "You can no longer read this story.",
} as const;

export interface StoryRouteProps {
  readonly route: Extract<Route, { kind: "story" }>;
  /** DG-291 and DG-292 pass their mode surfaces here (see `StoryPageSlots`). */
  readonly slots?: StoryPageSlots;
  /** DG-224: the slides' embed drawer; the app passes `drawHostedSlideEmbeds` (hosted figures). */
  readonly drawEmbeds?: DrawSlideEmbeds;
  /** DG-291 / DG-292: the modes' own surfaces; given, they replace the story page. */
  readonly modes?: StoryModeSurfaces;
  readonly embedded?: boolean;
  readonly expectedRevisionId?: string;
  readonly expectedPublicationId?: string;
  /** DG-411: the document record's owner, last saved and name, for the story page. */
  readonly byline?: StoryByline;
}

type Load =
  | { kind: "loading" }
  | { kind: "failed"; message: string; versionChanged?: boolean }
  | { kind: "ready"; manifest: StoryManifest; sources: SceneSources }
  /** The audience window whose own session may not read the story. */
  | { kind: "audience-lost"; sources: SceneSources };

const lostStatus = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 403 || status === 404;
};

export function StoryRoute({
  route,
  slots,
  drawEmbeds,
  modes,
  embedded,
  expectedRevisionId,
  expectedPublicationId,
  byline,
}: StoryRouteProps) {
  // Rehearse (`&rehearse`) is Present without an audience window: the presenter's read, with
  // notes. The route grammar reads it as no `present`, so the hash decides, once at mount.
  const [rehearse] = useState(
    () =>
      Boolean(modes) && !route.present && isRehearseHash(window.location.hash),
  );
  const mode: StoryMode = route.present || rehearse ? "present" : "explore";
  // DG-371: the story playing by itself (`&autoplay`) reads as the audience window does
  // (Explore's manifest, no notes) and shows its own surface; decided once at mount.
  const [autoplay] = useState(
    () =>
      Boolean(modes?.autoplay) &&
      mode === "explore" &&
      isAutoplayHash(window.location.hash),
  );
  // The audience window holds no notes: it reads the manifest as Explore does.
  const [audience] = useState(
    () =>
      Boolean(modes) &&
      mode === "present" &&
      isAudienceHash(window.location.hash),
  );
  const readMode: StoryMode = audience ? "explore" : mode;
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const inherited = useTheme();
  const jumps = useHashJumps();
  // Read once per story, not per mode surface: a hash jump remounts the surface.
  const studioHref = useStudioHref(
    route.id,
    Boolean(modes) && mode === "explore" && !audience && !autoplay,
  );
  // The view the open read succeeded with: the recheck asks the same one (published or draft).
  const view = useRef<ManifestView>("publication-live");

  useEffect(() => {
    const abort = new AbortController();
    setLoad({ kind: "loading" });
    void (async () => {
      try {
        const requestedView =
          route.view ?? storyViewFromHash(window.location.hash);
        const preparedSources =
          !audience && mode === "present"
            ? storyLaunchSources(route.id)
            : undefined;
        const prepared =
          !audience && mode === "present"
            ? storyLaunchManifest(route.id)
            : undefined;
        const read = prepared
          ? {
              manifest: prepared,
              view: requestedView ?? ("publication-live" as ManifestView),
            }
          : requestedView
            ? {
                manifest: await fetchStoryManifest(route.id, {
                  mode: readMode,
                  view: requestedView,
                  signal: abort.signal,
                }),
                view: requestedView,
              }
            : await fetchStoryManifestForReader(route.id, {
                mode: readMode,
                signal: abort.signal,
              });
        const expectedRevision =
          expectedRevisionId ?? storyRevisionFromHash(window.location.hash);
        if (expectedRevision)
          assertStoryVersion(read.manifest, {
            view: read.view,
            revisionId: expectedRevision,
            publicationId: expectedPublicationId,
          });
        const manifest = read.manifest;
        view.current = read.view;
        if (!audience) {
          modeActions.addTab(managedPath(route.id));
          if (!embedded)
            updateExternalDocument(managedPath(route.id), {
              title: manifest.title,
              kind: "story",
            });
        }
        const sources =
          preparedSources ??
          createHostedSceneSources({
            client: managedClient(),
            view: read.view,
            ...(drawEmbeds ? { drawEmbeds } : {}),
          });
        if (!preparedSources) await sources.prepare(manifest, abort.signal);
        if (!abort.signal.aborted)
          setLoad({ kind: "ready", manifest, sources });
      } catch (error) {
        if (abort.signal.aborted) return;
        if (audience && lostStatus(error)) {
          setLoad({
            kind: "audience-lost",
            sources: createHostedSceneSources({ client: managedClient() }),
          });
          return;
        }
        setLoad({
          kind: "failed",
          versionChanged: isStoryVersionChanged(error),
          message:
            error instanceof Error && error.message
              ? error.message
              : STORY_ROUTE_LABELS.failed,
        });
      }
    })();
    return () => abort.abort();
    // The hash's scene changes as the reader moves; only the story and the mode reopen it.
  }, [
    route.id,
    route.view,
    readMode,
    mode,
    audience,
    attempt,
    drawEmbeds,
    expectedRevisionId,
    expectedPublicationId,
    embedded,
  ]);

  const {
    themeDefinitions,
    theme,
    motionPreference,
    decoration,
    density,
    register,
  } = inherited;
  const providers = useCallback(
    (children: ReactNode) =>
      createElement(ThemeProvider, {
        ...sceneThemeProps({
          themeDefinitions,
          theme,
          motionPreference,
          decoration,
          density,
          register,
        }),
        children: createElement(TooltipProvider, null, children),
      }),
    [themeDefinitions, theme, motionPreference, decoration, density, register],
  );

  // The same read again (same mode, same view), for a mode that handles a refusal itself.
  const refetch = useCallback(
    () => fetchStoryManifest(route.id, { mode: readMode, view: view.current }),
    [route.id, readMode],
  );
  // A recheck that finds the reader has lost the story ends the session in the error panel.
  const reread = useCallback(
    () =>
      endOnLoss(refetch, () =>
        setLoad({
          kind: "failed",
          message: STORY_ROUTE_LABELS.lost,
        }),
      ),
    [refetch],
  );

  const adapters = useMemo(
    () =>
      load.kind === "ready" || load.kind === "audience-lost"
        ? (signals: Parameters<typeof createAdapterRegistry>[0]["signals"]) =>
            createAdapterRegistry({
              sources: load.sources,
              providers,
              signals,
              // DG-620: the audience window is a projection; its board shows no zoom controls.
              ...(audience ? { projection: true } : {}),
            })
        : null,
    [load, providers, audience],
  );

  const onAdapterError = (key: string) =>
    console.warn(`story scene failed: ${key}`);
  if (modes && adapters && load.kind === "audience-lost")
    return (
      <Fragment key={jumps}>
        {modes.audience({
          storyId: route.id,
          manifest: null,
          adapters,
          hash: window.location.hash,
          refetch,
          reread,
          onAdapterError,
        })}
      </Fragment>
    );
  if (modes && adapters && load.kind === "ready") {
    const props = {
      storyId: route.id,
      manifest: load.manifest,
      adapters,
      previewAdapters: (
        signals: Parameters<typeof createAdapterRegistry>[0]["signals"],
      ) =>
        createAdapterRegistry({
          sources: load.sources,
          providers,
          signals,
          slideMode: "render",
          still: true,
        }),
      readStructure: load.sources.structure,
      prepareSources: load.sources.prepareForPresentation,
      readWaitingScreen: load.sources.readWaitingScreen,
      hash: window.location.hash,
      refetch,
      reread,
      onAdapterError,
      studioHref,
      view: view.current,
      embedded,
      ...(byline ? { byline } : {}),
      ...(rehearse ? { rehearse } : {}),
    };
    // A presenter tab whose hash no longer asks for Present or Rehearse (Close, Back) is
    // leaving for the story page the app mounts next: it must not reopen a presenter session
    // at the new hash, which would write `&present` back before the app sees the change.
    const leaving =
      (!audience &&
        mode === "present" &&
        !asksForPresenter(window.location.hash)) ||
      (autoplay && !isAutoplayHash(window.location.hash));
    // Keyed on the hash jumps: a link to another scene reopens the mode's session there.
    return (
      <Fragment key={jumps}>
        {leaving
          ? null
          : audience
            ? modes.audience(props)
            : autoplay && modes.autoplay
              ? modes.autoplay(props)
              : mode === "present"
                ? modes.present(props)
                : modes.explore(props)}
      </Fragment>
    );
  }
  if (load.kind === "ready" && adapters)
    return (
      <StoryPage
        key={jumps}
        manifest={load.manifest}
        mode={mode}
        adapters={adapters}
        hash={window.location.hash}
        reread={reread}
        onAdapterError={onAdapterError}
        {...(slots ? { slots } : {})}
      />
    );
  return (
    <div
      data-slot="story-route"
      data-state={load.kind}
      className="grid h-full min-h-0 w-full place-items-center bg-background p-6 text-foreground"
    >
      {load.kind === "loading" ? (
        <StatePanel
          kind="loading"
          title={STORY_ROUTE_LABELS.loading}
          className="w-full max-w-lg"
        />
      ) : (
        <StatePanel
          kind="error"
          title={STORY_ROUTE_LABELS.failed}
          description={load.kind === "failed" ? load.message : undefined}
          className="w-full max-w-lg"
          actions={
            load.kind === "failed" && load.versionChanged ? (
              <Button data-story-action="refresh" onClick={refreshStory}>
                {STORY_ROUTE_LABELS.refresh}
              </Button>
            ) : (
              <Button onClick={() => setAttempt((n) => n + 1)}>
                {STORY_ROUTE_LABELS.retry}
              </Button>
            )
          }
        />
      )}
    </div>
  );
}
