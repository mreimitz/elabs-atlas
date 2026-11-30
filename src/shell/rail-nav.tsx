/**
 * Fixed Home/search above the single scrollable library hierarchy, the hosted sidebar (DG-113
 * removed local mode's workspace tree). The rail ends with Reviews and Trash, directly above the
 * account footer (owner decision 2026-10-10, DG-127). In the explorer (DG-153, owner 2026-10-17) the rail is its tree column: search and the
 * library only, without Home, the Explorer item, Reviews or Trash.
 */
import { House } from "lucide-react";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@elabs-ai/components-ui";
import { useRoute } from "../routes/use-hash";
import { WorkspaceSearch } from "./workspace-search";
import {
  ManagedNavigation,
  ManagedReviewsLink,
  ManagedTrashLink,
} from "../managed/navigation"; // DG-56, DG-76
import { ExplorerRailItem } from "../explorer/explorer-button"; // DG-153

const LABELS = {
  navigation: "Atlas",
  home: "Home",
  tree: "Library tree",
} as const;

export function RailNav({
  variant = "sidebar",
}: {
  variant?: "sidebar" | "explorer";
}) {
  const route = useRoute();
  const sidebar = variant === "sidebar";
  const { isMobile, setOpenMobile } = useSidebar();
  return (
    <SidebarGroup className="min-h-0 flex-1 overflow-hidden">
      <SidebarGroupContent className="flex min-h-0 flex-1 flex-col">
        <SidebarMenu aria-label={LABELS.navigation} className="shrink-0">
          {sidebar ? (
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                isActive={route.kind === "home"}
                tooltip={LABELS.home}
              >
                <a
                  href="#home"
                  aria-current={route.kind === "home" ? "page" : undefined}
                  onClick={() => isMobile && setOpenMobile(false)}
                >
                  <House aria-hidden="true" />
                  <span>{LABELS.home}</span>
                </a>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) : null}
          <WorkspaceSearch opensPalette={sidebar} />
          {sidebar ? <ExplorerRailItem /> : null}
        </SidebarMenu>
        <div
          data-slot="nav-tree-scroll"
          role="region"
          aria-label={LABELS.tree}
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain pe-3 focus-ring-inset"
        >
          <ManagedNavigation />
        </div>
        {sidebar ? (
          <SidebarMenu
            data-slot="nav-final"
            className="shrink-0 border-t border-sidebar-border pt-2"
          >
            <ManagedReviewsLink />
            <ManagedTrashLink />
          </SidebarMenu>
        ) : null}
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
