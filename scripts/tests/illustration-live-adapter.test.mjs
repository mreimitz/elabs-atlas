/**
 * DG-474 milestone 2: the adapter from a figure model to the reference engine's figure
 * definition, checked without a GPU. A stand-in for the engine's kit (`fakeKit`) projects with the
 * engine's own rest view (azimuth 45, elevation 30), keeps its painter's list of layers, lines
 * and hit areas, and steps the engine's spring (k 100, c 18) and tween curve. Checked here:
 * - every round-trip model maps with the same code (no figure has code of its own); its
 *   assembly rows are the model's mounting timeline (order, start, direction, travel, stagger),
 *   the hero rows last and flagged, and no part before the part it mounts on;
 * - the spike subject (the store lid) draws, every part under its own row with hit areas under
 *   its id, and a pointer on each visible part finds that part;
 * - the hero reaches each declared state: hover, click with its hold, leave, the host's named
 *   state, reduced motion; each state's posed corners equal an independent turn or move of the
 *   rest corners, and the drawing uses them;
 * - the key family moves one key at a time on the tween, two figures never share state, and a
 *   part outside the hero reaches the page's handler;
 * - every theme role maps onto an engine tone variable from the kit's token list, the hero line
 *   by the hero drawing; an invalid model gives the validator's findings.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import YAML from "yaml";
import { assemblyTimeline } from "../../src/illustration/figure/frames.mjs";
import { figureContext } from "../../src/illustration/figure/derive.mjs";
import { validateFigure } from "../../src/illustration/figure/model.mjs";
import {
  LINE_HEROES,
  LINE_LOOK,
  TOKENS,
} from "../../src/illustration/kit/tokens.mjs";
import {
  ENGINE_TONES,
  LIVE_FIT,
  LIVE_TWEEN,
  PLATE_SHARE,
  REACHED,
  SOLID_ACCENT_STYLE,
  circleRing,
  engineTones,
  frontRun,
  partAtPoint,
  toEngineDefinition,
} from "../../src/illustration/live/adapter.mjs";

const MODELS = new URL(
  "../../src/illustration/figure/models/",
  import.meta.url,
);
const NAMES = [
  "line-compute-store",
  "line-crate",
  "line-gauge",
  "key-family-device",
  "turning-dial-instrument",
  "hinged-lid-case",
];
const load = (name) =>
  YAML.parse(readFileSync(new URL(`${name}.figure.yaml`, MODELS), "utf8"))
    .figure;

// ------------------------------------------------------------ a stand-in for the engine's kit

const RAD = Math.PI / 180;
const bez = (x1, y1, x2, y2) => (x) => {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i += 1) {
    const t = (lo + hi) / 2;
    const bx = 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3;
    if (bx < x) lo = t;
    else hi = t;
  }
  const t = (lo + hi) / 2;
  return 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t * t * y2 + t ** 3;
};
const hull2 = (pts) => {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [];
  const up = [];
  for (const q of p) {
    while (lo.length > 1 && cross(lo.at(-2), lo.at(-1), q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let i = p.length - 1; i >= 0; i -= 1) {
    while (up.length > 1 && cross(up.at(-2), up.at(-1), p[i]) <= 0) up.pop();
    up.push(p[i]);
  }
  lo.pop();
  up.pop();
  return lo.concat(up);
};

function fakeKit({ reduced = false } = {}) {
  const [cs, sn] = [Math.cos(45 * RAD), Math.sin(45 * RAD)];
  const [KE, ZF] = [Math.sin(30 * RAD), Math.cos(30 * RAD)];
  const S = 2;
  const K = {
    t: 0,
    dt: 0,
    REDUCED: reduced,
    DV: [sn * ZF, cs * ZF, KE],
    current: null,
    layers: [],
    prims: [],
    hits: [],
    points: new Map(),
    P(x, y, z) {
      if (K.current) K.points.get(K.current).push([x, y, z]);
      const X = x * cs - y * sn;
      const Y = x * sn + y * cs;
      return [200 + S * X, 160 + S * (Y * KE - z * ZF)];
    },
    axes: (o, U, V, W) => ({ o, U, V, W }),
    layer(name) {
      K.current = name;
      K.layers.push(name);
      if (!K.points.has(name)) K.points.set(name, []);
    },
    add(fill, lines, tone, o = {}) {
      K.prims.push({ layer: K.current, fill, lines, tone, o });
    },
    solid(F, [ring, inner], w0, w1, silTone, creaseTone, o = {}) {
      const at = (q, w) =>
        K.P(
          ...[0, 1, 2].map(
            (i) => F.o[i] + q.u * F.U[i] + q.v * F.V[i] + w * F.W[i],
          ),
        );
      const sil = hull2(
        ring.map((q) => at(q, w0)).concat(ring.map((q) => at(q, w1))),
      );
      K.add(sil, [{ pts: sil, closed: true }], silTone, o);
      if (inner)
        K.add(null, [{ pts: inner.map((q) => at(q, w1)) }], creaseTone, o);
      return sil;
    },
    hit(id, poly) {
      K.hits.push({ id, poly, layer: K.current });
    },
    step(sp, dt) {
      if (K.REDUCED) {
        sp.x = sp.t;
        sp.v = 0;
        return;
      }
      const n = Math.max(1, Math.ceil(dt * 240));
      const h = dt / n;
      for (let i = 0; i < n; i += 1) {
        sp.v += ((-100 * (sp.x - sp.t) - 18 * sp.v) / sp.m) * h;
        sp.x += sp.v * h;
      }
    },
    tween: bez(0.32, 0.72, 0, 1),
    clear() {
      K.current = null;
      K.layers = [];
      K.prims = [];
      K.hits = [];
      K.points = new Map();
    },
  };
  return K;
}

/** Runs the figure's clock `ms` further in 16 ms frames; returns the last state. */
function run(def, K, ms) {
  let st = def.state(K);
  for (let left = ms; left > 0; left -= 16) {
    K.t += 16;
    K.dt = 0.016;
    st = def.state(K);
  }
  return st;
}

const close = (a, b, eps = 1e-9) =>
  a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);

/** An independent pose of a point: a state's turn (right-hand rule) then its move. */
function independentPose(state, p) {
  let [x, y, z] = p;
  if (state.turn) {
    const { about, axis, degrees } = state.turn;
    const [a, b, c] = [x - about[0], y - about[1], z - about[2]];
    const [co, si] = [Math.cos(degrees * RAD), Math.sin(degrees * RAD)];
    const r =
      axis === "x"
        ? [a, co * b - si * c, si * b + co * c]
        : axis === "y"
          ? [co * a + si * c, b, -si * a + co * c]
          : [co * a - si * b, si * a + co * b, c];
    [x, y, z] = [r[0] + about[0], r[1] + about[1], r[2] + about[2]];
  }
  const m = state.move ?? [0, 0, 0];
  return [x + m[0], y + m[1], z + m[2]];
}

// ------------------------------------------------------------ mapping and mounting order

test("every round-trip model maps through the same adapter onto its mounting timeline", () => {
  for (const name of NAMES) {
    const figure = load(name);
    const made = toEngineDefinition(figure, { id: name });
    assert.equal(made.ok, true, `${name}: ${JSON.stringify(made.findings)}`);
    const line = assemblyTimeline(figure);
    const ctx = figureContext(figure);
    const def = made.definition;
    assert.equal(def.id, name);
    assert.equal(def.intro, figure.intro);
    assert.deepEqual(def.intros, ["stack", "draw"]);
    assert.deepEqual(
      def.ASSEMBLY.map((r) => [r.name, r.at, r.from]),
      line.order.map((o) => [o.id, o.start, o.from]),
      `${name}: the rows are the timeline`,
    );
    assert.deepEqual(def.stack, {
      travel: line.distance,
      stagger: line.step,
      inRow: 0,
    });
    assert.deepEqual(
      def.ASSEMBLY.filter((r) => r.hero)
        .map((r) => r.name)
        .sort(),
      [...ctx.heroIds].sort(),
      `${name}: exactly the hero rows are flagged`,
    );
    const firstHero = def.ASSEMBLY.findIndex((r) => r.hero);
    assert.ok(
      def.ASSEMBLY.slice(firstHero).every((r) => r.hero || ctx.carried(r.name)),
      `${name}: the hero (and what it carries) mounts last`,
    );
    assert.deepEqual(
      made.order,
      def.ASSEMBLY.map((r) => r.name),
    );
    const o = ctx.object;
    assert.deepEqual(
      def.center,
      [0, 1, 2].map((i) => (o[i] + o[i + 3]) / 2),
    );
    assert.equal(def.liveAt, figure.intro === "draw" ? 1200 : 0);
    assert.equal(typeof def.model, "function");
    assert.equal(typeof def.state, "function");
  }
});

test("no part's row comes before the row of the part it mounts on", () => {
  for (const name of NAMES) {
    const figure = load(name);
    const { order } = toEngineDefinition(figure);
    for (const part of figure.parts)
      if (part.mounts)
        assert.ok(
          order.indexOf(part.mounts.on) < order.indexOf(part.id),
          `${name}: ${part.id} after ${part.mounts.on}`,
        );
  }
});

// ------------------------------------------------------------ drawing and pointer hits

test("the spike subject draws every part under its own row, and a pointer finds each part", () => {
  const figure = load("line-compute-store");
  const { definition: def } = toEngineDefinition(figure);
  const K = fakeKit();
  def.model(K, def.state(K));
  const ids = figure.parts.map((p) => p.id);
  assert.deepEqual([...new Set(K.layers)].sort(), [...ids].sort());
  for (const id of ids) {
    assert.ok(
      K.hits.some((h) => h.id === id && h.layer === id),
      `${id} has a hit area under its own row`,
    );
    assert.ok(
      K.prims.some((p) => p.layer === id && p.lines.length),
      `${id} draws lines`,
    );
  }
  // A pointer: sample each part's hit areas on a grid and ask the engine's lookup.
  const found = new Set();
  for (const id of ids) {
    const polys = K.hits.filter((h) => h.id === id).map((h) => h.poly);
    const xs = polys.flat().map((q) => q[0]);
    const ys = polys.flat().map((q) => q[1]);
    const [x0, x1, y0, y1] = [
      Math.min(...xs),
      Math.max(...xs),
      Math.min(...ys),
      Math.max(...ys),
    ];
    for (let i = 1; i < 40 && !found.has(id); i += 1)
      for (let j = 1; j < 40 && !found.has(id); j += 1) {
        const pt = [x0 + ((x1 - x0) * i) / 40, y0 + ((y1 - y0) * j) / 40];
        if (partAtPoint(K.hits, pt) === id) found.add(id);
      }
  }
  assert.deepEqual([...found].sort(), [...ids].sort());
  // The lid, the hero, is drawn in the hero tone and flagged hero.
  const lid = K.prims.filter((p) => p.layer === "lid");
  assert.ok(lid.some((p) => p.tone === "hi" && p.o.hero === true));
  assert.ok(
    K.prims.filter((p) => p.layer !== "lid").every((p) => p.tone !== "hi"),
  );
});

test("every model draws, with hit areas for every part, and the hero is reachable by a pointer", () => {
  for (const name of NAMES) {
    const figure = load(name);
    const { definition: def } = toEngineDefinition(figure);
    const K = fakeKit();
    def.model(K, def.state(K));
    for (const part of figure.parts)
      assert.ok(
        K.hits.some((h) => h.id === part.id && h.layer === part.id),
        `${name}: ${part.id} has hits`,
      );
    const heroes = [figure.hero].flat();
    for (const id of heroes) {
      const polys = K.hits.filter((h) => h.id === id).map((h) => h.poly);
      const reached = polys.some((poly) => {
        const c = poly.reduce(
          (s, q) => [s[0] + q[0] / poly.length, s[1] + q[1] / poly.length],
          [0, 0],
        );
        return partAtPoint(K.hits, c) === id;
      });
      assert.ok(reached, `${name}: a pointer finds ${id}`);
    }
  }
});

test("the lookup takes the nearest area, then the nearest edge within the tolerance", () => {
  const sq = (x, y, s) => [
    [x, y],
    [x + s, y],
    [x + s, y + s],
    [x, y + s],
  ];
  const hits = [
    { id: "back", poly: sq(0, 0, 10) },
    { id: "front", poly: sq(5, 5, 10) },
  ];
  assert.equal(partAtPoint(hits, [7, 7]), "front");
  assert.equal(partAtPoint(hits, [2, 2]), "back");
  assert.equal(partAtPoint(hits, [-3, 5], 8), "back");
  assert.equal(partAtPoint(hits, [-30, 5], 8), null);
  assert.equal(partAtPoint(hits, [-3, 5]), null);
});

// ------------------------------------------------------------ the hero and its states

test("the spike subject's lid peeks on hover, opens on click, returns after its hold, rests on leave", () => {
  const figure = load("line-compute-store");
  const made = toEngineDefinition(figure);
  const def = made.definition;
  const K = fakeKit();
  const rest = made.corners("lid");
  const lidZ = (st) => {
    K.clear();
    def.model(K, st);
    const z = K.points.get("lid").map((p) => p[2]);
    return [Math.min(...z), Math.max(...z)];
  };
  const [z0, z1] = lidZ(def.state(K));

  def.HERO.onHover("lid", null, K);
  assert.equal(made.hero.targetOf("lid"), "peek");
  let st = run(def, K, 1500);
  assert.ok(st["lid/peek"] >= REACHED && st["lid/open"] < 1 - REACHED);
  assert.deepEqual(
    lidZ({ "lid/peek": 1 }).map((v) => +v.toFixed(9)),
    [z0 + 3, z1 + 3],
  );

  def.HERO.onClick("lid", null, K);
  assert.equal(made.hero.targetOf("lid"), "open");
  st = run(def, K, 500);
  assert.ok(st["lid/open"] >= REACHED, `open ${st["lid/open"]}`);
  assert.equal(def.HERO.opened(st, K), true);
  const open = made.corners("lid", { "lid/open": 1 });
  open.forEach((copy, i) =>
    copy.forEach((p, j) =>
      assert.ok(close(p, independentPose({ move: [0, 0, 12] }, rest[i][j]))),
    ),
  );
  assert.deepEqual(
    lidZ({ "lid/open": 1 }).map((v) => +v.toFixed(9)),
    [z0 + 12, z1 + 12],
  );

  st = run(def, K, 1500);
  assert.equal(
    made.hero.targetOf("lid"),
    "peek",
    "the hold ends on the hover state",
  );
  assert.ok(st["lid/peek"] >= REACHED && st["lid/open"] < 1 - REACHED);
  assert.equal(def.HERO.opened(st, K), false);

  def.HERO.onLeave("lid", K);
  assert.equal(made.hero.targetOf("lid"), null);
  st = run(def, K, 1500);
  assert.ok(Math.abs(st["lid/peek"]) < 1 - REACHED);
  assert.ok(Math.abs(st["lid/open"]) < 1 - REACHED);
});

test("a click whose hold ends after the pointer left goes back to rest", () => {
  const made = toEngineDefinition(load("line-compute-store"));
  const def = made.definition;
  const K = fakeKit();
  def.HERO.onClick("lid", null, K);
  run(def, K, 300);
  made.hero.leave("lid", K);
  def.HERO.onClick("lid", null, K);
  made.hero.hover("lid", K);
  assert.equal(
    made.hero.targetOf("lid"),
    "open",
    "a hover during the hold does not cut it",
  );
  made.hero.leave("lid", K);
  assert.equal(made.hero.targetOf("lid"), null);
});

test("every declared state of every model is reachable, posed as an independent turn or move", () => {
  for (const name of NAMES) {
    const figure = load(name);
    const made = toEngineDefinition(figure);
    const def = made.definition;
    const K = fakeKit({ reduced: true });
    const moving = figure.parts.filter((p) => p.states);
    assert.deepEqual(
      [...made.hero.members].sort(),
      moving.map((p) => p.id).sort(),
    );
    for (const part of moving)
      for (const [stateName, state] of Object.entries(part.states)) {
        def.onState({ part: part.id, state: stateName }, K);
        const st = def.state(K);
        for (const other of Object.keys(part.states))
          assert.equal(
            st[`${part.id}/${other}`],
            other === stateName ? 1 : 0,
            `${name}: ${part.id} in ${stateName}`,
          );
        const rest = made.corners(part.id);
        const posed = made.corners(part.id, st);
        posed.forEach((copy, i) =>
          copy.forEach((p, j) =>
            assert.ok(
              close(p, independentPose(state, rest[i][j]), 1e-9),
              `${name}: ${part.id} ${stateName} corner ${i}/${j}`,
            ),
          ),
        );
        // The drawing is the rest drawing, posed: drawn at rest with the view turned back by
        // the state's turn (so the same faces face the viewer), every point drawn in the state
        // is the independent pose of a point drawn at rest, and as many are drawn.
        const view = K.DV;
        K.DV = state.turn
          ? independentPose(
              {
                turn: {
                  ...state.turn,
                  about: [0, 0, 0],
                  degrees: -state.turn.degrees,
                },
              },
              view,
            )
          : view;
        K.clear();
        def.model(K, {});
        const atRest = K.points
          .get(part.id)
          .map((q) => independentPose(state, q));
        K.DV = view;
        K.clear();
        def.model(K, st);
        const drawn = K.points.get(part.id);
        assert.equal(
          drawn.length,
          atRest.length,
          `${name}: ${part.id} ${stateName}`,
        );
        for (const q of drawn)
          assert.ok(
            atRest.some((r) => close(q, r, 1e-7)),
            `${name}: ${part.id} ${stateName} draws its posed rest drawing`,
          );
        def.onState({ part: part.id, state: null }, K);
        assert.ok(
          Object.values(def.state(K)).every((w) => w === 0),
          `${name}: back to rest`,
        );
      }
  }
});

test("parts carried by a moving part move with it", () => {
  for (const name of NAMES) {
    const figure = load(name);
    const made = toEngineDefinition(figure);
    for (const part of figure.parts) {
      const carrier =
        part.mounts && figure.parts.find((p) => p.id === part.mounts.on);
      if (!carrier?.states) continue;
      for (const [stateName, state] of Object.entries(carrier.states)) {
        const st = { [`${carrier.id}/${stateName}`]: 1 };
        made
          .corners(part.id, st)
          .forEach((copy, i) =>
            copy.forEach((p, j) =>
              assert.ok(
                close(p, independentPose(state, made.corners(part.id)[i][j])),
              ),
            ),
          );
      }
    }
  }
});

/** The plate box `[x0, y0, x1, y1]` of every line point drawn by `def` in the flat state `st`. */
function drawnBox(def, st) {
  const K = fakeKit();
  def.model(K, st);
  const pts = K.prims.flatMap((p) => p.lines.flatMap((l) => l.pts));
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

// DG-474 milestone 3: the fit was every copy's box corners, which the parity measurement showed
// frames a round or rounded part wider than it is drawn (the still fits the drawn silhouette).
// The fit is now the drawn silhouette: it holds everything drawn at rest and in every state of
// every part, and is no wider than that (its box is the drawn box).
test("the plate fit holds every part at rest and in every state, and is the drawn silhouette", () => {
  for (const name of NAMES) {
    const figure = load(name);
    const made = toEngineDefinition(figure);
    const def = made.definition;
    const K = fakeKit();
    const fit = def.fit.points(K).map((q) => K.P(...q));
    const fitBox = [
      Math.min(...fit.map((q) => q[0])),
      Math.min(...fit.map((q) => q[1])),
      Math.max(...fit.map((q) => q[0])),
      Math.max(...fit.map((q) => q[1])),
    ];
    let all = null;
    for (const part of figure.parts)
      for (const stateName of ["", ...Object.keys(part.states ?? {})]) {
        const st = stateName ? { [`${part.id}/${stateName}`]: 1 } : {};
        const box = drawnBox(def, st);
        assert.ok(
          box[0] >= fitBox[0] - 1e-6 &&
            box[1] >= fitBox[1] - 1e-6 &&
            box[2] <= fitBox[2] + 1e-6 &&
            box[3] <= fitBox[3] + 1e-6,
          `${name}: ${part.id} ${stateName} is inside the fit`,
        );
        all = all
          ? [
              Math.min(all[0], box[0]),
              Math.min(all[1], box[1]),
              Math.max(all[2], box[2]),
              Math.max(all[3], box[3]),
            ]
          : box;
      }
    assert.ok(close(all, fitBox, 1e-6), `${name}: the fit is the drawn box`);
  }
});

test("the key family moves one key at a time on the tween, reaching its state at the tween's end", () => {
  const figure = load("key-family-device");
  const made = toEngineDefinition(figure);
  const def = made.definition;
  const K = fakeKit();
  def.HERO.onHover("key-3", null, K);
  let st = run(def, K, LIVE_TWEEN / 2);
  assert.ok(st["key-3/ready"] > 0 && st["key-3/ready"] < 1);
  st = run(def, K, LIVE_TWEEN);
  assert.equal(st["key-3/ready"], 1);
  for (const id of [figure.hero].flat().filter((k) => k !== "key-3"))
    for (const s of made.hero.statesOf(id)) assert.equal(st[`${id}/${s}`], 0);
  def.HERO.onClick("key-3", null, K);
  st = run(def, K, LIVE_TWEEN + 32);
  assert.equal(
    made.hero.targetOf("key-3"),
    "ready",
    "the 200 ms hold has ended",
  );
  def.HERO.onLeave("key-3", K);
  st = run(def, K, LIVE_TWEEN + 32);
  assert.ok(Object.values(st).every((w) => w === 0));
});

test("a spring hold that ends while nothing moves changes the state, so the sleeping engine wakes", () => {
  // The engine's idle probe reads the state with no time step and compares this signature.
  const signature = (st) =>
    Object.values(st)
      .map((v) => (typeof v === "number" ? v.toFixed(3) : String(v)))
      .join("/");
  for (const name of ["hinged-lid-case", "line-gauge"]) {
    const figure = load(name);
    const id = [figure.hero].flat()[0];
    const part = figure.parts.find((p) => p.id === id);
    assert.equal(part.clock, "spring", name);
    const made = toEngineDefinition(figure);
    const def = made.definition;
    const K = fakeKit();
    def.HERO.onClick(id, null, K);
    const settled = run(def, K, part.on.click.hold - 100);
    assert.ok(settled[`${id}/${part.on.click.to}`] >= REACHED, name);
    K.t += 200;
    K.dt = 0;
    const after = def.state(K);
    assert.equal(made.hero.targetOf(id), null, `${name}: the hold has ended`);
    assert.notEqual(signature(after), signature(settled), name);
  }
});

test("a bare click holds until the pointer leaves", () => {
  const made = toEngineDefinition(load("turning-dial-instrument"));
  const def = made.definition;
  const K = fakeKit();
  def.HERO.onClick("knob", null, K);
  const st = run(def, K, 5000);
  assert.equal(st["knob/far"], 1);
  assert.equal(def.HERO.opened(st, K), true);
  def.HERO.onLeave("knob", K);
  assert.equal(made.hero.targetOf("knob"), null);
});

test("under reduced motion the hero is in its state on the next frame", () => {
  for (const name of ["line-compute-store", "line-crate"]) {
    const figure = load(name);
    const made = toEngineDefinition(figure);
    const K = fakeKit({ reduced: true });
    const id = [figure.hero].flat()[0];
    made.definition.HERO.onHover(id, null, K);
    const hover = figure.parts.find((p) => p.id === id).on.hover;
    assert.equal(made.definition.state(K)[`${id}/${hover}`], 1, name);
  }
});

test("two figures never share state, and a part outside the hero reaches the page", () => {
  const figure = load("line-compute-store");
  const seen = [];
  const a = toEngineDefinition(figure, {
    onPart: (id, event) => seen.push([id, event]),
  });
  const b = toEngineDefinition(figure);
  const K = fakeKit({ reduced: true });
  a.definition.HERO.onHover("lid", null, K);
  assert.equal(a.definition.state(K)["lid/peek"], 1);
  assert.equal(b.definition.state(K)["lid/peek"], 0);
  a.definition.HERO.onHover("compute", null, K);
  a.definition.HERO.onClick("feed", null, K);
  a.definition.HERO.onLeave("compute", K);
  assert.deepEqual(seen, [
    ["compute", "hover"],
    ["feed", "click"],
    ["compute", "leave"],
  ]);
  a.definition.onReplay(K);
  assert.equal(a.hero.targetOf("lid"), null);
  assert.equal(a.definition.state(K)["lid/peek"], 0);
});

test("an action is offered only when the page names one", () => {
  const figure = load("line-compute-store");
  assert.equal("action" in toEngineDefinition(figure).definition.HERO, false);
  assert.equal(
    toEngineDefinition(figure, { action: "inspect" }).definition.HERO.action,
    "inspect",
  );
});

test("an invalid model gives the validator's findings and no definition", () => {
  const figure = load("line-compute-store");
  const broken = { ...figure, hero: "nowhere" };
  const made = toEngineDefinition(broken);
  assert.equal(made.ok, false);
  assert.equal("definition" in made, false);
  assert.deepEqual(made.findings, validateFigure(broken));
  assert.ok(made.findings.length > 0);
});

// ------------------------------------------------------------ theme roles

test("every theme role maps onto an engine tone variable, the hero line by the hero drawing", () => {
  const tokens = Object.fromEntries(TOKENS.map((t) => [t, `var(--t-${t})`]));
  for (const token of Object.values(ENGINE_TONES))
    assert.ok(TOKENS.includes(token), `${token} is an illustration token`);
  const tones = engineTones(tokens);
  assert.deepEqual(tones, {
    "--plate": "var(--t-paper)",
    "--edge": "var(--t-ink-edge)",
    "--mid": "var(--t-ink-mid)",
    "--lo": "var(--t-ink-mark)",
    "--ink": "var(--t-ink)",
    "--ink-edge": "var(--t-ink-edge)",
    "--accent-top": "var(--t-accent)",
    "--accent-side": "var(--t-accent-side)",
    "--accent-edge": "var(--t-accent)",
    "--accent-tint": "var(--t-wash)",
    "--accent-glow": "var(--t-accent)",
    "--label-hero": "var(--t-paper)",
    "--hi": "var(--t-accent)",
    "--glow-alpha": "0",
  });
  for (const [hero, look] of Object.entries(LINE_HEROES))
    assert.equal(
      engineTones(tokens, { hero })["--hi"],
      `var(--t-${look.line})`,
    );
  assert.throws(() => engineTones(tokens, { hero: "neon" }), /unknown hero/);
  const { paper: _paper, ...partial } = tokens;
  assert.throws(() => engineTones(partial), /"paper"/);
});

// ------------------------------------------------------------ parity with the still (milestone 3)

test("the drawing spans the still's share of the element: the fit's width is the kit's fit over the engine plate's share", () => {
  // The engine's staged layout: the plate (400 units) is the smallest of the element's width less
  // 32, 5/4 of its height less 32, and its height. For a 5:4 element at least 160 px tall that is
  // its height, 4/5 of its width; the fixtures' stills are 595, 495 and 510 px wide.
  for (const width of [200, 495, 510, 595, 1200]) {
    const height = (width * 4) / 5;
    const plate = Math.floor(
      Math.min(width - 32, (height - 32) * 1.25, height),
    );
    assert.equal(plate / width, PLATE_SHARE, `${width} px`);
  }
  assert.equal(LIVE_FIT, LINE_LOOK.fit / PLATE_SHARE);
  assert.ok(Math.abs(LIVE_FIT - 0.875) < 1e-12);
  for (const name of NAMES)
    assert.equal(
      toEngineDefinition(load(name)).definition.fit.width,
      LIVE_FIT,
      name,
    );
});

test("a crease is drawn whole, thin, in the mid tone on every part (the hero's too), as the kit draws it", () => {
  for (const name of NAMES) {
    const figure = load(name);
    const { definition: def } = toEngineDefinition(figure);
    const K = fakeKit();
    def.model(K, def.state(K));
    const thin = K.prims.filter((p) => p.tone.endsWith("~"));
    assert.ok(
      thin.every((p) => p.tone === "mid~" || p.tone === "lo~"),
      `${name}: thin lines are creases (mid) or marks (lo)`,
    );
    for (const part of figure.parts) {
      const creased = part.solids.filter((x) => x.crease != null).length;
      const creases = K.prims.filter(
        (p) => p.layer === part.id && p.tone === "mid~",
      );
      assert.ok(
        creases.length >= creased,
        `${name}: ${part.id} draws its creases in the mid tone`,
      );
      for (const c of creases)
        assert.ok(
          c.lines.every((l) => l.closed === true),
          `${name}: ${part.id}'s crease is a whole ring`,
        );
    }
  }
});

test("the front run of a footprint ring is the one run of samples whose side faces the viewer", () => {
  const RADS = Math.PI / 180;
  const [KE, ZF] = [Math.sin(30 * RADS), Math.cos(30 * RADS)];
  const DV = [Math.sin(45 * RADS) * ZF, Math.cos(45 * RADS) * ZF, KE];
  const F = { o: [0, 0, 0], U: [1, 0, 0], V: [0, 1, 0], W: [0, 0, 1] };
  const ring = circleRing([0, 0], 10, 120);
  const run = frontRun(ring, F, DV);
  // Facing the viewer: the samples whose plan normal has a non-negative dot with the view's plan
  // direction (sin 45, cos 45): an arc of half the ring, one run.
  const faces = ring.filter((q) => q.nu * DV[0] + q.nv * DV[1] >= -1e-6);
  assert.equal(run.length, faces.length);
  assert.ok(run.length >= 60 && run.length <= 61);
  for (let i = 1; i < run.length; i += 1)
    assert.equal(
      (ring.indexOf(run[i]) - ring.indexOf(run[i - 1]) + 120) % 120,
      1,
      "one contiguous run",
    );
  // Seen from the other side, the run is the other half of the ring.
  const back = frontRun(ring, F, [-DV[0], -DV[1], DV[2]]);
  assert.equal(back.filter((q) => run.includes(q)).length <= 2, true);
  assert.ok(back.length >= 60 && back.length <= 61);
});

test("a round or rounded solid draws the edge between its visible cap and its sides in its outline tone", () => {
  for (const name of NAMES) {
    const figure = load(name);
    const { definition: def } = toEngineDefinition(figure);
    const K = fakeKit();
    def.model(K, def.state(K));
    for (const part of figure.parts) {
      const round = part.solids.filter((x) => !x.polygon).length;
      if (!round) continue;
      const open = K.prims.filter(
        (p) =>
          p.layer === part.id &&
          p.fill === null &&
          !p.tone.endsWith("~") &&
          p.lines.some((l) => !l.closed && l.pts.length > 1),
      );
      assert.ok(
        open.length >= round * (part.repeat?.count ?? 1),
        `${name}: ${part.id} draws a cap edge per round copy`,
      );
    }
  }
});

test("the solid accent hero is drawn by the Atlas style object, never an add-on style the engine would import", () => {
  const ADDON_KEYS = ["brand", "dots", "shadow", "fitShadow"];
  for (const name of NAMES) {
    const figure = load(name);
    for (const hero of Object.keys(LINE_HEROES)) {
      const { definition: def } = toEngineDefinition(figure, { hero });
      for (const key of ADDON_KEYS)
        assert.equal(key in def, false, `${name} ${hero}: no ${key}`);
      if (hero === "solid-accent")
        assert.equal(
          def.style,
          SOLID_ACCENT_STYLE,
          `${name}: the style object`,
        );
      else assert.equal("style" in def, false, `${name} ${hero}: line art`);
    }
  }
  // A string would name a style the engine looks up, or imports from a file; an object is used as is.
  assert.equal(typeof SOLID_ACCENT_STYLE, "object");
  assert.equal(Object.isFrozen(SOLID_ACCENT_STYLE), true);
  assert.deepEqual(
    [SOLID_ACCENT_STYLE.glow, SOLID_ACCENT_STYLE.text, SOLID_ACCENT_STYLE.fade],
    [false, false, 0],
  );
  // The kit's solid accent: tops in the accent, sides in the side tone, everything else plain.
  const look = LINE_HEROES["solid-accent"];
  assert.equal(ENGINE_TONES["accent-top"], look.faces.top);
  assert.equal(ENGINE_TONES["accent-side"], look.faces.side);
  const S = SOLID_ACCENT_STYLE;
  assert.equal(S.fill({ hero: true, o: { capUp: true } }), "accent-side");
  assert.equal(S.top({ hero: true, o: { capUp: true } }), "accent-top");
  assert.equal(S.fill({ hero: true, o: { up: true } }), "accent-top");
  assert.equal(S.fill({ hero: true, o: {} }), "accent-side");
  assert.equal(S.top({ hero: true, o: {} }), null);
  assert.equal(S.fill({ hero: false, o: { capUp: true } }), "plate");
  assert.equal(S.top({ hero: false, o: { capUp: true } }), null);
  assert.equal(S.line({ tone: "mid~", o: {} }), "mid~");
});

test("under the solid accent every hero face is filled and an upright hero shows its top", () => {
  for (const name of ["line-compute-store", "line-crate", "line-gauge"]) {
    const figure = load(name);
    const { definition: def } = toEngineDefinition(figure, {
      hero: "solid-accent",
    });
    const K = fakeKit();
    def.model(K, def.state(K));
    // As the engine hands a primitive to a style: flagged hero by its option.
    const prims = K.prims.map((p) => ({ ...p, hero: !!p.o.hero }));
    const hero = prims.filter((p) => p.hero && p.fill);
    assert.ok(hero.length > 0, `${name}: the hero has faces`);
    // Every hero solid in these fixtures stands upright at rest (mounted from up, axis z), so each
    // copy shows exactly one top in the accent: a round copy's cap (`top`), a polygon's near cap
    // (`fill`). Counted against the model, not against the adapter's own flags.
    const copies = figure.parts
      .find((part) => part.id === figure.hero)
      .solids.reduce((n, s) => n + (s.repeat?.count ?? 1), 0);
    const tops = hero.filter(
      (p) =>
        def.style.top(p) === "accent-top" || def.style.fill(p) === "accent-top",
    );
    assert.equal(tops.length, copies, `${name}: one accent top per hero copy`);
    const polygons = figure.parts
      .find((part) => part.id === figure.hero)
      .solids.filter((s) => s.polygon).length;
    assert.equal(
      hero.filter((p) => def.style.fill(p) === "accent-top").length,
      polygons,
      `${name}: each polygon copy fills its near cap in the accent`,
    );
    assert.ok(
      prims
        .filter((p) => !p.hero && p.fill)
        .every(
          (p) => def.style.fill(p) === "plate" && def.style.top(p) === null,
        ),
      `${name}: every other part stays on the plate`,
    );
  }
});
