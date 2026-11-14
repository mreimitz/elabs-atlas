import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DOCUMENT_KINDS,
  DOCUMENT_KIND_IDS,
  RESEARCH_TOPIC_CHOICE_SEVERITY,
  documentKind,
  fieldDiagnostic,
  frontMatterDiagnostics,
} from "../../server/managed/document-kinds.mjs";
import {
  frontMatterOf,
  inspectDocument,
} from "../../server/managed/document-inspection.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";

// DG-140 step 1: the document kinds are the optional `kind:` of a document's
// front matter. A known kind requires its fields; each missing, empty,
// wrongly typed or out-of-range field, and an unknown kind, is one `error`
// diagnostic over the front-matter block. Without `kind:` nothing changes.
const contract = JSON.parse(
  readFileSync(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const DIAGNOSTIC = contract.components.schemas.Diagnostic.properties;

const VALID = {
  "solution-design": {
    title: "Acme lakehouse",
    customer: "Acme",
    audience: "customer",
  },
  "reference-architecture": {
    title: "Acme Cloud analytics",
    product: "Acme Cloud",
  },
  "product-description": {
    title: "Acme Relay Cloud",
    product: "Acme Relay Cloud",
    audience: "internal",
  },
  research: {
    type: "Research Topic",
    title: "Document asset",
    description: "How documents fit into Atlas.",
    tags: ["documents", "markdown"],
    status: "active",
  },
  // DG-255 (RS-20 contract §1).
  "customer-story": {
    title: "From reactive responses to proactive actions",
    customer: "Village Roadshow Group",
    industry: "Entertainment",
    audience: "customer",
  },
  // DG-260: a project's release notes need only a title.
  "release-notes": { title: "Atlas releases" },
};
const PLACEHOLDERS = {
  "solution-design": {
    title: "{{title}}",
    customer: "{{customer}}",
    audience: "customer",
  },
  "reference-architecture": { title: "{{title}}", product: "{{product}}" },
  "product-description": {
    title: "{{title}}",
    product: "{{product}}",
    audience: "customer",
  },
  // DG-146: `type` and `status` are fixed choices, so (as `audience`) a value, not a placeholder.
  research: {
    type: "Research Topic",
    title: "{{title}}",
    description: "{{description}}",
    tags: ["{{tag}}"],
    status: "planned",
  },
  "customer-story": {
    title: "{{title}}",
    customer: "{{customer}}",
    industry: "{{industry}}",
    audience: "customer",
  },
  "release-notes": { title: "{{title}}" },
};

// Raw YAML values per field type, each with the one diagnostic it must give.
// `undefined` leaves the field out; `""` writes `name:` with no value (null).
const CASES = {
  text: [
    [undefined, "missing-field"],
    ["", "missing-field"],
    ["~", "missing-field"],
    ['""', "missing-field"],
    ['"   "', "missing-field"],
    ["42", "wrong-field-type"],
    ["0.1", "wrong-field-type"],
    ["true", "wrong-field-type"],
    ["[a]", "wrong-field-type"],
    ["[]", "wrong-field-type"],
    ["{a: 1}", "wrong-field-type"],
  ],
  "one-of": [
    [undefined, "missing-field"],
    ["", "missing-field"],
    ["null", "missing-field"],
    ["''", "missing-field"],
    ['" "', "missing-field"],
    ["partner", "not-in-enum"],
    ["Customer", "not-in-enum"],
    ['"{{audience}}"', "not-in-enum"],
    ["3", "not-in-enum"],
    ["false", "not-in-enum"],
    ["[customer]", "not-in-enum"],
    ["{customer: 1}", "not-in-enum"],
  ],
  // DG-146: a one-of field with an `outside` severity (the research topic's `type` and
  // `status`): a text outside its values is `not-in-enum` at that severity, anything else that
  // is not text stays `wrong-field-type`.
  "one-of-outside": [
    [undefined, "missing-field"],
    ["", "missing-field"],
    ["null", "missing-field"],
    ["''", "missing-field"],
    ['" "', "missing-field"],
    ["draft", "not-in-enum"],
    ["Research Note", "not-in-enum"],
    ['"{{status}}"', "not-in-enum"],
    ["3", "wrong-field-type"],
    ["false", "wrong-field-type"],
    ["[planned]", "wrong-field-type"],
    ["{planned: 1}", "wrong-field-type"],
  ],
  "text-list": [
    [undefined, "missing-field"],
    ["", "missing-field"],
    ["~", "missing-field"],
    ["[]", "missing-field"],
    ["documents", "wrong-field-type"],
    ['""', "wrong-field-type"],
    ["3", "wrong-field-type"],
    ["true", "wrong-field-type"],
    ["[3]", "wrong-field-type"],
    ['[""]', "wrong-field-type"],
    ["[a, '  ']", "wrong-field-type"],
    ["[a, [b]]", "wrong-field-type"],
    ["[a, {b: 1}]", "wrong-field-type"],
    ["{a: b}", "wrong-field-type"],
  ],
};

const yamlLines = (fields) =>
  Object.entries(fields)
    .filter(([, raw]) => raw !== undefined)
    .map(([name, raw]) => (raw === "" ? `${name}:` : `${name}: ${raw}`));
const document = (fields, body = "# Body\n\nText.\n") =>
  `---\n${yamlLines(fields).join("\n")}\n---\n${body}`;
/** The fields of `values` written as YAML (strings as JSON, lists as flow). */
const asYaml = (values) =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      JSON.stringify(value),
    ]),
  );
const blockOf = (text) => {
  const front = frontMatterOf(text);
  return [front.start, front.end];
};

test("the registry holds the four kinds RS-10 ships, the customer story (DG-255), then release notes (DG-260), in order", () => {
  assert.deepEqual(DOCUMENT_KIND_IDS, [
    "solution-design",
    "reference-architecture",
    "product-description",
    "research",
    "customer-story",
    "release-notes",
  ]);
  assert.deepEqual(
    DOCUMENT_KINDS.map((k) => k.id),
    DOCUMENT_KIND_IDS,
  );
  assert.deepEqual(
    DOCUMENT_KINDS.map((k) => k.label),
    [
      "Solution design",
      "Reference architecture",
      "Product description",
      "Research",
      "Customer story",
      "Release notes",
    ],
  );
  assert.deepEqual(
    DOCUMENT_KINDS.map((k) => k.exportStyle),
    [
      "customer-cover",
      "internal-reference",
      "customer-brochure",
      "internal-report",
      "customer-cover",
      "internal-report",
    ],
  );
  assert.deepEqual(
    DOCUMENT_KINDS.map((k) => k.sections.length),
    [7, 7, 5, 5, 6, 0],
  );
  // DG-255 (RS-20 contract §1): the customer story's sections, in order.
  assert.deepEqual(
    documentKind("customer-story").sections.map((s) => s.title),
    [
      "Summary",
      "Challenge",
      "Approach",
      "Results",
      "What this means",
      "Questions",
    ],
  );
  // DG-260: release notes are made by a project's own flow, never offered
  // by the Document step; every other kind is.
  assert.deepEqual(
    DOCUMENT_KINDS.filter((k) => k.offered === false).map((k) => k.id),
    ["release-notes"],
  );
  assert.deepEqual(
    DOCUMENT_KINDS.map((k) => k.fields.map((f) => `${f.name}:${f.type}`)),
    [
      ["title:text", "customer:text", "audience:one-of"],
      ["title:text", "product:text"],
      ["title:text", "product:text", "audience:one-of"],
      [
        "type:one-of",
        "title:text",
        "description:text",
        "tags:text-list",
        "status:one-of",
      ],
      ["title:text", "customer:text", "industry:text", "audience:one-of"],
      ["title:text"],
    ],
  );
  for (const kind of DOCUMENT_KINDS) {
    assert.ok(kind.description.trim(), kind.id);
    for (const field of kind.fields)
      if (field.type === "one-of")
        assert.deepEqual(
          field.values,
          {
            audience: ["customer", "internal"],
            // DG-146: the research topic's fixed choices.
            type: ["Research Topic"],
            status: ["planned", "active", "blocked", "done", "archived"],
          }[field.name],
        );
    for (const section of kind.sections) {
      assert.ok(section.title.trim() && section.guidance.trim(), kind.id);
      assert.deepEqual(Object.keys(section), ["title", "guidance"]);
    }
    assert.equal(
      new Set(kind.sections.map((s) => s.title)).size,
      kind.sections.length,
    );
  }
  assert.deepEqual(
    documentKind("solution-design").sections.map((s) => s.title),
    [
      "Executive summary",
      "Current landscape",
      "Target architecture",
      "Data flows",
      "Security and governance",
      "Delivery approach",
      "Next steps",
    ],
  );
  assert.equal(
    documentKind("research").sections[0].guidance,
    "State the question this research answers.",
  );
});

test("documentKind finds only the four ids", () => {
  for (const kind of DOCUMENT_KINDS) assert.equal(documentKind(kind.id), kind);
  for (const other of [
    "doc",
    "Solution-design",
    " research",
    "constructor",
    "toString",
    "__proto__",
    "",
    undefined,
    null,
    3,
    ["research"],
  ])
    assert.equal(documentKind(other), undefined, String(other));
});

test("the registry is deeply frozen and the module imports only the research bundle rules", () => {
  const walk = (value, at) => {
    if (value && typeof value === "object") {
      assert.ok(Object.isFrozen(value), at);
      for (const [key, inner] of Object.entries(value))
        walk(inner, `${at}.${key}`);
    }
  };
  walk(DOCUMENT_KINDS, "DOCUMENT_KINDS");
  walk(DOCUMENT_KIND_IDS, "DOCUMENT_KIND_IDS");
  assert.throws(() => {
    DOCUMENT_KINDS[0].fields.push({ name: "x", type: "text" });
  }, TypeError);
  assert.throws(() => {
    documentKind("research").sections[0].title = "x";
  }, TypeError);
  const source = readFileSync(
    new URL("../../server/managed/document-kinds.mjs", import.meta.url),
    "utf8",
  );
  // DG-146: its one import is the pure, browser-safe research bundle module, for the topic's
  // fixed choices.
  assert.deepEqual(
    [...source.matchAll(/^\s*import\b.*$/gm)].map((m) => m[0]),
    ['import { RESEARCH_BUNDLE_RULES } from "./research-bundle.mjs";'],
  );
  assert.doesNotMatch(source, /\bimport\s*\(|\brequire\s*\(/);
  assert.equal([...source.matchAll(/\bfrom\s+["']/g)].length, 1);
});

test("each kind is valid with its required fields and with placeholders", () => {
  for (const values of [VALID, PLACEHOLDERS])
    for (const kind of DOCUMENT_KINDS) {
      const fields = values[kind.id];
      assert.deepEqual(
        frontMatterDiagnostics({ kind: kind.id, ...fields }),
        [],
        kind.id,
      );
      const text = document({ kind: kind.id, ...asYaml(fields) });
      assert.deepEqual(
        inspectDocument(text),
        { valid: true, diagnostics: [] },
        text,
      );
    }
  // Plain YAML scalars read as the same strings.
  assert.deepEqual(
    inspectDocument(
      document({
        kind: "research",
        type: "Research Topic",
        title: "Document asset",
        description: "How documents fit",
        tags: "\n  - documents\n  - markdown",
        status: "active",
      }),
    ),
    { valid: true, diagnostics: [] },
  );
});

test("one diagnostic per missing, empty, wrongly typed or out-of-range field", () => {
  const seen = new Set();
  for (const kind of DOCUMENT_KINDS)
    for (const field of kind.fields)
      for (const [raw, code] of CASES[
        field.outside ? "one-of-outside" : field.type
      ]) {
        const fields = {
          kind: kind.id,
          ...asYaml(VALID[kind.id]),
          [field.name]: raw,
        };
        const text = document(fields);
        const result = inspectDocument(text);
        const at = `${kind.id}.${field.name} = ${raw}`;
        // DG-146: a text outside the topic's choices has the field's `outside` severity.
        const severity =
          field.outside && code === "not-in-enum" ? field.outside : "error";
        assert.equal(result.valid, severity !== "error", at);
        assert.equal(result.diagnostics.length, 1, at);
        const [diagnostic] = result.diagnostics;
        assert.deepEqual(
          {
            stage: diagnostic.stage,
            code: diagnostic.code,
            severity: diagnostic.severity,
            path: diagnostic.path,
            range: diagnostic.range,
          },
          {
            stage: "dialect",
            code,
            severity,
            path: field.name,
            range: blockOf(text),
          },
          at,
        );
        assert.ok(
          diagnostic.message.includes(kind.label.toLowerCase()) &&
            diagnostic.message.includes(`\`${field.name}\``),
          diagnostic.message,
        );
        assert.ok(diagnostic.message.length <= 2000);
        if (code === "not-in-enum")
          assert.match(
            diagnostic.message,
            field.name === "audience"
              ? /`customer` or `internal`/
              : field.name === "type"
                ? /`Research Topic`/
                : /`planned`, `active`, `blocked`, `done` or `archived`/,
          );
        seen.add(code);
      }
  assert.deepEqual([...seen].sort(), [
    "missing-field",
    "not-in-enum",
    "wrong-field-type",
  ]);
});

test("missing fields are reported in the kind's field order, kind first", () => {
  assert.deepEqual(
    frontMatterDiagnostics({ kind: "solution-design" }).map((d) => d.path),
    ["title", "customer", "audience"],
  );
  assert.deepEqual(
    frontMatterDiagnostics({
      kind: "research",
      tags: "x",
      status: 3,
    }).map((d) => [d.path, d.code]),
    [
      ["type", "missing-field"],
      ["title", "missing-field"],
      ["description", "missing-field"],
      ["tags", "wrong-field-type"],
      ["status", "wrong-field-type"],
    ],
  );
  assert.deepEqual(
    frontMatterDiagnostics({ kind: "solution-design" }),
    frontMatterDiagnostics({ kind: "solution-design" }),
  );
  // A field inherited rather than written is not in the front matter.
  const inherited = Object.assign(Object.create({ customer: "Acme" }), {
    kind: "solution-design",
    title: "T",
    audience: "customer",
  });
  assert.deepEqual(
    frontMatterDiagnostics(inherited).map((d) => [d.path, d.code]),
    [["customer", "missing-field"]],
  );
});

test("an unknown kind is not-in-enum and a non-string kind wrong-field-type", () => {
  for (const raw of ["memo", "Solution-Design", '""', "doc", "toString"]) {
    const text = document({ kind: raw, title: "3" });
    const result = inspectDocument(text);
    assert.equal(result.valid, false, raw);
    assert.equal(result.diagnostics.length, 1, raw);
    const [diagnostic] = result.diagnostics;
    assert.equal(diagnostic.code, "not-in-enum");
    assert.equal(diagnostic.path, "kind");
    assert.equal(diagnostic.severity, "error");
    assert.equal(diagnostic.stage, "dialect");
    assert.deepEqual(diagnostic.range, blockOf(text));
    for (const id of DOCUMENT_KIND_IDS)
      assert.ok(diagnostic.message.includes(`\`${id}\``), diagnostic.message);
  }
  for (const raw of ["3", "true", "[solution-design]", "{a: 1}"]) {
    const result = inspectDocument(document({ kind: raw }));
    assert.deepEqual(
      result.diagnostics.map((d) => [d.path, d.code, d.severity]),
      [["kind", "wrong-field-type", "error"]],
      raw,
    );
    assert.equal(result.valid, false);
  }
});

test("extra fields are ignored and documents without a kind stay valid", () => {
  assert.deepEqual(
    inspectDocument(
      document({
        kind: "solution-design",
        ...asYaml(VALID["solution-design"]),
        author: "3",
        version: "0.1",
        product: "[]",
        tags: "{a: 1}",
      }),
    ),
    { valid: true, diagnostics: [] },
  );
  for (const text of [
    "",
    "# Notes\n\nkind: solution-design\n",
    "---\n---\n# Body\n",
    "---\n# only a comment\n---\n",
    "---\ntitle: 3\naudience: partner\ntags: x\n---\nBody\n",
    "---\nkind:\ntitle: 3\n---\n",
    "---\nkind: ~\n---\n",
    "# Title\n\n---\nkind: memo\n---\n",
  ])
    assert.deepEqual(
      inspectDocument(text),
      { valid: true, diagnostics: [] },
      text,
    );
  for (const value of [null, undefined, [], ["kind"], "kind", 3, {}])
    assert.deepEqual(frontMatterDiagnostics(value), [], String(value));
  // Front matter that is not a mapping keeps its own single diagnostic.
  assert.deepEqual(
    inspectDocument("---\n- kind: memo\n---\n").diagnostics.map((d) => d.code),
    ["wrong-type"],
  );
  assert.deepEqual(
    inspectDocument("---\nkind: [memo\n---\n").diagnostics.map((d) => d.code),
    ["yaml-syntax"],
  );
});

test("inspection adds the kind diagnostics over the front-matter block", () => {
  const text =
    "﻿---\r\nkind: product-description\r\ntitle: Acme Cloud\r\naudience: partner\r\n---\r\n# What it is\r\n";
  const result = inspectDocument(text);
  assert.equal(result.valid, false);
  const block = [1, text.indexOf("# What it is")];
  assert.deepEqual(blockOf(text), block);
  assert.deepEqual(
    result.diagnostics.map(({ stage, code, severity, path, range }) => ({
      stage,
      code,
      severity,
      path,
      range,
    })),
    [
      {
        stage: "dialect",
        code: "missing-field",
        severity: "error",
        path: "product",
        range: block,
      },
      {
        stage: "dialect",
        code: "not-in-enum",
        severity: "error",
        path: "audience",
        range: block,
      },
    ],
  );
  assert.equal(
    result.diagnostics[0].message,
    "A product description document needs `product` in its front matter.",
  );
  // A control character is still reported first, then the kind's problems.
  const both = inspectDocument("---\nkind: research\n---\nBell\u0007\n");
  assert.deepEqual(
    both.diagnostics.map((d) => d.code),
    [
      "content-unreadable",
      "missing-field",
      "missing-field",
      "missing-field",
      "missing-field",
      "missing-field",
    ],
  );
});

test("every code, stage and severity is in the contract's Diagnostic enums", () => {
  const diagnostics = [
    ...frontMatterDiagnostics({ kind: "memo" }),
    ...frontMatterDiagnostics({ kind: 3 }),
    ...frontMatterDiagnostics({ kind: "research", tags: "x" }),
    ...frontMatterDiagnostics({ kind: "solution-design", audience: "x" }),
  ];
  assert.deepEqual([...new Set(diagnostics.map((d) => d.code))].sort(), [
    "missing-field",
    "not-in-enum",
    "wrong-field-type",
  ]);
  for (const d of diagnostics) {
    assert.ok(DIAGNOSTIC.code.enum.includes(d.code), d.code);
    assert.ok(DIAGNOSTIC.stage.enum.includes(d.stage), d.stage);
    assert.ok(DIAGNOSTIC.severity.enum.includes(d.severity), d.severity);
    assert.ok(
      d.message.length >= DIAGNOSTIC.message.minLength &&
        d.message.length <= DIAGNOSTIC.message.maxLength,
    );
    assert.deepEqual(Object.keys(d), [
      "stage",
      "code",
      "severity",
      "path",
      "message",
    ]);
  }
});

test("the committed solution-design template is a valid document of its kind", () => {
  const text = readFileSync(
    new URL("../../workspace/templates/solution-design.md", import.meta.url),
    "utf8",
  );
  assert.match(text, /^---\nkind: solution-design\n/);
  assert.deepEqual(inspectDocument(text), { valid: true, diagnostics: [] });
});

test("DG-255: the committed customer-story template is a valid document with the kind's sections", () => {
  const text = readFileSync(
    new URL("../../workspace/templates/customer-story.md", import.meta.url),
    "utf8",
  );
  assert.match(text, /^---\nkind: customer-story\n/);
  assert.deepEqual(inspectDocument(text), { valid: true, diagnostics: [] });
  assert.deepEqual(
    [...text.matchAll(/^# (.+)$/gm)].map((m) => m[1]),
    documentKind("customer-story").sections.map((s) => s.title),
  );
});

test("the save path's content inspection refuses publication of a kind problem", async () => {
  const adapter = createContentCompatibility({
    loadEngine() {
      throw new Error("the engine must not load for a doc");
    },
  });
  const text = document({ kind: "solution-design", title: '"Acme"' });
  const inspection = await adapter.inspectContent({
    kind: "doc",
    yamlText: text,
  });
  assert.equal(inspection.yamlText, text);
  assert.equal(inspection.status, "invalid");
  assert.equal(inspection.canPublish, false);
  assert.deepEqual(
    inspection.issues.map((d) => [d.path, d.code, d.severity, d.range]),
    [
      ["customer", "missing-field", "error", blockOf(text)],
      ["audience", "missing-field", "error", blockOf(text)],
    ],
  );
  const fixed = await adapter.inspectContent({
    kind: "doc",
    yamlText: document({
      kind: "solution-design",
      ...asYaml(PLACEHOLDERS["solution-design"]),
    }),
  });
  assert.equal(fixed.status, "valid");
  assert.equal(fixed.canPublish, true);
});

test("the research topic's choice severity is the one constant, and switching it to error makes the revision invalid", () => {
  assert.equal(RESEARCH_TOPIC_CHOICE_SEVERITY, "warning");
  const research = documentKind("research");
  const choices = research.fields.filter((f) => f.type === "one-of");
  assert.deepEqual(
    choices.map((f) => [f.name, f.outside]),
    [
      ["type", RESEARCH_TOPIC_CHOICE_SEVERITY],
      ["status", RESEARCH_TOPIC_CHOICE_SEVERITY],
    ],
  );
  // The validity rule inspectDocument applies: no error-severity diagnostic.
  const validWith = (diagnostic) => diagnostic.severity !== "error";
  for (const field of choices) {
    const outside = field.name === "type" ? "Research Note" : "draft";
    const now = fieldDiagnostic(research, field, outside);
    assert.equal(now.code, "not-in-enum");
    assert.equal(now.severity, RESEARCH_TOPIC_CHOICE_SEVERITY);
    assert.equal(validWith(now), true);
    const strict = fieldDiagnostic(
      research,
      { ...field, outside: "error" },
      outside,
    );
    assert.deepEqual(strict, { ...now, severity: "error" });
    assert.equal(validWith(strict), false);
    // The in-choice value and the missing or non-text cases do not move.
    assert.equal(fieldDiagnostic(research, field, field.values[0]), null);
    for (const f of [field, { ...field, outside: "error" }]) {
      assert.equal(fieldDiagnostic(research, f, "").code, "missing-field");
      assert.equal(fieldDiagnostic(research, f, "").severity, "error");
      assert.equal(fieldDiagnostic(research, f, 3).code, "wrong-field-type");
      assert.equal(fieldDiagnostic(research, f, 3).severity, "error");
    }
  }
  // End to end with the real table: the outside status saves as valid.
  const text = (status) =>
    `---\nkind: research\ntype: Research Topic\ntitle: T\ndescription: D\ntags: [a]\nstatus: ${status}\n---\n# T\n`;
  assert.equal(inspectDocument(text("planned")).diagnostics.length, 0);
  const warned = inspectDocument(text("draft"));
  assert.equal(warned.valid, true);
  assert.deepEqual(
    warned.diagnostics.map((d) => [d.code, d.severity, d.path]),
    [["not-in-enum", RESEARCH_TOPIC_CHOICE_SEVERITY, "status"]],
  );
});
