/**
 * DG-413 milestone 4, the model: what a click on the navigator does (`navigatorMove` in
 * src/story-player/navigation.ts). A stop is a jump; a detour is entered from the stop it hangs
 * from, so Up (Return) and Right inside the detour come back there.
 *
 * Run: node --test scripts/tests/story-navigator-move.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { createNavigator, navigatorMove } = (
  await runnerImport(`${root}src/story-player/navigation.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const concept = () =>
  createNavigator(
    JSON.parse(
      readFileSync(
        `${root}tests/fixtures/stories/nav/concept.manifest.json`,
        "utf8",
      ),
    ),
  );

test("a stop on the line is a jump: no detour stack, Back returns to where the click was", () => {
  const nav = concept();
  const open = nav.start();
  const move = navigatorMove(nav, open, "s-evidence");
  assert.equal(move.meaning, "goto");
  assert.equal(move.edgeId, null);
  assert.equal(move.state.node, "s-evidence");
  assert.deepEqual(move.state.stack, []);
  assert.equal(nav.back(move.state).node, "s-open");
});

test("a detour of the current scene is entered as a detour: Up and Right come back to it", () => {
  const nav = concept();
  const overview = nav.next(nav.start());
  assert.equal(overview.node, "s-overview");
  const capture = { camera: { x: 1, y: 2, zoom: 1 } };
  const move = navigatorMove(nav, overview, "s-arch", { capture });
  assert.equal(move.meaning, "explore");
  assert.equal(move.edgeId, "cn-arch");
  assert.equal(move.state.node, "s-arch");
  assert.deepEqual(
    move.state.stack.map((f) => f.origin),
    ["s-overview"],
  );
  const up = nav.return(move.state);
  assert.equal(up.node, "s-overview");
  assert.deepEqual(up.restore, capture, "the scene's own view comes back");
  assert.equal(
    nav.next(move.state).node,
    "s-overview",
    "Right inside the detour returns to its stop",
  );
});

test("a detour of another stop is entered from that stop: Up returns there, not to the scene clicked from", () => {
  const nav = concept();
  const evidence = nav.jump(nav.start(), "s-evidence");
  const capture = { camera: { x: 5, y: 5, zoom: 2 } };
  const move = navigatorMove(nav, evidence, "s-engine", { capture });
  assert.equal(move.meaning, "explore");
  assert.equal(move.edgeId, "cn-engine");
  assert.equal(move.state.node, "s-engine");
  assert.deepEqual(
    move.state.stack.map((f) => f.origin),
    ["s-overview"],
  );
  const up = nav.return(move.state);
  assert.equal(up.node, "s-overview");
  assert.equal(
    up.restore ?? null,
    null,
    "the stop passed through had no view of its own to give back",
  );
  assert.equal(
    nav.back(move.state).node,
    "s-evidence",
    "Back undoes the click",
  );
});

test("the current scene and an unknown scene do nothing", () => {
  const nav = concept();
  const open = nav.start();
  assert.equal(navigatorMove(nav, open, "s-open"), null);
  assert.equal(navigatorMove(nav, open, "s-nowhere"), null);
});
