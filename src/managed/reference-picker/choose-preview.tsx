/**
 * DG-260: the right side of a choose-only picker. A diagram, component or document shows as the
 * insert picker shows it, without the embed form (`PickPreview` `formless`); an Image asset
 * shows its picture (the same read a profile's logo and gallery use); any other kind (a
 * project, a story) shows its title and kind, since nothing else of it is drawn here.
 *
 * DG-537: a picker that offers a story's scenes (`SceneChoice`, the whiteboard's) draws the story
 * and lets the person take it whole or one scene of it, read from the story's own source. A chart
 * is drawn too; no other choose-only picker offers one.
 */
import {
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatePanel,
  Text,
} from "@elabs-ai/components-ui";
import { useId, useMemo, useState } from "react";
import { StoryPart } from "../figures/story-part";
import { useDocumentPicture } from "../profile/profile-picture";
import { defaultForm, KIND_DETAIL, type WsPick } from "./model";
import {
  PickPreview,
  PREVIEW_LABELS,
  storyEntryFor,
  useLoadedPart,
} from "./pick-preview";
import { storyOutline } from "./story-forms";

/** DG-537: which scene of the chosen story is meant; null is the whole story. */
export interface SceneChoice {
  scene: string | null;
  onScene: (scene: string | null) => void;
}

const DRAWN = new Set(["diagram", "component", "doc", "chart"]);

/** The Select's value for the whole story; no scene id starts with a colon. */
const WHOLE = ":whole";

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

/** A story with the choice of one scene: its first scene stands for the whole story. */
function StoryChoice({
  pick,
  scenes: { scene, onScene },
}: {
  pick: WsPick;
  scenes: SceneChoice;
}) {
  const id = useId();
  const { status, loaded } = useLoadedPart(pick);
  const outline = useMemo(() => storyOutline(loaded?.text), [loaded]);
  const drawn = scene ?? outline.scenes[0]?.id;
  const known = outline.scenes.some((s) => s.id === drawn);
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3"
      data-slot="reference-preview"
    >
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-md border border-border bg-surface p-3">
        {status === "loading" ? (
          <StatePanel kind="loading" title={PREVIEW_LABELS.loading} />
        ) : loaded && drawn && known ? (
          <StoryPart
            key={drawn}
            entry={storyEntryFor(loaded, { form: "scene", scene: drawn })}
          />
        ) : (
          <StatePanel kind="empty" title={PREVIEW_LABELS.unavailable} />
        )}
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-scene`}>{PREVIEW_LABELS.scene}</Label>
        <Select
          value={scene ?? WHOLE}
          onValueChange={(value) => onScene(value === WHOLE ? null : value)}
        >
          <SelectTrigger
            id={`${id}-scene`}
            className="w-full"
            data-slot="choose-scene"
          >
            <SelectValue placeholder={PREVIEW_LABELS.chooseScene} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={WHOLE}>{PREVIEW_LABELS.wholeStory}</SelectItem>
            {outline.scenes.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.title ? `${s.title} (${s.id})` : s.id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

export function ChoosePreview({
  pick,
  scenes,
}: {
  pick: WsPick;
  scenes?: SceneChoice;
}) {
  if (scenes && pick.kind === "story")
    return <StoryChoice key={pick.documentId} pick={pick} scenes={scenes} />;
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
              {KIND_DETAIL[pick.kind]}
            </Text>
          </div>
        )}
      </div>
    </div>
  );
}
