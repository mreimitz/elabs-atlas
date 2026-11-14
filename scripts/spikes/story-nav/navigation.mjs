/**
 * RS-26 study 2 spike, not product code: a pure, React-free navigation model over a compiled
 * story (`compile.mjs`). Every operation takes a state and returns a new state; nothing is
 * fetched or stored. Two return models share everything except the detour memory:
 *
 * - `stack` (model A): an explicit return stack of visit frames
 *   `{ origin, beat, capture, routeIndex, via }`, keyed by runtime identity (instance path plus
 *   id). Explore pushes, Return pops, Go to / Map / route switch clear it, Back restores a
 *   snapshot of it.
 * - `derived` (model B, the study plan's alternative (c) refined with instance paths): no
 *   memory beyond the URL (scene, beat, route). Return goes to the source of the first Explore
 *   connection into the current scene; the route position is wherever the scene sits on the
 *   route.
 *
 * In both, position inside a reused section is derived from the instance path: Continue walks
 * the section's main continuation and, at its end, the section completes.
 *
 * `completion` decides what a section's end does when the section is a stop of the enclosing
 * sequence (route or outer section): `sequence-first` continues that sequence (the exit map
 * applies only off-sequence); `mapping-first` always follows the instance's completion exit map.
 */
export const MAX_FRAMES = 8;

const containers = (key) => {
  const parts = key.split("/");
  const out = [];
  for (let n = parts.length - 1; n > 0; n--)
    out.push(parts.slice(0, n).join("/"));
  return out; // innermost first
};

const routeOf = (m, s) => m.routes.find((r) => r.id === s.route) ?? null;

const routeIndexFor = (m, routeId, key, from = 0) => {
  const route = m.routes.find((r) => r.id === routeId);
  if (!route) return null;
  const top = key.split("/")[0];
  const matches = route.stops
    .map((stop, index) => ({ stop, index }))
    .filter(({ stop }) => stop.key === key || stop.key === top);
  const after = matches.find(({ index }) => index >= from);
  return (after ?? matches[0])?.index ?? null;
};

const titleOf = (m, key) => m.nodes.get(key)?.title ?? key;

export function createNavigator(
  m,
  { model = "stack", completion = "sequence-first" } = {},
) {
  const derived = model === "derived";

  const outgoing = (key, meaning) =>
    m.edges.filter((e) => e.from === key && e.meaning === meaning);

  const derivedReturn = (key) =>
    m.edges.find((e) => e.to === key && e.meaning === "explore");

  const inDetour = (s) =>
    derived
      ? Boolean(derivedReturn(s.node)) && !onRouteHere(s)
      : s.stack.length > 0;

  const onRouteHere = (s) => {
    const route = routeOf(m, s);
    if (!route || s.routeIndex == null) return false;
    const stop = route.stops[s.routeIndex];
    return (
      Boolean(stop) &&
      (stop.key === s.node || s.node.startsWith(`${stop.key}/`))
    );
  };

  const returnTarget = (s) => {
    if (derived) {
      const edge = derivedReturn(s.node);
      return edge && !onRouteHere(s)
        ? {
            origin: edge.from,
            beat: 0,
            capture: undefined,
            routeIndex: s.routeIndex,
          }
        : null;
    }
    return s.stack.at(-1) ?? null;
  };

  // Normalises a state the derived model would hold: only scene, beat and route survive.
  const settle = (s) => {
    if (!derived) return s;
    const index = routeIndexFor(m, s.route, s.node);
    return { ...s, stack: [], routeIndex: index };
  };

  /** What Continue will do: `{ kind, to?, routeIndex?, label }`, kind beat | scene | finish | return | end. */
  function successor(s, { skipBeats = false } = {}) {
    const scene = m.nodes.get(s.node);
    if (!skipBeats && scene.beats && s.beat < scene.beats - 1)
      return { kind: "beat", label: "Next reveal" };
    const detour = inDetour(s);
    let child = s.node;
    let finishing = null;
    let detached = false;
    for (const instKey of containers(s.node)) {
      const inst = m.instances.get(instKey);
      if (!inst) break;
      const index = inst.sequence.findIndex((r) => r.key === child);
      if (index === -1) {
        detached = true; // a detail member: only its own connections lead on
        break;
      }
      if (index < inst.sequence.length - 1) {
        const to = m.entryOf(inst.sequence[index + 1]);
        return finishing
          ? {
              kind: "finish",
              to,
              label: `Finish ${m.instances.get(finishing).title}`,
            }
          : { kind: "scene", to, label: "Next scene" };
      }
      // The section completes here.
      const origin = returnTarget(s);
      if (detour && origin && !origin.origin.startsWith(`${instKey}/`))
        return {
          kind: "return",
          to: origin.origin,
          label: `Return to ${titleOf(m, origin.origin)}`,
        };
      const parent = inst.parent ? m.instances.get(inst.parent) : null;
      const onSequence = parent
        ? parent.sequence.some((r) => r.key === instKey)
        : !detour && routeOf(m, s)?.stops[s.routeIndex]?.key === instKey;
      if (inst.complete && (completion === "mapping-first" || !onSequence)) {
        const to = m.entryOf(inst.complete);
        return {
          kind: "finish",
          to,
          routeIndex: routeIndexFor(m, s.route, to, s.routeIndex ?? 0),
          label: `Finish ${inst.title}`,
        };
      }
      finishing = instKey;
      child = instKey;
    }
    const finish = (to, routeIndex) =>
      finishing
        ? {
            kind: "finish",
            to,
            routeIndex,
            label: `Finish ${m.instances.get(finishing).title}`,
          }
        : { kind: "scene", to, routeIndex, label: "Next scene" };
    if (detached || detour) {
      const next = child === s.node ? outgoing(s.node, "continue")[0] : null;
      if (next) return finish(next.to, s.routeIndex);
      const origin = returnTarget(s);
      if (origin)
        return {
          kind: "return",
          to: origin.origin,
          label: `Return to ${titleOf(m, origin.origin)}`,
        };
      return { kind: "end", label: "End" };
    }
    const route = routeOf(m, s);
    if (
      route &&
      s.routeIndex != null &&
      route.stops[s.routeIndex]?.key === child
    ) {
      const next = route.stops[s.routeIndex + 1];
      return next
        ? finish(m.entryOf(next), s.routeIndex + 1)
        : { kind: "end", label: "End" };
    }
    const next = child === s.node ? outgoing(s.node, "continue")[0] : null;
    if (next) return finish(next.to, routeIndexFor(m, s.route, next.to));
    return { kind: "end", label: "End" };
  }

  const snapshot = (s, capture) => ({
    node: s.node,
    beat: s.beat,
    route: s.route,
    routeIndex: s.routeIndex,
    stack: s.stack,
    capture,
  });

  const visit = (s, to, extra = {}, capture) =>
    settle({
      ...s,
      node: to,
      beat: 0,
      history: [...s.history, snapshot(s, capture)],
      restore: undefined,
      ...extra,
    });

  const api = {
    model,
    start(routeId = m.defaultRoute) {
      const route = m.routes.find((r) => r.id === routeId);
      return settle({
        node: m.entryOf(route.stops[0]),
        beat: 0,
        route: routeId,
        routeIndex: 0,
        stack: [],
        history: [],
        entry: "start",
      });
    },

    successor,

    next(s, { capture } = {}) {
      const step = successor(s);
      if (step.kind === "beat")
        return { ...s, beat: s.beat + 1, restore: undefined };
      if (step.kind === "end") return s;
      if (step.kind === "return") return api.return(s, { capture });
      return visit(
        s,
        step.to,
        { routeIndex: step.routeIndex ?? s.routeIndex },
        capture,
      );
    },

    exploreChoices: (s) => outgoing(s.node, "explore"),

    explore(s, edgeId, { capture } = {}) {
      const choices = outgoing(s.node, "explore");
      const edge = edgeId
        ? choices.find((e) => e.id === edgeId)
        : choices.length === 1
          ? choices[0]
          : null;
      if (!edge)
        throw new Error(
          `explore: choose one of ${choices.map((e) => e.id).join(", ")}`,
        );
      if (!derived && s.stack.length >= MAX_FRAMES)
        throw new Error("explore: detour limit reached");
      const frame = {
        origin: s.node,
        beat: s.beat,
        capture,
        routeIndex: s.routeIndex,
        via: edge.id,
      };
      return visit(
        s,
        edge.to,
        { stack: derived ? [] : [...s.stack, frame] },
        capture,
      );
    },

    /** Pops one frame; the new state's `restore` is the origin's capture, unchanged. */
    return(s, { capture } = {}) {
      const frame = returnTarget(s);
      if (!frame) return s;
      return settle({
        ...s,
        node: frame.origin,
        beat: frame.beat,
        routeIndex: frame.routeIndex,
        stack: derived ? [] : s.stack.slice(0, -1),
        history: [...s.history, snapshot(s, capture)],
        restore: frame.capture,
      });
    },

    goTo(s, edgeId, { capture } = {}) {
      const edge = outgoing(s.node, "goto").find((e) => e.id === edgeId);
      if (!edge) throw new Error(`goTo: no go-to connection ${edgeId} here`);
      return visit(
        s,
        edge.to,
        { stack: [], routeIndex: routeIndexFor(m, s.route, edge.to) },
        capture,
      );
    },

    jump(s, key, { capture } = {}) {
      if (!m.nodes.has(key)) throw new Error(`jump: unknown scene ${key}`);
      return visit(
        s,
        key,
        { stack: [], routeIndex: routeIndexFor(m, s.route, key) },
        capture,
      );
    },

    /** Back over actual visits; `restore` is the capture taken when that scene was left. */
    back(s) {
      const entry = s.history.at(-1);
      if (!entry) return s;
      return settle({
        ...s,
        node: entry.node,
        beat: entry.beat,
        route: entry.route,
        routeIndex: entry.routeIndex,
        stack: entry.stack,
        history: s.history.slice(0, -1),
        restore: entry.capture,
      });
    },

    continueMain(s, { capture } = {}) {
      if (!s.stack.length) return api.next(s, { capture });
      const outer = s.stack[0];
      const base = {
        ...s,
        node: outer.origin,
        beat: outer.beat,
        routeIndex: outer.routeIndex,
        stack: [],
      };
      const step = successor(base, { skipBeats: true });
      if (step.kind === "end")
        return visit(
          s,
          outer.origin,
          { stack: [], routeIndex: outer.routeIndex },
          capture,
        );
      return visit(
        s,
        step.to,
        { stack: [], routeIndex: step.routeIndex ?? outer.routeIndex },
        capture,
      );
    },

    switchRoute(s, routeId, { capture } = {}) {
      const index = routeIndexFor(m, routeId, s.node);
      if (index != null)
        return { ...s, route: routeId, routeIndex: index, stack: [] };
      const route = m.routes.find((r) => r.id === routeId);
      return visit(
        s,
        m.entryOf(route.stops[0]),
        { route: routeId, routeIndex: 0, stack: [] },
        capture,
      );
    },

    /** Navigation operations on offer (Map and Home are chrome that is always present). */
    available(s) {
      const ops = [];
      const step = successor(s);
      if (step.kind !== "end") ops.push({ op: "continue", label: step.label });
      if (
        outgoing(s.node, "explore").length &&
        (derived || s.stack.length < MAX_FRAMES)
      )
        ops.push({
          op: "explore",
          label: outgoing(s.node, "explore")
            .map((e) => e.label)
            .join(" | "),
        });
      for (const e of outgoing(s.node, "goto"))
        ops.push({ op: "goto", label: e.label });
      const frame = returnTarget(s);
      if (frame)
        ops.push({
          op: "return",
          label: `Return to ${titleOf(m, frame.origin)}`,
        });
      if (s.history.length) ops.push({ op: "back", label: "Back" });
      if (!derived && s.stack.length)
        ops.push({ op: "continue-main", label: "Continue main story" });
      if (!s.history.length && s.entry === "deep-link") {
        ops.push({ op: "overview", label: "Story overview" });
        ops.push({ op: "start-main-route", label: "Start the main route" });
      }
      return ops;
    },

    /** `#story/<story>/<instance path>/<scene>[/<beat>]`, resolved against the manifest. */
    parseDeepLink(hash) {
      const match = /^#story\/([^/]+)\/(.+)$/.exec(hash);
      if (!match || match[1] !== m.storyKey) return null;
      const segments = match[2].split("/");
      const whole = segments.join("/");
      if (m.nodes.has(whole)) return { node: whole, beat: 0 };
      const key = segments.slice(0, -1).join("/");
      const node = m.nodes.get(key);
      if (!node) return null;
      const last = segments.at(-1);
      const beat = /^\d+$/.test(last)
        ? Number(last)
        : node.beatIds.indexOf(last);
      return beat >= 0 && beat < Math.max(node.beats, 1)
        ? { node: key, beat }
        : null;
    },

    enterDeepLink(hash) {
      const target = api.parseDeepLink(hash);
      if (!target) return null;
      return settle({
        node: target.node,
        beat: target.beat,
        route: m.defaultRoute,
        routeIndex: routeIndexFor(m, m.defaultRoute, target.node),
        stack: [],
        history: [],
        entry: "deep-link",
      });
    },

    /** The URL carries the location; the tab's session storage carries the context. */
    serialize(s) {
      const hash = `#story/${m.storyKey}/${s.node}${s.beat ? `/${s.beat}` : ""}`;
      if (derived) return { hash, session: null };
      const { route, routeIndex, stack, history, entry } = s;
      return {
        hash,
        session: JSON.stringify({
          v: 1,
          route,
          routeIndex,
          stack,
          history,
          entry,
        }),
      };
    },

    /** Restores from the tab; a missing, corrupt or stale context opens as a deep link. */
    restore(hash, session) {
      const target = api.parseDeepLink(hash);
      if (!target) return null;
      if (derived || session == null) return api.enterDeepLink(hash);
      try {
        const saved = JSON.parse(session);
        const keys = [
          ...saved.stack.map((f) => f.origin),
          ...saved.history.flatMap((h) => [
            h.node,
            ...h.stack.map((f) => f.origin),
          ]),
        ];
        if (
          saved.v !== 1 ||
          !m.routes.some((r) => r.id === saved.route) ||
          keys.some((k) => !m.nodes.has(k))
        )
          throw new Error("stale");
        const { route, routeIndex, stack, history, entry } = saved;
        return {
          node: target.node,
          beat: target.beat,
          route,
          routeIndex,
          stack,
          history,
          entry,
        };
      } catch {
        return { ...api.enterDeepLink(hash), notice: "session-discarded" };
      }
    },
  };
  return api;
}
