/**
 * The Users table's bulk actions (DG-198): one confirmation for everyone selected, one request
 * for them all. Suspension names each person with the ETag read when the dialog submits, so a
 * person changed in the meantime refuses the whole request (all or nothing) and the
 * administrator reloads and asks again.
 */
import { useEffect, useId, useState } from "react";
import {
  Alert,
  AlertDescription,
  Dialog,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { managedClient } from "../store";
import {
  ADMIN_LABELS,
  OneLineField,
  adminErrorMessage,
  useCommandGuard,
} from "./common";
import type { AdminUser } from "./guards";
import { PersonButton } from "../person-card";
import { SUSPENSION_REASON_MAX, reasonError } from "./suspension-reason";
import { personStatus } from "./users-model";

export const BULK_LABELS = {
  suspendTitle: (count: number) =>
    `Suspend ${count} ${count === 1 ? "person" : "people"}?`,
  suspendDescription:
    "They are signed out everywhere at once and their API keys stop working. All of them are suspended, or none if one cannot be.",
  confirmSuspend: "Suspend",
  suspending: "Suspending…",
  suspendedToast: (count: number) =>
    `${count} ${count === 1 ? "person is" : "people are"} suspended`,
  signOutTitle: (count: number) =>
    `Sign out ${count} ${count === 1 ? "person" : "people"} everywhere?`,
  signOutDescription:
    "Ends all of their sessions and revokes all of their API keys. They can sign in again and create new keys; to keep them out, suspend them instead.",
  confirmSignOut: "Sign out and revoke keys",
  signedOutToast: (count: number) =>
    `${count} ${count === 1 ? "person is" : "people are"} signed out everywhere`,
  signedOutDetail: (sessions: number, keys: number) =>
    `Ended ${sessions} ${sessions === 1 ? "session" : "sessions"} and revoked ${keys} API ${keys === 1 ? "key" : "keys"}.`,
  people: "People affected",
  /** DG-665: the line of one person's card in that list. */
  affected: "Affected by this change",
  stale:
    "Someone changed one of these people at the same moment, so nobody was changed. Reload the list and ask again.",
  cancel: "Cancel",
} as const;

function PeopleList({ people }: { people: readonly AdminUser[] }) {
  return (
    <ul
      aria-label={BULK_LABELS.people}
      data-slot="admin-bulk-people"
      // The padding keeps a face's focus ring clear of the scrolling edge.
      className="-m-1 flex max-h-40 flex-col gap-1 overflow-y-auto p-1 text-meta"
    >
      {people.map((person) => (
        <li key={person.id} className="flex min-w-0 items-center gap-2">
          {/* The button is 24 px; the margin takes the room back. */}
          <span className="-m-0.5 inline-flex">
            <PersonButton
              person={{
                subjectId: person.id,
                name: person.displayName,
                kind:
                  personStatus(person) === "invited" ? "invited" : undefined,
              }}
              size="xs"
              place="other"
              line={BULK_LABELS.affected}
            />
          </span>
          <span className="truncate" title={person.displayName}>
            {person.displayName}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Hold the open people while the dialog closes, so its content does not empty mid-animation. */
function useHeld(people: readonly AdminUser[] | null) {
  const [held, setHeld] = useState<readonly AdminUser[]>([]);
  useEffect(() => {
    if (people && people.length > 0) setHeld(people);
  }, [people]);
  return held;
}

export function BulkSuspendDialog({
  people,
  onOpenChange,
  onDone,
  onCloseAutoFocus,
}: {
  people: readonly AdminUser[] | null;
  onOpenChange: (open: boolean) => void;
  onDone: (users: AdminUser[]) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const id = useId();
  const guard = useCommandGuard();
  const { finish } = guard;
  const held = useHeld(people);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setReason("");
    setProblem(null);
    setError(null);
    finish();
  }, [people, finish]);

  const submit = async () => {
    if (!guard.mayClose() || !people || people.length === 0) return;
    const bad = reasonError(reason);
    setProblem(bad);
    setError(null);
    if (bad) return;
    guard.start();
    try {
      const fresh = await Promise.all(
        people.map((person) => managedClient().getAdminUser(person.id)),
      );
      const done = await managedClient().bulkSuspendUsers(
        reason.trim(),
        fresh.map((tagged) => ({
          subjectId: tagged.value.id,
          etag: tagged.etag,
        })),
      );
      guard.finish();
      onDone(done.map((item) => item.user));
      toast.success(BULK_LABELS.suspendedToast(done.length));
      onOpenChange(false);
    } catch (caught) {
      guard.finish();
      const message = adminErrorMessage(caught, {
        conflict: BULK_LABELS.stale,
        stale: BULK_LABELS.stale,
        invalid: `Atlas refused this reason. Use one line of plain text, at most ${SUSPENSION_REASON_MAX} characters.`,
      });
      if (guard.alive()) setError(message);
      else toast.error(message);
    }
  };

  return (
    <Dialog
      open={people !== null && people.length > 0}
      onOpenChange={(open) => {
        if (open || guard.mayClose()) onOpenChange(open);
      }}
    >
      <DialogShell
        data-slot="admin-bulk-suspend"
        size="md"
        variant="destructive"
        onCloseAutoFocus={onCloseAutoFocus}
        title={BULK_LABELS.suspendTitle((people ?? held).length)}
        description={BULK_LABELS.suspendDescription}
        bodyClassName="flex flex-col gap-4"
        onEscapeKeyDown={(event) => {
          if (!guard.mayClose()) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (!guard.mayClose()) event.preventDefault();
        }}
        secondary={{ label: BULK_LABELS.cancel, disabled: guard.pending }}
        primary={{
          label: guard.pending
            ? BULK_LABELS.suspending
            : BULK_LABELS.confirmSuspend,
          busy: guard.pending,
          onClick: () => void submit(),
        }}
      >
        <PeopleList people={people ?? held} />
        <OneLineField
          id={`${id}-reason`}
          name="reason"
          label="Reason"
          hint={`One line, recorded in the audit log. At most ${SUSPENSION_REASON_MAX} characters.`}
          value={reason}
          max={SUSPENSION_REASON_MAX}
          error={problem}
          onChange={(next) => {
            setReason(next);
            setProblem(null);
          }}
        />
        {error ? (
          <Alert variant="destructive" data-slot="admin-command-error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}

export function BulkSignOutDialog({
  people,
  onOpenChange,
  onDone,
  onCloseAutoFocus,
}: {
  people: readonly AdminUser[] | null;
  onOpenChange: (open: boolean) => void;
  /** Counts in the rows are stale now: the table reads the people again. */
  onDone: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const guard = useCommandGuard();
  const { finish } = guard;
  const held = useHeld(people);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    finish();
  }, [people, finish]);

  const submit = async () => {
    if (!guard.mayClose() || !people || people.length === 0) return;
    guard.start();
    setError(null);
    try {
      const done = await managedClient().bulkSignOutUsers(
        people.map((person) => person.id),
      );
      guard.finish();
      toast.success(BULK_LABELS.signedOutToast(done.length), {
        description: BULK_LABELS.signedOutDetail(
          done.reduce((sum, item) => sum + item.revokedSessions, 0),
          done.reduce((sum, item) => sum + item.revokedApiKeys, 0),
        ),
      });
      onDone();
      onOpenChange(false);
    } catch (caught) {
      guard.finish();
      const message = adminErrorMessage(caught, ADMIN_LABELS.changed);
      if (guard.alive()) setError(message);
      else toast.error(message);
    }
  };

  return (
    <Dialog
      open={people !== null && people.length > 0}
      onOpenChange={(open) => {
        if (open || guard.mayClose()) onOpenChange(open);
      }}
    >
      <DialogShell
        data-slot="admin-bulk-sign-out"
        size="sm"
        variant="destructive"
        onCloseAutoFocus={onCloseAutoFocus}
        title={BULK_LABELS.signOutTitle((people ?? held).length)}
        description={BULK_LABELS.signOutDescription}
        bodyClassName="flex flex-col gap-3"
        secondary={{ label: BULK_LABELS.cancel, disabled: guard.pending }}
        primary={{
          label: BULK_LABELS.confirmSignOut,
          busy: guard.pending,
          onClick: () => void submit(),
        }}
      >
        <PeopleList people={people ?? held} />
        {error ? (
          <Text
            variant="caption"
            role="alert"
            data-slot="admin-command-error"
            className="text-destructive"
          >
            {error}
          </Text>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}
