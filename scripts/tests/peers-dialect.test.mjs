// DG-120 C — the dialect keys of peers and stages: zone `peers` (equal | compare | free), zone
// `stages` (names or a count, only with `peers: compare`) and node `stage` (a 1-based column or
// a stage name, only on a node of a zone compared by its parent). Checks validation messages,
// compiled data (read by `zonePeers`, `zoneStages`, `nodeStage`), the generated schema, the
// Layout guide and the published viewer's key lists.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagram } = await load("server-surface.ts");
const { layoutGuide } = await load("spec/dialect/layout-guide.ts");
const { nodeStage, zonePeers, zoneStages } = await load(
  "layout/semantic-layout.ts",
);

/** A compare group `group` of two paths; `extra` lines go under `group`, `a2`/`b2` lines on those nodes. */
const doc = ({ group = "    peers: compare\n", a2 = "", b2 = "" } = {}) =>
  `diagram: "1"
title: Peers
direction: LR
zones:
  - id: group
    title: Group
    owner: customer
    arrangement: parallel
${group}    children:
      - id: a
        title: A
        arrangement: sequence
        children:
          - { id: a1, title: A1 }
          - id: a2
            title: A2
${a2}      - id: b
        title: B
        arrangement: sequence
        children:
          - { id: b1, title: B1 }
          - id: b2
            title: B2
${b2}flows:
  - a1 -> a2
  - b1 -> b2
`;
const issuesOf = (text) =>
  checkDiagram(text).issues.map((i) => ({
    code: i.code,
    path: i.path,
    severity: i.severity,
    message: i.message,
    ...(i.suggestion && { suggestion: i.suggestion }),
  }));
const errorsAt = (text, path) =>
  issuesOf(text).filter((i) => i.path === path && i.severity === "error");

test("peers, stages and stage validate and compile into the data the engine reads", () => {
  const text = doc({
    group: "    peers: compare\n    stages: [ask, answer, review]\n",
    a2: "            stage: review\n",
    b2: "            stage: 2\n",
  });
  const result = checkDiagram(text);
  assert.deepEqual(issuesOf(text), []);
  assert.equal(result.ok, true);
  const byId = new Map(result.spec.nodes.map((n) => [n.id, n]));
  const group = byId.get("group").data;
  assert.equal(group.peers, "compare");
  assert.deepEqual(group.stages, ["ask", "answer", "review"]);
  assert.equal(zonePeers(group), "compare");
  assert.deepEqual(zoneStages(group), {
    names: ["ask", "answer", "review"],
    count: 3,
  });
  assert.equal(byId.get("a2").data.stage, "review");
  assert.equal(byId.get("b2").data.stage, 2);
  assert.equal(nodeStage(byId.get("a2").data, group.stages), 2);
  assert.equal(nodeStage(byId.get("b2").data, group.stages), 1);
  // Unwritten keys stay out of the compiled data.
  assert.equal("stage" in byId.get("a1").data, false);
  assert.equal("peers" in byId.get("a").data, false);
  assert.equal("stages" in byId.get("a").data, false);
});

test("every peers value is accepted; a count of stages too", () => {
  for (const peers of ["equal", "compare", "free"])
    assert.deepEqual(issuesOf(doc({ group: `    peers: ${peers}\n` })), []);
  const counted = doc({
    group: "    peers: compare\n    stages: 4\n",
    a2: "            stage: 4\n",
  });
  assert.deepEqual(issuesOf(counted), []);
  const data = checkDiagram(counted).spec.nodes.find(
    (n) => n.id === "group",
  ).data;
  assert.equal(data.stages, 4);
});

test("shape errors: an unknown peers value, an empty or zero stages, a zero or fractional stage", () => {
  assert.equal(
    errorsAt(doc({ group: "    peers: same\n" }), "zones[0].peers").length,
    1,
  );
  const stagesErrors = {
    "[]": '"stages" lists no stage; write at least one stage name, or a count (a whole number from 1 to 50).',
    0: '"stages: 0" is not a stage count; write a whole number from 1 to 50, or a list of stage names.',
    1.5: '"stages: 1.5" is not a stage count; write a whole number from 1 to 50, or a list of stage names.',
    "[ask, 2]":
      '"stages" is a list of stage names: every entry must be non-empty text (quote a number, e.g. "2").',
  };
  for (const [stages, message] of Object.entries(stagesErrors))
    assert.deepEqual(
      errorsAt(
        doc({ group: `    peers: compare\n    stages: ${stages}\n` }),
        "zones[0].stages",
      ).map((i) => i.message),
      [message],
      stages,
    );
  const stageErrors = {
    0: '"stage: 0" is not a stage column; write a whole number from 1 to 50, or a stage name.',
    1.5: '"stage: 1.5" is not a stage column; write a whole number from 1 to 50, or a stage name.',
    '""': '"stage" is empty; write a column number from 1, or a stage name.',
  };
  for (const [stage, message] of Object.entries(stageErrors))
    assert.deepEqual(
      errorsAt(
        doc({ a2: `            stage: ${stage}\n` }),
        "zones[0].children[0].children[1].stage",
      ).map((i) => i.message),
      [message],
      stage,
    );
});

test("stages needs peers compare on the same zone; names are unique", () => {
  const [missing] = errorsAt(
    doc({ group: "    peers: equal\n    stages: [ask, answer]\n" }),
    "zones[0].stages",
  );
  assert.equal(missing.code, "invalid-layout");
  assert.equal(
    missing.message,
    '"stages" names the shared columns of a compare group; it needs "peers: compare" on "group".',
  );
  const [twice] = errorsAt(
    doc({ group: "    peers: compare\n    stages: [ask, ask]\n" }),
    "zones[0].stages",
  );
  assert.equal(
    twice.message,
    'The stage "ask" is listed twice in "group"; stage names must be unique.',
  );
});

test("stage needs a compare group around its zone", () => {
  const at = "zones[0].children[0].children[1].stage";
  const [noCompare] = errorsAt(
    doc({ group: "    peers: equal\n", a2: "            stage: 1\n" }),
    at,
  );
  assert.equal(noCompare.code, "invalid-layout");
  assert.match(
    noCompare.message,
    /^"stage" places "a2" in a shared column of a compare group, but "group", the zone around its zone "a", has no "peers: compare"/,
  );
  // On a direct child of the compare zone itself: its zone has no compare parent.
  const direct = `diagram: "1"
title: Direct
zones:
  - id: group
    title: Group
    owner: customer
    peers: compare
    children:
      - { id: n, title: N, stage: 1 }
nodes:
  - { id: loose, title: Loose, stage: 1 }
`;
  const [top] = errorsAt(direct, "zones[0].children[0].stage");
  assert.match(top.message, /its zone "group" is not inside another zone/);
  const [outside] = errorsAt(direct, "nodes[0].stage");
  assert.match(outside.message, /"loose" is not in a zone/);
});

test("stage names a listed stage or a column within the count", () => {
  const at = "zones[0].children[0].children[1].stage";
  const [unknown] = errorsAt(
    doc({
      group: "    peers: compare\n    stages: [ask, answer, review]\n",
      a2: "            stage: reveiw\n",
    }),
    at,
  );
  assert.equal(
    unknown.message,
    '"group" has no stage "reveiw"; its stages are "ask", "answer", "review". Did you mean "review"?',
  );
  assert.equal(unknown.suggestion, "review");
  const [unnamed] = errorsAt(
    doc({
      group: "    peers: compare\n    stages: 3\n",
      a2: "            stage: review\n",
    }),
    at,
  );
  assert.match(
    unnamed.message,
    /"stage: review" is a stage name, but "group" lists no stage names/,
  );
  const [beyond] = errorsAt(
    doc({
      group: "    peers: compare\n    stages: [ask, answer]\n",
      a2: "            stage: 3\n",
    }),
    at,
  );
  assert.equal(
    beyond.message,
    '"stage: 3" is beyond the 2 stages of "group"; use 1 to 2 or a stage name.',
  );
  // With no stages written any column number is accepted (the columns are inferred).
  assert.deepEqual(issuesOf(doc({ a2: "            stage: 7\n" })), []);
});

test("the generated schemas carry the three keys", () => {
  for (const file of [
    "schema/arch-diagram.v1.schema.json",
    "schema/arch-diagram.v2.schema.json",
  ]) {
    const text = readFileSync(join(root, file), "utf8");
    for (const key of ['"peers"', '"stages"', '"stage"'])
      assert.ok(text.includes(key), `${file} ${key}`);
    assert.ok(text.includes('"compare"'), file);
  }
});

test("the Layout guide lists peers, stages and stage, and the comparable-paths recipe uses them", () => {
  const guide = layoutGuide("architecture");
  const keys = new Map(guide.keys.map((k) => [`${k.element}.${k.key}`, k]));
  assert.deepEqual(keys.get("zone.peers").values, ["equal", "compare", "free"]);
  assert.match(keys.get("zone.stages").description, /peers: compare/);
  assert.match(keys.get("node.stage").description, /number from 1/);
  const recipe = guide.recipes.find((r) => r.title === "Two comparable paths");
  assert.match(recipe.yaml, /peers: compare/);
  assert.doesNotMatch(recipe.when, /Does not yet/);
});

test("the published viewer keeps peers, stages and stage", () => {
  const source = readFileSync(join(root, "src/viewer/manifest.ts"), "utf8");
  const keys = (name) =>
    new RegExp(`const ${name} =\\s*"([^"]+)"`).exec(source)[1].split(" ");
  assert.ok(keys("ZONE_KEYS").includes("peers"));
  assert.ok(keys("ZONE_KEYS").includes("stages"));
  assert.ok(keys("NODE_KEYS").includes("stage"));
});
