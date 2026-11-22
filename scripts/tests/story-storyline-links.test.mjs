/**
 * DG-370: the storyline draws a slide's links to scenes (the manifest's derived go-tos,
 * `derived: "link"`) apart from authored connections.
 *
 * - The route map model lists each derived go-to as a link with the column it leaves from; an
 *   authored go-to or an Explore connection is never one. A scene only a link reaches stays a
 *   backup scene.
 * - The storyline model puts each link under its slide's column with the number its target has
 *   on the chosen route (null off it), and a restricted target in the restricted wording.
 * - The strip draws each as a link chip (`data-explore="link"`), never a control and never a
 *   detour chip, and names it in the legend only when the story has links.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-storyline-links.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const rootPath = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(rootPath);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${rootPath}${path}`);
const { EXPLORE_LABELS } = await load(
  "src/story-player/explore/explore-model.ts",
);
const { routeMapModel } = await load(
  "src/story-player/explore/route-map-model.ts",
);
const { storylineModel, STORYLINE_LABELS } = await load(
  "src/story-player/explore/storyline-model.ts",
);
const { StorylineStrip } = await load(
  "src/story-player/explore/storyline-strip.tsx",
);
const { pilotManifest, pilotInfo } = await load(
  "tests/story-player/explore-harness/pilot.ts",
);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const link = (from, to) => ({
  id: `link:${from}:${to}`,
  from,
  to,
  meaning: "goto",
  label: "",
  via: null,
  derived: "link",
});
/** The pilot with s-open linking s-next and s-appendix, and s-next linking the locked scene. */
const linked = () => {
  const m = pilotManifest();
  return {
    ...m,
    connections: [
      ...m.connections,
      link("s-open", "s-next"),
      link("s-open", "s-appendix"),
      link("s-next", "s-locked"),
    ],
  };
};
const scenesOf = (m) =>
  m.scenes.map((s) => ({
    key: s.id,
    title: s.title ?? null,
    type: s.type ?? null,
  }));

test("the route map lists derived go-tos as links, apart from detours", () => {
  const map = routeMapModel(linked(), pilotInfo);
  assert.deepEqual(
    map.links.map((l) => [l.connection, l.from, l.to, l.restricted]),
    [
      ["link:s-open:s-next", "s-open", "s-next", false],
      ["link:s-open:s-appendix", "s-open", "s-appendix", false],
      ["link:s-next:s-locked", "s-next", "s-locked", true],
    ],
  );
  assert.ok(
    !map.detours.some((d) => d.connection.startsWith("link:")),
    "a link is not a detour",
  );
  const plain = routeMapModel(pilotManifest(), pilotInfo);
  assert.deepEqual(plain.links, [], "an authored go-to is not a link");
  assert.deepEqual(
    map.unplaced,
    plain.unplaced,
    "a link places no scene: a scene only a link reaches stays a backup scene",
  );
});

test("the storyline puts each link under its slide with the target's number", () => {
  const m = linked();
  const storyline = storylineModel(
    routeMapModel(m, pilotInfo),
    scenesOf(m),
    "rt-main",
    null,
  );
  const open = storyline.columns.find((c) => c.key === "s-open");
  const next = storyline.columns.find((c) => c.key === "s-next");
  assert.deepEqual(
    open.links.map((l) => [l.to, l.number, l.label]),
    [
      ["s-next", next.number, next.title],
      [
        "s-appendix",
        null,
        storyline.columns.find((c) => c.key === "s-appendix").title,
      ],
    ],
  );
  assert.equal(next.links[0].label, EXPLORE_LABELS.restricted);
  assert.equal(next.links[0].restricted, true);
  assert.ok(
    storyline.columns
      .filter((c) => c.key !== "s-open" && c.key !== "s-next")
      .every((c) => c.links.length === 0),
  );
  assert.equal(
    STORYLINE_LABELS.linkTo("Next steps", 8),
    "Links to 8 Next steps",
  );
});

async function render(manifest) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const map = routeMapModel(manifest, pilotInfo);
  const storyline = storylineModel(map, scenesOf(manifest), "rt-main", null);
  await act(async () =>
    root.render(
      h(
        ThemeProvider,
        { storageKey: null },
        h(StorylineStrip, {
          storyline,
          routes: map.routes,
          onCompare() {},
          picked: "s-open",
          onPick() {},
          onDetour() {},
        }),
      ),
    ),
  );
  return {
    host,
    qa: (s) => [...host.querySelectorAll(s)],
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("the strip draws links as chips, not controls, and names them in the legend", async () => {
  const plain = await render(pilotManifest());
  const controls = plain.qa("button, a[href], [role=button]").length;
  assert.equal(plain.qa('[data-explore="link"]').length, 0);
  assert.equal(plain.qa('[data-explore="legend-link"]').length, 0);
  await plain.close();

  const view = await render(linked());
  const chips = view.qa('[data-explore="link"]');
  assert.deepEqual(
    chips.map((c) => [
      c.closest('[data-slot="storyline-scene"]').dataset.scene,
      c.dataset.scene,
    ]),
    [
      ["s-open", "s-next"],
      ["s-open", "s-appendix"],
      ["s-next", "s-locked"],
    ],
  );
  for (const chip of chips) {
    assert.equal(chip.tagName, "SPAN");
    assert.equal(chip.closest("button"), null);
    assert.notEqual(chip.dataset.explore, "detour");
  }
  assert.match(chips[0].textContent, /^Links to \d+ /);
  assert.equal(
    view.qa("button, a[href], [role=button]").length,
    controls,
    "links add no control to the reading page",
  );
  const legend = view.qa('[data-explore="legend-link"]');
  assert.equal(legend.length, 1);
  assert.equal(legend[0].textContent, STORYLINE_LABELS.legendLink);
  await view.close();
});
