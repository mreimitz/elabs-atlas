// DG-366 (RS-32 element identity contract §3, §4): the save-time id pass gives every primitive
// directive a `{#p-…}` id, and the slide renderer marks every top-level block of a region with
// `data-block`. The fixture `tests/fixtures/stories-rework/identity/ids-primitives.*` is the
// definition of done, byte for byte.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ID_PREFIXES,
  addPresentationIds,
} from "../../server/managed/story-source.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { renderSlide } from "../../server/managed/story-render.mjs";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const fixture = JSON.parse(
  await read("tests/fixtures/stories-rework/identity/ids-primitives.json"),
);
const before = await read(fixture.before);
const after = await read(fixture.after);
// The design the fixtures were generated against (scripts/spikes/rs32/fixtures/lib.mjs).
const { manifest } = parseTemplate(
  await read("pack/neutral/workspace/templates/corporate.story-template.yaml"),
);
const contract = contractFromManifest(manifest);

/** `randomId(length)` handing out `ids` in order; it fails the test when it runs out. */
const handOut = (ids) => {
  let next = 0;
  return (length) => {
    assert.ok(next < ids.length, "the pass asked for more ids than expected");
    const value = ids[next++];
    assert.equal(value.length, length);
    return value;
  };
};

test("the id pass gives the fixture's primitives p- ids, byte for byte", () => {
  assert.equal(ID_PREFIXES.primitive, "p-");
  const result = addPresentationIds(before, {
    randomId: handOut(fixture.randomIds),
  });
  assert.equal(result.text, after);
  assert.deepEqual(result.added, fixture.added);
});

/** The fixture's first run: it must give exactly the p- ids the fixture records. */
const firstRun = () => {
  const result = addPresentationIds(before, {
    randomId: handOut(fixture.randomIds),
  });
  assert.deepEqual(result.added, fixture.added);
  assert.ok(result.added.length > 0);
  assert.ok(result.added.every((a) => a.kind === "primitive"));
  return result.text;
};

test("a second run of the id pass adds nothing", () => {
  const once = firstRun();
  const result = addPresentationIds(once, { randomId: handOut([]) });
  assert.equal(result.text, once);
  assert.equal(result.text, after);
  assert.deepEqual(result.added, fixture.secondRunAdded);
});

test("the fixture after the pass compiles with the diagnostics it records", () => {
  const text = firstRun();
  assert.equal(text, after);
  const { diagnostics, tree } = compilePresentation(text, contract, null, {
    purpose: "save",
  });
  assert.deepEqual(
    diagnostics.map((d) => `${d.severity} ${d.code}`),
    fixture.todayDiagnostics,
  );
  // The compiled slides carry the new ids, so the renderer can write them as data-id.
  const ids = JSON.stringify(tree.slides);
  for (const { id } of fixture.added) assert.ok(ids.includes(`"${id}"`), id);
});

test("the pass skips box, embeds, slot, notes, internal, guidance and incremental", () => {
  const source = [
    "--- {#s-a}",
    "::slot{name=content}",
    ":::box{x=1 y=1 w=10 h=10}",
    ":::card",
    ":::",
    ":::",
    "::diagram{ref=ws/a}",
    ":::chart",
    ":::",
    ":::internal",
    "::stat{value=1}",
    ":::",
    ":::guidance",
    "How to fill this",
    ":::",
    ":::incremental",
    "- one",
    ":::",
    "::notes{lang=en}",
    "::badge",
    "",
  ].join("\n");
  const ids = ["bbb", "ccc", "eee", "fff", "ggg", "hhh"];
  const result = addPresentationIds(source, { randomId: handOut(ids) });
  // The primitives beside and inside the skipped directives get ids; the skipped ones none.
  assert.deepEqual(
    result.added.map((a) => [a.kind, a.id, a.line]),
    [
      ["box", "b-bbb", 3],
      ["primitive", "p-ccc", 4],
      ["embed", "e-eee", 7],
      ["embed", "e-fff", 8],
      ["primitive", "p-ggg", 11],
      ["primitive", "p-hhh", 20],
    ],
  );
  assert.deepEqual(
    result.text.split("\n").filter((line) => line.includes("#p-")),
    [":::card{#p-ccc}", "::stat{#p-ggg value=1}", "::badge{#p-hhh}"],
  );
  for (const name of ["slot", "internal", "guidance", "incremental", "notes"])
    assert.doesNotMatch(result.text, new RegExp(`::${name}\\{#`), name);
});

test("nested and leaf primitives each get an id; braces, bare names and broken lines", () => {
  const source = [
    "--- {#s-a}",
    ":::card-row",
    ":::card{}",
    "::stat{value=3}",
    ":::",
    ":::card{#p-own}",
    ":::",
    ":::",
    "::badge",
    '::stat{value="open}',
    "```",
    ":::card",
    "```",
    "",
  ].join("\n");
  const result = addPresentationIds(source, {
    randomId: handOut(["aaa", "aab", "aac", "aad"]),
  });
  assert.equal(
    result.text,
    [
      "--- {#s-a}",
      ":::card-row{#p-aaa}",
      ":::card{#p-aab}",
      "::stat{#p-aac value=3}",
      ":::",
      ":::card{#p-own}",
      ":::",
      ":::",
      "::badge{#p-aad}",
      '::stat{value="open}',
      "```",
      ":::card",
      "```",
      "",
    ].join("\n"),
  );
  assert.deepEqual(
    result.added.map((a) => [a.kind, a.line]),
    [
      ["primitive", 2],
      ["primitive", 3],
      ["primitive", 4],
      ["primitive", 9],
    ],
  );
  assert.deepEqual(addPresentationIds(result.text).added, []);
});

/** The rendered slides of a story on the fixtures' design. */
const rendered = (text) => {
  const { tree } = compilePresentation(text, contract, null, {
    purpose: "save",
  });
  return new Map(tree.slides.map((s) => [s.id, renderSlide(s, manifest)]));
};
const blocksOf = (markup) =>
  [...markup.matchAll(/<(\w+)[^>]*\sdata-block="([a-z]+)"/g)].map(
    ([, tag, kind]) => `${tag}:${kind}`,
  );

test("the renderer marks the top-level blocks of every region of the fixture", () => {
  const slides = rendered(after);
  assert.deepEqual(blocksOf(slides.get("s-open")), [
    "h1:heading",
    "h2:heading",
  ]);
  // The cards' own paragraphs are not top-level blocks of the region.
  assert.deepEqual(blocksOf(slides.get("s-overview")), ["h1:heading"]);
  assert.deepEqual(blocksOf(slides.get("s-value")), ["h1:heading"]);
  assert.match(
    slides.get("s-security"),
    /<p data-block="paragraph">Access follows the person/,
  );
  assert.deepEqual(blocksOf(slides.get("s-next")), ["p:paragraph"]);
  assert.match(slides.get("s-overview"), /data-id="p-aaa"/);
});

test("the renderer names each kind of top-level block: paragraph, list, heading, code, table", () => {
  const text = after.replace(
    "Access follows the person, and every read is recorded.",
    [
      "Access follows the person.",
      "",
      "- one",
      "- two",
      "",
      "1. first",
      "",
      "### Detail {#h-dtl}",
      "",
      "```",
      "select 1",
      "```",
      "",
      "<table><tr><td>a</td></tr></table>",
    ].join("\n"),
  );
  const markup = rendered(text).get("s-security");
  assert.deepEqual(blocksOf(markup), [
    "h1:heading",
    "p:paragraph",
    "ul:list",
    "ol:list",
    "h3:heading",
    "pre:code",
    "table:table",
  ]);
  assert.match(markup, /<h3 data-block="heading" data-id="h-dtl">/);
  // Only the block itself is marked, never what it holds.
  assert.doesNotMatch(markup, /<(li|td|tr|code)[^>]*data-block/);
});
