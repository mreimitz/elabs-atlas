/**
 * DG-412 (RS-32 v2 target-28): on a phone the reader's route line draws only the current station,
 * centred between the flow icon and the pad, for the first stop and for any later one. jsdom has
 * no media queries, so this reads the phone classes the station carries; the walk sees the
 * picture.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-reader-rail-phone.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const { ProgressRail } = await load(
  "src/story-player/explore/progress-rail.tsx",
);
const { railModel } = await load("src/story-player/explore/reader-model.ts");
const { withoutNotes } = await load(
  "src/story-player/explore/explore-model.ts",
);
const { createNavigator } = await load("src/story-player/navigation.ts");
const { pilotManifest } = await load(
  "tests/story-player/explore-harness/pilot.ts",
);
const { createElement: h } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");

const manifest = withoutNotes(pilotManifest());
const nav = createNavigator(manifest);

/** The phone classes of each station: `[current, classes]`. */
function stations(state) {
  const rail = railModel(manifest, nav, state, new Set());
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    h(ProgressRail, { model: rail, onStop() {} }),
  );
  return [...host.querySelectorAll("li")].map((li) => [
    li.hasAttribute("data-current"),
    [...li.classList].filter((c) => c.startsWith("max-[720px]:")),
  ]);
}

test("on a phone the current station alone is drawn, centred in the line", () => {
  const start = nav.start();
  for (const state of [start, nav.next(start), nav.next(nav.next(start))]) {
    const all = stations(state);
    const current = all.filter(([is]) => is);
    assert.equal(current.length, 1);
    assert.deepEqual(
      current[0][1].sort(),
      ["max-[720px]:flex-1", "max-[720px]:justify-center"],
      `station at ${state.node} takes the line and centres in it`,
    );
    for (const [, classes] of all.filter(([is]) => !is))
      assert.ok(classes.includes("max-[720px]:hidden"));
  }
});
