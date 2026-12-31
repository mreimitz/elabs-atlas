/** Pre-submit inspection uses the exact authorized publication and the already saved head. */
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, StatePanel, Text } from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { useNestedDialogEscape } from "../shell/layer-stack";
import { isAbort, managedErrorMessage } from "./client";
import { managedClient } from "./store";
import { YamlDiff } from "./yaml-diff";
import { ConvertedSourceNote } from "./converted-charts";
import type { ManagedRevision, PublicationSnapshot } from "./guards";
import { formatWhen } from "./session";

export function ProposalComparePreview({
  open,
  onOpenChange,
  publicationId,
  head,
  markdown,
  location,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  publicationId: string;
  head: ManagedRevision;
  markdown: boolean;
  location?: string | null;
}) {
  const [baseline, setBaseline] = useState<PublicationSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const marker = useRef<HTMLDivElement>(null);
  useNestedDialogEscape(open, marker, () => onOpenChange(false));
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setBaseline(null);
    setError(null);
    void managedClient()
      .getPublicationSnapshot(publicationId, controller.signal)
      .then(
        (value) => {
          if (!controller.signal.aborted) setBaseline(value);
        },
        (caught) => {
          if (!controller.signal.aborted && !isAbort(caught))
            setError(managedErrorMessage(caught));
        },
      );
    return () => controller.abort();
  }, [open, publicationId, attempt]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogShell
        title="Compare proposed changes"
        description="Original published version on the left; your saved proposed version on the right. This preview does not submit changes."
        size="xl"
        variant="read-only"
        closeLabel="Close comparison"
        bodyClassName="flex min-h-0 flex-col gap-3"
      >
        <div ref={marker} data-slot="proposal-compare-preview">
          {error ? (
            <StatePanel
              kind="error"
              title="The original version could not be loaded"
              description={error}
              actions={
                <Button
                  type="button"
                  onClick={() => setAttempt((value) => value + 1)}
                >
                  Retry comparison
                </Button>
              }
            />
          ) : !baseline ? (
            <StatePanel
              kind="loading"
              title="Loading the original published version…"
            />
          ) : (
            <>
              <div className="flex flex-col gap-1 mb-3">
                <Text>
                  Original: {baseline.publication.title} · Published version{" "}
                  {baseline.publication.number}
                </Text>
                <Text variant="meta" tone="muted">
                  Current location: {location ?? "unavailable"}
                </Text>
                <Text variant="meta" tone="muted">
                  Proposed saved version: {formatWhen(head.createdAt)} ·{" "}
                  {head.summary || "No change summary"}
                </Text>
              </div>
              {baseline.snapshot.root.convertedCharts ? (
                <ConvertedSourceNote className="mb-3" />
              ) : null}
              <YamlDiff
                before={baseline.snapshot.root.yaml}
                after={head.yaml}
                language={markdown ? "markdown" : "yaml"}
                label="Original publication and proposed saved version"
              />
            </>
          )}
        </div>
      </DialogShell>
    </Dialog>
  );
}
