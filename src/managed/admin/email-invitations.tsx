/**
 * Open email invitations (DG-397 B3), shown in Settings → Administration → Users above the
 * people table on a personal sign-in deployment: an address has no person row until their first
 * Google sign-in consumes the invitation. Revoking uses the Users tab's cancel action (the
 * `MailX` icon, "Revoke invitation…"). Anything this list cannot load is quiet: the table below
 * stays the page.
 */
import { useCallback, useEffect, useState } from "react";
import { MailX } from "lucide-react";
import { Button, Dialog, Text, toast } from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { managedClient } from "../store";
import { formatWhen } from "../session";
import { adminErrorMessage, useCommandGuard } from "./common";
import type { EmailInvitation } from "./guards";

export const EMAIL_INVITATION_LABELS = {
  list: "Invited by email address",
  invitedBy: (name: string | null, when: string) =>
    name ? `Invited by ${name} on ${when}` : `Invited on ${when}`,
  revoke: "Revoke invitation…",
  title: (email: string) => `Revoke the invitation for ${email}?`,
  description: "They cannot create an account with this address any more.",
  confirm: "Revoke invitation",
  keep: "Keep invitation",
  revoked: (email: string) => `The invitation for ${email} is revoked`,
  gone: (email: string) =>
    `${email} has no open invitation any more. Close this dialog and check the list.`,
  failed: (email: string) => `The invitation for ${email} was not revoked`,
} as const;

/** The open invitations and a way to read them again; `null` until the first answer. */
export function useEmailInvitations(enabled: boolean) {
  const [items, setItems] = useState<readonly EmailInvitation[] | null>(null);
  const reload = useCallback(() => {
    managedClient()
      .listEmailInvitations()
      .then(
        ({ items: next }) => setItems(next),
        () => undefined,
      );
  }, []);
  useEffect(() => {
    if (enabled) reload();
  }, [enabled, reload]);
  return { items, reload };
}

export function EmailInvitationsList({
  items,
  paused,
  onChanged,
}: {
  items: readonly EmailInvitation[];
  paused: boolean;
  onChanged: () => void;
}) {
  const [target, setTarget] = useState<EmailInvitation | null>(null);
  const guard = useCommandGuard();
  const { finish } = guard;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    finish();
  }, [target, finish]);
  if (items.length === 0 && target === null) return null;
  const confirm = () => {
    if (!target || !guard.mayClose()) return;
    guard.start();
    setError(null);
    const invitation = target;
    managedClient()
      .cancelEmailInvitation(invitation.id)
      .then(
        () => {
          guard.finish();
          onChanged();
          toast.success(EMAIL_INVITATION_LABELS.revoked(invitation.email));
          setTarget(null);
        },
        (caught: unknown) => {
          guard.finish();
          const message = adminErrorMessage(
            caught,
            EMAIL_INVITATION_LABELS.gone(invitation.email),
          );
          if (guard.alive()) setError(message);
          else
            toast.error(EMAIL_INVITATION_LABELS.failed(invitation.email), {
              description: message,
            });
        },
      );
  };
  return (
    <>
      <ul
        aria-label={EMAIL_INVITATION_LABELS.list}
        data-slot="admin-email-invitations"
        className="flex flex-col divide-y divide-border"
      >
        {items.map((item) => (
          <li
            key={item.id}
            data-slot="admin-email-invitation"
            className="flex items-center justify-between gap-2 py-1"
          >
            <div className="flex min-w-0 flex-col">
              <Text className="truncate">{item.email}</Text>
              <Text variant="meta" tone="muted">
                {EMAIL_INVITATION_LABELS.invitedBy(
                  item.invitedByName,
                  formatWhen(item.invitedAt),
                )}
              </Text>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={paused}
              title={EMAIL_INVITATION_LABELS.revoke}
              aria-label={EMAIL_INVITATION_LABELS.revoke}
              onClick={() => setTarget(item)}
            >
              <MailX aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && guard.mayClose()) setTarget(null);
        }}
      >
        <DialogShell
          size="sm"
          variant="destructive"
          title={EMAIL_INVITATION_LABELS.title(target?.email ?? "")}
          description={EMAIL_INVITATION_LABELS.description}
          secondary={{ label: EMAIL_INVITATION_LABELS.keep }}
          primary={{
            label: EMAIL_INVITATION_LABELS.confirm,
            busy: guard.pending,
            onClick: confirm,
          }}
        >
          {error ? (
            <p
              role="alert"
              data-slot="admin-command-error"
              className="text-meta text-destructive"
            >
              {error}
            </p>
          ) : null}
        </DialogShell>
      </Dialog>
    </>
  );
}
