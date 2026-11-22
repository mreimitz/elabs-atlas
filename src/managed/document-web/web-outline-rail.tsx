/**
 * DG-375 (RS-33 contract 3 §3, decision D3): the outline rail, on a reading pane of at least
 * 1040 px, in the frame's 248 px rail column (`reader-frame.ts`, `web-grid.css`); below that the
 * Contents bar of `web-section-menu.tsx` shows instead (`web-outline.css` switches them by the
 * pane's container query). It stays at the top of the pane with its own scroll.
 *
 * The chapters, numbered; the open chapter's sections (the open chapter holds the reader's
 * position); the heading being read (`aria-current`) and its chapter marked; a 2 px progress line
 * beside the entries, filled to the share scrolled; the foot, "N% read · M min left" or "done".
 * With numbered figures in the document a second tab lists them with their captions; choosing
 * one brings it into view. Up and Down (Home, End) move between entries, Enter goes; one entry
 * is in the Tab order (the last focused, else the one being read). A chapter's own menu keeps
 * "Edit this section" where the page offers it (DG-254). The document's title is not an entry.
 * DG-379: a chapter that holds a change since the reader's previous view carries one dot after
 * its title (`ChangedDot`, with its words for assistive technology); the others carry none.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { MoreHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@elabs-ai/components-ui";
import {
  OUTLINE_LABELS,
  entryKey,
  type OutlineChapter,
  type OutlineFigure,
  type OutlineState,
} from "./web-outline";
import { ChangedDot } from "./since-visit";

/** The entries of `list` that keyboard moves between, in order. */
const entriesOf = (list: Element) =>
  Array.from(list.querySelectorAll<HTMLElement>("[data-outline-entry]"));

/** Up, Down, Home and End inside a list of entries move focus between them. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  if (!target.hasAttribute("data-outline-entry")) return;
  const entries = entriesOf(event.currentTarget);
  const to = entryKey(event.key, entries.indexOf(target), entries.length);
  if (to === null) return;
  event.preventDefault();
  entries[to]!.focus();
}

export function OutlineRail({
  outline,
  state,
  progress,
  foot,
  figures,
  onGo,
  onFigure,
  onEdit,
  picking,
}: {
  outline: readonly OutlineChapter[];
  state: OutlineState;
  progress: number;
  foot: string;
  figures: readonly OutlineFigure[];
  onGo: (stop: number) => void;
  onFigure: (element: HTMLElement) => void;
  /** "Edit this section" for chapter `group`; null where the page does not offer it. */
  onEdit: ((group: number) => void) | null;
  picking: () => boolean;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [tab, setTab] = useState("contents");
  const [focused, setFocused] = useState<number | null>(null);
  const shownTab = figures.length > 0 ? tab : "contents";

  // The rail is as tall as the pane it stays in.
  useLayoutEffect(() => {
    const pane = holder.current?.closest<HTMLElement>(
      '[data-slot="markdown-preview"]',
    );
    if (!pane) return;
    const fit = () => setHeight(pane.clientHeight);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);

  // The entry being read stays in view in the rail's own scroll (20 chapters of 8 sections).
  const reading = state.current;
  useEffect(() => {
    const box = rail.current;
    if (!box || box.clientHeight === 0 || reading < 0) return;
    const entry = box.querySelector<HTMLElement>(
      `[data-slot="web-outline-entry"][data-stop="${reading}"]`,
    );
    if (!entry) return;
    const frame = box.getBoundingClientRect();
    const at = entry.getBoundingClientRect();
    const margin = 48;
    if (at.top < frame.top + margin)
      box.scrollTop -= frame.top + margin - at.top;
    else if (at.bottom > frame.bottom - margin)
      box.scrollTop += at.bottom - (frame.bottom - margin);
  }, [reading]);

  // One entry is in the Tab order: the last focused while it is shown, else the one read.
  const shown = outline.flatMap((chapter) => [
    chapter.stop,
    ...(state.open === chapter.group
      ? chapter.sections.map((section) => section.stop)
      : []),
  ]);
  const tabStop =
    focused !== null && shown.includes(focused)
      ? focused
      : shown.includes(state.current)
        ? state.current
        : shown[0];
  const marked = new Set(state.marked);
  // A pick moves focus to the heading; the menu does not take it back when it closes.
  const keepFocus = (event: Event) => {
    if (picking()) event.preventDefault();
  };

  const entry = (
    stop: number,
    kind: "chapter" | "section",
    title: string,
    number?: string,
    changed = false,
  ) => (
    <button
      type="button"
      data-slot="web-outline-entry"
      data-outline-entry=""
      data-kind={kind}
      data-stop={stop}
      data-marked={marked.has(stop) ? "" : undefined}
      aria-current={state.current === stop ? "location" : undefined}
      tabIndex={tabStop === stop ? 0 : -1}
      onFocus={() => setFocused(stop)}
      onClick={() => onGo(stop)}
    >
      {number !== undefined ? (
        <span data-part="number" aria-hidden="true">
          {number}
        </span>
      ) : null}
      <span data-part="title">{title}</span>
      {changed ? <ChangedDot /> : null}
    </button>
  );

  const contents = (
    <div data-slot="web-outline-contents" onKeyDown={moveFocus}>
      <span aria-hidden="true" data-slot="web-outline-progress">
        <span data-part="fill" style={{ transform: `scaleY(${progress})` }} />
      </span>
      <ol data-slot="web-outline-chapters">
        {outline.map((chapter) => {
          const open = state.open === chapter.group;
          return (
            <li
              key={chapter.stop}
              data-slot="web-outline-chapter"
              data-open={open ? "" : undefined}
            >
              <div data-part="row">
                {entry(
                  chapter.stop,
                  "chapter",
                  chapter.title,
                  chapter.number,
                  chapter.changed,
                )}
                {/* DG-254: an included document's chapter is that document's to edit; one named by its host heading (M1) edits the host's section. */}
                {onEdit && (chapter.include === undefined || chapter.host) ? (
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger
                      data-slot="web-outline-entry-menu"
                      aria-label={OUTLINE_LABELS.entryMenu(chapter.title)}
                      tabIndex={tabStop === chapter.stop ? 0 : -1}
                    >
                      <MoreHorizontal className="size-4" aria-hidden="true" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="start"
                      onCloseAutoFocus={keepFocus}
                    >
                      <DropdownMenuItem
                        data-slot="web-section-menu-edit"
                        onSelect={() => onEdit(chapter.group)}
                      >
                        {OUTLINE_LABELS.editSection}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>
              {open && chapter.sections.length > 0 ? (
                <ol data-slot="web-outline-sections">
                  {chapter.sections.map((section) => (
                    <li key={section.stop}>
                      {entry(section.stop, "section", section.title)}
                    </li>
                  ))}
                </ol>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );

  const figureList = (
    <ol data-slot="web-outline-figures" onKeyDown={moveFocus}>
      {figures.map((figure, index) => (
        <li key={`${index}-${figure.number}`}>
          <button
            type="button"
            data-slot="web-outline-figure"
            data-outline-entry=""
            data-figure={figure.number}
            onClick={() => onFigure(figure.element)}
          >
            <span data-part="number">{figure.number}</span>
            <span data-part="title">
              {figure.caption || `${OUTLINE_LABELS.figures} ${figure.number}`}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );

  return (
    <div ref={holder} data-slot="web-outline">
      <nav
        ref={rail}
        aria-label={OUTLINE_LABELS.nav}
        data-slot="web-outline-rail"
        style={height !== null ? { height } : undefined}
      >
        {figures.length > 0 ? (
          <Tabs value={shownTab} onValueChange={setTab}>
            <TabsList
              variant="underline"
              aria-label={OUTLINE_LABELS.tabs}
              data-slot="web-outline-tabs"
            >
              <TabsTrigger value="contents" data-slot="web-outline-tab">
                {OUTLINE_LABELS.contents}
              </TabsTrigger>
              <TabsTrigger value="figures" data-slot="web-outline-tab">
                {OUTLINE_LABELS.figures}
                <span data-part="count">{figures.length}</span>
              </TabsTrigger>
            </TabsList>
            <TabsContent value="contents">{contents}</TabsContent>
            <TabsContent value="figures">{figureList}</TabsContent>
          </Tabs>
        ) : (
          contents
        )}
        <p data-slot="web-outline-foot">{foot}</p>
      </nav>
    </div>
  );
}
