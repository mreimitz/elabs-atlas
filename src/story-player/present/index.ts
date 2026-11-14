/**
 * Present (DG-291): the mount API the hosted story page uses.
 *
 * Presenter tab (`#story/<id>[/<scene>[/<beat>]]&present`, or `&rehearse` for Rehearse):
 *
 *   const session = createPresenterSession({ manifest, adapterFor, hash: location.hash,
 *     rehearse, planned, detourMinutes, refetch });
 *   await session.start();
 *   <PresenterView session={session} audienceUrl={audienceHref} renderNotes={md} onEnd={back} />
 *
 * Audience window (opened by "Open audience window" with `noopener`, same origin, its own
 * signed-in session and its own manifest fetch):
 *
 *   const { follower, unmount } = mountAudienceWindow(root, { storyId, manifest, adapterFor,
 *     refetch });
 *
 * `adapterFor(scene, signals)` is the page's DG-290 / DG-223 adapter factory; the signals carry
 * Leave demo (continue) and a canvas's own beat. Nothing here writes to the server (S16).
 */
export {
  createPresenterSession,
  storyHashOf,
  PRESENT_PARAM,
  REHEARSE_PARAM,
  type PresenterSession,
  type PresenterSessionOptions,
  type PresenterSnapshot,
} from "./presenter-session";
export { PresenterView, type PresenterViewProps } from "./presenter-view";
export {
  AudienceWindow,
  createAudienceFollower,
  mountAudienceWindow,
  withoutNotes,
  type AudienceFollower,
  type AudienceOptions,
} from "./audience-window";
export { PRESENT_LABELS, nextActionLabel, routePosition } from "./labels";
export { PRESENT_KEYS, presentKeyOperation } from "./present-keys";
