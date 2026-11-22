/**
 * DG-378 (RS-33 contract 4 section 5, contract 2 section 4): what the Web reader's end of the
 * document and its reader affordances draw: the notes (a reference's popover, a note's copy in the
 * lane, the list with its label), the assets the page is built from, the folder's previous and
 * next, the colophon and a heading's section link. The tree is arranged by `web-end-matter.ts`;
 * what the page knows (`WebEndMatter`) comes from `useWebEndMatter` (`web-end-data.ts`). A part
 * with nothing to say draws nothing (its wrapper is empty, `web-end-matter.css`).
 */
import { focusHeading, headingOfBlock } from "./focus-heading";
import {
  createContext,
  useContext,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  Button,
  Popover,
  PopoverAnchor,
  PopoverContent,
  ProseLink,
  useCopyToClipboard,
} from "@elabs-ai/components-ui";
import { Check, Link2 } from "lucide-react";
import {
  FOOTNOTE_LABELS,
  footnoteId,
  footnoteRefId,
} from "../document-footnotes-extension";
import { refDigest } from "./figure-size-memory";
import { useRememberedBox } from "./remembered-box";

export const WEB_END_LABELS = {
  notes: "Notes",
  assets: "Built from live assets",
  neighbours: "In this folder",
  previous: (folder: string) => `Previous in ${folder}`,
  next: (folder: string) => `Next in ${folder}`,
  copyLink: (title: string) => `Copy link to section ${title}`,
  copied: (title: string) => `Link to section ${title} copied`,
} as const;

/** One row of the assets list: an embed the page resolves. */
export interface WebEndAsset {
  key: string;
  title: string;
  /** Its kind, then its publication and its state ("Diagram", "Publication 3", "Published"). */
  facts: string[];
}

export interface WebEndNeighbour {
  title: string;
  href: string;
}

/**
 * What the page knows for its end matter; `null` parts draw nothing, `undefined` parts are not
 * known yet (their answer is on its way) and hold the place they were last drawn in.
 */
export interface WebEndMatter {
  /** The page's document path: the key its end parts' heights are remembered under. */
  place?: string | null;
  assets: readonly WebEndAsset[] | null | undefined;
  neighbours:
    | {
        folder: string;
        previous: WebEndNeighbour | null;
        next: WebEndNeighbour | null;
      }
    | null
    | undefined;
  colophon: string | null | undefined;
  /** The address of the page at a heading (`#m/doc/…&section=<id>`), or null off a page. */
  sectionHref: ((id: string) => string) | null;
}

export const WebEndMatterContext = createContext<WebEndMatter | null>(null);

/** The memory key of an end part's box on a page; null without a page (nothing is held). */
export function endPartSizeKey(
  place: string | null | undefined,
  part: string,
): string | null {
  return place ? `end-${part}|d:${refDigest(place)}` : null;
}

/**
 * The end part a block draws (`atlasWebEnd`). RS-33 contract 2 section 3 ("on a second visit the
 * scroll height does not change after first paint"): a part drawn before keeps, while what it says
 * is not known yet, the height it was last drawn at (`useRememberedBox`, under `endPartSizeKey`),
 * as the masthead does; once known it draws and its box is remembered. A part not drawn before
 * holds nothing and takes no space (`web-end-matter.css`).
 */
export function WebEnd({ part }: { part: string }) {
  const end = useContext(WebEndMatterContext);
  const ref = useRef<HTMLDivElement>(null);
  const known = end ? end[part as "assets" | "neighbours" | "colophon"] : null;
  const pending =
    Boolean(end?.place) &&
    (part === "assets" || part === "neighbours" || part === "colophon") &&
    known === undefined;
  const content = pending ? null : endPart(part, end);
  const held = useRememberedBox(
    ref,
    content !== null || pending ? endPartSizeKey(end?.place, part) : null,
    pending,
  );
  if (pending)
    return (
      <div
        ref={ref}
        aria-hidden="true"
        data-web-end-held={held === null ? "" : "held"}
        style={held === null ? undefined : { minHeight: `${held}px` }}
      />
    );
  if (content === null) return null;
  return (
    <div ref={ref} data-web-end-box="">
      {content}
    </div>
  );
}

function endPart(part: string, end: WebEndMatter | null): ReactNode {
  if (part === "assets") {
    const assets = end?.assets;
    if (!assets?.length) return null;
    return (
      <section
        aria-labelledby="atlas-web-end-assets"
        data-slot="atlas-web-assets"
      >
        <p id="atlas-web-end-assets" data-slot="atlas-web-end-label">
          {WEB_END_LABELS.assets}
        </p>
        <ul>
          {assets.map((asset) => (
            <li key={asset.key} data-slot="atlas-web-asset">
              <span data-field="title">{asset.title}</span>
              <span data-field="facts">{asset.facts.join(" · ")}</span>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  if (part === "neighbours") {
    const neighbours = end?.neighbours;
    if (!neighbours || (!neighbours.previous && !neighbours.next)) return null;
    const link = (
      which: "previous" | "next",
      to: WebEndNeighbour | null,
    ): ReactNode =>
      to ? (
        <a href={to.href} data-slot="atlas-web-neighbour" data-rel={which}>
          <span data-field="label">
            {WEB_END_LABELS[which](neighbours.folder)}
          </span>
          <span data-field="title">{to.title}</span>
        </a>
      ) : (
        <span aria-hidden="true" />
      );
    return (
      <nav
        aria-label={WEB_END_LABELS.neighbours}
        data-slot="atlas-web-neighbours"
      >
        {link("previous", neighbours.previous)}
        {link("next", neighbours.next)}
      </nav>
    );
  }
  if (part === "colophon") {
    if (!end?.colophon) return null;
    return <p data-slot="atlas-web-colophon">{end.colophon}</p>;
  }
  return null;
}

/**
 * The footnotes list as the Web view draws it, the same list and slot as the Pages view's
 * (`document-footnotes-extension.tsx`); a page's (`endNotes`) opens its end matter with a label.
 */
export function WebNotes({
  end,
  children,
}: {
  end: boolean;
  children: ReactNode;
}) {
  return (
    <section
      data-slot="document-footnotes"
      data-web-notes={end ? "" : undefined}
      aria-label={FOOTNOTE_LABELS.list}
      className="text-caption text-muted-foreground"
    >
      {end ? (
        <p data-slot="atlas-web-end-label" aria-hidden="true">
          {WEB_END_LABELS.notes}
        </p>
      ) : null}
      <ol className="m-0 flex list-decimal flex-col gap-2 ps-6">{children}</ol>
    </section>
  );
}

/** The copy of a note that stands in the lane (`data-footnote-copy`, `web-end-matter.css`). */
export function WebFootnoteCopy({ children }: { children: ReactNode }) {
  return (
    <ol
      data-slot="atlas-web-footnote-copy"
      className="m-0 flex list-decimal flex-col gap-2 ps-6 text-caption text-muted-foreground"
    >
      {children}
    </ol>
  );
}

export function WebFootnoteCopyItem({
  number,
  scope,
  children,
}: {
  number: number;
  scope: string;
  children: ReactNode;
}) {
  return (
    <li
      value={number}
      data-footnote-copy={`${scope}-${number}`}
      className="[&_p]:m-0 [&_p]:text-caption [&_p]:leading-normal"
    >
      {children}
    </li>
  );
}

/** Whether note `n`'s copy is drawn (the frame has a lane and its group stands in it). */
function copyShown(from: Element, scope: string, n: number): boolean {
  const prose = from.closest('[data-slot="documentation-prose"]');
  const copy = prose?.querySelector(`[data-footnote-copy="${scope}-${n}"]`);
  return Boolean(copy && copy.getClientRects().length > 0);
}

/**
 * A reference to a note in the Web view: where the note stands in the lane, the link goes to the
 * list as before (the note is beside it); without one it opens the note in a popover, which
 * gives the focus back to the reference when it closes.
 */
export function WebFootnoteRef({
  number,
  occurrence,
  scope,
  children,
}: {
  number: number;
  occurrence: number;
  scope: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const link = useRef<HTMLAnchorElement>(null);
  const target = footnoteId(scope, number);
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    if (!copyShown(event.currentTarget, scope, number)) {
      setOpen(true);
      return;
    }
    const prose = event.currentTarget.closest(
      '[data-slot="documentation-prose"]',
    );
    const note = prose?.querySelector<HTMLElement>(`[id="${target}"]`);
    note?.scrollIntoView({ block: "nearest" });
    note?.focus({ preventScroll: true });
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <sup
          data-slot="document-footnote-ref"
          data-footnote-number={number}
          className="leading-none"
        >
          <ProseLink
            ref={link}
            id={footnoteRefId(scope, number, occurrence)}
            href={`#${target}`}
            aria-label={FOOTNOTE_LABELS.reference(number)}
            aria-haspopup="dialog"
            aria-expanded={open}
            className="no-underline hover:underline"
            onClick={onClick}
          >
            {number}
          </ProseLink>
        </sup>
      </PopoverAnchor>
      <PopoverContent
        data-slot="atlas-web-footnote-popover"
        aria-label={FOOTNOTE_LABELS.reference(number)}
        className="max-w-80 text-caption [&_p]:m-0"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          link.current?.focus();
        }}
      >
        <span data-field="number">{number}. </span>
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** A reference inside a copied note: its number only. */
export function WebFootnoteMark({ number }: { number: number }) {
  return <sup className="leading-none">{number}</sup>;
}

/**
 * A heading's section link (contract 4 section 5, the prototype's `.anchor`): shown on hover and
 * on focus beside the heading, outside its text; it copies the address of the page at the
 * section and says so.
 */
export function WebHeadingAnchor({ id, title }: { id: string; title: string }) {
  const end = useContext(WebEndMatterContext);
  const { copied, copy } = useCopyToClipboard();
  if (!end?.sectionHref) return null;
  const href = end.sectionHref(id);
  const label = copied
    ? WEB_END_LABELS.copied(title)
    : WEB_END_LABELS.copyLink(title);
  return (
    <>
      <Button
        asChild
        variant="ghost"
        size="icon-sm"
        data-web-heading-anchor=""
        data-copied={copied ? "" : undefined}
      >
        <a
          href={href}
          aria-label={label}
          title={label}
          onClick={(event) => {
            event.preventDefault();
            const { origin, pathname, search } = window.location;
            void copy(`${origin}${pathname}${search}${href}`);
            // DG-407: the link is the section's; focus follows to its heading.
            focusHeading(
              headingOfBlock(event.currentTarget.closest("[data-web-block]")),
            );
          }}
        >
          {copied ? <Check aria-hidden="true" /> : <Link2 aria-hidden="true" />}
        </a>
      </Button>
      {/* DG-407: focus leaves the link for the heading, so the confirmation is said here. */}
      <span role="status" data-web-heading-status="" className="sr-only">
        {copied ? label : ""}
      </span>
    </>
  );
}
