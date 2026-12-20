/**
 * Settings → Personal (owner decision of 2026-10-04): everything that belongs to the person,
 * not the deployment. The theme for this device; the document editor's toolbar (DG-194); for a
 * signed-in (managed) session, the owner's passkey on a personal sign-in deployment (DG-397), the person's notification switches (DG-210), the feedback they sent (DG-308) and own API keys. Without a
 * session (the gate's probe failed) the API keys section says the session could not be loaded.
 */
import { FlaskConical } from "lucide-react";
import { Button, DialogSection, Text } from "@elabs-ai/components-ui";
import { MyFeedbackSection } from "../feedback/feedback-lists";
import { ApiKeysSection } from "../managed/api-keys/api-keys-section";
import { MyAnswersSection } from "../managed/profile/my-answers-page";
import { PasskeySection } from "../managed/sign-in/passkey-section";
import { SETTINGS_PREVIEW_ROUTE, navigate } from "../routes/use-hash";
import { SessionUnavailableNote } from "../shell/session-unavailable";
import { AppearanceSection } from "./appearance-section";
import { EditorToolbarSection } from "./editor-toolbar-section";
import { NotificationsSection } from "./notifications-section";
import { ProfileSection } from "./profile-section";

export const PERSONAL_LABELS = {
  apiKeys: "API keys",
  previewHint:
    "Development build: try API keys and Administration with sample data. Nothing is saved.",
  openPreview: "Open the preview",
} as const;

/** Where the MCP tab's "Manage API keys" lands. */
export const API_KEYS_ANCHOR = "settings-api-keys";

export function PersonalTab({
  managed,
  paused,
}: {
  /** A session is known: the person has their own API keys. */
  managed: boolean;
  /** Directory-outage grace: writes are refused, so none are offered. */
  paused: boolean;
}) {
  return (
    <div className="flex flex-col gap-8">
      {managed ? <ProfileSection paused={paused} /> : null}
      {/* DG-397: only on a personal sign-in deployment that offers passkeys. */}
      {managed ? <PasskeySection paused={paused} /> : null}
      <AppearanceSection />
      <EditorToolbarSection />
      {managed ? <NotificationsSection paused={paused} /> : null}
      {managed ? <MyFeedbackSection /> : null}
      {managed ? <MyAnswersSection paused={paused} /> : null}
      {managed ? (
        <ApiKeysSection id={API_KEYS_ANCHOR} paused={paused} />
      ) : (
        <DialogSection
          data-settings-section="api-keys-session-unavailable"
          title={PERSONAL_LABELS.apiKeys}
        >
          <SessionUnavailableNote section="apiKeys" />
          {/* Development builds only: the hosted-only sections with sample data. */}
          {import.meta.env.DEV ? (
            <div
              data-slot="settings-preview-link"
              className="flex flex-col items-start gap-2 border-t border-rule pt-3"
            >
              <Text variant="caption" tone="muted">
                {PERSONAL_LABELS.previewHint}
              </Text>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate(SETTINGS_PREVIEW_ROUTE)}
              >
                <FlaskConical aria-hidden="true" />
                {PERSONAL_LABELS.openPreview}
              </Button>
            </div>
          ) : null}
        </DialogSection>
      )}
    </div>
  );
}
