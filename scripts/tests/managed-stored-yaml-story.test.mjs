// DG-441: the story readers hold the YAML write bounds (safe-yaml.mjs `yamlWriteProblem`,
// `YAML_WRITE_LIMITS`) before any YAML parser runs on a story's front matter or a story
// template's manifest. A story or template stored before DG-64 may be past one; it then reads as
// unreadable YAML (the reader's existing path for text that does not parse), never parsed, and
// a text within the bounds reads exactly as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LineCounter, parseDocument } from "yaml";
import { yamlWriteProblem } from "../../server/managed/safe-yaml.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  compileStory,
  storyFrontMatter,
} from "../../server/managed/story-envelope.mjs";
import {
  addStoryIds,
  envelopeIdsOf,
  storyIdsOf,
} from "../../server/managed/story-ids.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";

const counter = () => {
  let n = 0;
  return (length) => (n++).toString(36).padStart(length, "0");
};

/** A readable envelope: one diagram scene without an id, which the id pass fills. */
const ENVELOPE =
  "story:\n  scenes:\n    - type: diagram\n      title: The architecture\n      ref: ws/a\n";
const HEAD = "kind: customer-pitch\ntemplate: corporate\n";
const BODY = "# The first slide {#s-one}\n\nText.\n";
const story = (frontMatter) => `---\n${frontMatter}---\n${BODY}`;

/**
 * Front matters past one bound each, cheap to build and to refuse, and each one the yaml
 * library would parse into a map without the guard (so the reader would read it).
 */
const PAST = [
  {
    name: "flow nesting 49 deep",
    bound: "flowDepth",
    yaml: `${HEAD}deep: ${"[".repeat(49)}${"]".repeat(49)}\n${ENVELOPE}`,
  },
  {
    name: "a 97-space indentation",
    bound: "indent",
    yaml: `${HEAD}deep:\n${" ".repeat(97)}inner: 1\n${ENVELOPE}`,
  },
  {
    name: "a !!binary tag",
    bound: "tags",
    yaml: `${HEAD}blob: !!binary aGk=\n${ENVELOPE}`,
  },
];

test("each hostile front matter is past the bound it names, and the control is within them", () => {
  for (const { name, bound, yaml } of PAST)
    assert.equal(yamlWriteProblem(yaml)?.bound, bound, name);
  assert.equal(yamlWriteProblem(HEAD + ENVELOPE), null);
});

test("parsePresentation: a front matter past a bound is unreadable, never parsed; the slides still read", () => {
  for (const { name, yaml } of PAST) {
    const parsed = parsePresentation(story(yaml));
    assert.deepEqual(
      parsed.frontMatter,
      { data: null, errors: [yamlWriteProblem(yaml).message], line: 1 },
      name,
    );
    assert.match(parsed.frontMatter.errors[0], /past a server limit/, name);
    assert.equal(parsed.slides.length, 1, name);
    assert.equal(parsed.slides[0].title.text, "The first slide", name);
  }
  // Within the bounds the front matter reads as before.
  const parsed = parsePresentation(story(HEAD + ENVELOPE));
  assert.deepEqual(parsed.frontMatter.errors, []);
  assert.equal(parsed.frontMatter.data.template, "corporate");
  assert.equal(parsed.frontMatter.data.story.scenes[0].type, "diagram");
});

test("storyFrontMatter: a front matter past a bound is an empty document with one bound error", () => {
  for (const { name, yaml } of PAST) {
    const text = story(yaml);
    const front = storyFrontMatter(text);
    const found = yamlWriteProblem(yaml);
    assert.equal(front.source, yaml, name);
    assert.equal(front.start, 4, name);
    assert.equal(front.document.contents, null, name);
    assert.equal(front.document.toJS(), null, name);
    assert.equal(front.document.errors.length, 1, name);
    assert.equal(front.document.errors[0].code, "RESOURCE_EXHAUSTION", name);
    assert.equal(front.document.errors[0].message, found.message, name);
    // Its lines are the file's, as a parsed front matter's are.
    const counted = new LineCounter();
    parseDocument(yaml, { lineCounter: counted });
    for (const offset of [0, yaml.indexOf("deep"), yaml.indexOf("story:")])
      if (offset >= 0)
        assert.equal(
          front.lineOf(offset),
          counted.linePos(offset).line + 1,
          `${name} @${offset}`,
        );
    // The envelope reader takes its path for a front matter that does not parse.
    assert.deepEqual(compileStory(text, []), { story: null, diagnostics: [] });
  }
  const front = storyFrontMatter(story(HEAD + ENVELOPE));
  assert.deepEqual(front.document.errors, []);
  assert.equal(front.document.toJS().story.scenes[0].ref, "ws/a");
  const compiled = compileStory(story(HEAD + ENVELOPE), []);
  assert.equal(compiled.story.scenes.length, 1);
  assert.equal(compiled.story.scenes[0].type, "diagram");
});

test("story ids: a front matter past a bound gets no ids and names none", () => {
  for (const { name, yaml } of PAST) {
    const text = story(yaml);
    assert.deepEqual(
      addStoryIds(text, { randomId: counter() }),
      { text, added: [] },
      name,
    );
    assert.deepEqual(storyIdsOf(text), [], name);
    // An envelope that names its ids names none while its front matter is past a bound.
    const named = story(
      yaml.replace("type: diagram\n", "type: diagram\n      id: sc-abc\n"),
    );
    assert.match(named, /id: sc-abc/, name);
    assert.deepEqual(storyIdsOf(named), [], name);
  }
  // Within the bounds the pass fills the scene's id.
  const text = story(HEAD + ENVELOPE);
  const { text: saved, added } = addStoryIds(text, { randomId: counter() });
  assert.deepEqual(
    added.map((a) => [a.kind, a.id]),
    [["scene", "sc-000"]],
  );
  assert.deepEqual(storyIdsOf(saved), ["sc-000"]);
  assert.deepEqual(envelopeIdsOf(saved), ["sc-000"]);
});

test("story ids: an id that would tip the front matter past a bound is not written", () => {
  // One scene mapping of 5,000 keys is exactly the key-comparison bound; its new `id` would make
  // 5,001, a front matter no bounded reader parses. The pass leaves the text alone.
  const scene = (keys) =>
    "story:\n  scenes:\n    - type: diagram\n      title: T\n" +
    Array.from({ length: keys - 2 }, (_, i) => `      x${i}: 1\n`).join("");
  const atBound = scene(5000);
  assert.equal(yamlWriteProblem(atBound), null);
  const text = story(atBound);
  assert.equal(storyFrontMatter(text).document.errors.length, 0);
  assert.deepEqual(addStoryIds(text, { randomId: counter() }), {
    text,
    added: [],
  });
  // One key fewer leaves room for the id, which the pass writes.
  const roomy = story(scene(4999));
  const { text: saved, added } = addStoryIds(roomy, { randomId: counter() });
  assert.equal(added.length, 1);
  assert.equal(yamlWriteProblem(storyFrontMatter(saved).source), null);
  assert.equal(storyFrontMatter(saved).document.errors.length, 0);
});

test("parseTemplate: a manifest past a bound is one template-yaml error, never parsed", () => {
  const valid = readFileSync(sampleDesignFile(), "utf8");
  const control = parseTemplate(valid);
  assert.deepEqual(control.diagnostics, []);
  assert.ok(control.manifest);
  for (const [name, text] of [
    [
      "flow nesting 49 deep",
      `${valid}\ndeep: ${"[".repeat(49)}${"]".repeat(49)}\n`,
    ],
    ["a 97-space indentation", `${valid}\ndeep:\n${" ".repeat(97)}inner: 1\n`],
    ["a !!binary tag", `${valid}\nblob: !!binary aGk=\n`],
  ]) {
    const found = yamlWriteProblem(text);
    assert.ok(found, name);
    assert.deepEqual(
      parseTemplate(text),
      {
        manifest: null,
        diagnostics: [
          {
            code: "template-yaml",
            severity: "error",
            path: "",
            message: found.message,
          },
        ],
      },
      name,
    );
  }
});
