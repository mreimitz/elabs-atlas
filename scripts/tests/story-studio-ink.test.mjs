/**
 * Critic round 5: the studio's error words are inked with `text-destructive-text`, which reads at
 * 6.49:1 on the dark dialog; `text-destructive` measures 3.92:1 there, enough only for an icon
 * (3:1). So `text-destructive` may colour an icon (a `size-*` glyph, or the outline's issue
 * glyphs), never a line of text.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const dir = new URL("../../src/story-studio/", import.meta.url);
/** Icon holders whose own class has no size: the outline's issue glyphs. */
const ICON_SLOTS = ['data-slot="studio-outline-issue"'];

test("text-destructive colours only icons in the studio; error words use text-destructive-text", () => {
  const found = [];
  let icons = 0;
  for (const name of readdirSync(dir)) {
    if (!/\.(tsx?|css)$/.test(name)) continue;
    const lines = readFileSync(new URL(name, dir), "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!/\btext-destructive(?![\w-])/.test(line)) return;
      const near = lines.slice(Math.max(0, i - 4), i + 5).join("\n");
      if (/\bsize-\d/.test(near) || ICON_SLOTS.some((s) => near.includes(s)))
        icons += 1;
      else found.push(`${name}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, [], "error words in text-destructive");
  assert.ok(icons > 0, "the scan sees the icons it allows");
});
