/**
 * DG-285 (RS-24 "Motion and continuity", A16): presenting keeps the camera the person left the
 * workspace with, and leaving restores it. The workspace canvas and the presentation canvas
 * are separate mounts (`document-workspace.tsx` swaps them), each laid out and fitted afresh,
 * so the camera is handed across them here: the point under the middle of the pane and the
 * zoom, so a larger presentation pane shows the same place at the same scale with more around
 * it. A camera still at its own fit is not handed over: the presentation fits its own, larger
 * pane instead, and the workspace fits again on return, which is where it was.
 *
 * DG-310: the same hook keeps each tab's camera for its next showing (`tab-camera.ts`).
 *
 * The user-paused flow needs no handover: it is one preference for every canvas
 * (`src/particles/preference.ts`), so presenting, a lens switch or another document keeps it.
 */
import { useEffect, useRef } from "react";
import { useStoreApi } from "@xyflow/react";
import { useReactFlow } from "../compat/flow";
import { parseRoute, useHash } from "../routes/use-hash";
import { storyStore } from "../story/story-store";
import { isPresenting } from "./presentation-mode";
import { tabCameras } from "./tab-camera";

export interface CameraCentre {
  /** The flow point under the middle of the pane. */
  x: number;
  y: number;
  zoom: number;
}

export type HandoffPhase = "enter" | "shown" | "return";

export interface CameraHandoff extends CameraCentre {
  path: string;
  phase: HandoffPhase;
}

/** The flow point under the middle of a `width` x `height` pane, and the zoom. */
export function cameraCentre(
  transform: readonly [number, number, number],
  width: number,
  height: number,
): CameraCentre {
  const [tx, ty, zoom] = transform;
  return { x: (width / 2 - tx) / zoom, y: (height / 2 - ty) / zoom, zoom };
}

/** The viewport that puts `centre` under the middle of a `width` x `height` pane. */
export function viewportAt(
  centre: CameraCentre,
  width: number,
  height: number,
): { x: number; y: number; zoom: number } {
  return {
    x: width / 2 - centre.x * centre.zoom,
    y: height / 2 - centre.y * centre.zoom,
    zoom: centre.zoom,
  };
}

/**
 * A canvas goes away. The workspace canvas leaving for a presentation hands its camera over
 * (`camera` is null when it was still at its own fit); the presentation leaving keeps the
 * workspace's camera for the return. Anything else drops a handover.
 *
 * `entering` is whether the route presents once this canvas is gone; `settled` whether this
 * canvas finished its first layout. A canvas that goes away before it settled while its own
 * view is still the one shown took no part: it is mounted again (DG-310 remounts the page
 * shell around presenting, and the canvas can mount more than once before its layout
 * settles), and the next mount takes the handover as it stands.
 */
export function leaveCanvas(
  state: CameraHandoff | null,
  leaving: {
    path: string | null;
    presenting: boolean;
    entering: boolean;
    settled: boolean;
    camera: CameraCentre | null;
  },
): CameraHandoff | null {
  if (!leaving.path) return null;
  if (!leaving.settled && leaving.entering === leaving.presenting)
    return state && state.path === leaving.path ? state : null;
  if (!leaving.presenting)
    return leaving.entering && leaving.camera
      ? { ...leaving.camera, path: leaving.path, phase: "enter" }
      : null;
  return state && state.path === leaving.path && state.phase !== "return"
    ? { ...state, phase: "return" }
    : null;
}

/**
 * A canvas finished its first layout. Returns the camera to apply, if any, and the handover
 * left behind: the presentation takes the workspace's camera and keeps it for the return; the
 * workspace takes it back and ends the handover.
 */
export function arriveCanvas(
  state: CameraHandoff | null,
  arriving: { path: string | null; presenting: boolean },
): { apply: CameraCentre | null; state: CameraHandoff | null } {
  if (!state || state.path !== arriving.path)
    return { apply: null, state: null };
  const { x, y, zoom } = state;
  if (arriving.presenting)
    return state.phase === "enter"
      ? { apply: { x, y, zoom }, state: { ...state, phase: "shown" } }
      : { apply: null, state: null };
  return state.phase === "return"
    ? { apply: { x, y, zoom }, state: null }
    : { apply: null, state: null };
}

export type CameraLens = "technical" | "visual";

/** One handover per lens: both lenses stay mounted, each with its own camera. */
const handoffs = new Map<CameraLens, CameraHandoff | null>();

/** Test seam: the handover between the two canvases of one lens. */
export function currentCameraHandoff(lens: CameraLens): CameraHandoff | null {
  return handoffs.get(lens) ?? null;
}

/**
 * Hand one lens's camera across presenting. `ready` is true once its layout has settled and
 * been fitted; `moved` says whether the person moved the camera off that fit; `onApplied`
 * hears that a handed camera was set, so a resize refit leaves it alone. A canvas preview
 * (`canvasOnly`) is not a presentation and takes no part.
 */
export function usePresentationCamera({
  lens,
  ready,
  path,
  presenting,
  disabled,
  moved,
  onApplied,
}: {
  lens: CameraLens;
  ready: boolean;
  path: string | null;
  presenting: boolean;
  disabled: boolean;
  moved: () => boolean;
  onApplied?: () => void;
}): void {
  const store = useStoreApi();
  const { setViewport } = useReactFlow();
  const arrived = useRef(false);
  const route = parseRoute(useHash());
  const into = route.kind === "doc" ? route.into : undefined;
  const latest = useRef({ path, into, presenting, moved, onApplied });
  latest.current = { path, into, presenting, moved, onApplied };

  useEffect(() => {
    if (disabled || !ready || arrived.current) return;
    arrived.current = true;
    const next = arriveCanvas(currentCameraHandoff(lens), { path, presenting });
    handoffs.set(lens, next.state);
    // DG-310: a tab selected again takes its own camera back (read even when unused: it is
    // armed for this showing only).
    const kept = presenting
      ? null
      : tabCameras.arrive(lens, { path, into: latest.current.into });
    const apply = next.apply ?? kept;
    // A story step frames its own camera; a handed camera would fight it.
    if (!apply || storyStore.get().index !== null) return;
    const { width, height } = store.getState();
    if (!width || !height) return;
    void setViewport(viewportAt(apply, width, height), { duration: 0 });
    latest.current.onApplied?.();
  }, [disabled, lens, ready, path, presenting, store, setViewport]);

  // StrictMode runs this effect twice on mount: the leave waits a microtask and is dropped
  // when the effect ran again, so only a real unmount hands the camera over. What it hands
  // over is read at the unmount itself.
  const mounts = useRef({ count: 0 });
  useEffect(() => {
    if (disabled) return;
    const counter = mounts.current;
    const mount = ++counter.count;
    return () => {
      const {
        path: from,
        into,
        presenting: wasPresenting,
        moved: off,
      } = latest.current;
      const { transform, width, height } = store.getState();
      const camera =
        !wasPresenting && width && height && off()
          ? cameraCentre(transform, width, height)
          : null;
      const entering = isPresenting(window.location.hash);
      // DG-310: only a canvas that settled has a camera of its own to keep.
      const settled = arrived.current;
      queueMicrotask(() => {
        if (counter.count !== mount) return;
        if (settled && !wasPresenting)
          tabCameras.leave(lens, { path: from, into }, camera);
        handoffs.set(
          lens,
          leaveCanvas(currentCameraHandoff(lens), {
            path: from,
            presenting: wasPresenting,
            entering,
            settled,
            camera,
          }),
        );
      });
    };
  }, [disabled, lens, store]);
}
