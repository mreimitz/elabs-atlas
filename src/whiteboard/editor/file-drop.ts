/**
 * DG-536: image files from the computer, as a payload of the board's drop target and as a paste.
 * Browsers hide a dragged file's name and type until the drop, so the whole pane is the outline,
 * and a file of another type is refused when it lands (`ImageUploads.add`).
 */
import type { Point } from "../../spec/whiteboard-source.mjs";
import type { DropPayload } from "./board-drop";
import { EDITOR_LABELS } from "./editor-labels";

export function filePayload({
  enabled,
  place,
}: {
  enabled(): boolean;
  place(files: readonly File[], at: Point): void;
}): DropPayload {
  const preview = { kind: "pane", hint: EDITOR_LABELS.dropImage } as const;
  return {
    id: "files",
    effect: "copy",
    matches: (types) => enabled() && types.includes("Files"),
    preview: () => preview,
    drop: (transfer, point) => place(Array.from(transfer.files), point),
  };
}

/**
 * What a paste puts on the board: its image files, else its words, else nothing. Cells copied from a
 * spreadsheet carry a picture of themselves beside their words: those are words. The name that a
 * file copied from a folder carries as text is not. Only plain text is ever used; the clipboard's
 * HTML is searched for a table and nothing else.
 */
export function pastedOnBoard(
  data: Pick<DataTransfer, "files" | "getData"> | null,
): { files: File[]; text: string } {
  const files = Array.from(data?.files ?? []);
  const text = data?.getData("text/plain") ?? "";
  if (files.length === 0) return { files, text };
  const names = new Set(files.map((file) => file.name));
  const words = text
    .split(/\r\n?|\n/)
    .some((line) => line.trim() !== "" && !names.has(line.trim()));
  const cells =
    words &&
    (text.includes("\t") || /<table\b/i.test(data?.getData("text/html") ?? ""));
  return cells ? { files: [], text } : { files, text: "" };
}
