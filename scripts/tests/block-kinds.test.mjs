/**
 * DG-165: document block kinds and their YAML definitions (block-kinds.mjs), and the body
 * reference `::block{ref="blk/<block id>"}` (document-references.mjs): one schema per kind,
 * unknown kinds and keys refused, the byte limits, the inline-form parity of chart, datatable
 * and hero, and the blk/ form kept apart from ws/ and catalog/ references.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BLOCK_KINDS,
  BLOCK_LIMITS,
  blockImageIds,
  blockMarkdown,
  isBlockTitle,
  validateBlockDefinition,
} from "../../server/managed/block-kinds.mjs";
import {
  BLOCK_SAVED_WARNINGS,
  boundedWarnings,
} from "../../server/managed/block-services.mjs";
import {
  directiveSpecOf,
  documentReferenceOf,
  parseDocumentBody,
  referencedBlocks,
  referencedTargets,
} from "../../server/managed/document-references.mjs";

// DG-165 part 8: read as a namespace, so this file loads on code without it.
const { blockViewTarget } =
  await import("../../server/managed/block-kinds.mjs");

const ID = "0b7c2a7e-3f4d-4c3a-9a51-1f2e3d4c5b6a";
const OTHER = "9d8c7b6a-5f4e-4d3c-8b2a-1a2b3c4d5e6f";
const CSV = "Quarter,Revenue\nQ1,10\nQ2,12\n";
const indent = (text) =>
  text
    .split("\n")
    .map((line) => (line ? `  ${line}` : line))
    .join("\n");
const problemsOf = (kind, yaml) => {
  const result = validateBlockDefinition(kind, yaml);
  assert.equal(result.ok, false, JSON.stringify(result));
  return result.problems;
};
const valid = (kind, yaml) => {
  const result = validateBlockDefinition(kind, yaml);
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
};

test("the six block kinds, each with its own byte limit", () => {
  assert.deepEqual(BLOCK_KINDS, [
    "chart",
    "datatable",
    "comparison",
    "pricing",
    "diagram-view",
    "hero",
  ]);
  assert.deepEqual(
    Object.keys(BLOCK_LIMITS.definitionBytes).sort(),
    [...BLOCK_KINDS].sort(),
  );
  assert.equal(BLOCK_LIMITS.maxBlocks, 500);
  assert.ok(Object.isFrozen(BLOCK_KINDS) && Object.isFrozen(BLOCK_LIMITS));
});

test("an unknown kind, a non-string definition and non-mapping YAML are refused", () => {
  assert.deepEqual(problemsOf("table", "data: x"), [
    {
      path: "kind",
      message:
        "A block kind is one of chart, datatable, comparison, pricing, diagram-view, hero.",
    },
  ]);
  assert.equal(problemsOf(undefined, "data: x")[0].path, "kind");
  assert.equal(problemsOf("chart", 42)[0].path, "");
  for (const yaml of [
    "- a\n- b\n",
    "just text",
    "type: [open",
    "",
    "a: &x 1\nb: *x\n",
  ])
    assert.deepEqual(
      problemsOf("chart", yaml).map((p) => p.path),
      [""],
      yaml,
    );
});

test("each kind's definition is at most its byte limit", () => {
  const max = BLOCK_LIMITS.definitionBytes.hero;
  const over = `title: T\nlead: "${"x".repeat(max)}"\n`;
  assert.deepEqual(problemsOf("hero", over), [
    { path: "", message: `A hero block's definition is at most ${max} bytes.` },
  ]);
  // Counted in UTF-8 bytes, not characters.
  const wide = `title: T\nlead: "${"é".repeat(max / 2)}"\n`;
  assert.ok(wide.length < max && new TextEncoder().encode(wide).length > max);
  assert.equal(problemsOf("hero", wide)[0].path, "");
});

test("chart: type and data required, unknown keys refused, the inline grammar checks the data", () => {
  const ok = valid(
    "chart",
    `type: bar\ntitle: Revenue "Q"\nalign: center\nheight: 320\ndata: |\n${indent(CSV)}`,
  );
  assert.equal(
    ok.markdown,
    `:::chart{type="bar" title="Revenue &quot;Q&quot;" align="center" height="320"}\n${CSV}:::\n`,
  );
  assert.deepEqual(ok.warnings, []);
  assert.deepEqual(
    problemsOf("chart", "title: T\n").map((p) => [p.path, p.message]),
    [
      ["type", "This key is required."],
      ["data", "This key is required."],
    ],
  );
  assert.deepEqual(
    problemsOf("chart", `type: bar\ncolour: red\ndata: |\n${indent(CSV)}`),
    [
      {
        path: "colour",
        message: "This key is not part of this block's definition.",
      },
    ],
  );
  assert.deepEqual(
    problemsOf("chart", `type: not-a-chart\ndata: |\n${indent(CSV)}`).map(
      (p) => p.path,
    ),
    ["type"],
  );
  // The same data rule as an inline :::chart block.
  assert.deepEqual(
    problemsOf("chart", "type: bar\ndata: |\n  Quarter,Revenue\n  Q1,ten\n"),
    [
      {
        path: "data",
        message:
          "Every value after the first column is a number such as 42 or -3.5, without units or separators.",
      },
    ],
  );
  assert.equal(
    problemsOf("chart", 'type: bar\ntitle: "a\\nb"\ndata: x\n')[0].path,
    "title",
  );
});

test("chart: a design mapping becomes the chart head and is checked as one", () => {
  const ok = valid(
    "chart",
    `type: bar\ndesign:\n  legend:\n    show: true\n    position: top\ndata: |\n${indent(CSV)}`,
  );
  assert.equal(
    ok.markdown,
    `:::chart{type="bar"}\nlegend:\n  show: true\n  position: top\n---\n${CSV}:::\n`,
  );
  // An unknown head key is the head's warning, kept as a warning.
  const warned = valid(
    "chart",
    `type: bar\ndesign:\n  bogus: 1\ndata: |\n${indent(CSV)}`,
  );
  assert.equal(warned.warnings.length, 1);
  assert.equal(warned.warnings[0].path, "data");
  assert.deepEqual(
    problemsOf("chart", `type: bar\ndesign: [1]\ndata: |\n${indent(CSV)}`).map(
      (p) => p.path,
    ),
    ["design"],
  );
});

test("chart and datatable: data cannot close the block or open another directive", () => {
  for (const kind of ["chart", "datatable"]) {
    const yaml = `${kind === "chart" ? "type: bar\n" : ""}data: |\n  Quarter,Revenue\n  Q1,1\n  :::\n  ::diagram{ref="ws/${ID}"}\n`;
    const problems = problemsOf(kind, yaml);
    assert.ok(
      problems.some(
        (p) =>
          p.message ===
          "A line of this block's data closes the block or opens another one.",
      ),
      kind,
    );
  }
});

test("datatable: caption, rows 1-100, sortable boolean, CSV data", () => {
  const ok = valid(
    "datatable",
    "caption: People\nrows: 10\nsortable: true\ndata: |\n  Name,Age\n  A,1\n",
  );
  assert.equal(
    ok.markdown,
    ':::datatable{caption="People" rows="10" sortable="true"}\nName,Age\nA,1\n:::\n',
  );
  assert.deepEqual(
    problemsOf(
      "datatable",
      "rows: 101\nsortable: yes\ndata: |\n  A\n  1\n",
    ).map((p) => p.path),
    ["rows", "sortable"],
  );
  assert.deepEqual(
    problemsOf("datatable", "data: |\n  Name,Age\n").map((p) => p.path),
    ["data"],
  );
});

test("hero: a standalone hero, title required, picture, lead and links", () => {
  const ok = valid(
    "hero",
    [
      "title: Hello",
      "subtitle: Sub",
      "tone: dark",
      "picture:",
      `  src: asset:${ID}`,
      "  alt: A view",
      "lead: Some lead text.",
      "links:",
      "  - label: Docs",
      "    href: https://example.com/docs",
      "",
    ].join("\n"),
  );
  assert.equal(
    ok.markdown,
    `:::hero{title="Hello" subtitle="Sub" tone="dark"}\n![A view](asset:${ID})\nSome lead text.\n[Docs](https://example.com/docs)\n:::\n`,
  );
  assert.deepEqual(problemsOf("hero", "subtitle: Sub\n"), [
    { path: "title", message: "This key is required." },
  ]);
  assert.deepEqual(
    problemsOf(
      "hero",
      "title: T\npicture:\n  src: http://x/y.png\nlinks:\n  - label: L\n    href: javascript:alert(1)\n",
    ).map((p) => p.path),
    ["picture.src", "links.0.href"],
  );
  // A [ or ] in a picture's alt or a link's label would end or open a link
  // in the inline form, so the picture or the link would be lost.
  for (const [yaml, path] of [
    [
      `title: T\npicture:\n  src: asset:${ID}\n  alt: a](javascript:x) [b\n`,
      "picture.alt",
    ],
    [`title: T\npicture:\n  src: asset:${ID}\n  alt: "[x"\n`, "picture.alt"],
    [
      "title: T\nlinks:\n  - label: a](javascript:x) [b\n    href: https://example.com\n",
      "links.0.label",
    ],
    [
      "title: T\nlinks:\n  - label: x]\n    href: https://example.com\n",
      "links.0.label",
    ],
  ])
    assert.deepEqual(problemsOf("hero", yaml), [
      { path, message: "This text holds no [ or ]." },
    ]);
  // Elsewhere a bracket is text: a title, a subtitle, a lead.
  const bracketed = valid(
    "hero",
    'title: "[Draft] Hello"\nsubtitle: "Sub [1]"\nlead: A [note].\n',
  );
  assert.equal(
    bracketed.markdown,
    `:::hero{title="[Draft] Hello" subtitle="Sub [1]"}\nA [note].\n:::\n`,
  );
});

test("blockImageIds: the attached pictures a valid hero names, in order, each once", () => {
  assert.deepEqual(
    blockImageIds(
      "hero",
      `title: Hi\nimage: asset:${OTHER}\npicture:\n  src: asset:${ID}\n  alt: A\n`,
    ),
    [OTHER, ID],
  );
  assert.deepEqual(
    blockImageIds(
      "hero",
      `title: Hi\nimage: asset:${ID}\npicture:\n  src: asset:${ID}\n`,
    ),
    [ID],
  );
  // An Image asset (ws/) is pinned, not linked; no picture names nothing.
  assert.deepEqual(
    blockImageIds("hero", `title: Hi\npicture:\n  src: ws/${ID}\n`),
    [],
  );
  assert.deepEqual(blockImageIds("hero", "title: Hi\n"), []);
  // An invalid hero (no title) draws nothing, so names nothing.
  assert.deepEqual(blockImageIds("hero", `picture:\n  src: asset:${ID}\n`), []);
  // Another spelling is no attached picture (the schema refuses it).
  assert.deepEqual(
    blockImageIds(
      "hero",
      `title: Hi\npicture:\n  src: asset:${ID.toUpperCase()}\n`,
    ),
    [],
  );
  // Only a hero names pictures; an unknown kind or text is none.
  assert.deepEqual(
    blockImageIds("chart", `type: bar\ndata: "a,b\\n1,2"\n`),
    [],
  );
  assert.deepEqual(blockImageIds("hero", null), []);
  assert.deepEqual(blockImageIds("nope", "title: Hi\n"), []);
});

test("blockViewTarget: the document a valid diagram view draws, else none", () => {
  assert.equal(typeof blockViewTarget, "function");
  assert.equal(blockViewTarget("diagram-view", `ref: ws/${ID}\n`), ID);
  assert.equal(
    blockViewTarget("diagram-view", `ref: ws/${OTHER}\nlens: visual\n`),
    OTHER,
  );
  // An invalid definition (no ref, another form, an unknown key) draws nothing.
  assert.equal(blockViewTarget("diagram-view", "lens: visual\n"), null);
  assert.equal(blockViewTarget("diagram-view", `ref: blk/${ID}\n`), null);
  assert.equal(blockViewTarget("diagram-view", "ref: ws/not-a-uuid\n"), null);
  assert.equal(
    blockViewTarget("diagram-view", `ref: ws/${ID}\nnope: 1\n`),
    null,
  );
  // Only a diagram view draws a document.
  assert.equal(
    blockViewTarget("hero", `title: Hi\nimage: asset:${ID}\n`),
    null,
  );
  assert.equal(blockViewTarget("diagram-view", null), null);
});

test("comparison: columns and rows, one value per column", () => {
  const ok = valid(
    "comparison",
    'columns:\n  - name: Free\n  - name: Team\n    highlight: true\nrows:\n  - feature: SSO\n    values: [false, true]\n  - feature: Seats\n    values: ["1", null]\n',
  );
  assert.equal(ok.markdown, null);
  assert.deepEqual(
    problemsOf(
      "comparison",
      "columns:\n  - name: A\n  - name: B\nrows:\n  - feature: X\n    values: [true]\n",
    ),
    [
      {
        path: "rows.0.values",
        message: "A row has one value for each column.",
      },
    ],
  );
  assert.deepEqual(
    problemsOf(
      "comparison",
      "columns: []\nrows:\n  - feature: X\n    values: [1]\n",
    ).map((p) => p.path),
    ["columns", "rows.0.values.0"],
  );
});

test("pricing: 1-6 plans, name and price required, at most one highlighted", () => {
  valid(
    "pricing",
    'plans:\n  - name: Basic\n    price: 10\n    period: month\n    features: [One seat]\n    cta:\n      label: Start\n      href: https://example.com\n  - name: Pro\n    price: "20 EUR"\n    highlight: true\n',
  );
  assert.deepEqual(
    problemsOf(
      "pricing",
      "plans:\n  - name: A\n    price: 1\n    highlight: true\n  - name: B\n    price: 2\n    highlight: true\n",
    ),
    [{ path: "plans", message: "At most one plan is highlighted." }],
  );
  assert.deepEqual(
    problemsOf("pricing", "plans:\n  - name: A\n").map((p) => p.path),
    ["plans.0.price"],
  );
  const seven = Array.from(
    { length: 7 },
    (_, i) => `  - name: P${i}\n    price: ${i}\n`,
  ).join("");
  assert.deepEqual(
    problemsOf("pricing", `plans:\n${seven}`).map((p) => p.path),
    ["plans"],
  );
});

test("diagram-view: a ws/ diagram reference with its view and modifications", () => {
  valid(
    "diagram-view",
    `ref: ws/${ID}\nlens: visual\nstep: st-abc1\ncrop: 0,0,0.5,0.5\nhide: [db, cache]\nhighlight: [api]\n`,
  );
  assert.deepEqual(
    problemsOf(
      "diagram-view",
      `ref: blk/${ID}\nlens: flat\nhide: ["not an id"]\n`,
    ).map((p) => p.path),
    ["ref", "lens", "hide.0"],
  );
  assert.deepEqual(problemsOf("diagram-view", "lens: visual\n"), [
    { path: "ref", message: "This key is required." },
  ]);
});

test("problems are bounded and never quote the value", () => {
  const keys = Array.from(
    { length: 80 },
    (_, i) => `k${i}: "secret-${i}"`,
  ).join("\n");
  const problems = problemsOf(
    "pricing",
    `${keys}\nplans:\n  - name: A\n    price: 1\n`,
  );
  assert.equal(problems.length, 50);
  assert.ok(problems.every((p) => !p.message.includes("secret")));
});

test("a definition with a lone surrogate is refused, whole", () => {
  for (const yaml of ["type: bar\ndata: |\n  A,B\n  x\ud800,1\n", "\udc00"])
    assert.deepEqual(problemsOf("chart", yaml), [
      { path: "", message: "A block definition is well-formed Unicode text." },
    ]);
  // A pair is one character and fine.
  valid("chart", "type: bar\ndata: |\n  A,B\n  x\ud83d\ude00,1\n");
});

test("boundedWarnings: the first 50, each path and message bounded", () => {
  const many = Array.from({ length: 60 }, (_, i) => ({
    path: "data",
    message: `Warning ${i}.`,
  }));
  const shown = boundedWarnings(many);
  assert.equal(BLOCK_SAVED_WARNINGS, 50);
  assert.equal(shown.length, 50);
  assert.deepEqual(shown[49], { path: "data", message: "Warning 49." });
  assert.deepEqual(
    boundedWarnings([
      { path: "p".repeat(300), message: `a\u0007${"m".repeat(2100)}` },
      { path: "data", message: "" },
      { path: "data" },
      null,
    ]),
    [{ path: "p".repeat(256), message: `a ${"m".repeat(1998)}` }],
  );
  assert.deepEqual(boundedWarnings(undefined), []);
});

test("block titles: trimmed, one line, 1-200 code points", () => {
  assert.ok(isBlockTitle("Revenue by quarter"));
  assert.ok(isBlockTitle("😀".repeat(200)));
  for (const bad of [
    "",
    " x",
    "x ",
    "a\nb",
    "a\tb",
    "😀".repeat(201),
    7,
    null,
    "a\u0007",
    "a\ud800",
    "\udc00b",
    "\ude00\ud83d",
  ])
    assert.equal(isBlockTitle(bad), false, JSON.stringify(bad));
});

test("blockMarkdown: only chart, datatable and hero have an inline form", () => {
  for (const kind of ["comparison", "pricing", "diagram-view"])
    assert.equal(blockMarkdown(kind, {}), null);
});

test("blk/ references: only ::block takes one, and ::block takes nothing else", () => {
  assert.deepEqual(documentReferenceOf(`blk/${ID}`), {
    form: "blk",
    blockId: ID,
  });
  for (const bad of [
    `blk/${ID.toUpperCase()}`,
    `blk/${ID}/x`,
    "blk/",
    `blk/${ID}#a`,
  ])
    assert.equal(documentReferenceOf(bad), null, bad);
  assert.deepEqual(directiveSpecOf("block"), {
    keys: ["ref", "internal"],
    required: ["ref"],
    enums: {},
    container: false,
  });
  const body = [
    `::block{ref="blk/${ID}"}`,
    `::diagram{ref="ws/${OTHER}"}`,
    `::block{ref="blk/${ID}" internal=true}`,
    `::block{ref="blk/${OTHER}"}`,
    "",
  ].join("\n");
  const parsed = parseDocumentBody(body);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(parsed.directives[0].ref, { form: "blk", blockId: ID });
  assert.deepEqual(referencedBlocks(parsed), [
    { blockId: ID, directives: [0, 2] },
    { blockId: OTHER, directives: [3] },
  ]);
  // A blk/ reference is never a ws/ or catalog/ target.
  assert.deepEqual(referencedTargets(parsed), {
    documents: [{ documentId: OTHER, directives: [1] }],
    catalog: [],
  });
});

test("blk/ references: malformed or misplaced references are bad-ref, ::block is a leaf", () => {
  const diagnostics = (text) =>
    parseDocumentBody(text).diagnostics.map((d) => [
      d.code,
      d.severity,
      d.message,
    ]);
  assert.deepEqual(diagnostics(`::block{ref="ws/${ID}"}\n`), [
    [
      "bad-ref",
      "error",
      "block takes a reference blk/<block id>, not a ws/ reference.",
    ],
  ]);
  assert.deepEqual(diagnostics(`::block{ref="blk/${ID}/x"}\n`), [
    [
      "bad-ref",
      "error",
      "A blk/ reference is blk/ followed by one block id and nothing else.",
    ],
  ]);
  assert.deepEqual(diagnostics("::block{ref=chart-1}\n"), [
    ["bad-ref", "error", "block takes a reference blk/<block id>."],
  ]);
  assert.deepEqual(diagnostics(`::diagram{ref="blk/${ID}"}\n`), [
    [
      "bad-ref",
      "error",
      "diagram takes a reference ws/<document id>, not a blk/ reference.",
    ],
  ]);
  assert.deepEqual(diagnostics(`::catalog{ref="blk/${ID}"}\n`), [
    [
      "bad-ref",
      "error",
      "catalog takes a reference catalog/<pack>/<entry>, not a blk/ reference.",
    ],
  ]);
  assert.equal(
    parseDocumentBody("::block\n").diagnostics[0].code,
    "missing-prop",
  );
  assert.equal(
    parseDocumentBody(`:::block{ref="blk/${ID}"}\nx\n:::\n`).diagnostics[0]
      .code,
    "wrong-type",
  );
  // The ws/ and catalog/ wording predating DG-165 is unchanged.
  assert.deepEqual(diagnostics(`::diagram{ref="catalog/aws/s3"}\n`), [
    [
      "bad-ref",
      "error",
      "diagram takes a reference ws/<document id>, not a catalog/ reference.",
    ],
  ]);
});
