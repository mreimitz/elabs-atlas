/**
 * The `story` diagnostic stage (DG-287 scope 4): the codes, their severity and repair hints, the
 * one diagnostic shape every story rule reports, and the rules that need the whole story first
 * (missing ends, continues, cycles, reachability, route stops, linked exits, default route).
 * The rules that read one element at a time (ids, scene types, demo fallbacks) run while
 * story-envelope.mjs reads the envelope and report through the same `storyDiagnostic`.
 * Pure: no Node APIs, no I/O, no imports; the hosted editor runs it in the browser as the server
 * does, like story-compile.mjs.
 *
 * Exports
 * - `STORY_STAGE` the stage name, `"story"`.
 * - `STORY_CODES` every code of the stage: `{ severity, summary, repair }`.
 * - `storyDiagnostic(code, message, at)` one diagnostic: `{ code, severity, stage, message,
 *   line, sceneId?, connectionId?, routeId?, sectionId?, repair }`, keys in that order, the
 *   optional ids present only when known; `at` `{ line, sceneId, connectionId, routeId,
 *   sectionId, repair }` (a `repair` there replaces the code's default hint). A code outside
 *   the stage (the envelope's shape problems are `L-001`, stage `structure`, as front matter
 *   problems are in story-compile.mjs) takes severity `error`.
 * - `checkStoryGraph(model, { resolveSection })` the whole-story rules on the model
 *   story-envelope.mjs builds; returns diagnostics.
 */
export const STORY_STAGE = "story";

export const STORY_CODES = Object.freeze({
  "L-401": Object.freeze({
    severity: "error",
    summary: "Duplicate or malformed id.",
    repair:
      "Give the element an id of lower-case letters, digits and hyphens that no other element of the story uses, or delete its id line and save to get a new one.",
  }),
  "L-402": Object.freeze({
    severity: "error",
    summary:
      "A connection, a section member or detail or a section exit names a scene the story does not have.",
    repair:
      "Name an existing scene, section or section instance by its id, or add the missing scene.",
  }),
  "L-403": Object.freeze({
    severity: "error",
    summary: "More than one continue from a scene.",
    repair:
      "Keep one continue from this scene and make the others explore or goto.",
  }),
  "L-404": Object.freeze({
    severity: "error",
    summary: "The continue connections form a cycle.",
    repair:
      "Break the loop: make one of these continue connections explore or goto.",
  }),
  "L-405": Object.freeze({
    severity: "warn",
    summary: "A scene no route reaches.",
    repair:
      "Add the scene to a route, or connect it from a scene a route reaches.",
  }),
  "L-406": Object.freeze({
    severity: "error",
    summary: "A route stop outside the story.",
    repair:
      "Name a scene, section or section instance of this story, or remove the stop.",
  }),
  "L-407": Object.freeze({
    severity: "error",
    summary:
      "An exit its section does not declare: a shared section maps it, or a connection ends in it.",
    repair:
      "Name only exits the section declares under exits, or declare the exit there.",
  }),
  "L-408": Object.freeze({
    severity: "error",
    summary: "No default route, or more than one.",
    repair: "Mark exactly one route with default: true.",
  }),
  "L-409": Object.freeze({
    severity: "error",
    summary: "A demo scene without a static fallback.",
    repair:
      "Add a fallback: what the audience sees when the demo cannot be shown.",
  }),
  "L-410": Object.freeze({
    severity: "error",
    summary: "A scene type the registry does not know.",
    repair:
      "Use one of the scene types slide, diagram, illustration, chart, whiteboard, document-excerpt, image, demo or video.",
  }),
  "L-411": Object.freeze({
    severity: "error",
    summary: "An optional stop that is not a stop of its route.",
    repair:
      "Add the id to the route's stops, or remove it from the route's optional list.",
  }),
  "L-412": Object.freeze({
    severity: "warn",
    summary: "A layout position for an id the story does not have.",
    repair:
      "Remove the position, or name a scene, section or section instance of this story.",
  }),
  // RS-32 motion contract section 7: the Validation fix is setSceneVisibility with route "*"
  // and state "off", which removes the stops and the flag.
  "L-413": Object.freeze({
    severity: "warn",
    summary: "hidden=true in a story with routes.",
    repair: "Take the slide off the routes and remove hidden.",
  }),
  // DG-371 (RS-32 autoplay contract section 1): the scene falls back to the story's default,
  // the story's default to 8 seconds.
  "L-414": Object.freeze({
    severity: "warn",
    summary: "A duration that is not a whole number of seconds from 1 to 300.",
    repair:
      "Write the seconds as a whole number from 1 to 300, or remove the duration to use the story's default.",
  }),
  // DG-622: the scene falls back to opening the demo in a frame.
  "L-415": Object.freeze({
    severity: "warn",
    summary: "A demo's open that is not frame or tab.",
    repair:
      "Write open: frame (show the demo inside the story) or open: tab (open it in a new tab), or remove open.",
  }),
});

const AT_KEYS = ["sceneId", "connectionId", "routeId", "sectionId"];

export function storyDiagnostic(code, message, at = {}) {
  const known = STORY_CODES[code];
  const out = {
    code,
    severity: known?.severity ?? "error",
    stage: known ? STORY_STAGE : "structure",
    message,
    line: at.line ?? null,
  };
  for (const key of AT_KEYS)
    if (typeof at[key] === "string" && at[key]) out[key] = at[key];
  const repair = at.repair ?? known?.repair;
  if (repair) out.repair = repair;
  return out;
}

/**
 * The whole-story rules. `model` is story-envelope.mjs's internal model: `nodes` (id ->
 * `{ kind: "scene" | "section" | "instance", line }`), `scenes`, `sections`, `connections`,
 * `routes` (each element `{ value, at }`, `value` the compiled element and `at` the lines of
 * its parts) and `storyLine`. `resolveSection(link)` returns `{ exits: string[] }` for a
 * shared section's source, or null when it cannot be read (resolution is DG-288's: then the
 * exit rule is skipped for that link).
 */
export function checkStoryGraph(model, { resolveSection } = {}) {
  const out = [];
  const report = (code, message, at) =>
    out.push(storyDiagnostic(code, message, at));
  const { nodes } = model;
  const known = (id) => typeof id === "string" && nodes.has(id);

  // L-402: connection ends, owned section members and details, shared section exit targets.
  for (const { value: c, at } of model.connections)
    for (const end of ["from", "to"])
      if (typeof c[end] === "string" && !known(c[end]))
        report(
          "L-402",
          `Connection ${c.id ?? `on line ${at.line}`}: ${end} ${c[end]} is not a scene, section or section instance of this story.`,
          {
            line: at[end] ?? at.line,
            // The scene the connection leaves, when that end exists.
            sceneId: end === "to" && known(c.from) ? c.from : undefined,
            connectionId: c.id,
          },
        );
  for (const { value: s, at } of model.sections) {
    if (s.kind === "owned")
      s.scenes.forEach((member, index) => {
        if (!known(member))
          report(
            "L-402",
            `Section ${s.id ?? `on line ${at.line}`}: member ${member} is not a scene, section or section instance of this story.`,
            { line: at.members[index] ?? at.line, sectionId: s.id },
          );
      });
    if (s.kind === "owned")
      s.details.forEach((member, index) => {
        if (!known(member))
          report(
            "L-402",
            `Section ${s.id ?? `on line ${at.line}`}: detail ${member} is not a scene, section or section instance of this story.`,
            { line: at.details[index] ?? at.line, sectionId: s.id },
          );
      });
    else
      s.exits.forEach((exit, index) => {
        if (typeof exit.to === "string" && !known(exit.to))
          report(
            "L-402",
            `Section ${s.id ?? `on line ${at.line}`}: exit ${exit.name} goes to ${exit.to}, which is not a scene, section or section instance of this story.`,
            { line: at.exits[index] ?? at.line, sectionId: s.id },
          );
      });
  }

  // L-407: a shared section maps an exit its source does not declare.
  if (typeof resolveSection === "function")
    for (const { value: s, at } of model.sections) {
      if (s.kind !== "linked" || typeof s.link !== "string") continue;
      const source = resolveSection(s.link);
      if (!source || !Array.isArray(source.exits)) continue;
      s.exits.forEach((exit, index) => {
        if (!source.exits.includes(exit.name))
          report(
            "L-407",
            `Section ${s.id ?? `on line ${at.line}`} maps exit ${exit.name}; ${s.link} declares ${source.exits.length ? source.exits.join(", ") : "no exits"}.`,
            { line: at.exits[index] ?? at.line, sectionId: s.id },
          );
      });
    }

  // L-407: a connection ends in an exit no owned section that holds its `from` declares.
  for (const { value: c, at } of model.connections) {
    if (typeof c.exit !== "string" || !known(c.from)) continue;
    const holders = model.sections.filter(
      ({ value: s }) =>
        s.kind === "owned" &&
        (s.scenes.includes(c.from) || s.details.includes(c.from)),
    );
    if (holders.some(({ value: s }) => s.exits.some((e) => e.name === c.exit)))
      continue;
    report(
      "L-407",
      holders.length
        ? `Connection ${c.id ?? `on line ${at.line}`} ends in exit ${c.exit}, which ${holders.map(({ value: s }) => s.id ?? "its section").join(" and ")} does not declare.`
        : `Connection ${c.id ?? `on line ${at.line}`} ends in exit ${c.exit}, but ${c.from} is in no section of this story.`,
      {
        line: at.exit ?? at.line,
        sceneId: c.from,
        connectionId: c.id,
        sectionId: holders.length === 1 ? holders[0].value.id : undefined,
      },
    );
  }

  // L-403: more than one continue from a scene (one ending in an exit counts); L-404: a
  // continue cycle (exits leave the section, so only scene ends take part).
  const leaving = model.connections.filter(
    ({ value: c }) =>
      c.meaning === "continue" &&
      known(c.from) &&
      (known(c.to) || typeof c.exit === "string"),
  );
  const continues = leaving.filter(({ value: c }) => known(c.to));
  const firstContinue = new Map();
  for (const { value: c, at } of leaving) {
    if (!firstContinue.has(c.from)) {
      firstContinue.set(c.from, c);
      continue;
    }
    const first = firstContinue.get(c.from);
    report(
      "L-403",
      `${c.from} has more than one continue: ${first.id ?? "a connection"} and ${c.id ?? `the connection on line ${at.line}`}.`,
      { line: at.line, sceneId: c.from, connectionId: c.id },
    );
  }
  const next = new Map();
  for (const entry of continues) {
    const list = next.get(entry.value.from) ?? [];
    list.push(entry);
    next.set(entry.value.from, list);
  }
  const state = new Map(); // id -> "open" | "done"
  const path = [];
  const visit = (id) => {
    state.set(id, "open");
    path.push(id);
    for (const entry of next.get(id) ?? []) {
      const to = entry.value.to;
      if (state.get(to) === "open") {
        // The connection that closes the loop is reported, once per loop found.
        const loop = [...path.slice(path.indexOf(to)), to];
        report("L-404", `The continue connections loop: ${loop.join(" → ")}.`, {
          line: entry.at.line,
          sceneId: to,
          connectionId: entry.value.id,
        });
      } else if (!state.has(to)) visit(to);
    }
    path.pop();
    state.set(id, "done");
  };
  for (const { value: c } of continues) if (!state.has(c.from)) visit(c.from);

  // L-406: a route stop outside the story; L-408: the default route count.
  for (const { value: r, at } of model.routes)
    r.stops.forEach((stop, index) => {
      if (typeof stop === "string" && !known(stop))
        report(
          "L-406",
          `Route ${r.id ?? r.title ?? `on line ${at.line}`}: stop ${stop} is not a scene, section or section instance of this story.`,
          { line: at.stops[index] ?? at.line, routeId: r.id },
        );
    });
  // L-411: an optional stop must be a stop of its route.
  for (const { value: r, at } of model.routes)
    (r.optional ?? []).forEach((stop, index) => {
      if (!r.stops.includes(stop))
        report(
          "L-411",
          `Route ${r.id ?? r.title ?? `on line ${at.line}`}: optional stop ${stop} is not one of its stops.`,
          { line: at.optional?.[index] ?? at.line, routeId: r.id },
        );
    });
  const defaults = model.routes.filter(({ value: r }) => r.default === true);
  if (!defaults.length)
    report(
      "L-408",
      model.routes.length
        ? "No route is the default route."
        : "The story has no route.",
      { line: model.routesLine ?? model.storyLine },
    );
  for (const { value: r, at } of defaults.slice(1))
    report(
      "L-408",
      `Route ${r.id ?? r.title ?? `on line ${at.line}`} is a second default route (the first is ${defaults[0].value.id ?? defaults[0].value.title}).`,
      { line: at.default ?? at.line, routeId: r.id },
    );

  // L-405: a scene no route reaches, through stops, section members, exits and connections.
  const reached = new Set();
  const queue = [];
  const reach = (id) => {
    if (known(id) && !reached.has(id)) {
      reached.add(id);
      queue.push(id);
    }
  };
  const members = new Map();
  for (const { value: s } of model.sections)
    if (s.id)
      members.set(
        s.id,
        s.kind === "owned"
          ? [...s.scenes, ...s.details]
          : s.exits.map((exit) => exit.to),
      );
  const outgoing = new Map();
  for (const { value: c } of model.connections) {
    if (typeof c.to !== "string") continue;
    const list = outgoing.get(c.from) ?? [];
    list.push(c.to);
    outgoing.set(c.from, list);
  }
  // A retired hidden slide (L-413) is off every route, so its stops reach nothing.
  for (const { value: r } of model.routes)
    for (const stop of r.stops)
      if (model.retiredHidden?.has(stop) !== true) reach(stop);
  while (queue.length) {
    const id = queue.shift();
    for (const to of members.get(id) ?? []) reach(to);
    for (const to of outgoing.get(id) ?? []) reach(to);
  }
  // In every envelope with routes, rt-default among them, a hidden slide raises L-413 instead of
  // L-405 (RS-32 motion contract section 7): it is off every route by that flag, which L-413
  // asks to replace. Every other scene keeps the rule.
  const retired = (s) =>
    s.type === "slide" &&
    s.hidden === true &&
    model.retiredHidden?.has(s.id) === true;
  for (const { value: s, at } of model.scenes)
    if ((!s.id || !reached.has(s.id)) && !retired(s))
      report(
        "L-405",
        `Scene ${s.id ?? `on line ${at.line}`} is on no route and no connection from a route leads to it.`,
        { line: at.line, sceneId: s.id },
      );
  return out;
}

/**
 * DG-294: the section reuse rules, reported by story-compile.mjs `compileStorySections` (the
 * section instance tree). Kept apart from STORY_CODES because they need the linked sources'
 * text, which the envelope pass alone never reads. L-501..L-504 are `story` stage; nesting
 * beyond the budget and a link cycle reuse the resolver's `references` codes L-314 and L-312
 * (story-resolution.mjs), here with the budget and the cycle path in the message.
 */
export const SECTION_DEPTH_BUDGET = 3;

export const SECTION_CODES = Object.freeze({
  "L-501": Object.freeze({
    severity: "error",
    stage: STORY_STAGE,
    summary:
      "A section's member scenes are not one connected set: a part is linked to none of the rest.",
    repair:
      "Connect the scenes named to the rest of the section, or leave them out of it.",
  }),
  "L-502": Object.freeze({
    severity: "error",
    stage: STORY_STAGE,
    summary:
      "A section instance is incomplete: an input its section requires is empty.",
    repair: "Fill the input named on the section instance.",
  }),
  "L-503": Object.freeze({
    severity: "error",
    stage: STORY_STAGE,
    summary:
      "A section instance sets an input its section does not declare, or a value of the wrong type.",
    repair:
      "Set only the inputs the section declares: text as text, an asset as a ws/ reference.",
  }),
  "L-504": Object.freeze({
    severity: "warn",
    stage: STORY_STAGE,
    summary:
      "A section instance is a stop of a sequence, but its completion exit leads elsewhere: Continue follows the sequence.",
    repair:
      "Map the completion exit to the next stop, or take the instance off the sequence if the exit should apply.",
  }),
  "L-312": Object.freeze({
    severity: "error",
    stage: "references",
    summary: "Shared sections form a cycle.",
    repair: "Remove one link of the cycle named.",
  }),
  "L-314": Object.freeze({
    severity: "error",
    stage: "references",
    summary: `Shared sections nest deeper than ${SECTION_DEPTH_BUDGET} levels.`,
    repair: `Link the innermost section from a shallower level; sections nest at most ${SECTION_DEPTH_BUDGET} levels.`,
  }),
});

/** One section reuse diagnostic, the shape of `storyDiagnostic` with the code's own stage. */
export function sectionDiagnostic(code, message, at = {}) {
  const known = SECTION_CODES[code];
  if (!known) throw new RangeError(`${code} is not a section reuse code.`);
  const out = {
    code,
    severity: known.severity,
    stage: known.stage,
    message,
    line: at.line ?? null,
  };
  for (const key of AT_KEYS)
    if (typeof at[key] === "string" && at[key]) out[key] = at[key];
  out.repair = at.repair ?? known.repair;
  return out;
}
