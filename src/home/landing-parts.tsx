/**
 * Home's landing, as parts: the hero drawing sheet (DG-85, owner rounds 3-5), the cover card,
 * the "Recently opened" band and the library links. Presentational only: each part takes its
 * text, links and drawing as slots and reads no store, so local Home (`home-landing.tsx`,
 * `home-hero.tsx`, `browser-results.tsx`) and the managed Home (`managed/managed-home.tsx`,
 * which reads only the managed API) draw the same design from different data.
 * `scripts/tests/home-landing-markup.test.mjs` pins local Home's markup byte for byte.
 */
import {
  useEffect,
  useState,
  type ComponentPropsWithRef,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  Button,
  Card,
  DraftingMarks,
  Heading,
  RevealGroup,
  SectionHeader,
  Text,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import {
  ArrowRight,
  Boxes,
  Clock3,
  FileBox,
  LayoutTemplate,
  Library,
} from "lucide-react";
import { RegistrationTarget, SheetRuler } from "./sheet-marks";
import { splitCopySuffix } from "./templates";

type IconComponent = ComponentType<{
  "aria-hidden"?: boolean | "true";
  className?: string;
}>;

/** A date as Home shows it (`Sep 27, 2026`), or a dash when unknown. */
export const dateLabel = (value: number | null | undefined) =>
  value
    ? new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(value)
    : "—";

/**
 * DG-154: a date with its time of day (`ms` since the epoch), for the table's Created and Last
 * edited columns: an edit made today shows when. An em dash when not known.
 */
export const whenLabel = (value: number | null | undefined) =>
  value
    ? new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(value)
    : "—";

// ── Titles ───────────────────────────────────────────────────────────────────────────────

/**
 * The title link's classes. `card`: its `after:` layer stretches over the whole card (or the
 * hero's stage), so the card opens the item; `featured` and `dense` pick the size.
 */
export function titleClassName({
  card = false,
  featured = false,
  dense = false,
}: {
  card?: boolean;
  featured?: boolean;
  dense?: boolean;
}): string {
  return `focus-ring min-w-0 max-w-full rounded-sm text-start text-body font-medium text-foreground ${card ? `after:absolute after:inset-0 after:rounded-[inherit] ${featured ? "text-title" : dense ? "text-body" : "text-subtitle"} font-semibold` : ""}`;
}

/** A title clamped to two lines; a copy marker (`(copy 2)`) on its own line. */
export function TitleText({ title }: { title: string }) {
  const { base, marker } = splitCopySuffix(title);
  return (
    <>
      <span className="line-clamp-2 break-words">{base}</span>
      {marker ? <span className="block text-meta">{marker}</span> : null}
    </>
  );
}

// ── The hero sheet ───────────────────────────────────────────────────────────────────────

const REVEALED_KEY = "atlas.home.revealed.v1";

/** True once per session: the first Home mount reveals, later ones do not. */
function firstVisit(): boolean {
  try {
    if (sessionStorage.getItem(REVEALED_KEY)) return false;
    sessionStorage.setItem(REVEALED_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

/** Whether this mount reveals the hero (the first Home visit of a browser session). */
export function useHeroReveal(): boolean {
  const [reveal, setReveal] = useState(false);
  useEffect(() => {
    setReveal(firstVisit());
  }, []);
  return reveal;
}

/** The hero drawing's place while the diagram is read and drawn. */
export function HeroLoading({ label }: { label: string }) {
  return (
    <div className="grid h-full place-items-center">
      <Text variant="meta" tone="muted" role="status">
        {label}
      </Text>
    </div>
  );
}

/** A cover drawn on the hero's paper instead of the live drawing: no frame, no fill. */
export function HeroCover({ children }: { children: ReactNode }) {
  return (
    <div className="h-full [&>[data-slot=browser-cover]]:border-0 [&>[data-slot=browser-cover]]:bg-transparent">
      {children}
    </div>
  );
}

export interface HeroCell {
  key: string;
  label: ReactNode;
  value: ReactNode;
}

/**
 * The hero's welcome copy, on the start side of the sheet. An element, not a component, so a
 * `RevealGroup` can give it its reveal classes.
 */
function heroCopy({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: ReactNode;
  title: ReactNode;
  description: ReactNode;
  actions?: ReactNode;
}) {
  return (
    // Above the drawing's faded tail, so the buttons always win the pointer.
    <div className="relative z-10 flex min-w-0 flex-col gap-5 pt-3 @3xl:col-span-5 @3xl:pe-6">
      <Text variant="eyebrow" tone="muted">
        {eyebrow}
      </Text>
      <Heading
        level={1}
        size="display"
        className="text-3xl leading-tight text-balance @3xl:text-4xl"
      >
        {title}
      </Heading>
      <Text tone="muted" className="max-w-prose text-pretty">
        {description}
      </Text>
      {actions ? (
        <div className="flex flex-wrap gap-2 pt-2">{actions}</div>
      ) : null}
    </div>
  );
}

/**
 * DG-85 — Home's hero, owner round 4 (2026-10-05): one drawing sheet. The welcome copy sits
 * on the start side; the featured diagram is drawn straight on the band's paper, fading to air
 * toward the copy; its title block sits in the sheet's corner, as on a real drawing, and its
 * title (`plateTitle`, a stretched link) is the one link to the diagram, so the whole drawing
 * opens it. Must sit in a padded band (`hairline-rails px-6 py-6`): the sheet bleeds into it.
 */
export function HeroSheet({
  ariaLabel,
  eyebrow,
  title,
  description,
  actions,
  resourceId,
  drawing,
  drawingHidden,
  plateTitle,
  cells,
  reveal,
}: {
  /** The section's name for assistive technology ("Continue where you left off"). */
  ariaLabel: string;
  eyebrow: ReactNode;
  /** The page's `<h1>`. */
  title: ReactNode;
  description: ReactNode;
  actions?: ReactNode;
  /** `data-resource-id` of the stage. */
  resourceId: string;
  drawing: ReactNode;
  /** The drawing is a placeholder (loading or a cover): hidden from assistive technology. */
  drawingHidden: boolean;
  /** The title block's title: a link styled with `titleClassName({ card, dense })`. */
  plateTitle: ReactNode;
  /** The title block's cells; the first one may truncate. */
  cells: readonly HeroCell[];
  reveal: boolean;
}) {
  const copy = heroCopy({ eyebrow, title, description, actions });
  // The drawing fades toward the copy: leftward on the wide layout, upward when stacked. Top
  // and bottom soften too, so the sheet never ends on a hard edge.
  const fade =
    "mask-t-from-60% mask-t-to-100% mask-b-from-80% @3xl:mask-t-from-85% @3xl:mask-l-from-42% @3xl:mask-l-to-90%";
  const stage = (
    <div
      data-slot="home-hero-stage"
      data-resource-id={resourceId}
      // Not `overflow-hidden`: the title block's frame overshoots its corners.
      // Stacked (narrow): the drawing above its title block. Wide: the drawing fills the stage
      // and the title block sits in its top-end corner, under the registration mark (owner
      // round 5: a quiet label of the drawing, not its headline). The stage reaches under the
      // copy's column; the fade keeps that part as air, and the drawing gains the width.
      className="group/hero relative mt-6 flex min-w-0 flex-col @3xl:absolute @3xl:inset-y-0 @3xl:end-0 @3xl:mt-0 @3xl:w-[78%] @3xl:items-end @3xl:justify-start"
    >
      <div
        data-slot="home-hero-drawing"
        aria-hidden={drawingHidden ? true : undefined}
        className={cn(
          "relative h-56 overflow-hidden @3xl:absolute @3xl:inset-0 @3xl:h-auto",
          fade,
        )}
      >
        {drawing}
      </div>
      {/* Drawn above the title block: owner round 5 puts the block's top-end corner under the
          target's centre (the 36 px mark at `-top-2 end-2`, so its centre is 18 px in). */}
      <RegistrationTarget className="absolute -top-2 end-2 z-20 hidden @3xl:block" />
      {/* The drawing's title block, as on the canvas (DG-89): a dashed frame overshooting
          its corners and ruled cells. The grid stacks the frame under the content so neither
          is positioned: the title's stretched link then spans the whole stage, and the
          drawing opens the diagram. */}
      <div
        data-slot="home-hero-plate"
        className="mx-2 mt-3 grid min-w-0 @3xl:mx-0 @3xl:mt-[calc(18px-var(--spacing)*2)] @3xl:me-[calc(18px+var(--spacing)*2)] @3xl:w-full @3xl:max-w-xs"
      >
        {/* The sheet under the text carries the fill, the blur and the frame. Nothing on the
            text's own box may create a containing block (no filter, no transform), or the
            title's stretched link would shrink to the plate. Owner round 5: the sheet is mostly
            see-through, so the drawing reads through it, and nothing changes on hover. */}
        <span
          aria-hidden="true"
          className="hairline-frame col-start-1 row-start-1 bg-card/40 backdrop-blur-[2px] [--hairline-overshoot:0.5rem] [--hairline-ink-strong:var(--hairline-ink)]"
        />
        {/* `z-10` on a grid item stacks it above the (positioned) sheet without positioning it.
            Owner round 5: a quiet label of the drawing — no chips, a body-size title without a
            tooltip, the whole block faded. Opacity creates no containing block, so the title's
            stretched link still spans the stage; the section's name still says what the
            drawing is to assistive technology. */}
        <div className="z-10 col-start-1 row-start-1 flex min-w-0 flex-col gap-1 px-3 py-2 opacity-60">
          <h2 className="text-balance">{plateTitle}</h2>
          <dl
            data-slot="home-hero-cells"
            className="flex min-w-0 max-w-full flex-wrap gap-x-3 gap-y-1 text-meta tabular-nums"
          >
            {cells.map((cell, index) =>
              index === 0 ? (
                <div key={cell.key} className="min-w-0">
                  <dt className="text-eyebrow uppercase text-muted-foreground">
                    {cell.label}
                  </dt>
                  <dd className="truncate">{cell.value}</dd>
                </div>
              ) : (
                <div key={cell.key} className="ps-3">
                  <dt className="text-eyebrow uppercase text-muted-foreground">
                    {cell.label}
                  </dt>
                  <dd>{cell.value}</dd>
                </div>
              ),
            )}
          </dl>
        </div>
      </div>
    </div>
  );
  return heroSheet({
    ariaLabel,
    layout: "relative @3xl:grid @3xl:min-h-[32rem] @3xl:grid-cols-12",
    copy,
    art: stage,
    reveal,
  });
}

/**
 * The hero's sheet around its copy and its art. An element, not a component, so `HeroSheet`
 * keeps its markup.
 */
function heroSheet({
  ariaLabel,
  layout,
  copy,
  art,
  reveal,
  paper = true,
}: {
  ariaLabel?: string;
  layout: string;
  copy: ReactNode;
  art: ReactNode;
  reveal: boolean;
  /** The sheet's own dot field; off when the caller lays its paper behind the band. */
  paper?: boolean;
}) {
  return (
    // Owner round 3: the hero is laid out on the band's own grid. The band spans rail to rail
    // (no bleed), the hatching starts exactly at the band's top-right corner on the rail, and the
    // drafting marks' station point sits on the registration cross at the band's bottom-left,
    // so their guide line coincides with the rail. Round 4: the band is the sheet itself — a
    // dot field under the drawing fading toward the copy, a scale ruler along the top edge.
    <section
      data-slot="home-hero"
      aria-label={ariaLabel}
      className="relative isolate -mx-4 -mb-6 overflow-hidden bg-hairline-stripes px-4 pt-6 pb-12 [--hairline-stripe-origin:100%_0%] [--hairline-stripe-reach:12rem] sm:-mb-8"
    >
      {paper ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 hidden @3xl:block"
        >
          <span
            data-slot="home-hero-paper"
            className="bg-dot-grid block size-full"
          />
        </div>
      ) : null}
      <SheetRuler className="absolute inset-x-4 top-0" />
      <DraftingMarks
        anchor="bottom-start"
        className="[--chart-2:var(--primary)]"
        style={{ left: "calc(-96.5px)", bottom: "-96.5px" }}
      />
      {reveal ? (
        <RevealGroup
          staggerMs={120}
          appear="up"
          speed="base"
          className={layout}
        >
          {copy}
          {art}
        </RevealGroup>
      ) : (
        <div className={layout}>
          {copy}
          {art}
        </div>
      )}
    </section>
  );
}

/**
 * Home's hero for everyone (owner request 2026-10-17): the welcome copy on the same sheet, with
 * an illustration drawn straight on its paper in place of a featured diagram, so a first visit
 * looks like every later one. The illustration and the dots under it lie behind the whole band,
 * so the sheet's ruler, rails, hatching and bottom edge are drawn over them, and fade out on every
 * side beyond those marks. The illustration is decoration; narrow layouts show the copy alone.
 * Must sit in a padded band, as `HeroSheet` does, that is positioned and isolated, with 1rem of
 * scroll padding above it and the next band below (`ManagedHome`).
 */
export function HeroWelcome({
  eyebrow,
  title,
  description,
  actions,
  illustration,
  reveal,
}: {
  eyebrow: ReactNode;
  /** The page's `<h1>`. */
  title: ReactNode;
  description: ReactNode;
  actions?: ReactNode;
  /** Drawn behind the band's end side; it sizes itself within the backdrop's height. */
  illustration: ReactNode;
  reveal: boolean;
}) {
  const copy = heroCopy({ eyebrow, title, description, actions });
  return (
    <>
      {heroSheet({
        layout:
          "@3xl:grid @3xl:min-h-[22rem] @3xl:grid-cols-12 @3xl:items-center",
        copy,
        art: null,
        reveal,
        paper: false,
      })}
      {/* Outside the sheet, which clips at its marks: under the band's content from the page
          header's edge (the scroll padding) to 6rem into the next band, with one fade for the
          dots and the drawing (`src/index.css`). The drawing is centred on the end side. */}
      <div
        data-slot="home-hero-backdrop"
        className="pointer-events-none absolute inset-x-0 -top-4 -bottom-24 -z-10 hidden overflow-hidden @3xl:block"
      >
        <span className="bg-dot-grid block size-full [--paper-fade:none]" />
        <div
          data-slot="home-hero-illustration"
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center ps-[42%]"
        >
          {illustration}
        </div>
      </div>
    </>
  );
}

// ── Covers and cover cards ───────────────────────────────────────────────────────────────

/** A cover's frame: decorative, the card's title names the item. */
export function CoverFrame({
  children,
  compact = false,
}: {
  children: ReactNode;
  /** The explorer's smaller cards (DG-153): a shorter cover (`CoverCard`'s `compact`). */
  compact?: boolean;
}) {
  return (
    <div
      data-slot="browser-cover"
      aria-hidden="true"
      className={`relative h-full ${compact ? "min-h-32" : "min-h-48"} overflow-hidden border-b border-border bg-surface-muted`}
    >
      <div
        data-slot="browser-cover-art"
        className={`relative h-full ${compact ? "min-h-32" : "min-h-48"}`}
      >
        {children}
      </div>
    </div>
  );
}

/** A cover with nothing to draw yet: the kind's glyph and a word on what the item is. */
export function CoverPlaceholder({
  icon: Icon,
  label,
  large = false,
  compact = false,
}: {
  icon: IconComponent;
  label: string;
  /** The explorer's folder cards (DG-153): the glyph fills the cover, as a Finder folder does. */
  large?: boolean;
  /** The explorer's smaller cards (DG-153): a smaller glyph on a shorter cover. */
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex size-full flex-col items-center justify-center",
        compact ? "gap-2 px-3 py-3" : "px-5 py-6",
        compact ? null : large ? "gap-3" : "gap-5",
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          "text-muted-foreground",
          large
            ? compact
              ? "size-16 stroke-[1.25]"
              : "size-24 stroke-[1.25]"
            : compact
              ? "size-8"
              : "size-10",
        )}
      />
      <Text variant="meta" tone="muted">
        {label}
      </Text>
    </div>
  );
}

/** A cover card's date line ("Opened Sep 27, 2026"). */
export function CoverWhen({ children }: { children: ReactNode }) {
  return (
    <Text variant="meta" tone="muted" className="flex items-center gap-1.5">
      <Clock3 aria-hidden="true" className="size-3" />
      {children}
    </Text>
  );
}

/**
 * The cover card: a cover on top, then badges, the title (a stretched link that opens the
 * item), an optional summary, and a footer with the item's location and date. `featured`
 * lays the cover and the text side by side on a wide container.
 *
 * Any other attribute (a ref, a role, handlers, `className`) goes onto the card itself: the
 * file explorer (DG-153) draws the same card as a selectable grid cell, so Home and the
 * explorer cannot drift apart. Home passes none, and its markup stays as it was.
 */
export function CoverCard({
  resourceId,
  featured = false,
  compact = false,
  cover,
  badges,
  badgesOnCover = false,
  title,
  summary,
  extra,
  locationIcon,
  avatar,
  location,
  meta,
  action,
  className,
  ...card
}: Omit<ComponentPropsWithRef<"div">, "title"> & {
  /** `data-resource-id` of the card. */
  resourceId: string;
  featured?: boolean;
  /**
   * The explorer's grid (DG-153, owner 2026-10-17): a shorter cover, tighter text and a smaller
   * title and owner mark, for `COVER_GRID_COMPACT_CLASS`. Pass the cover's own `compact` too.
   */
  compact?: boolean;
  cover: ReactNode;
  /** The chips above the title; none (`null`) leaves out their row (an explorer catalog part). */
  badges: ReactNode;
  /**
   * The explorer's grid (owner 2026-10-22): the chips lie over the cover's top corner instead of
   * taking a row above the title. Home keeps its row.
   */
  badgesOnCover?: boolean;
  /** The title link, styled with `titleClassName({ card: true, featured })`. */
  title: ReactNode;
  summary?: ReactNode;
  /** Under the summary (local Home: why a search matched). */
  extra?: ReactNode;
  locationIcon?: ReactNode;
  /**
   * In place of `locationIcon`'s round mark: the explorer's owner picture (owner 2026-10-22),
   * drawn as given. Home passes none.
   */
  avatar?: ReactNode;
  location: string;
  /** Under the location: usually a `CoverWhen`. */
  meta?: ReactNode;
  /** At the footer's end (local Home: the documentation reader). */
  action?: ReactNode;
}) {
  return (
    <Card
      interactive
      data-slot="browser-result"
      data-density="cover"
      data-resource-id={resourceId}
      data-featured={featured || undefined}
      className={cn(
        "group/resource relative flex h-full min-w-0 flex-col overflow-hidden p-0",
        featured && "@3xl:grid @3xl:grid-cols-5",
        className,
      )}
      {...card}
    >
      <div
        className={cn(
          compact ? "h-32 shrink-0" : "h-48 shrink-0",
          badgesOnCover && "relative",
          featured && "@3xl:col-span-3 @3xl:h-full @3xl:min-h-72",
        )}
      >
        {cover}
        {badges && badgesOnCover ? (
          <div
            data-slot="cover-badges"
            className="pointer-events-none absolute start-2 top-2 flex flex-wrap items-center gap-1"
          >
            {badges}
          </div>
        ) : null}
      </div>
      <div
        className={cn(
          compact
            ? "flex min-w-0 flex-1 flex-col gap-2 p-3"
            : "flex min-w-0 flex-1 flex-col gap-3 p-5",
          featured && "@3xl:col-span-2 @3xl:justify-center @3xl:gap-4 @3xl:p-8",
        )}
      >
        {badges && !badgesOnCover ? (
          <div className="flex flex-wrap items-center gap-2">{badges}</div>
        ) : null}
        <Heading
          level={featured ? 2 : 3}
          size={featured ? "title" : "subtitle"}
          // Compact: the body role, one rung under Home's subtitle (the Heading has none smaller).
          className={
            compact
              ? "text-body font-semibold text-balance"
              : "font-semibold text-balance"
          }
        >
          {title}
        </Heading>
        {summary ? (
          <Text
            tone="muted"
            className="line-clamp-3 break-words leading-relaxed"
          >
            {summary}
          </Text>
        ) : null}
        {extra}
        <div
          className={
            compact
              ? "mt-auto flex min-w-0 items-center gap-2 pt-1"
              : "mt-auto flex min-w-0 items-center gap-3 pt-3"
          }
        >
          {avatar ?? (
            <span
              className={`flex ${compact ? "size-7" : "size-9"} shrink-0 items-center justify-center rounded-full border border-border bg-surface-muted text-muted-foreground`}
            >
              {locationIcon}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <Text variant="meta" className="truncate" title={location}>
              {location}
            </Text>
            {meta}
          </div>
          {action}
        </div>
      </div>
    </Card>
  );
}

/** The grid cover cards sit in. */
export const COVER_GRID_CLASS =
  "grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-5";

/**
 * The explorer's grid of compact cover cards (DG-153, owner 2026-10-17): 12.5rem columns, so
 * an 8rem cover inside the card's border stays at least 3:2 (12rem leaves it 190 by 128).
 */
export const COVER_GRID_COMPACT_CLASS =
  "grid grid-cols-[repeat(auto-fill,minmax(min(100%,12.5rem),1fr))] gap-4";

// ── Recently opened ──────────────────────────────────────────────────────────────────────

/**
 * Home's "Recently opened" band: a header with filter chips, the cards (`children`), a live
 * count, and "Show more" while items are hidden.
 */
export function RecentBand<F extends string>({
  eyebrow,
  title,
  description,
  filterLabel,
  filters,
  filter,
  onFilter,
  shown,
  total,
  onMore,
  children,
}: {
  eyebrow: string;
  /** The heading and the section's name. */
  title: string;
  description: string;
  filterLabel: string;
  /** The chips; none when the band lists only one kind (hosted Home's Public diagrams). */
  filters?: readonly (readonly [F, string])[];
  filter: F;
  onFilter: (filter: F) => void;
  /** Cards shown now, of `total` matching the filter. */
  shown: number;
  total: number;
  onMore: () => void;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      data-slot="home-band"
      className="hairline-rails flex flex-col gap-5 px-6 py-8"
    >
      <SectionHeader
        eyebrow={eyebrow}
        title={title}
        description={description}
        actions={
          filters ? (
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={filter}
              aria-label={filterLabel}
              className="flex-wrap"
              onValueChange={(value) => {
                if (value) onFilter(value as F);
              }}
            >
              {filters.map(([value, label]) => (
                <ToggleGroupItem key={value} value={value}>
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : undefined
        }
      />
      {children}
      <Text role="status" aria-live="polite" variant="meta" tone="muted">
        {shown} of {total} recent {total === 1 ? "item" : "items"}
      </Text>
      {total > shown ? (
        <Button variant="outline" className="self-center" onClick={onMore}>
          Show more ({total - shown})
        </Button>
      ) : null}
    </section>
  );
}

/** "Recently opened" with no card to show: a sentence and, optionally, where to go instead. */
export function RecentEmpty({
  message,
  action,
}: {
  message: string;
  action?: ReactNode;
}) {
  return (
    <div className="hairline-slot flex flex-wrap items-center justify-between gap-4 rounded-lg p-6">
      <Text tone="muted">{message}</Text>
      {action}
    </div>
  );
}

// ── The library links ────────────────────────────────────────────────────────────────────

export interface LibraryLink {
  id: string;
  label: string;
  hint: string;
  icon: IconComponent;
  /** Shown as "3 items" when given. */
  count?: number;
  /** A link (`href`) or a button (`onClick`). */
  href?: string;
  onClick?: () => void;
}

/**
 * Home's collection pages, as the library band links them: local Home and hosted Home (DG-111
 * step 2) offer the same four, with the same words.
 */
export const COLLECTION_LINKS = [
  {
    id: "diagrams",
    label: "Your diagrams",
    hint: "Shape your next architecture.",
    icon: FileBox,
  },
  {
    id: "components",
    label: "Reusable components",
    hint: "Build on work you can trust.",
    icon: Boxes,
  },
  {
    id: "templates",
    label: "Start with a template",
    hint: "Find a useful starting point.",
    icon: LayoutTemplate,
  },
  {
    id: "catalog",
    label: "Explore the catalog",
    hint: "Find the right products and parts.",
    icon: Library,
  },
] as const satisfies readonly (Omit<LibraryLink, "id" | "onClick"> & {
  id: "diagrams" | "components" | "templates" | "catalog";
})[];

/** The label of local Home's and hosted Home's "Explore templates" action. */
export const EXPLORE_TEMPLATES = "Explore templates";

/** Home's library band: one framed tile per place to go next. */
export function LibraryLinks({
  eyebrow,
  title,
  items,
}: {
  eyebrow: string;
  /** The heading and the section's name. */
  title: string;
  items: readonly LibraryLink[];
}) {
  return (
    <section
      aria-label={title}
      data-slot="home-band"
      className="hairline-rails flex flex-col gap-5 px-6 py-8"
    >
      <SectionHeader eyebrow={eyebrow} title={title} />
      <div className="grid gap-x-8 gap-y-6 @xl:grid-cols-2 @4xl:grid-cols-4">
        {items.map((link) => {
          const content = (
            <>
              <link.icon
                aria-hidden="true"
                className="mt-1 size-5 shrink-0 text-muted-foreground"
              />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-body font-semibold">{link.label}</span>
                <Text as="span" variant="caption" tone="muted">
                  {link.hint}
                </Text>
                {link.count !== undefined ? (
                  <Text as="span" variant="meta" tone="muted">
                    {link.count} {link.count === 1 ? "item" : "items"}
                  </Text>
                ) : null}
              </span>
              <ArrowRight
                aria-hidden="true"
                className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-base ease-standard group-hover/collection:translate-x-1 motion-reduce:transition-none"
              />
            </>
          );
          // DG-89: crop marks frame each tile; they turn green on hover (shape and colour).
          const className =
            "group/collection hairline-corners focus-ring flex min-w-0 items-start gap-3 rounded-md px-2 py-2 text-start hover:[--hairline-ink-strong:var(--primary)]";
          return link.href ? (
            <a
              key={link.id}
              href={link.href}
              data-slot="home-collection-link"
              className={className}
              onClick={link.onClick}
            >
              {content}
            </a>
          ) : (
            <button
              key={link.id}
              type="button"
              onClick={link.onClick}
              data-slot="home-collection-link"
              className={className}
            >
              {content}
            </button>
          );
        })}
      </div>
    </section>
  );
}
