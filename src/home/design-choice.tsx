/**
 * DG-329: the Design choice of the Create dialog, for a new story or document: every design the
 * person may read as a card with its cover, the tenant's default marked and preselected. The
 * choice is written as one front matter line, and can be switched later in Properties › Design.
 */
import { lazy, Suspense } from "react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Label,
  RadioGroup,
  RadioGroupItem,
  Skeleton,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { Info, RotateCcw, TriangleAlert } from "lucide-react";
import type { DesignData } from "../design/design-data";
import type { ThemeLayer } from "../design/design-model";
import type { DesignsState } from "../managed/design-default";
import { DOCUMENT_DESIGN_IDS } from "../../server/managed/document-kinds.mjs";
import { lastDesignCount, lastHadDefault } from "../managed/design-count";
import { CHOICE_CARD } from "./choice-cards";

const DesignThumbnail = lazy(() =>
  import("../design/design-thumbnails").then((module) => ({
    default: module.DesignThumbnail,
  })),
);
const DesignOwners = lazy(() =>
  import("../design/design-thumbnails").then((module) => ({
    default: module.DesignOwners,
  })),
);

type Section = "story" | "document";

export const DESIGN_CHOICE_LABELS = {
  title: { story: "Story design", document: "Document design" },
  failedTitle: {
    story: "The story designs did not load",
    document: "The document designs did not load",
  },
  // A story cannot be saved without a design; a document can (it prints plain until it has one).
  failed: {
    story:
      "A new story needs a design. It can start with the default if your administrators set one; otherwise try again.",
    document: "You can create the document now and choose a design later.",
  },
  retry: "Try again",
  defaultBadge: "Default",
  // A design Atlas has no print look for: the document prints plain (`documentDesign`).
  printsPlain: "PDF prints Plain for now.",
  noneTitle: {
    story: "No story design is available to you yet",
    document: "No document design is available to you yet",
  },
  none: {
    story:
      "A new story needs a design, so it cannot be created until one is available to you.",
    document: "You can create the document now and choose a design later.",
  },
  setsDefault: "Your administrators set the default.",
  switchLater: "You can switch later in Properties.",
  ask: "These people manage the designs:",
  choose: {
    story: "Choose a story design to continue.",
    document: "Choose a document design to continue.",
  },
  layouts: (count: number) => (count === 1 ? "1 layout" : `${count} layouts`),
  theme: (label: string) => `Theme ${label}`,
  announce: (label: string) => `${label} selected.`,
} as const;

const themeName = (themes: readonly ThemeLayer[], name: string) =>
  themes.find((theme) => theme.name === name)?.label ?? name;

/** The designs of `section`, as the cards list them: the default first, then by label. */
export function designCards(data: DesignData, section: Section) {
  const cards =
    section === "story"
      ? data.storyDesigns.map((design) => ({
          name: design.name,
          label: design.label,
          isDefault: design.isDefault,
          caption: [
            DESIGN_CHOICE_LABELS.layouts(design.model.layouts.length),
            DESIGN_CHOICE_LABELS.theme(themeName(data.themes, design.theme)),
          ],
          printNote: null as string | null,
        }))
      : data.documentDesigns.map((design) => ({
          name: design.name,
          label: design.label,
          isDefault: design.isDefault,
          caption: [
            DESIGN_CHOICE_LABELS.theme(themeName(data.themes, design.theme)),
          ],
          printNote: (DOCUMENT_DESIGN_IDS as readonly string[]).includes(
            design.name,
          )
            ? null
            : DESIGN_CHOICE_LABELS.printsPlain,
        }));
  return cards.sort(
    (a, b) =>
      Number(b.isDefault) - Number(a.isDefault) ||
      a.label.localeCompare(b.label),
  );
}

/** The grid both the cards and their loading shape stand in. */
const CARD_GRID = cn("grid grid-cols-2", CHOICE_CARD.gap, CHOICE_CARD.grid);
/** One card: `Label` carries its own type, so this states the whole box. */
const CARD = cn(
  CHOICE_CARD.frame,
  CHOICE_CARD.motion,
  "min-w-0 items-stretch font-normal",
);
/** Each card wears the spacing of the cards above it: a document's kinds are the flatter ones. */
const CARD_SPACE: Record<Section, string> = {
  story: CHOICE_CARD.space,
  document: CHOICE_CARD.spaceWide,
};
/** The picture's frame, the same in a card and its loading shape. */
const PICTURE =
  "block overflow-hidden rounded-sm border border-border bg-background";
/**
 * A card's picture. A document's is the top of a page, a little shorter than a slide: the document
 * step holds a row of kinds more above the fold, and a card's print note must fit it too.
 */
const CARD_PICTURE: Record<Section, string> = {
  story: PICTURE,
  document: `${PICTURE} aspect-[16/7]`,
};
/** The name's row: as tall with the badge as without, so a badge moves no name across a row. */
const NAME_ROW = "flex min-h-5 min-w-0 flex-wrap items-center gap-x-1.5";
/** The only design there is: information, the picture beside its words as in Properties. */
const ONLY_DESIGN = "grid grid-cols-[10rem_minmax(0,1fr)] items-start gap-3";
const NAME_BAR = "absolute inset-y-0.5 start-0 w-2/3";
const CAPTION_BAR = "absolute inset-y-0.5 start-0 w-5/6";

/** One bar in place of a line of the card's words. */
function WordsBar({ line, bar }: { line: string; bar: string }) {
  return (
    <span className={cn(line, "relative")}>
      &nbsp;
      <Skeleton className={bar} />
    </span>
  );
}

const captionRows = (section: Section) =>
  section === "story" ? ["layouts", "theme"] : ["theme"];

/**
 * The loading shape: the same card, row for row, so nothing moves when they arrive. The count the
 * last read kept says whether there is a choice at all, and whether a default leads it; before any
 * read, several, with a default.
 */
function DesignChoiceLoading({ section }: { section: Section }) {
  const badge = lastHadDefault(section) !== false;
  if (lastDesignCount(section) === 1)
    return (
      <div
        className={ONLY_DESIGN}
        aria-busy="true"
        data-design-choice-state="loading"
      >
        <span className={PICTURE}>
          <Skeleton className="aspect-video w-full" />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <WordsBar line={CHOICE_CARD.name} bar={NAME_BAR} />
          {captionRows(section).map((row) => (
            <WordsBar key={row} line={CHOICE_CARD.caption} bar={CAPTION_BAR} />
          ))}
        </span>
      </div>
    );
  return (
    <div
      className={CARD_GRID}
      aria-busy="true"
      data-design-choice-state="loading"
    >
      {["first", "second"].map((key) => (
        <div
          key={key}
          className={cn(CARD, CARD_SPACE[section], CHOICE_CARD.idle)}
        >
          <span className={CARD_PICTURE[section]}>
            <Skeleton
              className={cn(
                "w-full",
                section === "document" ? "h-full" : "aspect-video",
              )}
            />
          </span>
          <span className="flex items-start gap-2">
            <Skeleton className="mt-0.5 size-4 shrink-0 rounded-full" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className={NAME_ROW}>
                <span
                  className={cn(
                    CHOICE_CARD.name,
                    "relative flex min-h-5 w-full items-center",
                  )}
                >
                  &nbsp;
                  <Skeleton className={NAME_BAR} />
                </span>
                {/* The default comes first, and a phone's narrow card puts its badge on a row
                    of its own under the name: that row is kept. Wider, it stands beside the name. */}
                {key === "first" && badge ? (
                  <Skeleton className="h-5 w-14 min-[820px]:hidden" />
                ) : null}
              </span>
              {captionRows(section).map((row) => (
                <WordsBar
                  key={row}
                  line={CHOICE_CARD.caption}
                  bar={CAPTION_BAR}
                />
              ))}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

/** A card's words under its name: its captions, and a design's word on how it prints. */
function CardWords({ card }: { card: ReturnType<typeof designCards>[number] }) {
  return (
    <>
      {card.caption.map((line) => (
        <span
          key={line}
          data-slot="design-choice-caption"
          className={CHOICE_CARD.caption}
        >
          {line}
        </span>
      ))}
      {card.printNote ? (
        <span
          data-slot="design-choice-print-note"
          className={CHOICE_CARD.caption}
        >
          {card.printNote}
        </span>
      ) : null}
    </>
  );
}

/** The Design choice of a new story or document. */
export function DesignChoice({
  id,
  section,
  state,
  value,
  onChange,
  onRetry,
}: {
  id: string;
  section: Section;
  state: DesignsState;
  value: string | null;
  onChange: (name: string, label: string) => void;
  onRetry: () => void;
}) {
  const title = DESIGN_CHOICE_LABELS.title[section];
  const data = state.status === "ready" ? state.hosted.data : null;
  const cards = data ? designCards(data, section) : [];
  // The row beside the heading says all this, so no state adds height to the column.
  const waiting = cards.length > 1 && value === null;
  // One design is no choice: nothing to explain about a default, or about switching.
  const only = cards.length === 1 ? cards[0]! : null;
  const note =
    cards.length > 1
      ? [
          cards.some((card) => card.isDefault)
            ? DESIGN_CHOICE_LABELS.setsDefault
            : "",
          DESIGN_CHOICE_LABELS.switchLater,
        ]
          .filter(Boolean)
          .join(" ")
      : "";
  return (
    <div
      className="flex flex-col gap-2 border-t border-border pt-3"
      data-slot="design-choice"
      data-section={section}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <Text variant="eyebrow" tone="muted" id={`${id}-label`}>
          {title}
        </Text>
        {waiting ? (
          <Text variant="meta" tone="muted" data-slot="design-choice-required">
            {DESIGN_CHOICE_LABELS.choose[section]}
          </Text>
        ) : note ? (
          <Text variant="meta" tone="muted" data-slot="design-choice-note">
            {note}
          </Text>
        ) : state.status === "loading" && lastDesignCount(section) !== 1 ? (
          // Its room, so a phone's narrow row does not grow when the note comes. Without a default
          // nothing is chosen for the person, and the row asks for a choice instead.
          <Text
            variant="meta"
            tone="muted"
            aria-hidden="true"
            className="invisible"
          >
            {lastHadDefault(section) === false
              ? DESIGN_CHOICE_LABELS.choose[section]
              : `${DESIGN_CHOICE_LABELS.setsDefault} ${DESIGN_CHOICE_LABELS.switchLater}`}
          </Text>
        ) : null}
      </div>
      {state.status === "loading" ? (
        <DesignChoiceLoading section={section} />
      ) : state.status === "failed" ? (
        <Alert variant="destructive" data-design-choice-state="error">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>{DESIGN_CHOICE_LABELS.failedTitle[section]}</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            {DESIGN_CHOICE_LABELS.failed[section]}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
              data-slot="design-choice-retry"
            >
              <RotateCcw aria-hidden="true" />
              {DESIGN_CHOICE_LABELS.retry}
            </Button>
          </AlertDescription>
        </Alert>
      ) : cards.length === 0 ? (
        <Alert variant="info" data-design-choice-state="empty">
          <Info aria-hidden="true" />
          <AlertTitle>{DESIGN_CHOICE_LABELS.noneTitle[section]}</AlertTitle>
          <AlertDescription>
            {DESIGN_CHOICE_LABELS.none[section]}
            {state.hosted.data.owners.length > 0 ? (
              <>
                {" "}
                {DESIGN_CHOICE_LABELS.ask}
                <Suspense fallback={null}>
                  <DesignOwners data={state.hosted.data} />
                </Suspense>
              </>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : only ? (
        <div
          role="group"
          aria-labelledby={`${id}-label`}
          className={ONLY_DESIGN}
          data-design-choice-state="ready"
          data-design-choice-only=""
          data-design-choice={only.name}
        >
          <span className={PICTURE}>
            <Suspense fallback={<Skeleton className="aspect-video w-full" />}>
              <DesignThumbnail
                section={section}
                name={only.name}
                data={data!}
                label=""
              />
            </Suspense>
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span
              data-slot="design-choice-name"
              className={cn(CHOICE_CARD.name, "break-words")}
            >
              {only.label}
            </span>
            <CardWords card={only} />
          </span>
        </div>
      ) : (
        <RadioGroup
          value={value ?? ""}
          onValueChange={(name) =>
            onChange(
              name,
              cards.find((card) => card.name === name)?.label ?? name,
            )
          }
          aria-labelledby={`${id}-label`}
          className={CARD_GRID}
          data-design-choice-state="ready"
        >
          {cards.map((card) => {
            const selected = value === card.name;
            const radio = `${id}-${card.name}`;
            return (
              <Label
                key={card.name}
                htmlFor={radio}
                data-design-choice={card.name}
                data-selected={selected ? "" : undefined}
                className={cn(
                  CARD,
                  CARD_SPACE[section],
                  CHOICE_CARD.available,
                  selected ? CHOICE_CARD.selected : CHOICE_CARD.idle,
                )}
              >
                <span className={CARD_PICTURE[section]}>
                  <Suspense
                    fallback={<Skeleton className="aspect-video w-full" />}
                  >
                    <DesignThumbnail
                      section={section}
                      name={card.name}
                      data={data!}
                      label=""
                    />
                  </Suspense>
                </span>
                <span className="flex items-start gap-2">
                  <RadioGroupItem
                    id={radio}
                    value={card.name}
                    className="mt-0.5"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={NAME_ROW}>
                      <span
                        data-slot="design-choice-name"
                        // Centred in the row's height on its own, so a badge wrapped under it on a
                        // narrow card leaves the name where the other cards' names are.
                        className={cn(
                          CHOICE_CARD.name,
                          "flex min-h-5 min-w-0 items-center break-words",
                        )}
                      >
                        {card.label}
                      </span>
                      {card.isDefault ? (
                        <Badge
                          variant="secondary"
                          data-slot="design-choice-default"
                          // The name row's own height, so a card with it puts its name where the others do.
                          className="h-5 shrink-0 px-1.5 py-0 text-eyebrow"
                        >
                          {DESIGN_CHOICE_LABELS.defaultBadge}
                        </Badge>
                      ) : null}
                    </span>
                    <CardWords card={card} />
                  </span>
                </span>
              </Label>
            );
          })}
        </RadioGroup>
      )}
    </div>
  );
}
