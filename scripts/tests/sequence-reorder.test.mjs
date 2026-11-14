// DG-92 S4c — reorderParticipants: a text-preserving participant reorder (authored list,
// inferred participants, refusals) and the scene it leaves behind.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { reorderParticipants, reorderEdit } = await load(
  "src/spec/dialect/sequence-edit.ts",
);
const { parseArchYaml } = await load("src/spec/dialect/parse.ts");
const { normalizeArch } = await load("src/spec/dialect/normalize.ts");
const { compileSequence } = await load("src/spec/compile/compile-sequence.ts");

const { planReorder, nudgeOrder, moveAnnouncement } = await load(
  "src/nodes/sequence/reorder-store.ts",
);

const read = (path) => readFile(`${root}/${path}`, "utf8");
const astOf = (text) => {
  const { raw, sourceMap } = parseArchYaml(text);
  return normalizeArch(raw, sourceMap).ast;
};
const idsOf = (text) => astOf(text).sequence.participants.map((p) => p.id);
const strip = (value) =>
  JSON.parse(
    JSON.stringify(value, (key, v) =>
      ["path", "order", "sourcePort", "targetPort", "inferred"].includes(key)
        ? undefined
        : v,
    ),
  );
const byId = (list) => [...list].sort((a, b) => a.id.localeCompare(b.id));

/** The scene of `before` and `after` differ only by participant order (and the ports that
 *  follow from it). */
function assertOnlyOrderDiffers(before, after, order) {
  const a = astOf(before);
  const b = astOf(after);
  assert.deepEqual(idsOf(after), order);
  assert.deepEqual(
    byId(strip(a.sequence.participants)),
    byId(strip(b.sequence.participants)),
  );
  assert.deepEqual(strip(a.sequence.messages), strip(b.sequence.messages));
  assert.deepEqual(strip(a.sequence.fragments), strip(b.sequence.fragments));
  assert.deepEqual(strip(a.sequence.notes), strip(b.sequence.notes));
  const sa = compileSequence(a).spec;
  const sb = compileSequence(b).spec;
  assert.deepEqual(byId(strip(sa.nodes)), byId(strip(sb.nodes)));
  assert.deepEqual(byId(strip(sa.edges)), byId(strip(sb.edges)));
  const orders = sb.nodes
    .filter((n) => n.type === "seq/participant")
    .sort((x, y) => x.data.order - y.data.order)
    .map((n) => n.id);
  assert.deepEqual(orders, order);
}

test("every fixture and starter reorders, and reorders back byte for byte", async () => {
  const files = [
    ...["valid-sequence-full.yaml", "valid-sequence-min.yaml"].map(
      (n) => `src/spec/dialect/__fixtures__/${n}`,
    ),
    ...["blank", "request-response", "https-handshake", "oauth-code"].map(
      (n) => `workspace/starters/sequence/${n}.yaml`,
    ),
  ];
  let reordered = 0;
  for (const file of files) {
    const text = await read(file);
    const ids = idsOf(text);
    for (const id of ids) {
      for (const order of [
        [id, ...ids.filter((x) => x !== id)],
        [...ids.filter((x) => x !== id), id],
        [...ids].reverse(),
      ]) {
        const result = reorderParticipants(text, order);
        assert.ok("text" in result, `${file}: ${result.error}`);
        assertOnlyOrderDiffers(text, result.text, order);
        reordered += 1;
        if (astOf(text).sequence.authoredParticipants) {
          const back = reorderParticipants(result.text, ids);
          assert.ok("text" in back);
          assert.equal(back.text, text, `${file}: round trip is byte exact`);
        }
      }
    }
  }
  assert.ok(reordered > 20);
});

test("an authored list keeps comments, blank lines, style and CRLF", () => {
  const text = [
    'diagram: "2"',
    "kind: sequence",
    "participants: # who talks",
    "  # the caller",
    '  - { id: a, title: "A" }   # trailing a',
    "",
    "  - id: b",
    "    title: B # inline b",
    "    # note about b",
    "  # the callee",
    "  - { id: 'c' }   ",
    "messages:",
    "  - a -> b: hi",
    "  - b -> c: yo",
    "# end",
    "",
  ].join("\r\n");
  const { text: out } = reorderParticipants(text, ["c", "a", "b"]);
  assert.equal(
    out,
    [
      'diagram: "2"',
      "kind: sequence",
      "participants: # who talks",
      "  # the callee",
      "  - { id: 'c' }   ",
      "  # the caller",
      '  - { id: a, title: "A" }   # trailing a',
      "",
      "  - id: b",
      "    title: B # inline b",
      "    # note about b",
      "messages:",
      "  - a -> b: hi",
      "  - b -> c: yo",
      "# end",
      "",
    ].join("\r\n"),
  );
  assert.ok(!/[^\r]\n/.test(out), "no bare LF appears");
});

test("a file without a final newline keeps it that way", () => {
  const head = 'diagram: "2"\nkind: sequence\n';
  const text = `${head}participants:\n  - id: a\n  - id: b\nmessages:\n  - a -> b: x`;
  assert.equal(
    reorderParticipants(text, ["b", "a"]).text,
    `${head}participants:\n  - id: b\n  - id: a\nmessages:\n  - a -> b: x`,
  );
  const tail = `${head}messages:\n  - a -> b: x\nparticipants:\n  - id: a\n  - id: b`;
  assert.equal(
    reorderParticipants(tail, ["b", "a"]).text,
    `${head}messages:\n  - a -> b: x\nparticipants:\n  - id: b\n  - id: a`,
  );
});

test("a flow list swaps item texts and keeps its separators", () => {
  const text = [
    'diagram: "2"',
    "kind: sequence",
    "participants: [ { id: a, title: A },   { id: b }, { id: c, type: actor } ]",
    "messages:",
    "  - a -> b: x",
    "  - b -> c: y",
    "",
  ].join("\n");
  const out = reorderParticipants(text, ["c", "b", "a"]).text;
  assert.ok(
    out.includes(
      "participants: [ { id: c, type: actor },   { id: b }, { id: a, title: A } ]",
    ),
    out,
  );
  const multi = [
    'diagram: "2"',
    "kind: sequence",
    "participants: [",
    "  { id: a }, # first",
    "  { id: b, title: B },",
    "]",
    "messages:",
    "  - a -> b: x",
    "",
  ].join("\n");
  assert.equal(
    reorderParticipants(multi, ["b", "a"]).text,
    multi
      .replace("{ id: a }, # first", "{ id: b, title: B }, # first")
      .replace("  { id: b, title: B },\n]", "  { id: a },\n]"),
  );
});

test("inferred participants get a participants list before messages", () => {
  const text = [
    "# a comment",
    'diagram: "2"',
    "kind: sequence",
    "title: T",
    "# the flow",
    "messages:",
    "  - client -> api: hi",
    "  - api -> db: q",
    "",
  ].join("\n");
  const { text: out } = reorderParticipants(text, ["db", "client", "api"]);
  assert.equal(
    out,
    [
      "# a comment",
      'diagram: "2"',
      "kind: sequence",
      "title: T",
      "participants:",
      "  - id: db",
      "  - id: client",
      "  - id: api",
      "# the flow",
      "messages:",
      "  - client -> api: hi",
      "  - api -> db: q",
      "",
    ].join("\n"),
  );
  assertOnlyOrderDiffers(text, out, ["db", "client", "api"]);
  // The indent of the messages list is matched (here 0), and CRLF kept.
  const flat = 'diagram: "2"\r\nkind: sequence\r\nmessages:\r\n- a -> b: x\r\n';
  assert.equal(
    reorderParticipants(flat, ["b", "a"]).text,
    'diagram: "2"\r\nkind: sequence\r\nparticipants:\r\n- id: b\r\n- id: a\r\nmessages:\r\n- a -> b: x\r\n',
  );
  // The order the file already infers writes nothing.
  assert.equal(reorderParticipants(text, ["client", "api", "db"]).text, text);
  // An id YAML would read as another type is quoted.
  const odd = 'diagram: "2"\nkind: sequence\nmessages:\n  - no -> yes: x\n';
  const r = reorderParticipants(odd, ["yes", "no"]);
  assert.ok("text" in r);
  assert.ok(r.text.includes('id: "yes"') && r.text.includes('id: "no"'));
});

test("refusals leave the text alone and say why", async () => {
  const text = await read("workspace/starters/sequence/request-response.yaml");
  const refused = (t, order) => {
    const r = reorderParticipants(t, order);
    assert.ok("error" in r, JSON.stringify(order));
    return r.error;
  };
  refused(text, ["client", "api", "nope"]);
  refused(text, ["client", "api"]);
  refused(text, ["client", "api", "db", "db"]);
  refused("diagram: [", ["a"]);
  refused('diagram: "1"\nnodes: []\n', []);
  const aliased = [
    'diagram: "2"',
    "kind: sequence",
    "participants:",
    "  - &a { id: a }",
    "  - *a",
    "messages:",
    "  - a -> a: x",
    "",
  ].join("\n");
  refused(aliased, ["a", "a"]);
});

test("reorderEdit can write layout: manual first, as one edit", () => {
  const text =
    'diagram: "2"\nkind: sequence\ntitle: T\nmessages:\n  - a -> b: x\n';
  const out = reorderEdit(["b", "a"], true)(text);
  assert.equal(
    out,
    'diagram: "2"\nkind: sequence\ntitle: T\nlayout: manual\nparticipants:\n  - id: b\n  - id: a\nmessages:\n  - a -> b: x\n',
  );
  assert.equal(reorderEdit(["b", "zzz"], false)(text), null);
});

test("a header drag plans the drop slot, the insertion line and the order", () => {
  const slots = [
    { id: "a", title: "A", center: 100, left: 40, right: 160 },
    { id: "b", title: "B", center: 300, left: 240, right: 360 },
    { id: "c", title: "C", center: 500, left: 440, right: 560 },
  ];
  assert.deepEqual(planReorder(slots, "a", 10).order, ["a", "b", "c"]);
  const over = planReorder(slots, "a", 230);
  assert.deepEqual(over.order, ["b", "a", "c"]);
  assert.equal(over.targetIndex, 1);
  assert.equal(over.boundary, 400);
  assert.deepEqual(planReorder(slots, "a", 1000).order, ["b", "c", "a"]);
  assert.equal(planReorder(slots, "a", 1000).boundary, 574);
  assert.deepEqual(planReorder(slots, "c", -1000).order, ["c", "a", "b"]);
  assert.equal(planReorder(slots, "c", -1000).boundary, 26);
  assert.equal(planReorder(slots, "zzz", 5), null);
  assert.deepEqual(nudgeOrder(slots, "b", 1), ["a", "c", "b"]);
  assert.equal(nudgeOrder(slots, "a", -1), null);
  assert.equal(
    moveAnnouncement(slots, ["a", "c", "b"], "b"),
    "B moved to position 3 of 3, after C.",
  );
  assert.equal(
    moveAnnouncement(slots, ["b", "a", "c"], "b"),
    "B moved to position 1 of 3, before A.",
  );
});
