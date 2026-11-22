/**
 * DG-248 (RS-20 contract §4), DG-375 (RS-33 contract 3 §3, decision D3): the Web presentation's
 * section navigation, from the document's own headings (`deriveWebMenu`), so every document with
 * headings has it without anything new being written; one without chapters has none.
 *
 * On a reading pane of at least 1040 px it is the outline rail (`web-outline-rail.tsx`) in the
 * frame's rail column. Below that it is the Contents control in a 40 px bar that stays at the top
 * of the pane: the control, the heading being read (the document's title above the first
 * chapter) and the percent read; the control opens the whole tree as a sheet, the title first.
 * Which one shows is the pane's container query (`web-outline.css`); both read one position.
 * The bar's chapter row and its "More" overflow (`chaptersThatFit`, DG-248) are retired.
 *
 * The heading being read is the last listed heading above the reading line, 140 px under the top
 * of the pane (`OUTLINE_READING_LINE`). `[` and `]` go to the previous and next listed heading
 * from anywhere in the document (not while typing). A pick scrolls the heading to just under the
 * bar (the top of the pane beside the rail), holds it there while the content above it settles
 * (pictures and includes draw only as they come near), and moves focus to it, as the reading
 * view's contents panel does (`document-contents-panel.tsx`).
 *
 * An included document's chapters come from the part's own text, read once for the menu through
 * the figures' part reader (the include draws from the same memory).
 */
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  cn,
} from "@elabs-ai/components-ui";
import { SectionEditContext } from "../section-editing";
import {
  HEADING_GAP,
  READER_SCROLLS,
  SETTLE_MS,
  scrolledToEnd,
} from "../document-contents";
import {
  documentEmbeds,
  type DocumentReferences,
  type EmbedEntry,
} from "../document-embeds";
import { partKey, type FigurePart } from "../figures/figure-renderer";
import { peekPart, readPart } from "../figures/part-content";
import { bodyWords } from "./reading-time";
import { useIncludedWords } from "./include-words";
import {
  deriveWebMenu,
  plainWords,
  type MenuGroup,
  type MenuSection,
  type WebMenu,
} from "./web-menu";
import {
  OUTLINE_LABELS,
  OUTLINE_READING_LINE,
  figuresIn,
  isTyping,
  outlineOf,
  outlineState,
  railFoot,
  readProgress,
  readingStop,
  sameFigures,
  stepStop,
  stopsOf,
  type OutlineFigure,
  type Stop,
} from "./web-outline";
import { OutlineRail } from "./web-outline-rail";
import { ChangedDot, changedChapters, useSinceVisit } from "./since-visit";
import type { Archetype } from "./archetype";

/** The menu's strings, in one place (`conventions/i18n-strings`). */
export const WEB_MENU_LABELS = {
  nav: "Sections",
  contents: "Contents",
  open: "Open the contents",
  top: "Back to the top",
  editSection: OUTLINE_LABELS.editSection,
} as const;

const HEADINGS = "h1, h2, h3, h4, h5, h6";

/** Below this width (the Web grid's phone container, `web-grid.css`) the sheet's rows are touch rows. */
const COMPACT_WIDTH = 640;

/** DG-379: no chapter changed since the reader's previous view. */
const NO_DOTS: ReadonlySet<number> = new Set();

/** The included documents' texts the menu reads, by part (null: the part holds no text). */
function useIncludeTexts(
  parts: readonly FigurePart[],
): ReadonlyMap<string, string | null> {
  const keys = parts.map(partKey).join(" ");
  const latest = useRef(parts);
  latest.current = parts;
  const [texts, setTexts] = useState<ReadonlyMap<string, string | null>>(
    () => new Map(),
  );
  useEffect(() => {
    const controller = new AbortController();
    const found = (key: string, text: string | null) =>
      setTexts((last) => {
        if (last.get(key) === text) return last;
        const next = new Map(last);
        next.set(key, text);
        return next;
      });
    for (const part of latest.current) {
      const known = peekPart(part);
      if (known) {
        found(partKey(part), known.text);
        continue;
      }
      readPart(part, controller.signal).then(
        (content) => found(partKey(part), content.text),
        () => {},
      );
    }
    return () => controller.abort();
  }, [keys]);
  return texts;
}

/** The whole-document includes of the text the menu may read: resolved, with a part. */
function readableIncludes(
  text: string,
  references: DocumentReferences | null,
): EmbedEntry[] {
  return documentEmbeds(text, references).filter(
    (entry) =>
      entry.directive === "include" &&
      !entry.container &&
      entry.part !== undefined &&
      entry.written === undefined,
  );
}

/**
 * The menu of `text`, its includes' chapters filled in as their parts are read. `archetype`: the
 * Web view's (DG-377), whose dropped headings leave the menu; absent, none does.
 */
export function useWebMenu(
  text: string,
  references: DocumentReferences | null,
  name: string,
  archetype: Archetype | null = null,
): WebMenu {
  const includes = useMemo(
    () => readableIncludes(text, references),
    [text, references],
  );
  const parts = useMemo(() => includes.map((entry) => entry.part!), [includes]);
  const texts = useIncludeTexts(parts);
  return useMemo(
    () =>
      deriveWebMenu(
        text,
        ({ offset }) => {
          const entry = includes.find((include) => include.offset === offset);
          const read = entry ? texts.get(partKey(entry.part!)) : undefined;
          return entry && typeof read === "string"
            ? { title: entry.target?.title ?? "", text: read }
            : null;
        },
        name,
        archetype,
      ),
    [text, includes, texts, name, archetype],
  );
}

const sameWords = (element: Element, words: string) =>
  plainWords(element.textContent ?? "").toLowerCase() === words.toLowerCase();

/** Whether `element` is drawn by the shown text itself, not inside an include or a figure. */
const own = (element: Element, root: Element | null) =>
  (element.parentElement?.closest("[data-embed-offset]") ?? null) === root;

/** The include drawn for the directive at `offset` of the shown text. */
function includeAt(scroller: Element, offset: number): HTMLElement | null {
  return (
    Array.from(
      scroller.querySelectorAll<HTMLElement>(`[data-embed-offset="${offset}"]`),
    ).find((element) => own(element, null)) ?? null
  );
}

/**
 * The element a stop goes to: the heading the text starts at `offset` (its block, or the heading
 * of that name inside the block it stands in), an include's drawn group, or an included chapter's
 * heading inside it (the group until the include has drawn). An include named by its host heading
 * (M1, `host`) goes to that heading, which the page draws right above it.
 */
export function targetOf(
  scroller: Element,
  menu: WebMenu,
  stop: Stop,
): HTMLElement | null {
  const group = menu.groups[stop.group]!;
  // DG-377: an included document's heading listed under a host chapter, inside its include.
  const within =
    stop.section >= 0 ? (stop.entry as MenuSection).within : undefined;
  if (within !== undefined)
    return headingIn(
      includeAt(scroller, within),
      (stop.entry as MenuSection).words,
    );
  // A heading of the shown text listed under an included chapter.
  if (stop.section >= 0 && (stop.entry as MenuSection).own)
    return headingAt(scroller, stop.entry);
  if (group.include !== undefined) {
    if (group.host && stop.section < 0)
      return (
        headingAt(scroller, group.host) ?? includeAt(scroller, group.offset)
      );
    const passage = includeAt(scroller, group.offset);
    if (!passage || (stop.section < 0 && !group.inner)) return passage;
    // An included chapter (`inner`) is found by its words, as an included section is.
    return headingIn(
      passage,
      stop.section < 0
        ? (group.words ?? group.title)
        : (stop.entry as MenuSection).words,
    );
  }
  return headingAt(scroller, stop.entry);
}

/** The heading of `words` drawn by the include `passage` itself, else the passage. */
function headingIn(passage: HTMLElement | null, words: string) {
  if (!passage) return null;
  return (
    Array.from(passage.querySelectorAll<HTMLElement>(HEADINGS)).find(
      (heading) => own(heading, passage) && sameWords(heading, words),
    ) ?? passage
  );
}

/** The heading of the shown text an entry names: by its offset, then by its words in its block. */
function headingAt(
  scroller: Element,
  entry: MenuGroup | MenuSection,
): HTMLElement | null {
  const offset = entry.offset;
  let block: HTMLElement | null = null;
  let start = -1;
  for (const candidate of Array.from(
    scroller.querySelectorAll<HTMLElement>("[data-web-block][data-offset]"),
  )) {
    const at = Number(candidate.dataset.offset);
    if (at <= offset && at > start && own(candidate, null)) {
      block = candidate;
      start = at;
    }
  }
  if (!block) return null;
  const words = ("words" in entry ? entry.words : "") ?? "";
  const headings = Array.from(block.querySelectorAll<HTMLElement>(HEADINGS));
  return (
    (start === offset
      ? headings[0]
      : headings.find(
          (heading) => own(heading, null) && sameWords(heading, words),
        )) ?? block
  );
}

/** Where the reader is in the pane holding `anchor`, and how the navigation moves them. */
export interface ReaderPosition {
  stops: Stop[];
  /** The stop being read (-1: above the first chapter). */
  current: number;
  /** The share of the pane scrolled, 0 to 1. */
  progress: number;
  /** Goes to stop `index` (-1: the top of the document). */
  go: (index: number) => void;
  /** Brings `element` (a figure) to the reading position and focuses it. */
  show: (element: HTMLElement) => void;
  /** Whether a pick is holding the view (a closing menu then leaves focus where the pick put it). */
  picking: () => boolean;
}

const paneOf = (element: Element | null) =>
  element?.closest<HTMLElement>('[data-slot="markdown-preview"]') ?? null;

/**
 * The reading position of the pane holding `anchor`: the stop being read and the share scrolled,
 * on every scroll of the pane, and the picks. `bar` is the narrow bar, whose height (none while
 * the rail shows) a pick keeps clear. The reader's own scrolling ends a pick's hold.
 */
export function useReaderPosition(
  anchor: RefObject<HTMLElement | null>,
  menu: WebMenu,
  bar: RefObject<HTMLElement | null>,
): ReaderPosition {
  const stops = useMemo(() => stopsOf(menu), [menu]);
  const stopsRef = useRef(stops);
  stopsRef.current = stops;
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const [current, setCurrent] = useState(-1);
  const [progress, setProgress] = useState(0);
  const pinned = useRef<number | null>(null);
  const hold = useRef(0);

  const release = () => {
    pinned.current = null;
    if (hold.current) cancelAnimationFrame(hold.current);
    hold.current = 0;
  };

  useEffect(() => {
    const box = paneOf(anchor.current);
    if (!box) return;
    let frame = 0;
    const mark = () => {
      frame = 0;
      setProgress(readProgress(box));
      if (pinned.current !== null) return setCurrent(pinned.current);
      const line = box.getBoundingClientRect().top + OUTLINE_READING_LINE;
      const tops = stopsRef.current.map(
        (stop) =>
          targetOf(box, menuRef.current, stop)?.getBoundingClientRect().top ??
          Number.POSITIVE_INFINITY,
      );
      setCurrent(readingStop(tops, line, scrolledToEnd(box)));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(mark);
    };
    const reader = () => {
      if (pinned.current === null && hold.current === 0) return;
      release();
      schedule();
    };
    schedule();
    box.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    for (const type of READER_SCROLLS)
      box.addEventListener(type, reader, { capture: true, passive: true });
    return () => {
      box.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      for (const type of READER_SCROLLS)
        box.removeEventListener(type, reader, { capture: true });
      if (frame) cancelAnimationFrame(frame);
    };
  }, [stops, anchor]);

  useEffect(() => release, []);

  /** Scrolls `target` to just under the bar and holds it there while the content settles. */
  const bring = (box: HTMLElement, target: () => HTMLElement | null) => {
    const align = () => {
      const element = target();
      if (!element) return null;
      const delta =
        element.getBoundingClientRect().top -
        (box.getBoundingClientRect().top +
          (bar.current?.offsetHeight ?? 0) +
          HEADING_GAP);
      if (Math.abs(delta) > 1) box.scrollTo({ top: box.scrollTop + delta });
      return element;
    };
    const focus = (element: HTMLElement | null) => {
      if (!element || element === document.activeElement) return;
      if (!element.hasAttribute("tabindex"))
        element.setAttribute("tabindex", "-1");
      element.focus({ preventScroll: true });
    };
    focus(align());
    const until = performance.now() + SETTLE_MS;
    const step = () => {
      if (performance.now() > until) {
        hold.current = 0;
        return;
      }
      // An include draws as it comes near: its chapter's heading replaces the group's place.
      focus(align());
      hold.current = requestAnimationFrame(step);
    };
    hold.current = requestAnimationFrame(step);
  };

  const go = (index: number) => {
    const box = paneOf(anchor.current);
    if (!box) return;
    release();
    if (index < 0) {
      setCurrent(-1);
      box.scrollTo({ top: 0 });
      return;
    }
    pinned.current = index;
    setCurrent(index);
    bring(box, () => targetOf(box, menuRef.current, stopsRef.current[index]!));
  };

  const show = (element: HTMLElement) => {
    const box = paneOf(anchor.current);
    if (!box) return;
    release();
    bring(box, () => (element.isConnected ? element : null));
  };

  return {
    stops,
    current,
    progress,
    go,
    show,
    picking: () => pinned.current !== null || hold.current !== 0,
  };
}

/** The numbered figures drawn in the pane holding `anchor`, kept as the pane draws. */
function useFigures(anchor: RefObject<HTMLElement | null>): OutlineFigure[] {
  const [figures, setFigures] = useState<OutlineFigure[]>([]);
  useEffect(() => {
    const box = paneOf(anchor.current);
    if (!box) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const next = figuresIn(box);
      setFigures((last) => (sameFigures(last, next) ? last : next));
    };
    read();
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(read);
    });
    observer.observe(box, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-figure-number", "data-figure-caption"],
    });
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [anchor]);
  return figures;
}

/** Whether a key event's target is in the pane `box`, or nowhere in particular (the page). */
const fromReading = (target: EventTarget | null, box: HTMLElement) => {
  const node = target as Node | null;
  if (!node || typeof node.nodeType !== "number") return false;
  return (
    box.contains(node) ||
    node === box.ownerDocument.body ||
    node === box.ownerDocument.documentElement
  );
};

/**
 * The navigation of the shown `text` (`references`: the page's resolved embeds; `name`: the
 * document's name, for a text whose front matter names no title). Nothing without chapters.
 */
export function WebSectionMenu({
  text,
  references,
  name,
  archetype = null,
}: {
  text: string;
  references: DocumentReferences | null;
  name: string;
  /** DG-377: the page's archetype; a heading it does not draw is no stop. */
  archetype?: Archetype | null;
}) {
  const menu = useWebMenu(text, references, name, archetype);
  return menu.groups.length > 0 ? (
    <ReaderNavigation menu={menu} text={text} references={references} />
  ) : null;
}

function ReaderNavigation({
  menu,
  text,
  references,
}: {
  menu: WebMenu;
  text: string;
  references: DocumentReferences | null;
}) {
  // DG-254 (owner answer 2026-10-29, 1): "Edit this section" on a chapter's menu, where the page
  // offers it (a wide screen, a person who may edit the document).
  const editSection = useContext(SectionEditContext);
  const anchor = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLElement>(null);
  const position = useReaderPosition(anchor, menu, bar);
  const figures = useFigures(anchor);
  const ownWords = useMemo(() => bodyWords(text), [text]);
  const words = ownWords + useIncludedWords(text, references);
  // DG-379: one dot per chapter that holds a change since the reader's previous view.
  const since = useSinceVisit();
  const dots = useMemo(
    () => changedChapters(menu, text, since?.changed ?? []),
    [menu, text, since],
  );
  const outline = useMemo(
    () =>
      outlineOf(menu).map((chapter) =>
        dots.has(chapter.group) ? { ...chapter, changed: true } : chapter,
      ),
    [menu, dots],
  );
  const state = outlineState(position.stops, position.current);
  const foot = railFoot(words, position.progress);
  const latest = useRef(position);
  latest.current = position;

  // `[` and `]`: the previous and next listed heading, from anywhere in the document.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
      if (event.key !== "[" && event.key !== "]") return;
      const box = paneOf(anchor.current);
      if (!box || isTyping(event.target) || !fromReading(event.target, box))
        return;
      const { current, stops, go } = latest.current;
      const next = stepStop(current, stops.length, event.key === "[" ? -1 : 1);
      if (next === null) return;
      event.preventDefault();
      go(next);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const onEdit = editSection
    ? (group: number) => {
        const chapter = menu.groups[group];
        if (!chapter) return;
        // An include named by its host heading (M1) edits that heading's section, as before.
        const own = chapter.include === undefined ? chapter : chapter.host;
        if (!own) return;
        editSection(
          own.id !== null ? { id: own.id } : { offset: own.offset },
          text,
        );
      }
    : null;

  return (
    <div ref={anchor} data-slot="web-reader-navigation" className="contents">
      <OutlineRail
        outline={outline}
        state={state}
        progress={position.progress}
        foot={foot.text}
        figures={figures}
        onGo={position.go}
        onFigure={position.show}
        onEdit={onEdit}
        picking={position.picking}
      />
      <ContentsBar
        barRef={bar}
        menu={menu}
        state={state}
        percent={foot.percent}
        progress={position.progress}
        dots={dots}
        onGo={position.go}
        onEdit={onEdit}
        picking={position.picking}
      />
    </div>
  );
}

/**
 * Below 1040 px: the Contents control in a 40 px bar, the heading being read (the document's
 * title above the first chapter) and the percent read. The control opens the whole tree as a
 * sheet: the title (to the top), every chapter with its sections, and "Edit this section" for the
 * chapter being read where the page offers it.
 */
function ContentsBar({
  barRef,
  menu,
  state,
  percent,
  progress,
  dots = NO_DOTS,
  onGo,
  onEdit,
  picking,
}: {
  barRef: RefObject<HTMLElement | null>;
  menu: WebMenu;
  state: ReturnType<typeof outlineState>;
  percent: number;
  progress: number;
  /** DG-379: the chapters (`menu.groups` indices) that changed since the previous view. */
  dots?: ReadonlySet<number>;
  onGo: (index: number) => void;
  onEdit: ((group: number) => void) | null;
  picking: () => boolean;
}) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = barRef.current;
    if (!element) return;
    const fit = () => setWidth(element.clientWidth);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [barRef]);
  // DG-284 (RS-24 §4): on a phone the tree's rows are touch rows (44 px) whose long names wrap.
  const tall = width > 0 && width < COMPACT_WIDTH;
  const ROW = "min-h-11 whitespace-normal break-words";
  const stops = useMemo(() => stopsOf(menu), [menu]);
  const stopIndex = (group: number, section = -1) =>
    stops.findIndex((stop) => stop.group === group && stop.section === section);
  const active = state.current >= 0 ? stops[state.current] : undefined;
  const reading = active ? active.entry.title : menu.root.title;
  const open = state.open >= 0 ? menu.groups[state.open] : undefined;
  // A pick moves focus to the heading; the sheet does not take it back when it closes.
  const keepFocus = (event: Event) => {
    if (picking()) event.preventDefault();
  };

  return (
    <nav
      ref={barRef}
      aria-label={WEB_MENU_LABELS.nav}
      data-slot="web-section-menu"
      className="sticky top-0 z-20 flex h-10 items-center gap-2.5 border-b border-border bg-card px-5"
    >
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          data-slot="web-section-menu-open"
          title={WEB_MENU_LABELS.open}
          className="-ms-2 inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-body font-semibold text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          {WEB_MENU_LABELS.contents}
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </DropdownMenuTrigger>
        {/* DG-284 (RS-24 §4): a sheet inset 16 px from the screen's edges, never wider. */}
        <DropdownMenuContent
          align="start"
          collisionPadding={16}
          className="max-h-[70vh] w-[min(calc(100vw-2rem),24rem)] overflow-x-hidden overflow-y-auto"
          onCloseAutoFocus={keepFocus}
        >
          <DropdownMenuItem
            data-slot="web-section-menu-title"
            className={cn("font-semibold", tall && ROW)}
            onSelect={() => onGo(-1)}
          >
            {menu.root.title || WEB_MENU_LABELS.top}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {menu.groups.flatMap((group, index) => [
            <DropdownMenuItem
              key={index}
              data-slot="web-section-menu-tree-chapter"
              data-active={state.open === index ? "" : undefined}
              className={cn("data-[active]:font-semibold", tall && ROW)}
              onSelect={() => onGo(stopIndex(index))}
            >
              {group.title}
              {dots.has(index) ? <ChangedDot /> : null}
            </DropdownMenuItem>,
            ...group.sections.map((section, at) => {
              const stop = stopIndex(index, at);
              return (
                <div key={`${index}-${at}`} className="ps-4">
                  <DropdownMenuItem
                    data-slot="web-section-menu-section"
                    data-active={state.current === stop ? "" : undefined}
                    className={cn("data-[active]:font-medium", tall && ROW)}
                    onSelect={() => onGo(stop)}
                  >
                    {section.title}
                  </DropdownMenuItem>
                </div>
              );
            }),
          ])}
          {/* DG-254: an included document's chapter is that document's to edit; one named by its host heading (M1) edits the host's section. */}
          {onEdit && open && (open.include === undefined || open.host) ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-slot="web-section-menu-edit"
                className={cn(tall && ROW)}
                onSelect={() => onEdit(state.open)}
              >
                {WEB_MENU_LABELS.editSection}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <span
        data-slot="web-section-menu-current"
        className="min-w-0 flex-1 truncate text-body text-muted-foreground"
      >
        {reading}
      </span>
      <span
        data-slot="web-section-menu-percent"
        aria-label={OUTLINE_LABELS.read(percent)}
        className="shrink-0 text-meta text-muted-foreground tabular-nums"
      >
        {`${percent}%`}
      </span>
      <div
        aria-hidden="true"
        data-slot="web-section-menu-progress"
        className="absolute inset-x-0 -bottom-px h-0.5 origin-left bg-primary rtl:origin-right"
        style={{ transform: `scaleX(${progress})` }}
      />
    </nav>
  );
}
