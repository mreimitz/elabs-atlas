/**
 * DG-588: the line above a table whose request to be published waits for approval. Its columns are
 * fixed until someone decides (the server refuses a change of them, `request-waiting`); the author
 * takes the request back here. Replaces no control: Reviews withdraws a request too, but the
 * refusal is met on this page.
 */
import { useState } from "react";
import { Button, toast } from "@elabs-ai/components-ui";
import { managedErrorMessage } from "../client";
import { managedClient } from "../store";
import { REQUEST_WAITING_LABELS as L } from "./labels";

export function RequestWaitingLine({
  proposalId,
  onTakenBack,
}: {
  readonly proposalId: string;
  /** The request no longer waits: taken back here, or decided meanwhile. */
  readonly onTakenBack: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const takeBack = async () => {
    setBusy(true);
    try {
      const client = managedClient();
      const { etag } = await client.getProposal(proposalId);
      await client.decideProposal(
        proposalId,
        { decision: "withdraw", comment: "" },
        etag,
      );
      toast(L.takenBack);
    } catch (error) {
      toast.error(managedErrorMessage(error));
    }
    setBusy(false);
    onTakenBack();
  };
  return (
    <div
      data-slot="table-request-waiting"
      role="status"
      className="flex min-w-0 flex-wrap items-center gap-2 px-4 py-1 text-caption text-muted-foreground"
    >
      <span>{L.line}</span>
      <Button
        size="sm"
        variant="secondary"
        disabled={busy}
        onClick={() => void takeBack()}
      >
        {L.takeBack}
      </Button>
    </div>
  );
}
