/**
 * DG-608 (C7): the line a design draft's editor shows before it is proposed, from the server's
 * count of what publishing it moves (`GET /api/v1/design-drafts/{documentId}/impact`): "Publishing
 * this changes N assets that follow the latest version; M are pinned and stay." Assets that stay on
 * an older version (a major step holds them back) are named too: "S stay on their version".
 * Null, so no line is drawn, while nothing is known yet, for a design nobody published, for a
 * text that is no valid design and when nothing follows, stays or is pinned. "at least" when the server counted only the
 * newest of a kind. Plain JavaScript (types in draft-impact-line.d.mts) so Node's own test runner
 * loads it.
 */
export function draftImpactLine(impact) {
  if (!impact || !impact.published || !impact.valid) return null;
  const { follows, pinned } = impact;
  const stays = impact.stays ?? 0;
  if (follows === 0 && stays === 0 && pinned === 0) return null;
  const atLeast = impact.complete ? "" : "at least ";
  const moved =
    follows === 0
      ? "no asset that follows"
      : follows === 1
        ? `${atLeast}1 asset that follows`
        : `${atLeast}${follows} assets that follow`;
  const behind =
    stays === 0
      ? ""
      : stays === 1
        ? "; 1 stays on its version"
        : `; ${stays} stay on their version`;
  const held =
    pinned === 0
      ? ""
      : pinned === 1
        ? "; 1 is pinned and stays"
        : `; ${pinned} are pinned and stay`;
  return `Publishing this changes ${moved} the latest version${behind}${held}.`;
}
