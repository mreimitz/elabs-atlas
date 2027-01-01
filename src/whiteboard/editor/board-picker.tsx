/**
 * DG-537: the board's asset picker: the shared reference picker with the board's own kinds and
 * words. Every kind can be placed, so the board names them all here; no other picker's list
 * changes. A story is placed whole or as one scene. For a story already on the board the same
 * dialog offers that story's scenes alone.
 */
import { useMemo } from "react";
import { DOCUMENT_KINDS } from "../../managed/guards";
import type { ChosenPick, WsPick } from "../../managed/reference-picker/model";
import { ReferencePickerDialog } from "../../managed/reference-picker/reference-picker-dialog";
import type { BoardPickerProps } from "./board-assets";
import { EDITOR_LABELS } from "./editor-labels";
import type { PlacedAsset } from "./placement";

/** DG-590: every kind but a form, which nothing offers until its page arrives. */
const PLACED_KINDS = DOCUMENT_KINDS.filter((kind) => kind !== "form");

const placed = (pick: ChosenPick, scene: string | null): PlacedAsset | null =>
  pick.source === "ws"
    ? {
        assetId: pick.documentId,
        kind: pick.kind,
        ...(scene ? { part: scene } : {}),
      }
    : null;

export default function BoardPicker({
  selfId,
  story,
  onSelect,
  onPick,
  onClose,
  onCloseAutoFocus,
}: BoardPickerProps) {
  const storyId = story?.assetId;
  // One object for the dialog's life: the preview reads the story again for a new one.
  const pick = useMemo<WsPick | null>(
    () =>
      storyId === undefined
        ? null
        : { source: "ws", documentId: storyId, title: "", kind: "story" },
    [storyId],
  );
  const words = pick ? EDITOR_LABELS.scenePicker : EDITOR_LABELS.assetPicker;
  return (
    <ReferencePickerDialog
      open
      selfId={selfId}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      choose={{
        kinds: PLACED_KINDS,
        title: words.title,
        labels: words,
        review: true,
        scenes: true,
        ...(pick ? { story: { pick, scene: story?.scene ?? null } } : {}),
        onSelect: (chosen) => {
          const asset = placed(chosen, null);
          if (asset) onSelect?.(asset);
        },
        onChoose: (chosen, scene) => {
          const asset = placed(chosen, scene);
          if (asset) onPick(asset);
        },
      }}
    />
  );
}
