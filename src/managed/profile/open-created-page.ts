/**
 * DG-315 (2026-11-05): a new project or product opens exactly what a click on its item opens
 * under the one-item rule (`explorer-browser.tsx`'s `open`): its page (`profilePageOf`), with the
 * explorer closed and the page's tab focused. Never its folder, which the explorer would only
 * turn back into its parent with it selected.
 */
import { explorerActions } from "../../explorer/explorer-store";
import { navigate, type Route } from "../../routes/use-hash";
import { focusDocTab } from "../../shell/focus";
import { managedPath } from "../../state/managed-path";
import type { ManagedFolder } from "../guards";
import { profilePageOf } from "./profile-folder";

/** What the server sends back for a new project or product: its folder and its page's file. */
export interface CreatedProfile {
  folder: Pick<ManagedFolder, "profile">;
  document: { id: string };
}

/** How a page opens; the app's own by default, a recording in tests. */
export interface PageOpener {
  navigate(route: Route): void;
  closeExplorer(): void;
  focusTab(path: string): void;
}

const APP_OPENER: PageOpener = {
  navigate,
  closeExplorer: () => explorerActions.close(),
  focusTab: focusDocTab,
};

/** The page a new project or product opens: its folder's page, else the file made with it. */
export function createdPageId(created: CreatedProfile): string {
  return profilePageOf(created.folder) ?? created.document.id;
}

/** Open a new project's or product's page as a click on its item does. */
export function openCreatedPage(
  created: CreatedProfile,
  opener: PageOpener = APP_OPENER,
): void {
  openProfilePage(createdPageId(created), opener);
}

/** Open the page `id` (a project's or product's file) as a click on its item does. */
export function openProfilePage(
  id: string,
  opener: PageOpener = APP_OPENER,
): void {
  opener.navigate({ kind: "managed", view: "document", id });
  opener.closeExplorer();
  opener.focusTab(managedPath(id));
}
