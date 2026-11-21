/**
 * DG-373 (RS-33 contract 3 §2, decision D6): what the Web view's masthead draws beyond its title,
 * from the page: the trust strip and the picture check.
 *
 * The trust strip is one line that wraps, in this order: the owner (avatar and name), the
 * publication state with its number, the date of the latest revision, the reading time, the
 * references chip (`referencesChip`), then Copy link and Copy Markdown. The page hands its facts
 * and actions down (`useMastheadFacts`, through the layout extension); without them (a page that
 * has none) a field is left out, never invented. The reading time and the publication state are
 * always written: a document without a publication is a draft.
 *
 * A picture the masthead could draw is checked against `heroPicture` once its size is known: it
 * stays hidden until then, and is dropped when it is a sliver or too small for the wide track.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Button } from "@elabs-ai/components-ui";
import { Link2, Copy } from "lucide-react";
import { coverFields } from "../document-export/cover-fields";
import { PersonAvatar } from "../person-avatar";
import { heroPicture } from "./hero-picture";
import { readingMinutes } from "./reading-time";
import {
  referencesChip,
  type ChipEmbed,
  type ChipTone,
} from "./references-chip";

/** What the page tells its masthead. */
export interface MastheadFacts {
  /** The document's owner, as every reader sees them. */
  owner?: { id: string | null; name: string } | null;
  /** The shown publication's number; null or absent: the draft is shown. */
  publicationNumber?: number | null;
  /** When the shown text was made (ISO): the latest revision, or the shown publication. */
  updatedAt?: string | null;
  /** The document's resolved embeds, as the references answer gives them. */
  embeds?: readonly ChipEmbed[] | null;
  copyLink?: (() => void) | null;
  copyMarkdown?: (() => void) | null;
  /** The words the document's includes add (`useIncludedWords`); absent: none read yet. */
  includedWords?: number | null;
  /** Tests fix these; default: the browser's. */
  locale?: string;
  timeZone?: string;
}

export const MASTHEAD_LABELS = {
  published: "Published",
  draft: "Draft",
  version: (version: string) => `Version ${version}`,
  updated: (date: string) => `Updated ${date}`,
  minutes: (n: number) => `${n} min read`,
  copyLink: "Copy link",
  copyMarkdown: "Copy Markdown",
  strip: "About this document",
} as const;

const CHIP_BADGE: Record<ChipTone, "secondary" | "info" | "warning"> = {
  calm: "secondary",
  notice: "info",
  warning: "warning",
};

/** The publication state and its number, as the strip writes it (the cover's version rule). */
export function publicationLabel(
  frontMatter: Record<string, unknown> | null,
  publicationNumber: number | null | undefined,
): { state: "published" | "draft"; text: string } {
  const published =
    typeof publicationNumber === "number" &&
    Number.isInteger(publicationNumber) &&
    publicationNumber > 0;
  const fields = coverFields({
    frontMatter,
    name: "",
    publicationNumber: published ? publicationNumber : null,
    exportDate: new Date(0),
  });
  const versioned =
    published || (frontMatter?.version !== undefined && fields.version);
  const state = published ? "published" : "draft";
  const L = MASTHEAD_LABELS;
  const head = published ? L.published : L.draft;
  return {
    state,
    text: versioned ? `${head} · ${L.version(fields.version)}` : head,
  };
}

/**
 * The trust strip; `words` is the body's own word count (`bodyWords`). The reading time is
 * those words and the includes' (`facts.includedWords`) at `readingMinutes`' pace.
 */
export function TrustStrip({
  facts,
  frontMatter,
  words,
}: {
  facts: MastheadFacts | null | undefined;
  frontMatter: Record<string, unknown> | null;
  words: number;
}) {
  const L = MASTHEAD_LABELS;
  const minutes = readingMinutes(words + (facts?.includedWords ?? 0));
  const publication = publicationLabel(frontMatter, facts?.publicationNumber);
  const updated = facts?.updatedAt ? new Date(facts.updatedAt) : null;
  const date =
    updated && !Number.isNaN(updated.getTime())
      ? coverFields({
          frontMatter: null,
          name: "",
          exportDate: updated,
          locale: facts?.locale,
          timeZone: facts?.timeZone,
        }).date
      : null;
  const chip = facts?.embeds ? referencesChip(facts.embeds) : null;
  const owner = facts?.owner;
  return (
    <div
      data-part="strip"
      role="group"
      aria-label={L.strip}
      className="flex flex-wrap items-center text-muted-foreground"
    >
      {owner?.name ? (
        <span data-field="owner" className="inline-flex items-center gap-2">
          <PersonAvatar subjectId={owner.id} name={owner.name} />
          <span className="text-foreground">{owner.name}</span>
        </span>
      ) : null}
      <span data-field="publication">
        <Badge
          variant={publication.state === "published" ? "info" : "secondary"}
          data-state={publication.state}
        >
          {publication.text}
        </Badge>
      </span>
      {date ? <span data-field="updated">{L.updated(date)}</span> : null}
      <span data-field="reading">{L.minutes(minutes)}</span>
      {chip ? (
        <span data-field="references">
          <Badge variant={CHIP_BADGE[chip.tone]} data-tone={chip.tone}>
            {chip.text}
          </Badge>
        </span>
      ) : null}
      {facts?.copyLink || facts?.copyMarkdown ? (
        <span data-field="actions" className="inline-flex items-center gap-2">
          {facts.copyLink ? (
            <Button variant="outline" size="sm" onClick={facts.copyLink}>
              <Link2 aria-hidden="true" />
              {L.copyLink}
            </Button>
          ) : null}
          {facts.copyMarkdown ? (
            <Button variant="outline" size="sm" onClick={facts.copyMarkdown}>
              <Copy aria-hidden="true" />
              {L.copyMarkdown}
            </Button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/** Whether an image address is vector artwork. */
const isVector = (src: string) =>
  /^data:image\/svg\+xml/i.test(src) || /\.svg(?:[?#].*)?$/i.test(src);

/**
 * A picture the masthead may draw: hidden until its size is known, then drawn only when
 * `heroPicture` says so. A picture whose size cannot be read is not drawn.
 */
export function MastheadPicture({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement | null>(null);
  const [draw, setDraw] = useState<boolean | null>(null);
  useEffect(() => {
    const image = frame.current?.querySelector("img");
    const src = image?.currentSrc || image?.getAttribute("src") || "";
    if (!src) {
      setDraw(false);
      return;
    }
    let live = true;
    const probe = new Image();
    probe.onload = () => {
      if (!live) return;
      const { naturalWidth: width, naturalHeight: height } = probe;
      setDraw(
        width > 0 &&
          height > 0 &&
          heroPicture({ width, height, vector: isVector(src) }).draw,
      );
    };
    probe.onerror = () => {
      if (live) setDraw(false);
    };
    probe.src = src;
    return () => {
      live = false;
    };
  }, [children]);
  if (draw === false) return null;
  return (
    <div
      ref={frame}
      data-part="picture"
      data-state={draw ? "drawn" : "checking"}
    >
      {children}
    </div>
  );
}
