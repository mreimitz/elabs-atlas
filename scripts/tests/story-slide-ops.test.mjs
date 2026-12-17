// DG-227 operations milestone (RS-18 MCP contract §2.4 and §5 item 2): the slide operations of
// src/spec/story-ops/slide-ops.ts. Every operation has a fixture (source before, operations,
// source after byte for byte, previews, new story diagnostics), every operation family a refusal
// fixture, and the operations replay through the dispatch module the MCP `operations` path uses,
// so the operation path writes the same text a client would send on the text path.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { storyIdsOf } from "../../server/managed/story-ids.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  readTestFixture,
  testFixtureEntries,
} from "./helpers/dialect-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const server = await ssrTestServer(root);
after(() => server.close());
const { SLIDE_OPERATIONS, SLIDE_OPERATION_NAMES, freshId } =
  await server.ssrLoadModule(`${root}src/spec/story-ops/slide-ops.ts`);
const { DISPATCHED_OPERATIONS, dispatchStoryOperations } =
  await server.ssrLoadModule(`${root}src/spec/story-ops/dispatch.ts`);
const { applyStoryOperation } = await server.ssrLoadModule(
  `${root}src/spec/story-ops/story-ops.ts`,
);

const DIR = "tests/fixtures/story-ops/slide-ops/";
const slidesOnly = await read("tests/fixtures/stories/slides-only.md");
const mixed = await read("tests/fixtures/stories/minimal-mixed.md");
const boxes = await read("tests/fixtures/story-player/box-slide.md");

/** The base cases of `dir` and the active pack's (pack/<id>/checks/fixtures/story-ops/...). */
async function fixturesIn(dir) {
  return Promise.all(
    testFixtureEntries(dir)
      .filter(({ name }) => name.endsWith(".json"))
      .map(async ({ name, file }) => ({
        name: `${dir}${name}`,
        ...JSON.parse(await readFile(file, "utf8")),
      })),
  );
}
const fixtures = await fixturesIn(DIR);
const refusals = await fixturesIn(`${DIR}refusals/`);

/** One slide operation straight from the table, without the dispatch. */
function run(text, operation) {
  const { op, ...args } = operation;
  return SLIDE_OPERATIONS[op](text, args);
}
function runAll(text, operations) {
  let current = text;
  for (const operation of operations) {
    const result = run(current, operation);
    if (!result.ok) return result;
    current = result.text;
  }
  return { ok: true, text: current };
}

const key = (d) => `${d.code}|${d.slide}|${d.element}|${d.message}`;
const storyDiagnostics = (text) =>
  compilePresentation(text, contract, undefined, {
    purpose: "save",
  }).diagnostics.filter((d) => d.stage === "story" || d.code === "L-001");
function newCodes(before, after) {
  const old = new Set(storyDiagnostics(before).map(key));
  return storyDiagnostics(after)
    .filter((d) => !old.has(key(d)))
    .map((d) => d.code);
}
const idsOf = (text) =>
  parsePresentation(text).slides.map((slide) => slide.attributes.id);

const NAMES = [
  "insertSlide",
  "deleteSlide",
  "moveSlide",
  "setSlideHeader",
  "setSlideNotes",
  "setSlot",
  "appendSlot",
  "setBox",
  "insertBox",
  "deleteBox",
  "setEmbed",
  "replaceEmbed",
  "setFrontmatter",
];

test("the slide table holds the thirteen §2.4 operations, frozen, and the dispatch runs each", () => {
  assert.deepEqual([...SLIDE_OPERATION_NAMES].sort(), [...NAMES].sort());
  assert.ok(Object.isFrozen(SLIDE_OPERATIONS));
  for (const name of NAMES)
    assert.ok(DISPATCHED_OPERATIONS.includes(name), name);
});

test("every slide fixture replays to its after source, byte for byte, with its previews", async () => {
  for (const fixture of fixtures) {
    const before = await readTestFixture(fixture.before);
    const after = await readTestFixture(fixture.after);
    // The table directly and the dispatch (the MCP operations path) write the same text.
    const direct = runAll(before, fixture.operations);
    assert.equal(direct.ok, true, `${fixture.name}: ${direct.message}`);
    assert.equal(direct.text, after, fixture.name);
    const dispatched = dispatchStoryOperations(before, fixture.operations);
    assert.equal(dispatched.ok, true, fixture.name);
    assert.equal(dispatched.text, after, fixture.name);
    assert.deepEqual(dispatched.previews, fixture.previews, fixture.name);
    assert.equal(before, await readTestFixture(fixture.before), fixture.name);
    // One short plain sentence per operation.
    assert.equal(fixture.previews.length, fixture.operations.length);
    for (const preview of fixture.previews) {
      assert.match(preview, /^[A-Z][^\n]*\.$/, preview);
      assert.ok(preview.length <= 120, preview);
    }
  }
});

test("after every slide fixture the source compiles with no new story diagnostics", async () => {
  for (const fixture of fixtures) {
    const before = await readTestFixture(fixture.before);
    const after = await readTestFixture(fixture.after);
    assert.notEqual(
      compileStory(after, parsePresentation(after).slides).story,
      null,
      fixture.name,
    );
    assert.deepEqual(
      newCodes(before, after),
      fixture.newStoryDiagnostics,
      fixture.name,
    );
  }
});

test("applying a slide fixture's last operation again writes nothing, refuses, or (append, new id) writes again", async () => {
  for (const fixture of fixtures) {
    const after = await readTestFixture(fixture.after);
    const again = run(after, fixture.operations.at(-1));
    if (fixture.repeat === "no-op") {
      assert.equal(again.ok, true, fixture.name);
      assert.equal(again.text, after, fixture.name);
      assert.equal(again.changed, null, fixture.name);
    } else if (fixture.repeat === "changes") {
      assert.equal(again.ok, true, fixture.name);
      assert.notEqual(again.text, after, fixture.name);
      assert.match(
        fixture.operations.at(-1).op,
        /^(appendSlot|insertSlide|insertBox)$/,
      );
    } else {
      assert.equal(again.ok, false, fixture.name);
      assert.equal(again.reason, fixture.repeat, fixture.name);
    }
  }
});

test("every refusal fixture stops its run at its index, by reason, and changes nothing", async () => {
  assert.ok(refusals.length >= 5, `${refusals.length} refusal fixtures`);
  for (const fixture of refusals) {
    const before = await readTestFixture(fixture.before);
    const result = dispatchStoryOperations(before, fixture.operations);
    assert.equal(result.ok, false, fixture.name);
    assert.equal(result.reason, fixture.reason, fixture.name);
    assert.equal(result.index, fixture.index, fixture.name);
    assert.equal(result.text, undefined, fixture.name);
    for (const part of fixture.messageIncludes)
      assert.ok(
        result.message.includes(part),
        `${fixture.name}: ${result.message}`,
      );
    const direct = run(before, fixture.operations[fixture.index]);
    assert.equal(direct.ok, false, fixture.name);
    assert.equal(before, await readTestFixture(fixture.before), fixture.name);
  }
});

test("generated slide and box ids follow the id pass, are stable for one source and unique across inserts", () => {
  const insert = {
    op: "insertSlide",
    after: "s-first",
    layout: "title-content",
  };
  const first = run(slidesOnly, insert);
  const again = run(slidesOnly, insert);
  assert.equal(first.text, again.text, "same source, same operation, same id");
  const id = idsOf(first.text)[1];
  assert.match(id, /^s-[a-z0-9]{3,}$/);
  assert.ok(first.preview.includes(id), first.preview);

  let text = slidesOnly;
  for (let i = 0; i < 25; i++) {
    const result = run(text, { ...insert, after: idsOf(text).at(-1) });
    assert.equal(result.ok, true, result.message);
    text = result.text;
  }
  const slideIds = idsOf(text);
  assert.equal(slideIds.length, 27);
  assert.equal(new Set(slideIds).size, slideIds.length);

  let boxText = boxes;
  const boxIds = new Set(["b-left", "b-right"]);
  for (let i = 0; i < 25; i++) {
    const result = run(boxText, {
      op: "insertBox",
      slideId: "s-layer",
      region: null,
      attributes: { x: 1, y: 1, w: 10, h: 10 },
    });
    assert.equal(result.ok, true, result.message);
    const added = /box (b-[a-z0-9]+) inserted/.exec(result.preview)[1];
    assert.ok(!boxIds.has(added), added);
    assert.ok(result.text.includes(`:::box{#${added} `), added);
    boxIds.add(added);
    boxText = result.text;
  }
  // A generated id never takes an id the envelope already names.
  const envelope = run(mixed, {
    op: "insertSlide",
    after: "s-open",
    layout: "title-content",
  });
  assert.equal(envelope.ok, true, envelope.message);
  const named = /Slide (s-[a-z0-9]+) inserted/.exec(envelope.preview)[1];
  assert.ok(!storyIdsOf(mixed).includes(named), named);
  assert.ok(idsOf(envelope.text).includes(named), named);
});

/** A random source that draws `first` once, then `then` (each cut to the asked length). */
const drawing =
  (first, then = "zzzzzzzz") =>
  (length) => {
    const value = drawing.calls++ === 0 ? first : then;
    return value.slice(0, length).padEnd(length, "q");
  };

test("a generated id never takes an id only the envelope names", () => {
  // s-abc is a scene, a route stop and a connection end in the envelope; no slide header has it.
  const envelopeOnly = mixed
    .replaceAll("s-open", "s-abc")
    .replace("--- {#s-abc", "--- {#s-own");
  assert.ok(!idsOf(envelopeOnly).includes("s-abc"));
  assert.match(envelopeOnly, /id: s-abc/);
  drawing.calls = 0;
  const id = freshId(envelopeOnly, "slide", "seed", drawing("abc"));
  assert.equal(drawing.calls, 2, "the taken id was drawn and passed over");
  assert.notEqual(id, "s-abc");
  assert.equal(id, "s-zzz");
});

test("a generated id never takes an id written after other attributes in the braces", () => {
  const later = boxes.replace(
    ":::box{#b-left x=4 y=8 w=36 h=40}",
    ":::box{x=4 y=8 w=36 h=40 #b-abc}",
  );
  assert.ok(later.includes("#b-abc}"));
  drawing.calls = 0;
  const id = freshId(later, "box", "seed", drawing("abc"));
  assert.equal(drawing.calls, 2, "the taken id was drawn and passed over");
  assert.equal(id, "b-zzz");
  const heading = slidesOnly.replace(
    "# The second slide",
    "# The second slide {.lead #b-abc}",
  );
  drawing.calls = 0;
  assert.equal(freshId(heading, "box", "seed", drawing("abc")), "b-zzz");
});

test("a template-version pin goes before story: and null removes it, back to the source byte for byte", () => {
  const pinned = run(mixed, {
    op: "setFrontmatter",
    set: { templateVersion: "1.0" },
  });
  assert.equal(pinned.ok, true, pinned.message);
  const lines = pinned.text.split("\n");
  assert.equal(
    lines.indexOf('template-version: "1.0"') + 1,
    lines.indexOf("story:"),
  );
  const followed = run(pinned.text, {
    op: "setFrontmatter",
    set: { templateVersion: null },
  });
  assert.equal(followed.ok, true, followed.message);
  assert.equal(followed.text, mixed);
  assert.match(followed.preview, /follows the latest template/);
  const unset = run(pinned.text, {
    op: "setFrontmatter",
    unset: ["templateVersion"],
  });
  assert.equal(unset.text, mixed);
});

test("DG-547: a story has one pin, and the package pin takes the template pin's place", () => {
  const set = (text, change) => {
    const result = run(text, { op: "setFrontmatter", ...change });
    assert.equal(result.ok, true, result.message);
    return result;
  };
  const legacy = set(mixed, { set: { templateVersion: "1.0" } }).text;
  const packaged = set(legacy, { set: { packageVersion: "2.1.0" } });
  assert.match(packaged.text, /^package-version: "2\.1\.0"$/m);
  assert.doesNotMatch(packaged.text, /^template-version:/m);
  assert.match(packaged.preview, /package-version set/);
  assert.equal(
    packaged.text,
    set(mixed, { set: { packageVersion: "2.1.0" } }).text,
    "the same text as pinning an unpinned story",
  );
  // Back to a template pin: the package pin, which would win, goes.
  assert.equal(
    set(packaged.text, { set: { templateVersion: "1.0" } }).text,
    legacy,
  );
  // Null or unset of either follows again, whichever pin the story has.
  for (const text of [legacy, packaged.text])
    for (const change of [
      { set: { packageVersion: null } },
      { set: { templateVersion: null } },
      { unset: ["packageVersion"] },
      { unset: ["templateVersion"] },
    ]) {
      const followed = set(text, change);
      assert.equal(followed.text, mixed);
      assert.match(followed.preview, /follows the latest template/);
    }
  const both = run(mixed, {
    op: "setFrontmatter",
    set: { packageVersion: "2.1.0", templateVersion: "1.0" },
  });
  assert.equal(both.ok, false);
  assert.match(both.message, /not both/);
  const other = set(packaged.text, { set: { title: "Another" } });
  assert.match(other.text, /^package-version: "2\.1\.0"$/m);
});

test("slide names shared with a story operation write exactly what that operation writes", () => {
  const pairs = [
    [
      slidesOnly,
      {
        op: "insertSlide",
        after: "s-first",
        layout: "title-content",
        id: "s-mid",
      },
      {
        op: "insertScene",
        scene: { kind: "slide", id: "s-mid", layout: "title-content" },
        after: "s-first",
      },
    ],
    [
      mixed,
      { op: "deleteSlide", slideId: "s-end" },
      { op: "removeScene", id: "s-end" },
    ],
    [
      mixed,
      { op: "moveSlide", slideId: "s-end", after: "s-open" },
      { op: "moveStop", stop: "s-end", to: 1 },
    ],
  ];
  for (const [text, slide, story] of pairs) {
    const ours = run(text, slide);
    const theirs = applyStoryOperation(text, story);
    assert.equal(ours.ok, true, `${slide.op}: ${ours.message}`);
    assert.equal(theirs.ok, true, `${story.op}: ${theirs.message}`);
    assert.equal(ours.text, theirs.text, slide.op);
  }
});

test("the slide table imports story-ops; no other table and no slide editor module imports it", async () => {
  for (const path of [
    "src/spec/story-ops/story-ops.ts",
    "src/spec/story-ops/scene-ops.ts",
    "src/spec/story-ops/section-ops.ts",
  ])
    assert.doesNotMatch(await read(path), /from "[^"]*slide-ops"/, path);
  for (const path of [
    "src/story/slide-source-edit.ts",
    "src/story-editor/embed-source.ts",
  ])
    assert.doesNotMatch(await read(path), /from "[^"]*story-ops\//, path);
  const ours = await read("src/spec/story-ops/slide-ops.ts");
  assert.doesNotMatch(ours, /from "react"/);
  assert.doesNotMatch(ours, /from "\.\/dispatch"/);
});

test("DG-360: a story description goes before story:, quoted, and unset back to the source byte for byte", () => {
  const set = run(mixed, {
    op: "setFrontmatter",
    set: { description: "How the platform fits: one route per audience." },
  });
  assert.equal(set.ok, true, set.message);
  const lines = set.text.split("\n");
  assert.equal(
    lines[lines.indexOf("story:") - 1],
    'description: "How the platform fits: one route per audience."',
  );
  assert.equal(set.text.split("\n").length, mixed.split("\n").length + 1);
  const unset = run(set.text, {
    op: "setFrontmatter",
    unset: ["description"],
  });
  assert.equal(unset.ok, true, unset.message);
  assert.equal(unset.text, mixed);
});

test("DG-360: a cover names one of the story's scenes, goes before story: and unsets back byte for byte", () => {
  const set = run(mixed, { op: "setFrontmatter", set: { cover: "sc-arch" } });
  assert.equal(set.ok, true, set.message);
  const lines = set.text.split("\n");
  assert.equal(lines[lines.indexOf("story:") - 1], "cover: sc-arch");
  assert.equal(lines.length, mixed.split("\n").length + 1);
  const again = run(set.text, {
    op: "setFrontmatter",
    set: { cover: "s-open" },
  });
  assert.equal(again.ok, true, again.message);
  assert.equal(again.text, set.text.replace("cover: sc-arch", "cover: s-open"));
  const unset = run(set.text, { op: "setFrontmatter", unset: ["cover"] });
  assert.equal(unset.ok, true, unset.message);
  assert.equal(unset.text, mixed);
});

test("DG-360: a cover that is not a scene of the story is refused", () => {
  for (const [cover, reason] of [
    ["sc-missing", "unknown-id"],
    ["bt-src", "unknown-id"],
    ["", "invalid-value"],
    [7, "invalid-value"],
  ]) {
    const result = run(mixed, { op: "setFrontmatter", set: { cover } });
    assert.equal(result.ok, false, String(cover));
    assert.equal(result.reason, reason, String(cover));
  }
});

test("DG-360: a description with a line break, an empty one or one over 600 characters is refused", () => {
  for (const description of ["two\nlines", "   ", "x".repeat(601), 42]) {
    const result = run(mixed, {
      op: "setFrontmatter",
      set: { description },
    });
    assert.equal(result.ok, false, String(description).slice(0, 20));
    assert.equal(result.reason, "invalid-value");
  }
  assert.equal(
    run(mixed, { op: "setFrontmatter", set: { description: "x".repeat(600) } })
      .ok,
    true,
  );
});
