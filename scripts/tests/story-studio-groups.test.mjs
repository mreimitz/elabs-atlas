/**
 * DG-293 grouping scenes on the story map (owner decision 2026-11-07, "a group is a section"),
 * the pure half: src/story-studio/section-model.ts (`groupPlan`, `nextToGroup`,
 * `defaultSectionTitle`), the store's pick and grouped steps, the slots beside an open frame and
 * the dragged frame's point (studio-model.ts, studio-groups.tsx). The browser half is
 * scripts/tests/story-studio-groups-browser.mjs.
 *
 * - Group: two or more scenes that follow one another on the default route become one section
 *   stop in its place; the bytes equal the shared fixture's (section-group.json); scenes apart,
 *   off the route or already in a section are refused in words.
 * - Ungroup gives the exact source back (section-ungroup.json is replayed by story-ops tests).
 * - Moving the group is one moveStop of the section, Undo gives the exact source back.
 * - The outline shows the new section with its scenes; the player's order is unchanged.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, beforeEach, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const sections = await server.ssrLoadModule(
  "/src/story-studio/section-model.ts",
);
const studio = await server.ssrLoadModule("/src/story-studio/studio-model.ts");
const store = await server.ssrLoadModule("/src/story-studio/studio-store.ts");
const groups = await server.ssrLoadModule(
  "/src/story-studio/studio-groups.tsx",
);
const { slotDrop, handoverAt, tickGlide, sectionMotion, GLIDE_FRAME_MS } =
  await server.ssrLoadModule("/src/story-studio/map-drop.ts");
const { dispatchStoryOperations } = await server.ssrLoadModule(
  "/src/spec/story-ops/dispatch.ts",
);
const { resolveStory } = await server.ssrLoadModule(
  "/server/managed/story-resolution.mjs",
);

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const MIXED = read("tests/fixtures/stories/minimal-mixed.md");
const GROUPED = read("tests/fixtures/story-ops/section-group.after.md");
const { groupPlan, nextToGroup, defaultSectionTitle, GROUP_LABELS } = sections;
const { readStudio, mapGraph, routeSlots, outline, titleOf, FRAME, CARD } =
  studio;
const { studioActions, studioState } = store;
const P = "/stories/groups-test";

/** The text a plan writes, applied as the studio applies it. */
function written(text, plan) {
  assert.equal(plan.ok, true, plan.reason);
  const result = dispatchStoryOperations(text, plan.operations);
  assert.equal(result.ok, true, result.message);
  return result.text;
}

beforeEach(() => studioActions.reset());

test("Group writes the shared fixture's bytes: one section stop where its scenes stood", () => {
  const model = readStudio(MIXED);
  // Picked in any order, grouped in story order.
  const plan = groupPlan(model, MIXED, ["sc-demo", "sc-arch"]);
  assert.equal(plan.ok, true);
  assert.equal(plan.id, "se-new");
  assert.equal(plan.title, "Section 1");
  assert.deepEqual(plan.members, ["sc-arch", "sc-demo"]);
  assert.equal(plan.label, GROUP_LABELS.groupLabel(2));
  assert.equal(plan.done, "Grouped 2 stops into “Section 1”.");
  const text = written(MIXED, plan);
  // The fixture (section-group.json) names the section se-group; everything else is identical.
  assert.equal(text, GROUPED.replaceAll("se-group", "se-new"));
  const after = readStudio(text);
  assert.deepEqual(after.route.stops, ["s-open", "se-new", "s-end"]);
  assert.deepEqual(after.parent, { "sc-arch": "se-new", "sc-demo": "se-new" });
  // The ids of every scene and connection are kept.
  assert.deepEqual(
    after.story.scenes.map((s) => s.id),
    readStudio(MIXED).story.scenes.map((s) => s.id),
  );
  assert.deepEqual(
    after.story.connections.map((c) => c.id),
    readStudio(MIXED).story.connections.map((c) => c.id),
  );
});

test("Group refuses in words: fewer than two, apart, off the route, already in a section", () => {
  const model = readStudio(MIXED);
  assert.deepEqual(groupPlan(model, MIXED, ["sc-arch"]), {
    ok: false,
    reason: GROUP_LABELS.few,
  });
  const apart = groupPlan(model, MIXED, ["s-open", "sc-demo"]);
  assert.equal(apart.ok, false);
  assert.equal(
    apart.reason,
    "Only stops that follow one another can be grouped; “The architecture” lies between them.",
  );
  const off = groupPlan(model, MIXED, ["sc-detail", "sc-demo"]);
  assert.equal(off.ok, false);
  assert.match(off.reason, /is not in the story order/);
  const grouped = readStudio(GROUPED);
  const inside = groupPlan(grouped, GROUPED, ["sc-arch", "s-end"]);
  assert.equal(inside.ok, false);
  assert.match(inside.reason, /is already in a section/);
  const section = groupPlan(grouped, GROUPED, ["se-group", "s-end"]);
  assert.equal(section.ok, false);
  // Review R5: a picked section is named as a section, not as "already in a section".
  assert.equal(
    section.reason,
    `“${titleOf(grouped, "se-group")}” is a section; group stops, not sections.`,
  );
});

test("a second group is Section 2; Group with next pairs a scene with the next plain scene", () => {
  const grouped = readStudio(GROUPED);
  assert.equal(defaultSectionTitle(grouped), "Section 2");
  assert.equal(defaultSectionTitle(readStudio(MIXED)), "Section 1");
  const model = readStudio(MIXED);
  assert.equal(nextToGroup(model, "s-open"), "sc-arch");
  assert.equal(nextToGroup(model, "sc-demo"), "s-end");
  assert.equal(nextToGroup(model, "s-end"), null);
  assert.equal(nextToGroup(model, "sc-detail"), null);
  // Next to a section, or inside one: nothing to pair with.
  assert.equal(nextToGroup(grouped, "s-open"), null);
  assert.equal(nextToGroup(grouped, "sc-arch"), null);
  assert.equal(sections.isOwnedSection(grouped, "se-group"), true);
  assert.equal(sections.isOwnedSection(grouped, "sc-arch"), false);
});

test("moving the whole group is one write that keeps the main line; the studio's Undo gives the exact source back", () => {
  const doc = { text: GROUPED, writes: 0 };
  const write = (next) => {
    doc.text = next;
    doc.writes += 1;
  };
  const model = readStudio(GROUPED);
  const decision = slotDrop(model, GROUPED, "se-group", 3);
  assert.equal(decision.kind, "propose");
  // One write, the same ops as any other reorder (followMainLine, map round 3
  // C7 + groups M2): the main line stays labelled and solid around the moved
  // section.
  assert.deepEqual(decision.operations, [
    { op: "moveStop", stop: "se-group", to: 2 },
    { op: "retargetConnection", id: "cn-arch", to: "s-end" },
    { op: "relabelConnection", id: "cn-arch", label: null },
    {
      op: "createConnection",
      id: "cn-new",
      from: "s-end",
      to: "sc-arch",
      meaning: "continue",
      label: "The architecture",
    },
    { op: "deleteConnection", id: "cn-end" },
  ]);
  const result = studioActions.apply(
    P,
    GROUPED,
    decision.operations,
    decision.label,
    write,
  );
  assert.equal(result.ok, true);
  assert.deepEqual(readStudio(doc.text).route.stops, [
    "s-open",
    "s-end",
    "se-group",
  ]);
  assert.equal(studioActions.undo(P, doc.text, write), true);
  assert.equal(doc.text, GROUPED);
});

test("the store: two or more picks are kept, a plain select clears them, grouped opens the frame", () => {
  studioActions.pick(P, ["sc-arch"]);
  assert.deepEqual(studioState(P).picked, []);
  studioActions.pick(P, ["sc-arch", "sc-demo", "sc-arch"]);
  assert.deepEqual(studioState(P).picked, ["sc-arch", "sc-demo"]);
  studioActions.select(P, "s-open");
  assert.deepEqual(studioState(P).picked, []);
  studioActions.pick(P, ["sc-arch", "sc-demo"]);
  studioActions.grouped(P, "se-new");
  const state = studioState(P);
  assert.deepEqual(state.picked, []);
  assert.equal(state.selection, "se-new");
  assert.equal(state.collapsed["se-new"], false);
  assert.deepEqual(state.fresh, { id: "se-new", request: 1, rename: true });
  studioActions.grouped(P, "se-new", false);
  assert.deepEqual(studioState(P).fresh, {
    id: "se-new",
    request: 2,
    rename: false,
  });
});

test("an open frame's slots sit at its edges; a dragged frame finds them by its first card", () => {
  const model = readStudio(GROUPED);
  const graph = mapGraph(model, {
    collapsed: { "se-group": false },
    focus: null,
  });
  const frame = graph.frames.find((f) => f.id === "se-group");
  assert.ok(frame);
  const slots = routeSlots(model, graph);
  assert.deepEqual(
    slots.map((s) => s.index),
    [0, 1, 2, 3],
  );
  const open = graph.cards.find((c) => c.id === "s-open");
  const before = slots.find((s) => s.index === 1);
  // Between s-open and the frame: halfway from s-open's right edge to the frame's left edge.
  assert.equal(before.x, (open.x + open.width + frame.x) / 2);
  const behind = slots.find((s) => s.index === 2);
  const end = graph.cards.find((c) => c.id === "s-end");
  assert.equal(behind.x, (frame.x + frame.width + end.x) / 2);
  assert.equal(
    behind.y,
    (frame.y + FRAME.top + CARD.height / 2 + end.y + end.height / 2) / 2,
  );
  // The frame dragged by its header: its first card's centre is the point that finds a slot.
  assert.deepEqual(groups.dragPoint({ id: "frame:se-group", x: 100, y: 40 }), {
    x: 100 + FRAME.pad + CARD.width / 2,
    y: 40 + FRAME.top + CARD.height / 2,
  });
  assert.deepEqual(groups.dragPoint({ id: "s-open", x: 100, y: 40 }), {
    x: 100 + CARD.width / 2,
    y: 40 + CARD.height / 2,
  });
  assert.equal(groups.draggedId("frame:se-group"), "se-group");
  assert.equal(groups.draggedId("s-open"), "s-open");
});

test("the outline shows the new section with its scenes; the player's order is unchanged", async () => {
  const text = written(
    MIXED,
    groupPlan(readStudio(MIXED), MIXED, ["sc-arch", "sc-demo"]),
  );
  const [route] = outline(readStudio(text));
  const ids = route.items.map((i) => i.id);
  assert.deepEqual(ids, ["s-open", "se-new", "s-end"]);
  const row = route.items.find((i) => i.id === "se-new");
  assert.equal(row.title, "Section 1");
  assert.deepEqual(
    row.children.map((c) => c.id),
    ["sc-arch", "sc-demo"],
  );
  const resolve = (source, revisionId) =>
    resolveStory({
      root: {
        documentId: "00000000-0000-4000-8000-000000000293",
        revisionId,
        text: source,
      },
      lookup: async () => null,
    });
  const [plain, groupedOut] = [
    await resolve(MIXED, "plain"),
    await resolve(text, "grouped"),
  ];
  // The player expands an owned section stop into its scenes: the same stops in the same order.
  assert.deepEqual(groupedOut.routes, plain.routes);
  assert.deepEqual(groupedOut.routes[0].stops, [
    "s-open",
    "sc-arch",
    "sc-demo",
    "s-end",
  ]);
});

test("a section inside another section dropped on a route slot is refused in words", () => {
  const nested = read(
    "tests/fixtures/story-ops/section-create.after.md",
  ).replace(
    "      scenes:\n        - sc-arch\n        - sc-demo\n        - sc-detail\n      exits:\n        - done\n",
    '      scenes:\n        - sc-arch\n        - se-inner\n      exits:\n        - done\n    - id: se-inner\n      title: "The live part"\n      scenes:\n        - sc-demo\n        - sc-detail\n      exits:\n        - done\n',
  );
  const model = readStudio(nested);
  assert.equal(model.parent["se-inner"], "se-core");
  const decision = slotDrop(model, nested, "se-inner", 0);
  assert.equal(decision.kind, "refuse");
  assert.match(
    decision.reason,
    /“The live part” is part of the section .*Move the section, or change the order inside it\./,
  );
});

test("a refused Ungroup names the link that holds the section (review R4)", () => {
  const linked = dispatchStoryOperations(GROUPED, [
    {
      op: "createConnection",
      id: "cn-into",
      from: "sc-detail",
      to: "se-group",
      meaning: "goto",
    },
  ]);
  assert.equal(linked.ok, true, linked.message);
  const model = readStudio(linked.text);
  const dry = dispatchStoryOperations(linked.text, [
    { op: "ungroupSection", id: "se-group" },
  ]);
  assert.equal(dry.ok, false);
  assert.equal(dry.reason, "in-use");
  const name = (id) => `“${titleOf(model, id)}”`;
  assert.equal(
    sections.ungroupRefusal(model, "se-group", dry),
    `${name("se-group")} cannot be ungrouped while the link from ${name("sc-detail")} to ${name("se-group")} leads to it. Point that link at a stop first.`,
  );
  // A refusal with no link to name keeps the operation's own words, never a generic sentence.
  assert.equal(
    sections.ungroupRefusal(model, "se-group", {
      reason: "in-use",
      message: "Section se-other maps an exit to se-group; change that first.",
    }),
    "Section se-other maps an exit to se-group; change that first.",
  );
});

test("the Group button stands centred over the picks, clear of the row's go-to lane (critic C3)", () => {
  const model = readStudio(MIXED);
  const graph = mapGraph(model, { collapsed: {}, focus: null });
  const picks = graph.cards.filter((c) =>
    ["sc-arch", "sc-demo"].includes(c.id),
  );
  assert.equal(picks.length, 2);
  const place = groups.groupBarPlace(graph, picks);
  const { width, height, clearance } = groups.GROUP_BAR;
  const left = Math.min(...picks.map((c) => c.x));
  const right = Math.max(...picks.map((c) => c.x + c.width));
  assert.equal(place.x + width / 2, Math.round((left + right) / 2));
  // Every go-to lane along the row (studio-model gotoLane) runs below the button's bottom edge.
  const lanes = graph.cards
    .filter((a) => a.y === picks[0].y)
    .flatMap((a) =>
      graph.cards.map((b) =>
        a.id === b.id ? null : studio.gotoLane(graph, a.id, b.id),
      ),
    )
    .filter((lane) => lane !== null);
  assert.ok(lanes.length > 0);
  for (const lane of lanes)
    assert.ok(
      place.y + height + clearance <= lane,
      `${place.y + height} vs lane ${lane}`,
    );
  // In a story with a frame on the row, the button clears the frame's lane too.
  const grouped = readStudio(GROUPED);
  const g = mapGraph(grouped, {
    collapsed: { "se-group": false },
    focus: null,
  });
  const end = g.cards.filter((c) => ["s-open", "s-end"].includes(c.id));
  const frameTop = Math.min(...g.frames.map((f) => f.y));
  assert.ok(groups.groupBarPlace(g, end).y + height <= frameTop - 28);
});

test("a handed-over line's outer end stays on its card's live port while its inner end waits and travels; a port change closes over the trip (critic r7)", () => {
  const from = { sx: 0, sy: 0, tx: 100, ty: 50 };
  const glide = { from, delay: 30, inside: "source", outerAt: from };
  // The card after the section stepping aside: its port is at 170 now, and the arrow is on it,
  // while the end inside the section still waits for its card's delay.
  const to = { sx: 200, sy: 20, tx: 170, ty: 50 };
  const waiting = handoverAt(glide, to, 20, 160).at;
  assert.deepEqual(waiting, { sx: 0, sy: 0, tx: 170, ty: 50 });
  const mid = handoverAt(glide, to, 110, 160).at;
  assert.ok(mid.sx > 100 && mid.sx < 200, String(mid.sx));
  assert.equal(mid.tx, 170);
  assert.equal(mid.ty, 50);
  // With the end inside the section the target: the source stays on its port.
  const other = handoverAt({ ...glide, inside: "target" }, to, 20, 160).at;
  assert.deepEqual(other, { sx: 200, sy: 20, tx: 100, ty: 50 });
  // The outer end changes port at the hand-over (a detour's bottom for a row's left): it closes
  // the difference over the trip, on the port as that moves, and no jump in the first frame.
  const ported = { ...glide, outerAt: { sx: 0, sy: 0, tx: 140, ty: 90 } };
  const first = handoverAt(ported, { ...to, tx: 140, ty: 90 }, 0, 160).at;
  assert.equal(first.tx, 100);
  assert.equal(first.ty, 50);
  const along = handoverAt(ported, { ...to, tx: 150, ty: 90 }, 110, 160).at;
  assert.ok(along.tx > 110 && along.tx < 150, String(along.tx));
  assert.deepEqual(handoverAt(ported, to, 190, 160), { at: to, done: true });
});

test("what the studio says has typographic apostrophes (critic r7)", () => {
  for (const [file, said] of [
    ["map-drop.ts", "change the route’s order instead."],
    ["studio-store.ts", "the studio’s undo steps were cleared."],
    ["studio-store.ts", "A section’s exit cannot be changed this way."],
    ["studio-store.ts", "each of the section’s ways out"],
    ["route-model.ts", "to the section’s exit"],
    ["section-studio.tsx", "The route’s next stop"],
    ["section-studio.tsx", "read this section’s source"],
  ]) {
    const source = read(`src/story-studio/${file}`);
    assert.ok(source.includes(said), `${file}: ${said}`);
    assert.ok(!source.includes(said.replace("’", "'")), `${file}: ${said}`);
  }
});

test("grouping motion is the tokens': no raw duration or easing, the wait is the base rung (review R2)", async () => {
  const css = read("src/story-studio/studio-groups.css");
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.deepEqual(rules.match(/\b(?!0ms)\d+m?s\b/g) ?? [], []);
  assert.equal(/cubic-bezier/.test(rules), false);
  assert.match(rules, /var\(--duration-base\) var\(--ease-standard\)/);
  assert.equal(groups.GROUP_MOTION_MS, undefined);
  const { motionMs } = await server.ssrLoadModule("/src/motion.ts");
  assert.equal(groups.groupMotionMs(), motionMs("base"));
});

test("a line handed between a stack and its cards waits for its card, travels, and ends when its time is up on the transition's clock, drawn or not (review r4 N1, r6)", () => {
  const from = { sx: 0, sy: 0, tx: 100, ty: 0 };
  const to = { sx: 200, sy: 0, tx: 100, ty: 0 };
  const glide = { from, delay: 30, inside: "source", outerAt: from };
  // Its clock not started yet: where it showed.
  assert.deepEqual(handoverAt(glide, to, 0, 160), { at: from, done: false });
  // Its card's entry delay not over: it waits where it showed.
  assert.deepEqual(handoverAt(glide, to, 20, 160), { at: from, done: false });
  // Halfway: on its way, past halfway on the standard curve.
  const mid = handoverAt(glide, to, 110, 160);
  assert.equal(mid.done, false);
  assert.ok(mid.at.sx > 100 && mid.at.sx < 200, String(mid.at.sx));
  assert.equal(mid.at.tx, 100);
  // Its time up: at its place, done.
  assert.deepEqual(handoverAt(glide, to, 190, 160), { at: to, done: true });
  // Its ends gone on the way (a card unmounted): not drawn, and done once its time is up all
  // the same, so its frame loop stops.
  assert.deepEqual(handoverAt(glide, null, 100, 160), {
    at: null,
    done: false,
  });
  assert.deepEqual(handoverAt(glide, null, 190, 160), {
    at: null,
    done: true,
  });
});

test("a card's glide clock starts at its first frame and moves on at most one nominal frame per frame (review r5)", () => {
  const slack = 160;
  const clock = { start: null, last: 0, elapsed: 0 };
  // Its first frame starts it at nothing, however late that frame comes.
  tickGlide(clock, 1050, slack);
  assert.deepEqual(clock, { start: 1050, last: 1050, elapsed: 0 });
  // A frame on time adds its time.
  tickGlide(clock, 1060, slack);
  assert.equal(clock.elapsed, 10);
  // A long frame (40 ms: an expanded section mounting) adds one nominal frame, not its length.
  tickGlide(clock, 1100, slack);
  assert.equal(clock.elapsed, 10 + GLIDE_FRAME_MS);
  assert.equal(clock.last, 1100);
  assert.ok(Math.abs(GLIDE_FRAME_MS - 1000 / 60) < 1e-9);
  // A frame stamped before the last (clock skew) adds nothing.
  tickGlide(clock, 1090, slack);
  assert.equal(clock.elapsed, 10 + GLIDE_FRAME_MS);
  assert.equal(clock.start, 1050);
});

test("a glide's clock never falls more than its slack behind the wall (review r6)", () => {
  const slack = 160;
  const token = 160;
  // Every frame long (50 ms, a machine under load): the clamp costs time up to the slack, then
  // the clock keeps to the wall, so the glide ends one slack late, not three times its token.
  const steady = { start: null, last: 0, elapsed: 0 };
  let now = 0;
  tickGlide(steady, now, slack);
  while (steady.elapsed < token) {
    now += 50;
    const before = steady.elapsed;
    tickGlide(steady, now, slack);
    assert.ok(steady.elapsed > before, "it always moves on");
    assert.ok(steady.elapsed >= now - slack, `${steady.elapsed} at ${now}`);
    assert.ok(steady.elapsed <= now, "it never leads the wall");
  }
  assert.ok(now <= token + slack + 50, `the ${token} ms glide ended at ${now}`);

  // While within the slack a long frame costs time as before: no step past one nominal frame.
  const within = { start: null, last: 0, elapsed: 0 };
  tickGlide(within, 0, slack);
  tickGlide(within, 140, slack);
  assert.equal(within.elapsed, GLIDE_FRAME_MS);

  // A frame longer than the slack catches up only to the slack.
  const stall = { start: null, last: 0, elapsed: 0 };
  tickGlide(stall, 0, slack);
  tickGlide(stall, 500, slack);
  assert.equal(stall.elapsed, 500 - slack);

  // Frames on time never feel the cap, however long the glide runs.
  const smooth = { start: null, last: 0, elapsed: 0 };
  for (let at = 0; at <= 1000; at += 10) tickGlide(smooth, at, slack);
  assert.equal(smooth.elapsed, 1000);
});

test("a glide's clock running back takes the same per-frame step, stops at nothing and has no wall to catch up with (critic r6)", () => {
  const slack = 160;
  const clock = { start: 0, last: 1000, elapsed: 100, back: true };
  tickGlide(clock, 1010, slack);
  assert.equal(clock.elapsed, 90);
  // A long frame costs time, one nominal frame at most, however far behind the wall it is.
  tickGlide(clock, 5000, slack);
  assert.equal(clock.elapsed, 90 - GLIDE_FRAME_MS);
  for (let at = 5016; at < 5300; at += 16) tickGlide(clock, at, slack);
  assert.equal(clock.elapsed, 0);
});

/** A page for `sectionMotion`: frames run by hand, animations are plain objects. */
function motionPage({ slack = 160 } = {}) {
  const page = {
    at: 0,
    reduced: false,
    animations: [],
    frames: new Map(),
    next: 1,
    host: {
      animations: () => page.animations,
      now: () => page.at,
      frame: (run) => {
        const id = page.next++;
        page.frames.set(id, run);
        return id;
      },
      cancelFrame: (id) => page.frames.delete(id),
      reduced: () => page.reduced,
      slack: () => slack,
    },
    /** Runs the frame due `dt` ms from now. */
    step(dt = 16) {
      page.at += dt;
      const due = [...page.frames.values()];
      page.frames.clear();
      for (const run of due) run();
    },
  };
  return page;
}
/** A CSS animation: counts what script does to it, and has no finish, on purpose. */
function cssAnimation(page, end = 160) {
  const animation = {
    playState: "running",
    writes: 0,
    pauses: 0,
    cancels: 0,
    time: null,
    get currentTime() {
      return animation.time;
    },
    set currentTime(value) {
      animation.writes++;
      animation.time = value;
    },
    effect: { getComputedTiming: () => ({ endTime: end }) },
    pause() {
      animation.pauses++;
      animation.playState = "paused";
    },
    cancel() {
      animation.cancels++;
      animation.playState = "idle";
    },
  };
  page.animations.push(animation);
  return animation;
}

test("one section transition: its animations pause when first seen and follow its clock, held at their end (review r6)", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const run = motion.begin("s", "open");
  const fade = cssAnimation(page, 40);
  motion.after(run, 1000, () => {});
  page.step();
  assert.equal(fade.playState, "paused");
  assert.equal(fade.time, 0);
  // Each frame shows the time the clock had a frame before: what the lines paint in that frame.
  page.step();
  assert.equal(fade.time, 0);
  page.step();
  assert.equal(fade.time, 16);
  page.step();
  assert.equal(fade.time, 32);
  page.step();
  assert.equal(fade.time, 40, "held at its end");
  page.step();
  assert.equal(fade.time, 40, "never past its end");
  assert.equal(fade.pauses, 1);
  assert.equal(fade.cancels, 0, "it stays until its transition ends");
});

test("one section transition: an animation seen late goes to where the others are", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const run = motion.begin("s", "open");
  motion.after(run, 1000, () => {});
  page.step();
  page.step();
  page.step();
  page.step();
  assert.equal(motion.clockOf("s").elapsed, 48);
  const late = cssAnimation(page);
  page.step();
  assert.equal(late.time, 48);
});

test("one section transition: an animation the stylesheet took away is dropped untouched (critic r5 BLOCK)", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const run = motion.begin("s", "open");
  motion.after(run, 1000, () => {});
  const fade = cssAnimation(page);
  page.step();
  const seen = { writes: fade.writes, pauses: fade.pauses };
  // Its class went: CSS cancelled it. A write now would revive it outside CSS's control.
  fade.playState = "idle";
  page.step();
  page.step();
  assert.deepEqual({ writes: fade.writes, pauses: fade.pauses }, seen);
  assert.equal(fade.cancels, 0);
  assert.equal(fade.time, 0);
  // And it is never sighted again, though the page still lists it.
  page.step();
  assert.deepEqual({ writes: fade.writes, pauses: fade.pauses }, seen);
});

test("one section transition: nothing stays held when it ends, and its frame loop stops with it (review r6 NB5)", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const run = motion.begin("s", "close");
  const fade = cssAnimation(page);
  let done = 0;
  motion.after(run, 32, () => done++);
  page.step();
  page.step();
  assert.equal(done, 0);
  assert.equal(page.frames.size, 1);
  page.step();
  assert.equal(done, 1);
  assert.equal(fade.playState, "idle", "cancelled, not held");
  assert.equal(fade.cancels, 1);
  assert.equal(page.frames.size, 0, "no frame asked for once nothing is left");
  assert.equal(motion.way("s"), null);
  assert.equal(motion.clockOf("s"), null);
  // A later transition starts the loop again.
  motion.begin("s", "open");
  assert.equal(page.frames.size, 1);
});

test("one section transition: its waits run on its clock, so a slow machine's fades and waits stay together (review r6)", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const run = motion.begin("s", "close");
  const fade = cssAnimation(page, 160);
  let doneAt = null;
  let clockAtDone = null;
  motion.after(run, 160, () => {
    doneAt = page.at;
    clockAtDone = motion.clockOf("s").elapsed;
  });
  page.step(50);
  const seen = [];
  while (doneAt === null && page.at < 2000) {
    page.step(50);
    seen.push(fade.time);
  }
  // On the wall its 160 ms were up at the fourth frame; on its clock they take longer, and the
  // wall cap keeps them within one slack of the token.
  assert.ok(clockAtDone >= 160, `its clock read ${clockAtDone} when it ran`);
  assert.ok(doneAt > 50 + 160, `done at ${doneAt}`);
  assert.ok(doneAt <= 50 + 160 + 160 + 50, `done at ${doneAt}`);
  assert.ok(
    seen.every((time, i) => i === 0 || time >= seen[i - 1]),
    `its fade only moves on: ${seen}`,
  );
});

test("one section transition: a phase begun later runs its animations from the phase's start", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const run = motion.begin("s", "close");
  motion.after(run, 1000, () => {});
  page.step();
  page.step();
  page.step();
  motion.mark(run);
  const fade = cssAnimation(page);
  page.step();
  assert.equal(fade.time, 0);
  page.step();
  assert.equal(fade.time, 16);
});

test("one section transition: a new one replaces the old, its waits dropped and its animations let go", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const first = motion.begin("s", "open");
  const fade = cssAnimation(page);
  let ran = 0;
  motion.after(first, 32, () => ran++);
  page.step();
  assert.equal(motion.way("s"), "open");
  const second = motion.begin("s", "close");
  assert.equal(fade.playState, "idle");
  assert.equal(motion.way("s"), "close");
  assert.notEqual(motion.clockOf("s"), first.clock);
  motion.after(second, 1000, () => {});
  page.animations.length = 0;
  page.step();
  page.step();
  page.step();
  page.step();
  assert.equal(ran, 0);
});

test("one section transition: two sections keep clocks of their own, and one ending leaves the other running", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const a = motion.begin("a", "open");
  motion.after(a, 16, () => {});
  page.step();
  const b = motion.begin("b", "close");
  motion.after(b, 1000, () => {});
  page.step();
  page.step();
  assert.equal(motion.way("a"), null);
  assert.equal(motion.way("b"), "close");
  assert.equal(motion.clockOf("b").elapsed, 16);
  assert.equal(page.frames.size, 1);
});

test("one section transition: reduced motion coming on ends it at once, its waits and the waits they start included (review r6)", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const run = motion.begin("s", "open");
  const fade = cssAnimation(page);
  const order = [];
  motion.after(run, 1000, () => {
    order.push("first");
    motion.after(run, 1000, () => order.push("second"));
  });
  page.step();
  page.reduced = true;
  page.step();
  assert.deepEqual(order, ["first", "second"]);
  assert.equal(fade.playState, "idle");
  assert.equal(page.frames.size, 0, "the loop stops with it");
  assert.equal(motion.way("s"), null);
});

test("one section transition: stopped (the map gone), nothing it had due runs and nothing stays held", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const run = motion.begin("s", "open");
  const fade = cssAnimation(page);
  let ran = 0;
  motion.after(run, 16, () => ran++);
  page.step();
  motion.stop();
  assert.equal(fade.playState, "idle");
  assert.equal(page.frames.size, 0);
  page.step();
  page.step();
  assert.equal(ran, 0);
  assert.equal(motion.way("s"), null);
});

test("a turned transition runs back from what shows on the same step, with nothing cancelled, then arrives (critic r6)", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const run = motion.begin("s", "open");
  const fade = cssAnimation(page);
  let dropped = 0;
  motion.after(run, 500, () => dropped++);
  page.step(10);
  for (let i = 0; i < 5; i++) page.step(10);
  // The clock stands a frame ahead of what shows.
  assert.equal(fade.time, 40);
  assert.equal(run.clock.elapsed, 50);
  const arrived = [];
  assert.equal(
    motion.turn("s", () =>
      arrived.push({ time: fade.time, state: fade.playState }),
    ),
    true,
  );
  assert.equal(motion.way("s"), "close");
  assert.equal(motion.clockOf("s").back, true);
  // No step the old way, and the first frame after the turn shows the same.
  const times = [];
  for (let i = 0; i < 5; i++) {
    page.step(10);
    times.push(fade.time);
  }
  assert.deepEqual(times, [40, 30, 20, 10, 0]);
  // The frame that writes nothing arrives, with the animation still its own until the end.
  assert.deepEqual(arrived, [{ time: 0, state: "paused" }]);
  assert.equal(dropped, 0, "what was due going the other way is dropped");
  assert.equal(fade.cancels, 1, "cancelled only once it has arrived");
  assert.equal(motion.way("s"), null);
  assert.equal(page.frames.size, 0, "the loop ends with it");
});

test("a turn taken before the first frame arrives at once; a second turn and an unknown section are no", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  assert.equal(
    motion.turn("nothing", () => assert.fail("nothing runs")),
    false,
  );
  motion.begin("s", "open");
  let arrived = 0;
  assert.equal(
    motion.turn("s", () => arrived++),
    true,
  );
  assert.equal(
    motion.turn("s", () => assert.fail("already running back")),
    false,
  );
  page.step();
  assert.equal(arrived, 1);
  assert.equal(motion.way("s"), null);
});

test("a transition begun as a turn arrives asks for one frame, not one for each of them (coordinator r9)", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  motion.begin("s", "open");
  motion.turn("s", () => motion.begin("s", "close"));
  page.step();
  assert.equal(motion.way("s"), "close");
  assert.equal(page.frames.size, 1);
});

test("a transition whose animations have all ended does not turn: nothing is left to run back", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const run = motion.begin("s", "open");
  cssAnimation(page, 30);
  motion.after(run, 1000, () => {});
  for (let i = 0; i < 6; i++) page.step(10);
  assert.ok(run.clock.elapsed >= 30);
  assert.equal(
    motion.turn("s", () => assert.fail("no way back to draw")),
    false,
  );
  assert.equal(motion.way("s"), "open", "it goes on as it was");
});

test("a turned transition: reduced motion coming on ends it at once, a stop drops it", () => {
  const page = motionPage();
  const motion = sectionMotion(page.host);
  const run = motion.begin("s", "open");
  const fade = cssAnimation(page);
  motion.after(run, 500, () => {});
  for (let i = 0; i < 6; i++) page.step(10);
  let arrived = 0;
  motion.turn("s", () => arrived++);
  page.step(10);
  page.reduced = true;
  page.step(10);
  assert.equal(arrived, 1, "the wait runs with it");
  assert.equal(fade.cancels, 1);
  assert.equal(motion.way("s"), null);

  const other = sectionMotion(page.host);
  page.reduced = false;
  const second = other.begin("t", "open");
  const fading = cssAnimation(page);
  other.after(second, 500, () => {});
  for (let i = 0; i < 6; i++) page.step(10);
  other.turn("t", () => assert.fail("stopped: nothing runs"));
  other.stop();
  page.step(10);
  assert.equal(fading.cancels, 1);
  assert.equal(other.way("t"), null);
});
