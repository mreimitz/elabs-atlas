/**
 * DG-665: a person's face that is a button. It unrolls into their name and one line on hover or
 * focus, and opens into a card when the pointer stays, on a click, a tap or Enter.
 *
 * Both are one element, the design system's `Popover`, rendered by the open face only, so the page
 * never holds two. It lies over the face, and the face itself moves into it: the same element,
 * which grows where it stood. It shows only what the caller already knows and fetches nothing.
 *
 * React still holds the face as the button's child, but hears no event from it in there (it listens
 * where it drew the face), so the stylesheet lets the pointer through to the pop around it. The
 * card is the button's sibling in React's tree (not the page's), which is what keeps a dialog
 * around the face from taking a click in the card for one outside.
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import {
  Button,
  IconButton,
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@elabs-ai/components-ui";
import {
  PersonFace,
  faceLabel,
  type FaceOf,
  type FaceSize,
  type PersonState,
} from "./person-face";
import {
  PERSON_POP_SLOT,
  personCard,
  useOpenFace,
  type OpenFace,
} from "./person-card-store";
import { useFaceMotion } from "./person-face-motion";
import { FACE_SIZES } from "./person-face-parts";
import { RESOLVED_INK, personInk } from "../comments/marks/ink";
import { passEscapeThrough } from "../shell/layer-stack";
import { NAV_LABELS } from "./nav-labels";

export interface PersonCardPerson {
  /** `null`: the person is not known by id: initials only. */
  subjectId: string | null;
  name: string;
  /** Invited, not signed in yet: the face keeps its mark, and has no state. */
  kind?: "invited";
}

/** An owner's line beside a colleague's shared folder (or their whole Personal area). */
export const sharedOwnerLine = (personal: boolean): string =>
  `Owner · ${personal ? NAV_LABELS.ownerCardPersonal : NAV_LABELS.ownerCardFolder}`;

/**
 * A composed sentence as the card says it: the card is titled with the person's name, so a
 * sentence that starts with it loses it. Any other sentence is returned unchanged.
 */
export function withoutName(sentence: string, name: string): string {
  const lead = `${name} `;
  if (!sentence.startsWith(lead)) return sentence;
  const rest = sentence.slice(lead.length);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Where a face is shown. It decides whether the card may offer something to do. */
export type PersonPlace =
  | "tab-strip"
  | "comment"
  | "history"
  | "access"
  | "owner"
  | "mention"
  | "other";

export interface PersonAction {
  /** Two words at most: the first action shows it, the others say it in their tooltip. */
  readonly label: string;
  readonly icon: ReactNode;
  onSelect(): void;
}

/** The places whose card has something to do today; in the others an action is not shown. */
const ACTS: Record<PersonPlace, boolean> = {
  "tab-strip": false,
  comment: true,
  history: true,
  access: true,
  owner: false,
  mention: false,
  other: false,
};

export interface PersonButtonProps {
  readonly person: PersonCardPerson;
  /** The size of the face in the page; "sm" (24 px) unless set. */
  readonly size?: FaceSize;
  readonly state?: PersonState;
  readonly place: PersonPlace;
  /** What the surface already knows, in one line; the card asks for nothing. */
  readonly line: string;
  /** Only what this reader may do: what is not allowed is left out, never disabled. */
  readonly actions?: readonly PersonAction[];
  /** The thread the person wrote in is resolved: pencil grey, in the page and in the card. */
  readonly resolved?: boolean;
}

/** Lengths in `rem`, as the faces are; the stylesheet has the same ones (`src/index.css`). */
const POP = { width: 18, row: 2, pad: 0.25, cardPad: 0.875 } as const;
/** The least distance from the window's edge, in pixels. */
const EDGE = 4;

const TABBABLE = "button:not(:disabled), a[href], [tabindex='0']";

/** Gives the face the keyboard back without unrolling it again. */
let returning = false;
function focusFace(button: HTMLElement | null): void {
  returning = true;
  button?.focus({ preventScroll: true });
  returning = false;
}

/**
 * Where the pointer rests, on a face or on its open pop. When that closes under it, or another face
 * takes over, the browser says the pointer came onto the face beneath. It did not move, so that
 * face stays closed until the pointer leaves it and comes back. The face has to note the place
 * too: React may hear nothing when the pop opens under a pointer that stands still.
 */
type Point = { readonly x: number; readonly y: number };
let pointer: Point | null = null;
let closedUnder: Point | null = null;
const same = (event: { clientX: number; clientY: number }, at: Point | null) =>
  at !== null && event.clientX === at.x && event.clientY === at.y;
function onMoved(event: PointerEvent): void {
  if (same(event, closedUnder)) return;
  closedUnder = null;
  pointer = null;
  window.removeEventListener("pointermove", onMoved, true);
}
/** What is open goes now, or may: the pointer's resting place opens nothing. */
function ignoreResting(): void {
  closedUnder = pointer;
  if (closedUnder) window.addEventListener("pointermove", onMoved, true);
}
function closePop(id: string): void {
  ignoreResting();
  personCard.close(id);
}
const trackPointer = (event: { clientX: number; clientY: number }) => {
  pointer = { x: event.clientX, y: event.clientY };
};

const inOrder = (node: HTMLElement) =>
  node.tabIndex >= 0 &&
  !node.hidden &&
  !node.matches(":disabled, input[type='hidden']") &&
  (node.checkVisibility?.({ visibilityProperty: true }) ?? true);

/**
 * Any open popover, the name too, pauses the Tab loop of the dialog the keyboard is in (Radix's
 * focus scopes: only the newest one works). So that Tab does not lead out of a modal dialog, this
 * leads it round at the dialog's two ends, as the dialog itself does.
 */
function tabRoundDialog(event: KeyboardEvent, at: Element): void {
  const dialog = at.closest(
    ":is([role='dialog'], [role='alertdialog'])[data-state='open']",
  );
  if (!dialog) return;
  const stops = [...dialog.querySelectorAll<HTMLElement>("*")].filter(inOrder);
  const [end, next] = event.shiftKey
    ? [stops[0], stops.at(-1)]
    : [stops.at(-1), stops[0]];
  if (!next || (at !== end && at !== dialog)) return;
  if (at === dialog && !event.shiftKey) return;
  event.preventDefault();
  next.focus({ preventScroll: true });
  if (next instanceof HTMLInputElement) next.select();
}

/** The face is a button: its name on hover or focus, its card on a click, a tap or Enter. */
export function PersonButton({
  person,
  size = "sm",
  state,
  place,
  line,
  actions = [],
  resolved = false,
}: PersonButtonProps) {
  const id = useId();
  const open = useOpenFace(id);
  const button = useRef<HTMLButtonElement>(null);
  const home = useRef<HTMLSpanElement>(null);
  const face = useRef<HTMLSpanElement>(null);
  const card = open?.mode === "card";
  const grown: FaceSize = FACE_SIZES[size] > FACE_SIZES.lg ? size : "lg";
  const side = `${FACE_SIZES[size] / 16}rem`;
  const { subjectId, name, kind } = person;
  const whose: FaceOf = kind
    ? { subjectId, name, kind }
    : { subjectId, name, state };
  const label = faceLabel(whose, { size, resolved });
  useEffect(() => () => personCard.close(id), [id]);
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={place === "owner" ? NAV_LABELS.ownerCard(label) : label}
        aria-haspopup="dialog"
        aria-expanded={card}
        aria-controls={card ? `${id}pop` : undefined}
        aria-describedby={open && !card && line ? `${id}line` : undefined}
        data-slot="person-button"
        data-shows={open?.mode}
        data-place={place}
        className="inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-full align-middle focus-ring"
        onPointerEnter={(event) => {
          trackPointer(event);
          // A touch screen has no hover: a tap opens the card.
          if (event.pointerType !== "touch" && !same(event, closedUnder))
            personCard.enter(id);
        }}
        onPointerMove={trackPointer}
        onPointerLeave={() => {
          pointer = null;
          personCard.leave(id);
        }}
        onFocus={(event) => {
          if (returning || !event.target.matches(":focus-visible")) return;
          personCard.focus(id);
        }}
        onBlur={() => personCard.blur(id)}
        onClick={(event) => {
          // The row around the face has its own click.
          event.stopPropagation();
          ignoreResting();
          personCard.openCard(id);
        }}
        onKeyDown={(event) => {
          // Held down on an action, Enter gives the face the focus and would open the card again.
          if (event.key === "Enter" && event.repeat) event.preventDefault();
          if (event.key === "Enter" || event.key === " ")
            event.stopPropagation();
        }}
      >
        {/* Keeps the face's place in the page while the face is in the card. */}
        <span
          ref={home}
          className="inline-flex shrink-0"
          style={{ width: side, height: side }}
        >
          <span ref={face} data-slot="person-button-face">
            <PersonFace
              {...whose}
              size={card ? grown : size}
              resolved={resolved}
            />
          </span>
        </span>
      </button>
      {open ? (
        <PersonPop
          id={id}
          open={open}
          person={person}
          line={line}
          actions={ACTS[place] ? actions : []}
          button={button}
          home={home}
          face={face}
          growFrom={FACE_SIZES[size] / FACE_SIZES[grown]}
          resolved={resolved}
        />
      ) : null}
    </>
  );
}

/**
 * Where the pop lies, from the face's own place: over it, unrolling to the side that has room for
 * a card. Radix turns it upward near the bottom, and moves it where neither side has the room.
 */
function placeOver(home: HTMLElement | null) {
  const rem =
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize) ||
    16;
  const at = home?.getBoundingClientRect() ?? new DOMRect();
  const width = POP.width * rem;
  const pad = POP.cardPad * rem;
  const roomAfter = window.innerWidth - EDGE - (at.left - pad);
  const roomBefore = at.right + pad - EDGE;
  const align: "start" | "end" =
    roomAfter >= width || roomAfter >= roomBefore ? "start" : "end";
  // The name's row is taller than a small face, which stands in the middle of it.
  const inset = POP.pad * rem + Math.max(0, (POP.row * rem - at.height) / 2);
  // At the very edge of the window the pop gives way, and the face moves those few pixels.
  const within = (wanted: number) =>
    Math.min(wanted, at.top - EDGE, window.innerHeight - at.bottom - EDGE);
  return {
    at,
    align,
    inset,
    name: { side: -(at.height + within(inset)), align: -inset },
    card: { side: -(at.height + within(pad)), align: -pad },
  };
}

/** Keeps the card's events from the row around the face; the browser's shortcuts pass. */
const stay = (event: SyntheticEvent) => event.stopPropagation();

function PersonPop({
  id,
  open,
  person,
  line,
  actions,
  button,
  home,
  face,
  growFrom,
  resolved,
}: {
  id: string;
  open: OpenFace;
  person: PersonCardPerson;
  line: string;
  actions: readonly PersonAction[];
  button: RefObject<HTMLButtonElement | null>;
  home: RefObject<HTMLSpanElement | null>;
  face: RefObject<HTMLSpanElement | null>;
  growFrom: number;
  resolved: boolean;
}) {
  const moves = useFaceMotion();
  const card = open.mode === "card";
  const [over] = useState(() => placeOver(home.current));
  const content = useRef<HTMLDivElement>(null);
  /** The popover's focus scope is in place: a dialog around the face lets go of the keyboard. */
  const scoped = useRef(false);

  // The face itself moves in, and home again before this is removed.
  const slot = useCallback(
    (node: HTMLSpanElement | null) => {
      const to = node ?? home.current;
      if (to && face.current) to.append(face.current);
    },
    [face, home],
  );

  const close = useCallback(() => {
    if (content.current?.contains(document.activeElement))
      focusFace(button.current);
    closePop(id);
  }, [button, id]);

  const takeFocus = useCallback(() => {
    const first = content.current?.querySelector<HTMLElement>(TABBABLE);
    (first ?? content.current)?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (open.takesFocus && scoped.current) takeFocus();
  }, [open, takeFocus]);

  // Before Radix hears them (window, capture phase): its scope would lead Tab round in the card,
  // and an open tooltip, or the dialog beneath, would take the Escape.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const box = content.current;
      const at = document.activeElement;
      if (!box || !at) return;
      const tab =
        event.key === "Tab" &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey;
      if (!box.contains(at)) {
        if (tab) tabRoundDialog(event, at);
        return;
      }
      // Enter opened the card; held down, it must not also press the action it lands on.
      if (event.key === "Enter" && event.repeat) event.preventDefault();
      let leaves = event.key === "Escape";
      if (tab) {
        const stops = [...box.querySelectorAll<HTMLElement>(TABBABLE)];
        leaves = event.shiftKey
          ? at === box || at === stops[0]
          : stops.length === 0 || at === stops.at(-1);
      }
      if (!leaves) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);

  // The pop stands still in the window, so it closes when the face moves away under it.
  useEffect(() => {
    const onScroll = () => {
      const now = home.current?.getBoundingClientRect();
      if (
        !now ||
        Math.abs(now.top - over.at.top) > 1 ||
        Math.abs(now.left - over.at.left) > 1
      )
        close();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [close, home, over]);

  const select = (action: PersonAction) => {
    // The face first, so that whatever the action opens can take the keyboard from it.
    focusFace(button.current);
    closePop(id);
    action.onSelect();
  };
  const [first, ...others] = actions;
  const ink =
    resolved || person.subjectId === null
      ? RESOLVED_INK
      : personInk(person.subjectId);
  return (
    <Popover
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <PopoverAnchor virtualRef={home as RefObject<HTMLSpanElement>} />
      <PopoverContent
        ref={content}
        id={`${id}pop`}
        role={card ? "dialog" : "tooltip"}
        aria-label={card ? person.name : undefined}
        aria-describedby={card && line ? `${id}line` : undefined}
        data-slot={PERSON_POP_SLOT}
        data-mode={open.mode}
        data-morph={moves ? "" : undefined}
        side="bottom"
        align={over.align}
        sideOffset={over[open.mode].side}
        alignOffset={over[open.mode].align}
        collisionPadding={EDGE}
        style={
          {
            "--pop-ink": ink,
            "--pop-inset": `${over.inset}px`,
            "--pop-grow-from": growFrom,
          } as CSSProperties
        }
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          scoped.current = true;
          if (open.takesFocus) takeFocus();
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          // The name takes no keys: the Escape it closes on still reaches the app.
          if (!card) passEscapeThrough(event);
        }}
        onInteractOutside={(event) => {
          // The face under the pop is part of it.
          if (button.current?.contains(event.target as Node))
            event.preventDefault();
        }}
        onPointerEnter={(event) => {
          trackPointer(event);
          personCard.enter(id);
        }}
        onPointerMove={trackPointer}
        onPointerLeave={() => {
          pointer = null;
          personCard.leave(id);
        }}
        onPointerDown={(event) => {
          // A long press here is not one on the row, whose menu it would open behind the card. Not
          // stopped: a dialog around the face needs it to know the press was inside.
          if (event.pointerType !== "mouse") event.preventDefault();
        }}
        onMouseDown={(event) => {
          event.stopPropagation();
          // The name is not a place for the keyboard.
          if (!card) event.preventDefault();
        }}
        onClick={(event) => {
          event.stopPropagation();
          if (!card) personCard.openCard(id);
        }}
        onDoubleClick={stay}
        onContextMenu={stay}
        onKeyDown={(event) => {
          if (!event.metaKey && !event.ctrlKey && !event.altKey)
            event.stopPropagation();
        }}
      >
        <div data-slot="person-pop-head">
          <span ref={slot} data-slot="person-pop-face" />
          <span data-slot="person-pop-words">
            <span
              data-slot="person-pop-name"
              className={card ? "text-body" : "text-meta"}
              title={card ? person.name : undefined}
            >
              {person.name}
            </span>
            {line ? (
              <span
                id={`${id}line`}
                data-slot="person-pop-line"
                className="text-meta text-muted-foreground"
              >
                {line}
              </span>
            ) : null}
          </span>
        </div>
        {card && first ? (
          <div data-slot="person-pop-actions">
            <Button variant="secondary" size="sm" onClick={() => select(first)}>
              {first.icon}
              {first.label}
            </Button>
            {others.map((action) => (
              <IconButton
                key={action.label}
                size="icon-sm"
                label={action.label}
                icon={action.icon}
                onClick={() => select(action)}
              />
            ))}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
