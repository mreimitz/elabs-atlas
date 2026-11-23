/**
 * DG-441: the product, project and design-fold text readers hold a stored text to the YAML write
 * bounds (server/managed/safe-yaml.mjs `yamlWriteProblem`, `YAML_WRITE_LIMITS`) before any YAML
 * parser runs on it, so a revision stored before DG-64 that is past a bound is never parsed:
 *
 * - product-text.mjs: every reader answers null (the text cannot be edited in place), as for an
 *   unreadable text;
 * - project-text.mjs: every reader throws `invalid-content` with the bound's diagnostics
 *   (`yamlLimitError`), the refusal the save of that text gives;
 * - design-fold.mjs: `foldedThemeText` and `foldedDocumentDesignText` throw that refusal, and
 *   the layout fold's manifest reader reads such a text as one naming no design (as an unreadable
 *   one), so the fold waits instead of parsing it.
 *
 * Each over-bound shape here is one the yaml library parses without complaint (a `%YAML 1.1`
 * directive, flow collections nested one past the bound, a `!!binary` tag), so without the check
 * every reader would read it. A text at the bound reads exactly as before.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { stringify } from "yaml";
import { PLAIN_DOCUMENT_DESIGN } from "../../src/themes/corporate/document-designs.mjs";
import {
  YAML_WRITE_LIMITS,
  yamlProblemDiagnostics,
  yamlWriteProblem,
} from "../../server/managed/safe-yaml.mjs";
import {
  productAttributesText,
  productAttributeText,
  productCatalogText,
  productChildrenText,
  productDefaultText,
  productFromCatalogText,
  productHeaderText,
  productIconCatalogText,
  productListText,
  productPeopleText,
} from "../../server/managed/product-text.mjs";
import {
  contributorsProjectText,
  ownerProjectText,
  patchProjectText,
  stageProjectText,
} from "../../server/managed/project-text.mjs";
import {
  foldDesignLayouts,
  foldedDocumentDesignText,
  foldedThemeText,
} from "../../server/managed/design-fold.mjs";

const ID = "00000000-0000-4000-8000-00000000c0de";
const SUBJECT = "00000000-0000-4000-8000-0000000000a1";

/** Flow collections nested `n` deep under the key `pad`. */
const nested = (n) => `pad: ${"[".repeat(n)}${"]".repeat(n)}\n`;
const AT_BOUND = nested(YAML_WRITE_LIMITS.flowDepth);

/** `text` past a YAML write bound in each shape the parser reads silently, by the bound. */
const overBound = (text) => ({
  schema: `%YAML 1.1\n---\n${text}`,
  flowDepth: text + nested(YAML_WRITE_LIMITS.flowDepth + 1),
  tags: `${text}blob: !!binary aGVsbG8=\n`,
});

/** The fixtures are what they claim: in bounds, at the bound, and past exactly that bound. */
function assertShapes(text) {
  assert.equal(yamlWriteProblem(text), null, "the control is in bounds");
  assert.equal(yamlWriteProblem(text + AT_BOUND), null, "at the bound reads");
  for (const [bound, over] of Object.entries(overBound(text)))
    assert.equal(yamlWriteProblem(over)?.bound, bound, bound);
}

/**
 * The DG-441 refusal of `text`: invalid-content carrying exactly the diagnostics of the bound it
 * is past (`yamlLimitError(yamlProblemDiagnostics(yamlWriteProblem(text)))`), that bound named.
 */
function assertLimitRefusal(run, text, bound, label) {
  assert.throws(
    run,
    (error) => {
      assert.equal(error?.code, "invalid-content", label);
      assert.equal(error.yamlLimit, true, label);
      assert.deepEqual(
        error.diagnostics,
        yamlProblemDiagnostics(yamlWriteProblem(text)),
        label,
      );
      assert.equal(yamlWriteProblem(text).bound, bound, label);
      return true;
    },
    label,
  );
}

const PRODUCT = "# The product\nname: Alpha\nslug: alpha\nsummary: First\n";

/** Every product-text reader of a stored text, with arguments that change it. */
const PRODUCT_READERS = {
  productChildrenText: (text) => productChildrenText(text, { add: ID }),
  productFromCatalogText: (text) =>
    productFromCatalogText(text, {
      catalog: "catalog/quark/quark-cloud",
      icon: ID,
      help: "https://example.test/help",
    }),
  productHeaderText: (text) => productHeaderText(text, { name: "Beta" }),
  productDefaultText: (text) => productDefaultText(text, "illustration", ID),
  productIconCatalogText: (text) =>
    productIconCatalogText(text, "catalog/quark/quark-cloud"),
  productListText: (text) => productListText(text, "gallery", [ID]),
  productPeopleText: (text) => productPeopleText(text, "owners", [SUBJECT]),
  productAttributeText: (text) => productAttributeText(text, "tier", "gold"),
  productAttributesText: (text) =>
    productAttributesText(text, { tier: "gold" }),
  productCatalogText: (text) =>
    productCatalogText(text, "catalog/quark/quark-cloud"),
};

test("DG-441: a product text in bounds, up to the bound, is edited as before", () => {
  assertShapes(PRODUCT);
  for (const [name, read] of Object.entries(PRODUCT_READERS))
    for (const text of [PRODUCT, PRODUCT + AT_BOUND]) {
      const out = read(text);
      assert.equal(typeof out, "string", name);
      assert.notEqual(out, text, name);
      assert.match(out, /^# The product\nname: /, name);
    }
});

test("DG-441: a stored product text past a YAML bound is never parsed: every reader answers null", () => {
  for (const [bound, text] of Object.entries(overBound(PRODUCT)))
    for (const [name, read] of Object.entries(PRODUCT_READERS))
      assert.equal(read(text), null, `${name} on ${bound}`);
});

const PROJECT = [
  "# The project",
  "name: Apollo",
  "slug: apollo",
  "type: product",
  "stage: planning",
  "owner:",
  `  subject: ${SUBJECT}`,
  "",
].join("\n");

/** Every project-text reader of a stored text. */
const PROJECT_READERS = {
  patchProjectText: (text) => patchProjectText(text, { summary: "Moon" }),
  stageProjectText: (text) => stageProjectText(text, { stage: "building" }),
  contributorsProjectText: (text) =>
    contributorsProjectText(text, [{ subject: ID, since: "2026-11-23" }]),
  ownerProjectText: (text) => ownerProjectText(text, ID),
};

test("DG-441: a project text in bounds, up to the bound, is edited as before", () => {
  assertShapes(PROJECT);
  for (const [name, read] of Object.entries(PROJECT_READERS))
    for (const text of [PROJECT, PROJECT + AT_BOUND]) {
      const out = read(text);
      assert.equal(typeof out, "string", name);
      assert.notEqual(out, text, name);
      assert.match(out, /^# The project\nname: Apollo\n/, name);
    }
});

test("DG-441: a stored project text past a YAML bound is refused as invalid-content with the bound's diagnostics, never parsed", () => {
  for (const [bound, text] of Object.entries(overBound(PROJECT)))
    for (const [name, read] of Object.entries(PROJECT_READERS))
      assertLimitRefusal(() => read(text), text, bound, `${name} on ${bound}`);
  // An unreadable text in bounds keeps its own refusal.
  assert.throws(
    () => patchProjectText("name: [", { summary: "x" }),
    (error) => error?.code === "invalid-input" && !error.yamlLimit,
  );
});

const THEME = "# The theme\ntheme: corporate\nversion: 1.2.0\n";

test("DG-441: the artwork fold reads a published theme in bounds as before", () => {
  assertShapes(THEME);
  for (const text of [THEME, THEME + AT_BOUND]) {
    const out = foldedThemeText(text, { cloud: null });
    assert.match(out, /^# The theme\ntheme: corporate\nversion: 1\.3\.0\n/);
    assert.match(out, /artwork:\n {2}cloud: null\n/);
  }
});

test("DG-441: the artwork fold refuses a published theme past a YAML bound before parsing it", () => {
  for (const [bound, text] of Object.entries(overBound(THEME)))
    assertLimitRefusal(
      () => foldedThemeText(text, { cloud: null }),
      text,
      bound,
      `foldedThemeText on ${bound}`,
    );
});

const COVER_ART = {
  content: { art: "cloud" },
  on: "cover",
  anchor: "top-right",
  size: 0.3,
  bleed: false,
};
/** The release's plain document design with one cover art zone. */
const DESIGN = stringify({
  ...PLAIN_DOCUMENT_DESIGN,
  zones: { ...PLAIN_DOCUMENT_DESIGN.zones, "cover-art": COVER_ART },
});

test("DG-441: the layout fold reads a published document design in bounds as before", () => {
  assertShapes(DESIGN);
  for (const text of [DESIGN, DESIGN + AT_BOUND]) {
    // No art zone: the cover art goes, a major step.
    const out = foldedDocumentDesignText(text, []);
    assert.match(out, /^design: plain\nversion: 2\.0\.0\n/);
    assert.doesNotMatch(out, /cover-art/);
  }
});

test("DG-441: the layout fold refuses a published document design past a YAML bound before parsing it", () => {
  for (const [bound, text] of Object.entries(overBound(DESIGN)))
    assertLimitRefusal(
      () => foldedDocumentDesignText(text, []),
      text,
      bound,
      `foldedDocumentDesignText on ${bound}`,
    );
});

/**
 * One layout fold of the plain document design (an empty frozen layout) over `text` (its
 * published text) and `firstText` (its first publication's), with a store fake as
 * design-layout-fold.test.mjs builds it: the results, markers and logs.
 */
async function foldPlain({ text, firstText = text }) {
  const tenantId = "00000000-0000-4000-8000-000000000001";
  const now = 1_800_000_000_000;
  const actor = {
    id: SUBJECT,
    objectId: "00000000-0000-4000-8000-0000000000b1",
    tenantId,
    eligible: true,
    complete: true,
    identityVersion: "v1",
    groupIds: [],
    verifiedAt: now - 1000,
    expiresAt: now + 60_000,
  };
  const recorded = [];
  const tx = {
    subjects: {
      get: async (id) => ({
        id,
        tenantId,
        objectId: actor.objectId,
        suspendedAt: null,
        atlasAdministrator: true,
      }),
    },
    designChanges: {
      layoutRows: async () => [{ id: "r1", designId: "plain", placements: [] }],
      layoutFolds: async () => new Map(),
      pieceRows: async () => [],
      layoutFoldTargets: async () => [
        {
          documentId: "doc-plain",
          publicationId: "pub-plain",
          revisionId: "rev-plain",
          text,
          firstText,
        },
      ],
      foldProposalDecided: async () => false,
      recordLayoutFold: async (marker) => {
        recorded.push(marker);
        return true;
      },
    },
    documents: {
      get: async (id) => ({
        id,
        headRevisionId: "rev-plain",
        publicationId: "pub-plain",
      }),
    },
    revisions: { get: async (id) => ({ id, actorId: actor.id }) },
    designRecords: {
      revisionTexts: async ([id]) => new Map([[id, text]]),
    },
    audit: { append: async () => {} },
  };
  const logs = [];
  const { results } = await foldDesignLayouts({
    store: { read: (step) => step(tx), transaction: (step) => step(tx) },
    tenantId,
    actor,
    clock: () => now,
    logger: (entry) => logs.push(entry),
    context: { authenticate: async () => ({ now }) },
  });
  return {
    results,
    outcomes: recorded.map(({ designId, outcome }) => [designId, outcome]),
    logs,
  };
}

test("DG-441: the layout fold reads a stored document design in bounds as before", async () => {
  // The published text (at the bound) names the design and holds no art zone, as the empty
  // layout: nothing to fold, and the design is marked.
  const plain = stringify(PLAIN_DOCUMENT_DESIGN);
  assert.deepEqual(await foldPlain({ text: plain + AT_BOUND }), {
    results: { plain: "nothing" },
    outcomes: [["plain", "nothing"]],
    logs: [
      {
        event: "design-layout-fold",
        design: "plain",
        result: "nothing",
        reason: "carried",
      },
    ],
  });
  // A first publication (at the bound) with the published art zones is read: they are not a
  // person's later change, so the fold goes on to propose its zones (and fails at the content
  // services this fake leaves out) instead of keeping them.
  const read = await foldPlain({ text: DESIGN, firstText: DESIGN + AT_BOUND });
  assert.deepEqual(read.results, { plain: "failed" });
  assert.deepEqual(read.outcomes, []);
});

test("DG-441: the layout fold never parses a stored document design past a YAML bound: it names no design, so the fold waits", async () => {
  for (const [bound, text] of Object.entries(
    overBound(stringify(PLAIN_DOCUMENT_DESIGN)),
  )) {
    const { results, outcomes, logs } = await foldPlain({ text });
    assert.deepEqual(results, { plain: "waiting" }, bound);
    assert.deepEqual(outcomes, [], `${bound}: nothing is marked`);
    assert.deepEqual(
      logs.map(({ event, result, reason }) => ({ event, result, reason })),
      [{ event: "design-layout-fold", result: "waiting", reason: "no-design" }],
      bound,
    );
  }
});

test("DG-441: a first publication past a YAML bound is never parsed: it reads as one with no art zones", async () => {
  // The published text is in bounds and holds the art zones its first publication (past a
  // bound, so unread) carries; read as an unreadable one, the first holds none, so the
  // person's art zones are kept. Parsed, the two would match and the fold would go on.
  for (const [bound, firstText] of Object.entries(overBound(DESIGN))) {
    const { results, outcomes } = await foldPlain({ text: DESIGN, firstText });
    assert.deepEqual(results, { plain: "kept" }, bound);
    assert.deepEqual(outcomes, [["plain", "kept"]], bound);
  }
});
