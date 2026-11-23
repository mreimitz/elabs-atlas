// DG-92 S1 — the sequence vocabulary: sugar, participants, fragments, notes, positioned
// diagnostics, the v2 schema branch, editor completions, the scene compiler and its contract,
// and the single pipeline switch.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { runnerImport } from "vite";
import { parse } from "yaml";
import { NO_STAND_IN, STAND_IN } from "./fixtures/stand-in-kind.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/sequence-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);
const check = (text) => m.checkText(text, m.ICON_NAMES);
const seq = (body) => `diagram: "2"\nkind: sequence\n${body}`;
/** Issues other than the expected kind-not-implemented, as `code@line:col`. */
const codes = (result) =>
  result.issues
    .filter((i) => i.code !== "kind-not-implemented")
    .map((i) => `${i.code}@${i.range?.start.line}:${i.range?.start.col}`);
const fixture = (name) =>
  readFile(join(root, "src/spec/dialect/__fixtures__", name), "utf8");

test("the message sugar: -> sync, ->> async, --> return, a -> a self", () => {
  const r = check(
    seq(
      "messages:\n  - a -> b: call\n  - a ->> b: notify\n  - b --> a: reply\n  - a -> a: think\n  - a-->b\n  - a -> b:\n      kind: create\n",
    ),
  );
  assert.deepEqual(codes(r), []);
  assert.deepEqual(
    r.ast.sequence.messages.map((x) => [x.form, x.from, x.to, x.kind, x.label]),
    [
      ["shorthand", "a", "b", "sync", "call"],
      ["shorthand", "a", "b", "async", "notify"],
      ["shorthand", "b", "a", "return", "reply"],
      ["shorthand", "a", "a", "self", "think"],
      ["string", "a", "b", "return", undefined],
      ["shorthand", "a", "b", "create", undefined],
    ],
  );
  const object = check(
    seq("messages:\n  - { from: a, to: b, kind: destroy, label: bye }\n"),
  );
  assert.deepEqual(codes(object), []);
  assert.equal(object.ast.sequence.messages[0].form, "object");
  assert.equal(object.ast.sequence.messages[0].kind, "destroy");
});

test("bad sugar and shorthand misuse are positioned bad-message errors", () => {
  const r = check(
    seq(
      'messages:\n  - "a --->> b"\n  - a ->> b: { kind: sync }\n  - a -> b: { from: c }\n',
    ),
  );
  assert.deepEqual(codes(r), [
    "bad-message@4:5",
    "bad-message@5:5",
    "bad-message@6:5",
  ]);
});

test("a self message's kind must agree with from == to", () => {
  const r = check(
    seq(
      "messages:\n  - a ->> a: x\n  - { from: a, to: a, kind: sync }\n  - { from: a, to: b, kind: self }\n  - { from: b, to: b, kind: self }\n",
    ),
  );
  assert.deepEqual(codes(r), [
    "self-message@4:5",
    "self-message@5:29",
    "self-message@6:29",
  ]);
});

test("participants: authored order, else first appearance; unknown ones are positioned", () => {
  const inferred = check(seq("messages:\n  - c -> a: x\n  - a -> b: y\n"));
  assert.deepEqual(
    inferred.ast.sequence.participants.map((p) => [p.id, p.inferred]),
    [
      ["c", true],
      ["a", true],
      ["b", true],
    ],
  );
  assert.equal(inferred.ast.sequence.authoredParticipants, false);
  const authored = check(
    seq(
      "participants:\n  - { id: b, title: Bee, type: database }\n  - { id: a }\nmessages:\n  - a -> b: x\n  - a -> c: y\n",
    ),
  );
  assert.deepEqual(
    authored.ast.sequence.participants.map((p) => [p.id, p.title, p.type]),
    [
      ["b", "Bee", "database"],
      ["a", "a", "service"],
    ],
  );
  assert.deepEqual(codes(authored), ["unknown-participant@8:10"]);
  // An empty list is still authored: nothing is inferred.
  const empty = check(seq("participants: []\nmessages:\n  - a -> b\n"));
  assert.deepEqual(codes(empty), [
    "unknown-participant@5:5",
    "unknown-participant@5:10",
  ]);
});

test("duplicate ids: participants and messages share one id space", () => {
  const r = check(
    seq(
      "participants:\n  - { id: a }\n  - { id: a }\n  - { id: b }\nmessages:\n  - { id: b, from: a, to: b }\n  - { id: m, from: a, to: b }\n  - { id: m, from: b, to: a }\n",
    ),
  );
  assert.deepEqual(codes(r), [
    "duplicate-id@5:11",
    "duplicate-id@8:11",
    "duplicate-id@10:11",
  ]);
});

test("fragments: 1-based positions or ids, order, count, nesting and else operands", () => {
  const msgs =
    "messages:\n  - a -> b: one\n  - { id: two, from: b, to: a, kind: return }\n  - a -> b: three\n";
  const ok = check(
    seq(
      `${msgs}fragments:\n  - type: alt\n    title: g\n    from: 1\n    to: 3\n    else:\n      - { at: two, title: h }\n    fragments:\n      - { type: opt, from: two }\n`,
    ),
  );
  assert.deepEqual(codes(ok), []);
  const bad = check(
    seq(
      `${msgs}fragments:\n  - { type: loop, from: 3, to: 1 }\n  - { type: opt, from: nope }\n  - { type: alt, from: 1, to: 2, else: [{ at: 1 }, { at: 3 }] }\n  - { type: opt, from: 1, else: [{ at: 1 }] }\n  - type: par\n    from: 2\n    to: 3\n    fragments:\n      - { type: break, from: 1 }\n`,
    ),
  );
  assert.deepEqual(codes(bad), [
    "fragment-range@8:32",
    "unknown-message@9:24",
    "fragment-range@10:47",
    "fragment-range@10:58",
    "bad-fragment@11:27",
    "fragment-nesting@16:9",
  ]);
  const near = bad.issues.find((i) => i.code === "unknown-message");
  assert.match(near.message, /No message has the id "nope"/);
});

test("notes: one participant or a span over two, after a message", () => {
  const r = check(
    seq(
      "messages:\n  - { id: m1, from: a, to: b }\nnotes:\n  - { at: a, text: x }\n  - { at: [a, b], text: y, after: m1 }\n  - { at: [a, b], side: left, text: z }\n  - { at: q, text: w, after: 5 }\n",
    ),
  );
  assert.deepEqual(codes(r), [
    "bad-note@8:25",
    "unknown-participant@9:11",
    "unknown-message@9:30",
  ]);
  assert.deepEqual(
    r.ast.sequence.notes.slice(0, 2).map((n) => [n.at, n.side, n.after]),
    [
      [["a"], "right", undefined],
      [["a", "b"], "over", "m1"],
    ],
  );
});

test("architecture keys are not-for-kind on the key; shared root keys stay valid", () => {
  const r = check(
    seq(
      "title: T\ndescription: D\ntheme: base\nlegend: none\nlayout: manual\nstyles:\n  hot: { tone: warning }\ndocumentation: Docs\ncomponent:\n  description: A part\nstory:\n  steps:\n    - { title: S, targets: [a, m] }\nmessages:\n  - { id: m, from: a, to: b }\n",
    ),
  );
  assert.deepEqual(codes(r), []);
  assert.equal(r.ok, true);
  assert.deepEqual(m.NOT_FOR_KIND.sequence, [
    "zones",
    "nodes",
    "flows",
    "direction",
    "nodeStyle",
    "visual",
    "items",
    "density", // DG-416
    "labelMode",
    "labelPlacement",
    "acts",
    "stages", // DG-233
    "overview", // DG-234
  ]);
  const story = check(
    seq(
      "story:\n  steps:\n    - { title: S, targets: [ghost] }\nmessages:\n  - a -> b\n",
    ),
  );
  assert.deepEqual(codes(story), ["unknown-story-target@5:29"]);
});

test("the vocabulary exists only under diagram 2 + kind sequence", (t) => {
  // DG-96: a kind without its own vocabulary, derived (fixtures/stand-in-kind.mjs), stands in
  // beside a v1 file.
  if (!STAND_IN) t.diagnostic(NO_STAND_IN);
  const heads = [
    'diagram: "1"\n',
    ...(STAND_IN ? [`diagram: "2"\nkind: ${STAND_IN}\n`] : []),
  ];
  for (const head of heads) {
    const r = check(`${head}participants: [{ id: a }]\nmessages: [a -> b]\n`);
    assert.deepEqual(
      r.issues
        .filter((i) => i.code !== "kind-not-implemented")
        .map((i) => [i.code, i.path]),
      [
        ["unknown-prop", "participants"],
        ["unknown-prop", "messages"],
      ],
      head,
    );
    assert.equal(Object.hasOwn(r.ast, "sequence"), false, head);
  }
});

test("the v2 schema's sequence branch accepts the valid fixtures and rejects the arch keys", async () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const schema = JSON.parse(
    await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
  );
  const v2 = ajv.compile(schema);
  for (const name of ["valid-sequence-min.yaml", "valid-sequence-full.yaml"])
    assert.ok(v2(parse(await fixture(name))), name);
  for (const name of [
    "invalid-sequence-arch-keys.yaml",
    "invalid-direction-on-sequence.yaml",
    "invalid-sequence-else-on-par.yaml",
  ])
    assert.equal(v2(parse(await fixture(name))), false, name);
  // Each operand key belongs to one fragment type in the schema too.
  const doc = (fragment) => ({
    diagram: "2",
    kind: "sequence",
    messages: ["a -> b", "b --> a"],
    fragments: [{ from: 1, to: 2, ...fragment }],
  });
  assert.ok(v2(doc({ type: "par", and: [{ at: 2 }] })));
  assert.ok(v2(doc({ type: "alt", else: [{ at: 2 }] })));
  for (const bad of [
    { type: "par", else: [{ at: 2 }] },
    { type: "alt", and: [{ at: 2 }] },
    { type: "opt", else: [{ at: 2 }] },
    { type: "loop", and: [{ at: 2 }] },
  ])
    assert.equal(v2(doc(bad)), false, JSON.stringify(bad));
  const branch = schema.oneOf.find(
    (b) => b.properties.kind?.const === "sequence",
  );
  for (const key of m.NOT_FOR_KIND.sequence)
    assert.equal(key in branch.properties, false, key);
  for (const key of ["participants", "messages", "fragments", "notes", "story"])
    assert.ok(key in branch.properties, key);
});

test("editor completions offer the sequence keys only in a sequence file", () => {
  const keys = (path, text) =>
    [
      ...new Set(
        m.schemasAt(path, text).flatMap((s) => Object.keys(s.properties ?? {})),
      ),
    ].sort();
  const text = 'diagram: "2"\nkind: sequence\n';
  const rootKeys = keys([], text);
  for (const key of ["participants", "messages", "fragments", "notes"])
    assert.ok(rootKeys.includes(key), key);
  for (const key of m.NOT_FOR_KIND.sequence)
    assert.equal(rootKeys.includes(key), false, key);
  // DG-116 (was: no `expand`): a participant naming a diagram draws it in a frame.
  assert.deepEqual(keys(["participants", 0], text), [
    "expand",
    "icon",
    "id",
    "ref",
    "title",
    "type",
  ]);
  // A fragment offers only its own operand key: else on an alt, and on a par, neither otherwise.
  const operands = (type, path = ["fragments", 0]) =>
    keys(
      path,
      `${text}fragments:\n  - type: ${type}\n    fragments:\n      - type: ${type}\n`,
    ).filter((k) => k === "else" || k === "and");
  assert.deepEqual(operands("alt"), ["else"]);
  assert.deepEqual(operands("par"), ["and"]);
  assert.deepEqual(operands("loop"), []);
  assert.deepEqual(operands("par", ["fragments", 0, "fragments", 0]), ["and"]);
  assert.ok(keys(["fragments", 0], text).includes("fragments"));
  assert.ok(keys(["notes", 0], text).includes("side"));
  assert.ok(keys(["messages", 0], text).includes("protocol"));
  assert.equal(keys([], 'diagram: "1"\n').includes("participants"), false);
});

test("compileSequence: stable ids, typed data, ports, activations; a valid FlowSpec", async () => {
  const r = check(await fixture("valid-sequence-full.yaml"));
  const { spec, view, origin } = m.compileSequence(r.ast);
  const c = m.sequenceContract;
  assert.equal(spec.kind, "sequence");
  assert.deepEqual(spec.layout, { engine: "elk", direction: "TB" });
  assert.deepEqual(m.validateFlowSpec(spec, m.SEQUENCE_DEFINITIONS), []);
  const byType = (type) => spec.nodes.filter((n) => n.type === type);
  assert.deepEqual(
    byType(c.SEQ_PARTICIPANT_TYPE).map((n) => [
      n.id,
      n.data.order,
      n.data.type,
    ]),
    [
      ["client", 0, "actor"],
      ["server", 1, "service"],
      ["cache", 2, "database"],
      ["worker", 3, "control"],
    ],
  );
  const worker = spec.nodes.find((n) => n.id === "worker").data;
  assert.deepEqual([worker.createdAt, worker.destroyedAt], [10, 12]);
  assert.equal(
    spec.nodes.find((n) => n.id === "server").data.icon,
    "lucide/server",
  );
  assert.deepEqual(
    byType(c.SEQ_FRAGMENT_TYPE).map((n) => [
      n.id,
      n.data.type,
      n.data.from,
      n.data.to,
      n.data.depth,
      n.data.parent,
      n.data.branches,
    ]),
    [
      ["frag:0", "alt", 3, 9, 0, undefined, [{ at: 7, title: "no ticket" }]],
      ["frag:1", "opt", 4, 5, 1, "frag:0", []],
      ["frag:2", "loop", 13, 14, 0, undefined, []],
      ["frag:3", "par", 13, 14, 1, "frag:2", [{ at: 14, title: "response" }]],
      ["frag:4", "critical", 10, 12, 0, undefined, []],
      ["frag:5", "break", 11, 11, 1, "frag:4", []],
    ],
  );
  assert.deepEqual(
    byType(c.SEQ_NOTE_TYPE).map((n) => [
      n.id,
      n.data.participants,
      n.data.side,
      n.data.after,
    ]),
    [
      ["note:0", ["client"], "right", undefined],
      ["note:1", ["client", "server"], "over", 2],
      ["note:2", ["cache"], "left", 6],
    ],
  );
  assert.equal(spec.edges.length, 15);
  assert.ok(spec.edges.every((e) => e.type === c.SEQ_MESSAGE_TYPE));
  assert.deepEqual(
    spec.edges
      .slice(0, 4)
      .map((e) => [
        e.id,
        e.data.kind,
        e.data.index,
        e.sourcePort,
        e.targetPort,
      ]),
    [
      ["msg:0", "sync", 0, "out-right", "in-left"],
      ["msg:1", "return", 1, "out-left", "in-right"],
      ["msg:2", "async", 2, "out-right", "in-left"],
      ["hello", "sync", 3, "out-right", "in-left"],
    ],
  );
  assert.deepEqual(spec.edges[3].data, {
    kind: "sync",
    label: "ClientHello",
    index: 3,
    protocol: "TLS 1.3",
    security: "tls",
    step: 1,
  });
  const self = spec.edges[8];
  assert.deepEqual(
    [
      self.source,
      self.target,
      self.data.kind,
      self.sourcePort,
      self.targetPort,
    ],
    ["server", "server", "self", "out-right", "in-right"],
  );
  assert.equal(origin["edges[3]"], "messages[3]");
  assert.equal(origin["nodes[4]"], "fragments[0]");
  assert.deepEqual(view.messageKinds, [
    "sync",
    "async",
    "return",
    "self",
    "create",
    "destroy",
  ]);
  assert.equal(view.layout, "auto");
  // client→server SYN opens a bar on server that SYN-ACK closes; ClientHello's bar closes at the
  // first ServerHello return; the self call opens a one-row bar; the later GET nests one deeper.
  assert.deepEqual(view.activations, [
    { participant: "server", depth: 0, from: 0, to: 1, closedBy: 1 },
    { participant: "server", depth: 0, from: 3, to: 6, closedBy: 6 },
    { participant: "cache", depth: 0, from: 4, to: 5, closedBy: 5 },
    { participant: "server", depth: 0, from: 8, to: 8 },
    { participant: "server", depth: 0, from: 9, to: 14 },
    { participant: "worker", depth: 0, from: 10, to: 11, closedBy: 11 },
    { participant: "server", depth: 1, from: 13, to: 14, closedBy: 14 },
  ]);
});

test("activation pairing: returns close the innermost matching bar, async opens none", () => {
  const msg = (from, to, kind, index) => ({ from, to, kind, index });
  assert.deepEqual(
    m.sequenceActivations([
      msg("a", "b", "sync", 0),
      msg("b", "c", "sync", 1),
      msg("c", "b", "return", 2),
      msg("a", "c", "async", 3),
      msg("b", "a", "return", 4),
    ]),
    [
      { participant: "b", depth: 0, from: 0, to: 4, closedBy: 4 },
      { participant: "c", depth: 0, from: 1, to: 2, closedBy: 2 },
    ],
  );
  // Rows are message indices, not positions in the list it is given.
  assert.deepEqual(
    m.sequenceActivations([
      msg("a", "b", "sync", 3),
      msg("b", "a", "return", 7),
    ]),
    [{ participant: "b", depth: 0, from: 3, to: 7, closedBy: 7 }],
  );
});

// Code review round 1: a message skipped for an unknown participant must not shift the rows of
// the activation bars (edges, fragments and notes already use the original message index).
const compiledWithSequence = (body) => {
  m.IMPLEMENTED_KINDS.push("sequence");
  try {
    return m.checkText(seq(body), m.ICON_NAMES);
  } finally {
    m.IMPLEMENTED_KINDS.pop();
  }
};

test("a skipped message before the bar keeps activation rows on message indices", () => {
  const r = compiledWithSequence(
    "participants:\n  - { id: a }\n  - { id: b }\nmessages:\n  - a -> zz\n  - a -> b\n  - b --> a\n",
  );
  assert.deepEqual(codes(r), ["unknown-participant@7:10"]);
  assert.deepEqual(
    r.spec.edges.map((e) => e.data.index),
    [1, 2],
  );
  assert.deepEqual(r.sequence.activations, [
    { participant: "b", depth: 0, from: 1, to: 2, closedBy: 2 },
  ]);
});

test("a skipped message between the open and the close keeps activation rows on message indices", () => {
  const r = compiledWithSequence(
    "participants:\n  - { id: a }\n  - { id: b }\nmessages:\n  - a -> b\n  - a -> zz\n  - b ->> a\n  - b --> a\n",
  );
  assert.deepEqual(codes(r), ["unknown-participant@8:10"]);
  assert.deepEqual(
    r.spec.edges.map((e) => e.data.index),
    [0, 2, 3],
  );
  assert.deepEqual(r.sequence.activations, [
    { participant: "b", depth: 0, from: 0, to: 3, closedBy: 3 },
  ]);
});

test("operands: else on an alt, and on a par; the wrong key is a positioned error with a suggestion", async () => {
  const msgs =
    "messages:\n  - a -> b: one\n  - a -> c: two\n  - b --> a: three\n";
  const ok = check(
    seq(
      `${msgs}fragments:\n  - type: par\n    title: left\n    from: 1\n    to: 3\n    and:\n      - { at: 2, title: middle }\n      - { at: 3 }\n  - type: alt\n    from: 1\n    to: 3\n    else: [{ at: 3, title: other }]\n`,
    ),
  );
  assert.deepEqual(codes(ok), []);
  assert.deepEqual(
    ok.ast.sequence.fragments.map((f) => [
      f.type,
      f.branches.map((b) => [b.path, b.at, b.title]),
    ]),
    [
      [
        "par",
        [
          ["fragments[0].and[0]", 2, "middle"],
          ["fragments[0].and[1]", 3, undefined],
        ],
      ],
      ["alt", [["fragments[1].else[0]", 3, "other"]]],
    ],
  );
  const scene = m
    .compileSequence(ok.ast)
    .spec.nodes.filter((n) => n.type === "seq/fragment");
  assert.deepEqual(
    scene.map((n) => n.data.branches),
    [[{ at: 1, title: "middle" }, { at: 2 }], [{ at: 2, title: "other" }]],
  );
  // The same ordering rule applies to and.
  const order = check(
    seq(
      `${msgs}fragments:\n  - { type: par, from: 1, to: 3, and: [{ at: 3 }, { at: 2 }] }\n`,
    ),
  );
  assert.deepEqual(codes(order), ["fragment-range@8:57"]);

  const wrong = check(await fixture("invalid-sequence-else-on-par.yaml"));
  const bad = wrong.issues.filter((i) => i.code === "bad-fragment");
  assert.deepEqual(
    bad.map((i) => [
      `${i.range.start.line}:${i.range.start.col}`,
      i.path,
      i.suggestion,
    ]),
    [
      ["12:5", "fragments[0].else", "and"],
      ["17:5", "fragments[1].and", "else"],
      ["21:5", "fragments[2].else", undefined],
    ],
  );
  assert.match(bad[0].message, /Rename "else" to "and"\.$/);
  assert.match(bad[1].message, /Rename "and" to "else"\.$/);
  assert.match(bad[2].message, /A loop fragment has one operand/);
  // The wrong key is not read: no operands reach the AST.
  assert.ok(wrong.ast.sequence.fragments.every((f) => f.branches.length === 0));
});

test("the pipeline switch: a sequence file compiles to the sequence scene now that the kind is implemented", async () => {
  const text = await fixture("valid-sequence-full.yaml");
  // DG-92 S4a: IMPLEMENTED_KINDS includes "sequence".
  assert.ok(m.IMPLEMENTED_KINDS.includes("sequence"));
  const after = m.checkText(text, m.ICON_NAMES);
  assert.equal(m.compilesAsSequence(after.ast), true);
  assert.equal(after.view, null);
  assert.equal(after.sequence.activations.length > 0, true);
  assert.equal(after.spec.edges.length, 15);
  assert.deepEqual(after.issues, [], "no kind-not-implemented any more");
  // An architecture file never takes the sequence path.
  const arch = m.checkText('diagram: "1"\nnodes: [{id: a}]\n', m.ICON_NAMES);
  assert.equal(m.compilesAsSequence(arch.ast), false);
  // Taking the kind out of the table is still the whole switch back.
  const at = m.IMPLEMENTED_KINDS.indexOf("sequence");
  m.IMPLEMENTED_KINDS.splice(at, 1);
  try {
    const before = m.checkText(text, m.ICON_NAMES);
    assert.equal(m.compilesAsSequence(before.ast), false);
    assert.equal(before.sequence, undefined);
    assert.ok(before.view, "the architecture view");
    assert.equal(
      before.spec.nodes.some((n) => n.type.startsWith("seq/")),
      false,
    );
    assert.ok(before.issues.some((i) => i.code === "kind-not-implemented"));
  } finally {
    m.IMPLEMENTED_KINDS.splice(at, 0, "sequence");
  }
});
