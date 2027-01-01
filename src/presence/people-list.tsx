/**
 * DG-665 — who has the shown document open: the faces in the tab bar are one button, and it opens
 * the list of these people, the person editing first. Each row is a face that opens its card, the
 * name and one of the two facts Atlas has today. It shows what the lock answer already said, follows
 * it while it is open, and asks the server for nothing.
 */
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Text,
} from "@elabs-ai/components-ui";
import { PersonButton } from "../managed/person-card";
import { PERSON_POP_SLOT } from "../managed/person-card-store";
import { faceLabel } from "../managed/person-face";
import { FaceStack } from "../managed/person-face-stack";
import { WithTooltip } from "../shell/with-tooltip";
import type { presenceFaces } from "./presence-store";

export type PresentPerson = ReturnType<typeof presenceFaces>[number];

/** As many faces as the tab bar has room for; the rest are a count. */
const SHOWN = 4;

export const PEOPLE_LABELS = {
  heading: "People with this open",
  editing: "Editing",
  open: "Has it open",
  /** The button's name and tooltip: the people its faces show, and how many more there are. */
  button: (people: readonly PresentPerson[]): string => {
    const names = people.slice(0, SHOWN).map(({ person, editing }) =>
      faceLabel({
        subjectId: person.id,
        name: person.displayName,
        state: editing ? "editing" : undefined,
      }),
    );
    const more = people.length - names.length;
    if (more > 0) names.push(`${more} more`);
    return `People with this open: ${names.join("; ")}`;
  },
} as const;

export function PeopleList({
  documentId,
  people,
  lostFocus,
}: {
  documentId: string;
  /** Never empty: without people there is no button. */
  people: readonly PresentPerson[];
  /** Set when this goes while the keyboard is in it: the caller then hands the focus on. */
  lostFocus: RefObject<boolean>;
}) {
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const here = people.map(({ person }) => person.id).join(" ");

  // Another document's people are another list.
  useLayoutEffect(() => setOpen(false), [documentId]);

  // The person whose face, or card, had the keyboard has left: the list keeps it.
  useLayoutEffect(() => {
    if (document.activeElement === document.body)
      list.current?.focus({ preventScroll: true });
  }, [here]);

  useLayoutEffect(() => {
    const holdsFocus = () => {
      const at = document.activeElement;
      if (!at) return false;
      if (button.current?.contains(at)) return true;
      // A card opened from the list stands beside it in the page, not in it.
      return Boolean(
        list.current &&
        (list.current.contains(at) ||
          at.closest(`[data-slot="${PERSON_POP_SLOT}"]`)),
      );
    };
    // Runs before the elements go, while the browser still knows where the focus is.
    return () => {
      lostFocus.current = holdsFocus();
    };
  }, [lostFocus]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <WithTooltip label={PEOPLE_LABELS.button(people)} menuOpen={open}>
        <PopoverTrigger asChild>
          <Button
            ref={button}
            variant="ghost"
            size="sm"
            data-slot="presence-avatars"
            // The margin takes back the padding: the faces stand where they stood. Over the
            // button's hover plate the halo between the faces is the plate's colour.
            className="-mx-1.5 shrink-0 px-1.5 hover:[&>[data-slot=face-stack]]:[--face-surface:var(--accent)]!"
          >
            <FaceStack
              max={SHOWN}
              surface="var(--background)"
              people={people.map(({ person, editing }) => ({
                subjectId: person.id,
                name: person.displayName,
                ...(editing
                  ? { role: "editor", state: "editing" }
                  : { role: "reader" }),
              }))}
            />
          </Button>
        </PopoverTrigger>
      </WithTooltip>
      <PopoverContent
        ref={list}
        align="end"
        data-slot="people-list"
        aria-labelledby={headingId}
        className="flex max-h-[min(24rem,var(--radix-popover-content-available-height))] flex-col p-0"
        onOpenAutoFocus={(event) => {
          // The list, not its first face: that one would unroll over the row it stands in.
          event.preventDefault();
          list.current?.focus({ preventScroll: true });
        }}
        onKeyDown={(event) => {
          // Back from the list itself is the button, not the end of the page.
          if (
            event.key !== "Tab" ||
            !event.shiftKey ||
            event.target !== list.current
          )
            return;
          event.preventDefault();
          setOpen(false);
        }}
      >
        <Text
          as="div"
          id={headingId}
          variant="caption"
          tone="muted"
          className="px-3 pt-3 pb-1"
        >
          {PEOPLE_LABELS.heading}
        </Text>
        <ul className="flex min-h-0 flex-col overflow-y-auto pb-2">
          {people.map(({ person, editing }) => {
            const line = editing ? PEOPLE_LABELS.editing : PEOPLE_LABELS.open;
            return (
              <li
                key={person.id}
                data-slot="people-list-row"
                className="flex items-center gap-3 px-3 py-1.5"
              >
                <PersonButton
                  person={{ subjectId: person.id, name: person.displayName }}
                  size="md"
                  state={editing ? "editing" : undefined}
                  place="tab-strip"
                  line={line}
                />
                <span className="flex min-w-0 flex-col">
                  <Text as="span" className="truncate">
                    {person.displayName}
                  </Text>
                  <Text as="span" variant="meta" tone="muted">
                    {line}
                  </Text>
                </span>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
