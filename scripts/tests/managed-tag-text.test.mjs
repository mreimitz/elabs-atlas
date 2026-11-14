/**
 * DG-319 (owner design "Tags everywhere", 2026-11-07): the one normalisation of a tag on the
 * server (`server/managed/tag-text.mjs`) and its browser mirror (`src/managed/item-tags.tsx`):
 * trim, one space per run of spaces or control characters, NFC, 1 to 40 characters, at most 32
 * on an item, same tag ignoring case with the first spelling kept; `tag:` search terms; the
 * legacy project YAML tags; the chips a card or row shows (plain text, "+N").
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  applyTagChange,
  normalizeTag,
  normalizeTagList,
  profileTags,
  searchTagTerms,
  suggestionKey,
  TAG_MAX_COUNT,
  TAG_MAX_LENGTH,
} from "../../server/managed/tag-text.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/src/managed/item-tags.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const invalid = (fn) =>
  assert.throws(fn, (error) => error.code === "invalid-input");

test("normalizeTag trims, collapses spaces and controls, NFC, length limit", () => {
  assert.equal(normalizeTag("  Team   ops \t"), "Team ops");
  assert.equal(normalizeTag("a\u0000b‮c d"), "a b c d");
  assert.equal(normalizeTag("Café"), "Café");
  assert.equal(normalizeTag("x".repeat(TAG_MAX_LENGTH)), "x".repeat(40));
  assert.equal(normalizeTag("x".repeat(TAG_MAX_LENGTH + 1)), null);
  // Code points count, as PostgreSQL's char_length does.
  assert.equal(normalizeTag("\u{1F600}".repeat(40)), "\u{1F600}".repeat(40));
  assert.equal(normalizeTag("   "), null);
  assert.equal(normalizeTag(7), null);
  assert.equal(normalizeTag("<b>x</b>"), "<b>x</b>", "stored as text");
});

test("normalizeTagList keeps the first spelling and refuses instead of dropping", () => {
  assert.deepEqual(normalizeTagList(["Ops", "ops", " OPS ", "Q3"]), [
    "Ops",
    "Q3",
  ]);
  invalid(() => normalizeTagList("ops"));
  invalid(() => normalizeTagList(["ok", ""]));
  invalid(() => normalizeTagList(["ok", 3]));
  invalid(() => normalizeTagList(["x".repeat(41)]));
  const many = Array.from({ length: TAG_MAX_COUNT }, (_, i) => `t${i}`);
  assert.equal(normalizeTagList(many).length, 32);
  invalid(() => normalizeTagList([...many, "one more"]));
  // Duplicates do not count towards the limit.
  assert.equal(normalizeTagList([...many, "T0"]).length, 32);
});

test("applyTagChange replaces, or removes by key then appends", () => {
  const current = ["Ops", "Q3"];
  assert.deepEqual(applyTagChange(current, { tags: [] }), []);
  assert.deepEqual(applyTagChange(current, { tags: ["a", "A"] }), ["a"]);
  assert.deepEqual(applyTagChange(current, { add: ["q3", "geo"] }), [
    "Ops",
    "Q3",
    "geo",
  ]);
  assert.deepEqual(applyTagChange(current, { remove: ["OPS"] }), ["Q3"]);
  assert.deepEqual(
    applyTagChange(current, { remove: ["ops"], add: ["OPS"] }),
    ["Q3", "OPS"],
    "a removed tag added again takes the new spelling",
  );
  invalid(() => applyTagChange(current, {}));
  invalid(() => applyTagChange(current, { tags: [], add: ["x"] }));
  invalid(() => applyTagChange(current, { other: 1 }));
  invalid(() => applyTagChange(current, ["x"]));
  invalid(() => applyTagChange(current, null));
});

test("searchTagTerms splits tag terms from the text", () => {
  assert.deepEqual(searchTagTerms("tag:ops Secret"), {
    tags: ["ops"],
    rest: "Secret",
  });
  assert.deepEqual(searchTagTerms('TAG:"Team  ops" plan tag:Q3 tag:q3'), {
    tags: ["Team ops", "Q3"],
    rest: "plan",
  });
  // Inside a word it is text.
  assert.deepEqual(searchTagTerms("hashtag:ops"), {
    tags: [],
    rest: "hashtag:ops",
  });
  assert.deepEqual(searchTagTerms("plain words"), {
    tags: [],
    rest: "plain words",
  });
  invalid(() => searchTagTerms(`tag:${"x".repeat(41)}`));
  invalid(() => searchTagTerms('tag:""'));
  const nine = Array.from({ length: 9 }, (_, i) => `tag:t${i}`).join(" ");
  invalid(() => searchTagTerms(nine));
});

test("profileTags reads a project's legacy YAML tags, skipping what is invalid", () => {
  assert.deepEqual(
    profileTags({ tags: ["AI", "ai", 3, "", "x".repeat(41), " geo "] }),
    ["AI", "geo"],
  );
  assert.deepEqual(profileTags({ tags: "AI" }), []);
  assert.deepEqual(profileTags(null), []);
  const many = Array.from({ length: 40 }, (_, i) => `t${i}`);
  assert.equal(profileTags({ tags: many }).length, TAG_MAX_COUNT);
});

test("suggestionKey lower-cases and collapses the query", () => {
  assert.equal(suggestionKey(undefined), "");
  assert.equal(suggestionKey("  Team   OPS "), "team ops");
  invalid(() => suggestionKey(3));
  invalid(() => suggestionKey("x".repeat(201)));
});

test("browser helpers mirror the server and keep the limits", () => {
  assert.equal(ui.TAG_MAX_LENGTH, TAG_MAX_LENGTH);
  assert.equal(ui.TAG_MAX_COUNT, TAG_MAX_COUNT);
  for (const raw of ["  Team   ops \t", "a\u0000b‮c", "Café"])
    assert.equal(ui.normalizeTag(raw), normalizeTag(raw), raw);
  assert.ok(ui.hasTag(["Ops", "Q3"], "OPS"));
  assert.ok(!ui.hasTag(["Ops"], "op"));
  assert.deepEqual(
    ui.distinctTags([["beta", "Alpha"], undefined, ["alpha", "Gamma"]]),
    ["Alpha", "beta", "Gamma"],
  );
});

test("TagList shows plain-text chips, then +N naming the rest", () => {
  assert.equal(renderToStaticMarkup(h(ui.TagList, { tags: [] })), "");
  assert.equal(renderToStaticMarkup(h(ui.TagList, { tags: undefined })), "");
  const html = renderToStaticMarkup(
    h(ui.TagList, { tags: ["<b>bold</b>", "ops", "Q3", "geo", "ai"] }),
  );
  assert.ok(html.includes("&lt;b&gt;bold&lt;/b&gt;"), html);
  assert.ok(!html.includes("<b>"), html);
  assert.equal((html.match(/data-tag=/g) ?? []).length, 3);
  assert.ok(html.includes("+2"), html);
  assert.ok(html.includes("2 more tags"), html);
  assert.ok(html.includes('title="geo, ai"'), html);
  const one = renderToStaticMarkup(
    h(ui.TagList, { tags: ["a", "b", "c", "d"] }),
  );
  assert.ok(one.includes("1 more tag<"), one);
});
