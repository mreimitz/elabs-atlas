import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  folderProposalPlaceable,
  ASSET_KINDS,
  ASSET_KIND_IDS,
  MAX_ASSET_SOURCE_BYTES,
  assetKind,
  assetKindMap,
} from "../../server/managed/asset-kinds.mjs";
import * as compatibility from "../../server/managed/content-compatibility.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";
import {
  KIND_ROOTS,
  allocateExportPaths,
} from "../../server/managed/export-paths.mjs";
import { historyRevisionPath } from "../../server/managed/operator-export-services.mjs";
import * as folderServices from "../../server/managed/folder-services.mjs";
import {
  plainFolderAllowed,
  profilePlacementAllowed,
} from "../../server/managed/profile-checks.mjs";
import {
  MAX_REVISION_SOURCE_BYTES,
  createContentServices,
} from "../../server/managed/content-services.mjs";
import { exactSource } from "../../server/managed/source-selection.mjs";
import { kindsPlaceable } from "../../server/managed/catalog-documents.mjs";
import {
  STORY_CREATE_ELSEWHERE,
  writeError,
} from "../../server/managed/routes/domain.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { PROPOSAL_KINDS } from "../../server/managed/mcp/tools.mjs";
import { readFileSync } from "node:fs";
import { CHART_LIMITS } from "../../src/spec/chart-schema.mjs";
import { compareExactTexts } from "../../server/managed/snapshot-assembly.mjs";
import {
  kindForPath,
  normalizeImportPath,
} from "../../server/managed/import-services.mjs";

// DG-136 step 1: the registry replaces per-module kind lists; each consumer
// must resolve the three YAML kinds exactly as before. Step 3 adds `doc`;
// DG-145 adds `image`, the Image asset; DG-221 the Presentation kinds,
// renamed to the story kinds by DG-287 (migration 078); DG-260 the project
// file; DG-320 the two design kinds (migration 080), between the story kinds
// and the project file in registry order.
const YAML_KINDS = ["diagram", "component", "catalog-entry"];
const BEFORE_IMAGE = [...YAML_KINDS, "doc"];
const BEFORE_PRESENTATION = [...BEFORE_IMAGE, "image"];
const PRESENTATION_KINDS = ["story", "story-template"];
const BEFORE_PROJECT = [...BEFORE_PRESENTATION, ...PRESENTATION_KINDS];
/** The story kinds' names before migration 078 (DG-287), as 039-077 wrote them. */
const FORMER_NAME = {
  story: "presentation",
  "story-template": "presentation-template",
};
const former = (kinds) => kinds.map((kind) => FORMER_NAME[kind] ?? kind);
const BEFORE_PRODUCT = [...BEFORE_PROJECT, "project"];
/** The kinds migrations 057 and 078 list, before migration 080 (DG-320). */
const BEFORE_DESIGN = [...BEFORE_PRODUCT, "product"];
const DESIGN_KINDS = ["theme", "document-design"];
/** The kinds migration 080 lists, before migration 130 (DG-533). */
const BEFORE_WHITEBOARD = [
  ...BEFORE_PROJECT,
  ...DESIGN_KINDS,
  "project",
  "product",
];
// DG-533: the whiteboard kind (migration 130).
const BEFORE_CHART = [...BEFORE_WHITEBOARD, "whiteboard"];
// DG-554: the chart kind (migration 132).
const BEFORE_PACKAGE = [...BEFORE_CHART, "chart"];
// DG-547: the theme package kind (migration 138).
const BEFORE_TABLE = [...BEFORE_PACKAGE, "design-package"];
// DG-584: the table kind, last in registry order. Its migration (the database's
// kind checks) belongs to the row store's slice of the item.
const BEFORE_WORKBOOK = [...BEFORE_TABLE, "table"];
// DG-587: the workbook kind (migration 173), which owns the tables it holds.
const BEFORE_FORM = [...BEFORE_WORKBOOK, "workbook"];
// DG-590: the form kind (migration 184), whose answers are rows of a table.
const KNOWN = [...BEFORE_FORM, "form"];
const UNKNOWN = [
  "document",
  "markdown",
  "Doc",
  "Image",
  "images",
  "Presentation",
  "presentations",
  "presentation_template",
  // DG-287: the former names; no compatibility alias resolves them.
  "presentation",
  "presentation-template",
  "Story",
  "stories",
  "deck",
  "Project",
  "projects",
  "profile",
  "Product",
  "products",
  // DG-320: only the exact design kind ids resolve.
  "Theme",
  "themes",
  // DG-533: only the exact whiteboard kind id resolves.
  "Whiteboard",
  "whiteboards",
  "board",
  // DG-554: only the exact chart kind id resolves.
  "Chart",
  "charts",
  // DG-584: only the exact table kind id resolves; DG-587: and the workbook's.
  "Table",
  "tables",
  "Workbook",
  "workbooks",
  "document-designs",
  "document_design",
  "design",
  "Diagram",
  "catalog",
  "toString",
  "__proto__",
  "constructor",
  "",
  null,
  undefined,
  1,
  {},
];
const code = (expected) => (e) => e?.code === expected;

test("the registry holds the three YAML kinds with today's values and the doc kind, deeply frozen", () => {
  assert.deepEqual(ASSET_KIND_IDS, KNOWN);
  assert.ok(Object.isFrozen(ASSET_KINDS) && Object.isFrozen(ASSET_KIND_IDS));
  for (const kind of ASSET_KINDS) {
    assert.ok(Object.isFrozen(kind) && Object.isFrozen(kind.proposalSlots));
    assert.ok(Object.isFrozen(kind.refusedSlots));
    assert.equal(assetKind(kind.id), kind);
  }
  // DG-297: Personal has no fixed folder, so no kind refuses or is sorted
  // into one. DG-298: Public's sections are Products, Assets, Projects,
  // Templates and Examples (and Catalog); the former Diagrams, Documents and
  // Components sections are ordinary folders below Assets, so no kind names
  // them, and a diagram, a component and a catalog entry refuse nothing.
  const FORMER_SECTIONS = [
    "public-diagrams",
    "public-documents",
    "public-components",
  ];
  for (const kind of ASSET_KINDS) {
    assert.ok(!("personalRootSlot" in kind), kind.id);
    for (const slot of [...kind.refusedSlots, ...kind.proposalSlots]) {
      assert.ok(!slot.startsWith("personal-"), `${kind.id} ${slot}`);
      assert.ok(!FORMER_SECTIONS.includes(slot), `${kind.id} ${slot}`);
    }
  }
  assert.deepEqual(assetKind("diagram").refusedSlots, []);
  assert.deepEqual(assetKind("component").refusedSlots, []);
  assert.deepEqual(assetKind("catalog-entry").refusedSlots, []);
  assert.deepEqual(assetKind("component").proposalSlots, [
    "public-assets",
    "public-templates",
    "public-examples",
  ]);
  assert.deepEqual(assetKind("catalog-entry").proposalSlots, ["catalog-root"]);
  for (const kind of ASSET_KINDS.filter((k) => YAML_KINDS.includes(k.id))) {
    assert.equal(kind.mediaType, "application/yaml");
    assert.equal(kind.maxBytes, 2000000);
    assert.equal(kind.compare, "yaml");
    assert.equal(kind.exportExtension, ".yaml");
    assert.equal(kind.dependencies, true);
  }
  const pick = (id) => {
    const k = assetKind(id);
    return [
      k.format,
      k.catalog,
      k.dependencySource,
      k.schemaVersion,
      k.exportRoot,
      "personalRootSlot" in k,
    ];
  };
  assert.deepEqual(pick("diagram"), [
    "atlas-dialect",
    false,
    "diagram",
    null,
    "diagrams",
    false,
  ]);
  assert.deepEqual(pick("component"), [
    "atlas-dialect",
    false,
    "diagram",
    null,
    "components",
    false,
  ]);
  assert.deepEqual(pick("catalog-entry"), [
    "atlas-catalog",
    true,
    "catalog",
    "1",
    "catalog",
    false,
  ]);
  const doc = assetKind("doc");
  assert.deepEqual(
    [
      doc.mediaType,
      doc.maxBytes,
      doc.format,
      doc.catalog,
      doc.dependencies,
      doc.references,
      doc.dependencySource,
      doc.schemaVersion,
      doc.compare,
      doc.exportRoot,
      doc.exportExtension,
      "personalRootSlot" in doc,
    ],
    [
      "text/markdown",
      2000000,
      "markdown",
      false,
      true,
      "follow",
      "doc",
      "1",
      "text",
      "documents",
      ".md",
      false,
    ],
  );
  // DG-298: a document and a diagram go into Assets, Templates or Examples
  // (any folder below them); only Catalog refuses a document.
  assert.deepEqual(doc.proposalSlots, [
    "public-assets",
    "public-templates",
    "public-examples",
  ]);
  assert.deepEqual(assetKind("diagram").proposalSlots, [
    "public-assets",
    "public-templates",
    "public-examples",
  ]);
  assert.deepEqual(doc.refusedSlots, ["catalog-root"]);
  // DG-137: only a document derives its pins from its references; the
  // other kinds keep the client-named closure.
  for (const id of ["diagram", "component", "catalog-entry"])
    assert.equal(assetKind(id).references, "closure");
  // DG-145: an Image asset is a small YAML descriptor that pins nothing and
  // keeps its one linked image object; it lives where a document lives.
  const image = assetKind("image");
  assert.deepEqual(
    [
      image.mediaType,
      image.maxBytes,
      image.format,
      image.catalog,
      image.dependencies,
      image.references,
      image.dependencySource,
      image.schemaVersion,
      image.compare,
      image.exportRoot,
      image.exportExtension,
      "personalRootSlot" in image,
    ],
    [
      "application/yaml",
      8000,
      "image-descriptor",
      false,
      false,
      "none",
      "image",
      "1",
      "yaml",
      "images",
      ".yaml",
      false,
    ],
  );
  assert.deepEqual(image.proposalSlots, doc.proposalSlots);
  assert.deepEqual(image.refusedSlots, doc.refusedSlots);
  // DG-221: a Presentation is Markdown slides that lives where a document
  // lives, and the generic create never makes one. DG-287: it is the story
  // kind now, and its parts are its slides, scenes, sections and routes.
  // DG-288: its references are followed, as a Markdown document's are.
  const presentation = assetKind("story");
  assert.deepEqual(
    [
      presentation.mediaType,
      presentation.maxBytes,
      presentation.format,
      presentation.catalog,
      presentation.dependencies,
      presentation.references,
      presentation.dependencySource,
      presentation.schemaVersion,
      presentation.compare,
      presentation.exportRoot,
      presentation.exportExtension,
      "personalRootSlot" in presentation,
      presentation.fragments,
      presentation.flatten,
    ],
    [
      "text/markdown",
      2000000,
      "story",
      false,
      true,
      "follow",
      // DG-256 (RS-22 contract §8): a product's `defaults.presentation`
      // pins a story, so it has a dependency source; DG-288: so does
      // another story's shared section.
      "story",
      "1",
      "text",
      "stories",
      ".md",
      false,
      ["slide", "scene", "section", "route"],
      "embeds-resolved",
    ],
  );
  assert.ok(Object.isFrozen(presentation.fragments));
  assert.deepEqual(presentation.proposalSlots, doc.proposalSlots);
  assert.deepEqual(presentation.refusedSlots, doc.refusedSlots);
  // DG-221: a brand template is its manifest and layout parts as text; it is
  // never embedded. DG-323: new ones are proposed into Design › Story designs (was Public/Templates),
  // and the Themes and Document designs sections refuse the kind.
  const template = assetKind("story-template");
  assert.deepEqual(
    [
      template.mediaType,
      template.maxBytes,
      template.format,
      template.catalog,
      template.dependencies,
      template.references,
      template.dependencySource,
      template.schemaVersion,
      template.compare,
      template.exportRoot,
      template.exportExtension,
      "personalRootSlot" in template,
      template.fragments,
      template.flatten,
    ],
    [
      "application/yaml",
      2000000,
      "story-template",
      false,
      false,
      "none",
      null,
      "1",
      "text",
      "story-templates",
      ".yaml",
      false,
      null,
      null,
    ],
  );
  assert.deepEqual(template.proposalSlots, ["design-stories"]);
  assert.deepEqual(template.refusedSlots, [
    "catalog-root",
    "design-themes",
    "design-documents",
  ]);
  // DG-260: a project file is a small YAML profile whose pins follow its
  // ws/ references; it lives below Public/Projects or in any folder of a
  // Personal area (DG-297) and is refused by every other fixed area.
  const project = assetKind("project");
  assert.deepEqual(
    [
      project.mediaType,
      project.maxBytes,
      project.format,
      project.catalog,
      project.dependencies,
      project.references,
      project.dependencySource,
      project.schemaVersion,
      project.compare,
      project.exportRoot,
      project.exportExtension,
      "personalRootSlot" in project,
      project.fragments,
      project.flatten,
    ],
    [
      "application/yaml",
      16000,
      "profile-descriptor",
      false,
      true,
      "follow",
      "project",
      "1",
      "yaml",
      "projects",
      ".yaml",
      false,
      null,
      null,
    ],
  );
  assert.deepEqual(project.proposalSlots, ["public-projects"]);
  assert.deepEqual(project.refusedSlots, [
    "public-assets",
    "public-templates",
    "public-examples",
    "catalog-root",
    "public-products",
  ]);
  // DG-256: a product file is the same small YAML profile (RS-22 contract
  // §4); it lives below Public/Products or in any folder of a Personal
  // area (DG-297) and every other fixed area, Public/Projects included, refuses it.
  const product = assetKind("product");
  assert.deepEqual(
    [
      product.mediaType,
      product.maxBytes,
      product.format,
      product.catalog,
      product.dependencies,
      product.references,
      product.dependencySource,
      product.schemaVersion,
      product.compare,
      product.exportRoot,
      product.exportExtension,
      "personalRootSlot" in product,
      product.fragments,
      product.flatten,
    ],
    [
      "application/yaml",
      16000,
      "profile-descriptor",
      false,
      true,
      "follow",
      "product",
      "1",
      "yaml",
      "products",
      ".yaml",
      false,
      null,
      null,
    ],
  );
  assert.deepEqual(product.proposalSlots, ["public-products"]);
  assert.deepEqual(product.refusedSlots, [
    "public-assets",
    "public-templates",
    "public-examples",
    "catalog-root",
    "public-projects",
  ]);
  // DG-320: the two design kinds are YAML texts of at most 512,000 bytes
  // with no pins and no references; each lives only in its own Design
  // section (or a Personal area), so the Catalog, the whole Public area and
  // the other two Design sections refuse it. DG-327: a new theme is proposed
  // into Design › Themes, its one proposal slot; a document design is offered
  // independent document designs now have their own proposal section too.
  for (const [id, format, exportRoot, home, proposalSlots] of [
    ["theme", "theme", "themes", "design-themes", ["design-themes"]],
    [
      "document-design",
      "document-design",
      "document-designs",
      "design-documents",
      ["design-documents"],
    ],
  ]) {
    const kind = assetKind(id);
    assert.deepEqual(
      [
        kind.mediaType,
        kind.maxBytes,
        kind.format,
        kind.catalog,
        kind.dependencies,
        kind.references,
        kind.dependencySource,
        kind.schemaVersion,
        kind.compare,
        kind.exportRoot,
        kind.exportExtension,
        "personalRootSlot" in kind,
        kind.fragments,
        kind.flatten,
      ],
      [
        "application/yaml",
        512000,
        format,
        false,
        false,
        "none",
        null,
        "1",
        "yaml",
        exportRoot,
        ".yaml",
        false,
        null,
        null,
      ],
      id,
    );
    assert.deepEqual(kind.proposalSlots, proposalSlots, id);
    assert.deepEqual(
      kind.refusedSlots,
      [
        "catalog-root",
        "public-root",
        "design-themes",
        "design-stories",
        "design-documents",
      ].filter((slot) => slot !== home),
      id,
    );
  }
  // DG-547: a theme package is a small YAML (64,000 bytes) in Design › Themes, where its
  // proposals go.
  {
    const kind = assetKind("design-package");
    assert.deepEqual(
      [
        kind.mediaType,
        kind.maxBytes,
        kind.format,
        kind.catalog,
        kind.dependencies,
        kind.references,
        kind.exportRoot,
      ],
      [
        "application/yaml",
        64000,
        "design-package",
        false,
        false,
        "none",
        "design-packages",
      ],
    );
    assert.deepEqual(kind.proposalSlots, ["design-themes"]);
    assert.deepEqual(kind.refusedSlots, [
      "catalog-root",
      "public-root",
      "design-stories",
      "design-documents",
    ]);
  }
  // No kind before the product is offered Public/Products, and only the
  // project refuses it.
  for (const id of BEFORE_PROJECT) {
    assert.ok(!assetKind(id).proposalSlots.includes("public-products"), id);
    assert.ok(!assetKind(id).refusedSlots.includes("public-products"), id);
  }
  // No earlier kind is offered Public/Projects as a proposal home, and none
  // refuses it: a project folder below it holds the project's documents,
  // diagrams and images (contract §3).
  for (const id of BEFORE_PROJECT) {
    assert.ok(!assetKind(id).proposalSlots.includes("public-projects"), id);
    assert.ok(!assetKind(id).refusedSlots.includes("public-projects"), id);
  }
  // The registry declares parts and flattening for no earlier kind.
  for (const id of BEFORE_PRESENTATION)
    assert.deepEqual(
      [assetKind(id).fragments, assetKind(id).flatten],
      [null, null],
      id,
    );
  assert.equal(MAX_ASSET_SOURCE_BYTES, 2000000);
  assert.throws(() => {
    assetKind("diagram").maxBytes = 1;
  }, TypeError);
});

test("the Design root itself takes no theme or document design; its own section and a Personal folder do", async () => {
  // DG-320: only the folder's own slot is matched against refusedOwnSlots;
  // a design kind placed straight into the Design root is refused while its
  // section below the root takes it. DG-343: every kind but a project also
  // refuses the top of Public/Projects; a project refuses no own slot.
  for (const kind of ASSET_KINDS) {
    assert.ok(Object.isFrozen(kind.refusedOwnSlots), kind.id);
    assert.deepEqual(
      [...kind.refusedOwnSlots],
      [...DESIGN_KINDS, "design-package"].includes(kind.id)
        ? ["design-root", "public-projects"]
        : kind.id === "project"
          ? []
          : ["public-projects"],
      kind.id,
    );
  }
  const placeable = (slots, kind) => {
    const tx = {
      readModels: {
        withMetadataBudget: () => ({
          folders: { areaSlots: async () => slots },
          metadataConsumption: () => ({ total: 0 }),
        }),
      },
    };
    const c = { settings: { tenantId: "t", limits: { maxFolderDepth: 8 } } };
    const state = { readBudget: { metadataBytes: "1000" } };
    return kindsPlaceable(tx, c, state, "folder", [kind]);
  };
  for (const [kind, home] of [
    ["theme", "design-themes"],
    ["document-design", "design-documents"],
  ]) {
    assert.equal(await placeable(["design-root"], kind), false, kind);
    assert.equal(await placeable([home, "design-root"], kind), true, kind);
    assert.equal(
      await placeable([null, home, "design-root"], kind),
      true,
      `${kind} below its section`,
    );
    assert.equal(await placeable([null], kind), true, `${kind} Personal`);
  }
  // A diagram in the Design root is not refused by this rule.
  assert.equal(await placeable(["design-root"], "diagram"), true);
});

test("an unknown kind id, including prototype keys and non-strings, resolves to null", () => {
  for (const id of UNKNOWN) assert.equal(assetKind(id), null, String(id));
  assert.deepEqual(assetKindMap("exportRoot"), {
    diagram: "diagrams",
    component: "components",
    "catalog-entry": "catalog",
    doc: "documents",
    image: "images",
    story: "stories",
    "story-template": "story-templates",
    theme: "themes",
    "document-design": "document-designs",
    project: "projects",
    product: "products",
    whiteboard: "whiteboards",
    chart: "charts",
    "design-package": "design-packages",
    table: "tables",
    workbook: "workbooks",
    form: "forms",
  });
});

// DG-144: proposal_submit takes documents, so MCP offers every kind,
// the doc kind included; DG-145 step 6: the image kind too.
// DG-533: a whiteboard too, since the item's MCP slice (whiteboard tools).
test("the proposal slots agree with the Public folders MCP offers each kind", () => {
  const offered = (id) =>
    Object.entries(PROPOSAL_KINDS)
      .filter(([, kinds]) => kinds.includes(id))
      .map(([slot]) => slot)
      .sort();
  // DG-584: a table is published to Public (a copy is made from its publication), but
  // proposal_submit learns the kind in the item's MCP slice; until then MCP offers it nowhere.
  // This fails once MCP offers it: then the table joins the loop (DG-588). DG-587: a workbook
  // is offered, as a table template is one.
  const mcpLater = new Set(["table"]);
  for (const id of ASSET_KIND_IDS.filter((kind) => !mcpLater.has(kind)))
    assert.deepEqual([...assetKind(id).proposalSlots].sort(), offered(id), id);
  for (const id of mcpLater) {
    assert.deepEqual(offered(id), [], id);
    assert.deepEqual(
      [...assetKind(id).proposalSlots].sort(),
      ["public-assets", "public-examples", "public-templates"],
      id,
    );
  }
});

test("export roots and history paths are the former literals, and nothing sorts the Personal top", () => {
  assert.deepEqual(KIND_ROOTS, {
    diagram: "diagrams",
    component: "components",
    "catalog-entry": "catalog",
    doc: "documents",
    image: "images",
    story: "stories",
    "story-template": "story-templates",
    theme: "themes",
    "document-design": "document-designs",
    project: "projects",
    product: "products",
    whiteboard: "whiteboards",
    chart: "charts",
    "design-package": "design-packages",
    table: "tables",
    workbook: "workbooks",
    form: "forms",
  });
  assert.ok(Object.isFrozen(KIND_ROOTS));
  // DG-297: an item created at the Personal top stays there; nothing sorts
  // it into a fixed folder by kind any more.
  assert.equal(folderServices.PERSONAL_ROOT_SORT, undefined);
  const doc = randomUUID(),
    rev = randomUUID(),
    expected = `history/${doc}/000003-${rev}.yaml`;
  assert.equal(historyRevisionPath(doc, 3, rev), expected);
  for (const id of YAML_KINDS)
    assert.equal(historyRevisionPath(doc, 3, rev, id), expected);
  assert.equal(
    historyRevisionPath(doc, 3, rev, "doc"),
    `history/${doc}/000003-${rev}.md`,
  );
  for (const id of ["document", "toString", null])
    assert.throws(
      () => historyRevisionPath(doc, 3, rev, id),
      code("invalid-input"),
    );
});

test("export paths name each kind's root and extension; an unknown kind is refused", () => {
  const folder = { id: randomUUID(), name: "Team" };
  const items = KNOWN.map((kind, i) => ({
    kind,
    folderPath: [folder],
    title: "Same title",
    documentId: `0000000${i}-0000-4000-8000-000000000000`,
  }));
  assert.deepEqual(
    allocateExportPaths(items, { prefix: "p" }).map((i) => [i.kind, i.path]),
    [
      ["catalog-entry", "p/catalog/Team/Same title.yaml"],
      ["chart", "p/charts/Team/Same title.yaml"],
      ["component", "p/components/Team/Same title.yaml"],
      ["design-package", "p/design-packages/Team/Same title.yaml"],
      ["diagram", "p/diagrams/Team/Same title.yaml"],
      ["document-design", "p/document-designs/Team/Same title.yaml"],
      ["doc", "p/documents/Team/Same title.md"],
      ["form", "p/forms/Team/Same title.yaml"],
      ["image", "p/images/Team/Same title.yaml"],
      ["product", "p/products/Team/Same title.yaml"],
      ["project", "p/projects/Team/Same title.yaml"],
      ["story", "p/stories/Team/Same title.md"],
      ["story-template", "p/story-templates/Team/Same title.yaml"],
      ["table", "p/tables/Team/Same title.yaml"],
      ["theme", "p/themes/Team/Same title.yaml"],
      ["whiteboard", "p/whiteboards/Team/Same title.yaml"],
      ["workbook", "p/workbooks/Team/Same title.yaml"],
    ],
  );
  const deep = randomUUID(),
    paths = new Map(
      allocateExportPaths([
        { ...items[1], title: "t".repeat(60), folderPath: [] },
        {
          ...items[1],
          documentId: deep,
          title: "x",
          folderPath: Array.from({ length: 20 }, (_, i) => ({
            id: randomUUID(),
            name: `${i}`.padEnd(60, "f"),
          })),
        },
      ]).map((i) => [i.documentId, i.path]),
    );
  assert.equal(
    paths.get(items[1].documentId),
    `components/${"t".repeat(60)}.yaml`,
  );
  assert.equal(paths.get(deep), `components/_long-paths/${deep}.yaml`);
  for (const kind of ["document", "toString", "__proto__", null])
    assert.throws(
      () => allocateExportPaths([{ ...items[0], kind }]),
      code("invalid-input"),
      String(kind),
    );
});

test("content inspection refuses an unknown kind before loading the engine and dispatches the four", async () => {
  let loads = 0,
    parses = 0;
  const engine = {
    catalogLookupOf: () => new Map(),
    parseArchYaml() {
      parses += 1;
      throw new Error("fake engine: unreadable");
    },
    READ_VERSIONS: ["1"],
    DIALECT_VERSION: "1",
  };
  const adapter = compatibility.createContentCompatibility({
    loadEngine: () => {
      loads += 1;
      return engine;
    },
  });
  for (const kind of UNKNOWN.filter((k) => k !== undefined))
    await assert.rejects(
      adapter.inspectContent({ kind, yamlText: "x: 1\n" }),
      (e) =>
        e instanceof TypeError && e.message === "Unknown managed content kind.",
      String(kind),
    );
  assert.equal(loads, 0);
  const entry = await adapter.inspectContent({
    kind: "catalog-entry",
    yamlText: "x: 1\n",
  });
  assert.equal(entry.status, "unvalidated");
  assert.equal(entry.dialectVersion, null);
  assert.deepEqual(
    entry.issues.map((i) => i.code),
    ["unsupported-content-kind"],
  );
  assert.equal(parses, 0);
  // A doc never loads the engine; front matter that is not YAML is invalid.
  const loadsBeforeDoc = loads;
  const doc = await adapter.inspectContent({
    kind: "doc",
    yamlText: "---\ntitle: [\n---\n# Body: {not yaml\n",
  });
  assert.equal(doc.kind, "doc");
  assert.equal(doc.status, "invalid");
  assert.equal(doc.canPublish, false);
  assert.equal(doc.dialectVersion, null);
  assert.deepEqual(
    doc.issues.map((i) => i.code),
    ["yaml-syntax"],
  );
  assert.deepEqual(doc.dependencyManifest.entries, []);
  const body = await adapter.inspectContent({
    kind: "doc",
    yamlText: "# Notes\n\n- [ ] {not: yaml\n",
  });
  assert.equal(body.status, "valid");
  assert.equal(body.canPublish, true);
  await assert.rejects(
    adapter.inspectContent({
      kind: "doc",
      yamlText: "# Notes\n",
      dependencies: [{}],
    }),
    TypeError,
  );
  assert.equal(loads, loadsBeforeDoc);
  assert.equal(parses, 0);
  // Omitting the kind still means a diagram.
  for (const kind of ["diagram", "component", undefined]) {
    const before = parses,
      result = await adapter.inspectContent({ kind, yamlText: "x: 1\n" });
    assert.equal(parses, before + 1, String(kind));
    assert.equal(result.kind, kind ?? "diagram");
    assert.notEqual(result.status, "unvalidated");
  }
});

// DG-222 (replacing DG-221's unvalidated retention): a brand template is
// validated against its manifest schema without the content engine, and a
// Presentation is compiled against the contract of the template publication
// the caller resolved (L-001 without one). Neither has dependencies.
const lintFixture = (name) =>
  readFileSync(
    new URL(
      `../../tests/fixtures/presentations/lint/${name}.md`,
      import.meta.url,
    ),
    "utf8",
  );
const corporateText = () => readFileSync(sampleDesignFile(), "utf8");

test("content inspection validates a brand template against its schema without the engine", async () => {
  const adapter = compatibility.createContentCompatibility({
    loadEngine: () => {
      throw new Error("a brand template must never load the content engine");
    },
  });
  const kind = "story-template";
  const text = corporateText();
  const valid = await adapter.inspectContent({ kind, yamlText: text });
  assert.equal(valid.kind, kind);
  assert.equal(valid.yamlText, text);
  assert.equal(valid.status, "valid");
  assert.equal(valid.supported, true);
  assert.equal(valid.ok, true);
  assert.equal(valid.canPublish, true);
  assert.equal(valid.dialectVersion, null);
  assert.deepEqual(valid.issues, []);
  assert.deepEqual(valid.dependencyManifest.entries, []);
  const invalid = await adapter.inspectContent({
    kind,
    yamlText: "template: house\n",
  });
  assert.equal(invalid.status, "invalid");
  assert.equal(invalid.canPublish, false);
  assert.ok(invalid.issues.length > 0);
  for (const issue of invalid.issues) {
    assert.equal(issue.stage, "template");
    assert.equal(issue.code, "template-schema");
    assert.equal(issue.severity, "error");
  }
  const broken = await adapter.inspectContent({
    kind,
    yamlText: "template: [\n",
  });
  assert.deepEqual(
    broken.issues.map((i) => [i.stage, i.code]),
    [["template", "template-yaml"]],
  );
  await assert.rejects(
    adapter.inspectContent({ kind, yamlText: text, dependencies: [{}] }),
    TypeError,
  );
  await assert.rejects(
    adapter.inspectContent({ kind, yamlText: 5 }),
    TypeError,
  );
});

test("content inspection compiles a Presentation against its resolved template", async () => {
  let loads = 0;
  const adapter = compatibility.createContentCompatibility({
    loadEngine: async () => {
      loads++;
      return { ICON_NAMES: new Set() };
    },
  });
  const { manifest } = parseTemplate(corporateText());
  const kind = "story";
  const text = lintFixture("valid-minimal");
  // No template publication resolved: L-001, never publishable.
  const alone = await adapter.inspectContent({ kind, yamlText: text });
  assert.equal(alone.status, "invalid");
  assert.equal(alone.canPublish, false);
  assert.deepEqual(
    alone.issues.map((i) => [i.stage, i.code, i.severity]),
    [["structure", "L-001", "error"]],
  );
  assert.equal(loads, 0);
  const valid = await adapter.inspectContent({
    kind,
    yamlText: text,
    presentationTemplate: { manifest },
  });
  assert.equal(valid.kind, kind);
  assert.equal(valid.status, "valid");
  assert.equal(valid.canPublish, true);
  assert.deepEqual(valid.issues, []);
  assert.deepEqual(valid.dependencyManifest.entries, []);
  assert.equal(loads, 1);
  // The compiler's `warn` is stored as the contract's `warning`; it does not block.
  const warned = await adapter.inspectContent({
    kind,
    yamlText: lintFixture("L-004-warn-90pct"),
    presentationTemplate: { manifest },
  });
  assert.equal(warned.status, "valid");
  assert.deepEqual(
    warned.issues.map((i) => [i.stage, i.code, i.severity]),
    [["structure", "L-004", "warning"]],
  );
  // The icon inventory is the engine's: an icon outside it is L-105.
  const icon = await adapter.inspectContent({
    kind,
    yamlText: lintFixture("L-105-unknown-icon"),
    presentationTemplate: { manifest },
  });
  assert.deepEqual(
    icon.issues.map((i) => [i.stage, i.code, i.severity]),
    [["brand", "L-105", "error"]],
  );
  await assert.rejects(
    adapter.inspectContent({ kind, yamlText: text, dependencies: [{}] }),
    TypeError,
  );
  await assert.rejects(
    adapter.inspectContent({ kind, yamlText: 5 }),
    TypeError,
  );
});

// DG-287: the story stage runs inside the compiler, so a save or a create of a story sees it
// like the other stages: an error refuses (invalid, never publishable), a warning passes.
test("content inspection refuses a story-stage error and passes a story-stage warning", async () => {
  const adapter = compatibility.createContentCompatibility({
    loadEngine: async () => ({ ICON_NAMES: new Set() }),
  });
  const { manifest } = parseTemplate(corporateText());
  // The valid minimal story (no issue of its own) with an envelope added to its front matter.
  const story = (envelope) =>
    lintFixture("valid-minimal").replace(
      'customer: "Contoso"\n',
      `customer: "Contoso"\nstory:\n${envelope}`,
    );
  const refused = await adapter.inspectContent({
    kind: "story",
    yamlText: story(
      "  routes:\n    - id: rt-main\n      title: Main\n      default: true\n      stops: [s-a, s-gone]\n",
    ),
    presentationTemplate: { manifest },
  });
  assert.equal(refused.status, "invalid");
  assert.equal(refused.canPublish, false);
  assert.deepEqual(
    refused.issues.map((i) => [i.stage, i.code, i.severity]),
    [["story", "L-406", "error"]],
  );
  const warned = await adapter.inspectContent({
    kind: "story",
    yamlText: story(
      "  scenes:\n    - type: diagram\n      id: sc-orphan\n      title: Orphan\n      ref: ws/fixture-two-paths\n  routes:\n    - id: rt-main\n      title: Main\n      default: true\n      stops: [s-a]\n",
    ),
    presentationTemplate: { manifest },
  });
  assert.equal(warned.status, "valid");
  assert.equal(warned.canPublish, true);
  assert.deepEqual(
    warned.issues.map((i) => [i.stage, i.code, i.severity]),
    [["story", "L-405", "warning"]],
  );
});

test("the icon inventory lists each declared set's engine icons", () => {
  const engine = { ICON_NAMES: new Set(["a/two", "a/one", "b/three", "ab/x"]) };
  assert.deepEqual(
    compatibility.iconInventory(engine, { icons: { sets: { a: {}, c: {} } } }),
    { a: ["one", "two"], c: [] },
  );
  assert.deepEqual(
    compatibility.iconInventory(null, { icons: { sets: { a: {} } } }),
    {
      a: [],
    },
  );
});

test("every presentation rule code and stage is a stored Diagnostic code and stage", () => {
  const { stage, code } = JSON.parse(
    readFileSync(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  ).components.schemas.Diagnostic.properties;
  const source = (name) =>
    readFileSync(
      new URL(`../../server/managed/${name}.mjs`, import.meta.url),
      "utf8",
    );
  const emitted = new Set();
  for (const name of ["story-compile", "story-html", "story-source"])
    for (const [, rule] of source(name).matchAll(/"(L-\d{3})"/g))
      emitted.add(rule);
  for (const [, manifestCode] of source("story-template").matchAll(
    /code: "(template-[a-z]+)"/g,
  ))
    emitted.add(manifestCode);
  assert.ok(emitted.size >= 26, [...emitted].join());
  for (const value of emitted) assert.ok(code.enum.includes(value), value);
  for (const value of ["template", "structure", "brand", "references"])
    assert.ok(stage.enum.includes(value), value);
});

test("the source size limit is 2,000,000 UTF-8 bytes for every kind, create and save", async () => {
  assert.equal(MAX_REVISION_SOURCE_BYTES, 2000000);
  assert.equal(exactSource("x".repeat(2000000)).length, 2000000);
  assert.throws(() => exactSource("x".repeat(2000001)), code("invalid-input"));
  const services = createContentServices({
      store: {
        read() {
          throw new Error("unexpected I/O");
        },
      },
      tenantId: randomUUID(),
    }),
    actor = { id: randomUUID() };
  const create = (kind, yaml) =>
    services.preparedCommands.prepareCreate({
      actor,
      input: {
        folderId: randomUUID(),
        title: "Title",
        kind,
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: "req",
    });
  for (const kind of BEFORE_IMAGE) {
    await assert.rejects(
      create(kind, "x".repeat(2000001)),
      code("content-too-large"),
    );
    await assert.rejects(
      create(kind, "é".repeat(1000001)),
      code("content-too-large"),
    );
    // At the limit the size check passes; the request fails later.
    await assert.rejects(
      create(kind, "x".repeat(2000000)),
      (e) => e?.code !== "content-too-large",
    );
  }
  // DG-145: the generic create refuses an Image asset at any size, before
  // any read; the server's own createImage holds it to 8,000 bytes.
  for (const yaml of ["asset: x\n", "x".repeat(2000001)])
    await assert.rejects(create("image", yaml), code("invalid-input"));
  // DG-221: nor a story or a brand template, before any read: a brand
  // template is imported (DG-222), a story made by createStory (DG-227),
  // whose route and MCP tool the story refusal names.
  for (const kind of PRESENTATION_KINDS)
    for (const yaml of ["# Deck\n", "x".repeat(2000001)])
      await assert.rejects(
        create(kind, yaml),
        code(kind === "story" ? "story-create-elsewhere" : "invalid-input"),
        kind,
      );
  const refusal = writeError(new StoreError("story-create-elsewhere"));
  assert.deepEqual(
    { status: refusal.status, code: refusal.code, message: refusal.message },
    {
      status: 400,
      code: "invalid-request",
      message: STORY_CREATE_ELSEWHERE,
    },
  );
  assert.match(STORY_CREATE_ELSEWHERE, /POST \/api\/v1\/stories/);
  assert.match(STORY_CREATE_ELSEWHERE, /the MCP tool story, verb create/);
  assert.doesNotMatch(STORY_CREATE_ELSEWHERE, /story_/);
  const createImage = (descriptor) =>
    services.preparedCommands.prepareCreateImage({
      actor,
      folderId: randomUUID(),
      title: "Title",
      descriptor,
      assetId: randomUUID(),
      requestId: "req",
    });
  await assert.rejects(
    createImage("x".repeat(8001)),
    code("content-too-large"),
  );
  await assert.rejects(
    createImage("é".repeat(4001)),
    code("content-too-large"),
  );
  await assert.rejects(
    createImage("x".repeat(8000)),
    (e) => e?.code !== "content-too-large",
  );
  await assert.rejects(
    services.preparedCommands.prepareSave({
      actor,
      documentId: randomUUID(),
      input: {
        expectedRevisionId: randomUUID(),
        yaml: "x".repeat(2000001),
        schemaVersion: "1",
      },
      ifMatch: '"x"',
      requestId: "req",
    }),
    code("content-too-large"),
  );
});

// DG-145: createImage takes the title the contract's CreateDocument.title
// takes (1-512 code points, no NUL, no lone surrogate): well-formed astral
// text such as an emoji passes, before any read.
test("createImage validates its title exactly as the contract's document title", async () => {
  const services = createContentServices({
      store: {
        read() {
          throw new Error("unexpected I/O");
        },
      },
      tenantId: randomUUID(),
    }),
    actor = { id: randomUUID() };
  const createImage = (title) =>
    services.preparedCommands.prepareCreateImage({
      actor,
      folderId: randomUUID(),
      title,
      descriptor: "asset: x\n",
      assetId: randomUUID(),
      requestId: "req",
    });
  // Accepted titles get past every input check and reach the store.
  for (const title of [
    "Network overview \u{1F600}",
    "\u{1F600}".repeat(512),
    "x".repeat(512),
  ])
    await assert.rejects(createImage(title), /unexpected I\/O/);
  for (const title of [
    "",
    "lone \uD800 high",
    "lone \uDC00 low",
    "nul \u0000 inside",
    "\u{1F600}".repeat(513),
    "x".repeat(513),
    5,
    undefined,
  ])
    await assert.rejects(createImage(title), code("invalid-input"));
});

test("drift: registry ids equal every stored-kind enum in the contract and migration 024's CHECK lists", () => {
  const contract = JSON.parse(
    readFileSync(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  );
  const enums = [];
  (function walk(value) {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      // A stored-kind enum is a kind list naming catalog-entry; narrower
      // lists (CreateDocument's YAML branch, replacement candidates) are not.
      if (
        key === "enum" &&
        Array.isArray(child) &&
        child.includes("catalog-entry")
      )
        enums.push(child);
      walk(child);
    }
  })(contract);
  assert.ok(enums.length >= 10, `found ${enums.length} stored-kind enums`);
  // DG-487: recent work's two kind lists (RecentItem.kind and listMyRecent's kind query)
  // are every stored kind but images and brand templates (owner decision 2026-11-30).
  const recent = new Set([
    contract.components.schemas.RecentItem.properties.kind.enum,
    contract.paths["/api/v1/me/recent"].get.parameters.find(
      (parameter) => parameter.name === "kind",
    ).schema.enum,
  ]);
  assert.equal(enums.filter((list) => recent.has(list)).length, 2);
  // DG-547: and theme packages, which open from their theme.
  const RECENT = KNOWN.filter(
    (kind) =>
      kind !== "image" &&
      kind !== "story-template" &&
      kind !== "design-package",
  );
  for (const list of enums)
    assert.deepEqual(
      [...list].sort(),
      [...(recent.has(list) ? RECENT : KNOWN)].sort(),
    );
  const create = contract.components.schemas.CreateDocument.oneOf.flatMap(
    (branch) => branch.properties.kind.enum ?? [branch.properties.kind.const],
  );
  // DG-145: the generic create never creates an Image asset; DG-533: it
  // creates a whiteboard, blank or from a starter.
  // DG-554: and a chart, from a starter or a given source; DG-574: in a folder
  // or in the document, story or whiteboard it belongs to. DG-584: and a table,
  // in a folder only (an owned table needs its parent's shape first). DG-590: and a form.
  assert.deepEqual(
    create.sort(),
    [...BEFORE_IMAGE, "whiteboard", "chart", "chart", "table", "form"].sort(),
  );
  const sql = readFileSync(
    new URL(
      "../../server/managed/migrations/024-document-kind.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const checks = [...sql.matchAll(/CHECK \(\w+ IN \(([^)]*)\)\)/g)].map((m) =>
    m[1].split(",").map((v) => v.trim().replace(/^'|'$/g, "")),
  );
  assert.equal(checks.length, 3);
  for (const list of checks)
    assert.deepEqual([...list].sort(), [...BEFORE_IMAGE].sort());
  // DG-145: migration 030 widens the same three checks by `image` alone,
  // and the two pin kind checks and the reference index's by `image`.
  const sql030 = readFileSync(
    new URL(
      "../../server/managed/migrations/030-image-asset.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const lists = (name) =>
    [
      ...sql030.matchAll(
        new RegExp(
          `ADD CONSTRAINT ${name} CHECK \\(\\w+ IN \\(([^)]*)\\)\\)`,
          "g",
        ),
      ),
    ].map((m) =>
      m[1]
        .split(",")
        .map((v) => v.trim().replace(/^'|'$/g, ""))
        .sort(),
    );
  for (const name of [
    "documents_kind_check",
    "proposal_display_metadata_submitted_kind_check",
    "publication_display_metadata_kind_check",
  ])
    assert.deepEqual(lists(name), [[...BEFORE_PRESENTATION].sort()], name);
  for (const name of [
    "revision_dependencies_kind_check",
    "publication_dependencies_kind_check",
  ])
    assert.deepEqual(lists(name), [["catalog", "diagram", "doc", "image"]]);
  assert.deepEqual(lists("reference_edges_kind_check"), [
    ["diagram", "doc", "image"],
  ]);
  assert.equal(
    sql030.match(/WHEN \(NEW\.kind IN \('diagram','doc','image'\)\)/g)?.length,
    2,
  );
  assert.equal(
    sql030.match(/p\.kind IN \('diagram','doc','image'\)/g)?.length,
    2,
  );
  assert.match(sql030, /\(NEW\.kind='image' AND d\.kind='image'\)/);
  // DG-221: migration 039 widens the same three stored-kind checks by the
  // two Presentation kinds alone and changes no pin kind, trigger or index.
  const sql039 = readFileSync(
    new URL(
      "../../server/managed/migrations/039-presentation-kinds.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const lists039 = [
    ...sql039.matchAll(/ADD CONSTRAINT (\w+) CHECK \(\w+ IN \(([^)]*)\)\)/g),
  ].map((m) => [
    m[1],
    m[2]
      .split(",")
      .map((v) => v.trim().replace(/^'|'$/g, ""))
      .sort(),
  ]);
  assert.deepEqual(lists039, [
    ["documents_kind_check", former(BEFORE_PROJECT).sort()],
    [
      "proposal_display_metadata_submitted_kind_check",
      former(BEFORE_PROJECT).sort(),
    ],
    ["publication_display_metadata_kind_check", former(BEFORE_PROJECT).sort()],
  ]);
  assert.doesNotMatch(sql039, /dependencies|reference_edges|FUNCTION|TRIGGER/);
  // DG-260: migration 048 widens the three stored-kind checks, the two pin
  // kind checks, the reference index and the export part names by
  // `project` alone.
  const sql046 = readFileSync(
    new URL(
      "../../server/managed/migrations/048-project-kind.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const lists046 = Object.fromEntries(
    [
      ...sql046.matchAll(/ADD CONSTRAINT (\w+) CHECK \(\w+ IN \(([^)]*)\)\)/g),
    ].map((m) => [
      m[1],
      m[2]
        .split(",")
        .map((v) => v.trim().replace(/^'|'$/g, ""))
        .sort(),
    ]),
  );
  assert.deepEqual(lists046, {
    documents_kind_check: former(BEFORE_PRODUCT).sort(),
    proposal_display_metadata_submitted_kind_check:
      former(BEFORE_PRODUCT).sort(),
    publication_display_metadata_kind_check: former(BEFORE_PRODUCT).sort(),
    revision_dependencies_kind_check: [
      "catalog",
      "diagram",
      "doc",
      "image",
      "project",
    ],
    publication_dependencies_kind_check: [
      "catalog",
      "diagram",
      "doc",
      "image",
      "project",
    ],
    reference_edges_kind_check: ["diagram", "doc", "image", "project"],
    export_parts_name_check: [
      "catalog",
      "diagram",
      "element",
      "image",
      "include",
      "project",
      "story",
    ],
  });
  assert.match(sql046, /\(NEW\.kind='project' AND d\.kind='project'\)/);
  assert.match(
    sql046,
    /CREATE UNIQUE INDEX documents_one_project_per_folder ON public\.documents\(folder_id\) WHERE kind='project' AND deleted_at IS NULL;/,
  );
  // DG-256: migration 057 widens the same lists by `product`, and the pin
  // lists by `presentation` too (RS-22 contract §8).
  const sql057 = readFileSync(
    new URL(
      "../../server/managed/migrations/057-product-kind.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const lists057 = Object.fromEntries(
    [
      ...sql057.matchAll(/ADD CONSTRAINT (\w+) CHECK \(\w+ IN \(([^)]*)\)\)/g),
    ].map((m) => [
      m[1],
      m[2]
        .split(",")
        .map((v) => v.trim().replace(/^'|'$/g, ""))
        .sort(),
    ]),
  );
  const pins = [
    "catalog",
    "diagram",
    "doc",
    "image",
    "presentation",
    "product",
    "project",
  ];
  assert.deepEqual(lists057, {
    documents_kind_check: former(BEFORE_DESIGN).sort(),
    proposal_display_metadata_submitted_kind_check:
      former(BEFORE_DESIGN).sort(),
    publication_display_metadata_kind_check: former(BEFORE_DESIGN).sort(),
    revision_dependencies_kind_check: pins,
    publication_dependencies_kind_check: pins,
    reference_edges_kind_check: pins.filter((k) => k !== "catalog"),
    export_parts_name_check: [
      "catalog",
      "diagram",
      "element",
      "image",
      "include",
      "product",
      "project",
      "story",
    ],
  });
  assert.match(sql057, /\(NEW\.kind='product' AND d\.kind='product'\)/);
  assert.match(
    sql057,
    /\(NEW\.kind='presentation' AND d\.kind='presentation'\)/,
  );
  assert.match(
    sql057,
    /CREATE UNIQUE INDEX documents_one_product_per_folder ON public\.documents\(folder_id\) WHERE kind='product' AND deleted_at IS NULL;/,
  );
  // DG-287: migration 078 renames the two Presentation kinds and the
  // `presentation` pin kind in place: the six checks take the registry's
  // story names and no old name, and the 057 trigger function, reference
  // function and constraint triggers list `story` instead.
  const sql075 = readFileSync(
    new URL(
      "../../server/managed/migrations/078-story-kinds.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const lists075 = Object.fromEntries(
    [
      ...sql075.matchAll(/ADD CONSTRAINT (\w+) CHECK \(\w+ IN \(([^)]*)\)\)/g),
    ].map((m) => [
      m[1],
      m[2]
        .split(",")
        .map((v) => v.trim().replace(/^'|'$/g, ""))
        .sort(),
    ]),
  );
  const storyPins = pins
    .map((k) => (k === "presentation" ? "story" : k))
    .sort();
  assert.deepEqual(lists075, {
    documents_kind_check: [...BEFORE_DESIGN].sort(),
    proposal_display_metadata_submitted_kind_check: [...BEFORE_DESIGN].sort(),
    publication_display_metadata_kind_check: [...BEFORE_DESIGN].sort(),
    revision_dependencies_kind_check: storyPins,
    publication_dependencies_kind_check: storyPins,
    reference_edges_kind_check: storyPins.filter((k) => k !== "catalog"),
  });
  assert.match(sql075, /\(NEW\.kind='story' AND d\.kind='story'\)/);
  // Only the UPDATE statements name the former kinds: no check, function or
  // trigger takes them.
  const oldName = /'presentation(-template)?'/;
  const named = sql075
    .replace(/^--.*$/gm, "")
    .split(";")
    .filter((statement) => oldName.test(statement));
  assert.ok(named.length > 0);
  for (const statement of named)
    assert.match(statement.trim(), /^UPDATE public\.\w+\s+SET /, statement);
  for (const list of [
    /NEW\.kind IN\('diagram','doc','image','project','story','product'\)/,
    /p\.kind IN \('diagram','doc','image','project','story','product'\)/,
    /WHEN \(NEW\.kind IN \('diagram','doc','image','project','story','product'\)\)/,
  ])
    assert.match(sql075, list);
  assert.equal(
    sql075.match(/CREATE CONSTRAINT TRIGGER refresh_reference_edges /g)?.length,
    2,
  );
  // DG-320: migration 080, the newest kind CHECK, widens the three stored-kind
  // lists by the two design kinds and leaves every pin list alone (a design
  // kind carries no pins and is never pinned).
  const sql080 = readFileSync(
    new URL(
      "../../server/managed/migrations/080-design-kinds-slots.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const lists080 = Object.fromEntries(
    [
      ...sql080.matchAll(/ADD CONSTRAINT (\w+) CHECK \(\w+ IN \(([^)]*)\)\)/g),
    ].map((m) => [
      m[1],
      m[2]
        .split(",")
        .map((v) => v.trim().replace(/^'|'$/g, ""))
        .sort(),
    ]),
  );
  assert.deepEqual(lists080, {
    documents_kind_check: [...BEFORE_WHITEBOARD].sort(),
    proposal_display_metadata_submitted_kind_check: [
      ...BEFORE_WHITEBOARD,
    ].sort(),
    publication_display_metadata_kind_check: [...BEFORE_WHITEBOARD].sort(),
  });
  assert.doesNotMatch(sql080, /_dependencies_kind_check|reference_edges_kind/);
  // DG-533: migration 130, the newest kind CHECK, widens the three stored-kind
  // lists and the reference index's target kinds by `whiteboard` alone, leaves
  // both pin lists alone (a whiteboard carries no pins and is never pinned),
  // and adds the nullable part-level target to the reference index.
  const sql130 = readFileSync(
    new URL(
      "../../server/managed/migrations/130-whiteboard-kind.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(sql130, /^-- rollback: add-only\n/);
  const lists130 = Object.fromEntries(
    [
      ...sql130.matchAll(/ADD CONSTRAINT (\w+) CHECK \(\w+ IN \(([^)]*)\)\)/g),
    ].map((m) => [
      m[1],
      m[2]
        .split(",")
        .map((v) => v.trim().replace(/^'|'$/g, ""))
        .sort(),
    ]),
  );
  assert.deepEqual(lists130, {
    documents_kind_check: [...BEFORE_CHART].sort(),
    proposal_display_metadata_submitted_kind_check: [...BEFORE_CHART].sort(),
    publication_display_metadata_kind_check: [...BEFORE_CHART].sort(),
    reference_edges_kind_check: [
      ...storyPins.filter((k) => k !== "catalog"),
      "whiteboard",
    ].sort(),
  });
  assert.doesNotMatch(sql130, /_dependencies_kind_check/);
  assert.match(sql130, /ADD COLUMN target_scope text,/);
  assert.match(sql130, /ADD COLUMN target_scope_ref text,/);
  assert.match(
    sql130,
    /target_scope IN \('board','frame','object','layout','step','area','rect'\)/,
  );
  assert.doesNotMatch(sql130, /PRIMARY KEY|DROP COLUMN|UPDATE public/);
  // DG-554: migration 132, the newest kind CHECK, widens the same four lists
  // by `chart` alone and adds no column (a chart carries no pins, and its
  // search rows are the ones every kind has).
  const sql132 = readFileSync(
    new URL(
      "../../server/managed/migrations/132-chart-kind.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(sql132, /^-- rollback: add-only\n/);
  const lists132 = Object.fromEntries(
    [
      ...sql132.matchAll(/ADD CONSTRAINT (\w+) CHECK \(\w+ IN \(([^)]*)\)\)/g),
    ].map((m) => [
      m[1],
      m[2]
        .split(",")
        .map((v) => v.trim().replace(/^'|'$/g, ""))
        .sort(),
    ]),
  );
  assert.deepEqual(lists132, {
    documents_kind_check: [...BEFORE_PACKAGE].sort(),
    proposal_display_metadata_submitted_kind_check: [...BEFORE_PACKAGE].sort(),
    publication_display_metadata_kind_check: [...BEFORE_PACKAGE].sort(),
    reference_edges_kind_check: [
      ...storyPins.filter((k) => k !== "catalog"),
      "whiteboard",
      "chart",
    ].sort(),
  });
  assert.doesNotMatch(
    sql132,
    /_dependencies_kind_check|ADD COLUMN|PRIMARY KEY|DROP COLUMN|UPDATE public/,
  );
  // DG-537: migration 135, admits every kind
  // stored before DG-547 (a whiteboard can place each of them; a component is stored as a
  // diagram and the catalog is no placement), and widens no other list.
  const sql135 = readFileSync(
    new URL(
      "../../server/managed/migrations/135-whiteboard-placements.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(sql135, /^-- rollback: add-only\n/);
  const kinds135 = [
    ...sql135.matchAll(/ADD CONSTRAINT (\w+) CHECK \(kind IN \(([^)]*)\)\)/g),
  ];
  assert.deepEqual(
    kinds135.map((m) => m[1]),
    ["reference_edges_kind_check"],
  );
  assert.deepEqual(
    kinds135[0][2]
      .split(",")
      .map((v) => v.trim().replace(/^'|'$/g, ""))
      .sort(),
    BEFORE_PACKAGE.filter((k) => k !== "component" && k !== "catalog").sort(),
  );
  // One row per placement: the object's ID is part of the key, '' for a pin.
  assert.match(sql135, /ADD COLUMN source_object_id text NOT NULL DEFAULT ''/);
  assert.match(
    sql135,
    /PRIMARY KEY \(source_document_id, role, target_document_id, source_object_id\)/,
  );
  assert.match(sql135, /'rect','scene','part'\)/);
  assert.doesNotMatch(sql135, /DROP COLUMN|UPDATE public|GRANT /);
  // DG-547: migration 138, the newest kind CHECK, widens the three stored-kind
  // lists and the reference index (a whiteboard can place a package too) by
  // `design-package` alone; a package is never a pin, so the pin lists stay.
  const sql138 = readFileSync(
    new URL(
      "../../server/managed/migrations/138-design-packages.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(sql138, /^-- rollback: add-only\n/);
  const lists138 = Object.fromEntries(
    [
      ...sql138.matchAll(/ADD CONSTRAINT (\w+) CHECK \(\w+ IN \(([^)]*)\)\)/g),
    ].map((m) => [
      m[1],
      m[2]
        .split(",")
        .map((v) => v.trim().replace(/^'|'$/g, ""))
        .sort(),
    ]),
  );
  assert.deepEqual(lists138, {
    documents_kind_check: [...BEFORE_TABLE].sort(),
    proposal_display_metadata_submitted_kind_check: [...BEFORE_TABLE].sort(),
    publication_display_metadata_kind_check: [...BEFORE_TABLE].sort(),
    reference_edges_kind_check: BEFORE_TABLE.filter(
      (k) => k !== "component" && k !== "catalog",
    ).sort(),
  });
  assert.doesNotMatch(
    sql138,
    /_dependencies_kind_check|DROP COLUMN|UPDATE public/,
  );
  // DG-584: migration 150 widens the same four lists by `table` alone and adds
  // no column (a table's rows live in the row store of migration 149).
  const sql150 = readFileSync(
    new URL(
      "../../server/managed/migrations/150-table-kind.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(sql150, /^-- rollback: add-only\n/);
  const lists150 = Object.fromEntries(
    [
      ...sql150.matchAll(/ADD CONSTRAINT (\w+) CHECK \(\w+ IN \(([^)]*)\)\)/g),
    ].map((m) => [
      m[1],
      m[2]
        .split(",")
        .map((v) => v.trim().replace(/^'|'$/g, ""))
        .sort(),
    ]),
  );
  assert.deepEqual(lists150, {
    documents_kind_check: [...BEFORE_WORKBOOK].sort(),
    proposal_display_metadata_submitted_kind_check: [...BEFORE_WORKBOOK].sort(),
    publication_display_metadata_kind_check: [...BEFORE_WORKBOOK].sort(),
    reference_edges_kind_check: BEFORE_WORKBOOK.filter(
      (k) => k !== "component" && k !== "catalog",
    ).sort(),
  });
  assert.doesNotMatch(
    sql150,
    /_dependencies_kind_check|ADD COLUMN|PRIMARY KEY|DROP COLUMN|UPDATE public/,
  );
  // DG-587: migration 173 widens the same four lists by
  // `workbook` alone, lets a table have a parent and adds the order of a
  // parent's tables.
  const sql173 = readFileSync(
    new URL(
      "../../server/managed/migrations/173-workbooks.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(sql173, /^-- rollback: add-only\n/);
  const lists173 = Object.fromEntries(
    [
      ...sql173.matchAll(/ADD CONSTRAINT (\w+) CHECK \(\w+ IN \(([^)]*)\)\)/g),
    ].map((m) => [
      m[1],
      m[2]
        .split(",")
        .map((v) => v.trim().replace(/^'|'$/g, ""))
        .sort(),
    ]),
  );
  assert.deepEqual(lists173, {
    documents_kind_check: [...BEFORE_FORM].sort(),
    proposal_display_metadata_submitted_kind_check: [...BEFORE_FORM].sort(),
    publication_display_metadata_kind_check: [...BEFORE_FORM].sort(),
    reference_edges_kind_check: BEFORE_FORM.filter(
      (k) => k !== "component" && k !== "catalog",
    ).sort(),
  });
  assert.deepEqual(sql173.match(/ADD COLUMN [^,;]*/g), [
    "ADD COLUMN position integer",
    "ADD COLUMN trashed_alone boolean NOT NULL DEFAULT false",
  ]);
  assert.doesNotMatch(sql173, /_dependencies_kind_check|DROP COLUMN/);
  // Its one update clears a derived value of the search index, so that it is
  // worked out again: no document, revision or right is touched.
  assert.deepEqual(sql173.match(/^ *(UPDATE|DELETE FROM|TRUNCATE) .*$/gm), [
    "UPDATE public.document_search_text s SET closure_revision_id = NULL",
  ]);
  // DG-590: migration 184, the newest kind CHECK, widens the same four lists by
  // `form` alone and changes no stored row.
  const sql184 = readFileSync(
    new URL("../../server/managed/migrations/184-forms.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql184, /^-- rollback: add-only\n/);
  const lists184 = Object.fromEntries(
    [
      ...sql184.matchAll(/ADD CONSTRAINT (\w+) CHECK \(\w+ IN \(([^)]*)\)\)/g),
    ].map((m) => [
      m[1],
      m[2]
        .split(",")
        .map((v) => v.trim().replace(/^'|'$/g, ""))
        .sort(),
    ]),
  );
  assert.deepEqual(lists184, {
    documents_kind_check: [...KNOWN].sort(),
    proposal_display_metadata_submitted_kind_check: [...KNOWN].sort(),
    publication_display_metadata_kind_check: [...KNOWN].sort(),
    reference_edges_kind_check: KNOWN.filter(
      (k) => k !== "component" && k !== "catalog",
    ).sort(),
  });
  assert.doesNotMatch(
    sql184,
    /_dependencies_kind_check|ADD COLUMN|DROP COLUMN|^ *(UPDATE|DELETE FROM|TRUNCATE) /m,
  );
});

// DG-554: the registry's byte limit for a chart is the chart format's own, so a chart the
// format accepts is never refused for its size by the generic check, and the reverse.
test("a chart's byte limit is the chart format's", () => {
  assert.equal(assetKind("chart").maxBytes, CHART_LIMITS.bytes);
  assert.equal(assetKind("chart").format, "chart");
  assert.equal(assetKind("chart").compare, "chart");
  assert.equal(assetKind("chart").dependencies, false);
});

// DG-584: a table is a definition only (its rows live in the row store): YAML read with the
// wide budget, no dependencies, never pinned, never catalog content, never created owned.
test("a table is a stored definition with its own format and compare mode", () => {
  const table = assetKind("table");
  assert.equal(table.format, "table");
  assert.equal(table.compare, "table");
  assert.equal(table.mediaType, "application/yaml");
  assert.equal(table.maxBytes, 1_000_000);
  assert.equal(table.dependencies, false);
  assert.equal(table.references, "none");
  assert.equal(table.dependencySource, null);
  assert.equal(table.catalog, false);
  assert.equal(table.exportRoot, "tables");
  assert.equal(table.exportExtension, ".yaml");
  assert.equal(table.schemaVersion, "1");
  const head = "table: 1\ntitle: Orders\none: order\ncolumns: []\n",
    next = "table: 1\ntitle: Orders\none: order\ncolumns: []\nabout: Orders.\n";
  const compared = compareExactTexts({
    before: head,
    after: next,
    kind: "table",
  });
  assert.notEqual(compared.semanticStatus, "unavailable");
});

// DG-587: a workbook holds its purpose and its shared choices only; its tables are documents.
test("a workbook is a stored definition read as a table's is", () => {
  const workbook = assetKind("workbook");
  assert.equal(workbook.format, "workbook");
  assert.equal(workbook.compare, "yaml");
  assert.equal(workbook.dependencies, false);
  assert.equal(workbook.references, "none");
  assert.equal(workbook.catalog, false);
  assert.equal(workbook.exportRoot, "workbooks");
  assert.equal(workbook.schemaVersion, "1");
});

// DG-590: a form's answers are rows of its table; its text names the table and pins nothing.
test("a form is a stored definition read as a table's is", () => {
  const form = assetKind("form");
  assert.equal(form.format, "form");
  assert.equal(form.compare, "yaml");
  assert.equal(form.dependencies, false);
  assert.equal(form.references, "none");
  assert.equal(form.catalog, false);
  assert.deepEqual(form.proposalSlots, []);
  assert.equal(form.exportRoot, "forms");
  assert.equal(form.schemaVersion, "1");
});

test("compareExactTexts reads the compare mode and limit from the registry", () => {
  // text mode never reads YAML: these texts are unreadable as YAML.
  const before = "---\ntitle: [\n---\n# A\n",
    after = "---\ntitle: [\n---\n# B\n";
  const text = compareExactTexts({ before, after, kind: "doc" });
  assert.equal(text.semanticStatus, "unavailable");
  assert.deepEqual(text.changes, [
    { kind: "metadata", path: "$", change: "changed" },
  ]);
  assert.ok(
    text.exactYamlDiff.includes("-# A") && text.exactYamlDiff.includes("+# B"),
  );
  const same = compareExactTexts({ before, after: before, kind: "doc" });
  assert.deepEqual(same.changes, []);
  assert.equal(same.semanticStatus, "unavailable");
  const added = compareExactTexts({ before: null, after, kind: "doc" });
  assert.deepEqual(added.changes, [
    { kind: "metadata", path: "$", change: "added" },
  ]);
  // text mode never runs the bounded YAML read: a text over its lexeme
  // budget is refused by the YAML compare of a YAML kind but compares as a doc.
  const lexemes = `[${"a,".repeat(30000)}]`,
    more = `[${"a,".repeat(30000)}b]`;
  assert.throws(
    () => compareExactTexts({ before: lexemes, after: more, kind: "diagram" }),
    code("read-budget-exceeded"),
  );
  assert.equal(
    compareExactTexts({ before: lexemes, after: more, kind: "doc" })
      .semanticStatus,
    "unavailable",
  );
  // Readable YAML stored as a doc still gets no semantic changes.
  assert.deepEqual(
    compareExactTexts({ before: "a: 1\n", after: "a: 2\n", kind: "doc" })
      .changes,
    [{ kind: "metadata", path: "$", change: "changed" }],
  );
  assert.deepEqual(
    compareExactTexts({ before: "a: 1\n", after: "a: 2\n", kind: "diagram" }),
    compareExactTexts({ before: "a: 1\n", after: "a: 2\n" }),
  );
  for (const kind of ["document", "__proto__", null])
    assert.throws(
      () => compareExactTexts({ before, after, kind }),
      (e) => typeof e?.code === "string",
      String(kind),
    );
  assert.throws(
    () =>
      compareExactTexts({ before, after: "x".repeat(2000001), kind: "doc" }),
    (e) => typeof e?.code === "string",
  );
});

test("the exact diff names its files with the compared kind's extension", () => {
  const yamlHeader = "--- before.yaml\n+++ after.yaml\n@@ -1,1 +1,1 @@\n";
  for (const kind of [undefined, ...YAML_KINDS]) {
    const { exactYamlDiff } = compareExactTexts({
      before: "a: 1\n",
      after: "a: 2\n",
      ...(kind === undefined ? {} : { kind }),
    });
    assert.equal(exactYamlDiff, `${yamlHeader}-a: 1\n+a: 2\n`, String(kind));
  }
  const { exactYamlDiff } = compareExactTexts({
    before: "# A\n",
    after: "# B\n",
    kind: "doc",
  });
  assert.equal(
    exactYamlDiff,
    "--- before.md\n+++ after.md\n@@ -1,1 +1,1 @@\n-# A\n+# B\n",
  );
  assert.equal(
    compareExactTexts({ before: null, after: "# B\n", kind: "doc" })
      .exactYamlDiff,
    "--- before.md\n+++ after.md\n@@ -0,0 +1,1 @@\n+# B\n",
  );
});

test("a 20,000-line, ~1.9 MB document compares within budget", () => {
  const line = (i, tag) =>
    `${`Line ${String(i).padStart(5, "0")} ${tag} `.padEnd(94, "lorem ipsum ")}\n`;
  const lines = Array.from({ length: 20000 }, (_, i) => line(i, "a"));
  const before = lines.join("");
  for (const i of [10, 9000, 19990]) lines[i] = line(i, "b");
  const after = lines.join("");
  assert.ok(Buffer.byteLength(after) > 1800000);
  assert.ok(Buffer.byteLength(after) <= 2000000);
  const started = performance.now();
  const result = compareExactTexts({ before, after, kind: "doc" });
  const elapsed = performance.now() - started;
  assert.equal(result.semanticStatus, "unavailable");
  assert.equal(result.changes.length, 1);
  for (const i of [10, 9000, 19990])
    assert.ok(
      result.exactYamlDiff.includes(`+${line(i, "b").trimEnd()}`),
      `line ${i}`,
    );
  assert.ok(elapsed < 5000, `compare took ${elapsed} ms`);
});

test("operator import reads documents/**.md as a doc and refuses .md elsewhere", () => {
  assert.equal(kindForPath("documents/Team/Notes.md"), "doc");
  assert.equal(kindForPath("documents/Notes.md"), "doc");
  assert.equal(kindForPath("documents/Notes.yaml"), "diagram");
  assert.equal(kindForPath("components/a.yaml"), "component");
  assert.equal(kindForPath("diagrams/a.yaml"), "diagram");
  assert.deepEqual(normalizeImportPath("documents/Team/Notes.md"), {
    ok: true,
    path: "documents/Team/Notes.md",
  });
  for (const path of [
    "notes.md",
    "diagrams/notes.md",
    "documents.md",
    "docs/documents/notes.md",
    "documents/notes.MD",
    "documents/notes.markdown",
  ])
    assert.deepEqual(
      normalizeImportPath(path),
      { ok: false, reason: "not-yaml" },
      path,
    );
  for (const path of [
    "documents/../x.md",
    "/documents/x.md",
    "documents//x.md",
  ])
    assert.deepEqual(
      normalizeImportPath(path),
      { ok: false, reason: "invalid-path" },
      path,
    );
  // DG-145: an import never creates an Image asset; the descriptors an
  // export writes under images/ are not documents.
  for (const path of ["images/a.yaml", "images/Team/Photo.yml"])
    assert.deepEqual(
      normalizeImportPath(path),
      { ok: false, reason: "not-a-document" },
      path,
    );
  assert.deepEqual(normalizeImportPath("images.yaml"), {
    ok: true,
    path: "images.yaml",
  });
  assert.deepEqual(normalizeImportPath("diagrams/images/a.yaml"), {
    ok: true,
    path: "diagrams/images/a.yaml",
  });
  // DG-572: the folders an export writes stories, whiteboards and charts to
  // name their kind; only a story is Markdown.
  for (const [path, kind] of [
    ["stories/a.md", "story"],
    ["stories/Team/Deck.md", "story"],
    ["whiteboards/Team/Plan.yaml", "whiteboard"],
    ["charts/a.yaml", "chart"],
    ["charts/a.yml", "chart"],
  ]) {
    assert.deepEqual(normalizeImportPath(path), { ok: true, path }, path);
    assert.equal(kindForPath(path), kind, path);
  }
  for (const [path, reason] of [
    ["stories/a.yaml", "not-a-document"],
    ["whiteboards/a.md", "not-yaml"],
    ["charts/a.md", "not-yaml"],
  ])
    assert.deepEqual(normalizeImportPath(path), { ok: false, reason }, path);
  for (const path of ["charts.yaml", "diagrams/whiteboards/a.yaml"])
    assert.equal(kindForPath(path), "diagram", path);
  // DG-221: an import never creates a brand template; the files an export
  // writes under story-templates/ (.yaml) are not documents, so none
  // becomes a diagram.
  for (const path of [
    "story-templates/a.yaml",
    "story-templates/Brand/Template.yml",
  ])
    assert.deepEqual(
      normalizeImportPath(path),
      { ok: false, reason: "not-a-document" },
      path,
    );
  for (const path of [
    "stories.yaml",
    "story-templates.yaml",
    "diagrams/story-templates/a.yaml",
  ])
    assert.deepEqual(normalizeImportPath(path), { ok: true, path }, path);
  assert.equal(kindForPath("diagrams/story-templates/a.yaml"), "diagram");
  // DG-320: a theme or a document design has its own create (no
  // references), so the files an export writes under themes/ and
  // document-designs/ are refused the same way; only the registry's
  // export roots are, never a folder of that name deeper down.
  for (const path of [
    "themes/a.yaml",
    "themes/Brand/Acme.yml",
    "document-designs/a.yaml",
    "document-designs/Team/Whitepaper.yaml",
  ])
    assert.deepEqual(
      normalizeImportPath(path),
      { ok: false, reason: "not-a-document" },
      path,
    );
  for (const path of ["themes.yaml", "diagrams/themes/a.yaml"])
    assert.deepEqual(normalizeImportPath(path), { ok: true, path }, path);
  assert.equal(kindForPath("diagrams/themes/a.yaml"), "diagram");
});

// DG-297: the area-slot walk marks a Personal root; a product or project
// file goes in any folder below it, nested ones included, never directly
// at the Personal top, and never in a Personal fixed folder (none exist).
test("a profile file is placeable in any folder below a Personal root, never at the root itself", () => {
  for (const kind of ["product", "project"]) {
    // directly in Personal › A, and in Personal › A › B
    assert.equal(
      profilePlacementAllowed(kind, [null, "personal-root"]),
      true,
      kind,
    );
    assert.equal(
      profilePlacementAllowed(kind, [null, null, "personal-root"]),
      true,
      kind,
    );
    // the Personal root itself, a team folder, an unknown slot
    assert.equal(profilePlacementAllowed(kind, ["personal-root"]), false);
    assert.equal(profilePlacementAllowed(kind, [null, null]), false, kind);
    assert.equal(
      profilePlacementAllowed(kind, [null, "personal-documents"]),
      false,
      kind,
    );
  }
  assert.equal(
    profilePlacementAllowed("product", [
      null,
      "public-products",
      "public-root",
    ]),
    true,
  );
  assert.equal(
    profilePlacementAllowed("project", [
      null,
      "public-products",
      "public-root",
    ]),
    false,
  );
  // DG-298: Assets, Templates and Examples (and any folder below them) take
  // neither a product nor a project; their homes do, at any depth.
  for (const kind of ["product", "project"])
    for (const section of [
      "public-assets",
      "public-templates",
      "public-examples",
    ]) {
      assert.equal(
        profilePlacementAllowed(kind, [null, section, "public-root"]),
        false,
        `${kind} ${section}`,
      );
      assert.equal(
        profilePlacementAllowed(kind, [
          null,
          null,
          null,
          section,
          "public-root",
        ]),
        false,
        `${kind} ${section} nested`,
      );
    }
  assert.equal(
    profilePlacementAllowed("product", [
      null,
      null,
      "public-products",
      "public-root",
    ]),
    true,
  );
  // A plain folder may sit anywhere in Personal, the top included.
  assert.equal(plainFolderAllowed(["personal-root"]), true);
  assert.equal(plainFolderAllowed([null, "personal-root"]), true);
});

test("DG-323: a new story design is proposed into Design > Story designs, never another Design section", () => {
  const place = folderProposalPlaceable;
  const stories = ["design-stories", "design-root"];
  const below = [null, "design-stories", "design-root"];
  assert.equal(place("story-template", stories), true);
  assert.equal(place("story-template", below), true);
  // The other sections, the Design root itself and the Catalog refuse it.
  for (const slots of [
    ["design-themes", "design-root"],
    [null, "design-documents", "design-root"],
    ["design-root"],
    ["catalog-root"],
  ])
    assert.equal(place("story-template", slots), false, slots.join());
  // A copy kept in Public/Templates is still a place the server takes.
  assert.equal(
    place("story-template", ["public-templates", "public-root"]),
    true,
  );
  // Only the kind that names a Design section is proposed there.
  for (const kind of ["diagram", "doc", "story", "theme", "document-design"])
    assert.equal(place(kind, stories), false, kind);
  // Public stays as it was.
  assert.equal(place("diagram", ["public-assets", "public-root"]), true);
  assert.equal(place("product", ["public-assets", "public-root"]), false);
  assert.equal(place("theme", ["public-assets", "public-root"]), false);
  // Outside the Public and Design areas nothing is proposed.
  assert.equal(place("story-template", [null]), false);
});

test("an independent document design can be proposed only into Document designs", () => {
  assert.equal(
    folderProposalPlaceable("document-design", [
      "design-documents",
      "design-root",
    ]),
    true,
  );
  assert.equal(
    folderProposalPlaceable("document-design", [
      null,
      "design-documents",
      "design-root",
    ]),
    true,
  );
  for (const slots of [
    ["design-themes", "design-root"],
    ["design-stories", "design-root"],
    ["design-root"],
    ["public-assets", "public-root"],
    ["public-templates", "public-root"],
    ["catalog-root"],
    [null],
  ])
    assert.equal(
      folderProposalPlaceable("document-design", slots),
      false,
      slots.join(),
    );
});

test("DG-547: a theme package stays out of search and of a project's related picks, as its theme does", async () => {
  const { HIDDEN_KINDS } =
    await import("../../server/managed/search-query.mjs");
  const { module } = await runnerImport(
    fileURLToPath(
      new URL("../../src/managed/project/project-pick.ts", import.meta.url),
    ),
    { configFile: false, logLevel: "error" },
  );
  for (const kind of ["theme", "document-design", "design-package"]) {
    assert.ok(ASSET_KIND_IDS.includes(kind), kind);
    assert.ok(HIDDEN_KINDS.includes(kind), `${kind} in search`);
    assert.ok(
      !module.PROJECT_PICK_KINDS.related.includes(kind),
      `${kind} as related`,
    );
  }
});
