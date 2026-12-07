import assert from "node:assert/strict";
import { test } from "node:test";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import { snapWhiteboardBox } from "../../src/spec/whiteboard-snap.mjs";
import { readFileSync } from "node:fs";

const small = loadWhiteboard(
  readFileSync(
    new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
    "utf8",
  ),
).board;
const box = (x, y = 500, w = 20, h = 20) => ({ x, y, w, h });
const target = (id, x, w = 30) => ({ id, box: box(x, 0, w) });
const horizontal = (request) =>
  snapWhiteboardBox({
    box: box(0),
    zoom: 1,
    targets: [],
    grid: 0,
    mode: { y: "none" },
    ...request,
  });

test("P1 uses nearest target before edge priority, then ID at a tie across zero", () => {
  const a = target("a", 1);
  const b = target("b", -31);
  for (const targets of [
    [b, a],
    [a, b],
  ]) {
    const result = horizontal({ targets });
    assert.equal(result.box.x, 1);
    assert.equal(result.guides[0].target.id, "a");
  }
  const edge = target("z-edge", 1);
  const centre = target("a-centre", -16, 32);
  const nearer = horizontal({ targets: [edge, centre], box: box(-10) });
  assert.equal(nearer.guides[0].target.id, "a-centre");
  const tie = horizontal({ targets: [target("z", 21), target("a", -11, 40)] });
  assert.equal(tie.guides[0].target.id, "z");
  assert.equal(tie.box.x, 1);
});

test("P1 bypass returns the raw box and no guides", () => {
  const raw = box(-0.123, 5.234);
  assert.deepEqual(
    horizontal({ box: raw, targets: [target("a", 1)], grid: 8, bypass: true }),
    {
      box: raw,
      guides: [],
    },
  );
});

for (const zoom of [0.25, 1, 4]) {
  for (const sign of [-1, 1]) {
    test(`P2 release matches edge, centre and gap guides at ${zoom * 100}% on side ${sign}`, () => {
      const origin = sign * 1000;
      const api = small.objects.find(({ id }) => id === "s-api");
      const a = { id: api.id, box: box(origin, 40, api.box.w, api.box.h) };
      const b = { id: "neighbor", box: box(origin + 300, 40, 200, 120) };
      for (const distance of [-4 / zoom, 4 / zoom]) {
        const edge = horizontal({
          box: box(origin + distance, 500, 300),
          targets: [a],
          zoom,
        });
        assert.equal(edge.guides[0].kind, "line");
        assert.equal(edge.guides[0].anchor, "start");
        assert.equal(
          edge.box.x,
          edge.guides[0].at,
          "released edge equals the visible guide",
        );
        assert.equal(edge.box.x, origin);

        const centre = horizontal({
          box: box(origin + 80 + distance / 2, 500, 40),
          targets: [a],
          zoom,
        });
        assert.equal(centre.guides[0].anchor, "centre");
        assert.equal(centre.box.x, origin + 80);
        assert.equal(
          centre.box.x + 20,
          centre.guides[0].at,
          "released centre equals the visible guide",
        );

        const gap = horizontal({
          box: box(origin + 600 + distance, 40, 200, 120),
          targets: [a, b],
          zoom,
        });
        assert.equal(gap.guides[0].kind, "gap");
        assert.equal(gap.box.x, origin + 600);
        assert.equal(
          gap.box.x,
          gap.guides[0].at,
          "released gap target equals the visible guide",
        );
        assert.equal(gap.box.x - (b.box.x + b.box.w), gap.guides[0].gap);
        assert.deepEqual(gap.guides[0].spans, [
          [origin + 200, origin + 300],
          [origin + 500, origin + 600],
        ]);
      }
      const at = (pixels) =>
        horizontal({
          box: box(origin - pixels / zoom, 500, 300),
          targets: [a],
          zoom,
          mode: { x: "start", y: "none" },
        });
      assert.equal(at(8).box.x, origin);
      assert.equal(at(9).box.x, origin - 9 / zoom);
      assert.deepEqual(at(9).guides, []);
    });
  }
}

test("grid uses an eight-unit lattice, and a reusable ruler guide can snap a resize", () => {
  assert.equal(horizontal({ box: box(-13.12), grid: undefined }).box.x, -16);
  const result = horizontal({
    box: box(-20, 50, 29.12),
    mode: { x: "end", y: "none" },
    reusableGuides: [{ id: "ruler", axis: "x", at: 10.25 }],
    zoom: 4,
  });
  assert.deepEqual(result.box, box(-20, 50, 30.25));
  assert.deepEqual(result.guides, [
    { kind: "reusable", id: "ruler", axis: "x", at: 10.25, anchor: "end" },
  ]);
});

test("unrepresentable positions never emit a misleading guide", () => {
  const result = horizontal({
    box: box(9.89, 50, 20),
    zoom: 50,
    targets: [target("fractional-centre", 0, 40.01)],
  });
  assert.deepEqual(result, { box: box(9.89, 50, 20), guides: [] });
});

test("both axes snap and the line extent spans the final box plus eight screen pixels", () => {
  const result = snapWhiteboardBox({
    box: box(9, 19),
    targets: [{ id: "a", box: box(10, 20, 80, 80) }],
    zoom: 4,
    grid: 0,
  });
  assert.deepEqual(result.box, box(10, 20));
  assert.deepEqual(
    result.guides.map(({ axis, from, to }) => ({ axis, from, to })),
    [
      { axis: "x", from: 18, to: 102 },
      { axis: "y", from: 8, to: 92 },
    ],
  );
});

test("gap placement works between neighbours and does not scan beyond the nearest fifty", () => {
  const neighbors = [
    { id: "near-left", box: box(0, 0) },
    { id: "near-right", box: box(180, 0) },
  ];
  const between = horizontal({ box: box(91, 0), targets: neighbors, zoom: 4 });
  assert.equal(between.box.x, 90);
  assert.deepEqual(between.guides[0].spans, [
    [20, 90],
    [110, 180],
  ]);
  const closer = Array.from({ length: 50 }, (_, i) => ({
    id: `cover-${i}`,
    box: box(20, 0, 150),
  }));
  const capped = horizontal({
    box: box(91, 0),
    targets: [...neighbors, ...closer],
    zoom: 4,
  });
  assert.equal(capped.box.x, 91);
  assert.deepEqual(capped.guides, []);
});

test("equal-gap brackets lie in the shared cross-axis band of their three boxes", () => {
  const left = { id: "left", box: box(0, 5, 20, 10) };
  const right = { id: "right", box: box(180, 10, 20, 10) };
  const proposed = box(91, 0);
  const commonBand = horizontal({
    box: proposed,
    targets: [left, right],
    zoom: 4,
  });
  assert.equal(commonBand.box.x, 90);
  assert.equal(commonBand.guides[0].cross, 12.5);
  const differentRows = horizontal({
    box: proposed,
    targets: [{ ...left, box: box(0, 0, 20, 5) }, right],
    zoom: 4,
  });
  assert.deepEqual(differentRows, { box: proposed, guides: [] });
});

test("the 50th nearest candidate can complete a gap, the 51st cannot", () => {
  const pair = [
    { id: "first", box: box(0, 0) },
    { id: "second", box: box(100, 0) },
  ];
  const closer = Array.from({ length: 49 }, (_, i) => ({
    id: `close-${i}`,
    box: box(145, 0, 160),
  }));
  const request = { box: box(199, 0), zoom: 4 };
  const included = horizontal({
    ...request,
    targets: [...pair, ...closer.slice(1)],
  });
  assert.equal(included.box.x, 200);
  assert.deepEqual(included.guides[0].targets, ["first", "second"]);
  const excluded = horizontal({ ...request, targets: [...pair, ...closer] });
  assert.deepEqual(excluded, { box: request.box, guides: [] });
});

test("a perpendicular snap that leaves the gap's row lets the grid retake that axis", () => {
  const result = snapWhiteboardBox({
    box: box(199, 19),
    zoom: 4,
    grid: 9,
    targets: [
      { id: "first", box: box(0, 0) },
      { id: "second", box: box(100, 0) },
    ],
  });
  assert.deepEqual(result.box, box(198, 20));
  assert.deepEqual(
    result.guides.map(({ axis, kind }) => [axis, kind]),
    [
      ["x", "grid"],
      ["y", "line"],
    ],
  );
});

test("a gap narrower than the moving box offers no inner target", () => {
  const proposed = box(13, 0, 30);
  const result = horizontal({
    box: proposed,
    targets: [
      { id: "left", box: box(0, 0) },
      { id: "right", box: box(36, 0) },
    ],
    zoom: 4,
  });
  assert.deepEqual(result, { box: proposed, guides: [] });
});

test("the grid is a fallback even when its lattice point is closer", () => {
  const proposed = box(32.2);
  const result = horizontal({
    box: proposed,
    targets: [target("edge", 34)],
    grid: 8,
    zoom: 4,
  });
  assert.equal(result.box.x, 34);
  assert.equal(result.guides[0].kind, "line");
});

test("a reusable guide only applies to its own axis", () => {
  const proposed = box(9.25);
  const result = horizontal({
    box: proposed,
    reusableGuides: [{ id: "other-axis", axis: "y", at: 10.3 }],
    zoom: 4,
  });
  assert.deepEqual(result, { box: proposed, guides: [] });
});

test("resize rejects either edge below the editor minimum and accepts a caller's minimum", () => {
  const proposed = box(100, 0, 8);
  for (const [mode, other, expected] of [
    ["end", target("near-end", 50, 51), box(100, 0, 1)],
    ["start", target("near-start", 107, 50), box(107, 0, 1)],
  ]) {
    const request = {
      box: proposed,
      mode: { x: mode, y: "none" },
      targets: [other],
    };
    assert.deepEqual(horizontal(request), { box: proposed, guides: [] });
    assert.deepEqual(horizontal({ ...request, min: 1 }).box, expected);
  }
  const accepted = horizontal({
    box: box(100, 0, 10),
    mode: { x: "end", y: "none" },
    targets: [target("exact-minimum", 71, 37)],
  });
  assert.equal(accepted.box.w, 8);
});

test("equal gaps do not move the edge in a resize", () => {
  const proposed = box(199, 0);
  const result = horizontal({
    box: proposed,
    mode: { x: "start", y: "none" },
    zoom: 4,
    targets: [
      { id: "first", box: box(0, 0) },
      { id: "second", box: box(100, 0) },
    ],
  });
  assert.deepEqual(result, { box: proposed, guides: [] });
});

test("snapped boxes and all guide coordinates use positive zero", () => {
  const grid = snapWhiteboardBox({ box: box(-0.001, -3, 8), zoom: 1 });
  assert.equal(grid.box.x, 0);
  assert.equal(grid.box.y, 0);
  for (const guide of grid.guides) assert.equal(Object.is(guide.at, -0), false);

  const line = horizontal({
    box: box(0, 0, 8),
    targets: [target("edge", 0)],
    zoom: 4000,
  });
  assert.equal(Object.is(line.guides[0].from, -0), false);
  assert.equal(line.guides[0].from, 0);

  const raw = horizontal({ box: box(-0, -0.003, 8), bypass: true });
  assert.equal(Object.is(raw.box.x, -0), false);
  assert.equal(raw.box.y, -0.003);
});

test("a move still snaps when its box is narrower than the resize minimum", () => {
  const result = horizontal({
    box: box(19, 50, 5),
    targets: [target("edge", 20)],
    zoom: 4,
  });
  assert.equal(result.box.x, 20);
  assert.equal(result.box.w, 5);
  assert.equal(result.guides[0].at, 20);
});

test("omitting zoom quantizes the proposed box without snapping", () => {
  const proposed = box(19.345, 23.123, 5);
  const result = snapWhiteboardBox({
    box: proposed,
    targets: [target("edge", 20)],
  });
  assert.deepEqual(result, { box: box(19.35, 23.12, 5), guides: [] });
});

test("a perpendicular snap that leaves a vertical gap's column retries on Y", () => {
  const result = snapWhiteboardBox({
    box: box(19, 199),
    zoom: 4,
    grid: 9,
    targets: [
      { id: "first", box: box(0, 0) },
      { id: "second", box: box(0, 100) },
    ],
  });
  assert.deepEqual(result.box, box(20, 198));
  assert.deepEqual(
    result.guides.map(({ axis, kind }) => [axis, kind]),
    [
      ["x", "line"],
      ["y", "grid"],
    ],
  );
});
