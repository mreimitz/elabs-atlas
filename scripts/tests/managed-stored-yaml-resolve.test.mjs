// DG-443 (milestone 2, resolution readers): the readers that parse stored text while resolving
// or anchoring hold it to the YAML write bounds of its kind (safe-yaml.mjs `yamlWriteProblem`)
// before any parser runs, since a revision stored before DG-64 may be past one: comment anchors,
// document flatten digests, a document save's fragment warnings (source selection), the
// document resolver's product include and image describer, and the design resolver's subject
// data. Each is driven through its exported function with a text past a bound the parser on that
// path would otherwise read (a mapping of 5,001 keys, past the duplicate-key comparisons of one
// 5,000-key mapping; a `%YAML 1.1` directive), asserting the reader's existing unreadable
// result for that one text, plus an in-bound control that reads as before.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import {
  YAML_CATALOG_WRITE_LIMITS,
  yamlWriteProblem,
} from "../../server/managed/safe-yaml.mjs";
import {
  elementIdsFrom,
  readSource,
  useAnchorEngine,
} from "../../server/managed/comment-anchors.mjs";
import {
  digestDiagram,
  digestProduct,
  digestProject,
} from "../../server/managed/document-flatten.mjs";
import { createSourceSelection } from "../../server/managed/source-selection.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { REFERENCE_MESSAGES } from "../../server/managed/document-pins.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  createDocumentResolution,
  resolveEmbeds,
} from "../../server/managed/document-resolution.mjs";
import { subjectData } from "../../server/managed/design-resolution.mjs";

/** `n` top-level `sK: K` lines: past `keyComparisons` from 5,001 keys on. */
const keys = (n, prefix = "s") =>
  Array.from({ length: n }, (_, i) => `${prefix}${i}: ${i}\n`).join("");
const YAML_11 = "%YAML 1.1\n---\n";

const DIAGRAM =
  'diagram: "1"\ntitle: Shop\nnodes:\n  - id: a\n    title: Alpha\n';
/** A diagram `safeYaml` and the engine read (5,001 settings) but the write bounds refuse. */
const OVER = `${DIAGRAM}${keys(5001)}`;
const CATALOG = "aws-s3:\n  label: S3\n  kind: storage\n";
const CATALOG_OVER = `${CATALOG}${keys(5001, "e")}`;
const PROJECT = "name: Atlas\ntype: platform\nstage: pilot\n";
const PRODUCT = "name: Data Gateway\nslug: data-gateway\n";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// A fixture check, not a test of a guard: the over-bound inputs are past exactly the bound named,
// the controls within every bound (so each test below proves the bound, not some other refusal).
before(() => {
  assert.equal(yamlWriteProblem(OVER)?.bound, "keyComparisons");
  assert.equal(yamlWriteProblem(`${YAML_11}${PROJECT}`)?.bound, "schema");
  assert.equal(
    yamlWriteProblem(CATALOG_OVER, YAML_CATALOG_WRITE_LIMITS)?.bound,
    "keyComparisons",
  );
  for (const text of [DIAGRAM, CATALOG, PROJECT, PRODUCT])
    assert.equal(yamlWriteProblem(text, YAML_CATALOG_WRITE_LIMITS), null);
});

/** A content engine whose `checkText` records each text and draws one node per `- id:` line. */
function spyEngine() {
  const seen = [];
  return {
    seen,
    ICON_NAMES: [],
    checkText(text) {
      seen.push(text);
      const nodes = [...text.matchAll(/^ {2}- id: (\w+)$/gm)].map((m) => ({
        id: m[1],
      }));
      return { spec: { nodes, edges: [] } };
    },
  };
}

// Comment anchors --------------------------------------------------------------

test("comment anchors: elementIdsFrom never hands an over-bound diagram to the engine or safeYaml; its ids are unknown", () => {
  const engine = spyEngine();
  assert.equal(elementIdsFrom(engine, OVER), null);
  assert.deepEqual(engine.seen, [], "the engine never read the text");
  assert.deepEqual([...elementIdsFrom(engine, DIAGRAM)], ["a"]);
});

test("comment anchors: readSource reads an over-bound diagram, component or catalog file as unparsable text", async () => {
  const engine = spyEngine();
  useAnchorEngine(async () => engine);
  for (const kind of ["diagram", "component"]) {
    const over = await readSource(kind, Buffer.from(OVER));
    assert.deepEqual(over, { kind, value: null, elementIds: null }, kind);
    const within = await readSource(kind, Buffer.from(DIAGRAM));
    assert.equal(within.value?.title, "Shop", kind);
    assert.deepEqual([...within.elementIds], ["a"], kind);
  }
  assert.ok(!engine.seen.includes(OVER), "the engine never read OVER");
  assert.deepEqual(
    await readSource("catalog-entry", Buffer.from(CATALOG_OVER)),
    { kind: "catalog-entry", value: null, elementIds: null },
  );
  assert.equal(
    (await readSource("catalog-entry", Buffer.from(CATALOG))).value["aws-s3"]
      .label,
    "S3",
  );
});

// Document flatten -------------------------------------------------------------

test("document flatten: an over-bound diagram, project or product digests as unreadable, the rest as before", () => {
  assert.deepEqual(digestDiagram(OVER), { ok: false });
  assert.equal(digestDiagram(DIAGRAM).ok, true);
  assert.equal(digestDiagram(DIAGRAM).title, "Shop");
  assert.deepEqual(digestProject(`${PROJECT}${keys(5001)}`), {
    ok: false,
    project: true,
  });
  assert.deepEqual(digestProject(`${YAML_11}${PROJECT}`), {
    ok: false,
    project: true,
  });
  assert.equal(digestProject(PROJECT).name, "Atlas");
  assert.deepEqual(digestProduct(`${YAML_11}${PRODUCT}`), {
    ok: false,
    product: true,
  });
  assert.deepEqual(digestProduct(`${PRODUCT}${keys(5001)}`), {
    ok: false,
    product: true,
  });
  assert.equal(digestProduct(PRODUCT).name, "Data Gateway");
});

// Source selection: a document save's fragment warnings ----------------------

const TARGET = id(41);
/**
 * A Markdown document create's derivation (capture with a `doc` completion) whose one target is
 * a published diagram with text `yaml` (the fake policy allows every publication read), as
 * managed-document-pins.test.mjs drives it. `storyStepIdsOf` records each text it is given.
 */
function deriveAgainst(yaml, text) {
  const PUB = id(42),
    REV = id(43);
  const stepTexts = [];
  const selector = createSourceSelection({
    context: {
      settings: { tenantId: "11111111-1111-4111-8111-111111111111" },
      load: async (_tx, _actor, _state, action) => {
        if (action !== "publication.read") throw new StoreError("not-found");
        return {
          publications: {
            [PUB]: { id: PUB, documentId: TARGET, revisionId: REV },
          },
          revisions: {
            [REV]: { id: REV, documentId: TARGET, yaml, dependencies: [] },
          },
          documents: {
            [TARGET]: {
              id: TARGET,
              kind: "diagram",
              publicationId: PUB,
              visibility: "shared",
            },
          },
        };
      },
      decide() {},
    },
    contentCompatibility: {
      ...createContentCompatibility(),
      storyStepIdsOf: async (source) => {
        stepTexts.push(source);
        return { ids: [], idless: 0 };
      },
    },
  });
  const captured = selector.capture(
    {
      documents: {
        get: async () => ({
          id: TARGET,
          kind: "diagram",
          publicationId: PUB,
          headRevisionId: REV,
          deletedAt: null,
        }),
      },
      designChanges: { fold: async () => null, pieceRows: async () => [] },
      presentationTemplates: { publications: async () => [] },
    },
    {
      actor: {},
      state: { now: Date.now() },
      selections: [],
      completion: { kind: "doc", yamlText: text },
    },
  );
  return { captured, stepTexts };
}
const warnings = (captured) =>
  captured.referenceDiagnostics
    .filter((d) => d.severity === "warning")
    .map((d) => d.message);

test("source selection: a pinned diagram past a bound gets no node warning (safeYaml never reads it); one within gets it", async () => {
  const text = `::element{ref=ws/${TARGET} node=zzz}\n`;
  const over = await deriveAgainst(OVER, text).captured;
  assert.deepEqual(
    over.dependencies.map((d) => d.reference),
    [`ws/${TARGET}`],
    "the target is still pinned",
  );
  assert.deepEqual(warnings(over), []);
  const within = await deriveAgainst(DIAGRAM, text).captured;
  assert.equal(warnings(within).length, 1);
  assert.ok(
    warnings(within)[0].includes(REFERENCE_MESSAGES.nodeMissing),
    warnings(within)[0],
  );
});

test("source selection: a pinned diagram past a bound never reaches the engine's step reader; one within does", async () => {
  const text = `::story{ref=ws/${TARGET} step=st-abc}\n`;
  const over = deriveAgainst(OVER, text);
  assert.deepEqual(warnings(await over.captured), []);
  assert.deepEqual(over.stepTexts, [], "storyStepIdsOf never read OVER");
  const within = deriveAgainst(DIAGRAM, text);
  const got = warnings(await within.captured);
  assert.deepEqual(within.stepTexts, [DIAGRAM]);
  assert.equal(got.length, 1);
  assert.ok(got[0].includes(REFERENCE_MESSAGES.stepMissing), got[0]);
});

// Document resolution ----------------------------------------------------------

const ROOT = id(900);
const doc = (...blocks) => `${blocks.join("\n\n")}\n`;
function part(n, { kind = "doc", text = "", pins = [] } = {}) {
  return {
    status: "published",
    target: {
      documentId: id(n),
      kind,
      title: `Part ${n}`,
      revisionId: id(100 + n),
      publicationId: id(200 + n),
    },
    follows: kind === "doc",
    text,
    pins,
    path: [id(n)],
    assetIds: [],
  };
}
const productText = (documentation, prefix = "") =>
  `${prefix}${PRODUCT}defaults:\n  documentation: ws/${documentation}\n`;

test("document resolution: a product past a bound names no documentation (restricted); one within includes it", async () => {
  const pin = {
    reference: `ws/${id(2)}`,
    kind: "doc",
    documentId: id(2),
    revisionId: id(102),
    contentHash: `sha256:${"a".repeat(64)}`,
    hashMeaning: "yaml-bytes",
    authority: { type: "direct" },
  };
  const resolveWith = async (product) => {
    const parts = new Map([
      [id(1), { ...part(1, { kind: "product", text: product, pins: [pin] }) }],
      [id(2), part(2, { text: doc("Product documentation.") })],
    ]);
    const seen = [];
    const { embeds } = await resolveEmbeds({
      text: doc(`::include{ref=ws/${id(1)} part=documentation}`),
      pins: [],
      path: [ROOT],
      lookup: async ({ documentId }) => {
        seen.push(documentId);
        return parts.get(documentId) ?? null;
      },
    });
    return { embeds, seen };
  };
  const over = await resolveWith(productText(id(2), YAML_11));
  assert.deepEqual(
    over.embeds.map((e) => e.status),
    ["restricted"],
  );
  assert.deepEqual(over.seen, [id(1)], "the documentation is never looked up");
  const within = await resolveWith(productText(id(2)));
  assert.deepEqual(
    within.embeds.map((e) => e.status),
    ["published"],
  );
  assert.deepEqual(within.embeds[0].via, {
    documentId: id(1),
    kind: "product",
  });
});

/**
 * `createDocumentResolution` over an in-memory context: the root document shows one Image asset
 * (`ws/<id(5)>`) whose head descriptor is `descriptor`; its one image object is a PNG.
 */
async function imageEntry(descriptor) {
  const revision = id(2),
    image = id(5),
    asset = id(6);
  const facts = {
    documents: { [ROOT]: { id: ROOT, kind: "doc" } },
    revisions: {
      [revision]: {
        id: revision,
        documentId: ROOT,
        yaml: doc(`![pic](ws/${image})`),
        dependencies: [],
      },
    },
  };
  const row = {
    id: image,
    kind: "image",
    publicationId: null,
    headRevisionId: id(7),
    deletedAt: null,
  };
  const tx = {
    documents: {
      get: async (documentId) => (documentId === image ? row : null),
    },
    assets: {
      get: async (assetId) =>
        assetId === asset ? { contentType: "image/png" } : null,
    },
  };
  const resolution = createDocumentResolution({
    context: {
      store: { read: (fn) => fn(tx) },
      authenticate: async () => ({ now: new Date(0) }),
      load: async () => facts,
      decide: () => {},
    },
    sources: {
      selected: async (_tx, _actor, _state, selected) => ({
        d: { ...row, title: "Pic" },
        r: {
          id: selected.revisionId,
          documentId: image,
          yaml: descriptor,
          dependencies: [],
          assetIds: [asset],
        },
        p: null,
        f: {},
      }),
    },
  });
  const { images } = await resolution.revisionReferences({
    actor: {},
    documentId: ROOT,
    revisionId: revision,
    view: "live",
  });
  assert.equal(images.length, 1);
  return images[0];
}

test("document resolution: an image descriptor past a bound lends no title (never parsed); one within does", async () => {
  const descriptor = `asset: sha256:${"a".repeat(64)}\ntitle: Old\n`;
  const over = await imageEntry(`${YAML_11}${descriptor}`);
  assert.equal(over.status, "draft");
  assert.deepEqual(over.image, { assetId: id(6), contentType: "image/png" });
  const within = await imageEntry(descriptor);
  assert.deepEqual(within.image, {
    assetId: id(6),
    contentType: "image/png",
    title: "Old",
  });
});

// Design resolution -------------------------------------------------------------

test("design resolution: a diagram or a document front matter past a bound has no subject data; one within has", () => {
  assert.equal(subjectData("diagram", OVER), null);
  assert.equal(subjectData("diagram", `${YAML_11}theme: night\n`), null);
  assert.deepEqual(subjectData("diagram", "theme: night\n"), {
    theme: "night",
  });
  const front = (yaml) => `---\n${yaml}---\n\n# Body\n`;
  assert.equal(subjectData("doc", front(`design: memo\n${keys(5001)}`)), null);
  assert.deepEqual(subjectData("doc", front("design: memo\n")), {
    design: "memo",
  });
});
