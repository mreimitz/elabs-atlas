/**
 * DG-262: Follow / Unfollow a project (RS-23 contract §4 `PUT`/`DELETE …/follow`), on the
 * Project page beside the stage and on a project's card (board and Explorer grid). A follower
 * is told in the inbox about each release and stage move. The owner and the contributors follow
 * by being members and cannot unfollow: for them the button shows "Following", disabled. The
 * server decides; a refusal shows as a toast and the button keeps its last answered state.
 */
import { useEffect, useState } from "react";
import { Button, cn, toast } from "@elabs-ai/components-ui";
import { Star } from "lucide-react";
import { managedErrorMessage } from "../client";
import { managedClient } from "../store";
import { useManagedSession } from "../session";
import { isAdministratorSession } from "../../settings/settings-tabs";
import type { ProjectCard, ProjectFollow } from "./project-guards";

export const FOLLOW_LABELS = {
  follow: "Follow",
  following: "Following",
  followingCount: (n: number) => `Following · ${n}`,
  memberOf: (name: string) =>
    `You follow ${name} as one of its people; contributors follow automatically`,
  failed: (name: string) => `Could not change following ${name}`,
} as const;

/** One project's follow state, answered by the server after each press. */
export function useProjectFollow(
  documentId: string,
  initial: ProjectFollow,
  onChange?: (next: ProjectFollow) => void,
) {
  const [state, setState] = useState<ProjectFollow>(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setState({
      following: initial.following,
      followerCount: initial.followerCount,
    });
  }, [documentId, initial.following, initial.followerCount]);
  const toggle = async (name: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const client = managedClient();
      const next = state.following
        ? await client.unfollowProject(documentId)
        : await client.followProject(documentId);
      setState(next);
      onChange?.(next);
    } catch (error) {
      toast.error(FOLLOW_LABELS.failed(name), {
        description: managedErrorMessage(error),
      });
    } finally {
      setBusy(false);
    }
  };
  return { state, busy, toggle };
}

export function ProjectFollowButton({
  documentId,
  name,
  following,
  followerCount,
  member,
  showCount,
  onChange,
  className,
}: {
  documentId: string;
  name: string;
  following: boolean;
  followerCount: number;
  /** The owner or a contributor: they follow implicitly and cannot unfollow. */
  member: boolean;
  /**
   * The page's button: "Following · N" rather than "Following", and a secondary button in both
   * states (the page's main content is the project, not the follow).
   */
  showCount?: boolean;
  onChange?: (next: ProjectFollow) => void;
  className?: string;
}) {
  const { state, busy, toggle } = useProjectFollow(
    documentId,
    { following, followerCount },
    onChange,
  );
  const on = member || state.following;
  const label = on
    ? showCount
      ? FOLLOW_LABELS.followingCount(state.followerCount)
      : FOLLOW_LABELS.following
    : FOLLOW_LABELS.follow;
  return (
    <Button
      type="button"
      size="sm"
      variant={showCount ? "secondary" : on ? "default" : "outline"}
      data-slot="project-follow"
      data-following={on ? "" : undefined}
      // A member's Following on the page is a fact, not a dead control: it keeps full contrast.
      className={cn(member && showCount && "disabled:opacity-100", className)}
      disabled={member || busy}
      title={member ? FOLLOW_LABELS.memberOf(name) : undefined}
      // The visible words are the name (a voice user says what they see); the title says why
      // a member's button is off.
      onClick={(event) => {
        // On a card the button sits above the card's link: the press is the button's alone.
        event.preventDefault();
        event.stopPropagation();
        void toggle(name);
      }}
    >
      <Star aria-hidden="true" fill={on ? "currentColor" : "none"} />
      {label}
    </Button>
  );
}

/** The classes a card's Follow takes. */
const CARD_FOLLOW = "h-6 gap-1 px-2 text-meta [&_svg]:size-3";

/**
 * Its wrapper: shown with the card's Open pill (hover, focus, touch). The wrapper, not the
 * button, hides it: a member's button is disabled, and the button's own disabled fade would
 * otherwise win over the hiding and leave a pale Following over the card's name.
 */
const CARD_FOLLOW_SHOW =
  "pointer-events-auto opacity-0 group-focus-within/project:opacity-100 group-hover/project:opacity-100 pointer-coarse:opacity-100 focus-within:opacity-100 motion-safe:transition-opacity";

/**
 * Whether the reader is one of the card's people. A card names its owner only; the stage
 * permission stands for a co-owner, except for an administrator, who holds it without being one.
 */
export function cardMember(
  card: Pick<ProjectCard, "owner" | "permissions">,
  subjectId: string | null,
  administrator: boolean,
): boolean {
  if (subjectId === null) return false;
  if (card.owner?.id === subjectId) return true;
  return card.permissions.setStage && !administrator;
}

/**
 * Follow on a project's card (board and Explorer grid): none on a Personal draft (RS-23 §7) or
 * when the server did not say whether the reader follows.
 */
export function CardFollow({
  card,
  onChange,
}: {
  card: ProjectCard;
  onChange?: (next: ProjectFollow) => void;
}) {
  const session = useManagedSession();
  if (card.draft || card.following === null || !session) return null;
  return (
    <span data-slot="project-card-follow" className={CARD_FOLLOW_SHOW}>
      <ProjectFollowButton
        documentId={card.documentId}
        name={card.name}
        following={card.following}
        followerCount={card.followerCount}
        member={cardMember(
          card,
          session.subject.id,
          isAdministratorSession(session),
        )}
        onChange={onChange}
        className={CARD_FOLLOW}
      />
    </span>
  );
}
