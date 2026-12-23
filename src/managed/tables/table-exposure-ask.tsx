import { useEffect, useSyncExternalStore } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@elabs-ai/components-ui";
import { EXPOSURE_ASK } from "./labels";
import { exposureQuestions } from "./table-exposure";

/**
 * DG-588: asks before Public shows more rows of a private table. Replaces no control; it stands
 * where the delete question stands (`DeleteRowsAsk`).
 */
export function ExposureAsk() {
  useEffect(() => exposureQuestions.host(), []);
  const question = useSyncExternalStore(
    exposureQuestions.subscribe,
    exposureQuestions.get,
    exposureQuestions.get,
  );
  if (!question) return null;
  const { shows, answer } = question;
  return (
    <AlertDialog
      open
      onOpenChange={(open) => (open ? undefined : answer(false))}
    >
      <AlertDialogContent data-slot="table-exposure-ask">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {EXPOSURE_ASK.title(
              shows.flatMap(({ rows }) => rows),
              shows.reduce((sum, { count }) => sum + count, 0),
            )}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {shows
              .map(({ title, columns, count }) =>
                EXPOSURE_ASK.what(title, columns, count),
              )
              .join(" ")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="secondary" onClick={() => answer(false)}>
            {EXPOSURE_ASK.cancel}
          </Button>
          <Button onClick={() => answer(true)}>{EXPOSURE_ASK.confirm}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
