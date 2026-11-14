/**
 * Issue #26 (owner 2026-11-06): a person's avatar that tells who they are. Hovering it, or
 * focusing it from the keyboard, opens a small card with the person's picture (or initials) and
 * name, and one line on how they relate to what the avatar stands beside. A tap opens it too,
 * where there is no hover. Escape closes the card and passes the key on, as the breadcrumb's
 * path card does (owner decision 2026-10-25: one Escape).
 *
 * The card shows only what the caller already knows about the person (their id and display
 * name); it fetches nothing. Its content holds no control, so Radix HoverCard's removal of
 * tabbable content from the Tab order costs nothing here. It is portaled to the page, like the
 * capability box's card, so a scrolling sidebar never clips it.
 */
import { useState } from "react";
import { createPortal } from "react-dom";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { PersonAvatar } from "./person-avatar";
import { passEscapeThrough } from "../shell/layer-stack";

export interface PersonCardPerson {
  /** `null`: the person is not known by id: initials only. */
  subjectId: string | null;
  name: string;
}

/** The card's body: the person's face, their name and how they relate to the item. */
export function PersonCardDetails({
  person,
  detail,
}: {
  person: PersonCardPerson;
  detail: string;
}) {
  return (
    <div data-slot="person-card" className="flex min-w-0 items-center gap-3">
      <PersonAvatar
        subjectId={person.subjectId}
        name={person.name}
        className="size-10"
      />
      <div className="flex min-w-0 flex-col">
        <span
          data-slot="person-card-name"
          className="truncate font-medium"
          title={person.name}
        >
          {person.name}
        </span>
        <Text variant="meta" tone="muted">
          {detail}
        </Text>
      </div>
    </div>
  );
}

/**
 * The avatar as its own small button that opens the person's card. `label` is the button's
 * accessible name (the card is visual; the name says the same).
 */
export function PersonCardAvatar({
  person,
  detail,
  label,
  className,
}: {
  person: PersonCardPerson;
  detail: string;
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <HoverCard
      open={open}
      onOpenChange={setOpen}
      openDelay={300}
      closeDelay={100}
    >
      <HoverCardTrigger asChild>
        <button
          type="button"
          aria-label={label}
          data-slot="person-card-trigger"
          // A touch screen has no hover: a tap opens the card; a tap elsewhere closes it.
          onClick={() => setOpen(true)}
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-full focus-ring-inset",
            className,
          )}
        >
          <PersonAvatar
            subjectId={person.subjectId}
            name={person.name}
            className="size-5 shrink-0"
          />
        </button>
      </HoverCardTrigger>
      {open && typeof document !== "undefined"
        ? createPortal(
            <HoverCardContent
              aria-hidden="true"
              side="right"
              align="start"
              collisionPadding={12}
              data-slot="person-card-content"
              onEscapeKeyDown={passEscapeThrough}
              className="w-auto min-w-48 max-w-72"
            >
              <PersonCardDetails person={person} detail={detail} />
            </HoverCardContent>,
            document.body,
          )
        : null}
    </HoverCard>
  );
}
