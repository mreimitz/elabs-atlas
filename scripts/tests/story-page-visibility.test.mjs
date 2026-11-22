// DG-363, kept by DG-411: the story page's Stop / Optional / Off control (the board inspector's
// segmented control for the selected route; it replaced the DG-363 eye control) reads the scene's
// state from the host (src/managed/story-page-edit.tsx, sceneVisibility, what the page's
// visibilityOf calls). An optional stop is always in its route's stops too (L-411), so it must
// read "optional", never "On the route"; a stop only is "stop"; a scene not on the route is "off".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const rootPath = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(rootPath);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${rootPath}${path}`);
const { sceneVisibility } = await load("src/managed/story-page-edit.tsx");
const { readStudio } = await load("src/story-studio/studio-model.ts");
const { effectiveStops } = await load("server/managed/story-envelope.mjs");

const read = (path) => readFileSync(`${rootPath}${path}`, "utf8");
const fixture = JSON.parse(
  read("tests/fixtures/stories-rework/operations/visibility-optional.json"),
);
const eye = (text) => {
  const story = readStudio(text).story;
  assert.ok(story, "the fixture reads as a story");
  const effective = effectiveStops(story);
  return (key, route) => sceneVisibility(story, effective, route, key);
};

test("an optional stop reads optional on its route, though it is in the route's stops (L-411)", () => {
  const { id, route, state } = fixture.operations[0];
  assert.equal(state, "optional");
  const after = read(fixture.after);
  assert.match(after, new RegExp(`stops: \\[[^\\]]*\\b${id}\\b`), "L-411");
  const of = eye(after);
  assert.equal(of(id, route), "optional");
  assert.equal(of("s-security", "rt-tech"), "optional");
});

test("a stop only reads stop, and a scene off the route reads off", () => {
  const { id, route } = fixture.operations[0];
  const before = eye(read(fixture.before));
  assert.equal(before(id, route), "stop", "before the fixture, a plain stop");
  const of = eye(read(fixture.after));
  assert.equal(of("s-open", route), "stop");
  assert.equal(of("sc-arch", route), "off");
  assert.equal(of(id, "rt-tech"), "off");
  assert.equal(of(id, "no-such-route"), "off");
});
