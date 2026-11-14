/**
 * DG-263: Atlas's own release notes (`RELEASE_NOTES`, the About tab's list) written as a
 * project releases document (kind `release-notes`, RS-23 contract §6), so the Atlas project
 * the starter content seeds shows the same history on its Releases tab. `scripts/build-managed.mjs`
 * runs this when it stages the starter content; nothing in the text is reworded.
 *
 * One section per note, newest first as the list is: the heading `## <version> — <date>`; then
 * the note's text as paragraphs (its title, its summary, and an important notice as
 * `Important: <title>` followed by its detail, and DG-309's fixed feedback as one paragraph,
 * `Fixed from your feedback: <title>; <title>`, the About tab's fold); then one bullet per change, typed
 * `**New**`, `**Improved**` or `**Fixed**`, in the list's order. A note `/release` drafted
 * before the release ran has no version yet: its heading is `## Next release — <date>` (the
 * About tab's label for it), which the releases grammar reads as a release without a version.
 * React-free and pure; `releasesFromDocument` reads the result back exactly
 * (`scripts/tests/release-notes-document.test.mjs`).
 */
import type { ReleaseChangeType, ReleaseNote } from "./release-notes";
import { RELEASE_TIMELINE_LABELS } from "./release-timeline-labels";

/** The heading text of a note that has no version yet (the About tab's "Next release"). */
export const NEXT_RELEASE_HEADING = "Next release";

const TYPE_LABEL: Record<ReleaseChangeType, string> = {
  new: "New",
  improved: "Improved",
  fixed: "Fixed",
};

/** The paragraphs between a note's heading and its bullets, in order. */
export function releaseNoteParagraphs(note: ReleaseNote): string[] {
  const paragraphs = [note.title];
  if (note.summary) paragraphs.push(note.summary);
  if (note.important)
    paragraphs.push(
      `Important: ${note.important.title}`,
      note.important.detail,
    );
  if (note.fixedFeedback?.length)
    paragraphs.push(
      `${RELEASE_TIMELINE_LABELS.fixedFromFeedback}: ${note.fixedFeedback
        .map((item) => item.title)
        .join("; ")}`,
    );
  return paragraphs.filter((text) => text.trim() !== "");
}

/** `notes` as a `release-notes` Markdown document titled `title`. */
export function releaseNotesDocument(
  notes: readonly ReleaseNote[],
  title: string,
): string {
  const out = [
    "---",
    "kind: release-notes",
    `title: ${JSON.stringify(title)}`,
    "---",
  ];
  for (const note of notes) {
    out.push("", `## ${note.version ?? NEXT_RELEASE_HEADING} — ${note.date}`);
    for (const paragraph of releaseNoteParagraphs(note))
      out.push("", paragraph);
    if (note.changes.length) out.push("");
    for (const change of note.changes)
      out.push(`- **${TYPE_LABEL[change.type]}** ${change.text}`);
  }
  return `${out.join("\n")}\n`;
}
