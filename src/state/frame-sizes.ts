/**
 * DG-116 — the natural sizes of frames already laid out, by frame key (`CompiledFrame.key`).
 *
 * A frame draws a referenced diagram of another kind inside its host. Most kinds are laid out
 * from measured DOM sizes, so the size of a frame is known only after its diagram has been drawn
 * once: the frame reports it here, and the compile reads it back as plain data
 * (`ReferenceSources.frameSizes`), never through React or the DOM. A changed size bumps the
 * version, which recompiles the hosts that hold that frame (`framesOutdated`).
 */
import { useSyncExternalStore } from "react";
import { frameBox } from "../spec/compose/frames";
import type { CompiledFrame, FrameSize } from "../spec/compose/frame-types";

let sizes: ReadonlyMap<string, FrameSize> = new Map();
let version = 0;
const listeners = new Set<() => void>();

/** Sizes within a pixel are the same frame: no recompile, no layout loop. */
const close = (a: FrameSize, b: FrameSize) =>
  Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;

export function currentFrameSizes(): ReadonlyMap<string, FrameSize> {
  return sizes;
}

export function reportFrameSize(key: string, size: FrameSize): void {
  if (!(size.width > 0) || !(size.height > 0)) return;
  const known = sizes.get(key);
  if (known && close(known, size)) return;
  const next = new Map(sizes);
  next.set(key, {
    width: Math.round(size.width),
    height: Math.round(size.height),
  });
  sizes = next;
  version += 1;
  for (const listener of listeners) listener();
}

/** Test seam: forget every size. */
export function clearFrameSizes(): void {
  sizes = new Map();
  version += 1;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const getVersion = () => version;

/** The store's version: changes whenever a frame reports a new size. */
export function useFrameSizesVersion(): number {
  return useSyncExternalStore(subscribe, getVersion, getVersion);
}

/** The frames on a compiled scene's nodes. */
export function framesOf(
  nodes: readonly { data?: unknown }[] | undefined,
): CompiledFrame[] {
  const out: CompiledFrame[] = [];
  for (const node of nodes ?? []) {
    const frame = (node.data as { frame?: CompiledFrame } | undefined)?.frame;
    if (frame) out.push(frame);
  }
  return out;
}

/** True when a frame on the scene was sized before its current size was reported. */
export function framesOutdated(
  nodes: readonly { data?: unknown }[] | undefined,
  known: ReadonlyMap<string, FrameSize> = sizes,
): boolean {
  return framesOf(nodes).some((frame) => {
    const box = frameBox(known.get(frame.key));
    return (
      box.width !== frame.width ||
      box.height !== frame.height ||
      Boolean(box.pending) !== Boolean(frame.pending)
    );
  });
}
