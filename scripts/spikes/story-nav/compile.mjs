/**
 * RS-26 study 2 spike, not product code: compiles a story fixture (the study-1 `story:` front
 * matter envelope plus DG-221 slides) into the runtime structure the navigation prototype walks.
 * Runtime identity is the instance path plus the element id (study 1): `s-open`,
 * `in-first/s-why`, `in-plat/in-pgov/s-how`.
 *
 * Proposed grammar the fixtures add on top of study 1's draft (for DG-287/DG-294 to confirm):
 * a section's `scenes` list is its main continuation in order; `details` lists member scenes
 * reached only by Explore; a connection may end in `exit: <name>` instead of `to:`, and the
 * consuming instance maps that exit in its `exits` map. The completion exit is `done` (the
 * study-1 fixtures) or `complete` (DG-294's word).
 */
import { parsePresentation } from "../../../server/managed/story-source.mjs";

export const MAX_INSTANCE_DEPTH = 3; // the document include budget DG-294 starts from
export const COMPLETION_EXITS = Object.freeze(["done", "complete"]);

/** Reads one story source into its envelope and its scene table. */
export function readStory(text) {
  const parsed = parsePresentation(text);
  const data = parsed.frontMatter?.data ?? {};
  const envelope = data.story ?? {};
  const scenes = new Map();
  for (const slide of parsed.slides) {
    const id = slide.attributes?.id;
    if (id)
      scenes.set(id, {
        id,
        type: "slide",
        title: slide.title?.text ?? id,
        beats: 0,
      });
  }
  for (const scene of envelope.scenes ?? []) {
    // A slide scene's entry only adds its reader explanation to the slide of its id.
    if (scene.type === "slide") continue;
    scenes.set(scene.id, {
      id: scene.id,
      type: scene.type,
      title: scene.title ?? scene.id,
      beats: (scene.beats ?? []).length,
      beatIds: (scene.beats ?? []).map(
        (beat, index) => beat.id ?? `beat-${index}`,
      ),
    });
  }
  const sections = new Map((envelope.sections ?? []).map((s) => [s.id, s]));
  // Fixtures written before the save pass lack connection and route ids; the spike numbers them.
  const connections = (envelope.connections ?? []).map((c, index) => ({
    ...c,
    id: c.id ?? `cn-${index}`,
  }));
  const routes = (envelope.routes ?? []).map((r, index) => ({
    ...r,
    id: r.id ?? `rt-${index}`,
  }));
  return { title: data.title ?? "", scenes, sections, connections, routes };
}

const join = (path, id) => (path ? `${path}/${id}` : id);

/**
 * Compiles `storyKey` with `load(key)` returning a source text. Returns
 * `{ storyKey, title, nodes, instances, edges, routes, defaultRoute, diagnostics }`:
 * - `nodes` Map key → `{ key, id, path, title, beats, beatIds }`
 * - `instances` Map key → `{ key, id, title, parent, sequence, details, complete, exits }`
 *   where `sequence` and `details` hold member refs `{ kind: "node" | "instance", key }`
 * - `edges` `[{ id, from, to, meaning, label, via }]` (a `via` names the instance whose exit
 *   the edge leaves through)
 */
export function compileStory(storyKey, load) {
  const diagnostics = [];
  const nodes = new Map();
  const instances = new Map();
  const edges = [];
  const cache = new Map();
  const story = (key) => {
    if (!cache.has(key)) cache.set(key, readStory(load(key)));
    return cache.get(key);
  };

  const addNode = (path, scene) => {
    const key = join(path, scene.id);
    nodes.set(key, {
      key,
      id: scene.id,
      path,
      title: scene.title,
      beats: scene.beats,
      beatIds: scene.beatIds ?? [],
    });
    return { kind: "node", key };
  };

  const placeholder = (path, id, title) => {
    const key = join(path, id);
    nodes.set(key, {
      key,
      id,
      path,
      title,
      beats: 0,
      beatIds: [],
      unavailable: true,
    });
    return { kind: "node", key };
  };

  // Resolves an id inside one story at one instance path. `chain` lists the links being
  // instantiated, for cycle detection.
  const resolve = (ctx, id, chain) => {
    const src = story(ctx.storyKey);
    if (src.scenes.has(id)) {
      const key = join(ctx.path, id);
      return nodes.has(key)
        ? { kind: "node", key }
        : addNode(ctx.path, src.scenes.get(id));
    }
    const section = src.sections.get(id);
    if (section?.link) {
      const key = join(ctx.path, id);
      if (instances.has(key)) return { kind: "instance", key };
      if (nodes.has(key)) return { kind: "node", key };
      return instantiate(ctx, section, chain);
    }
    diagnostics.push({
      code: "unresolved",
      story: ctx.storyKey,
      path: ctx.path,
      id,
    });
    return null;
  };

  const instantiate = (ctx, def, chain) => {
    const key = join(ctx.path, def.id);
    const depth = key.split("/").length;
    if (depth > MAX_INSTANCE_DEPTH) {
      diagnostics.push({
        code: "depth",
        key,
        depth,
        budget: MAX_INSTANCE_DEPTH,
      });
      return placeholder(ctx.path, def.id, "Unavailable section");
    }
    if (chain.includes(def.link)) {
      diagnostics.push({ code: "cycle", key, cycle: [...chain, def.link] });
      return placeholder(ctx.path, def.id, "Unavailable section");
    }
    const [ref, sectionId] = def.link.split("#");
    const src = story(ref);
    const section = src.sections.get(sectionId);
    if (!section || section.link) {
      diagnostics.push({ code: "unresolved-link", key, link: def.link });
      return placeholder(ctx.path, def.id, "Unavailable section");
    }
    const instance = {
      key,
      id: def.id,
      story: ref,
      title: def.title ?? section.title,
      parent: ctx.path,
      sequence: [],
      details: [],
      complete: null,
      exits: {},
      declaredExits: section.exits ?? [],
    };
    instances.set(key, instance);
    const inner = { storyKey: ref, path: key };
    const innerChain = [...chain, def.link];
    instance.sequence = (section.scenes ?? [])
      .map((id) => resolve(inner, id, innerChain))
      .filter(Boolean);
    instance.details = (section.details ?? [])
      .map((id) => resolve(inner, id, innerChain))
      .filter(Boolean);
    const members = new Set([
      ...(section.scenes ?? []),
      ...(section.details ?? []),
    ]);
    const exitEdges = [];
    for (const c of src.connections) {
      if (!members.has(c.from)) continue;
      const from = resolve(inner, c.from, innerChain);
      if (!from || from.kind !== "node") continue;
      if (c.exit) exitEdges.push({ ...c, from: from.key });
      else if (members.has(c.to)) {
        const to = resolve(inner, c.to, innerChain);
        if (to)
          edges.push({
            id: join(key, c.id),
            from: from.key,
            to: entryOf(to),
            meaning: c.meaning,
            label: c.label,
            via: null,
          });
      }
    }
    // The consumer's exit map is written in the consumer's coordinates (ctx).
    for (const [name, target] of Object.entries(def.exits ?? {})) {
      const ref2 = target ? resolve(ctx, target, chain) : null;
      instance.exits[name] = ref2;
      if (COMPLETION_EXITS.includes(name)) instance.complete = ref2;
    }
    for (const e of exitEdges) {
      const target = instance.exits[e.exit];
      if (!target) {
        diagnostics.push({ code: "exit-unmapped", key, exit: e.exit });
        continue;
      }
      edges.push({
        id: join(key, e.id),
        from: e.from,
        to: entryOf(target),
        meaning: e.meaning,
        label: e.label,
        via: key,
      });
    }
    return { kind: "instance", key };
  };

  const entryOf = (ref) => {
    if (ref.kind === "node") return ref.key;
    const instance = instances.get(ref.key);
    return entryOf(instance.sequence[0]);
  };

  const top = { storyKey, path: "" };
  const src = story(storyKey);
  for (const scene of src.scenes.values()) resolve(top, scene.id, []);
  for (const section of src.sections.values())
    if (section.link) resolve(top, section.id, []);
  for (const c of src.connections) {
    const from = resolve(top, c.from, []);
    const to = c.to ? resolve(top, c.to, []) : null;
    if (from?.kind === "node" && to)
      edges.push({
        id: c.id,
        from: from.key,
        to: entryOf(to),
        meaning: c.meaning,
        label: c.label,
        via: null,
      });
  }
  const routes = src.routes.map((r) => ({
    id: r.id,
    title: r.title,
    default: Boolean(r.default),
    stops: r.stops.flatMap((id) => {
      const owned = src.sections.get(id);
      if (owned && !owned.link)
        return (owned.scenes ?? [])
          .map((sid) => resolve(top, sid, []))
          .filter(Boolean);
      const ref = resolve(top, id, []);
      return ref ? [ref] : [];
    }),
  }));

  // An instance that is a stop of a sequence (route or enclosing section) and whose completion
  // exit points somewhere other than that sequence's next stop: both rules cannot hold.
  const checkSequence = (where, stops) =>
    stops.forEach((stop, index) => {
      if (stop.kind !== "instance") return;
      const mapped = instances.get(stop.key).complete;
      const next = stops[index + 1] ?? null;
      if (mapped && mapped.key !== next?.key)
        diagnostics.push({
          code: "exit-route-mismatch",
          where,
          key: stop.key,
          mapped: mapped.key,
          next: next?.key ?? null,
        });
    });
  for (const r of routes) checkSequence(r.id, r.stops);
  for (const i of instances.values()) checkSequence(i.key, i.sequence);

  return {
    storyKey,
    title: src.title,
    nodes,
    instances,
    edges,
    routes,
    defaultRoute: (routes.find((r) => r.default) ?? routes[0])?.id ?? null,
    diagnostics,
    entryOf,
  };
}
