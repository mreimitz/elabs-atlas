/**
 * Settings → Personal → Notifications (DG-210): one switch per kind of inbox entry about
 * comments, editing and reviews. A switched-off kind is not written to the person's inbox at all.
 * Each switch saves at once. Part changes (DG-143) are not switchable. A server without the
 * settings (or a failed read) shows no section.
 */
import { organizationName } from "../pack/wording";
import { useEffect, useState } from "react";
import { DialogSection, Label, Switch, Text } from "@elabs-ai/components-ui";
import { isAbort, managedErrorMessage } from "../managed/client";
import { NOTIFICATION_EVENTS, type NotificationEvent } from "../managed/guards";
import { managedClient } from "../managed/store";

export const NOTIFICATION_LABELS = {
  title: "Notifications",
  description:
    "What comes to your inbox. Email notifications come in a later release.",
  failed: "Could not save the change",
  paused: `Changing notifications is paused while Atlas cannot reach the ${organizationName} directory.`,
  events: {
    "comment-new": ["New comments", "On documents you own or watch."],
    "comment-reply": ["Replies", "In threads you started or replied to."],
    "comment-mention": [
      "Mentions",
      "When someone mentions you, Owners or Administrators.",
    ],
    "comment-resolved": ["Resolved comments", "In threads you take part in."],
    "comment-reopened": ["Reopened comments", "In threads you take part in."],
    "lock-takeover-request": [
      "Requests to take over editing",
      "When someone asks to edit a document you are editing.",
    ],
    "review-requested": [
      "Review requests",
      "When someone asks to publish in a folder you own.",
    ],
    "review-decided": [
      "Review decisions",
      "When your request to publish is decided.",
    ],
  } satisfies Record<NotificationEvent, readonly [string, string]>,
} as const;

export function NotificationsSection({
  paused,
  client = managedClient,
}: {
  /** Directory-outage grace: writes are refused, so the switches are off limits. */
  paused: boolean;
  client?: typeof managedClient;
}) {
  const [off, setOff] = useState<readonly NotificationEvent[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const request = new AbortController();
    client()
      .notificationSettings(request.signal)
      .then(({ offEvents }) => setOff(offEvents))
      .catch((failure) => {
        if (!isAbort(failure)) setOff(null);
      });
    return () => request.abort();
  }, [client]);

  if (off === null) return null;

  async function toggle(event: NotificationEvent, on: boolean) {
    const next = on ? off!.filter((kind) => kind !== event) : [...off!, event];
    setBusy(true);
    setError(null);
    try {
      setOff((await client().setNotificationSettings(next)).offEvents);
    } catch (failure) {
      setError(managedErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogSection
      data-settings-section="notifications"
      title={NOTIFICATION_LABELS.title}
      description={NOTIFICATION_LABELS.description}
    >
      {paused ? <Text tone="muted">{NOTIFICATION_LABELS.paused}</Text> : null}
      <ul className="flex flex-col gap-3">
        {NOTIFICATION_EVENTS.map((event) => {
          const [label, hint] = NOTIFICATION_LABELS.events[event];
          const id = `notification-${event}`;
          return (
            <li key={event} className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor={id}>{label}</Label>
                <Text id={`${id}-hint`} variant="caption" tone="muted">
                  {hint}
                </Text>
              </div>
              <Switch
                id={id}
                aria-describedby={`${id}-hint`}
                checked={!off.includes(event)}
                disabled={busy || paused}
                onCheckedChange={(on) => void toggle(event, on)}
              />
            </li>
          );
        })}
      </ul>
      {error ? (
        <Text role="alert" variant="caption" className="text-destructive">
          {NOTIFICATION_LABELS.failed}: {error}
        </Text>
      ) : null}
    </DialogSection>
  );
}
