/**
 * DG-138 step 1: the override pin shape. The container listing and save rule
 * (server/managed/document-overrides.mjs), the shared source text
 * (src/spec/override-source.ts), and the client guard and API schema of a
 * resolved embed's `override`.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { runnerImport } from "vite";
import {
  deriveOverrideBases,
  overrideContainers,
  overrideEngineOf,
  overrideHash,
  overrideSourceHash,
  overrideSourceHashes,
} from "../../server/managed/document-overrides.mjs";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const engine = await load("src/spec/override-source.ts");
const guard = await load("src/managed/document-embeds.ts");

const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b2";
const R1 = "00000000-0000-4000-8000-000000000101";
const R2 = "00000000-0000-4000-8000-000000000102";
const lines = (...l) => l.join("\n");
const sha = (text) =>
  `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;

const DIAGRAM = lines(
  'diagram: "1"',
  "title: Orders",
  "zones:",
  "  - id: shop",
  "    description: The shop zone",
  "    children:",
  "      - { id: api, description: Takes orders }",
  "  - id: back",
  "nodes:",
  "  - { id: db }",
  "flows:",
  "  - api -> db",
  "story:",
  "  steps:",
  "    - id: st-one",
  "      title: First",
  "      targets: [api]",
  "      text: The order arrives",
  "    - id: st-two",
  "      title: Second",
  "      targets: [db]",
  "",
);

test("containers: key, occurrence and body hash; leaves, catalog and include ignored", () => {
  const doc = lines(
    "# Doc",
    "",
    `::diagram{ref=ws/${A}}`,
    `:::story{ref=ws/${A} step=st-one}`,
    "My step text",
    ":::",
    `:::story{ref=ws/${A} step=st-one}`,
    "Again",
    ":::",
    `:::element{ref=ws/${A} node=api}`,
    "",
    ":::",
    `:::diagram{ref=ws/${B}}`,
    "Caption ü",
    ":::",
    ":::catalog{ref=catalog/aws/s3}",
    "Not an override",
    ":::",
    ":::internal",
    "x",
    ":::",
    `::include{ref=ws/${B}}`,
    `:::element{ref=ws/${A} node=tenant.qca}`,
    "Inner",
    ":::",
    "",
  );
  const list = overrideContainers(doc);
  assert.deepEqual(
    list.map((c) => [c.directive, c.reference, c.fragment, c.occurrence]),
    [
      ["story", `ws/${A}`, "st-one", 0],
      ["story", `ws/${A}`, "st-one", 1],
      ["element", `ws/${A}`, "api", 0],
      ["diagram", `ws/${B}`, "", 0],
      ["element", `ws/${A}`, "tenant.qca", 0],
    ],
  );
  for (const c of list) {
    assert.equal(c.bodyHash, sha(c.body));
    assert.match(c.bodyHash, /^sha256:[0-9a-f]{64}$/);
  }
  assert.match(list[0].body, /^My step text\n?$/);
  assert.match(list[3].body, /^Caption ü\n?$/);
  assert.equal(list[0].index, 1);
  assert.equal(overrideHash("ü"), sha("ü"));
});

test("containers: only the first 60 embeds count", () => {
  const leaves = Array.from({ length: 60 }, () => `::diagram{ref=ws/${A}}`);
  const doc = lines(
    `:::diagram{ref=ws/${A}}`,
    "first",
    ":::",
    ...leaves.slice(1),
    `:::diagram{ref=ws/${A}}`,
    "61st",
    ":::",
    "",
  );
  assert.deepEqual(
    overrideContainers(doc).map((c) => c.body.trim()),
    ["first"],
  );
});

test("overrideSourceText: each directive, missing step, missing element and qualified id", () => {
  const d = engine.readOverrideSource(DIAGRAM);
  assert.ok(d);
  assert.equal(engine.overrideSourceText(d, "diagram"), "Orders");
  assert.equal(engine.overrideSourceText(d, "diagram", "api"), "Orders");
  assert.equal(engine.overrideSourceText(d, "story"), "Orders");
  assert.equal(
    engine.overrideSourceText(d, "story", "st-one"),
    "The order arrives",
  );
  assert.equal(engine.overrideSourceText(d, "story", "st-two"), "");
  assert.equal(engine.overrideSourceText(d, "story", "st-nope"), null);
  assert.equal(engine.overrideSourceText(d, "element", "api"), "Takes orders");
  assert.equal(
    engine.overrideSourceText(d, "element", "shop"),
    "The shop zone",
  );
  assert.equal(engine.overrideSourceText(d, "element", "db"), "");
  assert.equal(engine.overrideSourceText(d, "element", "back"), "");
  assert.equal(engine.overrideSourceText(d, "element", "nope"), null);
  assert.equal(engine.overrideSourceText(d, "element", "shop.api"), null);
  assert.equal(engine.overrideSourceText(d, "element"), null);
  const untitled = engine.readOverrideSource('diagram: "1"\nnodes: []\n');
  assert.equal(engine.overrideSourceText(untitled, "diagram"), "");
  assert.equal(engine.overrideSourceText(untitled, "story", "st-one"), null);
});

test("overrideSourceHash: the hash of the source text, null when unreadable or absent", async () => {
  const at = (directive, fragment) =>
    overrideSourceHash(engine, DIAGRAM, { directive, fragment });
  assert.equal(await at("story", "st-one"), sha("The order arrives"));
  assert.equal(await at("diagram", ""), sha("Orders"));
  assert.equal(await at("element", "api"), sha("Takes orders"));
  assert.equal(await at("story", "st-nope"), null);
  assert.equal(await at("element", "shop.api"), null);
  for (const bad of [
    "diagram: [unclosed",
    "title: not a diagram\n",
    'diagram: "1"\ntitle: &t Orders\nnodes: [{ id: a, label: *t }]\n',
    `diagram: "1"\ntitle: ${"x".repeat(3_000_000)}\n`,
    42,
  ])
    assert.equal(
      await overrideSourceHash(engine, bad, { directive: "diagram" }),
      null,
    );
  // A content service exposes the engine through overrideEngine(); one without it hashes nothing.
  assert.equal(
    await overrideSourceHash({ overrideEngine: async () => engine }, DIAGRAM, {
      directive: "diagram",
    }),
    sha("Orders"),
  );
  assert.equal(
    await overrideSourceHash({}, DIAGRAM, { directive: "diagram" }),
    null,
  );
  assert.equal(await overrideEngineOf({}), null);
  assert.equal(await overrideEngineOf(null), null);
  assert.equal(
    await overrideEngineOf({ overrideEngine: async () => engine }),
    engine,
  );
  // The memo reads each part revision once.
  let reads = 0;
  const counting = {
    ...engine,
    readOverrideSource: (t) => (reads++, engine.readOverrideSource(t)),
  };
  const hashes = overrideSourceHashes(counting);
  assert.equal(
    await hashes(R1, DIAGRAM, { directive: "story", fragment: "st-one" }),
    sha("The order arrives"),
  );
  assert.equal(
    await hashes(R1, DIAGRAM, { directive: "diagram", fragment: "" }),
    sha("Orders"),
  );
  assert.equal(reads, 1);
});

test("save rule: carry on an equal body, renew on an edit, keep a kept pin's row", async () => {
  const doc = lines(
    `:::story{ref=ws/${A} step=st-one}`,
    "Mine",
    ":::",
    `:::diagram{ref=ws/${B}}`,
    "Caption",
    ":::",
    "",
  );
  const [story, caption] = overrideContainers(doc);
  const hashes = overrideSourceHashes(engine);
  const pins = new Map([
    [story.index, { revisionId: R2, yamlText: DIAGRAM }],
    [caption.index, { kept: true }],
  ]);
  const fresh = await deriveOverrideBases({
    containers: [story, caption],
    pins,
    parentRows: [],
    hashes,
  });
  assert.deepEqual(fresh, [
    {
      directive: "story",
      reference: `ws/${A}`,
      fragment: "st-one",
      occurrence: 0,
      bodyHash: story.bodyHash,
      sourceHash: sha("The order arrives"),
      basisRevisionId: R2,
    },
    {
      directive: "diagram",
      reference: `ws/${B}`,
      fragment: "",
      occurrence: 0,
      bodyHash: caption.bodyHash,
      sourceHash: null,
      basisRevisionId: null,
    },
  ]);
  const old = sha("then");
  const parentRows = [
    { ...fresh[0], sourceHash: old, basisRevisionId: R1 },
    {
      ...fresh[1],
      bodyHash: sha("older caption"),
      sourceHash: old,
      basisRevisionId: R1,
    },
  ];
  const same = await deriveOverrideBases({
    containers: [story, caption],
    pins,
    parentRows,
    hashes,
  });
  // Equal body: the parent's row unchanged. Kept pin, edited body: the parent's basis, new body.
  assert.deepEqual(same, [
    parentRows[0],
    { ...parentRows[1], bodyHash: caption.bodyHash },
  ]);
  const edited = overrideContainers(doc.replace("Mine", "Mine, edited"));
  const renewed = await deriveOverrideBases({
    containers: edited,
    pins,
    parentRows,
    hashes,
  });
  assert.equal(renewed[0].basisRevisionId, R2);
  assert.equal(renewed[0].sourceHash, sha("The order arrives"));
  assert.equal(renewed[0].bodyHash, edited[0].bodyHash);
  // A container whose reference gets no pin gets no row.
  assert.deepEqual(
    await deriveOverrideBases({
      containers: [story],
      pins: new Map(),
      parentRows,
      hashes,
    }),
    [],
  );
});

test("restore rule: a restored body keeps the basis it was written against", async () => {
  const doc = lines(`:::story{ref=ws/${A} step=st-one}`, "Mine", ":::", "");
  const [story] = overrideContainers(doc);
  const hashes = overrideSourceHashes(engine);
  const key = {
    directive: "story",
    reference: `ws/${A}`,
    fragment: "st-one",
    occurrence: 0,
  };
  // The head edited the body against R2; the restored revision wrote this body against R1.
  const head = {
    ...key,
    bodyHash: sha("edited"),
    sourceHash: sha("The order arrives"),
    basisRevisionId: R2,
  };
  const restored = {
    ...key,
    bodyHash: story.bodyHash,
    sourceHash: sha("then"),
    basisRevisionId: R1,
  };
  const fresh = new Map([[story.index, { revisionId: R2, yamlText: DIAGRAM }]]);
  assert.deepEqual(
    await deriveOverrideBases({
      containers: [story],
      pins: fresh,
      parentRows: [head],
      matchRows: [restored],
      hashes,
    }),
    [restored],
  );
  // Without the restored rows the save would take the pinned revision's text as the basis.
  assert.deepEqual(
    await deriveOverrideBases({
      containers: [story],
      pins: fresh,
      parentRows: [head],
      hashes,
    }),
    [
      {
        ...restored,
        sourceHash: sha("The order arrives"),
        basisRevisionId: R2,
      },
    ],
  );
  // A kept pin matches the restored row exactly too; only a body matching neither set takes
  // the head's row by key.
  const kept = new Map([[story.index, { kept: true }]]);
  assert.deepEqual(
    await deriveOverrideBases({
      containers: [story],
      pins: kept,
      parentRows: [head],
      matchRows: [restored],
      hashes,
    }),
    [restored],
  );
  const [other] = overrideContainers(doc.replace("Mine", "Other"));
  assert.deepEqual(
    await deriveOverrideBases({
      containers: [other],
      pins: kept,
      parentRows: [head],
      matchRows: [restored],
      hashes,
    }),
    [{ ...head, bodyHash: other.bodyHash }],
  );
  // An equal body in both sets: the head's row wins.
  assert.deepEqual(
    await deriveOverrideBases({
      containers: [story],
      pins: fresh,
      parentRows: [{ ...head, bodyHash: story.bodyHash }],
      matchRows: [restored],
      hashes,
    }),
    [{ ...head, bodyHash: story.bodyHash }],
  );
});

const body = (override) => ({
  view: "live",
  documentId: A,
  revisionId: R1,
  publicationId: null,
  changedSinceApproval: 0,
  embeds: [
    {
      directive: 0,
      name: "story",
      reference: `ws/${B}`,
      status: "published",
      target: {
        documentId: B,
        kind: "diagram",
        title: "Orders",
        revisionId: R2,
        publicationId: R1,
      },
      ...(override === undefined ? {} : { override }),
    },
  ],
  // DG-145: every DocumentReferences answer lists its images (none here).
  images: [],
});

test("guard and schema: override accepted exactly, unknown keys refused", () => {
  const schema = JSON.parse(
    readFileSync(`${root}schema/managed-api.v1.json`, "utf8"),
  );
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  ajv.addSchema(schema, "api");
  const valid = ajv.compile({
    $ref: "api#/components/schemas/DocumentReferences",
  });
  const good = [
    undefined,
    { sourceChanged: false },
    { sourceChanged: true },
    { sourceChanged: true, basisRevisionId: R1 },
    { sourceChanged: true, basisPublicationId: R2 },
  ];
  for (const override of good) {
    assert.ok(valid(body(override)), JSON.stringify(valid.errors));
    const parsed = guard.parseDocumentReferences(body(override));
    assert.deepEqual(parsed.embeds[0].override, override);
  }
  const bad = [
    {},
    { sourceChanged: "yes" },
    { sourceChanged: true, basisRevisionId: "nope" },
    { sourceChanged: true, extra: 1 },
    { sourceChanged: true, basisRevisionId: R1, sourceText: "then" },
    { sourceChanged: true, basisPublicationId: "nope" },
    { sourceChanged: true, basisRevisionId: R1, basisPublicationId: R2 },
    null,
    [],
  ];
  for (const override of bad) {
    assert.equal(valid(body(override)), false, JSON.stringify(override));
    assert.throws(() => guard.parseDocumentReferences(body(override)));
  }
});

/**
 * The resolver's `override` over an in-memory context: document A's revision R1 overrides
 * step st-one of part B, written against B's revision R2 ("then"); B's current publication
 * shows "The order arrives". `allow(action, resource)` answers each basis check: true, false
 * (a policy refusal) or a StoreError code to throw.
 */
async function basisFor(allow, publications = [R2], partYaml = DIAGRAM) {
  const PUB = "00000000-0000-4000-8000-0000000000c3",
    CURRENT = "00000000-0000-4000-8000-000000000103";
  const text = lines(`:::story{ref=ws/${B} step=st-one}`, "Mine", ":::", "");
  const [story] = overrideContainers(text);
  const facts = {
    documents: { [A]: { id: A, kind: "doc" } },
    revisions: {
      [R1]: { id: R1, documentId: A, yaml: text, dependencies: [] },
    },
  };
  const tx = {
    documents: {
      get: async (id) =>
        id === B
          ? {
              id: B,
              kind: "diagram",
              publicationId: PUB,
              headRevisionId: CURRENT,
              deletedAt: null,
            }
          : null,
    },
    overrideBases: {
      list: async (revisionId) =>
        revisionId === R1
          ? [
              {
                directive: "story",
                reference: `ws/${B}`,
                fragment: "st-one",
                occurrence: 0,
                bodyHash: story.bodyHash,
                sourceHash: sha("then"),
                basisRevisionId: R2,
              },
            ]
          : [],
      basisPublications: async (documentId, revisionId) =>
        documentId === B && revisionId === R2 ? publications : [],
    },
  };
  const context = {
    store: { read: (fn) => fn(tx) },
    authenticate: async () => ({ now: new Date(0) }),
    load: async (_tx, _actor, _state, action, resource) => {
      if (resource.id !== A) {
        const answer = allow(action, resource);
        if (typeof answer === "string") throw new StoreError(answer);
      }
      return facts;
    },
    decide: (_facts, _actor, _now, action, resource) => {
      if (resource.id !== A && allow(action, resource) === false)
        throw new StoreError("forbidden");
    },
  };
  const sources = {
    selected: async () => ({
      p: {
        id: PUB,
        documentId: B,
        displayMetadata: { status: "recorded", title: "Orders" },
      },
      r: { id: CURRENT, documentId: B, yaml: partYaml, dependencies: [] },
    }),
  };
  const resolution = createDocumentResolution({
    context,
    sources,
    contentCompatibility: engine,
  });
  const model = await resolution.revisionReferences({
    actor: {},
    documentId: A,
    revisionId: R1,
    view: "live",
  });
  return model.embeds[0].override;
}

test("resolver: the basis is a part revision, else a publication of it, else neither", async () => {
  // history.read on the part's revision: basisRevisionId.
  assert.deepEqual(await basisFor(() => true), {
    sourceChanged: true,
    basisRevisionId: R2,
  });
  // Not a revision of the part the reader may read (a private copy's revision published to
  // the part), but a publication of it the reader may read: basisPublicationId.
  assert.deepEqual(await basisFor((action) => action === "publication.read"), {
    sourceChanged: true,
    basisPublicationId: R2,
  });
  // Neither readable, or no publication has the revision: the flag alone.
  assert.deepEqual(await basisFor(() => false), { sourceChanged: true });
  assert.deepEqual(await basisFor(() => false, []), {
    sourceChanged: true,
  });
  assert.deepEqual(
    await basisFor((action) => action === "publication.read", []),
    { sourceChanged: true },
  );
  // A basis check over the read budget is not readable; it never fails the read.
  assert.deepEqual(await basisFor(() => "read-budget-exceeded"), {
    sourceChanged: true,
  });
  assert.deepEqual(
    await basisFor((action) =>
      action === "history.read" ? "read-budget-exceeded" : true,
    ),
    { sourceChanged: true, basisPublicationId: R2 },
  );
  // Other infrastructure failures still fail it.
  await assert.rejects(
    basisFor(() => "policy-unavailable"),
    {
      code: "policy-unavailable",
    },
  );
});

test("resolver: a part past the YAML bounds cannot be compared, so its override is not flagged (DG-440)", async () => {
  // The step still reads "The order arrives" (not the basis "then"), inside a part with one
  // mapping of 6000 keys: past the key bound, stored before DG-64.
  const wide = lines(
    DIAGRAM.trimEnd(),
    "metadata:",
    ...Array.from({ length: 6000 }, (_, i) => `  k${i}: 1`),
    "",
  );
  assert.deepEqual(await basisFor(() => true, [R2], wide), {
    sourceChanged: false,
  });
  // A readable part that lacks the step still counts as changed (unchanged behaviour).
  const stepless = DIAGRAM.replace("- id: st-one", "- id: st-zero");
  assert.deepEqual(await basisFor(() => true, [R2], stepless), {
    sourceChanged: true,
    basisRevisionId: R2,
  });
});
