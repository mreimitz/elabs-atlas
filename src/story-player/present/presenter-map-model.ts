/** The studio's actual map model over the presenter's authorized, fixed session data. */
import type {
  Story,
  StoryScene,
  StorySection,
} from "../../../server/managed/story-envelope.mjs";
import { isPlaceholder, type StoryManifest } from "../manifest";
import { studioModel, type StudioModel } from "../../story-studio/studio-model";

const UNAVAILABLE = "Content unavailable";

export function presenterMapModel(
  manifest: StoryManifest,
  routeId: string | null,
  source: Story | null = null,
): StudioModel {
  // Metadata always comes from the manifest. Root source is used only for owned grouping.
  const scenes: StoryScene[] = manifest.scenes.map((scene) => ({
    id: scene.id,
    type: isPlaceholder(scene) ? "slide" : scene.type,
    title: isPlaceholder(scene) ? UNAVAILABLE : scene.title,
    line: null,
    explanation: null,
    notes: null,
    fallback: null,
    hidden: false,
    provisional: false,
    entry: {},
    beats: [],
  }));
  const sections: StorySection[] = manifest.sections.map((section) => ({
    id: section.id,
    kind: "owned",
    title: isPlaceholder(section) ? UNAVAILABLE : section.title,
    line: null,
    link: null,
    scenes: isPlaceholder(section) ? [] : [...section.scenes],
    details: isPlaceholder(section) ? [] : [...section.details],
    exits: [],
    inputs: {},
  }));
  const known = new Set([...scenes, ...sections].map((s) => s.id));
  const owned = (source?.sections ?? []).filter(
    (s) => s.kind === "owned" && s.id && !known.has(s.id),
  );
  // An owned section can contain another owned section; add ids before filtering membership.
  for (const section of owned) known.add(section.id);
  for (const section of owned)
    sections.push({
      id: section.id,
      kind: "owned",
      title: section.title,
      line: null,
      link: null,
      scenes: section.scenes.filter((id) => known.has(id)),
      details: section.details.filter((id) => known.has(id)),
      exits: [],
      inputs: {},
    });
  const current =
    manifest.routes.find((r) => r.id === routeId) ??
    manifest.routes.find((r) => r.default) ??
    manifest.routes[0];
  const routes = manifest.routes.map((route) => {
    const authored = source?.routes.find((r) => r.id === route.id);
    return {
      id: route.id,
      title: route.title,
      audience: null,
      default: route.id === current?.id,
      implicit: false,
      stops: (authored?.stops ?? route.stops).filter((id) => known.has(id)),
      optional: [],
      line: null,
    };
  });
  return studioModel({
    envelope: true,
    line: null,
    scenes,
    sections,
    connections: manifest.connections
      .filter((c) => known.has(c.from) && known.has(c.to))
      .map((c) => ({
        id: c.id,
        from: c.from,
        to: c.to,
        meaning: c.meaning,
        label: c.label,
        exit: null,
        estimate: null,
        line: null,
      })),
    routes,
    defaultRoute: current?.id ?? null,
    layout: Object.fromEntries(
      Object.entries(source?.layout ?? {}).filter(([id]) => known.has(id)),
    ),
  });
}

/** Owned sections are flattened in the runtime manifest: enter their first playable member. */
export function presenterMapTarget(
  model: StudioModel,
  key: string,
): string | null {
  const visited = new Set<string>();
  const enter = (id: string): string | null => {
    if (visited.has(id)) return null;
    visited.add(id);
    if (model.story?.scenes.some((s) => s.id === id)) return id;
    const section = model.story?.sections.find((s) => s.id === id);
    for (const child of section?.scenes ?? []) {
      const found = enter(child);
      if (found) return found;
    }
    return null;
  };
  return enter(key);
}
