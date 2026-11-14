/** Editors with deferred change events flush before document lifecycle operations. */
const callbacks = new Set<() => boolean>();
export function registerAuthoringFlush(callback: () => boolean): () => void {
  callbacks.add(callback);
  return () => {
    callbacks.delete(callback);
  };
}
/** Stop the lifecycle operation when any editor cannot safely commit its active text. */
export function flushAuthoring(): boolean {
  for (const callback of [...callbacks]) {
    try {
      if (!callback()) return false;
    } catch {
      return false;
    }
  }
  return true;
}
