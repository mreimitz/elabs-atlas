/** DG-625: what the server answers for `system` when it does not count (`view=without-usage`). */
export function withoutUsage(system) {
  const copy = structuredClone(system);
  copy.usage = null;
  for (const family of copy.colours.families)
    for (const group of family.groups)
      for (const row of group.rows) row.usedBy.count = null;
  for (const group of copy.artwork.kinds)
    for (const piece of group.pieces) piece.usage = null;
  for (const design of copy.slides.designs)
    for (const layout of design.layouts) {
      layout.usage = null;
      layout.stories = null;
    }
  for (const design of copy.documents.designs)
    design.usage = { documents: null, assets: [] };
  copy.health = copy.health.filter(
    (item) => item.id !== "adoption" && item.id !== "usage-partial",
  );
  return copy;
}
