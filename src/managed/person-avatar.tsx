/**
 * The former face of a person, kept for the uses DG-664 has not moved yet: a thin wrapper around
 * `person-face.tsx`, which holds the picture, the ink and the initials. A new use takes
 * `PersonFace`.
 */
import { LegacyPersonFace } from "./person-face";

export { avatarUrl } from "./person-face";

export function PersonAvatar(props: {
  /** `null`: the person is not known by id (an older server, a group): initials only. */
  subjectId: string | null;
  name: string;
  className?: string;
  /** A colour token (`var(--…)`) that replaces the person's own ink for a state. */
  tint?: string;
}) {
  return <LegacyPersonFace {...props} />;
}
