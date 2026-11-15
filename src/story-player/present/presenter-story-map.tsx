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
import type {
  StudioContext,
  StudioExtensions,
} from "../../story-studio/extensions";
import { isPlaceholder, type ReadableScene } from "../manifest";
import type { ScenePicture } from "../explore/opening";
import type { PresenterSession } from "./presenter-session";
import { presenterMapModel, presenterMapTarget } from "./presenter-map-model";

export function PresenterStoryMap({
  session,
  readStructure,
  scenePicture,
  livePicture,
}: {
  session: PresenterSession;
  scenePicture?: ScenePicture;
  /**
   * A readable scene drawn in the browser (owner report 2026-11-15: real slides on the map, not
   * sketches), or null to leave it to `scenePicture`. `lens`: the lens the scene asks for.
   */
  livePicture?: (
    entry: ReadableScene,
    lens: "technical" | "visual",
  ) => ReactNode | null;
  readStructure?: (signal?: AbortSignal) => Promise<PresenterStructure | null>;
}) {
  const snap = useSyncExternalStore(session.subscribe, session.snapshot);
  const manifest = session.nav().manifest;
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
    () => presenterMapModel(manifest, snap.state.route, source?.story),
    [manifest, snap.state.route, source],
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
  const unavailable =
    snap.ended || snap.unavailable || snap.displaced || snap.busy;
  const navigate = (key: string) => {
    if (unavailable) return;
    const target = presenterMapTarget(model, key);
    const scene = manifest.scenes.find((s) => s.id === target);
    if (target && scene) void session.show(target);
  };
  useEffect(() => {
    for (const section of ancestorsOf(model, snap.state.node))
      studioActions.setCollapsed(path, section, false);
    studioActions.select(path, snap.state.node, "follow");
  }, [path, model, snap.state.node]);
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
      data-slot="present-story-map"
      data-current-scene={snap.state.node}
      className="h-full min-h-0 w-full"
    >
      <StudioMap
        path={path}
        context={context}
        extensions={extensions}
        readOnly
        canInsert={false}
        onNavigate={navigate}
        currentScene={snap.state.node}
        parsedSlides={parsedSlides}
      />
    </div>
  );
}
