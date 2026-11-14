/**
 * DG-293 S2 (map): the map's gesture decisions (src/story-studio/map-drop.ts), byte-exact.
 *
 * - Gate 4: a stop dropped onto a route slot proposes `moveStop` with a sentence that names the
 *   change by titles and stop numbers; applied, only the route's stops line changes; its own
 *   place changes nothing.
 * - Gate 10 (invalid drop): a section member or an off-route scene dropped onto a slot is refused
 *   with a named reason and the place "Move to…" leads to; nothing is written.
 * - Connect and reconnect: the right port continues (a second continue retargets the first), the
 *   bottom port explores, the arrow end retargets; each a preview first; a self-link and a new
 *   continue loop are refused at the gesture.
 * - A go-to from Main to a place off it "leaves Main"; L-402 and L-404 are plain sentences on the
 *   card they concern, on a collapsed section's card when the scene is inside it.
 * - No sentence carries an id.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const drop = await server.ssrLoadModule("/src/story-studio/map-drop.ts");
const model = await server.ssrLoadModule("/src/story-studio/studio-model.ts");
const ops = await server.ssrLoadModule("/src/spec/story-ops/story-ops.ts");
const fixtures = await server.ssrLoadModule(
  "/tests/story-player/studio-harness/map-fixtures.ts",
);
const motionModule = await server.ssrLoadModule("/src/motion.ts");
const { readStudio, mapGraph } = model;
const { applyStoryOperations } = ops;
const {
  slotDrop,
  connectDrop,
  reconnectDrop,
  leavesRoute,
  cardIssues,
  stopHolding,
  ISSUE_SENTENCES,
} = drop;

const MIXED = readFileSync(
  new URL("../../tests/fixtures/stories/minimal-mixed.md", import.meta.url),
  "utf8",
);
const { BRANCH } = fixtures;
const ISSUES = fixtures.issues(MIXED);

/** Lines of `after` not in `before`, and of `before` not in `after` (multiset). */
function diff(before, after) {
  const count = (text) => {
    const m = new Map();
    for (const l of text.split("\n")) m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  };
  const only = (a, b) => {
    const pool = count(b);
    const out = [];
    for (const l of a.split("\n")) {
      const n = pool.get(l) ?? 0;
      if (n) pool.set(l, n - 1);
      else out.push(l);
    }
    return out;
  };
  return { added: only(after, before), removed: only(before, after) };
}

const IDS =
  /\b(?:s|sc|se|cn|rt)-[a-z0-9-]+\b|\bL-\d{3}\b|\b(?:moveStop|retargetConnection|createConnection)\b/;
function noIds(decision) {
  for (const key of ["label", "preview", "done", "reason", "message"])
    if (decision[key])
      assert.doesNotMatch(decision[key], IDS, `${key}: ${decision[key]}`);
}

function applied(text, decision) {
  assert.equal(decision.kind, "propose", JSON.stringify(decision));
  const result = applyStoryOperations(text, decision.operations);
  assert.equal(result.ok, true);
  return result.text;
}

test("the fixtures compile without diagnostics (BRANCH) and with exactly L-402 and L-404 (issues)", () => {
  assert.deepEqual(readStudio(BRANCH).diagnostics, []);
  assert.ok(readStudio(BRANCH).story);
  const codes = readStudio(ISSUES)
    .diagnostics.map((d) => d.code)
    .sort();
  assert.deepEqual(codes, ["L-402", "L-404"]);
});

test("gate 4: a stop on a route slot proposes moveStop, named by titles; the main line's continues follow the new order", () => {
  const m = readStudio(MIXED);
  // The slot before stop 2 (index 1), for "The live app" (stop 3).
  const decision = slotDrop(m, MIXED, "sc-demo", 1);
  assert.equal(decision.kind, "propose");
  // Critic round 2, finding 6: each stop's continue leads to its new next stop and carries the
  // label of the stop it now leads to, so the line stays a labelled Continue.
  assert.deepEqual(decision.operations, [
    { op: "moveStop", stop: "sc-demo", to: 1 },
    { op: "retargetConnection", id: "cn-arch", to: "sc-demo" },
    { op: "relabelConnection", id: "cn-arch", label: "See it live" },
    { op: "retargetConnection", id: "cn-end", to: "sc-arch" },
    { op: "relabelConnection", id: "cn-end", label: "The architecture" },
    { op: "retargetConnection", id: "cn-demo", to: "s-end" },
    { op: "relabelConnection", id: "cn-demo", label: null },
  ]);
  assert.equal(
    decision.preview,
    "Move “The live app” from stop 3 to stop 2 of Technical, between “A minimal mixed story” and “The architecture”.",
  );
  noIds(decision);
  const after = applied(MIXED, decision);
  assert.deepEqual(diff(MIXED, after), {
    added: ["      stops: [s-open, sc-demo, sc-arch, s-end]"],
    removed: ["      stops: [s-open, sc-arch, sc-demo, s-end]"],
  });
  assert.deepEqual(readStudio(after).route.stops, [
    "s-open",
    "sc-demo",
    "sc-arch",
    "s-end",
  ]);
});

test("gate 4: a stop dropped on its own place changes nothing", () => {
  const m = readStudio(MIXED);
  for (const slot of [2, 3]) {
    const decision = slotDrop(m, MIXED, "sc-demo", slot);
    assert.equal(decision.kind, "stay");
    assert.match(decision.message, /stays at stop 3 of Technical/);
    noIds(decision);
  }
});

test("gate 10: a section member and an off-route scene on a route slot are refused with a reason and a Move to target", () => {
  const m = readStudio(BRANCH);
  const member = slotDrop(m, BRANCH, "sc-arch", 0);
  assert.equal(member.kind, "refuse");
  assert.equal(
    member.reason,
    "“The architecture” is part of the section “The core”, so it cannot be a stop of Main on its own. Move the section, or change the order inside it.",
  );
  assert.equal(member.moveTo, "se-core", "Move to… leads to the section stop");
  noIds(member);
  const nested = slotDrop(m, BRANCH, "sc-deep", 0);
  assert.equal(nested.kind, "refuse");
  assert.equal(nested.moveTo, "se-core", "the outermost stop holding it");
  const off = slotDrop(m, BRANCH, "sc-appendix", 1);
  assert.equal(off.kind, "refuse");
  assert.equal(
    off.reason,
    "“Appendix” is not a stop of Main. Add it to the route in the route editor first.",
  );
  assert.equal(off.moveTo, null);
  assert.equal(stopHolding(m, "sc-demo"), "se-core");
  assert.equal(stopHolding(m, "sc-appendix"), null);
});

test("a stop dropped on slot 0 moves it to the first stop; the main line's continues follow", () => {
  const m = readStudio(MIXED);
  const decision = slotDrop(m, MIXED, "sc-arch", 0);
  assert.equal(decision.kind, "propose");
  assert.deepEqual(decision.operations, [
    { op: "moveStop", stop: "sc-arch", to: 0 },
    { op: "retargetConnection", id: "cn-demo", to: "s-open" },
    { op: "relabelConnection", id: "cn-demo", label: null },
    { op: "retargetConnection", id: "cn-arch", to: "sc-demo" },
    { op: "relabelConnection", id: "cn-arch", label: "See it live" },
  ]);
  noIds(decision);
  assert.deepEqual(diff(MIXED, applied(MIXED, decision)), {
    added: [
      "      to: s-open",
      "      stops: [sc-arch, s-open, sc-demo, s-end]",
    ],
    removed: [
      "      to: sc-arch",
      '      label: "The architecture"',
      "      stops: [s-open, sc-arch, sc-demo, s-end]",
    ],
  });
});

test("critic round 2, finding 6: after a reorder every line between two stops is a labelled Continue from the right port, never a dotted route line or a detour", () => {
  const view = { collapsed: {}, focus: null };
  const shape = (text) => {
    const studio = readStudio(text);
    const graph = mapGraph(studio, view);
    const card = new Map(graph.cards.map((c) => [c.id, c]));
    const stops = studio.route.stops;
    return stops.slice(1).map((to, i) => {
      const edge = graph.edges.find(
        (e) => e.source === stops[i] && e.target === to,
      );
      assert.ok(edge, `a line from ${stops[i]} to ${to}`);
      return {
        kind: edge.kind,
        label: edge.label,
        detour: drop.isDetour(edge.kind, card.get(edge.source), card.get(to)),
      };
    });
  };
  const before = shape(MIXED);
  assert.deepEqual(before, [
    { kind: "continue", label: "The architecture", detour: false },
    { kind: "continue", label: "See it live", detour: false },
    { kind: "continue", label: null, detour: false },
  ]);
  for (const [card, slot] of [
    ["sc-demo", 1],
    ["sc-arch", 0],
    ["s-end", 1],
  ]) {
    const after = shape(
      applied(MIXED, slotDrop(readStudio(MIXED), MIXED, card, slot)),
    );
    for (const line of after) {
      assert.equal(
        line.kind,
        "continue",
        `${card} to ${slot}: ${JSON.stringify(after)}`,
      );
      assert.equal(line.detour, false, `${card} to ${slot}: no detour`);
    }
  }
  // The labels follow the scene they lead to.
  assert.deepEqual(
    shape(applied(MIXED, slotDrop(readStudio(MIXED), MIXED, "sc-demo", 1))).map(
      (l) => l.label,
    ),
    ["See it live", "The architecture", null],
  );
});

test("critic f6, C7: a group (an owned section stop) moved along the route takes the main line with it: its last scene continues to its new next stop, no route-only line, no detour", () => {
  const GROUPED = readFileSync(
    new URL(
      "../../tests/fixtures/story-ops/section-group.after.md",
      import.meta.url,
    ),
    "utf8",
  );
  // Expanded: the frame's own scenes are drawn, so a line into it ends on its first scene and a
  // line out of it leaves from its last.
  const open = { collapsed: { "se-group": false }, focus: null };
  const shut = { collapsed: {}, focus: null };
  const lines = (text, view) => {
    const studio = readStudio(text);
    const graph = mapGraph(studio, view);
    const card = new Map(graph.cards.map((c) => [c.id, c]));
    const ends = (id, side) => {
      const section = studio.story.sections.find((s) => s.id === id);
      return section && view.collapsed[id] === false
        ? section.scenes[side === "to" ? 0 : section.scenes.length - 1]
        : id;
    };
    const stops = studio.route.stops;
    return stops.slice(1).map((to, i) => {
      const source = ends(stops[i], "from");
      const target = ends(to, "to");
      const edge = graph.edges.find(
        (e) => e.source === source && e.target === target,
      );
      assert.ok(edge, `a line from ${source} to ${target}`);
      return {
        kind: edge.kind,
        label: edge.label,
        detour: drop.isDetour(edge.kind, card.get(source), card.get(target)),
      };
    });
  };
  for (const view of [open, shut])
    assert.deepEqual(lines(GROUPED, view), [
      { kind: "continue", label: "The architecture", detour: false },
      { kind: "continue", label: null, detour: false },
    ]);
  for (const slot of [0, 3]) {
    const decision = slotDrop(readStudio(GROUPED), GROUPED, "se-group", slot);
    const moved = applied(GROUPED, decision);
    for (const view of [open, shut]) {
      const after = lines(moved, view);
      for (const line of after) {
        assert.equal(
          line.kind,
          "continue",
          `slot ${slot}: ${JSON.stringify(after)}`,
        );
        assert.equal(line.detour, false, `slot ${slot}: no detour`);
      }
    }
    // The links into and out of the group are retargeted, never written onto the section id.
    for (const op of decision.operations.slice(1))
      assert.notEqual(op.to, "se-group", JSON.stringify(op));
  }
  // To the front: the group's last scene continues to the cover, the cover to the end, and the
  // label that led into the cover's old successor ("The architecture") goes with that scene.
  const front = readStudio(
    applied(GROUPED, slotDrop(readStudio(GROUPED), GROUPED, "se-group", 0)),
  );
  assert.deepEqual(front.route.stops, ["se-group", "s-open", "s-end"]);
  const link = (id) => front.story.connections.find((c) => c.id === id);
  assert.deepEqual(
    [link("cn-end").from, link("cn-end").to],
    ["sc-demo", "s-open"],
  );
  assert.deepEqual(
    [link("cn-arch").from, link("cn-arch").to],
    ["s-open", "s-end"],
  );
});

/** Every sentence a decision carries, joined. */
const words = (d) =>
  ["label", "preview", "done", "reason", "message"]
    .map((k) => d[k] ?? "")
    .join(" ");
const only = (id) => (x) => x === id;

test("a restricted card's drop decisions never name it", () => {
  const m = readStudio(MIXED);
  const moved = slotDrop(m, MIXED, "sc-demo", 1, only("sc-demo"));
  assert.equal(moved.kind, "propose");
  assert.doesNotMatch(words(moved), /live app/);
  // The Undo label and the "Moved … to stop N" announcement after the drop.
  assert.equal(moved.label, "Move the unavailable card");
  assert.equal(moved.done, "Moved the unavailable card to stop 2 of 4.");
  const off = slotDrop(
    readStudio(BRANCH),
    BRANCH,
    "sc-appendix",
    1,
    only("sc-appendix"),
  );
  assert.doesNotMatch(off.reason, /Appendix/);
  // A line drawn TO a restricted card ("The live app"): named by what its card shows.
  const to = connectDrop(
    m,
    MIXED,
    "sc-detail",
    "sc-demo",
    "right",
    only("sc-demo"),
  );
  assert.equal(to.kind, "propose");
  assert.equal(
    to.preview,
    "New Continue from “Detail: lineage” to “Content unavailable”.",
  );
  assert.doesNotMatch(words(to), /live app/);
  // FROM a restricted card: a continue that retargets its main successor.
  const from = connectDrop(
    m,
    MIXED,
    "sc-demo",
    "sc-detail",
    "right",
    only("sc-demo"),
  );
  assert.equal(
    from.preview,
    "“Content unavailable” continues to “Detail: lineage” instead of “Thank you”.",
  );
  // The old target of that continue is restricted: not named either.
  const before = connectDrop(
    m,
    MIXED,
    "sc-demo",
    "sc-detail",
    "right",
    only("s-end"),
  );
  assert.doesNotMatch(words(before), /Thank you/);
  // A loop back to a restricted card is refused without naming it.
  const loop = connectDrop(
    m,
    MIXED,
    "s-end",
    "s-open",
    "right",
    only("s-open"),
  );
  assert.equal(loop.kind, "refuse");
  assert.doesNotMatch(words(loop), /minimal mixed/);
  // An arrow end dragged ONTO a restricted card, and away from one.
  const onto = reconnectDrop(m, MIXED, "cn-detail", "s-end", only("s-end"));
  assert.equal(
    onto.preview,
    "Explore from “The architecture” leads to “Content unavailable” instead of “Detail: lineage”.",
  );
  const away = reconnectDrop(m, MIXED, "cn-detail", "s-end", only("sc-detail"));
  assert.doesNotMatch(words(away), /lineage/);
  const back = reconnectDrop(m, MIXED, "cn-end", "s-open", only("s-open"));
  assert.equal(back.kind, "refuse");
  assert.doesNotMatch(words(back), /minimal mixed/);
  // Repeats ("already continues to …") do not name it either.
  const again = connectDrop(
    m,
    MIXED,
    "sc-arch",
    "sc-detail",
    "bottom",
    only("sc-detail"),
  );
  assert.equal(again.kind, "stay");
  assert.doesNotMatch(words(again), /lineage/);
});

test("connect: the right port continues; a scene with a continue retargets it, said so", () => {
  const m = readStudio(MIXED);
  const fresh = connectDrop(m, MIXED, "sc-detail", "s-end", "right");
  assert.equal(fresh.kind, "propose");
  assert.deepEqual(fresh.operations, [
    {
      op: "createConnection",
      id: "cn-new",
      from: "sc-detail",
      to: "s-end",
      meaning: "continue",
    },
  ]);
  assert.equal(
    fresh.preview,
    "New Continue from “Detail: lineage” to “Thank you”.",
  );
  noIds(fresh);
  const after = applied(MIXED, fresh);
  assert.deepEqual(diff(MIXED, after).removed, []);
  assert.deepEqual(diff(MIXED, after).added, [
    "    - id: cn-new",
    "      from: sc-detail",
    "      to: s-end",
    "      meaning: continue",
  ]);
  const swap = connectDrop(m, MIXED, "sc-demo", "sc-detail", "right");
  assert.deepEqual(swap.operations, [
    { op: "retargetConnection", id: "cn-end", to: "sc-detail" },
  ]);
  assert.equal(
    swap.preview,
    "“The live app” continues to “Detail: lineage” instead of “Thank you”.",
  );
  const swapped = applied(MIXED, swap);
  assert.deepEqual(diff(MIXED, swapped), {
    added: ["      to: sc-detail"],
    removed: ["      to: s-end"],
  });
});

test("connect: the bottom port explores; repeats, self-links and a continue loop are refused or stay", () => {
  const m = readStudio(MIXED);
  const explore = connectDrop(m, MIXED, "sc-demo", "sc-detail", "bottom");
  assert.equal(explore.operations[0].meaning, "explore");
  assert.equal(
    explore.preview,
    "New Explore from “The live app” to “Detail: lineage”.",
  );
  const again = connectDrop(m, MIXED, "sc-arch", "sc-detail", "bottom");
  assert.equal(again.kind, "stay");
  noIds(again);
  const self = connectDrop(m, MIXED, "sc-arch", "sc-arch", "right");
  assert.equal(self.kind, "refuse");
  // s-end has no continue: a new one back to the cover would close the main line into a loop.
  const loop = connectDrop(m, MIXED, "s-end", "s-open", "right");
  assert.equal(loop.kind, "refuse");
  assert.equal(
    loop.reason,
    "The continue connections would loop back to “A minimal mixed story”. Use Explore or Go to for a way back.",
  );
  noIds(loop);
  // The same gesture from the bottom port is an explore: allowed.
  assert.equal(
    connectDrop(m, MIXED, "s-end", "s-open", "bottom").kind,
    "propose",
  );
});

test("reconnect: the arrow end retargets the connection with a preview; only its to line changes", () => {
  const m = readStudio(MIXED);
  const decision = reconnectDrop(m, MIXED, "cn-detail", "s-end");
  assert.equal(
    decision.preview,
    "Explore from “The architecture” leads to “Thank you” instead of “Detail: lineage”.",
  );
  noIds(decision);
  const after = applied(MIXED, decision);
  assert.deepEqual(diff(MIXED, after), {
    added: ["      to: s-end"],
    removed: ["      to: sc-detail"],
  });
  assert.equal(reconnectDrop(m, MIXED, "cn-detail", "sc-detail").kind, "stay");
  assert.equal(reconnectDrop(m, MIXED, "cn-detail", "sc-arch").kind, "refuse");
  assert.equal(reconnectDrop(m, MIXED, "route:a>b", "s-end").kind, "refuse");
  // A continue retargeted back to an earlier stop would loop: refused.
  assert.equal(reconnectDrop(m, MIXED, "cn-end", "s-open").kind, "refuse");
});

test("a go-to from Main to a place off it leaves Main; one between stops does not", () => {
  const branch = readStudio(BRANCH);
  assert.equal(
    leavesRoute(branch, {
      kind: "goto",
      source: "s-end",
      target: "sc-appendix",
    }),
    true,
  );
  const mixed = readStudio(MIXED);
  assert.equal(
    leavesRoute(mixed, { kind: "goto", source: "s-open", target: "s-end" }),
    false,
  );
  assert.equal(
    leavesRoute(branch, {
      kind: "explore",
      source: "s-end",
      target: "sc-appendix",
    }),
    false,
  );
});

test("L-402 and L-404 show on their cards as plain sentences, on the collapsed section's card when inside one", () => {
  const m = readStudio(ISSUES);
  const open = cardIssues(m, { collapsed: {}, focus: null });
  assert.deepEqual(open.get("sc-demo"), [
    { sentence: ISSUE_SENTENCES.missingTarget, tone: "error" },
  ]);
  assert.deepEqual(open.get("s-open"), [
    { sentence: ISSUE_SENTENCES.loop, tone: "error" },
  ]);
  for (const list of open.values())
    for (const s of list) assert.doesNotMatch(s.sentence, IDS);
  // In a story where the scene sits in a collapsed section, the section's card carries it.
  const inside = readStudio(
    BRANCH.replace(
      "      to: sc-deep\n      meaning: explore\n",
      "      to: s-gone\n      meaning: explore\n",
    ),
  );
  const collapsed = cardIssues(inside, { collapsed: {}, focus: null });
  assert.deepEqual(collapsed.get("se-core"), [
    { sentence: ISSUE_SENTENCES.missingTarget, tone: "error" },
  ]);
  const expanded = cardIssues(inside, {
    collapsed: { "se-core": false, "se-inner": false },
    focus: null,
  });
  assert.deepEqual(expanded.get("sc-demo"), [
    { sentence: ISSUE_SENTENCES.missingTarget, tone: "error" },
  ]);
  // The cards the map draws include the one that carries it.
  const graph = mapGraph(inside, {
    collapsed: { "se-core": false, "se-inner": false },
    focus: null,
  });
  assert.ok(graph.cards.some((c) => c.id === "sc-demo"));
});

// Design review (studio @ 91b82065): the map opens fitted, detours run on their own lanes, and
// the cards and edges are one roving Tab stop.
const card = (id, x, y) => ({
  id,
  kind: "scene",
  x,
  y,
  width: 240,
  height: 128,
});
const edge = (id, kind, source, target) => ({ id, kind, source, target });

test("fitViewport: a map that fits at the readable zoom opens whole and centred, never above zoom 1", () => {
  const graph = {
    cards: [card("a", 0, 0), card("b", 320, 0), card("c", 640, 200)],
    frames: [],
    edges: [],
  };
  const m = { route: { stops: ["a", "b", "c"] } };
  const big = drop.fitViewport(m, graph, 4000, 3000);
  assert.equal(big.zoom, 1, "never enlarged past 1");
  const v = drop.fitViewport(m, graph, 900, 500);
  // 880 x 328 into 852 x 452: the width decides, above the 0.8 floor.
  assert.ok(Math.abs(v.zoom - 852 / 880) < 1e-9);
  // Whole and centred: the map's left and right margins are equal.
  const left = 0 * v.zoom + v.x;
  const right = 900 - (880 * v.zoom + v.x);
  assert.ok(Math.abs(left - right) < 1e-9);
  // 600 wide would need 552 / 880 (0.63), under the floor: it opens at 0.8 from stop a instead.
  const narrow = drop.fitViewport(m, graph, 600, 400);
  assert.equal(narrow.zoom, 0.8);
  assert.equal(narrow.x, 24);
});

test("fitViewport: a long story opens at the readable zoom from the route's first stop, the map's height centred when it fits, else its row held with no empty band", () => {
  const cards = Array.from({ length: 34 }, (_, i) =>
    card(`s${i}`, i * 320, i % 3 ? 200 : 0),
  );
  const graph = { cards, frames: [], edges: [] };
  const m = { route: { stops: ["s1", "s2"] } };
  const v = drop.fitViewport(m, graph, 1200, 700);
  // Owner decision 2026-11-07 ("Readable first scenes"): the studio's floor is 0.8, titles about
  // 11px; the player's own STORY_READABLE_ZOOM (0.5) does not apply here.
  assert.equal(model.STUDIO_READABLE_ZOOM, 0.8);
  assert.equal(
    v.zoom,
    0.8,
    "the studio's readable zoom (STUDIO_READABLE_ZOOM)",
  );
  assert.equal(v.x, 24 - 320 * 0.8, "the first stop at the left margin");
  // Critic round 2, finding 16: the map is 328 high (two rows), 262 at 0.8, so its whole height
  // shows centred, not the first stop's row with an empty band under the map.
  assert.equal(v.y, (700 - 328 * 0.8) / 2, "the map's height centred");
  // Too tall at 0.8 too (twelve rows, 2328 high): the first stop's row is centred, unless that
  // leaves an empty band above the map's top; then the top sits at the margin.
  const tall = Array.from({ length: 12 }, (_, i) => card(`t${i}`, 0, i * 200));
  const top = drop.fitViewport(
    { route: { stops: ["t0"] } },
    { cards: tall, frames: [], edges: [] },
    600,
    700,
  );
  assert.equal(top.zoom, 0.8);
  assert.equal(top.y, 24, "no empty band above the first row");
  const middle = drop.fitViewport(
    { route: { stops: ["t5"] } },
    { cards: tall, frames: [], edges: [] },
    600,
    700,
  );
  assert.equal(middle.y, 350 - (1000 + 64) * 0.8, "row t5 centred");
  const last = drop.fitViewport(
    { route: { stops: ["t11"] } },
    { cards: tall, frames: [], edges: [] },
    600,
    700,
  );
  assert.equal(
    last.y,
    700 - 24 - (2200 + 128) * 0.8,
    "no empty band under the last row",
  );
});

test("detours: an explore that does not go down and a jump back along the row get lanes under every card they pass", () => {
  const a = card("a", 0, 0);
  const b = card("b", 320, 0);
  const c = card("c", 640, 0);
  const under = card("u", 320, 200);
  assert.equal(drop.isDetour("explore", a, under), false, "down explores");
  assert.equal(
    drop.isDetour("explore", a, b),
    true,
    "an explore along the row",
  );
  assert.equal(drop.isDetour("continue", a, b), false, "the next card");
  assert.equal(drop.isDetour("route", c, a), true, "back along the row");
  assert.equal(
    drop.isDetour("goto", a, card("far", 960, 0)),
    true,
    "past two cards",
  );
  const graph = {
    cards: [a, b, c, under],
    frames: [{ id: "f", x: -40, y: -40, width: 1000, height: 400 }],
    edges: [
      edge("back", "route", "c", "a"),
      edge("side", "explore", "a", "b"),
      edge("next", "continue", "b", "c"),
    ],
  };
  const lanes = drop.detourLanes(graph);
  assert.deepEqual([...lanes.keys()].sort(), ["back", "side"]);
  // Under the card below the row they pass (u: bottom 328), not under the frame round them.
  assert.equal(
    lanes.get("side"),
    328 + drop.DETOUR.gap,
    "the shorter span first",
  );
  assert.equal(
    lanes.get("back"),
    328 + drop.DETOUR.gap + drop.DETOUR.step,
    "an overlapping span one step further down",
  );
  assert.deepEqual(
    drop.detourLanes(graph, new Set(["back"])).has("back"),
    false,
  );
});

test("rovingOrder: cards row by row, left to right, each followed by the edges that leave it", () => {
  const graph = {
    cards: [card("b", 320, 0), card("u", 0, 200), card("a", 0, 0)],
    edges: [edge("e2", "explore", "a", "u"), edge("e1", "continue", "a", "b")],
  };
  assert.deepEqual(drop.rovingOrder(graph), ["a", "e2", "e1", "b", "u"]);
});

test("design review: a collapsed section takes one column; the route's continue out of it is a straight row edge, not a detour", () => {
  const m = readStudio(BRANCH);
  const { STEP } = model;
  const columnsOf = (graph) =>
    graph.cards
      .filter((c) => c.y === 0)
      .sort((a, b) => a.x - b.x)
      .map((c) => [c.id, c.x / STEP.x]);
  const collapsed = mapGraph(m, { collapsed: {}, focus: null });
  assert.deepEqual(columnsOf(collapsed), [
    ["s-open", 0],
    ["se-core", 1],
    ["s-end", 2],
  ]);
  const byId = new Map(collapsed.cards.map((c) => [c.id, c]));
  const out = collapsed.edges.find((e) => e.id === "cn-end");
  assert.ok(out, "the continue out of the section is drawn");
  assert.equal(
    drop.isDetour(out.kind, byId.get(out.source), byId.get(out.target)),
    false,
  );
  assert.equal(drop.detourLanes(collapsed).has("cn-end"), false);
  // The go-to's target below the end moves with it, still under it.
  assert.equal(byId.get("sc-appendix").x, byId.get("s-end").x);
  // Expanded, every place keeps its column: nothing is hidden, nothing closes up.
  const open = mapGraph(m, {
    collapsed: { "se-core": false, "se-inner": false },
    focus: null,
  });
  for (const card of open.cards)
    assert.equal(card.x, m.positions[card.id].x, card.id);
  // The source is not touched: the model's positions keep the expanded layout.
  assert.equal(m.positions["s-end"].x, 3 * STEP.x);
});

// Owner review 2026-11-07: the + on the line, the gap a dragged stop opens, the glide, the
// empty story's first view.

test("owner review: a + sits on every line between two consecutive stops of the default route, inserting after the first", () => {
  const m = readStudio(MIXED);
  const graph = mapGraph(m, { collapsed: {}, focus: null });
  const gaps = drop.insertGaps(m, graph);
  const pairs = [...gaps].map(([id, at]) => {
    const edge = graph.edges.find((e) => e.id === id);
    return [edge.source, edge.target, at.after, at.route];
  });
  assert.deepEqual(pairs, [
    ["s-open", "sc-arch", "s-open", "rt-tech"],
    ["sc-arch", "sc-demo", "sc-arch", "rt-tech"],
    ["sc-demo", "s-end", "sc-demo", "rt-tech"],
  ]);
  // The explore to the detail and the go-to that skips are no gap of the route.
  for (const id of ["cn-detail", "cn-short"]) assert.equal(gaps.has(id), false);
  // The insertion a + makes lands between its two stops.
  for (const [, at] of gaps) {
    const result = applyStoryOperations(MIXED, [
      {
        op: "insertScene",
        scene: {
          kind: "slide",
          id: "s-new",
          layout: "title-content",
          title: "New",
        },
        after: at.after,
        route: at.route,
      },
    ]);
    assert.equal(result.ok, true);
    const stops = readStudio(result.text).route.stops;
    const before = m.route.stops;
    const i = before.indexOf(at.after);
    assert.deepEqual(stops, [
      ...before.slice(0, i + 1),
      "s-new",
      ...before.slice(i + 1),
    ]);
  }
});

test("owner review: a stop dragged over a slot opens the gap: the stops either side move apart, never the dragged one", () => {
  const m = readStudio(MIXED);
  assert.deepEqual(
    [...drop.gapShift(m, 1, "sc-demo")],
    [
      ["s-open", -drop.GAP_OPEN],
      ["sc-arch", drop.GAP_OPEN],
    ],
  );
  // Slot 0 (before the first stop) and the slot after the last have one neighbour each.
  assert.deepEqual(
    [...drop.gapShift(m, 0, "sc-demo")],
    [["s-open", drop.GAP_OPEN]],
  );
  assert.deepEqual(
    [...drop.gapShift(m, 4, "s-open")],
    [["s-end", -drop.GAP_OPEN]],
  );
  // A neighbour that is the dragged card stays put.
  assert.deepEqual(
    [...drop.gapShift(m, 2, "sc-arch")],
    [["sc-demo", drop.GAP_OPEN]],
  );
  assert.ok(drop.GAP_OPEN > 0);
  // The open gap holds the dragged card: two neighbours' shifts plus the column gap.
  const { CARD, STEP } = model;
  assert.ok(
    2 * drop.GAP_OPEN + (STEP.x - CARD.width) >= CARD.width + 48,
    "the gap fits a card with room on each side",
  );
});

test("critic f6, C6: a wide dragged box opens a gap its own width: neighbours clear its landing place and push on along the row", () => {
  const m = readStudio(MIXED);
  const { CARD, STEP } = model;
  // gapOpen grows with the dragged width; a card's is GAP_OPEN.
  assert.equal(drop.gapOpen(CARD.width), drop.GAP_OPEN);
  const wide = 2 * CARD.width + (STEP.x - CARD.width);
  assert.ok(drop.gapOpen(wide) > drop.GAP_OPEN);
  // One row of four cards, a column step apart.
  const stops = ["s-open", "sc-arch", "sc-demo", "s-end"];
  const boxes = new Map(
    stops.map((id, i) => [
      id,
      { x: i * STEP.x, y: 0, width: CARD.width, height: CARD.height },
    ]),
  );
  // A block as wide as two cards landing with its first card's centre on slot 0's point.
  const slotX = -30;
  const landing = {
    left: slotX - CARD.width / 2,
    right: slotX - CARD.width / 2 + wide,
    y: CARD.height / 2,
  };
  const gap = drop.gapShift(m, 0, ["sc-demo", "s-end"], wide, boxes, landing);
  const first = gap.get("s-open");
  assert.equal(first, Math.ceil(landing.right + drop.GAP_MARGIN));
  // Nothing displaced overlaps the landing place or the stop after it.
  let prevRight = landing.right;
  for (const id of ["s-open", "sc-arch"]) {
    const box = boxes.get(id);
    const x = box.x + (gap.get(id) ?? 0);
    assert.ok(
      x >= prevRight + drop.GAP_MARGIN - 0.5,
      `${id} at ${x} clears ${prevRight}`,
    );
    prevRight = x + box.width;
  }
  // Without a landing place the gap stays the symmetric card gap (existing behaviour).
  assert.deepEqual(
    [...drop.gapShift(m, 0, "sc-demo")],
    [["s-open", drop.GAP_OPEN]],
  );
});

test("groups review B1: several picked scenes move as one block: one reorder, the main line follows, one change", () => {
  const m = readStudio(MIXED);
  const none = () => false;
  const decision = drop.blockDrop(m, MIXED, ["sc-demo", "sc-arch"], 0, none);
  assert.equal(decision.kind, "propose", JSON.stringify(decision));
  assert.match(decision.label, /^Move 2 stops together$/);
  assert.match(decision.done, /^Moved 2 stops to stops 1 to 2 of 4\.$/);
  noIds(decision);
  const after = readStudio(applied(MIXED, decision));
  // Route order inside the block is kept: the architecture before the demo.
  assert.deepEqual(after.route.stops, [
    "sc-arch",
    "sc-demo",
    "s-open",
    "s-end",
  ]);
  // Dropping the block where it already is changes nothing.
  assert.equal(
    drop.blockDrop(m, MIXED, ["sc-arch", "sc-demo"], 1, none).kind,
    "stay",
  );
  // One card is the single-card drop.
  assert.deepEqual(
    drop.blockDrop(m, MIXED, ["sc-demo"], 0, none),
    drop.slotDrop(m, MIXED, "sc-demo", 0, none),
  );
});

test("owner review: the glide eases out over the base motion token on the token curve and ends exactly in place", () => {
  // Critic round 2, finding 7: the glide and the camera pans take motionMs("base") (0 under
  // reduced motion) and the token easing (--ease-standard), not a constant of their own.
  assert.equal(drop.GLIDE_RUNG, "base");
  const motion = motionModule;
  const curve = drop.cssEasing(motion.readMotion().ease);
  for (const t of [0.1, 0.25, 0.5, 0.75, 0.9])
    assert.ok(Math.abs(drop.glideEase(t) - curve(t)) < 1e-6, String(t));
  // The token curve, cubic-bezier(0.2, 0, 0, 1), solved for x: at x = 0.5 it is 0.878.
  const standard = drop.cssEasing("cubic-bezier(0.2, 0, 0, 1)");
  assert.ok(Math.abs(standard(0.5) - 0.878) < 0.001, String(standard(0.5)));
  assert.equal(drop.cssEasing("linear")(0.3), 0.3);
  assert.equal(drop.glideEase(0), 0);
  assert.equal(drop.glideEase(1), 1);
  assert.equal(drop.glideEase(2), 1, "never past its place");
  assert.equal(drop.glideEase(-1), 0);
  // Ease-out: more than half the way at half the time.
  assert.ok(drop.glideEase(0.5) > 0.5);
});

test("owner review: an empty story's first view centres the card-sized placeholder at the readable zoom", () => {
  const card = model.CARD;
  const v = drop.emptyViewport(1200, 700, card);
  assert.equal(v.zoom, 0.8);
  assert.equal(v.x + (card.width * v.zoom) / 2, 600);
  assert.equal(v.y + (card.height * v.zoom) / 2, 350);
});

test("panning to a card moves the map only as far as showing it needs", () => {
  const pane = { width: 800, height: 600 };
  const card = { x: 100, y: 100, width: 200, height: 100 };
  // Already in view: nothing moves.
  assert.equal(drop.panToShow(card, { x: 0, y: 0, zoom: 1 }, pane), null);
  // Off to the right: it comes in by what is off, plus the margin.
  assert.deepEqual(
    drop.panToShow({ ...card, x: 900 }, { x: 0, y: 0, zoom: 1 }, pane),
    { x: -316, y: 0 },
  );
  // Above the top, at half size.
  assert.deepEqual(
    drop.panToShow({ ...card, y: -200 }, { x: 0, y: 0, zoom: 0.5 }, pane),
    { x: 0, y: 116 },
  );
  // A card wider than the pane starts at the margin.
  assert.deepEqual(
    drop.panToShow({ ...card, width: 2000 }, { x: -50, y: 0, zoom: 1 }, pane),
    { x: -84, y: 0 },
  );
});
