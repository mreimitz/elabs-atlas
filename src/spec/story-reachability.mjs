/**
 * DG-295 (a): route reachability, the "Unreachable stop" readiness class. A pure diagnostic over
 * a compiled `story:` envelope (server/managed/story-envelope.mjs `compileStory(...).story`):
 * no Node APIs, no I/O, no imports, React free. One function serves every surface that reports
 * it: the readiness report (server/managed/story-readiness.mjs), MCP `story` (verb validate)
 * (server/managed/story-validation.mjs) and the studio, so they cannot disagree.
 *
 * What "unreachable" means here. A route's Continue follows its stops in order (the story
 * navigation controller, src/story-player/navigation.ts), and the studio draws a route step
 * without a connection as valid ("This line shows the order of the route, not a connection").
 * So a missing connection between two stops does not strand anyone, and is not reported. A stop
 * is unreachable when there is nothing to arrive at:
 *
 * - `unknown`: the stop names no scene, section or section instance of the story (the save
 *   refuses this as L-406; a text checked before saving, or a stored revision older than the
 *   rule, still has it);
 * - `empty-section`: the stop is an owned section whose continuation leads to no scene or
 *   instance (it is empty, or holds only unknown ids or sections that are themselves empty).
 *
 * A shared section instance is reachable here: what its source holds is the resolver's to say
 * (unavailable, restricted, over budget), not the envelope's.
 *
 * Exports
 * - `UNREACHABLE_FIX` the repair sentence per cause.
 * - `routeStops(story)` per route, default route first, then the others in authored order:
 *   `{ route, title, default, stops: [{ position, stop, kind, keys }] }`. `position` is the
 *   stop's 1-based place in the route as authored, `kind` `"scene" | "instance" | "section" |
 *   null` and `keys` the scene and instance ids the stop opens, in order (an owned section
 *   flattened into its continuation, nested owned sections included, details excluded, as the
 *   resolver flattens a route). A slide whose retired `hidden=true` keeps it off every route
 *   (RS-32 motion contract section 7, L-413) is left out, as the manifest's routes leave it out
 *   (server/managed/story-envelope.mjs `effectiveStops`): it is a backup scene, reached through a
 *   connection only. A slides-only story's route already leaves its hidden slides out.
 * - `unreachableStops(story)` per route in the same order: `{ route, title, default,
 *   unreachable: [{ position, stop, cause, fix }] }`. Empty `unreachable` when every stop can
 *   be reached. A story without routes gives `[]`.
 */

export const UNREACHABLE_FIX = Object.freeze({
  unknown:
    "Fix the route: remove this stop, or name a scene, section or section instance of this story.",
  "empty-section":
    "Add a scene to this section, or remove the section from the route.",
});

const isId = (value) => typeof value === "string" && value.length > 0;

/** The routes of `story`, the default route first, then the rest as authored. */
function orderedRoutes(story) {
  const routes = (story?.routes ?? []).filter((route) => isId(route?.id));
  const fallback = routes.find((route) => route.default === true)?.id ?? null;
  const defaultId = isId(story?.defaultRoute) ? story.defaultRoute : fallback;
  return [
    ...routes.filter((route) => route.id === defaultId),
    ...routes.filter((route) => route.id !== defaultId),
  ].map((route) => ({ route, isDefault: route.id === defaultId }));
}

function indexOf(story) {
  const scenes = new Set(
    (story?.scenes ?? []).map((scene) => scene?.id).filter(isId),
  );
  const sections = new Map(
    (story?.sections ?? [])
      .filter((section) => isId(section?.id))
      .map((section) => [section.id, section]),
  );
  return { scenes, sections };
}

/** The scene and instance ids `id` opens: itself, or an owned section's continuation. */
function keysOf(index, id, seen = new Set()) {
  if (index.scenes.has(id)) return [id];
  const section = index.sections.get(id);
  if (!section) return [];
  if (section.kind === "linked") return [id];
  if (seen.has(id)) return [];
  seen.add(id);
  return (section.scenes ?? []).flatMap((member) =>
    keysOf(index, member, seen),
  );
}

function kindOf(index, id) {
  if (index.scenes.has(id)) return "scene";
  const section = index.sections.get(id);
  if (!section) return null;
  return section.kind === "linked" ? "instance" : "section";
}

/**
 * The slides a retired `hidden=true` keeps off every route: the same rule as
 * `effectiveStops` (server/managed/story-envelope.mjs), which this pure module cannot import.
 */
function retiredHidden(story) {
  const routed = story?.envelope === true && (story?.routes ?? []).length > 0;
  return new Set(
    routed
      ? (story.scenes ?? [])
          .filter((scene) => scene?.type === "slide" && scene.hidden)
          .map((scene) => scene.id)
      : [],
  );
}

export function routeStops(story) {
  const index = indexOf(story);
  const off = retiredHidden(story);
  return orderedRoutes(story).map(({ route, isDefault }) => ({
    route: route.id,
    title: typeof route.title === "string" ? route.title : "",
    default: isDefault,
    stops: (route.stops ?? [])
      .map((stop, at) => ({
        position: at + 1,
        stop: typeof stop === "string" ? stop : String(stop ?? ""),
        kind: isId(stop) ? kindOf(index, stop) : null,
        keys: isId(stop) ? keysOf(index, stop) : [],
      }))
      .filter(({ stop }) => !off.has(stop)),
  }));
}

export function unreachableStops(story) {
  return routeStops(story).map(({ stops, ...route }) => ({
    ...route,
    unreachable: stops
      .filter((stop) => stop.keys.length === 0)
      .map(({ position, stop, kind }) => {
        const cause = kind === "section" ? "empty-section" : "unknown";
        return { position, stop, cause, fix: UNREACHABLE_FIX[cause] };
      }),
  }));
}
