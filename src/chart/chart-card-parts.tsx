/**
 * DG-562: the small parts every key-figure card shares: the arrow of a difference, the
 * comparison row and the class names of the compact arrangement. Free of the chart package.
 */
import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import type {
  CardArrow,
  CardComparison,
  CardTone,
} from "./chart-card-model.mjs";
import { SHEET_INK } from "./chart-sheet-shared";

/**
 * The compact arrangement, by the card's own width (a container query on the card, never the
 * viewport). The width is `CARD_COMPACT_BELOW` of chart-card-model.mjs, written out because a
 * class name has to be whole in the source.
 */
export const HIDE_COMPACT = "@max-[304px]:hidden";
export const SHOW_COMPACT = "hidden @max-[304px]:block";

const ARROWS = { up: ArrowUp, down: ArrowDown, flat: Minus } as const;

/** The sign of a difference as an arrow; the text beside it says the same. */
export function CardArrowIcon({ arrow }: { arrow: CardArrow }) {
  const Icon = ARROWS[arrow];
  return (
    <Icon
      aria-hidden="true"
      data-arrow={arrow}
      className="shrink-0"
      size={13}
      strokeWidth={2.25}
    />
  );
}

/** The colour of a tone; the tone's word always stands beside it. */
export const TONE_CLASS: Record<CardTone, string> = {
  good: "text-success-text",
  bad: "text-destructive-text",
  neutral: "",
};

/**
 * One comparison: the arrow and the difference in the tone's colour, what it is compared
 * with, and the tone as a word (better, worse, level), so no reader needs the colour.
 */
export function CardComparisonRow({
  comparison,
  small = false,
}: {
  comparison: CardComparison;
  small?: boolean;
}) {
  const { tone } = comparison;
  const flat = comparison.deltaText === "";
  const lead = [
    comparison.subject,
    flat ? "" : comparison.deltaText,
    comparison.changeText ? `(${comparison.changeText})` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const rest = lead ? comparison.text.slice(lead.length + 1) : comparison.text;
  return (
    <p
      data-part="card-comparison"
      data-tone={tone}
      className={`m-0 flex flex-wrap items-baseline gap-x-1.5 ${small ? "text-xs leading-4" : "text-[13px] leading-5"}`}
    >
      <span
        className={`inline-flex items-baseline gap-1 font-medium tabular-nums ${TONE_CLASS[tone]}`}
      >
        <span className="self-center">
          <CardArrowIcon arrow={comparison.arrow} />
        </span>
        {lead}
      </span>
      <span style={{ color: SHEET_INK.muted }}>{rest}</span>
      <span className={`font-medium ${TONE_CLASS[tone]}`}>
        {comparison.word}
      </span>
    </p>
  );
}
