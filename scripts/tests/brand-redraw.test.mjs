import test from "node:test";
import assert from "node:assert/strict";
import { redrawText } from "../../server/managed/brand-redraw.mjs";
import { brandOf } from "../../server/managed/brand-mode.mjs";

/**
 * DG-610: the Public copy redrawn with the workspace's official default design system: the
 * asset's design choice and brand mode change, every other character stays.
 */
const redraw = (kind, text, design = "corporate") =>
  redrawText({ kind, text, design });
const done = (kind, text, design) => {
  const result = redraw(kind, text, design);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(brandOf(kind, result.text), "on");
  // Redrawn once, there is nothing more to do.
  assert.deepEqual(redraw(kind, result.text, design), {
    ok: true,
    text: result.text,
    changed: false,
  });
  return result.text;
};

test("a document keeps its comments, order and body", () => {
  assert.equal(
    done(
      "doc",
      `---
# Written by the team
title: "Plan: A"
design: team-notes # our look
design-version: 2
brand: off # until spring
tags: [a,   b]
---
# Plan

brand: off
`,
    ),
    `---
# Written by the team
title: "Plan: A"
design: corporate # our look
# until spring
tags: [a,   b]
---
# Plan

brand: off
`,
  );
});

test("a story's template and a diagram's theme are their design choice", () => {
  assert.equal(
    done(
      "story",
      "---\ntemplate: 'team'\ntemplate-version: 1\npackage-version: 1\nbrand: off\ntitle: T\n---\n\n# One\n",
    ),
    "---\ntemplate: corporate\ntitle: T\n---\n\n# One\n",
  );
  assert.equal(
    done(
      "diagram",
      "# top\nversion: 1\ntheme: team\nnodes:\n  - id: a # first\n    brand: off\nbrand: off",
    ),
    "# top\nversion: 1\ntheme: corporate\nnodes:\n  - id: a # first\n    brand: off\n",
  );
});

test("an asset that names no design gets one", () => {
  // In the place of brand:, else first.
  assert.equal(
    done("doc", "---\ntitle: T\nbrand: off\n---\nText\n"),
    "---\ntitle: T\ndesign: corporate\n---\nText\n",
  );
  assert.equal(
    done("doc", "---\n# c\ntitle: T\n---\nText\n"),
    "---\n# c\ndesign: corporate\ntitle: T\n---\nText\n",
  );
  assert.equal(
    done("doc", "---\ndesign: # none yet\n---\nText\n"),
    "---\ndesign: corporate # none yet\n---\nText\n",
  );
  assert.equal(
    done("doc", "---\ndesign: follow\nbrand: off\n---\n"),
    "---\ndesign: corporate\n---\n",
  );
  assert.equal(done("doc", "Text\n"), "---\ndesign: corporate\n---\nText\n");
  assert.equal(
    done("doc", "---\n---\nText\n"),
    "---\ndesign: corporate\n---\nText\n",
  );
});

test("an asset already drawn with the default keeps its text and its pin", () => {
  const text =
    "---\ndesign: corporate\ndesign-version: 3\ntitle: T\n---\nText\n";
  assert.deepEqual(redraw("doc", text), { ok: true, text, changed: false });
  assert.equal(done("doc", text.replace("title", "brand: off\ntitle")), text);
});

test("CRLF line ends and a byte order mark stay", () => {
  assert.equal(
    done("doc", "\uFEFF---\r\ntitle: T\r\nbrand: off # why\r\n---\r\nText\r\n"),
    "\uFEFF---\r\ntitle: T\r\ndesign: corporate\r\n# why\r\n---\r\nText\r\n",
  );
  assert.equal(
    done("story", "# One\r\n"),
    "---\r\ntemplate: corporate\r\n---\r\n# One\r\n",
  );
});

test("a design named like a YAML word is still a name", () => {
  assert.equal(
    done("doc", "---\ndesign: team\n---\n", "null"),
    '---\ndesign: "null"\n---\n',
  );
});

test("colour values refuse the redraw and are listed", () => {
  const result = redraw(
    "doc",
    '---\nbrand: off\n---\n<span style="color: #ff0000">x</span>\n',
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "colour-values");
  assert.deepEqual(result.colourValues, ["#ff0000"]);
  // Every one of them, as the refusal lists them, not only the first.
  assert.deepEqual(
    redraw(
      "doc",
      '---\nbrand: off\naccent: "rgb(1, 2, 3)"\n---\n<b style="color: #ff0000">x</b>\n<i style="color: #00F">y</i>\n<u style="color: #00f">z</u>\n',
    ).colourValues,
    ["rgb(1, 2, 3)", "#ff0000", "#00F"],
  );
});

test("without an official default there is nothing to redraw with", () => {
  for (const design of [null, undefined, "", "follow", "Not a name"])
    assert.deepEqual(
      redrawText({ kind: "doc", text: "---\nbrand: off\n---\n", design }),
      { ok: false, reason: "no-default-system", colourValues: [] },
    );
});

test("a text that cannot be changed in place is refused, never rewritten", () => {
  for (const [kind, text] of [
    ["diagram", "{ brand: off, theme: team }\n"],
    ["diagram", "- a\n"],
    ["diagram", "a: [\n"],
    ["doc", "---\nbrand: off\nno end\n"],
    ["doc", "---\nbrand: &b off\nother: *b\n---\n"],
    ["doc", "---\ndesign: [team]\n---\n"],
    ["doc", "---\ndesign: |\n  team\n---\n"],
    ["chart", "brand: off\n"],
    // A comment inside what goes would be lost.
    ["doc", "---\ntitle: T\nbrand: # until spring\n  off\n---\nx\n"],
    ["doc", "---\nbrand:\n  # why\n  off\n---\nx\n"],
    [
      "doc",
      "---\ndesign: team\ndesign-version: # pinned for print\n  2\n---\nx\n",
    ],
    // What only the comparison of the whole result catches.
    ["diagram", "# c\n...\n"],
    ["doc", "---\na: &x hi\nb: *x\nbrand: off\n---\n"],
  ])
    assert.deepEqual(
      redraw(kind, text),
      { ok: false, reason: "unreadable", colourValues: [] },
      text,
    );
});
