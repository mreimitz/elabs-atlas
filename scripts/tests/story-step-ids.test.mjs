// DG-137 D2 — story step ids: the optional `id` on `story.steps[]` (dialect, schema, positioned
// diagnostics) and the YAML-preserving writer that gives id-less steps one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { runnerImport } from "vite";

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
const { buildArchSchema, buildArchSchemaV2 } = await load(
  "spec/dialect/schema.ts",
);
const { addStoryStepIds, storyStepIdsOf } = await load(
  "spec/dialect/story-step-ids.ts",
);
const check = (text) => api.checkText(text, api.ICON_NAMES);
const errors = (result) => result.issues.filter((i) => i.severity === "error");
const STEP_ID = /^st-[a-z0-9]{3,8}$/;

/** A deterministic `randomId`: hands out `values` in order, then a counter. */
const sequence = (...values) => {
  let n = 0;
  return (length) => {
    const value = values[n] ?? String(n).padStart(length, "0");
    n += 1;
    return value.slice(0, length).padEnd(length, "0");
  };
};

/**
 * `after` without the lines it has beyond `before`, each of which must be an `id: st-…` line
 * (line endings kept). Equal to `before` exactly when the writer only added id lines.
 */
const withoutIdLines = (after, before) => {
  const was = before.split(/(?<=\n)/);
  const kept = [];
  for (const line of after.split(/(?<=\n)/)) {
    if (line === was[kept.length]) kept.push(line);
    else assert.match(line, /^ *id: st-[a-z0-9]{3,8}\r?\n$/, "an added line");
  }
  return kept.join("");
};

const DIAGRAM = `diagram: "1"
title: Orders # the title
nodes:
  - { id: a }
  - { id: b }
flows:
  - a -> b
story:
  steps:
    # the first step
    - title: Capture
      targets: [a]

    - title: "Deliver"   # quoted, with a comment
      targets: ["a -> b"]
      text: |
        Two lines
        of narration.
      callouts:
        - at: b
          text: Here
`;

test("a valid step id is read into the AST; a story without ids stays valid and keeps its AST shape", () => {
  const plain = check(DIAGRAM);
  assert.deepEqual(errors(plain), []);
  assert.ok(plain.ast.story.steps.every((s) => !Object.hasOwn(s, "id")));

  const text = DIAGRAM.replace(
    "    - title: Capture\n",
    "    - title: Capture\n      id: st-2m1\n",
  );
  const result = check(text);
  assert.deepEqual(errors(result), []);
  assert.deepEqual(
    result.issues.filter((i) => i.path.startsWith("story.")),
    [],
    "no unknown-prop warning for id",
  );
  assert.equal(result.ast.story.steps[0].id, "st-2m1");
  assert.ok(!Object.hasOwn(result.ast.story.steps[1], "id"));
  assert.equal(result.view.story.steps.length, 2, "the story still plays");
});

test("a malformed step id is a positioned bad-id error", () => {
  for (const bad of ["step-1", "st-ab", "st-ABC", "st-abcdefghi", "st_abc"]) {
    const text = DIAGRAM.replace(
      "    - title: Capture\n",
      `    - title: Capture\n      id: ${bad}\n`,
    );
    const found = errors(check(text));
    assert.deepEqual(
      found.map((i) => [i.code, i.path]),
      [["bad-id", "story.steps[0].id"]],
      bad,
    );
    assert.equal(found[0].range.start.line, 12, bad);
    assert.equal(found[0].range.start.col, 11, bad);
  }
});

test("a duplicate step id is a positioned duplicate-id error on the second use", () => {
  const text = DIAGRAM.replace(
    "    - title: Capture\n",
    "    - title: Capture\n      id: st-abc\n",
  ).replace(
    '    - title: "Deliver"   # quoted, with a comment\n',
    '    - title: "Deliver"   # quoted, with a comment\n      id: st-abc\n',
  );
  const found = errors(check(text));
  assert.deepEqual(
    found.map((i) => [i.code, i.path]),
    [["duplicate-id", "story.steps[1].id"]],
  );
  assert.equal(found[0].range.start.line, 16);
  assert.match(found[0].message, /"st-abc" is used twice/);
});

test("the v1 and v2 schemas accept a step id of the grammar and reject any other", () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const v1 = ajv.compile(buildArchSchema());
  const v2 = ajv.compile(buildArchSchemaV2());
  const doc = (version, id) => ({
    diagram: version,
    nodes: [{ id: "a" }],
    story: { steps: [{ title: "One", id, targets: ["a"] }] },
  });
  for (const validate of [v1, v2]) {
    assert.equal(validate(doc("1", "st-2m1")), true);
    assert.equal(validate(doc("1", "st-12345678")), true);
    assert.equal(validate(doc("1", "st-2M1")), false);
    assert.equal(validate(doc("1", "s-2m1")), false);
  }
  assert.equal(v2(doc("2", "st-2m1")), true);
  assert.equal(v2(doc("2", "st-2")), false);
});

test("the writer adds only id lines, after each title, keeping comments and every other byte", () => {
  const { text, added } = addStoryStepIds(DIAGRAM, {
    randomId: sequence("abc", "x7q"),
  });
  assert.equal(added, 2);
  assert.equal(withoutIdLines(text, DIAGRAM), DIAGRAM);
  assert.ok(
    text.includes(
      "    - title: Capture\n      id: st-abc\n      targets: [a]\n",
    ),
  );
  assert.ok(
    text.includes(
      '    - title: "Deliver"   # quoted, with a comment\n      id: st-x7q\n',
    ),
  );
  const result = check(text);
  assert.deepEqual(errors(result), []);
  assert.deepEqual(
    result.ast.story.steps.map((s) => s.id),
    ["st-abc", "st-x7q"],
  );
  assert.deepEqual(storyStepIdsOf(text), {
    ids: ["st-abc", "st-x7q"],
    idless: 0,
  });
});

test("the writer keeps CRLF line endings", () => {
  const crlf = DIAGRAM.replaceAll("\n", "\r\n");
  const { text, added } = addStoryStepIds(crlf, {
    randomId: sequence("abc", "def"),
  });
  assert.equal(added, 2);
  assert.equal(withoutIdLines(text, crlf), crlf);
  assert.ok(!/[^\r]\n/.test(text), "no bare LF");
  assert.ok(text.includes("    - title: Capture\r\n      id: st-abc\r\n"));
});

test("a new id is never a reserved one; a reused id may be", () => {
  // The random source draws the reserved ids first: they are skipped, never given out.
  const { text, added } = addStoryStepIds(DIAGRAM, {
    randomId: sequence("abc", "abcd", "abcde", "x7q"),
    reserved: ["st-abc", "st-abcd"],
  });
  assert.equal(added, 2);
  assert.deepEqual(storyStepIdsOf(text).ids, ["st-abcde", "st-x7q"]);
  // reuseId may still give a reserved id back to its own step.
  const reused = addStoryStepIds(DIAGRAM, {
    randomId: sequence("abc", "abcd"),
    reuseId: (_step, index) => (index === 1 ? "st-abc" : undefined),
    reserved: ["st-abc"],
  });
  assert.deepEqual(storyStepIdsOf(reused.text).ids, ["st-abcd", "st-abc"]);
});

test("a second run adds nothing (idempotent) and returns the same text", () => {
  const once = addStoryStepIds(DIAGRAM);
  assert.equal(once.added, 2);
  for (const id of storyStepIdsOf(once.text).ids) assert.match(id, STEP_ID);
  const twice = addStoryStepIds(once.text);
  assert.deepEqual(twice, { text: once.text, added: 0 });
});

test("existing ids stay; new ids are unique and grow past a collision", () => {
  const text = `diagram: "1"
nodes: [{ id: a }]
story:
  steps:
    - title: One
      id: st-abc
      targets: [a]
    - title: Two
      targets: [a]
    - title: Three
      id: st-bad_id
      targets: [a]
    - title: Four
      targets: [a]
`;
  // "abc" is taken, so step Two grows to four characters; step Four meets "abc" and "abcd"
  // taken and grows to five.
  const out = addStoryStepIds(text, {
    randomId: sequence("abc", "abcd", "abc", "abcd", "abcde"),
  });
  assert.equal(out.added, 2);
  assert.equal(withoutIdLines(out.text, text), text);
  assert.deepEqual(storyStepIdsOf(out.text), {
    ids: ["st-abc", "st-abcd", "st-bad_id", "st-abcde"],
    idless: 0,
  });
  assert.ok(
    out.text.includes("      id: st-bad_id\n"),
    "a malformed id is the author's",
  );
  assert.deepEqual(storyStepIdsOf(text), {
    ids: ["st-abc", "st-bad_id"],
    idless: 2,
  });
  assert.throws(
    () => addStoryStepIds(text, { randomId: () => "abc" }),
    /unique story step id/,
    "a generator that only repeats a taken id fails loudly",
  );
});

test("flow-style steps get the id inside their braces; nothing else moves", () => {
  const text = `diagram: "1"
nodes: [{ id: a }]
story:
  steps:
    - { title: One, targets: [a] } # one
    - {title: Two, targets: [a], id: st-two}
    - {}
story2: keep
`;
  const out = addStoryStepIds(text, { randomId: sequence("one", "zzz") });
  assert.equal(out.added, 2);
  assert.equal(
    out.text,
    text
      .replace("targets: [a] } # one", "targets: [a], id: st-one } # one")
      .replace("    - {}\n", "    - { id: st-zzz }\n"),
  );
  const fully = `diagram: "1"\nnodes: [{ id: a }]\nstory: { steps: [{ title: One, targets: [a] }] }\n`;
  const flat = addStoryStepIds(fully, { randomId: sequence("q1w") });
  assert.equal(
    flat.text,
    fully.replace("targets: [a] }", "targets: [a], id: st-q1w }"),
  );
  assert.deepEqual(errors(check(flat.text)), []);
});

test("invalid YAML, a diagram without a story and a fully identified story come back unchanged", () => {
  const cases = [
    'diagram: "1"\nstory:\n  steps:\n    - title: [unclosed\n',
    'diagram: "1"\nnodes: [{ id: a }]\n',
    'diagram: "1"\nstory: { steps: [] }\n',
    'diagram: "1"\nstory:\n  steps: none\n',
    'diagram: "1"\nnodes: [{ id: a }]\nstory:\n  steps:\n    - title: One\n      id: st-one\n      targets: [a]\n',
    "",
    "just text",
  ];
  for (const text of cases) {
    assert.deepEqual(addStoryStepIds(text), { text, added: 0 }, text);
  }
  assert.deepEqual(storyStepIdsOf(cases[0]), { ids: [], idless: 0 });
  assert.deepEqual(storyStepIdsOf(cases[1]), { ids: [], idless: 0 });
});

test("an aliased or anchored step is left without an id; the others still get one", () => {
  const text = `diagram: "1"
nodes: [{ id: a }]
story:
  steps:
    - &first
      title: One
      targets: [a]
    - *first
    - title: Two
      targets: [a]
`;
  const out = addStoryStepIds(text, { randomId: sequence("two") });
  assert.equal(out.added, 1);
  assert.equal(withoutIdLines(out.text, text), text);
  assert.ok(out.text.includes("    - title: Two\n      id: st-two\n"));
  // The two shared steps are not counted: no save would give them an id.
  assert.deepEqual(storyStepIdsOf(text), { ids: [], idless: 1 });
  assert.deepEqual(storyStepIdsOf(out.text), { ids: ["st-two"], idless: 0 });
});

test("a step without a title gets its id after its last key", () => {
  const text = `diagram: "1"\nnodes: [{ id: a }]\nstory:\n  steps:\n    - targets: [a]\n      duration: 4\n`;
  const out = addStoryStepIds(text, { randomId: sequence("n0t") });
  assert.equal(out.added, 1);
  assert.equal(
    out.text,
    text.replace("duration: 4\n", "duration: 4\n      id: st-n0t\n"),
  );
});

/** `addStoryStepIds` with ids from `values`, checked to add only id lines. */
const fill = (text, ...values) => {
  const out = addStoryStepIds(text, { randomId: sequence(...values) });
  assert.equal(withoutIdLines(out.text, text), text);
  return out;
};
const HEAD = 'diagram: "1"\nnodes: [{ id: a }]\nstory:\n  steps:\n';

test("a block-scalar title (| and >-) gets the id after its last line; the title reads the same", () => {
  const text = `${HEAD}    - title: |
        Line one
        Line two

      targets: [a]
    - title: >-
        Folded
        title
      text: Narration
      targets: [a]
`;
  const out = fill(text, "aaa", "bbb");
  assert.equal(out.added, 2);
  assert.ok(out.text.includes("        Line two\n      id: st-aaa\n\n"));
  assert.ok(out.text.includes("        title\n      id: st-bbb\n      text:"));
  const before = check(text).ast.story.steps;
  const after = check(out.text).ast.story.steps;
  assert.deepEqual(errors(check(out.text)), []);
  assert.deepEqual(
    after.map((s) => s.title),
    before.map((s) => s.title),
  );
  assert.deepEqual(
    after.map((s) => s.title),
    ["Line one\nLine two\n", "Folded title"],
  );
  assert.deepEqual(storyStepIdsOf(out.text).idless, 0);
});

test("a keep-chomping (|+) title is left without an id and not counted; other steps still get one", () => {
  const keep = `${HEAD}    - title: |+
        Kept

      targets: [a]
`;
  assert.deepEqual(addStoryStepIds(keep), { text: keep, added: 0 });
  assert.deepEqual(storyStepIdsOf(keep), { ids: [], idless: 0 });
  const mixed = `${keep}    - title: Plain\n      targets: [a]\n`;
  const out = fill(mixed, "ccc");
  assert.equal(out.added, 1);
  assert.ok(out.text.includes("    - title: Plain\n      id: st-ccc\n"));
  assert.equal(check(out.text).ast.story.steps[0].title, "Kept\n\n");
  assert.deepEqual(storyStepIdsOf(mixed), { ids: [], idless: 1 });
});

test("comments between and inside step items stay where they are", () => {
  const text = `${HEAD}    # before the first step
    - title: One # trailing
      # inside, before targets
      targets: [a]
    # between steps

    # another
    - # an empty first line
      title: Two
      targets: [a] # end
# a top-level comment at the end
`;
  const out = fill(text, "c01", "c02");
  assert.equal(out.added, 2);
  assert.ok(
    out.text.includes(
      "    - title: One # trailing\n      id: st-c01\n      # inside, before targets\n",
    ),
  );
  assert.ok(out.text.includes("      title: Two\n      id: st-c02\n"));
  assert.deepEqual(errors(check(out.text)), []);
});

test("a UTF-8 byte order mark at the start stays", () => {
  const text = `\uFEFF${HEAD}    - title: One\n      targets: [a]\n`;
  const out = fill(text, "bom");
  assert.equal(out.added, 1);
  assert.ok(out.text.startsWith("\uFEFFdiagram:"));
  assert.ok(out.text.includes("    - title: One\n      id: st-bom\n"));
  assert.deepEqual(storyStepIdsOf(out.text), { ids: ["st-bom"], idless: 0 });
});

test("a flow-mapping step over several lines gets the id after its last value", () => {
  const text = `${HEAD}    - {
        title: One,
        targets: [a]
      }
`;
  const out = addStoryStepIds(text, { randomId: sequence("m1l") });
  assert.equal(out.added, 1);
  assert.equal(
    out.text,
    text.replace("targets: [a]\n", "targets: [a], id: st-m1l\n"),
  );
  assert.deepEqual(errors(check(out.text)), []);
});

test("a stream of two YAML documents does not parse as a diagram and comes back unchanged", () => {
  const text = `${HEAD}    - title: One\n      targets: [a]\n---\n${HEAD}    - title: Two\n      targets: [a]\n`;
  assert.deepEqual(addStoryStepIds(text), { text, added: 0 });
  assert.deepEqual(storyStepIdsOf(text), { ids: [], idless: 0 });
  assert.ok(check(text).issues.some((i) => i.severity === "error"));
});
