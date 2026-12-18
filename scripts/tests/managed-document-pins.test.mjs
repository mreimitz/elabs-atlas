import assert from "node:assert/strict";
import test from "node:test";
import {
  directiveAccepts,
  elementIdsOf,
  findKindOf,
  MAX_DOCUMENT_PINS,
  nodeProblem,
  partProblem,
  REFERENCE_MESSAGES,
  referenceDiagnostic,
  referenceRefusal,
  sectionProblem,
  stepProblem,
  wrongKindMessage,
} from "../../server/managed/document-pins.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import { safeYaml } from "../../server/managed/safe-yaml.mjs";
import { createSourceSelection } from "../../server/managed/source-selection.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { contentRepositories } from "../../server/managed/repositories/content.mjs";
import { STORY_WRONG_KIND } from "../../server/managed/story-references.mjs";
import { PROFILE_MESSAGES } from "../../server/managed/profile-checks.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const ID = "0b0e4a8a-6f43-4f7e-9a39-4c3f7f1a2b3c";
const directive = (line) => parseDocumentBody(`${line}\n`).directives[0];

test("diagram, story and element take a diagram or a component only", () => {
  for (const line of [
    `::diagram{ref=ws/${ID}}`,
    `::story{ref=ws/${ID} step=st-abc}`,
    `::element{ref=ws/${ID} node=api}`,
  ]) {
    const d = directive(line);
    assert.equal(directiveAccepts(d, "diagram"), true, line);
    assert.equal(directiveAccepts(d, "component"), true, line);
    assert.equal(directiveAccepts(d, "doc"), false, line);
    assert.equal(directiveAccepts(d, "catalog-entry"), false, line);
    assert.equal(wrongKindMessage(d), REFERENCE_MESSAGES.wrongKind.diagram);
  }
});

test("include takes a document, or a diagram or component with part=documentation", () => {
  const plain = directive(`::include{ref=ws/${ID}}`);
  assert.equal(directiveAccepts(plain, "doc"), true);
  assert.equal(directiveAccepts(plain, "diagram"), false);
  assert.equal(directiveAccepts(plain, "component"), false);
  const docs = directive(`::include{ref=ws/${ID} part=documentation}`);
  assert.equal(directiveAccepts(docs, "diagram"), true);
  assert.equal(directiveAccepts(docs, "component"), true);
  assert.equal(directiveAccepts(docs, "doc"), true);
  const path = directive(`::include{ref=ws/${ID} part=notes/a}`);
  assert.equal(directiveAccepts(path, "diagram"), false);
  assert.equal(directiveAccepts(plain, "catalog-entry"), false);
  assert.equal(wrongKindMessage(plain), REFERENCE_MESSAGES.wrongKind.include);
  assert.equal(directiveAccepts({ name: "catalog" }, "diagram"), false);
});

test("DG-261: ::project takes a project file only, with its own wrong-kind message", () => {
  for (const line of [
    `::project{ref=ws/${ID}}`,
    `::project{ref=ws/${ID} show=name}`,
  ]) {
    const d = directive(line);
    assert.equal(directiveAccepts(d, "project"), true, line);
    for (const kind of [
      "diagram",
      "component",
      "doc",
      "image",
      "catalog-entry",
      "story",
    ])
      assert.equal(directiveAccepts(d, kind), false, `${line} ${kind}`);
    assert.equal(
      wrongKindMessage(d),
      "::project takes a project file, not this kind of item.",
    );
  }
  // No other directive takes a project file.
  for (const line of [
    `::diagram{ref=ws/${ID}}`,
    `::story{ref=ws/${ID}}`,
    `::element{ref=ws/${ID} node=a}`,
    `::include{ref=ws/${ID}}`,
    `::include{ref=ws/${ID} part=documentation}`,
  ])
    assert.equal(directiveAccepts(directive(line), "project"), false, line);
});

test("DG-258: ::product takes a product file only; ::include takes one with part=documentation", () => {
  for (const line of [
    `::product{ref=ws/${ID}}`,
    `::product{ref=ws/${ID} show=icon}`,
    `::product{ref=ws/${ID} show=name}`,
  ]) {
    const d = directive(line);
    assert.equal(directiveAccepts(d, "product"), true, line);
    for (const kind of [
      "diagram",
      "component",
      "doc",
      "image",
      "catalog-entry",
      "story",
      "project",
    ])
      assert.equal(directiveAccepts(d, kind), false, `${line} ${kind}`);
    assert.equal(
      wrongKindMessage(d),
      "::product takes a product file, not this kind of item.",
    );
  }
  // ::project never takes a product file, nor a figure directive.
  for (const line of [
    `::project{ref=ws/${ID}}`,
    `::diagram{ref=ws/${ID}}`,
    `::story{ref=ws/${ID}}`,
    `::element{ref=ws/${ID} node=a}`,
    `::include{ref=ws/${ID}}`,
    `::include{ref=ws/${ID} part=notes/a}`,
  ])
    assert.equal(directiveAccepts(directive(line), "product"), false, line);
  // A product's documentation is included through its file (RS-22 contract §10).
  assert.equal(
    directiveAccepts(
      directive(`::include{ref=ws/${ID} part=documentation}`),
      "product",
    ),
    true,
  );
  assert.equal(
    wrongKindMessage(directive(`::include{ref=ws/${ID}}`)),
    "::include takes a document, or a diagram, component or product with part=documentation.",
  );
});

test("element ids: nested mappings with a string id, outside story and the top level", () => {
  const read = safeYaml(`id: top
title: T
nodes:
  - id: api
    label: API
  - id: tenant
    ref: ws/${ID}
    children:
      - id: db
groups:
  g1: { id: grp }
story:
  steps:
    - id: st-abc
      title: one
`);
  assert.equal(read.ok, true);
  const ids = elementIdsOf(read.value);
  assert.deepEqual([...ids.keys()].sort(), ["api", "db", "grp", "tenant"]);
  assert.equal(ids.get("tenant"), `ws/${ID}`);
  assert.equal(ids.get("api"), null);
  assert.equal(nodeProblem(ids, "api"), null);
  assert.equal(nodeProblem(ids, "db"), null);
  assert.equal(nodeProblem(ids, "tenant.qca"), null);
  assert.equal(nodeProblem(ids, "nope"), REFERENCE_MESSAGES.nodeMissing);
  assert.equal(nodeProblem(ids, "top"), REFERENCE_MESSAGES.nodeMissing);
  assert.equal(nodeProblem(ids, "st-abc"), REFERENCE_MESSAGES.nodeMissing);
  assert.equal(nodeProblem(ids, "api.x"), REFERENCE_MESSAGES.nodeNotQualified);
  assert.deepEqual([...elementIdsOf(null).keys()], []);
  assert.deepEqual([...elementIdsOf(["x"]).keys()], []);
});

test("step: present, missing, and the id-less fix-it", () => {
  assert.equal(stepProblem({ ids: ["st-abc"], idless: 2 }, "st-abc"), null);
  assert.equal(
    stepProblem({ ids: ["st-abc"], idless: 0 }, "st-xyz"),
    REFERENCE_MESSAGES.stepMissing,
  );
  assert.equal(
    stepProblem({ ids: [], idless: 3 }, "st-xyz"),
    REFERENCE_MESSAGES.stepIdless,
  );
  assert.match(REFERENCE_MESSAGES.stepIdless, /save the diagram once/);
});

test("section: a heading id of the pinned document", () => {
  const { headings } = parseDocumentBody("# One {#s-one}\n\n## Two\n");
  assert.equal(sectionProblem(headings, "s-one"), null);
  assert.equal(
    sectionProblem(headings, "s-two"),
    REFERENCE_MESSAGES.sectionMissing,
  );
});

test("DG-146 part: a part path of the pinned document, never documentation", () => {
  const bundle = [
    "---",
    "kind: research",
    "---",
    "# Topic",
    "",
    '::part{path="notes/a"}',
    "---",
    "title: A",
    "---",
    "A.",
    "",
    '::part{path="notes/a/b"}',
    "---",
    "title: B",
    "---",
    "B.",
  ].join("\n");
  const { parts } = parseDocumentBody(bundle, documentBodyStart(bundle));
  assert.equal(partProblem(parts, "notes/a"), null);
  assert.equal(partProblem(parts, "notes/a/b"), null);
  for (const missing of ["notes/gone", "notes", "documentation"])
    assert.equal(
      partProblem(parts, missing),
      REFERENCE_MESSAGES.partMissing,
      missing,
    );
  // A document that is not a bundle has no part.
  assert.equal(
    partProblem(parseDocumentBody("# One\n").parts, "notes/a"),
    REFERENCE_MESSAGES.partMissing,
  );
  // Fixed text: it never quotes the path.
  assert.ok(!REFERENCE_MESSAGES.partMissing.includes("notes"));
});

test("diagnostics: stage dependency, a copied range, fixed messages", () => {
  const range = [3, 9];
  const d = referenceDiagnostic(
    "ref-missing",
    "error",
    REFERENCE_MESSAGES.missing,
    range,
  );
  assert.deepEqual(d, {
    severity: "error",
    stage: "dependency",
    code: "ref-missing",
    message: REFERENCE_MESSAGES.missing,
    range: [3, 9],
  });
  assert.notEqual(d.range, range);
  assert.equal(
    "range" in referenceDiagnostic("ref-cycle", "error", "x", undefined),
    false,
  );
  assert.equal(MAX_DOCUMENT_PINS, 99);
  assert.match(REFERENCE_MESSAGES.publishFirst, /publish/);
  assert.match(REFERENCE_MESSAGES.publishFirst, /shared folder/);
  for (const message of [
    REFERENCE_MESSAGES.missing,
    REFERENCE_MESSAGES.self,
    REFERENCE_MESSAGES.tooMany,
    REFERENCE_MESSAGES.publishFirst,
  ])
    assert.ok(message.length > 0 && message.length <= 2000);
});

/**
 * A document create's derivation (capture with a `doc` completion) against a
 * fake transaction: `get` answers tx.documents.get, `load` the policy loader.
 * DG-178: the tenant has no added or retired design pieces.
 */
function deriveWith({
  get,
  load,
  parentPins,
  text = `::diagram{ref=ws/${ID}}\n`,
  catalogKnows,
  kind = "doc",
  actor = {},
  now = Date.now(),
  blockTargets,
  documentId = null,
}) {
  const selector = createSourceSelection({
    context: {
      settings: { tenantId: "11111111-1111-4111-8111-111111111111" },
      load:
        load ??
        (async () => {
          throw new StoreError("not-found");
        }),
      decide() {},
    },
  });
  return selector.capture(
    {
      documents: { get },
      designChanges: { fold: async () => null, pieceRows: async () => [] },
      // A story's template: none published (its references are derived all the same).
      presentationTemplates: { publications: async () => [] },
    },
    {
      actor,
      state: { now },
      selections: [],
      completion: { kind, yamlText: text },
      ...(catalogKnows ? { catalogKnows } : {}),
      ...(parentPins || blockTargets || documentId
        ? {
            references: {
              documentId,
              excludePrivate: true,
              parentPins: parentPins ?? [],
              ...(blockTargets ? { blockTargets } : {}),
            },
          }
        : {}),
    },
  );
}
const failing = (code) => async () => {
  throw new StoreError(code);
};
const targetRow = async () => ({
  id: ID,
  kind: "diagram",
  publicationId: null,
  headRevisionId: "22222222-2222-4222-8222-222222222222",
});

test("DG-137: store failures during a derivation propagate; they never read as ref-missing", async () => {
  for (const code of [
    "unavailable",
    "read-budget-exceeded",
    "capacity-exceeded",
    "store-unavailable",
    "transaction-retry-required",
    "transaction-closed",
    "authentication-required",
  ]) {
    await assert.rejects(
      deriveWith({ get: failing(code) }),
      (e) => e instanceof StoreError && e.code === code,
      `documents.get ${code}`,
    );
    await assert.rejects(
      deriveWith({ get: targetRow, load: failing(code) }),
      (e) => e instanceof StoreError && e.code === code,
      `policy load ${code}`,
    );
  }
});

test("DG-137: an unknown, unreadable or unpinnable target is ref-missing, or keeps the parent's pin", async () => {
  const missing = [
    [
      "error",
      "ref-missing",
      // DG-331: the use, the reference as written and the finder call.
      `Directive 0 (::diagram ref="ws/${ID}"): ${REFERENCE_MESSAGES.missing} To find one you may use, use find with kind=diagram.`,
      [0, `::diagram{ref=ws/${ID}}`.length],
    ],
  ];
  for (const options of [
    { get: failing("not-found") },
    { get: failing("invalid-input") },
    { get: targetRow, load: failing("not-found") },
    { get: targetRow, load: failing("forbidden") },
    { get: async () => ({ ...(await targetRow()), kind: "unknown-kind" }) },
  ]) {
    const captured = await deriveWith(options);
    assert.deepEqual(
      captured.referenceDiagnostics.map((d) => [
        d.severity,
        d.code,
        d.message,
        d.range,
      ]),
      missing,
    );
    assert.deepEqual(captured.dependencies, []);
  }
  const pin = {
    reference: `ws/${ID}`,
    kind: "diagram",
    documentId: ID,
    revisionId: "33333333-3333-4333-8333-333333333333",
    contentHash: `sha256:${"a".repeat(64)}`,
    hashMeaning: "yaml-bytes",
    authority: { type: "direct" },
  };
  const kept = await deriveWith({
    get: failing("not-found"),
    parentPins: [pin],
  });
  assert.deepEqual(kept.referenceDiagnostics, []);
  assert.deepEqual(kept.dependencies, [pin]);
  assert.notEqual(kept.dependencies[0], pin);
});

test("DG-554: ::chart-asset takes a chart only; no other directive takes a chart", () => {
  for (const line of [
    `::chart-asset{ref=ws/${ID}}`,
    `::chart-asset{ref=ws/${ID} caption="Q3" width=50% align=right}`,
  ]) {
    const d = directive(line);
    assert.equal(directiveAccepts(d, "chart"), true, line);
    for (const kind of [
      "diagram",
      "component",
      "doc",
      "image",
      "catalog-entry",
      "story",
      "project",
      "product",
      "whiteboard",
    ])
      assert.equal(directiveAccepts(d, kind), false, `${line} ${kind}`);
    assert.equal(
      wrongKindMessage(d),
      "::chart-asset takes a chart, not this kind of item.",
    );
  }
  for (const line of [
    `::diagram{ref=ws/${ID}}`,
    `::story{ref=ws/${ID}}`,
    `::element{ref=ws/${ID} node=a}`,
    `::include{ref=ws/${ID}}`,
    `::include{ref=ws/${ID} part=documentation}`,
    `::project{ref=ws/${ID}}`,
    `::product{ref=ws/${ID}}`,
  ])
    assert.equal(directiveAccepts(directive(line), "chart"), false, line);
});

// DG-540: a document shows a whiteboard by ::whiteboard, whole or scoped.
test("DG-540: ::whiteboard takes a whiteboard only; no other directive takes a whiteboard", () => {
  for (const line of [
    `::whiteboard{ref="ws/${ID}"}`,
    `::whiteboard{ref="ws/${ID}" scope="frame:f1"}`,
    `::whiteboard{ref="ws/${ID}" scope="steps:s1,s2" caption="Plan"}`,
  ]) {
    const d = directive(line);
    assert.equal(directiveAccepts(d, "whiteboard"), true, line);
    for (const kind of [
      "diagram",
      "component",
      "doc",
      "image",
      "catalog-entry",
      "story",
      "project",
      "product",
      "chart",
    ])
      assert.equal(directiveAccepts(d, kind), false, `${line} ${kind}`);
    assert.equal(
      wrongKindMessage(d),
      "::whiteboard takes a whiteboard, not this kind of item.",
    );
    assert.equal(findKindOf(d), "whiteboard", line);
  }
  for (const line of [
    `::diagram{ref=ws/${ID}}`,
    `::story{ref=ws/${ID}}`,
    `::element{ref=ws/${ID} node=a}`,
    `::include{ref=ws/${ID}}`,
    `::project{ref=ws/${ID}}`,
    `::product{ref=ws/${ID}}`,
    `::chart-asset{ref=ws/${ID}}`,
  ])
    assert.equal(directiveAccepts(directive(line), "whiteboard"), false, line);
});

// DG-331: reference refusals name the use, the reference and the finder ----

test("DG-331: the find kind of each use", () => {
  const kinds = [
    [`::diagram{ref=ws/${ID}}`, "diagram"],
    [`::story{ref=ws/${ID} step=st-abc}`, "story"],
    [`::element{ref=ws/${ID} node=api}`, "element"],
    [`::include{ref=ws/${ID}}`, "include"],
    [`::include{ref=ws/${ID} section=s-abc}`, "section"],
    [`::include{ref=ws/${ID} part=documentation}`, "any"],
    [`::project{ref=ws/${ID}}`, "project"],
    [`::product{ref=ws/${ID}}`, "product"],
    [`::chart-asset{ref=ws/${ID}}`, "chart"],
    ["::catalog{ref=catalog/aws/s3}", "catalog"],
    [`::scene{ref=ws/${ID} scene=intro}`, "any"],
  ];
  for (const [line, kind] of kinds)
    assert.equal(findKindOf(directive(line)), kind, line);
  assert.equal(findKindOf({ image: true }), "image");
  assert.equal(findKindOf(undefined), "any");
});

test("DG-331: a refusal names the directive index, the reference as written and find", () => {
  const parsed = parseDocumentBody(
    `# Title {#s-abc}\n\nText.\n\n::catalog{ref=catalog/aws/s3}\n\n::include{ref=ws/${ID} section=s-xyz}\n`,
  );
  const message = referenceRefusal(REFERENCE_MESSAGES.missing, {
    index: 1,
    directive: parsed.directives[1],
  });
  assert.equal(
    message,
    `Directive 1 (::include ref="ws/${ID}"): ${REFERENCE_MESSAGES.missing} To find one you may use, use find with kind=section.`,
  );
  assert.equal(
    referenceRefusal(REFERENCE_MESSAGES.wrongKind.image, {
      image: true,
      reference: `ws/${ID}`,
    }),
    `The Markdown image "ws/${ID}": ${REFERENCE_MESSAGES.wrongKind.image} To find one you may use, use find with kind=image.`,
  );
  // The reference is quoted as JSON, so the author's text cannot close the quote.
  assert.match(
    referenceRefusal("x", {
      index: 0,
      directive: { name: "diagram", attributes: { ref: 'a"b' } },
    }),
    /ref="a\\"b"/,
  );
  for (const text of [message, REFERENCE_MESSAGES.trashed])
    assert.ok(text.length > 0 && text.length <= 2000);
  assert.doesNotMatch(
    `${message} ${REFERENCE_MESSAGES.trashed} ${REFERENCE_MESSAGES.catalogMissing}`,
    /reference_search|catalog_search/,
  );
});

/** A readable target of `kind` through its publication (the fake policy allows every read). */
const readableAs = (kind) => {
  const PUB = "44444444-4444-4444-8444-444444444444",
    REV = "55555555-5555-4555-8555-555555555555";
  return {
    get: async () => ({
      id: ID,
      kind,
      publicationId: PUB,
      headRevisionId: REV,
      deletedAt: null,
    }),
    load: async (_tx, _actor, _state, action) => {
      if (action !== "publication.read") throw new StoreError("not-found");
      return {
        publications: { [PUB]: { id: PUB, documentId: ID, revisionId: REV } },
        revisions: {
          [REV]: {
            id: REV,
            documentId: ID,
            yaml: "# Shared\n",
            dependencies: [],
          },
        },
        documents: {
          [ID]: { id: ID, kind, publicationId: PUB, visibility: "shared" },
        },
      };
    },
  };
};

test("DG-331: a wrong-kind ref-invalid names the directive, the reference and find", async () => {
  const text = `Intro\n\n::include{ref=ws/${ID}}\n\n::diagram{ref=ws/${ID}}\n\n![pic](ws/${ID})\n`;
  const captured = await deriveWith({ ...readableAs("doc"), text });
  const errors = captured.referenceDiagnostics.filter(
    (d) => d.severity === "error",
  );
  assert.deepEqual(
    errors.map((d) => [d.code, d.message, text.slice(...d.range)]),
    [
      [
        "ref-invalid",
        `Directive 1 (::diagram ref="ws/${ID}"): ${REFERENCE_MESSAGES.wrongKind.diagram} To find one you may use, use find with kind=diagram.`,
        `::diagram{ref=ws/${ID}}`,
      ],
      [
        "ref-invalid",
        `The Markdown image "ws/${ID}": ${REFERENCE_MESSAGES.wrongKind.image} To find one you may use, use find with kind=image.`,
        `ws/${ID}`,
      ],
    ],
  );
});

test("DG-331: an unknown, unreadable or trashed-unreadable target reads the same, with the use and find", async () => {
  const text = `::include{ref=ws/${ID} section=s-abc}\n\n![pic](ws/${ID})\n`;
  const expected = [
    `Directive 0 (::include ref="ws/${ID}"): ${REFERENCE_MESSAGES.missing} To find one you may use, use find with kind=section.`,
    `The Markdown image "ws/${ID}": ${REFERENCE_MESSAGES.missing} To find one you may use, use find with kind=image.`,
  ];
  for (const options of [
    { get: failing("not-found") },
    { get: targetRow, load: failing("not-found") },
    // In the Trash, but the person may not read its last publication: still the same.
    {
      get: async () => ({
        ...(await targetRow()),
        kind: "doc",
        publicationId: "44444444-4444-4444-8444-444444444444",
        deletedAt: new Date(0).toISOString(),
      }),
      load: failing("not-found"),
    },
  ]) {
    const captured = await deriveWith({ ...options, text });
    assert.deepEqual(
      captured.referenceDiagnostics.map((d) => [d.severity, d.code, d.message]),
      expected.map((message) => ["error", "ref-missing", message]),
    );
  }
});

test("DG-331: a ::catalog line naming no entry of the saver's catalog is a ref-missing warning at its ref", async () => {
  const text =
    "::catalog{ref=catalog/aws/s3}\n\n::catalog{ref=catalog/aws/nothing-here}\n";
  const known = new Set(["aws/s3"]);
  const captured = await deriveWith({
    text,
    get: failing("not-found"),
    catalogKnows: (name) => known.has(name),
  });
  assert.deepEqual(
    captured.referenceDiagnostics.map((d) => [
      d.severity,
      d.code,
      d.message,
      text.slice(...d.range),
    ]),
    [
      [
        "warning",
        "ref-missing",
        `Directive 1 (::catalog ref="catalog/aws/nothing-here"): ${REFERENCE_MESSAGES.catalogMissing} To find one you may use, use find with kind=catalog.`,
        "catalog/aws/nothing-here",
      ],
    ],
  );
  // Without the saver's catalog (no seam, or it could not be read) nothing is checked.
  const unchecked = await deriveWith({ text, get: failing("not-found") });
  assert.deepEqual(unchecked.referenceDiagnostics, []);
});

// DG-331: a story's and a profile file's refusals name the use, the reference and find too.
const LIB = "aaaaaaaa-1111-4111-8111-bbbbbbbbbbbb";
const storyText = (scene, link) => `---
kind: customer-pitch
template: corporate
title: Host
story:
  scenes:
    - type: slide
      id: s-open
    - type: ${scene}
      id: sc-arch
      ref: ws/${ID}
  sections:
    - link: ${link}
      id: in-first
      title: "Governance"
      exits:
        done: s-open
---

--- {#s-open}
# Opening
`;

test("DG-331: a story's missing reference names the scene or section, the reference and find, at its text", async () => {
  const text = storyText("diagram", `ws/${LIB}#se-gov`);
  const captured = await deriveWith({
    kind: "story",
    text,
    get: failing("not-found"),
  });
  assert.deepEqual(
    captured.referenceDiagnostics.map((d) => [
      d.code,
      d.message,
      d.range ? text.slice(...d.range) : null,
    ]),
    [
      [
        "ref-missing",
        `The diagram scene "sc-arch" (ref="ws/${ID}"): ${REFERENCE_MESSAGES.missing} To find one you may use, use find with kind=diagram.`,
        `ws/${ID}`,
      ],
      [
        "ref-missing",
        `The shared section "in-first" (ref="ws/${LIB}#se-gov"): ${REFERENCE_MESSAGES.missing} To find one you may use, use find with kind=any.`,
        `ws/${LIB}#se-gov`,
      ],
    ],
  );
});

test("DG-331: a story scene naming the wrong kind names the scene, the reference and find", async () => {
  for (const [scene, kind, label] of [
    ["diagram", "diagram", "diagram scene"],
    ["image", "image", "image scene"],
  ]) {
    const text = storyText(scene, `ws/${ID}#se-gov`);
    const captured = await deriveWith({
      ...readableAs("doc"),
      kind: "story",
      text,
    });
    const scenes = captured.referenceDiagnostics.filter((d) =>
      d.message.startsWith(`The ${label}`),
    );
    assert.deepEqual(
      scenes.map((d) => [d.code, d.message, text.slice(...d.range)]),
      [
        [
          "ref-invalid",
          `The ${label} "sc-arch" (ref="ws/${ID}"): ${STORY_WRONG_KIND[scene]} To find one you may use, use find with kind=${kind}.`,
          `ws/${ID}`,
        ],
      ],
      scene,
    );
  }
});

test("DG-331: a profile file's missing or wrong-kind reference names the key, the reference and find", async () => {
  const text = `kind: project\nname: P\nslug: p\ntype: software\nabout: ws/${ID}\n`;
  const tail = ` Reference: "ws/${ID}". To find one you may use, use find with kind=include.`;
  const missing = await deriveWith({
    kind: "project",
    text,
    get: failing("not-found"),
  });
  assert.deepEqual(
    missing.referenceDiagnostics.map((d) => [d.code, d.message]),
    [["ref-missing", `${PROFILE_MESSAGES.missing("about")}${tail}`]],
  );
  const wrong = await deriveWith({
    ...readableAs("diagram"),
    kind: "project",
    text,
  });
  assert.equal(wrong.referenceDiagnostics.length, 1);
  const [d] = wrong.referenceDiagnostics;
  assert.equal(d.code, "ref-invalid");
  assert.ok(d.message.startsWith("`about` names a document"), d.message);
  assert.ok(d.message.endsWith(tail), d.message);
});

test("DG-331: a story's publish-first refusal comes once per accepted use, never for a wrong-kind use", async () => {
  // A private head with no publication, the saver its author: readable as a draft.
  const f = fixture();
  const HEAD = "66666666-6666-4666-8666-666666666666";
  const copy = {
    ...f.facts.documents.copy,
    id: ID,
    publicationId: null,
    headRevisionId: HEAD,
  };
  f.facts.documents[ID] = copy;
  f.facts.revisions[HEAD] = {
    ...f.facts.revisions.r4,
    id: HEAD,
    documentId: ID,
    yaml: "kind: diagram\n",
  };
  const text = `---
kind: customer-pitch
template: corporate
title: Host
story:
  scenes:
    - type: slide
      id: s-open
    - type: diagram
      id: sc-arch
      ref: ws/${ID}
    - type: image
      id: sc-pic
      ref: ws/${ID}
---

--- {#s-open}
# Opening
`;
  const captured = await deriveWith({
    kind: "story",
    text,
    actor: f.actors.alice,
    now: NOW,
    parentPins: [],
    get: async () => ({ ...copy, publicationId: null }),
    load: async () => f.facts,
  });
  const first = captured.referenceDiagnostics.filter((d) =>
    d.message.includes(REFERENCE_MESSAGES.publishFirst),
  );
  assert.deepEqual(
    first.map((d) => [d.code, d.message.slice(0, 32)]),
    [["ref-invalid", 'The diagram scene "sc-arch" (ref']],
  );
  assert.equal(
    captured.referenceDiagnostics.filter((d) =>
      d.message.startsWith('The image scene "sc-pic"'),
    ).length,
    1,
  );
});

// DG-165: a diagram view block's target, pinned as a ::diagram target is.
const BLOCK = "66666666-6666-4666-8666-666666666666";
const BLOCK_TWO = "77777777-7777-4777-8777-777777777777";
const blockLine = (id = BLOCK) => `::block{ref="blk/${id}"}`;
const viewTargets = (documentId = ID, blockId = BLOCK) => [
  {
    blockId,
    blockRevisionId: "88888888-8888-4888-8888-888888888888",
    documentId,
  },
];

test("DG-165: a save pins a diagram view block's target, one pin with a ::diagram of it, in order of first use", async () => {
  const text = `${blockLine()}\n\n::diagram{ref=ws/${ID}}\n\n${blockLine(BLOCK_TWO)}\n`;
  const captured = await deriveWith({
    ...readableAs("diagram"),
    text,
    blockTargets: [...viewTargets(), ...viewTargets(ID, BLOCK_TWO)],
  });
  assert.deepEqual(
    captured.referenceDiagnostics.filter((d) => d.severity === "error"),
    [],
  );
  assert.deepEqual(
    captured.dependencies.map((d) => [d.reference, d.kind, d.authority.type]),
    [[`ws/${ID}`, "diagram", "publication"]],
  );
  // Without the block targets, the block names nothing (the base behaviour).
  const alone = await deriveWith({
    ...readableAs("diagram"),
    text: `${blockLine()}\n`,
  });
  assert.deepEqual(alone.dependencies, []);
  const pinned = await deriveWith({
    ...readableAs("component"),
    text: `${blockLine()}\n`,
    blockTargets: viewTargets(),
  });
  assert.deepEqual(
    pinned.dependencies.map((d) => d.reference),
    [`ws/${ID}`],
  );
});

test("DG-165: a diagram view block's target of the wrong kind is ref-invalid at the ::block head, naming the block", async () => {
  const text = `# Doc\n\n${blockLine()}\n`;
  const captured = await deriveWith({
    ...readableAs("doc"),
    text,
    blockTargets: viewTargets(),
  });
  assert.deepEqual(
    captured.referenceDiagnostics.map((d) => [
      d.code,
      d.message,
      text.slice(...d.range),
    ]),
    [
      [
        "ref-invalid",
        `Directive 0 (::block ref="blk/${BLOCK}", a diagram view with ref="ws/${ID}"): ${REFERENCE_MESSAGES.wrongKind.diagramView} To find one you may use, use find with kind=diagram.`,
        blockLine(),
      ],
    ],
  );
  assert.deepEqual(captured.dependencies, []);
});

test("DG-165: a diagram view block's missing or unreadable target is ref-missing at the ::block head", async () => {
  const text = `${blockLine()}\n`;
  for (const options of [
    { get: failing("not-found") },
    { get: targetRow, load: failing("not-found") },
  ]) {
    const captured = await deriveWith({
      ...options,
      text,
      blockTargets: viewTargets(),
    });
    assert.deepEqual(
      captured.referenceDiagnostics.map((d) => [
        d.code,
        d.message,
        text.slice(...d.range),
      ]),
      [
        [
          "ref-missing",
          `Directive 0 (::block ref="blk/${BLOCK}", a diagram view with ref="ws/${ID}"): ${REFERENCE_MESSAGES.missing} To find one you may use, use find with kind=diagram.`,
          blockLine(),
        ],
      ],
    );
    assert.deepEqual(captured.dependencies, []);
  }
});

test("DG-165: a diagram view block naming the document itself is ref-cycle at the ::block head", async () => {
  const text = `${blockLine()}\n`;
  const captured = await deriveWith({
    ...readableAs("diagram"),
    text,
    documentId: ID,
    blockTargets: viewTargets(),
  });
  assert.deepEqual(
    captured.referenceDiagnostics.map((d) => [
      d.code,
      d.message,
      text.slice(...d.range),
    ]),
    [
      [
        "ref-cycle",
        `Directive 0 (::block ref="blk/${BLOCK}", a diagram view with ref="ws/${ID}"): ${REFERENCE_MESSAGES.self} To find one you may use, use find with kind=diagram.`,
        blockLine(),
      ],
    ],
  );
  assert.deepEqual(captured.dependencies, []);
});

test("DG-165: a diagram view block past the pin limit is out-of-range at the ::block head, naming the block", async () => {
  const id = (prefix, n) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const many = Array.from({ length: MAX_DOCUMENT_PINS }, (_, n) => n + 1);
  const facts = { publications: {}, revisions: {}, documents: {} };
  for (const n of [...many, MAX_DOCUMENT_PINS + 1]) {
    const doc = id("d0000000", n),
      pub = id("e0000000", n),
      rev = id("f0000000", n);
    facts.publications[pub] = { id: pub, documentId: doc, revisionId: rev };
    facts.revisions[rev] = {
      id: rev,
      documentId: doc,
      yaml: `diagram: "1"\n`,
      dependencies: [],
    };
    facts.documents[doc] = {
      id: doc,
      kind: "diagram",
      publicationId: pub,
      visibility: "shared",
    };
  }
  const last = id("d0000000", MAX_DOCUMENT_PINS + 1);
  const text = `${many.map((n) => `::diagram{ref=ws/${id("d0000000", n)}}`).join("\n\n")}\n\n${blockLine()}\n`;
  const captured = await deriveWith({
    text,
    get: async (documentId) => {
      const n = Number(documentId.slice(-12));
      return {
        id: documentId,
        kind: "diagram",
        publicationId: id("e0000000", n),
        headRevisionId: id("f0000000", n),
        deletedAt: null,
      };
    },
    load: async (_tx, _actor, _state, action) => {
      if (action !== "publication.read") throw new StoreError("not-found");
      return facts;
    },
    blockTargets: viewTargets(last),
  });
  assert.equal(captured.dependencies.length, MAX_DOCUMENT_PINS);
  assert.deepEqual(
    captured.referenceDiagnostics
      .filter((d) => d.severity === "error")
      .map((d) => [d.code, d.message, text.slice(...d.range)]),
    [
      [
        "out-of-range",
        `Directive ${MAX_DOCUMENT_PINS} (::block ref="blk/${BLOCK}", a diagram view with ref="ws/${last}"): ${REFERENCE_MESSAGES.tooMany} To find one you may use, use find with kind=diagram.`,
        blockLine(),
      ],
    ],
  );
});

test("DG-554: the store writes a chart pin; an unknown pin kind is still refused", async () => {
  const hash = `sha256:${"a".repeat(64)}`;
  const inserted = [];
  const tx = {
    write() {},
    async query(text, values) {
      if (text.startsWith("SELECT content_hash FROM revisions"))
        return { rows: [{ content_hash: hash }] };
      if (text.startsWith("INSERT INTO revision_dependencies"))
        inserted.push(values);
      return { rows: [] };
    },
  };
  const { dependencies } = contentRepositories(tx);
  const pin = (kind) => ({
    reference: `ws/${ID}`,
    kind,
    documentId: ID,
    revisionId: ID,
    contentHash: hash,
  });
  // Before the fix the store refused `chart` (invalid-input), so a document placing a chart
  // could not be saved (400 invalid-request).
  await dependencies.add(ID, pin("chart"));
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0][2], "chart");
  assert.equal(inserted[0][6], "yaml-bytes");
  // DG-539: a story's whiteboard scene pins its board the same way.
  await dependencies.add(ID, pin("whiteboard"));
  assert.equal(inserted.length, 2);
  assert.equal(inserted[1][2], "whiteboard");
  await assert.rejects(
    dependencies.add(ID, pin("spreadsheet")),
    (error) => error instanceof StoreError && error.code === "invalid-input",
  );
  assert.equal(inserted.length, 2);
});

// DG-574: charts that belong to the document being saved ----

const PARENT = "99999999-9999-4999-8999-999999999999";
const CHART_HEAD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHART_PUBLISHED = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CHART_PUBLICATION = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

/**
 * Shared chart `ID` of `parentId`, published at `published` and since saved at
 * CHART_HEAD; Bob, who writes in its folder, saves. `drafts: false` refuses the head.
 */
function ownedChart({
  parentId = PARENT,
  published = CHART_PUBLISHED,
  drafts = true,
} = {}) {
  const f = fixture();
  const record = (id, kind, options) =>
    (f.facts.documents[id] = {
      ...f.facts.documents.copy,
      lineage: null,
      visibility: "shared",
      id,
      kind,
      ...options,
    });
  for (const id of new Set([PARENT, parentId].filter(Boolean)))
    record(id, "doc", {});
  const chart = record(ID, "chart", {
    parentDocumentId: parentId,
    headRevisionId: CHART_HEAD,
    publicationId: published && CHART_PUBLICATION,
  });
  for (const id of [CHART_HEAD, CHART_PUBLISHED])
    f.facts.revisions[id] = {
      ...f.facts.revisions.r4,
      id,
      documentId: ID,
      yaml: "chart: 1\n",
    };
  if (published)
    f.facts.publications[CHART_PUBLICATION] = {
      id: CHART_PUBLICATION,
      documentId: ID,
      revisionId: published,
    };
  return {
    actor: f.actors.bob,
    now: NOW,
    get: async () => chart,
    load: async (_tx, _actor, _state, action) => {
      if (action === "reference.read" && !drafts)
        throw new StoreError("not-found");
      return f.facts;
    },
  };
}
const chartPins = async (options, documentId = PARENT) => {
  const captured = await deriveWith({
    ...options,
    documentId,
    text: `::chart-asset{ref=ws/${ID}}\n`,
  });
  return captured.dependencies.map((d) => [
    d.kind,
    d.revisionId,
    d.authority.type,
  ]);
};

test("DG-574: a save pins the document's own chart at its last saved state, also when an earlier one is published", async () => {
  assert.deepEqual(await chartPins(ownedChart()), [
    ["chart", CHART_HEAD, "direct"],
  ]);
  // Never published: the head as well.
  assert.deepEqual(await chartPins(ownedChart({ published: null })), [
    ["chart", CHART_HEAD, "direct"],
  ]);
  // The head is the published state: pinned as that publication.
  assert.deepEqual(await chartPins(ownedChart({ published: CHART_HEAD })), [
    ["chart", CHART_HEAD, "publication"],
  ]);
  // A saver who may not read the draft gets the publication, never a refusal.
  assert.deepEqual(await chartPins(ownedChart({ drafts: false })), [
    ["chart", CHART_PUBLISHED, "publication"],
  ]);
});

test("DG-574: a chart of the library or of another document is pinned at its publication, and so is any chart in a new document", async () => {
  const published = [["chart", CHART_PUBLISHED, "publication"]];
  assert.deepEqual(await chartPins(ownedChart({ parentId: null })), published);
  assert.deepEqual(
    await chartPins(
      ownedChart({ parentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }),
    ),
    published,
  );
  // A new document has no ID yet; it must not match a chart without a parent.
  assert.deepEqual(
    await chartPins(ownedChart({ parentId: null }), null),
    published,
  );
});
