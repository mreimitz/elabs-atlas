/**
 * Settings → Personal (owner decision of 2026-10-04): everything that belongs to the person,
 * not the deployment. The theme for this device; the document editor's toolbar (DG-194); for a
 * signed-in (managed) session, the person's notification switches (DG-210), the feedback they sent (DG-308) and own API keys. Local mode has no accounts, so it explains where keys live instead of
 * offering an editor that could not work.
 */
import { ArrowRight, FlaskConical } from "lucide-react";
import { Button, DialogSection, Text } from "@elabs-ai/components-ui";
import { MyFeedbackSection } from "../feedback/feedback-lists";
import { ApiKeysSection } from "../managed/api-keys/api-keys-section";
import { SETTINGS_PREVIEW_ROUTE, navigate } from "../routes/use-hash";
import { AppearanceSection } from "./appearance-section";
import { EditorToolbarSection } from "./editor-toolbar-section";
import { NotificationsSection } from "./notifications-section";
import { ProfileSection } from "./profile-section";

export const PERSONAL_LABELS = {
  apiKeys: "API keys",
  localKeysHint:
    "Personal API keys belong to the hosted Atlas, where they let an AI assistant work as you.",
  localKeysBody:
    "This local workspace has no accounts and needs no key: MCP clients on this computer connect to it directly.",
  openMcp: "MCP connection",
  previewHint:
    "Development build: try API keys and Administration with sample data. Nothing is saved.",
  openPreview: "Open the preview",
} as const;

/** Where the MCP tab's "Manage API keys" lands. */
export const API_KEYS_ANCHOR = "settings-api-keys";

export function PersonalTab({
  managed,
  paused,
  onOpenMcp,
}: {
  /** A managed (version 2) session: the person has their own API keys. */
  managed: boolean;
  /** Directory-outage grace: writes are refused, so none are offered. */
  paused: boolean;
  onOpenMcp: () => void;
}) {
  return (
    <div className="flex flex-col gap-8">
      {managed ? <ProfileSection paused={paused} /> : null}
      <AppearanceSection />
      <EditorToolbarSection />
      {managed ? <NotificationsSection paused={paused} /> : null}
      {managed ? <MyFeedbackSection /> : null}
      {managed ? (
        <ApiKeysSection id={API_KEYS_ANCHOR} paused={paused} />
      ) : (
        <DialogSection
          data-settings-section="api-keys-local"
          title={PERSONAL_LABELS.apiKeys}
          description={PERSONAL_LABELS.localKeysHint}
        >
          <Text tone="muted">{PERSONAL_LABELS.localKeysBody}</Text>
          <Button variant="outline" className="self-start" onClick={onOpenMcp}>
            {PERSONAL_LABELS.openMcp}
            <ArrowRight aria-hidden="true" />
          </Button>
          {/* Development builds only: where the hosted-only sections can be seen locally. */}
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
