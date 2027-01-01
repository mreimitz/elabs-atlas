/**
 * DG-249: a hero as the Web presentation draws it (RS-20 contract §1, §2 P1-P3). One component
 * for every position and variant; the paper and the page preview keep the framed `HeroBlock`
 * (`brand-block-views.tsx`).
 *
 * - main, editorial: a centred column (eyebrow, title, subtitle, dek, byline) over a wide
 *   picture in a rounded frame.
 * - main, split: the text beside the picture, which fills its half.
 * - main, cover: a full-bleed tone fill (dark unless a tone is written), its picture as art on
 *   the far side.
 * - sub, split: the section's heading and dek beside its picture; `align` names the text's side.
 * - sub, plain: a numbered eyebrow over the heading, no picture.
 *
 * - main, masthead (DG-373, RS-33 contract 3 §2, decision D6): the default opening of every
 *   document, typographic: eyebrow, title and dek on the text measure, then the trust strip
 *   (`strip`). A picture only when `heroPicture` says so; brand artwork only as a corner
 *   `decoration`, never stretched into a picture box. The lead is drawn under it, not in it.
 *   DG-379: under the strip, the line "N sections changed since you read this on (date)" when
 *   the page says so (`SinceVisitNotice`); otherwise nothing, and no room kept for it.
 *
 * A background picture fills the hero under its tone. DG-373 (RS-33 D6): a main hero's title is
 * the document's one `h1`; it keeps no heading id, so the outline and the heading ids never see
 * it, unless the body's first heading repeats it: then that heading is drawn as the title, once.
 * A sub hero's title is its section's heading, drawn in place. The byline puts the author's face
 * before their name when the author is a person.
 */
import {
  isValidElement,
  useEffect,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { SurfaceLink } from "../../interaction/surface-link";
import {
  BAND_FILL_DARK,
  BAND_FILL_LIGHT,
  BAND_FILL_TEAL,
} from "../blocks/whitepaper-blocks";
import { PersonButton } from "../person-card";
import { MASTHEAD_LABELS } from "./masthead";
import { schemeAttributes } from "../../themes/app-theme";
import { claimPageTitle } from "../../shell/page-title-store";
import { SinceVisitNotice } from "./since-visit";

export type HeroTone = "light" | "dark" | "teal";

/** The byline's author when they are a person (the document's owner). */
export interface HeroAvatar {
  name: string;
  subjectId: string | null;
}

export interface DocumentHeroProps {
  position: "main" | "sub";
  variant: string;
  /** The side the text stands on (split). */
  align: "left" | "right";
  /** A written tone, or a cover's dark; null draws on the page. */
  tone: HeroTone | null;
  eyebrow?: string;
  /** A main hero's title (text); a sub hero's is its heading (`heading`). */
  title?: string;
  /** A sub hero's section heading; a main hero's first body heading when it repeats `title`. */
  heading?: ReactNode;
  /** A promoted authored title keeps its section link and source identity. */
  headingAnchor?: { block: string; offset: number; action: ReactNode };
  subtitle?: string;
  /** The lead paragraphs: the hero's own, then an opening band's lead (P3). */
  dek?: ReactNode;
  byline?: readonly string[];
  avatar?: HeroAvatar;
  links?: readonly { label: string; url: string; safe: boolean }[];
  picture?: ReactNode;
  /** The fill picture's layer (`atlasBackground`, its own `[data-part=background]`). */
  background?: ReactNode;
  /** DG-373: a masthead's trust strip, under its title and dek. */
  strip?: ReactNode;
  /** DG-373: a masthead's brand artwork in its corner, at its own shape. */
  decoration?: ReactNode;
  /** DG-374: a masthead's box, measured and held at its remembered height (`WebMasthead`). */
  rootRef?: Ref<HTMLElement>;
  style?: CSSProperties;
}

export const HERO_FILLS: Record<HeroTone, string> = {
  light: BAND_FILL_LIGHT,
  dark: BAND_FILL_DARK,
  teal: BAND_FILL_TEAL,
};

/**
 * DG-373 (RS-33 D6): a main hero's title is the document's one h1, also when it is the body's
 * first heading (drawn by the renderer as a prose heading): that heading is drawn as the h1,
 * with its words and its own attributes (`data-heading-line` among them), so its line and
 * the anchors that find it by its words keep working.
 */
function TitleHeading({
  heading,
  className,
}: {
  heading: ReactNode;
  className: string;
}) {
  if (!isValidElement(heading))
    return (
      <h1 data-part="title" className={className}>
        {heading}
      </h1>
    );
  const {
    level: _level,
    className: _className,
    children,
    ...attributes
  } = (heading as ReactElement<Record<string, unknown>>).props;
  return (
    <h1 {...attributes} data-part="title" className={className}>
      {children as ReactNode}
    </h1>
  );
}

export function DocumentHero({
  position,
  variant,
  align,
  tone,
  eyebrow,
  title,
  heading,
  headingAnchor,
  subtitle,
  dek,
  byline,
  avatar,
  links,
  picture,
  background,
  strip,
  decoration,
  rootRef,
  style,
}: DocumentHeroProps) {
  const dark = tone === "dark" || tone === "teal";
  const main = position === "main";
  const titled = main && heading;
  // DG-375 (RS-33 contract 3 §1): a main hero's title is the page's one `h1`; while it is drawn
  // the top bar names the document without a heading of its own (`page-title-store.ts`).
  const drawsTitle = main && Boolean(titled || title);
  useEffect(() => (drawsTitle ? claimPageTitle() : undefined), [drawsTitle]);
  if (main && variant === "masthead")
    return (
      <header
        ref={rootRef}
        style={style}
        data-slot="atlas-web-hero"
        data-position="main"
        data-variant="masthead"
        className="atlas-web-hero text-foreground"
      >
        {decoration ? (
          <div data-part="decoration" aria-hidden="true">
            {decoration}
          </div>
        ) : null}
        <div data-part="text" className="flex min-w-0 flex-col gap-3">
          {eyebrow ? (
            <p
              data-part="eyebrow"
              className="text-eyebrow uppercase tracking-wide text-primary-text"
            >
              {eyebrow}
            </p>
          ) : null}
          {titled ? (
            headingAnchor ? (
              <div
                data-slot="web-title-heading"
                data-web-block={headingAnchor.block}
                data-offset={headingAnchor.offset}
                className="relative flex min-w-0 flex-col"
              >
                <TitleHeading heading={heading} className="text-balance" />
                {headingAnchor.action}
              </div>
            ) : (
              <TitleHeading heading={heading} className="text-balance" />
            )
          ) : title ? (
            <h1 data-part="title" className="text-balance">
              {title}
            </h1>
          ) : null}
          {subtitle ? (
            <p data-part="subtitle" className="text-muted-foreground">
              {subtitle}
            </p>
          ) : null}
          {strip}
          {/* DG-379: what changed since the reader's previous view, when anything did. */}
          <SinceVisitNotice />
        </div>
        {/* The masthead's picture is its own checked frame (`MastheadPicture`). */}
        {picture}
      </header>
    );
  return (
    <section
      data-slot="atlas-web-hero"
      data-position={position}
      data-variant={variant}
      data-align={align}
      data-tone={tone ?? undefined}
      aria-label={title || undefined}
      {...(tone
        ? {
            ...schemeAttributes(dark ? "dark" : "light"),
            style: { "--atlas-band-fill": HERO_FILLS[tone] } as CSSProperties,
          }
        : {})}
      className="atlas-web-hero text-foreground"
    >
      {background}
      <div data-part="text" className="flex min-w-0 flex-col gap-3">
        {eyebrow ? (
          <p
            data-part="eyebrow"
            className="text-eyebrow uppercase tracking-wide text-primary-text"
          >
            {eyebrow}
          </p>
        ) : null}
        {titled ? (
          <TitleHeading
            heading={heading}
            className="text-display text-balance"
          />
        ) : title && main ? (
          <h1 data-part="title" className="text-display text-balance">
            {title}
          </h1>
        ) : title ? (
          <p data-part="title" className="text-display text-balance">
            {title}
          </p>
        ) : null}
        {heading && !titled ? <div data-part="heading">{heading}</div> : null}
        {subtitle ? (
          <p data-part="subtitle" className="text-title text-muted-foreground">
            {subtitle}
          </p>
        ) : null}
        {dek ? (
          <div
            data-part="dek"
            className="atlas-web-hero__dek text-muted-foreground"
          >
            {dek}
          </div>
        ) : null}
        {byline?.length ? (
          <p
            data-part="byline"
            className="flex flex-wrap items-center gap-x-2 text-caption text-muted-foreground"
          >
            {avatar ? (
              <PersonButton
                person={avatar}
                place="owner"
                line={MASTHEAD_LABELS.owner}
              />
            ) : null}
            {byline.map((item, i) => (
              <span key={i}>
                {i > 0 ? (
                  <span aria-hidden="true" className="me-2">
                    ·
                  </span>
                ) : null}
                {item}
              </span>
            ))}
          </p>
        ) : null}
        {links?.length ? (
          <ul data-part="links" className="flex flex-wrap gap-x-4 gap-y-1">
            {links.map((link, i) => (
              <li key={i} className="text-body">
                {link.safe ? (
                  <SurfaceLink href={link.url}>{link.label}</SurfaceLink>
                ) : (
                  <span>{link.label}</span>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {picture ? <div data-part="picture">{picture}</div> : null}
    </section>
  );
}
