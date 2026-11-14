/**
 * A person's face (owner 2026-10-22: who owns and who worked on an item matters on every
 * surface; the explorer, its detail card and the Access list): a person's picture from their profile (`/api/avatars/<subjectId>`), else their
 * initials, in the design system's `Avatar`. It is decorative: the person's name is always
 * written beside it, or the group names them.
 *
 * A person without a picture answers 404; the miss is remembered for the page's life, so a
 * folder of their documents does not ask again for every card. The signed-in person's own
 * picture is their profile's, so a change in Settings shows at once, and their initials are
 * their own name's, not those of the "You" written beside it.
 *
 * Owner decision 2026-10-29 ("one avatar colour everywhere"): the initials of a person without
 * a picture take the person's ink, from a hash of their id (`personInk`), as a light wash of that
 * colour behind darker letters of the same hue, in either theme (DG-273's wash). It is the same
 * colour on every surface and the colour of the person's comment marks; `tint` replaces it only
 * for a state, a resolved thread's pencil grey. A person not known by id stays grey.
 */
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  cn,
} from "@elabs-ai/components-ui";
import { inkWash, personInk } from "../comments/marks/ink";
import { useProfile } from "./profile/profile-store";
import { useManagedSession } from "./session";

/** People known to have no picture (their avatar answered 404 or failed). */
const missing = new Set<string>();

/** Where a person's picture is served (the profile routes, `server/managed/routes/profile.mjs`). */
export function avatarUrl(subjectId: string): string {
  return `/api/avatars/${encodeURIComponent(subjectId)}`;
}

export function PersonAvatar({
  subjectId,
  name,
  className,
  tint,
}: {
  /** `null`: the person is not known by id (an older server, a group): initials only. */
  subjectId: string | null;
  name: string;
  className?: string;
  /** A colour token (`var(--…)`) that replaces the person's own ink for a state. */
  tint?: string;
}) {
  const ink = tint ?? (subjectId === null ? undefined : personInk(subjectId));
  const session = useManagedSession();
  const profile = useProfile();
  const self = subjectId !== null && session?.subject.id === subjectId;
  const src =
    subjectId === null
      ? null
      : self && profile
        ? profile.avatarUrl
        : missing.has(subjectId)
          ? null
          : avatarUrl(subjectId);
  return (
    <Avatar
      aria-hidden="true"
      data-slot="person-avatar"
      data-ink={ink}
      className={cn("size-6", className)}
    >
      {src ? (
        <AvatarImage
          src={src}
          alt=""
          onLoadingStatusChange={(status) => {
            if (status === "error" && subjectId !== null && !self)
              missing.add(subjectId);
          }}
        />
      ) : null}
      <AvatarFallback
        style={ink ? inkWash(ink) : undefined}
        name={
          self
            ? (profile?.displayName ?? session?.subject.displayName ?? name)
            : name
        }
      />
    </Avatar>
  );
}
