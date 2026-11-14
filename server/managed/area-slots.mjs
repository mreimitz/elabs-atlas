/**
 * The root slots of the curated areas (DG-126, DG-299, DG-320).
 *
 * Public (`public-root`) and, since DG-299 (owner decision 2026-11-01), the
 * Catalog (`catalog-root`, migration 064: the former Public › Catalog with
 * its id kept) are the two areas curated per folder: one restricted root
 * everyone signed in reads, owned by administrators; anyone else owns a
 * folder there only through their own co-owner grant on an ordinary folder
 * at or above it. The Design area (DG-320, RS-27 concept §2.1 and §2.3,
 * migration 080) is the third: its root (`design-root`) and its three fixed
 * sections are curated the same way, except that a co-owner grant an
 * administrator gives on the Design root (the whole area) or on one section
 * (that section only) also makes that person an owner there: the named
 * design owners. The policy, the fact loader and the services read the
 * curated-area rule through these names, never through a folder's name.
 */
export const PUBLIC_ROOT_SLOT = "public-root";
export const CATALOG_ROOT_SLOT = "catalog-root";
export const DESIGN_ROOT_SLOT = "design-root";
/**
 * The Design root's fixed sections by slot, in the area's order (RS-27
 * concept §2.1); the database holds the same names (migration 080) and one
 * section per slot.
 */
export const DESIGN_AREA_CHILDREN = Object.freeze({
  "design-themes": "Themes",
  "design-stories": "Story designs",
  "design-documents": "Document designs",
});
export const DESIGN_SECTION_SLOTS = Object.freeze(
  Object.keys(DESIGN_AREA_CHILDREN),
);
export const CURATED_ROOT_SLOTS = Object.freeze([
  PUBLIC_ROOT_SLOT,
  CATALOG_ROOT_SLOT,
  DESIGN_ROOT_SLOT,
]);
/** Whether `slot` is the root slot of a curated area (Public, Catalog or Design). */
export const curatedRootSlot = (slot) => CURATED_ROOT_SLOTS.includes(slot);
/** Whether `slot` is the Design root's or one of its sections' (DG-320). */
export const designSlot = (slot) =>
  slot === DESIGN_ROOT_SLOT || DESIGN_SECTION_SLOTS.includes(slot);
