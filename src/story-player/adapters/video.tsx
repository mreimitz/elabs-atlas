/**
 * DG-290b: the video scene adapter (DG-290 scope 5; owner decision 2026-11-06, RS-26 study 7
 * option (c), outside link first). The video is an outside `https:` file with a poster, played
 * natively in the reader's browser under the hosted policy's `media-src 'self' https:`; uploads
 * are a later item.
 *
 * - Before play: the poster, the title and Play video. No `<video>` element exists yet, so nothing
 *   of the video is requested before a deliberate Play; the poster is an image.
 * - Playing: the native player (its own controls and keys), started at the authored `start` and
 *   paused at `end`. A caption track, when given, can be turned on and off from the scene's bar.
 * - Leaving the scene (`pause`) pauses it, keeps the position, removes the source and calls
 *   `load()`, which ends any unfinished download (study 7 result 6), and removes the element.
 * - Return (`restore` with the capture) shows the poster with "Resume at m:ss": it never plays by
 *   itself. Resume plays from that position. Any other entry opens at the authored start.
 * - Captions (owner decision 2026-11-06: allowed on linked videos). A caption track makes the
 *   player read the video and the track with CORS (`crossorigin`), the only way a browser loads a
 *   track from another origin. When the site does not allow that (the video fails under CORS, or
 *   the track fails), the video still plays, without captions: the player is drawn again without
 *   `crossorigin` at the same position, the Captions control goes, and, when the chrome says the
 *   viewer is an author (`authorNotes`), the scene's bar says why.
 * - The poster is the fallback wherever the video cannot play: an address that is not `https:`,
 *   a missing source, a playback error. The fallback offers the address in a new tab.
 * - The scene's bar (outside the player) holds the captions toggle; the chrome's controls stay
 *   outside the stage, so Escape inside the player is never the only way out.
 * - Reduced motion changes nothing for video: it only ever plays on a deliberate press.
 */
import { Button, Heading, Text } from "@elabs-ai/components-ui";
import { outsideLinkAttributes } from "../../links/link-navigation";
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
  StageSurface,
  clockOf,
  describeScene,
  entryLatch,
  fallbackOf,
  httpsAddress,
  mountScene,
  type SceneMount,
} from "./media-scene";

export interface VideoSceneOptions {
  readonly entry: SceneEntryState;
  /**
   * The viewer can edit the story (the chrome knows): notes meant for the author, such as
   * captions the video's site does not let Atlas read, are shown in the scene's bar.
   */
  readonly authorNotes?: boolean;
}

/** The capture of a video scene: where it was when it was left. */
export interface VideoCapture {
  readonly kind: "video";
  readonly position: number;
}

export type VideoView = "poster" | "playing" | "resume" | "fallback";

/** Captions: none authored, offered, or authored but not readable from the video's site. */
export type VideoCaptions = "none" | "offered" | "blocked";

export interface VideoSceneAdapter extends SceneAdapter {
  view(): VideoView;
  captions(): VideoCaptions;
  /** The position kept for Resume, in seconds. */
  position(): number;
}

const isVideoCapture = (value: unknown): value is VideoCapture =>
  typeof value === "object" &&
  value !== null &&
  (value as { kind?: unknown }).kind === "video" &&
  Number.isFinite((value as { position?: unknown }).position);

const seconds = (value: number | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;

export function createVideoAdapter(
  scene: ReadableScene,
  options: VideoSceneOptions,
): SceneAdapter {
  const shown = showableScene(scene);
  if (!shown) return placeholderForScene(scene);
  return createPlayableVideoAdapter(shown, options);
}

function createPlayableVideoAdapter(
  scene: AdapterScene,
  options: VideoSceneOptions,
): VideoSceneAdapter {
  const { entry } = options;
  const src = httpsAddress(entry.src)?.href ?? null;
  const poster = httpsAddress(entry.poster)?.href ?? null;
  // A caption track is an https address too (read with CORS, see the player below).
  const caption = httpsAddress(entry.caption?.trim())?.href ?? null;
  const start = seconds(entry.start) ?? 0;
  const endAt = seconds(entry.end);
  const end = endAt !== null && endAt > start ? endAt : null;
  const description = describeScene(scene, scene.fallback);
  const latch = entryLatch();
  let mount: SceneMount | null = null;
  let view: VideoView = src ? "poster" : "fallback";
  let position = start;
  let captionsOn = false;
  /** The video failed while read with CORS: it plays again without `crossorigin` and captions. */
  let corsRefused = false;
  /** The caption track failed to load; the video plays on. */
  let trackFailed = false;
  const captionsState = (): VideoCaptions =>
    !caption ? "none" : corsRefused || trackFailed ? "blocked" : "offered";
  /** Read with CORS only while captions may still load. */
  const cors = () => caption !== null && !corsRefused;

  const fallback = (): StaticFallback | null => fallbackOf(scene, poster);

  const video = () =>
    mount?.host.querySelector<HTMLVideoElement>('[data-slot="video-player"]') ??
    null;
  const stage = () =>
    mount?.host.querySelector<HTMLElement>('[data-slot="scene-stage"]') ?? null;

  const applyCaptions = () => {
    // `textTracks` is absent where media is not implemented (a DOM without a player).
    const tracks = video()?.textTracks as TextTrackList | undefined;
    const track = tracks && tracks.length > 0 ? tracks[0] : undefined;
    if (track) track.mode = captionsOn ? "showing" : "hidden";
  };

  /** Pauses, keeps the position, drops the source and ends the download (study 7 result 6). */
  const stopVideo = () => {
    const el = video();
    if (!el) return;
    if (Number.isFinite(el.currentTime) && el.currentTime > 0)
      position = el.currentTime;
    el.pause();
    el.removeAttribute("src");
    el.load();
  };

  const play = () => {
    if (!src) return;
    view = "playing";
    draw();
    const el = video();
    if (!el) return;
    el.currentTime = position;
    applyCaptions();
    el.play().catch(() => {
      // Only a press starts playback, so a refusal here means the source cannot play.
      if (view === "playing" && video() === el) {
        stopVideo();
        view = "fallback";
        draw();
      }
    });
  };

  const draw = () => {
    if (!mount) return;
    mount.draw(
      <StageSurface
        scene={scene}
        kind="video"
        state={view}
        description={description}
      >
        {captionsState() === "offered" && view !== "fallback" ? (
          <div
            data-slot="video-bar"
            className="flex shrink-0 items-center justify-end gap-2 border-b bg-card px-3 py-2"
          >
            <Button
              data-slot="video-captions"
              variant={captionsOn ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={captionsOn}
              onClick={() => {
                captionsOn = !captionsOn;
                applyCaptions();
                draw();
              }}
            >
              {MEDIA_SCENE_LABELS.captions}
            </Button>
          </div>
        ) : null}
        {captionsState() === "blocked" &&
        options.authorNotes &&
        view !== "fallback" ? (
          <div
            data-slot="video-bar"
            className="flex shrink-0 items-center gap-2 border-b bg-card px-3 py-2"
          >
            <Text
              as="p"
              variant="caption"
              tone="muted"
              data-slot="video-captions-note"
            >
              {MEDIA_SCENE_LABELS.captionsBlocked}
            </Text>
          </div>
        ) : null}
        <div className="relative min-h-0 flex-1">
          {view === "fallback" ? (
            <SceneFallbackPanel
              reason={MEDIA_SCENE_LABELS.videoCannotPlay}
              fallback={fallback()}
              action={
                src ? (
                  <Button asChild variant="outline" size="sm">
                    <a
                      data-slot="video-open"
                      href={src}
                      {...outsideLinkAttributes}
                      referrerPolicy="no-referrer"
                    >
                      {MEDIA_SCENE_LABELS.openVideo}
                    </a>
                  </Button>
                ) : null
              }
            />
          ) : view === "playing" ? (
            <video
              // A new element when CORS is dropped: the browser reads the source again.
              key={cors() ? "cors" : "plain"}
              data-slot="video-player"
              src={src ?? undefined}
              // A caption track from another origin loads only under CORS, and `crossorigin` makes
              // the video file itself a CORS read too. A site that refuses it still plays the video:
              // the error handler drops CORS and the captions (owner decision 2026-11-06). The
              // poster is drawn by the scene before Play, never as the player's attribute, so it
              // never needs CORS.
              crossOrigin={cors() ? "anonymous" : undefined}
              controls
              playsInline
              preload="metadata"
              className="absolute inset-0 size-full bg-background object-contain"
              onError={() => {
                if (view !== "playing") return;
                if (cors()) {
                  // The site may refuse CORS reads: play the video without captions instead.
                  corsRefused = true;
                  captionsOn = false;
                  play();
                  return;
                }
                stopVideo();
                view = "fallback";
                draw();
              }}
              onTimeUpdate={(event) => {
                const el = event.currentTarget;
                if (end !== null && el.currentTime >= end && !el.paused) {
                  el.pause();
                  position = end;
                }
              }}
            >
              {caption && captionsState() === "offered" ? (
                <track
                  kind="captions"
                  src={caption}
                  label={MEDIA_SCENE_LABELS.captions}
                  // React has no `onError` for a track: listen on the element.
                  ref={(el) => {
                    if (!el) return;
                    el.onerror = () => {
                      if (trackFailed) return;
                      trackFailed = true;
                      captionsOn = false;
                      draw();
                    };
                  }}
                />
              ) : null}
            </video>
          ) : (
            <div
              data-slot="video-poster"
              className="flex size-full min-h-0 flex-col items-center justify-center gap-4 overflow-auto p-6 text-center"
            >
              {poster ? (
                <img
                  data-slot="video-poster-image"
                  src={poster}
                  alt=""
                  className="max-h-[60%] min-h-0 max-w-full rounded-md border object-contain"
                />
              ) : null}
              <Heading level={2}>{scene.title}</Heading>
              {scene.explanation ? (
                <Text as="p" tone="muted" className="max-w-lg">
                  {scene.explanation}
                </Text>
              ) : null}
              <Button
                data-slot={view === "resume" ? "video-resume" : "video-play"}
                onClick={play}
              >
                {view === "resume"
                  ? MEDIA_SCENE_LABELS.resumeAt(clockOf(position))
                  : MEDIA_SCENE_LABELS.playVideo}
              </Button>
            </div>
          )}
        </div>
      </StageSurface>,
    );
  };

  const toEntry = () => {
    position = start;
    if (view !== "fallback") view = "poster";
    draw();
  };

  return {
    capabilities: SCENE_CAPABILITIES.video,
    view: () => view,
    captions: captionsState,
    position: () => position,

    async load() {
      // Nothing before a press: the poster is an image and the video is never preloaded.
    },

    render(container) {
      mount = mountScene(container, "video-scene-root");
      draw();
    },

    focus() {
      if (latch.takeReset()) toEntry();
      stage()?.focus({ preventScroll: true });
    },

    pause() {
      latch.leave();
      if (view !== "playing") return;
      stopVideo();
      view = position > start ? "resume" : "poster";
      draw();
    },

    capture(): VideoCapture {
      return { kind: "video", position };
    },

    restore(value) {
      latch.told();
      if (!isVideoCapture(value) || view === "fallback") return;
      stopVideo();
      position = Math.max(start, value.position);
      view = position > start ? "resume" : "poster";
      draw();
    },

    dispose() {
      stopVideo();
      mount?.unmount();
      mount = null;
    },

    staticFallback: fallback,
    accessibleDescription: () => description,
  };
}
