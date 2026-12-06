// DG-532 S1: seeded whiteboard fixture boards in the final source shape of DG-533 (ink `at` origin
// with relative points, `resolution` on placements, closed anchor, colour and arrow sets, unique
// area names, one frame/group per object, `title` on the board, `text` on text objects, no
// unknown keys). Seeds are constants; the same seed always gives the same bytes. A change to this
// generator or to the dialect writes `-v3` files and keeps `-v2` until no test reads it.
//
// `wb-small` (seed 42) is deliberately in memory only: the study opens it from this generator and
// no checked-in file exists for it, so no byte test covers it (it has its own count test).
// The real-parser check (`loadWhiteboard` of DG-533) comes when the two item branches meet;
// until then `assertFinalShape` below mirrors the rules this branch can see.
import { Document, visit } from "yaml";

export const SEEDS = { representative: 40, stress: 41, "wb-small": 42 };

/** Deterministic PRNG (mulberry32), as in random-process.mjs. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (v) => Math.round(v * 100) / 100;
const COLORS = ["accent-1", "accent-2", "accent-3", "accent-4", "neutral"];
const INK_COLORS = ["ink-1", "ink-2", "ink-3"];
const ANCHORS = ["top", "right", "bottom", "left"];
export const ANCHOR_SET = ["top", "right", "bottom", "left", "center"];
export const ARROW_SET = ["none", "start", "end", "both"];
export const COLOR_ROLES = [
  "neutral",
  "ink-1",
  "ink-2",
  "ink-3",
  "accent-1",
  "accent-2",
  "accent-3",
  "accent-4",
  "accent-5",
  "accent-6",
  "note-1",
  "note-2",
  "note-3",
  "note-4",
  "note-5",
  "note-6",
  "positive",
  "caution",
  "negative",
];
const SHAPES = ["rect", "ellipse", "diamond"];
const WORDS = [
  "Latency budget",
  "Ingest API",
  "Retry policy",
  "Queue depth",
  "Auth service",
  "Cache layer",
  "Billing sync",
  "Audit trail",
  "Rollout plan",
  "Open question",
  "Data owner",
  "Failure mode",
];

/** What each fixture contains. `nested` frames wrap one another, `quad` frames sit apart. */
const SPECS = {
  representative: {
    title: "Representative review board",
    counts: {
      sticky: 40,
      shape: 20,
      text: 15,
      connector: 15,
      group: 2,
      ink: 4,
      image: 0,
    },
    placements: { diagram: 8, document: 6, image: 4, story: 2 },
    frames: { quad: 4, nested: 0 },
    steps: 8,
    mixStyles: false,
  },
  stress: {
    title: "Stress board",
    // 500 objects: 50 images, 80 connectors, 10 groups, 3 nested frames, the rest nodes and ink.
    counts: {
      sticky: 200,
      shape: 100,
      text: 50,
      connector: 80,
      group: 10,
      ink: 7,
      image: 50,
    },
    placements: { diagram: 0, document: 0, image: 0, story: 0 },
    frames: { quad: 0, nested: 3 },
    steps: 8,
    mixStyles: true,
  },
  "wb-small": {
    title: "Small test board",
    counts: {
      sticky: 4,
      shape: 3,
      text: 3,
      connector: 0,
      group: 0,
      ink: 0,
      image: 0,
    },
    placements: { diagram: 0, document: 0, image: 0, story: 0 },
    frames: { quad: 2, nested: 0 },
    steps: 2,
    mixStyles: false,
    // 12 objects: 10 nodes + 2 frames.
  },
};

function shuffle(r, list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function bbox(boxes, pad) {
  const x1 = Math.min(...boxes.map((b) => b.x)) - pad;
  const y1 = Math.min(...boxes.map((b) => b.y)) - pad;
  const x2 = Math.max(...boxes.map((b) => b.x + b.w)) + pad;
  const y2 = Math.max(...boxes.map((b) => b.y + b.h)) + pad;
  return { x: r2(x1), y: r2(y1), w: r2(x2 - x1), h: r2(y2 - y1) };
}

function build(name) {
  const spec = SPECS[name];
  const r = rng(SEEDS[name]);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const between = (lo, hi) => r2(lo + r() * (hi - lo));
  const lineOf = () => (spec.mixStyles ? pick(["clean", "sketch"]) : undefined);
  const withLine = (o) => {
    const line = lineOf();
    return line ? { ...o, line } : o;
  };

  // 1. Node descriptors in a deterministic mixed order (no boxes yet).
  const nodes = [];
  const n = { sticky: 0, shape: 0, text: 0, image: 0, placement: 0 };
  const nextId = (p) =>
    `${p}${++n[p === "pl" ? "placement" : { st: "sticky", sh: "shape", tx: "text", im: "image" }[p]]}`;
  const add = (type, extra) => nodes.push({ type, extra });
  for (let i = 0; i < spec.counts.sticky; i++) add("sticky");
  for (let i = 0; i < spec.counts.shape; i++) add("shape");
  for (let i = 0; i < spec.counts.text; i++) add("text");
  for (let i = 0; i < spec.counts.image; i++) add("image");
  const pl = spec.placements;
  for (let i = 0; i < pl.diagram; i++)
    add("placement", { kind: "diagram", k: i + 1 });
  for (let i = 0; i < pl.document; i++)
    add("placement", { kind: "document", k: i + 1 });
  for (let i = 0; i < pl.image; i++)
    add("placement", { kind: "image", k: i + 1 });
  for (let i = 0; i < pl.story; i++)
    add("placement", { kind: "story", k: i + 1 });
  shuffle(r, nodes);

  // 2. Jittered grid centred on the origin: coordinates fall on both sides of it.
  const cols = Math.ceil(Math.sqrt(nodes.length * 1.4));
  const rows = Math.ceil(nodes.length / cols);
  const cw = 380;
  const ch = 320;
  const x0 = -(cols * cw) / 2;
  const y0 = -(rows * ch) / 2;
  const nodeObjs = nodes.map((d, i) => {
    const cx = x0 + (i % cols) * cw + 20;
    const cy = y0 + Math.floor(i / cols) * ch + 20;
    const jx = between(-15, 15);
    const jy = between(-15, 15);
    const at = (w, h) => ({ x: r2(cx + jx), y: r2(cy + jy), w, h });
    const word = pick(WORDS);
    switch (d.type) {
      case "sticky":
        return {
          id: nextId("st"),
          type: "sticky",
          box: at(160, 160),
          text: `${word}`,
          color: pick(COLORS),
        };
      case "shape":
        return withLine({
          id: nextId("sh"),
          type: "shape",
          shape: pick(SHAPES),
          box: at(between(140, 220), between(90, 140)),
          label: word,
        });
      case "text":
        return {
          id: nextId("tx"),
          type: "text",
          box: at(220, 60),
          text: `${word}: note`,
        };
      case "image": {
        const id = nextId("im");
        const k = n.image;
        return {
          id,
          type: "image",
          media: `media-${k}`,
          box: at(200, 150),
          alt: `Photo ${k}`,
        };
      }
      default: {
        const id = nextId("pl");
        const { kind, k } = d.extra;
        const base = { id, type: "placement" };
        const box = at(300, 220);
        if (kind === "diagram")
          return {
            ...base,
            asset: `asset-diagram-${k}`,
            resolution: pick(["live", "approved"]),
            box,
          };
        if (kind === "document")
          return {
            ...base,
            asset: `asset-document-${k}`,
            part: `excerpt-${k}`,
            resolution: pick(["live", "approved"]),
            box,
          };
        if (kind === "image")
          return {
            ...base,
            asset: `asset-image-${k}`,
            resolution: "approved",
            box,
          };
        return {
          ...base,
          asset: `asset-story-${k}`,
          part: "cover",
          resolution: "live",
          box,
        };
      }
    }
  });

  // 3. Frames with explicit members; boxes wrap their members.
  const frames = [];
  const framable = nodeObjs.filter((o) =>
    ["sticky", "shape", "text"].includes(o.type),
  );
  const claimed = new Set();
  const frameTitles = [
    "Ingest path",
    "Review lane",
    "Open risks",
    "Rollout",
    "Inner ring",
    "Middle ring",
    "Outer ring",
  ];
  if (spec.frames.quad) {
    const centres = [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ].slice(0, spec.frames.quad);
    centres.forEach(([qx, qy], i) => {
      const cx = qx * cols * cw * 0.25;
      const cy = qy * rows * ch * 0.25;
      const dist = (o) =>
        Math.hypot(o.box.x + o.box.w / 2 - cx, o.box.y + o.box.h / 2 - cy);
      const take = framable
        .filter((o) => !claimed.has(o.id))
        .sort((a, b) => dist(a) - dist(b) || (a.id < b.id ? -1 : 1))
        .slice(0, spec.counts.sticky > 10 ? 8 : 3);
      take.forEach((o) => claimed.add(o.id));
      frames.push({
        id: `fr${i + 1}`,
        type: "frame",
        title: frameTitles[i],
        box: bbox(
          take.map((o) => o.box),
          40,
        ),
        members: take.map((o) => o.id),
      });
    });
  }
  if (spec.frames.nested) {
    const byCentre = framable
      .slice()
      .sort(
        (a, b) =>
          Math.hypot(a.box.x, a.box.y) - Math.hypot(b.box.x, b.box.y) ||
          (a.id < b.id ? -1 : 1),
      );
    const sizes = [6, 6, 8];
    let child = null;
    const built = [];
    for (let i = 0; i < spec.frames.nested; i++) {
      const take = byCentre
        .filter((o) => !claimed.has(o.id))
        .slice(0, sizes[i]);
      take.forEach((o) => claimed.add(o.id));
      const boxes = take.map((o) => o.box);
      if (child) boxes.push(child.box);
      // inner frame is built first, so ids count outward: fr1 is the outermost, written last.
      const f = {
        type: "frame",
        title: frameTitles[4 + i],
        box: bbox(boxes, 40 + i * 10),
        members: [...(child ? [child.id] : []), ...take.map((o) => o.id)],
      };
      f.id = `fr${spec.frames.nested - i}`;
      built.push(f);
      child = f;
    }
    frames.push(...built.reverse());
  }

  // 4. Connectors bind to existing node IDs and anchors; some ends are free points.
  const connectors = [];
  const nconn = spec.counts.connector;
  const bindable = nodeObjs;
  for (let i = 0; i < nconn; i++) {
    const a = Math.floor(r() * bindable.length);
    let b = (a + 1 + Math.floor(r() * 4)) % bindable.length;
    if (b === a) b = (a + 1) % bindable.length;
    const from = { object: bindable[a].id, anchor: pick(ANCHORS) };
    const free = r() < 0.2;
    const tb = bindable[b].box;
    const to = free
      ? {
          point: {
            x: r2(tb.x + tb.w + between(20, 120)),
            y: r2(tb.y + between(0, tb.h)),
          },
        }
      : { object: bindable[b].id, anchor: pick(ANCHORS) };
    connectors.push(
      withLine({
        id: `cn${i + 1}`,
        type: "connector",
        from,
        to,
        label: pick(["calls", "reads", "owns", "blocks", "feeds"]),
        pattern: pick(["solid", "dashed", "dotted"]),
        arrow: pick(ARROW_SET),
      }),
    );
  }

  // 5. Groups: disjoint member lists drawn from nodes that no frame owns.
  const groups = [];
  const free = shuffle(
    r,
    nodeObjs.filter((o) => !claimed.has(o.id)),
  );
  let cursor = 0;
  for (let i = 0; i < spec.counts.group; i++) {
    const size = 2 + Math.floor(r() * 3);
    const members = free.slice(cursor, cursor + size).map((o) => o.id);
    cursor += size;
    groups.push({ id: `gr${i + 1}`, type: "group", members });
  }

  // 6. Ink strokes: short random walks.
  const inks = [];
  for (let i = 0; i < spec.counts.ink; i++) {
    const ox = between(-600, 600);
    const oy = between(-400, 400);
    let x = 0;
    let y = 0;
    const points = [];
    const len = 6 + Math.floor(r() * 5);
    for (let k = 0; k < len; k++) {
      points.push([r2(x), r2(y), r2(0.3 + r() * 0.6)]);
      x += between(-12, 24);
      y += between(-12, 24);
    }
    inks.push({
      id: `ink${i + 1}`,
      type: "ink",
      at: { x: ox, y: oy },
      brush: pick(["pen", "marker", "highlighter"]),
      width: pick([2, 4, 8]),
      color: pick(INK_COLORS),
      points,
    });
  }

  // 7. z-order: frames at the back, then nodes, connectors, groups, ink on top.
  const objects = [...frames, ...nodeObjs, ...connectors, ...groups, ...inks];

  // 8. Areas and the walkthrough.
  const all = bbox(
    nodeObjs.map((o) => o.box),
    0,
  );
  const areas =
    spec.steps > 2
      ? [
          {
            id: "a1",
            name: "Hot path",
            rect: { x: all.x, y: all.y, w: r2(all.w / 2), h: r2(all.h / 2) },
          },
          {
            id: "a2",
            name: "Cold path",
            rect: {
              x: r2(all.x + all.w / 2),
              y: r2(all.y + all.h / 2),
              w: r2(all.w / 2),
              h: r2(all.h / 2),
            },
          },
        ]
      : [];
  const steps = [];
  const stepTitles = [
    "Where requests enter",
    "The first review",
    "Hot path",
    "What is open",
    "Side by side",
    "A closer look",
    "Cold path",
    "Wrap up",
  ];
  for (let i = 0; i < spec.steps; i++) {
    let view;
    const kind = ["frame", "objects", "area", "rect"][i % 4];
    if (kind === "frame" || (kind === "area" && !areas.length))
      view = { frame: frames[i % frames.length].id };
    else if (kind === "objects")
      view = { objects: nodeObjs.slice(i * 3, i * 3 + 3).map((o) => o.id) };
    else if (kind === "area") view = { area: areas[i % areas.length].id };
    else
      view = {
        rect: { x: r2(all.x + i * 40), y: r2(all.y + i * 30), w: 1200, h: 800 },
      };
    steps.push({
      id: `stp${i + 1}`,
      title: stepTitles[i % stepTitles.length],
      caption: `Step ${i + 1} of the walkthrough.`,
      view,
    });
  }

  const board = {
    whiteboard: 1,
    title: spec.title,
    style: { line: "clean", pattern: "solid" },
    overview: bbox(
      nodeObjs.map((o) => o.box),
      60,
    ),
    objects,
    ...(areas.length ? { areas } : {}),
    steps,
  };
  assertBoard(board);
  return board;
}

/** The invariants of DG-533 that a generated board must hold; throws on the first break. */
export function assertBoard(board) {
  const ids = new Set();
  const byId = new Map();
  const check = (v, where) => {
    if (typeof v !== "number" || !Number.isFinite(v) || r2(v) !== v)
      throw new Error(`bad coordinate ${v} at ${where}`);
  };
  const checkBox = (b, where) =>
    ["x", "y", "w", "h"].forEach((k) => check(b[k], `${where}.${k}`));
  for (const o of board.objects) {
    if (ids.has(o.id)) throw new Error(`duplicate id ${o.id}`);
    ids.add(o.id);
    byId.set(o.id, o);
    if (o.box) checkBox(o.box, o.id);
    for (const p of o.points ?? []) p.forEach((v) => check(v, o.id));
  }
  const BINDABLE = ["sticky", "shape", "text", "image", "placement"];
  for (const o of board.objects) {
    if (o.type === "connector") {
      for (const end of [o.from, o.to]) {
        if (end.object) {
          if (!BINDABLE.includes(byId.get(end.object)?.type))
            throw new Error(`${o.id} binds to missing ${end.object}`);
          if (!ANCHORS.includes(end.anchor))
            throw new Error(`${o.id} has bad anchor`);
        } else {
          check(end.point.x, o.id);
          check(end.point.y, o.id);
        }
      }
    }
    if (o.type === "frame" || o.type === "group") {
      if (!o.members?.length) throw new Error(`${o.id} has no members`);
      for (const m of o.members)
        if (!byId.has(m)) throw new Error(`${o.id} member ${m} missing`);
    }
  }
  const areaIds = new Set((board.areas ?? []).map((a) => a.id));
  for (const s of board.steps) {
    if (ids.has(s.id) || areaIds.has(s.id))
      throw new Error(`duplicate id ${s.id}`);
    ids.add(s.id);
    const v = s.view;
    if (v.frame && byId.get(v.frame)?.type !== "frame")
      throw new Error(`${s.id} frame missing`);
    if (v.objects)
      for (const m of v.objects)
        if (!byId.has(m)) throw new Error(`${s.id} object ${m} missing`);
    if (v.area && !areaIds.has(v.area)) throw new Error(`${s.id} area missing`);
    if (v.rect) checkBox(v.rect, s.id);
  }
}

const KEYS = {
  sticky: [["box"], ["text", "color"]],
  text: [["box", "text"], ["color"]],
  shape: [
    ["shape", "box"],
    ["label", "color", "line", "pattern"],
  ],
  connector: [
    ["from", "to"],
    ["label", "color", "line", "pattern", "arrow"],
  ],
  ink: [
    ["at", "points"],
    ["brush", "width", "color"],
  ],
  image: [["media", "box"], ["alt"]],
  placement: [["asset", "resolution", "box"], ["part"]],
  frame: [
    ["box", "members"],
    ["title", "color"],
  ],
  group: [["members"], []],
};

/**
 * The final-shape rules of DG-533, stated here as well so a broken generator names the rule; the
 * fixture test also loads every board with DG-533's parser (`loadWhiteboard`):
 * required and allowed keys per type, closed sets, bound ends, one frame/group per object, unique
 * area names, placements without derived content. Throws on the first break.
 */
export function assertFinalShape(board) {
  const root = [
    "whiteboard",
    "title",
    "style",
    "overview",
    "objects",
    "areas",
    "steps",
  ];
  for (const k of Object.keys(board))
    if (!root.includes(k)) throw new Error(`unknown key ${k}`);
  if (board.whiteboard !== 1) throw new Error("whiteboard must be 1");
  if (typeof board.title !== "string" || !board.title)
    throw new Error("board needs a title");
  const roles = new Set(COLOR_ROLES);
  const frameOf = new Map();
  const groupOf = new Map();
  for (const o of board.objects) {
    const spec = KEYS[o.type];
    if (!spec) throw new Error(`unknown type ${o.type}`);
    for (const k of spec[0])
      if (o[k] === undefined) throw new Error(`${o.id} lacks ${k}`);
    for (const k of Object.keys(o))
      if (!["id", "type", ...spec[0], ...spec[1]].includes(k))
        throw new Error(`${o.id} has unknown key ${k}`);
    if (o.color !== undefined && !roles.has(o.color))
      throw new Error(`${o.id} has colour ${o.color} outside the roles`);
    if (o.type === "text" && !o.text) throw new Error(`${o.id} needs text`);
    if (o.type === "placement") {
      if (!["live", "approved"].includes(o.resolution))
        throw new Error(`${o.id} has bad resolution`);
      for (const k of ["title", "preview", "text"])
        if (k in o) throw new Error(`${o.id} stores derived ${k}`);
    }
    if (o.type === "connector") {
      if (o.arrow !== undefined && !ARROW_SET.includes(o.arrow))
        throw new Error(`${o.id} has bad arrow`);
      for (const end of [o.from, o.to]) {
        if (end.object !== undefined) {
          if (!ANCHOR_SET.includes(end.anchor))
            throw new Error(`${o.id} bound end needs an anchor`);
          if ("point" in end || "x" in end || "y" in end)
            throw new Error(`${o.id} bound end carries coordinates`);
        } else if (!end.point)
          throw new Error(`${o.id} end is neither bound nor a point`);
      }
    }
    if (o.type === "ink") {
      if (!(o.at && Number.isFinite(o.at.x) && Number.isFinite(o.at.y)))
        throw new Error(`${o.id} needs an at origin`);
      if (
        !o.points.length ||
        !o.points.every((p) => p.length === 2 || p.length === 3)
      )
        throw new Error(`${o.id} has bad points`);
      if (o.points.some((p) => p[2] !== undefined && (p[2] < 0 || p[2] > 1)))
        throw new Error(`${o.id} has pressure outside 0..1`);
    }
    if (o.type === "frame" || o.type === "group") {
      const map = o.type === "frame" ? frameOf : groupOf;
      for (const m of o.members) {
        if (map.has(m)) throw new Error(`${m} is in two ${o.type}s`);
        map.set(m, o.id);
      }
    }
  }
  const names = new Set();
  for (const a of board.areas ?? []) {
    if (names.has(a.name)) throw new Error(`duplicate area name ${a.name}`);
    names.add(a.name);
  }
}

/** The board as plain parsed objects (no YAML parser needed by the caller). */
export function boardObject(name) {
  if (!SPECS[name]) throw new Error(`unknown whiteboard fixture ${name}`);
  return build(name);
}

/**
 * A board as exact YAML text: its key order as given (insertion), flow style for small geometry.
 * The fixtures and the study's hosted save (`src/whiteboard-study/hosted-board.ts`) both write
 * through it, so a board the study saves reads like a fixture.
 */
export function whiteboardYaml(board) {
  const doc = new Document(board);
  const FLOW = new Set([
    "box",
    "from",
    "to",
    "point",
    "rect",
    "overview",
    "view",
    "style",
    "members",
    "points",
    "at",
  ]);
  visit(doc, {
    Pair(_, pair) {
      if (pair.key?.value && FLOW.has(pair.key.value) && pair.value?.items) {
        visit(pair.value, {
          Seq: (__, s) => void (s.flow = true),
          Map: (__, m) => void (m.flow = true),
        });
        pair.value.flow = true;
      }
    },
  });
  return doc.toString({ lineWidth: 0 });
}

/** The board as exact YAML text: fixed key order (insertion), flow style for small geometry. */
export function boardYaml(name) {
  return `# Atlas whiteboard fixture ${name} (seed ${SEEDS[name]}), generated by scripts/tests/fixtures/whiteboard-boards.mjs\n${whiteboardYaml(boardObject(name))}`;
}

/** File name of a checked-in fixture. */
export const fixtureFile = (name) => `${name}-v2.yaml`;
