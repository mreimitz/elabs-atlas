/** A static waiting slide. Loading and failure always cover the private presentation. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LoadedSlide } from "../slide/slide-adapter";
import { SlideView, canvasOf } from "../slide/slide-view";
import type { AudienceFollower } from "./audience-window";

export function AudienceWaitingScreen({
  follower,
  revision,
}: {
  readonly follower: AudienceFollower;
  readonly revision: number;
}) {
  const [value, setValue] = useState<{
    revision: number;
    loaded: LoadedSlide | null;
  } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    let loaded: LoadedSlide | null = null;
    void follower
      .readWaitingScreen(abort.signal)
      .then((result) => {
        if (abort.signal.aborted) {
          result?.release?.();
          return;
        }
        loaded = result;
        setValue({ revision, loaded });
      })
      .catch(() => {
        if (!abort.signal.aborted) setValue({ revision, loaded: null });
      });
    return () => {
      abort.abort();
      loaded?.release?.();
    };
  }, [follower, revision]);
  const [failedRevision, setFailedRevision] = useState<number | null>(null);
  const stopImages = useRef<(() => void) | null>(null);
  const onCanvas = useCallback(
    (canvas: HTMLElement | null) => {
      stopImages.current?.();
      stopImages.current = null;
      if (!canvas) return;
      const fail = () => setFailedRevision(revision);
      // Only images used by this composed slide are observed; no unused design artwork is fetched.
      const failed = () => {
        if (
          canvas.querySelector('[data-artwork][data-missing="true"]') ||
          [...canvas.querySelectorAll("img")].some(
            (img) => img.complete && img.naturalWidth === 0,
          )
        )
          fail();
      };
      const onError = (event: Event) => {
        if (event.target instanceof HTMLImageElement) fail();
      };
      canvas.addEventListener("error", onError, true);
      stopImages.current = () =>
        canvas.removeEventListener("error", onError, true);
      failed();
    },
    [revision],
  );
  const loaded =
    value?.revision === revision && failedRevision !== revision
      ? value.loaded
      : null;
  const canvas = loaded ? canvasOf(loaded.template) : null;
  const slide = useMemo(
    () => (loaded ? { ...loaded.slide, number: null } : null),
    [loaded],
  );
  return (
    <div
      data-slot="audience-blank"
      data-waiting-state={loaded ? "designed" : "fallback"}
      aria-label="Waiting screen"
      className="absolute inset-0 z-20 grid place-items-center overflow-hidden bg-background text-foreground"
      style={{ containerType: "size" }}
    >
      {loaded && canvas && slide ? (
        <div
          inert
          data-slot="waiting-slide-static"
          style={{
            width: `min(100cqw, calc(100cqh * ${canvas.width} / ${canvas.height}))`,
          }}
        >
          <SlideView
            slide={slide}
            manifest={loaded.template}
            beat={Math.max(0, loaded.slide.beats - 1)}
            options={loaded.options}
            contentTheme={loaded.contentTheme}
            mode="render"
            onCanvas={onCanvas}
            label="Waiting screen"
            style={{ width: "100%" }}
          />
        </div>
      ) : (
        <div role="status" className="max-w-4xl p-8 text-center">
          <h1 className="text-display font-semibold sm:text-display-lg">
            We’ll be right back
          </h1>
          <p className="mt-5 text-subtitle text-muted-foreground">
            Thank you for your patience.
          </p>
        </div>
      )}
    </div>
  );
}
