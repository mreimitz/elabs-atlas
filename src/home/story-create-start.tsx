/**
 * DG-228 D2: the Story step of the Create dialog: the three narrative starters as cards, the
 * slide kind a linear deck follows (`from: outline`), and the list of `{{placeholders}}` the new
 * story still holds, shown as information. The text a choice writes is built in
 * `managed/story-starters.ts`, pure, so the preview and Create send the same text.
 */
import { useCallback, type ReactNode } from "react";
import {
  Label,
  RadioGroup,
  RadioGroupItem,
  Skeleton,
  Text,
} from "@elabs-ai/components-ui";
import { GitBranch, MonitorPlay, Presentation } from "lucide-react";
import { ChoiceCards, type ChoiceCard } from "./choice-cards";
import { MORE_BELOW_FADE, useEdgeInWords, useMoreBelow } from "./more-below";
import {
  STORY_CREATE_LABELS,
  STORY_STARTERS,
  slideKindChoices,
  starterRefusal,
  storyPlaceholders,
  storyStartText,
  type StoryStarterId,
  type StoryStartSet,
} from "../managed/story-starters";

const ICONS: Record<StoryStarterId, typeof Presentation> = {
  "linear-deck": Presentation,
  "walkthrough-with-detours": GitBranch,
  "demo-story": MonitorPlay,
};

/** One kind name as a person reads it: `customer-pitch` is "Customer pitch". */
export const kindWords = (id: string) =>
  id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, " ");

/** The starter cards: a radio group, arrow keys move the selection over the available ones. */
export function StoryStarterPicker({
  set,
  design,
  starter,
  onChange,
  onRefuse,
  labelId,
  titleEnd,
}: {
  set: StoryStartSet | null;
  /** The design chosen: the linear deck is built from its outline. */
  design: string | null;
  starter: StoryStarterId;
  onChange: (id: StoryStarterId) => void;
  /** A starter that cannot be chosen was pressed, and why it cannot. */
  onRefuse?: (reason: string) => void;
  labelId: string;
  titleEnd?: ReactNode;
}) {
  const cards: ChoiceCard<StoryStarterId>[] = STORY_STARTERS.map((entry) => {
    const Icon = ICONS[entry.id];
    const refusal = set && starterRefusal(set, entry.id, design);
    return {
      id: entry.id,
      label: entry.label,
      // A design that cannot draw it: the reason takes the caption's place on the card.
      caption:
        refusal && refusal.badge === STORY_CREATE_LABELS.notInDesign
          ? refusal.reason
          : entry.caption,
      illustration: (
        <span className="flex size-full items-center justify-center bg-surface-muted text-muted-foreground">
          <Icon aria-hidden="true" className="size-8" />
        </span>
      ),
      unavailable: refusal ? { badge: refusal.badge } : undefined,
    };
  });
  return (
    <ChoiceCards
      title={STORY_CREATE_LABELS.starters}
      labelId={labelId}
      cards={cards}
      value={starter}
      onChange={onChange}
      onRefuse={(id) => {
        const refusal = set && starterRefusal(set, id, design);
        if (refusal) onRefuse?.(refusal.reason);
      }}
      dataAttribute="data-story-starter"
      titleEnd={titleEnd}
    />
  );
}

/**
 * The slide kinds' room, the list's and its loading shape's alike (P15). Its edge lands inside a
 * row's words, where the fade reads as words fading (P26): wide, the fourth kind's name shows and
 * its description fades; on a phone, where each description takes two lines, the third kind's
 * first line fades. A 160 px cap wide ended 12 px into the fourth name, so it faded to a smudge.
 * Between, where the rows wrap otherwise, the list measures where to end inside its room (P28,
 * `useEdgeInWords`); the field keeps the room's height, so what follows it never moves.
 * The slot is the room less the list's `-m-1`, and as tall as the waiting box.
 */
const SLIDE_KINDS_ROOM = "max-h-40 min-[820px]:max-h-45";
const SLIDE_KINDS_SLOT = "h-38 min-[820px]:h-43";
/** The hint under the list, the waiting box and the loading shape: the field's gap and its own. */
const SLIDE_KINDS_HINT = "mt-2 text-caption";

/**
 * DG-329 P34: the list with its hint directly under it, in a field that keeps the full room. A list
 * that ends short of its room (P28) keeps its hint at the usual distance below it; the room it
 * leaves goes under the hint, before the next field. The field's height comes from an unseen copy
 * of the slot and the hint in the same grid cell, so it is the waiting box's in every state (P15).
 */
function SlideKindsFrame({ list, hint }: { list: ReactNode; hint: string }) {
  return (
    <div className="grid *:[grid-area:1/1]">
      <div className="invisible flex flex-col gap-2" aria-hidden="true">
        <div className={SLIDE_KINDS_SLOT} data-slide-kinds-slot="" />
        <p className={SLIDE_KINDS_HINT}>{hint}</p>
      </div>
      <div className="flex flex-col gap-2">
        {/* The list's -m-1 ends 4 px past its words at both ends: the flow sees its room less 8. */}
        <div className="flex flex-col">{list}</div>
        <p
          className={`${SLIDE_KINDS_HINT} text-muted-foreground`}
          data-slot="story-slide-kind-hint"
        >
          {hint}
        </p>
      </div>
    </div>
  );
}

/** The list's ref: it marks what runs on below, and ends its room in a row's words. */
function useSlideKindsList() {
  const more = useMoreBelow<HTMLDivElement>();
  const edge = useEdgeInWords<HTMLDivElement>();
  return useCallback(
    (node: HTMLDivElement | null) => {
      const unmark = more(node);
      const unedge = edge(node);
      return () => {
        unmark?.();
        unedge?.();
      };
    },
    [more, edge],
  );
}

/** The slide kinds a linear deck follows: a short radio list (only with a brand outline). */
export function StorySlideKind({
  id,
  set,
  design,
  value,
  onChange,
}: {
  id: string;
  set: StoryStartSet | null;
  design: string | null;
  value: string | null;
  onChange: (kind: string) => void;
}) {
  const list = useSlideKindsList();
  const kinds = set ? slideKindChoices(set, design) : [];
  if (kinds.length === 0) return null;
  const selected = kinds.some((k) => k.id === value) ? value! : kinds[0]!.id;
  return (
    <div className="flex flex-col gap-2" data-slot="story-slide-kind">
      <Label id={`${id}-label`}>{STORY_CREATE_LABELS.slideKind}</Label>
      <SlideKindsFrame
        hint={STORY_CREATE_LABELS.slideKindHint}
        list={
          <RadioGroup
            value={selected}
            onValueChange={onChange}
            aria-labelledby={`${id}-label`}
            // Where the list runs on, the next row fades out at its edge: the sign that it scrolls,
            // and no row is shown cut through (P24).
            ref={list}
            data-slide-kinds-list=""
            className={`-m-1 flex ${SLIDE_KINDS_ROOM} flex-col gap-1 overflow-y-auto p-1 ${MORE_BELOW_FADE}`}
          >
            {kinds.map((kind) => {
              const optionId = `${id}-option-${kind.id}`;
              return (
                <div
                  key={kind.id}
                  className="relative flex min-w-0 items-start gap-2"
                >
                  <RadioGroupItem
                    id={optionId}
                    value={kind.id}
                    data-slide-kind={kind.id}
                    className="mt-0.5"
                  />
                  <Label
                    htmlFor={optionId}
                    className="flex min-w-0 flex-col items-start gap-0 font-normal"
                  >
                    <span
                      data-edge-name=""
                      className="text-body font-medium text-foreground"
                    >
                      {kindWords(kind.id)}
                    </span>
                    <span
                      data-edge-words=""
                      className="text-caption text-muted-foreground"
                    >
                      {kind.description}
                    </span>
                  </Label>
                </div>
              );
            })}
          </RadioGroup>
        }
      />
    </div>
  );
}

/**
 * "Slides follow" where no design is chosen, or none can be: the list's room, and why it is empty.
 * The slide kinds and what is left to fill in stay where they will be when a design is chosen.
 */
export function StorySlideKindWaiting() {
  return (
    <div className="flex flex-col gap-2" data-slot="story-slide-kind-waiting">
      <Label>{STORY_CREATE_LABELS.slideKind}</Label>
      <p
        className={`flex ${SLIDE_KINDS_SLOT} items-center justify-center rounded-md bg-surface-muted/60 px-4 text-center text-caption text-muted-foreground`}
      >
        {STORY_CREATE_LABELS.slideKindsComeWithDesign}
      </p>
      {/* The hint's row, kept: with no kinds to choose, its words would say nothing. */}
      <p className={SLIDE_KINDS_HINT} aria-hidden="true">
        {"\u00a0"}
      </p>
    </div>
  );
}

/**
 * A skeleton bar per wrapped line, painted only in the middle of the line's box, so stacked lines
 * keep a gap between them as written lines do. Only the paint is inset: the text still sets the
 * line, so the rows wrap and end where the kinds' rows do.
 */
const WORDS_BAR =
  "animate-pulse rounded-sm bg-[linear-gradient(to_bottom,transparent_3px,var(--muted)_3px,var(--muted)_calc(100%-3px),transparent_calc(100%-3px))] text-transparent box-decoration-clone select-none";

/**
 * DG-329 P34: a kind's words as bars, laid out as the words themselves: the text is there but
 * unseen, each of its lines drawn as a bar as long as the line. The rows then wrap, and the list's
 * edge lands, exactly where the kinds' will, so the hint under the list does not move when they
 * come. The bars are the shared skeleton's look (`Skeleton`), on an inline box.
 */
function WordsBar({
  className,
  text,
  part,
}: {
  className: string;
  text: string;
  /** What the line stands for, to `useEdgeInWords`. */
  part: "name" | "words";
}) {
  return (
    <span className={className} {...{ [`data-edge-${part}`]: "" }}>
      <span data-slot="skeleton" className={WORDS_BAR}>
        {text}
      </span>
    </span>
  );
}

/**
 * DG-329 P36: the shipped default design's slide kinds (`corporate`,
 * `workspace/templates/corporate.story-template.yaml`, its kinds with an outline, in order), for
 * the shape drawn before any design is read: with their own words as bars, the rows wrap and end
 * as the kinds most people get will, so the hint under the list stays put when they come. A copy,
 * checked against that file by `scripts/tests/story-create-start.test.mjs`.
 */
export const SHIPPED_SLIDE_KINDS: readonly {
  id: string;
  description: string;
}[] = [
  {
    id: "customer-pitch",
    description: "A pitch to one customer; the customer's name is required.",
  },
  {
    id: "solution-walkthrough",
    description:
      "A walk through one solution, how it is built and how it runs; the customer's name is required.",
  },
  {
    id: "internal-update",
    description:
      "An update for colleagues; the team that gives it is required.",
  },
  {
    id: "from-document",
    description:
      "Slides drawn from one Markdown document; the source document is required.",
  },
];

/**
 * "Slides follow" while the design is read: its rows and its words, nothing that may change. With
 * the kinds of the design likely chosen (`kinds`), or the shipped design's before any is read
 * (P36), each row is that kind's name and words as bars.
 */
function StorySlideKindLoading({
  kinds,
}: {
  kinds: readonly { id: string; description: string }[];
}) {
  const list = useSlideKindsList();
  return (
    <div
      className="flex flex-col gap-2"
      data-slot="story-slide-kind-loading"
      aria-hidden="true"
    >
      <Label>{STORY_CREATE_LABELS.slideKind}</Label>
      <SlideKindsFrame
        hint={STORY_CREATE_LABELS.slideKindHint}
        list={
          <div
            ref={list}
            data-slide-kinds-list=""
            className={`-m-1 flex ${SLIDE_KINDS_ROOM} flex-col gap-1 overflow-hidden p-1 ${MORE_BELOW_FADE}`}
          >
            {kinds.map((kind) => (
              <div
                key={kind.id}
                className="relative flex min-w-0 items-start gap-2"
              >
                <Skeleton className="mt-0.5 size-4 shrink-0 rounded-full" />
                <Label className="flex min-w-0 flex-col items-start gap-0 font-normal">
                  <WordsBar
                    className="text-body font-medium"
                    text={kindWords(kind.id)}
                    part="name"
                  />
                  <WordsBar
                    className="text-caption"
                    text={kind.description}
                    part="words"
                  />
                </Label>
              </div>
            ))}
          </div>
        }
      />
    </div>
  );
}

/** A placeholder's chip, without its name: its monospaced width says how many letters it holds. */
function PlaceholderBar({ letters }: { letters: number }) {
  return (
    <li>
      <Skeleton
        className="rounded-sm px-1.5 py-0.5 font-mono text-meta"
        style={{ width: `calc(${letters}ch + 0.75rem)` }}
      >
        {"\u00a0"}
      </Skeleton>
    </li>
  );
}

// `{{name}}` is four letters more than its name. Those of the shipped linear deck, for when nothing
// has been read yet.
const BARS_WHEN_UNKNOWN = {
  story: [12, 12, 11],
  slides: [19, 19, 19, 17, 19, 17, 19, 17, 19, 15],
};

/** The list's shape while the design that decides it is read: no name is listed until then. */
function StoryPlaceholdersLoading({ text }: { text: string | null }) {
  const found = text ? storyPlaceholders(text) : null;
  const story = found
    ? found.story.map((name) => name.length + 4)
    : BARS_WHEN_UNKNOWN.story;
  const slides = found
    ? found.slides.map(
        ({ name, count }) => name.length + 4 + (count > 1 ? 3 : 0),
      )
    : BARS_WHEN_UNKNOWN.slides;
  return (
    <section
      data-slot="story-placeholders-loading"
      aria-hidden="true"
      className="flex flex-col gap-2"
    >
      <Text variant="eyebrow" tone="muted">
        {STORY_CREATE_LABELS.placeholdersTitle}
      </Text>
      <p className="text-caption text-muted-foreground">
        {STORY_CREATE_LABELS.placeholdersHint}
      </p>
      {story.length > 0 ? (
        <div>
          <p className="text-caption font-medium text-foreground">
            {STORY_CREATE_LABELS.storyLevel}
          </p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {story.map((letters, index) => (
              <PlaceholderBar key={index} letters={letters} />
            ))}
          </ul>
        </div>
      ) : null}
      {slides.length > 0 ? (
        <div>
          <p className="text-caption font-medium text-foreground">
            {STORY_CREATE_LABELS.slideLevel}
          </p>
          <ul className="mt-1 flex max-h-32 flex-wrap gap-1.5 overflow-hidden">
            {slides.map((letters, index) => (
              <PlaceholderBar key={index} letters={letters} />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/**
 * A linear deck's right column while the design is read: it is the design's outline that decides
 * the slide kinds and the placeholders, so neither is listed yet. The bars take the shape of a
 * design already read when there is one, so the rows stay where they will be.
 */
export function StoryLinearDeckLoading({
  set,
  slideKind,
}: {
  set: StoryStartSet | null;
  slideKind: string | null;
}) {
  const likely = set ? (Object.keys(set.brands)[0] ?? null) : null;
  const kinds = set ? slideKindChoices(set, likely) : SHIPPED_SLIDE_KINDS;
  const text =
    set && likely
      ? storyStartText(set, "linear-deck", slideKind, "Untitled", likely).text
      : null;
  return (
    <>
      {kinds.length > 0 ? <StorySlideKindLoading kinds={kinds} /> : null}
      <StoryPlaceholdersLoading text={text} />
    </>
  );
}

/** The placeholders `text` still holds, listed as information: the story's apart from the slides'. */
export function StoryPlaceholderList({ text }: { text: string | null }) {
  const found = text === null ? null : storyPlaceholders(text);
  const none =
    found === null || (found.story.length === 0 && found.slides.length === 0);
  return (
    <section
      data-slot="story-placeholders"
      aria-label={STORY_CREATE_LABELS.placeholdersTitle}
      className="flex flex-col gap-2"
    >
      <Text variant="eyebrow" tone="muted">
        {STORY_CREATE_LABELS.placeholdersTitle}
      </Text>
      {none ? (
        <p className="text-caption text-muted-foreground">
          {STORY_CREATE_LABELS.noPlaceholders}
        </p>
      ) : (
        <>
          <p className="text-caption text-muted-foreground">
            {STORY_CREATE_LABELS.placeholdersHint}
          </p>
          {found.story.length > 0 ? (
            <div data-slot="story-placeholders-story">
              <p className="text-caption font-medium text-foreground">
                {STORY_CREATE_LABELS.storyLevel}
              </p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {found.story.map((name) => (
                  <li
                    key={name}
                    data-placeholder={name}
                    title={"{{" + name + "}}"}
                    className="rounded-sm bg-surface-muted px-1.5 py-0.5 font-mono text-meta text-foreground"
                  >
                    {name
                      .replace(/[_-]+/g, " ")
                      .replace(/([a-z])([A-Z])/g, "$1 $2")}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {found.slides.length > 0 ? (
            <div data-slot="story-placeholders-slides">
              <p className="text-caption font-medium text-foreground">
                {STORY_CREATE_LABELS.slideLevel}
              </p>
              <ul className="mt-1 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {found.slides.map(({ name, count }) => (
                  <li
                    key={name}
                    data-placeholder={name}
                    title={"{{" + name + "}}"}
                    className="rounded-sm bg-surface-muted px-1.5 py-0.5 font-mono text-meta text-foreground"
                  >
                    {name
                      .replace(/[_-]+/g, " ")
                      .replace(/([a-z])([A-Z])/g, "$1 $2")}
                    {count > 1 ? ` ×${count}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
