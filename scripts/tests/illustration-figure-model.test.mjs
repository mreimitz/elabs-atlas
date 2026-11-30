/**
 * DG-472 milestone 2: the figure model `atlas-figure/1` is validated by a pure module
 * (`src/illustration/figure/model.mjs`). The six round-trip models validate with zero findings;
 * every refusal names its field; every limit holds at the bound and refuses one past it.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import YAML from "yaml";
import {
  FIGURE_LIMITS,
  figureMarkCount,
  figureSolidCount,
  validateFigure,
} from "../../src/illustration/figure/model.mjs";

const MODELS = new URL(
  "../../src/illustration/figure/models/",
  import.meta.url,
);

/** A small valid figure: a base and a lid hero with two states. */
function base() {
  return {
    model: "atlas-figure/1",
    intro: "stack",
    hero: "lid",
    parts: [
      {
        id: "base",
        solids: [{ rrect: [-40, -30, 40, 30], r: 4, span: [0, 20] }],
      },
      {
        id: "lid",
        mounts: { on: "base", from: "up" },
        solids: [
          { rrect: [-40, -30, 40, 30], r: 4, span: [20, 26], crease: 2.6 },
        ],
        states: {
          peek: { move: [0, 0, 3] },
          open: { turn: { about: [0, -30, 20], axis: "x", degrees: 100 } },
        },
        on: { hover: "peek", click: { to: "open", hold: 600 } },
        clock: "spring",
      },
    ],
  };
}

/** Builds a figure from `base()` changed by `edit`. */
const figure = (edit) => {
  const f = base();
  edit(f);
  return f;
};
const ok = (f) => assert.deepEqual(validateFigure(f), []);
/** Asserts a finding at exactly `path` whose message matches `re`. */
function refuses(f, path, re) {
  const findings = validateFigure(f);
  const hit = findings.find((x) => x.path === path && re.test(x.message));
  assert.ok(
    hit,
    `expected a finding at ${path} matching ${re}; got:\n${findings.map((x) => x.message).join("\n") || "(none)"}`,
  );
  assert.ok(hit.message.startsWith(`${path}: `));
}

test("the six round-trip models validate with zero findings", () => {
  const files = readdirSync(MODELS)
    .filter((n) => n.endsWith(".figure.yaml"))
    .sort();
  assert.deepEqual(files, [
    "hinged-lid-case.figure.yaml",
    "key-family-device.figure.yaml",
    "line-compute-store.figure.yaml",
    "line-crate.figure.yaml",
    "line-gauge.figure.yaml",
    "turning-dial-instrument.figure.yaml",
  ]);
  const counts = {};
  for (const name of files) {
    const doc = YAML.parse(readFileSync(new URL(name, MODELS), "utf8"));
    assert.deepEqual(validateFigure(doc.figure), [], name);
    counts[name] = [figureSolidCount(doc.figure), figureMarkCount(doc.figure)];
  }
  assert.deepEqual(counts, {
    "hinged-lid-case.figure.yaml": [9, 0],
    "key-family-device.figure.yaml": [9, 0],
    "line-compute-store.figure.yaml": [12, 0],
    "line-crate.figure.yaml": [10, 1],
    "line-gauge.figure.yaml": [8, 11],
    "turning-dial-instrument.figure.yaml": [9, 0],
  });
});

test("the same body always gives the same findings, each beginning with its path", () => {
  const bad = figure((f) => {
    f.parts[1].mounts.on = "nowhere";
    f.parts[1].states.peek.move = [0, 0, "3"];
    f.extra = true;
  });
  const once = validateFigure(bad);
  assert.deepEqual(validateFigure(structuredClone(bad)), once);
  assert.ok(once.length >= 3);
  for (const x of once)
    assert.ok(x.message.startsWith(`${x.path}: `), x.message);
});

test("mounting: a cycle, a missing parent and a part mounted on a later part are refused", () => {
  const three = (f) =>
    f.parts.splice(1, 0, {
      id: "riser",
      mounts: { on: "base", from: "up" },
      solids: [{ circle: 5, at: [0, 0], span: [20, 24] }],
    });
  refuses(
    figure((f) => {
      three(f);
      f.parts[1].mounts.on = "lid";
      f.parts[2].mounts.on = "riser";
    }),
    "figure.parts[1].mounts.on",
    /"riser" is in a mounting cycle \(riser -> lid -> riser\)/,
  );
  refuses(
    figure((f) => (f.parts[1].mounts.on = "lid")),
    "figure.parts[1].mounts.on",
    /mounting cycle \(lid -> lid\)/,
  );
  refuses(
    figure((f) => (f.parts[1].mounts.on = "shelf")),
    "figure.parts[1].mounts.on",
    /names "shelf", which is no part of the figure/,
  );
  refuses(
    figure((f) => {
      three(f);
      f.parts[1].mounts.on = "lid";
    }),
    "figure.parts[1].mounts.on",
    /mounts on "lid", a later part \(figure\.parts\[2\]\): a part mounts on an earlier one/,
  );
  refuses(
    figure((f) => (f.parts[0].mounts = { on: "lid", from: "up" })),
    "figure.parts[0].mounts",
    /the first part is the root/,
  );
  refuses(
    figure((f) => delete f.parts[1].mounts),
    "figure.parts[1].mounts",
    /is required/,
  );
  refuses(
    figure((f) => (f.parts[1].id = "base")),
    "figure.parts[1].id",
    /"base" is already the id of figure\.parts\[0\]/,
  );
});

test("an unknown field is refused at every level, named by its path", () => {
  const cases = [
    [(f) => (f.colour = "red"), "figure.colour"],
    [(f) => (f.parts[0].fill = "accent"), "figure.parts[0].fill"],
    [(f) => (f.parts[1].mounts.at = [0, 0, 1]), "figure.parts[1].mounts.at"],
    [
      (f) => (f.parts[0].solids[0].bevel = 1),
      "figure.parts[0].solids[0].bevel",
    ],
    [
      (f) => (f.parts[1].states.peek.duration = 300),
      "figure.parts[1].states.peek.duration",
    ],
    [
      (f) => (f.parts[1].states.open.turn.speed = 2),
      "figure.parts[1].states.open.turn.speed",
    ],
    [(f) => (f.parts[1].on.leave = "peek"), "figure.parts[1].on.leave"],
    [
      (f) => (f.parts[1].on.click.delay = 100),
      "figure.parts[1].on.click.delay",
    ],
    [
      (f) =>
        (f.parts[0].solids[0].repeat = {
          count: 2,
          step: [50, 0, 0],
          gap: 1,
        }),
      "figure.parts[0].solids[0].repeat.gap",
    ],
    [
      (f) =>
        (f.parts[0].solids[0].marks = [
          {
            face: "up",
            line: [
              [0, 0],
              [5, 0],
            ],
            text: "A",
          },
        ]),
      "figure.parts[0].solids[0].marks[0].text",
    ],
    [(f) => (f.parts[0]["$ref"] = "other.yaml"), 'figure.parts[0]["$ref"]'],
  ];
  for (const [edit, path] of cases)
    refuses(figure(edit), path, /^.*unknown field/);
  refuses(
    figure((f) => (f.parts[0].solids[0].at = [0, 0])),
    "figure.parts[0].solids[0].at",
    /at places a circle/,
  );
});

test("a model is data: no expression, colour, outside reference, script or timing other than hold", () => {
  refuses(
    figure((f) => (f.parts[0].solids[0].span = [0, "10 + 10"])),
    "figure.parts[0].solids[0].span[1]",
    /must be a number, not a string/,
  );
  refuses(
    figure((f) => (f.parts[0].tone = "#4f5a00")),
    "figure.parts[0].tone",
    /must be one of edge, mid, lo, not "#4f5a00"/,
  );
  refuses(
    figure((f) => (f.parts[1].mounts.on = "../catalog/base")),
    "figure.parts[1].mounts.on",
    /is not a part id/,
  );
  refuses(
    figure((f) => (f.parts[0].solids[0].span = [0, () => 20])),
    "figure.parts[0].solids[0].span[1]",
    /must be a number, not a function/,
  );
  refuses(
    figure((f) => (f.parts[0].solids[0].span = [0, Number.NaN])),
    "figure.parts[0].solids[0].span[1]",
    /must be a number, not NaN/,
  );
  refuses(
    figure((f) => (f.parts[1].states.peek = new Map())),
    "figure.parts[1].states.peek",
    /must be a map, not an object that is not plain data/,
  );
  refuses(
    figure((f) => (f.parts[1].clock = "300ms")),
    "figure.parts[1].clock",
    /must be one of tween, spring/,
  );
  refuses(
    figure((f) => (f.parts[1].on.click.hold = "600")),
    "figure.parts[1].on.click.hold",
    /must be a number, not a string/,
  );
  refuses(
    figure((f) => (f.model = "atlas-figure/2")),
    "figure.model",
    /must be "atlas-figure\/1"/,
  );
});

test("out-of-bound values are refused, each at its field", () => {
  const cases = [
    [
      (f) => (f.intro = "fade"),
      "figure.intro",
      /must be one of stack, draw, none/,
    ],
    [
      (f) => (f.parts[0].solids[0].span = [20, 20]),
      "figure.parts[0].solids[0].span",
      /end 20 must be greater than start 20/,
    ],
    [
      (f) => (f.parts[0].solids[0].axis = "w"),
      "figure.parts[0].solids[0].axis",
      /must be one of x, y, z/,
    ],
    [
      (f) => (f.parts[0].solids[0].r = 31),
      "figure.parts[0].solids[0].r",
      /31 is out of bounds: 0 to 30/,
    ],
    [
      (f) => (f.parts[0].solids[0].rrect = [40, -30, -40, 30]),
      "figure.parts[0].solids[0].rrect",
      /u1 above u0/,
    ],
    [
      (f) => (f.parts[1].solids[0].crease = 30),
      "figure.parts[1].solids[0].crease",
      /under half the footprint's shorter side \(60\): under 30/,
    ],
    [
      (f) => (f.parts[1].solids[0].axis = "y"),
      "figure.parts[1].solids[0].crease",
      /a solid along y carries no crease: the line look rings only an upright solid's top \(axis z\)/,
    ],
    [
      (f) => (f.parts[1].solids[0].axis = "x"),
      "figure.parts[1].solids[0].crease",
      /a solid along x carries no crease/,
    ],
    [
      (f) => (f.parts[1].solids[0].crease = 0),
      "figure.parts[1].solids[0].crease",
      /0 is out of bounds: above 0/,
    ],
    [
      (f) => (f.parts[1].mounts.from = [1, 1, 0]),
      "figure.parts[1].mounts.from",
      /is not a unit axis vector/,
    ],
    [
      (f) => (f.parts[1].mounts.from = "down"),
      "figure.parts[1].mounts.from",
      /must be one of up, front, side or a unit axis vector/,
    ],
    [
      (f) => (f.parts[1].states.open.turn.degrees = 361),
      "figure.parts[1].states.open.turn.degrees",
      /361 is out of bounds: -360 to 360/,
    ],
    [
      (f) => (f.parts[1].states.peek.move = [0, 0, 1001]),
      "figure.parts[1].states.peek.move[2]",
      /1001 is out of bounds: -1000 to 1000/,
    ],
    [
      (f) => (f.parts[1].states.peek = {}),
      "figure.parts[1].states.peek",
      /needs a move, a turn or both/,
    ],
    [
      (f) => (f.parts[1].states.rest = { move: [0, 0, 1] }),
      "figure.parts[1].states.rest",
      /"rest" is the pose every part returns to/,
    ],
    [
      (f) => (f.parts[1].on.hover = "wobble"),
      "figure.parts[1].on.hover",
      /names "wobble", which is not a state of this part/,
    ],
    [
      (f) => (f.parts[1].on.click.hold = 2.5),
      "figure.parts[1].on.click.hold",
      /must be a whole number/,
    ],
    [
      (f) => delete f.parts[1].clock,
      "figure.parts[1].clock",
      /is required on a part with states/,
    ],
    [
      (f) => (f.parts[0].solids[0].circle = 5),
      "figure.parts[0].solids[0]",
      /has rrect and circle: a solid has exactly one footprint/,
    ],
  ];
  for (const [edit, path, re] of cases) refuses(figure(edit), path, re);
});

test("hold, repeat count and polygon points hold at their bounds and refuse one past", () => {
  const hold = (h) => figure((f) => (f.parts[1].on.click.hold = h));
  ok(hold(0));
  ok(hold(5000));
  refuses(
    hold(-1),
    "figure.parts[1].on.click.hold",
    /-1 is out of bounds: 0 to 5000/,
  );
  refuses(
    hold(5001),
    "figure.parts[1].on.click.hold",
    /5001 is out of bounds: 0 to 5000/,
  );

  const repeat = (count) =>
    figure((f) => {
      f.parts[0].solids[0] = {
        circle: 1,
        at: [0, 0],
        span: [0, 2],
        repeat: { count, step: [3, 0, 0] },
      };
      f.dense = true;
    });
  ok(repeat(2));
  ok(repeat(24));
  refuses(
    repeat(1),
    "figure.parts[0].solids[0].repeat.count",
    /1 is out of bounds: 2 to 24/,
  );
  refuses(
    repeat(25),
    "figure.parts[0].solids[0].repeat.count",
    /25 is out of bounds: 2 to 24/,
  );

  const polygon = (n) =>
    figure((f) => {
      f.parts[0].solids[0] = {
        polygon: Array.from({ length: n }, (_, k) => [
          Math.round(Math.cos((2 * Math.PI * k) / n) * 30 * 1000) / 1000,
          Math.round(Math.sin((2 * Math.PI * k) / n) * 30 * 1000) / 1000,
        ]),
        span: [0, 20],
      };
    });
  ok(polygon(3));
  ok(polygon(64));
  refuses(
    polygon(2),
    "figure.parts[0].solids[0].polygon",
    /a polygon has 3 to 64 points, not 2/,
  );
  refuses(
    polygon(65),
    "figure.parts[0].solids[0].polygon",
    /a polygon has 3 to 64 points, not 65/,
  );
  refuses(
    figure((f) => {
      f.parts[0].solids[0] = {
        polygon: [
          [0, 0],
          [10, 10],
          [10, 0],
          [0, 10],
        ],
        span: [0, 2],
      };
    }),
    "figure.parts[0].solids[0].polygon",
    /crosses itself: edge 0 meets edge 2/,
  );
  refuses(
    figure((f) => {
      f.parts[0].solids[0] = {
        polygon: [
          [0, 0],
          [5, 0],
          [10, 0],
        ],
        span: [0, 2],
      };
    }),
    "figure.parts[0].solids[0].polygon",
    /has no area/,
  );
});

/** A figure of `n` parts: the base, the hero lid and `n - 2` plain parts on the base. */
const withParts = (n) =>
  figure((f) => {
    for (let k = 0; k < n - 2; k += 1)
      f.parts.push({
        id: `p${k}`,
        mounts: { on: "base", from: "up" },
        solids: [{ circle: 1, at: [k - 20, 0], span: [20, 22] }],
      });
    if (n > FIGURE_LIMITS.dense) f.dense = true;
  });

/** A figure of exactly `n` solids (n >= 2), repeats counted. */
const withSolids = (n, dense = true) =>
  figure((f) => {
    let left = n - 2;
    while (left > 0) {
      const count = Math.min(24, Math.max(2, left));
      const take = left === 1 ? 1 : count;
      f.parts[0].solids.push(
        take === 1
          ? { circle: 1, at: [0, 0], span: [-2, 0] }
          : {
              circle: 1,
              at: [0, 0],
              span: [-2, 0],
              repeat: { count: take, step: [2, 0, 0] },
            },
      );
      left -= take;
    }
    if (dense) f.dense = true;
  });

test("the limits: 24 parts, 80 solids, 4 states per part, 32 marks per figure", () => {
  ok(withParts(24));
  refuses(withParts(25), "figure.parts", /25 parts is more than 24/);

  assert.equal(figureSolidCount(withSolids(80)), 80);
  ok(withSolids(80));
  const over = withSolids(81);
  assert.equal(figureSolidCount(over), 81);
  const hit = validateFigure(over).filter((x) => x.code === "limit");
  assert.equal(hit.length, 1);
  assert.match(
    hit[0].message,
    /^figure\.parts\[\d\]\.solids\[\d+\]: the figure reaches 81 solids here \(repeats counted\), more than 80$/,
  );

  const states = (n) =>
    figure((f) => {
      f.parts[1].states = Object.fromEntries(
        Array.from({ length: n }, (_, k) => [`s${k}`, { move: [0, 0, k + 1] }]),
      );
      f.parts[1].on = { hover: "s0" };
    });
  ok(states(4));
  refuses(
    states(5),
    "figure.parts[1].states",
    /5 states is more than 4 per part/,
  );

  const marks = (n) =>
    figure((f) => {
      f.parts[0].solids[0].marks = Array.from({ length: n }, (_, k) => ({
        face: "up",
        line: [
          [-38 + k * 2, -20],
          [-38 + k * 2, -10],
        ],
      }));
    });
  ok(marks(32));
  refuses(
    marks(33),
    "figure.parts[0].solids[0].marks[32]",
    /the figure's mark number 33: at most 32 marks per figure/,
  );
});

test("dense mirrors the kit: required above 16 solids, accepted (true or false) at 16 or fewer", () => {
  ok(withSolids(16, false));
  ok(withSolids(16, true));
  ok(figure((f) => (f.dense = false)));
  refuses(
    withSolids(17, false),
    "figure.dense",
    /the figure has 17 solids \(repeats counted\), more than 16: a figure that dense must say so \(dense: true\)/,
  );
  refuses(
    figure((f) => {
      Object.assign(f, withSolids(17, false));
      f.dense = false;
    }),
    "figure.dense",
    /more than 16/,
  );
  ok(withSolids(17, true));
  refuses(
    figure((f) => (f.dense = "yes")),
    "figure.dense",
    /must be true or false/,
  );
});

test("marks: inside their face, flat faces only, never on a repeat, never text", () => {
  const mark = (m, solid) =>
    figure((f) => {
      if (solid) f.parts[0].solids[0] = solid;
      f.parts[0].solids[0].marks = [m];
    });
  // The base rrect [-40, -30, 40, 30] r 4 along z, span [0, 20].
  ok(mark({ face: "up", rrect: [-30, -20, 30, 20], r: 2 }));
  ok(mark({ face: "up", circle: 10, at: [0, 0] }));
  ok(
    mark({
      face: "front",
      line: [
        [-36, 2],
        [36, 18],
      ],
    }),
  );
  ok(mark({ face: "side", rrect: [-26, 4, 26, 16] }));
  refuses(
    mark({
      face: "up",
      line: [
        [0, 0],
        [41, 0],
      ],
    }),
    "figure.parts[0].solids[0].marks[0]",
    /lies outside its face: the up face of this solid, in the face's \(x, y\) plane/,
  );
  // The front face is flat only between the rounded corners (x -36 to 36).
  refuses(
    mark({
      face: "front",
      line: [
        [-37, 2],
        [0, 2],
      ],
    }),
    "figure.parts[0].solids[0].marks[0]",
    /lies outside its face/,
  );
  refuses(
    mark({ face: "up", circle: 10, at: [35, 25] }),
    "figure.parts[0].solids[0].marks[0]",
    /lies outside its face/,
  );
  // A circle solid: only its end cap is flat.
  const disc = { circle: 20, at: [0, 0], span: [0, 10] };
  ok(mark({ face: "up", circle: 19, at: [0, 0] }, disc));
  refuses(
    mark(
      {
        face: "front",
        line: [
          [0, 2],
          [0, 8],
        ],
      },
      disc,
    ),
    "figure.parts[0].solids[0].marks[0].face",
    /the front face of a circle solid along z is not flat: only its end cap \(up\) takes marks/,
  );
  // A disc along y: its end cap is the front face, in the (x, z) plane.
  const knob = { circle: 10, at: [0, 15], axis: "y", span: [30, 36] };
  ok(
    mark(
      {
        face: "front",
        line: [
          [0, 7],
          [0, 23],
        ],
      },
      knob,
    ),
  );
  refuses(
    mark(
      {
        face: "front",
        line: [
          [0, 4],
          [0, 23],
        ],
      },
      knob,
    ),
    "figure.parts[0].solids[0].marks[0]",
    /in the face's \(x, z\) plane/,
  );
  refuses(
    mark(
      {
        face: "up",
        line: [
          [0, 0],
          [5, 0],
        ],
      },
      {
        circle: 1,
        at: [0, 0],
        span: [0, 2],
        repeat: { count: 3, step: [3, 0, 0] },
      },
    ),
    "figure.parts[0].solids[0].marks",
    /a repeated solid carries no marks/,
  );
  refuses(
    mark({ face: "up", text: "OK" }),
    "figure.parts[0].solids[0].marks[0].text",
    /unknown field "text"/,
  );
  refuses(
    mark({
      face: "back",
      line: [
        [0, 0],
        [5, 0],
      ],
    }),
    "figure.parts[0].solids[0].marks[0].face",
    /must be one of up, front, side/,
  );
  refuses(
    mark({
      face: "up",
      line: [
        [1, 1],
        [1, 1],
      ],
    }),
    "figure.parts[0].solids[0].marks[0].line",
    /its two ends must differ/,
  );
});

test("marks on a concave polygon cap: exact, never accepted when any part lies outside", () => {
  const capped = (polygon, m) =>
    figure((f) => {
      f.parts[0].solids[0] = { polygon, span: [0, 20], marks: [m] };
    });
  const at = "figure.parts[0].solids[0].marks[0]";
  const outside =
    /^figure\.parts\[0\]\.solids\[0\]\.marks\[0\]: lies outside its face/;
  // A cap with a notch cut down from its top edge, x 4 to 10, y 5 to 30.
  const notched = [
    [0, 0],
    [30, 0],
    [30, 30],
    [10, 30],
    [10, 5],
    [4, 5],
    [4, 30],
    [0, 30],
  ];
  // Every corner lies in the cap, but the top edge runs 6 units over the notch.
  refuses(capped(notched, { face: "up", rrect: [2, 2, 28, 28] }), at, outside);
  // A line along the open top of the notch touches only vertices, and still leaves the cap.
  refuses(
    capped(notched, {
      face: "up",
      line: [
        [0, 30],
        [30, 30],
      ],
    }),
    at,
    outside,
  );
  // A circle whose centre is in the cap but whose rim reaches into the notch.
  refuses(
    capped(notched, { face: "up", circle: 3, at: [12, 15] }),
    at,
    outside,
  );
  // A comb: two teeth cut down from the top, x 1 to 5 and x 45 to 49, y 5 to 20.
  const comb = [
    [0, 0],
    [50, 0],
    [50, 20],
    [49, 20],
    [49, 5],
    [45, 5],
    [45, 20],
    [5, 20],
    [5, 5],
    [1, 5],
    [1, 20],
    [0, 20],
  ];
  refuses(capped(comb, { face: "up", rrect: [0, 0, 50, 20] }), at, outside);
  refuses(
    capped(comb, {
      face: "up",
      line: [
        [0, 19],
        [50, 19],
      ],
    }),
    at,
    outside,
  );
  // Marks that do fit the concave cap, one running along the notch's floor, one touching an edge.
  ok(capped(notched, { face: "up", rrect: [11, 6, 29, 29], r: 2 }));
  ok(
    capped(notched, {
      face: "up",
      line: [
        [0, 5],
        [30, 5],
      ],
    }),
  );
  ok(capped(notched, { face: "up", circle: 2, at: [12, 15] }));
  ok(capped(comb, { face: "up", circle: 3, at: [25, 3] }));
  ok(capped(comb, { face: "up", rrect: [5, 1, 45, 20] }));
});

/** A keypad of `n` identical keys, the hero family. */
function keypad(n) {
  const keys = Array.from({ length: n }, (_, k) => ({
    id: `key-${k + 1}`,
    mounts: { on: "body", from: "up" },
    solids: [
      { rrect: [k * 10 - 70, -4, k * 10 - 62, 4], r: 1, span: [10, 14] },
    ],
    states: { pressed: { move: [0, 0, -2] } },
    on: { click: { to: "pressed", hold: 150 } },
    clock: "tween",
  }));
  return {
    model: "atlas-figure/1",
    intro: "none",
    hero: keys.map((k) => k.id),
    parts: [
      {
        id: "body",
        solids: [{ rrect: [-80, -10, 80, 10], r: 3, span: [0, 10] }],
      },
      ...keys,
    ],
  };
}

test("the hero family: 2 to 12 identical parts with the same states, on and clock", () => {
  ok(keypad(2));
  ok(keypad(12));
  refuses(keypad(13), "figure.hero", /a hero family has 2 to 12 parts, not 13/);
  const one = keypad(2);
  one.hero = ["key-1"];
  refuses(one, "figure.hero", /not 1 \(write the one id without a list\)/);

  const nested = keypad(4);
  nested.hero = [
    ["key-1", "key-2"],
    ["key-3", "key-4"],
  ];
  refuses(nested, "figure.hero[0]", /a figure has at most one hero family/);

  const twice = keypad(3);
  twice.hero = ["key-1", "key-2", "key-1"];
  refuses(twice, "figure.hero[2]", /"key-1" is already in the hero family/);

  const missing = keypad(2);
  missing.hero = ["key-1", "key-9"];
  refuses(
    missing,
    "figure.hero[1]",
    /names "key-9", which is no part of the figure/,
  );

  const wider = keypad(3);
  wider.parts[2].solids[0].rrect = [-60, -4, -51, 4];
  refuses(
    wider,
    "figure.parts[2].solids[0]",
    /"key-2" must be the same part as "key-1", the first of the hero family, moved: solid 0 is not solid 0 of the first moved by \[10, 0, 0\]/,
  );
  const extra = keypad(2);
  extra.parts[2].solids.push({ circle: 1, at: [-60, 0], span: [14, 16] });
  refuses(extra, "figure.parts[2].solids", /it has 2 solids, the first has 1/);

  for (const [field, edit] of [
    ["states", (p) => (p.states.pressed.move = [0, 0, -3])],
    ["on", (p) => (p.on.click.hold = 300)],
    ["clock", (p) => (p.clock = "spring")],
  ]) {
    const f = keypad(3);
    edit(f.parts[3]);
    refuses(
      f,
      `figure.parts[3].${field}`,
      new RegExp(
        `must be the same as "key-1"'s ${field}, written out on every part of the hero family`,
      ),
    );
  }
  // An omitted r and r: 0 are the same square corner.
  const square = keypad(2);
  delete square.parts[1].solids[0].r;
  square.parts[2].solids[0].r = 0;
  ok(square);
  const squareMark = keypad(2);
  squareMark.parts[1].solids[0].marks = [
    { face: "up", rrect: [-69, -3, -63, 3] },
  ];
  squareMark.parts[2].solids[0].marks = [
    { face: "up", rrect: [-59, -3, -53, 3], r: 0 },
  ];
  ok(squareMark);
  // A key moved in z and in y is still the same part.
  const raised = keypad(2);
  raised.parts[2].solids[0] = {
    rrect: [-60, 6, -52, 14],
    r: 1,
    span: [12, 16],
  };
  ok(raised);
});

test("only the hero or its family has states, and the hero takes no tone", () => {
  refuses(
    figure((f) => {
      f.parts[0].states = { up: { move: [0, 0, 1] } };
      f.parts[0].clock = "tween";
    }),
    "figure.parts[0].states",
    /only the hero or a part of the hero family has states, and "base" is not the hero/,
  );
  refuses(
    figure((f) => (f.parts[0].on = { hover: "peek" })),
    "figure.parts[0].on",
    /a part without states has no pointer events/,
  );
  refuses(
    figure((f) => (f.parts[0].clock = "tween")),
    "figure.parts[0].clock",
    /a part without states has no clock/,
  );
  refuses(
    figure((f) => (f.parts[1].tone = "mid")),
    "figure.parts[1].tone",
    /the hero takes no tone/,
  );
  refuses(
    figure((f) => (f.hero = "shelf")),
    "figure.hero",
    /names "shelf", which is no part of the figure/,
  );
  const family = keypad(2);
  family.parts[0].states = { up: { move: [0, 0, 1] } };
  family.parts[0].clock = "tween";
  refuses(family, "figure.parts[0].states", /"body" is not the hero/);
  // A hero without states is a still: valid.
  ok(
    figure((f) => {
      delete f.parts[1].states;
      delete f.parts[1].on;
      delete f.parts[1].clock;
    }),
  );
  // The short click form keeps the state until the pointer leaves.
  ok(figure((f) => (f.parts[1].on.click = "open")));
});

test("required fields are named when missing", () => {
  for (const key of ["model", "intro", "hero", "parts"])
    refuses(
      figure((f) => delete f[key]),
      `figure.${key}`,
      /is required/,
    );
  refuses(
    figure((f) => delete f.parts[0].solids[0].span),
    "figure.parts[0].solids[0].span",
    /is required/,
  );
  refuses(
    figure((f) => (f.parts = [])),
    "figure.parts",
    /needs at least one part/,
  );
  refuses(
    figure((f) => (f.parts[0].solids[0] = { circle: 4, span: [0, 1.5] })),
    "figure.parts[0].solids[0].at",
    /is required with a circle/,
  );
  assert.deepEqual(
    validateFigure("figure: yes").map((x) => x.message),
    ["figure: must be a map, not a string"],
  );
});

test("a figure far past the parts limit is refused quickly, with the same limit finding", () => {
  // A chain of 8,000 parts, each mounted on the one before: walking every part's chain to the
  // root once took seconds. Past the limit the walk stops, so the check stays linear.
  const parts = Array.from({ length: 8000 }, (_, i) => ({
    id: `p${i}`,
    ...(i ? { mounts: { on: `p${i - 1}`, from: "up" } } : {}),
    solids: [{ rrect: [-1, -1, 1, 1], span: [0, 1] }],
  }));
  const figure = { model: "atlas-figure/1", intro: "none", hero: "p0", parts };
  const started = performance.now();
  const findings = validateFigure(figure);
  const took = performance.now() - started;
  assert.ok(took < 500, `validation took ${Math.round(took)} ms`);
  assert.ok(
    findings.some(
      (x) =>
        x.path === "figure.parts" &&
        x.message ===
          `figure.parts: 8000 parts is more than ${FIGURE_LIMITS.parts}`,
    ),
  );
  assert.equal(findings.filter((x) => x.path.endsWith(".mounts.on")).length, 0);
});
