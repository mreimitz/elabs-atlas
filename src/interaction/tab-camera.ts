/**
 * DG-310: a document tab selected again shows its canvas where the person left it. Each tab's
 * page mounts afresh, so its canvas is laid out and fitted afresh; the camera the person moved
 * off that fit is kept here per lens, document and drill-down (`into`), and set again when the
 * canvas of the tab's next showing has settled. A camera still at its own fit is not kept: the
 * canvas fits again, which is where it was.
 *
 * Only a tab selection arms the return (`arm`, from `mode-store.ts`): opening a document from
 * the tree, a link or a reload of the same canvas fits as before. React-free.
 */
import type { CameraCentre, CameraLens } from "./presentation-camera";

/** How many cameras are kept at most; the oldest goes first. */
export const TAB_CAMERAS_LIMIT = 48;

export interface TabCameraPlace {
  path: string | null;
  into?: readonly string[];
}

export interface TabCameras {
  /** The tab for `path` is being selected: its canvases may take their kept camera once (one tab at a time). */
  arm(path: string): void;
  /** A settled canvas goes away; `camera` is null when it was still at its own fit. */
  leave(
    lens: CameraLens,
    place: TabCameraPlace,
    camera: CameraCentre | null,
  ): void;
  /** A canvas settled: the camera to set, when its tab was just selected and one was kept. */
  arrive(lens: CameraLens, place: TabCameraPlace): CameraCentre | null;
  clear(): void;
}

export function createTabCameras(limit = TAB_CAMERAS_LIMIT): TabCameras {
  const kept = new Map<string, CameraCentre>();
  const armed = new Set<string>();
  const keyOf = (lens: CameraLens, { path, into }: TabCameraPlace) =>
    `${lens}\n${path}\n${(into ?? []).join(".")}`;
  return {
    arm(path) {
      armed.clear();
      armed.add(`technical\n${path}`);
      armed.add(`visual\n${path}`);
    },
    leave(lens, place, camera) {
      if (place.path === null) return;
      const key = keyOf(lens, place);
      kept.delete(key);
      if (!camera) return;
      kept.set(key, camera);
      for (const oldest of kept.keys()) {
        if (kept.size <= limit) break;
        kept.delete(oldest);
      }
    },
    arrive(lens, place) {
      if (place.path === null || !armed.delete(`${lens}\n${place.path}`))
        return null;
      return kept.get(keyOf(lens, place)) ?? null;
    },
    clear() {
      kept.clear();
      armed.clear();
    },
  };
}

/** The app's tab cameras. */
export const tabCameras = createTabCameras();
