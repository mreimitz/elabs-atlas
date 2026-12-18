/**
 * DG-326: a design proposal's impact report, read once per proposal and attempt. The refusals the
 * endpoint can answer are each their own state: gone or not readable (404), design text that
 * cannot be read (422), and the budget exceeded (503, worth trying again).
 */
import { useCallback, useEffect, useState } from "react";
import {
  isAbort,
  isManagedApiError,
  managedErrorMessage,
} from "../managed/client";
import type { DesignImpact } from "../managed/guards";
import { managedClient } from "../managed/store";

export type DesignImpactLoad =
  | { status: "loading" }
  | { status: "restricted" }
  | { status: "unreadable" }
  | { status: "capacity" }
  | { status: "failed"; message: string }
  | { status: "ready"; impact: DesignImpact };

/** What a refused read means on screen. */
export function impactLoadOfError(
  error: unknown,
): Exclude<DesignImpactLoad, { status: "ready" }> {
  if (isManagedApiError(error)) {
    if (error.status === 404) return { status: "restricted" };
    if (error.status === 422) return { status: "unreadable" };
    if (error.status === 503) return { status: "capacity" };
  }
  return { status: "failed", message: managedErrorMessage(error) };
}

/** Reads the report of `proposalId`; null reads nothing (not a waiting design proposal). */
export function useDesignImpact(proposalId: string | null): {
  load: DesignImpactLoad;
  retry: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<DesignImpactLoad>({ status: "loading" });
  useEffect(() => {
    setLoad({ status: "loading" });
    if (proposalId === null) return;
    const controller = new AbortController();
    managedClient()
      .getDesignImpact(proposalId, controller.signal)
      .then(
        (impact) => {
          if (!controller.signal.aborted) setLoad({ status: "ready", impact });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setLoad(impactLoadOfError(error));
        },
      );
    return () => controller.abort();
  }, [proposalId, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { load, retry };
}
