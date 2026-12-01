/**
 * DG-190: the one failure state of a loader in the Details panel and the admin tabs: "Could not
 * load", what went wrong (the 8-second deadline or the server's sentence), and Retry, which
 * issues a new request. The design system's error state, as the panels' failures were before.
 */
import { Button, StatePanel, Text } from "@elabs-ai/components-ui";
import { LOADER_LABELS } from "./timed-loader";

/**
 * Nothing loaded yet: the panel's whole body. `neutral` (Settings: no red error text, DG-190)
 * draws the same words and Retry in the design system's muted state instead of the error one.
 */
export function LoadFailure({
  message,
  onRetry,
  neutral = false,
}: {
  message: string | null;
  onRetry: () => void;
  neutral?: boolean;
}) {
  return (
    <StatePanel
      kind={neutral ? "empty" : "error"}
      className={neutral ? "min-h-0 py-8" : undefined}
      title={LOADER_LABELS.failed}
      description={message ?? undefined}
      actions={
        <Button
          data-slot="loader-retry"
          // Settings keeps its one accent for the screen's own next step (Invite), so a muted
          // failure retries from the gray plate.
          variant={neutral ? "secondary" : undefined}
          onClick={() => onRetry()}
        >
          {LOADER_LABELS.retry}
        </Button>
      }
    />
  );
}

/** Some items are shown already: a line under them, with Retry. */
export function LoadFailureLine({
  message,
  onRetry,
}: {
  message: string | null;
  onRetry: () => void;
}) {
  return (
    <div role="alert" className="mt-3 flex flex-col gap-2">
      <Text tone="muted">
        {LOADER_LABELS.failed}
        {message ? `: ${message}` : ""}
      </Text>
      <Button
        variant="secondary"
        data-slot="loader-retry"
        onClick={() => onRetry()}
      >
        {LOADER_LABELS.retry}
      </Button>
    </div>
  );
}
