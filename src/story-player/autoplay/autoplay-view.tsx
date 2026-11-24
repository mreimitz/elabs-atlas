/**
 * DG-371 (RS-32 autoplay contract sections 2 and 3, owner decisions 2026-11-24): the story
 * playing by itself. The audience window's surface: the stage at full viewport, no notes, no
 * reader bar. Two things sit on it:
 *
 * - a thin line under the stage that shrinks as the current press's time runs out, the only
 *   place the time left is shown;
 * - one bare icon button, bottom right, "Pause (Space)" or "Play (Space)" in its tooltip, shown
 *   when the pointer moves (or a key or focus reaches it) and hidden after 3 seconds without.
 *
 * Keys: Space pauses and resumes, the right and left arrows step once (the timer starts again
 * for the press reached), Escape leaves for the story page.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pause, Play } from "lucide-react";
import { TooltipProvider } from "@elabs-ai/components-ui";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import { PresenterAction } from "../present/presenter-action";
import type { PresenterSession } from "../present/presenter-session";
import type { AutoplayController } from "./autoplay-controller";

export const AUTOPLAY_LABELS = {
  region: "Story playing automatically",
  pause: "Pause",
  play: "Play",
  shortcut: "Space",
} as const;

/** How long the pause button stays after the pointer last moved. */
export const AUTOPLAY_CONTROL_IDLE_MS = 3000;

export interface AutoplayViewProps {
  readonly session: PresenterSession;
  readonly controller: AutoplayController;
  /** Escape: leave autoplay for the story page. */
  onLeave(): void;
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

export function AutoplayView({
  session,
  controller,
  onLeave,
}: AutoplayViewProps) {
  const snap = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const shown = useSyncExternalStore(session.subscribe, session.snapshot);
  const stageBox = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const [controlShown, setControlShown] = useState(false);
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    stageBox.current?.append(session.stage);
  }, [session]);

  const reveal = () => {
    setControlShown(true);
    if (hide.current) clearTimeout(hide.current);
    hide.current = setTimeout(
      () => setControlShown(false),
      AUTOPLAY_CONTROL_IDLE_MS,
    );
  };
  useEffect(
    () => () => {
      if (hide.current) clearTimeout(hide.current);
    },
    [],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || typing(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === " " || event.code === "Space") {
        event.preventDefault();
        controller.toggle();
        reveal();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        void controller.step("next");
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        void controller.step("back");
      } else if (event.key === "Escape") {
        event.preventDefault();
        onLeave();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [controller, onLeave]);

  // The time-left line shrinks from what is left to nothing over what is left; it holds still
  // while paused. Without the Web Animations API (tests) it shows the share left, unmoving.
  useEffect(() => {
    const el = line.current;
    if (!el) return;
    const from = snap.pressMs > 0 ? snap.remainingMs / snap.pressMs : 0;
    el.style.transform = `scaleX(${from})`;
    if (snap.status !== "playing" || typeof el.animate !== "function") return;
    const animation = el.animate(
      [{ transform: `scaleX(${from})` }, { transform: "scaleX(0)" }],
      { duration: snap.remainingMs, easing: "linear", fill: "forwards" },
    );
    return () => animation.cancel();
  }, [snap.status, snap.run, snap.pressMs, snap.remainingMs]);

  const paused = snap.status === "paused";
  const label = paused ? AUTOPLAY_LABELS.play : AUTOPLAY_LABELS.pause;
  return (
    <TooltipProvider>
      <div
        data-slot="autoplay"
        data-autoplay-status={snap.status}
        data-scene={shown.state.node}
        data-beat={shown.state.beat}
        role="region"
        aria-label={AUTOPLAY_LABELS.region}
        onPointerMove={reveal}
        className="relative h-dvh w-full overflow-hidden bg-background text-foreground"
      >
        <div ref={stageBox} className="absolute inset-0" />
        <div
          data-slot="autoplay-time-left"
          aria-hidden="true"
          hidden={snap.status === "ended" || snap.status === "starting"}
          className="absolute inset-x-0 bottom-0 z-20 h-0.5"
        >
          <div
            ref={line}
            className="h-full w-full origin-left bg-primary/70"
            style={{ transform: "scaleX(1)" }}
          />
        </div>
        <div
          data-slot="autoplay-control"
          data-shown={controlShown ? "" : undefined}
          onFocus={reveal}
          className={cn(
            "absolute right-4 bottom-4 z-30 transition-opacity duration-200 motion-reduce:transition-none",
            controlShown
              ? "opacity-100"
              : "pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100",
          )}
        >
          <PresenterAction
            data-autoplay-action="toggle"
            label={label}
            shortcut={AUTOPLAY_LABELS.shortcut}
            icon={paused ? Play : Pause}
            disabled={snap.status === "ended" || snap.status === "starting"}
            onClick={() => {
              controller.toggle();
              reveal();
            }}
          />
        </div>
      </div>
    </TooltipProvider>
  );
}
