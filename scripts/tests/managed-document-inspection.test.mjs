import { test } from "node:test";
import assert from "node:assert/strict";
import {
  firstControlCharacter,
  frontMatterOf,
  inspectDocument,
} from "../../server/managed/document-inspection.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

// DG-136 step 3: Markdown documents are inspected without the dialect engine;
// only an optional leading YAML front matter is ever read as YAML.
const codes = (result) => result.diagnostics.map((d) => d.code);
const valid = (text) => {
  const result = inspectDocument(text);
  assert.deepEqual(result, { valid: true, diagnostics: [] }, text.slice(0, 60));
};

test("plain Markdown is valid and the body is never read as YAML", () => {
  valid("");
  valid("# Notes\n\nSome *text* with `code`.\n");
  valid("- [ ] {not: yaml\n  key: [unclosed\n\t\ttabs are fine\n");
  // A --- later in the body is a thematic break, not front matter.
  valid("# Title\n\n---\nnot: [front matter\n---\n");
  // Only a first line that is exactly --- opens front matter.
  valid("--- \ntitle: [\n---\n");
  valid("----\ntitle: [\n----\n");
  valid("---");
  assert.equal(frontMatterOf("# Title\n---\na: 1\n---\n"), null);
});

test("CRLF and a leading BOM are accepted and the text is left exact", async () => {
  const crlf = "---\r\ntitle: Notes\r\ntags: [a, b]\r\n---\r\n# Body\r\n";
  valid(crlf);
  assert.equal(frontMatterOf(crlf).yaml, "title: Notes\r\ntags: [a, b]\r\n");
  const bom = "﻿---\ntitle: Notes\n...\nBody\n";
  valid(bom);
  assert.deepEqual(frontMatterOf(bom), {
    yaml: "title: Notes\n",
    start: 1,
    end: bom.indexOf("Body"),
    closed: true,
  });
  const adapter = createContentCompatibility({
    loadEngine() {
      throw new Error("the engine must not load for a doc");
    },
  });
  for (const text of [crlf, bom]) {
    const inspection = await adapter.inspectContent({
      kind: "doc",
      yamlText: text,
    });
    assert.equal(inspection.yamlText, text);
    assert.equal(inspection.status, "valid");
    assert.equal(inspection.canPublish, true);
    assert.equal(inspection.spec, null);
    assert.deepEqual(inspection.dependencyManifest.entries, []);
  }
});

test("control characters other than tab, LF and CR are refused", () => {
  for (const ch of [
    "\u0000",
    "\u0001",
    "\u0007",
    "\u000b",
    "\u000c",
    "\u001b",
    "\u007f",
  ]) {
    const text = `# Notes\n${ch}after\n`;
    const result = inspectDocument(text);
    assert.equal(result.valid, false, JSON.stringify(ch));
    assert.deepEqual(codes(result), ["content-unreadable"]);
    assert.deepEqual(result.diagnostics[0].range, [8, 9]);
    assert.equal(result.diagnostics[0].stage, "dialect");
    assert.equal(result.diagnostics[0].severity, "error");
  }
  assert.equal(firstControlCharacter("a\tb\r\nc\u0085"), -1);
  // Only the first control character is reported.
  assert.equal(inspectDocument("\u0000\u0000\u0000").diagnostics.length, 1);
});

test("front matter that is a YAML mapping, empty or comments only is valid", () => {
  valid("---\ntitle: Notes\nowner:\n  team: Platform\n---\n# Body\n");
  valid("---\n---\n# Body\n");
  valid("---\n\n# just a comment\n\n---\nBody\n");
  valid("---\ntitle: Notes\n...\n");
  valid("---\ntitle: Notes\n---");
});

test("front matter that is a list or a scalar is invalid", () => {
  for (const yaml of ["- a\n- b\n", "just a string\n", "42\n", "[a, b]\n"]) {
    const text = `---\n${yaml}---\n# Body\n`;
    const result = inspectDocument(text);
    assert.equal(result.valid, false, yaml);
    assert.deepEqual(codes(result), ["wrong-type"], yaml);
    assert.deepEqual(result.diagnostics[0].range, [0, text.indexOf("# Body")]);
  }
  const unreadable = inspectDocument("---\ntitle: [\n---\nBody\n");
  assert.equal(unreadable.valid, false);
  assert.deepEqual(codes(unreadable), ["yaml-syntax"]);
  // An alias bomb or an over-budget mapping is unreadable, not a crash.
  const lexemes = `---\n${Array.from({ length: 30000 }, (_, i) => `k${i}: v`).join("\n")}\n---\n`;
  assert.deepEqual(codes(inspectDocument(lexemes)), ["yaml-syntax"]);
});

test("front matter without a closing line is invalid", () => {
  for (const text of [
    "---\ntitle: Notes\n# Body\n",
    "---\r\ntitle: Notes\r\n",
    "﻿---\n",
  ]) {
    const result = inspectDocument(text);
    assert.equal(result.valid, false, JSON.stringify(text));
    assert.deepEqual(codes(result), ["yaml-syntax"]);
  }
});

test("a document above 2,000,000 UTF-8 bytes or with a lone surrogate is unreadable", () => {
  valid("x".repeat(2000000));
  for (const text of [
    "x".repeat(2000001),
    "é".repeat(1000001),
    "# Notes\n\uD800\n",
  ]) {
    const result = inspectDocument(text);
    assert.equal(result.valid, false);
    assert.deepEqual(codes(result), ["content-unreadable"]);
  }
  assert.throws(() => inspectDocument(null), TypeError);
  assert.throws(() => inspectDocument(Buffer.from("x")), TypeError);
});

// ── DG-146 step 3: a research bundle's rules on save ──────────────────────────────────────

const BUNDLE_TOPIC =
  "---\nkind: research\ntype: Research Topic\ntitle: Bundle\ndescription: One line\ntags: [okf]\nstatus: active\n---\n# Topic\n\nText.\n";
const FRONTS = {
  notes: "type: Research Note\nstatus: draft\n",
  outputs: "type: Research Output\nstatus: final\n",
  sources: "type: Source Reference\nstatus: verified\n",
};
const bundlePart = (path, extra = "", body = "Text.\n\n# Citations\n\n- x\n") =>
  `::part{path="${path}"}\n---\n${FRONTS[path.split("/")[0]]}title: T\ndescription: D\ntags: [a]\n${extra}---\n${body}`;
const BUNDLE =
  BUNDLE_TOPIC +
  bundlePart("notes/a") +
  bundlePart("outputs/b", "timestamp: 2026-10-16T10:00:00Z\n") +
  bundlePart("sources/c");
const shape = (result) =>
  result.diagnostics.map((d) => [d.path, d.code, d.severity]);

test("a valid research bundle (topic, note, output, source) is valid with no diagnostics", () => {
  assert.deepEqual(inspectDocument(BUNDLE), { valid: true, diagnostics: [] });
  assert.deepEqual(inspectDocument(BUNDLE.replaceAll("\n", "\r\n")), {
    valid: true,
    diagnostics: [],
  });
});

test("a part error makes the revision invalid", () => {
  for (const [text, expected] of [
    [
      BUNDLE_TOPIC +
        bundlePart("notes/a").replace("Research Note", "Research Output"),
      ["parts/notes/a:type", "not-in-enum", "error"],
    ],
    [
      BUNDLE_TOPIC +
        bundlePart("notes/a").replace("Research Note", "Research Topic"),
      ["parts/notes/a:type", "not-in-enum", "error"],
    ],
    [
      BUNDLE_TOPIC + bundlePart("sources/a").replace("title: T", "title: ' '"),
      ["parts/sources/a:title", "missing-field", "error"],
    ],
    [
      BUNDLE_TOPIC +
        bundlePart("outputs/a").replace(
          "description: D",
          'description: "a\\nb"',
        ),
      ["parts/outputs/a:description", "wrong-field-type", "error"],
    ],
    [
      BUNDLE_TOPIC + bundlePart("notes/a").replace("tags: [a]", "tags: []"),
      ["parts/notes/a:tags", "missing-field", "error"],
    ],
    [
      BUNDLE_TOPIC + bundlePart("notes/a", "timestamp: 2026-10-16T10:00Z\n"),
      ["parts/notes/a:timestamp", "wrong-field-type", "error"],
    ],
    [
      BUNDLE_TOPIC +
        bundlePart("sources/a").replace("status: verified", "status: draft"),
      ["parts/sources/a:status", "not-in-enum", "error"],
    ],
  ]) {
    const result = inspectDocument(text);
    assert.equal(result.valid, false, expected.join(" "));
    assert.deepEqual(shape(result), [expected]);
  }
});

test("a missing # Citations and an empty part body are warnings: the revision stays valid", () => {
  const text =
    BUNDLE_TOPIC +
    bundlePart("notes/a", "", "Text.\n") +
    bundlePart("outputs/b", "", "Text.\n") +
    bundlePart("sources/c", "", "\n");
  const result = inspectDocument(text);
  assert.equal(result.valid, true);
  assert.deepEqual(shape(result), [
    ["parts/notes/a", "missing-field", "warning"],
    ["parts/outputs/b", "missing-field", "warning"],
    ["parts/sources/c", "missing-field", "warning"],
  ]);
});

test("the topic's type or status outside its choices is a warning; missing or not text stays an error", () => {
  for (const [from, to, path] of [
    ["status: active", "status: draft", "status"],
    ["type: Research Topic", "type: Research Note", "type"],
  ]) {
    const result = inspectDocument(BUNDLE.replace(from, to));
    assert.equal(result.valid, true, to);
    assert.deepEqual(shape(result), [[path, "not-in-enum", "warning"]]);
    assert.match(
      result.diagnostics[0].message,
      path === "status"
        ? /`planned`, `active`, `blocked`, `done` or `archived`/
        : /`Research Topic`/,
    );
    assert.doesNotMatch(result.diagnostics[0].message, /draft|Research Note/);
  }
  const missing = inspectDocument(BUNDLE.replace("status: active\n", ""));
  assert.equal(missing.valid, false);
  assert.deepEqual(shape(missing), [["status", "missing-field", "error"]]);
  const number = inspectDocument(BUNDLE.replace("status: active", "status: 3"));
  assert.equal(number.valid, false);
  assert.deepEqual(shape(number), [["status", "wrong-field-type", "error"]]);
});

test("a part marker outside a research document is a warning on the marker: the revision stays valid", () => {
  const body =
    bundlePart("notes/a") + '::part{path="sources/z"}\n---\n- x\n---\n';
  for (const front of [
    "",
    "---\ntitle: Plain\n---\n",
    "---\nkind: solution-design\ntitle: A\ncustomer: B\naudience: customer\n---\n",
  ]) {
    const text = `${front}# Doc\n\n${body}`;
    const result = inspectDocument(text);
    const markers = result.diagnostics.filter((d) => d.code === "wrong-type");
    assert.equal(result.valid, true, front);
    assert.equal(markers.length, 2, front);
    for (const d of markers) {
      assert.equal(d.severity, "warning");
      assert.equal(d.path, "");
      assert.match(text.slice(...d.range), /^::part/);
      assert.match(d.message, /research documents/);
    }
    // The part's own rules are not applied there.
    assert.ok(!result.diagnostics.some((d) => d.path.startsWith("parts/")));
  }
  // A research document's markers get no such warning.
  assert.ok(!inspectDocument(BUNDLE).diagnostics.length);
});

// DG-146 refine: outside a research document a `::part` line is an ordinary
// directive. Each variant is [what, body, the error it gives in a research
// document]; `::diagram` stands after the marker (between `---` lines when
// there are some).
const NOT_A_PART_DIAGRAM =
  "::diagram{ref=ws/0f3c1a2b-0000-4000-8000-00000000000a}";
const PART_VARIANTS = [
  [
    "at the top level, then text",
    `::part{path="notes/a"}\nText.\n\n${NOT_A_PART_DIAGRAM}\n`,
    "missing-field",
  ],
  [
    "a path outside the folders, then --- lines",
    `::part{path="chapter1"}\n---\n${NOT_A_PART_DIAGRAM}\n---\nAfter.\n`,
    "not-in-enum",
  ],
  [
    "an unclosed ---",
    `::part{path="notes/a"}\n---\n${NOT_A_PART_DIAGRAM}\ntitle: x\n`,
    "yaml-syntax",
  ],
  [
    "in a list",
    `- ::part{path="notes/a"}\n\n${NOT_A_PART_DIAGRAM}\n`,
    "wrong-type",
  ],
  [
    "in a quote",
    `> ::part{path="notes/a"}\n\n${NOT_A_PART_DIAGRAM}\n`,
    "wrong-type",
  ],
  [
    "in a block",
    `:::internal\n::part{path="notes/a"}\n:::\n\n${NOT_A_PART_DIAGRAM}\n`,
    "wrong-type",
  ],
];

test("outside a research document each ::part line is exactly one warning, and what follows it is read as body text", () => {
  for (const front of [
    "",
    "---\ntitle: Plain\n---\n",
    "---\nkind: solution-design\ntitle: A\ncustomer: B\naudience: customer\n---\n",
  ])
    for (const [what, body] of PART_VARIANTS) {
      const text = `${front}# Doc\n\n${body}`;
      const result = inspectDocument(text);
      const label = `${what} / ${front.split("\n")[1] ?? "no front matter"}`;
      assert.equal(result.valid, true, label);
      assert.deepEqual(shape(result), [["", "wrong-type", "warning"]], label);
      const [d] = result.diagnostics;
      assert.match(d.message, /^Parts belong to research documents/, label);
      assert.match(
        text.slice(...d.range),
        /^::part\{path="[a-z0-9/]+"\}$/,
        label,
      );
      const parsed = parseDocumentBody(text, documentBodyStart(text));
      assert.deepEqual(parsed.parts, [], label);
      assert.deepEqual(
        parsed.directives
          .filter((x) => x.name === "diagram")
          .map((x) => text.slice(...x.range)),
        [NOT_A_PART_DIAGRAM],
        label,
      );
    }
  // In code it stays code: nothing.
  valid(
    `---\ntitle: Plain\n---\n\`\`\`\n::part{path="notes/a"}\n---\n\`\`\`\n`,
  );
  // A research document keeps its part errors, and the --- lines stay data.
  for (const [what, body, code] of PART_VARIANTS) {
    const text = `${BUNDLE_TOPIC}${body}`;
    const result = inspectDocument(text);
    assert.equal(result.valid, false, what);
    assert.ok(
      result.diagnostics.some((d) => d.code === code && d.severity === "error"),
      `${what}: ${JSON.stringify(shape(result))}`,
    );
    assert.ok(
      !result.diagnostics.some((d) => /^Parts belong/.test(d.message)),
      what,
    );
  }
  const between = `${BUNDLE_TOPIC}${PART_VARIANTS[1][1]}`;
  assert.deepEqual(
    parseDocumentBody(between, documentBodyStart(between)).directives.map(
      (x) => x.name,
    ),
    ["part"],
  );
});

test("the parser's own part diagnostics are kept beside the bundle rules", () => {
  const text =
    BUNDLE_TOPIC +
    '::part{path="notes/a"}\nno front matter\n' +
    bundlePart("notes/b").replace("tags: [a]", "tags: x");
  const result = inspectDocument(text);
  assert.equal(result.valid, false);
  assert.deepEqual(shape(result), [
    ["", "missing-field", "error"],
    ["parts/notes/b:tags", "wrong-field-type", "error"],
  ]);
});
