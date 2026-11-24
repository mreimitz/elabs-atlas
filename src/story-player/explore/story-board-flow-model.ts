/**
 * DG-413 (RS-32 v2 README, "Flow tab"): the story page's third tab, as data. Which route the
 * canvas draws (every route, plus the whole story's free map, owner decision 2026-11-24), which
 * of its three things the Edit inspector shows for the studio's selection, and the words. React
 * free, so the board, its hosts and the unit tests read the same rules.
 */
import type { StudioModel } from "../../story-studio/studio-model";

/** The chooser's value for the whole story: the free story map, not one route's line. */
export const WHOLE_STORY = "__whole";

export const FLOW_LABELS = {
  flow: "Flow",
  route: "Route on the canvas",
  wholeStory: "Whole story",
  main: "Main",
  newRoute: "New route",
  play: "Play",
  routeHeading: "Route",
  name: "Name",
  forWhom: "For",
  forPrompt: "Who is it for?",
  mainRoute: "Main route",
  mainHint: "Play on the story page",
  duplicateRoute: "Duplicate route",
  deleteRoute: "Delete route",
  tip: "Drag a scene along the line to move it. Drag one from below onto the line to add it, or under a scene to hang it there as a detour. Drag from a scene's right edge to another scene to link them. Select a connection to change or delete it.",
  link: "Link",
  kind: "Kind",
  next: "Next",
  detour: "Detour",
  label: "Label readers see",
  labelPrompt: "Words on the link",
  from: "From",
  to: "To",
  deleteLink: "Delete link",
  close: "Close",
  kindLine: {
    continue: "goes on to the next scene",
    explore: "opens, then returns",
    goto: "jumps, does not return",
  },
  linkTip: (from: string, label: string | null, meaning: FlowMeaning) =>
    meaning === "continue"
      ? `After “${from}” readers go on here. Deleting the link keeps both scenes.`
      : meaning === "explore"
        ? `On “${from}” readers get “${label ?? ""}”, which opens here and comes back. Deleting the link keeps both scenes.`
        : `On “${from}” readers get “${label ?? ""}”, which jumps here. Deleting the link keeps both scenes.`,
  shelfTitle: (route: string) => `Not on ${route}`,
  shelfHint: "drag onto the line to add, below a scene to make a detour",
  shelfAdd: (title: string, route: string) => `Add ${title} to ${route}`,
  shelfTip: "Add to route",
  added: (route: string) => `Added to ${route}`,
  retarget: "Change where the link goes",
} as const;

/** The link kinds the inspector offers, in its order, with the story's meanings. */
export type FlowMeaning = "continue" | "explore" | "goto";
export const FLOW_KINDS: readonly { meaning: FlowMeaning; label: string }[] = [
  { meaning: "continue", label: FLOW_LABELS.next },
  { meaning: "explore", label: FLOW_LABELS.detour },
  { meaning: "goto", label: FLOW_LABELS.link },
];

/** What the chooser needs of a route. */
export interface FlowRouteLike {
  readonly id: string;
  readonly title: string;
  readonly main: boolean;
}

export interface FlowRouteOption {
  readonly value: string;
  readonly label: string;
}

/** Every route in the story's order ("Full walkthrough · Main"), then "Whole story". */
export function flowRouteOptions(
  routes: readonly FlowRouteLike[],
): FlowRouteOption[] {
  return [
    ...routes.map((route) => ({
      value: route.id,
      label: route.main ? `${route.title} · ${FLOW_LABELS.main}` : route.title,
    })),
    { value: WHOLE_STORY, label: FLOW_LABELS.wholeStory },
  ];
}

/**
 * The route the canvas draws: the one chosen when it still exists (or the whole story), else the
 * page's selected route, else the main route, else the first; the whole story when there is none.
 */
export function chosenFlowRoute(
  routes: readonly FlowRouteLike[],
  chosen: string | null | undefined,
  selected: string | null | undefined,
): string {
  const exists = (id: string | null | undefined): id is string =>
    Boolean(id) && routes.some((route) => route.id === id);
  if (chosen === WHOLE_STORY) return WHOLE_STORY;
  if (exists(chosen)) return chosen;
  if (exists(selected)) return selected;
  return routes.find((route) => route.main)?.id ?? routes[0]?.id ?? WHOLE_STORY;
}

/** The inspector's three things (README, Flow tab, point 6). */
export type FlowInspectorMode = "route" | "scene" | "link";

/**
 * A selected connection shows the link, a selected scene shows the scene, anything else
 * (nothing, a section, a line that is only the route's order) shows the route.
 */
export function flowInspectorMode(
  model: Pick<StudioModel, "story"> | null,
  selection: string | null,
): FlowInspectorMode {
  if (!selection || !model?.story) return "route";
  const connection = model.story.connections.find((c) => c.id === selection);
  if (connection?.id && connection.meaning) return "link";
  if (model.story.scenes.some((scene) => scene.id === selection))
    return "scene";
  return "route";
}
