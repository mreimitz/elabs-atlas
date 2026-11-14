// DG-225 D2: reading and writing a slide embed's attributes in the story source
// (src/story-editor/embed-source.ts). Every expectation is the exact bytes of the edited source,
// built by replacing the one intended directive line, so a test cannot pass on "something
// changed".
import assert from "node:assert/strict";
import { test } from "node:test";
import { EMBED_ATTRIBUTES } from "../../server/managed/story-compile.mjs";
import {
  EMBED_SETTINGS,
  LENSES,
  readEmbed,
  setEmbedAttribute,
} from "../../src/story-editor/embed-source.ts";

/** A one-slide story whose slide holds `line` as its embed, with text after it. */
const deck = (line) => `--- {#s1}\n# Hi\n\n${line}\n\nAfter the embed.\n`;

/** Sets `key` to `value` on embed d1 and expects exactly `from` to become `to`. */
function expectEdit(from, key, value, to) {
  const text = deck(from);
  const result = setEmbedAttribute(text, "s1", "d1", key, value);
  assert.equal(result.ok, true, result.message);
  const expected = deck(to);
  assert.equal(result.text, expected);
  const at = text.indexOf(from);
  assert.ok(result.changed, "the edit reports a changed span");
  assert.ok(
    result.changed.from >= at,
    "the change starts on the directive line",
  );
  assert.ok(
    result.changed.to <= at + to.length,
    "the change ends on the directive line",
  );
  return result;
}

function expectRefusal(text, embedId, key, value, reason) {
  const result = setEmbedAttribute(text, "s1", embedId, key, value);
  assert.equal(result.ok, false, `expected a refusal, got ${result.text}`);
  assert.equal(result.reason, reason);
  assert.ok(result.message.length > 0);
}

test("appending a setting goes inside the closing brace", () => {
  expectEdit(
    "::diagram{#d1 ref=d.yaml}",
    "lens",
    "technical",
    "::diagram{#d1 ref=d.yaml lens=technical}",
  );
  expectEdit("::diagram{#d1}", "lens", "visual", "::diagram{#d1 lens=visual}");
  expectEdit("::diagram{#d1 }", "mode", "live", "::diagram{#d1 mode=live}");
  expectEdit(
    "::image{#d1 src=a.png}",
    "alt",
    "Two people",
    '::image{#d1 src=a.png alt="Two people"}',
  );
});

test("an embed without an id cannot be found, so `{}` is never written", () => {
  expectRefusal(deck("::diagram{}"), "d1", "lens", "visual", "unknown-box");
});

test("replacing a bare and a quoted value rewrites only that token", () => {
  expectEdit(
    "::diagram{#d1 ref=d.yaml lens=visual mode=figure}",
    "lens",
    "technical",
    "::diagram{#d1 ref=d.yaml lens=technical mode=figure}",
  );
  expectEdit(
    '::diagram{#d1 caption="Old one" ref=d.yaml}',
    "caption",
    "New one",
    '::diagram{#d1 caption="New one" ref=d.yaml}',
  );
  expectEdit(
    "::diagram{#d1 caption='Old one' ref=d.yaml}",
    "caption",
    "Plain",
    "::diagram{#d1 caption=Plain ref=d.yaml}",
  );
});

test("an empty value removes the attribute and the space before it", () => {
  expectEdit(
    "::diagram{#d1 ref=d.yaml lens=visual}",
    "lens",
    "",
    "::diagram{#d1 ref=d.yaml}",
  );
  expectEdit(
    '::diagram{#d1 caption="A b" ref=d.yaml}',
    "caption",
    "",
    "::diagram{#d1 ref=d.yaml}",
  );
});

test("writing the current value, or removing an absent one, changes nothing", () => {
  for (const [line, key, value] of [
    ["::diagram{#d1 ref=d.yaml lens=visual}", "lens", "visual"],
    ['::diagram{#d1 caption="A b" ref=d.yaml}', "caption", "A b"],
    ["::diagram{#d1 ref=d.yaml}", "lens", ""],
  ]) {
    const text = deck(line);
    const result = setEmbedAttribute(text, "s1", "d1", key, value);
    assert.equal(result.ok, true);
    assert.equal(result.changed, null);
    assert.equal(result.text, text);
  }
});

test("a quoted value holding a closing brace round-trips", () => {
  const written = expectEdit(
    "::diagram{#d1 ref=d.yaml}",
    "caption",
    "a } b",
    '::diagram{#d1 ref=d.yaml caption="a } b"}',
  );
  const read = readEmbed(written.text, "s1", "d1");
  assert.equal(read.ok, true);
  assert.deepEqual(read.attributes, {
    ref: "d.yaml",
    caption: "a } b",
  });
  const again = setEmbedAttribute(written.text, "s1", "d1", "caption", "a } b");
  assert.equal(again.changed, null);
  expectEdit(
    '::diagram{#d1 ref=d.yaml caption="a } b"}',
    "lens",
    "visual",
    '::diagram{#d1 ref=d.yaml caption="a } b" lens=visual}',
  );
});

test("refusals change nothing and say why", () => {
  const plain = deck("::diagram{#d1 ref=d.yaml}");
  expectRefusal(plain, "d1", "caption", `say "hi" it's`, "invalid-value");
  expectRefusal(plain, "d1", "ref", "other.yaml", "invalid-value");
  expectRefusal(plain, "d1", "1lens", "visual", "invalid-value");
  expectRefusal(plain, "d1", "lens x", "visual", "invalid-value");
  expectRefusal(plain, "d1", "caption", "one\ntwo", "invalid-value");
  expectRefusal(plain, "d9", "lens", "visual", "unknown-box");
  expectRefusal(
    deck("::diagram{#d1 ref=d.yaml lens=visual lens=technical}"),
    "d1",
    "mode",
    "live",
    "malformed-attributes",
  );
  expectRefusal(
    deck('::diagram{#d1 ref=d.yaml caption="open}'),
    "d1",
    "lens",
    "visual",
    "malformed-attributes",
  );
  expectRefusal(
    deck("::diagram{#d1 ref=a.yaml}\n\n::diagram{#d1 ref=b.yaml}"),
    "d1",
    "lens",
    "visual",
    "unknown-box",
  );
  const unknownSlide = setEmbedAttribute(plain, "s9", "d1", "lens", "visual");
  assert.equal(unknownSlide.ok, false);
  assert.equal(unknownSlide.reason, "unknown-slide");
  const twoSlides = `${plain}\n--- {#s1}\n# Again\n`;
  const duplicate = setEmbedAttribute(twoSlides, "s1", "d1", "lens", "visual");
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.reason, "duplicate-slide");
});

test("the controls offer exactly what the compiler accepts", () => {
  assert.deepEqual(
    Object.keys(EMBED_SETTINGS).sort(),
    Object.keys(EMBED_ATTRIBUTES).sort(),
  );
  for (const [name, accepted] of Object.entries(EMBED_ATTRIBUTES)) {
    const offered = EMBED_SETTINGS[name];
    assert.deepEqual(offered.mode, accepted.mode, `${name} mode`);
    assert.equal(Boolean(offered.lens), Boolean(accepted.lens), `${name} lens`);
    if (accepted.lens) assert.deepEqual([...LENSES], [...accepted.lens]);
  }
});
