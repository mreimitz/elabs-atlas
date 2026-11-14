/**
 * A read the studio could not make, said once (P5): a destructive Alert with its title, why, and
 * one way on, "Try again", the same words in the chooser, readiness and the access line. No
 * eyebrow and no framed panel inside a framed list.
 */
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
} from "@elabs-ai/components-ui";
import { CircleAlert } from "lucide-react";

export const TRY_AGAIN = "Try again";

export function StudioFailed({
  title,
  why,
  onRetry,
  retrySlot,
  retryLabel = TRY_AGAIN,
  className,
}: {
  title: string;
  why: string;
  onRetry(): void;
  /** The retry button's `data-slot`. */
  retrySlot: string;
  /** The way on's words, from the caller's label table; "Try again" everywhere today. */
  retryLabel?: string;
  className?: string;
}) {
  return (
    <Alert variant="destructive" className={className}>
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{why}</p>
        <Button
          size="sm"
          variant="outline"
          className="mt-2"
          onClick={onRetry}
          data-slot={retrySlot}
        >
          {retryLabel}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
