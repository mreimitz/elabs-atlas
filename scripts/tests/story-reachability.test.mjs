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
