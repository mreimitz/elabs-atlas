/**
 * DG-295 (a), criterion 2: the route-reachability diagnostic ("Unreachable stop") is per route,
 * the default route first, and a problem on a named route appears only under that route.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import {
  UNREACHABLE_FIX,
  routeStops,
  unreachableStops,
} from "../../src/spec/story-reachability.mjs";

const TEXT = `---
title: Reachability
story:
  scenes:
    - { type: demo, id: sc-demo, title: Demo, ref: "https://example.com/app", fallback: Picture }
    - { type: video, id: sc-vid, title: Video, src: "https://example.com/v.mp4", fallback: Picture }
  sections:
    - id: se-main
      scenes: [sc-demo, se-inner]
      exits: [done]
    - id: se-inner
      scenes: [sc-vid]
      exits: [done]
    - id: se-empty
      scenes: []
      exits: [done]
    - id: se-hollow
      scenes: [se-empty]
      exits: [done]
    - { link: "ws/00000000-0000-4000-8000-000000000001#se-x", id: in-a, exits: {} }
  routes:
    - { id: rt-side, title: Side, stops: [sc-vid, s-gone] }
    - { id: rt-main, title: Main, default: true, stops: [se-main, in-a, se-empty] }
    - { id: rt-clean, title: Clean, stops: [sc-demo, se-inner, in-a] }
    - { id: rt-hollow, title: Hollow, stops: [se-hollow] }
---
`;

const compiled = () => compileStory(TEXT, []);

test("routes come default first, then as authored", () => {
  const routes = unreachableStops(compiled().story).map((r) => [
    r.route,
    r.default,
  ]);
  assert.deepEqual(routes, [
    ["rt-main", true],
    ["rt-side", false],
    ["rt-clean", false],
    ["rt-hollow", false],
  ]);
});

test("a problem on a route appears only under that route, with its authored position", () => {
  const byRoute = new Map(
    unreachableStops(compiled().story).map((r) => [r.route, r.unreachable]),
  );
  assert.deepEqual(byRoute.get("rt-main"), [
    {
      position: 3,
      stop: "se-empty",
      cause: "empty-section",
      fix: UNREACHABLE_FIX["empty-section"],
    },
  ]);
  assert.deepEqual(byRoute.get("rt-side"), [
    {
      position: 2,
      stop: "s-gone",
      cause: "unknown",
      fix: UNREACHABLE_FIX.unknown,
    },
  ]);
  // A route of scenes, an owned section and a linked instance is reachable.
  assert.deepEqual(byRoute.get("rt-clean"), []);
  // A section holding only an empty section leads nowhere either.
  assert.deepEqual(
    byRoute.get("rt-hollow").map((u) => [u.stop, u.cause]),
    [["se-hollow", "empty-section"]],
  );
});

test("an unknown stop is the save's L-406; an empty section is caught only here", () => {
  const { diagnostics } = compiled();
  const routeStop = diagnostics.filter((d) => d.code === "L-406");
  assert.equal(routeStop.length, 1);
  assert.match(routeStop[0].message, /s-gone/);
  const mentionsEmpty = (d) =>
    d.message.includes("se-empty") || d.message.includes("se-hollow");
  assert.equal(diagnostics.filter(mentionsEmpty).length, 0);
});

test("an owned section flattens into its continuation, nested sections included", () => {
  const main = routeStops(compiled().story).find((r) => r.route === "rt-main");
  assert.deepEqual(
    main.stops.map((s) => [s.position, s.stop, s.kind, s.keys]),
    [
      [1, "se-main", "section", ["sc-demo", "sc-vid"]],
      [2, "in-a", "instance", ["in-a"]],
      [3, "se-empty", "section", []],
    ],
  );
});

test("a section cycle ends instead of looping", () => {
  const story = {
    scenes: [],
    sections: [
      { id: "se-a", kind: "owned", scenes: ["se-b"] },
      { id: "se-b", kind: "owned", scenes: ["se-a"] },
    ],
    routes: [{ id: "rt", title: "R", default: true, stops: ["se-a"] }],
    defaultRoute: "rt",
  };
  assert.deepEqual(
    unreachableStops(story)[0].unreachable.map((u) => u.cause),
    ["empty-section"],
  );
});

test("no story or no routes gives no rows", () => {
  assert.deepEqual(unreachableStops(null), []);
  assert.deepEqual(unreachableStops({ scenes: [], routes: [] }), []);
});

// DG-367 (RS-32 motion contract section 7, L-413): readiness, the manifest and the player read
// the same route. A slide a retired `hidden=true` keeps off every route is on none here either.
test("routeStops leaves out a slide the retired hidden flag keeps off every route, as effectiveStops does", async () => {
  const { readFileSync } = await import("node:fs");
  const { effectiveStops } =
    await import("../../server/managed/story-envelope.mjs");
  const { parsePresentation } =
    await import("../../server/managed/story-source.mjs");
  const fixture = new URL(
    "../../tests/fixtures/stories-rework/motion/",
    import.meta.url,
  );
  const text = readFileSync(new URL("hidden-retired.md", fixture), "utf8");
  const expected = JSON.parse(
    readFileSync(new URL("hidden-retired.expected.json", fixture), "utf8"),
  ).routed.effectiveStops;
  const { story } = compileStory(text, parsePresentation(text).slides);
  assert.deepEqual(effectiveStops(story), expected);
  const read = Object.fromEntries(
    routeStops(story).map(({ route, stops }) => [
      route,
      stops.flatMap((stop) => stop.keys),
    ]),
  );
  assert.deepEqual(read, expected);
  // Positions stay the authored ones: the stop after the retired slide keeps its place.
  const tech = routeStops(story).find(({ route }) => route === "rt-tech");
  const authored = story.routes.find(({ id }) => id === "rt-tech").stops;
  for (const { position, stop } of tech.stops)
    assert.equal(authored[position - 1], stop);
  assert.deepEqual(
    unreachableStops(story).flatMap(({ unreachable }) => unreachable),
    [],
  );
});

// DG-367: the rule lives twice, because the envelope may import only its siblings (a browser
// bundle) and this module only shared spec files: story-envelope.mjs `effectiveStops` and
// `routeStops` here. They must agree on every rework fixture that compiles.
test("routeStops and effectiveStops agree on every rework fixture that compiles", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { effectiveStops } =
    await import("../../server/managed/story-envelope.mjs");
  const { parsePresentation } =
    await import("../../server/managed/story-source.mjs");
  const root = new URL("../../tests/fixtures/stories-rework/", import.meta.url);
  let compiled = 0;
  let retired = 0;
  for (const folder of ["", "motion/", "operations/", "identity/"]) {
    const dir = new URL(folder, root);
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".md"))) {
      if (name === "README.md") continue;
      const text = readFileSync(new URL(name, dir), "utf8");
      let story = null;
      try {
        story = compileStory(text, parsePresentation(text).slides).story;
      } catch {
        story = null;
      }
      if (!story) continue;
      compiled++;
      const expected = effectiveStops(story);
      const read = Object.fromEntries(
        routeStops(story).map(({ route, stops }) => [
          route,
          stops.map(({ stop }) => stop),
        ]),
      );
      assert.deepEqual(read, expected, folder + name);
      for (const route of story.routes)
        if (expected[route.id]?.length !== route.stops.length) retired++;
    }
  }
  assert.ok(compiled >= 10, "the fixtures compile: " + compiled);
  assert.ok(
    retired > 0,
    "at least one fixture leaves a retired hidden slide out",
  );
});
