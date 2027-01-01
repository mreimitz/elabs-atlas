/**
 * DG-204 — the draft lock's banner, above the document: "X is editing" with Ask to take over
 * for a person who may edit but cannot, and "X asks to take over" with Hand over and Keep
 * editing for the holder. It sits in the document's column like the conflict banner, not
 * over it, so reading, lenses and comments stay usable. It draws nothing when nobody holds
 * the lock (a reader of the published version gets an empty answer from the server).
 */
import { useEffect, useSyncExternalStore } from "react";
import { Lock } from "lucide-react";
import { Button, Text } from "@elabs-ai/components-ui";
import { bannerKind, presenceStore } from "./presence-store";
import { presence } from "./presence-host";
import { PersonButton } from "../managed/person-card";
import { PEOPLE_LABELS } from "./people-list";

export const BANNER_LABELS = {
  editing: (name: string) => `${name} is editing`,
  editingHint: "You can read, switch views and comment meanwhile.",
  ask: "Ask to take over",
  asked: (name: string) =>
    `Asked ${name} to hand over. Waiting for the answer.`,
  request: (name: string) => `${name} asks to take over`,
  /** The card's line, under the name: the sentence without it. */
  requestCard: "Asks to take over",
  requestHint: "Your unsaved changes stay as your draft.",
  handOver: "Hand over",
  keep: "Keep editing",
} as const;

export function EditingBanner({ documentId }: { documentId: string }) {
  useEffect(() => {
    const controller = presence();
    controller.open(documentId);
    return () => controller.close(documentId);
  }, [documentId]);
  const state = useSyncExternalStore(
    presenceStore.subscribe,
    presenceStore.get,
  );
  const lock = state.locks[documentId];
  const kind = bannerKind(lock);
  if (kind === "none" || !lock?.holder) return null;
  const controller = presence();
  const asking = Boolean(state.asking[documentId]);
  const notice = state.notice[documentId];
  const request = lock.takeoverRequest;
  const face =
    kind === "takeover-request" && request ? request.requestedBy : lock.holder;
  const sentence =
    kind === "takeover-request" && request
      ? BANNER_LABELS.request(request.requestedBy.displayName)
      : BANNER_LABELS.editing(lock.holder.displayName);
  return (
    <div
      role={kind === "takeover-request" ? "alert" : "status"}
      data-slot="editing-banner"
      className="mx-4 mt-2 flex flex-wrap items-center gap-3 rounded-md border bg-muted px-3 py-2"
    >
      <Lock aria-hidden="true" className="size-4 shrink-0" />
      {/* No ring: the words beside it say who is editing (a state is shown once). */}
      <PersonButton
        // Another person is another card: an open one closes.
        key={face.id}
        person={{ subjectId: face.id, name: face.displayName }}
        place="other"
        line={
          kind === "takeover-request" && request
            ? BANNER_LABELS.requestCard
            : PEOPLE_LABELS.editing
        }
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Text className="font-medium">{sentence}</Text>
        <Text variant="meta" tone="muted">
          {kind === "takeover-request"
            ? BANNER_LABELS.requestHint
            : asking
              ? BANNER_LABELS.asked(lock.holder.displayName)
              : (notice ?? BANNER_LABELS.editingHint)}
        </Text>
      </div>
      <div className="flex flex-wrap gap-2">
        {kind === "takeover-request" ? (
          <>
            <Button
              size="sm"
              onClick={() => void controller.handOver(documentId)}
            >
              {BANNER_LABELS.handOver}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void controller.keepEditing(documentId)}
            >
              {BANNER_LABELS.keep}
            </Button>
          </>
        ) : asking ? null : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void controller.requestTakeover(documentId)}
          >
            {BANNER_LABELS.ask}
          </Button>
        )}
      </div>
    </div>
  );
}
