/**
 * DG-603, DG-625: a design system's page read. Where the data has a read without usage counts, the
 * page draws from that one and the counting read follows it, once each; the whole answer then
 * replaces the first. A counting read that fails leaves the page as it is, its counts unavailable.
 */
import { useEffect, useState } from "react";
import { isManagedApiError } from "../managed/client";
import type { DesignSystem, ShownDesignSystem } from "../managed/guards";
import { UNFILED_DESIGN_SYSTEM } from "../routes/use-hash";
import { useDesignData } from "./design-data";
import type { SystemCounts } from "./system-counts";

export type SystemRead =
  | { status: "none" }
  | { status: "loading" }
  | { status: "missing" }
  | { status: "error" }
  | { status: "ready"; system: DesignSystem; counts: "ready" }
  | {
      status: "ready";
      system: ShownDesignSystem;
      counts: Exclude<SystemCounts, "ready">;
    };

const LOADING: SystemRead = { status: "loading" };

const refused = (error: unknown): SystemRead => ({
  status:
    isManagedApiError(error) && error.status === 404 ? "missing" : "error",
});

export function useSystem(id: string): { read: SystemRead; retry: () => void } {
  const { loadSystem, loadSystemWithoutUsage } = useDesignData();
  // Kept with the system it is of: after a switch the former one's answer is never drawn, not
  // even in the render before the effect below starts the new read.
  const [held, setHeld] = useState<{ id: string; read: SystemRead }>({
    id,
    read: LOADING,
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // `unfiled` is no design system: it has no record to read, only lists.
    if (id === UNFILED_DESIGN_SYSTEM) return;
    const controller = new AbortController();
    const { signal } = controller;
    const show = (read: SystemRead) => {
      if (!signal.aborted) setHeld({ id, read });
    };
    show(LOADING);
    void (async () => {
      let drawn: ShownDesignSystem | null = null;
      try {
        if (loadSystemWithoutUsage) {
          drawn = await loadSystemWithoutUsage(id, signal);
          if (signal.aborted) return;
          show({ status: "ready", system: drawn, counts: "loading" });
        }
        if (!loadSystem) throw new Error("no reader");
        const system = await loadSystem(id, signal);
        show({ status: "ready", system, counts: "ready" });
      } catch (error) {
        const read = refused(error);
        // Gone, or no longer readable, since it was drawn: it does not stay on screen.
        show(
          drawn && read.status !== "missing"
            ? { status: "ready", system: drawn, counts: "failed" }
            : read,
        );
      }
    })();
    return () => controller.abort();
  }, [id, loadSystem, loadSystemWithoutUsage, attempt]);
  return {
    read:
      id === UNFILED_DESIGN_SYSTEM
        ? { status: "none" }
        : held.id === id
          ? held.read
          : LOADING,
    retry: () => setAttempt((value) => value + 1),
  };
}
