/**
 * DG-158: the fixed presentation: one row above the content, groups separated by hairlines,
 * and the groups that do not fit the row folded into a More menu (measured, never wrapped, so
 * the row keeps one height). `leading` sits at the start, never folded (the diagram page's lens
 * switch); `trailing` sits at the end (the mode switch). One tab stop with arrow keys between
 * the controls (brand-ui `Toolbar`).
 *
 * DG-194: `contextGroups` are tools that come and go with the selection (a column grid's, a
 * table's, a selected figure's). They are drawn in a slot at the row's end, after the More
 * button, so their arrival never moves or folds a button before them: the room they take is
 * not counted when the row decides what folds. Where the row is too narrow, the slot itself
 * scrolls sideways.
 *
 * DG-186: Escape closes the topmost layer only. In More's menu that is an open group's submenu:
 * the first Escape closes it and leaves More's menu open; the next closes More's menu. Radix's
 * submenu would close the whole menu at once, and a second Escape then fell to the page and left
 * edit mode, or not, by how soon the menu had gone (`subEscape`).
 */
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Toolbar,
  ToolbarButton,
  ToolbarSeparator,
  TooltipProvider,
  cn,
} from "@elabs-ai/components-ui";
import { MoreHorizontal } from "lucide-react";
import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { FoldedTool, TOOL_LABELS, ToolGroupControls } from "./tool-controls";
import { shownTools, type ToolGroup } from "./tools";

/** Room the More button and its separator take, in CSS pixels. */
const MORE_WIDTH = 44;

export function FixedToolbar<C>({
  groups: allGroups,
  context,
  label,
  leading,
  trailing,
  contextGroups,
  className,
}: {
  groups: ToolGroup<C>[];
  /** DG-194: the selection's own tools, in the fixed slot at the row's end. */
  contextGroups?: ToolGroup<C>[];
  context: C;
  /** What the toolbar acts on ("Document"). */
  label: string;
  /** Controls before the groups, drawn as toolbar items (`ToolbarSlot`) so the arrow keys reach them. */
  leading?: ReactNode;
  trailing?: ReactNode;
  className?: string;
}) {
  const groups = shownTools(allGroups, context);
  const contextShown = contextGroups ? shownTools(contextGroups, context) : [];
  const shownKey = groups.map((group) => group.id).join("\n");
  const row = useRef<HTMLDivElement>(null);
  // Each group's width, by id, from when it was last drawn: a folded group keeps its width
  // and unfolds when the row grows again; a group that appears is measured on its first draw.
  const widths = useRef(new Map<string, number>());
  const [visible, setVisible] = useState(groups.length);
  // The group whose submenu is open in More's menu, mirrored in a ref so that an Escape the
  // submenu still hears after the one that closed it goes on to close More's menu.
  const [openSub, setOpenSubState] = useState<string | null>(null);
  const openSubRef = useRef<string | null>(null);
  const setOpenSub = (id: string | null) => {
    openSubRef.current = id;
    setOpenSubState(id);
  };
  const subTriggers = useRef(new Map<string, HTMLElement>());
  /** An open submenu's Escape: it closes alone and hands focus to its row in More's menu. */
  const subEscape = (id: string) => (event: KeyboardEvent) => {
    if (openSubRef.current !== id) return;
    event.preventDefault();
    setOpenSub(null);
    subTriggers.current.get(id)?.focus();
  };
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const measure = () => {
      element
        .querySelectorAll<HTMLElement>("[data-toolbar-group]")
        .forEach((group) => {
          const id = group.dataset.toolbarGroup ?? "";
          if (group.offsetWidth > 0)
            widths.current.set(id, group.offsetWidth + 10);
        });
      const trailingWidth =
        element.querySelector<HTMLElement>("[data-toolbar-trailing]")
          ?.offsetWidth ?? 0;
      const leadingElement = element.querySelector<HTMLElement>(
        "[data-toolbar-leading]",
      );
      const leadingWidth = leadingElement ? leadingElement.offsetWidth + 10 : 0;
      const room = element.clientWidth - leadingWidth - trailingWidth - 16;
      let used = 0;
      let count = 0;
      const ids = shownKey.split("\n");
      for (let i = 0; i < ids.length; i++) {
        const width = widths.current.get(ids[i]!) ?? 0;
        const last = i === ids.length - 1;
        if (used + width + (last ? 0 : MORE_WIDTH) > room && width > 0) break;
        used += width;
        count++;
      }
      setVisible((shown) => (shown === count ? shown : count));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shownKey]);
  const folded = groups.slice(visible);
  return (
    <TooltipProvider>
      <Toolbar
        ref={row}
        aria-label={label}
        data-slot="atlas-toolbar"
        className={cn(
          "h-10 shrink-0 gap-0.5 overflow-hidden border-b border-border bg-surface px-2",
          className,
        )}
      >
        {leading ? (
          <div data-toolbar-leading className="flex shrink-0 items-center">
            {leading}
          </div>
        ) : null}
        {groups.map((group, index) => (
          <Fragment key={group.id}>
            {(index > 0 || leading) && index < visible ? (
              <ToolbarSeparator />
            ) : null}
            <ToolGroupControls
              group={group}
              context={context}
              data-toolbar-group={group.id}
              className={cn(index >= visible && "hidden")}
            />
          </Fragment>
        ))}
        {folded.length > 0 ? (
          <>
            <ToolbarSeparator />
            <DropdownMenu
              modal={false}
              onOpenChange={(open) => {
                if (!open) setOpenSub(null);
              }}
            >
              <DropdownMenuTrigger asChild>
                <ToolbarButton
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={TOOL_LABELS.more}
                  data-tool="more"
                  onMouseDown={(event) => event.preventDefault()}
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </ToolbarButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                collisionPadding={8}
                // Owner 2026-10-18: a folded toolbar on a phone must stay short and scroll:
                // one row per group, its tools in a submenu.
                className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
                onCloseAutoFocus={(e) => e.preventDefault()}
              >
                {folded.map((group) => (
                  <DropdownMenuSub
                    key={group.id}
                    open={openSub === group.id}
                    onOpenChange={(open) => {
                      if (open) setOpenSub(group.id);
                      else if (openSubRef.current === group.id)
                        setOpenSub(null);
                    }}
                  >
                    <DropdownMenuSubTrigger
                      ref={(element: HTMLElement | null) => {
                        if (element) subTriggers.current.set(group.id, element);
                        else subTriggers.current.delete(group.id);
                      }}
                    >
                      {group.label}
                    </DropdownMenuSubTrigger>
                    {/* DG-194: on a phone the submenu opens to the left of More's menu; its
                        width is held to the room left there, so it never runs off the screen. */}
                    <DropdownMenuSubContent
                      collisionPadding={8}
                      onEscapeKeyDown={subEscape(group.id)}
                      className="max-h-(--radix-dropdown-menu-content-available-height) max-w-(--radix-dropdown-menu-content-available-width) overflow-y-auto"
                    >
                      {group.tools.map((tool) => (
                        <FoldedTool
                          key={tool.id}
                          tool={tool}
                          context={context}
                        />
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : null}
        {contextGroups ? (
          // Always drawn (empty too), so the row's measure does not change when it fills.
          <div
            data-toolbar-context
            className="ms-auto flex min-w-0 shrink items-center gap-0.5 overflow-x-auto"
          >
            {contextShown.map((group, index) => (
              <Fragment key={group.id}>
                {index > 0 ? <ToolbarSeparator /> : null}
                <ToolGroupControls
                  group={group}
                  context={context}
                  data-toolbar-context-group={group.id}
                />
              </Fragment>
            ))}
          </div>
        ) : null}
        {trailing ? (
          <div
            data-toolbar-trailing
            className="ms-auto flex items-center gap-1"
          >
            {trailing}
          </div>
        ) : null}
      </Toolbar>
    </TooltipProvider>
  );
}
