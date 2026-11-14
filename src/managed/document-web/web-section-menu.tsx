/**
 * DG-248 (RS-20 contract §4, concept board 01): the Web presentation's section menu, a bar that
 * stays at the top of the pane while the document scrolls under it. It names the document (a
 * click goes back to the top), then the chapters (`deriveWebMenu`); a chapter with sections opens
 * a dropdown of them under an eyebrow that goes to the chapter itself. Chapters that do not fit
 * on one line, and any past the seventh, go under "More" (the bar never wraps). The chapter being
 * read is underlined, and a thin line under the bar shows how far the reader is. In a narrow pane
 * the bar is the document's name with a button that opens the whole tree.
 *
 * A pick scrolls the heading to just under the bar, holds it there while the content above it
 * settles (pictures and includes draw only as they come near), and moves focus to it, as the
 * reading view's contents panel does (`document-contents-panel.tsx`). Every document with
 * headings has the menu without anything new being written; one without chapters has none.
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
} from "react";
import { ChevronDown, Menu } from "lucide-react";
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
  READING_LINE,
  SETTLE_MS,
  currentHeading,
  scrolledToEnd,
} from "../document-contents";
import {
  documentEmbeds,
  type DocumentReferences,
  type EmbedEntry,
} from "../document-embeds";
import { partKey, type FigurePart } from "../figures/figure-renderer";
import { peekPart, readPart } from "../figures/part-content";
import {
  chaptersThatFit,
  deriveWebMenu,
  plainWords,
  type MenuGroup,
  type MenuSection,
  type WebMenu,
} from "./web-menu";

/** The menu's strings, in one place (`conventions/i18n-strings`). */
export const WEB_MENU_LABELS = {
  nav: "Sections",
  more: "More",
  open: "Open the section menu",
  editSection: "Edit this section",
} as const;

const HEADINGS = "h1, h2, h3, h4, h5, h6";

/** Below this width (the Web grid's phone container, `web-grid.css`) the bar is one button. */
const COMPACT_WIDTH = 640;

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

/** The menu of `text`, its includes' chapters filled in as their parts are read. */
export function useWebMenu(
  text: string,
  references: DocumentReferences | null,
  name: string,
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
      ),
    [text, includes, texts, name],
  );
}

/** One place the menu goes: a chapter (`section` -1) or a section of chapter `group`. */
interface Stop {
  group: number;
  section: number;
  entry: MenuGroup | MenuSection;
}

function stopsOf(menu: WebMenu): Stop[] {
  return menu.groups.flatMap((group, index) => [
    { group: index, section: -1, entry: group },
    ...group.sections.map((section, at) => ({
      group: index,
      section: at,
      entry: section,
    })),
  ]);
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
 * heading inside it (the group until the include has drawn).
 */
function targetOf(
  scroller: Element,
  menu: WebMenu,
  stop: Stop,
): HTMLElement | null {
  const group = menu.groups[stop.group]!;
  if (group.include !== undefined) {
    const passage = includeAt(scroller, group.offset);
    if (!passage || stop.section < 0) return passage;
    const words = (stop.entry as MenuSection).words;
    return (
      Array.from(passage.querySelectorAll<HTMLElement>(HEADINGS)).find(
        (heading) => own(heading, passage) && sameWords(heading, words),
      ) ?? passage
    );
  }
  const offset = stop.entry.offset;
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
  const words = ("words" in stop.entry ? stop.entry.words : "") ?? "";
  const headings = Array.from(block.querySelectorAll<HTMLElement>(HEADINGS));
  return (
    (start === offset
      ? headings[0]
      : headings.find(
          (heading) => own(heading, null) && sameWords(heading, words),
        )) ?? block
  );
}

const ITEM =
  "inline-flex h-11 shrink-0 items-center gap-1 whitespace-nowrap border-b-2 border-transparent px-3 text-body text-muted-foreground transition-colors duration-fast hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[active]:border-primary data-[active]:font-medium data-[active]:text-foreground";

/**
 * The section menu of the shown `text` (`references`: the page's resolved embeds; `name`: the
 * document's name, for a text whose front matter names no title). Nothing without chapters.
 */
export function WebSectionMenu({
  text,
  references,
  name,
}: {
  text: string;
  references: DocumentReferences | null;
  name: string;
}) {
  const menu = useWebMenu(text, references, name);
  return menu.groups.length > 0 ? <SectionBar menu={menu} text={text} /> : null;
}

function SectionBar({ menu, text }: { menu: WebMenu; text: string }) {
  // DG-254 (owner answer 2026-10-29, 1): "Edit this section" at the bottom of a chapter's
  // dropdown, where the page offers it (a wide screen, a person who may edit the document).
  const editSection = useContext(SectionEditContext);
  const bar = useRef<HTMLElement>(null);
  const room = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const stops = useMemo(() => stopsOf(menu), [menu]);
  const stopsRef = useRef(stops);
  stopsRef.current = stops;
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const [current, setCurrent] = useState(-1);
  const [progress, setProgress] = useState(0);
  const [width, setWidth] = useState(0);
  const [shown, setShown] = useState(menu.groups.length);
  const pinned = useRef<number | null>(null);
  const hold = useRef(0);
  const compact = width > 0 && width < COMPACT_WIDTH;

  const scroller = () =>
    bar.current?.closest<HTMLElement>('[data-slot="markdown-preview"]') ?? null;

  const release = () => {
    pinned.current = null;
    if (hold.current) cancelAnimationFrame(hold.current);
    hold.current = 0;
  };

  // The bar's width, and how many chapters fit on its line before "More".
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return;
    const fit = () => {
      setWidth(element.clientWidth);
      const widths = Array.from(
        measure.current?.children ?? [],
        (child) => (child as HTMLElement).offsetWidth,
      );
      const more = widths.pop() ?? 0;
      setShown(chaptersThatFit(widths, room.current?.clientWidth ?? 0, more));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [menu, compact]);

  // The stop being read and the reading progress, on every scroll of the pane; the reader's own
  // scrolling ends a pick's hold.
  useEffect(() => {
    const box = scroller();
    if (!box) return;
    let frame = 0;
    const mark = () => {
      frame = 0;
      const { scrollTop, scrollHeight, clientHeight } = box;
      const range = scrollHeight - clientHeight;
      setProgress(range > 0 ? Math.min(1, Math.max(0, scrollTop / range)) : 0);
      if (pinned.current !== null) return setCurrent(pinned.current);
      const line =
        box.getBoundingClientRect().top +
        (bar.current?.offsetHeight ?? 0) +
        READING_LINE;
      const tops = stopsRef.current.map(
        (stop) =>
          targetOf(box, menuRef.current, stop)?.getBoundingClientRect().top ??
          Number.POSITIVE_INFINITY,
      );
      const index = currentHeading(tops, line, scrolledToEnd(box));
      // Above the first chapter nothing is being read yet.
      setCurrent(index === 0 && tops[0]! > line + 2 ? -1 : index);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(mark);
    };
    const reader = () => {
      if (pinned.current === null) return;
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
  }, [stops]);

  useEffect(() => release, []);

  /** Goes to stop `index` (-1: the top of the document). */
  const go = (index: number) => {
    const box = scroller();
    if (!box) return;
    release();
    if (index < 0) {
      setCurrent(-1);
      box.scrollTo({ top: 0 });
      return;
    }
    pinned.current = index;
    setCurrent(index);
    const target = () =>
      targetOf(box, menuRef.current, stopsRef.current[index]!);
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
      if (pinned.current !== index || performance.now() > until) {
        hold.current = 0;
        return;
      }
      // An include draws as it comes near: its chapter's heading replaces the group's place.
      focus(align());
      hold.current = requestAnimationFrame(step);
    };
    hold.current = requestAnimationFrame(step);
  };

  const active = current >= 0 ? stops[current] : undefined;
  const stopIndex = (group: number, section = -1) =>
    stops.findIndex((stop) => stop.group === group && stop.section === section);
  // A pick moves focus to the heading; the menu does not take it back when it closes.
  const keepFocus = (event: Event) => {
    if (pinned.current !== null) event.preventDefault();
  };

  // DG-284 (RS-24 §4): on a phone the tree's rows are touch rows (44 px) whose long names wrap.
  const ROW = "min-h-11 whitespace-normal break-words";
  const sectionItems = (group: MenuGroup, index: number, tall = false) =>
    group.sections.map((section, at) => (
      <DropdownMenuItem
        key={`${index}-${at}`}
        data-slot="web-section-menu-section"
        data-active={
          active?.group === index && active.section === at ? "" : undefined
        }
        className={cn("data-[active]:font-medium", tall && ROW)}
        onSelect={() => go(stopIndex(index, at))}
      >
        {section.title}
      </DropdownMenuItem>
    ));

  const chapter = (group: MenuGroup, index: number) => {
    const marked = active?.group === index ? "" : undefined;
    if (group.sections.length === 0)
      return (
        <button
          key={index}
          type="button"
          data-slot="web-section-menu-chapter"
          data-active={marked}
          aria-current={marked === "" ? "location" : undefined}
          className={ITEM}
          onClick={() => go(stopIndex(index))}
        >
          {group.title}
        </button>
      );
    return (
      <DropdownMenu key={index} modal={false}>
        <DropdownMenuTrigger
          data-slot="web-section-menu-chapter"
          data-active={marked}
          aria-current={marked === "" ? "location" : undefined}
          className={ITEM}
        >
          {group.title}
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="min-w-56"
          onCloseAutoFocus={keepFocus}
        >
          <DropdownMenuItem
            data-slot="web-section-menu-eyebrow"
            className="text-meta font-semibold tracking-wide text-muted-foreground uppercase"
            onSelect={() => go(stopIndex(index))}
          >
            {group.title}
          </DropdownMenuItem>
          {sectionItems(group, index)}
          {/* DG-254: an included document's chapter is that document's to edit. */}
          {editSection && group.include === undefined ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-slot="web-section-menu-edit"
                onSelect={() =>
                  editSection(
                    group.id !== null
                      ? { id: group.id }
                      : { offset: group.offset },
                    text,
                  )
                }
              >
                {WEB_MENU_LABELS.editSection}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  /** The whole tree, for "More" (from chapter `from`) and the narrow pane's button. */
  const tree = (from: number, tall = false) =>
    menu.groups.slice(from).flatMap((group, at) => {
      const index = from + at;
      return [
        <DropdownMenuItem
          key={index}
          data-slot="web-section-menu-tree-chapter"
          data-active={active?.group === index ? "" : undefined}
          className={cn("data-[active]:font-semibold", tall && ROW)}
          onSelect={() => go(stopIndex(index))}
        >
          {group.title}
        </DropdownMenuItem>,
        ...sectionItems(group, index, tall).map((item) => (
          <div key={`s${item.key}`} className="ps-4">
            {item}
          </div>
        )),
      ];
    });

  const title = (
    <button
      type="button"
      data-slot="web-section-menu-title"
      className="min-w-0 truncate text-body font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      onClick={() => go(-1)}
    >
      {menu.root.title}
    </button>
  );

  return (
    <nav
      ref={bar}
      aria-label={WEB_MENU_LABELS.nav}
      data-slot="web-section-menu"
      data-compact={compact ? "" : undefined}
      className="sticky top-0 z-20 border-b border-border bg-background"
    >
      {compact ? (
        <div className="flex h-11 items-center justify-between gap-2 px-4">
          {title}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              data-slot="web-section-menu-open"
              aria-label={WEB_MENU_LABELS.open}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Menu className="size-4" aria-hidden="true" />
            </DropdownMenuTrigger>
            {/* DG-284 (RS-24 §4): a sheet inset 16 px from the screen's edges, never wider. */}
            <DropdownMenuContent
              align="end"
              collisionPadding={16}
              className="max-h-[70vh] w-[min(calc(100vw-2rem),24rem)] overflow-x-hidden overflow-y-auto"
              onCloseAutoFocus={keepFocus}
            >
              {tree(0, true)}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : (
        <div className="relative flex h-11 items-center px-6">
          <div className="flex min-w-0 max-w-64 shrink-0 items-center border-e border-border pe-4">
            {title}
          </div>
          <div
            ref={room}
            className="flex min-w-0 flex-1 items-center overflow-hidden ps-2"
          >
            {menu.groups.slice(0, shown).map(chapter)}
            {shown < menu.groups.length ? (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger
                  data-slot="web-section-menu-more"
                  className={ITEM}
                >
                  {WEB_MENU_LABELS.more}
                  <ChevronDown className="size-3.5" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  className="max-h-[70vh] min-w-56 overflow-y-auto"
                  onCloseAutoFocus={keepFocus}
                >
                  {tree(shown)}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
          {/* Every chapter at its own width, and "More" last, measured off-screen. */}
          <div
            ref={measure}
            aria-hidden="true"
            className="invisible pointer-events-none absolute start-0 top-0 flex"
          >
            {menu.groups.map((group, index) => (
              <span key={index} className={ITEM}>
                {group.title}
                {group.sections.length > 0 ? (
                  <ChevronDown className="size-3.5" />
                ) : null}
              </span>
            ))}
            <span className={ITEM}>
              {WEB_MENU_LABELS.more}
              <ChevronDown className="size-3.5" />
            </span>
          </div>
        </div>
      )}
      <div
        aria-hidden="true"
        data-slot="web-section-menu-progress"
        className="absolute inset-x-0 -bottom-px h-0.5 origin-left bg-primary rtl:origin-right"
        style={{ transform: `scaleX(${progress})` }}
      />
    </nav>
  );
}
