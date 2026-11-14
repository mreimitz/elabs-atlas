/**
 * DG-285 (RS-24 "Loading", A16/A17): how long an open has been waiting decides what it says.
 * The page's ground covers the previous object at once (no stale content), but the progress
 * words wait 150 ms so a fast open does not flash them; at 10 s the page says it is taking
 * longer than expected and offers a safe retry, without claiming that anything failed.
 */
import { useEffect, useState } from "react";

export const LOAD_PHASE_MS = { show: 150, slow: 10_000 } as const;

/** `quiet`: covered, nothing said yet; `loading`: progress shown; `slow`: taking longer. */
export type LoadPhase = "quiet" | "loading" | "slow";

export function loadPhaseAt(elapsedMs: number): LoadPhase {
  if (elapsedMs >= LOAD_PHASE_MS.slow) return "slow";
  if (elapsedMs >= LOAD_PHASE_MS.show) return "loading";
  return "quiet";
}

/**
 * The phase of a wait that runs while `waiting`; a new `attempt` (a retry, another object)
 * starts it again from quiet.
 */
export function useLoadPhase(waiting: boolean, attempt: unknown): LoadPhase {
  const [phase, setPhase] = useState<LoadPhase>("quiet");
  useEffect(() => {
    setPhase("quiet");
    if (!waiting) return;
    const show = setTimeout(() => setPhase("loading"), LOAD_PHASE_MS.show);
    const slow = setTimeout(() => setPhase("slow"), LOAD_PHASE_MS.slow);
    return () => {
      clearTimeout(show);
      clearTimeout(slow);
    };
  }, [waiting, attempt]);
  return phase;
}
