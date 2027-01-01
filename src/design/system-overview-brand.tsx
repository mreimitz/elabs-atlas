/**
 * DG-604: the brand parts of a design system's overview (RS-50 after-overview.jpg): the hero drawn
 * in the system's own colours, the Type block, and the icons of the local navigation.
 */
import { Card, Heading } from "@elabs-ai/components-ui";
import {
  Activity,
  History,
  House,
  ImageIcon,
  Shapes,
  SwatchBook,
  Type,
  type LucideIcon,
} from "lucide-react";
import { kindIcon } from "../managed/asset-kinds";
import type { DesignPage } from "../routes/use-hash";
import { OwnerFaces } from "./design-home";
import {
  familyStack,
  heroColours,
  typeCaption,
  type ColoursPart,
  type TypePart,
} from "./system-colours-type-model";

/**
 * The icon of each local navigation entry, keyed by page id. Slides, documents and diagrams take
 * the app's own kind icons (`src/managed/asset-kinds.ts`), so a kind looks the same everywhere.
 */
export const SYSTEM_PAGE_ICONS: Readonly<
  Record<"overview" | DesignPage, LucideIcon>
> = {
  overview: House,
  colours: SwatchBook,
  type: Type,
  logos: ImageIcon,
  artwork: Shapes,
  slides: kindIcon("story"),
  documents: kindIcon("doc"),
  diagrams: kindIcon("diagram"),
  usage: Activity,
  versions: History,
};

/** One navigation entry's icon, sized for the local navigation. */
export function SystemPageIcon({ page }: { page: "overview" | DesignPage }) {
  const Icon = SYSTEM_PAGE_ICONS[page];
  return (
    <Icon
      aria-hidden="true"
      className="size-4 shrink-0 text-muted-foreground"
      data-system-page-icon={page}
    />
  );
}

export interface SystemHeroProps {
  label: string;
  description: string | null;
  owners: readonly { id: string; name: string }[];
  /** "3 owners", or null when nobody is named. */
  ownersLabel: string | null;
  /** "Version 1.4 · 17 Dec", or null: facts only, the published state is the bar's chip. */
  published: string | null;
  /** "Used by 142 assets". */
  usage: string | null;
  /** The system's Colours part; the hero takes its brand ground, ink and accents from it. */
  colours: ColoursPart;
}

/**
 * The hero: title, description, owners with avatars, published version and date, and usage, on
 * the system's brand ground. A system whose ink fails on its own ground draws on the app's quiet
 * surface instead (`heroColours`).
 */
export function SystemHero({
  label,
  description,
  owners,
  ownersLabel,
  published,
  usage,
  colours,
}: SystemHeroProps) {
  const brand = heroColours(colours);
  return (
    <section
      className={
        brand
          ? "relative flex flex-col gap-3 overflow-hidden rounded-lg p-6 md:p-8"
          : "relative flex flex-col gap-3 overflow-hidden rounded-lg bg-muted p-6 md:p-8"
      }
      style={
        brand ? { backgroundColor: brand.ground, color: brand.ink } : undefined
      }
      data-system-hero=""
      data-hero-brand={brand ? "" : undefined}
    >
      {brand?.highlight || brand?.second ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 end-0 hidden w-72 md:block"
        >
          {brand.second ? (
            <span
              className="absolute -end-16 -top-10 size-80 rounded-full border-8"
              style={{ borderColor: brand.second }}
            />
          ) : null}
          {brand.highlight ? (
            <span
              className="absolute end-8 top-1/2 size-28 -translate-y-1/2 rounded-full"
              style={{ backgroundColor: brand.highlight }}
            />
          ) : null}
        </span>
      ) : null}
      <div className="relative flex items-center gap-3 md:max-w-[70%]">
        {brand?.accent ? (
          <span
            aria-hidden="true"
            className="size-5 shrink-0 rounded-full"
            style={{ backgroundColor: brand.accent }}
          />
        ) : null}
        {/* text-current: Heading keeps text-foreground beside a size class, which would draw
            near-black on the brand ground; the title takes the hero's ink instead. */}
        <Heading level={1} className="text-display text-current">
          {label}
        </Heading>
      </div>
      {description ? (
        <p
          className={
            brand
              ? "relative max-w-prose text-body opacity-85"
              : "relative max-w-prose text-body text-muted-foreground"
          }
        >
          {description}
        </p>
      ) : null}
      <div
        className={
          brand
            ? "relative flex flex-wrap items-center gap-x-3 gap-y-1 text-caption opacity-85 [&_.text-muted-foreground]:text-current"
            : "relative flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground"
        }
      >
        <OwnerFaces owners={owners} label={ownersLabel} cards />
        {published ? (
          <>
            {owners.length > 0 ? <span aria-hidden="true">·</span> : null}
            <span>{published}</span>
          </>
        ) : null}
        {usage ? (
          <>
            <span aria-hidden="true">·</span>
            <span data-hero-usage="">{usage}</span>
          </>
        ) : null}
      </div>
    </section>
  );
}

export interface SystemTypeBlockProps {
  type: TypePart;
  /** The Type page (`#m/design/<id>/type`). */
  href: string;
}

/** The overview's Type block: a heading and a text sample in the system's families. */
export function SystemTypeBlock({ type, href }: SystemTypeBlockProps) {
  const heading = type.families.find((f) => f.role === "heading") ?? null;
  const body = type.families.find((f) => f.role === "body") ?? heading;
  const caption = typeCaption(type);
  return (
    <Card className="gap-3 p-4" data-block="Type">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-subtitle">Type</h2>
        <a href={href} className="focus-ring rounded-sm text-caption underline">
          Type scale
        </a>
      </div>
      {heading || body ? (
        <>
          <p
            className="text-title"
            style={{
              fontFamily: familyStack(heading?.family ?? null),
              fontWeight: 600,
            }}
            data-type-sample="heading"
          >
            What changed this quarter
          </p>
          <p
            className="text-body text-muted-foreground"
            style={{ fontFamily: familyStack(body?.family ?? null) }}
            data-type-sample="body"
          >
            Every release goes through review before it reaches readers.
          </p>
          {caption ? (
            <p className="text-caption text-muted-foreground">{caption}</p>
          ) : null}
        </>
      ) : (
        <p className="text-caption text-muted-foreground">
          No fonts are set. Atlas draws with its standard type.
        </p>
      )}
    </Card>
  );
}
