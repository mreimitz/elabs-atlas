/**
 * DG-260: the right side of a choose-only picker. A diagram, component or document shows as the
 * insert picker shows it, without the embed form (`PickPreview` `formless`); an Image asset
 * shows its picture (the same read a profile's logo and gallery use); any other kind (a
 * project, a story) shows its title and kind, since nothing else of it is drawn here.
 */
import { StatePanel, Text } from "@elabs-ai/components-ui";
import { useState } from "react";
import { useDocumentPicture } from "../profile/profile-picture";
import { defaultForm, type WsPick } from "./model";
import { PickPreview, PREVIEW_LABELS } from "./pick-preview";

const DRAWN = new Set(["diagram", "component", "doc"]);

export const CHOOSE_PREVIEW_LABELS = {
  image: "Image",
  project: "Project",
  story: "Story",
  other: "Document",
} as const;

function kindName(kind: string): string {
  return kind in CHOOSE_PREVIEW_LABELS
    ? CHOOSE_PREVIEW_LABELS[kind as keyof typeof CHOOSE_PREVIEW_LABELS]
    : CHOOSE_PREVIEW_LABELS.other;
}

function Picture({ pick }: { pick: WsPick }) {
  const src = useDocumentPicture(pick.documentId);
  const [broken, setBroken] = useState<string | null>(null);
  if (src === null)
    return <StatePanel kind="loading" title={PREVIEW_LABELS.loading} />;
  if (src === broken)
    return <StatePanel kind="empty" title={PREVIEW_LABELS.unavailable} />;
  return (
    <img
      src={src}
      alt={pick.title}
      draggable={false}
      onError={() => setBroken(src)}
      className="mx-auto max-h-full max-w-full object-contain"
      data-slot="choose-preview-picture"
    />
  );
}

export function ChoosePreview({ pick }: { pick: WsPick }) {
  if (DRAWN.has(pick.kind))
    return (
      <PickPreview
        pick={pick}
        form={defaultForm(pick)}
        onForm={() => {}}
        formless
      />
    );
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3"
      data-slot="reference-preview"
    >
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-md border border-border bg-surface p-3">
        {pick.kind === "image" ? (
          <Picture pick={pick} />
        ) : (
          <div className="flex min-w-0 flex-col items-center gap-1 text-center">
            <Text className="font-medium break-words">{pick.title}</Text>
            <Text variant="meta" tone="muted">
              {kindName(pick.kind)}
            </Text>
          </div>
        )}
      </div>
    </div>
  );
}
