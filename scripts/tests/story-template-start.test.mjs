/**
 * DG-548: the text of a new, empty story design is valid, has the look of the neutral pack's
 * starter story design without its artwork, offers what that design offers, and draws slides.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { newStoryDesignText } from "../../server/managed/story-template-start.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";

const LABELS = ["Acme", "Acme: slides", "'quoted'", "# Heading", "true"];

test("a new story design is a valid design of its own name on the theme it is given", () => {
  for (const label of LABELS)
    for (const theme of [undefined, "acme"]) {
      const { manifest, diagnostics } = parseTemplate(
        newStoryDesignText({ name: "acme-slides", label, theme }),
      );
      assert.deepEqual(diagnostics, []);
      assert.equal(manifest.template, "acme-slides");
      assert.equal(manifest.version, "1.0.0");
      assert.equal(manifest.theme, theme ?? "base");
      assert.equal(manifest.description, label);
    }
});

test("it carries no artwork, in no layout and no fixed zone", () => {
  const { manifest } = parseTemplate(
    newStoryDesignText({ name: "acme", label: "Acme" }),
  );
  assert.deepEqual(manifest.artwork, {});
  for (const [name, layout] of Object.entries(manifest.layouts))
    assert.equal(Object.hasOwn(layout, "artwork"), false, name);
  for (const [name, zone] of Object.entries(manifest.fixed))
    assert.equal(Object.hasOwn(zone, "artwork"), false, name);
});

test("it offers the layouts, components and kinds of the neutral starter design", () => {
  const start = parseTemplate(
    newStoryDesignText({ name: "acme", label: "Acme" }),
  ).manifest;
  const neutral = parseTemplate(
    readFileSync(
      new URL(
        "../../pack/neutral/workspace/templates/corporate.story-template.yaml",
        import.meta.url,
      ),
      "utf8",
    ),
  ).manifest;
  assert.deepEqual(Object.keys(start.layouts), Object.keys(neutral.layouts));
  for (const key of [
    "canvas",
    "fonts",
    "tokens",
    "scale",
    "surfaces",
    "contrast",
    "primitives",
  ])
    assert.deepEqual(start[key], neutral[key], key);
  for (const key of [
    "icons",
    "motion",
    "tones",
    "vocabulary",
    "kinds",
    "parts",
  ])
    assert.deepEqual(start[key], neutral[key], key);
  // Every region's slot schema is the neutral one; only the agenda's place moves, into the room
  // the neutral design's band takes.
  const slots = (manifest) =>
    Object.fromEntries(
      Object.entries(manifest.layouts).map(([name, layout]) => [
        name,
        Object.entries(layout.regions).map(([region, { at: _at, ...slot }]) => [
          region,
          slot,
        ]),
      ]),
    );
  assert.deepEqual(slots(start), slots(neutral));
});
