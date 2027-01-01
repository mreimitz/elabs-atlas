/**
 * Which starter files and deliveries are a release story design (DG-323), and the audit action
 * that marks one as moved into Design › Story designs.
 *
 * Its own module, without imports, so the default design lookup (repositories/design-records.mjs)
 * can tell the starter's own design by the same rule as the seed (starter-seed.mjs) and the move
 * (design-story-move.mjs) without importing either.
 */

/** The stored kind of a release story design. */
export const STARTER_STORY_DESIGN_KIND = "story-template";
/**
 * The starter group of a release story design. A delivery key is the file's path, so it starts
 * with `templates/`: under its key as under the key before the story rename (DG-287).
 */
export const STARTER_STORY_DESIGN_GROUP = "templates";
/** Whether starter `file` is a release story design (seeded into Design › Story designs). */
export const isStarterStoryDesign = (file) =>
  file?.kind === STARTER_STORY_DESIGN_KIND &&
  file.group === STARTER_STORY_DESIGN_GROUP;

/** The audit action of the once-per-document marker the move records. */
export const STORY_DESIGN_MOVE_AUDIT_ACTION = "admin.starter-design.move";
