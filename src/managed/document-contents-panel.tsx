/**
 * The shared right Contents/Comments inspector for the document reader (owner 2026-12-04).
 * Web supplies its outline through DocumentNavigationContext; Pages uses the canonical heading
 * index below. Both share the remembered open state and the one Comments dock. In a narrow
 * workspace the inspector overlays the document, opens on request, and closes after a pick.
 * Navigation focuses its target; page-aware views answer CONTENTS_GO_EVENT at their own zoom.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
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
  CommentsPanelBody,
  PANEL_LABELS,
  useClaimCommentsDock,
  useCommentsDock,
  useCommentsOpen,
  useFocusCommentsOnOpen,
} from "../comments/comments-panel";
import { comments } from "../comments/store";
import { useComments } from "../comments/use-comments";
import { DocumentReaderPanel } from "./document-reader-panel";
import { DocumentReadingProgress } from "./document-reading-progress";
import { PANEL_OVERLAY_WIDTH } from "../panes/panel-chrome";
import { popTopLayer, useLayer } from "../shell/layer-stack";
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
import { DocumentNavigationContext } from "./document-navigation-context";

/** The panel's strings, in one place (`conventions/i18n-strings`). */
export const DOCUMENT_CONTENTS_LABELS = {
  title: "Contents",
  close: "Close document panel",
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
  presentation,
  words = 0,
}: {
  children: ReactNode;
  /** DG-284: the document's heading index; the list follows it when given. */
  menu?: Pick<WebMenu, "groups"> | null;
  presentation?: "web";
  words?: number;
}) {
  const mobile = useIsMobile();
  const layout = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(mobile);
  // Follow the available workspace, including a wide explorer or an adjacent editor.
  // A docked inspector needs room for the 632 px prose, its gutters and the panel.
  useLayoutEffect(() => {
    const element = layout.current;
    if (!element) return;
    const fit = () => {
      const width = element.getBoundingClientRect().width;
      if (width > 0) setNarrow(width < 1040);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const phone = mobile || narrow;
  const remembered = usePreviewPreferences().contents !== false;
  // On a phone the panel covers the page, so it opens only while the reader asks for it.
  const [overlay, setOverlay] = useState(false);
  const contentsShown = phone ? overlay : remembered;
  const setContentsShown = (next: boolean) =>
    phone ? setOverlay(next) : previewViewActions.setContents(next);
  const page = useRef<HTMLDivElement>(null);
  const [navigationTarget, setNavigationTarget] =
    useState<HTMLDivElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const commentsRegion = useRef<HTMLElement>(null);
  const [headings, setHeadings] = useState<ContentsHeading[]>([]);
  const panel = headings.length > 0;
  // The page offers comments: while there is a panel here, its Comments are a tab of it.
  const withComments = useCommentsDock().offered && panel;
  useClaimCommentsDock(withComments);
  const commentsOpen = useCommentsOpen() && withComments;
  const commentCount = useComments((state) => state.threads.length);
  const open = contentsShown || commentsOpen;
  const tab = commentsOpen ? "comments" : "contents";
  // The list is read (and follows the page) while it is the open tab.
  const shown = open && tab === "contents" && presentation !== "web";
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
    if (phone)
      requestAnimationFrame(() => {
        layout.current
          ?.querySelector<HTMLElement>(
            '[data-slot="document-panel-header"] [aria-selected="true"], [data-slot="web-outline-entry"][tabindex="0"], [data-slot="document-contents-list"] a',
          )
          ?.focus();
      });
  };
  // X closes the panel, whichever tab it shows.
  const close = () => {
    if (commentsOpen) comments.closePanel();
    setContentsShown(false);
    requestAnimationFrame(() => {
      page.current
        ?.querySelector<HTMLElement>('[data-slot="document-contents-show"]')
        ?.focus();
    });
  };
  // Escape closes the comments, as the page's Comments panel does (on a phone, the panel).
  useLayer(phone && open, "document-panel", close);
  useLayer(!phone && commentsOpen, "comments-panel", () =>
    comments.closePanel(),
  );
  useFocusCommentsOnOpen(commentsOpen, commentsRegion);

  const t = DOCUMENT_CONTENTS_LABELS;
  const contentsList =
    presentation === "web" ? (
      <div
        ref={setNavigationTarget}
        data-slot="document-navigation"
        data-presentation="web"
        className="h-full min-h-0"
      />
    ) : (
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
    <DocumentNavigationContext.Provider
      value={
        presentation === "web"
          ? {
              target: navigationTarget,
              onPick: () => {
                if (phone) setOverlay(false);
              },
            }
          : null
      }
    >
      <div
        ref={layout}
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
                    popTopLayer(event.nativeEvent);
                  }
                : undefined
            }
            className={cn(
              "flex h-full min-h-0 shrink-0",
              phone && "absolute inset-0 z-[6]",
              phone && !open && "pointer-events-none",
            )}
          >
            <Tabs
              value={tab}
              onValueChange={(next) =>
                next === "comments" ? comments.openPanel() : showContents()
              }
              className={cn("h-full min-h-0 gap-0", phone && "w-full")}
            >
              <DocumentReaderPanel
                open={open}
                onClose={close}
                closeLabel={t.close}
                width={phone ? PANEL_OVERLAY_WIDTH : undefined}
                header={
                  withComments ? (
                    <TabsList
                      variant="underline"
                      aria-label={t.tabList}
                      data-slot="document-panel-tabs"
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
                        aria-label={t.comments}
                        aria-description={
                          commentCount > 0
                            ? PANEL_LABELS.count(commentCount)
                            : undefined
                        }
                      >
                        {t.comments}
                        {commentCount > 0 ? (
                          <span data-slot="comments-count" aria-hidden="true">
                            {commentCount}
                          </span>
                        ) : null}
                      </TabsTrigger>
                    </TabsList>
                  ) : (
                    <h2 data-slot="document-panel-title">{t.title}</h2>
                  )
                }
                footer={
                  <DocumentReadingProgress
                    page={page}
                    words={words}
                    active={open}
                  />
                }
              >
                {withComments ? (
                  <>
                    <TabsContent
                      value="contents"
                      forceMount
                      className="h-full min-h-0 data-[state=inactive]:hidden"
                    >
                      {contentsList}
                    </TabsContent>
                    <TabsContent value="comments" className="h-full min-h-0">
                      <section
                        ref={commentsRegion}
                        aria-label={t.comments}
                        data-slot="comments-panel"
                        data-state={commentsOpen ? "open" : "closed"}
                        className="flex h-full min-h-0 flex-col"
                      >
                        {commentsOpen ? (
                          <CommentsPanelBody appearance="reading" />
                        ) : null}
                      </section>
                    </TabsContent>
                  </>
                ) : (
                  contentsList
                )}
              </DocumentReaderPanel>
            </Tabs>
          </div>
        ) : null}
      </div>
    </DocumentNavigationContext.Provider>
  );
}
