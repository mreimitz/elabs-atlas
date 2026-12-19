/**
 * Settings → Personal → Notifications (DG-210): one switch per kind of inbox entry about
 * comments, editing and reviews. A switched-off kind is not written to the person's inbox at all.
 * Each switch saves at once. Part changes (DG-143) are not switchable. A server without the
 * settings (or a failed read) shows no section.
 *
 * DG-150 S3: below the switches, one choice for email about changes to parts the person's
 * documents use: never (the default), for each change, or once a day. It saves at once and keeps
 * the switches; without a system mail sender it stays visible, disabled, and says why.
 */
import { organizationName } from "../pack/wording";
import { useEffect, useId, useState } from "react";
import {
  DialogSection,
  Label,
  RadioGroup,
  RadioGroupItem,
  Switch,
  Text,
} from "@elabs-ai/components-ui";
import { isAbort, managedErrorMessage } from "../managed/client";
import {
  CHANGE_EMAIL_MODES,
  NOTIFICATION_EVENTS,
  type ChangeEmailMode,
  type NotificationEvent,
  type NotificationSettings,
} from "../managed/guards";
import { managedClient } from "../managed/store";

export const NOTIFICATION_LABELS = {
  title: "Notifications",
  description:
    "What comes to your inbox, and which changes also come by email.",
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
  email: {
    label: "Email me about changes to parts my documents use",
    choices: {
      off: ["Never", "Part changes show in your inbox only."],
      each: [
        "For each change",
        "One email when a part is updated or withdrawn.",
      ],
      daily: ["Once a day", "One summary of the part changes since the last."],
    } satisfies Record<ChangeEmailMode, readonly [string, string]>,
    unavailable: "Email is off on this server: no mail sender is set up.",
  },
} as const;

/**
 * The email choice (DG-150 S3): a radio group of CHANGE_EMAIL_MODES. `available` false (no
 * system mail sender) disables it and says why; `disabled` covers a save in flight or a paused
 * directory.
 */
export function NotificationEmailChoice({
  email,
  available,
  disabled,
  onChange,
}: {
  email: ChangeEmailMode;
  available: boolean;
  disabled: boolean;
  onChange: (email: ChangeEmailMode) => void;
}) {
  const id = useId();
  const labels = NOTIFICATION_LABELS.email;
  return (
    <div className="flex flex-col gap-2" data-notification-email={email}>
      <Label id={`${id}-label`}>{labels.label}</Label>
      {available ? null : (
        <Text id={`${id}-reason`} variant="caption" tone="muted">
          {labels.unavailable}
        </Text>
      )}
      <RadioGroup
        value={email}
        onValueChange={(value) => onChange(value as ChangeEmailMode)}
        aria-labelledby={`${id}-label`}
        aria-describedby={available ? undefined : `${id}-reason`}
        disabled={disabled || !available}
        className="flex flex-col gap-2"
      >
        {CHANGE_EMAIL_MODES.map((mode) => {
          const [label, hint] = labels.choices[mode];
          const optionId = `${id}-${mode}`;
          return (
            <div key={mode} className="flex items-start gap-2">
              <RadioGroupItem
                id={optionId}
                value={mode}
                data-notification-email-choice={mode}
                className="mt-0.5"
              />
              <Label
                htmlFor={optionId}
                className="flex flex-col items-start gap-0.5 font-normal"
              >
                <span className="text-body font-medium text-foreground">
                  {label}
                </span>
                <span className="text-caption text-muted-foreground">
                  {hint}
                </span>
              </Label>
            </div>
          );
        })}
      </RadioGroup>
    </div>
  );
}

export function NotificationsSection({
  paused,
  client = managedClient,
}: {
  /** Directory-outage grace: writes are refused, so the switches are off limits. */
  paused: boolean;
  client?: typeof managedClient;
}) {
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const request = new AbortController();
    client()
      .notificationSettings(request.signal)
      .then(setSettings)
      .catch((failure) => {
        if (!isAbort(failure)) setSettings(null);
      });
    return () => request.abort();
  }, [client]);

  if (settings === null) return null;
  const off = settings.offEvents;

  async function save(
    offEvents: readonly NotificationEvent[],
    email?: ChangeEmailMode,
  ) {
    setBusy(true);
    setError(null);
    try {
      setSettings(await client().setNotificationSettings(offEvents, email));
    } catch (failure) {
      setError(managedErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  const toggle = (event: NotificationEvent, on: boolean) =>
    save(on ? off.filter((kind) => kind !== event) : [...off, event]);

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
      <NotificationEmailChoice
        email={settings.email}
        available={settings.emailAvailable}
        disabled={busy || paused}
        onChange={(email) => void save(off, email)}
      />
      {error ? (
        <Text role="alert" variant="caption" className="text-destructive">
          {NOTIFICATION_LABELS.failed}: {error}
        </Text>
      ) : null}
    </DialogSection>
  );
}
