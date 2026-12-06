/**
 * The illustrated choice cards of the Create dialog (the diagram kinds and the document kinds):
 * one radio group, arrow keys move the selection over the cards that can be chosen. Brand-ui has
 * no card radio, so the cards are drawn here, once, for both steps.
 */
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Badge, Text, cn } from "@elabs-ai/components-ui";

/**
 * DG-329: the classes that make these cards, one place, so a card that must carry more than a text
 * label (the Design choice's radio and Default badge) wears exactly the same selection.
 */
export const CHOICE_CARD = {
  grid: "min-[420px]:grid-cols-3",
  gap: "gap-2.5",
  frame:
    "relative grid content-start rounded-md border bg-card text-start motion-reduce:transition-none",
  space: "gap-2 p-2.5",
  spaceWide: "gap-1.5 p-2",
  motion: "transition-colors duration-fast ease-standard",
  selected: "border-primary bg-primary/10 ring-1 ring-inset ring-primary",
  idle: "border-border",
  available: "cursor-pointer hover:border-input",
  name: "block text-body leading-tight font-semibold text-foreground",
  caption: "block text-caption leading-snug text-muted-foreground",
  badge:
    "absolute end-3.5 top-3.5 z-10 bg-card px-1.5 py-0 text-eyebrow text-foreground",
} as const;

export interface ChoiceCard<Id extends string> {
  id: Id;
  label: string;
  illustration: ReactNode;
  /** A short caption under the label. */
  caption?: string;
  /**
   * A card that is shown but cannot be chosen (for example "Coming next"): it is never checked,
   * arrow keys skip it, and a click reports it through `onRefuse`.
   */
  unavailable?: { badge: string };
  /**
   * DG-555: a badge on a card that can be chosen (for example "Fits your data"); a card that is
   * unavailable shows its own badge instead.
   */
  mark?: string;
}

export function ChoiceCards<Id extends string>({
  title,
  labelId,
  cards,
  value,
  onChange,
  onRefuse,
  dataAttribute,
  wide = false,
  titleEnd,
}: {
  title: string;
  labelId: string;
  cards: readonly ChoiceCard<Id>[];
  value: Id;
  onChange: (id: Id) => void;
  onRefuse?: (id: Id) => void;
  /** The attribute that carries each card's id (a test and style hook), e.g. `data-kind`. */
  dataAttribute: `data-${string}`;
  /**
   * DG-200: four cards a row once the group's own column is wide enough (a container query, so
   * the Create dialog's narrow phone layout keeps two or three), with a flatter illustration:
   * every diagram kind then shows without scrolling at 1456×821.
   */
  wide?: boolean;
  /** DG-200: something small at the end of the heading row (the Create dialog's key hint). */
  titleEnd?: ReactNode;
}) {
  const nodes = useRef(new Map<Id, HTMLButtonElement>());
  const selectable = cards.filter((card) => !card.unavailable);

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
    if (!forward && !backward) return;
    event.preventDefault();
    const index = selectable.findIndex((card) => card.id === value);
    const next =
      selectable[
        (index + (forward ? 1 : -1) + selectable.length) % selectable.length
      ];
    if (!next) return;
    onChange(next.id);
    nodes.current.get(next.id)?.focus();
  };

  return (
    <div className={cn("flex flex-col gap-2", wide && "@container")}>
      {titleEnd ? (
        <div className="flex min-h-6 items-center justify-between gap-2">
          <Text variant="eyebrow" tone="muted" id={labelId}>
            {title}
          </Text>
          {titleEnd}
        </div>
      ) : (
        <Text variant="eyebrow" tone="muted" id={labelId}>
          {title}
        </Text>
      )}
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        onKeyDown={move}
        className={cn(
          "grid grid-cols-2",
          wide ? "gap-2" : CHOICE_CARD.gap,
          wide
            ? "@min-[22rem]:grid-cols-3 @min-[30rem]:grid-cols-4"
            : CHOICE_CARD.grid,
        )}
      >
        {cards.map((card) => {
          const available = !card.unavailable;
          const checked = available && card.id === value;
          return (
            <button
              key={card.id}
              ref={(node) => {
                if (node) nodes.current.set(card.id, node);
                else nodes.current.delete(card.id);
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-disabled={available ? undefined : true}
              tabIndex={checked ? 0 : -1}
              {...{ [dataAttribute]: card.id }}
              onClick={() =>
                available ? onChange(card.id) : onRefuse?.(card.id)
              }
              className={cn(
                CHOICE_CARD.frame,
                "focus-ring",
                wide ? CHOICE_CARD.spaceWide : CHOICE_CARD.space,
                CHOICE_CARD.motion,
                checked ? CHOICE_CARD.selected : CHOICE_CARD.idle,
                available
                  ? CHOICE_CARD.available
                  : "cursor-not-allowed text-muted-foreground",
              )}
            >
              <span
                className={cn(
                  "block overflow-hidden rounded-sm border border-border bg-background p-1 text-muted-foreground",
                  // Wide rows draw a flatter illustration, so two rows of cards fit the column
                  // under Name (5:2 since DG-359, which leaves the column some room at 1456×821).
                  wide ? "aspect-[5/2]" : "aspect-[3/2]",
                  !available && "opacity-60",
                )}
              >
                {card.illustration}
              </span>
              <span className={CHOICE_CARD.name}>{card.label}</span>
              {card.caption ? (
                <span className={cn("-mt-1", CHOICE_CARD.caption)}>
                  {card.caption}
                </span>
              ) : null}
              {card.unavailable ? (
                <Badge variant="secondary" className={CHOICE_CARD.badge}>
                  {card.unavailable.badge}
                </Badge>
              ) : card.mark ? (
                <Badge
                  variant="success"
                  data-slot="choice-card-mark"
                  className="absolute end-3.5 top-3.5 z-10 px-1.5 py-0 text-eyebrow"
                >
                  {card.mark}
                </Badge>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
