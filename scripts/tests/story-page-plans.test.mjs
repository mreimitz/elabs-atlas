/**
 * DG-361 package 4: the story page's map edits, React free (src/story-studio/page-plans.ts). Each
 * plan is run through the story operations so the test reads what the page would write: a stop
 * added at its column, a route's only stop kept, Blank and Copy routes, the audience, story-wide
 * Earlier and Later, a detour, and where "+" puts a new scene. The page drawing them is checked in
 * the hosted walks storyPageEditWalk and storyRouteMapEditWalk.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const plans = await load("src/story-studio/page-plans.ts");
const { readStudio } = await load("src/story-studio/studio-model.ts");
const { dispatchStoryOperations } = await load(
  "src/spec/story-ops/dispatch.ts",
);

const pilot = readFileSync(
  `${root}tests/fixtures/stories/concept-data-to-decisions.md`,
  "utf8",
);
// The pilot plus a second route with an audience and an optional stop.
const TWO = pilot.replace(
  "      stops: [s-open, s-overview, s-value, s-demo, s-evidence, s-next]\n",
  [
    "      stops: [s-open, s-overview, s-value, s-demo, s-evidence, s-next]",
    "    - title: Technical deep dive",
    "      id: rt-tech",
    "      audience: Architects",
    "      stops: [s-open, s-arch, s-engine, s-demo, s-next]",
    "      optional: [s-engine]",
    "",
  ].join("\n"),
);
assert.notEqual(TWO, pilot, "the second route is written into the pilot");

const run = (text, plan) => {
  assert.ok(plan && typeof plan === "object", `a plan, got ${plan}`);
  const result = dispatchStoryOperations(text, plan.operations);
  assert.ok(result.ok, JSON.stringify(result));
  return { text: result.text, model: readStudio(result.text) };
};
const route = (model, id) => model.story.routes.find((r) => r.id === id);

test("a stop is added at its column, after the route's stops left of it", () => {
  const model = readStudio(TWO);
  // s-value sits after s-overview; rt-tech holds s-open from the columns before it.
  const before = new Set(["s-open", "s-overview"]);
  const plan = plans.addStopAtPlan(TWO, model, "rt-tech", "s-value", before);
  const after = run(TWO, plan);
  assert.deepEqual(route(after.model, "rt-tech").stops, [
    "s-open",
    "s-value",
    "s-arch",
    "s-engine",
    "s-demo",
    "s-next",
  ]);
  assert.match(plan.done, /Added .* to Technical deep dive\./);
  // A stop already on the route, and a scene that is not the story's own top level, are refused.
  assert.equal(
    typeof plans.addStopAtPlan(TWO, model, "rt-tech", "s-arch", before),
    "string",
  );
  assert.equal(
    plans.addStopAtPlan(TWO, model, "rt-tech", "nope", before),
    plans.PAGE_PLAN_LABELS.notAStop,
  );
  assert.equal(
    plans.addStopAtPlan(TWO, model, "rt-none", "s-value", before),
    null,
  );
});

test("adding a stop to the main route keeps its continues following", () => {
  const model = readStudio(TWO);
  const before = new Set(["s-open", "s-overview", "s-value"]);
  const plan = plans.addStopAtPlan(TWO, model, "rt-exec", "s-arch", before);
  const after = run(TWO, plan);
  assert.deepEqual(route(after.model, "rt-exec").stops.slice(0, 4), [
    "s-open",
    "s-overview",
    "s-value",
    "s-arch",
  ]);
});

test("removing a stop; a route's only stop stays", () => {
  const model = readStudio(TWO);
  const plan = plans.removeStopAtPlan(TWO, model, "rt-tech", "s-engine");
  const after = run(TWO, plan);
  assert.deepEqual(route(after.model, "rt-tech").stops, [
    "s-open",
    "s-arch",
    "s-demo",
    "s-next",
  ]);
  assert.deepEqual(route(after.model, "rt-tech").optional, []);
  const lone = TWO.replace(
    "stops: [s-open, s-arch, s-engine, s-demo, s-next]\n      optional: [s-engine]",
    "stops: [s-arch]",
  );
  const message = plans.removeStopAtPlan(
    lone,
    readStudio(lone),
    "rt-tech",
    "s-arch",
  );
  assert.match(message, /only stop of Technical deep dive/);
  assert.equal(plans.onlyStopOf(readStudio(lone), "s-arch")?.id, "rt-tech");
  assert.equal(plans.onlyStopOf(model, "s-arch"), null);
});

test("New route, Blank starts at the main route's first stop with a free name", () => {
  const model = readStudio(TWO);
  const plan = plans.blankRoutePlan(TWO, model);
  const after = run(TWO, plan);
  const made = route(after.model, plan.route);
  assert.equal(made.title, "New route");
  assert.deepEqual(made.stops, ["s-open"]);
  // A second blank route is numbered.
  const again = plans.blankRoutePlan(after.text, after.model);
  assert.equal(
    route(run(after.text, again).model, again.route).title,
    "New route 2",
  );
});

test("Copy and Duplicate carry the stops, optional stops and audience", () => {
  const model = readStudio(TWO);
  const plan = plans.copyRoutePlan(TWO, model, "rt-tech");
  const after = run(TWO, plan);
  const made = route(after.model, plan.route);
  assert.equal(made.title, "Technical deep dive copy");
  assert.deepEqual(made.stops, route(model, "rt-tech").stops);
  assert.deepEqual(made.optional, ["s-engine"]);
  assert.equal(made.audience, "Architects");
  assert.equal(made.default, false);
  assert.match(plan.done, /a copy of Technical deep dive/);
  const twice = plans.copyRoutePlan(after.text, after.model, "rt-tech");
  assert.equal(
    route(run(after.text, twice).model, twice.route).title,
    "Technical deep dive copy 2",
  );
});

test("the audience is set, changed and removed; the same value is no plan", () => {
  const model = readStudio(TWO);
  const set = run(TWO, plans.audiencePlan(model, "rt-exec", "  Executives "));
  assert.equal(route(set.model, "rt-exec").audience, "Executives");
  const cleared = run(set.text, plans.audiencePlan(set.model, "rt-exec", ""));
  assert.equal(route(cleared.model, "rt-exec").audience, null);
  assert.equal(plans.audiencePlan(model, "rt-tech", "Architects"), null);
});

test("Earlier and Later trade places story-wide, as one batch", () => {
  const model = readStudio(TWO);
  // s-demo follows s-engine on rt-tech and s-value on rt-exec; the story order decides.
  const order = plans.storyOrder(model);
  const at = order.indexOf("s-demo");
  const neighbour = order[at - 1];
  const plan = plans.storyWidePlan(TWO, model, "s-demo", -1);
  assert.ok(plan, "s-demo can move earlier");
  const after = run(TWO, plan);
  const moved = plans.storyOrder(after.model);
  assert.ok(
    moved.indexOf("s-demo") < moved.indexOf(neighbour),
    `s-demo moved before ${neighbour}: ${moved.join(" ")}`,
  );
  assert.match(plan.done, /^Moved .* before /);
  // The first stop has nothing earlier.
  assert.equal(plans.storyWidePlan(TWO, model, order[0], -1), null);
});

test("a detour is an Explore connection labelled with its target", () => {
  const model = readStudio(TWO);
  const plan = plans.detourPlan(TWO, model, "s-value", "s-security");
  const after = run(TWO, plan);
  const made = after.model.story.connections.find(
    (c) => c.from === "s-value" && c.to === "s-security",
  );
  assert.equal(made.meaning, "explore");
  assert.ok(made.label, "the detour has a label");
  assert.equal(
    plans.detourPlan(TWO, model, "s-value", "s-value"),
    plans.PAGE_PLAN_LABELS.detourSelf,
  );
});

test('"+" between columns inserts after the route\'s last earlier stop', () => {
  const model = readStudio(TWO);
  assert.deepEqual(
    plans.gapInsertPoint(
      model,
      "rt-tech",
      new Set(["s-open", "s-overview", "s-value"]),
    ),
    { after: "s-open", route: "rt-tech" },
  );
  assert.deepEqual(plans.gapInsertPoint(model, "rt-exec", new Set()), {
    after: null,
    route: "rt-exec",
  });
});

test('"+" after a frame inserts right after that frame, also when the route draws a later stop earlier', () => {
  // rt-tech ends on s-value, which the main route draws in an early column: the columns left of
  // the "+" after s-arch hold s-value too, yet the new scene goes after s-arch (README v2,
  // editing 3: "+" on the line inserts after a scene), not after the route's last stop.
  const model = readStudio(
    TWO.replace(
      "stops: [s-open, s-arch, s-engine, s-demo, s-next]",
      "stops: [s-open, s-arch, s-engine, s-demo, s-next, s-value]",
    ),
  );
  assert.deepEqual(
    plans.gapInsertPoint(
      model,
      "rt-tech",
      new Set(["s-open", "s-overview", "s-value", "s-arch"]),
    ),
    { after: "s-arch", route: "rt-tech" },
  );
});

test("topLevelOf climbs owned sections; canStop takes the story's own places", () => {
  const model = readStudio(TWO);
  assert.equal(plans.topLevelOf(model, "s-value"), "s-value");
  assert.equal(plans.canStop(model, "s-value"), true);
  const nested = { ...model, parent: { a: "b", b: "c" } };
  assert.equal(plans.topLevelOf(nested, "a"), "c");
  assert.equal(plans.canStop(nested, "a"), false);
});
