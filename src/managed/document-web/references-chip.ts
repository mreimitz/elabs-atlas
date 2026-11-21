/**
 * DG-373 (RS-33 contract 3, §2 "References chip"): the trust strip's chip over the document's
 * resolved embeds. Embeds in the states published, draft and withdrawn are live references;
 * catalog, missing and restricted ones are not. "N live references" then "all current", or the
 * counts of withdrawn, draft and changed-since-approval parts. No live reference: no chip.
 * Ported from the RS-33 reference rule (`referencesChip`); its cases are
 * `tests/fixtures/document-reader/masthead/references-chip.cases.json`.
 */

export interface ChipEmbed {
  state: string;
  changedSinceApproval?: boolean;
}

export type ChipTone = "calm" | "notice" | "warning";

export interface ReferencesChip {
  text: string;
  tone: ChipTone;
}

const LIVE = new Set(["published", "draft", "withdrawn"]);

export const REFERENCES_CHIP_LABELS = {
  live: (n: number) => `${n} live reference${n === 1 ? "" : "s"}`,
  current: "all current",
  withdrawn: (n: number) => `${n} withdrawn`,
  draft: (n: number) => `${n} draft`,
  changed: (n: number) => `${n} changed since approval`,
} as const;

export function referencesChip(
  embeds: readonly ChipEmbed[],
): ReferencesChip | null {
  const live = embeds.filter((e) => LIVE.has(e.state));
  if (live.length === 0) return null;
  const L = REFERENCES_CHIP_LABELS;
  const draft = live.filter((e) => e.state === "draft").length;
  const withdrawn = live.filter((e) => e.state === "withdrawn").length;
  const changed = live.filter(
    (e) => e.state === "published" && e.changedSinceApproval,
  ).length;
  const notes = [
    withdrawn ? L.withdrawn(withdrawn) : null,
    draft ? L.draft(draft) : null,
    changed ? L.changed(changed) : null,
  ].filter((note): note is string => note !== null);
  return {
    text: `${L.live(live.length)} · ${notes.length ? notes.join(" · ") : L.current}`,
    tone: withdrawn ? "warning" : notes.length ? "notice" : "calm",
  };
}
