import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";
import {
  setStageBackground,
  setStageTransition,
} from "../../src/spec/story-stage-edit.mjs";

const source = `# My design\r\ntemplate: corporate\r\nversion: '1.0.0' # untouched\r\nartwork:\r\n  wash: {ref: design/wash-corner}\r\nlayouts: {}\r\n`;
const gradient = {
  kind: "gradient",
  from: "surface-dark",
  to: "surface-dark-deep",
  angle: 135,
};

test("adding a background preserves existing bytes and CRLF", () => {
  const result = setStageBackground(source, {
    background: gradient,
    read: undefined,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(parse(result.text).stage.background, gradient);
  assert.ok(result.text.includes(source.trimEnd()));
  assert.ok(!/(?<!\r)\n/.test(result.text));
  assert.deepEqual(parse(source), {
    template: "corporate",
    version: "1.0.0",
    artwork: { wash: { ref: "design/wash-corner" } },
    layouts: {},
  });
});

test("colour edits preserve sibling settings, comments and quoting", () => {
  const text =
    source +
    `stage:\r\n  # Background note\r\n  background:\r\n    kind: colour\r\n    colour: 'surface-dark' # colour note\r\n  transition: slide # transition note\r\n`;
  const result = setStageBackground(text, {
    background: { kind: "colour", colour: "surface-alt" },
    read: parse(text).stage.background,
  });
  assert.equal(result.ok, true);
  assert.equal(result.text, text.replace("'surface-dark'", "'surface-alt'"));
});

test("changing background kind removes obsolete fields atomically", () => {
  const text =
    source +
    "stage:\r\n  background: {kind: gradient, from: surface-dark, to: surface-dark-deep, angle: 135}\r\n  transition: none\r\n";
  const result = setStageBackground(text, {
    background: { kind: "image", artwork: "wash", colour: "surface-dark-deep" },
    read: gradient,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(parse(result.text).stage, {
    background: { kind: "image", artwork: "wash", colour: "surface-dark-deep" },
    transition: "none",
  });
  assert.ok(result.text.startsWith(source));
});

test("stale reads and anchored mappings are refused without returning partial text", () => {
  const text =
    source +
    "stage:\r\n  background: &ground {kind: colour, colour: surface-dark}\r\n  transition: fade\r\n";
  const unchanged = { kind: "colour", colour: "surface-dark" };
  assert.equal(
    setStageBackground(text, { background: gradient, read: undefined }).reason,
    "changed",
  );
  const result = setStageBackground(text, {
    background: gradient,
    read: unchanged,
  });
  assert.equal(result.reason, "source-only");
  assert.equal(Object.hasOwn(result, "text"), false);
  const aliased =
    source +
    "ground: &ground {kind: colour, colour: surface-dark}\r\nstage:\r\n  background: *ground\r\n";
  assert.equal(
    setStageBackground(aliased, { background: gradient, read: unchanged })
      .reason,
    "source-only",
  );
});

test("transition edits do not replace the background and retain inline comments", () => {
  const text =
    source +
    "stage:\r\n  background: {kind: colour, colour: surface-dark}\r\n  transition: fade # gentle\r\n";
  const result = setStageTransition(text, { transition: "none", read: "fade" });
  assert.equal(result.ok, true);
  assert.equal(
    result.text,
    text.replace("transition: fade", "transition: none"),
  );
  assert.equal(
    setStageTransition(text, { transition: "slide", read: "none" }).reason,
    "changed",
  );
});

test("invalid text, unknown artwork and unsafe role values are refused", () => {
  assert.equal(
    setStageBackground("[", { background: gradient, read: undefined }).reason,
    "invalid",
  );
  assert.equal(
    setStageBackground(source, {
      background: { kind: "image", artwork: "missing", colour: "surface-dark" },
      read: undefined,
    }).reason,
    "invalid",
  );
  assert.equal(
    setStageBackground(source, {
      background: { kind: "colour", colour: "url(https://example.com)" },
      read: undefined,
    }).reason,
    "invalid",
  );
  assert.equal(
    setStageTransition(source, { transition: "spin", read: undefined }).reason,
    "invalid",
  );
});
