/**
 * DG-290b: what the four media scene adapters share (image, document excerpt, demo, video). Each
 * adapter imports this file, the shared stage (`./scene-stage.tsx`) and the DG-289 contract
 * (`../adapter.ts`), never another adapter.
 *
 * - The contract seam is `../adapter.ts`: `showableScene` (the one read of the manifest's `show`
 *   capability, narrowing to `AdapterScene`), `SceneEntryState` (the scene's authored entry state
 *   the chrome hands in beside the scene), `SCENE_CAPABILITIES` (the one capability list) and
 *   `SceneSignals`. A scene that may not be shown takes `placeholderForScene`, the one card.
 * - The stage surface and the loading surface are `./scene-stage.tsx`, shared with the canvas
 *   scenes; the static fallback panel is here.
 * - `entryLatch` keeps the lead's DG-223b ruling: a scene resets to its entry state on `focus`
 *   after `pause` unless `goTo` or `restore` was called in between, in any order.
 */
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { Globe } from "lucide-react";
import { StatePanel, Text } from "@elabs-ai/components-ui";
import type { SceneContainer, StaticFallback } from "../adapter";
import type { ReadableScene } from "../manifest";

export {
  SceneLoading,
  StageSurface,
  describeScene,
  renderSceneLoading,
} from "./scene-stage";

/** Every reader-facing string of the four media scenes, in one place (`conventions/i18n-strings`). */
export const MEDIA_SCENE_LABELS = {
  nothingHere: "Nothing to show here",
  excerptFrom: (title: string) => `From ${title}`,
  internal: "Internal",
  demoOpens: (host: string) => `Opens ${host}`,
  demoRefused: "This page cannot be shown here",
  startDemo: "Start demo",
  openInNewTab: "Open in a new tab",
  leaveDemo: "Leave demo",
  demoCannotShow: "This page cannot be shown here",
  demoChecking: "Checking the page…",
  demoAccess:
    "The page opens in a protected frame. Atlas sends it nothing about you and cannot steer it.",
  demoTabAccess:
    "The page opens in a new tab of your browser. Atlas sends it nothing about you.",
  demoFrameTitle: (host: string) => `Demo: ${host}`,
  playVideo: "Play video",
  resumeAt: (time: string) => `Resume at ${time}`,
  captions: "Captions",
  captionsBlocked:
    "Captions are not shown: the video's site does not let Atlas read them.",
  videoCannotPlay: "This video cannot be played here",
  openVideo: "Open the video",
  imageCannotShow: "This picture cannot be shown here",
} as const;

// ── Fallback and addresses ────────────────────────────────────────────────────────────────

/** The scene's static fallback: the authored text, with a poster picture when there is one. */
export function fallbackOf(
  scene: ReadableScene,
  imageUrl?: string | null,
): StaticFallback | null {
  const text = scene.fallback?.trim() ?? "";
  if (!text && !imageUrl) return null;
  return imageUrl ? { text, imageUrl } : { text };
}

/** An `https:` address, else null: the hosted policy allows outside media and frames over https only. */
export function httpsAddress(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

// ── React mount ───────────────────────────────────────────────────────────────────────────

/** A React root in its own element inside the scene's container. */
export interface SceneMount {
  readonly host: HTMLElement;
  draw(node: ReactNode): void;
  unmount(): void;
}

export function mountScene(
  container: SceneContainer,
  slot: string,
): SceneMount {
  const host = container.ownerDocument.createElement("div");
  host.setAttribute("data-slot", slot);
  host.style.height = "100%";
  container.append(host);
  let root: Root | null = createRoot(host);
  return {
    host,
    draw(node) {
      const current = root;
      if (current) flushSync(() => current.render(node));
    },
    unmount() {
      const current = root;
      root = null;
      current?.unmount();
      host.remove();
    },
  };
}

// ── Entry-state latch ─────────────────────────────────────────────────────────────────────

/**
 * Left (`pause`) and not yet told a beat or a capture: the next `focus` opens the entry state.
 * The adapter calls `told` from `goTo` and `restore`, so their order relative to each other does
 * not matter; the runtime always calls them before `focus`.
 */
export function entryLatch() {
  let left = false;
  return {
    leave: () => void (left = true),
    told: () => void (left = false),
    /** True once per pause when nothing was told since: the caller resets. */
    takeReset(): boolean {
      const reset = left;
      left = false;
      return reset;
    },
  };
}

// ── Surfaces ──────────────────────────────────────────────────────────────────────────────

/** The static fallback panel: the reason, the authored text and picture, and the way out. */
export function SceneFallbackPanel({
  reason,
  fallback,
  action,
}: {
  reason: string;
  fallback: StaticFallback | null;
  action?: ReactNode;
}) {
  return (
    <div
      data-slot="media-scene-fallback"
      className="flex size-full min-h-0 flex-col items-center justify-center gap-4 overflow-auto p-6"
    >
      {fallback?.imageUrl ? (
        <img
          data-slot="media-scene-fallback-image"
          src={fallback.imageUrl}
          alt={fallback.text}
          className="max-h-[60%] min-h-0 max-w-full rounded-md border object-contain"
        />
      ) : null}
      <StatePanel
        kind="empty"
        icon={<Globe aria-hidden="true" focusable="false" />}
        title={reason}
        description={
          fallback?.text ? (
            <Text as="span" data-slot="media-scene-fallback-text">
              {fallback.text}
            </Text>
          ) : (
            ""
          )
        }
        actions={action}
        className="w-full max-w-lg"
      />
    </div>
  );
}

/** `m:ss` for a position in seconds. */
export function clockOf(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
