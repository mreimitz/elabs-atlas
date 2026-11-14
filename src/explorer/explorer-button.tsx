/**
 * DG-153 — the Explorer button (concept RS-11 §6.2) on the collapsed icon rail. It opens the
 * explorer on the folder it was last on (Personal's root the first time) and, once open, reads
 * "Close explorer" and closes it. The expanded sidebar has none (owner 2026-10-17): a folder's
 * name, Show in Explorer in a tree row's menu, or Ctrl/⌘+Shift+E opens it there.
 */
import { FolderOpen } from "lucide-react";
import { SidebarMenuButton, SidebarMenuItem } from "@elabs-ai/components-ui";
import { explorerActions, useExplorer } from "./explorer-store";
import { EXPLORER_LABELS } from "./explorer-labels";

/** A row of the collapsed icon rail (hidden while the sidebar is expanded). */
export function ExplorerRailItem() {
  const open = useExplorer((s) => s.open);
  const label = open ? EXPLORER_LABELS.close : EXPLORER_LABELS.open;
  return (
    <SidebarMenuItem className="hidden group-data-[collapsible=icon]:block">
      <SidebarMenuButton
        tooltip={label}
        data-explorer-button=""
        onClick={() => explorerActions.toggle()}
      >
        <FolderOpen aria-hidden="true" />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
