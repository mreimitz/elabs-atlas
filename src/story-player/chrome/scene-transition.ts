/**
 * The chrome's scene change (DG-289 scope 6): the entering scene's container fades in on the
 * motion tokens' `base` rung. Under reduced motion (the OS preference, or Atlas's own
 * `data-motion-pref="reduced"`) nothing animates: same destination, instant change (concept §4).
 * A slide's design controls its transition. Animate only the slide surface, keeping its
 * surrounding background still. There is no outgoing clone: revoked/left content can be
 * disposed immediately. One entrance per stage is active, so quick navigation never queues
 * animations or keeps an invisible scene working.
 */
import { MOTION, motionMs } from "../../motion";

const active = new WeakMap<HTMLElement, Animation>();

/** Stops the entrance owned by a stage, for blanking, revocation and disposal. */
export function cancelSceneEntrance(stage: HTMLElement): void {
  active.get(stage)?.cancel();
  active.delete(stage);
}

/** Plays the entrance on `container`; returns the animation, or null when motion is reduced. */
export function playSceneEntrance(container: HTMLElement): Animation | null {
  const stage = container.parentElement ?? container;
  cancelSceneEntrance(stage);
  const duration = motionMs("base");
  const slide = container.querySelector<HTMLElement>("[data-slide-transition]");
  const transition = slide?.dataset.slideTransition ?? "fade";
  const target =
    slide?.querySelector<HTMLElement>('[aria-roledescription="slide"]') ??
    container;
  if (
    transition === "none" ||
    duration <= 0 ||
    typeof target.animate !== "function"
  )
    return null;
  const from: Keyframe = { opacity: 0 };
  const to: Keyframe = { opacity: 1 };
  // A scene graph has no single visual order. Keep the same entrance for Continue, Back
  // and Go-to in both windows rather than guessing direction from declaration order.
  if (transition === "slide") {
    from.transform = "translateX(4%)";
    to.transform = "translateX(0)";
  } else if (transition === "zoom") {
    from.transform = "scale(0.96)";
    to.transform = "scale(1)";
  }
  const animation = target.animate([from, to], {
    duration,
    easing: MOTION.ease,
  });
  active.set(stage, animation);
  animation.addEventListener?.(
    "finish",
    () => {
      if (active.get(stage) === animation) active.delete(stage);
    },
    { once: true },
  );
  return animation;
}
