/**
 * DG-142 step 5: the boundary of an included passage, "line on hover" (owner decision
 * 2026-10-16). The included text reads as the document's own: no frame, border or card around
 * it. On pointer hover and on keyboard focus of the passage (the passage is focusable, named
 * "Included text from <title>" and described by the card's owner and status lines) a thin line
 * appears in its start margin and the provenance card appears above its end edge: the source's
 * title, its owner, "Publication <n>" or "Draft" (the withdrawn wording for a withdrawn part) and
 * "Open", the hosted route to the source.
 *
 * Both are the passage's direct children, hidden (`visibility: hidden`, so neither is read out nor
 * reachable by Tab) until the passage is hovered, holds keyboard focus itself (`:focus-visible`)
 * or holds it inside (Tab to "Open" or to a link in the text). A mouse click that focuses the
 * passage does not keep them shown once the pointer leaves. Only the innermost such passage shows
 * its line and card: an outer passage stays quiet while a passage nested in it is hovered or
 * holds keyboard focus. In forced-colours mode the line is drawn in the system Highlight colour
 * and the focused passage keeps the system outline.
 *
 * Escape closes the card of the innermost passage holding focus or the pointer (focus inside the
 * card returns to the passage), unless something inside already handled that Escape; the card
 * comes back when the pointer enters the passage again, or once pointer and focus have both
 * left. Neither the line nor the card is printed. The card is the shared library's `Card`,
 * unchanged: its `HoverCard` opens a portal that Tab cannot reach, so the reveal is the passage's
 * own CSS.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Card, ProseLink, Text } from "@elabs-ai/components-ui";
import { embedDataProps, type EmbedEntry } from "../document-embeds";
import { figureHref } from "./diagram-figure";
import { DOCUMENT_EMBED_LABELS } from "./embed-placeholder";

export const INCLUDE_PROVENANCE_LABELS = {
  passage: (title: string) => `Included text from ${title}`,
  owner: (name: string) => `Owner: ${name}`,
  publication: (n: number) => `Publication ${n}`,
  draft: "Draft",
  withdrawn: DOCUMENT_EMBED_LABELS.withdrawn,
  open: "Open",
} as const;

const P = INCLUDE_PROVENANCE_LABELS;

/** The card's status line: the publication number, "Draft", and the withdrawn wording. */
export function provenanceStatus(entry: EmbedEntry): string[] {
  const out: string[] = [];
  const number = entry.target?.publicationNumber;
  if (number !== undefined) out.push(P.publication(number));
  if (entry.state === "draft") out.push(P.draft);
  if (entry.state === "withdrawn") out.push(P.withdrawn);
  return out;
}

/** Whether the card has owner or status lines, the passage's description. */
function described(entry: EmbedEntry): boolean {
  return Boolean(entry.target?.owner) || provenanceStatus(entry).length > 0;
}

/** The provenance card's content: title, owner, status and the way to the source. */
export function IncludeProvenance({
  entry,
  id,
}: {
  entry: EmbedEntry;
  /**
   * The id of the owner and status lines, which the passage's description points at (the title
   * is already in its name, and in the Open link's).
   */
  id?: string;
}) {
  const title = entry.target?.title ?? "";
  const owner = entry.target?.owner;
  const status = provenanceStatus(entry);
  const href = figureHref(entry);
  return (
    <Card
      data-slot="include-provenance"
      className="flex w-64 max-w-full flex-col gap-1 p-3"
    >
      <Text className="font-medium break-words">{title}</Text>
      {described(entry) ? (
        <div id={id} className="flex flex-col gap-1">
          {owner ? (
            <Text className="text-caption break-words text-muted-foreground">
              {P.owner(owner)}
            </Text>
          ) : null}
          {status.map((line) => (
            <Text key={line} className="text-caption text-muted-foreground">
              {line}
            </Text>
          ))}
        </div>
      ) : null}
      {/* DG-283: a plain link, not the link layer's: this card already is the source's card,
          and a hash route opens its Atlas tab in this window. */}
      {href ? (
        <ProseLink href={href} className="self-start">
          {P.open}
          <span className="sr-only">{` ${title}`}</span>
        </ProseLink>
      ) : null}
    </Card>
  );
}

/**
 * The passage's reveal: its direct children marked `data-include-reveal` are shown while it is
 * hovered, keyboard-focused or holds keyboard focus inside, and no passage nested in it is
 * hovered, keyboard-focused or holds keyboard focus (`:has()` may not nest, so the last is
 * `[data-slot=document-include] :focus-visible`). Direct children only, so an outer passage
 * never reveals an inner one's. `:focus-within` with nothing focused covers the hand-off as Tab
 * moves from the passage to "Open": the browser checks the link is focusable after the passage
 * has lost focus and before the link has it, and a hidden link would send focus to the page.
 */
const REVEAL =
  "[&:is(:hover,:focus-visible,:has(:focus-visible),:focus-within:not(:focus,:has(:focus))):not(:has([data-slot=document-include]:is(:hover,:focus-visible),[data-slot=document-include]_:focus-visible))>[data-include-reveal]]:visible";

const PASSAGE = '[data-slot="document-include"]';

/**
 * Whether an Escape closes this passage's card: not when something inside already handled it,
 * and only on the innermost passage holding focus (`active`) or the pointer.
 */
export function escapeCloses(
  event: { key: string; defaultPrevented: boolean },
  passage: Element,
  active: Element | null,
): boolean {
  if (event.key !== "Escape" || event.defaultPrevented) return false;
  if (active?.closest(PASSAGE) === passage) return true;
  return (
    passage.matches(":hover") && !passage.querySelector(`${PASSAGE}:hover`)
  );
}

/**
 * The passage is the include's drawn group: it names its directive and offset (`embedDataProps`)
 * as the placeholder it replaces does, so the Web section menu, Contents and the reading anchor
 * find an included chapter inside it once its text is drawn.
 */
export function IncludedPassage({
  entry,
  ref,
  newPage = false,
  children,
}: {
  entry: EmbedEntry;
  /** The passage's element, which the part reader observes. */
  ref?: Ref<HTMLDivElement>;
  /** DG-185: it opens a new page on paper (`markPageStarts`): a whole document unless `newpage`
   * says otherwise. */
  newPage?: boolean;
  children?: ReactNode;
}) {
  const own = useRef<HTMLDivElement | null>(null);
  const card = useRef<HTMLDivElement | null>(null);
  const linesId = useId();
  const [dismissed, setDismissed] = useState(false);
  const setRef = (element: HTMLDivElement | null) => {
    own.current = element;
    if (typeof ref === "function") ref(element);
    else if (ref) ref.current = element;
  };
  useEffect(() => {
    if (dismissed) return;
    const onKey = (event: KeyboardEvent) => {
      const element = own.current;
      const active = document.activeElement;
      if (!element || !escapeCloses(event, element, active)) return;
      setDismissed(true);
      // Focus inside the card returns to the passage, so it is never left on a hidden link.
      if (active instanceof HTMLElement && card.current?.contains(active))
        element.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [dismissed]);
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    if (
      !element.contains(event.relatedTarget as Node | null) &&
      !element.matches(":hover")
    )
      setDismissed(false);
  };
  const onPointerLeave = () => {
    if (!own.current?.contains(document.activeElement)) setDismissed(false);
  };
  const title = entry.target?.title ?? "";
  return (
    <div
      ref={setRef}
      role="group"
      tabIndex={0}
      aria-label={P.passage(title)}
      aria-describedby={described(entry) ? linesId : undefined}
      data-slot="document-include"
      data-state={entry.state}
      {...embedDataProps(entry)}
      data-include-new-page={newPage ? "" : undefined}
      className={`relative min-w-0 outline-hidden ${REVEAL}`}
      onBlur={onBlur}
      onPointerEnter={() => setDismissed(false)}
      onPointerLeave={onPointerLeave}
    >
      <span
        aria-hidden="true"
        data-include-reveal=""
        data-slot="include-line"
        className="pointer-events-none invisible absolute inset-y-0 -start-2 w-0.5 rounded-full bg-ring forced-colors:bg-[Highlight] print:hidden"
      />
      <div
        ref={card}
        data-include-reveal=""
        hidden={dismissed}
        className="invisible absolute end-0 bottom-full z-50 pb-1 print:hidden"
      >
        <IncludeProvenance entry={entry} id={linesId} />
      </div>
      {children}
    </div>
  );
}
