/**
 * DG-292 Explore view models (src/story-player/explore/explore-model.ts), React-free, over the
 * pilot fixture (tests/story-player/explore-harness/pilot.ts) and the DG-289 controller: the
 * opening, the route position, the map, the route ending, the live-region sentence, safe next
 * action links and the notes-free manifest. The browser test checks the same states drawn.
 */
import assert from "node:assert/strict";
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
const model = await load("src/story-player/explore/explore-model.ts");
const { createNavigator } = await load("src/story-player/navigation.ts");
const { pilotManifest, pilotInfo, revokedPilot, NOTE_MARK } = await load(
  "tests/story-player/explore-harness/pilot.ts",
);

const manifest = model.withoutNotes(pilotManifest());
const nav = createNavigator(manifest);

test("withoutNotes removes what only the presenter reads", () => {
  const scene = {
    id: "s",
    status: "ok",
    unfinished: "The content area is empty.",
  };
  const { scenes } = model.withoutNotes({ scenes: [scene] });
  assert.ok(!Object.hasOwn(scenes[0], "unfinished"));
});

test("withoutNotes removes every scene's presenter notes and keeps the explanation", () => {
  const raw = pilotManifest();
  assert.ok(
    raw.scenes.some((s) => "notes" in s),
    "the fixture carries notes",
  );
  assert.ok(manifest.scenes.every((s) => !("notes" in s)));
  assert.ok(!JSON.stringify(manifest).includes(NOTE_MARK));
  assert.equal(
    manifest.scenes.find((s) => s.id === "s-open").explanation,
    raw.scenes.find((s) => s.id === "s-open").explanation,
  );
  // Nothing to strip: the same manifest object comes back.
  assert.equal(model.withoutNotes(manifest), manifest);
});

test("opening: title, promise, audience, the main route's scene count over the expanded default route, entrances", () => {
  const opening = model.openingModel(manifest, pilotInfo);
  assert.equal(opening.title, "From data to decisions");
  assert.match(opening.promise, /^In ten minutes/);
  assert.equal(opening.audience, "business leads");
  // Owner 2026-11-19: no per-scene time, so the header counts the main route's scenes.
  assert.equal(opening.stops, 9);
  assert.ok(!("minutes" in opening));
  assert.equal(opening.empty, false);
  assert.deepEqual(
    opening.routes.map((r) => [r.id, r.isDefault, r.stops, "minutes" in r]),
    [
      ["rt-main", true, 9, false],
      ["rt-tech", false, 4, false],
    ],
  );
  assert.deepEqual(
    opening.sections.map((s) => [s.id, s.title]),
    [["in-gov", "Governance essentials"]],
  );
  assert.equal(model.aboutMinutes, undefined);
});

test("DG-360: an authored cover replaces the main route's first scene; an unknown or unreadable one falls back", () => {
  const at = (m, key) => {
    const scene = m.scenes.find((s) => s.id === key);
    return { key, title: scene.title, type: scene.type };
  };
  assert.deepEqual(
    model.openingModel(manifest, { ...pilotInfo, cover: "s-overview" }).cover,
    at(manifest, "s-overview"),
  );
  assert.deepEqual(
    model.openingModel(manifest, { ...pilotInfo, cover: "sc-gone" }).cover,
    at(manifest, "s-open"),
  );
  const locked = model.withoutNotes(revokedPilot());
  assert.equal(
    locked.scenes.find((s) => s.id === "s-arch").status !== "ok",
    true,
    "the revoked fixture locks s-arch",
  );
  assert.deepEqual(
    model.openingModel(locked, { ...pilotInfo, cover: "s-arch" }).cover,
    at(locked, "s-open"),
  );
});

test("opening (rescore fix 6): the cover and each entrance carry the first scene to picture; a restricted one names no title", () => {
  const titleOf = (key) => manifest.scenes.find((s) => s.id === key).title;
  const at = (key) => ({
    key,
    title: titleOf(key),
    type: manifest.scenes.find((s) => s.id === key).type,
  });
  const opening = model.openingModel(manifest, pilotInfo);
  assert.deepEqual(opening.cover, at("s-open"));
  assert.deepEqual(
    opening.routes.map((r) => r.preview),
    [at("s-open"), at("s-overview")],
  );
  assert.deepEqual(
    opening.sections.map((s) => [s.preview, s.stops]),
    [[at("in-gov/s-why"), 2]],
  );
  // Rescore 2, fix 3: a route's outline names its first three scenes, in reading order (the
  // main route's band, which the cover's picture would otherwise repeat).
  const main = opening.routes.find((r) => r.isDefault);
  assert.equal(main.outline.length, model.OUTLINE_STOPS);
  assert.equal(main.outline[0], titleOf("s-open"));
  assert.deepEqual(
    main.outline,
    model
      .routeOrder(
        manifest,
        manifest.routes.find((r) => r.id === main.id),
      )
      .slice(0, 3)
      .map(titleOf),
  );
  // A route whose first scene the reader may not read: the key stays (the service answers its
  // placeholder picture), the title does not.
  const locked = model.withoutNotes({
    ...revokedPilot(),
    routes: [
      ...revokedPilot().routes,
      { id: "rt-arch", title: "Architecture", stops: ["s-arch", "s-next"] },
    ],
  });
  const arch = model
    .openingModel(locked, pilotInfo)
    .routes.find((r) => r.id === "rt-arch");
  assert.deepEqual(arch.preview, { key: "s-arch", title: null, type: null });
  assert.deepEqual(arch.outline[0], null);
  assert.equal(
    model.openingModel({ ...manifest, routes: [] }, pilotInfo).cover,
    null,
  );
  assert.equal(model.EXPLORE_LABELS.sceneCount(1), "1 scene");
  assert.equal(model.EXPLORE_LABELS.sceneCount(4), "4 scenes");
});

test("opening: no promise means none; no routes is the empty state", () => {
  const bare = model.openingModel(manifest, {});
  assert.equal(bare.stops, 9);
  assert.equal(bare.promise, null);
  const empty = model.openingModel({ ...manifest, routes: [] }, pilotInfo);
  assert.equal(empty.empty, true);
  assert.deepEqual(empty.routes, []);
  assert.equal(empty.stops, 0);
});

test("position: route position on the route, Optional detail off it, section context", () => {
  const start = nav.start();
  assert.deepEqual(model.positionModel(manifest, start), {
    routeTitle: "Main story",
    sectionTitle: null,
    position: "1 of 9 on this route",
    onRoute: true,
  });
  const section = nav.next(nav.next(start));
  assert.equal(section.node, "in-gov/s-why");
  const p = model.positionModel(manifest, section);
  assert.equal(p.position, "3 of 9 on this route");
  assert.equal(p.sectionTitle, "Governance essentials");
  const detour = nav.explore(nav.next(start), "cn-arch");
  assert.equal(
    model.positionModel(manifest, detour).position,
    "Optional detail",
  );
  // A scene that is also a route stop, reached inside a detour, is still the detour's.
  const routeStopInDetour = { ...detour, node: "s-next" };
  assert.equal(routeStopInDetour.stack.length, 1);
  assert.equal(
    model.positionModel(manifest, routeStopInDetour).position,
    "Optional detail",
  );
  assert.equal(
    model.announcement(
      "diagram: Architecture",
      model.positionModel(manifest, detour),
    ),
    "diagram: Architecture. Optional detail",
  );
  assert.equal(
    model.announcement("slide: Why", p),
    "slide: Why. Section: Governance essentials. Main story, 3 of 9 on this route",
  );
});

test("map: route rows, collapsed section, connections with glyphs, marks, unreadable scenes untitled", () => {
  const overview = nav.next(nav.start());
  const visited = new Set(["s-open", "s-overview"]);
  const map = model.mapModel(manifest, nav, overview, visited);
  assert.equal(map.routeTitle, "Main story");
  const keys = map.route.map((r) => `${r.kind}:${r.key}`);
  assert.deepEqual(keys, [
    "scene:s-open",
    "scene:s-overview",
    "section:in-gov",
    "scene:s-demo",
    "scene:s-video",
    "scene:s-locked",
    "scene:s-gone",
    "scene:s-next",
  ]);
  const row = (k) => map.route.find((r) => r.key === k);
  assert.equal(row("s-open").mark, "visited");
  assert.equal(row("s-overview").mark, "current");
  assert.equal(row("s-next").mark, "not-visited");
  assert.deepEqual(
    row("s-overview").connections.map((c) => [
      c.glyph,
      c.meaning,
      c.label,
      c.to,
    ]),
    [
      ["↳", "explore", "Explore the architecture", "s-arch"],
      ["↳", "explore", "How the engine works", "s-engine"],
    ],
  );
  assert.equal(row("s-locked").title, "Content unavailable");
  assert.equal(row("s-locked").unavailable, true);
  assert.equal(row("s-gone").title, "Content unavailable");
  const section = row("in-gov");
  assert.equal(section.visitedCount, 0);
  assert.deepEqual(
    section.scenes.map((s) => s.key),
    ["in-gov/s-why", "in-gov/s-how", "in-gov/s-audit"],
  );
  assert.deepEqual(
    map.other.map((s) => s.key),
    ["s-arch", "s-security", "s-engine", "s-appendix"],
  );
});

test("map after revocation: the revoked scene is Content unavailable, never its title", () => {
  const revoked = model.withoutNotes(revokedPilot());
  const rnav = createNavigator(revoked);
  const state = rnav.next(rnav.start());
  const map = model.mapModel(revoked, rnav, state, new Set());
  const arch = map.other.find((s) => s.key === "s-arch");
  assert.equal(arch.title, "Content unavailable");
  assert.ok(!JSON.stringify(map).includes('"Architecture"'));
});

test("ending: only at the route's end and off any detour; takeaway, safe next action, unvisited topics", () => {
  let s = nav.start();
  assert.equal(model.endingModel(manifest, nav, s, new Set(), pilotInfo), null);
  while (nav.successor(s).kind !== "end") s = nav.next(s);
  assert.equal(s.node, "s-next");
  const ending = model.endingModel(
    manifest,
    nav,
    s,
    new Set(["s-engine"]),
    pilotInfo,
  );
  assert.equal(ending.routeTitle, "Main story");
  assert.equal(
    ending.takeaway,
    "Decisions wait on data handling, not on analysis.",
  );
  assert.deepEqual(ending.nextAction, {
    label: "Book a data review",
    href: "/help/data-review",
  });
  assert.deepEqual(
    ending.topics.map((t) => t.key),
    ["s-arch", "in-gov/s-audit"],
  );
  // A detour never ends a route: its Continue is the Return.
  assert.equal(
    model.endingModel(
      manifest,
      nav,
      { ...s, stack: nav.explore(nav.next(nav.start()), "cn-engine").stack },
      new Set(),
      pilotInfo,
    ),
    null,
  );
  const detour = nav.explore(nav.next(nav.start()), "cn-engine");
  assert.equal(
    model.endingModel(manifest, nav, detour, new Set(), pilotInfo),
    null,
  );
});

test("safeHref allows same-origin paths and https only", () => {
  assert.equal(model.safeHref("/help/x"), "/help/x");
  assert.equal(
    model.safeHref("https://example.com/a"),
    "https://example.com/a",
  );
  for (const bad of [
    "javascript:alert(1)",
    "//evil.example",
    // Browsers read "/\\" as "//", and drop tab and newline from a URL before parsing it.
    "/\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/x\\y",
    "http://x.example",
    "data:text/html,x",
    "",
    undefined,
  ])
    assert.equal(model.safeHref(bad), null, String(bad));
});

test("placeholder panel: restricted and withdrawn read the same, title and author fallback only", () => {
  const locked = model.placeholderPanel(manifest, "s-locked");
  assert.deepEqual(locked, {
    title: "Content unavailable",
    fallback: "The pricing details are shared in the meeting.",
  });
  assert.deepEqual(model.placeholderPanel(manifest, "s-gone"), locked);
  assert.equal(model.placeholderPanel(manifest, "s-open"), null);
});

test("placeholder labels never name the status or a title", () => {
  // Owner decision 2026-11-06: one label for every status, the controller's.
  for (const status of ["restricted", "withdrawn", "missing"])
    assert.equal(model.placeholderLabel(status), "Content unavailable");
  assert.equal(
    model.readerTitle(manifest, nav, "s-locked"),
    "Content unavailable",
  );
  assert.equal(
    model.readerTitle(manifest, nav, "in-gov"),
    "Governance essentials",
  );
});
