/**
 * One top-level row of the sidebar library (Personal, Shared with me, Public, Catalog, Design):
 * a label that browses or opens and closes the row, a separate disclosure, the row's own menu and
 * an optional drop target. It came out of local mode's workspace tree, which DG-113 removed; the
 * hosted sidebar (`managed/navigation.tsx`) and the design navigation are its callers.
 */
import type {
  HTMLAttributes,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
} from "react";
import { ChevronRight } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  SidebarMenuButton,
  SidebarMenuItem,
  cn,
} from "@elabs-ai/components-ui";

/** The row's strings, in one place (`conventions/i18n-strings`). */
const BRANCH_LABELS = {
  expand: (name: string) => `Expand ${name}`,
  collapse: (name: string) => `Collapse ${name}`,
} as const;

interface CollectionBranchProps {
  label: string;
  icon: ReactNode;
  /** Where the label browses. Without one (a hosted area) the label opens and closes the row. */
  href?: string;
  active: boolean;
  open: boolean;
  /** The row's menu button. */
  menu?: ReactNode;
  /** The right-click menu around the row, opening the same entries as `menu`. */
  rowMenu?: (row: ReactNode) => ReactNode;
  /** The label's element ID (hosted areas: `managed-area-…`, which Home focuses). */
  labelId?: string;
  /** The row's drop target. */
  drop?: {
    dropping: boolean;
    props: Pick<
      HTMLAttributes<HTMLDivElement>,
      "onDragOver" | "onDragLeave" | "onDrop"
    >;
  };
  onToggle: (open: boolean) => void;
  /** The label link was followed (not called for a label without `href`). */
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>) => void;
  children?: ReactNode;
}

/** The label browses; the separate disclosure changes expansion without navigating. */
export function CollectionBranch({
  label,
  icon,
  href,
  active,
  open,
  menu,
  rowMenu,
  labelId,
  drop,
  onToggle,
  onNavigate,
  children,
}: CollectionBranchProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!children || (event.key !== "ArrowLeft" && event.key !== "ArrowRight"))
      return;
    event.preventDefault();
    onToggle(event.key === "ArrowRight");
  };
  const row = (
    <div className="group/tree-row relative" {...drop?.props}>
      <SidebarMenuButton
        asChild
        tooltip={label}
        isActive={active}
        className={cn(
          "ps-7 pe-7",
          drop?.dropping && "bg-sidebar-accent text-sidebar-accent-foreground",
        )}
      >
        {href === undefined ? (
          <button
            type="button"
            id={labelId}
            aria-expanded={children ? open : undefined}
            onClick={() => {
              if (children) onToggle(!open);
            }}
            onKeyDown={onKeyDown}
          >
            {icon}
            <span>{label}</span>
          </button>
        ) : (
          <a
            href={href}
            id={labelId}
            aria-label={label}
            aria-current={active ? "page" : undefined}
            onClick={onNavigate}
            onKeyDown={onKeyDown}
          >
            {icon}
            <span>{label}</span>
          </a>
        )}
      </SidebarMenuButton>
      {children && href !== undefined ? (
        <CollapsibleTrigger asChild>
          <button
            type="button"
            aria-label={
              open ? BRANCH_LABELS.collapse(label) : BRANCH_LABELS.expand(label)
            }
            className="absolute start-0 top-1 flex size-6 items-center justify-center rounded-sm text-sidebar-foreground hover:bg-sidebar-accent focus-ring-inset group-data-[collapsible=icon]:hidden"
          >
            <ChevronRight
              aria-hidden="true"
              className={cn(
                "size-4 transition-transform duration-fast ease-standard",
                open && "rotate-90",
              )}
            />
          </button>
        </CollapsibleTrigger>
      ) : children ? (
        // The label is the disclosure itself: the chevron only shows its state.
        <span
          aria-hidden="true"
          className="pointer-events-none absolute start-0 top-1 flex size-6 items-center justify-center text-sidebar-foreground group-data-[collapsible=icon]:hidden"
        >
          <ChevronRight
            className={cn(
              "size-4 transition-transform duration-fast ease-standard",
              open && "rotate-90",
            )}
          />
        </span>
      ) : null}
      {menu ?? null}
    </div>
  );
  return (
    <Collapsible asChild open={open} onOpenChange={onToggle}>
      <SidebarMenuItem>
        {rowMenu ? rowMenu(row) : row}
        {children ? <CollapsibleContent>{children}</CollapsibleContent> : null}
      </SidebarMenuItem>
    </Collapsible>
  );
}
