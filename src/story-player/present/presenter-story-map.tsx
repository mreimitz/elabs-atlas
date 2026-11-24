/** Read-only reuse of the studio map, with navigation through the presenter's one controller. */
import {
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { PresenterStructure } from "../page/scene-sources";
import { StudioMap } from "../../story-studio/studio-map";
import { studioActions, useStudioState } from "../../story-studio/studio-store";
import { ancestorsOf } from "../../story-studio/studio-model";
import { NAVIGATOR } from "../../story-studio/navigator-layout";
import type {
  StudioContext,
  StudioExtensions,
} from "../../story-studio/extensions";
import {
  isPlaceholder,
  type ReadableScene,
  type StoryManifest,
} from "../manifest";
import type { ScenePicture } from "../explore/opening";
import type { PresenterSession } from "./presenter-session";
import { presenterMapModel, presenterMapTarget } from "./presenter-map-model";

/**
 * A readable scene drawn in the browser (owner report 2026-11-15: real slides on the map, not
 * sketches), or null to leave it to `scenePicture`. `lens`: the lens the scene asks for.
 */
export type LiveScenePicture = (
  entry: ReadableScene,
  lens: "technical" | "visual",
) => ReactNode | null;

export interface StoryMapViewProps {
  readonly manifest: StoryManifest;
  /** The route the map draws as its main lane (the default route when null). */
  readonly routeId: string | null;
  /** The scene shown as current (selected and its sections expanded); none on a reader's map. */
  readonly currentScene?: string | null;
  readonly scenePicture?: ScenePicture;
  readonly livePicture?: LiveScenePicture;
  readStructure?: (signal?: AbortSignal) => Promise<PresenterStructure | null>;
  /** Opens a playable scene (a section's first playable member when a section is chosen). */
  onOpen(key: string): void;
  /** Navigation is off (presenter: ended, displaced or busy). */
  readonly disabled?: boolean;
  /** The wrapper's `data-slot`. */
  readonly slot?: string;
  /**
   * DG-413: draw the map as the story's navigator (compact scenes on `routeId`'s line, opened on
   * and following `currentScene`), as the presenter does.
   */
  readonly navigator?: boolean;
  /** The navigator's room from the pane's sides to its frames (`StudioMap`'s `navigatorInset`). */
  readonly navigatorInset?: number;
  /**
   * DG-413: draw `routeId` as the story page's Flow tab draws it (its line, read only), the same
   * flow canvas the page edits.
   */
  readonly flow?: boolean;
}

/**
 * DG-360: the story map shared by the presenter and the reader's route view. It reads the
 * authorized manifest (no presenter notes; slides arrive without notes) and never edits.
 */
export function StoryMapView({
  manifest,
  routeId,
  currentScene = null,
  scenePicture,
  livePicture,
  readStructure,
  onOpen,
  disabled = false,
  slot = "present-story-map",
  navigator = false,
  navigatorInset,
  flow = false,
}: StoryMapViewProps) {
  const instance = useId();
  const path = `presenter-map:${manifest.story}:${instance}`;
  const state = useStudioState(path);
  useEffect(() => () => studioActions.forget(path), [path]);
  const [source, setSource] = useState<PresenterStructure | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    void readStructure?.(abort.signal)
      .then((story) => {
        if (!abort.signal.aborted) setSource(story);
      })
      .catch(() => {
        // The authorized manifest still supplies a usable lane if source grouping cannot load.
      });
    return () => abort.abort();
  }, [readStructure]);
  const model = useMemo(
    () => presenterMapModel(manifest, routeId, source?.story),
    [manifest, routeId, source],
  );
  const parsedSlides = useMemo(() => {
    const readable = new Set(
      manifest.scenes
        .filter((scene) => !isPlaceholder(scene))
        .map((scene) => scene.id),
    );
    return (
      source?.slides.filter((slide) =>
        readable.has(slide.attributes.id ?? ""),
      ) ?? []
    );
  }, [source, manifest]);
  const navigate = (key: string) => {
    if (disabled) return;
    const target = presenterMapTarget(model, key);
    const scene = manifest.scenes.find((s) => s.id === target);
    if (target && scene) onOpen(target);
  };
  useEffect(() => {
    if (!currentScene) return;
    for (const section of ancestorsOf(model, currentScene))
      studioActions.setCollapsed(path, section, false);
    studioActions.select(path, currentScene, "follow");
  }, [path, model, currentScene]);
  const context: StudioContext = {
    path,
    text: "",
    model,
    editable: false,
    selection: state.selection,
    apply: () => false,
    propose: () => false,
    select: (id) => studioActions.select(path, id),
    open: navigate,
    announce: (message) => studioActions.announce(path, message),
  };
  const extensions: StudioExtensions = {
    sceneThumbnail:
      scenePicture || livePicture
        ? (scene) => {
            if (!scene.id) return null;
            const entry = manifest.scenes.find((s) => s.id === scene.id);
            const live =
              entry && !isPlaceholder(entry)
                ? livePicture?.(
                    entry,
                    scene.entry?.lens === "visual" ? "visual" : "technical",
                  )
                : null;
            return live ?? scenePicture?.(scene.id, 292) ?? null;
          }
        : undefined,
    sceneAccess: (scene) => {
      const entry = manifest.scenes.find((s) => s.id === scene.id);
      return entry && !isPlaceholder(entry) ? "available" : "restricted";
    },
  };
  return (
    <div
      data-slot={slot}
      data-current-scene={currentScene ?? undefined}
      className="h-full min-h-0 w-full"
    >
      <StudioMap
        path={path}
        context={context}
        extensions={extensions}
        readOnly
        canInsert={false}
        onNavigate={navigate}
        currentScene={currentScene ?? undefined}
        parsedSlides={parsedSlides}
        navigator={navigator}
        navigatorInset={navigatorInset}
        route={routeId}
        flow={flow}
      />
    </div>
  );
}

export function PresenterStoryMap({
  session,
  readStructure,
  scenePicture,
  livePicture,
}: {
  session: PresenterSession;
  scenePicture?: ScenePicture;
  livePicture?: LiveScenePicture;
  readStructure?: (signal?: AbortSignal) => Promise<PresenterStructure | null>;
}) {
  const snap = useSyncExternalStore(session.subscribe, session.snapshot);
  const manifest = session.nav().manifest;
  return (
    <StoryMapView
      manifest={manifest}
      routeId={snap.state.route}
      currentScene={snap.state.node}
      scenePicture={scenePicture}
      livePicture={livePicture}
      readStructure={readStructure}
      disabled={snap.ended || snap.unavailable || snap.displaced || snap.busy}
      navigator
      navigatorInset={NAVIGATOR.flush}
      onOpen={(target) => void session.go(target)}
    />
  );
}
