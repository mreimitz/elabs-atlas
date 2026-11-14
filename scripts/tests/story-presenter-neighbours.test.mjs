import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
const root = fileURLToPath(new URL("../../", import.meta.url));
const options = { root, configFile: false, logLevel: "error" };
const { createNavigator } = (
  await runnerImport(`${root}src/story-player/navigation.ts`, options)
).module;
const { presenterNeighbours } = (
  await runnerImport(
    `${root}src/story-player/present/presenter-neighbours.ts`,
    options,
  )
).module;
const manifest = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/stories/nav/concept.manifest.json`,
    "utf8",
  ),
);

test("presenter previews follow real history after a jump and look past builds without advancing", () => {
  const source = structuredClone(manifest);
  source.scenes.find((s) => s.id === "s-overview").beats = 3;
  const nav = createNavigator(source);
  const start = nav.start();
  assert.equal(presenterNeighbours(nav, start).previous, null);
  const query = nav.jump(start, "s-query");
  const overview = nav.jump(query, "s-overview");
  const before = structuredClone(overview);
  assert.equal(nav.successor(overview).kind, "beat");
  assert.deepEqual(presenterNeighbours(nav, overview), {
    previous: "s-query",
    next: "s-value",
  });
  assert.deepEqual(
    overview,
    before,
    "preview calculation leaves the actual navigation unchanged",
  );
  assert.equal(
    nav.next(overview).node,
    "s-overview",
    "the real next command still reveals a build",
  );
});

test("presenter next preview returns to actual detour origin, and ending has no invented next scene", () => {
  const nav = createNavigator(manifest);
  const overview = nav.jump(nav.start(), "s-overview");
  const detail = nav.explore(overview, nav.exploreChoices(overview)[0].edgeId);
  const destination = nav.successor(detail, { skipBeats: true });
  assert.equal(presenterNeighbours(nav, detail).next, destination.to ?? null);
  const last = nav.jump(detail, "s-next");
  assert.equal(presenterNeighbours(nav, last).next, null);
});
