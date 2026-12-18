/**
 * DG-141 step 5: a document's print view: the branded cover, the contents and the body. One
 * shared layout for every document kind (owner decision 2 of 2026-10-16). The body is the reading
 * page's own renderer (`DocumentationMarkdown` with `bodyExtensionsOf`, as `LivePreview` draws
 * it: figures, stories, element and catalog cards, includes with provenance, restricted notes,
 * DG-140's guidance rule), on a surface (`FigureDisplayContext`) that reads everything at once,
 * draws figures light and, for a customer export, draws nothing internal: no `:::internal`
 * block, no `internal=true` embed (in the document and in every text it includes), and figures,
 * stories and element cards without internal elements (DG-138 `customerSource`). The view is
 * drawn for paper (`paper`): element cards leave out their links and buttons. For a customer the
 * caller hands it the filtered text (`customer-text.ts` `customerDocument`), and each included
 * text is filtered the same way as it is drawn; one that cannot be is drawn empty and handed to
 * `refuse`, so the print is refused.
 *
 * The contents (`PrintContents`) list the body's headings, those of included documents too, in
 * document order (`printHeadings` collects them from the drawn body); each entry's page number is
 * written after the paged layout (`paged-layout.ts`).
 *
 * DG-166: the view is drawn in a design (`designs/`, default plain): the root carries
 * `data-design="<id>"`, which scopes the design's CSS, the cover is the design's, and a design
 * without a contents page gets none.
 */
import { organizationName } from "../../pack/wording";
import { useMemo, type ReactElement } from "react";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { useDesignOverrides } from "../../catalog/design-overrides";
import { ContentArtworkContext } from "../../catalog/content-artwork";
import type { ContentArtwork } from "../../catalog/design-overrides";
import {
  DocumentationMarkdown,
  PrintHeadingIdentityContext,
} from "../../documentation/documentation-markdown";
import { FIGURE_LABELS } from "../figures/diagram-figure";
import { maskPartHeads } from "../bundle-parts-extension";
import type { AssetSource } from "../document-assets";
import type { DocumentReferences } from "../document-embeds";
import {
  FigureDisplayContext,
  type FigureDisplay,
} from "../figures/figure-display";
import { DiagramFrameDefaultContext } from "../figures/diagram-frame";
import { bodyExtensionsOf } from "../use-document-references";
import { customerPassage } from "./customer-text";
import { StoryPartPaperContext } from "../figures/story-part-paper";
import { PaperStoryPart } from "./paper-story-part";
import type { CoverFields, ExportAudience } from "./cover-fields";
import { PLAIN_DESIGN, PrintCover } from "./designs/plain";
import type { DocumentDesign } from "./designs/types";
import { IllustrationPrintContext } from "../../illustration/inline";
import { LIGHT_THEME, appThemes } from "../../themes/app-theme";
import {
  PrintContents,
  AuthoredContentsContext,
  type AuthoredContents,
  type PrintHeading,
} from "./contents";
import { contentThemeRoot } from "../../themes/content-root.mjs";
import { ContentThemeValues } from "../../themes/content-theme-context";
import { typefaceRootAttributes } from "../../design/theme-typefaces-client";

export const PRINT_LABELS = {
  contents: "Contents",
  organization: organizationName,
} as const;

export type { PrintHeading } from "./contents";

/**
 * The print view in its own React root, under the light theme paper is drawn in. Owner
 * report 2026-10-19: the Pages view stayed blank because a vendor's brand mark (a catalog
 * picture, an element card) reads the theme, and the print root had no theme to read.
 */
export function paperTree(
  view: ReactElement,
  surface: HTMLElement | null,
): ReactElement {
  return (
    <ThemeProvider
      themes={appThemes}
      defaultTheme={LIGHT_THEME}
      storageKey={null}
      attributeTarget={surface}
    >
      {view}
    </ThemeProvider>
  );
}

/** The plain design's cover (DG-141's one cover), drawn when no design is given. */
export { PrintCover };

export { PrintContents } from "./contents";

export interface PrintViewProps {
  /** The document's text as saved, front matter included. */
  text: string;
  references: DocumentReferences | null;
  images: AssetSource | null;
  cover: CoverFields;
  audience: ExportAudience;
  /** The contents entries (`printHeadings` of the drawn body); none: no contents page. */
  contents: readonly PrintHeading[];
  authoredContents?: AuthoredContents;
  /** Handed every read and draw the view starts (`print-settle.ts`). */
  track?: (work: Promise<unknown>) => void;
  /** For a customer: handed the error of an included text the export filter refuses. */
  refuse?: (error: unknown) => void;
  /** DG-166: the design the view is drawn in; absent: plain. */
  design?: DocumentDesign;
}

export function PrintView({
  text,
  references,
  images,
  cover,
  audience,
  contents,
  authoredContents = {},
  track,
  refuse,
  design = PLAIN_DESIGN,
}: PrintViewProps) {
  const Cover = design.Cover;
  const display = useMemo<FigureDisplay>(
    () => ({
      audience,
      eager: true,
      theme: "light",
      track,
      paper: true,
      ...(audience === "customer"
        ? {
            includedText: (cut) => {
              try {
                return customerPassage(cut.markdown, cut.embeds);
              } catch (error) {
                refuse?.(error);
                return { markdown: "", embeds: [] };
              }
            },
          }
        : {}),
    }),
    [audience, track, refuse],
  );
  // DG-178: an administrator's add or retire changes which decorations draw.
  const designVersion = useDesignOverrides().version;
  const extensions = useMemo(
    () => bodyExtensionsOf(text, references, { images }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- designVersion: designPieces() changed
    [text, references, images, designVersion],
  );
  // DG-146: a research bundle part's marker and front matter draw nothing (the same length).
  const drawn = useMemo(() => maskPartHeads(text), [text]);
  // DG-323: the print root carries its theme (paper is light in the Pages view and the PDF).
  const theme = contentThemeRoot("light", design.theme);
  // DG-569: the body's design pictures resolve through the design's own theme chain first.
  const artwork =
    design.theme && "artwork" in design.theme
      ? (design.theme.artwork as ContentArtwork)
      : null;
  return (
    <ContentArtworkContext.Provider value={artwork}>
      <PrintHeadingIdentityContext.Provider value={true}>
        <AuthoredContentsContext.Provider value={authoredContents}>
          <FigureDisplayContext.Provider value={display}>
            {/* DG-296: a story part prints the words the Markdown export writes (criterion 8). */}
            <StoryPartPaperContext.Provider value={PaperStoryPart}>
              <IllustrationPrintContext.Provider value={design.id}>
                {/* DG-467: the design's default frame for diagram embeds without their own. */}
                <DiagramFrameDefaultContext.Provider
                  value={design.diagramFrame ?? null}
                >
                  {/* DG-324 (H12): an embedded figure or drawing takes the document's theme; the root below
                      carries its properties, paper is light. */}
                  <ContentThemeValues theme={design.theme} scheme="light">
                    <div
                      data-slot="document-print"
                      data-audience={audience}
                      data-design={design.id}
                      data-design-name={design.name ?? design.id}
                      data-native-lists={design.nativeLists ? "" : undefined}
                      data-list-markers={
                        design.variables["--basic-unordered-list-markers"]
                      }
                      data-native-contents={
                        design.nativeContents ||
                        Object.keys(authoredContents).length > 0
                          ? ""
                          : undefined
                      }
                      data-atlas-theme={theme["data-atlas-theme"]}
                      {...typefaceRootAttributes(theme.style)}
                      style={theme.style}
                      // No background of its own: the page paints the paper (`print.css`), and the page
                      // artwork sits between the paper and the content (owner finding 2026-10-19: an opaque
                      // root hid every decoration except in the margins).
                      className="flex flex-col text-foreground"
                    >
                      <Cover
                        fields={cover}
                        placements={design.placements}
                        logo={design.logo}
                      />
                      {design.contents ? (
                        <PrintContents
                          entries={contents}
                          native={design.nativeContents}
                        />
                      ) : null}
                      <article
                        data-slot="document-print-body"
                        className="flex min-w-0 flex-col gap-4"
                      >
                        <DocumentationMarkdown
                          text={drawn}
                          extensions={extensions}
                          variant="document"
                        />
                      </article>
                    </div>
                  </ContentThemeValues>
                </DiagramFrameDefaultContext.Provider>
              </IllustrationPrintContext.Provider>
            </StoryPartPaperContext.Provider>
          </FigureDisplayContext.Provider>
        </AuthoredContentsContext.Provider>
      </PrintHeadingIdentityContext.Provider>
    </ContentArtworkContext.Provider>
  );
}

const HEADINGS = "h1, h2, h3, h4, h5, h6";
/** A card's or a figure's own title is no heading of the document; nor is a screen-reader one. */
const NOT_CONTENTS =
  '.sr-only, [data-card], figure, [data-slot="atlas-contents"]';

/**
 * A heading's words for its contents entry. A mark hidden from screen readers is drawing, not
 * words: an FAQ question's "Q" (DG-255, the pilot's contents read "QHow many data sources...").
 * Only a mark inside the heading counts: the print surface the body is drawn on is itself
 * hidden from screen readers (`printDocument`).
 */
function headingWords(heading: Element): string {
  let words = "";
  const walker = heading.ownerDocument.createTreeWalker(heading, 4);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const hidden = node.parentElement?.closest('[aria-hidden="true"]');
    if (!hidden || !heading.contains(hidden)) words += node.textContent ?? "";
  }
  return words.replace(/\s+/g, " ").trim();
}

/**
 * The headings of the drawn body in document order (an include's headings among them). Each is
 * marked `data-print-heading` with its contents entry's id: its own id when it has one no earlier
 * heading took, else `print-h-<n>`. `anchorHeadings` makes the mark the id of the copy that is
 * laid out (React keeps the drawn heading's own id). Left out: a card's or figure's title, a
 * heading only for screen readers, and one with no text.
 */
export function printHeadings(body: ParentNode): PrintHeading[] {
  const found: PrintHeading[] = [];
  const taken = new Set<string>();
  const authored = new Set(
    Array.from(
      body.querySelectorAll<HTMLElement>("[data-document-heading]"),
    ).map((heading) => heading.dataset.documentHeading),
  );
  for (const heading of Array.from(
    body.querySelectorAll<HTMLElement>(HEADINGS),
  )) {
    if (heading.closest(NOT_CONTENTS)) continue;
    const words = headingWords(heading);
    if (!words) continue;
    const sourceId = heading.dataset.documentHeading;
    const own = sourceId || heading.id;
    let id =
      own && !taken.has(own) && (sourceId || !own.startsWith("print-h-"))
        ? own
        : "";
    if (!id) {
      let number = found.length + 1;
      do {
        id = `print-h-${number++}`;
      } while (taken.has(id) || authored.has(id));
    }
    taken.add(id);
    heading.setAttribute("data-print-heading", id);
    found.push({ id, level: Number(heading.tagName.slice(1)), text: words });
  }
  return found;
}

/** Gives every marked heading under `root` its contents entry's id (`printHeadings`). */
export function anchorHeadings(root: ParentNode): void {
  for (const heading of Array.from(
    root.querySelectorAll<HTMLElement>("[data-print-heading]"),
  ))
    heading.id = heading.getAttribute("data-print-heading") ?? heading.id;
}

/** The id an in-document link names; null for a malformed escape (`#%zz`), which names none. */
function anchorTarget(href: string): string | null {
  try {
    return decodeURIComponent(href.slice(1));
  } catch {
    return null;
  }
}

/**
 * Links on paper: a link to a place in the document (a contents entry) stays, as does a link out
 * of Atlas; a link into the Atlas app means nothing on paper, so an "Open in Atlas" link goes and
 * any other keeps its words without the link.
 */
export function paperLinks(root: ParentNode): void {
  const ids = new Set(
    Array.from(root.querySelectorAll<HTMLElement>("[id]")).map((el) => el.id),
  );
  for (const link of Array.from(
    root.querySelectorAll<HTMLAnchorElement>("a[href]"),
  )) {
    const href = link.getAttribute("href") ?? "";
    if (!href.startsWith("#")) continue;
    const target = anchorTarget(href);
    if (target !== null && ids.has(target)) continue;
    if ((link.textContent ?? "").trim() === FIGURE_LABELS.openInAtlas)
      link.remove();
    else link.replaceWith(...Array.from(link.childNodes));
  }
}

const PROSE = '[data-slot="documentation-prose"]';

/** Note `item`'s content as one inline run: its paragraphs unwrapped, its back links left out. */
function noteContent(item: Element, into: HTMLElement): void {
  for (const back of Array.from(
    item.querySelectorAll('[data-slot="document-footnote-back"]'),
  ))
    (back.parentElement?.tagName === "SPAN"
      ? back.parentElement
      : back
    ).remove();
  let first = true;
  for (const child of Array.from(item.childNodes)) {
    if (child.nodeType === 1 && (child as Element).tagName === "P") {
      if (!first) into.append(" ");
      first = false;
      into.append(...Array.from(child.childNodes));
    } else if (child.nodeType === 1 || (child.textContent ?? "").trim()) {
      first = false;
      into.append(child);
    }
  }
  // The text before a removed back link ends with its space.
  const last = into.lastChild;
  if (last?.nodeType === 3)
    last.textContent = (last.textContent ?? "").trimEnd();
}

/** A reference drawn again (a second reference to the same note): its number, not a link. */
function numberMark(owner: Document, number: string): HTMLElement {
  const mark = owner.createElement("sup");
  mark.dataset.slot = "document-footnote-again";
  mark.textContent = number;
  return mark;
}

/**
 * DG-169: footnotes on paper. Each text's end list of notes (`document-footnotes`, drawn by the
 * footnotes extension) is taken apart before the layout: the first reference to each note
 * becomes the note itself, `<span data-slot="document-footnote">`, which the print stylesheet
 * floats to the foot of the page (Paged.js `float: footnote`, which draws the number at the call
 * and before the note); a later reference to the same note becomes its number, and the list
 * goes. A note referred to only from inside another note follows that note (never nested in
 * it, its call in the body hidden), so Paged.js counts the notes in the extension's order and
 * prints the same numbers.
 */
/** A note referred to only from another note: its call in the body is not printed. */
const CHAINED = "atlas-footnote-chained";

export function placeFootnotes(root: ParentNode): void {
  for (const list of Array.from(
    root.querySelectorAll('[data-slot="document-footnotes"]'),
  )) {
    const prose = list.closest(PROSE);
    const owner = list.ownerDocument;
    const items = new Map<string, Element>();
    for (const item of Array.from(
      list.querySelectorAll('[data-slot="document-footnote-item"]'),
    ))
      if (item.closest(PROSE) === prose)
        items.set(item.getAttribute("data-footnote-number") ?? "", item);
    const placed = new Set<string>();
    const noteOf = (number: string, item: Element): HTMLElement => {
      const note = owner.createElement("span");
      note.dataset.slot = "document-footnote";
      note.dataset.footnoteNumber = number;
      noteContent(item, note);
      return note;
    };
    /** This text's references under `scope`, outside the list, in document order. */
    const refsIn = (scope: ParentNode): Element[] =>
      Array.from(
        scope.querySelectorAll('[data-slot="document-footnote-ref"]'),
      ).filter((ref) => ref.closest(PROSE) === prose && !list.contains(ref));
    /**
     * Each reference under `scope`: the first to a note becomes the note (in the body) or its
     * number with the note placed after `chain.tail` (inside a note); a repeated one its number.
     */
    const place = (scope: ParentNode, chain: { tail: Element } | null) => {
      for (const ref of refsIn(scope)) {
        const number = ref.getAttribute("data-footnote-number") ?? "";
        const item = items.get(number);
        if (!item || placed.has(number)) {
          ref.replaceWith(numberMark(owner, number));
          continue;
        }
        placed.add(number);
        const note = noteOf(number, item);
        if (chain) {
          ref.replaceWith(numberMark(owner, number));
          // Paged.js copies the class to the call it draws here, which the stylesheet hides:
          // the number already stands in the note that refers to this one.
          note.classList.add(CHAINED);
          chain.tail.after(note);
          chain.tail = note;
          place(note, chain);
        } else {
          ref.replaceWith(note);
          place(note, { tail: note });
        }
      }
    };
    place(prose ?? root, null);
    list.remove();
  }
}

/** The number of item `index` (0-based) of an ordered list starting at `start` (default 1). */
export function stepNumber(start: string | null, index: number): number {
  const first = Number.parseInt(start ?? "", 10);
  return (Number.isFinite(first) ? first : 1) + index;
}

/**
 * DG-166: writes each ordered-list item's number as `data-print-step`, before the layout, so a
 * design can draw it (the whitepaper's numbered circles) and an item keeps its number when the
 * layout splits the list over two pages.
 */
export function numberSteps(root: ParentNode): void {
  for (const list of Array.from(root.querySelectorAll("ol"))) {
    const items = Array.from(list.children).filter(
      (child) => child.tagName === "LI",
    );
    items.forEach((item, index) =>
      item.setAttribute(
        "data-print-step",
        String(stepNumber(list.getAttribute("start"), index)),
      ),
    );
  }
}
