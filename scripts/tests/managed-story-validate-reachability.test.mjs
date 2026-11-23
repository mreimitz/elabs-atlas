/**
 * DG-295 criterion 10: the hosted MCP story verb validate answers `reachability`, the studio
 * readiness report's Unreachable stop rows, per route, default route first. Expected values
 * are literals and the file imports only modules that existed before DG-295, so it fails, not
 * crashes, without the change. The parity with the readiness report itself is
 * story-readiness-parity.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { validateText } from "./helpers/story-validate-world.mjs";

const UNKNOWN_FIX =
  "Fix the route: remove this stop, or name a scene, section or section instance of this story.";
const EMPTY_FIX =
  "Add a scene to this section, or remove the section from the route.";

/**
 * The text of tests/fixtures/stories/readiness/unreachable-stops.md, the fixture the readiness
 * report shares (story-readiness-parity.test.mjs reads the file itself). Inline, because a
 * fixture file is part of the change and a reverted run would not find it.
 */
const SHARED = `---
kind: customer-pitch
template: corporate
title: "Readiness: unreachable stops"
customer: ""
story:
  scenes:
    - type: demo
      id: sc-demo
      title: "Live app"
      ref: https://example.invalid/app
      fallback: "A sales app screenshot"
  sections:
    - id: se-main
      scenes: [s-cover, sc-demo]
      exits: [done]
    - id: se-empty
      scenes: []
      exits: [done]
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [se-main, s-end]
    - id: rt-short
      title: Short
      stops: [s-cover, s-gone, se-empty, s-end]
---

--- {#s-cover layout=cover}
# Ready to present
## One clean route, one with two dead stops

--- {#s-end layout=end}
# Thank you
`;

test("story verb validate reports the Unreachable stops of the shared readiness fixture", async () => {
  const { reachability } = await validateText(SHARED);
  assert.deepEqual(reachability, [
    {
      route: "rt-main",
      title: "Main",
      default: true,
      unreachableCount: 0,
      unreachable: [],
    },
    {
      route: "rt-short",
      title: "Short",
      default: false,
      unreachableCount: 2,
      unreachable: [
        { position: 2, stop: "s-gone", cause: "unknown", fix: UNKNOWN_FIX },
        {
          position: 3,
          stop: "se-empty",
          cause: "empty-section",
          fix: EMPTY_FIX,
        },
      ],
    },
  ]);
});

test("story verb validate cuts titles and stop ids to 400 characters and lists at most 50 rows a route", async () => {
  const long = "x".repeat(450);
  const stops = Array.from({ length: 55 }, (_, i) => `s-${i}-${long}`);
  const text = `---
kind: customer-pitch
template: corporate
title: "Bounds"
customer: ""
story:
  routes:
    - { id: rt-main, title: Main, default: true, stops: [s-cover] }
    - id: rt-long
      title: "${"T".repeat(450)}"
      stops: [${stops.join(", ")}]
---

--- {#s-cover layout=cover}
# Ready
## Bounds
`;
  const { reachability } = await validateText(text);
  assert.equal(reachability.length, 2);
  const [, route] = reachability;
  assert.equal(route.route, "rt-long");
  assert.equal(route.title, "T".repeat(400));
  assert.equal(route.unreachableCount, 55);
  assert.equal(route.unreachable.length, 50);
  route.unreachable.forEach((row, i) => {
    assert.equal(row.position, i + 1);
    assert.equal(row.stop, `s-${i}-${long}`.slice(0, 400));
    assert.equal(row.stop.length, 400);
    assert.equal(row.cause, "unknown");
    assert.equal(row.fix, UNKNOWN_FIX);
  });
});

test("a story without an envelope answers its implicit default route, with nothing unreachable", async () => {
  const text = `---
kind: customer-pitch
template: corporate
title: "No routes"
customer: ""
---

--- {#s-cover layout=cover}
# Ready
## No routes
`;
  const { reachability } = await validateText(text);
  assert.deepEqual(reachability, [
    {
      route: "rt-default",
      title: "",
      default: true,
      unreachableCount: 0,
      unreachable: [],
    },
  ]);
});
