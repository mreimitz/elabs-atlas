/**
 * DG-552: the designs of an open proposal as they would be once published, read once per proposal
 * and attempt. Each refusal the endpoint can answer is its own state, as the impact report's are.
 */
import { useCallback, useEffect, useState } from "react";
import { isAbort, isManagedApiError } from "../managed/client";
import type { DesignPreview } from "../managed/guards";
import { managedClient } from "../managed/store";
import { impactLoadOfError, type DesignImpactLoad } from "./use-design-impact";

export type DesignPreviewLoad =
  | Exclude<DesignImpactLoad, { status: "ready" }>
  | { status: "decided" }
  | { status: "ready"; preview: DesignPreview };

/** Reads the preview of `proposalId`; null reads nothing (not a waiting design proposal). */
export function useDesignPreview(proposalId: string | null): {
  load: DesignPreviewLoad;
  retry: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<DesignPreviewLoad>({ status: "loading" });
  useEffect(() => {
    setLoad({ status: "loading" });
    if (proposalId === null) return;
    const controller = new AbortController();
    managedClient()
      .getDesignPreview(proposalId, controller.signal)
      .then(
        (preview) => {
          if (!controller.signal.aborted) setLoad({ status: "ready", preview });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          // Decided while the tab was open: there is nothing left to preview.
          setLoad(
            isManagedApiError(error) && error.status === 409
              ? { status: "decided" }
              : impactLoadOfError(error),
          );
        },
      );
    return () => controller.abort();
  }, [proposalId, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { load, retry };
}
