// DG-116 — inline expansion of another kind's diagram: a frame on every host that takes a `ws/`
// ref (an architecture node, a sequence participant, a tree node, an ERD table, a marketecture
// tile or region, a process subprocess), bounded by the same rules as same-kind expansion.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runnerImport } from "vite";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}src/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const api = await load("server-surface.ts");
const { frameBox } = await load("spec/compose/frames.ts");
const { FRAME_MAX_WIDTH, FRAME_MAX_HEIGHT } = await load(
  "spec/compose/frame-types.ts",
);
const { sanitizePublishedText } = await load("viewer/manifest.ts");

const file = (text) => ({ text, mtime: 1 });
const EDGE = [
  'diagram: "2"',
  "title: Edge",
  "nodes:",
  "  - {id: lb, title: Balancer}",
  "  - {id: api, title: API}",
  'flows: ["lb -> api"]',
  "",
].join("\n");
const TALK = [
  'diagram: "2"',
  "kind: sequence",
  "title: Talk",
  "participants:",
  "  - {id: alice}",
  "  - {id: bob}",
  "messages:",
  "  - alice -> bob: hi",
  "",
].join("\n");
const files = new Map([
  ["edge.yaml", file(EDGE)],
  ["talk.yaml", file(TALK)],
]);
const check = (text, sources = {}) =>
  api.checkText(text, api.ICON_NAMES, { files, ...sources });
const codes = (result) => result.issues.map((issue) => issue.code);
const frameOf = (result, id) =>
  result.spec?.nodes.find((node) => node.id === id)?.data?.frame;

/** One host per kind, each naming the architecture `edge` with `expand: true`. */
const HOSTS = {
  "architecture node": {
    id: "h",
    text: [
      'diagram: "2"',
      "nodes:",
      "  - {id: a}",
      "  - {id: h, ref: ws/talk, expand: true}",
      'flows: ["a -> h"]',
    ],
    kind: "sequence",
  },
  "sequence participant": {
    id: "g",
    text: [
      'diagram: "2"',
      "kind: sequence",
      "participants:",
      "  - {id: u}",
      "  - {id: g, ref: ws/edge, expand: true}",
      "messages:",
      "  - u -> g: hi",
    ],
  },
  "tree node": {
    id: "br",
    text: [
      'diagram: "2"',
      "kind: tree",
      "nodes:",
      "  - id: root",
      "    children:",
      "      - {id: br, ref: ws/edge, expand: true}",
    ],
  },
  "ERD table": {
    id: "customers",
    text: [
      'diagram: "2"',
      "kind: erd",
      "entities:",
      "  - name: customers",
      "    ref: ws/edge",
      "    expand: true",
      "    columns:",
      "      - {name: id, type: int, pk: true}",
    ],
  },
  "marketecture tile": {
    id: "t",
    text: [
      'diagram: "2"',
      "kind: marketecture",
      "regions:",
      "  - id: main",
      "    type: panel",
      "    children:",
      "      - {id: t, label: Tile, ref: ws/edge, expand: true}",
    ],
  },
  "marketecture region": {
    id: "side",
    text: [
      'diagram: "2"',
      "kind: marketecture",
      "regions:",
      "  - id: side",
      "    type: panel",
      "    title: Side",
      "    ref: ws/edge",
      "    expand: true",
      "    children:",
      "      - {id: s1, label: Inside}",
    ],
  },
  "process subprocess": {
    id: "sub",
    text: [
      'diagram: "2"',
      "kind: process",
      "lanes:",
      "  - {id: l1, title: Ops}",
      "steps:",
      "  - {id: s, type: start, lane: l1}",
      "  - {id: sub, type: subprocess, lane: l1, ref: ws/edge, expand: true, title: Sub}",
      "  - {id: e, type: end, lane: l1}",
      'next: ["s -> sub", "sub -> e"]',
    ],
  },
};

for (const [name, host] of Object.entries(HOSTS)) {
  test(`criterion 1-2: a ${name} expanding another kind compiles with no issue and carries a frame`, () => {
    const result = check(`${host.text.join("\n")}\n`);
    assert.equal(result.ok, true, JSON.stringify(result.issues));
    assert.deepEqual(result.issues, []);
    assert.ok(!codes(result).includes("expand-kind"));
    const frame = frameOf(result, host.id);
    assert.ok(frame, `${name} has a frame`);
    assert.equal(frame.kind, host.kind ?? "architecture");
    assert.equal(
      frame.path,
      host.kind === "sequence" ? "talk.yaml" : "edge.yaml",
    );
    assert.equal(frame.authored, true);
    // The host stays a drill-in to the same document.
    assert.ok(frame.width > 0 && frame.height > 0);
  });

  test(`criterion 6: under manual layout a ${name} stays collapsed`, () => {
    const lines = [...host.text];
    lines.splice(1, 0, "layout: manual");
    const result = check(`${lines.join("\n")}\n`);
    assert.ok(
      codes(result).includes("expand-ignored"),
      JSON.stringify(result.issues),
    );
    assert.equal(frameOf(result, host.id), undefined);
  });
}

test("criterion 1: expand on a process lane is reported and the lane stays a drill-in", () => {
  const result = check(
    [
      'diagram: "2"',
      "kind: process",
      "lanes:",
      "  - {id: l1, title: Ops, ref: ws/edge, expand: true}",
      "steps:",
      "  - {id: s, type: start, lane: l1}",
      "  - {id: e, type: end, lane: l1}",
      'next: ["s -> e"]',
      "",
    ].join("\n"),
  );
  assert.deepEqual(codes(result), ["expand-lane"]);
  assert.equal(result.issues[0].path, "lanes[0].expand");
  const lane = result.spec.nodes.find((node) => node.id === "l1");
  assert.equal(lane.data.frame, undefined);
  assert.equal(lane.data.ref, "ws/edge"); // drawn as a drill-in
});

test("criterion 1: expand without a ws/ ref reports as before", () => {
  const result = check(
    [
      'diagram: "2"',
      "kind: sequence",
      "participants:",
      "  - {id: u}",
      "  - {id: g, expand: true}",
      "messages:",
      "  - u -> g: hi",
      "",
    ].join("\n"),
  );
  assert.deepEqual(codes(result), ["expand-not-diagram"]);
});

test("criterion 2: a frame takes its natural size, capped at 640 x 480 and zoomed to fit", () => {
  assert.deepEqual(frameBox({ width: 300, height: 200 }), {
    width: 300,
    height: 200,
    scale: 1,
  });
  const big = frameBox({ width: 1280, height: 600 });
  assert.equal(big.scale, 0.5);
  assert.deepEqual([big.width, big.height], [640, 300]);
  const tall = frameBox({ width: 400, height: 960 });
  assert.ok(tall.width <= FRAME_MAX_WIDTH && tall.height <= FRAME_MAX_HEIGHT);
  assert.equal(tall.scale, 0.5);
  // Until laid out once, a placeholder.
  assert.equal(frameBox(undefined).pending, true);
  // A reported size reaches the compile through its plain input.
  const first = check(`${HOSTS["tree node"].text.join("\n")}\n`);
  const key = frameOf(first, "br").key;
  const sized = check(`${HOSTS["tree node"].text.join("\n")}\n`, {
    frameSizes: new Map([[key, { width: 1280, height: 600 }]]),
  });
  assert.deepEqual(
    [frameOf(sized, "br").width, frameOf(sized, "br").height],
    [640, 300],
  );
  assert.equal(frameOf(sized, "br").pending, undefined);
});

test("criterion 5: a loop made only of expansions across kinds is ref-cycle; drill-ins take no part", () => {
  const loop = (expand) =>
    new Map([
      [
        "a.yaml",
        file(
          `diagram: "2"\nkind: sequence\nparticipants:\n  - {id: p, ref: ws/b${expand ? ", expand: true" : ""}}\n`,
        ),
      ],
      [
        "b.yaml",
        file(
          `diagram: "2"\nnodes:\n  - {id: n, ref: ws/a${expand ? ", expand: true" : ""}}\n`,
        ),
      ],
    ]);
  const text = `diagram: "2"\nnodes:\n  - {id: top, ref: ws/a, expand: true}\n`;
  const cyclic = api.checkText(text, api.ICON_NAMES, { files: loop(true) });
  assert.ok(codes(cyclic).includes("ref-cycle"), JSON.stringify(cyclic.issues));
  const drill = api.checkText(text, api.ICON_NAMES, { files: loop(false) });
  assert.ok(!codes(drill).includes("ref-cycle"), JSON.stringify(drill.issues));
  assert.ok(frameOf(drill, "top"));
});

test("criterion 5: a chain of expansions deeper than 8 levels across kinds is ref-depth", () => {
  const chain = new Map();
  for (let level = 0; level < 10; level++) {
    const next = level < 9 ? `ws/l${level + 1}` : undefined;
    chain.set(
      `l${level}.yaml`,
      file(
        level % 2
          ? `diagram: "2"\nnodes:\n  - {id: n${next ? `, ref: ${next}, expand: true` : ""}}\n`
          : `diagram: "2"\nkind: sequence\nparticipants:\n  - {id: p${next ? `, ref: ${next}, expand: true` : ""}}\n`,
      ),
    );
  }
  const result = api.checkText(
    `diagram: "2"\nnodes:\n  - {id: top, ref: ws/l0, expand: true}\n`,
    api.ICON_NAMES,
    { files: chain },
  );
  assert.ok(codes(result).includes("ref-depth"), JSON.stringify(result.issues));
});

test("criterion 5: more than 1,000 imported elements stays collapsed with expand-limit and drills in", () => {
  const big = `diagram: "2"\nnodes:\n${Array.from({ length: 1001 }, (_, i) => `  - {id: n${i}}`).join("\n")}\n`;
  const result = api.checkText(
    `diagram: "2"\nkind: sequence\nparticipants:\n  - {id: u}\n  - {id: g, ref: ws/big, expand: true}\nmessages:\n  - u -> g: hi\n`,
    api.ICON_NAMES,
    { files: new Map([["big.yaml", file(big)]]) },
  );
  assert.deepEqual(codes(result), ["expand-limit"]);
  const host = result.spec.nodes.find((node) => node.id === "g");
  assert.equal(host.data.frame, undefined);
  assert.equal(host.data.ref, "ws/big"); // drawn as a drill-in
});

test("criterion 5: the element budget is shared by every frame of one compile", () => {
  const half = `diagram: "2"\nnodes:\n${Array.from({ length: 600 }, (_, i) => `  - {id: n${i}}`).join("\n")}\n`;
  const result = api.checkText(
    `diagram: "2"\nkind: tree\nnodes:\n  - id: root\n    children:\n      - {id: a, ref: ws/half, expand: true}\n      - {id: b, ref: ws/half, expand: true}\n`,
    api.ICON_NAMES,
    { files: new Map([["half.yaml", file(half)]]) },
  );
  assert.deepEqual(codes(result), ["expand-limit"]);
  assert.ok(frameOf(result, "a"));
  assert.equal(frameOf(result, "b"), undefined);
});

test("criterion 7: a connection to an expanded host attaches to the host; a dotted end into the frame is reported and not drawn", () => {
  const result = check(
    'diagram: "2"\nnodes:\n  - {id: a}\n  - {id: h, ref: ws/talk, expand: true}\nflows: ["a -> h", "a -> h.alice"]\n',
  );
  const dotted = result.issues.filter((i) => i.code === "unknown-endpoint");
  assert.equal(dotted.length, 1);
  assert.equal(dotted[0].path, "flows[1].to");
  assert.match(dotted[0].message, /sequence diagram/);
  assert.deepEqual(
    result.spec.edges.map((edge) => [edge.id, edge.source, edge.target]),
    [["a->h", "a", "h"]],
  );
  const host = result.spec.nodes.find((node) => node.id === "h");
  assert.ok(host.data.frame);
  assert.equal(host.data.ports, undefined);
});

test("criterion 9: a published file keeps expand on every host kind", () => {
  for (const [name, host] of Object.entries(HOSTS)) {
    const text = `${host.text.join("\n")}\n`;
    const published = sanitizePublishedText(text, new Map(), () => true);
    assert.match(published, /expand: true/, name);
  }
});
