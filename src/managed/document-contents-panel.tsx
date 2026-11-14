/**
 * DG-184 (owner decisions 2026-10-20): the reading view's contents panel, right of the page. It
 * lists the chapters and sections the shown page draws (`contentsHeadings`) in the pages view,
 * once the pages are laid out (DG-252 retired the Continuous view; the Web view has its section
 * menu instead, DG-248). The reader hides and shows it (remembered
 * per account, `preview-view-store.ts`); it slides open and shut, and while it is hidden a faint
 * button in the page's top right corner shows it again, as faint as the pages view's zoom
 * cluster until hovered. A page without headings shows no panel. On a phone the panel opens over
 * the page from the same corner button, starts shut on every visit (the remembered choice is the
 * wide screen's) and shuts again once the reader picks an entry or presses Escape.
 *
 * A click goes to the heading and moves focus to it. The continuous view scrolls the heading to
 * the top and keeps it there while the content above it settles (pictures and figures draw only
 * as they come near, and grow); the pages view brings it to the top at the zoom chosen
 * (`CONTENTS_GO_EVENT`, answered by `paged-view.tsx`). The clicked entry stays marked until the
 * reader scrolls; from then on the entry of the section being read is marked, and the list keeps
 * the marked entry in sight (owner feedback 2026-10-20). Chapters read a little bolder than their
 * sections; the list's own line is the only rule between page and panel.
 *
 * The list is the design system's `TableOfContents`, controlled: its own scroll spy reads the
 * window and its own click rewrites the address, while here the page scrolls inside the view
 * and the address is the document's.
 *
 * DG-272 (owner decision 2026-10-27, "like the diagram panels"): Contents and Comments are one
 * right-hand panel, in the diagram panels' chrome (the published `InspectorPanel`), with a tab
 * for each list; its title is the tab shown and X closes it. The Comments button and Add
 * comment open it on Comments (the page's own Comments panel stays out meanwhile,
 * `commentsDock`); the corner button opens it on Contents. Whether Contents is open stays
 * remembered as before. Where the page offers no comments (presenting) it shows Contents alone,
 * without a tab list; on a phone it lies over the page, full width.
 *
 * DG-284 (RS-24 §4, "Canonical heading index"): given the document's heading index (`menu`, the
 * one the Web section menu reads), the list is that index's chapters and sections as the pages
 * draw them (`indexedContents`), so Contents and the Web menu name the same entries at the same
 * levels; without it, the two highest heading ranks drawn (`contentsHeadings`).
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { PanelRightOpen } from "lucide-react";
import {
  IconButton,
  TableOfContents,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  cn,
  useIsMobile,
} from "@elabs-ai/components-ui";
import {
  CommentsHeading,
  CommentsPanelBody,
  PANEL_LABELS,
  useClaimCommentsDock,
  useCommentsDock,
  useCommentsOpen,
  useFocusCommentsOnOpen,
} from "../comments/comments-panel";
import { comments } from "../comments/store";
import { InspectorPanel } from "../compat/flow";
import {
  PANEL_OVERLAY_CLASS,
  PANEL_OVERLAY_WIDTH,
} from "../panes/panel-chrome";
import { useLayer } from "../shell/layer-stack";
import {
  CONTENTS_GO_EVENT,
  HEADING_GAP,
  READER_SCROLLS,
  READING_LINE,
  SETTLE_MS,
  contentsHeadings,
  currentHeading,
  indexedContents,
  sameContents,
  scrolledToEnd,
  type ContentsHeading,
} from "./document-contents";
import {
  previewViewActions,
  usePreviewPreferences,
} from "./preview-view-store";
import type { WebMenu } from "./document-web/web-menu";

/** The panel's strings, in one place (`conventions/i18n-strings`). */
export const DOCUMENT_CONTENTS_LABELS = {
  title: "Contents",
  show: "Show contents",
  comments: PANEL_LABELS.title,
  tabList: "Contents and comments",
};

/** Where the views scroll: the continuous preview and the pages view's desk. */
const SCROLLER =
  '[data-slot="markdown-preview"], [data-slot="paged-view-desk"]';

const entryId = (index: number) => `document-contents-${index + 1}`;

/** The page (`children`) with its contents panel on the right. */
export function DocumentContents({
  children,
  menu = null,
}: {
  children: ReactNode;
  /** DG-284: the document's heading index; the list follows it when given. */
  menu?: Pick<WebMenu, "groups"> | null;
}) {
  const phone = useIsMobile();
  const remembered = usePreviewPreferences().contents !== false;
  // On a phone the panel covers the page, so it opens only while the reader asks for it.
  const [overlay, setOverlay] = useState(false);
  const contentsShown = phone ? overlay : remembered;
  const setContentsShown = (next: boolean) =>
    phone ? setOverlay(next) : previewViewActions.setContents(next);
  const page = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const commentsRegion = useRef<HTMLElement>(null);
  const [headings, setHeadings] = useState<ContentsHeading[]>([]);
  const panel = headings.length > 0;
  // The page offers comments: while there is a panel here, its Comments are a tab of it.
  const withComments = useCommentsDock().offered && panel;
  useClaimCommentsDock(withComments);
  const commentsOpen = useCommentsOpen() && withComments;
  const open = contentsShown || commentsOpen;
  const tab = commentsOpen ? "comments" : "contents";
  // The list is read (and follows the page) while it is the open tab.
  const shown = open && tab === "contents";
  const [current, setCurrent] = useState(-1);
  const headingsRef = useRef(headings);
  headingsRef.current = headings;
  // The clicked entry, marked until the reader scrolls, and the hold that keeps its heading in
  // place meanwhile.
  const pinned = useRef<number | null>(null);
  const hold = useRef(0);

  const release = useCallback(() => {
    pinned.current = null;
    if (hold.current) cancelAnimationFrame(hold.current);
    hold.current = 0;
  }, []);

  const mark = useCallback(() => {
    const box = page.current;
    const list = headingsRef.current;
    if (!box || list.length === 0) return setCurrent(-1);
    if (pinned.current !== null && pinned.current < list.length)
      return setCurrent(pinned.current);
    const scroller = box.querySelector(SCROLLER);
    const line = (scroller ?? box).getBoundingClientRect().top + READING_LINE;
    setCurrent(
      currentHeading(
        list.map(({ element }) => element.getBoundingClientRect().top),
        line,
        scroller !== null && scrolledToEnd(scroller),
      ),
    );
  }, []);

  // The headings follow the page: the preview as it renders, the pages once laid out.
  useEffect(() => {
    const box = page.current;
    if (!box) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const next = menu ? indexedContents(box, menu) : contentsHeadings(box);
      setHeadings((last) => (sameContents(last, next) ? last : next));
    };
    read();
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(read);
    });
    observer.observe(box, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [menu]);

  // The entry being read: on every scroll inside the page (scroll does not bubble, so the
  // listener captures it), and whenever the headings change. The reader's own scrolling ends a
  // click's hold.
  useEffect(() => {
    const box = page.current;
    if (!box || !shown) return;
    let frame = 0;
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          mark();
        });
    };
    const reader = () => {
      if (pinned.current === null) return;
      release();
      schedule();
    };
    mark();
    box.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    for (const type of READER_SCROLLS)
      box.addEventListener(type, reader, { capture: true, passive: true });
    return () => {
      box.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      for (const type of READER_SCROLLS)
        box.removeEventListener(type, reader, { capture: true });
      if (frame) cancelAnimationFrame(frame);
    };
  }, [headings, shown, mark, release]);

  useEffect(() => release, [release]);

  // The marked entry stays in sight: when the page's scrolling marks an entry the list has
  // scrolled past, the list (only the list) brings it to a third of its height.
  useEffect(() => {
    const box = list.current;
    if (!box || current < 0 || !shown) return;
    const entry = box.querySelector(`[data-toc-id="${entryId(current)}"]`);
    if (!entry) return;
    const view = box.getBoundingClientRect();
    const rect = entry.getBoundingClientRect();
    if (rect.top >= view.top && rect.bottom <= view.bottom) return;
    box.scrollTo({
      top: box.scrollTop + rect.top - view.top - box.clientHeight / 3,
    });
  }, [current, shown, headings]);

  // A click goes to the heading and hands it focus, as a skip link does. The entries' addresses
  // name no page: the document's own address stays as it is.
  const go = (event: MouseEvent<HTMLElement>) => {
    const link = (event.target as Element).closest<HTMLElement>(
      "[data-toc-id]",
    );
    if (!link) return;
    event.preventDefault();
    const index = Number(link.dataset.tocId?.split("-").pop()) - 1;
    const heading = headings[index]?.element;
    if (!heading) return;
    release();
    pinned.current = index;
    setCurrent(index);
    // The pages view brings the heading up itself, keeping its zoom; otherwise the heading comes
    // to the top of the scrolled area and is held there while the content above it settles.
    const answered = !heading.dispatchEvent(
      new CustomEvent(CONTENTS_GO_EVENT, { bubbles: true, cancelable: true }),
    );
    const scroller = heading.closest<HTMLElement>(SCROLLER);
    if (!answered && scroller) {
      const align = () => {
        const delta =
          heading.getBoundingClientRect().top -
          (scroller.getBoundingClientRect().top + HEADING_GAP);
        if (Math.abs(delta) > 1)
          scroller.scrollTo({ top: scroller.scrollTop + delta });
      };
      align();
      const until = performance.now() + SETTLE_MS;
      const step = () => {
        if (pinned.current !== index || performance.now() > until) {
          hold.current = 0;
          return;
        }
        align();
        hold.current = requestAnimationFrame(step);
      };
      hold.current = requestAnimationFrame(step);
    }
    if (!heading.hasAttribute("tabindex"))
      heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
    // On a phone the panel covered the page: it gets out of the way.
    if (phone) setOverlay(false);
  };

  const showContents = () => {
    if (commentsOpen) comments.closePanel();
    setContentsShown(true);
  };
  // X closes the panel, whichever tab it shows.
  const close = () => {
    if (commentsOpen) comments.closePanel();
    setContentsShown(false);
  };
  // Escape closes the comments, as the page's Comments panel does (on a phone, the panel).
  useLayer(commentsOpen, "comments-panel", () =>
    phone ? close() : comments.closePanel(),
  );
  useFocusCommentsOnOpen(commentsOpen, commentsRegion);

  const t = DOCUMENT_CONTENTS_LABELS;
  const contentsList = (
    <div
      ref={list}
      data-slot="document-contents-list"
      className="h-full min-h-0 overflow-auto"
    >
      <TableOfContents
        aria-label={t.title}
        title={null}
        scroll="native"
        items={headings.map(({ text, level }, index) => ({
          id: entryId(index),
          label:
            level === 1 ? (
              <span
                data-slot="document-contents-chapter"
                className="font-medium"
              >
                {text}
              </span>
            ) : (
              text
            ),
          level,
        }))}
        activeId={current >= 0 ? entryId(current) : ""}
        onClickCapture={go}
      />
    </div>
  );
  return (
    <div
      data-slot="document-contents-layout"
      className="relative flex h-full min-h-0 w-full min-w-0 flex-row"
    >
      <div ref={page} className="relative flex min-h-0 min-w-0 flex-1">
        {children}
        {panel && !open ? (
          <div
            data-slot="document-contents-collapsed"
            className="absolute right-4 top-4 z-[5] rounded-lg bg-surface-elevated opacity-30 shadow-ring-sm transition-opacity duration-fast hover:opacity-100 focus-within:opacity-100"
          >
            <IconButton
              variant="ghost"
              size="icon-sm"
              icon={<PanelRightOpen aria-hidden="true" />}
              label={t.show}
              data-slot="document-contents-show"
              onClick={showContents}
            />
          </div>
        ) : null}
      </div>
      {panel ? (
        <div
          data-slot="document-contents"
          data-state={open ? "open" : "closed"}
          data-tab={tab}
          data-overlay={phone ? "" : undefined}
          inert={!open}
          onKeyDown={
            phone
              ? (event) => {
                  if (event.key === "Escape") close();
                }
              : undefined
          }
          className={cn(
            "flex h-full min-h-0 shrink-0",
            phone && "absolute inset-0 z-[6]",
            phone && !open && "pointer-events-none",
          )}
        >
          <InspectorPanel
            open={open}
            onOpenChange={(next) => {
              if (!next) close();
            }}
            onClose={close}
            title={tab === "comments" ? <CommentsHeading /> : t.title}
            width={phone ? PANEL_OVERLAY_WIDTH : undefined}
            className={phone ? PANEL_OVERLAY_CLASS : undefined}
          >
            {withComments ? (
              <Tabs
                value={tab}
                onValueChange={(next) =>
                  next === "comments" ? comments.openPanel() : showContents()
                }
                className="flex h-full min-h-0 flex-col gap-3"
              >
                <TabsList
                  aria-label={t.tabList}
                  className="shrink-0 self-start"
                >
                  <TabsTrigger
                    value="contents"
                    data-slot="document-contents-tab"
                  >
                    {t.title}
                  </TabsTrigger>
                  <TabsTrigger
                    value="comments"
                    data-slot="document-comments-tab"
                  >
                    {t.comments}
                  </TabsTrigger>
                </TabsList>
                {/* Kept mounted: the list follows the page and keeps its scroll. */}
                <TabsContent
                  value="contents"
                  forceMount
                  className="min-h-0 flex-1 data-[state=inactive]:hidden"
                >
                  {contentsList}
                </TabsContent>
                <TabsContent value="comments" className="-mx-3 min-h-0 flex-1">
                  <section
                    ref={commentsRegion}
                    aria-label={t.comments}
                    data-slot="comments-panel"
                    data-state={commentsOpen ? "open" : "closed"}
                    className="flex h-full min-h-0 flex-col"
                  >
                    {commentsOpen ? <CommentsPanelBody /> : null}
                  </section>
                </TabsContent>
              </Tabs>
            ) : (
              contentsList
            )}
          </InspectorPanel>
        </div>
      ) : null}
    </div>
  );
}
