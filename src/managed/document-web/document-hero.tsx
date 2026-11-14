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
 * A background picture fills the hero under its tone. The title of a main hero is not a heading
 * (the outline and the heading ids never see it) unless the body's first heading repeats it: then
 * that heading is drawn as the title, once. A sub hero's title is its section's heading, drawn in
 * place. The byline puts the author's face before their name when the author is a person.
 */
import type { CSSProperties, ReactNode } from "react";
import { SurfaceLink } from "../../interaction/surface-link";
import {
  BAND_FILL_DARK,
  BAND_FILL_LIGHT,
  BAND_FILL_TEAL,
} from "../blocks/whitepaper-blocks";
import { PersonAvatar } from "../person-avatar";
import { schemeAttributes } from "../../themes/app-theme";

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
  subtitle?: string;
  /** The lead paragraphs: the hero's own, then an opening band's lead (P3). */
  dek?: ReactNode;
  byline?: readonly string[];
  avatar?: HeroAvatar;
  links?: readonly { label: string; url: string; safe: boolean }[];
  picture?: ReactNode;
  /** The fill picture's layer (`atlasBackground`, its own `[data-part=background]`). */
  background?: ReactNode;
}

export const HERO_FILLS: Record<HeroTone, string> = {
  light: BAND_FILL_LIGHT,
  dark: BAND_FILL_DARK,
  teal: BAND_FILL_TEAL,
};

export function DocumentHero({
  position,
  variant,
  align,
  tone,
  eyebrow,
  title,
  heading,
  subtitle,
  dek,
  byline,
  avatar,
  links,
  picture,
  background,
}: DocumentHeroProps) {
  const dark = tone === "dark" || tone === "teal";
  const titled = position === "main" && heading;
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
          <div data-part="title" className="text-display text-balance">
            {heading}
          </div>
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
              <PersonAvatar subjectId={avatar.subjectId} name={avatar.name} />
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
