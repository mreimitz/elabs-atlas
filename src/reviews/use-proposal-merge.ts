/**
 * DG-610: what an approval would publish, read for the proposal on screen. The answer is tagged
 * with its proposal and attempt, so a text or digest read for one is never shown or sent for
 * another, not even for the one render before the next read starts.
 */
import { useEffect, useState } from "react";
import type { ProposalMerge } from "../managed/guards";
import { managedClient } from "../managed/store";
import { loaderErrorMessage, withDeadline } from "../managed/timed-loader";

export type MergeRead =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; merge: ProposalMerge };

/** Reads the merge of `proposalId` once per `attempt`; null reads nothing. */
export function useProposalMerge(
  proposalId: string | null,
  attempt: number,
): MergeRead | null {
  const key = proposalId === null ? null : `${proposalId}:${attempt}`;
  const [state, setState] = useState<{ key: string; read: MergeRead } | null>(
    null,
  );
  useEffect(() => {
    if (proposalId === null || key === null) return;
    const controller = new AbortController();
    const answer = (read: MergeRead) => {
      if (!controller.signal.aborted) setState({ key, read });
    };
    // Without an answer in time it has failed, so that no read holds Approve for good.
    withDeadline(
      (signal) => managedClient().getProposalMerge(proposalId, signal),
      { signal: controller.signal },
    ).then(
      (merge) =>
        answer(
          merge.proposalId === proposalId
            ? { status: "ready", merge }
            : { status: "failed", message: "" },
        ),
      (error: unknown) =>
        answer({ status: "failed", message: loaderErrorMessage(error) }),
    );
    return () => controller.abort();
  }, [proposalId, key]);
  if (key === null) return null;
  return state?.key === key ? state.read : { status: "loading" };
}

/**
 * The text an approval would publish and what differs: the merge of a stale proposal (redrawn
 * already, against the current publication), else the redraw (against the submitted text).
 */
export function publishedText(
  merge: ProposalMerge,
): { yaml: string; diff: string | null } | null {
  // Without a digest nothing would publish, so no text is presented as the one that will.
  if (merge.publishedTextDigest === null) return null;
  const source = merge.status === "merged" ? merge : merge.redraw;
  return source?.yaml == null
    ? null
    : { yaml: source.yaml, diff: source.exactYamlDiff };
}
