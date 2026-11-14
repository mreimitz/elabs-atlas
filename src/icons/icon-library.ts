/**
 * DG-97 — the runtime layer over the build-time icon set: uploaded images (`custom/<slug>`,
 * served from `catalog/images/`) and replaced logos (a catalog entry whose `icon:` names another
 * image for its own). The catalog service fills it after every load (`library-sync.ts`); a mark
 * (`ArchMark`) and publish read it. Viewer-safe: no fetch and no registry writes, so in the
 * offline viewer, where nothing fills it, every name resolves to itself and draws what the
 * snapshot embedded under that name.
 */
import { useSyncExternalStore } from "react";
import type { IconIndexEntry } from "./register-packs";

let images: Readonly<Record<string, IconIndexEntry>> = {};
let replacements: Readonly<Record<string, string>> = {};
let version = 0;
const listeners = new Set<() => void>();

export function setIconLibrary(next: {
  images: Readonly<Record<string, IconIndexEntry>>;
  replacements: Readonly<Record<string, string>>;
}): void {
  images = next.images;
  replacements = next.replacements;
  version += 1;
  for (const fn of listeners) fn();
}

/** An uploaded image's index entry (`custom/<slug>`), or undefined. */
export function libraryImage(name: string): IconIndexEntry | undefined {
  return images[name];
}

/** Every uploaded image, keyed by icon name. */
export function libraryImages(): Readonly<Record<string, IconIndexEntry>> {
  return images;
}

/** The names whose logo is replaced, each with the name it now draws. */
export function iconReplacements(): Readonly<Record<string, string>> {
  return replacements;
}

/**
 * The icon a name draws: its replacement's, followed to the end, else the name itself. A chain
 * that loops draws the name itself (the catalog merge drops such loops already; this guard
 * keeps a mark and its published copy in agreement regardless).
 */
export function resolveIcon(name: string): string {
  const seen = new Set([name]);
  let current = name;
  for (;;) {
    const next = replacements[current];
    if (next === undefined) return current;
    if (seen.has(next)) return name;
    seen.add(next);
    current = next;
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Re-renders the caller when the library changes (a mark whose name now draws another image). */
export function useIconLibraryVersion(): number {
  const snapshot = () => version;
  // The third snapshot serves server rendering (the tests' static markup).
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
