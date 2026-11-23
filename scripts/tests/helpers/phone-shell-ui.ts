/**
 * DG-422: the published UI package as the shell's bar, tabs and menus see it in the phone shell
 * tests. Menus render inline (`document-export-menu-ui.ts`), and `globalThis.__exportMenuPhone`
 * stands in for a phone's width in `useIsMobile` and in the sidebar's `isMobile` alike.
 */
import { createElement as h, type ReactNode } from "react";
import { useSidebar as packageUseSidebar } from "@elabs-ai/components-ui";

export * from "./document-export-menu-ui";

// The menu parts the export menu tests never meet, inline too: an item outside a real menu
// would throw.
const inline =
  (slot: string, role?: string) =>
  ({ children }: { children?: ReactNode }) =>
    h("div", { "data-test-menu": slot, role }, children);
export const DropdownMenuRadioGroup = inline("group", "group");
export const DropdownMenuRadioItem = inline("item", "menuitemradio");
export const DropdownMenuShortcut = inline("shortcut");
export const DropdownMenuPortal = inline("portal");

export function useSidebar(): ReturnType<typeof packageUseSidebar> {
  const sidebar = packageUseSidebar();
  return {
    ...sidebar,
    isMobile: Boolean(
      (globalThis as { __exportMenuPhone?: boolean }).__exportMenuPhone,
    ),
  };
}
