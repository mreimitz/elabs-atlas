// DG-532 S4 (unit half): the study's board snap resolver (src/whiteboard-study/snap.ts).
// "Drag an object to an edge, centre and equal-gap target at 25%, 100% and 400% zoom, at x<0
// and x>0: released coordinates equal the displayed target exactly; typing the same numbers
// gives the same geometry." The released rectangle is the last snapped one; the displayed
// target is the guide the resolver returns for it.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BOARD_GRID_UNITS,
  BOARD_SNAP_CAPTURE_PX,
  BOARD_SNAP_RELEASE_PX,
  snapBoardRect,
} from "../../src/whiteboard-study/snap.ts";
import {
  formatUnits,
  objectById,
  parseUnits,
  setObjectBox,
} from "../../src/whiteboard-study/model.ts";
import {
  WB_SMALL,
  loadStudyBoard,
} from "../../src/whiteboard-study/sample-board.ts";

const ZOOMS = [0.25, 1, 4];
// x>0 and x<0: every target and every result lies on that side of the origin.
const SIDES = [
  { name: "x>0", origin: 1000 },
  { name: "x<0", origin: -2000 },
];

/** Typing the released numbers into X, Y, W and H gives the same box. */
function typedEqualsReleased(rect) {
  const board = {
    whiteboard: 1,
    objects: [{ id: "s", type: "sticky", box: { x: 0, y: 0, w: 10, h: 10 } }],
  };
  const typed = {
    x: parseUnits(formatUnits(rect.x)),
    y: parseUnits(formatUnits(rect.y)),
    w: parseUnits(formatUnits(rect.w)),
    h: parseUnits(formatUnits(rect.h)),
  };
  const next = setObjectBox(board, "s", typed);
  assert.deepEqual(objectById(next, "s").box, rect);
}

test("the defaults are DG-532's: capture 8 px, release 12 px, grid 16 units", () => {
  assert.equal(BOARD_SNAP_CAPTURE_PX, 8);
  assert.equal(BOARD_SNAP_RELEASE_PX, 12);
  assert.equal(BOARD_GRID_UNITS, 16);
});

for (const side of SIDES)
  for (const zoom of ZOOMS) {
    const capture = BOARD_SNAP_CAPTURE_PX / zoom;
    const O = side.origin;
    const A = { id: "A", rect: { x: O, y: 0, w: 100, h: 100 } };
    const B = { id: "B", rect: { x: O + 200, y: 0, w: 100, h: 100 } };

    test(`edge target at ${zoom * 100}% zoom, ${side.name}`, () => {
      for (const d of [capture / 2, -capture / 2]) {
        const { rect, guides } = snapBoardRect({
          rect: { x: O + d, y: 400, w: 300, h: 60 },
          targets: [A],
          zoom,
        });
        const guide = guides.find((g) => g.axis === "x");
        assert.equal(guide.kind, "line");
        assert.equal(guide.anchor, "start");
        assert.deepEqual(guide.target, { id: "A", anchor: "start" });
        assert.equal(rect.x, guide.at, "released x equals the displayed line");
        assert.equal(rect.x, A.rect.x);
        assert.equal(rect.w, 300, "a move keeps the size");
        assert.ok(side.origin > 0 ? rect.x > 0 : rect.x < 0);
        typedEqualsReleased(rect);
      }
    });

    test(`centre target at ${zoom * 100}% zoom, ${side.name}`, () => {
      for (const d of [capture / 4, -capture / 4]) {
        const { rect, guides } = snapBoardRect({
          rect: { x: O + 30 + d, y: 400, w: 40, h: 60 },
          targets: [A],
          zoom,
        });
        const guide = guides.find((g) => g.axis === "x");
        assert.equal(guide.kind, "line");
        assert.equal(guide.anchor, "centre");
        assert.deepEqual(guide.target, { id: "A", anchor: "centre" });
        assert.equal(
          rect.x + rect.w / 2,
          guide.at,
          "released centre equals the line",
        );
        assert.equal(rect.x, O + 30);
        typedEqualsReleased(rect);
      }
    });

    test(`equal-gap target at ${zoom * 100}% zoom, ${side.name}`, () => {
      for (const d of [capture / 2, -capture / 2]) {
        const { rect, guides } = snapBoardRect({
          rect: { x: O + 400 + d, y: 0, w: 100, h: 100 },
          targets: [A, B],
          zoom,
        });
        const guide = guides.find((g) => g.axis === "x");
        assert.equal(guide.kind, "gap");
        assert.equal(guide.gap, 100);
        assert.equal(
          rect.x,
          guide.at,
          "released x equals the displayed position",
        );
        assert.equal(
          rect.x - (B.rect.x + B.rect.w),
          guide.gap,
          "the new gap is the shown gap",
        );
        assert.equal(
          B.rect.x - (A.rect.x + A.rect.w),
          guide.gap,
          "and equals the row's gap",
        );
        assert.deepEqual(guide.spans, [
          [O + 100, O + 200],
          [O + 300, O + 400],
        ]);
        typedEqualsReleased(rect);
      }
    });
  }

test("outside the capture distance nothing but the grid snaps", () => {
  for (const zoom of ZOOMS) {
    const capture = BOARD_SNAP_CAPTURE_PX / zoom;
    const { rect, guides } = snapBoardRect({
      rect: { x: 1100 + capture + 1.5, y: 400, w: 300, h: 60 },
      targets: [{ id: "A", rect: { x: 1000, y: 0, w: 100, h: 100 } }],
      zoom,
      grid: 0,
    });
    assert.equal(rect.x, 1100 + capture + 1.5);
    assert.equal(guides.length, 0);
  }
});

test("capture at 8 px, hold to 12 px, then follow the pointer again (100%)", () => {
  const A = { id: "A", rect: { x: 0, y: 0, w: 100, h: 100 } };
  const at = (x, previous) =>
    snapBoardRect({
      rect: { x, y: 400, w: 300, h: 60 },
      targets: [A],
      zoom: 1,
      previous,
    });
  const first = at(7);
  assert.equal(first.rect.x, 0);
  const held = at(11, first.state);
  assert.equal(held.rect.x, 0, "held within the release distance");
  assert.equal(held.guides[0].kind, "line");
  const released = at(13, held.state);
  assert.equal(released.guides.find((g) => g.axis === "x").kind, "grid");
  assert.equal(released.rect.x, 16, "beyond 12 px the grid takes over");
  const fresh = at(11);
  assert.notEqual(
    fresh.guides.find((g) => g.axis === "x").kind,
    "line",
    "11 px does not capture",
  );
});

test("the screen threshold scales with zoom: 400% captures within 2 units only", () => {
  const A = { id: "A", rect: { x: 0, y: 0, w: 100, h: 100 } };
  const near = snapBoardRect({
    rect: { x: 1.75, y: 400, w: 300, h: 60 },
    targets: [A],
    zoom: 4,
  });
  assert.equal(near.rect.x, 0);
  const far = snapBoardRect({
    rect: { x: 2.25, y: 400, w: 300, h: 60 },
    targets: [A],
    zoom: 4,
    grid: 0,
  });
  assert.equal(far.rect.x, 2.25);
});

test("resizing an end edge snaps that edge only and keeps the start", () => {
  const A = { id: "A", rect: { x: -500, y: 0, w: 100, h: 100 } };
  const { rect } = snapBoardRect({
    rect: { x: -800, y: 400, w: 297, h: 60 },
    targets: [A],
    zoom: 1,
    mode: { x: "end", y: "none" },
  });
  assert.equal(rect.x, -800);
  assert.equal(rect.x + rect.w, -500, "the end edge lands on A's start");
  assert.equal(rect.y, 400);
});

test("a result with more than two decimals is never offered", () => {
  // A's centre is at 0.005: a centre match would store three decimals.
  const A = { id: "A", rect: { x: -50, y: 0, w: 100.01, h: 100 } };
  const { guides } = snapBoardRect({
    rect: { x: -20, y: 400, w: 40, h: 60 },
    targets: [A],
    zoom: 1,
    grid: 0,
  });
  for (const guide of guides)
    assert.notEqual(guide.kind === "line" && guide.anchor, "centre");
});

test("wb-small: n3 dragged near the Fan-out frame's right edge lands on it", () => {
  const board = loadStudyBoard();
  assert.deepEqual(board, WB_SMALL);
  const targets = board.objects
    .filter((o) => "box" in o && o.id !== "n3")
    .map((o) => ({ id: o.id, rect: o.box }));
  for (const zoom of ZOOMS) {
    const d = BOARD_SNAP_CAPTURE_PX / zoom / 2;
    const { rect, guides } = snapBoardRect({
      rect: { x: 720 + d, y: -80, w: 160, h: 160 },
      targets,
      zoom,
    });
    const guide = guides.find((g) => g.axis === "x");
    assert.equal(guide.kind, "line");
    assert.deepEqual(guide.target, { id: "f2", anchor: "end" });
    assert.equal(rect.x, 720);
    const typed = setObjectBox(board, "n3", rect);
    assert.deepEqual(objectById(typed, "n3").box, rect);
  }
});

test("invalid requests return the rectangle unchanged", () => {
  const rect = { x: 3, y: 4, w: 5, h: 6 };
  assert.deepEqual(snapBoardRect({ rect, targets: [], zoom: 0 }).rect, rect);
  assert.deepEqual(
    snapBoardRect({ rect, targets: [], zoom: Number.NaN }).rect,
    rect,
  );
});

test("held snap: approaching from afar captures only at 8 px, holds to 12 px and releases beyond it, at every zoom", () => {
  for (const zoom of ZOOMS) {
    const A = { id: "A", rect: { x: 0, y: 0, w: 10000, h: 100 } };
    // Wide, so its right edge and centre are far away: the left edge is the only line in reach.
    const px = (n) => n / zoom;
    const at = (screenPx, previous) =>
      snapBoardRect({
        rect: { x: px(screenPx), y: 400, w: 300, h: 60 },
        targets: [A],
        zoom,
        grid: 0,
        previous,
      });
    const xGuide = (result) => result.guides.find((g) => g.axis === "x");
    // From afar, the pointer comes in without overshoot: 40, 20, 12 and 9 px leave the object free.
    let state;
    for (const far of [40, 20, 12, 9]) {
      const result = at(far, state);
      assert.equal(result.rect.x, px(far), `free at ${far} px (zoom ${zoom})`);
      assert.equal(xGuide(result), undefined, `no guide at ${far} px`);
      state = result.state;
    }
    // 8 px captures: the object sits on the target.
    const captured = at(8, state);
    assert.equal(captured.rect.x, 0, `captured at 8 px (zoom ${zoom})`);
    assert.equal(xGuide(captured).kind, "line");
    // Moving back out holds to 12 px, still on the target.
    let held = captured.state;
    for (const out of [10, 11.5, 12]) {
      const result = at(out, held);
      assert.equal(result.rect.x, 0, `held at ${out} px (zoom ${zoom})`);
      held = result.state;
    }
    // Beyond 12 px the object follows the pointer again.
    const released = at(12.5, held);
    assert.equal(
      released.rect.x,
      px(12.5),
      `released at 12.5 px (zoom ${zoom})`,
    );
    assert.equal(xGuide(released), undefined);
  }
});
