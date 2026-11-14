import {
  createExploreSession,
  type ExploreSessionOptions,
} from "../story-player/explore/explore-session";
import { parseRoute } from "../routes/use-hash";
import { managedPath } from "../state/managed-path";
import {
  currentStorageAccount,
  onStorageAccount,
} from "../managed/account-storage";
import { modeActions, modeStore } from "./mode-store";

// Only active shell tabs retain the route chooser; never browser/account storage.
const routeChoices = new Map<
  string,
  { routeId: string; view?: string; revision?: string }
>();
onStorageAccount(() => routeChoices.clear());
modeStore.subscribe(() => {
  const { openPaths, tabPlaces } = modeStore.get();
  for (const path of routeChoices.keys())
    if (!openPaths.includes(path) || !tabPlaces[path]?.story)
      routeChoices.delete(path);
});

/** Explore replaces its URL in place, so retain that location without a hashchange/remount. */
export function createStoryReaderSession(options: ExploreSessionOptions) {
  const path = managedPath(options.manifest.story);
  const account = currentStorageAccount();
  const route = parseRoute(options.hash ?? window.location.hash);
  const choice = routeChoices.get(path);
  const session = createExploreSession({
    ...options,
    onLocationChange(hash) {
      const route = parseRoute(hash);
      if (
        account === currentStorageAccount() &&
        route.kind === "story" &&
        route.id === options.manifest.story
      )
        modeActions.rememberTabPlace(route);
      options.onLocationChange?.(hash);
    },
  });
  if (
    route.kind === "story" &&
    choice?.view === route.view &&
    choice?.revision === route.revision &&
    session.snapshot().view === "opening"
  )
    if (choice) session.selectRoute(choice.routeId);
  const stop = session.subscribe(() => {
    const routeId = session.snapshot().selectedRoute;
    const current = modeStore.get().tabPlaces[path]?.story;
    if (
      routeId &&
      current &&
      modeStore.get().openPaths.includes(path) &&
      account === currentStorageAccount()
    )
      routeChoices.set(path, {
        routeId,
        view: current.view,
        revision: current.revision,
      });
  });
  return {
    ...session,
    dispose() {
      stop();
      session.dispose();
    },
  };
}
