/**
 * DG-290b: the image scene adapter (DG-290 scope 3). The Image asset's one picture, by its
 * authorized route only: the fixed revision's (`/api/v1/assets/{id}/content?revisionId=`) or the
 * publication's (`/api/v1/publications/{id}/assets/{id}/content`), read through the same
 * snapshot calls and address rule as the asset's own page (`image-asset-page.ts`); a snapshot
 * address that names another scope is never followed. `object-fit` is the authored fit; the
 * authored `alt` is the picture's text and the scene's accessible description.
 *
 * States: loading (until the picture has drawn), ready, and the static fallback when the
 * picture does not load. A scene the manifest does not let the stage show gets the placeholder.
 * No beats, no capture: an image has no transient state, so entering it again is its entry state.
 */
import type { ManagedClient } from "../../managed/client";
import {
  linkedImage,
  pictureAddress,
  type LinkedImage,
  type PictureSource,
} from "../../managed/image-asset-page";
import {
  SCENE_CAPABILITIES,
  showableScene,
  type AdapterScene,
  type SceneAdapter,
  type SceneEntryState,
  type StaticFallback,
} from "../adapter";
import { placeholderForScene } from "../placeholder-adapter";
import type { ReadableScene } from "../manifest";
import {
  MEDIA_SCENE_LABELS,
  SceneFallbackPanel,
  SceneLoading,
  StageSurface,
  describeScene,
  fallbackOf,
  mountScene,
  type SceneMount,
} from "./media-scene";

export type ImageSceneClient = Pick<
  ManagedClient,
  "revisionImages" | "publicationImages"
>;

export interface ImageSceneOptions {
  readonly entry: SceneEntryState;
  /** Defaults to the hosted client. */
  readonly client?: ImageSceneClient;
}

/** The picture source of the scene's fixed revision: the publication when it was read through one. */
export function imageSourceOf(
  scene: AdapterScene,
): Extract<PictureSource, { kind: "revision" | "publication" }> {
  if (scene.publicationId)
    return { kind: "publication", publicationId: scene.publicationId };
  return {
    kind: "revision",
    documentId: scene.documentId,
    revisionId: scene.revisionId,
  };
}

async function defaultClient(): Promise<ImageSceneClient> {
  const { managedClient } = await import("../../managed/store");
  return managedClient();
}

type PictureView = "loading" | "ready" | "failed";

export function createImageAdapter(
  scene: ReadableScene,
  options: ImageSceneOptions,
): SceneAdapter {
  const shown = showableScene(scene);
  if (!shown) return placeholderForScene(scene);
  return createPictureAdapter(shown, options);
}

function createPictureAdapter(
  scene: AdapterScene,
  options: ImageSceneOptions,
): SceneAdapter {
  const alt = options.entry.alt?.trim() ?? "";
  const fit = options.entry.fit === "cover" ? "cover" : "contain";
  const description = describeScene(scene, alt);
  let address: string | null = null;
  let mount: SceneMount | null = null;
  let view: PictureView = "loading";

  // Once load has found the picture's address, the fallback shows it too, unless its bytes failed.
  const fallback = (): StaticFallback | null =>
    fallbackOf(scene, view === "failed" ? null : address);

  const draw = () => {
    if (!mount || !address) return;
    mount.draw(
      <StageSurface
        scene={scene}
        kind="image"
        state={view}
        description={description}
      >
        {view === "failed" ? (
          <SceneFallbackPanel
            reason={MEDIA_SCENE_LABELS.imageCannotShow}
            fallback={fallback()}
          />
        ) : (
          <>
            {view === "loading" ? (
              <div className="absolute inset-0">
                <SceneLoading title={scene.title} description={description} />
              </div>
            ) : null}
            <img
              data-slot="image-scene-picture"
              src={address}
              alt={alt}
              data-fit={fit}
              style={{ objectFit: fit }}
              className={
                view === "ready"
                  ? "size-full min-h-0 min-w-0"
                  : "size-full min-h-0 min-w-0 opacity-0"
              }
              onLoad={() => {
                view = "ready";
                draw();
              }}
              onError={() => {
                view = "failed";
                draw();
              }}
            />
          </>
        )}
      </StageSurface>,
    );
  };

  return {
    capabilities: SCENE_CAPABILITIES.image,

    async load(signal) {
      const source = imageSourceOf(scene);
      const client = options.client ?? (await defaultClient());
      const images: LinkedImage[] =
        source.kind === "revision"
          ? await client.revisionImages(
              source.documentId,
              source.revisionId,
              signal,
            )
          : await client.publicationImages(source.publicationId, signal);
      const image = linkedImage(images);
      address = image ? pictureAddress(source, image) : null;
      if (!address) throw new Error(`image scene ${scene.id}: no picture`);
    },

    render(container) {
      if (!address) throw new Error(`image scene ${scene.id}: not loaded`);
      mount = mountScene(container, "image-scene-root");
      draw();
    },

    focus() {
      mount?.host
        .querySelector<HTMLElement>('[data-slot="scene-stage"]')
        ?.focus({ preventScroll: true });
    },

    pause() {},

    dispose() {
      mount?.unmount();
      mount = null;
    },

    staticFallback: fallback,
    accessibleDescription: () => description,
  };
}
