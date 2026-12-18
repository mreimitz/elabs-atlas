// DG-540 D1: `::whiteboard{ref=ws/<id> scope=…}`, a whiteboard (or one part of it) drawn as a
// figure in a document. The grammar reads one `scope` attribute (frame, area, rect or steps),
// writes it back byte-equal, and reports every malformed scope as a typed diagnostic at the
// attribute; a scope the board lacks is not a parse question.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMBED_DIRECTIVES,
  directiveSpecOf,
  documentBodyStart,
  parseDocumentBody,
  referencedTargets,
} from "../../server/managed/document-references.mjs";
import {
  BOARD_SCOPE_ID,
  BOARD_SCOPE_MESSAGES,
  boardScopeParts,
  readBoardScope,
  readBoardScopeAttribute,
  sameBoardScope,
  writeBoardScope,
} from "../../src/spec/whiteboard-embed-scope.mjs";
import { ID_PATTERN } from "../../src/spec/whiteboard-source.mjs";

const U = "0f3c1a2b-0000-4000-8000-00000000000a";
const D = `ws/${U}`;
const parse = (text) => parseDocumentBody(text, documentBodyStart(text));

test("DG-540: ::whiteboard takes ref, scope, internal, title, description, caption, width and align, one line only", () => {
  assert.ok(EMBED_DIRECTIVES.includes("whiteboard"));
  assert.deepEqual(directiveSpecOf("whiteboard"), {
    keys: [
      "ref",
      "scope",
      "internal",
      "title",
      "description",
      "caption",
      "width",
      "align",
    ],
    required: ["ref"],
    enums: {},
    container: false,
  });
  const ok = [
    `::whiteboard{ref=${D}}`,
    `::whiteboard{ref="${D}" scope="frame:f-1" title="T" description="d" caption="c" width=80% align=center internal=true}`,
    `::whiteboard{ref=${D} scope="steps:s1,s2"}`,
  ].join("\n\n");
  const parsed = parse(`${ok}\n`);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.directives.map((d) => [d.name, d.ref, d.internal, d.fragment]),
    [
      ["whiteboard", { form: "ws", documentId: U }, false, undefined],
      [
        "whiteboard",
        { form: "ws", documentId: U },
        true,
        { scope: { type: "frame", id: "f-1" } },
      ],
      [
        "whiteboard",
        { form: "ws", documentId: U },
        false,
        { scope: { type: "steps", ids: ["s1", "s2"] } },
      ],
    ],
  );
  assert.deepEqual(referencedTargets(parsed), {
    documents: [{ documentId: U, directives: [0, 1, 2] }],
    catalog: [],
  });
});

test("DG-540: every scope reads back as itself, and writes back byte-equal", () => {
  const written = [
    "frame:f1",
    "frame:Frame_2-b",
    "area:Team A",
    "area:a}b, c=d",
    `area:${"x".repeat(256)}`,
    "rect:0,0,10,20",
    "rect:-120.5,40,800,600.25",
    "steps:s1",
    "steps:s3,s1,s2",
    `steps:${Array.from({ length: 100 }, (_, i) => `s${i}`).join(",")}`,
  ];
  for (const value of written) {
    const scope = readBoardScope(value);
    assert.ok(!("problem" in scope), value);
    assert.equal(writeBoardScope(scope), value, value);
    assert.ok(sameBoardScope(readBoardScope(value), scope), value);
    // Through the grammar: the attribute holds the scope as written.
    const line = `::whiteboard{ref=${D} scope="${value}"}\n`;
    const parsed = parse(line);
    assert.deepEqual(parsed.diagnostics, [], value);
    assert.deepEqual(parsed.directives[0].fragment, { scope }, value);
  }
  // The whole board has no attribute; a written -0 reads as 0.
  assert.equal(writeBoardScope(undefined), null);
  assert.equal(writeBoardScope(null), null);
  assert.deepEqual(readBoardScope("rect:-0,0,1,1"), {
    type: "rect",
    rect: { x: 0, y: 0, w: 1, h: 1 },
  });
  // A scope that would not read back is not written.
  assert.equal(writeBoardScope({ type: "frame", id: "1bad" }), null);
  assert.equal(
    writeBoardScope({ type: "rect", rect: { x: 0, y: 0, w: 0, h: 1 } }),
    null,
  );
  assert.equal(writeBoardScope({ type: "steps", ids: ["a", "a"] }), null);
  assert.equal(writeBoardScope({ type: "layout", id: "l1" }), null);
});

test("DG-540: an area name with a quote reads through the character reference the editors write", () => {
  const line = `::whiteboard{ref=${D} scope="area:Say &#x22;hi&#x22; &amp; R&D"}\n`;
  const parsed = parse(line);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(parsed.directives[0].fragment, {
    scope: { type: "area", name: 'Say "hi" & R&D' },
  });
  assert.deepEqual(readBoardScopeAttribute("area:&#34;&#x1F600;"), {
    type: "area",
    name: '"\u{1F600}',
  });
});

test("DG-540: a malformed scope is a typed error at the attribute, the directive still parsed", () => {
  const cases = [
    ["", BOARD_SCOPE_MESSAGES.kind],
    ["frame", BOARD_SCOPE_MESSAGES.kind],
    ["layout:l1", BOARD_SCOPE_MESSAGES.kind],
    ["object:o1", BOARD_SCOPE_MESSAGES.kind],
    ["Frame:f1", BOARD_SCOPE_MESSAGES.kind],
    ["frame:", BOARD_SCOPE_MESSAGES.id],
    ["frame:1f", BOARD_SCOPE_MESSAGES.id],
    [`frame:f${"x".repeat(64)}`, BOARD_SCOPE_MESSAGES.id],
    ["area:", BOARD_SCOPE_MESSAGES.area],
    ["area:   ", BOARD_SCOPE_MESSAGES.area],
    [`area:${"x".repeat(257)}`, BOARD_SCOPE_MESSAGES.area],
    ["rect:0,0,0,5", BOARD_SCOPE_MESSAGES.rect],
    ["rect:0,0,5,0", BOARD_SCOPE_MESSAGES.rect],
    ["rect:0,0,5,-1", BOARD_SCOPE_MESSAGES.rect],
    ["rect:0,0,5", BOARD_SCOPE_MESSAGES.rect],
    ["rect:0,0,5,5,5", BOARD_SCOPE_MESSAGES.rect],
    ["rect:a,0,5,5", BOARD_SCOPE_MESSAGES.rect],
    ["rect:1e3,0,5,5", BOARD_SCOPE_MESSAGES.rect],
    ["rect: 0,0,5,5", BOARD_SCOPE_MESSAGES.rect],
    ["steps:", BOARD_SCOPE_MESSAGES.stepsEmpty],
    ["steps:s1,", BOARD_SCOPE_MESSAGES.id],
    ["steps:s1,1s", BOARD_SCOPE_MESSAGES.id],
    ["steps:s1,s2,s1", BOARD_SCOPE_MESSAGES.stepsDuplicate],
    [
      `steps:${Array.from({ length: 101 }, (_, i) => `s${i}`).join(",")}`,
      BOARD_SCOPE_MESSAGES.stepsMany,
    ],
  ];
  for (const [value, message] of cases) {
    assert.deepEqual(readBoardScope(value), { problem: message }, value);
    const line = `::whiteboard{ref=${D} scope="${value}"}\n`;
    const parsed = parse(line);
    assert.deepEqual(
      parsed.diagnostics.map((d) => [d.code, d.severity, d.message]),
      [["wrong-type", "error", message]],
      value,
    );
    // Reported on the scope's value, not the whole line (an empty value: on its quotes).
    const start = line.indexOf('scope="') + 'scope="'.length;
    assert.deepEqual(
      parsed.diagnostics[0].range,
      value ? [start, start + value.length] : [start - 1, start + 1],
      value,
    );
    assert.equal(parsed.directives[0].fragment, undefined, value);
    assert.deepEqual(parsed.directives[0].ref, { form: "ws", documentId: U });
  }
});

test("DG-540: the other attributes keep their rules on ::whiteboard", () => {
  const bad = [
    `::whiteboard{ref=${D} step=s1}`,
    `::whiteboard{ref=${D} frame=card}`,
    "::whiteboard{scope=frame:f1}",
    "::whiteboard{ref=catalog/aws/rds}",
    `::whiteboard{ref=${D} width=wide}`,
    `::whiteboard{ref=${D} align=middle}`,
    `:::whiteboard{ref=${D}}\nx\n:::`,
  ].join("\n\n");
  assert.deepEqual(
    parse(`${bad}\n`).diagnostics.map((d) => [d.code, d.message]),
    [
      [
        "unknown-prop",
        "whiteboard does not take the attribute step; it takes ref, scope, internal, title, description, caption, width, align.",
      ],
      [
        "unknown-prop",
        "whiteboard does not take the attribute frame; it takes ref, scope, internal, title, description, caption, width, align.",
      ],
      ["missing-prop", "whiteboard needs the attribute ref."],
      [
        "bad-ref",
        "whiteboard takes a reference ws/<document id>, not a catalog/ reference.",
      ],
      [
        "wrong-type",
        "width is a percentage of the text width from 5% to 100%, or 16px to 4000px.",
      ],
      ["not-in-enum", "align is left, center, right or full."],
      [
        "wrong-type",
        "whiteboard has no block form; write ::whiteboard{…} on one line.",
      ],
    ],
  );
});

test("DG-540: a scope's reference-index parts, one per frame, area, rectangle or step", () => {
  assert.deepEqual(boardScopeParts(undefined), []);
  assert.deepEqual(boardScopeParts(readBoardScope("frame:f1")), [
    { scope: "frame", ref: "f1" },
  ]);
  assert.deepEqual(boardScopeParts(readBoardScope("area:Team A")), [
    { scope: "area", ref: "Team A" },
  ]);
  assert.deepEqual(boardScopeParts(readBoardScope("rect:-0,1.5,10,20")), [
    { scope: "rect", ref: "0,1.5,10,20" },
  ]);
  assert.deepEqual(boardScopeParts(readBoardScope("steps:s2,s1")), [
    { scope: "step", ref: "s2" },
    { scope: "step", ref: "s1" },
  ]);
});

test("DG-540: a scope's frame and step ids are the whiteboard format's ids", () => {
  assert.equal(BOARD_SCOPE_ID.source, ID_PATTERN.source);
  assert.equal(BOARD_SCOPE_ID.flags, ID_PATTERN.flags);
});
