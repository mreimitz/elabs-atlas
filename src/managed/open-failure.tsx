/**
 * DG-285 (RS-24 A17): why a document could not be shown, told apart. The server answers an
 * unknown document and one the caller may not read with the same sanitized 404 (policy:
 * concealment), so "missing" never says which; a 403 means it was readable before and access
 * was taken away (`docs/managed-policy.md`). Anything else is a failure that may pass, so only
 * that one offers Try again. A loading document and a true empty diagram are other states
 * (`load-phase.ts`, the canvas's own empty state) and never reach this panel.
 */
import { Button, StatePanel } from "@elabs-ai/components-ui";
import { isManagedApiError } from "./client";
import type { DocumentLabels } from "./document-labels";

export type OpenFailure = "missing" | "denied" | "failed";

/** Which of the three states `error` is. */
export function openFailureOf(error: unknown): OpenFailure {
  if (!isManagedApiError(error)) return "failed";
  if (error.status === 404 || error.code === "not-found") return "missing";
  if (error.status === 403 && error.code === "forbidden") return "denied";
  return "failed";
}

/** The panel for one failure: its own title, sentence and actions. */
export function OpenFailurePanel({
  failure,
  labels,
  message,
  onRetry,
  onHome,
}: {
  failure: OpenFailure;
  labels: DocumentLabels;
  /** The failure's own sentence (`managedErrorMessage`); shown only for "failed". */
  message: string;
  onRetry: () => void;
  onHome: () => void;
}) {
  const title =
    failure === "missing"
      ? labels.missing
      : failure === "denied"
        ? labels.denied
        : labels.failed;
  const description =
    failure === "missing"
      ? labels.missingDetail
      : failure === "denied"
        ? labels.deniedDetail
        : message;
  return (
    <div data-slot="open-failure" data-open-failure={failure}>
      <StatePanel
        kind="error"
        titleAs="h1"
        title={title}
        description={description}
        actions={
          failure === "failed" ? (
            <>
              <Button onClick={onRetry}>{labels.retry}</Button>
              <Button variant="outline" onClick={onHome}>
                {labels.home}
              </Button>
            </>
          ) : (
            <Button onClick={onHome}>{labels.home}</Button>
          )
        }
      />
    </div>
  );
}
