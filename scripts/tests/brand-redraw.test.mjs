import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import {
  diagnosticsRedrawn,
  redrawText,
} from "../../server/managed/brand-redraw.mjs";
import { officialRedraw } from "../../server/managed/brand-public.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import { brandFacts, brandOf } from "../../server/managed/brand-mode.mjs";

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

test("a comment behind a value in quotes is a comment, and a # inside a name is not", () => {
  const pins =
    "design-version: \"1.2.0\" # reviewed\r\npackage-version: '1.0.0' \r\n";
  // The pins stay with the design they count versions of, and go with another one.
  assert.equal(
    done(
      "doc",
      `---\r\ndesign: "corporate" # ours\r\n${pins}brand: off # draft\r\n---\r\nText\r\n`,
    ),
    `---\r\ndesign: "corporate" # ours\r\n${pins}# draft\r\n---\r\nText\r\n`,
  );
  assert.equal(
    done("doc", `---\r\ndesign: "team" # ours\r\n${pins}---\r\nText\r\n`),
    "---\r\ndesign: corporate # ours\r\n# reviewed\r\n---\r\nText\r\n",
  );
  for (const design of ["corp#x", '"corp#x"', '"corp"#x'])
    assert.deepEqual(
      redraw("doc", `---\ndesign: ${design}\nbrand: off\n---\nText\n`),
      { ok: false, reason: "unreadable", colourValues: [] },
      design,
    );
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
  // The design line keeps its own line end too, replaced or added. The database cannot tell: it
  // leaves that line out as a whole (migration 178), so this holds it.
  assert.equal(
    done("doc", "---\r\ndesign: team\r\ntitle: T\r\n---\r\nText\r\n"),
    "---\r\ndesign: corporate\r\ntitle: T\r\n---\r\nText\r\n",
  );
  assert.equal(
    done("doc", "---\r\ntitle: T\r\nbrand: off\r\n---\r\nText\r\n"),
    "---\r\ntitle: T\r\ndesign: corporate\r\n---\r\nText\r\n",
  );
});

test("a design named like a YAML word is still a name", () => {
  assert.equal(
    done("doc", "---\ndesign: team\n---\n", "null"),
    '---\ndesign: "null"\n---\n',
  );
});

test("colour values refuse the redraw and are listed", () => {
  // A story: a document's own colours are not drawn and do not count.
  const result = redraw(
    "story",
    '---\nbrand: off\n---\n<span style="color: #ff0000">x</span>\n',
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "colour-values");
  assert.deepEqual(result.colourValues, ["#ff0000"]);
  // Every one of them, as the refusal lists them, not only the first.
  assert.deepEqual(
    redraw(
      "story",
      '---\nbrand: off\naccent: "rgb(1, 2, 3)"\n---\n<b style="color: #ff0000">x</b>\n<i style="color: #00F">y</i>\n<u style="color: #00f">z</u>\n',
    ).colourValues,
    ["rgb(1, 2, 3)", "#ff0000", "#00F"],
  );
});

test("a number in a nested title does not refuse a story's redraw; a colour in its waiting screen does", () => {
  const front = (lines) =>
    `---\nbrand: off\ntitle: Deck\n${lines}---\n\n# One\n`;
  const scene = (title) =>
    `story:\n  scenes:\n    - { id: s-a, title: '${title}' }\n`;
  const text = front(scene("Ticket #1234"));
  assert.equal(
    done("story", text),
    text.replace("brand: off", "template: corporate"),
  );
  // What the check offers is what the redraw does.
  for (const [lines, colours] of [
    [scene("Ticket #1234"), []],
    ["subtitle: 'Ticket #1234'\n", ["#1234"]],
    [
      'waitingScreen:\n  source: |\n    # Soon\n    <span style="color: #1f5f32">x</span>\n',
      ["#1f5f32"],
    ],
    ["waitingScreen:\n  source: |\n    # Ticket #1234\n", []],
  ]) {
    const story = front(lines),
      result = redraw("story", story);
    assert.deepEqual([...brandFacts("story", story).colourValues], colours);
    assert.equal(result.ok, colours.length === 0, lines);
    assert.deepEqual([...(result.colourValues ?? [])], colours);
  }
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

test("an entry is changed only where the database reads it too", () => {
  // Keys in quotes, and quoted values, are read the same.
  assert.equal(
    done("doc", "---\n'design' : \"team\"\n\"brand\": 'off'\n---\nx\n"),
    "---\n'design' : corporate\n---\nx\n",
  );
  assert.equal(done("diagram", "# c\n"), "# c\ntheme: corporate\n");
  for (const [kind, text] of [
    // The whole mapping stands away from the left edge.
    ["diagram", "  theme: team\n  brand: off\n"],
    ["doc", "---\n title: T\n---\nx\n"],
    // A key or a value with an escape, a value with a # or over two lines.
    ["doc", '---\n"bra\\u006ed": off\n---\nx\n'],
    ["doc", '---\ndesign: "te\\u0061m"\n---\nx\n'],
    ["doc", '---\ndesign: "corpor\\u0061te"\nbrand: off\n---\nx\n'],
    ["doc", "---\ndesign: team#1\nbrand: off\n---\nx\n"],
    ["doc", "---\ndesign:\n  team\n---\nx\n"],
    ["doc", "---\ndesign: team\n  two\n---\nx\n"],
    // A line inside a value that looks like the entry.
    ["diagram", "a: {\ntheme: x,\n  }\nbrand: off\n"],
    ["diagram", "# c"],
  ])
    assert.equal(redraw(kind, text).reason, "unreadable", text);
});

test("a finding keeps its place in the redrawn text", () => {
  const before = "---\nbrand: off\ndesign: team\n---\n# One\ntext\n",
    { text: after } = redraw("doc", before);
  const at = (text, part) => [
    text.indexOf(part),
    text.indexOf(part) + part.length,
  ];
  const behind = { code: "a", range: at(before, "text") },
    first = { code: "b", range: [0, 3] },
    none = { code: "c" },
    touching = { code: "d", range: at(before, "brand: off\ndesign: team") };
  const [a, b, c, d] = diagnosticsRedrawn(
    [behind, first, none, touching],
    before,
    after,
  );
  assert.equal(after.slice(...a.range), "text");
  assert.deepEqual([b, c], [first, none]);
  assert.match(after.slice(...d.range), /^design: corporate/);
  assert.equal(diagnosticsRedrawn(null, before, after), null);
  assert.deepEqual(diagnosticsRedrawn([behind], before, before), [behind]);
});

/** A workspace whose default story design is `house`; `readable` decides its publication. */
async function storyWorkspace({ readable = true, chosen = true } = {}) {
  const text = JSON.stringify({
      ...(await sampleDesign()),
      template: "house",
      version: "1.0.0",
      theme: "corporate",
    }),
    row = {
      publicationId: randomUUID(),
      number: 1,
      documentId: randomUUID(),
      kind: "story-template",
      revisionId: randomUUID(),
      createdAt: "2026-01-01T00:00:00.000Z",
      current: true,
    };
  const tx = {
      designRecords: {
        designPublications: async () => [row],
        revisionTexts: async () => new Map([[row.revisionId, text]]),
        approvedRecords: async () => new Map(),
        defaults: async () => ({
          theme: null,
          "document-design": null,
          "story-template": chosen ? row.documentId : null,
        }),
      },
      presentationTemplates: {
        publications: async () => [row],
        revisionText: async () => ({ text }),
      },
    },
    c = {
      settings: { tenantId: randomUUID() },
      load: async () => ({}),
      decide() {
        if (!readable) throw new StoreError("not-found");
      },
    };
  return (inspect, storyText) =>
    officialRedraw(
      tx,
      c,
      { id: "a" },
      { now: 0 },
      {
        kind: "story",
        text: storyText,
        inspect,
      },
    );
}
const STORY =
  "---\nkind: customer-pitch\ntemplate: team\ntitle: Deck\ncustomer: Example\n---\n\n--- {#s-a layout=section}\n# Deck\n";

test("a story is redrawn only when it is valid and finished in the official design", async () => {
  const redrawStory = await storyWorkspace(),
    asked = [];
  const good = await redrawStory(async (input) => {
    asked.push(input);
    return { canPublish: true, issues: [] };
  }, STORY);
  assert.deepEqual(good, {
    ok: true,
    text: STORY.replace("template: team", "template: house"),
    changed: true,
    design: "house",
  });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].yamlText, good.text);
  assert.equal(asked[0].presentationTemplate.manifest.template, "house");
  for (const answer of [
    { canPublish: false, issues: [] },
    { canPublish: true, issues: [{ code: "L-003", severity: "warning" }] },
  ])
    assert.deepEqual(await redrawStory(async () => answer, STORY), {
      ok: false,
      reason: "invalid-content",
      colourValues: [],
    });
  // Drawn with it already: there is nothing to check again.
  const same = await redrawStory(
    async () => assert.fail("not inspected"),
    good.text,
  );
  assert.equal(same.changed, false);
});

test("without a default the caller may read, nothing is redrawn", async () => {
  for (const options of [{ readable: false }, { chosen: false }]) {
    const redrawStory = await storyWorkspace(options);
    assert.deepEqual(
      await redrawStory(async () => assert.fail("not inspected"), STORY),
      { ok: false, reason: "no-default-system", colourValues: [] },
    );
  }
});
