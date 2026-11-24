// RS-32 operations contract §2: duplicateBlock, setBuild, setBuildOrder, setTransition and
// linkElement (src/spec/story-ops/slide-element-ops.ts) replayed through their table against the
// fixtures of tests/fixtures/stories-rework/operations/ (byte for byte, previews, repeat,
// refusals). The compiler's new diagnostics are checked by the lead's replay test after merge.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const server = await ssrTestServer(root);
after(() => server.close());
const { SLIDE_ELEMENT_OPERATIONS, SLIDE_ELEMENT_OPERATION_NAMES } =
  await server.ssrLoadModule(`${root}src/spec/story-ops/slide-element-ops.ts`);

const DIR = "tests/fixtures/stories-rework/operations/";
const NAMES = [
  "duplicate-block",
  "build-set",
  "build-order",
  "transition-slide",
  "transition-scene",
  "transition-connection",
  "transition-story",
  "link-scene",
  "link-website",
  // DG-371: autoplay durations.
  "duration-slide",
  "duration-scene",
  "duration-story",
];
const REFUSALS = [
  "build-bad-step",
  "build-order-has-only",
  "build-unknown-element",
  "link-unknown-scene",
  "link-unsafe-address",
  "transition-unknown-target",
  "duration-out-of-range",
  "duration-not-whole",
  "duration-unknown-scene",
];
const load = async (path) => ({
  name: path,
  ...JSON.parse(await read(path)),
});
const fixtures = await Promise.all(NAMES.map((n) => load(`${DIR}${n}.json`)));
const refusals = await Promise.all(
  REFUSALS.map((n) => load(`${DIR}refusals/${n}.json`)),
);

function run(text, operation) {
  const { op, ...args } = operation;
  return SLIDE_ELEMENT_OPERATIONS[op](text, args);
}
function runAll(text, operations) {
  let current = text;
  const previews = [];
  for (const [index, operation] of operations.entries()) {
    const result = run(current, operation);
    if (!result.ok) return { ...result, index };
    previews.push(result.preview);
    current = result.text;
  }
  return { ok: true, text: current, previews };
}

test("the table holds the six element operations, frozen", () => {
  // DG-371 adds setDuration.
  assert.deepEqual([...SLIDE_ELEMENT_OPERATION_NAMES].sort(), [
    "duplicateBlock",
    "linkElement",
    "setBuild",
    "setBuildOrder",
    "setDuration",
    "setTransition",
  ]);
  assert.ok(Object.isFrozen(SLIDE_ELEMENT_OPERATIONS));
});

test("every fixture replays to its after source, byte for byte, with its previews", async () => {
  for (const fixture of fixtures) {
    const before = await read(fixture.before);
    const result = runAll(before, fixture.operations);
    assert.equal(result.ok, true, `${fixture.name}: ${result.message}`);
    assert.equal(result.text, await read(fixture.after), fixture.name);
    assert.deepEqual(result.previews, fixture.previews, fixture.name);
  }
});

test("applying a fixture's last operation again is a no-op or its named refusal", async () => {
  for (const fixture of fixtures) {
    const after = await read(fixture.after);
    const again = run(after, fixture.operations.at(-1));
    if (fixture.repeat === "no-op") {
      assert.equal(again.ok, true, fixture.name);
      assert.equal(again.text, after, fixture.name);
      assert.equal(again.changed, null, fixture.name);
    } else {
      assert.equal(again.ok, false, fixture.name);
      assert.equal(again.reason, fixture.repeat, fixture.name);
    }
  }
});

test("every refusal fixture stops at its index, by reason, and writes nothing", async () => {
  for (const fixture of refusals) {
    const before = await read(fixture.before);
    const result = runAll(before, fixture.operations);
    assert.equal(result.ok, false, fixture.name);
    assert.equal(result.reason, fixture.reason, fixture.name);
    assert.equal(result.index, fixture.index, fixture.name);
    assert.equal(result.text, undefined, fixture.name);
    for (const part of fixture.messageIncludes)
      assert.ok(
        result.message.includes(part),
        `${fixture.name}: ${result.message}`,
      );
  }
});

const BASE = "tests/fixtures/stories-rework/base.md";
const PRIMITIVES =
  "tests/fixtures/stories-rework/identity/ids-primitives.after.md";

test("duplicateBlock gives the copy and every id inside it new ids, the same ones on every run", async () => {
  const before = await read(PRIMITIVES);
  const op = {
    op: "duplicateBlock",
    slideId: "s-overview",
    blockId: "b-engine",
  };
  const one = run(before, op);
  const two = run(before, op);
  assert.equal(one.ok, true, one.message);
  assert.equal(one.text, two.text);
  const slide = parsePresentation(one.text).slides.find(
    (s) => s.attributes.id === "s-overview",
  );
  const ids = [];
  const walk = (nodes) => {
    for (const n of nodes)
      if (n.type === "directive") {
        if (n.id) ids.push(n.id);
        walk(n.children);
      }
  };
  for (const region of slide.regions) walk(region.nodes);
  assert.equal(ids.length, 6);
  assert.equal(new Set(ids).size, 6, ids.join());
  assert.ok(ids.filter((id) => id.startsWith("b-")).length === 3);
  assert.ok(ids.filter((id) => id.startsWith("p-")).length === 3);
  assert.match(
    one.preview,
    /^Slide s-overview: box b-engine duplicated as b-[a-z0-9]{3,8}\.$/,
  );
});

test("duplicateBlock takes ids for the inside from the caller and refuses a taken or unknown one", async () => {
  const before = await read(PRIMITIVES);
  const ok = run(before, {
    op: "duplicateBlock",
    slideId: "s-overview",
    blockId: "b-engine",
    id: "b-copy",
    ids: { "p-aab": "p-copy" },
  });
  assert.equal(ok.ok, true, ok.message);
  assert.ok(ok.text.includes("{#p-copy "));
  const taken = run(before, {
    op: "duplicateBlock",
    slideId: "s-overview",
    blockId: "b-engine",
    ids: { "p-aab": "p-aaa" },
  });
  assert.equal(taken.reason, "duplicate-id");
  const unknown = run(before, {
    op: "duplicateBlock",
    slideId: "s-overview",
    blockId: "b-nope",
  });
  assert.equal(unknown.reason, "unknown-id");
});

test("a copied box stays inside its region", async () => {
  const before = (await read(BASE)).replace(
    "#b-engine x=36 y=10 w=28 h=40",
    "#b-engine x=80 y=70 w=20 h=30",
  );
  const result = run(before, {
    op: "duplicateBlock",
    slideId: "s-overview",
    blockId: "b-engine",
    id: "b-two",
  });
  assert.equal(result.ok, true, result.message);
  assert.ok(result.text.includes(":::box{#b-two x=80 y=70 w=20 h=30}"));
});

test("setBuild removes a key with null, keeps the others and refuses a delay out of range", async () => {
  const before = await read(
    "tests/fixtures/stories-rework/operations/build-set.after.md",
  );
  const result = run(before, {
    op: "setBuild",
    slideId: "s-value",
    elementId: "p-aae",
    set: { animate: null },
  });
  assert.equal(result.ok, true, result.message);
  assert.ok(
    result.text.includes(
      "tone=neutral reveal=1- speed=fast delay=2 easing=enter}",
    ),
  );
  assert.equal(result.preview, "Slide s-value: element p-aae animate removed.");
  const late = run(before, {
    op: "setBuild",
    slideId: "s-value",
    elementId: "p-aae",
    set: { delay: 31 },
  });
  assert.equal(late.reason, "invalid-value");
});

test("setBuildOrder drops the open reveal of an element it leaves out", async () => {
  const before = (await read(BASE)).replace(
    "#b-sources x=4 y=10 w=28 h=40",
    "#b-sources x=4 y=10 w=28 h=40 reveal=3-",
  );
  const result = run(before, {
    op: "setBuildOrder",
    slideId: "s-overview",
    order: [["b-engine"]],
  });
  assert.equal(result.ok, true, result.message);
  assert.ok(result.text.includes(":::box{#b-sources x=4 y=10 w=28 h=40}"));
  assert.ok(result.text.includes("h=40 reveal=1-}"));
  assert.equal(result.preview, "Slide s-overview: build order set, 1 step.");
});

test("setTransition removes a transition from each kind of target; linkElement removes a link", async () => {
  for (const [name, target] of [
    ["transition-slide", { scene: "s-value" }],
    ["transition-scene", { scene: "sc-arch" }],
    ["transition-connection", { connection: "cn-query" }],
    ["transition-story", "story"],
  ]) {
    const after = await read(`${DIR}${name}.after.md`);
    const back = run(after, { op: "setTransition", target, transition: null });
    assert.equal(back.ok, true, `${name}: ${back.message}`);
    assert.equal(back.text, await read(BASE), name);
  }
  const linked = await read(`${DIR}link-scene.after.md`);
  const back = run(linked, {
    op: "linkElement",
    slideId: "s-overview",
    elementId: "b-engine",
    target: null,
  });
  assert.equal(back.text, await read(BASE));
});

test("setDuration removes a duration from each kind of target with null", async () => {
  for (const [name, target] of [
    ["duration-slide", { scene: "s-overview" }],
    ["duration-scene", { scene: "sc-arch" }],
    ["duration-story", "story"],
  ]) {
    const after = await read(`${DIR}${name}.after.md`);
    const back = run(after, { op: "setDuration", target, seconds: null });
    assert.equal(back.ok, true, `${name}: ${back.message}`);
    assert.equal(back.text, await read(BASE), name);
  }
});
