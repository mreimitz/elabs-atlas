/**
 * DG-552: the designs of an open proposal as they would be once published, read once per proposal
 * and attempt. Each refusal the endpoint can answer is its own state, as the impact report's are.
 * A draft's (`useDesignDraftPreview`) is read again for each saved version.
 */
import { useCallback, useEffect, useState } from "react";
import { isAbort, isManagedApiError } from "../managed/client";
import type { DesignDraftPreview, DesignPreview } from "../managed/guards";
import { managedClient } from "../managed/store";
import { impactLoadOfError, type DesignImpactLoad } from "./use-design-impact";

type Loading<P> =
  | Exclude<DesignImpactLoad, { status: "ready" }>
  | { status: "decided" }
  | { status: "ready"; preview: P };
export type DesignPreviewLoad = Loading<DesignPreview>;
export type DesignDraftPreviewLoad = Loading<DesignDraftPreview>;

/** What a refused read means: 409 is a proposal, or a new design's draft, already decided. */
function loadOfError(
  error: unknown,
): Exclude<Loading<never>, { status: "ready" }> {
  return isManagedApiError(error) && error.status === 409
    ? { status: "decided" }
    : impactLoadOfError(error);
}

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
          setLoad(loadOfError(error));
        },
      );
    return () => controller.abort();
  }, [proposalId, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { load, retry };
}

/**
 * Reads the preview of the draft `documentId` as its version `headId` was saved, and again once a
 * newer one is or `refresh` asks (the samples changed). The preview on screen stays until the
 * next one is there.
 */
export function useDesignDraftPreview(
  documentId: string,
  headId: string | null,
): {
  load: DesignDraftPreviewLoad;
  /** A newer preview is on its way. */
  refreshing: boolean;
  refresh: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<DesignDraftPreviewLoad>({
    status: "loading",
  });
  const [refreshing, setRefreshing] = useState(true);
  useEffect(() => {
    setRefreshing(true);
    setLoad((held) =>
      held.status === "ready" && held.preview.documentId === documentId
        ? held
        : { status: "loading" },
    );
    const controller = new AbortController();
    const done = (next: DesignDraftPreviewLoad) => {
      if (controller.signal.aborted) return;
      setLoad(next);
      setRefreshing(false);
    };
    managedClient()
      .getDesignDraftPreview(documentId, controller.signal)
      .then(
        (preview) => done({ status: "ready", preview }),
        (error: unknown) => {
          if (!isAbort(error)) done(loadOfError(error));
        },
      );
    return () => controller.abort();
  }, [documentId, headId, attempt]);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  return { load, refreshing, refresh };
}
