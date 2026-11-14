/** Version drift is recoverable only by an explicit refresh, never a transient retry. */
export const STORY_CHANGED =
  "This story changed since you opened it. Refresh to open the current version.";
export class StoryVersionChangedError extends Error {
  constructor(message = STORY_CHANGED) {
    super(message);
    this.name = "StoryVersionChangedError";
  }
}
export function isStoryVersionChanged(error: unknown): boolean {
  return error instanceof Error && error.name === "StoryVersionChangedError";
}
